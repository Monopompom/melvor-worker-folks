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
  globalThis.numberWithCommas = (n) => `${n}`;
  globalThis.game = { _isInOnlineLoop: true, isGolbinRaid: false, notifications: { createErrorNotification() {}, createSuccessNotification() {} }, items: { getObjectByID: (id) => ({ id, name: id }) }, bank: { getQty: () => 0 } };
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
  install(ctx, { getHiring: () => hiring, model, depotModel, resume, time: { hoursText: (h) => `${h}`, workHoursText: (h) => `${h}` }, tips: {}, log: () => {} });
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
  const reload = () => loaded.forEach((fn) => fn());
  /** By a bank that takes everything, or as many kinds as `slots`. */
  const bank = (slots = 99) => {
    const items = new Map();
    Object.assign(game.bank, {
      items: { has: (i) => items.has(i.id) }, maximumSlots: slots,
      getQty: (i) => items.get(i.id) ?? 0,
      addItem: (i, qty) => { items.set(i.id, (items.get(i.id) ?? 0) + qty); return true; },
      removeItemQuantity: (i, qty) => { items.set(i.id, items.get(i.id) - qty); },
    });
    Object.defineProperty(game.bank, 'occupiedSlots', { get: () => items.size });
    hiring.accessHook = () => 'bank';
    hiring.room.refreshAccess();
    return items;
  };
  const setCosts = (...ids) => { costs.getItemQuantityArray = () => ids.map((id) => ({ item: { id }, quantity: 1 })); };
  const make = (id, qty) => {
    hiring.acting = { folk, skill };
    try { return patched.addItem.call(game.bank, game.bank.addItem, { id, name: id }, qty); } finally { hiring.acting = undefined; }
  };
  return { reload, bank, setCosts, make, hiring, folk, skill, depot, paid, starts, runDry, seconds, setAvailable: (v) => { available = v; } };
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

test('bank and room full: a freed slot empties the room and starts the Folk again, after a load too', () => {
  const items = w.bank(1);
  items.set('x', 1);
  const { room } = w.hiring;
  model.put(w.folk.room, 'i:Bar', 5, room.capMs(w.folk));
  w.hiring.delegated.add(w.skill);
  w.skill.isActive = true;
  w.skill.stop = () => { w.skill.isActive = false; };
  w.make('i:Bar', 1);
  w.hiring.delegated.delete(w.skill);
  assert.equal(room.isFull(w.folk), true);
  w.seconds(2);
  assert.deepEqual(w.starts, []);
  game.bank.maximumSlots = 2;
  w.seconds(1);
  assert.deepEqual(w.starts, ['s:Smithing']);
  assert.equal(items.get('i:Bar'), 6);
  // The same over a load, which forgets why it stopped.
  w.hiring.delegated.clear();
  w.skill.isActive = false;
  items.delete('i:Bar');
  items.set('y', 1);
  model.put(w.folk.room, 'i:Bar', 5, room.capMs(w.folk));
  w.reload();
  w.seconds(2);
  assert.equal(w.starts.length, 1);
  game.bank.maximumSlots = 3;
  w.seconds(1);
  assert.equal(w.starts.length, 2);
});

test('out of inputs since before a load: auto-restock fills and starts one that worked here, never one only placed', () => {
  const items = w.bank();
  w.hiring.levels = { autoRestock: () => true };
  Object.assign(w.folk, { ownStock: true, restockAt: 1, onSkillId: null, onSkillMs: 0 });
  w.reload();
  w.seconds(1);
  items.set('i:Ore', 1000);
  w.seconds(2);
  assert.deepEqual(w.starts, [], 'it never worked');
  Object.assign(w.folk, { onSkillId: 's:Smithing', onSkillMs: 5000 });
  w.seconds(1);
  assert.deepEqual(w.starts, ['s:Smithing']);
});

test('another recipe: the old goods go home by a bank and stop filling the room, own stock on or off', () => {
  for (const ownStock of [true, false]) {
    w = world();
    const items = w.bank();
    w.folk.ownStock = ownStock;
    const cap = w.hiring.room.capMs(w.folk);
    model.put(w.folk.room, 'i:Tin', 50, cap, 'stock');
    w.seconds(2);
    assert.equal(items.get('i:Tin'), undefined, 'idle: left where it is');
    w.hiring.delegated.add(w.skill);
    w.seconds(1);
    assert.equal(items.get('i:Tin'), 50);
    assert.equal(w.hiring.room.usedMs(w.folk), 0);
  }
});

test('a room one input filled takes the other after all: what is over its share goes back first', () => {
  const items = w.bank();
  w.setCosts('i:Ore', 'i:Coal');
  w.folk.ownStock = true;
  const { room } = w.hiring;
  const cap = room.capMs(w.folk);
  model.put(w.folk.room, 'i:Ore', cap / 1000, cap, 'stock');
  items.set('i:Coal', 1e6);
  assert.ok(room.restockPlanOf(w.folk).actions > 0, 'the panel offers it');
  assert.equal(room.restock(w.folk), true);
  assert.ok(room.stockQty(w.folk, 'i:Coal') > 0 && items.get('i:Ore') >= 0);
  assert.ok(room.usedMs(w.folk) <= cap);
  assert.deepEqual(w.starts, ['s:Smithing']);
});

test('a purse is paid out once the haul\'s mod is gone, never while it is there', () => {
  let gp = 0;
  game.currencies = { getObjectByID: (id) => (id === 'melvorD:GP' ? { id, name: 'GP', add: (n) => { gp += n; } } : undefined) };
  w.folk.room.purse = { 'melvorD:GP': 70, 'x:Coin': 3 };
  w.hiring.accessHook = () => 'bank';
  w.hiring.room.refreshAccess();
  w.seconds(2);
  assert.equal(gp, 0, 'its mod collects it');
  w.hiring.accessHook = undefined;
  w.hiring.room.refreshAccess();
  w.seconds(3);
  assert.equal(gp, 70, 'once');
  assert.deepEqual(w.folk.room.purse, { 'x:Coin': 3 }, 'a currency nobody knows stays');
});

test('a restock the bank can\'t fill leaves the old goods where they are', () => {
  const items = w.bank();
  w.setCosts('i:Ore', 'i:Coal');
  w.folk.ownStock = true;
  const { room } = w.hiring;
  const cap = room.capMs(w.folk);
  items.set('i:Ore', 1e6);
  model.put(w.folk.room, 'i:Ore', cap / 2000, cap / 2, 'stock');
  model.put(w.folk.room, 'i:Tin', 50, cap / 2, 'stock');
  assert.equal(room.restock(w.folk), false, 'no coal in the bank');
  assert.equal(room.stockQty(w.folk, 'i:Tin'), 50);
  assert.equal(items.get('i:Tin'), undefined);
  items.set('i:Coal', 1e6);
  assert.equal(room.restock(w.folk), true);
  assert.equal(items.get('i:Tin'), 50, 'they make way once something comes');
});

test('a Folk dry on the haul that comes to a bank with its inputs starts; one full waits for its goods to go', () => {
  w.runDry();
  const items = w.bank();
  items.set('i:Ore', 5);
  w.seconds(1);
  assert.deepEqual(w.starts, ['s:Smithing']);
  // A Folk dry by the bank that comes aboard owes nothing for standing by.
  w = world();
  w.bank();
  w.folk.ownStock = true;
  w.runDry();
  w.hiring.accessHook = () => 'room';
  w.hiring.room.refreshAccess();
  w.seconds(3);
  assert.deepEqual(w.paid, []);
  // From one depot to another it stands by as before.
  w = world();
  w.runDry();
  w.hiring.accessHook = () => 'room';
  w.hiring.room.refreshAccess();
  w.seconds(3);
  assert.equal(w.paid.length, 3);
});
