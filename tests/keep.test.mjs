import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/keep.mjs';
import { install as installActions } from '../src/skill-actions.mjs';
import * as model from '../src/keep-model.mjs';
import { normalizeKeep } from '../src/folk.mjs';

/** A Smithing-like skill run by a Folk, its timer, your bank and the events the keep lines listen to. */
function world() {
  const notices = [];
  globalThis.getLangString = (key) => key;
  globalThis.templateLangString = (key, vars) => `${key}:${Object.values(vars ?? {}).join('|')}`;
  globalThis.ArtisanSkill = class { selectRecipeOnClick() {} resetToDefaultSelectedRecipeBasedOnRealm() {} };
  globalThis.Mining = class {};
  globalThis.AltMagic = class {};
  globalThis.Game = class { tick() {} };
  const bank = new Map([['i:Ore', 1_000_000], ['i:Coal', 1_000_000]]);
  const item = (id) => ({ id, name: id.slice(2), media: `${id}.png` });
  const items = new Map();
  const itemOf = (id) => { if (!items.has(id)) items.set(id, item(id)); return items.get(id); };
  globalThis.game = {
    _isInOnlineLoop: true,
    isGolbinRaid: false,
    items: { getObjectByID: itemOf },
    bank: { getQty: (i) => bank.get(i.id) ?? 0 },
    notifications: { createInfoNotification: (id, text) => notices.push(text) },
  };
  const recipe = (id, product, costs, more = {}) => ({ id, baseQuantity: 1, product: itemOf(product), itemCosts: costs.map(([c, quantity]) => ({ item: itemOf(c), quantity })), level: 1, abyssalLevel: 0, ...more });
  const recipes = [
    recipe('a:Bar', 'i:Bar', [['i:Ore', 1]]),
    recipe('a:Steel', 'i:Steel', [['i:Ore', 1], ['i:Coal', 2]]),
    recipe('a:Dagger', 'i:Dagger', [['i:Bar', 2]]),
    recipe('a:Plate', 'i:Plate', [['i:Bar', 5]]),
    recipe('a:Helm', 'i:Helm', [['i:Bar', 3]], { level: 50 }),
  ];
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const timer = { isActive: false, ms: 0, start(ms) { this.isActive = true; this.ms = ms; }, stop() { this.isActive = false; } };
  let api;
  const skill = Object.assign(new ArtisanSkill(), {
    id: 's:Smithing', level: 40, abyssalLevel: 0, isActive: true, selectedRecipe: byId.get('a:Bar'), renderQueue: {}, actionTimer: timer,
    actions: { getObjectByID: (id) => byId.get(id), allObjects: recipes },
    startActionTimer() { if (!api.holdTimer(this)) timer.start(2000); },
    getCurrentRecipeCosts() { return {}; },
  });
  timer.start(2000);
  const folk = { id: 'f1', name: 'Jel', tier: 'Middle', skillId: skill.id, job: null, queue: [], keep: null, ownStock: false, restockAt: null, room: { stock: {}, haul: {} } };
  const handlers = new Map();
  const delegated = new Set([skill]);
  let slots = 1;
  const starts = [];
  const emitted = [];
  /** The recipes something refuses the Folk: your level for its tier, or the ground it stands on. */
  const refused = new Set();
  const hiring = {
    level: 60, media: 'h.png', delegated, renderQueue: {}, pending: new Map(),
    crew: { all: [folk], links: [], bySkill: (id) => (id === folk.skillId ? folk : undefined), byId: (id) => (id === folk.id ? folk : undefined) },
    skillOf: (f) => (f.skillId === skill.id ? skill : undefined),
    asFolk: (f, s, fn) => fn(),
    markCard: () => {},
    folkAvailable: () => true,
    workRefusal: (f, s) => (refused.has(s.selectedRecipe?.id) ? `no ${s.selectedRecipe.id}` : ''),
    shortRefusal: (f, s) => ({ text: hiring.workRefusal(f, s), tip: '' }),
    forceStop: (s) => { s.isActive = false; timer.stop(); delegated.delete(s); },
    release: (s) => delegated.delete(s),
    events: {
      on: (name, fn) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
      emit: (name, payload) => { emitted.push(name); (handlers.get(name) ?? []).forEach((fn) => fn(payload)); },
    },
    room: {
      onHaul: () => false, isFull: () => false, usesStock: () => folk.ownStock, stockQty: (f, id) => f.room.stock[id]?.qty ?? 0,
      inputsOf: () => ({ perAction: skill.selectedRecipe.itemCosts.map(({ item: i, quantity }) => ({ id: i.id, qty: quantity })), intervalMs: 2000 }),
      startFolk: (f) => {
        if (slots < 1) return 'noSlot';
        starts.push(f.id);
        skill.isActive = true;
        delegated.add(skill);
        skill.startActionTimer();
        hiring.events.emit('folkStarted', { folk: f });
        return '';
      },
    },
  };
  const patches = new Map();
  const ctx = {
    onModsLoaded: (fn) => fn(),
    onCharacterLoaded: (fn) => fn(),
    patch: (Class, name) => ({ after: (fn) => patches.set(name, fn), replace: (fn) => patches.set(name, fn) }),
  };
  installActions(ctx, { getHiring: () => hiring });
  api = install(ctx, { getHiring: () => hiring, model, normalizeKeep, numbers: { shortNumber: String }, log: () => {} });
  const tick = (n = 1) => { for (let i = 0; i < n; i += 1) patches.get('tick').call(game); };
  /** One action of the running skill: its timer fires, the goods move, then the tick ends. */
  const act = (n = 1) => {
    for (let i = 0; i < n; i += 1) {
      timer.isActive = false;
      if (api.changeDone(skill)) { tick(); continue; }
      const r = skill.selectedRecipe;
      r.itemCosts.forEach(({ item: c, quantity }) => bank.set(c.id, (bank.get(c.id) ?? 0) - quantity));
      bank.set(r.product.id, (bank.get(r.product.id) ?? 0) + 1);
      skill.startActionTimer();
      hiring.events.emit('folkActionDone', { folk, skill });
      tick();
    }
  };
  const click = (id) => { skill.selectedRecipe = byId.get(id); patches.get('selectRecipeOnClick').call(skill, undefined, byId.get(id)); };
  const realmShown = (id) => patches.get('resetToDefaultSelectedRecipeBasedOnRealm').call(skill, () => click(id));
  return { refused, api, skill, folk, byId, realmShown, bank, hiring, notices, starts, emitted, timer, tick, act, click, delegated, setSlots: (n) => { slots = n; } };
}

let w;
beforeEach(() => { w = world(); });
const on = () => w.skill.selectedRecipe.id;

test('it fills the first line, changes over for the paid minutes, then fills the next', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 3 }, { id: 'a:Steel', qty: 2 }] });
  w.tick();
  assert.equal(w.timer.ms, 2000, 'already on Bar: the action in hand goes on');
  w.act(3);
  assert.equal(on(), 'a:Steel');
  assert.equal(w.api.stateOf(w.folk), 'changing');
  assert.equal(w.timer.ms, 360_000);
  const steel = w.bank.get('i:Steel') ?? 0;
  w.act();
  assert.equal(w.bank.get('i:Steel') ?? 0, steel, 'the changeover makes nothing');
  assert.equal(w.api.stateOf(w.folk), null);
  assert.equal(w.timer.ms, 2000);
  w.act(2);
  assert.equal(w.bank.get('i:Steel'), 2);
  assert.equal(w.api.stateOf(w.folk), 'full');
  assert.equal(w.skill.isActive, false, 'nothing left to do: it stands still, unpaid');
});

test('a list paused in the middle of a changeover ends it: the action it was going to starts', () => {
  const lines = [{ id: 'a:Bar', qty: 1 }, { id: 'a:Steel', qty: 2 }];
  w.api.set(w.folk, { lines });
  w.act();
  assert.equal(w.api.stateOf(w.folk), 'changing');
  assert.equal(w.timer.ms, 360_000);
  w.api.set(w.folk, { lines, on: false });
  assert.equal(w.folk.keep.changing, false);
  assert.equal(on(), 'a:Steel');
  assert.deepEqual([w.timer.isActive, w.timer.ms], [true, 2000], 'at work at once, not after minutes that make nothing');
  w.act(3);
  assert.equal(w.bank.get('i:Steel'), 3, 'and past the line, since the list is paused');
});

test('a waiting Folk starts by itself once stock falls under the mark', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 4 }] });
  w.act(4);
  assert.equal(w.api.stateOf(w.folk), 'full');
  w.bank.set('i:Bar', 2);
  w.tick(20);
  assert.equal(w.skill.isActive, false, 'on the mark is not under it');
  w.bank.set('i:Bar', 1);
  w.tick(20);
  assert.equal(w.skill.isActive, true);
  assert.equal(w.api.stateOf(w.folk), null, 'the same line needs no changeover');
  assert.equal(w.timer.ms, 2000);
});

test('without inputs it waits and says for what; no free slot is said too', () => {
  w.bank.set('i:Coal', 0);
  w.api.set(w.folk, { lines: [{ id: 'a:Steel', qty: 100 }] });
  w.tick();
  assert.equal(w.api.stateOf(w.folk), 'inputs');
  assert.equal(w.api.waitText(w.folk), 'MOD_WF_KEEP_WAIT_INPUTS:Coal');
  w.bank.set('i:Coal', 3);
  assert.equal(w.api.waitText(w.folk), 'MOD_WF_KEEP_WAIT_PART:Coal|3|200', 'some, not enough for the 100 it is short of');
  w.bank.set('i:Coal', 10_000);
  w.setSlots(0);
  w.tick(20);
  assert.equal(w.skill.isActive, false);
  assert.equal(w.api.waitText(w.folk), 'MOD_WF_IDLE_NO_SLOT');
  w.setSlots(1);
  w.tick(20);
  assert.equal(w.skill.isActive, true);
  assert.equal(w.api.stateOf(w.folk), 'changing', 'it was set up for Bar');
});

test('stopped by you it stays stopped; Start puts it back', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 4 }] });
  w.act(4);
  w.api.halt(w.folk);
  w.bank.set('i:Bar', 0);
  w.tick(40);
  assert.equal(w.skill.isActive, false);
  w.api.begin(w.folk);
  w.tick();
  assert.equal(w.skill.isActive, true);
});

test('your own pick: off the list pauses the lines, on it they go on from there without a changeover', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 50 }, { id: 'a:Steel', qty: 50 }] });
  w.act(1);
  w.click('a:Steel');
  assert.equal(w.folk.keep.on, true);
  assert.deepEqual(w.folk.keep.at, ['a:Steel']);
  w.bank.set('i:Bar', 10);
  w.click('a:Dagger');
  assert.equal(w.folk.keep.on, false);
  assert.deepEqual(w.notices, ['MOD_WF_KEEP_PAUSED_NOTICE:Jel']);
  w.act(3);
  assert.equal(on(), 'a:Dagger', 'paused lines change nothing');
});

test('the queue goes first; the lines go on when it is done', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 1 }, { id: 'a:Steel', qty: 5 }] });
  w.folk.queue = [{ recipeId: 'a:Bar', count: 9, made: 0 }];
  w.act(3);
  assert.equal(on(), 'a:Bar');
  w.folk.queue = [];
  w.hiring.events.emit('queueChanged', { folk: w.folk });
  w.tick();
  assert.equal(on(), 'a:Steel');
});

test('a queue given to a Folk that waits on its lines starts at once, or when a Shift Slot is free', () => {
  w.bank.set('i:Bar', 5);
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 5 }] });
  w.act(1);
  w.tick();
  assert.equal(w.api.stateOf(w.folk), 'full');
  let slot = false;
  const went = [];
  w.hiring.queue = {
    go(folk) {
      went.push(folk.id);
      if (!slot) return 'noSlot';
      w.skill.selectedRecipe = w.byId.get('a:Dagger');
      return w.hiring.room.startFolk(folk);
    },
  };
  w.folk.queue = [{ recipeId: 'a:Dagger', count: 1, made: 0 }];
  w.hiring.events.emit('queueChanged', { folk: w.folk });
  w.tick();
  assert.equal(w.skill.isActive, false);
  assert.equal(w.folk.keep.wait, 'full', 'no slot: it goes on waiting');
  assert.equal(w.api.waitText(w.folk), 'MOD_WF_IDLE_NO_SLOT');
  slot = true;
  w.tick(40);
  assert.equal(w.skill.isActive, true);
  assert.equal(on(), 'a:Dagger');
  assert.equal(w.folk.keep.wait, null);
  assert.equal(went.length >= 2, true);
});

test('a queue step it cannot start leaves the Folk stopped on it, not waiting on its lines', () => {
  w.bank.set('i:Bar', 5);
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 5 }] });
  w.act(1);
  w.tick();
  let tries = 0;
  w.hiring.queue = { go: () => { tries += 1; return 'notStarted'; } };
  w.folk.queue = [{ recipeId: 'a:Helm', count: 1, made: 0 }];
  w.hiring.events.emit('queueChanged', { folk: w.folk });
  w.tick(100);
  assert.equal(tries, 1);
  assert.equal(w.folk.keep.wait, null);
});

test('a queue step that ran dry and is taken off gives the Folk back to its list', () => {
  w.bank.set('i:Bar', 0);
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 5 }] });
  w.tick();
  w.folk.queue = [{ recipeId: 'a:Dagger', count: 9, made: 0 }];
  // The step's action ends out of inputs: the game stops the skill inside it.
  w.skill.isActive = false;
  w.delegated.delete(w.skill);
  w.hiring.events.emit('folkActionDone', { folk: w.folk, skill: w.skill });
  w.tick(40);
  assert.equal(w.folk.keep.wait, null, 'the queue waits there with its reason');
  assert.equal(w.folk.keep.held, true);
  assert.equal(w.skill.isActive, false);
  w.folk.keep = normalizeKeep(JSON.parse(JSON.stringify(w.folk.keep)));
  w.folk.queue = [];
  w.hiring.events.emit('queueChanged', { folk: w.folk });
  w.tick();
  assert.equal(w.skill.isActive, true);
  assert.equal(on(), 'a:Bar');
  assert.equal(w.folk.keep.held, false);
});

test('a commission that ends while its Folk stands dry gives it back to its list; one you stopped stays stopped', () => {
  let holds = true;
  w.hiring.commissions = { holds: () => holds };
  const dry = () => {
    w.skill.isActive = false;
    w.delegated.delete(w.skill);
    w.hiring.events.emit('folkActionDone', { folk: w.folk, skill: w.skill });
    w.tick(20);
  };
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 5000 }] });
  dry();
  assert.equal(w.skill.isActive, false);
  holds = false;
  w.tick(20);
  assert.equal(w.skill.isActive, true, 'nobody told it: it looks by itself');
  holds = true;
  w.tick(20);
  dry();
  w.api.halt(w.folk);
  holds = false;
  w.tick(100);
  assert.equal(w.skill.isActive, false);
});

test('with no Shift Slot free a waiting Folk leaves its inputs in your bank', () => {
  w.setSlots(0);
  w.hiring.decideStart = () => 'refuse';
  w.hiring.levels = { autoRestock: () => true };
  Object.assign(w.folk, { ownStock: true, restockAt: 1 });
  let restocks = 0;
  Object.assign(w.hiring.room, { restockResult: () => { restocks += 1; }, stockHome: () => {} });
  w.hiring.forceStop(w.skill);
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 5000 }] });
  w.api.begin(w.folk);
  w.tick(60);
  assert.equal(restocks, 0);
  assert.equal(w.api.waitText(w.folk), 'MOD_WF_IDLE_NO_SLOT');
  w.setSlots(1);
  w.hiring.decideStart = () => 'delegate';
  w.tick(20);
  assert.equal(restocks > 0, true);
  assert.equal(w.skill.isActive, true);
});

test('on a commission your pick leaves the list on, and the lines go on after it', () => {
  let held = true;
  w.hiring.commissions = { holds: () => held };
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 50 }] });
  w.act(1);
  w.click('a:Dagger');
  w.act(2);
  assert.equal(on(), 'a:Dagger');
  assert.equal(w.folk.keep.on, true);
  assert.deepEqual(w.notices, []);
  held = false;
  w.act(1);
  assert.equal(on(), 'a:Bar');
  assert.equal(w.api.stateOf(w.folk), 'changing');
});

test('offline a waiting Folk looks every ten seconds of game time, online every second', () => {
  w.bank.set('i:Ore', 0);
  w.act(1);
  w.api.set(w.folk, { lines: [{ id: 'a:Dagger', qty: 5 }] });
  w.bank.set('i:Bar', 0);
  w.tick();
  assert.equal(w.folk.keep.wait, 'inputs');
  let reads = 0;
  const real = w.hiring.room.inputsOf;
  w.hiring.room.inputsOf = (...args) => { reads += 1; return real(...args); };
  game._isInOnlineLoop = false;
  w.tick(400);
  const offline = reads;
  reads = 0;
  game._isInOnlineLoop = true;
  w.tick(400);
  assert.equal(offline > 0, true);
  assert.equal(reads, offline * 10);
});

test('another skill or taking the last line off drops the list; below the level nothing runs', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 2 }, { id: 'a:Steel', qty: 2 }] });
  w.act(2);
  assert.equal(w.api.stateOf(w.folk), 'changing');
  w.api.set(w.folk, { lines: [] });
  assert.equal(w.folk.keep, null);
  assert.equal(w.timer.ms, 2000, 'a list taken off ends the changeover');
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 2 }] });
  w.hiring.events.emit('folkAssigned', { folk: w.folk, previous: 's:Smithing', skillId: 's:Other' });
  assert.equal(w.folk.keep, null);
  w.hiring.level = 10;
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 1 }] });
  w.act(2);
  assert.equal(w.skill.isActive, true);
});

test('a line out of your levels is passed over, and lines past the tier wait their turn', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Helm', qty: 5 }, { id: 'a:Bar', qty: 5 }] });
  w.tick();
  assert.equal(on(), 'a:Bar');
  w.folk.tier = 'Newbie';
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 1 }, { id: 'a:Bar2', qty: 1 }, { id: 'a:Steel', qty: 5 }] });
  w.act(1);
  assert.equal(on(), 'a:Bar');
  assert.equal(w.api.stateOf(w.folk), 'full');
});

test('the first filling takes one changeover a line, however the lines feed each other', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 100 }, { id: 'a:Dagger', qty: 20 }] });
  w.act(100);
  assert.equal(w.api.stateOf(w.folk), 'changing');
  w.act(1);
  w.act(5);
  assert.equal(on(), 'a:Dagger', 'ten bars used: still on daggers');
  assert.equal(w.bank.get('i:Dagger'), 5);
  w.act(15);
  assert.equal(w.api.stateOf(w.folk), 'full');
  assert.deepEqual(w.folk.keep.todo, []);
});

test('a line fed by a small line starts on what that one holds instead of waiting for ten minutes of it', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 40 }, { id: 'a:Dagger', qty: 1000 }] });
  w.act(41);
  assert.equal(on(), 'a:Dagger');
  assert.equal(w.api.stateOf(w.folk), null);
  w.act(11);
  assert.equal(on(), 'a:Bar', 'under its mark: bars again');
});

test('a mark under one action of the line it feeds does not stop both', () => {
  w.bank.set('i:Bar', 4);
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 8 }, { id: 'a:Plate', qty: 50 }] });
  w.folk.keep.todo = [];
  w.tick(40);
  assert.equal(on(), 'a:Bar');
  assert.equal(w.skill.isActive, true, 'four bars are over the mark, but a plate takes five');
  w.act(4);
  assert.equal(on(), 'a:Plate');
});

test('a list of the plans for the crew: a failed start waits for goods or a slot, not for a strike', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 4 }] });
  w.hiring.forceStop(w.skill);
  w.api.halt(w.folk);
  assert.equal(w.api.waits(w.folk, 'unavailable'), false);
  assert.equal(w.folk.keep.wait, null);
  assert.equal(w.api.waits(w.folk, 'notStarted'), true);
  w.tick();
  assert.equal(w.skill.isActive, true);
  w.api.set(w.folk, { on: false });
  assert.equal(w.api.waits(w.folk, 'notStarted'), false, 'a paused list waits for nothing');
});

test('while you hold the skill a waiting Folk leaves the page as you set it', () => {
  w.bank.set('i:Coal', 0);
  w.api.set(w.folk, { lines: [{ id: 'a:Steel', qty: 100 }] });
  w.tick();
  assert.equal(on(), 'a:Steel');
  w.hiring.pending.set(w.skill, null);
  w.skill.selectedRecipe = w.byId.get('a:Bar');
  w.tick(40);
  assert.equal(on(), 'a:Bar');
});

test('another realm shown moves the pick on the page, not the list', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 2 }] });
  w.act(2);
  assert.equal(w.api.stateOf(w.folk), 'full');
  w.realmShown('a:Dagger');
  assert.equal(w.folk.keep.on, true);
  assert.deepEqual(w.notices, []);
  w.bank.set('i:Bar', 0);
  w.tick(20);
  assert.equal(on(), 'a:Bar');
});

test('a click on what it changes over to does not cut the changeover short', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 1 }, { id: 'a:Steel', qty: 5 }] });
  w.act(1);
  assert.equal(w.api.stateOf(w.folk), 'changing');
  w.click('a:Steel');
  assert.equal(w.api.stateOf(w.folk), 'changing');
  assert.equal(w.timer.ms, 360_000);
  w.click('a:Bar');
  assert.equal(w.api.stateOf(w.folk), null);
});

test('an empty vein that never fills up is passed over, and a miner left on one goes on', () => {
  const m = w.skill;
  Object.setPrototypeOf(m, Mining.prototype);
  const rock = (id, more) => ({ id, baseQuantity: 1, product: { id: `i:${id}`, name: id }, level: 1, abyssalLevel: 0, hasPassiveRegen: true, isRespawning: false, currentHP: 5, ...more });
  const rocks = [rock('Gem', { hasPassiveRegen: false, currentHP: 3 }), rock('Copper')];
  m.actions = { getObjectByID: (id) => rocks.find((r) => r.id === id), allObjects: rocks };
  m.selectedRock = rocks[0];
  w.api.set(w.folk, { lines: [{ id: 'Gem', qty: 50 }, { id: 'Copper', qty: 50 }] });
  w.tick();
  assert.equal(m.selectedRock.id, 'Gem');
  rocks[0].currentHP = 0;
  w.timer.isActive = false;
  w.tick(20);
  assert.equal(m.selectedRock.id, 'Copper');
  assert.equal(w.api.lines(w.folk)[0].state, 'locked');
  w.act(1); // the changeover
  w.api.set(w.folk, { lines: [{ id: 'Gem', qty: 50 }] });
  w.tick();
  assert.equal(w.skill.isActive, false);
  assert.equal(w.api.waitText(w.folk), 'MOD_WF_KEEP_ROW_LOCKED');
  rocks[0].currentHP = 4;
  w.tick(20);
  assert.equal(w.skill.isActive, true);
});

test('a restored backup ends the changeovers of now and starts its lists from no line', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 1 }, { id: 'a:Steel', qty: 5 }] });
  w.act(1);
  assert.equal(w.timer.ms, 360_000);
  w.api.settleAll();
  assert.equal(w.folk.keep.changing, false);
  assert.equal(w.timer.ms, 2000, 'an action, not ten paid minutes that end in one');
  w.folk.keep = normalizeKeep({ lines: [{ id: 'a:Bar', qty: 5 }], at: ['a:Bar'], busy: true, changing: true });
  w.api.settleAll({ restored: true });
  assert.deepEqual([w.folk.keep.at, w.folk.keep.busy, w.folk.keep.changing], [[], false, false]);
});

test('what lies with the Folk it supplies counts, so a line whose goods all go there still fills', () => {
  const fed = { id: 'f2', name: 'Oda', tier: 'Middle', skillId: null, job: null, queue: [], keep: null, room: { stock: { 'i:Bar': { qty: 3 } }, haul: {} } };
  const { byId } = w.hiring.crew;
  w.hiring.crew.byId = (id) => (id === 'f2' ? fed : byId(id));
  w.hiring.crew.links.push({ supplierId: 'f1', receiverId: 'f2' });
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 3 }, { id: 'a:Steel', qty: 2 }] });
  assert.equal(w.api.lines(w.folk)[0].stock, 3);
  w.act();
  assert.equal(on(), 'a:Steel');
});

test('a good some Folk stands without must be in the bank: what a supply line brought elsewhere does not count', () => {
  // Plates take five bars; the list's own Folk waits for them while eight lie in another room.
  const fed = { id: 'f2', name: 'Oda', tier: 'Middle', skillId: null, job: null, queue: [], keep: null, room: { stock: { 'i:Bar': { qty: 8 } }, haul: {} } };
  const { byId } = w.hiring.crew;
  w.hiring.crew.byId = (id) => (id === 'f2' ? fed : byId(id));
  w.hiring.crew.links.push({ supplierId: 'f1', receiverId: 'f2' });
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 8 }, { id: 'a:Plate', qty: 50 }] });
  w.folk.keep.todo = [];
  w.act();
  w.tick(40);
  assert.equal(on(), 'a:Bar');
  assert.equal(w.skill.isActive, true);
  w.act(8);
  assert.equal(on(), 'a:Plate', 'enough in the bank now');
});

test('a line is judged on its own action: what the page shows does not hold a waiting list up', () => {
  w.bank.set('i:Ore', 0);
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 50 }] });
  w.act();
  assert.equal(w.api.stateOf(w.folk), 'inputs');
  // You look at something the Folk is refused, on the skill's page.
  w.refused.add('a:Plate');
  w.skill.selectedRecipe = w.byId.get('a:Plate');
  assert.equal(w.api.refusal(w.folk).text, '');
  w.bank.set('i:Ore', 1000);
  w.tick(20);
  assert.equal(on(), 'a:Bar');
  assert.equal(w.skill.isActive, true);
});

test('a line the Folk is refused is passed over, never changed over to, and says why', () => {
  w.refused.add('a:Steel');
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 2 }, { id: 'a:Steel', qty: 5 }, { id: 'a:Dagger', qty: 1 }] });
  const row = w.api.lines(w.folk)[1];
  assert.equal(row.state, 'locked');
  assert.equal(row.why, 'no a:Steel');
  w.act(2);
  assert.equal(on(), 'a:Dagger');
  assert.equal(on() === 'a:Steel', false);
});

test('refused every line it stands still, says why, and goes on once nothing refuses it', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 2 }, { id: 'a:Steel', qty: 5 }] });
  w.refused.add('a:Bar').add('a:Steel');
  w.act();
  assert.equal(w.skill.isActive, false);
  assert.equal(w.api.waitText(w.folk), 'no a:Bar');
  assert.equal(w.api.allFull(w.folk), false);
  w.tick(40);
  assert.equal(w.skill.isActive, false);
  w.refused.clear();
  w.tick(20);
  assert.equal(w.skill.isActive, true);
});

test('Restart all: refused only what the page shows, the list waits and starts by itself', () => {
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 50 }] });
  w.hiring.forceStop(w.skill);
  w.refused.add('a:Plate');
  w.skill.selectedRecipe = w.byId.get('a:Plate');
  assert.equal(w.api.waits(w.folk, 'refused'), true);
  w.tick(20);
  assert.equal(on(), 'a:Bar');
  w.hiring.forceStop(w.skill);
  w.folk.keep.wait = null;
  w.refused.add('a:Bar');
  assert.equal(w.api.waits(w.folk, 'refused'), false);
});

test('the ground is judged in the realm of the line, not in the one the page shows', () => {
  const [home, abyss] = [{ id: 'r:Home' }, { id: 'r:Abyss' }];
  w.byId.forEach((r) => { r.realm = home; });
  w.byId.get('a:Steel').realm = abyss;
  // The Folk stands in the Abyss: only that realm's work is done there.
  w.hiring.workRefusal = (f, s) => w.hiring.skillActions.inOwnRealm(s, () => (s.currentRealm === abyss ? '' : 'elsewhere'));
  w.skill.currentRealm = home;
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 5 }, { id: 'a:Steel', qty: 5 }] });
  assert.deepEqual(w.api.lines(w.folk).map((l) => l.why ?? l.state), ['elsewhere', 'next']);
  w.act();
  assert.equal(on(), 'a:Steel');
  assert.equal(w.skill.currentRealm, home, 'the page keeps its realm');
  w.skill.currentRealm = abyss;
  assert.equal(w.api.lines(w.folk)[0].why, 'elsewhere');
});

test('offline a working list is read whole every ten seconds of game time, and at once when its line fills', () => {
  let asked = 0;
  w.hiring.workRefusal = () => { asked += 1; return ''; };
  w.api.set(w.folk, { lines: [{ id: 'a:Bar', qty: 30 }, { id: 'a:Steel', qty: 5 }] });
  w.tick();
  game._isInOnlineLoop = false;
  w.act(5);
  const after = asked;
  w.act(5);
  assert.equal(asked, after, 'ten ticks on: nothing to decide');
  w.act(20);
  assert.equal(on(), 'a:Steel', 'the line filled: the next one at once');
  // A line above it falls short while it works: seen within ten seconds.
  w.act();
  w.bank.set('i:Bar', 0);
  w.act(2);
  assert.equal(on(), 'a:Steel');
  w.tick(200);
  w.act();
  assert.equal(on(), 'a:Bar');
});

test('with a line it cannot make under its amount, only the rest is in stock', () => {
  w.refused.add('a:Steel');
  w.api.set(w.folk, { lines: [{ id: 'a:Steel', qty: 5 }, { id: 'a:Bar', qty: 2 }] });
  w.act(2);
  assert.equal(w.api.waitText(w.folk), 'MOD_WF_KEEP_WAIT_REST');
  w.bank.set('i:Steel', 5);
  assert.equal(w.api.waitText(w.folk), 'MOD_WF_KEEP_WAIT_FULL');
});

test('an amount names what it counts: a log its coal, a potion and a bar their item alone', () => {
  world();
  globalThis.templateLangString = (key, vars) => (key === 'MOD_WF_NAME_PAREN' ? `${vars.name} (${vars.detail})` : key);
  globalThis.Firemaking = class {};
  try {
    const actions = installActions({ onModsLoaded() {} }, { getHiring: () => ({}) });
    const coal = { id: 'melvorD:Coal_Ore', name: 'Coal Ore' };
    const fire = Object.assign(new Firemaking(), { actions: { getObjectByID() {} } });
    const log = { id: 'f:Teak', log: { name: 'Teak Logs' }, primaryProducts: [coal] };
    assert.equal(actions.byOf(fire, log), 'Teak Logs');
    assert.equal(actions.goodsOf(fire, log), 'Coal Ore (Teak Logs)');
    const artisan = Object.assign(new ArtisanSkill(), { actions: { getObjectByID() {} } });
    const potion = { id: 'h:Melee', name: 'Melee Potion', potions: [{ id: 'i:p1', name: 'Melee Potion I' }] };
    assert.equal(actions.byOf(artisan, potion), '');
    assert.equal(actions.goodsOf(artisan, potion), 'Melee Potion');
    assert.equal(actions.goodsOf(artisan, { id: 'a:Bar', product: { id: 'i:Bar', name: 'Bar' } }), 'Bar');
  } finally { delete globalThis.Firemaking; }
});
