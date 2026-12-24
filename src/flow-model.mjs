// The Production block's numbers: what the crew made and used, and how each Folk that keeps goods in stock spent its
// time, over the last hour of game time. Counted in 5-minute steps, twelve of them; the oldest drops out as a new one
// opens, so a figure follows the crew without jumping. This session only. Pure: no DOM, no game globals.

export const UNLOCK_LEVEL = 12;
export const STEP_MS = 300_000;
export const STEPS = 12;
/** Under this much time the block says it is still counting. */
export const MIN_MS = 300_000;
/** A good that lasts longer than this is no worry. */
export const SOON_MS = 24 * 3_600_000;
/** Used over made by less than this part of its use counts as even. */
const EVEN = 0.02;
const HOUR = 3_600_000;

const step = () => ({ ms: 0, made: new Map(), used: new Map(), folks: new Map() });
export const createFlow = () => ({ steps: [step()] });
const now = (flow) => flow.steps[flow.steps.length - 1];
const add = (map, id, qty) => map.set(id, (map.get(id) ?? 0) + qty);

export function addMade(flow, id, qty) { if (qty > 0) add(now(flow).made, id, qty); }
export function addUsed(flow, id, qty) { if (qty > 0) add(now(flow).used, id, qty); }

/** `ms` of a Folk's time as 'work', 'change', 'wait' (`item`: what it waits for, when it waits for an input) or 'full' (all it keeps is in stock). */
export function addTime(flow, folkId, state, ms, item = null) {
  const s = now(flow);
  const f = s.folks.get(folkId) ?? { work: 0, change: 0, wait: 0, full: 0, items: new Map() };
  f[state] += ms;
  if (state === 'wait' && item !== null) add(f.items, item, ms);
  s.folks.set(folkId, f);
}

/** Game time goes by: a full step closes and the oldest past the hour drops out. */
export function tick(flow, ms) {
  now(flow).ms += ms;
  if (now(flow).ms < STEP_MS) return;
  flow.steps.push(step());
  if (flow.steps.length > STEPS) flow.steps.shift();
}

/** A Folk that left the crew, or moved to another skill, leaves the time shares. */
export function dropFolk(flow, folkId) { flow.steps.forEach((s) => s.folks.delete(folkId)); }

/** A good none is left of, or that Folks stood waiting for while the bank held some, too little to start on. */
export const isShort = (g) => g.lastsMs === 0 || (g.waitMs > 0 && (g.have <= 0 || (g.lastsMs === null && g.made <= g.used)));

/**
 * The hour as the block shows it. `have(id)`: how much of an item your bank holds.
 * { ms, ready, goods: [{ id, made, used, have, lastsMs, waitMs }], folks: [{ id, work, change, wait, full, item }], head }.
 * `made` and `used` an hour; `lastsMs` how long the bank and what Folks hold (`held(id)`) cover what is used over what
 * is made (null: it doesn't shrink, or by less than a fiftieth of its use); goods Folks wait for come first, then what runs out soonest, then the biggest flow. A Folk's shares add up
 * to 1, `item` what it waited longest for; the one that waited most comes first, all in stock is no wait. `head`: { kind: 'wait' | 'out' | 'fine', id?, lastsMs? }.
 */
export function view(flow, have, held = () => 0) {
  const sum = step();
  flow.steps.forEach((s) => {
    sum.ms += s.ms;
    s.made.forEach((q, id) => add(sum.made, id, q));
    s.used.forEach((q, id) => add(sum.used, id, q));
    s.folks.forEach((f, id) => {
      const t = sum.folks.get(id) ?? { work: 0, change: 0, wait: 0, full: 0, items: new Map() };
      t.work += f.work;
      t.change += f.change;
      t.wait += f.wait;
      t.full += f.full;
      f.items.forEach((ms, item) => add(t.items, item, ms));
      sum.folks.set(id, t);
    });
  });
  const waits = new Map();
  sum.folks.forEach((f) => f.items.forEach((ms, item) => add(waits, item, ms)));
  const perHour = (q) => (sum.ms > 0 ? (q / sum.ms) * HOUR : 0);
  const ids = new Set([...sum.made.keys(), ...sum.used.keys(), ...waits.keys()]);
  const goods = [...ids].map((id) => {
    const made = perHour(sum.made.get(id) ?? 0);
    const used = perHour(sum.used.get(id) ?? 0);
    const stock = have(id);
    const all = stock + held(id);
    return { id, made, used, have: stock, all, lastsMs: used - made > used * EVEN ? (all / (used - made)) * HOUR : null, waitMs: waits.get(id) ?? 0 };
  });
  goods.sort((a, b) => b.waitMs - a.waitMs || (a.lastsMs ?? Infinity) - (b.lastsMs ?? Infinity) || Math.max(b.made, b.used) - Math.max(a.made, a.used));
  const folks = [...sum.folks].map(([id, f]) => {
    const all = Math.max(1, f.work + f.change + f.wait + f.full);
    const item = [...f.items].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return { id, work: f.work / all, change: f.change / all, wait: f.wait / all, full: f.full / all, item };
  });
  folks.sort((a, b) => b.wait - a.wait || a.work - b.work);
  const first = goods[0];
  const head = first !== undefined && (first.waitMs > 0 || first.lastsMs === 0) ? { kind: 'wait', id: first.id }
    : first !== undefined && first.lastsMs !== null && first.lastsMs < SOON_MS ? { kind: 'out', id: first.id, lastsMs: first.lastsMs }
      : { kind: 'fine' };
  return { ms: sum.ms, ready: sum.ms >= MIN_MS, goods, folks, head };
}
