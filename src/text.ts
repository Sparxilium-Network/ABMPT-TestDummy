import { createRequire } from 'node:module';
import type { Bot } from 'mineflayer';

const require = createRequire(import.meta.url);
// prismarine-chat is CommonJS and exports a factory bound to a registry.
const chatFactory = require('prismarine-chat') as (registry: unknown) => {
  fromNotch(value: unknown): { toString(): string };
};

const LEGACY_CODES = /§[0-9a-fk-orx]/gi;

export function stripLegacy(s: string): string {
  return s.replace(LEGACY_CODES, '');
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
