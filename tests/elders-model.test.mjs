import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../src/elders-model.mjs';
import { TEACHABLE } from '../src/traits-model.mjs';

const HOUR = 3_600_000;
const FISH = 'melvorD:Fishing';
const MINE = 'melvorD:Mining';

const foreman = (over = {}) => ({
  id: 'f1', name: 'Ada', tier: 'Expert', skillId: FISH, job: null, path: 'Hustler', onStrike: false,
  onSkillId: FISH, onSkillMs: 24 * HOUR, hiredAt: 1000,
  traitState: { traits: [{ id: 'Frugal' }, { id: 'Loyal' }, { id: 'Specialist', skillId: FISH }], waiting: [{ id: 'Lucky' }], counts: {} },
  ...over,
});
const ready = { level: 99 };

test('a Foreman at mastery 99 with a path and 24 h on its skill may retire', () => {
  const c = E.retireCheck(foreman(), ready);
  assert.equal(c.ok, true);
  assert.equal(c.blocked, null);
  assert.equal(c.leftMs, 0);
  assert.ok(c.needs.every((n) => n.ok));
});

test('retiring asks for the tier, mastery 99, a path, a skill and 24 h on it, and says what is missing', () => {
  const missing = (folk, facts = ready) => E.retireCheck(folk, facts).needs.filter((n) => !n.ok).map((n) => n.id);
  assert.deepEqual(missing(foreman({ tier: 'Senior' })), ['tier']);
  assert.deepEqual(missing(foreman(), { level: 98 }), ['mastery']);
  assert.deepEqual(missing(foreman({ path: null })), ['path']);
  assert.deepEqual(missing(foreman({ skillId: null })), ['skill', 'onSkill']);
  const short = E.retireCheck(foreman({ onSkillMs: 12 * HOUR }), ready);
  assert.equal(short.ok, false);
  assert.equal(short.leftMs, 12 * HOUR, 'the card says how much more');
  // Time counted on another skill is no time on this one: a Foreman moved to Fishing a minute ago waits the full day.
  const moved = E.retireCheck(foreman({ onSkillId: MINE, onSkillMs: 100 * HOUR }), ready);
  assert.equal(moved.leftMs, 24 * HOUR);
  assert.deepEqual(missing(foreman({ onSkillId: MINE })), ['onSkill']);
});

test('a strike, debt, a job, the road, a courier load or a town run stop it for now, the first one named', () => {
  const blocked = (folk, facts) => E.retireCheck(folk, { ...ready, ...facts }).blocked;
  assert.equal(blocked(foreman({ onStrike: true }), {}), 'strike');
  assert.equal(blocked(foreman(), { struck: true, owing: true }), 'strike');
  assert.equal(blocked(foreman(), { owing: true }), 'debt');
  assert.equal(blocked(foreman({ job: 'worker_folks:Quartermaster' }), {}), 'job');
  assert.equal(blocked(foreman(), { away: true }), 'away');
  assert.equal(blocked(foreman(), { carrying: true }), 'load');
  assert.equal(blocked(foreman(), { onRun: true }), 'run');
  assert.equal(E.retireCheck(foreman(), { ...ready, owing: true }).ok, false);
});

test('the Retire button shows on a Foreman at mastery 99 only, ready or not', () => {
  assert.equal(E.retireShown(foreman({ path: null }), 99), true);
  assert.equal(E.retireShown(foreman(), 98), false);
  assert.equal(E.retireShown(foreman({ tier: 'Senior' }), 99), false);
});

test('the Elder keeps its names, face, marks, skill, path and held traits, not the ones waiting', () => {
  const folk = foreman({ name: 'Ace', born: 'Ada', look: { skin: 2 }, marks: { ms: 5 } });
  const e = E.makeElder(folk, { now: 5000 });
  assert.deepEqual(e, {
    id: 'f1', name: 'Ace', born: 'Ada', skillId: FISH, path: 'Hustler', look: { skin: 2 }, marks: { ms: 5 },
    traits: [{ id: 'Frugal' }, { id: 'Loyal' }, { id: 'Specialist', skillId: FISH }], hiredAt: 1000, retiredAt: 5000,
  });
  folk.look.skin = 3;
  assert.equal(e.look.skin, 2, 'a copy, not the Folk\'s own object');
});

test('Loyal and Veteran are never taught; Specialist only in the Elder\'s own skill', () => {
  const e = E.makeElder(foreman(), { now: 1 });
  assert.deepEqual(E.lessonsOffered(e, TEACHABLE), ['Frugal', 'Specialist']);
  const other = { ...e, traits: [{ id: 'Specialist', skillId: MINE }, { id: 'Veteran' }, { id: 'Greedy' }, { id: 'Lazy' }] };
  assert.deepEqual(E.lessonsOffered(other, TEACHABLE), []);
});

test('the first Elder of a skill takes its chair and teaches; the next sits in the gallery', () => {
  const skills = {};
  const a = E.makeElder(foreman(), { now: 1 });
  const b = E.makeElder(foreman({ id: 'f2', name: 'Bo', path: 'Steady', traitState: { traits: [{ id: 'Lucky' }], waiting: [], counts: {} } }), { now: 2 });
  assert.equal(E.seat(skills, a, { teachable: TEACHABLE }), 'chair');
  assert.equal(E.seat(skills, b, { teachable: TEACHABLE }), 'gallery');
  assert.deepEqual(skills[FISH], { chair: 'f1', chairAt: null, teacher: 'f1', lesson: 'Frugal', lesson2: null });
  const table = E.chairTable([a, b], skills);
  assert.deepEqual(table.get(FISH), { elderId: 'f1', path: 'Hustler', interval: -4, wageRelief: 0, masteryXP: 0 });
  assert.equal(table.size, 1);
});

test('a chair changes hands once in 24 h, the first change free of the clock', () => {
  const skills = {};
  const a = E.makeElder(foreman(), { now: 1 });
  const b = E.makeElder(foreman({ id: 'f2', path: 'Scholar' }), { now: 2 });
  const c = E.makeElder(foreman({ id: 'f3', skillId: MINE, onSkillId: MINE }), { now: 3 });
  const elders = [a, b, c];
  elders.forEach((e) => E.seat(skills, e));
  const t0 = 10 * HOUR;
  assert.deepEqual(E.takeChair(skills, elders, FISH, 'f2', t0), { ok: true, why: null, leftMs: 0 });
  assert.equal(E.chairTable(elders, skills).get(FISH).masteryXP, 15);
  assert.deepEqual(E.takeChair(skills, elders, FISH, 'f1', t0 + HOUR), { ok: false, why: 'wait', leftMs: 23 * HOUR });
  assert.equal(E.takeChair(skills, elders, FISH, 'f2', t0 + HOUR).why, 'same');
  assert.equal(E.takeChair(skills, elders, FISH, 'f3', t0 + HOUR).why, 'unknown', 'a Mining Elder never sits in Fishing\'s chair');
  assert.equal(E.takeChair(skills, elders, FISH, 'f1', t0 + 24 * HOUR).ok, true);
});

test('a new teacher keeps the lesson when it can give it, else offers its first; a lesson it lacks is refused', () => {
  const skills = {};
  const a = E.makeElder(foreman(), { now: 1 });
  const b = E.makeElder(foreman({ id: 'f2', traitState: { traits: [{ id: 'Lucky' }, { id: 'Frugal' }], waiting: [], counts: {} } }), { now: 2 });
  const elders = [a, b];
  elders.forEach((e) => E.seat(skills, e, { teachable: TEACHABLE }));
  assert.equal(E.setLesson(skills, elders, FISH, 'Specialist', { teachable: TEACHABLE }), true);
  assert.equal(E.setTeacher(skills, elders, FISH, 'f2', { teachable: TEACHABLE }), true);
  assert.equal(skills[FISH].lesson, 'Lucky', 'f2 has no Specialist in Fishing');
  assert.equal(E.setLesson(skills, elders, FISH, 'Frugal', { teachable: TEACHABLE }), true);
  assert.equal(E.setTeacher(skills, elders, FISH, 'f1', { teachable: TEACHABLE }), true);
  assert.equal(skills[FISH].lesson, 'Frugal', 'both teach Frugal: it stays');
  assert.equal(E.setLesson(skills, elders, FISH, 'Loyal', { teachable: TEACHABLE }), false);
  assert.equal(E.setLesson(skills, elders, FISH, null), true);
  assert.equal(skills[FISH].lesson, null);
  assert.equal(E.setTeacher(skills, elders, MINE, 'f1'), false);
});

test('the chair bonus by path: Hustler interval, Steady wage relief, Scholar mastery XP', () => {
  assert.deepEqual(E.bonusOf('Hustler'), { interval: -4, wageRelief: 0, masteryXP: 0 });
  assert.deepEqual(E.bonusOf('Steady'), { interval: 0, wageRelief: 8, masteryXP: 0 });
  assert.deepEqual(E.bonusOf('Scholar'), { interval: 0, wageRelief: 0, masteryXP: 15 });
  assert.deepEqual(E.bonusOf('Craftsman'), { interval: 0, wageRelief: 0, masteryXP: 0 });
});

test('loading drops a broken or repeated Elder and one a Folk in the crew still is', () => {
  const good = { id: 'e1', name: 'Ada<b>', skillId: FISH, path: 'Steady', traits: [{ id: 'Frugal' }, 7], hiredAt: 5, retiredAt: 9, look: 'x' };
  const list = E.normalizeElders([good, { ...good }, { ...good, id: 'e2', path: 'Boss' }, { ...good, id: 'e3', skillId: '' }, { ...good, id: 'f1' }, null], {
    folkIds: ['f1'], look: (l) => (typeof l === 'object' ? l : undefined),
  });
  assert.deepEqual(list, [{ id: 'e1', name: 'Adab', skillId: FISH, path: 'Steady', traits: [{ id: 'Frugal' }], hiredAt: 5, retiredAt: 9 }]);
  assert.deepEqual(E.normalizeElders('nope'), []);
});

test('loading empties a chair or teacher naming no Elder of the skill, drops a lesson it can\'t give, and a restore restarts the clock', () => {
  const a = { id: 'e1', name: 'A', skillId: FISH, path: 'Hustler', traits: [{ id: 'Frugal' }], hiredAt: 0, retiredAt: 0 };
  const b = { id: 'e2', name: 'B', skillId: FISH, path: 'Steady', traits: [], hiredAt: 0, retiredAt: 0 };
  const raw = { [FISH]: { chair: 'e2', chairAt: 500, teacher: 'gone', lesson: 'Frugal' }, [MINE]: { chair: 'e1' } };
  const skills = E.normalizeElderSkills(raw, [a, b], { teachable: TEACHABLE });
  assert.deepEqual(skills, { [FISH]: { chair: 'e2', chairAt: 500, teacher: 'e2', lesson: null, lesson2: null } }, 'Mining has no Elder: no entry');
  const missing = E.normalizeElderSkills({ [FISH]: { chair: 'gone', chairAt: 500, teacher: 'e1', lesson: 'Frugal' } }, [a, b], { teachable: TEACHABLE });
  assert.deepEqual(missing[FISH], { chair: 'e1', chairAt: null, teacher: 'e1', lesson: 'Frugal', lesson2: null });
  const restored = E.normalizeElderSkills(raw, [a, b], { teachable: TEACHABLE, resetAt: 9999 });
  assert.equal(restored[FISH].chairAt, 9999);
  assert.equal(E.chairWaitMs(restored, FISH, 9999), 24 * HOUR);
});

test('the guild tree\'s chair node scales every chair bonus by half again; a cut stays a cut', () => {
  assert.deepEqual(E.bonusOf('Hustler', 50), { interval: -6, wageRelief: 0, masteryXP: 0 });
  assert.deepEqual(E.bonusOf('Steady', 50), { interval: 0, wageRelief: 12, masteryXP: 0 });
  assert.deepEqual(E.bonusOf('Scholar', 50), { interval: 0, wageRelief: 0, masteryXP: 22.5 });
  assert.deepEqual(E.bonusOf('Scholar'), { interval: 0, wageRelief: 0, masteryXP: 15 });
  assert.deepEqual(E.bonusOf('Scholar', -50), E.bonusOf('Scholar'), 'no negative scaling');
  assert.equal(E.scaleBonus(undefined, 50), undefined);
});

test('the chair node also asks 24 h more on the skill before a Foreman retires', () => {
  const c = E.retireCheck(foreman(), { ...ready, needMs: 48 * HOUR });
  assert.equal(c.ok, false);
  assert.equal(c.leftMs, 24 * HOUR);
  assert.equal(E.retireCheck(foreman({ onSkillMs: 48 * HOUR }), { ...ready, needMs: 48 * HOUR }).ok, true);
  assert.equal(E.retireCheck(foreman(), { ...ready, needMs: -1 }).ok, true, 'a bad need falls back to 24 h');
});

test('a second lesson (Hiring 106): any other trait the teacher gives; picking the same trait swaps the two', () => {
  const skills = {};
  const a = E.makeElder(foreman(), { now: 1 });
  const b = E.makeElder(foreman({ id: 'f2', traitState: { traits: [{ id: 'Lucky' }], waiting: [], counts: {} } }), { now: 2 });
  const elders = [a, b];
  elders.forEach((e) => E.seat(skills, e, { teachable: TEACHABLE }));
  assert.equal(skills[FISH].lesson, 'Frugal');
  assert.equal(skills[FISH].lesson2, null);
  assert.equal(E.setLesson(skills, elders, FISH, 'Specialist', { teachable: TEACHABLE, slot: 2 }), true);
  assert.deepEqual([skills[FISH].lesson, skills[FISH].lesson2], ['Frugal', 'Specialist']);
  assert.equal(E.setLesson(skills, elders, FISH, 'Specialist', { teachable: TEACHABLE }), true);
  assert.deepEqual([skills[FISH].lesson, skills[FISH].lesson2], ['Specialist', 'Frugal'], 'swapped');
  assert.equal(E.setLesson(skills, elders, FISH, 'Specialist', { teachable: TEACHABLE, slot: 2 }), true);
  assert.deepEqual([skills[FISH].lesson, skills[FISH].lesson2], ['Frugal', 'Specialist'], 'and back from the second slot');
  assert.equal(E.setLesson(skills, elders, FISH, null, { teachable: TEACHABLE }), true);
  assert.equal(E.setLesson(skills, elders, FISH, 'Specialist', { teachable: TEACHABLE }), true);
  assert.deepEqual([skills[FISH].lesson, skills[FISH].lesson2], ['Specialist', null], 'nothing to swap with: moved');
  assert.equal(E.setLesson(skills, elders, FISH, 'Frugal', { teachable: TEACHABLE, slot: 2 }), true);
  assert.equal(E.setLesson(skills, elders, FISH, 'Lucky', { teachable: TEACHABLE, slot: 2 }), false, 'f1 doesn\'t hold Lucky');
  assert.equal(E.setTeacher(skills, elders, FISH, 'f2', { teachable: TEACHABLE }), true);
  assert.deepEqual([skills[FISH].lesson, skills[FISH].lesson2], ['Lucky', null], 'f2 gives neither');
  // A save: a second lesson the teacher can't give, or the same as the first, is dropped.
  const back = E.normalizeElderSkills({ [FISH]: { chair: 'f1', teacher: 'f1', lesson: 'Frugal', lesson2: 'Frugal' } }, elders, { teachable: TEACHABLE });
  assert.equal(back[FISH].lesson2, null);
  const kept = E.normalizeElderSkills({ [FISH]: { chair: 'f1', teacher: 'f1', lesson: 'Frugal', lesson2: 'Loyal' } }, elders, { teachable: TEACHABLE });
  assert.equal(kept[FISH].lesson2, TEACHABLE.includes('Loyal') ? 'Loyal' : null);
});
