import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/work-orders.mjs';
import * as model from '../src/work-orders-model.mjs';
import { createEventBus } from '../src/events.mjs';

/** The board's counting around a bare Hiring: one open order for ore, one Folk. */
function world({ skills = [], order: more = {}, costs = null } = {}) {
  globalThis.Game = class {};
  globalThis.game = { _isInOnlineLoop: true, items: { getObjectByID: () => undefined } };
  const order = {
    id: 'o1', size: 'Small', skillId: 's:Mining', itemId: 'i:Ore', itemIds: ['i:Ore'], qty: 100, delivered: 0, level: 1, state: 'open', wages: 0, ...more,
  };
  const bus = createEventBus();
  const hiring = {
    events: bus, level: 0, delegableSkills: skills, highestLicence: null, diplomaItem: () => undefined,
    crew: { board: { orders: [order], ticks: 0 } },
  };
  const loaded = [];
  const ctx = { patch: () => ({ after() {} }), onModsLoaded: (fn) => fn(), onCharacterLoaded: (fn) => loaded.push(fn) };
  const api = install(ctx, { getHiring: () => hiring, model, pace: {}, costs, numbers: {}, log: () => {} });
  loaded.forEach((fn) => fn());
  const folk = { id: 'f1' };
  const made = (id, more = {}) => bus.emit('folkMade', { folk, item: { id }, quantity: 1, ...more });
  /** One action: what it made, then its wage, then its end, in the game's order. */
  const action = (goods, amount = 10, paid = {}) => {
    goods.forEach(([id, more]) => made(id, more));
    bus.emit('folkPaid', { folk, currencyId: 'melvorD:GP', amount, run: false, ...paid });
    bus.emit('folkActionDone', { folk });
  };
  return { api, action, order: () => api.board.orders[0] };
}

let w;
beforeEach(() => { w = world(); });

test('a failed action\'s wage goes to the order the Folk was filling', () => {
  w.action([['i:Ore']]);
  w.action([]);
  assert.equal(w.order().delivered, 1);
  assert.equal(w.order().wages, 20);
});

test('goods for the town or a supply line are no failed action: the order doesn\'t pay their wage', () => {
  w.action([['i:Ore']]);
  w.action([['i:Ore', { town: true }]]);
  assert.equal(w.order().wages, 10);
  w.action([['i:Ore']]);
  w.action([['i:Ore', { supplied: true }]]);
  assert.equal(w.order().wages, 20);
  assert.equal(w.order().delivered, 2);
});

test('a dish\'s perfect version counts, for an order from before it did too', () => {
  globalThis.Item = class { constructor(id) { this.id = id; } };
  const action = { product: new Item('i:Stew'), perfectItem: new Item('i:Stew_Perfect'), baseInterval: 1000, level: 1 };
  const cooking = { id: 's:Cooking', actions: { forEach: (fn) => fn(action) } };
  const x = world({ skills: [cooking], order: { skillId: 's:Cooking', itemId: 'i:Stew', itemIds: ['i:Stew'] } });
  assert.deepEqual(x.order().itemIds, ['i:Stew', 'i:Stew_Perfect']);
  x.action([['i:Stew_Perfect']]);
  assert.equal(x.order().delivered, 1);
});

test('a skill you haven\'t unlocked is never asked for, and an untouched order of one goes', () => {
  globalThis.Item = class { constructor(id) { this.id = id; } };
  const skill = (id, item, more = {}) => ({ id, isUnlocked: true, isMasteryActionUnlocked: () => true, actions: { forEach: (fn) => fn({ product: new Item(item), baseInterval: 1000, level: 1 }) }, ...more });
  const mining = skill('s:Mining', 'i:Ore', { isUnlocked: false });
  const x = world({ skills: [mining, skill('s:Fishing', 'i:Crab')] });
  assert.deepEqual(x.api.candidates().map((c) => c.itemId), ['i:Crab']);
  assert.equal(x.api.board.orders.some((o) => o.skillId === 's:Mining'), false);
  const begun = world({ skills: [mining], order: { delivered: 5 } });
  assert.equal(begun.order().delivered, 5, 'one with goods in it stays');
});

test('an item two recipes make is sized by the quicker one', () => {
  globalThis.Item = class { constructor(id) { this.id = id; } };
  const slow = { id: 'slow', product: new Item('i:Bar'), baseInterval: 9000, level: 1 };
  const quick = { id: 'quick', product: new Item('i:Bar'), baseInterval: 1000, level: 1 };
  const smithing = { id: 's:Smithing', actions: { forEach: (fn) => [slow, quick].forEach(fn) } };
  const costs = { reset() {}, actionCost: (s, a) => ({ unitMs: a.baseInterval, knownMs: a.baseInterval, askable: a !== slow }) };
  const x = world({ skills: [smithing], costs, order: { skillId: 's:Smithing', itemId: 'i:Bar', itemIds: ['i:Bar'], qty: 3000 } });
  assert.equal(x.api.candidateFor('s:Smithing', 'i:Bar').unitMs, 1000);
  assert.ok(x.order().qty > 1000, `not cut to the slow recipe's amount (${x.order().qty})`);
});

test('an old debt paid back is no wage of the order', () => {
  w.action([['i:Ore']]);
  w.action([], 500, { repaid: true });
  assert.equal(w.order().wages, 10);
});
