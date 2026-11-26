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

test('get resolves by name case-insensitively and defaults to the only bot', () => {
  const r = registry();
  try {
    assert.throws(() => r.get(undefined), /No bot exists/);
    r.create({ ...target, username: 'Alpha_1' });
    assert.equal(r.get(undefined).name, 'Alpha_1');
    assert.equal(r.get('alpha_1').name, 'Alpha_1');
    r.create({ ...target, username: 'Beta_1' });
    assert.throws(() => r.get(undefined), /Several bots exist \(Alpha_1, Beta_1\)/);
    assert.throws(() => r.get('Gamma'), /No bot named "Gamma"/);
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

test('idle bots are removed, used bots are kept', async () => {
  const r = registry({ idleTimeoutMs: 200 });
  try {
    r.create({ ...target, username: 'Idle_1' });
    r.create({ ...target, username: 'Busy_1' });
    for (let i = 0; i < 6; i++) {
      await new Promise((res) => setTimeout(res, 60));
      r.get('Busy_1');
    }
    assert.deepEqual(r.list().map((e) => e.name), ['Busy_1']);
  } finally {
    r.shutdown();
  }
});
