// A popup that draws itself again keeps the keyboard where it was: the button just pressed, or when that one is gone or
// off, the one now standing at its place. Without it every press sends Tab back to the popup's start. Game-facing (DOM).

/** What the focus can go to: nothing inside a part that is folded away. */
const stops = (root) => [...root.querySelectorAll('button, input, select, a[href]')].filter((el) => !el.closest?.('.d-none'));
const nameOf = (el) => `${el.tagName}|${el.getAttribute('aria-label') ?? el.textContent}`;

/** Runs `draw`, which rebuilds what is inside `root`, and puts the focus back when it was in there. */
export function keepFocus(root, draw) {
  const before = stops(root);
  const at = before.indexOf(document.activeElement);
  if (at === -1) {
    draw();
    return;
  }
  const name = nameOf(before[at]);
  // A field being typed in keeps its caret too.
  const caret = before[at].tagName === 'INPUT' ? [before[at].selectionStart, before[at].selectionEnd] : null;
  // The same name twice (a "Use bank" on every row): which of them it was.
  const nth = before.slice(0, at).filter((el) => nameOf(el) === name).length;
  draw();
  const after = stops(root);
  const same = after.filter((el) => nameOf(el) === name)[nth];
  const on = after.filter((el) => el.disabled !== true);
  const next = same !== undefined && same.disabled !== true ? same : on.find((el) => after.indexOf(el) >= at) ?? on[on.length - 1];
  next?.focus({ preventScroll: true });
  if (caret !== null && Number.isInteger(caret[0]) && next === same) next.setSelectionRange?.(...caret);
}
