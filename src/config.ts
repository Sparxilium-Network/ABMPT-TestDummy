// SPDX-License-Identifier: AGPL-3.0-or-later
import { parseArgs } from 'node:util';
import { USERNAME_RE } from './bot-registry.js';

export interface AppConfig {
  /** Server for a bot created at startup; undefined = the AI creates bots with bot-create. */
  host: string | undefined;
  port: number;
  username: string;
  /** Minecraft version string, or undefined for auto-detect. */
  version: string | undefined;
  maxMessages: number;
  reconnectDelayMs: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  maxBots: number;
  idleTimeoutMs: number;
  /** Set in HTTP mode: where to listen. */
  http: { host: string; port: number; token: string } | undefined;
}

const MIN_TOKEN_LENGTH = 16;

export function parseConfig(argv: string[], env: NodeJS.ProcessEnv = process.env): AppConfig {
  const { values } = parseArgs({
    args: argv,
    options: {
      host: { type: 'string' },
      port: { type: 'string', default: '25565' },
      username: { type: 'string', default: 'TestDummy' },
      version: { type: 'string' },
      'max-messages': { type: 'string', default: '500' },
      'reconnect-delay': { type: 'string', default: '3000' },
      'log-level': { type: 'string', default: 'info' },
      'max-bots': { type: 'string', default: '10' },
      'idle-timeout': { type: 'string' },
      http: { type: 'boolean', default: false },
      listen: { type: 'string', default: '127.0.0.1:3308' },
    },
    strict: true,
    allowPositionals: false,
  });

  const port = toInt(values.port, 'port', 1, 65535);
  const maxMessages = toInt(values['max-messages'], 'max-messages', 10, 100_000);
  const reconnectDelayMs = toInt(values['reconnect-delay'], 'reconnect-delay', 0, 600_000);
  const maxBots = toInt(values['max-bots'], 'max-bots', 1, 100);

  const username = values.username!;
  if (!USERNAME_RE.test(username)) {
    throw new Error(`Invalid --username "${username}": must be 3-16 chars of [A-Za-z0-9_]`);
  }

  const logLevel = values['log-level'];
  if (logLevel !== 'debug' && logLevel !== 'info' && logLevel !== 'warn' && logLevel !== 'error') {
    throw new Error(`Invalid --log-level "${logLevel}"`);
  }

  let http: AppConfig['http'];
  if (values.http) {
    const token = env.ABMBT_TOKEN ?? '';
    if (token.length < MIN_TOKEN_LENGTH) {
      throw new Error(`HTTP mode needs the ABMBT_TOKEN environment variable (at least ${MIN_TOKEN_LENGTH} characters).`);
    }
    http = { ...parseListen(values.listen!), token };
  }

  // Idle bots are only reclaimed by default in the shared HTTP service; a stdio
  // process belongs to one client and ends with it.
  const idleMinutes = toInt(values['idle-timeout'] ?? (http ? '30' : '0'), 'idle-timeout', 0, 7 * 24 * 60);

  return {
    host: values.host || undefined,
    port,
    username,
    version: values.version || undefined,
    maxMessages,
    reconnectDelayMs,
    logLevel,
    maxBots,
    idleTimeoutMs: idleMinutes * 60_000,
    http,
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
