// The item list of a picking window: which items a search text finds, and whether the list stands open. Pure: no game
// globals.

/** More items than this get the search and the fold: a phone shows as many in three rows. */
export const LONG_LIST = 12;

/** A name as it is compared: no case, no accents, no zero-width or doubled spaces, full-width letters as plain ones. */
export function plain(text) {
  return String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f\u200b-\u200d\u2060\ufeff]/g, '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Whether every word of `text` is somewhere in `name` ("bar mith" finds Mithril Bar). An empty text finds all. */
export function matches(name, text) {
  const words = plain(text).split(' ').filter((w) => w !== '');
  const own = plain(name);
  return words.every((w) => own.includes(w));
}

/**
 * Whether the list is open. A search text opens it; then what you last pressed in this window (`pressed`); a window with
 * nothing chosen yet (`first`) opens it, for the choice is all there is to do; then what you last pressed in any window
 * (`kept`), else open except on a small screen.
 */
export function isOpen({ text = '', pressed = null, first = false, kept = null, small = false } = {}) {
  if (plain(text) !== '') return true;
  return pressed ?? (first || (kept ?? !small));
}
