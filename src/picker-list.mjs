// The list of items in the Keep in stock, Work Queue and planner windows: a band with the tiles, and for a long list a
// search field and a caret that folds it. The rules are in picker-model.mjs. Game-facing (DOM).

/** Whether you keep the list open, one choice for every window, per browser. */
const OPEN_KEY = 'wf-picker-open';
/** Where the windows are one column: the list alone would fill more than the screen. */
const SMALL = '(max-width: 575.98px), (max-height: 519.98px)';

export function createPickerList({ model }) {
  const small = () => globalThis.matchMedia?.(SMALL)?.matches === true;
  const kept = () => { try { const v = localStorage.getItem(OPEN_KEY); return v === null ? null : v === '1'; } catch { return null; } };
  const keep = (open) => { try { localStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch { /* this window only */ } };
  const el = (tag, cls) => { const e = document.createElement(tag); e.className = cls; return e; };

  /** What a window remembers of its list from one drawing to the next: the text, the fold as pressed there. */
  const state = () => ({ text: '', pressed: null });

  /**
   * Puts `grid` with its `tiles` ([{ el, name }]) in a band. `folds` false: a window that is only for picking keeps it
   * open. `first`: nothing is chosen in the window yet. Returns { root, picked }: call `picked` when a tile was pressed.
   */
  const build = (view, { grid, tiles, folds = true, first = false }) => {
    const root = el('div', 'wf-picker-list');
    if (tiles.length <= model.LONG_LIST) {
      view.text = '';
      root.append(grid);
      return { root, picked() {} };
    }
    const head = el('div', 'wf-picker-search');
    const toggle = el('button', 'btn btn-sm wf-stats-toggle');
    toggle.type = 'button';
    const field = el('span', 'wf-picker-find');
    const input = el('input', 'form-control');
    input.type = 'text';
    input.maxLength = 60;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.enterKeyHint = 'search';
    input.value = view.text;
    // The mod's own text: the game's "Search..." holds a translator's note in Japanese.
    input.placeholder = getLangString('MOD_WF_PICKER_SEARCH');
    input.setAttribute('aria-label', getLangString('MOD_WF_PICKER_SEARCH'));
    const clear = el('button', 'btn btn-sm wf-picker-clear');
    clear.type = 'button';
    clear.innerHTML = '<i class="fa fa-times" aria-hidden="true"></i>';
    clear.setAttribute('aria-label', getLangString('MOD_WF_PICKER_SEARCH_CLEAR'));
    field.append(input, clear);
    const none = el('div', 'wf-picker-none wf-picker-nomatch');
    none.setAttribute('role', 'status');

    const open = () => !folds || model.isOpen({ text: view.text, pressed: view.pressed, first, kept: kept(), small: small() });
    const show = () => {
      const searching = model.plain(view.text) !== '';
      let found = 0;
      tiles.forEach(({ el: tile, name }) => {
        const on = model.matches(name, view.text);
        if (on) found += 1;
        tile.classList.toggle('d-none', !on);
      });
      const isOpen = open();
      const glyph = document.createElement('span');
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = isOpen ? '▾ ' : '▸ ';
      toggle.replaceChildren(glyph, document.createTextNode(templateLangString('MOD_WF_PICKER_LIST', { count: `${found}` })));
      toggle.setAttribute('aria-expanded', `${isOpen}`);
      root.classList.toggle('wf-picker-folded', !isOpen);
      grid.classList.toggle('d-none', !isOpen || found === 0);
      none.classList.toggle('d-none', found > 0);
      none.textContent = found > 0 ? '' : templateLangString('MOD_WF_PICKER_NO_MATCH', { text: view.text.trim() });
      clear.classList.toggle('d-none', !searching);
    };
    /** The window keeps its height while you type on a wide screen, where it stands in the middle and would jump. */
    const search = (text) => {
      if (model.plain(view.text) === '' && !small() && grid.offsetHeight > 0) root.style.minHeight = `${root.offsetHeight}px`;
      view.text = text;
      if (model.plain(text) === '') root.style.minHeight = '';
      show();
      grid.scrollTop = 0;
    };
    input.addEventListener('input', () => search(input.value));
    input.addEventListener('keydown', (e) => {
      // The Enter that ends a Japanese or Chinese word is not a pick; Safari marks it by the key code only.
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && input.value !== '') {
        // Clears the text first; pressed again it closes the window.
        e.preventDefault();
        e.stopPropagation();
        input.value = '';
        search('');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const hits = tiles.filter(({ el: tile }) => !tile.classList.contains('d-none'));
        if (model.plain(view.text) !== '' && hits.length === 1) hits[0].el.click();
      }
    });
    clear.onclick = () => { input.value = ''; search(''); input.focus({ preventScroll: true }); };
    toggle.onclick = () => {
      view.pressed = !open();
      keep(view.pressed);
      input.value = '';
      search('');
    };
    if (folds) head.append(toggle);
    head.append(field);
    root.append(head, none, grid);
    show();
    return {
      root,
      /** On a small screen the list folds once you picked: the amount and the button under it come into view. */
      picked() {
        if (!folds || !small()) return;
        try { tippy.hideAll(); } catch { /* no tooltips */ }
        view.pressed = false;
        input.value = '';
        search('');
        toggle.focus({ preventScroll: true });
        root.scrollIntoView({ block: 'center' });
      },
    };
  };
  return { state, build };
}
