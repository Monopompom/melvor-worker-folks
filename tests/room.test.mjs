import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/room.mjs';
import * as model from '../src/room-model.mjs';
import * as depotModel from '../src/depot-model.mjs';
import { createEventBus } from '../src/events.mjs';

/** The rooms around one Folk on the haul, sharing a depot, on a skill that needs an ore an action. */
function world() {
  globalThis.TICK_INTERVAL = 50;
  ['Game', 'Bank', 'Costs', 'Currency', 'ArtisanSkill'].forEach((name) => { globalThis[name] = class {}; });
  globalThis.getLangString = (key) => key;
  globalThis.templateLangString = (key) => key;
  globalThis.game = { _isInOnlineLoop: true, isGolbinRaid: false, notifications: { createErrorNotification() {} }, items: { getObjectByID: (id) => ({ id, name: id }) }, bank: { getQty: () => 0 } };
  const costs = { clone: () => costs, getItemQuantityArray: () => [{ item: { id: 'i:Ore' }, quantity: 1 }] };
  const skill = { id: 's:Smithing', isActive: false, actionTimer: { maxTicks: 40 }, getCurrentRecipeCosts: () => costs };
  const folk = { id: 'f1', name: 'Jel', tier: 'Junior', skillId: skill.id, job: null, onStrike: false, loadout: {}, room: { haul: {}, stock: {}, town: {}, purse: {} } };
  const depot = { id: 'd1', name: 'Depot', capMs: 1e9, room: depotModel.emptyRoom() };
  const events = createEventBus();
  const [paid, starts, delegated] = [[], [], new Set()];
  let available = true;
  const hiring = {
    events, delegated, renderQueue: {},
    crew: { all: [folk], bySkill: () => folk },
    skillOf: (f) => (f.skillId === skill.id ? skill : undefined),
    asFolk: (f, s, fn) => fn(),
    folkAvailable: () => available,
    workRefusal: () => '',
    decideStart: () => 'delegate',
    startForFolk: (s, start) => { starts.push(s.id); return start(); },
    accessHook: () => ({ access: 'room', depot: depot.id }),
    depots: { roomFor: (id) => (id === depot.id ? depot : undefined), touched() {}, full() {}, isFull: () => false },
    payroll: { chargeTime: (f, s, ms) => paid.push(ms) },
    noteStop() {}, forceStop: (s) => delegated.delete(s), markCard() {}, skillName: () => '',
  };
  const patched = {};
  const loaded = [];
  const ctx = {
    onModsLoaded: (fn) => fn(),
    onCharacterLoaded: (fn) => loaded.push(fn),
    patch: (Class, name) => ({ replace(fn) { patched[name] = fn; }, before() {}, after(fn) { patched[name] = fn; } }),
  };
  const resume = { selectionOf: () => null, startAgain: (s) => { s.isActive = true; delegated.add(s); } };
  install(ctx, { getHiring: () => hiring, model, depotModel, resume, time: {}, tips: {}, log: () => {} });
  loaded.forEach((fn) => fn());
  /** The Folk ran out of its ore: its action's costs weren't covered. */
  const runDry = () => {
    delegated.add(skill);
    hiring.acting = { folk, skill };
    patched.consumeCosts.call({ _items: new Map([[{ id: 'i:Ore' }, 1]]), _currencies: new Map() }, () => {});
    hiring.acting = undefined;
    skill.isActive = false;
    delegated.delete(skill);
  };
  const seconds = (n) => { for (let i = 0; i < n * 20; i += 1) patched.tick.call(game); };
  return { hiring, folk, skill, depot, paid, starts, runDry, seconds, setAvailable: (v) => { available = v; } };
}

let w;
beforeEach(() => { w = world(); });

test('a Folk out of inputs is remembered when its depot is only emptied, and starts at the next restock', () => {
  w.runDry();
  w.hiring.room.wakeDepot('d1');
  assert.deepEqual(w.starts, [], 'nothing to work with yet');
  model.put(w.depot.room, 'i:Ore', 5, 1000, 'stock');
  w.hiring.room.wakeDepot('d1');
  assert.deepEqual(w.starts, ['s:Smithing']);
  assert.equal(w.hiring.delegated.has(w.skill), true);
});

test('standing by a dry room is paid, but not in the cooldown after a strike', () => {
  w.runDry();
  w.seconds(3);
  assert.equal(w.paid.length, 3);
  w.setAvailable(false);
  w.seconds(3);
  assert.equal(w.paid.length, 3);
});

test('a Folk whose stock list is all there costs nothing on the haul; one that waits for goods does', () => {
  w.runDry();
  w.folk.keep = { on: true, wait: 'full' };
  w.seconds(3);
  assert.equal(w.paid.length, 0);
  w.folk.keep.wait = 'inputs';
  w.seconds(3);
  assert.equal(w.paid.length, 3);
});

test('a Folk moved to another skill leaves its stop behind: it waits there unpaid', () => {
  w.runDry();
  w.hiring.events.emit('folkAssigned', { folk: w.folk, previous: 's:Cooking', skillId: 's:Smithing' });
  w.seconds(3);
  assert.deepEqual(w.paid, []);
});

test('back from a run with no inputs: the Folk waits for a Restock, or auto-restock fills and starts it', () => {
  const { room } = w.hiring;
  w.hiring.accessHook = () => 'bank';
  room.refreshAccess();
  w.folk.ownStock = true;
  w.folk.restockAt = null;
  w.runDry();
  assert.equal(room.stoppedDry(w.folk), true);
  assert.equal(room.afterRun(w.folk), false);
  assert.deepEqual(w.starts, [], 'nothing to work with yet');
  w.hiring.levels = { autoRestock: () => true };
  w.folk.restockAt = 1;
  game.bank.getQty = () => 1000;
  game.bank.removeItemQuantity = () => {};
  assert.equal(room.afterRun(w.folk), false);
  assert.deepEqual(w.starts, ['s:Smithing'], 'restocked and started');
  assert.equal(room.madeMs(w.folk), 0);
  assert.ok(room.usedMs(w.folk) > 0);
});

test('back from a run with inputs in its stock: the caller starts the Folk', () => {
  const { room } = w.hiring;
  model.put(w.folk.room, 'i:Ore', 5, 1000, 'stock');
  assert.equal(room.afterRun(w.folk), true);
  assert.deepEqual(w.starts, []);
});

test('saved inputs a town load leaves no space for go back to the bank, an old recipe\'s first', () => {
  const { room } = w.hiring;
  const banked = {};
  Object.assign(game.bank, { items: new Map(), occupiedSlots: 0, maximumSlots: 5, addItem: (i, qty) => { banked[i.id] = (banked[i.id] ?? 0) + qty; return true; } });
  const cap = room.capMs(w.folk);
  model.put(w.folk.room, 'bar', 100, cap - 100_000, 'town');
  model.put(w.folk.room, 'i:Tin', 7, 20_000, 'stock');
  model.put(w.folk.room, 'i:Ore', 60, 120_000, 'stock');
  room.trimStock(w.folk);
  assert.deepEqual(banked, {}, 'on the haul nothing goes home by itself');
  w.hiring.accessHook = () => 'bank';
  room.refreshAccess();
  room.trimStock(w.folk);
  assert.deepEqual(banked, { 'i:Tin': 7, 'i:Ore': 10 });
  assert.equal(room.usedMs(w.folk), cap);
  game.bank.maximumSlots = 0;
  model.put(w.folk.room, 'i:Ore', 10, 20_000, 'stock');
  room.trimStock(w.folk);
  assert.equal(banked['i:Ore'], 10, 'a full bank takes nothing');
  assert.equal(room.usedMs(w.folk), cap + 20_000);
});
