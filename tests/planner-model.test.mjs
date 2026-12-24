import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../src/planner-model.mjs';

/** Steel: 1 iron ore and 2 coal a bar; a dagger takes a bar and a coal. */
const book = {
  steel: { key: 'a:Steel', skillId: 'smith', per: 1000, inputs: [{ id: 'iron', perHour: 1000 }, { id: 'coal', perHour: 2000 }] },
  dagger: { key: 'a:Dagger', skillId: 'smith', per: 500, inputs: [{ id: 'steel', perHour: 500 }, { id: 'coal', perHour: 500 }] },
  iron: { key: 'a:Iron', skillId: 'mine', per: 800, inputs: [] },
  coal: { key: 'a:Coal', skillId: 'mine', per: 800, inputs: [] },
};
const recipeOf = (id) => book[id] ?? null;

test('a chain adds up a good used twice, raw goods first, and one skill\'s steps share its Folk', () => {
  const r = P.plan('dagger', 100, recipeOf);
  assert.deepEqual(r.steps.map((s) => [s.id, s.perHour]), [['iron', 100], ['coal', 300], ['steel', 100], ['dagger', 100]].sort((a, b) => r.steps.findIndex((s) => s.id === a[0]) - r.steps.findIndex((s) => s.id === b[0])));
  assert.equal(r.steps[r.steps.length - 1].id, 'dagger');
  assert.equal(r.loads.mine, 0.5);
  assert.ok(Math.abs(r.loads.smith - 0.3) < 1e-9);
  assert.equal(r.most, 200, 'the miner is the busiest');
  assert.deepEqual(r.bank, []);
});

test('what no skill makes, or you take from the bank, is listed as such', () => {
  const r = P.plan('dagger', 100, recipeOf, new Set(['coal']));
  assert.deepEqual(r.bank, [{ id: 'coal', perHour: 300 }]);
  assert.equal(r.loads.mine, 0.125);
  assert.deepEqual(P.plan('hide', 5, recipeOf), { steps: [], bank: [{ id: 'hide', perHour: 5 }], loads: {}, most: 0 });
  assert.ok(P.plan('dagger', 1, recipeOf, new Set(['dagger'])).steps.length > 0, 'the good itself is always made');
});

test('actions run side by side share the skill\'s time', () => {
  const trees = { oak: { key: 'o', skillId: 'wood', per: 100, inputs: [] }, yew: { key: 'y', skillId: 'wood', per: 100, inputs: [] }, bow: { key: 'b', skillId: 'f', per: 1000, inputs: [{ id: 'oak', perHour: 1000 }, { id: 'yew', perHour: 500 }] } };
  assert.ok(Math.abs(P.plan('bow', 60, (id) => trees[id]).loads.wood - 0.9) < 1e-9);
  assert.equal(P.plan('bow', 60, (id) => trees[id], new Set(), () => 2).loads.wood, 0.6, 'the longest step still takes its time');
});

test('one id in two skills is two steps', () => {
  const logs = {
    ash: { key: 'x:Log', skillId: 'fire', per: 100, inputs: [{ id: 'log', perHour: 100 }] },
    log: { key: 'x:Log', skillId: 'wood', per: 50, inputs: [] },
  };
  const r = P.plan('ash', 10, (id) => logs[id]);
  assert.deepEqual(r.steps.map((s) => [s.skillId, s.key, s.perHour]), [['wood', 'x:Log', 10], ['fire', 'x:Log', 10]]);
  assert.deepEqual(r.loads, { fire: 0.1, wood: 0.2 });
  assert.deepEqual(P.amounts(r.steps).map((a) => [a.skillId, a.qty]), [['wood', 40], ['fire', 240]]);
  assert.deepEqual(P.amounts(r.steps, 100).map((a) => a.qty), [40, 100], 'never past what a line holds');
});

test('a recipe that needs itself ends at the bank', () => {
  const loop = { x: { key: 'k', skillId: 's', per: 10, inputs: [{ id: 'x', perHour: 5 }] } };
  assert.deepEqual(P.plan('x', 10, (id) => loop[id]).bank, [{ id: 'x', perHour: 5 }]);
});

test('amounts: a day of the good, four hours of what is on the way, rounded up', () => {
  assert.equal(P.round2(1234), 1300);
  assert.equal(P.round2(1200), 1200);
  assert.equal(P.round2(7), 7);
  assert.equal(P.round2(0.2), 1);
  const r = P.plan('steel', 100, recipeOf);
  assert.deepEqual(P.amounts(r.steps).map((a) => [a.key, a.qty]), [['a:Iron', 400], ['a:Coal', 800], ['a:Steel', 2400]]);
});

test('a slow plan still keeps twenty minutes of the work a good goes into, or all that line ever takes', () => {
  // Two daggers an hour: four hours of them take 8 steel, but a full line of 48 daggers takes 48, and its coal as many.
  const slow = Object.fromEntries(P.amounts(P.plan('dagger', 2, recipeOf).steps).map((a) => [a.key, a.qty]));
  assert.equal(slow['a:Dagger'], 48);
  assert.equal(slow['a:Steel'], 48);
  assert.equal(slow['a:Iron'], 48);
  assert.equal(slow['a:Coal'], 96);
  // A long line: no more than twenty minutes of it.
  const long = Object.fromEntries(P.amounts(P.plan('dagger', 20, recipeOf).steps).map((a) => [a.key, a.qty]));
  assert.equal(long['a:Dagger'], 480);
  assert.equal(long['a:Steel'], 170);
});

test('amounts go into the lists Folks have; the bigger amount wins, and what has no place is named', () => {
  const holders = { mine: { folkId: 'm', lines: [{ id: 'a:Coal', qty: 5000 }], max: 1 } };
  const r = P.merge([{ key: 'a:Coal', skillId: 'mine', qty: 800 }, { key: 'a:Iron', skillId: 'mine', qty: 400 }, { key: 'a:Steel', skillId: 'smith', qty: 9 }], (id) => holders[id]);
  assert.deepEqual(r.writes, [{ folkId: 'm', skillId: 'mine', lines: [{ id: 'a:Coal', qty: 5000 }], added: [{ id: 'a:Coal', qty: 5000 }] }]);
  assert.deepEqual(r.left, [{ key: 'a:Iron', skillId: 'mine', why: 'full' }, { key: 'a:Steel', skillId: 'smith', why: 'folk' }]);
});
