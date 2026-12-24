import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as W from '../src/workshops-model.mjs';
import { WORKSHOP_LEVELS, KEEP_LINES_MAX } from '../src/folk.mjs';
import { linesFor } from '../src/keep-model.mjs';

const data = JSON.parse(readFileSync(new URL('../data/workshops.json', import.meta.url)));

test('levels match the save, and a finished workshop reaches the most goods', () => {
  assert.equal(W.LEVELS, WORKSHOP_LEVELS);
  assert.equal(linesFor('Expert', W.extraLines(W.LEVELS)), KEEP_LINES_MAX);
  assert.deepEqual([0, 1, 2, 3, 4].map(W.extraLines), [0, 0, 1, 1, 2]);
  assert.deepEqual(W.gains(2), { change: 30, room: 1, line: true });
  assert.deepEqual(W.gains(3), { change: 45, room: 1.5, line: false });
  assert.equal(W.changeFactor(undefined), 1);
});

test('eleven skills, four bills each, every one dearer than the last and from three kinds at least', () => {
  assert.equal(Object.keys(data).length, 11);
  for (const [skill, list] of Object.entries(data)) {
    assert.equal(list.length, W.LEVELS, skill);
    list.forEach((b, i) => {
      assert.ok(b.items.length >= 3, `${skill} ${i}`);
      assert.ok(b.items.every(([id, qty]) => /^melvor[DF]:/.test(id) && Number.isInteger(qty) && qty > 0), `${skill} ${i}`);
      if (i > 0) assert.ok(b.gp > list[i - 1].gp, `${skill} ${i}`);
    });
  }
});

test('the next bill: the demo gets goods it has, or none', () => {
  const smith = 'melvorD:Smithing';
  assert.equal(W.nextBill(data, smith, 0).items[2].id, 'melvorD:Fire_Rune');
  assert.equal(W.nextBill(data, smith, 0, (id) => id !== 'melvorD:Fire_Rune').items[2].id, 'melvorD:Trout');
  assert.equal(W.nextBill(data, smith, 1, (id) => id !== 'melvorD:Fire_Rune'), null);
  assert.equal(W.nextBill(data, smith, 4), null);
  assert.equal(W.nextBill(data, 'x:Other', 0), null);
  assert.equal(W.nextBill(data, smith, 2).hiring, 62);
});

test('a site counts what is made up to its bill, and is built when all is made, banked and paid', () => {
  const bill = { gp: 100, items: [{ id: 'a', qty: 10 }, { id: 'b', qty: 5 }] };
  let made = W.count({}, bill, 'a', 7);
  made = W.count(made, bill, 'a', 7);
  assert.deepEqual(made, { a: 10 });
  assert.equal(W.count(made, bill, 'a', 1), made);
  assert.equal(W.count(made, bill, 'x', 1), made);
  made = W.count(made, bill, 'b', 5);
  const p = (bank, gp) => W.progress(bill, made, (id) => bank[id] ?? 0, gp);
  assert.equal(p({ a: 10, b: 5 }, 100).ready, true);
  assert.equal(p({ a: 10, b: 4 }, 100).ready, false, 'sold or used since');
  assert.equal(p({ a: 10, b: 5 }, 40).gpShort, 60);
});
