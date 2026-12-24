import { test } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/workshops.mjs';
import * as model from '../src/workshops-model.mjs';

const DATA = { 's:Smith': [
  { gp: 100, items: [['i:Bar', 10], ['i:Stew', 4]] },
  { gp: 200, items: [['i:Bar', 20]] },
] };

function world() {
  globalThis.getLangString = (k) => k;
  globalThis.templateLangString = (k) => k;
  const bank = new Map();
  const items = new Map(['i:Bar', 'i:Stew', 'i:Stew_Perfect'].map((id) => [id, { id }]));
  const skill = { id: 's:Smith', actions: { allObjects: [{ makes: ['i:Stew', 'i:Stew_Perfect'] }, { makes: ['i:Bar'] }] } };
  const notices = [];
  globalThis.game = {
    _isInOnlineLoop: true,
    items: { getObjectByID: (id) => items.get(id) },
    skills: { getObjectByID: (id) => (id === skill.id ? skill : undefined), allObjects: [skill] },
    bank: { getQty: (i) => bank.get(i.id) ?? 0, removeItemQuantity: (i, n) => bank.set(i.id, bank.get(i.id) - n) },
    gp: { amount: 1000, remove(n) { this.amount -= n; } },
    notifications: { createSuccessNotification: (id, text) => notices.push(text) },
  };
  const handlers = {};
  const events = [];
  const hiring = {
    level: 22, renderQueue: {}, skillName: (s) => s.id,
    crew: { all: [], workshops: { site: null, levels: {} } },
    skillActions: { itemsOf: (s, a) => a.makes.map((id) => items.get(id)) },
    events: { on: (n, f) => { handlers[n] = f; }, emit: (n, p) => events.push(p.what) },
  };
  const api = install({ onModsLoaded: (f) => f() }, { getHiring: () => hiring, model, data: DATA, log: () => {} });
  const make = (id, quantity, more = {}) => { bank.set(id, (bank.get(id) ?? 0) + quantity); handlers.folkMade({ item: items.get(id), quantity, ...more }); };
  return { api, hiring, bank, make, events, notices };
}

test('a site counts what Folks make from its opening, and Build takes goods and GP', () => {
  const w = world();
  w.make('i:Bar', 50);
  assert.equal(w.api.openSite('s:Smith'), true);
  assert.equal(w.api.openSite('s:Smith'), false, 'one at a time');
  assert.equal(w.api.build(), false, 'made before the site opened counts for nothing');
  w.make('i:Bar', 6);
  w.make('i:Bar', 6, { town: true });
  assert.deepEqual(w.hiring.crew.workshops.site.made, { 'i:Bar': 6 }, 'what goes to the town is not the workshop\'s');
  w.make('i:Bar', 6);
  w.make('i:Stew_Perfect', 4);
  assert.deepEqual(w.hiring.crew.workshops.site.made, { 'i:Bar': 10, 'i:Stew': 4 }, 'a perfect dish counts');
  assert.equal(w.notices.length, 1);
  w.bank.set('i:Stew', 1);
  assert.equal(w.api.build(), true);
  assert.equal(w.bank.get('i:Stew'), 0, 'the plain dish goes first');
  assert.equal(w.bank.get('i:Stew_Perfect'), 1, 'perfect ones make up the rest');
  assert.equal(game.gp.amount, 900);
  assert.deepEqual(w.hiring.crew.workshops, { site: null, levels: { 's:Smith': 1 } });
  assert.deepEqual(w.events, ['open', 'made', 'built']);
});

test('what a Folk steals is not made for the workshop', () => {
  globalThis.Thieving = class {};
  const w = world();
  w.api.openSite('s:Smith');
  w.make('i:Bar', 5, { skill: new Thieving() });
  assert.deepEqual(w.hiring.crew.workshops.site.made, {});
  w.make('i:Bar', 5, { skill: { id: 's:Smith' } });
  assert.deepEqual(w.hiring.crew.workshops.site.made, { 'i:Bar': 5 });
  delete globalThis.Thieving;
});

test('a level gives its Folk shorter changeovers and a bigger room; the next needs its Hiring level', () => {
  const w = world();
  w.hiring.crew.workshops = { site: null, levels: { 's:Smith': 1 } };
  assert.equal(w.api.changeFactor('s:Smith'), 0.85);
  assert.equal(w.api.roomHours({ job: null, skillId: 's:Smith' }), 0.5);
  assert.equal(w.api.roomHours({ job: 'x', skillId: 's:Smith' }), 0);
  assert.equal(w.api.roomHours({ job: null, skillId: null }), 0);
  assert.equal(w.api.openSite('s:Smith'), false);
  w.hiring.level = 42;
  assert.equal(w.api.openSite('s:Smith'), true);
  w.make('i:Bar', 5);
  w.api.closeSite();
  assert.equal(w.hiring.crew.workshops.site, null);
  assert.deepEqual(w.hiring.crew.workshops.levels, { 's:Smith': 1 });
});
