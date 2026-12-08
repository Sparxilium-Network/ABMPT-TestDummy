// SPDX-License-Identifier: AGPL-3.0-or-later
import { createRequire } from 'node:module';
import type { Bot } from 'mineflayer';
import { toTaggedText, type Language, type Style } from './format.js';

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
      return json ? JSON.parse(json) : undefined;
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
