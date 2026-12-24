import test from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/delegation.mjs';
import * as model from '../src/delegation-model.mjs';

function setup({ folks = [], pending = [], delegated = [], slots = 3, disabled = false, assignFails = false } = {}) {
  const skill = { id: 'test:Mining', stop() {} };
  const other = { id: 'test:Other', stop() {} };
  const notes = [];
  globalThis.Game = class {};
  globalThis.game = { activeAction: undefined, isGolbinRaid: false, notifications: { createErrorNotification: (id) => notes.push(id) } };
  globalThis.templateLangString = (key) => key;
  const crew = {
    all: folks,
    byId: (id) => folks.find((f) => f.id === id),
    bySkill: (id) => folks.find((f) => f.skillId === id),
  };
  const hiring = {
    crew,
    delegableSkills: [skill, other],
    delegated: new Set(delegated.map(() => skill)),
    pending: new Map(pending.map((id) => [skill, id])),
    slotsUsed: 0,
    shiftSlots: slots,
    renderQueue: {},
    events: { emit() {} },
    folkAvailable: (f) => f.available !== false,
    workRefusal: () => '',
    refusal: () => '',
    statusOf: () => 'strike',
    cooldownLeft: () => '',
    pendingFor(s) {
      const id = this.pending.get(s);
      return id === undefined || id === null ? id : crew.byId(id);
    },
    clearStun: (s) => { s.stunState = 0; },
    release(s) { this.delegated.delete(s); },
    applyPending(s) {
      const folk = this.pendingFor(s);
      if (folk === undefined) return;
      this.pending.delete(s);
      if (folk !== null && !assignFails) folk.skillId = s.id;
    },
  };
  const patched = {};
  const loaded = [];
  const ready = [];
  const ctx = {
    patch: (_cls, name) => ({ replace(fn) { patched[name] = fn; }, before(fn) { patched[`before ${name}`] = fn; }, after(fn) { patched[`after ${name}`] = fn; } }),
    onModsLoaded: (fn) => loaded.push(fn),
    onCharacterLoaded: (fn) => ready.push(fn),
  };
  install(ctx, {
    getHiring: () => hiring,
    rules: model,
    resume: { selectionOf: () => null, fromSaved: () => null, toSaved: () => null, startAgain: (s) => { s.restarts = (s.restarts ?? 0) + 1; } },
    isDisabled: () => disabled,
    log() {},
  });
  loaded.forEach((fn) => fn());
  let reached = 0;
  const start = (action = skill) => patched.idleChecker.call(game, () => { reached += 1; return false; }, action);
  return { hiring, skill, other, notes, start, patched, ready, reached: () => reached };
}

test('startGoesToFolk: a Folk on the skill, or one waiting to move onto it', () => {
  const held = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }] });
  assert.equal(held.hiring.startGoesToFolk(held.skill), true);
  const moving = setup({ folks: [{ id: 'a', skillId: 'test:Other' }], pending: ['a'] });
  assert.equal(moving.hiring.startGoesToFolk(moving.skill), true);
});

test('startGoesToFolk: the player\'s starts stay the player\'s', () => {
  const none = setup();
  assert.equal(none.hiring.startGoesToFolk(none.skill), false);
  assert.equal(none.hiring.startGoesToFolk({ id: 'test:NotDelegable' }), false);
  const back = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }], pending: [null] });
  assert.equal(back.hiring.startGoesToFolk(back.skill), false);
  const off = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }], disabled: true });
  assert.equal(off.hiring.startGoesToFolk(off.skill), false);
  const raid = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }] });
  game.isGolbinRaid = true;
  assert.equal(raid.hiring.startGoesToFolk(raid.skill), false);
});

test('startGoesToFolk changes nothing, a pending Folk who has left included', () => {
  const s = setup({ pending: ['gone'] });
  assert.equal(s.hiring.startGoesToFolk(s.skill), false);
  assert.equal(s.hiring.pending.get(s.skill), 'gone');
});

test('a start that goes to a Folk never reaches the game', () => {
  const cases = [
    ['delegated', setup({ folks: [{ id: 'a', skillId: 'test:Mining' }] }), false],
    ['no free slot', setup({ folks: [{ id: 'a', skillId: 'test:Mining' }], slots: 0 }), true],
    ['unavailable', setup({ folks: [{ id: 'a', skillId: 'test:Mining', available: false }] }), true],
    ['moved onto it', setup({ folks: [{ id: 'a', skillId: 'test:Other' }], pending: ['a'] }), false],
    ['move that failed', setup({ folks: [{ id: 'a', skillId: 'test:Other' }], pending: ['a'], assignFails: true }), true],
  ];
  for (const [name, s, refused] of cases) {
    assert.equal(s.hiring.startGoesToFolk(s.skill), true, name);
    assert.equal(s.start(), refused, name);
    assert.equal(s.reached(), 0, name);
  }
});

test('a start that is the player\'s still goes on to the game', () => {
  const none = setup();
  none.start();
  assert.equal(none.reached(), 1);
  const back = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }], pending: [null] });
  back.start();
  assert.equal(back.reached(), 1);
});

test('the mod\'s own start on a skill leaves a pick that waits there for yours', () => {
  const moving = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }, { id: 'b', skillId: 'test:Other' }], pending: ['b'] });
  moving.hiring.startingFor = moving.skill;
  assert.equal(moving.start(), false, 'the holder starts');
  assert.equal(moving.hiring.crew.byId('a').skillId, 'test:Mining');
  assert.equal(moving.hiring.crew.byId('b').skillId, 'test:Other');
  assert.equal(moving.hiring.pending.get(moving.skill), 'b');
  const you = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }], pending: [null] });
  you.hiring.startingFor = you.skill;
  assert.equal(you.hiring.startGoesToFolk(you.skill), true);
  assert.equal(you.start(), false);
  assert.equal(you.reached(), 0, 'your own action isn\'t started');
  assert.equal(you.hiring.pending.get(you.skill), null);
});

test('a Folk picked for a skill that can\'t work by now takes nobody\'s place at the start', () => {
  const s = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }, { id: 'b', skillId: 'test:Other', available: false }], pending: ['b'] });
  assert.equal(s.start(), true);
  assert.deepEqual(s.notes, ['worker_folks:unavailable']);
  assert.equal(s.hiring.crew.byId('a').skillId, 'test:Mining');
  assert.equal(s.hiring.pending.get(s.skill), 'b');
});

/** The skills wrapped and the delegated set rebuilt, as on a load. */
function onLoad(s) {
  Object.assign(s.hiring, { computeDelegableSkills() {}, stoppingFolk: false, forcing: false });
  [s.skill, s.other].forEach((skill) => { skill.resetActionState = () => { skill.isActive = false; skill.reset = true; }; });
  Object.setPrototypeOf(s.skill, { stop() { this.isActive = false; return true; } });
  delete s.skill.stop;
  game._isInOnlineLoop = true;
  s.patched['before onLoad'].call(game);
}

test('on a load a running skill goes on with a Folk that may work; one on strike or cooling down is reset', () => {
  const works = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }] });
  works.skill.isActive = true;
  onLoad(works);
  assert.equal(works.hiring.delegated.has(works.skill), true);
  const struck = setup({ folks: [{ id: 'a', skillId: 'test:Mining', available: false }] });
  struck.skill.isActive = true;
  onLoad(struck);
  assert.equal(struck.hiring.delegated.size, 0);
  assert.equal(struck.skill.reset, true);
});

test('with You picked a click on the Folk\'s own pick hands the skill over; a Stop button only stops', async () => {
  const run = async (stoppingFolk) => {
    const s = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }], pending: [null] });
    s.skill.isActive = true;
    onLoad(s);
    s.hiring.stoppingFolk = stoppingFolk;
    s.skill.stop();
    s.hiring.delegated.delete(s.skill);
    s.hiring.stoppingFolk = false;
    await Promise.resolve();
    return s.skill.restarts ?? 0;
  };
  assert.equal(await run(false), 1);
  assert.equal(await run(true), 0);
});

test('an action is counted for the Folk that held the skill as it fired', () => {
  globalThis.TICK_INTERVAL = 50;
  const folk = { id: 'a', skillId: 'test:Mining' };
  const s = setup({ folks: [folk], delegated: ['a'] });
  const done = [];
  s.hiring.delegatedActionDone = (skill, ms, worker) => done.push([skill.id, ms, worker?.id]);
  Object.assign(s.skill, { isActive: true, actionTimer: { isActive: true, ticksLeft: 1, maxTicks: 60 }, activeTick() { folk.skillId = null; } });
  s.patched['after tick'].call(game);
  assert.deepEqual(done, [['test:Mining', 3000, 'a']]);
});

test('off for the session, a skill a Folk was at when you saved doesn\'t stay running with nobody at it', () => {
  const run = (options, active) => {
    const s = setup({ folks: [{ id: 'a', skillId: 'test:Mining' }], ...options });
    [s.skill, s.other].forEach((k) => { k.isActive = true; });
    game.activeAction = active === undefined ? undefined : s[active];
    onLoad(s);
    return [s.skill, s.other].filter((k) => k.reset === true).map((k) => k.id);
  };
  assert.deepEqual(run({ disabled: true }), ['test:Mining'], 'only the one a Folk holds');
  assert.deepEqual(run({ disabled: true }, 'skill'), [], 'your own run goes on');
});

test('a Folk put on your skill while you are stunned there ends your run', () => {
  const s = setup();
  const on = {};
  s.hiring.events.on = (name, fn) => { (on[name] ??= []).push(fn); };
  s.ready.forEach((fn) => fn());
  s.skill.stunState = 1;
  let stopped = false;
  s.skill.stop = () => { stopped = s.skill.stunState === 0; return stopped; };
  game.activeAction = s.skill;
  on.folkAssigned.forEach((fn) => fn({ folk: { id: 'a', pick: null }, previous: null, skillId: 'test:Mining' }));
  assert.equal(stopped, true);
});
