import { test } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/supply.mjs';
import * as model from '../src/supply-model.mjs';

/** A miner that supplies a smith; what the smith holds, and the events and load the lines listen to. */
function world({ level = 60 } = {}) {
  globalThis.getLangString = (key) => key;
  globalThis.templateLangString = (key, vars) => `${key}:${Object.values(vars ?? {}).join('|')}`;
  globalThis.Game = class { tick() {} };
  globalThis.game = { _isInOnlineLoop: true, items: { getObjectByID: (id) => ({ id, name: id, media: '' }) } };
  const miner = { id: 'm', name: 'Mo', job: null, skillId: 's:Mining', supplies: 's', room: { stock: {} } };
  const smith = { id: 's', name: 'Smit', job: null, skillId: 's:Smithing', supplies: null, room: { stock: {} } };
  const folks = [miner, smith];
  const stock = new Map();
  const handlers = new Map();
  const loaded = [];
  const hiring = {
    level, renderQueue: {}, isWorking: () => true,
    skillOf: () => ({ selectedRecipe: { product: { id: 'ore' } } }),
    crew: {
      all: folks,
      byId: (id) => folks.find((f) => f.id === id),
      suppliersOf: (id) => folks.filter((f) => f.supplies === id),
      get links() { return folks.filter((f) => f.supplies !== null).map((f) => ({ supplierId: f.id, receiverId: f.supplies })); },
    },
    events: { on: (name, fn) => handlers.set(name, fn), emit: (name, p) => handlers.get(name)?.(p) },
    room: {
      inputsOf: () => ({ perAction: [{ id: 'ore', qty: 1 }, { id: 'coal', qty: 2 }], intervalMs: 2000 }),
      capMs: () => 3_600_000, usedMs: () => 0,
      stockQty: (f, id) => stock.get(id) ?? 0,
      putStock: (f, id, qty) => { stock.set(id, (stock.get(id) ?? 0) + qty); f.room.stock[id] = { qty: stock.get(id) }; },
    },
  };
  const ctx = { onModsLoaded: (fn) => fn(), onCharacterLoaded: (fn) => loaded.push(fn), patch: () => ({ after: () => {} }) };
  const api = install(ctx, { getHiring: () => hiring, model, log: () => {} });
  /** One action of the smith: ore from its stock as far as it goes, the rest and the coal from your bank. */
  const act = () => {
    const ore = Math.min(1, stock.get('ore') ?? 0);
    stock.set('ore', (stock.get('ore') ?? 0) - ore);
    api.used(smith, [{ id: 'ore', qty: 1, stock: ore, left: stock.get('ore') }, { id: 'coal', qty: 2, stock: 0, left: 0 }], 2000);
  };
  return { api, miner, smith, stock, act, hiring, load: () => loaded.forEach((fn) => fn()), mine: (n) => api.route({ folk: miner }, { id: 'ore' }, n) };
}

test('a line that brings one of two inputs earns half the step, and nothing before it delivers', () => {
  const w = world();
  assert.equal(w.api.bonus(w.smith), 0, 'the supplier works, but nothing has come');
  assert.equal(w.mine(5), 5);
  assert.equal(w.api.bonus(w.smith), 10, 'what its next action needs');
  w.act();
  assert.equal(w.api.bonus(w.smith), 10);
  assert.equal(w.api.suppliedView(w.smith).rate, 'MOD_WF_SUPPLY_BY_RATE:10|20|50');
});

test('without deliveries the step runs down as it works from your bank', () => {
  const w = world();
  w.mine(1);
  for (let i = 0; i < 900; i += 1) w.act();
  assert.ok(w.api.bonus(w.smith) <= 1);
});

test('stock from elsewhere earns nothing; the end of the line ends the step', () => {
  const w = world();
  w.stock.set('ore', 50);
  w.act();
  assert.equal(w.api.bonus(w.smith), 0, 'restocked goods are not a line\'s');
  w.mine(400);
  for (let i = 0; i < 300; i += 1) w.act();
  assert.ok(w.api.bonus(w.smith) > 5);
  w.miner.supplies = null;
  w.hiring.events.emit('folkSupplyChanged', {});
  assert.equal(w.api.bonus(w.smith), 0);
});

test('after a load a stock of what the supplier makes counts as delivered', () => {
  const w = world();
  w.smith.room.stock.ore = { qty: 9 };
  w.stock.set('ore', 9);
  w.load();
  assert.equal(w.api.bonus(w.smith), 10);
});

test('a new skill starts with no share of the last one\'s inputs', () => {
  const w = world();
  w.mine(5);
  w.act();
  assert.equal(w.api.bonus(w.smith), 10);
  w.stock.set('ore', 0);
  w.hiring.events.emit('folkAssigned', { folk: w.smith, previous: 's:Smithing', skillId: 's:Cooking' });
  assert.equal(w.api.bonus(w.smith), 0);
});

test('goods that went back to your bank are no longer the line\'s', () => {
  const w = world();
  w.mine(400);
  w.stock.set('ore', 0); // sent home
  w.mine(1);
  w.stock.set('ore', 401); // the rest yours, by a Restock
  w.act();
  const share = w.api.share(w.smith);
  for (let i = 0; i < 300; i += 1) w.act();
  assert.ok(w.api.share(w.smith) < share, 'yours earn nothing');
});

test('below the level there is no step', () => {
  const w = world({ level: 59 });
  assert.equal(w.mine(5), 0);
  assert.equal(w.api.bonus(w.smith), 0);
});
