// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig, parseConfigFile } from '../config.js';

const TOKEN = 'x'.repeat(32);
const env = { ABMPT_TESTDUMMY_TOKEN: TOKEN };

function files(map: Record<string, string>) {
  return (p: string): string => {
    if (!(p in map)) throw new Error('ENOENT');
    return map[p]!;
  };
}

test('token from ABMPT_TESTDUMMY_TOKEN or a token file, at least 16 characters', () => {
  assert.throws(() => parseConfig([], { env: {} }), /ABMPT_TESTDUMMY_TOKEN/);
  assert.throws(() => parseConfig([], { env: { ABMPT_TESTDUMMY_TOKEN: 'short' } }), /shorter than 16/);
  const fromFile = parseConfig(['--token-file', '/run/secrets/token'], { env: {}, readFile: files({ '/run/secrets/token': `${TOKEN}\n` }) });
  assert.equal(fromFile.token, TOKEN);
  assert.throws(() => parseConfig(['--token-file', '/missing'], { env, readFile: files({}) }), /Cannot read token file/);
});

test('defaults: localhost:3308, 30 min idle, 10 bots', () => {
  const c = parseConfig([], { env });
  assert.deepEqual(c.listen, { host: '127.0.0.1', port: 3308 });
  assert.equal(c.idleTimeoutMs, 30 * 60_000);
  assert.equal(c.maxBots, 10);
  assert.equal(c.logLevel, 'info');
});

test('config file values apply, CLI options override them', () => {
  const readFile = files({ '/c.conf': 'config.version=1\n# comment\nidle-timeout = 5\nmax-bots=3\r\nlog-level=debug\n' });
  const c = parseConfig(['--config', '/c.conf', '--max-bots', '4'], { env, readFile });
  assert.equal(c.idleTimeoutMs, 5 * 60_000);
  assert.equal(c.maxBots, 4);
  assert.equal(c.logLevel, 'debug');
});

test('config file rejects unknown keys, bad lines and newer versions', () => {
  assert.throws(() => parseConfigFile('idle-timout=5'), /unknown setting "idle-timout"/);
  assert.throws(() => parseConfigFile('just text'), /expected key=value/);
  assert.throws(() => parseConfigFile('config.version=99'), /newer than this build/);
  assert.deepEqual(parseConfigFile(''), {});
});

test('--listen and numeric settings are validated', () => {
  assert.deepEqual(parseConfig(['--listen', '0.0.0.0:4000'], { env }).listen, { host: '0.0.0.0', port: 4000 });
  assert.equal(parseConfig(['--listen', '[::]:3308'], { env }).listen.host, '::');
  assert.throws(() => parseConfig(['--listen', '3308'], { env }), /--listen/);
  assert.throws(() => parseConfig(['--idle-timeout', '-1'], { env }), /idle-timeout/);
  assert.throws(() => parseConfig(['--max-bots', '0'], { env }), /max-bots/);
  assert.throws(() => parseConfig(['--host', 'mc.test'], { env }));
});
