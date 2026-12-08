// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import type { Entity } from 'prismarine-entity';
import type { BotRegistry } from './bot-registry.js';
import type { BotManager } from './bot-manager.js';
import { findItem } from './tools-items.js';
import {
  MOVE_HINT, botSchema, checkReach, collect, coord, distanceToBox, eyeOf, fail, formatSchema, json, ok, round,
  settleSchema, sleep, windowChange, withTimeout, type Point,
} from './tool-kit.js';

type Block = NonNullable<ReturnType<Bot['blockAt']>>;

const FACES = {
  up: new Vec3(0, 1, 0),
  down: new Vec3(0, -1, 0),
  north: new Vec3(0, 0, -1),
  south: new Vec3(0, 0, 1),
  west: new Vec3(-1, 0, 0),
  east: new Vec3(1, 0, 0),
} as const;
type Face = keyof typeof FACES;
const faceSchema = z.enum(Object.keys(FACES) as [Face, ...Face[]]);
const yCoord = z.number().int().min(-2048).max(2048);
const posSchema = { x: coord, y: yCoord, z: coord };

/** Block names matching a list of ids; "*" is a wildcard, e.g. "*_sign". */
export function matchBlockNames(all: string[], patterns: string[]): string[] {
  const res = patterns.map((p) => {
    const q = p.toLowerCase().replace(/^minecraft:/, '');
    return new RegExp(`^${q.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  });
  return all.filter((n) => res.some((r) => r.test(n)));
}

/** The face of a block that points most toward a point (what a player looking at it would click). */
export function faceToward(block: Point, from: Point): Face {
  const d = { x: from.x - (block.x + 0.5), y: from.y - (block.y + 0.5), z: from.z - (block.z + 0.5) };
  const ax = Math.abs(d.x), ay = Math.abs(d.y), az = Math.abs(d.z);
  if (ay >= ax && ay >= az) return d.y > 0 ? 'up' : 'down';
  if (ax >= az) return d.x > 0 ? 'east' : 'west';
  return d.z > 0 ? 'south' : 'north';
}

function blockAt(bot: Bot, x: number, y: number, z: number): Block {
  const b = bot.blockAt(new Vec3(x, y, z));
  if (!b) throw new Error(`The block at ${x} ${y} ${z} is not loaded (too far from the bot). ${MOVE_HINT}`);
  return b;
}

function box(b: Block): [Point, Point] {
  const p = b.position;
  return [p, { x: p.x + 1, y: p.y + 1, z: p.z + 1 }];
}

function signText(b: Block): { front: string[]; back?: string[] } | undefined {
  if (!b.name.endsWith('_sign')) return undefined;
  try {
    const [front, back] = (b as unknown as { getSignText(): [string, string?] }).getSignText();
    const lines = (t: string) => t.split('\n');
    const backLines = back !== undefined && back.replace(/\n/g, '') !== '' ? lines(back) : undefined;
    return { front: lines(front), ...(backLines ? { back: backLines } : {}) };
  } catch {
    return undefined;
  }
}

function describeBlock(bot: Bot, b: Block) {
  const sign = signText(b);
  let dig: number | null = null;
  try {
    const fluidOrAir = /^(water|lava|bubble_column|air|cave_air|void_air)$/.test(b.name);
    const t = fluidOrAir || (b as unknown as { diggable?: boolean }).diggable === false ? Infinity : bot.digTime(b);
    dig = Number.isFinite(t) ? Math.round(t) : null;
  } catch {
    /* unknown block */
  }
  return {
    name: b.name,
    position: { x: b.position.x, y: b.position.y, z: b.position.z },
    properties: b.getProperties(),
    distance: round(distanceToBox(eyeOf(bot), ...box(b))),
    visible: bot.canSeeBlock(b),
    digTimeMs: dig,
    ...(sign ? { sign } : {}),
  };
}

/**
 * Records the block state the server reports for one position (block_change and
 * multi_block_change). mineflayer sets a dug block to air locally when it finishes
 * digging, whether or not the server agreed, so only these packets tell the result.
 */
function watchServerBlock(bot: Bot, pos: Point): { last(): number | undefined; stop(): void } {
  let last: number | undefined;
  const single = (p: { location?: Point; type?: number }) => {
    const l = p.location;
    if (l && l.x === pos.x && l.y === pos.y && l.z === pos.z && typeof p.type === 'number') last = p.type;
  };
  const multi = (p: { chunkCoordinates?: Point; records?: unknown[] }) => {
    const c = p.chunkCoordinates;
    if (!c || !Array.isArray(p.records)) return;
    if (c.x !== Math.floor(pos.x / 16) || c.y !== Math.floor(pos.y / 16) || c.z !== Math.floor(pos.z / 16)) return;
    for (const r of p.records) {
      if (typeof r !== 'number') continue;
      const x = (r >> 8) & 0x0f, z = (r >> 4) & 0x0f, y = r & 0x0f;
      if (c.x * 16 + x === pos.x && c.y * 16 + y === pos.y && c.z * 16 + z === pos.z) last = Math.floor(r / 4096);
    }
  };
  bot._client.on('block_change', single);
  bot._client.on('multi_block_change', multi);
  return {
    last: () => last,
    stop: () => {
      bot._client.removeListener('block_change', single);
      bot._client.removeListener('multi_block_change', multi);
    },
  };
}

/** Sets the bot's local copy of a block (internal mineflayer helper used by its own packet handlers). */
function setLocalBlock(bot: Bot, pos: Vec3, stateId: number): void {
  const update = (bot as unknown as { _updateBlockState?: (p: Vec3, id: number) => void })._updateBlockState;
  if (typeof update === 'function') update.call(bot, pos, stateId);
}

async function waitForSignEditor(manager: BotManager, since: number, ms: number) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const e = manager.signEditor;
    if (e && e.at >= since) return e;
    await sleep(50);
  }
  return null;
}

export function registerWorldTools(server: McpServer, registry: BotRegistry): void {
  server.registerTool(
    'block-info',
    {
      description:
        'Describe the block at a position: id, block state properties, sign text, distance from the bot\'s eyes, ' +
        'whether the bot can see it and how long digging it would take. Only loaded chunks near the bot.',
      inputSchema: { bot: botSchema, ...posSchema },
    },
    async ({ bot: botName, x, y, z }) => {
      try {
        const bot = await registry.get(botName).manager.waitOnline();
        return json(describeBlock(bot, blockAt(bot, x, y, z)));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'find-blocks',
    {
      description:
        'Find the nearest blocks of the given ids around the bot (e.g. ["chest"], ["*_sign"]). Searches loaded chunks only.',
      inputSchema: {
        bot: botSchema,
        blocks: z.array(z.string().min(1).max(64)).min(1).max(20).describe('Block ids; "*" matches any text, e.g. "*_sign".'),
        maxDistance: z.number().int().min(1).max(64).optional().describe('Default 16.'),
        count: z.number().int().min(1).max(100).optional().describe('Default 10.'),
      },
    },
    async ({ bot: botName, blocks, maxDistance, count }) => {
      try {
        const bot = await registry.get(botName).manager.waitOnline();
        const all = Object.values(bot.registry.blocksByName) as { name: string; id: number }[];
        const names = matchBlockNames(all.map((b) => b.name), blocks);
        if (names.length === 0) throw new Error(`No block id matches ${JSON.stringify(blocks)}.`);
        const ids = names.map((n) => bot.registry.blocksByName[n].id);
        const found = bot.findBlocks({ matching: ids, maxDistance: maxDistance ?? 16, count: count ?? 10 });
        const eye = eyeOf(bot);
        return json(
          found
            .map((p) => bot.blockAt(p))
            .filter((b): b is Block => b !== null)
            .map((b) => ({
              name: b.name,
              x: b.position.x,
              y: b.position.y,
              z: b.position.z,
              distance: round(distanceToBox(eye, ...box(b))),
              ...(signText(b) ? { sign: signText(b) } : {}),
            })),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'interact-block',
    {
      description:
        'Right-click a block (open a chest or plugin GUI, press a button, flip a lever, click a shop sign...). ' +
        'The bot must be within reach (4.5 blocks; it does not walk, so teleport it first). Returns the block ' +
        'afterwards, any window or sign editor it opened, and the messages received.',
      inputSchema: {
        bot: botSchema,
        ...posSchema,
        face: faceSchema.optional().describe('Clicked face. Default: the face toward the bot.'),
        sneak: z.boolean().optional().describe('Sneak while clicking (shift-right-click). Default false.'),
        settleMs: settleSchema,
        format: formatSchema,
      },
    },
    async ({ bot: botName, x, y, z, face, sneak, settleMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const block = blockAt(bot, x, y, z);
        if (/^(cave_|void_)?air$/.test(block.name)) throw new Error(`There is no block at ${x} ${y} ${z} (air).`);
        checkReach(bot, ...box(block), 'block', `${block.name} at ${x} ${y} ${z}`);
        const before = bot.currentWindow;
        const cursor = log.lastId;
        const start = Date.now();
        const f = face ?? faceToward(block.position, eyeOf(bot));
        if (sneak) {
          bot.setControlState('sneak', true);
          await sleep(100);
        }
        let messages: string;
        try {
          await bot.activateBlock(block, FACES[f]);
          messages = await collect(bot, log, cursor, settleMs, format);
        } finally {
          if (sneak) bot.setControlState('sneak', false);
        }
        const editor = manager.signEditor && manager.signEditor.at >= start ? manager.signEditor : null;
        return ok(
          `Right-clicked ${block.name} at ${x} ${y} ${z} (face ${f}). cursor=${cursor}\n` +
            `block now: ${JSON.stringify(describeBlock(bot, blockAt(bot, x, y, z)))}` +
            windowChange(bot, before, format) +
            (editor ? `\nsign editor opened at ${editor.x} ${editor.y} ${editor.z} (${editor.front ? 'front' : 'back'}); use edit-sign.` : '') +
            `\n${messages}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'dig-block',
    {
      description:
        'Break a block like a player (takes the normal digging time; instant in creative). Reports whether it is ' +
        'really gone afterwards, so a protection plugin restoring it shows as "not broken", plus the messages received.',
      inputSchema: {
        bot: botSchema,
        ...posSchema,
        settleMs: settleSchema,
        format: formatSchema,
      },
    },
    async ({ bot: botName, x, y, z, settleMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const block = blockAt(bot, x, y, z);
        if (block.name === 'air' || block.name === 'cave_air' || block.name === 'void_air') throw new Error(`There is no block at ${x} ${y} ${z}.`);
        checkReach(bot, ...box(block), 'block', `${block.name} at ${x} ${y} ${z}`);
        const time = bot.digTime(block);
        if (!Number.isFinite(time)) throw new Error(`${block.name} cannot be broken (unbreakable, or the game mode does not allow it).`);
        const name = block.name;
        const beforeState = block.stateId;
        const cursor = log.lastId;
        const watch = watchServerBlock(bot, block.position);
        let error = '';
        let messages: string;
        try {
          try {
            await withTimeout(bot.dig(block, true), time + 5000, 'Digging');
          } catch (e) {
            error = ` (${(e as Error).message})`;
            try { bot.stopDigging(); } catch { /* not digging */ }
          }
          messages = await collect(bot, log, cursor, settleMs, format);
        } finally {
          watch.stop();
        }
        // No update from the server means the block did not change there; undo mineflayer's local guess.
        const serverState = watch.last() ?? beforeState;
        setLocalBlock(bot, block.position, serverState);
        const after = blockAt(bot, x, y, z);
        const broken = serverState !== beforeState;
        return ok(
          (broken
            ? `Broken: ${name} -> ${after.name} at ${x} ${y} ${z} after ${Math.round(time)} ms.`
            : `Not broken: ${name} at ${x} ${y} ${z} is still there${error} (cancelled by the server or a plugin?).`) +
            ` cursor=${cursor}\n${messages}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'place-block',
    {
      description:
        'Place the held block (or "item", moved to the hand first) at a position, against a neighbouring solid ' +
        'block. Reports whether the server kept it (a protection plugin refusing shows as "not placed") and the ' +
        'messages received.',
      inputSchema: {
        bot: botSchema,
        ...posSchema,
        item: z.string().min(1).max(100).optional().describe('Item id or part of its custom name to hold first.'),
        against: faceSchema.optional().describe('Direction of the block to place against, seen from the target. Default: first solid neighbour, below first.'),
        settleMs: settleSchema,
        format: formatSchema,
      },
    },
    async ({ bot: botName, x, y, z, item, against, settleMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const target = blockAt(bot, x, y, z);
        if (target.boundingBox === 'block' && !/^(cave_|void_)?air$/.test(target.name)) {
          throw new Error(`The target ${x} ${y} ${z} is occupied by ${target.name}.`);
        }
        if (item) await bot.equip(findItem(bot, item), 'hand');
        const held = bot.heldItem;
        if (!held) throw new Error('The bot holds nothing; pass item or use hold-item.');
        const order: Face[] = against ? [against] : ['down', 'north', 'south', 'east', 'west', 'up'];
        let ref: Block | undefined;
        let dir: Face | undefined;
        for (const f of order) {
          const v = FACES[f];
          const b = bot.blockAt(target.position.plus(v));
          if (b && b.boundingBox === 'block') {
            ref = b;
            dir = f;
            break;
          }
        }
        if (!ref || !dir) throw new Error(`No solid block next to ${x} ${y} ${z} to place against${against ? ` on the ${against} side` : ''}.`);
        checkReach(bot, ...box(ref), 'block', `${ref.name} at ${ref.position.x} ${ref.position.y} ${ref.position.z}`);
        const cursor = log.lastId;
        let error = '';
        try {
          await bot.placeBlock(ref, target.position.minus(ref.position));
        } catch (e) {
          error = ` (${(e as Error).message})`;
        }
        const messages = await collect(bot, log, cursor, settleMs, format);
        const after = blockAt(bot, x, y, z);
        const placed = after.name !== target.name;
        return ok(
          (placed
            ? `Placed ${after.name} at ${x} ${y} ${z} against ${ref.name} (${dir}).`
            : `Not placed: ${x} ${y} ${z} is still ${after.name}${error}.`) + ` cursor=${cursor}\n${messages}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'place-entity',
    {
      description:
        'Use the held entity item (boat, minecart, armor stand, spawn egg, end crystal...) on a block face, ' +
        'like right-clicking the block with it. Returns the entity that appeared and the messages received.',
      inputSchema: {
        bot: botSchema,
        ...posSchema,
        face: faceSchema.optional().describe('Face of the block to use it on. Default up.'),
        item: z.string().min(1).max(100).optional().describe('Item id or part of its custom name to hold first.'),
        settleMs: settleSchema,
        format: formatSchema,
      },
    },
    async ({ bot: botName, x, y, z, face, item, settleMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const ref = blockAt(bot, x, y, z);
        checkReach(bot, ...box(ref), 'block', `${ref.name} at ${x} ${y} ${z}`);
        if (item) await bot.equip(findItem(bot, item), 'hand');
        if (!bot.heldItem) throw new Error('The bot holds nothing; pass item or use hold-item.');
        const used = bot.heldItem.name;
        const f = face ?? 'up';
        const v = FACES[f];
        const point = ref.position.offset(0.5 + v.x * 0.5, 0.5 + v.y * 0.5, 0.5 + v.z * 0.5);
        const cursor = log.lastId;
        const spawned: Entity[] = [];
        const onSpawn = (e: Entity): void => {
          spawned.push(e);
        };
        bot.on('entitySpawn', onSpawn);
        let messages: string;
        try {
          await bot.lookAt(point, true);
          // Boats and rafts are used into the air; the server traces the look direction. Everything
          // else (minecarts, armor stands, spawn eggs, end crystals, item frames...) is used on the block.
          if (/(boat|raft)$/.test(used)) bot.activateItem();
          else await bot.activateBlock(ref, v);
          messages = await collect(bot, log, cursor, settleMs, format);
        } finally {
          bot.removeListener('entitySpawn', onSpawn);
        }
        const e = spawned
          .filter((n) => n !== bot.entity && !['item', 'experience_orb', 'player'].includes(String(n.name)))
          .sort((m, n) => m.position.distanceTo(point) - n.position.distanceTo(point))[0];
        const result = e && e.position.distanceTo(point) < 4
          ? `Placed ${e.name ?? 'entity'} (id ${e.id}) at ${round(e.position.x)} ${round(e.position.y)} ${round(e.position.z)} using ${used}.`
          : `No entity appeared using ${used} on the ${f} face of ${ref.name} at ${x} ${y} ${z}.`;
        return ok(`${result} cursor=${cursor}\n${messages}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'edit-sign',
    {
      description:
        'Write sign text the way a player does. With x/y/z the sign is right-clicked first to open the editor ' +
        '(skipped if the editor for it just opened, e.g. after place-block); the server only accepts the text while ' +
        'its editor is open. Without x/y/z answers the editor the server opened last, e.g. a plugin\'s sign input GUI.',
      inputSchema: {
        bot: botSchema,
        x: coord.optional(),
        y: yCoord.optional(),
        z: coord.optional(),
        lines: z.array(z.string().max(45)).min(1).max(4).describe('Up to 4 lines of plain text.'),
        back: z.boolean().optional().describe('Write the back side. Default: the side the editor opened for (front).'),
        settleMs: settleSchema,
        format: formatSchema,
      },
    },
    async ({ bot: botName, x, y, z, lines, back, settleMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const given = [x, y, z].filter((v) => v !== undefined).length;
        if (given !== 0 && given !== 3) throw new Error('Pass x, y and z together, or none of them.');
        let editor = manager.signEditor;
        const recent = (e: typeof editor) => e !== null && Date.now() - e.at < 60_000;
        if (given === 3) {
          const fresh = recent(editor) && editor!.x === x && editor!.y === y && editor!.z === z;
          if (!fresh) {
            const block = blockAt(bot, x!, y!, z!);
            if (!block.name.endsWith('_sign')) throw new Error(`The block at ${x} ${y} ${z} is ${block.name}, not a sign.`);
            checkReach(bot, ...box(block), 'block', `the sign at ${x} ${y} ${z}`);
            const start = Date.now();
            await bot.activateBlock(block, FACES[faceToward(block.position, eyeOf(bot))]);
            editor = await waitForSignEditor(manager, start, 2000);
            if (!editor) {
              throw new Error(
                'The server did not open the sign editor (waxed sign, no permission, a protection plugin, or a plugin ' +
                  'handling the click). Check read-chat for a message.',
              );
            }
          }
        } else if (!recent(editor)) {
          throw new Error('No sign editor is open. Pass x, y and z of the sign.');
        }
        const pos = new Vec3(editor!.x, editor!.y, editor!.z);
        const cursor = log.lastId;
        bot.updateSign({ position: pos } as unknown as Block, lines.join('\n'), back ?? !editor!.front);
        manager.clearSignEditor();
        const messages = await collect(bot, log, cursor, settleMs, format);
        const after = bot.blockAt(pos);
        const sign = after ? signText(after) : undefined;
        return ok(
          `Sent sign text for ${pos.x} ${pos.y} ${pos.z}. cursor=${cursor}` +
            (sign ? `\nsign now: ${JSON.stringify(sign)}` : '') +
            `\n${messages}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
