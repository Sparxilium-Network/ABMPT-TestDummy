// SPDX-License-Identifier: AGPL-3.0-or-later
import { createRequire } from 'node:module';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Bot } from 'mineflayer';
import type { BotEntry, BotRegistry } from './bot-registry.js';
import type { AccountView } from './accounts.js';
import type { LogEntry } from './message-log.js';
import { languageOf, toPlainText } from './text.js';
import { describeButton, findButtons, type Button } from './click.js';
import {
  botSchema, compile, describeItem, describeWindow, entryLine, fail, formatEntries, formatSchema, ignoreCaseSchema,
  json, matchSchema, ok, round, sleep, textOptions, toMinecraftAngles, typesSchema, withTimeout,
} from './tool-kit.js';
import {
  CLICK_ACTIONS, DRAG_BUTTONS, OUTSIDE, clickPacket, dragPackets, needsCreative, sendRawClicks, type ClickAction,
} from './window-click.js';
import { registerHudTools } from './tools-hud.js';
import { registerItemTools } from './tools-items.js';
import { registerWorldTools } from './tools-world.js';
import { registerEntityTools } from './tools-entities.js';

const nbtLib = createRequire(import.meta.url)('prismarine-nbt') as {
  protos: { big: { createPacketBuffer(type: string, value: unknown): Buffer } };
};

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

export function registerTools(server: McpServer, registry: BotRegistry): void {
  registerBotTools(server, registry);
  registerHudTools(server, registry);
  registerItemTools(server, registry);
  registerWorldTools(server, registry);
  registerEntityTools(server, registry);

  server.registerTool(
    'bot-status',
    {
      description:
        'Server, connection state, position (yaw/pitch in Minecraft degrees, as in F3), health, food, oxygen, ' +
        'experience, game mode, world time, weather, spawn point and online players of a bot. ' +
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
      const angles = toMinecraftAngles(bot.entity.yaw, bot.entity.pitch);
      const sp = bot.spawnPoint;
      return json({
        ...base,
        username: bot.username,
        version: bot.version,
        position: { x: round(p.x), y: round(p.y), z: round(p.z), ...angles },
        dimension: bot.game.dimension,
        gameMode: bot.game.gameMode,
        health: bot.health,
        food: bot.food,
        foodSaturation: round(bot.foodSaturation),
        oxygen: bot.oxygenLevel ?? 20,
        experience: { level: bot.experience.level, points: bot.experience.points, progress: round(bot.experience.progress) },
        time: bot.time
          ? { timeOfDay: bot.time.timeOfDay, day: bot.time.day, isDay: bot.time.isDay, moonPhase: bot.time.moonPhase, doDaylightCycle: bot.time.doDaylightCycle }
          : null,
        weather: { raining: bot.isRaining, thunder: round(bot.thunderState) },
        spawnPoint: sp ? { x: sp.x, y: sp.y, z: sp.z } : null,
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
        'Click a slot in the currently open window (plugin GUI) the way a player does. Returns the window afterwards ' +
        'and any messages received. "click" picks the click type (plugin ClickType in brackets): left [LEFT], right ' +
        '[RIGHT], shift-left, shift-right, middle [MIDDLE], number (key 1-9, with "hotbar") [NUMBER_KEY], offhand ' +
        '(F) [SWAP_OFFHAND], drop (Q) [DROP], drop-stack (Ctrl+Q) [CONTROL_DROP], double [DOUBLE_CLICK], or drag ' +
        'across "dragSlots". slot -999 clicks outside the window (drops the cursor item). A vanilla client sends ' +
        'middle clicks only in creative mode, so they are refused in other modes unless force is true.',
      inputSchema: {
        bot: botSchema,
        slot: z.number().int().min(-999).max(200).optional().describe('Slot to click; -999 is outside the window. Not used by drag.'),
        click: z.enum([...CLICK_ACTIONS, 'drag']).optional().describe('Click type. Default left (or "button" + "shift").'),
        button: z.enum(DRAG_BUTTONS).optional().describe('Older form: left/right/middle, combined with shift. For drag: which button drags (default left).'),
        shift: z.boolean().optional().describe('Older form: shift-click with "button".'),
        hotbar: z.number().int().min(1).max(9).optional().describe('For click "number": the number key 1-9.'),
        dragSlots: z.array(z.number().int().min(0).max(200)).min(1).max(100).optional().describe('For click "drag": slots to drag across, in order.'),
        force: z.boolean().optional().describe('Send creative-only clicks (middle) in other game modes too, which a real player cannot do. Default false.'),
        waitMs: z.number().int().min(0).max(10_000).optional().describe('Wait after the click. Default 500.'),
        format: formatSchema,
      },
    },
    async ({ bot: botName, slot, click, button, shift, hotbar, dragSlots, force, waitMs, format }) => {
      try {
        const { manager, log } = registry.get(botName);
        const bot = await manager.waitOnline();
        const w = bot.currentWindow;
        if (!w) throw new Error('No window is open.');
        const action: ClickAction | 'drag' =
          click ?? (button === 'middle' ? 'middle' : `${shift ? 'shift-' : ''}${button === 'right' ? 'right' : 'left'}`);
        const dragButton = button ?? 'left';
        if (needsCreative(action, dragButton) && bot.game.gameMode !== 'creative' && !force) {
          throw new Error(
            `A vanilla client sends this click only in creative mode (the bot is in ${bot.game.gameMode}). ` +
              'Switch to creative, or pass force: true to send it anyway.',
          );
        }
        const checkSlot = (s: number) => {
          if (s !== OUTSIDE && (s < 0 || s >= w.slots.length)) {
            throw new Error(`Slot ${s} is out of range (window has ${w.slots.length} slots).`);
          }
        };
        const cursor = log.lastId;
        let done: string;
        if (action === 'drag') {
          if (!dragSlots) throw new Error('click "drag" needs dragSlots.');
          dragSlots.forEach(checkSlot);
          if (!(w as unknown as { selectedItem: unknown }).selectedItem) {
            throw new Error('Nothing on the cursor to drag. Pick an item up first (left click).');
          }
          await sendRawClicks(bot, dragPackets(dragButton, dragSlots));
          done = `Dragged (${dragButton}) across slots ${dragSlots.join(', ')}.`;
        } else {
          if (slot === undefined) throw new Error('slot is required.');
          checkSlot(slot);
          if (slot === OUTSIDE && !['left', 'right'].includes(action)) {
            throw new Error('Outside the window (-999) only takes a left or right click.');
          }
          if (action === 'number' && hotbar === undefined) throw new Error('click "number" needs hotbar (1-9).');
          const packet = clickPacket(action, slot, (hotbar ?? 1) - 1);
          if (packet.mode <= 1) {
            await bot.clickWindow(slot, packet.mouseButton, packet.mode);
          } else if (action === 'double') {
            // As the vanilla client: the first press picks up, a second press picks up again when the
            // cursor is still empty (the first one was cancelled), and the release sends "pick up all".
            await bot.clickWindow(slot, 0, 0);
            await sleep(150); // let the server correct the cursor if it cancelled the pickup
            if (!(w as unknown as { selectedItem: unknown }).selectedItem) await bot.clickWindow(slot, 0, 0);
            await sendRawClicks(bot, [packet]);
          } else {
            await sendRawClicks(bot, [packet]);
          }
          done = `Clicked slot ${slot} (${action}${action === 'number' ? ` ${hotbar}` : ''}).`;
        }
        await sleep(waitMs ?? 500);
        const { entries } = log.query({ sinceId: cursor, limit: 100 });
        return ok(
          `${done}\nwindow: ${JSON.stringify(describeWindow(bot, format), null, 2)}\nmessages:\n${formatEntries(entries, false, textOptions(bot, format))}`,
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
        await withTimeout(bot.waitForChunksToLoad(), 5000, 'Chunk loading').catch(() => {});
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

/** What both channels show of an account; never tokens or sign-in codes. */
export function accountSummary(a: AccountView) {
  return {
    alias: a.alias,
    status: a.status,
    ...(a.name ? { name: a.name, uuid: a.uuid } : {}),
    ...(a.error ? { error: a.error } : {}),
  };
}

export function describeEntry(entry: BotEntry, idleTimeoutMs: number) {
  const { manager, log } = entry;
  const { host, port, version } = manager.config;
  return {
    bot: entry.name,
    server: `${host}:${port}`,
    ...(entry.account ? { account: entry.account } : {}),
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
        'Create a test bot that joins a Minecraft server and wait until it has spawned. By default it logs in in offline ' +
        'mode with the given username. With "account" (see account-list) it logs in with that Microsoft account instead ' +
        '(works on online-mode servers) and its name is the account\'s in-game name. The name identifies the bot in ' +
        'every other tool ("bot" parameter). Bots are shared by all clients, and another client joining the same server ' +
        'with the same name kicks this bot, so pick a distinctive name.' +
        idleNote,
      inputSchema: {
        host: z.string().min(1).max(253).describe('Server host name or IP.'),
        port: z.number().int().min(1).max(65535).optional().describe('Game port. Default 25565.'),
        username: z
          .string()
          .regex(/^[A-Za-z0-9_]{3,16}$/)
          .optional()
          .describe('Player name, 3-16 chars of [A-Za-z0-9_]. Required unless "account" is given.'),
        account: z.string().max(32).optional().describe('Alias of a pool account from account-list (online-mode login).'),
        version: z.string().max(20).optional().describe('Minecraft version, e.g. "26.1". Default: auto-detect.'),
        timeoutMs: z.number().int().min(1000).max(60_000).optional().describe('How long to wait for spawn. Default 20000.'),
      },
    },
    async ({ host, port, username, version, account, timeoutMs }) => {
      let entry: BotEntry;
      try {
        entry = registry.create({ host, port: port ?? 25565, username, version, account });
      } catch (e) {
        return fail(e);
      }
      try {
        const bot = await entry.manager.waitOnline(timeoutMs ?? 20_000);
        // Chunks around the bot arrive after spawn; block tools fail until they do.
        await withTimeout(bot.waitForChunksToLoad(), 5000, 'Chunk loading').catch(() => {});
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
    'account-list',
    {
      description:
        'List the Microsoft accounts bots can join with (bot-create "account"): alias, in-game name, UUID, status and ' +
        'the bots using each one. Status "ok" means usable. Accounts are added and signed in by an admin in the desktop GUI.',
      inputSchema: {},
    },
    async () => {
      const store = registry.options.accounts;
      if (!store) return ok('The account pool is not set up on this service.');
      return json({
        accounts: store.list().map((a) => ({
          ...accountSummary(a),
          usedBy: registry.usingAccount(a.alias).map((e) => ({ bot: e.name, server: `${e.manager.config.host}:${e.manager.config.port}`, state: e.manager.state })),
        })),
      });
    },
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
