import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHiringClass, SAVE_MAGIC } from '../src/hiring-skill.mjs';
import * as rules from '../src/delegation-model.mjs';
import * as folkModel from '../src/folk.mjs';
import { createCrew } from '../src/crew.mjs';
import { createEventBus } from '../src/events.mjs';
import { createGuards } from '../src/guards.mjs';
import { install as installBackup } from '../src/backup.mjs';
import * as B from '../src/backup-model.mjs';

/** The real Hiring class over a bare stand-in for the game's skill, with three skills Folks can work. */
function world() {
  globalThis.MasteryAction = class {};
  globalThis.MasterySkillRenderQueue = class { actionMastery = new Set(); };
  globalThis.SkillWithMastery = class {
    constructor(namespace, name, game) { this.game = game; this.sortedMasteryActions = []; }
    encode() {}
    decode() {}
  };
  globalThis.document = { addEventListener() {} };
  let n = 0;
  const { Hiring } = createHiringClass({
    rules, folkModel, createCrew, createEventBus, createGuards,
    pickName: () => `Folk${(n += 1)}`,
    folkView: (f) => f,
    pricing: { hirePrice: () => 0 },
    log: () => {},
  });
  const skills = ['t:Mining', 't:Smithing', 't:Thieving'].map((id) => ({ id, renderQueue: {} }));
  const hiring = new Hiring({}, { _isInOnlineLoop: true, skills: { getObjectByID: (id) => skills.find((s) => s.id === id) } });
  hiring.delegableSkills = skills;
  hiring.markCard = () => {};
  hiring.resetSlotMastery = () => {};
  hiring.skillOf = (f) => skills.find((s) => s.id === f.skillId);
  skills.forEach((s) => {
    s.stop = () => { if (s.stunState === 1) return false; hiring.release(s); return true; };
  });
  const [mining, smithing, thieving] = skills;
  /** A Folk at work on this skill. */
  const hire = (skill) => {
    const folk = hiring.crew.hire('Junior');
    hiring.crew.assign(folk.id, skill.id);
    hiring.delegated.add(skill);
    return folk;
  };
  return { hiring, mining, smithing, thieving, hire };
}

let w;
beforeEach(() => { w = world(); });

test('the mod\'s own stop moves nobody: the Folk keeps its skill and the pick waits for your start', () => {
  const a = w.hire(w.mining);
  w.hiring.setWorker(w.mining, null);
  w.hiring.forceStop(w.mining);
  assert.equal(a.skillId, 't:Mining');
  assert.equal(w.hiring.pending.get(w.mining), null);
  // A move to a free skill waits as well.
  const b = w.hire(w.smithing);
  w.hiring.setWorker(w.thieving, b.id);
  w.hiring.forceStop(w.smithing);
  assert.equal(b.skillId, 't:Smithing');
  assert.equal(w.hiring.pending.get(w.thieving), b.id);
});

test('a skill the game refuses to stop doesn\'t stay running with nobody at it', () => {
  const folk = w.hire(w.thieving);
  let resets = 0;
  Object.assign(w.thieving, { isActive: true, stunState: 1, resetActionState() { resets += 1; this.isActive = false; } });
  w.hiring.forceStop(w.thieving);
  assert.equal(w.hiring.delegated.has(w.thieving), false);
  assert.deepEqual([w.thieving.isActive, resets], [false, 1]);
  assert.equal(folk.skillId, 't:Thieving', 'the Folk keeps its skill');
  // One that stops as asked is left as the game left it.
  w.hire(w.mining);
  w.mining.resetActionState = () => { resets += 1; };
  w.hiring.forceStop(w.mining);
  assert.equal(resets, 1);
});

test('a Folk that stops goes to a free skill it was picked for, but never pushes another Folk off one', () => {
  const a = w.hire(w.mining);
  const b = w.hire(w.smithing);
  w.hiring.setWorker(w.smithing, a.id);
  w.hiring.stopFolk(a);
  assert.equal(b.skillId, 't:Smithing', 'the holder works on');
  assert.equal(a.skillId, 't:Mining');
  assert.equal(w.hiring.pending.get(w.smithing), a.id, 'it waits for your start there');
  w.hiring.clearMovesOf(a);
  w.hiring.crew.fire(b.id);
  const c = w.hire(w.thieving);
  w.hiring.setWorker(w.smithing, c.id);
  w.hiring.stopFolk(c);
  assert.equal(c.skillId, 't:Smithing');
});

test('a Folk that stops never ends your own run on the skill it was picked for', () => {
  const a = w.hire(w.mining);
  w.hiring.setWorker(w.smithing, a.id);
  w.hiring.game.activeAction = w.smithing;
  w.hiring.stopFolk(a);
  assert.equal(a.skillId, 't:Mining');
  assert.equal(w.hiring.pending.get(w.smithing), a.id, 'it waits for your next start there');
});

test('a click that stops a Folk and starts it on another thing moves nobody; a click that only stops does', async () => {
  const a = w.hire(w.mining);
  w.hiring.setWorker(w.smithing, a.id);
  // Another rock: the game stops the skill, then starts it, in one click.
  w.mining.stop();
  assert.equal(a.skillId, 't:Mining', 'still its own when the start asks who works here');
  w.hiring.delegated.add(w.mining);
  await Promise.resolve();
  assert.equal(a.skillId, 't:Mining');
  assert.equal(w.hiring.pending.get(w.smithing), a.id);
  // Its own rock again: the skill only stops.
  w.mining.stop();
  await Promise.resolve();
  assert.equal(a.skillId, 't:Smithing');
});

test('a Folk that runs out inside an action moves at once', () => {
  const a = w.hire(w.mining);
  w.hiring.setWorker(w.smithing, a.id);
  w.hiring.folkTurn = true;
  w.mining.stop();
  assert.equal(a.skillId, 't:Smithing');
});

test('a Stop button is marked as one while the skill stops, and leaves the skill to you when You was picked', () => {
  const a = w.hire(w.mining);
  const seen = [];
  const stop = w.mining.stop;
  w.mining.stop = () => { seen.push(w.hiring.stoppingFolk); return stop(); };
  w.hiring.setWorker(w.mining, null);
  w.hiring.stopFolk(a);
  assert.deepEqual(seen, [true]);
  assert.equal(w.hiring.stoppingFolk, false);
  assert.equal(a.skillId, null);
});

test('a stunned thief: its card\'s Stop is refused as the game\'s is, Stop all ends the stun', () => {
  const a = w.hire(w.thieving);
  let timer = 1;
  Object.assign(w.thieving, { stunState: 1, stunTimer: { stop: () => { timer = 0; } } });
  assert.equal(w.hiring.stopFolk(a), false);
  assert.equal(w.thieving.stunState, 1);
  assert.equal(w.hiring.stopFolk(a, { evenStunned: true }), true);
  assert.equal(w.thieving.stunState, 0);
  assert.equal(timer, 0);
  assert.equal(w.hiring.delegated.has(w.thieving), false);
});

test('a later choice drops the move a Folk waited for, and a Folk that leaves takes its picks along', () => {
  const a = w.hire(w.mining);
  w.hiring.setWorker(w.smithing, a.id);
  w.hiring.setWorker(w.thieving, a.id);
  assert.deepEqual([...w.hiring.pending].map(([s, id]) => [s.id, id]), [['t:Thieving', a.id]]);
  w.hiring.setWorker(w.mining, null);
  w.hiring.crew.fire(a.id);
  assert.equal(w.hiring.pending.size, 0);
});

test('startForFolk marks the skill only while its start runs, a start that throws included', () => {
  let during;
  assert.equal(w.hiring.startForFolk(w.mining, () => { during = w.hiring.startingFor; return 7; }), 7);
  assert.equal(during, w.mining);
  assert.equal(w.hiring.startingFor, undefined);
  assert.throws(() => w.hiring.startForFolk(w.mining, () => { throw new Error('no'); }));
  assert.equal(w.hiring.startingFor, undefined);
});

test('an action belongs to the Folk that held the skill when it fired, unless that Folk has left', () => {
  const a = w.hire(w.mining);
  w.hiring.addFolkMastery = () => {};
  const done = [];
  w.hiring.events.on('folkActionDone', ({ folk }) => done.push(folk?.id));
  w.hiring.crew.assign(a.id, null);
  w.hiring.delegatedActionDone(w.mining, 3000, a);
  w.hiring.crew.fire(a.id);
  w.hiring.delegatedActionDone(w.mining, 3000, a);
  assert.deepEqual(done, [a.id, undefined]);
});

test('a changeover is paid as time: no Folk mastery, no finds, no action done', () => {
  const a = w.hire(w.mining);
  const mastery = [];
  const charged = [];
  const done = [];
  w.hiring.addFolkMastery = (f, ms) => mastery.push(ms);
  w.hiring.payroll = { ...w.hiring.payroll, chargeTime: (f, skill, ms) => charged.push([f?.id, ms]) };
  w.hiring.events.on('folkActionDone', () => done.push(1));
  w.hiring.lastOutcome = 'change';
  w.hiring.delegatedActionDone(w.mining, 600_000, a);
  assert.deepEqual([mastery, done, charged], [[], [], [[a.id, 600_000]]]);
  w.hiring.delegatedActionDone(w.mining, 3000, a);
  assert.equal(done.length, 1);
});

test('a crew that can\'t be read counts as no block, so the safety copy may bring it back; a readable one counts', () => {
  const reader = (json) => {
    const dataView = new DataView(new ArrayBuffer(8));
    dataView.setUint32(0, SAVE_MAGIC);
    return { byteOffset: 0, dataView, getUint32: () => SAVE_MAGIC, getString: () => json };
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    w.hiring.decode(reader('{"v":14,"folks":['), 1);
    assert.equal(w.hiring.saveBlockRead, false);
    w.hiring.decode(reader(w.hiring.crew.serialize()), 1);
    assert.equal(w.hiring.saveBlockRead, true);
  } finally { console.warn = warn; }
});

/** The skill's save region: what one game writes, the next reads. */
const written = (hiring) => {
  let json;
  hiring.encode({ writeUint32() {}, writeString: (s) => { json = s; } });
  return json;
};
const reads = (json) => {
  const { hiring } = world();
  hiring.decode({ byteOffset: 0, dataView: { byteLength: 8, getUint32: () => SAVE_MAGIC }, getUint32: () => SAVE_MAGIC, getString: () => json }, 1);
  return hiring;
};

test('a crew saved while it stands in for a lost one says so, load after load, until it is kept', () => {
  const again = reads(written(w.hiring));
  assert.equal(again.saveBlockRead, true);
  assert.equal(again.blockLost, true);
  again.crew.hire('Junior');
  const played = reads(written(again));
  assert.equal(played.blockLost, true, 'played on, still a stand-in');
  assert.equal(played.crew.all.length, 1);
  played.blockKept();
  assert.equal(reads(written(played)).blockLost, false);
});

test('a crew from a save made before the sign is the save\'s own, an unreadable one is lost', () => {
  assert.equal(reads(w.hiring.crew.serialize()).blockLost, false);
  const broken = reads('{');
  assert.deepEqual([broken.saveBlockRead, broken.blockLost], [false, true]);
});

test('a Folk on the road stands still when a save loads without Voyage, dormant or gone, and walks on with it', () => {
  const { hiring } = w;
  const [walker, along] = [hiring.crew.hire('Junior'), hiring.crew.hire('Junior')];
  const loaded = [];
  installBackup({ onCharacterLoaded: (fn) => loaded.push(fn) }, { getHiring: () => hiring, B, folkModel, log() {} });
  const before = globalThis.game;
  let voyage = {};
  globalThis.game = { skills: { getObjectByID: (id) => (id === 'voyage:Voyage' ? voyage : undefined) } };
  try {
    walker.travel = 'walking';
    along.travel = 'with';
    loaded.forEach((fn) => fn());
    assert.equal(walker.travel, 'walking');
    voyage = undefined;
    loaded.forEach((fn) => fn());
    assert.deepEqual([walker.travel, along.travel], ['idle', 'with']);
  } finally { globalThis.game = before; }
});

test('a Folk away on its own is where its card says it is, or on the road; any other Folk is not away', () => {
  globalThis.getLangString = (key) => key;
  try {
    const { hiring } = w;
    const folk = hiring.crew.hire('Junior');
    folk.travel = 'walking';
    assert.equal(hiring.awayText(folk), 'MOD_WF_ATWORK_WALKING');
    hiring.statusOf = () => 'idle';
    hiring.locationText = () => 'Rowing home, 10m left';
    assert.equal(hiring.awayText(folk), 'Rowing home, 10m left');
    hiring.locationText = () => '';
    assert.equal(hiring.awayText(folk), 'MOD_WF_ATWORK_WALKING');
    folk.travel = 'with';
    assert.equal(hiring.awayText(folk), '');
    folk.travel = 'idle';
    assert.equal(hiring.awayText(folk), '');
  } finally { delete globalThis.getLangString; }
});

test('the safety copies know a stand-in crew by its sign, or by the mark while it is untouched', () => {
  const safetyOf = (hiring) => installBackup({ onCharacterLoaded() {} }, { getHiring: () => hiring, B, folkModel, log() {} }).safety;
  const empty = world().hiring;
  empty._xp = 0;
  // Saved by an earlier version before the crew came back: no sign, only the device's mark.
  const old = reads(empty.crew.serialize());
  old._xp = 0;
  assert.equal(safetyOf(old).placeholder(false), false);
  assert.equal(safetyOf(old).placeholder(true), true);
  safetyOf(old).settled();
  assert.equal(reads(written(old)).blockLost, false);
  // The same mark beside a crew of the save's own changes nothing: with Folks, or with Hiring XP alone.
  w.hiring.crew.hire('Junior');
  assert.equal(safetyOf(reads(w.hiring.crew.serialize())).placeholder(true), false);
  const trained = reads(empty.crew.serialize());
  trained._xp = 83;
  assert.equal(safetyOf(trained).placeholder(true), false);
  assert.equal(safetyOf(trained).xpNow(), 83);
  // With the sign, a crew hired since is still a stand-in.
  const lost = world().hiring;
  lost.crew.hire('Junior');
  assert.equal(safetyOf(reads(written(lost))).placeholder(false), true);
});

test('past the Shift Slots the last to start stop first, a job only after every skill', () => {
  const { hiring, mining, smithing } = w;
  const a = w.hire(smithing);
  const b = w.hire(mining);
  const c = hiring.crew.hire('Junior');
  c.job = 't:Job';
  const jobs = [c];
  hiring.jobs = { get runningCount() { return jobs.length; }, runningFolks: () => [...jobs], stop: (f) => { jobs.splice(jobs.indexOf(f), 1); } };
  assert.deepEqual(hiring.overSlots(3), []);
  assert.deepEqual(hiring.overSlots(2), [b]);
  assert.deepEqual(hiring.overSlots(0), [b, a, c]);
  let slots = 2;
  Object.defineProperty(hiring, 'shiftSlots', { get: () => slots });
  assert.deepEqual(hiring.stopOverSlots(), [b]);
  assert.deepEqual([...hiring.delegated], [smithing]);
  assert.equal(b.skillId, 't:Mining', 'it keeps its skill');
  assert.deepEqual(hiring.stopOverSlots(), [], 'nobody more');
  slots = 0;
  hiring.stopOverSlots();
  assert.equal(hiring.slotsUsed, 0);
});
