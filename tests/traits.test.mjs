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

test('a Folk whose stock list is all there stands by, it is not left idle', () => {
  w.setWorking(false);
  w.folk.keep = { on: true, wait: 'full', lines: [{ id: 'x', qty: 1 }] };
  w.seconds(5);
  assert.equal(w.folk.traitState.counts.Lazy ?? 0, 0);
  w.folk.keep.on = false;
  w.seconds(5);
  assert.equal(w.folk.traitState.counts.Lazy, 5000, 'paused by you: idle');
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

/** As much of an element as the Traits window uses. */
class El {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.className = ''; this.parentElement = null; this.scrollTop = 0; }
  append(...kids) { for (const k of kids) { this.children.push(k); if (k instanceof El) k.parentElement = this; } }
  setAttribute(name, value) { this.attrs[name] = value; }
  get classList() {
    return { toggle: (name) => {
      const names = new Set(this.className.split(' '));
      const on = !names.delete(name);
      if (on) names.add(name);
      this.className = [...names].join(' ');
      return on;
    } };
  }
}

test('the Traits window puts a "?" after the name before the title is fitted, and a tap opens and closes the rules', (t) => {
  t.after(() => { delete globalThis.document; delete globalThis.SwalLocale; });
  globalThis.document = { createElement: (tag) => new El(tag) };
  globalThis.game.currencies = { getObjectByID: () => undefined };
  let shown;
  globalThis.SwalLocale = { fire: (options) => { shown = options; } };
  const fitted = [];
  let api;
  const hiring = { events: createEventBus(), masteryLevelOf: () => 99, portraitOf: () => '', getMediaURL: (p) => p };
  install({ onModsLoaded: (fn) => fn(), onCharacterLoaded() {}, patch: () => ({ after() {}, before() {}, replace() {} }) },
    { getHiring: () => hiring, model, swalClass: () => '', popupDidRender: () => fitted.push(name.children.length), log: () => {} });
  api = hiring.traits;
  const name = new El('span');
  const container = new El('div');
  api.openTraits({ id: 'f1', name: 'Jel', tier: 'Junior', skillId: null, traitState: model.emptyTraitState() });
  container.append(shown.html);
  shown.didRender({ querySelector: (selector) => (selector === '.wf-title-name' ? name : null) });
  assert.deepEqual(fitted, [1]);
  const [help] = name.children;
  const note = shown.html.children.at(-1);
  assert.equal(help.attrs['aria-label'], 'MOD_WF_HELP_LABEL_traits');
  assert.equal(help.attrs['aria-controls'], note.id);
  assert.equal(note.children.length, 3);
  container.scrollTop = 200;
  help.onclick();
  assert.match(note.className, /\bwf-open\b/);
  assert.equal(help.attrs['aria-expanded'], 'true');
  assert.equal(container.scrollTop, 0);
  help.onclick();
  assert.doesNotMatch(note.className, /\bwf-open\b/);
  assert.equal(help.attrs['aria-expanded'], 'false');
});

test('a locked Forget keeps its level in the button and over the traits; an open one has the price line', (t) => {
  t.after(() => { delete globalThis.document; delete globalThis.SwalLocale; delete globalThis.numberWithCommas; });
  globalThis.document = { createElement: (tag) => new El(tag) };
  globalThis.numberWithCommas = (n) => `${n}`;
  globalThis.templateLangString = (key, v = {}) => `${key}:${Object.values(v).join(',')}`;
  globalThis.game.currencies = { getObjectByID: () => ({ amount: 5, media: '', canAfford: () => true }) };
  let shown;
  globalThis.SwalLocale = { fire: (options) => { shown = options; } };
  let unlocked = false;
  const hiring = {
    events: createEventBus(), masteryLevelOf: () => 99, portraitOf: () => '', getMediaURL: (p) => p,
    levels: { forgetUnlocked: () => unlocked, forgetLevel: 15, lockText: (n) => `Hiring ${n}` },
  };
  install({ onModsLoaded: (fn) => fn(), onCharacterLoaded() {}, patch: () => ({ after() {}, before() {}, replace() {} }) },
    { getHiring: () => hiring, model, swalClass: () => '', popupDidRender() {}, log: () => {} });
  const folk = { id: 'f1', name: 'Jel', tier: 'Junior', skillId: null, traitState: { ...model.emptyTraitState(), traits: [{ id: 'Lazy' }] } };
  const open = () => {
    hiring.traits.openTraits(folk);
    const line = shown.html.children[0];
    const button = shown.html.children[1].children.at(-1);
    return { line, button };
  };
  const locked = open();
  assert.equal(locked.line.textContent, 'MOD_WF_FORGET_OPENS:Hiring 15');
  assert.deepEqual(locked.button.children.map((c) => c.textContent), ['MOD_WF_BUTTON_FORGET', 'MOD_WF_NAME_PAREN:,Hiring 15']);
  assert.equal(locked.button.disabled, true);
  unlocked = true;
  const free = open();
  assert.equal(free.line.className, 'wf-trait-price');
  assert.equal(free.button.children.length, 1);
  assert.equal(free.button.disabled, false);
});
