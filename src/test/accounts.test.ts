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
  const runs: { id: string; cache: CacheFactory; finish: (p: { id?: string; name?: string } | Error) => void; cancelled: boolean }[] = [];
  const factory: AuthFlowFactory = (id, cache, onCode) => {
    let finish!: (p: { id?: string; name?: string } | Error) => void;
    const done = new Promise<{ profile?: { id?: string; name?: string } }>((resolve, reject) => {
      finish = (p) => (p instanceof Error ? reject(p) : resolve({ profile: p }));
    });
    const run = { id, cache, finish, cancelled: false };
    runs.push(run);
    return {
      async getMinecraftJavaToken() {
        // prismarine-auth writes tokens while it signs in
        await cache({ username: id, cacheName: 'live' }).setCached({ token: `secret-${id}` });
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

const U1 = '0123456789abcdef0123456789abcdef';
const U2 = 'fedcba9876543210fedcba9876543210';

test('adding an account: code, then the profile is saved and tokens move into place', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    const prompt = await store.startLogin();
    assert.equal(prompt.userCode, 'CODE-1');
    assert.equal(prompt.link, 'https://www.microsoft.com/link?otc=CODE-1');
    assert.match(prompt.id, /^signin-[0-9a-f]{8}$/);
    assert.ok(prompt.expiresAt > Date.now());

    const [pending] = store.listSignIns();
    assert.equal(pending!.status, 'pending');
    assert.equal(pending!.login?.userCode, 'CODE-1');
    assert.deepEqual(store.list(), []);

    runs[0]!.finish({ id: U1, name: 'Steve' });
    await tick();
    assert.deepEqual(store.listSignIns(), [], 'a finished sign-in disappears');
    const [acc] = store.list();
    assert.equal(acc!.status, 'ok');
    assert.equal(acc!.name, 'Steve');
    assert.equal(acc!.uuid, U1);

    assert.ok(existsSync(join(dir, 'tokens', U1, 'live.json')));
    assert.deepEqual(readdirSync(join(dir, 'tokens')), [U1]);
    const index = readFileSync(join(dir, 'accounts.json'), 'utf8');
    assert.ok(index.includes('Steve') && !index.includes('secret'), 'the index holds no tokens');
    if (process.platform !== 'win32') {
      assert.equal(statSync(join(dir, 'tokens', U1, 'live.json')).mode & 0o777, 0o600);
      assert.equal(statSync(join(dir, 'tokens', U1)).mode & 0o777, 0o700);
    }

    // Found by name (any case) or UUID (with or without dashes); survives a restart.
    const again = new AccountStore(dir, logger, factory);
    assert.equal(again.require('steve').uuid, U1);
    assert.equal(again.require('01234567-89ab-cdef-0123-456789abcdef').name, 'Steve');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed sign-in is listed with its error, leaves no tokens and can be removed', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    const { id } = await store.startLogin();
    runs[0]!.finish(new Error('Authentication failed, timed out'));
    await tick();
    const [s] = store.listSignIns();
    assert.equal(s!.status, 'failed');
    assert.match(s!.error!, /timed out/);
    assert.equal(s!.login, undefined);
    assert.deepEqual(readdirSync(join(dir, 'tokens')), []);
    assert.deepEqual(store.remove(id), { signIn: id });
    assert.deepEqual(store.listSignIns(), []);
    assert.equal(store.remove('nobody'), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an account without Java is refused', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    await store.startLogin();
    runs[0]!.finish({});
    await tick();
    assert.match(store.listSignIns()[0]!.error!, /no Minecraft: Java Edition profile/);
    assert.deepEqual(store.list(), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('signing in an account that is already there refreshes it and clears needs-login', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    await store.startLogin();
    runs[0]!.finish({ id: U1, name: 'Steve' });
    await tick();
    const addedAt = store.list()[0]!.addedAt;

    store.markNeedsLogin(U1);
    assert.equal(store.list()[0]!.status, 'needs-login');
    assert.throws(() => store.require('Steve'), new RegExp(NEEDS_LOGIN));

    // A failed new sign-in leaves the old tokens.
    await store.startLogin();
    runs[1]!.finish(new Error('declined'));
    await tick();
    assert.ok(existsSync(join(dir, 'tokens', U1, 'live.json')));
    assert.equal(store.list()[0]!.status, 'needs-login');

    // The same account signs in again (renamed meanwhile).
    await store.startLogin();
    runs[2]!.finish({ id: U1, name: 'Steve2' });
    await tick();
    const [acc] = store.list();
    assert.equal(store.list().length, 1);
    assert.equal(acc!.status, 'ok');
    assert.equal(acc!.name, 'Steve2');
    assert.equal(acc!.addedAt, addedAt);

    // A second account.
    await store.startLogin();
    runs[3]!.finish({ id: U2, name: 'Alex' });
    await tick();
    assert.deepEqual(store.list().map((a) => a.name), ['Steve2', 'Alex']);
    const removed = store.remove('alex');
    assert.ok(removed && 'account' in removed && removed.account.uuid === U2);
    assert.ok(!existsSync(join(dir, 'tokens', U2)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('waiting sign-ins are limited and removing one cancels it', async () => {
  const dir = tempDir();
  try {
    const { runs, factory } = fakeFlows();
    const store = new AccountStore(dir, logger, factory);
    const first = await store.startLogin();
    await store.startLogin();
    await store.startLogin();
    await assert.rejects(store.startLogin(), /At most 3/);

    assert.deepEqual(store.remove(first.id), { signIn: first.id });
    assert.equal(runs[0]!.cancelled, true);
    runs[0]!.finish({ id: U1, name: 'Late' });
    await tick();
    assert.deepEqual(store.list(), [], 'a cancelled sign-in adds nothing');
    await store.startLogin();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bot auth options never start a sign-in on their own', async () => {
  const dir = tempDir();
  try {
    const store = new AccountStore(dir, logger, fakeFlows().factory);
    const opts = store.botAuth({ uuid: U1, name: 'Steve', addedAt: 0, lastLoginAt: 0 });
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
    await store.startLogin();
    runs[0]!.finish({ id: U1, name: 'Steve' });
    await tick();

    assert.throws(() => registry.create({ host: '127.0.0.1', port: 1, username: 'Alex', account: 'Steve' }), /account is Steve/);
    assert.throws(() => registry.create({ host: '127.0.0.1', port: 1, account: 'nope' }), /No account "nope"/);
    assert.throws(() => registry.create({ host: '127.0.0.1', port: 1 }), /username is required/);

    const entry = registry.create({ host: '127.0.0.1', port: 1, account: 'steve' });
    assert.equal(entry.name, 'Steve');
    assert.equal(entry.account, U1);
    assert.deepEqual(registry.usingAccount(U1).map((e) => e.name), ['Steve']);
    assert.throws(() => registry.create({ host: '127.0.0.2', port: 1, account: U1 }), /already exists/);
  } finally {
    registry.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }

  const plain = new BotRegistry({ maxBots: 5, maxMessages: 50, reconnectDelayMs: 60_000, idleTimeoutMs: 0 }, logger);
  try {
    assert.throws(() => plain.create({ host: '127.0.0.1', port: 1, account: 'Steve' }), /not set up/);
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
