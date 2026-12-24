import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortTime, hoursText, workHoursText } from '../src/time-format.mjs';

test('shortTime never shows 60s or a leading 0h (scan A-12, C-26)', () => {
  assert.equal(shortTime(299500), '5m 0s');
  assert.equal(shortTime(299000), '4m 59s');
  assert.equal(shortTime(184000), '3m 4s');
  assert.equal(shortTime(86400000 - 3), '1d');
  assert.equal(shortTime(67 * 3600000 + 57 * 60000), '2d 19h');
  assert.equal(shortTime(6 * 3600000), '6h');
  assert.equal(shortTime(48 * 3600000), '2d');
  assert.equal(shortTime(86_100_000), '23h 55m');
  assert.equal(shortTime(17_200), '18s');
  assert.equal(shortTime(0), '0s');
  assert.equal(shortTime(-5), '0s');
  assert.equal(shortTime(1), '1s');
});

test('hoursText rounds down to one decimal under 100 h', () => {
  assert.equal(hoursText(0.27), '0.2');
  assert.equal(hoursText(99.99), '99.9');
  assert.equal(hoursText(123.7), '123');
  assert.equal(hoursText(Infinity), '∞');
});

test('a few minutes of work read "<0.1", with the decimal mark of the player\'s language', () => {
  assert.equal(workHoursText(0.02), '<0.1');
  assert.equal(workHoursText(0), '0.0');
  assert.equal(workHoursText(0.1), '0.1');
  assert.equal(workHoursText(2.56), '2.5');
  globalThis.formatFixed = (n, d) => n.toFixed(d).replace('.', ',');
  try {
    assert.equal(workHoursText(0.02), '<0,1');
    assert.equal(workHoursText(8), '8,0');
  } finally { delete globalThis.formatFixed; }
});
