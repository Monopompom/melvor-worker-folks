import test from 'node:test';
import assert from 'node:assert/strict';
import { counts, restockable, mergeItems, runningBank, payable, byReason, settleWhy, sameItems, billKey } from '../src/bulk-model.mjs';

const row = (o) => ({ working: false, hasSkill: true, available: true, onStrike: false, ownStock: false, onHaul: false, ...o });

test('counts: working Folks stop, idle ones with a skill that may work restart', () => {
  const c = counts([row({ working: true }), row({}), row({ hasSkill: false }), row({ available: false, onStrike: true })]);
  assert.deepEqual(c, { stop: 1, restart: 1, restock: 0, settle: 1 });
});

test('counts: restock leaves out the haul', () => {
  const c = counts([row({ ownStock: true }), row({ ownStock: true, onHaul: true, working: true })]);
  assert.equal(c.restock, 1);
});

test('restock counts only Folks with a skill that takes inputs', () => {
  const walker = row({ ownStock: true, hasSkill: false, onHaul: true });
  const gatherer = row({ ownStock: true, noInputs: true });
  const smith = row({ ownStock: true });
  assert.equal(restockable(walker), false);
  assert.equal(restockable(gatherer), false);
  assert.equal(restockable(smith), true);
  assert.equal(counts([walker, gatherer]).restock, 0);
  assert.equal(counts([walker, gatherer, smith]).restock, 1);
});

test('mergeItems sums by id in first-seen order and drops empty entries', () => {
  assert.deepEqual(mergeItems([[{ id: 'a', qty: 2 }, { id: 'b', qty: 1 }], [{ id: 'b', qty: 3 }, { id: 'c', qty: 0 }]]), [{ id: 'a', qty: 2 }, { id: 'b', qty: 4 }]);
});

test('runningBank: later Folks see what earlier ones took', () => {
  const bank = runningBank((id) => ({ ore: 10 })[id] ?? 0);
  bank.take('ore', 7);
  assert.equal(bank.qty('ore'), 3);
  bank.take('ore', 7);
  assert.equal(bank.qty('ore'), 0);
  assert.equal(bank.qty('log'), 0);
});

test('payable pays in order while the wallet lasts, then skips', () => {
  const have = (id) => ({ gp: 100, sc: 5 })[id] ?? 0;
  const r = payable([
    { key: 'a', parts: { gp: 60 } },
    { key: 'b', parts: { gp: 50 } },
    { key: 'c', parts: { gp: 40, sc: 5 } },
    { key: 'd', parts: { sc: 1 } },
  ], have);
  assert.deepEqual(r.pay, ['a', 'c']);
  assert.deepEqual(r.skip, ['b', 'd']);
  assert.deepEqual(r.total, { gp: 100, sc: 5 });
});

test('payable: a settlement of nothing is paid', () => {
  assert.deepEqual(payable([{ key: 'a', parts: {} }], () => 0).pay, ['a']);
});

test('byReason groups names per reason', () => {
  assert.deepEqual(byReason([{ why: 'noSlot', name: 'A' }, { why: 'busy', name: 'B' }, { why: 'noSlot', name: 'C' }]), [['noSlot', ['A', 'C']], ['busy', ['B']]]);
});

test('counts: an empty crew has nothing to do', () => {
  assert.deepEqual(counts([]), { stop: 0, restart: 0, restock: 0, settle: 0 });
});

test('counts: a striking Folk without a skill is only settled, a refused one is not restarted', () => {
  assert.deepEqual(counts([row({ hasSkill: false, available: false, onStrike: true }), row({ available: false })]), { stop: 0, restart: 0, restock: 0, settle: 1 });
});

test('payable: nothing to pay, and amounts that add up to exactly the wallet', () => {
  assert.deepEqual(payable([], () => 0), { pay: [], skip: [], total: {} });
  const r = payable([{ key: 'a', parts: { gp: 0.1 } }, { key: 'b', parts: { gp: 0.2 } }], () => 0.30000000000000004);
  assert.deepEqual(r.pay, ['a', 'b']);
});

test('payable: a wallet that cannot be read pays nothing', () => {
  assert.deepEqual(payable([{ key: 'a', parts: { gp: 5 } }], () => NaN).skip, ['a']);
});

test('runningBank never goes below zero, and mergeItems skips bad counts', () => {
  const bank = runningBank(() => 3);
  bank.take('x', 10);
  assert.equal(bank.qty('x'), 0);
  assert.deepEqual(mergeItems([[{ id: 'a', qty: NaN }, { id: 'b', qty: -2 }, { id: 'a', qty: 1 }]]), [{ id: 'a', qty: 1 }]);
  assert.deepEqual(mergeItems([]), []);
});

test('settleWhy: a refusal first (walking or away), then demands, then money', () => {
  assert.equal(settleWhy({ refused: true, walking: true, demandsPending: true }), 'walking');
  assert.equal(settleWhy({ refused: true, walking: false, demandsPending: true }), 'away');
  assert.equal(settleWhy({ refused: false, walking: true, demandsPending: true }), 'demands');
  assert.equal(settleWhy({ refused: false, walking: false, demandsPending: false }), 'money');
});

test('a Restock bill changes with the Folks and the kinds of ingredients, not with the amounts', () => {
  const bill = (id, ...items) => ({ folk: { id }, items: items.map(([i, qty]) => ({ id: i, qty })) });
  const key = (...fill) => billKey({ fill });
  const was = key(bill('a', ['ore', 5], ['coal', 1]));
  assert.equal(key(bill('a', ['ore', 900], ['coal', 7])), was);
  assert.notEqual(key(bill('a', ['ore', 5])), was);
  assert.notEqual(key(bill('b', ['ore', 5], ['coal', 1])), was);
  const short = (why, item) => billKey({ fill: [], left: [{ folk: { id: 'a' }, why, item }] });
  assert.notEqual(short('bank', 'ore'), short('full'), 'another reason to be left out');
  assert.notEqual(short('bank', 'ore'), short('bank', 'coal'), 'another item short');
  assert.equal(sameItems([{ id: 'ore', qty: 5 }, { id: 'coal', qty: 1 }], [{ itemId: 'coal', qty: 9 }, { itemId: 'ore', qty: 2 }]), true);
  assert.equal(sameItems([{ id: 'ore', qty: 5 }], [{ itemId: 'coal', qty: 5 }]), false);
  assert.equal(sameItems([{ id: 'ore', qty: 5 }], [{ itemId: 'ore' }, { itemId: 'coal' }]), false);
  assert.equal(sameItems([{ id: 'ore', qty: 5 }], []), false, 'no plan now: nothing to take');
});
