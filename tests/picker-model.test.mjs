import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOpen, matches, plain } from '../src/picker-model.mjs';

test('a search finds every word anywhere in the name, whatever the case, accents and spaces', () => {
  assert.ok(matches('Mithril Bar', 'bar mith'));
  assert.ok(matches('Épée en fer', 'epee'));
  assert.ok(matches('Äschenholz', 'asch'));
  assert.ok(matches('\u200b伐木\u200b斧', '伐木斧'));
  assert.ok(matches('バナナ', 'バナ'));
  assert.ok(!matches('バナナ', 'ハナ'), 'a voiced kana is another letter');
  assert.ok(matches('Iron Bar', '  '));
  assert.ok(!matches('Iron Bar', 'iron ore'));
  assert.ok(!matches('Iron Bar', '.*'));
  assert.equal(plain('Ｉｒｏｎ　Bar'), 'iron bar');
});

test('the list opens for a search, by your press, for a first pick, then by what you kept or the screen', () => {
  assert.equal(isOpen({ text: 'a', pressed: false, small: true }), true);
  assert.equal(isOpen({ text: ' ', pressed: false, first: true }), false);
  assert.equal(isOpen({ first: true, kept: false, small: true }), true);
  assert.equal(isOpen({ kept: false }), false);
  assert.equal(isOpen({ kept: true, small: true }), true);
  assert.equal(isOpen({ small: true }), false);
  assert.equal(isOpen(), true);
});
