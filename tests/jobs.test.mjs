import test from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/jobs.mjs';

function jobs() {
  globalThis.Game = class {};
  const ctx = { patch: () => ({ after() {} }), onModsLoaded() {} };
  const api = install(ctx, { getHiring: () => undefined, log() {} });
  const job = { work: () => '', everyMs: () => 5000 };
  api.register({ ...job, id: 'test:Carrier', roomScale: 3 });
  api.register({ ...job, id: 'test:Clerk' });
  return api;
}

test('a Folk coming back to a carrier job after a strike counts as returning', () => {
  const api = jobs();
  const folk = { job: null, restartWhenReady: true, restartPick: { job: 'test:Carrier' } };
  assert.equal(api.isReturningCarrier(folk), true);
  assert.equal(api.isCarrier(folk), false);
});

test('no way back, or a job that carries nothing, is not returning', () => {
  const api = jobs();
  assert.equal(api.isReturningCarrier({ job: null, restartWhenReady: false, restartPick: { job: 'test:Carrier' } }), false);
  assert.equal(api.isReturningCarrier({ job: null, restartWhenReady: true, restartPick: null }), false);
  assert.equal(api.isReturningCarrier({ job: null, restartWhenReady: true, restartPick: { job: 'test:Clerk' } }), false);
  assert.equal(api.isReturningCarrier({ job: null, restartWhenReady: true, restartPick: { job: 'test:Gone' } }), false);
  assert.equal(api.isReturningCarrier({ job: null, restartWhenReady: true, restartPick: { skill: 'melvorD:Mining' } }), false);
});

/** The tick with one Folk on a job whose look answers `wait`; returns what the Folk earned. */
function tickOnce(def, wait) {
  globalThis.Game = class {};
  globalThis.TICK_INTERVAL = 50;
  let tick;
  let loaded;
  const ctx = { patch: () => ({ after(fn) { tick = fn; } }), onModsLoaded(fn) { loaded = fn; } };
  const got = { mastery: 0, events: [], wages: 0 };
  const folk = { id: 'f1', name: 'Ada', job: 'test:Duty', travel: 'with' };
  const hiring = {
    crew: { all: [folk] },
    folkAvailable: () => true,
    delegated: new Set(),
    shiftSlots: 3,
    renderQueue: {},
    refusal: () => '',
    markCard() {},
    addFolkMastery: (f, ms) => { got.mastery += ms; },
    events: { emit: (name, payload) => got.events.push([name, payload]), on() {} },
    payroll: { chargeJob: (f, k, ms) => { got.wages += ms; } },
  };
  const api = install(ctx, { getHiring: () => hiring, log() {} });
  loaded();
  api.register({ id: 'test:Duty', travels: true, everyMs: () => 50, work: () => wait, ...def });
  tick.call({ _isInOnlineLoop: true });
  return got;
}

test('a job that learns only while working: a wait is paid but gives no mastery, and says so to the XP listener', () => {
  const port = tickOnce({ learnsOnlyWorking: true }, 'In port');
  assert.equal(port.mastery, 0);
  assert.equal(port.wages, 50, 'the wage still runs');
  assert.equal(port.events.at(-1)[1].learns, false);
  const sea = tickOnce({ learnsOnlyWorking: true }, '');
  assert.equal(sea.mastery, 50);
  assert.equal(sea.events.at(-1)[1].learns, true);
});

test('any other job learns while it waits, as before', () => {
  const got = tickOnce({}, 'Out of stock');
  assert.equal(got.mastery, 50);
  assert.equal(got.wages, 50);
  assert.equal(got.events.at(-1)[1].learns, true);
});
