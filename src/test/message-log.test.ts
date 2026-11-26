// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageLog } from '../message-log.js';

test('assigns increasing ids and trims to capacity', () => {
  const log = new MessageLog(3);
  for (let i = 1; i <= 5; i++) log.add({ type: 'system', text: `m${i}` });
  assert.equal(log.lastId, 5);
  const { entries } = log.query({ limit: 10 });
  assert.deepEqual(entries.map((e) => e.text), ['m3', 'm4', 'm5']);
});

test('query filters by sinceId, type and pattern', () => {
  const log = new MessageLog(100);
  log.add({ type: 'chat', text: 'hello', sender: 'Alice' });
  log.add({ type: 'system', text: 'Teleporting...' });
  log.add({ type: 'actionbar', text: 'Balance: 10' });
  log.add({ type: 'system', text: 'Home set.' });

  assert.deepEqual(log.query({ types: ['system'] }).entries.map((e) => e.id), [2, 4]);
  assert.deepEqual(log.query({ sinceId: 2 }).entries.map((e) => e.id), [3, 4]);
  assert.deepEqual(log.query({ pattern: /home/i }).entries.map((e) => e.id), [4]);
});

test('limit keeps newest without sinceId and oldest with sinceId', () => {
  const log = new MessageLog(100);
  for (let i = 1; i <= 5; i++) log.add({ type: 'system', text: `m${i}` });
  const newest = log.query({ limit: 2 });
  assert.deepEqual(newest.entries.map((e) => e.id), [4, 5]);
  assert.equal(newest.truncated, true);
  const paged = log.query({ sinceId: 1, limit: 2 });
  assert.deepEqual(paged.entries.map((e) => e.id), [2, 3]);
});

test('waitFor resolves with an existing match immediately', async () => {
  const log = new MessageLog(10);
  log.add({ type: 'system', text: 'done' });
  const e = await log.waitFor({ pattern: /done/ }, 1000);
  assert.equal(e?.id, 1);
});

test('waitFor resolves when a future message matches', async () => {
  const log = new MessageLog(10);
  log.add({ type: 'system', text: 'old done' });
  const p = log.waitFor({ sinceId: log.lastId, pattern: /done/, types: ['system'] }, 1000);
  log.add({ type: 'chat', text: 'chat done' });
  log.add({ type: 'system', text: 'new done' });
  const e = await p;
  assert.equal(e?.text, 'new done');
});

test('waitFor resolves null on timeout', async () => {
  const log = new MessageLog(10);
  const e = await log.waitFor({ pattern: /never/ }, 50);
  assert.equal(e, null);
});

test('global-flag regexes do not skip matches', () => {
  const log = new MessageLog(10);
  log.add({ type: 'system', text: 'abc' });
  log.add({ type: 'system', text: 'abc' });
  assert.equal(log.query({ pattern: /abc/g }).entries.length, 2);
});

test('formatEntry does not repeat a sender already shown in the text', async () => {
  const { formatEntry } = await import('../message-log.js');
  const base = { id: 1, time: 't', type: 'chat' as const };
  assert.equal(formatEntry({ ...base, sender: 'Bob', text: '<Bob> hi' }), '#1 t [chat] <Bob> hi');
  assert.equal(formatEntry({ ...base, sender: 'Bob', text: '[VIP] Bob: hi' }), '#1 t [chat] <Bob> [VIP] Bob: hi');
  assert.equal(formatEntry({ ...base, type: 'system', text: 'Saved.' }), '#1 t [system] Saved.');
});
