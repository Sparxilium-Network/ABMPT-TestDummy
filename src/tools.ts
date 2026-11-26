// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Bot } from 'mineflayer';
import type { BotManager } from './bot-manager.js';
import { MESSAGE_TYPES, formatEntry, type LogEntry, type MessageLog } from './message-log.js';
import { toPlainText } from './text.js';

const typesSchema = z
  .array(z.enum(MESSAGE_TYPES))
  .optional()
  .describe(`Only these message types. Any of: ${MESSAGE_TYPES.join(', ')}. Omit for all.`);
const matchSchema = z.string().max(500).optional().describe('JavaScript regular expression tested against the plain text.');
const ignoreCaseSchema = z.boolean().optional().describe('Case-insensitive match. Default false.');

function ok(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] };
}

function fail(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

function json(value: unknown): CallToolResult {
  return ok(JSON.stringify(value, null, 2));
}

function compile(match: string | undefined, ignoreCase: boolean | undefined): RegExp | undefined {
  if (match === undefined || match === '') return undefined;
  try {
    return new RegExp(match, ignoreCase ? 'i' : '');
  } catch (e) {
    throw new Error(`Invalid regular expression "${match}": ${(e as Error).message}`);
  }
}

function formatEntries(entries: LogEntry[], includeJson: boolean): string {
  if (entries.length === 0) return '(no messages)';
  return entries
    .map((e) => (includeJson && e.json !== undefined ? `${formatEntry(e)}\n    json: ${JSON.stringify(e.json)}` : formatEntry(e)))
    .join('\n');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function describeItem(bot: Bot, item: NonNullable<Bot['inventory']['slots'][number]>) {
  const lore = item.customLore;
  return {
    slot: item.slot,
    name: item.name,
    count: item.count,
    displayName: item.customName ? toPlainText(bot, item.customName) : item.displayName,
    ...(lore ? { lore: (Array.isArray(lore) ? lore : [lore]).map((l) => toPlainText(bot, l)) } : {}),
  };
}

function describeWindow(bot: Bot) {
  const w = bot.currentWindow;
  if (!w) return null;
  const containerSlots = w.inventoryStart;
  return {
    id: w.id,
    type: String(w.type),
    title: toPlainText(bot, w.title),
    containerSlots,
    items: w.slots
      .slice(0, containerSlots)
      .filter((i): i is NonNullable<typeof i> => i !== null)
      .map((i) => describeItem(bot, i)),
  };
}

export function registerTools(server: McpServer, manager: BotManager, log: MessageLog): void {
  server.registerTool(
    'bot-status',
    {
      description:
        'Connection state, position, health, game mode and online players of the test bot. ' +
        'Also returns lastMessageId, usable as sinceId for read-chat / wait-for-message.',
      inputSchema: {},
    },
    async () => {
      const bot = manager.current;
      const base = {
        state: manager.state,
        lastMessageId: log.lastId,
        lastError: manager.lastError,
        lastDisconnectReason: manager.lastDisconnectReason,
      };
      if (!bot || manager.state !== 'online' || !bot.entity) return json(base);
      const p = bot.entity.position;
      return json({
        ...base,
        username: bot.username,
        version: bot.version,
        position: { x: round(p.x), y: round(p.y), z: round(p.z), yaw: round(bot.entity.yaw), pitch: round(bot.entity.pitch) },
        dimension: bot.game.dimension,
        gameMode: bot.game.gameMode,
        health: bot.health,
        food: bot.food,
        experienceLevel: bot.experience.level,
        heldSlot: bot.quickBarSlot,
        openWindow: bot.currentWindow ? toPlainText(bot, bot.currentWindow.title) : null,
        onlinePlayers: Object.keys(bot.players).sort(),
      });
    },
  );

  server.registerTool(
    'send-chat',
    {
      description:
        'Send a chat message or a command (start with "/") as the bot. Returns the message id cursor from just ' +
        'before sending; pass it as sinceId to read-chat or wait-for-message to see what came back.',
      inputSchema: { message: z.string().min(1).max(256) },
    },
    async ({ message }) => {
      try {
        const bot = await manager.waitOnline();
        const cursor = log.lastId;
        bot.chat(message);
        return ok(`Sent. cursor=${cursor}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'run-command',
    {
      description:
        'Run a command as the bot and return every message received afterwards (system feedback, chat, ' +
        'action bar, titles). With "expect", waits until a message matches (or timeout) and then for settleMs ' +
        'more; without it, collects for settleMs.',
      inputSchema: {
        command: z.string().min(1).max(256).describe('Command, with or without the leading "/".'),
        expect: matchSchema,
        ignoreCase: ignoreCaseSchema,
        timeoutMs: z.number().int().min(100).max(60_000).optional().describe('Max wait for "expect". Default 5000.'),
        settleMs: z.number().int().min(0).max(10_000).optional().describe('Extra collection time. Default 500 with expect, 1500 without.'),
        types: typesSchema,
      },
    },
    async ({ command, expect, ignoreCase, timeoutMs, settleMs, types }) => {
      try {
        const pattern = compile(expect, ignoreCase);
        const bot = await manager.waitOnline();
        const cursor = log.lastId;
        bot.chat(command.startsWith('/') ? command : `/${command}`);

        let matched: LogEntry | null = null;
        if (pattern) {
          matched = await log.waitFor({ sinceId: cursor, types, pattern }, timeoutMs ?? 5000);
          await sleep(settleMs ?? 500);
        } else {
          await sleep(settleMs ?? 1500);
        }

        const { entries, truncated } = log.query({ sinceId: cursor, types, limit: 200 });
        const header = pattern
          ? matched
            ? `Matched #${matched.id}.`
            : `No message matched /${pattern.source}/ within ${timeoutMs ?? 5000} ms.`
          : `Collected messages.`;
        const tail = truncated ? '\n(truncated; use read-chat with sinceId for the rest)' : '';
        const result = ok(`${header} cursor=${cursor}\n${formatEntries(entries, false)}${tail}`);
        if (pattern && !matched) result.isError = true;
        return result;
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'read-chat',
    {
      description:
        'Read received messages: player chat, system messages (command feedback, plugin messages, broadcasts, ' +
        'whispers), action bar, titles/subtitles, and bot events (spawn, death, kick, disconnect). ' +
        'With sinceId returns the oldest entries after that id; otherwise the newest.',
      inputSchema: {
        sinceId: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional().describe('Default 50.'),
        types: typesSchema,
        match: matchSchema,
        ignoreCase: ignoreCaseSchema,
        includeJson: z.boolean().optional().describe('Also return the raw chat component JSON. Default false.'),
      },
    },
    async ({ sinceId, limit, types, match, ignoreCase, includeJson }) => {
      try {
        const pattern = compile(match, ignoreCase);
        const { entries, lastId, truncated } = log.query({ sinceId, types, pattern, limit: limit ?? 50 });
        const tail = truncated ? '\n(more entries available)' : '';
        return ok(`lastId=${lastId}\n${formatEntries(entries, includeJson ?? false)}${tail}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'wait-for-message',
    {
      description:
        'Wait until a message matching the regex arrives. Without sinceId only messages arriving after this call count.',
      inputSchema: {
        match: z.string().min(1).max(500).describe('JavaScript regular expression tested against the plain text.'),
        ignoreCase: ignoreCaseSchema,
        sinceId: z.number().int().min(0).optional(),
        types: typesSchema,
        timeoutMs: z.number().int().min(100).max(120_000).optional().describe('Default 10000.'),
      },
    },
    async ({ match, ignoreCase, sinceId, types, timeoutMs }) => {
      try {
        const pattern = compile(match, ignoreCase)!;
        const timeout = timeoutMs ?? 10_000;
        const entry = await log.waitFor({ sinceId: sinceId ?? log.lastId, types, pattern }, timeout);
        if (!entry) return fail(new Error(`No message matched /${pattern.source}/ within ${timeout} ms.`));
        return ok(formatEntry(entry));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'list-inventory',
    {
      description: 'List the bot\'s inventory items with slot numbers, custom names and lore.',
      inputSchema: {},
    },
    async () => {
      try {
        const bot = await manager.waitOnline();
        const items = bot.inventory.slots
          .filter((i): i is NonNullable<typeof i> => i !== null)
          .map((i) => describeItem(bot, i));
        return json({ heldSlot: bot.quickBarSlot, hotbarStart: bot.inventory.hotbarStart, items });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'get-window',
    {
      description: 'Describe the currently open container / GUI (e.g. a plugin menu): title, slot count and items.',
      inputSchema: {},
    },
    async () => {
      try {
        const bot = await manager.waitOnline();
        const w = describeWindow(bot);
        return w ? json(w) : ok('No window is open.');
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'click-window',
    {
      description:
        'Click a slot in the currently open window (plugin GUI). Returns the window afterwards and any messages received.',
      inputSchema: {
        slot: z.number().int().min(0).max(200),
        button: z.enum(['left', 'right']).optional().describe('Default left.'),
        shift: z.boolean().optional().describe('Shift-click. Default false.'),
        waitMs: z.number().int().min(0).max(10_000).optional().describe('Wait after the click. Default 500.'),
      },
    },
    async ({ slot, button, shift, waitMs }) => {
      try {
        const bot = await manager.waitOnline();
        const w = bot.currentWindow;
        if (!w) throw new Error('No window is open.');
        if (slot >= w.slots.length) throw new Error(`Slot ${slot} is out of range (window has ${w.slots.length} slots).`);
        const cursor = log.lastId;
        await bot.clickWindow(slot, button === 'right' ? 1 : 0, shift ? 1 : 0);
        await sleep(waitMs ?? 500);
        const { entries } = log.query({ sinceId: cursor, limit: 100 });
        return ok(
          `Clicked slot ${slot}.\nwindow: ${JSON.stringify(describeWindow(bot), null, 2)}\nmessages:\n${formatEntries(entries, false)}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'close-window',
    { description: 'Close the currently open window.', inputSchema: {} },
    async () => {
      try {
        const bot = await manager.waitOnline();
        if (!bot.currentWindow) return ok('No window is open.');
        bot.closeWindow(bot.currentWindow);
        return ok('Window closed.');
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'reconnect',
    {
      description: 'Disconnect (if connected) and join the server again. Useful for testing join/quit handling.',
      inputSchema: {},
    },
    async () => {
      try {
        const bot = await manager.reconnect();
        return ok(`Reconnected as ${bot.username}. cursor=${log.lastId}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'disconnect',
    {
      description: 'Leave the server and stay offline (no auto-reconnect) until reconnect is called.',
      inputSchema: {},
    },
    async () => {
      manager.disconnect();
      return ok('Disconnect requested.');
    },
  );
}
