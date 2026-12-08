import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../css/worker-folks.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every style rule as { at, selector, props }: `at` the @-blocks it sits in, outermost first. */
function rules(text) {
  const out = [];
  const stack = [];
  for (const m of text.matchAll(/([^{}]*)\{|\}/g)) {
    if (m[0] === '}') { stack.pop(); continue; }
    const head = m[1].trim();
    if (head.startsWith('@')) { stack.push(head); continue; }
    const body = text.slice(m.index + m[0].length, text.indexOf('}', m.index + m[0].length));
    const props = new Set(body.split(';').filter((p) => p.includes(':')).map((p) => p.split(':')[0].trim()));
    for (const selector of head.split(',')) out.push({ at: [...stack], selector: selector.trim(), props });
    stack.push(head);
  }
  return out;
}

// A @container or @media query adds no specificity: a plain rule with the same selector further down wins over it
// everywhere, so the query's line never applies. The At work fold row on a phone stayed hidden that way (build .359).
test('no plain rule further down undoes a property a container or media query sets', () => {
  const all = rules(css);
  const undone = [];
  all.forEach((r, i) => {
    if (!r.at.some((a) => /^@(container|media)\b/.test(a))) return;
    for (const later of all.slice(i + 1)) {
      if (later.at.length > 0 || later.selector !== r.selector) continue;
      const both = [...r.props].filter((p) => later.props.has(p));
      if (both.length > 0) undone.push(`${r.selector} (${r.at.at(-1)}): ${both.join(', ')}`);
    }
  });
  assert.deepEqual(undone, []);
});
