// SPDX-License-Identifier: AGPL-3.0-or-later
import { parseArgs } from 'node:util';

export interface AppConfig {
  host: string;
  port: number;
  username: string;
  /** Minecraft version string, or undefined for auto-detect. */
  version: string | undefined;
  maxMessages: number;
  reconnectDelayMs: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

export function parseConfig(argv: string[]): AppConfig {
  const { values } = parseArgs({
    args: argv,
    options: {
      host: { type: 'string', default: 'localhost' },
      port: { type: 'string', default: '25565' },
      username: { type: 'string', default: 'TestDummy' },
      version: { type: 'string' },
      'max-messages': { type: 'string', default: '500' },
      'reconnect-delay': { type: 'string', default: '3000' },
      'log-level': { type: 'string', default: 'info' },
    },
    strict: true,
    allowPositionals: false,
  });

  const port = toInt(values.port, 'port', 1, 65535);
  const maxMessages = toInt(values['max-messages'], 'max-messages', 10, 100_000);
  const reconnectDelayMs = toInt(values['reconnect-delay'], 'reconnect-delay', 0, 600_000);

  const username = values.username!;
  if (!USERNAME_RE.test(username)) {
    throw new Error(`Invalid --username "${username}": must be 3-16 chars of [A-Za-z0-9_]`);
  }

  const logLevel = values['log-level'];
  if (logLevel !== 'debug' && logLevel !== 'info' && logLevel !== 'warn' && logLevel !== 'error') {
    throw new Error(`Invalid --log-level "${logLevel}"`);
  }

  return {
    host: values.host!,
    port,
    username,
    version: values.version || undefined,
    maxMessages,
    reconnectDelayMs,
    logLevel,
  };
}

function toInt(raw: string | undefined, name: string, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Invalid --${name} "${raw}": expected integer ${min}-${max}`);
  }
  return n;
}
