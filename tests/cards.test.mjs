import test from 'node:test';
import assert from 'node:assert/strict';
import { splitCount } from '../src/cards.mjs';

test('a button label splits into its word and its count, with or without a space', () => {
  assert.deepEqual(splitCount('Gear 2/5'), { word: 'Gear', count: ' 2/5' });
  assert.deepEqual(splitCount('装備0/17'), { word: '装備', count: '0/17' });
  assert.deepEqual(splitCount('特質 2/3'), { word: '特質', count: ' 2/3' });
  assert.deepEqual(splitCount('Équipement'), { word: 'Équipement', count: '' });
});
