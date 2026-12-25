import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
// The languages the mod offers, as the loader lists them.
const SUPPORTED = JSON.parse(read('src/lang.mjs').match(/const SUPPORTED = (\[[^\]]*\]);/)[1].replaceAll("'", '"'));
const en = JSON.parse(read('languages/en.json'));
// Each placeholder and tag the English has, once: a translation may name a placeholder twice.
const bag = (s, re) => [...new Set([...String(s).matchAll(re)].map((m) => m[0]))].sort();
const PLACEHOLDER = /\$\{\w+\}/g;
const TAG = /<\/?[a-zA-Z][^>]*>/g;

test('the loader offers English and Japanese among its languages', () => {
  assert.ok(SUPPORTED.includes('en'));
  assert.ok(SUPPORTED.includes('ja'));
});

for (const code of SUPPORTED.filter((c) => c !== 'en')) {
  test(`${code}: every English key, no extra ones, same placeholders and tags`, () => {
    const tr = JSON.parse(read(`languages/${code}.json`));
    assert.deepEqual(Object.keys(tr).filter((k) => !(k in en)), [], 'extra keys');
    for (const [key, source] of Object.entries(en)) {
      assert.equal(typeof tr[key], 'string', `${code} ${key} missing`);
      if (source.trim() !== '') assert.ok(tr[key].trim() !== '', `${code} ${key} empty`);
      assert.deepEqual(bag(tr[key], PLACEHOLDER), bag(source, PLACEHOLDER), `${code} ${key} placeholders`);
      assert.deepEqual(bag(tr[key], TAG), bag(source, TAG), `${code} ${key} tags`);
    }
  });
}

// A "?" button's help label is only ever an aria-label: no skill chip is drawn there, and a screen reader would get
// the U+200B marks the popups use to find a skill name in Chinese and Japanese.
test('no help label carries a skill mark (U+200B)', () => {
  for (const code of SUPPORTED) {
    const tr = JSON.parse(read(`languages/${code}.json`));
    const marked = Object.keys(tr).filter((k) => k.startsWith('MOD_WF_HELP_LABEL_') && tr[k].includes('​'));
    assert.deepEqual(marked, [], code);
  }
});

test('Japanese lists with 、 and keeps a bare HP glued to its words', () => {
  const ja = JSON.parse(read('languages/ja.json'));
  assert.equal(ja.MOD_WF_LIST_SEP, '、');
  // The game names the Hitpoints skill "HP": a bare one would turn into that skill's chip.
  const bare = /(?<![A-Za-z0-9぀-ヿ一-鿿])HP(?![A-Za-z0-9぀-ヿ一-鿿])/;
  const loose = Object.entries(ja).filter(([k, v]) => !/Hitpoints/.test(en[k]) && bare.test(v.replace(/\$\{\w+\}|​/g, '')));
  assert.deepEqual(loose.map(([k]) => k), []);
});

// A line never ends on its separator: the dot is tied to what follows. (A popup title ties it to its label instead.)
test('no text can break right after its " · "', () => {
  for (const code of SUPPORTED) {
    const tr = JSON.parse(read(`languages/${code}.json`));
    assert.deepEqual(Object.keys(tr).filter((k) => / · /.test(tr[k])), [], code);
  }
});

// A short German amount ends in its unit's full stop ("27,1 Mio."): never right before the sentence's own.
test('German: the coins you have are named, so the sentence does not end "Mio.."', () => {
  const de = JSON.parse(read('languages/de.json'));
  assert.match(de.MOD_WF_FORGET_SHORT, /\$\{have\}[  ]GM\.$/);
});

// "工资15.2千 金币" had a space after the number and none before it: both sides or neither, as the game writes it.
test('Chinese: a number has a space on both sides or on neither', () => {
  const lopsided = /[一-鿿](?:\$\{\w+\}|\d[\d.,]*)%?[ \u00a0](?:[一-鿿→]|\$\{)/;
  for (const code of ['zh-CN', 'zh-TW']) {
    const tr = JSON.parse(read(`languages/${code}.json`));
    assert.deepEqual(Object.keys(tr).filter((k) => lopsided.test(tr[k])), [], code);
  }
});

// A span of time stands inside other lines ("剩餘 ${time}"), so its own numbers are spaced the way that language spaces them.
test('Chinese: a span of time is spaced like the lines it stands in', () => {
  const spans = (code) => {
    const tr = JSON.parse(read(`languages/${code}.json`));
    return Object.keys(tr).filter((k) => k.startsWith('MOD_WF_TIME_')).map((k) => tr[k]);
  };
  assert.deepEqual(spans('zh-TW').filter((v) => /\}[一-鿿]|[一-鿿]\$/.test(v)), []);
  assert.deepEqual(spans('zh-CN').filter((v) => /\}[ \u00a0]|[ \u00a0]\$/.test(v)), []);
});

// French puts a space before : ; ! ? and inside « »; a plain one lets the line break there, leaving the mark alone.
test('French keeps its punctuation glued to the word with a no-break space', () => {
  const fr = JSON.parse(read('languages/fr.json'));
  assert.deepEqual(Object.keys(fr).filter((k) => / [:;!?»]|« /.test(fr[k])), []);
});

// Every literal `templateLangString('MOD_WF_…', { … })` in the code passes each placeholder its English string has, so
// none is printed raw ("progress toward ${trait} cleared" shipped that way in build .340).
test('every templateLangString call passes the placeholders its English string uses', async () => {
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.mjs'));
  const missing = [];
  for (const file of files) {
    const src = read(`src/${file}`);
    for (const m of src.matchAll(/templateLangString\(\s*'(MOD_WF_\w+)',\s*\{/g)) {
      // The argument object, read loosely: up to the call's closing `})`, at most a few lines on. A key counts as passed
      // when it is written as `key:` or as a shorthand `{ key,` / `, key }` there.
      const rest = src.slice(m.index + m[0].length - 1, m.index + m[0].length + 800);
      const close = rest.search(/\}\s*\)/);
      const arg = close === -1 ? rest : rest.slice(0, close + 1);
      if (/\.\.\./.test(arg)) continue; // a spread passes keys this check can't see
      const wanted = [...String(en[m[1]] ?? '').matchAll(/\$\{(\w+)\}/g)].map((k) => k[1]);
      const passed = (w) => new RegExp(`(?:\\b${w}\\s*:|[{,]\\s*${w}\\s*[,}])`).test(arg);
      for (const w of wanted) if (!passed(w)) missing.push(`${file}: ${m[1]} lacks ${w}`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});
