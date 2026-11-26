// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig } from '../config.js';

const env = { ABMBT_TOKEN: 'x'.repeat(32) };

test('needs a token of at least 16 characters', () => {
  assert.throws(() => parseConfig([], {}), /ABMBT_TOKEN/);
  assert.throws(() => parseConfig([], { ABMBT_TOKEN: 'short' }), /ABMBT_TOKEN/);
});

test('defaults: localhost:3308, 30 min idle, 10 bots', () => {
  const c = parseConfig([], env);
  assert.deepEqual(c.listen, { host: '127.0.0.1', port: 3308 });
  assert.equal(c.token, env.ABMBT_TOKEN);
  assert.equal(c.idleTimeoutMs, 30 * 60_000);
  assert.equal(c.maxBots, 10);
});

test('--listen, --idle-timeout and --max-bots are validated', () => {
  const c = parseConfig(['--listen', '0.0.0.0:4000', '--idle-timeout', '0', '--max-bots', '3'], env);
  assert.deepEqual(c.listen, { host: '0.0.0.0', port: 4000 });
  assert.equal(c.idleTimeoutMs, 0);
  assert.equal(c.maxBots, 3);
  assert.equal(parseConfig(['--listen', '[::]:3308'], env).listen.host, '::');
  assert.throws(() => parseConfig(['--listen', '3308'], env), /--listen/);
  assert.throws(() => parseConfig(['--idle-timeout', '-1'], env), /--idle-timeout/);
  assert.throws(() => parseConfig(['--max-bots', '0'], env), /--max-bots/);
  // Removed stdio-era options are rejected instead of silently ignored.
  assert.throws(() => parseConfig(['--host', 'mc.test'], env));
});
