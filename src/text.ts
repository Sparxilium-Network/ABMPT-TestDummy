// SPDX-License-Identifier: AGPL-3.0-or-later
import { createRequire } from 'node:module';
import type { Bot } from 'mineflayer';
import { toTaggedText, type Language, type Style } from './format.js';
import { PAYLOAD_NBT } from './payload.js';

const require = createRequire(import.meta.url);
// prismarine-chat is CommonJS and exports a factory bound to a registry.
const chatFactory = require('prismarine-chat') as (registry: unknown) => {
  fromNotch(value: unknown): { toString(): string };
};

const { processNbtMessage } = require('prismarine-chat') as {
  processNbtMessage(msg: unknown): string | null;
};

const LEGACY_CODES = /§[0-9a-fk-orx]/gi;

export function stripLegacy(s: string): string {
  return s.replace(LEGACY_CODES, '');
}


/**
 * The JSON form of NBT loses tag types (int arrays become hex strings, bytes and
 * floats become plain numbers), but a custom click must send its payload back
 * exactly, e.g. Paper's click callback id is an int array. Walks the raw tag next to
 * the converted JSON and keeps each click event's raw payload.
 */
function attachPayloads(tag: { type: string; value: unknown }, json: unknown, depth = 0): void {
  if (depth > 64 || json === null || typeof json !== 'object') return;
  if (tag.type === 'compound') {
    const map = tag.value as Record<string, { type: string; value: unknown }>;
    for (const [key, child] of Object.entries(map)) {
      const j = (json as Record<string, unknown>)[key];
      if ((key === 'click_event' || key === 'clickEvent') && child.type === 'compound' && j && typeof j === 'object') {
        const payload = (child.value as Record<string, unknown>).payload;
        if (payload) Object.defineProperty(j, PAYLOAD_NBT, { value: payload, enumerable: false });
      }
      attachPayloads(child, j, depth + 1);
    }
  } else if (tag.type === 'list' && Array.isArray(json)) {
    const inner = tag.value as { type: string; value: unknown[] };
    inner.value.forEach((v, i) => attachPayloads({ type: inner.type, value: v }, json[i], depth + 1));
  }
}

function isNbtTag(value: unknown): value is { type: string; value: unknown } {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string' &&
    'value' in value;
}

/**
 * Returns a raw text component as plain JSON (NBT tags simplified, JSON strings
 * parsed), keeping every key the server sent. Undefined when not convertible.
 */
export function toComponentJson(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  // A prismarine-chat ChatMessage keeps the component it was built from.
  if (typeof value === 'object' && (value as { json?: unknown }).json !== undefined &&
    typeof (value as { toString?: unknown }).toString === 'function') {
    return (value as { json: unknown }).json;
  }
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  if (isNbtTag(value)) {
    try {
      const json = processNbtMessage(value);
      if (!json) return undefined;
      const parsed: unknown = JSON.parse(json);
      attachPayloads(value, parsed);
      return parsed;
    } catch {
      return undefined;
    }
  }
  return value;
}

/** The bot's language map (translation key -> format string), for tagged output. */
export function languageOf(bot: Bot | null | undefined): Language {
  return ((bot?.registry as { language?: Language } | undefined)?.language) ?? {};
}

/** Like toPlainText, but keeps colors and decorations as MiniMessage-like tags (see format.ts). */
export function toTagged(bot: Bot, value: unknown, base: Style = {}): string {
  if (value === null || value === undefined) return '';
  return toTaggedText(toComponentJson(value), languageOf(bot), base);
}

/**
 * Converts any text-ish value the protocol hands us (plain string, JSON string,
 * chat component object, NBT component) into readable plain text.
 */
export function toPlainText(bot: Bot, value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('"')) {
      try {
        return toPlainText(bot, JSON.parse(trimmed));
      } catch {
        /* not JSON, fall through */
      }
    }
    return stripLegacy(value);
  }
  if (typeof value === 'object') {
    const maybe = value as { toString?: () => string; json?: unknown };
    // Already a prismarine-chat ChatMessage.
    if (maybe.json !== undefined && typeof maybe.toString === 'function') {
      return stripLegacy(maybe.toString());
    }
    try {
      return stripLegacy(chatFactory(bot.registry).fromNotch(value).toString());
    } catch {
      return JSON.stringify(value);
    }
  }
  return String(value);
}
