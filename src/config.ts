// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parsePatches, type PatchName } from './patches.js';

export interface AppConfig {
  /** Address the HTTP service listens on. */
  listen: { host: string; port: number };
  /** Bearer token clients must send. */
  token: string;
  maxBots: number;
  /** Remove a bot after this long without any tool call. 0 = never. */
  idleTimeoutMs: number;
  maxMessages: number;
  reconnectDelayMs: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  /** Optional upstream fixes to apply (src/patches.ts). */
  patches: PatchName[];
  /** Admin channel over SSH (src/admin-ssh.ts); undefined = off. */
  adminSsh?: { host: string; port: number; dir: string };
  /** Folder of the account pool (src/accounts.ts); undefined = off. */
  accountsDir?: string;
}

/** Format version of config.conf this build understands (deploy/setup.sh upgrades older files). */
export const CONFIG_VERSION = 2;
const MIN_TOKEN_LENGTH = 16;

/** Settings that may appear in config.conf, with their defaults. CLI options of the same name override them. */
const SETTINGS = {
  'idle-timeout': '30',
  'max-bots': '10',
  'max-messages': '500',
  'reconnect-delay': '3000',
  'log-level': 'info',
  patches: '',
} as const;
type Setting = keyof typeof SETTINGS;

export interface Sources {
  env?: NodeJS.ProcessEnv;
  readFile?: (path: string) => string;
}

export function parseConfig(argv: string[], sources: Sources = {}): AppConfig {
  const env = sources.env ?? process.env;
  const readFile = sources.readFile ?? ((p: string) => readFileSync(p, 'utf8'));

  const { values } = parseArgs({
    args: argv,
    options: {
      config: { type: 'string' },
      'token-file': { type: 'string' },
      listen: { type: 'string', default: '127.0.0.1:3400' },
      'idle-timeout': { type: 'string' },
      'max-bots': { type: 'string' },
      'max-messages': { type: 'string' },
      'reconnect-delay': { type: 'string' },
      'log-level': { type: 'string' },
      patches: { type: 'string' },
      'admin-ssh-listen': { type: 'string' },
      'admin-ssh-dir': { type: 'string' },
      'accounts-dir': { type: 'string' },
    },
    strict: true,
    allowPositionals: false,
  });

  const fromFile = values.config ? parseConfigFile(readFile(values.config), values.config) : {};
  const get = (key: Setting): string => values[key] ?? fromFile[key] ?? SETTINGS[key];

  const token = readToken(values['token-file'], env, readFile);

  const logLevel = get('log-level');
  if (logLevel !== 'debug' && logLevel !== 'info' && logLevel !== 'warn' && logLevel !== 'error') {
    throw new Error(`Invalid log-level "${logLevel}"`);
  }

  return {
    listen: parseListen(values.listen!),
    token,
    maxBots: toInt(get('max-bots'), 'max-bots', 1, 100),
    idleTimeoutMs: toInt(get('idle-timeout'), 'idle-timeout', 0, 7 * 24 * 60) * 60_000,
    maxMessages: toInt(get('max-messages'), 'max-messages', 10, 100_000),
    reconnectDelayMs: toInt(get('reconnect-delay'), 'reconnect-delay', 0, 600_000),
    logLevel,
    patches: parsePatches(get('patches')),
    ...adminSsh(values['admin-ssh-listen'] ?? env.TESTDUMMY_ADMIN_SSH_LISTEN, values['admin-ssh-dir'] ?? env.TESTDUMMY_ADMIN_SSH_DIR),
    ...accountsDir(values['accounts-dir'] ?? env.TESTDUMMY_ACCOUNTS_DIR),
  };
}

/** The account pool is on when a folder is given (deploy/docker-compose.yml sets TESTDUMMY_ACCOUNTS_DIR). */
function accountsDir(dir: string | undefined): Pick<AppConfig, 'accountsDir'> {
  return dir ? { accountsDir: dir } : {};
}

/**
 * The admin SSH channel is on only when a listen address is given, by option or by the
 * environment (deploy/docker-compose.ssh.yml sets TESTDUMMY_ADMIN_SSH_LISTEN).
 */
function adminSsh(listen: string | undefined, dir: string | undefined): Pick<AppConfig, 'adminSsh'> {
  if (!listen) return {};
  return { adminSsh: { ...parseListen(listen, 'admin-ssh-listen'), dir: dir || '/ssh' } };
}

/**
 * config.conf: `key=value` lines, `#` comments. Unknown keys are errors so a
 * typo does not silently fall back to a default.
 */
export function parseConfigFile(text: string, name = 'config.conf'): Partial<Record<Setting, string>> {
  const out: Partial<Record<Setting, string>> = {};
  let version: number | undefined;
  text.split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) return;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) throw new Error(`${name}:${i + 1}: expected key=value`);
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key === 'config.version') {
      version = Number(value);
      return;
    }
    if (!(key in SETTINGS)) throw new Error(`${name}:${i + 1}: unknown setting "${key}"`);
    out[key as Setting] = value;
  });
  if (version !== undefined && (!Number.isInteger(version) || version < 1)) {
    throw new Error(`${name}: config.version must be a positive integer`);
  }
  if (version !== undefined && version > CONFIG_VERSION) {
    throw new Error(`${name} is version ${version}, newer than this build understands (${CONFIG_VERSION}). Rebuild the image.`);
  }
  return out;
}

/** The token comes from a secrets file (deployment) or ABMPT_TESTDUMMY_TOKEN (local development). */
function readToken(file: string | undefined, env: NodeJS.ProcessEnv, readFile: (p: string) => string): string {
  let token: string;
  let source: string;
  if (file) {
    try {
      token = readFile(file).trim();
    } catch (e) {
      throw new Error(`Cannot read token file ${file}: ${(e as Error).message}`);
    }
    source = file;
  } else {
    token = env.ABMPT_TESTDUMMY_TOKEN ?? '';
    source = 'ABMPT_TESTDUMMY_TOKEN';
  }
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`The token from ${source} is missing or shorter than ${MIN_TOKEN_LENGTH} characters.`);
  }
  return token;
}

function parseListen(raw: string, option = 'listen'): { host: string; port: number } {
  const i = raw.lastIndexOf(':');
  if (i <= 0) throw new Error(`Invalid --${option} "${raw}": expected host:port`);
  let host = raw.slice(0, i);
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return { host, port: toInt(raw.slice(i + 1), option, 1, 65535) };
}

function toInt(raw: string | undefined, name: string, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Invalid ${name} "${raw}": expected integer ${min}-${max}`);
  }
  return n;
}
