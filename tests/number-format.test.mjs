import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortNumber } from '../src/number-format.mjs';

test('shortNumber keeps small numbers whole and shortens big ones, rounded down', () => {
  assert.equal(shortNumber(0), '0');
  assert.equal(shortNumber(9999), '9999');
  assert.equal(shortNumber(12345), '12.3K');
  assert.equal(shortNumber(125000), '125K');
  assert.equal(shortNumber(511842), '511K');
  assert.equal(shortNumber(999999), '999K');
  assert.equal(shortNumber(1005430), '1M');
  assert.equal(shortNumber(2500000), '2.5M');
  assert.equal(shortNumber(99_990_000), '99.9M');
  assert.equal(shortNumber(100_000_000), '100M');
  assert.equal(shortNumber(123_456_789_000), '123B');
  assert.equal(shortNumber(-2500000), '\u22122.5M'); // a true minus sign, not a hyphen
  assert.equal(shortNumber(1234.9), '1234');
});

test('shortNumber takes the unit from the language, its space kept and unbreakable', () => {
  const words = { de: { NUM_K: ' Tsd.', NUM_M: ' Mio.' }, zh: { NUM_K: '千', NUM_M: '百万' }, ja: { NUM_K: 'K', NUM_M: '百万' } };
  try {
    globalThis.getLangString = (key) => words.de[key];
    assert.equal(shortNumber(12345), '12.3 Tsd.');
    assert.equal(shortNumber(127_000_000), '127 Mio.');
    globalThis.getLangString = (key) => words.zh[key];
    // A Chinese unit is tied to its digits by a word joiner: Chinese may break before any character.
    assert.equal(shortNumber(12345), '12.3\u2060千');
    assert.equal(shortNumber(2_500_000), '2.5\u2060百万');
    globalThis.getLangString = (key) => words.ja[key];
    assert.equal(shortNumber(12345), '12.3K'); // a Latin unit needs no joiner
    assert.equal(shortNumber(2_500_000), '2.5\u2060百万');
  } finally {
    delete globalThis.getLangString;
  }
});

test('shortNumber passes a value that is not a number through', () => {
  assert.equal(shortNumber(Infinity), 'Infinity');
  assert.equal(shortNumber('x'), 'x');
});
