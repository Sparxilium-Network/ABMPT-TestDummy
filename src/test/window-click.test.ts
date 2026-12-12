// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clickPacket, dragPackets, needsCreative, OUTSIDE } from '../window-click.js';

test('click actions map to the vanilla container_click mode and button', () => {
  const cases: [Parameters<typeof clickPacket>[0], number, number][] = [
    ['left', 0, 0],
    ['right', 1, 0],
    ['shift-left', 0, 1],
    ['shift-right', 1, 1],
    ['middle', 2, 3],
    ['offhand', 40, 2],
    ['drop', 0, 4],
    ['drop-stack', 1, 4],
    ['double', 0, 6],
  ];
  for (const [action, mouseButton, mode] of cases) {
    assert.deepEqual(clickPacket(action, 13), { slot: 13, mouseButton, mode }, action);
  }
});

test('number key uses the 0-based hotbar slot as the button', () => {
  assert.deepEqual(clickPacket('number', 4, 8), { slot: 4, mouseButton: 8, mode: 2 });
});

test('drag sends start, one add per slot, and end outside the window', () => {
  assert.deepEqual(dragPackets('right', [1, 2]), [
    { slot: OUTSIDE, mouseButton: 4, mode: 5 },
    { slot: 1, mouseButton: 5, mode: 5 },
    { slot: 2, mouseButton: 5, mode: 5 },
    { slot: OUTSIDE, mouseButton: 6, mode: 5 },
  ]);
  assert.equal(dragPackets('middle', [0])[0]!.mouseButton, 8);
});

test('only middle clicks and middle drags are creative-only', () => {
  assert.equal(needsCreative('middle'), true);
  assert.equal(needsCreative('drag', 'middle'), true);
  assert.equal(needsCreative('drag', 'left'), false);
  assert.equal(needsCreative('number'), false);
});
