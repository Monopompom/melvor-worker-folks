import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/traits.mjs';
import * as model from '../src/traits-model.mjs';
import { createEventBus } from '../src/events.mjs';

const HOUR = 3600 * 1000;

/** The trait counts around one Folk that holds a job, by a game tick called by hand. */
function world() {
  globalThis.TICK_INTERVAL = 50;
  globalThis.getLangString = (key) => key;
  globalThis.templateLangString = (key) => key;
  globalThis.Game = class {};
  globalThis.game = { _isInOnlineLoop: true, combat: {}, notifications: { createInfoNotification() {}, createErrorNotification() {}, createSuccessNotification() {} }, skills: { getObjectByID: () => undefined } };
  const folk = { id: 'f1', name: 'Jel', tier: 'Junior', skillId: null, job: 'worker_folks:Carrier', cooldownTicks: 0, travel: 'idle', traitState: model.emptyTraitState() };
  let working = true;
  const hiring = {
    events: createEventBus(), delegated: new Set(), renderQueue: {},
    crew: { all: [folk], byId: () => folk, touch() {} },
    isWorking: () => working, struck: () => false, skillOf: () => undefined, masteryLevelOf: () => 99,
    markCard() {}, portraitOf: () => '', getMediaURL: (p) => p,
  };
  let tick;
  const loaded = [];
  install({
    onModsLoaded: (fn) => fn(),
    onCharacterLoaded: (fn) => loaded.push(fn),
    patch: (Class, name) => ({ after: (fn) => { if (name === 'tick') tick = fn; }, before() {}, replace() {} }),
  }, { getHiring: () => hiring, model, swalClass: () => '', log: () => {} });
  loaded.forEach((fn) => fn());
  const seconds = (n) => { for (let i = 0; i < n * 20; i += 1) tick.call(game); };
  const worked = (ms, more = {}) => hiring.events.emit('folkJobWorked', { folk, ms, ...more });
  return { folk, seconds, worked, setWorking: (v) => { working = v; } };
}

let w;
beforeEach(() => { w = world(); });

test('a job at work is no idle time; the same Folk standing is', () => {
  w.seconds(5);
  assert.equal(w.folk.traitState.counts.Lazy ?? 0, 0);
  w.setWorking(false);
  w.seconds(5);
  assert.equal(w.folk.traitState.counts.Lazy, 5000);
});

test('a job\'s work ends the idle count and makes no Specialist', () => {
  w.folk.traitState.counts.Lazy = 5 * HOUR;
  w.worked(HOUR);
  assert.equal(w.folk.traitState.counts.Lazy ?? 0, 0);
  assert.equal(Object.keys(w.folk.traitState.counts).some((k) => k.startsWith('Specialist')), false);
});

test('a job\'s work wears Lazy off; one that teaches nothing changes no count', () => {
  w.folk.traitState.traits = [{ id: 'Lazy' }];
  w.worked(1000 * HOUR, { learns: false });
  assert.deepEqual(w.folk.traitState.traits, [{ id: 'Lazy' }]);
  w.worked(1000 * HOUR);
  assert.equal(w.folk.traitState.traits.some((t) => t.id === 'Lazy'), false);
});
