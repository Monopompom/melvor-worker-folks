// Work Orders: the board's rules (the user, 28 Oct 2026). A board on the Hiring page asks for items that only Folks'
// work fills: 2 Small orders at Hiring 8, 3 with Medium ones at 30, a reroll at 50, 4 with Large ones at 70. Each
// order asks for about 2 / 6 / 16 hours of one Folk's work on a recipe you have unlocked, and pays a GP share of the
// wages its own work cost (rolled per order, ×0.5 to ×3), Hiring XP, and items: Medium a Hiring mastery token, Large
// one pick from a pool (tokens, a diploma, junk or gems). Every 24 h of game time the board refreshes: delivered and
// untouched orders go, an order in progress gets one more day. A delivered order's place stays empty until then.
// Abyssal orders (16 Dec 2026): Abyssal-realm recipes join the board beside Melvor ones; such an order pays its share of
// the wages in the currency they were paid in (AP with Abyssal Realm wages in AP), abyssal Hiring XP, and abyssal gems.
// Past Hiring 99 (Throne of the Herald, 18 Dec 2026): a fifth order at 103, Guild orders at 114 (a day of one Folk's
// work, two mastery tokens and a doubled extra). Hiring XP is paid in hours of the Hiring pace (src/milestones.mjs),
// so every level takes about as long as the curve says; abyssal Hiring XP stays a share of the abyssal level.
// Pure: no game globals (tests/work-orders-model.test.mjs).

export const BOARD_LEVEL = 8;
export const MEDIUM_LEVEL = 30;
export const REROLL_LEVEL = 50;
export const LARGE_LEVEL = 70;
export const FIFTH_LEVEL = 103;
export const GUILD_LEVEL = 114;
export const REROLL_COST = 1000000;
export const TICKS_PER_HOUR = 72000; // 50 ms ticks
export const REFRESH_TICKS = 24 * TICKS_PER_HOUR;
/** Refreshes an order in progress survives before it goes undelivered. */
export const AGE_LIMIT = 1;

export const SIZES = ['Small', 'Medium', 'Large', 'Guild'];
/**
 * Hours of one Folk's work at the recipe's base pace; Hiring XP in units of the pace (`xpUnits`) and, for abyssal
 * Hiring XP, in abyssal levels' worth at delivery (`xpLevels`); roll weight; mastery tokens; the extra's multiplier.
 */
export const SIZE = {
  Small: { hours: 2, xpUnits: 1, xpLevels: 0.1, weight: 6, tokens: 0, extra: 0 },
  Medium: { hours: 6, xpUnits: 2, xpLevels: 0.2, weight: 3, tokens: 1, extra: 0 },
  Large: { hours: 16, xpUnits: 4, xpLevels: 0.4, weight: 1, tokens: 0, extra: 1 },
  Guild: { hours: 24, xpUnits: 8, xpLevels: 0.8, weight: 1, tokens: 2, extra: 2 },
};
/** The order's GP share of its wages: ×0.5 to ×3 in quarter steps, rolled when it appears. */
export const GP_RATE = { min: 0.5, max: 3, step: 0.25 };
/** Per skill, the newest recipes you have unlocked are the candidates (no Normal Logs at Woodcutting 99). */
export const RECENT_RECIPES = 5;
/** What a Large order adds, one pick (the user: tokens up to 2, a diploma, junk or valuables). */
export const LARGE_EXTRAS = [
  { kind: 'tokens', weight: 3 },
  { kind: 'diploma', weight: 2 },
  { kind: 'junk', weight: 3 },
  { kind: 'gems', weight: 2 },
];
export const JUNK_QTY = { min: 20, max: 100 };
export const GEMS_QTY = { min: 5, max: 15 };
export const TOKENS_QTY = { min: 1, max: 2 };
/** Most orders a board keeps (the largest slot count). */
export const MAX_ORDERS = 5;
/** The Hiring level each board slot opens at, in order. */
export const SLOT_LEVELS = [BOARD_LEVEL, BOARD_LEVEL, MEDIUM_LEVEL, LARGE_LEVEL, FIFTH_LEVEL];

const between = (rng, { min, max }) => min + Math.floor(rng() * (max - min + 1));
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isCount = (n) => Number.isInteger(n) && n >= 0;

export function slotsFor(level) {
  if (level < BOARD_LEVEL) return 0;
  if (level < MEDIUM_LEVEL) return 2;
  if (level < LARGE_LEVEL) return 3;
  if (level < FIFTH_LEVEL) return 4;
  return 5;
}

export function sizesFor(level) {
  if (level < BOARD_LEVEL) return [];
  return SIZES.filter((s) => s === 'Small' || (s === 'Medium' && level >= MEDIUM_LEVEL) || (s === 'Large' && level >= LARGE_LEVEL)
    || (s === 'Guild' && level >= GUILD_LEVEL));
}

export function rerollUnlocked(level) {
  return level >= REROLL_LEVEL;
}

/** One entry of `list` by its weight; undefined for an empty list. */
export function pickWeighted(list, weightOf, rng = Math.random) {
  const total = list.reduce((s, x) => s + Math.max(0, weightOf(x)), 0);
  if (!(total > 0)) return undefined;
  let r = rng() * total;
  for (const x of list) {
    r -= Math.max(0, weightOf(x));
    if (r < 0) return x;
  }
  return list[list.length - 1];
}

export function rollGpRate(rng = Math.random) {
  const steps = Math.round((GP_RATE.max - GP_RATE.min) / GP_RATE.step);
  return GP_RATE.min + Math.min(steps, Math.floor(rng() * (steps + 1))) * GP_RATE.step;
}

/** A quantity a person would ask for: two significant digits (1,234 → 1,200; 87 stays), at least 1. */
export function niceQuantity(raw) {
  const n = Math.max(1, Number(raw) || 1);
  if (n < 100) return Math.round(n);
  const unit = 10 ** (Math.floor(Math.log10(n)) - 1);
  return Math.round(n / unit) * unit;
}

/**
 * How many items `hours` of work makes. With `unitMs` (build .248): the whole chain per item, gathering and every step
 * included. Without it: the Folk's own actions at `intervalMs`, `perAction` items each (an order from before).
 */
export function quantityFor({ hours, intervalMs, perAction = 1, unitMs }) {
  if (Number.isFinite(unitMs) && unitMs > 0) return niceQuantity((hours * 3600000) / unitMs);
  const actions = (hours * 3600000) / Math.max(1, intervalMs);
  return niceQuantity(actions * Math.max(1, perAction));
}

/**
 * An order posted before materials counted shrinks to `qty` (build .248): never larger than it was, never below what
 * came. Returns true when what came is now the whole amount: the order is delivered and must be paid.
 */
export function shrink(order, qty) {
  if (order.state !== 'open' || !(qty >= 1)) return false;
  const next = Math.max(order.delivered, Math.min(order.qty, Math.floor(qty)));
  if (next >= order.qty) return false;
  order.qty = Math.max(1, next);
  if (order.delivered < order.qty) return false;
  order.state = 'done';
  return true;
}

/**
 * The candidates a board picks from: per skill and realm, the RECENT_RECIPES highest-level ones. A candidate is
 * `{ skillId, itemId, itemIds, level, intervalMs, perAction, abyssal }`; `itemIds` are every item that fills it (a
 * potion's four tiers, a cooked food and its perfect one); an `abyssal` one's `level` is its abyssal level.
 */
export function candidatePool(candidates) {
  const bySkill = new Map();
  for (const c of candidates) {
    if (c === null || typeof c !== 'object' || typeof c.skillId !== 'string' || typeof c.itemId !== 'string') continue;
    if (!(c.intervalMs > 0)) continue;
    const key = `${c.skillId}${c.abyssal === true ? ' abyssal' : ''}`;
    if (!bySkill.has(key)) bySkill.set(key, []);
    bySkill.get(key).push(c);
  }
  const out = [];
  bySkill.forEach((list) => out.push(...[...list].sort((a, b) => (b.level ?? 0) - (a.level ?? 0)).slice(0, RECENT_RECIPES)));
  return out;
}

/** A Large order's extra, rolled when the order appears so its card can show it; `times` 2 for a Guild order. */
export function rollExtra({ rng = Math.random, diplomaId = null, junkIds = [], times = 1 } = {}) {
  const kinds = LARGE_EXTRAS.filter((e) => (e.kind !== 'diploma' || typeof diplomaId === 'string') && (e.kind !== 'junk' || junkIds.length > 0));
  const pick = pickWeighted(kinds, (e) => e.weight, rng);
  const k = Math.max(1, Math.floor(times));
  switch (pick?.kind) {
    case 'diploma': return { kind: 'item', itemId: diplomaId, qty: k };
    case 'junk': return { kind: 'item', itemId: junkIds[Math.min(junkIds.length - 1, Math.floor(rng() * junkIds.length))], qty: between(rng, JUNK_QTY) * k };
    case 'gems': return { kind: 'gems', qty: between(rng, GEMS_QTY) * k };
    default: return { kind: 'tokens', qty: between(rng, TOKENS_QTY) * k };
  }
}

/**
 * A new order for a board at `level`, or null when nothing can be asked for. An item already on the board is never
 * asked twice; a skill not on the board yet goes first, so a board spreads over the crew.
 */
export function rollOrder({ candidates, level, rng = Math.random, makeId, onBoard = [], diplomaId = null, junkIds = [] }) {
  const sizes = sizesFor(level);
  if (sizes.length === 0) return null;
  const taken = new Set(onBoard.flatMap((o) => o.itemIds ?? [o.itemId]));
  const busySkills = new Set(onBoard.map((o) => o.skillId));
  const pool = candidatePool(candidates).filter((c) => !(c.itemIds ?? [c.itemId]).some((id) => taken.has(id)));
  if (pool.length === 0) return null;
  const fresh = pool.filter((c) => !busySkills.has(c.skillId));
  const from = fresh.length > 0 ? fresh : pool;
  const skills = [...new Set(from.map((c) => c.skillId))];
  const skillId = skills[Math.min(skills.length - 1, Math.floor(rng() * skills.length))];
  const inSkill = from.filter((c) => c.skillId === skillId);
  const c = inSkill[Math.min(inSkill.length - 1, Math.floor(rng() * inSkill.length))];
  const size = pickWeighted(sizes, (s) => SIZE[s].weight, rng);
  return {
    id: makeId(),
    skillId,
    itemId: c.itemId,
    itemIds: [...new Set([c.itemId, ...(c.itemIds ?? [])])],
    qty: quantityFor({ hours: SIZE[size].hours, intervalMs: c.intervalMs, perAction: c.perAction, unitMs: c.unitMs }),
    delivered: 0,
    size,
    gpRate: rollGpRate(rng),
    wages: 0,
    apWages: 0,
    abyssal: c.abyssal === true,
    state: 'open',
    aged: 0,
    extra: SIZE[size].extra > 0 ? rollExtra({ rng, diplomaId, junkIds, times: SIZE[size].extra }) : null,
    paid: null,
  };
}

export function createBoard() {
  return { orders: [], ticks: 0 };
}

const normalizeExtra = (raw) => {
  if (!isObject(raw)) return null;
  if (raw.kind === 'tokens' || raw.kind === 'gems') return isCount(raw.qty) && raw.qty > 0 ? { kind: raw.kind, qty: raw.qty } : null;
  if (raw.kind === 'item' && typeof raw.itemId === 'string' && isCount(raw.qty) && raw.qty > 0) return { kind: 'item', itemId: raw.itemId, qty: raw.qty };
  return null;
};

/** What a delivered order paid out, kept so its card shows that and not today's XP. */
const normalizePaid = (raw) => (isObject(raw) && Number.isFinite(raw.gp) && Number.isFinite(raw.xp)
  ? { gp: Math.max(0, raw.gp), ap: Number.isFinite(raw.ap) ? Math.max(0, raw.ap) : 0, xp: Math.max(0, raw.xp) }
  : null);

export function normalizeOrder(raw) {
  if (!isObject(raw)) return null;
  const { id, skillId, itemId, qty, size } = raw;
  if (typeof id !== 'string' || id === '' || typeof skillId !== 'string' || typeof itemId !== 'string') return null;
  if (!Number.isInteger(qty) || qty < 1 || !SIZES.includes(size)) return null;
  const itemIds = Array.isArray(raw.itemIds) ? raw.itemIds.filter((x) => typeof x === 'string') : [];
  if (!itemIds.includes(itemId)) itemIds.unshift(itemId);
  const delivered = isCount(raw.delivered) ? Math.min(raw.delivered, qty) : 0;
  const gpRate = Number(raw.gpRate);
  return {
    id,
    skillId,
    itemId,
    itemIds,
    qty,
    delivered,
    size,
    gpRate: Number.isFinite(gpRate) ? Math.min(GP_RATE.max, Math.max(GP_RATE.min, gpRate)) : GP_RATE.min,
    wages: Number.isFinite(raw.wages) && raw.wages > 0 ? raw.wages : 0,
    apWages: Number.isFinite(raw.apWages) && raw.apWages > 0 ? raw.apWages : 0,
    abyssal: raw.abyssal === true,
    state: raw.state === 'done' || delivered >= qty ? 'done' : 'open',
    aged: isCount(raw.aged) ? raw.aged : 0,
    extra: SIZE[size].extra > 0 ? normalizeExtra(raw.extra) : null,
    paid: normalizePaid(raw.paid),
  };
}

/** A board from the save: anything unreadable is a fresh board; bad orders are dropped, ids kept unique. */
export function normalizeBoard(raw) {
  if (!isObject(raw)) return createBoard();
  const seen = new Set();
  const orders = [];
  for (const o of Array.isArray(raw.orders) ? raw.orders : []) {
    const order = normalizeOrder(o);
    if (order === null || seen.has(order.id) || orders.length >= MAX_ORDERS) continue;
    seen.add(order.id);
    orders.push(order);
  }
  return { orders, ticks: isCount(raw.ticks) ? Math.min(raw.ticks, REFRESH_TICKS) : 0 };
}

/** Fills the board up to its slot count for `level`. Returns the orders added. `avoid`: orders not to repeat. */
export function fill(board, opts, avoid = []) {
  const added = [];
  while (board.orders.length < slotsFor(opts.level)) {
    const order = rollOrder({ ...opts, onBoard: [...board.orders, ...avoid] });
    if (order === null) break;
    board.orders.push(order);
    added.push(order);
  }
  return added;
}

/**
 * The daily refresh: delivered and untouched orders go, an order in progress stays for one more day (then it goes
 * too, undelivered), the clock restarts and the board fills again. Returns { expired, kept, added }.
 */
export function refresh(board, opts) {
  const kept = [];
  const expired = [];
  for (const o of board.orders) {
    if (o.state === 'open' && o.delivered > 0) {
      if (o.aged < AGE_LIMIT) { o.aged += 1; kept.push(o); } else expired.push(o);
    }
  }
  board.orders = [...kept];
  board.ticks = 0;
  return { expired, kept, added: fill(board, opts) };
}

/** Moves the board's clock; true when the refresh is due. */
export function advance(board, ticks = 1) {
  board.ticks = Math.min(REFRESH_TICKS, board.ticks + ticks);
  return board.ticks >= REFRESH_TICKS;
}

export function ticksLeft(board) {
  return Math.max(0, REFRESH_TICKS - board.ticks);
}

/** The open order `itemId` fills, if any. */
export function orderFor(board, itemId) {
  return board.orders.find((o) => o.state === 'open' && o.itemIds.includes(itemId));
}

/** Counts `qty` toward an open order. Returns { added, done }. */
export function deliver(order, qty) {
  if (order.state !== 'open' || !(qty > 0)) return { added: 0, done: false };
  const added = Math.min(Math.floor(qty), order.qty - order.delivered);
  order.delivered += added;
  if (order.delivered >= order.qty) order.state = 'done';
  return { added, done: order.state === 'done' };
}

/**
 * What a delivered order pays. Hiring XP: `xpUnit` (the pace's XP for one unit at the level at delivery) times the
 * size's units; an order that pays abyssal Hiring XP (`abyssalXP`) pays the size's share of `xpToNext`, the abyssal
 * level's XP to the next. With wages off (No sweat) there are no wages, so no GP (the user, 28 Oct 2026). `ap`: the
 * same share of wages paid in Abyssal Pieces.
 */
export function rewardFor(order, { xpUnit = 0, xpToNext = 0, abyssalXP = false, wagesOn = true, bonus = 0 }) {
  const extra = order.extra ?? null;
  // The guild tree's reward node: GP, AP and Hiring XP, never the tokens, items or gems.
  // As a whole percent, so ×1.15 of 400 is 460, not 459.99….
  const pct = 100 + Math.max(0, Number(bonus) || 0);
  return {
    gp: wagesOn ? Math.floor((order.wages * order.gpRate * pct) / 100) : 0,
    ap: wagesOn ? Math.floor(((order.apWages ?? 0) * order.gpRate * pct) / 100) : 0,
    abyssal: order.abyssal === true,
    xp: Math.max(1, Math.ceil(((abyssalXP ? SIZE[order.size].xpLevels * Math.max(0, xpToNext) : SIZE[order.size].xpUnits * Math.max(0, xpUnit)) * pct) / 100)),
    tokens: SIZE[order.size].tokens + (extra?.kind === 'tokens' ? extra.qty : 0),
    items: extra?.kind === 'item' ? [{ itemId: extra.itemId, qty: extra.qty }] : [],
    gems: extra?.kind === 'gems' ? extra.qty : 0,
  };
}

/** Untouched open orders replaced by new ones (the reroll). Returns the number replaced. */
export function reroll(board, opts) {
  const keep = board.orders.filter((o) => o.state !== 'open' || o.delivered > 0);
  const gone = board.orders.filter((o) => !keep.includes(o));
  if (gone.length === 0) return 0;
  board.orders = keep;
  // Not the same items again: the replaced ones count as taken for this roll (they come back when nothing else can).
  const replaced = fill(board, opts, gone);
  if (board.orders.length < slotsFor(opts.level)) fill(board, opts);
  return replaced.length;
}

/** Whether a reroll would change anything: an open order nobody has started. */
export function canReroll(board) {
  return board.orders.some((o) => o.state === 'open' && o.delivered === 0);
}

/**
 * Whether nobody on an open order's skill is a warning: only once goods went in, or on its last day. On a fresh board
 * most orders have nobody, and amber on all of them flagged none (the user, 24 Dec 2026).
 */
export const missesFolk = (order) => order.delivered > 0 || order.aged > 0;
