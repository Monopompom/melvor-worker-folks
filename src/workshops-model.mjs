// Workshops: one per skill that makes a known item, four levels, each built from goods your Folks make after its site
// opens, and GP. A level shortens the changeovers of the Folk working there and makes its room bigger; the second and
// the fourth let it keep one more good in stock. What each level takes is in data/workshops.json. Pure.

export const LEVELS = 4;
/** Hiring level each workshop level opens at: two past the licence that brings its goods. */
export const HIRING_LEVELS = Object.freeze([22, 42, 62, 82]);
/** A changeover's length at each workshop level, as a share of the tier's own. */
export const CHANGE_FACTORS = Object.freeze([1, 0.85, 0.7, 0.55, 0.4]);
/** Hours a level adds to the room of the Folk working there. */
export const ROOM_HOURS_PER_LEVEL = 0.5;

const clean = (level) => Math.min(LEVELS, Math.max(0, Math.floor(Number(level) || 0)));
export const changeFactor = (level) => CHANGE_FACTORS[clean(level)];
export const extraLines = (level) => (clean(level) >= 4 ? 2 : clean(level) >= 2 ? 1 : 0);
export const roomHours = (level) => clean(level) * ROOM_HOURS_PER_LEVEL;
/** What reaching `level` brings over the one before: { change (percent off, in all), room (hours, in all), line }. */
export const gains = (level) => ({
  change: Math.round((1 - changeFactor(level)) * 100),
  room: roomHours(level),
  line: extraLines(level) > extraLines(level - 1),
});

/** The bill of a skill's next level: { level, hiring, gp, items: [{ id, qty }] }, or null when it is finished or unknown. */
export function nextBill(data, skillId, level, known = () => true) {
  const list = data?.[skillId];
  const at = clean(level);
  if (!Array.isArray(list) || at >= LEVELS || list[at] === undefined) return null;
  const pick = [list[at].items, list[at].demoItems].find((items) => Array.isArray(items) && items.every(([id]) => known(id)));
  if (pick === undefined) return null;
  return { level: at + 1, hiring: HIRING_LEVELS[at], gp: list[at].gp, items: pick.map(([id, qty]) => ({ id, qty })) };
}

/** Counts `qty` of `id` made towards a site, never past what its bill asks. Returns the new counts, or the old ones. */
export function count(made, bill, id, qty) {
  const want = bill?.items.find((i) => i.id === id)?.qty ?? 0;
  const had = made[id] ?? 0;
  if (!(qty > 0) || had >= want) return made;
  return { ...made, [id]: Math.min(want, had + Math.floor(qty)) };
}

/** Each good of a bill with what is made and what your bank holds, whether all is made, and whether it can be built. */
export function progress(bill, made, bankOf, gp) {
  const items = bill.items.map(({ id, qty }) => ({ id, qty, made: Math.min(qty, made?.[id] ?? 0), bank: bankOf(id) }));
  const allMade = items.every((i) => i.made >= i.qty);
  const inBank = items.every((i) => i.bank >= i.qty);
  return { items, allMade, inBank, gpShort: Math.max(0, bill.gp - gp), ready: allMade && inBank && gp >= bill.gp };
}
