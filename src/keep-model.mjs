// Keep in stock: a Folk keeps amounts of several goods in stock and works whatever is short. A line is { id, qty }: an
// action of its skill (a rock, a tree, a fish, a recipe) and the amount of its item to keep. The list's order is the
// priority. A line is short while its stock is under the restart mark (a share of the amount), and once started it goes
// on until the amount is reached, so a batch has a length and the Folk doesn't change over after every action. Going to
// another line costs a changeover: paid time in which nothing is made. Pure: no game globals.

/** Hiring level keep lines open at. */
export const UNLOCK_LEVEL = 18;
/** Keep lines a Folk holds, by tier; a workshop adds up to two. */
export const LINES_BY_TIER = Object.freeze({ Newbie: 2, Junior: 2, Middle: 3, Senior: 4, Expert: 5 });
/** The most lines a list can ever hold: src/folk.mjs KEEP_LINES_MAX, which reads a list from the save. */
export const LINES_MAX = 7;
/** The minutes a changeover takes, by tier. */
export const CHANGE_MINUTES = Object.freeze({ Newbie: 10, Junior: 8, Middle: 6, Senior: 4, Expert: 3 });
/** The restart marks offered, in percent of a line's amount, and the usual one. */
export const MARKS = Object.freeze([25, 50, 75]);
export const DEFAULT_MARK = 50;
/** A line is started only with inputs for this much work (or for what it still lacks, when that is less). */
export const BATCH_MS = 10 * 60 * 1000;
/** The biggest amount a line takes. */
export const QTY_MAX = 1e9;
/**
 * The amount field's starting value by what the action makes and your Hiring level (from 1, 40, 60, 80): a few hours of
 * use early, a day or more late. `gather` ore, logs, fish; `ammo` runes, arrows, tablets, used by the thousand; `gear`
 * what is worn or sold one by one; `goods` the rest (bars, food, potions, coal).
 */
export const DEFAULT_QTY = Object.freeze({
  gather: Object.freeze([1000, 2500, 5000, 10_000]),
  goods: Object.freeze([500, 1000, 2500, 5000]),
  ammo: Object.freeze([1000, 5000, 10_000, 25_000]),
  gear: Object.freeze([25, 100, 250, 500]),
});
export const defaultQty = (kind, hiringLevel) => (DEFAULT_QTY[kind] ?? DEFAULT_QTY.goods)[hiringLevel >= 80 ? 3 : hiringLevel >= 60 ? 2 : hiringLevel >= 40 ? 1 : 0];

/**
 * What the amount field holds: { qty } for a whole number from 1 to QTY_MAX (a space, comma, point or apostrophe between
 * groups of three counts), else { bad }: "2.5" is no 25. */
export function qtyOf(raw) {
  const text = String(raw ?? '').normalize('NFKC').trim();
  if (!/^(?:\d+|\d{1,3}(?:([\s.,'\u2019])\d{3})(?:\1\d{3})*)$/.test(text)) return { bad: true };
  const qty = Number(text.replace(/\D/g, ''));
  return Number.isSafeInteger(qty) && qty >= 1 && qty <= QTY_MAX ? { qty } : { bad: true };
}
/** Why a Folk with keep lines stands still: everything is in stock, or a short line lacks its inputs. */
export const WAITS = Object.freeze(['full', 'inputs']);

/** What two lists ask for is the same: the lines in order, the mark, what to do when full, on or off. */
export function sameKeep(a, b) {
  if ((a ?? null) === null || (b ?? null) === null) return (a ?? null) === (b ?? null);
  return a.on === b.on && a.mark === b.mark && a.last === b.last && a.lines.length === b.lines.length
    && a.lines.every((l, i) => l.id === b.lines[i].id && l.qty === b.lines[i].qty);
}

/** The stock a line starts again under. */
export const markOf = (qty, mark) => Math.max(1, Math.ceil((qty * mark) / 100));

/** How many lines a Folk of this tier holds, with the workshop's. */
export const linesFor = (tier, extra = 0) => Math.min(LINES_MAX, (LINES_BY_TIER[tier] ?? 1) + Math.max(0, extra));

/** A changeover's length in ms: the tier's, times the workshop's factor. */
export const changeMs = (tier, factor = 1) => Math.round((CHANGE_MINUTES[tier] ?? CHANGE_MINUTES.Newbie) * 60_000 * factor);

/** A list with a line added at the end, or its amount changed when the action is in it: { lines } or { error }. */
export function addLine(lines, id, qty, max) {
  if (typeof id !== 'string' || id === '') return { error: 'action' };
  if (!(Number.isInteger(qty) && qty >= 1 && qty <= QTY_MAX)) return { error: 'qty' };
  const at = lines.findIndex((l) => l.id === id);
  if (at >= 0) return { lines: lines.map((l, i) => (i === at ? { id, qty } : { ...l })) };
  if (lines.length >= max) return { error: 'full' };
  return { lines: [...lines.map((l) => ({ ...l })), { id, qty }] };
}

export const removeLine = (lines, id) => lines.filter((l) => l.id !== id).map((l) => ({ ...l }));

/** The line one place up. */
export function moveUp(lines, id) {
  const at = lines.findIndex((l) => l.id === id);
  const out = lines.map((l) => ({ ...l }));
  if (at > 0) [out[at - 1], out[at]] = [out[at], out[at - 1]];
  return out;
}

/** The actions a line that lacks `lacks` items wants inputs for before it starts: BATCH_MS of work, or what it lacks if less. */
export function batchActions(lacks, perAction, intervalMs) {
  const byTime = intervalMs > 0 ? Math.ceil(BATCH_MS / intervalMs) : 1;
  const byLack = perAction > 0 ? Math.ceil(lacks / perAction) : byTime;
  return Math.max(1, Math.min(byTime, byLack));
}

/**
 * How much of an input a line needs before it starts: `n` actions of `perAction`, but no more than the stock that is
 * always there of a good someone keeps (`floor`, the mark it starts again under), or the two would wait for each other.
 */
export const batchNeed = (perAction, n, floor = Infinity) => Math.max(perAction, Math.min(perAction * n, floor));

/**
 * What the Folk should work now. `keep`: its lines (normalizeKeep's shape). `max`: how many of them count (its tier and
 * workshop). `limit`: how many it works at once (trees it can cut). `view(line)` answers { stock, open (the action can
 * run at all), next (inputs for one more action), batch (inputs to start on it), group (only lines of one group go
 * together), wanted (someone stands still for its good: it goes up to its amount, whatever its mark) }.
 * Returns { work: [ids], wait: null | 'full' | 'inputs', short: id | null, filled: [ids] }: `short` the first line that
 * lacks its inputs, `filled` the lines at their amount, so their first filling is over.
 */
export function pick(keep, view, { max = LINES_MAX, limit = 1 } = {}) {
  const lines = keep.lines.slice(0, max);
  const seen = lines.map((l) => ({ l, on: keep.busy && keep.at.includes(l.id), v: view(l) })).filter(({ v }) => v.open);
  const filled = seen.filter(({ l, v }) => v.stock >= l.qty).map(({ l }) => l.id);
  const needs = ({ l, on, v }) => v.stock < (on || v.wanted === true || keep.todo.includes(l.id) ? l.qty : markOf(l.qty, keep.mark));
  const work = [];
  let group;
  let short = null;
  for (const e of seen) {
    if (work.length >= Math.max(1, limit)) break;
    if (!needs(e)) continue;
    if (!(e.on ? e.v.next : e.v.batch)) {
      short ??= e.l.id;
      continue;
    }
    if (work.length > 0 && e.v.group !== group) continue;
    group = e.v.group;
    work.push(e.l.id);
  }
  if (work.length > 0) return { work, wait: null, short, filled };
  if (short !== null) return { work, wait: 'inputs', short, filled };
  const last = seen[seen.length - 1];
  // Everything is in stock: on with the last line, or wait.
  if (keep.last && last !== undefined && (last.on ? last.v.next : last.v.batch)) return { work: [last.l.id], wait: null, short: null, filled };
  return { work, wait: 'full', short: null, filled };
}

/** Whether going from the lines `at` to `work` takes a changeover: something new is worked. The first work takes none. */
export const needsChange = (at, work) => at.length > 0 && work.some((id) => !at.includes(id));
