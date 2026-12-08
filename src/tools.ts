// SPDX-License-Identifier: AGPL-3.0-or-later
import { createRequire } from 'node:module';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Bot } from 'mineflayer';
import type { BotEntry, BotRegistry } from './bot-registry.js';
import { MESSAGE_TYPES, formatEntry, type LogEntry } from './message-log.js';
import { languageOf, toPlainText, toTagged } from './text.js';
import { describeButton, findButtons, type Button } from './click.js';
import { ITEM_NAME_STYLE, LORE_STYLE, OUTPUT_FORMATS, toTaggedText, type Language, type OutputFormat } from './format.js';

const nbtLib = createRequire(import.meta.url)('prismarine-nbt') as {
  protos: { big: { createPacketBuffer(type: string, value: unknown): Buffer } };
};

const typesSchema = z
  .array(z.enum(MESSAGE_TYPES))
  .optional()
  .describe(`Only these message types. Any of: ${MESSAGE_TYPES.join(', ')}. Omit for all.`);
const matchSchema = z.string().max(500).optional().describe('JavaScript regular expression tested against the plain text.');
const botSchema = z
  .string()
  .min(1)
  .max(16)
  .describe('Bot username (from bot-create / bot-list). Bots are shared by all clients of this service.');
const ignoreCaseSchema = z.boolean().optional().describe('Case-insensitive match. Default false.');
const formatSchema = z
  .enum(OUTPUT_FORMATS)
  .optional()
  .describe(
    'Text output. "plain" (default): no formatting. "tagged": colors and decorations as MiniMessage-like tags, ' +
      'e.g. <green><bold>Done</bold></green> (hex as <#rrggbb>; gradients show one hex tag per character; ' +
      'a literal "<" is shown as "\\<", so an unparsed MiniMessage tag in a plugin message appears as "\\<green>"). ' +
      'Item names and lore include the client defaults (custom names italic, lore dark_purple italic) unless the ' +
      'plugin overrides them. Regex matching always uses the plain text.',
  );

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

interface TextOptions {
  format: OutputFormat;
  lang: Language;
}

const PLAIN: TextOptions = { format: 'plain', lang: {} };

function textOptions(bot: Bot | null | undefined, format: OutputFormat | undefined): TextOptions {
  return format === 'tagged' ? { format, lang: languageOf(bot) } : PLAIN;
}

/** The entry line, with tagged text rendered from the stored component when asked for, and one line per button. */
function entryLine(e: LogEntry, opts: TextOptions): string {
  const line = opts.format !== 'tagged'
    ? formatEntry(e)
    : formatEntry(e, e.json !== undefined ? toTaggedText(e.json, opts.lang) : e.text.replace(/</g, '\\<'));
  if (e.json === undefined) return line;
  const buttons = findButtons(e.json, opts.lang);
  return buttons.length === 0
    ? line
    : `${line}\n${buttons.map((b) => `    button ${describeButton(b, opts.lang, opts.format)}`).join('\n')}`;
}

function varint(n: number): Buffer {
  const bytes: number[] = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    bytes.push(b);
  } while (n !== 0);
  return Buffer.from(bytes);
}

/**
 * Sends serverbound custom_click_action (1.21.6+). Written by hand: the payload is a
 * length-prefixed optional network NBT tag (TAG_End when absent), which the protocol
 * definition in minecraft-data describes as option + NBT, and the server rejects that.
 */
function sendCustomClick(bot: Bot, id: string, payload: unknown, payloadNbt?: unknown): void {
  const protocol = (bot.registry as unknown as {
    protocol?: { play?: { toServer?: { types?: { packet?: unknown } } } };
  }).protocol;
  const packet = protocol?.play?.toServer?.types?.packet as
    | [string, [{ type: [string, { mappings: Record<string, string> }] }]]
    | undefined;
  const mappings = packet?.[1]?.[0]?.type?.[1]?.mappings ?? {};
  const hex = Object.entries(mappings).find(([, name]) => name === 'custom_click_action')?.[0];
  if (hex === undefined) throw new Error(`Custom click actions need Minecraft 1.21.6 or later (bot version ${bot.version}).`);
  const nbt = payload === undefined
    ? Buffer.from([0]) // TAG_End: no payload
    : (nbtLib.protos.big.createPacketBuffer('anonymousNbt', payloadNbt ?? toNbt(payload)) as Buffer);
  const idBytes = Buffer.from(id, 'utf8');
  bot._client.writeRaw(Buffer.concat([varint(Number(hex)), varint(idBytes.length), idBytes, varint(nbt.length), nbt]));
}

/** NBT tag rebuilt from a JSON payload; used only when the original tag was not kept (JSON components). */
function toNbt(v: unknown): { type: string; value: unknown } {
  if (typeof v === 'string') return { type: 'string', value: v };
  if (typeof v === 'boolean') return { type: 'byte', value: v ? 1 : 0 };
  if (typeof v === 'number') return Number.isInteger(v) ? { type: 'int', value: v } : { type: 'double', value: v };
  if (Array.isArray(v)) {
    const items = v.map(toNbt);
    return { type: 'list', value: { type: items[0]?.type ?? 'end', value: items.map((i) => i.value) } };
  }
  if (typeof v === 'object' && v !== null) {
    const value: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) value[k] = toNbt(x);
    return { type: 'compound', value };
  }
  return { type: 'string', value: String(v) };
}

function formatEntries(entries: LogEntry[], includeJson: boolean, opts: TextOptions = PLAIN): string {
  if (entries.length === 0) return '(no messages)';
  return entries
    .map((e) => (includeJson && e.json !== undefined ? `${entryLine(e, opts)}\n    json: ${JSON.stringify(e.json)}` : entryLine(e, opts)))
    .join('\n');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function describeItem(bot: Bot, item: NonNullable<Bot['inventory']['slots'][number]>, format: OutputFormat = 'plain') {
  const lore = item.customLore;
  const tagged = format === 'tagged';
  const name = (v: unknown) => (tagged ? toTagged(bot, v, ITEM_NAME_STYLE) : toPlainText(bot, v));
  const line = (v: unknown) => (tagged ? toTagged(bot, v, LORE_STYLE) : toPlainText(bot, v));
  return {
    slot: item.slot,
    name: item.name,
    count: item.count,
    displayName: item.customName ? name(item.customName) : item.displayName,
    ...(lore ? { lore: (Array.isArray(lore) ? lore : [lore]).map(line) } : {}),
  };
}

function describeWindow(bot: Bot, format: OutputFormat = 'plain') {
  const w = bot.currentWindow;
  if (!w) return null;
  const containerSlots = w.inventoryStart;
  return {
    id: w.id,
    type: String(w.type),
    title: format === 'tagged' ? toTagged(bot, w.title) : toPlainText(bot, w.title),
    containerSlots,
    items: w.slots
      .slice(0, containerSlots)
      .filter((i): i is NonNullable<typeof i> => i !== null)
      .map((i) => describeItem(bot, i, format)),
  };
}

export function registerTools(server: McpServer, registry: BotRegistry): void {
  registerBotTools(server, registry);

  server.registerTool(
    'bot-status',
    {
      description:
        'Server, connection state, position, health, game mode and online players of a bot. ' +
        'Also returns lastMessageId, usable as sinceId for read-chat / wait-for-message.',
      inputSchema: { bot: botSchema },
    },
    async ({ bot: botName }) => {
      let entry: BotEntry;
      try {
        entry = registry.get(botName);
      } catch (e) {
        return fail(e);
      }
      const { manager } = entry;
      const bot = manager.current;
      const base = describeEntry(entry, registry.options.idleTimeoutMs);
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
      inputSchema: { bot: botSchema, message: z.string().min(1).max(256) },
    },
    async ({ bot: botName, message }) => {
      try {
        const { manager, log } = registry.get(botName);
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
        bot: botSchema,
        command: z.string().min(1).max(256).describe('Command, with or without the leading "/".'),
        expect: matchSchema,
        ignoreCase: ignoreCaseSchema,
        timeoutMs: z.number().int().min(100).max(60_000).optional().describe('Max wait for "expect". Default 5000.'),
        settleMs: z.number().int().min(0).max(10_000).optional().describe('Extra collection time. Default 500 with expect, 1500 without.'),
        types: typesSchema,
        format: formatSchema,
      },
    },
    async ({ bot: botName, command, expect, ignoreCase, timeoutMs, settleMs, types, format }) => {
      try {
        const { manager, log } = registry.get(botName);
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
        const result = ok(`${header} cursor=${cursor}\n${formatEntries(entries, false, textOptions(bot, format))}${tail}`);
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
        bot: botSchema,
        sinceId: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional().describe('Default 50.'),
        types: typesSchema,
        match: matchSchema,
        ignoreCase: ignoreCaseSchema,
        includeJson: z.boolean().optional().describe('Also return the raw chat component JSON. Default false.'),
        format: formatSchema,
      },
    },
    async ({ bot: botName, sinceId, limit, types, match, ignoreCase, includeJson, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const pattern = compile(match, ignoreCase);
        const { entries, lastId, truncated } = log.query({ sinceId, types, pattern, limit: limit ?? 50 });
        const tail = truncated ? '\n(more entries available)' : '';
        const opts = textOptions(manager.current, format);
        return ok(`lastId=${lastId}\n${formatEntries(entries, includeJson ?? false, opts)}${tail}`);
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
        bot: botSchema,
        match: z.string().min(1).max(500).describe('JavaScript regular expression tested against the plain text.'),
        ignoreCase: ignoreCaseSchema,
        sinceId: z.number().int().min(0).optional(),
        types: typesSchema,
        timeoutMs: z.number().int().min(100).max(120_000).optional().describe('Default 10000.'),
        format: formatSchema,
      },
    },
    async ({ bot: botName, match, ignoreCase, sinceId, types, timeoutMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const pattern = compile(match, ignoreCase)!;
        const timeout = timeoutMs ?? 10_000;
        const entry = await log.waitFor({ sinceId: sinceId ?? log.lastId, types, pattern }, timeout);
        if (!entry) return fail(new Error(`No message matched /${pattern.source}/ within ${timeout} ms.`));
        return ok(entryLine(entry, textOptions(manager.current, format)));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'click-chat',
    {
      description:
        'Click a button in a received chat message, as a player would: run_command runs the command, custom sends ' +
        'the custom click action to the server, suggest_command / shift-click insertion only fill the chat box ' +
        '(sent only with send: true), open_url and copy_to_clipboard are only reported. Messages with buttons are ' +
        'listed by read-chat / run-command with lines like `button [1] "Accept" run_command /trade accept`. ' +
        'Without button and index, lists the buttons of the message. Returns the messages received afterwards.',
      inputSchema: {
        bot: botSchema,
        messageId: z.number().int().min(1).describe('Message id (#n) from read-chat, run-command or wait-for-message.'),
        button: z.string().min(1).max(200).optional().describe('Part of the button text (case-insensitive).'),
        index: z.number().int().min(1).optional().describe('Button number [n] in the message; picks among several matches.'),
        shift: z.boolean().optional().describe('Shift-click: use the insertion text instead of the click action. Default false.'),
        send: z.boolean().optional().describe('For suggest_command and insertion: also send the text. Default false.'),
        append: z.string().max(256).optional().describe('Text appended to a suggested command or insertion before sending.'),
        settleMs: z.number().int().min(0).max(10_000).optional().describe('How long to collect messages afterwards. Default 1000.'),
        format: formatSchema,
      },
    },
    async ({ bot: botName, messageId, button, index, shift, send, append, settleMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const entry = log.get(messageId);
        if (!entry) throw new Error(`Message #${messageId} is not in the log (wrong id, or already trimmed).`);
        const opts = textOptions(manager.current, format);
        const lang = languageOf(manager.current);
        const buttons = entry.json !== undefined ? findButtons(entry.json, lang) : [];
        const list = (bs: Button[]) => bs.map((b) => describeButton(b, opts.lang, opts.format)).join('\n');
        if (buttons.length === 0) throw new Error(`Message #${messageId} has no buttons.`);
        if (button === undefined && index === undefined) return ok(`Buttons of #${messageId}:\n${list(buttons)}`);

        let target: Button | undefined;
        if (index !== undefined) {
          target = buttons[index - 1];
          if (!target) throw new Error(`Message #${messageId} has no button [${index}]. Buttons:\n${list(buttons)}`);
          if (button !== undefined && !target.text.toLowerCase().includes(button.toLowerCase())) {
            throw new Error(`Button [${index}] does not contain "${button}". Buttons:\n${list(buttons)}`);
          }
        } else {
          const found = buttons.filter((b) => b.text.toLowerCase().includes(button!.toLowerCase()));
          if (found.length === 0) throw new Error(`No button of #${messageId} contains "${button}". Buttons:\n${list(buttons)}`);
          if (found.length > 1) throw new Error(`Several buttons contain "${button}"; pass index. Matches:\n${list(found)}`);
          target = found[0];
        }

        const bot = await manager.waitOnline();
        const cursor = log.lastId;
        let did: string;
        const sendText = (text: string, what: string): string => {
          if (!send) return `${what} would put ${JSON.stringify(text)} into the chat box (not sent; pass send: true to send it).`;
          const full = text + (append ?? '');
          if (full.length > 256) throw new Error('The text to send is longer than 256 characters.');
          bot.chat(full);
          return `${what}: sent ${JSON.stringify(full)}.`;
        };
        if (shift) {
          if (target.insertion === undefined) throw new Error(`Button [${target.index}] has no insertion text.`);
          did = sendText(target.insertion, 'Shift-click');
        } else {
          switch (target.action) {
            case 'run_command': {
              const command = (target.value ?? '').replace(/^\//, '');
              bot.chat(`/${command}`);
              did = `Ran /${command}.`;
              break;
            }
            case 'suggest_command':
              did = sendText(target.value ?? '', 'suggest_command');
              break;
            case 'custom': {
              if (!target.value) throw new Error('The custom click action has no id.');
              sendCustomClick(bot, target.value, target.payload, target.payloadNbt);
              did = `Sent custom click action ${target.value}${target.payload === undefined ? '' : ` with payload ${JSON.stringify(target.payload)}`}.`;
              break;
            }
            case 'open_url':
            case 'copy_to_clipboard':
              return ok(`Button [${target.index}] is ${target.action} ${JSON.stringify(target.value ?? '')}; it only acts on the client, nothing was sent.`);
            case undefined:
              throw new Error(`Button [${target.index}] has no click action${target.insertion !== undefined ? ' (it has an insertion: use shift: true)' : ''}.`);
            default:
              throw new Error(`Click action "${target.action}" is not supported.`);
          }
        }

        await sleep(settleMs ?? 1000);
        const { entries } = log.query({ sinceId: cursor, limit: 100 });
        return ok(`Clicked [${target.index}] "${target.text.trim()}". ${did} cursor=${cursor}\n${formatEntries(entries, false, opts)}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'list-inventory',
    {
      description: 'List the bot\'s inventory items with slot numbers, custom names and lore.',
      inputSchema: { bot: botSchema, format: formatSchema },
    },
    async ({ bot: botName, format }) => {
      try {
        const { manager } = registry.get(botName);
        const bot = await manager.waitOnline();
        const items = bot.inventory.slots
          .filter((i): i is NonNullable<typeof i> => i !== null)
          .map((i) => describeItem(bot, i, format));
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
      inputSchema: { bot: botSchema, format: formatSchema },
    },
    async ({ bot: botName, format }) => {
      try {
        const { manager } = registry.get(botName);
        const bot = await manager.waitOnline();
        const w = describeWindow(bot, format);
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
        bot: botSchema,
        slot: z.number().int().min(0).max(200),
        button: z.enum(['left', 'right']).optional().describe('Default left.'),
        shift: z.boolean().optional().describe('Shift-click. Default false.'),
        waitMs: z.number().int().min(0).max(10_000).optional().describe('Wait after the click. Default 500.'),
        format: formatSchema,
      },
    },
    async ({ bot: botName, slot, button, shift, waitMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const w = bot.currentWindow;
        if (!w) throw new Error('No window is open.');
        if (slot >= w.slots.length) throw new Error(`Slot ${slot} is out of range (window has ${w.slots.length} slots).`);
        const cursor = log.lastId;
        await bot.clickWindow(slot, button === 'right' ? 1 : 0, shift ? 1 : 0);
        await sleep(waitMs ?? 500);
        const { entries } = log.query({ sinceId: cursor, limit: 100 });
        return ok(
          `Clicked slot ${slot}.\nwindow: ${JSON.stringify(describeWindow(bot, format), null, 2)}\nmessages:\n${formatEntries(entries, false, textOptions(bot, format))}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'close-window',
    { description: 'Close the currently open window.', inputSchema: { bot: botSchema } },
    async ({ bot: botName }) => {
      try {
        const { manager, log } = registry.get(botName);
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
      inputSchema: { bot: botSchema },
    },
    async ({ bot: botName }) => {
      try {
        const { manager, log } = registry.get(botName);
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
      inputSchema: { bot: botSchema },
    },
    async ({ bot: botName }) => {
      try {
        const { manager } = registry.get(botName);
        manager.disconnect();
        return ok('Disconnect requested. The bot stays in bot-list; use bot-remove to delete it.');
      } catch (e) {
        return fail(e);
      }
    },
  );
}

function describeEntry(entry: BotEntry, idleTimeoutMs: number) {
  const { manager, log } = entry;
  const { host, port, version } = manager.config;
  return {
    bot: entry.name,
    server: `${host}:${port}`,
    ...(version ? { version } : {}),
    state: manager.state,
    lastMessageId: log.lastId,
    lastError: manager.lastError,
    lastDisconnectReason: manager.lastDisconnectReason,
    createdAt: new Date(entry.createdAt).toISOString(),
    lastUsed: new Date(entry.lastUsed).toISOString(),
    ...(idleTimeoutMs > 0 ? { removedIfIdleUntil: new Date(entry.lastUsed + idleTimeoutMs).toISOString() } : {}),
  };
}

function registerBotTools(server: McpServer, registry: BotRegistry): void {
  const idle = registry.options.idleTimeoutMs;
  const idleNote =
    idle > 0 ? ` Bots with no tool call for ${Math.round(idle / 60_000)} min are removed automatically.` : '';

  server.registerTool(
    'bot-create',
    {
      description:
        'Create a test bot that joins a Minecraft server (offline-mode login) and wait until it has spawned. ' +
        'The username identifies the bot in every other tool ("bot" parameter). Bots are shared by all clients, and ' +
        'another client joining the same server with the same name kicks this bot, so pick a distinctive name.' +
        idleNote,
      inputSchema: {
        host: z.string().min(1).max(253).describe('Server host name or IP.'),
        port: z.number().int().min(1).max(65535).optional().describe('Game port. Default 25565.'),
        username: z.string().regex(/^[A-Za-z0-9_]{3,16}$/).describe('Player name, 3-16 chars of [A-Za-z0-9_].'),
        version: z.string().max(20).optional().describe('Minecraft version, e.g. "26.1". Default: auto-detect.'),
        timeoutMs: z.number().int().min(1000).max(60_000).optional().describe('How long to wait for spawn. Default 20000.'),
      },
    },
    async ({ host, port, username, version, timeoutMs }) => {
      let entry: BotEntry;
      try {
        entry = registry.create({ host, port: port ?? 25565, username, version });
      } catch (e) {
        return fail(e);
      }
      try {
        await entry.manager.waitOnline(timeoutMs ?? 20_000);
        return json(describeEntry(entry, idle));
      } catch (e) {
        // Do not leave a bot retrying in the background after a failed create.
        const detail = describeEntry(entry, idle);
        registry.remove(entry.name, 'create failed');
        return fail(new Error(`${(e as Error).message} The bot was removed. Details: ${JSON.stringify(detail)}`));
      }
    },
  );

  server.registerTool(
    'bot-list',
    {
      description: 'List all bots of this service with server, state and last activity.' + idleNote,
      inputSchema: {},
    },
    async () =>
      json({
        maxBots: registry.options.maxBots,
        idleTimeoutMinutes: idle > 0 ? Math.round(idle / 60_000) : null,
        bots: registry.list().map((e) => describeEntry(e, idle)),
      }),
  );

  server.registerTool(
    'bot-remove',
    {
      description: 'Disconnect a bot and delete it together with its message log.',
      inputSchema: { bot: z.string().min(1).max(16).describe('Bot username.') },
    },
    async ({ bot }) =>
      registry.remove(bot) ? ok(`Removed ${bot}.`) : fail(new Error(`No bot named "${bot}".`)),
  );
}
