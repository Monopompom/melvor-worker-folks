// Guild Elders (joint order round 7): a Foreman at mastery 99 retires from the skill it works and becomes an Elder.
// Each skill has one Elder's chair, whose path gives the Folk working that skill a small bonus; any Elder of a skill may
// teach the Folk working it one of its traits, a lesson for every 8 h of work. Here: who may retire and why not, the
// Elder's record, the chairs and their 24 h rule, the bonus table, the teachers and lessons they set. The lesson
// counts themselves live with the pupil's traits (src/traits-model.mjs). Pure: no game globals.

const HOUR = 60 * 60 * 1000;

/** Only a Foreman at this Folk mastery level retires. */
export const RETIRE_TIER = 'Expert';
export const RETIRE_LEVEL = 99;
/** Work on its current skill since it last changed skill, before a Foreman may retire there. */
export const ON_SKILL_MS = 24 * HOUR;
/** A skill's chair changes hands at most once in this time. */
export const CHAIR_GAP_MS = 24 * HOUR;

/**
 * What the Elder in a skill's chair gives the Folk working that skill, by the Elder's path: `interval` points added to
 * the skill interval like the tier's, `wageRelief` percent added to the wage relief (inside its cap), `masteryXP`
 * percent added to the Folk's mastery XP.
 */
export const CHAIR_BONUS = Object.freeze({
  Hustler: Object.freeze({ interval: -4 }),
  Steady: Object.freeze({ wageRelief: 8 }),
  Scholar: Object.freeze({ masteryXP: 15 }),
});

const NONE = Object.freeze({ interval: 0, wageRelief: 0, masteryXP: 0 });

/**
 * What a chair gives for an Elder of this path: { interval, wageRelief, masteryXP }, all zero for none. `percent`
 * raises every part by that much (the guild tree's Council of Elders: 50 = ×1.5).
 */
export function bonusOf(path, percent = 0) {
  const b = CHAIR_BONUS[path];
  return scaleBonus(b === undefined ? { ...NONE } : { ...NONE, ...b }, percent);
}

/** A chair bonus raised by `percent` (0 or less: unchanged). */
export function scaleBonus(bonus, percent = 0) {
  const f = 1 + Math.max(0, Number(percent) || 0) / 100;
  if (f === 1 || bonus === undefined) return bonus;
  return { ...bonus, interval: bonus.interval * f, wageRelief: bonus.wageRelief * f, masteryXP: bonus.masteryXP * f };
}

/**
 * Whether a Folk may retire now. `facts`: { level (its Folk mastery), owing, struck, away (with the player, Voyage),
 * carrying (a courier's load), onRun (a commission run to town) }. Returns { ok, needs, blocked, leftMs }:
 * `needs` the rows the popup ticks or crosses ({ id: 'tier' | 'mastery' | 'path' | 'skill' | 'onSkill', ok }),
 * `blocked` the first thing that stops it for now ('strike', 'debt', 'job', 'away', 'load', 'run') or null,
 * `leftMs` the work still wanted on its skill (0 when done).
 */
export function retireCheck(folk, { level = 0, owing = false, struck = false, away = false, carrying = false, onRun = false, needMs = ON_SKILL_MS } = {}) {
  const onJob = typeof folk?.job === 'string' && folk.job !== '';
  const hasSkill = typeof folk?.skillId === 'string' && folk.skillId !== '';
  const worked = hasSkill && folk.onSkillId === folk.skillId ? Math.max(0, Number(folk.onSkillMs) || 0) : 0;
  const need = Number.isFinite(needMs) && needMs > 0 ? needMs : ON_SKILL_MS;
  const leftMs = hasSkill ? Math.max(0, need - worked) : need;
  const needs = [
    { id: 'tier', ok: folk?.tier === RETIRE_TIER },
    { id: 'mastery', ok: Math.floor(Number(level) || 0) >= RETIRE_LEVEL },
    { id: 'path', ok: typeof folk?.path === 'string' && Object.hasOwn(CHAIR_BONUS, folk.path) },
    { id: 'skill', ok: hasSkill },
    { id: 'onSkill', ok: hasSkill && leftMs === 0 },
  ];
  let blocked = null;
  if (struck || folk?.onStrike === true) blocked = 'strike';
  else if (owing) blocked = 'debt';
  else if (onJob) blocked = 'job';
  else if (away) blocked = 'away';
  else if (carrying) blocked = 'load';
  else if (onRun) blocked = 'run';
  return { ok: blocked === null && needs.every((n) => n.ok), needs, blocked, leftMs };
}

/** True for a Folk that could retire once it is ready: a Foreman at mastery 99 (the Retire button shows). */
export function retireShown(folk, level) {
  return folk?.tier === RETIRE_TIER && Math.floor(Number(level) || 0) >= RETIRE_LEVEL;
}

/**
 * The Elder a retiring Folk becomes, fixed at retirement: its names, face and marks, the skill it worked, its path,
 * the traits it held, when it was hired and when it retired.
 */
export function makeElder(folk, { now }) {
  const elder = {
    id: folk.id,
    name: folk.name,
    skillId: folk.skillId,
    path: folk.path,
    traits: (folk.traitState?.traits ?? []).map((t) => (typeof t.skillId === 'string' ? { id: t.id, skillId: t.skillId } : { id: t.id })),
    hiredAt: Number(folk.hiredAt) || 0,
    retiredAt: now,
  };
  if (typeof folk.born === 'string' && folk.born !== folk.name) elder.born = folk.born;
  if (folk.look !== undefined) elder.look = copy(folk.look);
  if (folk.marks !== undefined) elder.marks = copy(folk.marks);
  return elder;
}

const copy = (v) => JSON.parse(JSON.stringify(v));

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonNeg = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const plain = (text, max = 40) => [...String(text).replace(/[<>&"`]/g, '').trim()].slice(0, max).join('').trim();

/**
 * Elders from a save or a backup: each one needs an id, a name, a skill and a known path. A repeated id, or one a Folk
 * in the crew holds (`folkIds`), is dropped. `look` and `marks` clean the face and the marks (src/folk.mjs).
 */
export function normalizeElders(raw, { folkIds = [], look = () => undefined, marks = () => undefined } = {}) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(folkIds);
  const out = [];
  for (const e of raw) {
    if (!isObj(e) || typeof e.id !== 'string' || e.id === '' || seen.has(e.id)) continue;
    if (typeof e.skillId !== 'string' || e.skillId === '' || !Object.hasOwn(CHAIR_BONUS, e.path)) continue;
    const name = typeof e.name === 'string' ? plain(e.name) : '';
    if (name === '') continue;
    seen.add(e.id);
    const elder = {
      id: e.id,
      name,
      skillId: e.skillId,
      path: e.path,
      traits: (Array.isArray(e.traits) ? e.traits : [])
        .filter((t) => isObj(t) && typeof t.id === 'string' && t.id !== '')
        .map((t) => (typeof t.skillId === 'string' ? { id: t.id, skillId: t.skillId } : { id: t.id })),
      hiredAt: nonNeg(e.hiredAt),
      retiredAt: nonNeg(e.retiredAt),
    };
    const born = typeof e.born === 'string' ? plain(e.born) : '';
    if (born !== '' && born !== name) elder.born = born;
    const l = look(e.look);
    if (l !== undefined) elder.look = l;
    const m = marks(e.marks);
    if (m !== undefined) elder.marks = m;
    out.push(elder);
  }
  return out;
}

/** The Elders of a skill, in the order they retired. */
export function eldersOf(elders, skillId) {
  return elders.filter((e) => e.skillId === skillId);
}

/**
 * The traits an Elder can teach: those of `teachable` it holds (src/traits-model.mjs TEACHABLE), Specialist only in
 * its own skill. Ids in the Elder's order.
 */
export function lessonsOffered(elder, teachable) {
  if (elder === undefined) return [];
  return elder.traits
    .filter((t) => teachable.includes(t.id) && (t.id !== 'Specialist' || t.skillId === elder.skillId))
    .map((t) => t.id);
}

/**
 * The chairs, teachers and lessons by skill, cleaned against the Elders: { [skillId]: { chair, chairAt, teacher,
 * lesson, lesson2 } }. A chair or teacher naming no Elder of that skill is emptied (the skill's first Elder takes an
 * empty chair), a lesson the teacher can't give is dropped, and so is a second lesson (Hiring 106) that repeats the
 * first. `resetAt` (a restore): every chair's clock starts again then.
 */
export function normalizeElderSkills(raw, elders, { teachable = [], resetAt = null } = {}) {
  const src = isObj(raw) ? raw : {};
  const out = {};
  const skills = [...new Set(elders.map((e) => e.skillId))];
  for (const skillId of skills) {
    const mine = eldersOf(elders, skillId);
    const s = isObj(src[skillId]) ? src[skillId] : {};
    const known = (id) => (typeof id === 'string' && mine.some((e) => e.id === id) ? id : null);
    const chair = known(s.chair) ?? mine[0].id;
    let chairAt = known(s.chair) === null ? null : (typeof s.chairAt === 'number' && Number.isFinite(s.chairAt) && s.chairAt > 0 ? s.chairAt : null);
    if (resetAt !== null && chairAt !== null) chairAt = resetAt;
    const teacher = known(s.teacher) ?? chair;
    const offered = lessonsOffered(mine.find((e) => e.id === teacher), teachable);
    const lesson = typeof s.lesson === 'string' && offered.includes(s.lesson) ? s.lesson : null;
    const lesson2 = typeof s.lesson2 === 'string' && offered.includes(s.lesson2) && s.lesson2 !== lesson ? s.lesson2 : null;
    out[skillId] = { chair, chairAt, teacher, lesson, lesson2 };
  }
  return out;
}

/**
 * A newly retired Elder joins its skill: the first one takes the chair and teaches (its first teachable trait as the
 * lesson); a later one sits in the gallery. Changes `skills` in place and returns 'chair' or 'gallery'. Taking an empty
 * chair starts no 24 h clock.
 */
export function seat(skills, elder, { teachable = [] } = {}) {
  const s = skills[elder.skillId];
  if (s !== undefined && typeof s.chair === 'string') return 'gallery';
  skills[elder.skillId] = { chair: elder.id, chairAt: null, teacher: elder.id, lesson: lessonsOffered(elder, teachable)[0] ?? null, lesson2: null };
  return 'chair';
}

/** Time until a skill's chair may change hands again (0: it may now). */
export function chairWaitMs(skills, skillId, now) {
  const at = skills[skillId]?.chairAt;
  return typeof at === 'number' ? Math.max(0, at + CHAIR_GAP_MS - now) : 0;
}

/**
 * Gives a skill's chair to another of its Elders: { ok, why, leftMs } with why 'unknown' (no such Elder of this
 * skill), 'same' (it holds the chair) or 'wait' (changed within 24 h; `leftMs` until it may). Changes `skills` in place.
 */
export function takeChair(skills, elders, skillId, elderId, now) {
  const s = skills[skillId];
  if (s === undefined || !elders.some((e) => e.id === elderId && e.skillId === skillId)) return { ok: false, why: 'unknown', leftMs: 0 };
  if (s.chair === elderId) return { ok: false, why: 'same', leftMs: 0 };
  const leftMs = chairWaitMs(skills, skillId, now);
  if (leftMs > 0) return { ok: false, why: 'wait', leftMs };
  s.chair = elderId;
  s.chairAt = now;
  return { ok: true, why: null, leftMs: 0 };
}

/**
 * Picks a skill's teacher, one of its Elders; its lesson becomes the teacher's first teachable trait, or stays when
 * the new teacher can give it too; the second lesson stays only when the new teacher can give it. False for an Elder
 * not of this skill.
 */
export function setTeacher(skills, elders, skillId, elderId, { teachable = [] } = {}) {
  const s = skills[skillId];
  const elder = elders.find((e) => e.id === elderId && e.skillId === skillId);
  if (s === undefined || elder === undefined) return false;
  const offered = lessonsOffered(elder, teachable);
  s.teacher = elderId;
  if (!offered.includes(s.lesson)) s.lesson = offered[0] ?? null;
  if (!offered.includes(s.lesson2) || s.lesson2 === s.lesson) s.lesson2 = null;
  return true;
}

/**
 * Picks the lesson a skill's teacher gives (null: none); `slot` 2 the second one (Hiring 106). Picking for one slot the
 * trait the other slot teaches swaps the two, so no lesson is lost by it. False when the teacher can't give it.
 */
export function setLesson(skills, elders, skillId, lesson, { teachable = [], slot = 1 } = {}) {
  const s = skills[skillId];
  if (s === undefined) return false;
  const key = slot === 2 ? 'lesson2' : 'lesson';
  const other = slot === 2 ? 'lesson' : 'lesson2';
  if (lesson === null) { s[key] = null; return true; }
  if (!lessonsOffered(elders.find((e) => e.id === s.teacher), teachable).includes(lesson)) return false;
  if (s[other] === lesson) s[other] = s[key] ?? null;
  s[key] = lesson;
  return true;
}

/** The bonus of every skill's chair: Map(skillId → { elderId, path, interval, wageRelief, masteryXP }). */
export function chairTable(elders, skills) {
  const table = new Map();
  for (const [skillId, s] of Object.entries(skills)) {
    const elder = elders.find((e) => e.id === s.chair && e.skillId === skillId);
    if (elder === undefined) continue;
    table.set(skillId, { elderId: elder.id, path: elder.path, ...bonusOf(elder.path) });
  }
  return table;
}

/** How long the Elder served, from its hire to its retirement, in ms. */
export function serviceMs(elder) {
  return Math.max(0, (elder?.retiredAt ?? 0) - (elder?.hiredAt ?? 0));
}
