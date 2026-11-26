// SPDX-License-Identifier: AGPL-3.0-or-later
import { parseArgs } from 'node:util';

export interface AppConfig {
  /** Address the HTTP service listens on. */
  listen: { host: string; port: number };
  /** Bearer token clients must send (from the ABMBT_TOKEN environment variable). */
  token: string;
  maxBots: number;
  /** Remove a bot after this long without any tool call. 0 = never. */
  idleTimeoutMs: number;
  maxMessages: number;
  reconnectDelayMs: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

const MIN_TOKEN_LENGTH = 16;

export function parseConfig(argv: string[], env: NodeJS.ProcessEnv = process.env): AppConfig {
  const { values } = parseArgs({
    args: argv,
    options: {
      listen: { type: 'string', default: '127.0.0.1:3308' },
      'max-bots': { type: 'string', default: '10' },
      'idle-timeout': { type: 'string', default: '30' },
      'max-messages': { type: 'string', default: '500' },
      'reconnect-delay': { type: 'string', default: '3000' },
      'log-level': { type: 'string', default: 'info' },
    },
    strict: true,
    allowPositionals: false,
  });

  const token = env.ABMBT_TOKEN ?? '';
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`Set the ABMBT_TOKEN environment variable (at least ${MIN_TOKEN_LENGTH} characters).`);
  }

  const logLevel = values['log-level'];
  if (logLevel !== 'debug' && logLevel !== 'info' && logLevel !== 'warn' && logLevel !== 'error') {
    throw new Error(`Invalid --log-level "${logLevel}"`);
  }

  return {
    listen: parseListen(values.listen!),
    token,
    maxBots: toInt(values['max-bots'], 'max-bots', 1, 100),
    idleTimeoutMs: toInt(values['idle-timeout'], 'idle-timeout', 0, 7 * 24 * 60) * 60_000,
    maxMessages: toInt(values['max-messages'], 'max-messages', 10, 100_000),
    reconnectDelayMs: toInt(values['reconnect-delay'], 'reconnect-delay', 0, 600_000),
    logLevel,
  };
}

function parseListen(raw: string): { host: string; port: number } {
  const i = raw.lastIndexOf(':');
  if (i <= 0) throw new Error(`Invalid --listen "${raw}": expected host:port`);
  let host = raw.slice(0, i);
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return { host, port: toInt(raw.slice(i + 1), 'listen', 1, 65535) };
}

function toInt(raw: string | undefined, name: string, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Invalid --${name} "${raw}": expected integer ${min}-${max}`);
  }
  return n;
}
