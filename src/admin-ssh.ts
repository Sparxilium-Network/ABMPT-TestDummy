// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Admin channel over SSH, for the desktop GUI (ABMPT-GUI) and other admin tools.
// Off unless --admin-ssh-listen is given and <dir>/admin_keys holds at least one supported key
// (both set up by deploy/setup.sh). The rules follow ABMPT's SSH channel:
//  - key exchange mlkem768x25519-sha256 only (ML-KEM-768 + X25519 hybrid), ciphers
//    chacha20-poly1305 / aes256-gcm, no compression; strict kex (Terrapin) is added by ssh2;
//  - host key Ed25519 (<dir>/host_ed25519, created by setup.sh);
//  - client login by public key only: Ed25519, ECDSA P-384 or P-521 from <dir>/admin_keys,
//    re-read on every login so removing a key takes effect without a restart;
//  - one subsystem, `testdummy-admin`, carrying MCP JSON-RPC (newline-delimited, as over stdio).
//    Shell, exec, pty, env, X11, agent and all forwarding are refused (ssh2 rejects any request
//    without a listener, and none are registered for them).
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ssh2 from 'ssh2';
import type { Connection, ParsedKey, PublicKeyAuthContext, AuthContext, ServerChannel } from 'ssh2';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Logger } from './logger.js';

const { Server, utils } = ssh2;

/** Subsystem name the GUI requests. */
export const ADMIN_SUBSYSTEM = 'testdummy-admin';
export const HOST_KEY_FILE = 'host_ed25519';
export const ADMIN_KEYS_FILE = 'admin_keys';

const KEX = ['mlkem768x25519-sha256'];
const CIPHERS = ['chacha20-poly1305@openssh.com', 'aes256-gcm@openssh.com'];
// Not used with the AEAD ciphers above; ssh2 needs a non-empty list.
const MACS = ['hmac-sha2-512-etm@openssh.com', 'hmac-sha2-256-etm@openssh.com'];
const SUPPORTED_KEY_TYPES = new Set(['ssh-ed25519', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521']);

const MAX_CONNECTIONS = 8;
const MAX_AUTH_ATTEMPTS = 3;
const MAX_SESSIONS_PER_CONNECTION = 4;
const AUTH_REJECT_DELAY_MS = 1000;
const LOGIN_TIMEOUT_MS = 30_000;
const IDLE_TIMEOUT_MS = 15 * 60_000;
const MAX_KEYS_FILE = 1024 * 1024;

export interface AdminKey {
  key: ParsedKey;
  /** Comment, or the fingerprint when the key has none; shown in the log. */
  label: string;
  fingerprint: string;
}

/** SHA256 fingerprint as OpenSSH prints it (`SHA256:` + unpadded base64). */
export function fingerprint(publicSSH: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(publicSSH).digest('base64').replace(/=+$/, '');
}

/**
 * Parses a file in authorized_keys format. Options in front of the key type (from=, command=, ...)
 * are not applied and the key is still read; unsupported key types and unparsable lines are skipped.
 */
export function parseAdminKeys(text: string): AdminKey[] {
  const out: AdminKey[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const tokens = line.split(/\s+/);
    const start = tokens.findIndex((t) => SUPPORTED_KEY_TYPES.has(t));
    if (start < 0 || start + 1 >= tokens.length) continue;
    const parsed = utils.parseKey(tokens.slice(start).join(' '));
    if (parsed instanceof Error || Array.isArray(parsed) || parsed.isPrivateKey()) continue;
    if (!SUPPORTED_KEY_TYPES.has(parsed.type)) continue;
    const fp = fingerprint(parsed.getPublicSSH());
    out.push({ key: parsed, label: parsed.comment.trim() || fp, fingerprint: fp });
  }
  return out;
}

export function readAdminKeys(dir: string): AdminKey[] {
  const path = join(dir, ADMIN_KEYS_FILE);
  try {
    if (statSync(path).size > MAX_KEYS_FILE) return [];
    return parseAdminKeys(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
}

/** Reads the Ed25519 host key. Throws with a hint when it is missing or of another type. */
export function readHostKey(dir: string): { key: Buffer; fingerprint: string } {
  const path = join(dir, HOST_KEY_FILE);
  let text: Buffer;
  try {
    text = readFileSync(path);
  } catch (e) {
    throw new Error(`Cannot read the SSH host key ${path} (run setup to create it): ${(e as Error).message}`);
  }
  const parsed = utils.parseKey(text);
  if (parsed instanceof Error) throw new Error(`Invalid SSH host key ${path}: ${parsed.message}`);
  const key = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!key || !key.isPrivateKey() || key.type !== 'ssh-ed25519') {
    throw new Error(`The SSH host key ${path} must be an unencrypted Ed25519 private key.`);
  }
  return { key: text, fingerprint: fingerprint(key.getPublicSSH()) };
}

/** Finds the admin key the client offered, comparing the whole public key blob. */
export function findAdminKey(keys: AdminKey[], offered: { algo: string; data: Buffer }): AdminKey | undefined {
  return keys.find((k) => k.key.type === offered.algo && k.key.getPublicSSH().equals(offered.data));
}

export interface AdminSshOptions {
  host: string;
  port: number;
  dir: string;
}

export interface AdminSshServer {
  fingerprint: string;
  /** The port actually listened on (differs from the option when it was 0). */
  port: number;
  close(): void;
}

/**
 * Starts the admin SSH listener, or returns null (and logs why) when no admin key is set up.
 * Each accepted `testdummy-admin` channel gets its own McpServer from createMcpServer.
 */
export function startAdminSsh(
  options: AdminSshOptions,
  createMcpServer: () => McpServer,
  logger: Logger,
): Promise<AdminSshServer | null> {
  if (readAdminKeys(options.dir).length === 0) {
    logger.warn(`Admin SSH is configured but ${join(options.dir, ADMIN_KEYS_FILE)} has no supported admin key; the port stays closed.`);
    return Promise.resolve(null);
  }
  const hostKey = readHostKey(options.dir);
  let connections = 0;

  const server = new Server(
    {
      hostKeys: [hostKey.key],
      algorithms: {
        kex: KEX as never,
        serverHostKey: ['ssh-ed25519'],
        cipher: CIPHERS as never,
        hmac: MACS as never,
        compress: ['none'],
      },
      ident: 'ABMPT-TestDummy',
    },
    (client: Connection, info: { ip: string; port: number }) => {
      const peer = `${info.ip}:${info.port}`;
      if (connections >= MAX_CONNECTIONS) {
        logger.warn(`Admin SSH: too many connections; refused ${peer}`);
        client.end();
        return;
      }
      connections++;
      handleConnection(client, peer, options.dir, createMcpServer, logger);
      client.on('close', () => connections--);
    },
  );

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      server.on('error', (err: Error) => logger.error('Admin SSH server error', err));
      const address = server.address() as { port: number };
      resolve({ fingerprint: hostKey.fingerprint, port: address.port, close: () => server.close() });
    });
  });
}

function handleConnection(
  client: Connection,
  peer: string,
  dir: string,
  createMcpServer: () => McpServer,
  logger: Logger,
): void {
  let admin: AdminKey | undefined;
  let attempts = 0;
  let sessions = 0;
  let idle: NodeJS.Timeout | undefined;

  const loginTimer = setTimeout(() => {
    logger.warn(`Admin SSH: ${peer} did not log in within ${LOGIN_TIMEOUT_MS / 1000}s; disconnected`);
    client.end();
  }, LOGIN_TIMEOUT_MS);
  const touch = (): void => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      logger.info(`Admin SSH: ${admin?.label ?? peer} idle for ${IDLE_TIMEOUT_MS / 60_000} min; disconnected`);
      client.end();
    }, IDLE_TIMEOUT_MS);
  };

  client.on('error', (err: Error) => logger.debug(`Admin SSH ${peer}: ${err.message}`));
  client.on('close', () => {
    clearTimeout(loginTimer);
    if (idle) clearTimeout(idle);
  });

  client.on('authentication', (ctx: AuthContext) => {
    if (ctx.method !== 'publickey') {
      ctx.reject(['publickey']);
      return;
    }
    const pk = ctx as PublicKeyAuthContext;
    const found = findAdminKey(readAdminKeys(dir), pk.key);
    if (found && !pk.signature) {
      // The client asks whether this key would be accepted; it signs in the next request.
      ctx.accept();
      return;
    }
    if (found && pk.signature && pk.blob && found.key.verify(pk.blob, pk.signature, pk.hashAlgo) === true) {
      admin = found;
      ctx.accept();
      return;
    }
    attempts++;
    const offered = fingerprint(pk.key.data);
    logger.warn(`Admin SSH: key ${offered} from ${peer} rejected`);
    setTimeout(() => {
      if (attempts >= MAX_AUTH_ATTEMPTS) client.end();
      else ctx.reject(['publickey']);
    }, AUTH_REJECT_DELAY_MS);
  });

  client.on('ready', () => {
    clearTimeout(loginTimer);
    logger.info(`Admin SSH: ${admin?.label} (${admin?.fingerprint}) logged in from ${peer}`);
    touch();
    client.on('session', (accept) => {
      if (sessions >= MAX_SESSIONS_PER_CONNECTION) {
        // Reject by not accepting a session channel beyond the limit.
        accept().close();
        return;
      }
      sessions++;
      const session = accept();
      session.on('subsystem', (acceptSub, rejectSub, info) => {
        if (info.name !== ADMIN_SUBSYSTEM) {
          rejectSub();
          return;
        }
        const stream = acceptSub();
        serveMcp(stream, createMcpServer, touch, logger, () => sessions--);
      });
    });
  });
}

function serveMcp(
  stream: ServerChannel,
  createMcpServer: () => McpServer,
  touch: () => void,
  logger: Logger,
  onEnd: () => void,
): void {
  const mcp = createMcpServer();
  const transport = new StdioServerTransport(stream, stream);
  let ended = false;
  const end = (): void => {
    if (ended) return;
    ended = true;
    onEnd();
    mcp.close().catch(() => {});
  };
  stream.on('data', touch);
  stream.on('close', end);
  stream.on('error', end);
  mcp.connect(transport).catch((err: unknown) => {
    logger.error('Admin SSH: MCP session failed', err);
    stream.close();
  });
}
