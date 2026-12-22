// Earned traits: what a Folk learns from what it does, the four slots that Folk mastery opens, the queue of traits
// learned while every open slot is full, fading, Forget and the effects a Folk's traits add up to. Pure: no game
// globals. A Folk's trait state lives on the Folk: { traits, waiting, counts }.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Folk mastery levels that open slots 1 to 4. */
export const SLOT_LEVELS = [1, 25, 50, 99];
export const MAX_SLOTS = SLOT_LEVELS.length;
/** Forget costs this share of the tier's next hire price. */
export const FORGET_PRICE_RATE = 0.25;
export const TIER_ORDER = ['Newbie', 'Junior', 'Middle', 'Senior', 'Expert'];

/**
 * Every trait in display order. `learn.on` names the progress source the game side reports and `learn.target` how much
 * of it teaches the trait; `learn.resetOn` a source that sends the count back to zero (continuous conditions).
 * `learn.perSkill` keeps one count per skill and remembers the skill on the trait. `fade` is how a bad trait goes:
 * a count of its own (`on`, `target`, `resetOn`) or a tier reached by promotion. Effects are percentages unless said:
 * interval, xp, preservation and doubling apply to the skill the Folk works; specialistXP and specialistInterval only
 * to the trait's own skill; fightingXP only while the player fights; masteryXP to the Folk's mastery XP; wage to its
 * wage; overtimeWage to the Overtime wage factor; grace to the strike grace; cooldown to the strike cooldown.
 */
export const TRAITS = [
  { id: 'Specialist', kind: 'good', icon: 'trait_specialist', learn: { on: 'work', target: 24 * HOUR, perSkill: true }, effects: { specialistXP: 10, specialistInterval: -5 } },
  { id: 'EarlyBird', kind: 'good', icon: 'trait_early_bird', learn: { on: 'workAway', target: 24 * HOUR }, effects: { interval: -5 } },
  { id: 'NightOwl', kind: 'good', icon: 'trait_night_owl', learn: { on: 'workFighting', target: 24 * HOUR }, effects: { fightingXP: 10 } },
  { id: 'QuickLearner', kind: 'good', icon: 'trait_quick_learner', learn: { on: 'promotion', target: 1 }, effects: { masteryXP: 25 } },
  { id: 'Frugal', kind: 'good', icon: 'trait_frugal', learn: { on: 'workPaid', target: 7 * DAY, resetOn: 'debt' }, effects: { wage: -20 } },
  { id: 'Loyal', kind: 'good', icon: 'trait_loyal', learn: { on: 'hired', target: 30 * DAY, resetOn: 'strike' }, effects: { neverStrikes: true } },
  { id: 'Veteran', kind: 'good', icon: 'trait_veteran', learn: { on: 'workMastered', target: 100 * HOUR }, effects: { interval: -5, xp: 5 } },
  { id: 'Meticulous', kind: 'mixed', icon: 'trait_meticulous', learn: { on: 'materialAction', target: 20000 }, effects: { preservation: 5, interval: 5 } },
  { id: 'Greedy', kind: 'mixed', icon: 'trait_greedy', learn: { on: 'strike', target: 3 }, effects: { wage: 30, interval: -5 } },
  { id: 'Workaholic', kind: 'mixed', icon: 'trait_workaholic', learn: { on: 'workOvertime', target: 48 * HOUR }, effects: { overtimeWage: -25, grace: -50 } },
  { id: 'Lucky', kind: 'mixed', icon: 'trait_lucky', learn: { on: 'bonus', target: 2000 }, effects: { doubling: 5, wage: 10 } },
  { id: 'Ambitious', kind: 'mixed', icon: 'trait_ambitious', learn: { on: 'promotion', target: 2 }, effects: { xp: 10, wage: 15 } },
  { id: 'Clumsy', kind: 'bad', icon: 'trait_clumsy', learn: { on: 'fail', target: 500 }, effects: { interval: 5 }, fade: { tier: 'Middle' } },
  { id: 'Lazy', kind: 'bad', icon: 'trait_lazy', learn: { on: 'idle', target: 24 * HOUR, resetOn: 'work' }, effects: { interval: 10 }, fade: { on: 'work', target: 24 * HOUR } },
  { id: 'Sickly', kind: 'bad', icon: 'trait_sickly', learn: { on: 'lowHp', target: 1 }, effects: { interval: 10 }, fade: { on: 'fullHp', target: 7 * DAY, resetOn: 'hurt' } },
  { id: 'Wasteful', kind: 'bad', icon: 'trait_wasteful', learn: { on: 'materialFail', target: 1000 }, effects: { preservation: -10 } },
  { id: 'Resentful', kind: 'bad', icon: 'trait_resentful', learn: { on: 'strikeOpen', target: 24 * HOUR, resetOn: 'settled' }, effects: { cooldown: 50 } },
];

const BY_ID = new Map(TRAITS.map((t) => [t.id, t]));

export function traitDef(id) {
  return BY_ID.get(id);
}

/** Slots open at a Folk mastery level (0 to 4). */
export function openSlots(level) {
  const l = Math.floor(Number(level) || 0);
  return SLOT_LEVELS.filter((min) => l >= min).length;
}

/** Mastery level that opens the next closed slot, or null when all four are open. */
export function nextSlotLevel(level) {
  return SLOT_LEVELS[openSlots(level)] ?? null;
}

export function forgetCost(hirePrice) {
  return Math.ceil(Math.max(0, Number(hirePrice) || 0) * FORGET_PRICE_RATE);
}

const tierRank = (tier) => TIER_ORDER.indexOf(tier);

/** A Folk with nothing learned yet. The save's own normalizing is in src/folk.mjs. */
export function emptyTraitState() {
  return { traits: [], waiting: [], counts: {} };
}

const has = (state, id) => state.traits.some((t) => t.id === id) || state.waiting.some((t) => t.id === id);
const fadeKey = (id) => `${id}.fade`;
/** A grudge toward a trait (Folk moments): progress no reset clears, only learning it, Forget or clearGrudge. */
const grudgeKey = (id) => `${id}.grudge`;
const specialistPrefix = 'Specialist:';

/**
 * Guild Elders' lessons (round 7): the traits an Elder can teach, a lesson for every LESSON_MS its pupil works the
 * Elder's skill, each worth LESSON_SHARE of the trait's learning target, at most LESSONS_MAX of them (half the target):
 * the Folk learns the other half its own way. Loyal and Veteran (milestones of service), the promotion and strike traits
 * and every bad trait are never taught.
 */
export const TEACHABLE = Object.freeze(['Specialist', 'EarlyBird', 'NightOwl', 'Frugal', 'Meticulous', 'Workaholic', 'Lucky']);
export const LESSON_MS = 8 * HOUR;
export const LESSON_SHARE = 1 / 6;
export const LESSONS_MAX = 3;
/**
 * A trait's lesson credit, kept apart from its learning count (which its own resets clear) and from a grudge (which
 * Folk moments read): `<id>.lesson`, and `Specialist:<skill>.lesson` for the skill it was taught in.
 */
export const lessonKey = (id, skillId = null) => (id === 'Specialist' ? `${specialistPrefix}${skillId}.lesson` : `${id}.lesson`);
/** Work toward the next lesson on a skill, in ms; the second lesson (Hiring 106) counts on its own clock. */
const lessonWorkKey = (skillId, slot = 1) => (slot === 2 ? `lessonWork:${skillId}:2` : `lessonWork:${skillId}`);
const isLessonKey = (k) => k.endsWith('.lesson');

/** Sends a trait's learning count back to zero (Forget, fading). */
function restartLearning(state, id) {
  if (id === 'Specialist') {
    Object.keys(state.counts).filter((k) => k.startsWith(specialistPrefix)).forEach((k) => delete state.counts[k]);
  } else {
    delete state.counts[id];
  }
  delete state.counts[fadeKey(id)];
  delete state.counts[grudgeKey(id)];
  delete state.counts[lessonKey(id)];
}

/**
 * Adds `amount` toward a trait the Folk lacks, kept apart from its learning count so the trait's own reset doesn't wipe
 * it (a refused moment leaves a grudge toward Resentful though the Folk isn't on strike). Learned when count and grudge
 * together reach the target. Returns true when it was added.
 */
export function addGrudge(state, id, amount) {
  const n = Number(amount);
  const def = BY_ID.get(id);
  if (!(n > 0) || def === undefined || def.learn.perSkill || has(state, id)) return false;
  state.counts[grudgeKey(id)] = (state.counts[grudgeKey(id)] ?? 0) + n;
  return true;
}

/** The grudge a Folk holds toward a trait (0 for none). */
export function grudgeOf(state, id) {
  return state.counts[grudgeKey(id)] ?? 0;
}

/** Lets a grudge go. Returns true when there was one. */
export function clearGrudge(state, id) {
  if (!(grudgeOf(state, id) > 0)) return false;
  delete state.counts[grudgeKey(id)];
  return true;
}

/** Sends a trait's learning back to zero for a Folk that lacks it (a moment's answer). False when it holds the trait. */
export function clearLearning(state, id) {
  if (BY_ID.get(id) === undefined || has(state, id)) return false;
  restartLearning(state, id);
  return true;
}

/** Lessons a Folk has had toward a trait (0 to LESSONS_MAX); `skillId` the skill for Specialist. */
export function lessonsOf(state, id, skillId = null) {
  const def = BY_ID.get(id);
  if (def === undefined) return 0;
  return Math.round((state.counts[lessonKey(id, skillId)] ?? 0) / (def.learn.target * LESSON_SHARE));
}

/**
 * Counts `ms` of work on `skillId` toward lessons in trait `id` (the skill's teacher's lesson) and gives every lesson
 * now due. Nothing counts toward a trait the Folk holds or waits on, one that isn't teachable, or one it had every
 * lesson in. `slot` 2: the skill's second lesson, on its own clock. Returns the lessons given (0 mostly).
 */
export function addLessonWork(state, id, { skillId, ms, lessonMs = LESSON_MS, slot = 1 } = {}) {
  const def = BY_ID.get(id);
  const n = Number(ms);
  if (def === undefined || !TEACHABLE.includes(id) || typeof skillId !== 'string' || !(n > 0) || has(state, id)) return 0;
  const key = lessonKey(id, skillId);
  const per = def.learn.target * LESSON_SHARE;
  const had = lessonsOf(state, id, skillId);
  if (had >= LESSONS_MAX) return 0;
  const workKey = lessonWorkKey(skillId, slot);
  const work = (state.counts[workKey] ?? 0) + n;
  const due = Math.min(LESSONS_MAX - had, Math.floor(work / lessonMs));
  const left = work - due * lessonMs;
  if (due > 0) state.counts[key] = (had + due) * per;
  if (had + due >= LESSONS_MAX || left <= 0) delete state.counts[workKey];
  else state.counts[workKey] = left;
  return due;
}

/** Work counted toward the next lesson on a skill, in ms (`slot` 2: the second lesson's). */
export function lessonWorkOf(state, skillId, slot = 1) {
  return state.counts[lessonWorkKey(skillId, slot)] ?? 0;
}

/** True when the Folk holds the trait or waits on a slot for it. */
export function hasTrait(state, id) {
  return has(state, id);
}

/**
 * Adds `amount` of a progress source: learning counts of traits the Folk lacks, and fade counts of traits it holds or
 * waits on. `skillId` is the skill the progress belongs to (Specialist).
 */
export function addProgress(state, source, amount, { skillId = null, learnPercent = 0 } = {}) {
  const n = Number(amount);
  if (!(n > 0)) return;
  // The guild tree's trait node: learning goes faster, fading does not.
  const learn = n * (1 + Math.max(0, Number(learnPercent) || 0) / 100);
  for (const t of TRAITS) {
    if (t.learn.on === source && !has(state, t.id)) {
      if (t.learn.perSkill) {
        if (skillId === null) continue;
        const key = `${specialistPrefix}${skillId}`;
        state.counts[key] = (state.counts[key] ?? 0) + learn;
      } else {
        state.counts[t.id] = (state.counts[t.id] ?? 0) + learn;
      }
    }
    if (t.fade?.on === source && has(state, t.id)) state.counts[fadeKey(t.id)] = (state.counts[fadeKey(t.id)] ?? 0) + n;
  }
}

/** Fills a trait's learning count to its target, so the next settle learns it (the dev console). */
export function completeLearning(state, id, { skillId = null } = {}) {
  const def = BY_ID.get(id);
  if (def === undefined || (def.learn.perSkill && skillId === null)) return false;
  state.counts[def.learn.perSkill ? `${specialistPrefix}${skillId}` : id] = def.learn.target;
  return true;
}

/** A source that breaks a continuous condition: those counts go back to zero. */
export function resetProgress(state, source) {
  for (const t of TRAITS) {
    if (t.learn.resetOn === source) delete state.counts[t.id];
    if (t.fade?.resetOn === source) delete state.counts[fadeKey(t.id)];
  }
}

/**
 * Learns what has been earned, fades what has gone and fills open slots from the queue. `level` is the Folk's mastery
 * level, `tier` its tier. Returns the changes in order: { type: 'learned' | 'waiting' | 'slotted' | 'faded', trait }.
 */
export function settle(state, { level, tier }) {
  const changes = [];
  const open = openSlots(level);
  const place = (trait) => placeTrait(state, trait, open, changes);
  // Fading first, so a slot it frees can take a trait learned in the same pass.
  const faded = (t) => {
    const def = BY_ID.get(t.id);
    if (def?.fade === undefined) return false;
    if (def.fade.tier !== undefined) return tierRank(tier) >= tierRank(def.fade.tier);
    return (state.counts[fadeKey(t.id)] ?? 0) >= def.fade.target;
  };
  for (const listName of ['traits', 'waiting']) {
    state[listName] = state[listName].filter((t) => {
      if (!faded(t)) return true;
      restartLearning(state, t.id);
      changes.push({ type: 'faded', trait: t });
      return false;
    });
  }
  // The queue goes first: a trait learned earlier takes a free slot before one learned now.
  while (state.traits.length < open && state.waiting.length > 0) {
    const trait = state.waiting.shift();
    state.traits.push(trait);
    changes.push({ type: 'slotted', trait });
  }
  for (const t of TRAITS) {
    if (has(state, t.id)) continue;
    if (t.learn.perSkill) {
      // Each skill's count with the lessons taught in it.
      const skills = new Set(Object.keys(state.counts).filter((k) => k.startsWith(specialistPrefix))
        .map((k) => (isLessonKey(k) ? k.slice(specialistPrefix.length, -'.lesson'.length) : k.slice(specialistPrefix.length))));
      const done = [...skills].find((s) => (state.counts[`${specialistPrefix}${s}`] ?? 0) + (state.counts[lessonKey(t.id, s)] ?? 0) >= t.learn.target);
      if (done === undefined) continue;
      restartLearning(state, t.id);
      place({ id: t.id, skillId: done });
    } else if ((state.counts[t.id] ?? 0) + (state.counts[grudgeKey(t.id)] ?? 0) + (state.counts[lessonKey(t.id)] ?? 0) >= t.learn.target) {
      delete state.counts[t.id];
      delete state.counts[grudgeKey(t.id)];
      delete state.counts[lessonKey(t.id)];
      // A bad trait that would fade at once (Clumsy learned by a Journeyman) is never learned.
      if (t.fade?.tier !== undefined && tierRank(tier) >= tierRank(t.fade.tier)) continue;
      place({ id: t.id });
    }
  }
  return changes;
}

/** A learned trait takes an open slot, or waits for one when every open slot is full. */
function placeTrait(state, trait, open, changes) {
  if (state.traits.length < open) {
    state.traits.push(trait);
    changes.push({ type: 'learned', trait });
  } else {
    state.waiting.push(trait);
    changes.push({ type: 'waiting', trait });
  }
}

/**
 * Learns a trait another mod counts and teaches (API v5, Voyage's travel traits): it takes an open slot or waits, as
 * the table's own do. Returns the changes, none when the Folk already holds it or waits on it.
 */
export function earn(state, id, { level }) {
  if (typeof id !== 'string' || id === '' || has(state, id)) return [];
  const changes = [];
  placeTrait(state, { id }, openSlots(level), changes);
  return changes;
}

/**
 * Takes a held or waiting trait away as a fade (another mod's own fading rule, API v5): its count restarts and the
 * queue moves up. Returns the changes, the fade first; none when the Folk doesn't have it.
 */
export function drop(state, id, { level, tier }) {
  const trait = state.traits.find((t) => t.id === id) ?? state.waiting.find((t) => t.id === id);
  if (trait === undefined) return [];
  state.traits = state.traits.filter((t) => t.id !== id);
  state.waiting = state.waiting.filter((t) => t.id !== id);
  restartLearning(state, id);
  return [{ type: 'faded', trait }, ...settle(state, { level, tier })];
}

/** Where a trait seen before is held now (the same trait, a Specialist's skill included), or -1 once it is gone. */
export function heldIndex(state, trait) {
  return state.traits.findIndex((t) => t.id === trait?.id && (t.skillId ?? null) === (trait.skillId ?? null));
}

/** Forgets the held trait at `index`: its slot frees, its count restarts, the queue moves up. */
export function forget(state, index, { level, tier }) {
  const trait = state.traits[index];
  if (trait === undefined) return { trait: null, changes: [] };
  state.traits.splice(index, 1);
  restartLearning(state, trait.id);
  return { trait, changes: settle(state, { level, tier }) };
}

/** The effects another mod's trait may have here (API v5): the plain ones, percentages within ±OUTSIDE_LIMIT. */
export const OUTSIDE_EFFECTS = ['interval', 'xp', 'preservation', 'doubling', 'masteryXP', 'wage'];
export const OUTSIDE_LIMIT = 50;

/** Another mod's effects, cleaned: known keys, finite numbers, clamped. Anything else gives {}. */
export function cleanOutsideEffects(raw) {
  const out = {};
  if (raw === null || typeof raw !== 'object') return out;
  for (const key of OUTSIDE_EFFECTS) {
    const v = raw[key];
    if (typeof v === 'number' && Number.isFinite(v) && v !== 0) out[key] = Math.max(-OUTSIDE_LIMIT, Math.min(OUTSIDE_LIMIT, v));
  }
  return out;
}

/**
 * What a Folk's held traits add up to while it works `skillId` (null when it works nothing). `fighting` is true while
 * the player is in combat. `outside(trait)` gives another mod's trait its effects (cleaned here). Unknown ids add
 * nothing. Wage, grace and cooldown come back as factors.
 */
export function effectsOf(traits, { skillId = null, fighting = false, outside } = {}) {
  const out = {
    interval: 0, xp: 0, preservation: 0, doubling: 0, masteryXP: 0,
    wageFactor: 1, overtimeWageFactor: 1, graceFactor: 1, cooldownFactor: 1, neverStrikes: false,
  };
  // Another mod's traits add up first and the sums are clamped (build .136; each alone was, so two could pass the limit).
  const ext = {};
  for (const t of traits ?? []) {
    if (BY_ID.has(t.id) || outside === undefined) continue;
    const e = cleanOutsideEffects(outside(t));
    for (const key of OUTSIDE_EFFECTS) if (e[key] !== undefined) ext[key] = (ext[key] ?? 0) + e[key];
  }
  const extClamped = cleanOutsideEffects(ext);
  for (const t of [...(traits ?? []), { id: '\u0000outside' }]) {
    const e = t.id === '\u0000outside' ? extClamped : BY_ID.get(t.id)?.effects;
    if (e === undefined) continue;
    out.interval += e.interval ?? 0;
    out.xp += e.xp ?? 0;
    out.preservation += e.preservation ?? 0;
    out.doubling += e.doubling ?? 0;
    out.masteryXP += e.masteryXP ?? 0;
    if (skillId !== null && t.skillId === skillId) {
      out.interval += e.specialistInterval ?? 0;
      out.xp += e.specialistXP ?? 0;
    }
    if (fighting) out.xp += e.fightingXP ?? 0;
    if (e.wage !== undefined) out.wageFactor *= 1 + e.wage / 100;
    if (e.overtimeWage !== undefined) out.overtimeWageFactor *= 1 + e.overtimeWage / 100;
    if (e.grace !== undefined) out.graceFactor *= 1 + e.grace / 100;
    if (e.cooldown !== undefined) out.cooldownFactor *= 1 + e.cooldown / 100;
    if (e.neverStrikes) out.neverStrikes = true;
  }
  return out;
}

/** True when the Folk holds a trait that only counts while the player fights (its table must follow combat). */
export function followsCombat(traits) {
  return (traits ?? []).some((t) => BY_ID.get(t.id)?.effects.fightingXP !== undefined);
}
