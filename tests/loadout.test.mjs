import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/loadout.mjs';
import * as rules from '../src/loadout-model.mjs';

/** The loadout around one Folk, a bank with a familiar and the game's equipment slots. */
function world() {
  globalThis.EquipmentItem = class {};
  const familiar = Object.assign(new EquipmentItem(), { id: 'melvorF:Ent', name: 'Ent', modifiers: ['m'], fitsInSlot: (id) => id.startsWith('melvorD:Summon') });
  const other = Object.assign(new EquipmentItem(), { id: 'melvorF:Mole', name: 'Mole', fitsInSlot: familiar.fitsInSlot });
  const items = [familiar, other];
  const bank = new Map(items.map((i) => [i, 50]));
  const notices = [];
  const slots = new Map();
  const slot = (id) => slots.get(id) ?? slots.set(id, { id, allowQuantity: true }).get(id);
  globalThis.templateLangString = (key, vars) => `${key}:${Object.values(vars).join('|')}`;
  globalThis.game = {
    registeredNamespaces: { hasNamespace: () => false },
    equipmentSlots: { getObjectByID: slot },
    items: { getObjectByID: (id) => items.find((i) => i.id === id) },
    itemSynergies: new Map(),
    summoning: { getUnlockedSynergy: () => undefined, synergiesByItem: new Map(), actions: { allObjects: [] } },
    checkRequirements: () => true,
    bank: { getQty: (i) => bank.get(i), removeItemQuantity: (i, n) => bank.set(i, bank.get(i) - n) },
    notifications: { createErrorNotification: (id, text) => notices.push(text) },
  };
  const folk = { id: 'f1', name: 'Jel', tier: 'Expert', loadout: {} };
  const crew = new Map([[folk.id, folk]]);
  const hiring = { crew: { byId: (id) => crew.get(id) }, skillOf: () => undefined, events: { emit() {} }, renderQueue: {}, markCard() {} };
  const ctx = { onModsLoaded: (fn) => fn(), onCharacterLoaded() {}, patch: () => ({ after() {}, before() {}, replace() {} }) };
  const api = install(ctx, { swalClass: () => '', getHiring: () => hiring, rules, consumptionRules: {}, numbers: {}, log: () => {} }) ?? hiring.loadout;
  api.changed = () => {};
  return { api, folk, crew, familiar, other, bank, notices };
}

const [ONE, TWO] = ['melvorD:Summon1', 'melvorD:Summon2'];
let w;
beforeEach(() => { w = world(); });

test('one familiar never sits in both Summon slots, as the game rules for you; more of it on its own slot may', () => {
  assert.equal(w.api.equip(w.folk, ONE, w.familiar, 5), true);
  assert.equal(w.api.equip(w.folk, TWO, w.familiar, 5), false);
  assert.deepEqual(w.notices, ['TOASTS_ITEM_ALREADY_EQUIPPED:Ent']);
  assert.equal(w.bank.get(w.familiar), 45, 'nothing left the bank');
  assert.equal(w.api.equip(w.folk, ONE, w.familiar, 5), true);
  assert.equal(w.folk.loadout[ONE].qty, 10);
  assert.equal(w.api.equip(w.folk, TWO, w.other, 1), true);
});

test('two items the game never lets you wear together never sit on one Folk', () => {
  w.other.cantEquipWith = [w.familiar];
  assert.equal(w.api.equip(w.folk, ONE, w.familiar, 5), true);
  assert.equal(w.api.equip(w.folk, TWO, w.other, 1), false);
  assert.deepEqual(w.notices, ['TOASTS_CANNOT_EQUIP_WITH:Mole|Ent']);
  assert.equal(w.bank.get(w.other), 50);
});

test('a Folk that left while the picker was open takes nothing from the bank', () => {
  w.crew.delete(w.folk.id);
  assert.equal(w.api.equip(w.folk, ONE, w.familiar, 5), false);
  assert.equal(w.bank.get(w.familiar), 50);
  assert.deepEqual(w.folk.loadout, {});
});

test('a familiar an older save holds in both slots counts once', () => {
  w.folk.loadout = { [ONE]: { id: w.familiar.id, qty: 1 }, [TWO]: { id: w.familiar.id, qty: 1 } };
  assert.equal(w.api.modifierSources(w.folk, undefined).filter((s) => s.source === w.familiar).length, 1);
});
