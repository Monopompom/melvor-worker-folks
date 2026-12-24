import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../src/flow-model.mjs';

const HOUR = 3_600_000;

test('made and used are per hour, and what shrinks says how long it lasts', () => {
  const f = F.createFlow();
  F.addMade(f, 'ore', 100);
  F.addUsed(f, 'ore', 150);
  F.addMade(f, 'bar', 50);
  F.tick(f, 1_800_000);
  const v = F.view(f, (id) => (id === 'ore' ? 400 : 5));
  assert.equal(v.ready, true);
  assert.deepEqual(v.goods[0], { id: 'ore', made: 200, used: 300, have: 400, all: 400, lastsMs: 4 * HOUR, waitMs: 0 });
  assert.equal(v.goods[1].lastsMs, null, 'a good nobody uses never runs out');
  assert.deepEqual(v.head, { kind: 'out', id: 'ore', lastsMs: 4 * HOUR });
});

test('what the crew holds counts to how long a good lasts; none of it left is short, an even trade is not', () => {
  const f = F.createFlow();
  F.addUsed(f, 'ore', 100);
  F.addMade(f, 'bar', 1000);
  F.addUsed(f, 'bar', 1001);
  F.tick(f, HOUR);
  const v = F.view(f, () => 0, (id) => (id === 'ore' ? 200 : 0));
  assert.equal(v.goods.find((g) => g.id === 'ore').lastsMs, 2 * HOUR);
  assert.equal(v.goods.find((g) => g.id === 'ore').have, 0, 'the bank column is the bank');
  assert.equal(v.goods.find((g) => g.id === 'bar').lastsMs, null);
  assert.deepEqual(F.view(f, () => 0).head, { kind: 'wait', id: 'ore' });
});

test('a good Folks stood waiting for is short, however much too little of it the bank holds', () => {
  const g = { made: 0, used: 0, have: 600, lastsMs: null, waitMs: 5000 };
  assert.equal(F.isShort(g), true);
  assert.equal(F.isShort({ ...g, waitMs: 0 }), false);
  assert.equal(F.isShort({ ...g, made: 10 }), false, 'it grows');
  assert.equal(F.isShort({ ...g, used: 10, lastsMs: 60_000 }), false, 'it says how long it lasts');
  assert.equal(F.isShort({ ...g, have: 0, made: 10 }), true);
  assert.equal(F.isShort({ ...g, lastsMs: 0, waitMs: 0 }), true);
});

test('what Folks wait for comes first and is the head', () => {
  const f = F.createFlow();
  F.addMade(f, 'log', 9000);
  F.addTime(f, 'a', 'work', 60_000);
  F.addTime(f, 'a', 'change', 20_000);
  F.addTime(f, 'a', 'wait', 20_000, 'coal');
  F.addTime(f, 'b', 'wait', 50_000);
  F.tick(f, 300_000);
  const v = F.view(f, () => 0);
  assert.equal(v.goods[0].id, 'coal');
  assert.deepEqual(v.head, { kind: 'wait', id: 'coal' });
  assert.deepEqual(v.folks.map((x) => [x.id, x.work, x.change, x.wait, x.item]), [['b', 0, 0, 1, null], ['a', 0.6, 0.2, 0.2, 'coal']]);
});

test('a Folk with all in stock is no wait and comes after the ones that lack something', () => {
  const f = F.createFlow();
  F.addTime(f, 'idle', 'full', 100_000);
  F.addTime(f, 'short', 'work', 90_000);
  F.addTime(f, 'short', 'wait', 10_000, 'coal');
  F.tick(f, 300_000);
  const v = F.view(f, () => 0);
  assert.deepEqual(v.folks.map((x) => [x.id, x.wait, x.full]), [['short', 0.1, 0], ['idle', 0, 1]]);
});

test('the hour moves on in steps; before five minutes it is still counting', () => {
  const f = F.createFlow();
  F.tick(f, 60_000);
  assert.equal(F.view(f, () => 0).ready, false);
  F.addMade(f, 'old', 10);
  for (let i = 0; i < 12 * 5; i += 1) F.tick(f, 60_000);
  assert.ok(f.steps.length <= F.STEPS);
  assert.deepEqual(F.view(f, () => 0).goods, []);
  assert.deepEqual(F.view(f, () => 0).head, { kind: 'fine' });
  F.addTime(f, 'a', 'work', 1000);
  F.dropFolk(f, 'a');
  assert.deepEqual(F.view(f, () => 0).folks, []);
});
