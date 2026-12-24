// The Production planner: from a good and an amount an hour down to raw goods. Each step is an action of a skill at the
// pace of the Folk that holds the skill, so its load is the share of that Folk's time it takes. Pure: no game globals.

export const UNLOCK_LEVEL = 48;
/** Hours of use written as an amount to keep: for goods on the way, and for the good itself. */
export const WAY_HOURS = 4;
export const GOAL_HOURS = 24;
/** The least kept of a good on the way, in minutes of the work it goes into: twice what a line waits for to start. */
export const WAY_MINUTES = 20;
const DEPTH_MAX = 24;
/** Two skills may name an action alike (an Abyssal log is felled and burnt under one id). */
const ownKey = (s) => `${s.skillId}|${s.key}`;

/**
 * `recipeOf(itemId)`: null for what no skill here makes, else { key, skillId, per, inputs: [{ id, perHour }] }, `per` the
 * items made and `perHour` the inputs used in an hour of nothing else. `fromBank`: items taken from your bank instead;
 * `parallelOf(skillId)`: how many actions the skill runs at once.
 * Returns { steps: [{ key, id, skillId, perHour, load, depth, per, uses: [{ id, perHour }] }] (raw goods first), bank: [{ id, perHour }], loads:
 * { skillId: load }, most }: `most` the amount an hour the busiest Folk can keep up with.
 */
export function plan(goal, perHour, recipeOf, fromBank = new Set(), parallelOf = () => 1) {
  const steps = new Map();
  const bank = new Map();
  const visit = (id, rate, depth, path) => {
    const recipe = depth > 0 && fromBank.has(id) ? null : recipeOf(id);
    const own = recipe === null || recipe === undefined ? '' : ownKey(recipe);
    if (recipe === null || recipe === undefined || !(recipe.per > 0) || path.includes(own) || depth > DEPTH_MAX) {
      bank.set(id, (bank.get(id) ?? 0) + rate);
      return;
    }
    const s = steps.get(own) ?? { key: recipe.key, id, skillId: recipe.skillId, perHour: 0, load: 0, depth, per: recipe.per, uses: recipe.inputs };
    s.perHour += rate;
    s.load += rate / recipe.per;
    s.depth = Math.max(s.depth, depth);
    steps.set(own, s);
    recipe.inputs.forEach((i) => { if (i.perHour > 0) visit(i.id, (rate * i.perHour) / recipe.per, depth + 1, [...path, own]); });
  };
  visit(goal, perHour, 0, []);
  const loads = {};
  // Several at once (trees): the skill is busy for its longest step, or for their sum shared out.
  const longest = {};
  steps.forEach((s) => {
    loads[s.skillId] = (loads[s.skillId] ?? 0) + s.load;
    longest[s.skillId] = Math.max(longest[s.skillId] ?? 0, s.load);
  });
  Object.keys(loads).forEach((id) => { loads[id] = Math.max(longest[id], loads[id] / Math.max(1, parallelOf(id))); });
  const top = Math.max(0, ...Object.values(loads));
  return {
    steps: [...steps.values()].sort((a, b) => b.depth - a.depth),
    bank: [...bank].map(([id, rate]) => ({ id, perHour: rate })).sort((a, b) => b.perHour - a.perHour),
    loads,
    most: top > 0 ? perHour / top : 0,
  };
}

/** Rounded up to two figures: 1,234 → 1,300. */
export function round2(n) {
  if (!(n > 1)) return 1;
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return Math.ceil(n / unit - 1e-9) * unit;
}

/**
 * The amounts to keep in stock, a line a step, raw goods first: [{ key, skillId, qty }]. A good on the way holds some
 * hours of its use, and never less than WAY_MINUTES of the work it goes into (or that line's whole amount, if less): a
 * slow plan would else keep so little that every line starts for a handful of actions. `max`: the most a line holds.
 */
export function amounts(steps, max = Infinity) {
  const qty = new Map();
  [...steps].sort((a, b) => a.depth - b.depth).forEach((s) => {
    const least = steps.reduce((most, c) => {
      const use = c.uses?.find((u) => u.id === s.id);
      if (use === undefined || !qty.has(ownKey(c))) return most;
      return Math.max(most, Math.min((use.perHour * WAY_MINUTES) / 60, (use.perHour / c.per) * qty.get(ownKey(c))));
    }, 0);
    qty.set(ownKey(s), Math.min(max, round2(Math.max(least, s.perHour * (s.depth === 0 ? GOAL_HOURS : WAY_HOURS)))));
  });
  return steps.map((s) => ({ key: s.key, skillId: s.skillId, qty: qty.get(ownKey(s)) }));
}

/**
 * The amounts put into the lists Folks have: `holderOf(skillId)` → { folkId, lines, max } or undefined. A good already
 * kept takes the bigger of the two amounts. { writes: [{ folkId, lines, added }], left: [{ key, skillId, why }] }, why
 * 'folk' (nobody on the skill) or 'full'.
 */
export function merge(wanted, holderOf) {
  const lists = new Map();
  const left = [];
  wanted.forEach(({ key, skillId, qty }) => {
    const h = holderOf(skillId);
    if (h === undefined) { left.push({ key, skillId, why: 'folk' }); return; }
    const w = lists.get(h.folkId) ?? { folkId: h.folkId, skillId, lines: h.lines.map((l) => ({ ...l })), added: [] };
    const had = w.lines.find((l) => l.id === key);
    if (had === undefined && w.lines.length >= h.max) { left.push({ key, skillId, why: 'full' }); return; }
    if (had === undefined) w.lines.push({ id: key, qty });
    else had.qty = Math.max(had.qty, qty);
    w.added.push({ id: key, qty: had?.qty ?? qty });
    lists.set(h.folkId, w);
  });
  return { writes: [...lists.values()], left };
}
