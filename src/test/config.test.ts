// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig } from '../config.js';

const token = 'x'.repeat(32);

test('stdio mode: no default server and no idle timeout', () => {
  const c = parseConfig([], {});
  assert.equal(c.host, undefined);
  assert.equal(c.http, undefined);
  assert.equal(c.idleTimeoutMs, 0);
  assert.equal(parseConfig(['--host', 'mc.test', '--port', '25570'], {}).host, 'mc.test');
});

test('http mode needs a token and defaults to 30 min idle on localhost', () => {
  assert.throws(() => parseConfig(['--http'], {}), /ABMBT_TOKEN/);
  assert.throws(() => parseConfig(['--http'], { ABMBT_TOKEN: 'short' }), /ABMBT_TOKEN/);
  const c = parseConfig(['--http'], { ABMBT_TOKEN: token });
  assert.deepEqual(c.http, { host: '127.0.0.1', port: 3308, token });
  assert.equal(c.idleTimeoutMs, 30 * 60_000);
});

test('--listen and --idle-timeout are validated', () => {
  const c = parseConfig(['--http', '--listen', '0.0.0.0:4000', '--idle-timeout', '0'], { ABMBT_TOKEN: token });
  assert.deepEqual(c.http, { host: '0.0.0.0', port: 4000, token });
  assert.equal(c.idleTimeoutMs, 0);
  assert.equal(parseConfig(['--http', '--listen', '[::]:3308'], { ABMBT_TOKEN: token }).http?.host, '::');
  assert.throws(() => parseConfig(['--http', '--listen', '3308'], { ABMBT_TOKEN: token }), /--listen/);
  assert.throws(() => parseConfig(['--idle-timeout', '-1'], {}), /--idle-timeout/);
});
