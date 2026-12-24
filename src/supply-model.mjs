// Supply lines (joint order round 3): a Folk sends what it makes straight to another Folk whose recipe uses it. The
// link is set on the supplier's card; each supplier feeds one receiver, and a receiver has at most one supplier per
// input item. The supplier's output goes into the receiver's room (its stock side), what doesn't fit to your bank; the
// receiver takes its inputs from that stock first, then from your bank. The receiver gets up to one tier's step of
// Produce Rate: as much of it as the lines' share of the inputs it used lately. Pure: no game globals.

/** Hiring level supply lines open at. */
export const UNLOCK_LEVEL = 60;
/** Produce Rate a receiver gains when all it uses comes by its lines (one tier's step); half of it, half the step. */
export const LINK_BONUS = 20;
/** The work the share looks back over, in milliseconds: a change shows in minutes, not from one action to the next. */
export const SHARE_MS = 600_000;

/**
 * Who this supplier may feed now. `supplier`: { id, products: [itemIds] } (what its action makes). `folks`: every
 * other Folk as { id, inputs: [itemIds] (its recipe's inputs now) }. `links`: [{ supplierId, receiverId }] as set.
 * A receiver is open when one of its inputs is a product of this supplier and no other supplier feeds it that item.
 * Returns [{ id, items: [itemIds this supplier would send] }], in the crew's order.
 */
export function receivers(supplier, folks, links, productsOf = () => []) {
  const products = new Set(supplier?.products ?? []);
  if (products.size === 0) return [];
  return folks
    .filter((f) => f.id !== supplier.id)
    .map((f) => {
      // Items of its recipe another supplier already brings (that supplier's products now).
      const taken = new Set();
      links.forEach((l) => {
        if (l.receiverId !== f.id || l.supplierId === supplier.id) return;
        productsOf(l.supplierId).forEach((id) => taken.add(id));
      });
      const items = [...new Set(f.inputs ?? [])].filter((id) => products.has(id) && !taken.has(id));
      return { id: f.id, items };
    })
    .filter((r) => r.items.length > 0);
}

/**
 * The work one unit of an input is worth in the receiver's room: its share of an action, as Restock weighs it (each
 * input an even share of the action's time). `perAction`: [{ id, qty }], `intervalMs` the receiver's action time.
 * 0 for an item the recipe doesn't use.
 */
export function unitMs(perAction, intervalMs, itemId) {
  const inputs = (perAction ?? []).filter(({ qty }) => qty > 0);
  const entry = inputs.find(({ id }) => id === itemId);
  if (entry === undefined || !(intervalMs > 0)) return 0;
  return intervalMs / inputs.length / entry.qty;
}

/**
 * How much of a delivery goes into the receiver's room: as many units as its free room holds (`freeMs`), the rest to
 * your bank. { toRoom, toBank }.
 */
export function split(qty, freeMs, msPerUnit) {
  const n = Math.max(0, Math.floor(qty));
  if (n === 0) return { toRoom: 0, toBank: 0 };
  if (!(msPerUnit > 0)) return { toRoom: 0, toBank: n };
  const fits = Math.max(0, Math.floor(Math.max(0, freeMs) / msPerUnit));
  const toRoom = Math.min(n, fits);
  return { toRoom, toBank: n - toRoom };
}

/**
 * The room one input may still take: the free room, and no more in all than its even share of the room (`inputs` how
 * many the recipe has, `heldMs` what lies there of it), so a line that brings one of two never shuts the other out.
 */
export function freeFor({ freeMs, capMs, heldMs, inputs }) {
  return Math.max(0, Math.min(freeMs, capMs / Math.max(1, inputs) - heldMs));
}

/** An input taken from the stock first, the rest from your bank: { fromStock, fromBank }. */
export function draw(need, stockQty) {
  const n = Math.max(0, Math.floor(need));
  const fromStock = Math.min(n, Math.max(0, Math.floor(stockQty)));
  return { fromStock, fromBank: n - fromStock };
}

/** Whether stock and bank together cover an action's inputs: [{ id, qty }] against stock(id) and bank(id). */
export function covers(perAction, stockOf, bankOf) {
  return (perAction ?? []).every(({ id, qty }) => stockOf(id) + bankOf(id) >= qty);
}

/**
 * The share of one action's inputs that came by a line, each input an even part of it, as Restock weighs them: `used`
 * is [{ qty, line }] (what it took, and how much of that a line had brought). undefined when it took nothing.
 */
export function coverage(used) {
  const parts = (used ?? []).filter(({ qty }) => qty > 0);
  if (parts.length === 0) return undefined;
  return parts.reduce((sum, { qty, line }) => sum + Math.min(1, Math.max(0, line) / qty), 0) / parts.length;
}

/** The running share after an action of `ms` whose own share was `part`; the first action sets it. */
export function blend(share, part, ms) {
  if (part === undefined) return share;
  if (share === undefined) return part;
  return share + (part - share) * (1 - Math.exp(-Math.max(0, ms) / SHARE_MS));
}

/** The receiver's Produce Rate bonus at that share. */
export function bonus(share) {
  return Math.round(LINK_BONUS * Math.min(1, Math.max(0, share ?? 0)));
}

/** How a line's goods reach the receiver: 'carried' by a courier, anything else 'direct'. */
export function normalizeReach(answer) {
  return answer === 'carried' ? 'carried' : 'direct';
}

/**
 * Whether the receiver's stock holds one action of every input this line brings: whether a carried line has arrived. `perAction`: [{ id, qty }], `linkedIds` what the supplier makes, `stockOf(id)` the count in stock.
 */
export function holdsAction(perAction, linkedIds, stockOf) {
  const linked = new Set(linkedIds ?? []);
  const needs = (perAction ?? []).filter(({ id, qty }) => qty > 0 && linked.has(id));
  return needs.length > 0 && needs.every(({ id, qty }) => stockOf(id) >= qty);
}
