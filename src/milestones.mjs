// Hiring level milestones (v1 subset): what each level unlocks and the pure
// lookups the game-facing slices read. No game globals.

/** Display order by level. `key` doubles as the language suffix MOD_WF_MILESTONE_<key>. */
export const MILESTONES = [
  { level: 5, key: 'RESERVE_24', icon: 'reserve' },
  { level: 8, key: 'ORDERS_BOARD', icon: 'hiring' },
  { level: 10, key: 'PROMOTIONS', icon: 'hiring' },
  { level: 12, key: 'PRODUCTION', icon: 'hiring' },
  { level: 15, key: 'FORGET', icon: 'hiring' },
  { level: 18, key: 'KEEP_STOCK', icon: 'hiring' },
  { level: 20, key: 'LICENCE_JUNIOR', icon: 'Junior' },
  { level: 22, key: 'WORKSHOPS', icon: 'hiring' },
  { level: 25, key: 'APOLOGY', icon: 'hiring' },
  { level: 30, key: 'ORDERS_MEDIUM', icon: 'hiring' },
  { level: 35, key: 'RESERVE_72', icon: 'reserve' },
  { level: 40, key: 'LICENCE_MIDDLE', icon: 'Middle' },
  { level: 45, key: 'SEVERANCE_HALF', icon: 'hiring' },
  { level: 45, key: 'QUARTERMASTER', icon: 'hiring' },
  { level: 48, key: 'PLANNER', icon: 'hiring' },
  { level: 50, key: 'MARKS', icon: 'hiring' },
  { level: 50, key: 'ORDERS_REROLL', icon: 'hiring' },
  { level: 55, key: 'AUTO_RESTART', icon: 'hiring' },
  { level: 60, key: 'LICENCE_SENIOR', icon: 'Senior' },
  { level: 60, key: 'SUPPLY_LINES', icon: 'hiring' },
  { level: 65, key: 'RESERVE_7D', icon: 'reserve' },
  { level: 70, key: 'ORDERS_LARGE', icon: 'hiring' },
  { level: 75, key: 'AUTO_RESTOCK', icon: 'hiring' },
  { level: 80, key: 'LICENCE_EXPERT', icon: 'Expert' },
  { level: 85, key: 'OVERTIME', icon: 'hiring' },
  { level: 90, key: 'SEVERANCE_NONE', icon: 'hiring' },
  { level: 95, key: 'RESERVE_30D', icon: 'reserve' },
  { level: 99, key: 'FREE_SLOT_1', icon: 'hiring' },
  { level: 99, key: 'CREW_CAP', icon: 'Expert' },
  { level: 100, key: 'WAGES_10', icon: 'hiring' },
  { level: 103, key: 'ORDERS_FIFTH', icon: 'hiring' },
  { level: 106, key: 'ELDERS_TWO', icon: 'hiring' },
  { level: 110, key: 'FREE_SLOT_2', icon: 'hiring' },
  { level: 114, key: 'ORDERS_GUILD', icon: 'hiring' },
  { level: 117, key: 'FREE_SLOT_3', icon: 'hiring' },
  { level: 120, key: 'PROMO_COST', icon: 'hiring' },
];

export const PROMOTION_LEVEL = 10;
export const FORGET_LEVEL = 15;
export const APOLOGY_LEVEL = 25;
export const AUTO_RESTART_LEVEL = 55;
export const AUTO_RESTOCK_LEVEL = 75;
export const OVERTIME_LEVEL = 85;
export const WAGE_DISCOUNT_LEVEL = 100;
export const PROMO_COST_LEVEL = 120;
export const SEVERANCE_HALF_LEVEL = 45;
export const SEVERANCE_NONE_LEVEL = 90;
export const MARKS_LEVEL = 50;
export const CREW_CAP_LEVEL = 99;
/** A Guild Elder teaches the Folk working its skill two traits at once from this level (Throne of the Herald only). */
export const ELDERS_TWO_LEVEL = 106;
/** Hiring XP for each hour a Folk works, by tier, at the default rate setting (100%). Per time worked, like wages. */
export const HIRING_XP_PER_HOUR = { Newbie: 60, Junior: 140, Middle: 220, Senior: 380, Expert: 600 };
export const DEFAULT_XP_RATE = 100;
/**
 * [BALANCE] Abyssal Hiring XP for an hour on an Abyssal-realm action: the tier's Hiring XP ×40 (Expert 24,000). The
 * abyssal table asks 4.48 billion XP for abyssal level 60, 43 times Hiring 1 to 120, so ×40 makes abyssal 60 about as
 * many Folk hours as Hiring 120 (16 Dec 2026). Such an hour earns abyssal Hiring XP only, as a skill's abyssal actions do.
 */
export const ABYSSAL_XP_FACTOR = 40;

/**
 * [BALANCE] Hiring's pace follows Fishing's, level by level (the user, 18 Dec 2026: "Match Fishing like Voyage, a bit
 * slower", at ×6.5 so Hiring 99 stays near day 36). PACE_REF: Fishing's best catch at each level, in XP an hour (the
 * game's fish, the best one the level allows, no bonuses), stepping where a better fish comes. At Hiring level L the
 * account aims at PACE_REF(L) ÷ PACE_SLOWDOWN Hiring XP an hour for a full crew of the licence's tier that works
 * nonstop and delivers every Work Order: the crew's work earns WORK_SHARE of it, Work Orders and commissions pay hours
 * of the same pace. That crew reaches 60 in about 4 days, 80 in 12, 99 in 40 and 120 in about 140; Fishing nonstop is
 * 99 in 6 and 120 in 22. Before, Work Orders and commissions paid a share of the current level, so every level past 80
 * took about a day and 99 to 120 took less time than 1 to 99. Abyssal Hiring XP keeps its own pace (above).
 */
export const PACE_REF = [
  [1, 3000], [5, 6000], [8, 7855], [10, 9000], [15, 13846], [35, 20571], [40, 24000], [45, 32727], [50, 42353],
  [55, 61714], [75, 93913], [85, 104824], [95, 118286], [100, 150218], [101, 171491], [104, 188682], [105, 189257],
  [106, 211418], [110, 227829], [115, 257040], [118, 261960],
];
export const PACE_SLOWDOWN = 6.5;
/** The share of the pace a full crew's own work earns; Work Orders and commissions bring the rest. */
export const WORK_SHARE = 0.6;
/**
 * A full crew's Hiring XP an hour at the tier rates, by the level its licence opens: 2 Trainees, 4 Apprentices,
 * 7 Journeymen, 10 Masters, 15 Foremen. Eased between those levels so a crew's XP an hour never drops at a level-up.
 */
export const CREW_PACE = [[1, 120], [20, 560], [40, 1540], [60, 3800], [80, 9000]];
/** Hiring XP of a Work Order, in hours of the pace: a Small order is 1 unit, Medium 2, Large 4, Guild 8. */
export const ORDER_HOURS_PER_UNIT = 1.125;
/** Hiring XP of a commission, in hours of the pace for every 8 hours of work it asks. */
export const COMMISSION_HOURS_PER_8H = 0.267;

const paceLevel = (level) => Math.min(120, Math.max(1, Math.floor(Number(level) || 1)));

/** The Hiring XP an hour the pace aims at, at `level`. */
export function hiringPace(level) {
  const L = paceLevel(level);
  let ref = PACE_REF[0][1];
  for (const [at, rate] of PACE_REF) if (at <= L) ref = rate;
  return ref / PACE_SLOWDOWN;
}

/** A full crew's tier XP an hour at `level`, eased between the licence levels (geometric), flat from the last. */
export function crewPace(level) {
  const L = paceLevel(level);
  for (let i = 0; i < CREW_PACE.length - 1; i += 1) {
    const [a, x] = CREW_PACE[i];
    const [b, y] = CREW_PACE[i + 1];
    if (L < b) return x * (y / x) ** ((L - a) / (b - a));
  }
  return CREW_PACE[CREW_PACE.length - 1][1];
}

/** What a Folk's tier XP an hour is multiplied by at Hiring `level` (about ×0.8 to ×3.4 along the curve). */
export function workXPFactor(level) {
  return (WORK_SHARE * hiringPace(level)) / crewPace(level);
}

/** Hiring XP of one Work Order unit at `level` (a Small order; Medium 2, Large 4, Guild 8). */
export function orderXPPerUnit(level) {
  return ORDER_HOURS_PER_UNIT * hiringPace(level);
}

/** Hiring XP of a commission that asks `hours` of work, at `level`. */
export function commissionXP(hours, level) {
  const h = Number(hours);
  return h > 0 ? (h / 8) * COMMISSION_HOURS_PER_8H * hiringPace(level) : 0;
}

/** Reserve capacity steps, [Hiring level, hours]; the Tips popup draws them as a table (build .112). */
export const RESERVE_STEPS = [[95, 720], [65, 168], [35, 72], [5, 24]];

/** Milestones the current cap can ever show (99 without Throne of the Herald). */
export function visibleMilestones(maxLevelCap) {
  return MILESTONES.filter((m) => m.level <= maxLevelCap);
}

/** 'reached' | 'next' (reachable, not yet) | 'capped' (above the current level cap). */
export function milestoneState(milestoneLevel, { level, levelCap }) {
  if (level >= milestoneLevel) return 'reached';
  if (milestoneLevel > levelCap) return 'capped';
  return 'next';
}

/** Payroll Reserve capacity in hours of the whole crew's wages; 0 while locked. */
export function reserveCapacityHours(level) {
  for (const [min, hours] of RESERVE_STEPS) if (level >= min) return hours;
  return 0;
}

/** A reserve capacity reads in days from a week on ("7 days", "30 days"), in hours under it ("24 h", "72 h"). */
export const CAPACITY_DAYS_FROM = 168;

/**
 * One way to write a reserve capacity wherever it is printed (the help popup, the Tips table), so they all agree
 * with the milestone names (build .136). `t(key, vars)` is the language template; the hours and days keys carry
 * the unit. A step the guild tree makes larger can fall on a half day or hour (252 h, 10.5 days): one decimal then,
 * written by `fmt(value, decimals)` (the game's locale formatter in the mod).
 */
export function capacityText(hours, t, fmt = (v, d) => v.toFixed(d)) {
  const one = (v) => { const r = Math.round(v * 10) / 10; return Number.isInteger(r) ? `${r}` : fmt(r, 1); };
  return hours >= CAPACITY_DAYS_FROM
    ? t('MOD_WF_CAPACITY_DAYS', { days: one(hours / 24) })
    : t('MOD_WF_CAPACITY_HOURS', { hours: one(hours) });
}

export function promotionsUnlocked(level) {
  return level >= PROMOTION_LEVEL;
}

export function apologyUnlocked(level) {
  return level >= APOLOGY_LEVEL;
}

export function autoRestartUnlocked(level) {
  return level >= AUTO_RESTART_LEVEL;
}

/** A Folk on its own stock refills it from your bank below the hours you pick (build .202). */
export function autoRestockUnlocked(level) {
  return level >= AUTO_RESTOCK_LEVEL;
}

/** Overtime wage multiplier: ×2 until level 85, ×1.5 after. */
export function overtimeWageFactor(level) {
  return level >= OVERTIME_LEVEL ? 1.5 : 2;
}

/** Free Shift Slots granted by level (still counted against the licence cap). */
export function freeShiftSlots(level) {
  if (level >= 117) return 3;
  if (level >= 110) return 2;
  if (level >= 99) return 1;
  return 0;
}

/** Extra wage discount in percent from levels. */
export function levelWageDiscount(level) {
  return level >= WAGE_DISCOUNT_LEVEL ? 10 : 0;
}

export function promotionCostRate(level) {
  return level >= PROMO_COST_LEVEL ? 0.5 : 0.6;
}

/**
 * Firing costs a severance, a share of what the Folk cost you (its hire and its promotions): 10% until Hiring 45,
 * 5% from 45, nothing from 90. Firing is never free early on, so a crew is planned, not churned.
 */
export function firingSeveranceRate(level) {
  if (level >= SEVERANCE_NONE_LEVEL) return 0;
  return level >= SEVERANCE_HALF_LEVEL ? 0.05 : 0.1;
}

/** The severance in GP for a Folk that cost `cost`, rounded up like the promotion fee. */
export function firingSeverance(cost, level) {
  return Math.ceil(Math.max(0, Number(cost) || 0) * firingSeveranceRate(level));
}

/** Share of the player's Summoning mark chance a Folk action rolls with: none until Hiring 50, half from it. */
export function folkMarkShare(level) {
  return level >= MARKS_LEVEL ? 0.5 : 0;
}

/** Cap on the Foreman crew bonus (skill XP, percent): 15 until Hiring 99, 20 from it. */
export function crewBonusMax(level) {
  return level >= CREW_CAP_LEVEL ? 20 : 15;
}

/**
 * Hiring XP for one Folk action: the tier's hourly rate for the action's time, at the rate setting (percent), times
 * the curve's factor at Hiring `level` (left out: the tier rate alone, as abyssal Hiring XP counts it).
 */
export function hiringXPForWork(tier, intervalMs, ratePercent = DEFAULT_XP_RATE, level = undefined) {
  const perHour = HIRING_XP_PER_HOUR[tier];
  const rate = Number(ratePercent);
  if (perHour === undefined || !(intervalMs > 0) || !Number.isFinite(rate) || rate <= 0) return 0;
  const factor = level === undefined ? 1 : workXPFactor(level);
  return perHour * (intervalMs / 3600000) * rate / 100 * factor;
}

/** Abyssal Hiring XP for one Folk action on an Abyssal-realm action, at the same rate setting. */
export function hiringAbyssalXPForWork(tier, intervalMs, ratePercent = DEFAULT_XP_RATE) {
  return hiringXPForWork(tier, intervalMs, ratePercent) * ABYSSAL_XP_FACTOR;
}

/**
 * XP toast bookkeeping. The engine shows "+N Hiring XP" only for whole XP and silently
 * drops anything under 1, and a 5% share of a tree is 0.5 XP. Each grant's whole part is
 * toasted by the engine; its fraction goes into `carry`, and every time the carry reaches
 * 1 the mod toasts that whole amount itself. Returns { extra, carry }.
 */
export function xpToastSplit(xp, carry = 0) {
  if (!(xp > 0)) return { extra: 0, carry };
  const fraction = xp - Math.floor(xp);
  const total = carry + fraction;
  const extra = Math.floor(total);
  return { extra, carry: total - extra };
}

/** Reserve capacity in currency and the room left for a deposit. */
export function reserveRoom({ hours, perHour, reserve }) {
  if (!(hours > 0) || !(perHour > 0)) return { capacity: 0, room: 0 };
  const capacity = Math.floor(hours * perHour);
  return { capacity, room: Math.max(0, capacity - Math.floor(reserve)) };
}

/**
 * Data modifications that put Hiring into the expansions' Ancient Relics level-cap tables the
 * way the game's own non-combat skills are: among the dungeons' random picks, and in the fixed
 * raises to 100 (Impending Darkness) and 120 (Throne of the Herald), with Woodcutting's values.
 */
export function capIncreaseModifications({ hasAoD = false, hasTotH = false, hasItA = false } = {}, skillID = 'worker_folks:Hiring') {
  const list = [];
  if (hasAoD) {
    list.push({ id: 'melvorAoD:Pre99Dungeons', randomIncreases: { add: [{ skillID, increase: 15, maximum: 99 }] } });
    list.push({ id: 'melvorAoD:ImpendingDarknessSet100', setIncreases: { add: [{ skillID, value: 100 }] } });
  }
  if (hasTotH) {
    list.push({ id: 'melvorTotH:Post99Dungeons', randomIncreases: { add: [{ skillID, increase: 8, maximum: 120 }] } });
    list.push({ id: 'melvorTotH:ThroneOfTheHeraldSet120', setIncreases: { add: [{ skillID, value: 120 }] } });
  }
  // Abyssal levels: among the Abyss depths' random picks as the base skills are, and to 60 with the final depth.
  if (hasItA) {
    list.push({ id: 'melvorItA:TheAbyss', randomIncreases: { add: [{ skillID, increase: 15, maximum: 60 }] } });
    list.push({ id: 'melvorItA:FinalDepthSetAbyssal60', setIncreases: { add: [{ skillID, value: 60 }] } });
  }
  return list.length === 0 ? undefined : { skillLevelCapIncreases: list };
}
