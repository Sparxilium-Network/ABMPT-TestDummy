// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faceToward, matchBlockNames } from '../tools-world.js';
import { distanceToBox, fromMinecraftAngles, toMinecraftAngles } from '../tool-kit.js';

test('block id patterns: exact, prefix, wildcard', () => {
  const all = ['oak_sign', 'oak_wall_sign', 'chest', 'trapped_chest', 'stone'];
  assert.deepEqual(matchBlockNames(all, ['chest']), ['chest']);
  assert.deepEqual(matchBlockNames(all, ['minecraft:STONE']), ['stone']);
  assert.deepEqual(matchBlockNames(all, ['*_sign']), ['oak_sign', 'oak_wall_sign']);
  assert.deepEqual(matchBlockNames(all, ['*chest', 'stone']), ['chest', 'trapped_chest', 'stone']);
});

test('face toward the viewer', () => {
  const b = { x: 0, y: 64, z: 0 };
  assert.equal(faceToward(b, { x: 0.5, y: 70, z: 0.5 }), 'up');
  assert.equal(faceToward(b, { x: 3, y: 65, z: 0.5 }), 'east');
  assert.equal(faceToward(b, { x: 0.5, y: 65, z: -3 }), 'north');
});

test('Minecraft angles round trip; yaw 0 is south', () => {
  for (const [yaw, pitch] of [[0, 0], [90, -30], [-90, 45], [179, 90]]) {
    const r = fromMinecraftAngles(yaw, pitch);
    assert.deepEqual(toMinecraftAngles(r.yaw, r.pitch), { yaw, pitch });
  }
  // mineflayer yaw PI faces south (+z)
  assert.equal(toMinecraftAngles(Math.PI, 0).yaw, 0);
});

test('distance to a box', () => {
  const min = { x: 0, y: 0, z: 0 };
  const max = { x: 1, y: 1, z: 1 };
  assert.equal(distanceToBox({ x: 0.5, y: 0.5, z: 0.5 }, min, max), 0);
  assert.equal(distanceToBox({ x: 4, y: 0.5, z: 0.5 }, min, max), 3);
  assert.equal(distanceToBox({ x: 4, y: 5, z: 1 }, min, max), 5);
});
