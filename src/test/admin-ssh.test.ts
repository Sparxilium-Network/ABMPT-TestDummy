// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ssh2 from 'ssh2';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ADMIN_SUBSYSTEM,
  findAdminKey,
  fingerprint,
  parseAdminKeys,
  readHostKey,
  startAdminSsh,
} from '../admin-ssh.js';
import { parseConfig } from '../config.js';
import { Logger } from '../logger.js';

const { Client, utils } = ssh2;
const logger = new Logger('error');
const env = { ABMPT_TESTDUMMY_TOKEN: 'x'.repeat(32) };

const gen = (type: 'ed25519' | 'ecdsa' | 'rsa', bits?: number, comment = '') =>
  utils.generateKeyPairSync(type as 'ed25519', { ...(bits ? { bits } : {}), comment } as never);

const admin = gen('ed25519', undefined, 'admin@pc');
const ec384 = gen('ecdsa', 384, 'ec@pc');
const ec256 = gen('ecdsa', 256, 'ec256@pc');
const rsa = gen('rsa', 2048, 'rsa@pc');
const stranger = gen('ed25519', undefined, 'stranger@pc');
const host = gen('ed25519');

function blobOf(pub: string): Buffer {
  return Buffer.from(pub.split(' ')[1], 'base64');
}

test('admin_keys: Ed25519 and ECDSA P-384/P-521 only; options before the key are ignored', () => {
  const text = [
    '# comment',
    admin.public,
    `from="10.0.0.1",no-pty ${ec384.public}`,
    ec256.public,
    rsa.public,
    'garbage line',
    host.private.split('\n')[0],
    '',
  ].join('\n');
  const keys = parseAdminKeys(text);
  assert.deepEqual(
    keys.map((k) => k.label),
    ['admin@pc', 'ec@pc'],
  );
  assert.equal(keys[0].fingerprint, fingerprint(blobOf(admin.public)));
  assert.match(keys[0].fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);
});

test('admin_keys: a key without comment is labelled by its fingerprint', () => {
  const [k] = parseAdminKeys(admin.public.split(' ').slice(0, 2).join(' '));
  assert.equal(k.label, k.fingerprint);
});

test('findAdminKey compares type and the whole public key blob', () => {
  const keys = parseAdminKeys([admin.public, ec384.public].join('\n'));
  assert.equal(findAdminKey(keys, { algo: 'ssh-ed25519', data: blobOf(admin.public) })?.label, 'admin@pc');
  assert.equal(findAdminKey(keys, { algo: 'ssh-ed25519', data: blobOf(stranger.public) }), undefined);
  assert.equal(findAdminKey(keys, { algo: 'ecdsa-sha2-nistp384', data: blobOf(admin.public) }), undefined);
});

test('host key: must be an Ed25519 private key; a missing file points to setup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'td-ssh-'));
  try {
    assert.throws(() => readHostKey(dir), /run setup/);
    writeFileSync(join(dir, 'host_ed25519'), rsa.private);
    assert.throws(() => readHostKey(dir), /Ed25519/);
    writeFileSync(join(dir, 'host_ed25519'), host.private);
    assert.equal(readHostKey(dir).fingerprint, fingerprint(blobOf(host.public)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('config: --admin-ssh-listen or TESTDUMMY_ADMIN_SSH_LISTEN turns the admin channel on', () => {
  assert.equal(parseConfig([], { env }).adminSsh, undefined);
  assert.deepEqual(parseConfig(['--admin-ssh-listen', '0.0.0.0:3401'], { env }).adminSsh, {
    host: '0.0.0.0',
    port: 3401,
    dir: '/ssh',
  });
  assert.throws(() => parseConfig(['--admin-ssh-listen', 'nope'], { env }), /--admin-ssh-listen/);
  assert.deepEqual(
    parseConfig([], { env: { ...env, TESTDUMMY_ADMIN_SSH_LISTEN: '0.0.0.0:3401', TESTDUMMY_ADMIN_SSH_DIR: '/k' } }).adminSsh,
    { host: '0.0.0.0', port: 3401, dir: '/k' },
  );
});

/** Connects with ssh2's client; resolves the first JSON-RPC reply on the admin subsystem, or rejects. */
function talk(port: number, privateKey: string, kex?: string[]): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const c = new Client();
    const timer = setTimeout(() => {
      c.end();
      reject(new Error('timeout'));
    }, 10_000);
    c.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    c.on('ready', () => {
      c.subsys(ADMIN_SUBSYSTEM, (err, stream) => {
        if (err) return reject(err);
        let buf = '';
        stream.on('data', (d: Buffer) => {
          buf += d.toString();
          const nl = buf.indexOf('\n');
          if (nl >= 0) {
            clearTimeout(timer);
            resolve(JSON.parse(buf.slice(0, nl)));
            c.end();
          }
        });
        stream.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
          }) + '\n',
        );
      });
    });
    c.connect({
      host: '127.0.0.1',
      port,
      username: 'admin',
      privateKey,
      ...(kex ? { algorithms: { kex: kex as never } } : {}),
      hostVerifier: () => true,
    });
  });
}

test('admin SSH: MCP over the subsystem for admin keys only, ML-KEM key exchange only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'td-ssh-'));
  writeFileSync(join(dir, 'host_ed25519'), host.private);
  writeFileSync(join(dir, 'admin_keys'), admin.public + '\n');
  const server = await startAdminSsh(
    { host: '127.0.0.1', port: 0, dir },
    () => new McpServer({ name: 'ABMPT-TestDummy', version: '0' }),
    logger,
  );
  try {
    assert.ok(server);
    const reply = (await talk(server.port, admin.private)) as { result: { serverInfo: { name: string } } };
    assert.equal(reply.result.serverInfo.name, 'ABMPT-TestDummy');
    await assert.rejects(talk(server.port, stranger.private), /authentication/i);
    await assert.rejects(talk(server.port, admin.private, ['curve25519-sha256']), /key exchange|kex|handshake/i);
  } finally {
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('admin SSH stays closed without an admin key', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'td-ssh-'));
  writeFileSync(join(dir, 'host_ed25519'), host.private);
  writeFileSync(join(dir, 'admin_keys'), rsa.public + '\n');
  try {
    assert.equal(await startAdminSsh({ host: '127.0.0.1', port: 0, dir }, () => new McpServer({ name: 'x', version: '0' }), logger), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
