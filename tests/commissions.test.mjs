import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/commissions.mjs';
import * as model from '../src/commissions-model.mjs';
import * as resume from '../src/resume.mjs';
import { createEventBus } from '../src/events.mjs';

/** A woodcutter on a commission, a smithy it can be moved to, and the game's tick called by hand. */
function world() {
  globalThis.TICK_INTERVAL = 50;
  globalThis.getLangString = (key) => key;
  globalThis.templateLangString = (key) => key;
  globalThis.numberWithCommas = String;
  globalThis.Game = class {};
  const oak = { id: 'oak' };
  const wood = { id: 'melvorD:Woodcutting', localID: 'Woodcutting', actions: { getObjectByID: (id) => (id === 'oak' ? oak : undefined) }, activeTrees: new Set([oak]), isActive: true, started: 0, selectTree(t) { this.activeTrees.add(t); this.start(); }, start() { this.started += 1; this.isActive = true; } };
  const smith = { id: 'melvorD:Smithing', localID: 'Smithing', selectedRecipe: { id: 'bar' }, isActive: false, started: 0, start() { this.started += 1; this.isActive = true; } };
  const skills = [wood, smith];
  const notices = [];
  const errors = [];
  globalThis.game = {
    _isInOnlineLoop: true, township: undefined, items: { getObjectByID: (id) => ({ id, name: id }) },
    notifications: { createErrorNotification: (id, text) => notices.push(text), createSuccessNotification: (id, text) => notices.push(text) },
  };
  const folk = { id: 'f1', name: 'Jel', tier: 'Junior', skillId: wood.id, job: null, room: { town: { logs: { qty: 10, ms: 1 } } }, onStrike: false };
  const state = model.createState();
  state.commissions.push({ id: 'c1', figure: 'Miller', skillId: wood.id, itemId: 'logs', itemIds: ['logs'], qty: 500, hours: 2, delivered: 0, state: 'open', folkId: 'f1', deadline: 1e9, age: 0, resourceId: 'r', standing: 1, resources: 1 });
  let town = 10;
  const hiring = {
    level: 60, events: createEventBus(), renderQueue: {}, delegated: new Set([wood]), delegableSkills: skills,
    crew: { commissions: { commissions: [] }, all: [folk], byId: (id) => (id === 'f1' ? folk : undefined) },
    ownGuards: { register() {} }, getMediaURL: (p) => p,
    skillOf: (f) => skills.find((s) => s.id === f.skillId),
    folkAvailable: (f) => !f.onStrike,
    workRefusal: () => '',
    forceStop(s) { this.delegated.delete(s); s.isActive = false; if (s === wood) wood.activeTrees.clear(); },
    startForFolk(s, start) { start(); if (s.isActive) this.delegated.add(s); },
    room: {
      townQty: () => town, madeMs: () => 1e9, capMs: () => 1, isFull: () => false, stoppedDry: () => false, isCarrier: () => false,
      trimStock() {}, takeTown: () => { const n = town; town = 0; return n; }, townHome() {}, afterRun: () => true,
    },
    keep: { waits() {} },
  };
  let tick;
  const loaded = [];
  install({
    onModsLoaded: (fn) => fn(), onCharacterLoaded: (fn) => loaded.push(fn), onInterfaceReady() {},
    patch: (Class, name) => ({ after: (fn) => { if (name === 'tick') tick = fn; }, before() {}, replace() {} }),
  }, {
    swalClass: () => '', getHiring: () => hiring, model, pace: { commissionXP: () => 1 }, resume, time: {}, numbers: { shortNumber: String },
    log: (...args) => { if (args.some((a) => a instanceof Error)) errors.push(args); },
  });
  loaded.forEach((fn) => fn());
  // The board as it stands, past the load's checks of a save.
  hiring.crew.commissions.commissions.push(...state.commissions);
  const live = hiring.crew.commissions;
  return {
    folk, hiring, wood, smith, errors, live,
    done: () => hiring.events.emit('folkActionDone', { folk, intervalMs: 3000 }),
    ticks: (n) => { for (let i = 0; i < n; i += 1) tick.call(game); },
  };
}

let w;
beforeEach(() => { w = world(); });

test('a full load sends the Folk to town, and it comes back to the tree it cut', () => {
  w.done();
  w.ticks(1);
  assert.ok(w.live.runs.f1);
  w.ticks(model.runTicksFor(false) + 1);
  assert.equal(w.live.runs.f1, undefined);
  assert.equal(w.wood.started, 1);
  assert.equal(w.wood.activeTrees.size, 1);
});

test('a strike on the action that fills the load comes first: no run until the Folk is back', () => {
  w.done();
  w.folk.onStrike = true;
  w.ticks(40);
  assert.equal(w.live.runs.f1, undefined);
  w.folk.onStrike = false;
  w.ticks(20);
  assert.ok(w.live.runs.f1, 'the load goes once the strike is settled');
});

test('moved to another skill during its run, the Folk starts on what is picked there', () => {
  w.done();
  w.ticks(1);
  w.folk.skillId = w.smith.id;
  w.live.commissions[0].folkId = null;
  w.ticks(model.runTicksFor(false) + 1);
  assert.deepEqual(w.errors, []);
  assert.equal(w.smith.started, 1);
  assert.equal(w.wood.started, 0);
});

test('Town Standing with your bonus is what comes, and what the card and the event say', () => {
  const rewards = [];
  w.hiring.addXP = () => {};
  w.hiring.playerModifier = (id) => (id === 'townStanding' ? 15 : 0);
  w.hiring.events.on('commissionDelivered', ({ reward }) => rewards.push(reward.standing));
  const [c] = w.live.commissions;
  Object.assign(c, { qty: 10, standing: 100 });
  const base = model.payout(c).standing;
  const before = w.live.standing.points;
  w.done();
  w.ticks(model.runTicksFor(false) + 2);
  assert.equal(c.state, 'done');
  const got = Math.round(base * 1.15);
  assert.ok(got > base);
  assert.equal(w.live.standing.points - before, got);
  assert.deepEqual([c.paid.standing, rewards], [got, [got]]);
});

test('a commission delivered while you are away is told once, without the run and the thanks', () => {
  const told = [];
  w.hiring.tellAway = (t) => told.push(t.text);
  w.hiring.addXP = () => {};
  game._isInOnlineLoop = false;
  w.live.commissions[0].qty = 10;
  w.done();
  w.ticks(model.runTicksFor(false) + 2);
  assert.equal(w.live.commissions[0].state, 'done');
  assert.equal(told[0], 'MOD_WF_COMM_DELIVERED_AWAY');
  assert.deepEqual(told.filter((t) => /RUN|THANKS|DELIVERED$/.test(t)), []);
  assert.deepEqual(w.errors, []);
});
