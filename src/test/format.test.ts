// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LORE_STYLE, toTaggedText } from '../format.js';

test('plain text and unstyled components stay as they are', () => {
  assert.equal(toTaggedText('hello'), 'hello');
  assert.equal(toTaggedText({ text: 'a', extra: ['b', { text: 'c' }] }), 'abc');
  assert.equal(toTaggedText(42), '42');
});

test('colors and decorations become nested tags, inherited by children', () => {
  const component = {
    text: '',
    extra: [
      { text: '[Shop]', color: 'gold' },
      ' ',
      { text: 'Bought! ', color: 'green' },
      'Balance ',
      { text: '100', color: 'yellow', bold: true },
    ],
  };
  assert.equal(
    toTaggedText(component),
    '<gold>[Shop]</gold> <green>Bought! </green>Balance <yellow><bold>100</bold></yellow>',
  );
  assert.equal(
    toTaggedText({ text: 'A', color: 'red', extra: [{ text: 'B', italic: true }, { text: 'C', color: 'blue' }] }),
    '<red>A</red><red><italic>B</italic></red><blue>C</blue>',
  );
});

test('explicit false turns an inherited decoration off', () => {
  assert.equal(toTaggedText({ text: 'x', bold: true, extra: [{ text: 'y', bold: false }] }), '<bold>x</bold>y');
});

test('hex colors are lowercased; unknown colors are ignored', () => {
  assert.equal(toTaggedText({ text: 'h', color: '#FFAA00' }), '<#ffaa00>h</#ffaa00>');
  assert.equal(toTaggedText({ text: 'h', color: 'reset' }), 'h');
});

test('adjacent runs with the same style are merged', () => {
  assert.equal(toTaggedText({ text: '', extra: [{ text: 'a', color: 'red' }, { text: 'b', color: 'red' }] }), '<red>ab</red>');
});

test('JSON text arrays: the first element is the parent of the rest', () => {
  assert.equal(toTaggedText([{ text: 'a', color: 'red' }, 'b']), '<red>ab</red>');
  assert.equal(toTaggedText(['', { text: 'x', color: 'aqua' }]), '<aqua>x</aqua>');
});

test('translations fill placeholders with styled arguments', () => {
  const lang = { 'chat.type.text': '<%s> %s', 'x.pos': '%2$s then %1$s, 100%%' };
  assert.equal(
    toTaggedText({ translate: 'chat.type.text', with: [{ text: 'Bob', color: 'aqua' }, 'hi'] }, lang),
    '\\<<aqua>Bob</aqua>> hi',
  );
  assert.equal(toTaggedText({ translate: 'x.pos', with: ['a', 'b'] }, lang), 'b then a, 100%');
  assert.equal(toTaggedText({ translate: 'missing.key', fallback: 'Fallback' }, lang), 'Fallback');
  assert.equal(toTaggedText({ translate: 'missing.key' }, lang), 'missing.key');
});

test('legacy section codes', () => {
  assert.equal(toTaggedText('§aGreen §lbold§r plain'), '<green>Green </green><green><bold>bold</bold></green> plain');
  // A color code clears decorations
  assert.equal(toTaggedText('§l§cred'), '<red>red</red>');
  // Spigot hex
  assert.equal(toTaggedText('§x§f§f§0§0§0§0hex'), '<#ff0000>hex</#ff0000>');
});

test('base style: vanilla lore is dark purple italic unless overridden', () => {
  assert.equal(toTaggedText({ text: 'lore' }, {}, LORE_STYLE), '<dark_purple><italic>lore</italic></dark_purple>');
  assert.equal(toTaggedText({ text: 'lore', color: 'gray', italic: false }, {}, LORE_STYLE), '<gray>lore</gray>');
});

test('a literal "<" is escaped so unparsed MiniMessage tags stand out', () => {
  assert.equal(toTaggedText('<green>oops'), '\\<green>oops');
});

test('NBT booleans and the empty-key text form', () => {
  assert.equal(toTaggedText({ '': 'n', bold: 1 }), '<bold>n</bold>');
});
