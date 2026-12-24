import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/keep-model.mjs';
import { normalizeKeep, KEEP_LINES_MAX, KEEP_QTY_MAX, KEEP_MARKS, KEEP_MARK, KEEP_WAITS } from '../src/folk.mjs';

const keepOf = (lines, more = {}) => normalizeKeep({ lines, ...more });
/** A bank of stock counts; `no` the lines without inputs, `one` those with inputs for a single action. */
const viewOf = (stock, { no = [], one = [], closed = [], groups = {}, wanted = [] } = {}) => (l) => ({
  stock: stock[l.id] ?? 0,
  open: !closed.includes(l.id),
  next: !no.includes(l.id),
  batch: !no.includes(l.id) && !one.includes(l.id),
  group: groups[l.id],
  wanted: wanted.includes(l.id),
});

test('a saved list is cleaned: bad and double lines go, an empty list is none', () => {
  assert.equal(normalizeKeep(undefined), null);
  assert.equal(normalizeKeep({ lines: [] }), null);
  assert.equal(normalizeKeep({ lines: [{ id: 'a', qty: 0 }, { id: '', qty: 5 }, null] }), null);
  const k = normalizeKeep({ lines: [{ id: 'a', qty: 5, x: 1 }, { id: 'a', qty: 9 }, { id: 'b', qty: 2e9 }], mark: 60, wait: 'nap', at: ['a', 3], todo: ['b', 'gone', 7] });
  assert.deepEqual(k, { on: true, mark: 50, last: false, lines: [{ id: 'a', qty: 5 }, { id: 'b', qty: M.QTY_MAX }], at: ['a'], busy: false, changing: false, todo: ['b'], wait: null, held: false });
  assert.equal(normalizeKeep({ lines: 'abcdefgh'.split('').map((id) => ({ id, qty: 1 })) }).lines.length, M.LINES_MAX);
  assert.deepEqual(normalizeKeep(JSON.parse(JSON.stringify(k))), k);
});

test('a line starts under its mark and goes on until its amount', () => {
  const idle = keepOf([{ id: 'coal', qty: 1000 }]);
  assert.deepEqual(M.pick(idle, viewOf({ coal: 500 })), { work: [], wait: 'full', short: null, filled: [] });
  assert.deepEqual(M.pick(idle, viewOf({ coal: 499 })).work, ['coal']);
  const busy = keepOf([{ id: 'coal', qty: 1000 }], { at: ['coal'], busy: true });
  assert.deepEqual(M.pick(busy, viewOf({ coal: 999 })).work, ['coal']);
  assert.equal(M.pick(busy, viewOf({ coal: 1000 })).wait, 'full');
  // Set up for coal but standing still: the mark counts again.
  assert.equal(M.pick(keepOf([{ id: 'coal', qty: 1000 }], { at: ['coal'] }), viewOf({ coal: 800 })).wait, 'full');
});

test('the order is the priority: an earlier short line interrupts, a later one does not', () => {
  const lines = [{ id: 'coal', qty: 1000 }, { id: 'iron', qty: 1000 }];
  const onIron = keepOf(lines, { at: ['iron'], busy: true });
  assert.deepEqual(M.pick(onIron, viewOf({ coal: 600, iron: 100 })).work, ['iron'], 'coal is over its mark');
  assert.deepEqual(M.pick(onIron, viewOf({ coal: 400, iron: 100 })).work, ['coal']);
  const onCoal = keepOf(lines, { at: ['coal'], busy: true });
  assert.deepEqual(M.pick(onCoal, viewOf({ coal: 900, iron: 0 })).work, ['coal']);
  assert.deepEqual(M.pick(onCoal, viewOf({ coal: 1000, iron: 0 })).work, ['iron']);
});

test('a new line goes up to its amount once; from then on its mark counts, whatever the other lines still lack', () => {
  const lines = [{ id: 'bar', qty: 1000 }, { id: 'dagger', qty: 1000 }];
  const k = keepOf(lines, { todo: ['bar', 'dagger'] });
  assert.deepEqual(M.pick(k, viewOf({ bar: 900 })).work, ['bar']);
  const r = M.pick(k, viewOf({ bar: 1000 }));
  assert.deepEqual([r.work, r.filled], [['dagger'], ['bar']]);
  // The dagger takes bars: 999 are left, and the bars are not short again before their mark.
  const next = keepOf(lines, { todo: ['dagger'], at: ['dagger'], busy: true });
  assert.deepEqual(M.pick(next, viewOf({ bar: 999 })).work, ['dagger']);
  assert.deepEqual(M.pick(next, viewOf({ bar: 499 })).work, ['bar']);
});

test('a good someone stands still for goes up to its amount, over its mark or not', () => {
  const k = keepOf([{ id: 'bar', qty: 8 }]);
  assert.equal(M.pick(k, viewOf({ bar: 4 })).wait, 'full');
  assert.deepEqual(M.pick(k, viewOf({ bar: 4 }, { wanted: ['bar'] })).work, ['bar']);
  assert.equal(M.pick(k, viewOf({ bar: 8 }, { wanted: ['bar'] })).wait, 'full');
});

test('starting never asks for more of an input than what always stays in stock of it', () => {
  assert.equal(M.batchNeed(2, 300), 600);
  assert.equal(M.batchNeed(2, 300, 50), 50);
  assert.equal(M.batchNeed(2, 300, 1), 2, 'an action at least');
});

test('a line without inputs is passed over; with none left the Folk waits for the first', () => {
  const lines = [{ id: 'bar', qty: 100 }, { id: 'dagger', qty: 100 }];
  const k = keepOf(lines);
  assert.deepEqual(M.pick(k, viewOf({}, { no: ['bar'] })), { work: ['dagger'], wait: null, short: 'bar', filled: [] });
  assert.deepEqual(M.pick(k, viewOf({}, { no: ['bar', 'dagger'] })), { work: [], wait: 'inputs', short: 'bar', filled: [] });
  // Inputs for one action keep a running line going, but don't start one.
  assert.deepEqual(M.pick(k, viewOf({}, { one: ['bar'] })).work, ['dagger']);
  assert.deepEqual(M.pick(keepOf(lines, { at: ['bar'], busy: true }), viewOf({}, { one: ['bar'] })).work, ['bar']);
});

test('all full: the last line goes on when asked, while it has inputs', () => {
  const lines = [{ id: 'bar', qty: 10 }, { id: 'dagger', qty: 10 }];
  const full = { bar: 10, dagger: 10 };
  const k = keepOf(lines, { last: true, at: ['bar'], busy: true });
  assert.deepEqual(M.pick(k, viewOf(full)), { work: ['dagger'], wait: null, short: null, filled: ['bar', 'dagger'] });
  assert.equal(M.pick(k, viewOf(full, { no: ['dagger'] })).wait, 'full');
  assert.deepEqual(M.pick(keepOf(lines, { last: true, at: ['dagger'], busy: true }), viewOf({ bar: 4, dagger: 99 })).work, ['bar']);
});

test('trees: as many short lines at once as can be cut, of one realm', () => {
  const lines = [{ id: 'oak', qty: 10 }, { id: 'gloom', qty: 10 }, { id: 'yew', qty: 10 }];
  const v = viewOf({}, { groups: { oak: 'm', gloom: 'a', yew: 'm' } });
  assert.deepEqual(M.pick(keepOf(lines), v, { limit: 2 }).work, ['oak', 'yew']);
  assert.deepEqual(M.pick(keepOf(lines), v, { limit: 1 }).work, ['oak']);
});

test('lines past the tier and actions that cannot run are left out', () => {
  const lines = [{ id: 'a', qty: 10 }, { id: 'b', qty: 10 }];
  assert.equal(M.pick(keepOf(lines), viewOf({ a: 10 }), { max: 1 }).wait, 'full');
  assert.deepEqual(M.pick(keepOf(lines), viewOf({}, { closed: ['a'] })).work, ['b']);
  assert.deepEqual(M.pick(keepOf(lines), viewOf({}, { closed: ['a', 'b'] })), { work: [], wait: 'full', short: null, filled: [] });
});

test('a changeover comes with new work, not with the first or with less of the same', () => {
  assert.equal(M.needsChange([], ['a']), false);
  assert.equal(M.needsChange(['a'], ['a']), false);
  assert.equal(M.needsChange(['a', 'b'], ['b']), false);
  assert.equal(M.needsChange(['a'], ['a', 'b']), true);
  assert.equal(M.changeMs('Newbie'), 600_000);
  assert.equal(M.changeMs('Expert', 0.5), 90_000);
  assert.ok(M.linesFor('Newbie') < M.linesFor('Expert') && M.linesFor('Expert', 2) === M.LINES_MAX);
});

test('the amount field starts by goods and stage, and takes grouped digits', () => {
  assert.equal(M.defaultQty('gather', 18), 1000);
  assert.equal(M.defaultQty('goods', 40), 1000);
  assert.equal(M.defaultQty('ammo', 79), 10_000);
  assert.equal(M.defaultQty('gear', 120), 500);
  assert.equal(M.defaultQty('unknown', 1), 500);
  assert.deepEqual(M.qtyOf('1,500'), { qty: 1500 });
  assert.deepEqual(M.qtyOf('1 500'), { qty: 1500 });
  assert.deepEqual(M.qtyOf('1.000.000'), { qty: 1_000_000 });
  assert.deepEqual(M.qtyOf('1’500'), { qty: 1500 });
  for (const raw of ['2.5', '0,5', '1,5000', '12,34', '1.000,000', '1,', '', '0', '-4', 'abc', '1e5', '2000000000']) assert.deepEqual(M.qtyOf(raw), { bad: true }, raw);
});

test('lines are added, changed, moved and removed without touching the old list', () => {
  const a = [{ id: 'a', qty: 1 }];
  assert.deepEqual(M.addLine(a, 'b', 5, 2), { lines: [{ id: 'a', qty: 1 }, { id: 'b', qty: 5 }] });
  assert.deepEqual(M.addLine(a, 'a', 7, 1), { lines: [{ id: 'a', qty: 7 }] }, 'the same action takes the new amount, full or not');
  assert.deepEqual(M.addLine(a, 'b', 5, 1), { error: 'full' });
  assert.deepEqual(M.addLine(a, 'b', 0, 2), { error: 'qty' });
  assert.deepEqual(M.moveUp([{ id: 'a', qty: 1 }, { id: 'b', qty: 2 }], 'b').map((l) => l.id), ['b', 'a']);
  assert.deepEqual(M.moveUp(a, 'a'), a);
  assert.deepEqual(M.removeLine(a, 'a'), []);
  assert.deepEqual(a, [{ id: 'a', qty: 1 }]);
});

test('starting asks for ten minutes of inputs, or what is missing', () => {
  assert.equal(M.batchActions(10_000, 1, 2000), 300);
  assert.equal(M.batchActions(20, 1, 2000), 20);
  assert.equal(M.batchActions(1, 15, 2000), 1);
});

test('two lists are the same by what they ask for', () => {
  const a = keepOf([{ id: 'a', qty: 1 }]);
  assert.equal(M.sameKeep(a, keepOf([{ id: 'a', qty: 1 }], { busy: true, at: ['a'] })), true);
  assert.equal(M.sameKeep(a, keepOf([{ id: 'a', qty: 2 }])), false);
  assert.equal(M.sameKeep(a, null), false);
  assert.equal(M.sameKeep(null, undefined), true);
});

test('the save module and the rules hold the same limits', () => {
  assert.deepEqual([KEEP_LINES_MAX, KEEP_QTY_MAX, KEEP_MARK], [M.LINES_MAX, M.QTY_MAX, M.DEFAULT_MARK]);
  assert.deepEqual(KEEP_MARKS, M.MARKS);
  assert.deepEqual(KEEP_WAITS, M.WAITS);
});
