// SPDX-License-Identifier: AGPL-3.0-or-later
/** Shared schemas and helpers of the MCP tools. */
import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Bot } from 'mineflayer';
import { MESSAGE_TYPES, formatEntry, type LogEntry, type MessageLog } from './message-log.js';
import { languageOf, toPlainText, toTagged } from './text.js';
import { describeButton, findButtons } from './click.js';
import { ITEM_NAME_STYLE, LORE_STYLE, OUTPUT_FORMATS, toTaggedText, type Language, type OutputFormat } from './format.js';

export const typesSchema = z
  .array(z.enum(MESSAGE_TYPES))
  .optional()
  .describe(`Only these message types. Any of: ${MESSAGE_TYPES.join(', ')}. Omit for all.`);
export const matchSchema = z.string().max(500).optional().describe('JavaScript regular expression tested against the plain text.');
export const botSchema = z
  .string()
  .min(1)
  .max(16)
  .describe('Bot username (from bot-create / bot-list). Bots are shared by all clients of this service.');
export const ignoreCaseSchema = z.boolean().optional().describe('Case-insensitive match. Default false.');
export const formatSchema = z
  .enum(OUTPUT_FORMATS)
  .optional()
  .describe(
    'Text output. "plain" (default): no formatting. "tagged": colors and decorations as MiniMessage-like tags, ' +
      'e.g. <green><bold>Done</bold></green> (hex as <#rrggbb>; gradients show one hex tag per character; ' +
      'a literal "<" is shown as "\\<", so an unparsed MiniMessage tag in a plugin message appears as "\\<green>"). ' +
      'Item names and lore include the client defaults (custom names italic, lore dark_purple italic) unless the ' +
      'plugin overrides them. Regex matching always uses the plain text.',
  );

export function ok(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] };
}

export function fail(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

export function json(value: unknown): CallToolResult {
  return ok(JSON.stringify(value, null, 2));
}

export function compile(match: string | undefined, ignoreCase: boolean | undefined): RegExp | undefined {
  if (match === undefined || match === '') return undefined;
  try {
    return new RegExp(match, ignoreCase ? 'i' : '');
  } catch (e) {
    throw new Error(`Invalid regular expression "${match}": ${(e as Error).message}`);
  }
}

export interface TextOptions {
  format: OutputFormat;
  lang: Language;
}

export const PLAIN: TextOptions = { format: 'plain', lang: {} };

export function textOptions(bot: Bot | null | undefined, format: OutputFormat | undefined): TextOptions {
  return format === 'tagged' ? { format, lang: languageOf(bot) } : PLAIN;
}

/** The entry line, with tagged text rendered from the stored component when asked for, and one line per button. */
export function entryLine(e: LogEntry, opts: TextOptions): string {
  const line = opts.format !== 'tagged'
    ? formatEntry(e)
    : formatEntry(e, e.json !== undefined ? toTaggedText(e.json, opts.lang) : e.text.replace(/</g, '\\<'));
  if (e.json === undefined) return line;
  const buttons = findButtons(e.json, opts.lang);
  return buttons.length === 0
    ? line
    : `${line}\n${buttons.map((b) => `    button ${describeButton(b, opts.lang, opts.format)}`).join('\n')}`;
}

export function formatEntries(entries: LogEntry[], includeJson: boolean, opts: TextOptions = PLAIN): string {
  if (entries.length === 0) return '(no messages)';
  return entries
    .map((e) => (includeJson && e.json !== undefined ? `${entryLine(e, opts)}\n    json: ${JSON.stringify(e.json)}` : entryLine(e, opts)))
    .join('\n');
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function round(n: number): number {
  return Math.round(n * 100) / 100;
}

export function describeItem(bot: Bot, item: NonNullable<Bot['inventory']['slots'][number]>, format: OutputFormat = 'plain') {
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

export function describeWindow(bot: Bot, format: OutputFormat = 'plain') {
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


/** Text in the requested output format. */
export function render(bot: Bot, value: unknown, format: OutputFormat | undefined, base?: Parameters<typeof toTagged>[2]): string {
  return format === 'tagged' ? toTagged(bot, value, base) : toPlainText(bot, value);
}

export const coord = z.number().int().min(-30_000_000).max(30_000_000);
export const settleSchema = z
  .number()
  .int()
  .min(0)
  .max(10_000)
  .optional()
  .describe('How long to collect messages / wait for a window afterwards. Default 1000.');

/** mineflayer yaw/pitch (radians, its own convention) -> Minecraft degrees as shown by F3 and /tp. */
export function toMinecraftAngles(yaw: number, pitch: number): { yaw: number; pitch: number } {
  let y = 180 - (yaw * 180) / Math.PI;
  y = ((((y + 180) % 360) + 360) % 360) - 180;
  return { yaw: round(y), pitch: round((-pitch * 180) / Math.PI) };
}

/** Minecraft degrees -> mineflayer radians. */
export function fromMinecraftAngles(yaw: number, pitch: number): { yaw: number; pitch: number } {
  return { yaw: ((180 - yaw) * Math.PI) / 180, pitch: (-pitch * Math.PI) / 180 };
}

export interface Point {
  x: number;
  y: number;
  z: number;
}

/** Distance from a point to the nearest point of an axis-aligned box. */
export function distanceToBox(p: Point, min: Point, max: Point): number {
  const dx = Math.max(min.x - p.x, 0, p.x - max.x);
  const dy = Math.max(min.y - p.y, 0, p.y - max.y);
  const dz = Math.max(min.z - p.z, 0, p.z - max.z);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** The bot's eye position. */
export function eyeOf(bot: Bot): Point {
  const p = bot.entity.position;
  return { x: p.x, y: p.y + (bot.entity.height ?? 1.8) * 0.9, z: p.z };
}

const MOVE_HINT = 'The bot does not walk: teleport it closer first, e.g. run-command "tp <bot> <x> <y> <z>".';

/** Vanilla reach: blocks 4.5 (creative 5), entities 3 (creative 5); the server allows a little more. */
export function checkReach(bot: Bot, min: Point, max: Point, kind: 'block' | 'entity', what: string): number {
  const creative = bot.game.gameMode === 'creative';
  const limit = kind === 'block' ? (creative ? 5 : 4.5) : creative ? 5 : 3;
  const d = distanceToBox(eyeOf(bot), min, max);
  if (d > limit) throw new Error(`${what} is ${round(d)} blocks away; the bot reaches ${limit}. ${MOVE_HINT}`);
  return round(d);
}

export { MOVE_HINT };

/** The window opened by an action, if it changed. */
export function windowChange(bot: Bot, before: unknown, format: OutputFormat | undefined): string {
  const w = bot.currentWindow;
  if (!w || w === before) return '';
  return `\nwindow opened: ${JSON.stringify(describeWindow(bot, format), null, 2)}`;
}

/** Waits settleMs, then lists the messages received since cursor. */
export async function collect(bot: Bot, log: MessageLog, cursor: number, settleMs: number | undefined, format: OutputFormat | undefined): Promise<string> {
  await sleep(settleMs ?? 1000);
  const { entries } = log.query({ sinceId: cursor, limit: 100 });
  return `messages:\n${formatEntries(entries, false, textOptions(bot, format))}`;
}

/** Rejects when p takes longer than ms; a later rejection of p is ignored. */
export async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  p.catch(() => {}); // a late rejection after the timeout is not an error of this call
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms} ms.`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
