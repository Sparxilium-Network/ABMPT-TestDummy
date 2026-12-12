// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { loadPatchPlugins, parsePatches, PATCHES } from '../patches.js';
import { parseConfig } from '../config.js';
import { Logger } from '../logger.js';

const logger = new Logger('error');
const env = { ABMPT_TESTDUMMY_TOKEN: 'x'.repeat(32) };

test('patches: empty or none means none, names are checked and deduplicated', () => {
  assert.deepEqual(parsePatches(''), []);
  assert.deepEqual(parsePatches(' none '), []);
  assert.deepEqual(parsePatches('tick-end, tick-end,'), ['tick-end']);
  assert.throws(() => parsePatches('tick-end,nope'), /Unknown patch "nope"/);
  assert.deepEqual(parseConfig([], { env }).patches, []);
  assert.deepEqual(parseConfig(['--patches', 'tick-end'], { env }).patches, ['tick-end']);
});

test('a patch replaces the plugin only for the mineflayer version it was made from', () => {
  const plugins = loadPatchPlugins(['tick-end'], logger, PATCHES['tick-end'].mineflayerVersion);
  assert.deepEqual(Object.keys(plugins), ['physics']);
  assert.equal(typeof plugins.physics, 'function');
  assert.deepEqual(loadPatchPlugins(['tick-end'], logger, '9.9.9'), {});
  assert.deepEqual(loadPatchPlugins([], logger), {});
});

test('tick-end patch is the installed physics plugin plus the tick_end change', () => {
  const require = createRequire(import.meta.url);
  const pkgVersion = (require('mineflayer/package.json') as { version: string }).version;
  if (pkgVersion !== PATCHES['tick-end'].mineflayerVersion) return; // patch is skipped for other versions anyway
  const original = readFileSync(require.resolve('mineflayer/lib/plugins/physics.js'), 'utf8');
  const patched = readFileSync(new URL('../../patches/mineflayer-tick-end/physics.cjs', import.meta.url), 'utf8');
  assert.match(patched, /if \(sendsTickEnd\) bot\._client\.write\('tick_end', \{\}\)/);
  // Everything outside tickPhysics and the require paths is unchanged.
  const strip = (s: string): string =>
    s
      .replace(/^\/\/.*\n/gm, '')
      .replace(/require\('(?:\.\.|mineflayer\/lib)\/(\w+)'\)/g, "require('$1')")
      .replace(/\n(?:  \/\/ 1\.21\.2\+[^\n]*\n  const sendsTickEnd[^\n]*\n\n)?  function tickPhysics[\s\S]*?\n  }\n/, '\n<tickPhysics>\n');
  assert.equal(strip(patched), strip(original));
});
