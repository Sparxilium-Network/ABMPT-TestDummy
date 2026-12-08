// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HudTracker } from '../hud.js';

const id = (v: unknown) => v;

function tracker() {
  const h = new HudTracker(id);
  h.handle('scoreboard_objective', { name: 'side', action: 0, displayText: { text: 'My Server', color: 'gold' } });
  h.handle('scoreboard_display_objective', { position: 1, name: 'side' });
  return h;
}

test('sidebar lines sort by score then name, hide # holders, cut to 15', () => {
  const h = tracker();
  h.handle('scoreboard_score', { itemName: 'b', scoreName: 'side', value: 5 });
  h.handle('scoreboard_score', { itemName: 'A', scoreName: 'side', value: 5 });
  h.handle('scoreboard_score', { itemName: 'top', scoreName: 'side', value: 9 });
  h.handle('scoreboard_score', { itemName: '#hidden', scoreName: 'side', value: 99 });
  for (let i = 0; i < 20; i++) h.handle('scoreboard_score', { itemName: `x${i}`, scoreName: 'side', value: -1 });
  const s = h.sidebar('me')!;
  assert.deepEqual(s.title, { text: 'My Server', color: 'gold' });
  assert.equal(s.lines.length, 15);
  assert.deepEqual(s.lines.slice(0, 3).map((l) => l.owner), ['top', 'A', 'b']);
  assert.deepEqual(s.lines[0].number, { text: '9', color: 'red' });
});

test('per-score display name and number formats (1.20.3+)', () => {
  const h = new HudTracker(id);
  h.handle('scoreboard_objective', { name: 'side', action: 0, displayText: 'T', number_format: 0 });
  h.handle('scoreboard_display_objective', { position: 1, name: 'side' });
  h.handle('scoreboard_score', { itemName: 'l1', scoreName: 'side', value: 2, display_name: { text: 'Coins: 10' } });
  h.handle('scoreboard_score', { itemName: 'l2', scoreName: 'side', value: 1, number_format: 2, styling: { text: 'X' } });
  h.handle('scoreboard_score', { itemName: 'l3', scoreName: 'side', value: 0, number_format: 1, styling: { color: 'green' } });
  const [l1, l2, l3] = h.sidebar()!.lines;
  assert.deepEqual(l1.text, { text: 'Coins: 10' });
  assert.equal(l1.number, undefined);
  assert.deepEqual(l2.number, { text: 'X' });
  assert.deepEqual(l3.number, { color: 'green', text: '0' });
});

test('team prefix, suffix and color decorate the line; team-colored sidebar wins for members', () => {
  const h = tracker();
  h.handle('teams', { team: 't1', mode: 'add', prefix: { text: '[VIP] ' }, suffix: '', formatting: 10, players: ['line1', 'me'] });
  h.handle('scoreboard_score', { itemName: 'line1', scoreName: 'side', value: 1 });
  assert.deepEqual(h.sidebar('me')!.lines[0].text, { text: '', extra: [{ text: '[VIP] ' }, { text: 'line1', color: 'green' }] });
  assert.deepEqual(h.teamView('me'), { prefix: { text: '[VIP] ' }, suffix: '', color: 'green' });

  h.handle('scoreboard_objective', { name: 'greens', action: 0, displayText: 'G' });
  h.handle('scoreboard_display_objective', { position: 3 + 10, name: 'greens' });
  assert.equal(h.sidebar('me')!.objective, 'greens');
  assert.equal(h.sidebar('other')!.objective, 'side');

  h.handle('teams', { team: 't1', mode: 'leave', players: ['me'] });
  assert.equal(h.sidebar('me')!.objective, 'side');
  h.handle('teams', { team: 't1', mode: 'remove' });
  assert.equal(h.teamView('line1'), undefined);
});

test('reset_score, legacy remove action, objective removal', () => {
  const h = tracker();
  h.handle('scoreboard_score', { itemName: 'a', scoreName: 'side', value: 1 });
  h.handle('scoreboard_score', { itemName: 'b', scoreName: 'side', value: 2 });
  h.handle('reset_score', { entity_name: 'a', objective_name: 'side' });
  h.handle('scoreboard_score', { itemName: 'b', scoreName: '', value: 0, action: 1 });
  assert.equal(h.sidebar()!.lines.length, 0);
  h.handle('scoreboard_objective', { name: 'side', action: 1 });
  assert.equal(h.sidebar(), undefined);
});

test('default number color depends on the slot', () => {
  const h = new HudTracker(id);
  h.handle('scoreboard_objective', { name: 'hp', action: 0, displayText: 'HP' });
  h.handle('scoreboard_display_objective', { position: 0, name: 'hp' });
  h.handle('scoreboard_score', { itemName: 'Bob', scoreName: 'hp', value: 7 });
  assert.deepEqual(h.scoresIn(0)!.scores.get('Bob'), { value: 7, number: { text: '7', color: 'yellow' } });
  h.handle('scoreboard_display_objective', { position: 2, name: 'hp' });
  assert.deepEqual(h.scoresIn(2)!.scores.get('Bob'), { value: 7, number: { text: '7' } });
});

test('boss bars and tab header/footer', () => {
  const h = new HudTracker(id);
  h.handle('boss_bar', { entityUUID: 'u1', action: 0, title: { text: 'Boss' }, health: 0.5, color: 2, dividers: 1, flags: 1 });
  h.handle('boss_bar', { entityUUID: 'u1', action: 2, health: 0.25 });
  h.handle('boss_bar', { entityUUID: 'u1', action: 3, title: { text: 'Boss 2' } });
  assert.deepEqual(h.bossBarList(), [
    { id: 'u1', title: { text: 'Boss 2' }, health: 0.25, color: 'red', style: 'notched_6', darkenSky: true, dragonBar: false, fog: false },
  ]);
  h.handle('boss_bar', { entityUUID: 'u1', action: 1 });
  assert.deepEqual(h.bossBarList(), []);
  h.handle('playerlist_header', { header: { text: 'H' }, footer: { text: 'F' } });
  assert.deepEqual([h.header, h.footer], [{ text: 'H' }, { text: 'F' }]);
});
