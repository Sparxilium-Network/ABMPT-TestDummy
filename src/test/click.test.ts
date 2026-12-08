// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeButton, describeHover, findButtons } from '../click.js';

test('no interaction, no buttons', () => {
  assert.deepEqual(findButtons({ text: 'hello', color: 'red' }), []);
  assert.deepEqual(findButtons('plain'), []);
});

test('1.21.5+ click_event / hover_event, children inherit and form one button', () => {
  const msg = {
    text: 'Trade request ',
    extra: [
      {
        text: '[',
        click_event: { action: 'run_command', command: '/trade accept 3' },
        hover_event: { action: 'show_text', value: { text: 'Click to accept', color: 'green' } },
        extra: [{ text: 'Accept', color: 'green' }, ']'],
      },
      ' ',
      { text: '[Deny]', click_event: { action: 'run_command', command: 'trade deny 3' } },
    ],
  };
  const buttons = findButtons(msg);
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].text, '[Accept]');
  assert.equal(buttons[0].action, 'run_command');
  assert.equal(buttons[0].value, '/trade accept 3');
  assert.equal(buttons[1].text, '[Deny]');
  assert.equal(buttons[1].value, 'trade deny 3');
  assert.equal(describeButton(buttons[0]), '[1] "[Accept]" run_command /trade accept 3 (hover: Click to accept)');
  assert.equal(describeButton(buttons[0], {}, 'tagged'), '[1] "[Accept]" run_command /trade accept 3 (hover: <green>Click to accept</green>)');
});

test('older clickEvent / hoverEvent with value and contents', () => {
  const [b] = findButtons({
    text: 'site',
    clickEvent: { action: 'open_url', value: 'https://example.com' },
    hoverEvent: { action: 'show_text', contents: 'Open' },
  });
  assert.equal(b.action, 'open_url');
  assert.equal(b.value, 'https://example.com');
  assert.equal(describeHover(b.hover!), 'Open');
});

test('suggest_command, copy_to_clipboard, insertion and custom', () => {
  const buttons = findButtons({
    text: '',
    extra: [
      { text: 'A', click_event: { action: 'suggest_command', command: '/msg Bob ' } },
      { text: 'B', click_event: { action: 'copy_to_clipboard', value: 'XYZ' } },
      { text: 'C', insertion: 'Bob' },
      { text: 'D', click_event: { action: 'custom', id: 'myplugin:vote', payload: { choice: 2 } } },
    ],
  });
  assert.deepEqual(buttons.map((b) => [b.text, b.action, b.value]), [
    ['A', 'suggest_command', '/msg Bob '],
    ['B', 'copy_to_clipboard', 'XYZ'],
    ['C', undefined, undefined],
    ['D', 'custom', 'myplugin:vote'],
  ]);
  assert.equal(buttons[2].insertion, 'Bob');
  assert.deepEqual(buttons[3].payload, { choice: 2 });
  assert.equal(describeButton(buttons[3]), '[4] "D" custom myplugin:vote payload={"choice":2}');
});

test('buttons inside translation arguments', () => {
  const lang = { 'x.invite': '%s invited you: %s' };
  const buttons = findButtons(
    { translate: 'x.invite', with: ['Bob', { text: 'Join', click_event: { action: 'run_command', command: '/join' } }] },
    lang,
  );
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].text, 'Join');
});

test('same click settings on separate components are separate buttons', () => {
  const click = { action: 'run_command', command: '/a' };
  const buttons = findButtons({ text: '', extra: [{ text: 'x', click_event: click }, 'gap', { text: 'y', click_event: click }] });
  assert.deepEqual(buttons.map((b) => b.text), ['x', 'y']);
});

test('hover show_item and show_entity summaries', () => {
  assert.equal(
    describeHover({ action: 'show_item', id: 'minecraft:diamond', count: 3, components: { 'minecraft:custom_name': 'Gem' } }),
    'item minecraft:diamond x3 "Gem"',
  );
  assert.equal(describeHover({ action: 'show_item', contents: { id: 'minecraft:stone' } }), 'item minecraft:stone');
  assert.equal(describeHover({ action: 'show_entity', id: 'minecraft:pig', name: { text: 'Bacon' } }), 'entity minecraft:pig "Bacon"');
  assert.equal(describeHover({ action: 'show_entity', contents: { type: 'minecraft:cow', id: 'uuid' } }), 'entity minecraft:cow');
});

test('NBT components keep the raw custom payload (int arrays survive), hidden from JSON output', async () => {
  const { toComponentJson } = await import('../text.js');
  const payload = { type: 'compound', value: { id: { type: 'intArray', value: [1, 2, 3, 4] } } };
  const tag = {
    type: 'compound',
    value: {
      text: { type: 'string', value: 'Callback' },
      click_event: {
        type: 'compound',
        value: {
          action: { type: 'string', value: 'custom' },
          id: { type: 'string', value: 'paper:click_callback' },
          payload,
        },
      },
    },
  };
  const json = toComponentJson(tag);
  const [b] = findButtons(json);
  assert.equal(b.value, 'paper:click_callback');
  assert.deepEqual(b.payload, { id: '00000001000000020000000300000004' });
  assert.deepEqual(b.payloadNbt, payload);
  assert.ok(!JSON.stringify(json).includes('payloadNbt'));
});
