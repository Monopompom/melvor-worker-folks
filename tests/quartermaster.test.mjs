import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/quartermaster.mjs';
import * as model from '../src/quartermaster-model.mjs';

/** A Quartermaster, two equipment sets and three food slots of yours, and the game's own unequip calls. */
function world() {
  globalThis.getLangString = (key) => key;
  globalThis.templateLangString = (key) => key;
  globalThis.numberWithCommas = String;
  globalThis.CombatAreaType = { Dungeon: 1, Stronghold: 2 };
  globalThis.Player = class {};
  const none = { id: 'none' };
  const noFood = { id: 'nofood' };
  const items = Object.fromEntries(['arrows', 'ent', 'mole', 'shark'].map((id) => [id, { id, name: id, equipRequirements: [], cantEquipWith: [] }]));
  const bank = new Map(Object.values(items).map((i) => [i, 50000]));
  const take = (item, qty) => bank.set(item, bank.get(item) - qty);
  const emptySet = () => Object.fromEntries(['Quiver', 'Summon1', 'Summon2', 'Consumable'].map((k) => {
    const id = `melvorD:${k}`;
    return [id, { slot: { id, allowQuantity: true }, item: none, quantity: 0, get isEmpty() { return this.item === none; } }];
  }));
  const sets = [emptySet(), emptySet()];
  const after = {};
  let refused = 0;
  const player = {
    selectedEquipmentSet: 0, manager: {}, modifiers: {}, renderQueue: {},
    food: { selectedSlot: 0, slots: [0, 1, 2].map(() => ({ item: noFood, quantity: 0 })) },
    get equipment() {
      const equippedItems = sets[this.selectedEquipmentSet];
      return {
        equippedItems,
        checkForItem: (item) => Object.values(equippedItems).some((e) => e.item === item),
        addQuantityToSlot: (slot, n) => { equippedItems[slot.id].quantity += n; },
      };
    },
    equipItem(item, set, slot, qty) {
      if (this.equipment.checkForItem(item)) { refused += 1; return false; }
      Object.assign(sets[set][slot.id], { item, quantity: qty });
      take(item, qty);
      return true;
    },
  };
  globalThis.game = {
    _isInOnlineLoop: true, emptyFoodItem: noFood, emptyEquipmentItem: none,
    combat: { player, selectedArea: undefined }, items: { getObjectByID: (id) => items[id] },
    bank: { getQty: (i) => bank.get(i) ?? 0, removeItemQuantity: take },
    checkRequirements: () => true, notifications: { createInfoNotification() {} },
  };
  const folk = { id: 'q', name: 'Quill', tier: 'Expert', job: model.JOB_ID, jobMemory: {} };
  const hiring = { events: { emit() {} }, renderQueue: {}, crew: { all: [folk] } };
  let job;
  install({
    settings: { section: () => ({ add() {}, get: () => undefined }) },
    onModsLoaded: (fn) => fn(),
    patch: (Class, name) => ({ after: (fn) => { after[name] = fn; } }),
  }, { getHiring: () => hiring, jobs: { register: (def) => { job = def; } }, model, log: () => {} });
  return {
    player, items, sets, folk,
    refused: () => refused,
    look: () => job.work(folk, 5000, {}),
    wear: (set, name, item, quantity) => Object.assign(sets[set][`melvorD:${name}`], { item, quantity }),
    held: (set, name) => { const e = sets[set][`melvorD:${name}`]; return e.item === none ? null : [e.item.id, e.quantity]; },
    /** The slot used up by the game: nobody unequipped it. */
    runOut: (set, name) => Object.assign(sets[set][`melvorD:${name}`], { item: none, quantity: 0 }),
    unequip(name) {
      const set = player.selectedEquipmentSet;
      this.runOut(set, name);
      after.unequipItem.call(player, true, set, { id: `melvorD:${name}` });
    },
    unequipFood() {
      Object.assign(player.food.slots[player.food.selectedSlot], { item: noFood, quantity: 0 });
      after.unequipFood.call(player);
    },
  };
}

let w;
beforeEach(() => { w = world(); });

test('a slot that ran out is filled again, one you emptied stays empty', () => {
  w.wear(0, 'Summon1', w.items.ent, 5);
  w.look();
  assert.deepEqual(w.held(0, 'Summon1'), ['ent', 500]);
  w.runOut(0, 'Summon1');
  w.look();
  assert.deepEqual(w.held(0, 'Summon1'), ['ent', 500]);
  w.unequip('Summon1');
  w.look();
  assert.equal(w.held(0, 'Summon1'), null);
});

test('each equipment set is filled with its own items', () => {
  w.wear(0, 'Quiver', w.items.arrows, 10);
  w.look();
  w.player.selectedEquipmentSet = 1;
  w.look();
  assert.equal(w.held(1, 'Quiver'), null, 'the second set never held arrows');
  w.player.selectedEquipmentSet = 0;
  w.runOut(0, 'Quiver');
  w.look();
  assert.deepEqual(w.held(0, 'Quiver'), ['arrows', 1000]);
});

test('food you unequip stays off, food eaten up comes back', () => {
  w.player.food.slots[0] = { item: w.items.shark, quantity: 20 };
  w.look();
  assert.equal(w.player.food.slots[0].quantity, 200);
  Object.assign(w.player.food.slots[0], { item: game.emptyFoodItem, quantity: 0 });
  w.look();
  assert.equal(w.player.food.slots[0].quantity, 200);
  w.unequipFood();
  w.look();
  assert.equal(w.player.food.slots[0].quantity, 0);
});

test('a familiar you wear in the other slot by now is not asked for again and again', () => {
  w.wear(0, 'Summon1', w.items.ent, 500);
  w.look();
  w.runOut(0, 'Summon1');
  w.wear(0, 'Summon2', w.items.ent, 500);
  w.look();
  w.look();
  assert.equal(w.refused(), 0);
  assert.equal(w.held(0, 'Summon1'), null);
});
