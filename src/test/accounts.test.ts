// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountStore, NEEDS_LOGIN, type AuthFlowFactory, type CacheFactory, type DeviceCode } from '../accounts.js';
import { BotRegistry } from '../bot-registry.js';
import { parseConfig } from '../config.js';
import { Logger } from '../logger.js';

const logger = new Logger('error');

/** A fake Microsoft sign-in: hands out a code, then succeeds or fails when told to. */
function fakeFlows() {
  const runs: { alias: string; cache: CacheFactory; finish: (p: { id?: string; name?: string } | Error) => void; cancelled: boolean }[] = [];
  const factory: AuthFlowFactory = (alias, cache, onCode) => {
    let finish!: (p: { id?: string; name?: string } | Error) => void;
    const done = new Promise<{ profile?: { id?: string; name?: string } }>((resolve, reject) => {
      finish = (p) => (p instanceof Error ? reject(p) : resolve({ profile: p }));
    });
    const run = { alias, cache, finish, cancelled: false };
    runs.push(run);
    return {
      async getMinecraftJavaToken() {
        // prismarine-auth writes tokens while it signs in
        await cache({ username: alias, cacheName: 'live' }).setCached({ token: `secret-${alias}` });
        onCode({ user_code: `CODE-${runs.length}`, verification_uri: 'https://www.microsoft.com/link', expires_in: 900 } as DeviceCode);
        return done;
      },
      cancel() {
        run.cancelled = true;
      },
    };
  };
  return { runs, factory };
}

const tick = () => new Promise((r) => setImmediate(r));

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'td-accounts-'));
}

test('adding an account: code, then the profile is saved and tokens move into place', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    const prompt = await store.startLogin('main', false);
    assert.equal(prompt.userCode, 'CODE-1');
    assert.equal(prompt.link, 'https://www.microsoft.com/link?otc=CODE-1');
    assert.ok(prompt.expiresAt > Date.now());

    const pending = store.list(true);
    assert.equal(pending[0]!.status, 'pending');
    assert.equal(pending[0]!.login?.userCode, 'CODE-1');
    assert.equal(store.list()[0]!.login, undefined, 'the code is only shown on the admin channel');

    runs[0]!.finish({ id: 'uuid-1', name: 'Steve' });
    await tick();
    const [acc] = store.list(true);
    assert.equal(acc!.status, 'ok');
    assert.equal(acc!.name, 'Steve');
    assert.equal(acc!.uuid, 'uuid-1');
    assert.equal(acc!.login, undefined);

    assert.ok(existsSync(join(dir, 'tokens', 'main', 'live.json')));
    assert.ok(!existsSync(join(dir, 'tokens', 'main.signin')));
    const index = readFileSync(join(dir, 'accounts.json'), 'utf8');
    assert.ok(index.includes('Steve') && !index.includes('secret'), 'the index holds no tokens');
    if (process.platform !== 'win32') {
      assert.equal(statSync(join(dir, 'tokens', 'main', 'live.json')).mode & 0o777, 0o600);
      assert.equal(statSync(join(dir, 'tokens', 'main')).mode & 0o777, 0o700);
    }

    // Survives a restart.
    const again = new AccountStore(dir, logger, factory);
    assert.equal(again.require('main').name, 'Steve');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed first sign-in is listed with its error and leaves no tokens', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    await store.startLogin('alt', false);
    runs[0]!.finish(new Error('Authentication failed, timed out'));
    await tick();
    const [acc] = store.list(true);
    assert.equal(acc!.status, 'failed');
    assert.match(acc!.error!, /timed out/);
    assert.deepEqual(readdirSync(join(dir, 'tokens')), []);
    assert.throws(() => store.require('alt'), /No account "alt"/);
    assert.equal(store.remove('alt'), true);
    assert.deepEqual(store.list(true), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an account without Java, or the same Minecraft account twice, is refused', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    await store.startLogin('nojava', false);
    runs[0]!.finish({});
    await tick();
    assert.match(store.view('nojava').error!, /no Minecraft: Java Edition profile/);

    await store.startLogin('a', false);
    runs[1]!.finish({ id: 'u1', name: 'Alex' });
    await tick();
    await store.startLogin('b', false);
    runs[2]!.finish({ id: 'u1', name: 'Alex' });
    await tick();
    assert.match(store.view('b').error!, /same Minecraft account as "a"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('signing in again keeps the old tokens until it succeeds, and clears needs-login', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    await store.startLogin('main', false);
    runs[0]!.finish({ id: 'u1', name: 'Steve' });
    await tick();
    await assert.rejects(store.startLogin('main', false), /already exists/);
    await assert.rejects(store.startLogin('other', true), /No account "other"/);

    store.markNeedsLogin('main');
    assert.equal(store.view('main').status, 'needs-login');
    assert.throws(() => store.require('main'), new RegExp(NEEDS_LOGIN));

    await store.startLogin('main', true);
    runs[1]!.finish(new Error('declined'));
    await tick();
    assert.ok(existsSync(join(dir, 'tokens', 'main', 'live.json')), 'old tokens kept');
    assert.equal(store.view('main').status, 'failed');

    await store.startLogin('main', true);
    runs[2]!.finish({ id: 'u1', name: 'Steve2' });
    await tick();
    assert.equal(store.view('main').status, 'ok');
    assert.equal(store.require('main').name, 'Steve2');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a pending sign-in returns the same code, can be cancelled by remove, and is limited', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    const p1 = await store.startLogin('one', false);
    const p1again = await store.startLogin('one', false);
    assert.equal(p1again.userCode, p1.userCode);
    assert.equal(runs.length, 1);

    await store.startLogin('two', false);
    await store.startLogin('three', false);
    await assert.rejects(store.startLogin('four', false), /At most 3/);

    assert.equal(store.remove('one'), true);
    assert.equal(runs[0]!.cancelled, true);
    runs[0]!.finish({ id: 'late', name: 'Late' });
    await tick();
    assert.throws(() => store.require('one'), /No account/);
    await assert.rejects(store.startLogin('Bad Alias', false), /Invalid alias/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bot auth options never start a sign-in on their own', async () => {
  const dir = tempDir();
  try {
    const store = new AccountStore(dir, logger, fakeFlows().factory);
    const opts = store.botAuth('main');
    assert.equal(opts.auth, 'microsoft');
    assert.equal(typeof opts.profilesFolder, 'function');
    assert.throws(() => (opts.onMsaCode as () => void)(), new RegExp(NEEDS_LOGIN));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the registry names a bot after its account and checks the username', async () => {
  const dir = tempDir();
  const { runs, factory } = fakeFlows();
  const store = new AccountStore(dir, logger, factory);
  const registry = new BotRegistry({ maxBots: 5, maxMessages: 50, reconnectDelayMs: 60_000, idleTimeoutMs: 0, accounts: store }, logger);
  try {
    await store.startLogin('main', false);
    runs[0]!.finish({ id: 'u1', name: 'Steve' });
    await tick();

    assert.throws(() => registry.create({ host: '127.0.0.1', port: 1, username: 'Alex', account: 'main' }), /plays as Steve/);
    assert.throws(() => registry.create({ host: '127.0.0.1', port: 1, account: 'nope' }), /No account "nope"/);
    assert.throws(() => registry.create({ host: '127.0.0.1', port: 1 }), /username is required/);

    const entry = registry.create({ host: '127.0.0.1', port: 1, account: 'main' });
    assert.equal(entry.name, 'Steve');
    assert.equal(entry.account, 'main');
    assert.deepEqual(registry.usingAccount('main').map((e) => e.name), ['Steve']);
    assert.throws(() => registry.create({ host: '127.0.0.2', port: 1, account: 'main' }), /already exists/);
  } finally {
    registry.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }

  const plain = new BotRegistry({ maxBots: 5, maxMessages: 50, reconnectDelayMs: 60_000, idleTimeoutMs: 0 }, logger);
  try {
    assert.throws(() => plain.create({ host: '127.0.0.1', port: 1, account: 'main' }), /not set up/);
  } finally {
    plain.shutdown();
  }
});

test('accounts-dir comes from the option or TESTDUMMY_ACCOUNTS_DIR', () => {
  const env = { ABMPT_TESTDUMMY_TOKEN: 'x'.repeat(32) };
  assert.equal(parseConfig([], { env }).accountsDir, undefined);
  assert.equal(parseConfig([], { env: { ...env, TESTDUMMY_ACCOUNTS_DIR: '/data/accounts' } }).accountsDir, '/data/accounts');
  assert.equal(parseConfig(['--accounts-dir', '/x'], { env: { ...env, TESTDUMMY_ACCOUNTS_DIR: '/y' } }).accountsDir, '/x');
});
