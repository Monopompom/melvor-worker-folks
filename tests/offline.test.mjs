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
  const made = [];
  const caret = { className: '' };
  globalThis.createElement = (tag, { className = '', parent } = {}) => {
    const el = { tag, className, parent, attributes: {}, setAttribute(k, v) { this.attributes[k] = v; }, querySelector: () => caret, set innerHTML(html) { el.html = html; lines.push(html); } };
    made.push(el);
    return el;
  };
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
  const bank = new Map();
  const hooks = {};
  const loaded = [];
  install({
    onModsLoaded: (fn) => fn(),
    onCharacterLoaded: (fn) => loaded.push(fn),
    patch: (Class, name) => ({ before: (fn) => { hooks[`before ${name}`] = fn; }, after: (fn) => { hooks[name] = fn; } }),
  }, { getHiring: () => hiring, time: { hoursText: (h) => `${h}h`, workHoursText: (h) => `${h}h` }, numbers: { shortNumber: (n) => `${n}` }, log: () => {} });
  loaded.forEach((fn) => fn());
  const away = (what) => {
    const self = { currencies: game.currencies, bank: { getQty: (i) => bank.get(i.id) ?? 0 }, items: { getObjectByID: (id) => ({ id, name: id }) }, skills: { getObjectByID: () => skill }, _offlineInfo: { action: skill, offlineProgress: { messageContainer: {} }, timeProcessed: 4 * HOUR } };
    hooks.enterOfflineLoop.call(self);
    what(events, skill);
    hooks['before exitOfflineLoop'].call(self);
    hooks.exitOfflineLoop.call(self);
    return lines;
  };
  const enter = (info) => hooks.enterOfflineLoop.call({ currencies: game.currencies, _offlineInfo: info });
  return { away, enter, hiring, made, caret, bank };
}

let w;
beforeEach(() => { w = world(); });

test('a Folk in and out of debt while you were away has one line', () => {
  const folk = { id: 'f1', name: 'Jel', debt: 10, onStrike: false };
  const lines = w.away((events, skill) => { for (let i = 0; i < 3; i += 1) events.emit('folkInDebt', { folk, skill }); });
  assert.equal(lines.filter((l) => l.includes('OFFLINE_DEBT') && l.includes('Jel')).length, 1);
});

test('a commission\'s delivery and what the full storage lost are told, behind the caret', () => {
  const lines = w.away(() => {
    w.hiring.tellAway({ kind: 'success', text: 'delivered <30>', icon: 'fletcher.webp' });
    w.hiring.tellAway({ kind: 'error', text: 'lost: 14,000 Food' });
  });
  const done = lines.find((l) => l.includes('delivered'));
  assert.ok(done.includes('fletcher.webp') && done.includes('text-success') && done.includes('&lt;30&gt;'), done);
  assert.ok(lines.find((l) => l.includes('14,000 Food')).includes('text-danger'));
  assert.equal(w.made.find((e) => e.html === done).parent.className, 'wf-offline-more');
});

test('the wages\' hours count the runs to town and the standing by with the work', () => {
  const folk = { id: 'f1', name: 'Jel' };
  const lines = w.away((events, skill) => {
    events.emit('folkActionDone', { folk, skill, intervalMs: HOUR });
    events.emit('folkTimeCharged', { folk, skill, ms: 2 * HOUR, currencyId: 'melvorD:GP' });
    events.emit('folkPaid', { folk, skill, currencyId: 'melvorD:GP', amount: 300 });
  });
  const wage = lines.find((l) => l.includes('OFFLINE_WAGES') && l.includes('300'));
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

test('a Folk that ran out says of what, one the mod stopped says why', () => {
  const folk = { id: 'f1', name: 'Jel' };
  w.hiring.crew.bySkill = () => folk;
  w.hiring.isDelegated = () => false;
  w.hiring.room = { isFull: () => false, isDry: () => false, onHaul: () => false, heldList: () => [], inputsOf: () => ({ perAction: [{ id: 'i:Ore', qty: 1 }, { id: 'i:Coal', qty: 2 }] }) };
  const stop = (events, skill) => events.emit('folkReleased', { folk, skill });
  w.bank.set('i:Ore', 5);
  const out = w.away(stop);
  assert.ok(out.some((l) => l.includes('STOPPED_OUT_WHY:i:Coal')), out.join('\n'));
  out.length = 0;
  w.bank.set('i:Coal', 5);
  w.hiring.stopNotes = new Map([['f1', { skillId: 's:Mining', text: 'its queue is done' }]]);
  assert.ok(w.away(stop).some((l) => l.includes('its queue is done')), out.join('\n'));
  out.length = 0;
  w.hiring.stopNotes.clear();
  assert.ok(w.away(stop).some((l) => l.includes('MOD_WF_OFFLINE_STOPPED_WHY')), out.join('\n'));
});

test('a Folk that died is named, and owes nothing any more', () => {
  const folk = { id: 'f1', name: 'Jel', slot: 0, debt: 10, onStrike: false, skillId: 's:Mining' };
  const lines = w.away((events, skill) => {
    events.emit('folkActionDone', { folk, skill, intervalMs: HOUR });
    events.emit('folkInDebt', { folk, skill });
    events.emit('folkReleased', { folk, skill });
    events.emit('folkDied', { folk, skill });
  });
  assert.ok(lines.some((l) => l.startsWith('MOD_WF_OFFLINE_LINE_ONE:Jel')), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('DEBT') || l.includes('STOPPED')), lines.join('\n'));
});

test('a walkout or a run to town is no Folk out of materials', () => {
  const folk = { id: 'f1', name: 'Jel', skillId: 's:Mining' };
  w.hiring.crew.bySkill = () => folk;
  w.hiring.isDelegated = () => false;
  w.hiring.getMediaURL = () => '';
  const out = w.away((events, skill) => { events.emit('folkReleased', { folk, skill }); events.emit('generalStrike', { folks: [folk] }); });
  assert.ok(out.some((l) => l.includes('GENERAL_STRIKE')) && !out.some((l) => l.includes('STOPPED')), out.join('\n'));
  out.length = 0;
  w.hiring.commissions = { onRun: () => true };
  assert.deepEqual(w.away((events, skill) => events.emit('folkReleased', { folk, skill })), []);
  w.hiring.commissions = { onRun: () => false };
  assert.ok(w.away((events, skill) => events.emit('folkReleased', { folk, skill })).some((l) => l.includes('STOPPED')));
});

test('only Folks on jobs at work: the summary opens for them', () => {
  const queued = [];
  globalThis.addModalToQueue = (m) => queued.push(m);
  w.hiring.delegated.clear();
  w.hiring.jobs = { runningCount: 0 };
  const info = {};
  w.enter(info);
  assert.equal(queued.length, 0);
  w.hiring.jobs.runningCount = 1;
  w.enter(info);
  assert.equal(queued.length, 1);
  assert.equal(info.action, w.hiring);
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

test('Welcome Back shows one line for the crew and one for what needs you; the rest opens behind the caret', () => {
  const names = ['Ada', 'Bo', 'Cy', 'Di', 'Ed'];
  w.hiring.debtText = (folk) => ({ amount: '10 GP', minutes: 5, loyal: folk.name === 'Ed' });
  w.away((events, skill) => {
    for (let i = 0; i < 40; i += 1) events.emit('folkActionDone', { folk: { id: 'x', name: 'Xi' }, skill, intervalMs: HOUR / 40 });
    events.emit('folkPaid', { folk: { id: 'x', name: 'Xi' }, skill, currencyId: 'melvorD:GP', amount: 300 });
    names.forEach((name) => events.emit('folkInDebt', { folk: { id: name, name }, skill }));
    events.emit('folkDied', { folk: { id: 'z', name: 'Zed', slot: 0, skillId: skill.id }, skill });
  });
  const more = w.made.find((e) => e.className === 'wf-offline-more');
  const shown = w.made.filter((e) => e.parent !== more && e !== more && e.html !== undefined);
  assert.equal(shown.length, 2, 'the crew and what needs you');
  assert.ok(shown[0].html.includes('OFFLINE_ACTIONS') && shown[0].html.includes('40') && shown[0].html.includes('OFFLINE_PAID'));
  // Deaths before debts, a Loyal one's debt is no call, and a long list of names ends in a count only from two on.
  assert.ok(shown[1].html.indexOf('OFFLINE_DEAD') < shown[1].html.indexOf('STATUS_debt'));
  assert.ok(shown[1].html.includes('Di') && !shown[1].html.includes('Ed'), shown[1].html);
  assert.equal(more.hidden, true);
  assert.ok(w.made.filter((e) => e.parent === more).length >= 7);
  const toggle = w.made.find((e) => e.tag === 'button');
  toggle.onclick();
  assert.equal(more.hidden, false);
  assert.equal(toggle.attributes['aria-expanded'], 'true');
  assert.ok(w.caret.className.includes('down'));
});

test('a Folk that worked and stopped has one line with both', () => {
  const folk = { id: 'f1', name: 'Jel', skillId: 's:Mining' };
  w.hiring.crew.bySkill = () => folk;
  w.hiring.isDelegated = () => false;
  const lines = w.away((events, skill) => {
    events.emit('folkActionDone', { folk, skill, intervalMs: HOUR });
    events.emit('folkReleased', { folk, skill });
  });
  assert.equal(lines.filter((l) => l.includes('Jel') && l.includes('Mining')).length, 1, lines.join('\n'));
  assert.ok(lines.some((l) => l.includes('OFFLINE_LINE_ONE') && l.includes('STOPPED_WHY')));
});

test('a strike that settled itself has one line a Folk, with all it took from the bank', () => {
  const folk = { id: 'f1', name: 'Jel', onStrike: false, skillId: 's:Mining' };
  const lines = w.away((events, skill) => {
    for (const amount of [70, 30]) {
      events.emit('folkStruck', { folk, skill });
      w.hiring.settledAway(folk, { 'melvorD:GP': amount });
    }
  });
  const struck = lines.filter((l) => l.includes('OFFLINE_STRUCK'));
  assert.equal(struck.length, 1, lines.join('\n'));
  assert.ok(struck[0].startsWith('MOD_WF_OFFLINE_STRUCK_SETTLED_PAID:') && struck[0].includes('100'), struck[0]);
  lines.length = 0;
  // Settled by an apology or by you, nothing taken: no sum.
  const plain = w.away((events, skill) => events.emit('folkStruck', { folk, skill }));
  assert.ok(plain.some((l) => l.startsWith('MOD_WF_OFFLINE_STRUCK_SETTLED:')), plain.join('\n'));
});

test('a strike that settled itself names the goods this absence took, added up, never an earlier one\'s', () => {
  const folk = { id: 'f1', name: 'Jel', onStrike: false, skillId: 's:Mining' };
  const strikes = (...qtys) => {
    const lines = w.away((events, skill) => qtys.forEach((qty) => {
      events.emit('folkStruck', { folk, skill });
      w.hiring.settledAway(folk, { 'melvorD:GP': 5 }, qty === 0 ? [] : [{ id: 'Ash', qty }]);
    })).filter((l) => l.includes('OFFLINE_STRUCK'));
    const last = lines.at(-1);
    return last;
  };
  const both = strikes(250, 300);
  assert.ok(both.startsWith('MOD_WF_OFFLINE_STRUCK_SETTLED_ITEMS_PAID:') && both.includes('550') && both.includes('Ash'), both);
  const none = strikes(0);
  assert.ok(none.startsWith('MOD_WF_OFFLINE_STRUCK_SETTLED_PAID:') && !none.includes('Ash'), none);
});

test('nobody at work when you left: a paid run to town or an order brought in opens the summary too', () => {
  const queued = [];
  globalThis.addModalToQueue = (m) => queued.push(m);
  const folk = { id: 'f1', name: 'Jel' };
  const skill = { id: 's:Mining', media: '' };
  w.hiring.delegated.clear();
  game._offlineInfo = {};
  w.away((events) => events.emit('folkTimeCharged', { folk, skill, ms: HOUR, currencyId: 'melvorD:GP' }));
  assert.equal(queued.length, 1);
  assert.equal(game._offlineInfo.action, skill);
  game._offlineInfo = {};
  w.away(() => w.hiring.tellAway({ kind: 'success', text: 'delivered' }));
  assert.equal(queued.length, 2);
  assert.equal(game._offlineInfo.action, w.hiring);
});
