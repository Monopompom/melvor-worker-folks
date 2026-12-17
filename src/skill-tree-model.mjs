// A mod skill tree's own rules (Into the Abyss), the ones the game's trees lack: one keystone of several at a time, a
// paid re-plan (every node back, every point back) whose price doubles with each use, and what a backup's copy of the
// bought nodes may put back. Pure, no game globals, and no mod's names: each mod passes its keystones and price, so the
// same file serves every mod that has a tree.

/** Each re-plan multiplies the price by this, for good. */
export const REPLAN_GROWTH = 2;
/** Past this many re-plans the price stops growing (it is far beyond any bank by then). */
export const REPLAN_STEPS_MAX = 30;

const list = (ids) => (Array.isArray(ids) ? ids : []);

export function isKeystone(nodeId, keystones) {
  return list(keystones).includes(nodeId);
}

/** Whether `nodeId` may be bought next to the bought ones: a keystone only while no other keystone is bought. */
export function keystoneFree(boughtIds, nodeId, keystones) {
  if (!isKeystone(nodeId, keystones)) return true;
  const bought = list(boughtIds);
  return !list(keystones).some((k) => k !== nodeId && bought.includes(k));
}

/** The keystone bought, or null. */
export function keystoneOf(boughtIds, keystones) {
  const bought = list(boughtIds);
  return list(keystones).find((k) => bought.includes(k)) ?? null;
}

/** What the next re-plan costs after `replans` of them: base, then ×2 each time (500K, 1M, 2M… for a 500K base). */
export function replanPrice(replans, base) {
  const n = Math.min(REPLAN_STEPS_MAX, Math.max(0, Math.floor(Number(replans) || 0)));
  const b = Math.max(0, Math.floor(Number(base) || 0));
  return b * REPLAN_GROWTH ** n;
}

/**
 * Which of a backup's bought nodes to buy again, and the points left: `saved` the node ids in the order kept, `nodes`
 * the tree's nodes as { id, points, parents } (parents as full ids), `level` the abyssal level (points = level - 1),
 * `keystones` the tree's keystone ids. A node goes back only when the tree has it, its parents are back, no other
 * keystone is, and the points reach; the rest stay unbought. Returns { buy: [ids], points }.
 */
export function restorePlan(saved, nodes, level, keystones) {
  const byId = new Map(list(nodes).map((n) => [n.id, n]));
  const budget = Math.max(0, Math.floor(Number(level) || 0) - 1);
  const wanted = new Set(list(saved).filter((id) => byId.has(id)));
  const buy = [];
  let spent = 0;
  // Parents first: keep going while a pass still adds a node.
  let added = true;
  while (added) {
    added = false;
    for (const id of wanted) {
      if (buy.includes(id)) continue;
      const n = byId.get(id);
      if (!list(n.parents).every((p) => buy.includes(p))) continue;
      if (!keystoneFree(buy, id, keystones)) continue;
      const cost = Math.max(0, Number(n.points) || 0);
      if (spent + cost > budget) continue;
      buy.push(id);
      spent += cost;
      added = true;
    }
  }
  return { buy, points: budget - spent };
}

/**
 * Checks a tree's data for the mistakes the game reports badly or not at all (a bare parent id drops the whole mod):
 * returns a list of problems, empty when it is sound. `ns` the mod's namespace, `modifierIds` the modifiers its data
 * declares (local ids), `keystones` the full keystone ids.
 */
export function checkTreeData(tree, { ns, modifierIds = [], keystones = [] } = {}) {
  const problems = [];
  const nodes = list(tree?.nodes);
  const ids = new Set(nodes.map((n) => `${ns}:${n.id}`));
  if (ids.size !== nodes.length) problems.push('duplicate node id');
  for (const n of nodes) {
    if (!(Number.isInteger(n.costs?.points) && n.costs.points > 0)) problems.push(`${n.id}: points`);
    for (const p of list(n.parents)) if (!ids.has(p)) problems.push(`${n.id}: parent ${p}`);
    for (const m of Object.keys(n.modifiers ?? {})) {
      if (!m.startsWith(`${ns}:`) || !modifierIds.includes(m.slice(ns.length + 1))) problems.push(`${n.id}: modifier ${m}`);
    }
  }
  for (const k of list(keystones)) if (!ids.has(k)) problems.push(`keystone ${k} missing`);
  return problems;
}
