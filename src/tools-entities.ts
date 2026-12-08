// SPDX-License-Identifier: AGPL-3.0-or-later
import { createRequire } from 'node:module';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from 'mineflayer';
import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import type { BotRegistry } from './bot-registry.js';
import type { BotManager } from './bot-manager.js';
import type { HudTracker } from './hud.js';
import { findItem } from './tools-items.js';
import { toPlainText } from './text.js';
import {
  MOVE_HINT, botSchema, checkReach, collect, describeItem, distanceToBox, eyeOf, fail, formatSchema, json, ok, render,
  round, settleSchema, sleep, windowChange, withTimeout, type Point,
} from './tool-kit.js';
import type { OutputFormat } from './format.js';

type ItemClass = {
  new (type: number, count: number): NonNullable<Bot['inventory']['slots'][number]>;
  fromNotch(slot: unknown): NonNullable<Bot['inventory']['slots'][number]> | null;
};
const itemFactory = createRequire(import.meta.url)('prismarine-item') as (registry: unknown) => ItemClass & {
};

const selectorSchema = {
  id: z.number().int().min(0).optional().describe('Entity id (from list-entities).'),
  name: z.string().min(1).max(100).optional().describe('Part of the player name or custom name (NPCs, named mobs).'),
  type: z.string().min(1).max(64).optional().describe('Entity type id, e.g. "villager", "armor_stand", "player".'),
  maxDistance: z.number().min(1).max(64).optional().describe('Search radius. Default 16.'),
};
type Selector = { id?: number; name?: string; type?: string; maxDistance?: number };

function bounds(e: Entity): [Point, Point] {
  const p = e.position;
  const w = (e.width ?? 0.6) / 2;
  const h = e.height ?? 1.8;
  return [{ x: p.x - w, y: p.y, z: p.z - w }, { x: p.x + w, y: p.y + h, z: p.z + w }];
}

function customName(e: Entity): unknown {
  try {
    return (e as unknown as { getCustomName(): unknown }).getCustomName() ?? undefined;
  } catch {
    return undefined;
  }
}

function typeOf(e: Entity): string {
  return (e.name ?? String(e.type)).replace(/^minecraft:/, '');
}

/** Names a player sees for an entity: custom name, player name tag (team prefix + name + suffix), tab name. */
function namesOf(bot: Bot, e: Entity, hud: HudTracker | null): { customName?: unknown; nameTag?: unknown; tabName?: unknown } {
  const out: { customName?: unknown; nameTag?: unknown; tabName?: unknown } = {};
  const custom = customName(e);
  if (custom !== undefined) out.customName = custom;
  if (e.type === 'player' && e.username) {
    // NPC plugins (FancyNpcs, Citizens) give the fake player a random name and show the real one
    // through the team prefix and the tab list display name.
    if (hud?.teamOf(e.username)) out.nameTag = hud.decorated(e.username);
    const display = bot.players[e.username]?.displayName;
    if (display && toPlainText(bot, display) !== e.username) out.tabName = display;
  }
  return out;
}

function describeEntity(bot: Bot, e: Entity, hud: HudTracker | null, format?: OutputFormat) {
  const names = namesOf(bot, e, hud);
  const p = e.position;
  let dropped: string | undefined;
  if (typeOf(e) === 'item') {
    try {
      const i = (e as unknown as { getDroppedItem(): { count: number; name: string } | null }).getDroppedItem();
      if (i) dropped = `${i.count} ${i.name}`;
    } catch {
      /* no item metadata yet */
    }
  }
  return {
    id: e.id,
    type: typeOf(e),
    ...(e.username ? { username: e.username } : {}),
    ...(names.customName !== undefined ? { customName: render(bot, names.customName, format) } : {}),
    ...(names.nameTag !== undefined ? { nameTag: render(bot, names.nameTag, format) } : {}),
    ...(names.tabName !== undefined ? { tabName: render(bot, names.tabName, format) } : {}),
    ...(dropped ? { item: dropped } : {}),
    position: { x: round(p.x), y: round(p.y), z: round(p.z) },
    distance: round(distanceToBox(eyeOf(bot), ...bounds(e))),
    ...(typeof e.health === 'number' && e.type !== 'player' ? { health: round(e.health) } : {}),
  };
}

function matches(bot: Bot, e: Entity, s: Selector, hud: HudTracker | null): boolean {
  if (e === bot.entity) return false;
  if (s.id !== undefined && e.id !== s.id) return false;
  if (s.type !== undefined && typeOf(e) !== s.type.toLowerCase().replace(/^minecraft:/, '')) return false;
  if (s.name !== undefined) {
    const q = s.name.toLowerCase();
    const n = namesOf(bot, e, hud);
    const names = [e.username, ...[n.customName, n.nameTag, n.tabName].map((v) => (v !== undefined ? toPlainText(bot, v) : undefined))]
      .filter((x): x is string => !!x);
    if (!names.some((x) => x.toLowerCase().includes(q))) return false;
  }
  return true;
}

function entitiesNear(bot: Bot, s: Selector, hud: HudTracker | null): Entity[] {
  const eye = eyeOf(bot);
  const max = s.maxDistance ?? 16;
  return Object.values(bot.entities)
    .filter((e) => matches(bot, e, s, hud))
    .map((e) => ({ e, d: distanceToBox(eye, ...bounds(e)) }))
    .filter(({ d }) => d <= max)
    .sort((a, b) => a.d - b.d)
    .map(({ e }) => e);
}

function findEntity(bot: Bot, s: Selector, hud: HudTracker | null): Entity {
  if (s.id === undefined && s.name === undefined && s.type === undefined) throw new Error('Pass id, name or type.');
  const e = entitiesNear(bot, s, hud)[0];
  if (!e) throw new Error(`No entity matches ${JSON.stringify(s)} within ${s.maxDistance ?? 16} blocks. ${MOVE_HINT}`);
  return e;
}

/** Right-click like the vanilla client: interact_at on the hit point, then interact unless the target consumed it. */
async function useEntity(bot: Bot, e: Entity): Promise<void> {
  const [min, max] = bounds(e);
  const hit = new Vec3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
  await bot.activateEntityAt(e, hit);
  // Before 26.1 the client sends interact_at and then, unless the target used it (armor stands do),
  // a plain interact. Since 26.1 there is one interact packet carrying the hit point.
  if (typeOf(e) !== 'armor_stand' && hasSeparateInteractAt(bot)) await bot.activateEntity(e);
}

/** Whether serverbound use_entity still has the interact / attack / interact_at "mouse" field. */
function hasSeparateInteractAt(bot: Bot): boolean {
  const types = (bot.registry as unknown as { protocol?: { play?: { toServer?: { types?: Record<string, unknown> } } } })
    .protocol?.play?.toServer?.types;
  const def = types?.packet_use_entity;
  return !def || JSON.stringify(def).includes('"mouse"');
}

function countItems(bot: Bot): Map<string, number> {
  const m = new Map<string, number>();
  for (const i of bot.inventory.slots) if (i) m.set(i.name, (m.get(i.name) ?? 0) + i.count);
  return m;
}

function gained(before: Map<string, number>, after: Map<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, n] of after) {
    const d = n - (before.get(name) ?? 0);
    if (d !== 0) out[name] = d;
  }
  for (const [name, n] of before) if (!after.has(name)) out[name] = -n;
  return out;
}

function isMerchant(bot: Bot): boolean {
  const w = bot.currentWindow;
  return !!w && /merchant|villager/i.test(String(w.type));
}

/** Offer inputs are item stacks (old versions) or {itemId, itemCount} matchers (1.20.5+). */
function describeCost(bot: Bot, v: unknown): string | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as { itemId?: number; itemCount?: number };
  if (o.itemId !== undefined && o.itemCount !== undefined) {
    if (o.itemCount <= 0) return null;
    const name = (bot.registry.items as Record<number, { name: string }>)[o.itemId]?.name ?? `item#${o.itemId}`;
    return `${o.itemCount} ${name}`;
  }
  const item = itemFactory(bot.registry).fromNotch(v);
  return item ? `${item.count} ${item.name}` : null;
}

/** A cost entry as an item (type and count), for mineflayer's merchant click bookkeeping. */
function costItem(bot: Bot, v: unknown) {
  if (!v || typeof v !== 'object') return null;
  const o = v as { itemId?: number; itemCount?: number };
  const Item = itemFactory(bot.registry);
  if (o.itemId !== undefined) return o.itemCount ? new Item(o.itemId, o.itemCount) : null;
  return Item.fromNotch(v);
}

/**
 * mineflayer's clickWindow on a merchant window reads window.selectedTrade (normally set by its
 * own openVillager) to know which slot updates to wait for.
 */
function selectTrade(bot: Bot, w: NonNullable<Bot['currentWindow']>, t: Record<string, unknown>): void {
  const input2 = costItem(bot, t.inputItem2);
  (w as unknown as { selectedTrade: unknown }).selectedTrade = {
    inputItem1: costItem(bot, t.inputItem1),
    inputItem2: input2,
    hasItem2: input2 !== null,
    outputItem: itemFactory(bot.registry).fromNotch(t.outputItem),
    tradeDisabled: Boolean(t.tradeDisabled),
  };
}

function describeOffers(bot: Bot, manager: BotManager) {
  return (manager.offers?.trades ?? []).map((t, i) => {
    const out = itemFactory(bot.registry).fromNotch(t.outputItem);
    const second = describeCost(bot, t.inputItem2);
    return {
      index: i + 1,
      cost: [describeCost(bot, t.inputItem1), second].filter((c): c is string => c !== null),
      result: out ? describeItem(bot, out) : null,
      uses: `${t.nbTradeUses}/${t.maximumNbTradeUses}`,
      disabled: Boolean(t.tradeDisabled) || Number(t.nbTradeUses) >= Number(t.maximumNbTradeUses),
    };
  });
}

/** Puts the item on the cursor into the player-inventory part of the open window. */
async function depositCursor(bot: Bot): Promise<boolean> {
  const w = bot.currentWindow;
  const held = w?.selectedItem;
  if (!w || !held) return true;
  const range = Array.from({ length: w.inventoryEnd - w.inventoryStart }, (_, i) => w.inventoryStart + i);
  const same = range.find((s) => {
    const i = w.slots[s];
    return i && i.type === held.type && i.count + held.count <= i.stackSize && i.name === held.name;
  });
  const slot = same ?? range.find((s) => !w.slots[s]);
  if (slot === undefined) return false;
  await bot.clickWindow(slot, 0, 0);
  return true;
}

export function registerEntityTools(server: McpServer, registry: BotRegistry): void {
  server.registerTool(
    'list-entities',
    {
      description:
        'List entities near the bot, nearest first: id, type, player name, custom name (NPCs, named mobs, ' +
        'holograms using armor stands), position, distance and health. Filter by name or type.',
      inputSchema: {
        bot: botSchema,
        name: selectorSchema.name,
        type: selectorSchema.type,
        maxDistance: selectorSchema.maxDistance,
        limit: z.number().int().min(1).max(100).optional().describe('Default 20.'),
        format: formatSchema,
      },
    },
    async ({ bot: botName, name, type, maxDistance, limit, format }) => {
      try {
        const { manager } = registry.get(botName);
        const bot = await manager.waitOnline();
        const list = entitiesNear(bot, { name, type, maxDistance }, manager.hud);
        return json({
          total: list.length,
          entities: list.slice(0, limit ?? 20).map((e) => describeEntity(bot, e, manager.hud, format)),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'interact-entity',
    {
      description:
        'Right-click ("use") or hit ("attack") the nearest matching entity: NPCs (FancyNpcs, Citizens), villagers, ' +
        'armor stands, mobs, players. The bot must be within reach (3 blocks, 5 in creative); it does not walk, so ' +
        'teleport it first. Returns any window it opened and the messages received.',
      inputSchema: {
        bot: botSchema,
        ...selectorSchema,
        action: z.enum(['use', 'attack']).optional().describe('Default use (right-click).'),
        settleMs: settleSchema,
        format: formatSchema,
      },
    },
    async ({ bot: botName, id, name, type, maxDistance, action, settleMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const e = findEntity(bot, { id, name, type, maxDistance }, manager.hud);
        const shown = namesOf(bot, e, manager.hud);
        const label = shown.customName ?? shown.nameTag ?? shown.tabName;
        const who = `${typeOf(e)} ${JSON.stringify(label !== undefined ? toPlainText(bot, label) : (e.username ?? ''))} (id ${e.id})`;
        checkReach(bot, ...bounds(e), 'entity', who);
        const before = bot.currentWindow;
        const cursor = log.lastId;
        if (action === 'attack') {
          const [min, max] = bounds(e);
          await bot.lookAt(new Vec3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2), true);
          bot.attack(e);
        } else {
          await useEntity(bot, e);
        }
        const messages = await collect(bot, log, cursor, settleMs, format);
        const now = bot.entities[e.id];
        return ok(
          `${action === 'attack' ? 'Attacked' : 'Right-clicked'} ${who}. cursor=${cursor}` +
            (now ? `\nentity now: ${JSON.stringify(describeEntity(bot, now, manager.hud, format))}` : '\nentity is gone.') +
            windowChange(bot, before, format) +
            `\n${messages}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'trade',
    {
      description:
        'Trade with a merchant: a villager or wandering trader (pass id/name/type; the nearest villager or ' +
        'wandering trader by default) or a merchant window already open (plugin shops, after interact-entity). ' +
        'Without tradeIndex lists the offers. With tradeIndex makes that trade "times" times, like clicking the ' +
        'offer and taking the result; the inventory must hold the cost. Returns the inventory change.',
      inputSchema: {
        bot: botSchema,
        ...selectorSchema,
        tradeIndex: z.number().int().min(1).max(64).optional().describe('Offer number from the list (1-based).'),
        times: z.number().int().min(1).max(64).optional().describe('Default 1.'),
        keepOpen: z.boolean().optional().describe('Leave the trade window open afterwards. Default false.'),
        format: formatSchema,
      },
    },
    async ({ bot: botName, id, name, type, maxDistance, tradeIndex, times, keepOpen, format }) => {
      let tradingBot: Bot | undefined;
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        tradingBot = bot;
        const cursor = log.lastId;
        const selector = id !== undefined || name !== undefined || type !== undefined;
        if (selector || !isMerchant(bot)) {
          let e: Entity | undefined;
          if (selector) e = findEntity(bot, { id, name, type, maxDistance }, manager.hud);
          else {
            e = entitiesNear(bot, { maxDistance }, manager.hud).find((x) => ['villager', 'wandering_trader'].includes(typeOf(x)));
            if (!e) throw new Error(`No merchant window is open and no villager or wandering trader is within ${maxDistance ?? 16} blocks.`);
          }
          checkReach(bot, ...bounds(e), 'entity', `${typeOf(e)} (id ${e.id})`);
          if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
          const start = Date.now();
          await useEntity(bot, e);
          const deadline = start + 3000;
          while (Date.now() < deadline && !(isMerchant(bot) && (manager.offers?.at ?? 0) >= start)) await sleep(50);
          if (!isMerchant(bot)) {
            const msgs = await collect(bot, log, cursor, 0, format);
            throw new Error(`No trade window opened.${windowChange(bot, null, format)}\n${msgs}`);
          }
        }
        const w = bot.currentWindow!;
        if (!manager.offers || manager.offers.windowId !== w.id) await sleep(500);
        const offers = describeOffers(bot, manager);
        const title = render(bot, w.title, format);
        const close = () => {
          if (!keepOpen && bot.currentWindow === w) bot.closeWindow(w);
        };
        if (tradeIndex === undefined) {
          close();
          return json({ title, offers });
        }
        const offer = offers[tradeIndex - 1];
        if (!offer) throw new Error(`There is no offer ${tradeIndex}; there are ${offers.length}.`);
        const before = countItems(bot);
        selectTrade(bot, w, manager.offers!.trades[tradeIndex - 1]);
        bot._client.write('select_trade', { slot: tradeIndex - 1 });
        let done = 0;
        let stop = '';
        for (let i = 0; i < (times ?? 1); i++) {
          await sleep(300);
          if (!w.slots[2]) {
            stop = done === 0 ? 'the result slot stayed empty (missing cost items, or the offer is sold out)' : 'the result slot is empty now';
            break;
          }
          await bot.clickWindow(2, 0, 0);
          if (!(await depositCursor(bot))) {
            stop = 'the inventory is full';
            break;
          }
          done++;
        }
        await sleep(300);
        const msgs = await collect(bot, log, cursor, 500, format);
        close();
        await sleep(200);
        return ok(
          `Traded offer ${tradeIndex} ${done} of ${times ?? 1} time(s)${stop ? `; stopped: ${stop}` : ''}. ` +
            `cursor=${cursor}\noffer: ${JSON.stringify(offer)}\ninventory change: ${JSON.stringify(gained(before, countItems(bot)))}` +
            `\n${msgs}`,
        );
      } catch (e) {
        // A villager trades with one player at a time: do not leave it locked by a failed call.
        if (!keepOpen && tradingBot && isMerchant(tradingBot)) tradingBot.closeWindow(tradingBot.currentWindow!);
        return fail(e);
      }
    },
  );

  server.registerTool(
    'fish',
    {
      description:
        'Cast a fishing rod where the bot looks (or at x/y/z) and wait for a catch (holds a fishing rod from the ' +
        'inventory first if needed). ' +
        'Returns the items gained and the messages received, e.g. to test fishing reward plugins.',
      inputSchema: {
        bot: botSchema,
        x: z.number().optional().describe('Point to cast at (e.g. a water block found with find-blocks); x, y and z together.'),
        y: z.number().optional(),
        z: z.number().optional(),
        timeoutMs: z.number().int().min(1000).max(120_000).optional().describe('Give up and reel in after this. Default 45000.'),
        format: formatSchema,
      },
    },
    async ({ bot: botName, x, y, z: zz, timeoutMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const given = [x, y, zz].filter((v) => v !== undefined).length;
        if (given !== 0 && given !== 3) throw new Error('Pass x, y and z together.');
        if (bot.heldItem?.name !== 'fishing_rod') await bot.equip(findItem(bot, 'fishing_rod'), 'hand');
        if (given === 3) await bot.lookAt(new Vec3(x!, y!, zz!), true);
        const before = countItems(bot);
        const cursor = log.lastId;
        const timeout = timeoutMs ?? 45_000;
        const drops: Entity[] = [];
        const onSpawn = (e: Entity): void => {
          if (typeOf(e) === 'item') drops.push(e);
        };
        bot.on('entitySpawn', onSpawn);
        let result: string;
        try {
          await withTimeout(bot.fish(), timeout, 'Fishing');
          result = 'Caught something.';
          // The catch flies to the player and is picked up a moment later.
          const deadline = Date.now() + 3000;
          while (Date.now() < deadline && Object.keys(gained(before, countItems(bot))).length === 0) await sleep(100);
        } catch (e) {
          bot.activateItem(); // reel in
          result = `No catch: ${(e as Error).message}`;
        } finally {
          bot.removeListener('entitySpawn', onSpawn);
        }
        const msgs = await collect(bot, log, cursor, 1000, format);
        const change = gained(before, countItems(bot));
        // A catch that lands more than about a block away is not picked up: the bot does not walk to it.
        const lying = Object.keys(change).length === 0
          ? drops.filter((e) => bot.entities[e.id]).map((e) => describeEntity(bot, e, manager.hud))
          : [];
        return ok(
          `${result} cursor=${cursor}\ninventory change: ${JSON.stringify(change)}` +
            (lying.length ? `\ncatch on the ground (not picked up; teleport onto it): ${JSON.stringify(lying)}` : '') +
            `\n${msgs}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
