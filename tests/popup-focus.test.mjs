import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepFocus } from '../src/popup-focus.mjs';

/** A popup of named buttons, enough of a page for the focus to move in. */
function popup(names) {
  const root = { all: [], querySelectorAll: () => root.all };
  const fill = (list) => {
    root.all = list.map((n) => {
      const off = n.startsWith('-');
      const el = { tagName: 'BUTTON', textContent: off ? n.slice(1) : n, disabled: off, getAttribute: () => null, focus: () => { globalThis.document.activeElement = el; } };
      return el;
    });
  };
  fill(names);
  globalThis.document = { activeElement: null };
  return {
    root,
    press(at, after) {
      document.activeElement = root.all[at];
      keepFocus(root, () => { document.activeElement = null; fill(after); });
      return root.all.indexOf(document.activeElement);
    },
  };
}

test('the button pressed keeps the focus through a redraw, the same one of several with its name', () => {
  assert.equal(popup(['a', 'b', 'c']).press(1, ['a', 'b', 'c']), 1);
  assert.equal(popup(['up', 'up', 'up']).press(2, ['new', 'up', 'up', 'up']), 3);
});

test('a button gone or switched off hands the focus to the next one there', () => {
  assert.equal(popup(['a', 'b', 'c']).press(1, ['a', 'c']), 1);
  assert.equal(popup(['a', 'b', 'c']).press(0, ['-a', 'b', 'c']), 1);
  assert.equal(popup(['a', 'b']).press(1, ['a']), 0);
});

test('a focus elsewhere is left alone', () => {
  const p = popup(['a']);
  document.activeElement = { tagName: 'BODY' };
  const was = document.activeElement;
  keepFocus(p.root, () => {});
  assert.equal(document.activeElement, was);
});
