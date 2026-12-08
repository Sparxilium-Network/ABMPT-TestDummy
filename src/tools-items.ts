// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import type { BotRegistry } from './bot-registry.js';
import { toPlainText } from './text.js';
import {
  botSchema, describeItem, fail, formatEntries, formatSchema, fromMinecraftAngles, json, ok, settleSchema, sleep,
  textOptions, toMinecraftAngles, windowChange,
} from './tool-kit.js';

type Item = NonNullable<Bot['inventory']['slots'][number]>;

/** An inventory item by id (e.g. "compass") or part of its custom name; exact id first. */
export function findItem(bot: Bot, query: string): Item {
  const q = query.toLowerCase().replace(/^minecraft:/, '');
  const items = bot.inventory.slots.filter((i): i is Item => i !== null);
  const found =
    items.find((i) => i.name === q) ??
    items.find((i) => i.name.includes(q)) ??
    items.find((i) => i.customName && toPlainText(bot, i.customName).toLowerCase().includes(q));
  if (!found) throw new Error(`No inventory item matches "${query}". Use list-inventory to see the items.`);
  return found;
}

function held(bot: Bot) {
  const main = bot.heldItem;
  const off = bot.inventory.slots[45];
  return {
    heldSlot: bot.quickBarSlot,
    mainHand: main ? describeItem(bot, main) : null,
    offHand: off ? describeItem(bot, off) : null,
  };
}

export function registerItemTools(server: McpServer, registry: BotRegistry): void {
  server.registerTool(
    'hold-item',
    {
      description:
        'Choose what the bot holds: select a hotbar slot (0-8), or move an inventory item into the main hand, ' +
        'off-hand or an armor slot. Returns what is held afterwards.',
      inputSchema: {
        bot: botSchema,
        hotbar: z.number().int().min(0).max(8).optional().describe('Hotbar slot to select (0 = leftmost).'),
        item: z.string().min(1).max(100).optional().describe('Item id (e.g. "compass") or part of its custom name.'),
        to: z.enum(['hand', 'off-hand', 'head', 'torso', 'legs', 'feet']).optional().describe('Where "item" goes. Default hand.'),
      },
    },
    async ({ bot: botName, hotbar, item, to }) => {
      try {
        if ((hotbar === undefined) === (item === undefined)) throw new Error('Pass either hotbar or item.');
        const { manager } = registry.get(botName);
        const bot = await manager.waitOnline();
        if (hotbar !== undefined) bot.setQuickBarSlot(hotbar);
        else await bot.equip(findItem(bot, item!), to ?? 'hand');
        await sleep(100);
        return json(held(bot));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'use-item',
    {
      description:
        'Right-click with the held item into the air (menu compass, wand, food, bow...). With holdMs the use is ' +
        'held and then released (eating, drawing a bow). Returns the messages received and any window it opened. ' +
        'To right-click a block or an entity use interact-block / interact-entity.',
      inputSchema: {
        bot: botSchema,
        hand: z.enum(['main', 'off']).optional().describe('Default main.'),
        holdMs: z.number().int().min(0).max(10_000).optional().describe('Hold the use this long, then release. Default 0 (click).'),
        sneak: z.boolean().optional().describe('Sneak while using. Default false.'),
        settleMs: settleSchema,
        format: formatSchema,
      },
    },
    async ({ bot: botName, hand, holdMs, sneak, settleMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const before = bot.currentWindow;
        const cursor = log.lastId;
        const item = (hand === 'off' ? bot.inventory.slots[45] : bot.heldItem) ?? null;
        if (sneak) {
          bot.setControlState('sneak', true);
          await sleep(100);
        }
        try {
          bot.activateItem(hand === 'off');
          if (holdMs) {
            await sleep(holdMs);
            bot.deactivateItem();
          }
          await sleep(settleMs ?? 1000);
        } finally {
          if (sneak) bot.setControlState('sneak', false);
        }
        const { entries } = log.query({ sinceId: cursor, limit: 100 });
        return ok(
          `Used ${item ? item.name : 'empty hand'}${holdMs ? ` for ${holdMs} ms` : ''}. cursor=${cursor}` +
            windowChange(bot, before, format) +
            `\nmessages:\n${formatEntries(entries, false, textOptions(bot, format))}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'toss-item',
    {
      description: 'Drop items from the inventory (Q), e.g. to test pickup or drop restrictions. Returns the messages received.',
      inputSchema: {
        bot: botSchema,
        slot: z.number().int().min(0).max(45).optional().describe('Inventory slot (from list-inventory).'),
        item: z.string().min(1).max(100).optional().describe('Item id or part of its custom name, instead of slot.'),
        count: z.number().int().min(1).max(64 * 36).optional().describe('How many. Default: the whole stack.'),
        settleMs: settleSchema,
        format: formatSchema,
      },
    },
    async ({ bot: botName, slot, item, count, settleMs, format }) => {
      try {
        if ((slot === undefined) === (item === undefined)) throw new Error('Pass either slot or item.');
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const target = slot !== undefined ? bot.inventory.slots[slot] : findItem(bot, item!);
        if (!target) throw new Error(`Inventory slot ${slot} is empty.`);
        if (bot.currentWindow) throw new Error('Close the open window first (close-window).');
        const cursor = log.lastId;
        // Drop clicks in the inventory (mode 4), like pressing Q / Ctrl+Q over the slot: the rest stays in place.
        const whole = count === undefined || count >= target.count;
        if (whole) await bot.clickWindow(target.slot, 1, 4);
        else for (let i = 0; i < count; i++) await bot.clickWindow(target.slot, 0, 4);
        await sleep(settleMs ?? 1000);
        const { entries } = log.query({ sinceId: cursor, limit: 100 });
        const left = bot.inventory.slots[target.slot];
        return ok(
          `Tossed ${whole ? target.count : count} ${target.name}; slot ${target.slot} now holds ${left ? `${left.count} ${left.name}` : 'nothing'}. cursor=${cursor}\n` +
            `messages:\n${formatEntries(entries, false, textOptions(bot, format))}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'look',
    {
      description:
        'Turn the bot\'s head: to yaw/pitch in Minecraft degrees (as in F3: yaw 0 = south, 90 = west; pitch -90 = up), ' +
        'or to look at a point. Returns the new angles.',
      inputSchema: {
        bot: botSchema,
        yaw: z.number().min(-360).max(360).optional(),
        pitch: z.number().min(-90).max(90).optional(),
        x: z.number().min(-30_000_000).max(30_000_000).optional(),
        y: z.number().min(-2048).max(2048).optional(),
        z: z.number().min(-30_000_000).max(30_000_000).optional(),
      },
    },
    async ({ bot: botName, yaw, pitch, x, y, z: zz }) => {
      try {
        const { manager } = registry.get(botName);
        const bot = await manager.waitOnline();
        const point = x !== undefined || y !== undefined || zz !== undefined;
        if (point) {
          if (x === undefined || y === undefined || zz === undefined) throw new Error('Pass x, y and z together.');
          await bot.lookAt(new Vec3(x, y, zz), true);
        } else {
          if (yaw === undefined && pitch === undefined) throw new Error('Pass yaw/pitch or x/y/z.');
          const now = toMinecraftAngles(bot.entity.yaw, bot.entity.pitch);
          const a = fromMinecraftAngles(yaw ?? now.yaw, pitch ?? now.pitch);
          await bot.look(a.yaw, a.pitch, true);
        }
        return json(toMinecraftAngles(bot.entity.yaw, bot.entity.pitch));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'set-settings',
    {
      description:
        'Change the client settings the server sees: language (e.g. "zh_tw", for testing translated plugin ' +
        'messages), view distance, chat visibility, chat colors, main hand. Only the given ones change.',
      inputSchema: {
        bot: botSchema,
        locale: z.string().regex(/^[a-z]{2,3}_[a-z]{2,3}$/i).optional().describe('Language code, e.g. "en_us", "zh_tw".'),
        viewDistance: z.number().int().min(2).max(32).optional(),
        chat: z.enum(['enabled', 'commandsOnly', 'disabled']).optional(),
        colors: z.boolean().optional().describe('Chat colors enabled.'),
        mainHand: z.enum(['left', 'right']).optional(),
      },
    },
    async ({ bot: botName, locale, viewDistance, chat, colors, mainHand }) => {
      try {
        const { manager } = registry.get(botName);
        const bot = await manager.waitOnline();
        const change: Record<string, unknown> = {};
        if (locale !== undefined) change.locale = locale.toLowerCase();
        if (viewDistance !== undefined) change.viewDistance = viewDistance;
        if (chat !== undefined) change.chat = chat;
        if (colors !== undefined) change.colorsEnabled = colors;
        if (mainHand !== undefined) change.mainHand = mainHand;
        if (Object.keys(change).length === 0) throw new Error('Nothing to change.');
        bot.setSettings(change as Parameters<Bot['setSettings']>[0]);
        const s = bot.settings as unknown as Record<string, unknown>;
        return json({
          locale: s.locale ?? 'en_us',
          viewDistance: s.viewDistance,
          chat: s.chat,
          colors: s.colorsEnabled,
          mainHand: s.mainHand,
          note: 'Settings last until the bot reconnects.',
        });
      } catch (e) {
        return fail(e);
      }
    },
  );
}


