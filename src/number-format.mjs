// A big number in a short form, for the lines where a full one is too long to read at a glance (the user, 29 Oct
// 2026). Pure: the game's own formatters are used when they are there, plain output where they are not (tests).

const UNITS = [
  { size: 1e12, key: 'NUM_T', fallback: 'T' },
  { size: 1e9, key: 'NUM_B', fallback: 'B' },
  { size: 1e6, key: 'NUM_M', fallback: 'M' },
  { size: 1e3, key: 'NUM_K', fallback: 'K' },
];

const whole = (n) => (typeof numberWithCommas === 'function' ? numberWithCommas(n) : `${n}`);
const tenth = (n) => (typeof formatFixed === 'function' ? formatFixed(n, 1) : n.toFixed(1));

/** A Chinese or Japanese unit (千, 万, 億) starts with Han or kana: kana as well as Han, or Japanese slips through. */
const CJK_START = /^[\u3040-\u30ff\u3400-\u9fff]/;

/**
 * The game's own word for a unit in this language. Its leading space stays ("127 Mio.") and never breaks the line.
 * A Chinese or Japanese unit has no space, and those scripts may break before any character, so "21.2" could end a
 * line and "千" start the next (seen at 375px, 18 Dec 2026): a word joiner (U+2060) ties it to the digits.
 */
function suffix(unit) {
  if (typeof getLangString !== 'function') return unit.fallback;
  const s = String(getLangString(unit.key) ?? '');
  if (s.trim() === '') return unit.fallback;
  return CJK_START.test(s) ? `\u2060${s}` : s.replace(/^\s+/, '\u00a0');
}

/**
 * "9,999" as it is, then "12.3K", "125K", "2.5M", "100M": rounded down, one decimal under 100 of a unit, no ".0".
 * The game's formatNumber drops the decimal ("2M" for 2,500,000), which misstates a price by a quarter.
 */
export function shortNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return `${value}`;
  const sign = n < 0 ? '\u2212' : '';
  const abs = Math.floor(Math.abs(n));
  if (abs < 10000) return sign + whole(abs);
  const unit = UNITS.find((u) => abs >= u.size);
  const v = abs / unit.size;
  if (v >= 100) return `${sign}${whole(Math.floor(v))}${suffix(unit)}`;
  const t = Math.floor(v * 10) / 10;
  return `${sign}${Number.isInteger(t) ? whole(t) : tenth(t)}${suffix(unit)}`;
}
