import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/offline.mjs';
import { createEventBus } from '../src/events.mjs';

const HOUR = 3600 * 1000;

/** Time away with Folks at work: the hooks called by hand, the summary's lines read back as plain text. */
function world() {
  globalThis.TICK_INTERVAL = 50;
  globalThis.getLangString = (key) => key;
  globalThis.templateLangString = (key, vars = {}) => `${key}:${Object.values(vars).map((v) => String(v).replace(/<[^>]*>/g, '')).join('|')}`;
  globalThis.numberWithCommas = (n) => `${n}`;
  globalThis.formatNumber = (n) => `${n}`;
  const lines = [];
  globalThis.createElement = () => ({ set innerHTML(html) { lines.push(html); } });
  globalThis.Game = class {};
  const gp = { id: 'melvorD:GP', name: 'GP', media: '', amount: 0 };
  globalThis.game = { currencies: { allObjects: [gp], getObjectByID: () => gp } };
  const skill = { id: 's:Mining', media: '' };
  const events = createEventBus();
  const hiring = {
    events, delegated: new Set([skill]), media: '', crew: { all: [], bySkill: () => undefined }, skillName: () => 'Mining',
    payroll: { enabled: true, currencyIdFor: () => 'melvorD:GP' },
    debtText: () => ({ short: '10 GP', minutes: 5, loyal: false }), owing: () => true, struck: () => false,
  };
  const hooks = {};
  const loaded = [];
  install({
    onModsLoaded: (fn) => fn(),
    onCharacterLoaded: (fn) => loaded.push(fn),
    patch: (Class, name) => ({ before: (fn) => { hooks[`before ${name}`] = fn; }, after: (fn) => { hooks[name] = fn; } }),
  }, { getHiring: () => hiring, time: { hoursText: (h) => `${h}h` }, log: () => {} });
  loaded.forEach((fn) => fn());
  const away = (what) => {
    const self = { currencies: game.currencies, skills: { getObjectByID: () => skill }, _offlineInfo: { action: skill, offlineProgress: { messageContainer: {} }, timeProcessed: 4 * HOUR } };
    hooks.enterOfflineLoop.call(self);
    what(events, skill);
    hooks['before exitOfflineLoop'].call(self);
    hooks.exitOfflineLoop.call(self);
    return lines;
  };
  return { away, hiring };
}

let w;
beforeEach(() => { w = world(); });

test('a Folk in and out of debt while you were away has one line', () => {
  const folk = { id: 'f1', name: 'Jel', debt: 10, onStrike: false };
  const lines = w.away((events, skill) => { for (let i = 0; i < 3; i += 1) events.emit('folkInDebt', { folk, skill }); });
  assert.equal(lines.filter((l) => l.includes('Jel')).length, 1);
});

test('the wages\' hours count the runs to town and the standing by with the work', () => {
  const folk = { id: 'f1', name: 'Jel' };
  const lines = w.away((events, skill) => {
    events.emit('folkActionDone', { folk, skill, intervalMs: HOUR });
    events.emit('folkTimeCharged', { folk, skill, ms: 2 * HOUR, currencyId: 'melvorD:GP' });
    events.emit('folkPaid', { folk, skill, currencyId: 'melvorD:GP', amount: 300 });
  });
  const wage = lines.find((l) => l.includes('300'));
  assert.ok(wage?.includes('3h'), lines.join('\n'));
});

test('a Folk that waits on its stock list did not stop: what it waits for, and nothing with all in stock', () => {
  const folk = { id: 'f1', name: 'Jel' };
  let full = false;
  w.hiring.crew.bySkill = () => folk;
  w.hiring.isDelegated = () => false;
  w.hiring.keep = { running: () => true, of: () => ({ wait: full ? 'full' : 'inputs' }), allFull: () => full, waitText: () => 'Waiting for Coal' };
  const lines = w.away((events, skill) => events.emit('folkReleased', { folk, skill }));
  assert.equal(lines.filter((l) => l.includes('Waiting for Coal')).length, 1, lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('STOPPED')));
  full = true;
  lines.length = 0;
  assert.deepEqual(w.away((events, skill) => events.emit('folkReleased', { folk, skill })), []);
});

test('nobody at work when you left: a Folk that starts on its list while you are away opens the summary, once', () => {
  const queued = [];
  globalThis.addModalToQueue = (m) => queued.push(m);
  const folk = { id: 'f1', name: 'Jel' };
  const skill = { id: 's:Mining', media: '' };
  w.hiring.skillOf = () => skill;
  w.hiring.delegated.clear();
  game._offlineInfo = {};
  w.away((events) => {
    events.emit('folkStarted', { folk });
    events.emit('folkStarted', { folk });
  });
  assert.equal(queued.length, 1);
  assert.equal(game._offlineInfo.action, skill);
  delete game._offlineInfo.action;
  delete game._offlineInfo.offlineProgress;
  w.hiring.events.emit('folkStarted', { folk });
  assert.equal(queued.length, 1, 'a start while you are here is no matter for it');
});
