// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BotRegistry, type RegistryOptions } from '../bot-registry.js';
import { Logger } from '../logger.js';

// Port 1 on localhost refuses connections, so bots never get online; they only
// sit in their reconnect loop, which shutdown() stops.
const target = { host: '127.0.0.1', port: 1 };
const logger = new Logger('error');

function registry(overrides: Partial<RegistryOptions> = {}): BotRegistry {
  return new BotRegistry({ maxBots: 3, maxMessages: 50, reconnectDelayMs: 60_000, idleTimeoutMs: 0, ...overrides }, logger);
}

test('get resolves by name case-insensitively and lists known bots on a miss', () => {
  const r = registry();
  try {
    assert.throws(() => r.get('Alpha_1'), /No bot named "Alpha_1"\. Create one with bot-create/);
    r.create({ ...target, username: 'Alpha_1' });
    r.create({ ...target, username: 'Beta_1' });
    assert.equal(r.get('alpha_1').name, 'Alpha_1');
    assert.throws(() => r.get('Gamma'), /No bot named "Gamma"\. Existing bots: Alpha_1, Beta_1/);
  } finally {
    r.shutdown();
  }
});

test('create rejects duplicates, bad names and the bot limit', () => {
  const r = registry({ maxBots: 2 });
  try {
    r.create({ ...target, username: 'Alpha_1' });
    assert.throws(() => r.create({ ...target, username: 'ALPHA_1' }), /already exists/);
    assert.throws(() => r.create({ ...target, username: 'a-b' }), /Invalid username/);
    assert.throws(() => r.create({ host: ' ', port: 1, username: 'Beta_1' }), /host must not be empty/);
    r.create({ ...target, username: 'Beta_1' });
    assert.throws(() => r.create({ ...target, username: 'Gamma_1' }), /Bot limit reached \(2\)/);
    assert.equal(r.remove('beta_1'), true);
    assert.equal(r.remove('beta_1'), false);
    r.create({ ...target, username: 'Gamma_1' });
    assert.deepEqual(r.list().map((e) => e.name), ['Alpha_1', 'Gamma_1']);
  } finally {
    r.shutdown();
  }
});

test('idle bots are removed, used bots are kept', () => {
  const r = registry({ idleTimeoutMs: 60_000 });
  try {
    const idle = r.create({ ...target, username: 'Idle_1' });
    const busy = r.create({ ...target, username: 'Busy_1' });
    const t0 = idle.lastUsed;
    busy.lastUsed = t0 + 50_000; // a tool call 50 s later
    r.reapIdle(t0 + 60_000); // exactly at the limit: nothing removed yet
    assert.equal(r.size, 2);
    r.reapIdle(t0 + 60_001);
    assert.deepEqual(r.list().map((e) => e.name), ['Busy_1']);
    r.reapIdle(t0 + 110_001);
    assert.equal(r.size, 0);
  } finally {
    r.shutdown();
  }
});

test('idle timeout 0 never removes bots', () => {
  const r = registry({ idleTimeoutMs: 0 });
  try {
    r.create({ ...target, username: 'Keep_1' });
    r.reapIdle(Date.now() + 365 * 24 * 3600_000);
    assert.equal(r.size, 1);
  } finally {
    r.shutdown();
  }
});
