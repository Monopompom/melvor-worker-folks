import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/payroll.mjs';
import * as wages from '../src/wages.mjs';
import * as resume from '../src/resume.mjs';

/** Payroll around a fake Hiring: Folks at work on skills that stop when told, a job, a Loyal Folk, the road. */
function world() {
  const notices = [];
  globalThis.getLangString = (key) => (key === 'MOD_WF_LIST_SEP' ? ', ' : key);
  globalThis.templateLangString = (key, vars) => `${key}${vars === undefined ? '' : `:${Object.values(vars).join('|')}`}`;
  globalThis.Game = class {};
  globalThis.game = { _isInOnlineLoop: true, notifications: { createErrorNotification: (id, text) => notices.push(text), createSuccessNotification: (id, text) => notices.push(text) } };
  const settings = { wageDifficulty: wages.DEFAULT_WAGE_PRESET, generalStrike: true };
  const ctx = {
    settings: { section: () => ({ add: () => {}, get: (name) => settings[name] }) },
    onModsLoaded: (fn) => fn(),
    onCharacterLoaded: () => {},
    patch: (_cls, name) => ({ after: (fn) => { if (name === 'tick') tick = fn; } }),
  };
  let tick = () => {};
  const folks = [];
  const running = new Set();
  const events = [];
  const left = [];
  let autoRestart = true;
  const skillOf = (f) => (f.skillId === null ? undefined : { id: f.skillId, stop: () => running.delete(f.id) });
  const hiring = {
    crew: { get all() { return folks; }, touch: () => {}, assignJob: (id, job) => { left.push(id); folks.find((f) => f.id === id).job = job; running.delete(id); } },
    isWorking: (f) => running.has(f.id),
    skillOf,
    jobs: { of: (f) => (f.job === null ? undefined : { id: f.job }), isRunning: (f) => f.job !== null && running.has(f.id) },
    forceStop: (skill) => skill.stop(),
    markCard: () => {},
    traits: { neverStrikes: (f) => f.loyal === true },
    levels: { autoRestart: () => autoRestart },
    cooldownFactor: () => 1,
    getMediaURL: (p) => p,
    events: { emit: (name, payload) => events.push([name, payload]) },
    portraitOf: () => '',
    skillName: (s) => s.id,
    debtText: () => null,
    startForFolk: (skill, start) => start(),
    delegated: new Set(),
    renderQueue: {},
  };
  // The money: a GP and an AP purse, a reserve that starts empty.
  const purse = { 'melvorD:GP': 0, 'melvorItA:AbyssalPieces': 0 };
  const reserve = {};
  const money = Object.keys(purse).map((id) => ({ id, get amount() { return purse[id]; }, remove: (n) => { purse[id] -= n; } }));
  globalThis.game.currencies = { getObjectByID: (id) => money.find((c) => c.id === id) };
  hiring.crew.reserveOf = (id) => reserve[id] ?? 0;
  hiring.crew.adjustReserve = (id, n) => { reserve[id] = (reserve[id] ?? 0) + n; };
  install(ctx, { getHiring: () => hiring, wages, pricing: {}, milestones: {}, resume, log: () => {} });
  const folk = (id, more = {}) => {
    const f = { id, name: id, tier: 'Junior', skillId: 'melvorD:Mining', job: null, travel: 'idle', onStrike: false, cooldownTicks: 0, restartWhenReady: false, restartPick: null, ...more };
    folks.push(f);
    if (more.working !== false) running.add(id);
    return f;
  };
  const strike = (f) => { f.onStrike = true; running.delete(f.id); };
  return { hiring, payroll: hiring.payroll, purse, folk, strike, notices, events, left, running, settings, tick: () => tick(), setAutoRestart: (v) => { autoRestart = v; } };
}

let w;
beforeEach(() => { w = world(); });

test('a general strike stops the rest at work into their cooldown; Loyal Folks and Folks on the road work on', () => {
  const [a, b] = [w.folk('a'), w.folk('b')];
  const c = w.folk('c');
  const loyal = w.folk('loyal', { loyal: true });
  const road = w.folk('road', { travel: 'walking' });
  const job = w.folk('job', { skillId: null, job: 'worker_folks:Carrier' });
  w.strike(a);
  w.payroll.checkGeneral();
  assert.equal(c.cooldownTicks, 0, '1 of 6: not yet');
  w.strike(b);
  w.strike(c);
  w.payroll.checkGeneral();
  assert.deepEqual(w.payroll.generalView(), { striking: 3, working: 2, canStrike: 1, due: true, warn: false });
  assert.equal(job.cooldownTicks, wages.COOLDOWN_TICKS.Junior);
  assert.equal(job.job, null, 'the job is left');
  assert.deepEqual(job.restartPick, { job: 'worker_folks:Carrier' });
  assert.equal(job.restartWhenReady, true);
  assert.ok(w.running.has('loyal') && w.running.has('road'));
  assert.equal(loyal.cooldownTicks + road.cooldownTicks, 0);
  assert.equal(job.onStrike, false, 'swept up, not on strike: no strike counted');
  assert.deepEqual(w.notices, ['MOD_WF_GENERAL_STRIKE:job']);
  assert.deepEqual(w.events.map(([n, p]) => [n, p.folks.map((f) => f.id)]), [['generalStrike', ['job']]]);
});

test('no general strike with the switch off or wages off', () => {
  w.folk('a');
  const b = w.folk('b');
  w.strike(w.folk('s1'));
  w.strike(w.folk('s2'));
  w.settings.generalStrike = false;
  w.payroll.checkGeneral();
  assert.equal(b.cooldownTicks, 0);
  w.settings.generalStrike = true;
  assert.equal(w.payroll.generalOn, true);
  w.settings.wageDifficulty = 'nosweat';
  assert.equal(w.payroll.generalOn, false, 'No sweat: no wages, no strikes');
});

test('a break: stopped unpaid for its time, back to work after from Hiring 55; never for a job or a strike', () => {
  const a = w.folk('a');
  assert.equal(w.payroll.breakFor(a, 3600 * 1000), true);
  assert.equal(a.cooldownTicks, 72000);
  assert.equal(w.running.has('a'), false);
  assert.equal(a.restartWhenReady, true);
  w.setAutoRestart(false);
  const b = w.folk('b');
  w.payroll.breakFor(b, 1000);
  assert.equal(b.restartWhenReady, false);
  assert.equal(b.restartPick, null);
  assert.equal(w.payroll.breakFor(w.folk('job', { skillId: null, job: 'x' }), 1000), false);
  const s = w.folk('s');
  w.strike(s);
  assert.equal(w.payroll.breakFor(s, 1000), false);
});

test('a self-settle waits while another mod refuses the settle (the Folk is away), then goes through', () => {
  const a = w.folk('a');
  w.strike(a);
  let away = true;
  const asked = [];
  w.hiring.autoSettle = () => true;
  w.hiring.refusal = (kind, request) => { asked.push([kind, request.action, request.folk.id]); return away ? 'Away at sea.' : ''; };
  w.payroll.canSettle = () => true;
  w.payroll.settlementOf = () => ({ parts: { 'melvorD:GP': 70 } });
  w.payroll.settle = (f) => { f.onStrike = false; return true; };
  const told = [];
  w.hiring.settledAway = (f, parts) => told.push([f.id, parts]);
  const second = () => { for (let i = 0; i < 20; i += 1) w.tick(); };
  second();
  assert.equal(a.onStrike, true, 'refused: still on strike');
  assert.deepEqual(asked, [['staff', 'settle', 'a']], 'asked as the Settle buttons ask');
  away = false;
  second();
  assert.equal(a.onStrike, false, 'the refusal lifted: settled at the next look, once a second');
  assert.deepEqual(told, [['a', { 'melvorD:GP': 70 }]], 'what it took is kept for the summary');
  assert.deepEqual(w.notices, ['MOD_WF_AUTO_SETTLED:a']);
});

const HOUR = 3600 * 1000;
const MINUTE = 60 * 1000;
const work = (id, realm, more = {}) => ({ id, stop() {}, masteryAction: { realm: { id: realm } }, ...more });
const owner = (id) => w.folk(id, { debt: 0, debtMs: 0, debtCurrency: null, wageCarry: 0, strikes: 0 });

test('a debt in GP turns into the same work\'s worth of AP before an unpaid AP wage joins it', () => {
  w.settings.abyssalWagesInAP = true;
  const a = owner('a');
  const gp = wages.hourlyWage('Junior');
  Object.assign(a, { debt: gp, debtCurrency: 'melvorD:GP', debtMs: 1000 });
  w.payroll.chargeTime(a, work('melvorD:Mining', 'melvorItA:Abyssal'), MINUTE);
  const minute = wages.wholeCharge(wages.wageForAction('Junior', MINUTE, { ap: true }), 0).amount;
  assert.equal(a.debtCurrency, 'melvorItA:AbyssalPieces');
  assert.equal(a.debt, wages.convertDebt(gp, 'Junior', { toAp: true }) + minute);
  assert.ok(a.debt < gp, 'never 100 GP read as 100 AP');
});

test('a leftover fraction of a coin stays with its currency', () => {
  w.settings.abyssalWagesInAP = true;
  const a = owner('a');
  w.purse['melvorD:GP'] = 1e6;
  w.purse['melvorItA:AbyssalPieces'] = 1e6;
  const ms = 7000;
  w.payroll.chargeTime(a, work('melvorD:Mining', 'melvorD:Melvor'), ms);
  assert.ok(a.wageCarry > 0, 'the case needs a fraction');
  w.payroll.chargeTime(a, work('melvorD:Mining', 'melvorItA:Abyssal'), ms);
  const fresh = wages.wholeCharge(wages.wageForAction('Junior', ms, { ap: true }), 0);
  assert.equal(a.wageCarry, fresh.carry);
  assert.equal(1e6 - w.purse['melvorItA:AbyssalPieces'], fresh.amount);
});

test('time that made nothing and a debt paid back are both told, for the summary on your return', () => {
  const a = owner('a');
  w.payroll.chargeTime(a, work('melvorD:Mining', 'melvorD:Melvor'), MINUTE);
  const debt = a.debt;
  assert.ok(debt > 0);
  w.purse['melvorD:GP'] = 1e6;
  w.payroll.chargeTime(a, work('melvorD:Mining', 'melvorD:Melvor'), MINUTE);
  assert.deepEqual(w.events.filter(([n]) => n === 'folkTimeCharged').map(([, p]) => [p.ms, p.currencyId]), [[MINUTE, 'melvorD:GP'], [MINUTE, 'melvorD:GP']]);
  const paid = w.events.filter(([n]) => n === 'folkPaid').map(([, p]) => p);
  assert.deepEqual(paid.map((p) => [p.amount, p.repaid === true, p.run]), [[debt, true, false], [debt, false, true]]);
  assert.equal(1e6 - w.purse['melvorD:GP'], paid.reduce((sum, p) => sum + p.amount, 0), 'the events add up to what left the bank');
  w.settings.wageDifficulty = 'nosweat';
  w.payroll.chargeTime(a, work('melvorD:Mining', 'melvorD:Melvor'), MINUTE);
  assert.equal(w.events.filter(([n]) => n === 'folkTimeCharged').length, 2, 'no wages: no paid time');
});

test('a strike over the wage of a run keeps what the Folk last worked on, though the stop cleared the pick', () => {
  const rock = { id: 'melvorD:Coal' };
  const a = owner('a');
  Object.assign(a, { debt: 1, debtCurrency: 'melvorD:GP', debtMs: wages.STRIKE_GRACE_MS });
  w.hiring.lastPick = () => ({ rock });
  const mining = { id: 'melvorD:Mining', stop() {}, isActive: false, selectedRock: undefined, onRockClick() {} };
  w.payroll.chargeTime(a, mining, HOUR);
  assert.equal(a.onStrike, true);
  assert.deepEqual(a.restartPick, { rock: 'melvorD:Coal' });
});

test('a run after the skill stopped is paid by what the Folk worked on: its last start, or the pick the run kept', () => {
  w.settings.abyssalWagesInAP = true;
  const AP = 'melvorItA:AbyssalPieces';
  const a = owner('a');
  w.purse['melvorD:GP'] = 1e6;
  w.purse[AP] = 1e6;
  const essence = { id: 'melvorItA:Abyssal_Essence', realm: { id: 'melvorItA:Abyssal' } };
  // Mining forgets its rock as it stops; its last finished action was on another realm's rock.
  const mining = work('melvorD:Mining', 'melvorD:Melvor');
  w.payroll.chargeTime(a, mining, MINUTE);
  mining.masteryAction = undefined;
  w.hiring.lastPick = () => ({ rock: essence });
  const gp = w.purse['melvorD:GP'];
  w.payroll.chargeTime(a, mining, MINUTE);
  assert.equal(w.purse['melvorD:GP'], gp, 'no GP for work in the Abyss');
  assert.ok(w.purse[AP] < 1e6);
  // You took the skill during the run and are on a rock of your own: the run's pick still says.
  w.hiring.lastPick = () => null;
  const ap = w.purse[AP];
  w.payroll.chargeTime(a, work('melvorD:Mining', 'melvorD:Melvor'), MINUTE, { rock: essence });
  assert.equal(w.purse['melvorD:GP'], gp);
  assert.ok(w.purse[AP] < ap);
});

test('a run to town a coin short is a coin of debt and next to no unpaid time; one nobody could pay only warns', () => {
  const a = owner('a');
  const cost = wages.wholeCharge(wages.wageForAction('Junior', 2 * HOUR), 0).amount;
  w.purse['melvorD:GP'] = cost - 1;
  w.payroll.chargeTime(a, work('melvorD:Mining', 'melvorD:Melvor'), 2 * HOUR);
  assert.equal(a.debt, 1);
  assert.ok(a.debtMs < MINUTE, `${a.debtMs}`);
  assert.equal(a.onStrike, false);
  const b = owner('b');
  w.payroll.chargeTime(b, work('melvorD:Mining', 'melvorD:Melvor'), 2 * HOUR);
  assert.equal(b.onStrike, false, 'the first shortfall warns');
  assert.equal(b.debtMs, wages.STRIKE_GRACE_MS);
  w.payroll.chargeTime(b, work('melvorD:Mining', 'melvorD:Melvor'), MINUTE);
  assert.equal(b.onStrike, true, 'the next unpaid work strikes');
});

test('a debt in AP becomes the same work\'s worth of GP when the game has no AP any more', () => {
  const a = owner('a');
  Object.assign(a, { debt: 100, debtCurrency: 'melvorItA:AbyssalPieces', debtMs: 5 });
  w.payroll.debtsToGp();
  assert.equal(a.debtCurrency, 'melvorItA:AbyssalPieces', 'AP is there: left alone');
  const find = globalThis.game.currencies.getObjectByID;
  globalThis.game.currencies.getObjectByID = (id) => (id === 'melvorItA:AbyssalPieces' ? undefined : find(id));
  w.payroll.debtsToGp();
  assert.equal(a.debtCurrency, 'melvorD:GP');
  assert.equal(a.debt, wages.convertDebt(100, 'Junior', { toAp: false }));
  assert.equal(a.debtMs, 5);
});

test('the Reserve holds hours of the whole crew: an idle Folk counts in the currency its skill is paid in', () => {
  w.settings.abyssalWagesInAP = true;
  const skills = { 's:Abyss': work('s:Abyss', 'melvorItA:Abyssal'), 's:Melvor': work('s:Melvor', 'melvorD:Melvor') };
  globalThis.game.skills = { getObjectByID: (id) => skills[id] };
  w.hiring.skillOf = (f) => skills[f.skillId];
  w.folk('a', { skillId: 's:Abyss', working: false });
  w.folk('b', { skillId: 's:Melvor', working: false });
  w.folk('c', { skillId: null, working: false });
  const all = w.payroll.crewPerHour({ all: true });
  assert.equal(all['melvorItA:AbyssalPieces'], wages.hourlyWage('Junior', { ap: true }));
  assert.equal(all['melvorD:GP'], 2 * wages.hourlyWage('Junior'));
  assert.deepEqual(w.payroll.crewPerHour(), {}, 'nobody at work');
});

test('a Folk put on another skill after its break does not go back to what it did on the old one', () => {
  const started = [];
  const skill = (id, rock) => ({ id, isActive: false, stop() {}, selectedRock: rock, start() {}, onRockClick(rock) { started.push([id, rock?.id]); } });
  const skills = { 's:One': skill('s:One', { id: 's:One:rock' }), 's:Two': skill('s:Two') };
  globalThis.game.skills = { getObjectByID: (id) => skills[id] };
  w.hiring.skillOf = (f) => skills[f.skillId];
  w.hiring.folkAvailable = () => true;
  w.hiring.workRefusal = () => '';
  const a = w.folk('a', { skillId: 's:One' });
  w.payroll.breakFor(a, 100);
  a.skillId = 's:Two';
  a.restartPick = null;
  w.tick();
  w.tick();
  assert.equal(a.cooldownTicks, 0);
  assert.deepEqual(started, [], 'never the other skill\'s rock');
});
