// "Keep in stock" as the player sees it: the card's row and its strip of goods, the Worker box's button, and the one
// window both open (the goods, their order and amounts, when to start again, what to do when all is in stock, and the
// picker). The rules are in keep-model.mjs, the engine in keep.mjs. Game-facing.

const NOTICE = 'worker_folks:keep';
const REFRESH_MS = 1000;

export function install(ctx, { getHiring, model, numbers, time, swalClass, popupDidRender, titleName, tips, keepFocus, pickerList }) {
  let hiring;
  const K = () => hiring.keep;
  const A = () => hiring.skillActions;
  const t = (key, vars) => (vars === undefined ? getLangString(`MOD_WF_KEEP${key}`) : templateLangString(`MOD_WF_KEEP${key}`, vars));
  const n = (value) => numberWithCommas(value);
  /** A changeover's minutes, a tenth only when there is one. */
  const minutes = (ms) => {
    const v = Math.round(ms / 6000) / 10;
    return Number.isInteger(v) ? `${v}` : formatFixed(v, 1);
  };
  const short = (value) => numbers.shortNumber(value);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const itemName = (id) => game.items.getObjectByID(id)?.name ?? id;
  const kindOfQty = (skill, action) => {
    const item = A().itemOf(skill, action);
    if (['mining', 'woodcutting', 'fishing'].includes(A().kindOf(skill))) return 'gather';
    const type = item?.type;
    if (['Rune', 'Arrows', 'Bolts', 'Javelins', 'Throwing Knives', 'Familiar'].includes(type) || item?.ammoType !== undefined) return 'ammo';
    return Array.isArray(item?.validSlots) ? 'gear' : 'goods';
  };

  /** What a line is doing, in a few words. */
  const stateText = (line, max) => {
    switch (line.state) {
      case 'now': return t('_ROW_NOW');
      case 'changing': return t('_ROW_CHANGE');
      case 'full': return t('_ROW_FULL');
      case 'enough': return t('_ROW_ENOUGH', { count: n(line.from) });
      case 'inputs': return line.item === null ? t('_WAIT_ANY') : t('_ROW_SHORT', { item: itemName(line.item) });
      case 'off': return t('_ROW_OFF', { max: `${max}` });
      case 'locked': return line.why || t('_ROW_LOCKED');
      default: return t('_ROW_NEXT');
    }
  };
  const share = (line) => Math.min(100, Math.floor((line.stock / Math.max(1, line.qty)) * 100));
  const barClass = (line) => `progress-bar ${line.state === 'inputs' ? 'bg-warning' : line.stock >= line.qty ? 'bg-success' : 'bg-info'}`;
  const countText = (folk) => {
    const keep = K().of(folk);
    if (keep === null) return t('_NONE');
    if (!keep.on) return t('_PAUSED');
    return keep.lines.length === 1 ? t('_ONE') : t('_MANY', { count: `${keep.lines.length}` });
  };

  const api = {
    /** The card's row: undefined while the Folk's skill keeps no stock or the level isn't there. */
    cardRow(folk) {
      if (K()?.unlocked() !== true || K().skillFor(folk) === undefined) return undefined;
      const text = countText(folk);
      return { label: t(''), text, aria: templateLangString('MOD_WF_LABEL_VALUE', { label: t(''), value: text }), tip: t('_TIP') };
    },
    /** The card's strip of goods, each with its stock and a bar: null without lines, else { key, fill(el) }. */
    cardTiles(folk) {
      if (api.cardRow(folk) === undefined || K().of(folk) === null) return null;
      const skill = K().skillFor(folk);
      const max = K().maxFor(folk);
      const paused = K().of(folk).on !== true;
      const rows = K().lines(folk).map((l) => ({ ...l, name: A().goodsOf(skill, l.action), media: A().mediaOf(skill, l.action), text: short(l.stock), pct: share(l), says: stateText(l, max) }));
      return {
        key: JSON.stringify([paused, rows.map((r) => [r.id, r.name, r.text, r.pct, r.state, r.qty, r.says])]),
        fill(box) {
          box.querySelectorAll('.wf-item-tile').forEach((e) => tips?.clear(e));
          box.replaceChildren(...rows.map((r) => {
            const tile = el('div', `wf-item-tile wf-keep-tile${!paused && (r.state === 'now' || r.state === 'changing') ? ' wf-keep-now' : ''}${paused || r.state === 'off' || r.state === 'locked' ? ' wf-keep-off' : ''}`);
            const img = el('img', 'wf-item-tile-icon');
            img.src = r.media;
            img.alt = r.name;
            const track = el('div', 'progress wf-room-bar');
            const bar = el('div', barClass(r));
            bar.style.width = `${r.pct}%`;
            track.append(bar);
            tile.append(img, el('span', 'wf-item-tile-count', r.text.replaceAll('\u00a0', ' ')), track);
            tips?.set(tile, [
              { media: r.media, text: r.name },
              t('_STOCK', { have: n(r.stock), want: n(r.qty) }),
              { text: paused ? t('_PAUSED') : r.says, cls: r.state === 'inputs' && !paused ? 'text-warning' : '' },
            ]);
            return tile;
          }));
        },
      };
    },
    /** The card's line while it changes over ('' otherwise). */
    changeText(folk) {
      if (K()?.stateOf(folk) !== 'changing') return '';
      const skill = K().skillFor(folk);
      return t('_CHANGING', { item: A().nameOf(skill, A().current(skill)[0]), time: time.shortTime(K().changeLeft(folk)) });
    },
    /** The Worker box's button: { label, folk } on a skill that can keep stock and has a Folk, else null. */
    buttonView(skill) {
      const folk = hiring.crew.bySkill(skill.id);
      if (folk === undefined || K()?.unlocked() !== true || K().skillFor(folk) !== skill) return null;
      return { label: t('_BUTTON', { count: `${K().of(folk)?.lines.length ?? 0}`, max: `${K().maxFor(folk)}` }), folk };
    },
    open: (folk) => openPopup(folk),
  };

  // ---- The window ----------------------------------------------------------------

  const openPopup = (folk) => {
    const skill = K().skillFor(folk);
    if (skill === undefined || !K().unlocked()) return;
    const root = el('div', 'text-left wf-queue-pop wf-keep-pop');
    const tipped = [];
    const tip = (e, content, opts) => { tips?.set(e, content, opts); tipped.push(e); };
    const clearTips = () => tipped.splice(0).forEach((e) => tips?.clear(e));
    const names = () => { try { if (Swal.isVisible()) popupDidRender?.(Swal.getPopup()); } catch {} };
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const title = esc(t('_TITLE', { name: '\u0000' })).replace('\u0000', titleName ? titleName(folk.name) : esc(folk.name));
    let picked;
    let qtyText = '';
    const listView = pickerList.state();
    /** Updates the parts that move while it is open: stocks, bars, states, the status line. */
    let follow = () => {};

    const statusOf = () => {
      const keep = K().of(folk);
      if (keep === null) return { text: t('_EMPTY'), cls: 'wf-subtle' };
      if (!keep.on) return { text: t('_PAUSED_TEXT'), cls: 'text-warning' };
      const change = api.changeText(folk);
      if (change !== '') return { text: change, cls: 'text-info' };
      const wait = K().waitText(folk);
      if (wait !== '') return { text: wait, cls: K().allFull(folk) ? '' : 'text-warning' };
      if ((folk.queue ?? []).length > 0) return { text: t('_QUEUE_FIRST'), cls: '' };
      if (hiring.commissions?.holds?.(folk) === true) return { text: t('_COMMISSION_FIRST'), cls: '' };
      if (hiring.isWorking(folk)) return { text: t('_RUNNING'), cls: 'text-success' };
      return { text: t('_STOPPED'), cls: 'wf-subtle' };
    };
    /** Start, Pause or Resume: the one that fits now. */
    const switchOf = () => {
      const keep = K().of(folk);
      if (keep === null) return null;
      if (!keep.on) return { text: t('_RESUME'), go: () => K().begin(folk) };
      if (keep.wait === null && !hiring.isWorking(folk)) return { text: t('_START'), go: () => K().begin(folk) };
      return { text: t('_PAUSE'), go: () => K().set(folk, { on: false }) };
    };
    const button = (cls, text, onclick) => {
      const b = el('button', `btn btn-sm ${cls}`, text);
      b.type = 'button';
      b.onclick = onclick;
      return b;
    };

    const draw = () => keepFocus(root, build);
    const build = () => {
      clearTips();
      root.replaceChildren();
      const keep = K().of(folk);
      const max = K().maxFor(folk);
      const head = el('small', 'wf-subtle d-block text-center wf-gear-head', `${hiring.roleName(folk.tier)}${getLangString('MOD_WF_DOT_SEP')}${hiring.skillName(skill)}`);
      head.append(el('span', 'd-block', t('_HINT')));
      root.append(head);

      const box = el('div', 'wf-band wf-keep-band');
      const state = el('div', 'wf-keep-state');
      const says = el('span', 'wf-min0 font-w600');
      const flip = button('btn-outline-info', '', () => { switchOf()?.go(); draw(); });
      state.append(says, flip);
      box.append(state);

      const parts = [];
      const list = el('div', 'wf-keep-list');
      // Item names hold skill names: no skill icon inside them.
      list.dataset.noSkillNames = '';
      K().lines(folk).forEach((line, i) => {
        const name = A().goodsOf(skill, line.action);
        const row = el('div', 'wf-queue-row wf-keep-row');
        const img = el('img', 'wf-queue-icon');
        img.alt = '';
        img.src = A().mediaOf(skill, line.action);
        const item = A().itemOf(skill, line.action);
        if (item !== undefined) tip(img, [{ item }]);
        const text = button('wf-keep-pick', undefined, () => { picked = line.action; qtyText = `${line.qty}`; draw(); root.querySelector('.wf-picker-qty')?.focus(); });
        text.setAttribute('aria-label', t('_EDIT_LABEL', { item: name }));
        const label = el('span', 'font-w600', name);
        const amount = el('span', 'wf-keep-amount');
        const track = el('span', 'progress wf-room-bar');
        const bar = el('span', '');
        track.append(bar);
        const note = el('span', 'd-block wf-subtle');
        const top = el('span', 'wf-keep-top');
        top.append(label, amount);
        text.append(top, track, note);
        const acts = el('span', 'wf-keep-acts');
        const up = button('btn-outline-info wf-queue-remove', undefined, () => { K().set(folk, { lines: model.moveUp(K().of(folk)?.lines ?? [], line.id) }); draw(); });
        up.innerHTML = '<i class="fa fa-arrow-up" aria-hidden="true"></i>';
        up.setAttribute('aria-label', t('_UP_LABEL', { item: name }));
        up.disabled = i === 0;
        const remove = button('btn-outline-danger wf-queue-remove', undefined, () => {
          const lines = model.removeLine(K().of(folk)?.lines ?? [], line.id);
          K().set(folk, { lines });
          draw();
        });
        remove.innerHTML = '<i class="fa fa-times" aria-hidden="true"></i>';
        remove.setAttribute('aria-label', t('_REMOVE_LABEL', { item: name }));
        acts.append(up, remove);
        row.append(img, text, acts);
        list.append(row);
        parts.push({ id: line.id, row, amount, bar, note });
      });
      if (parts.length > 0) box.append(list);
      root.append(box);

      follow = () => {
        const s = statusOf();
        if (says.textContent !== s.text) says.textContent = s.text;
        says.className = `wf-min0 font-w600 ${s.cls}`.trim();
        const f = switchOf();
        flip.classList.toggle('d-none', f === null);
        if (f !== null && flip.textContent !== f.text) flip.textContent = f.text;
        const now = K().lines(folk);
        parts.forEach((p) => {
          const line = now.find((l) => l.id === p.id);
          if (line === undefined) return;
          const on = keep?.on === true;
          p.row.classList.toggle('wf-queue-now', on && (line.state === 'now' || line.state === 'changing'));
          p.amount.textContent = t('_STOCK', { have: short(line.stock), want: short(line.qty) });
          p.bar.className = barClass(line);
          p.bar.style.width = `${share(line)}%`;
          p.note.textContent = on || line.state === 'locked' || line.state === 'off' ? stateText(line, max) : '';
          p.note.classList.toggle('text-warning', on && line.state === 'inputs');
          p.note.classList.toggle('wf-subtle', !(on && line.state === 'inputs'));
        });
      };

      if (keep !== null) {
        // How the whole list behaves: when an item starts again, and what comes after the last.
        const rules = el('div', 'wf-band wf-keep-band');
        const choice = (label, help, options) => {
          const line = el('div', 'wf-keep-rule');
          const l = el('span', 'font-w600 wf-min0', label);
          tip(l, help);
          const group = el('span', 'wf-keep-choices');
          group.setAttribute('role', 'group');
          group.setAttribute('aria-label', label);
          options.forEach(({ text, on, go }) => {
            const b = button(on ? 'btn-info' : 'btn-outline-info', text, () => { go(); draw(); });
            b.setAttribute('aria-pressed', `${on}`);
            group.append(b);
          });
          line.append(l, group);
          return line;
        };
        rules.append(
          choice(t('_MARK'), t('_MARK_TIP'), model.MARKS.map((mark) => ({ text: t('_PERCENT', { percent: `${mark}` }), on: keep.mark === mark, go: () => K().set(folk, { mark }) }))),
          choice(t('_FULL'), t('_FULL_TIP'), [
            { text: t('_FULL_WAIT'), on: !keep.last, go: () => K().set(folk, { last: false }) },
            { text: t('_FULL_LAST'), on: keep.last, go: () => K().set(folk, { last: true }) },
          ]),
          el('small', 'd-block wf-subtle', t('_CHANGE', { minutes: minutes(K().changeMsOf(folk)) })),
        );
        root.append(rules);
      }

      const lines = keep?.lines ?? [];
      const known = () => lines.find((l) => l.id === picked?.id);
      const row = el('div', 'd-flex align-items-center justify-content-center flex-wrap wf-picker-qty-row mb-2');
      const qty = el('input', 'form-control wf-picker-qty');
      // Text, not a number field: that one reports "" for what it can't read.
      qty.type = 'text';
      qty.inputMode = 'numeric';
      qty.maxLength = 16;
      qty.value = qtyText;
      qty.setAttribute('aria-label', t('_AMOUNT'));
      row.append(el('span', 'font-w600', t('_AMOUNT')), qty);
      const grid = el('div', 'wf-picker-grid');
      const tiles = [];
      const line = el('div', 'wf-picked text-center mb-2');
      line.dataset.noSkillNames = '';
      const add = button('btn-success wf-picker-equip', '', () => {
        const q = model.qtyOf(qtyText);
        if (picked === undefined || q.bad) return;
        const r = model.addLine(K().of(folk)?.lines ?? [], picked.id, q.qty, K().maxFor(folk));
        if (r.error !== undefined) {
          game.notifications.createErrorNotification(NOTICE, t('_LIST_FULL', { max: `${max}` }));
          return;
        }
        K().set(folk, { lines: r.lines });
        picked = undefined;
        listView.pressed = null;
        qtyText = '';
        draw();
      });
      add.classList.remove('btn-sm');
      const refresh = () => {
        const has = known() !== undefined;
        const full = lines.length >= max && !has;
        const q = model.qtyOf(qtyText);
        const bad = picked !== undefined && !full && q.bad === true;
        const amber = bad || (full && picked !== undefined);
        add.textContent = has ? t('_CHANGE_BTN') : t('_ADD');
        add.disabled = picked === undefined || full || q.bad === true || (has && known().qty === q.qty);
        qty.disabled = picked === undefined;
        line.classList.toggle('font-w600', picked !== undefined || full);
        line.classList.toggle('text-warning', amber);
        line.textContent = full ? t('_LIST_FULL', { max: `${max}` })
          : picked === undefined ? t('_PICK')
            : bad ? t('_AMOUNT_BAD', { max: n(model.QTY_MAX) })
              : t(has ? '_PICKED_CHANGE' : '_PICKED', { item: A().goodsOf(skill, picked), count: n(q.qty) });
      };
      qty.addEventListener('input', () => { qtyText = qty.value; refresh(); });
      qty.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !add.disabled) { e.preventDefault(); add.click(); } });
      const realm = A().realmOf(A().current(skill)[0]) ?? skill.currentRealm?.id;
      const choices = A().list(skill, realm);
      grid.classList.toggle('wf-picker-grid-empty', choices.length === 0);
      if (choices.length === 0) grid.append(el('div', 'wf-picker-none', t('_NONE_OPEN', { skill: hiring.skillName(skill) })));
      choices.forEach((action) => {
        const b = button(`${picked === action ? 'btn-info' : 'btn-outline-info'} wf-picker-item`, undefined, () => {
          picked = action;
          const had = known();
          qtyText = `${had?.qty ?? model.defaultQty(kindOfQty(skill, action), hiring.level)}`;
          qty.value = qtyText;
          grid.querySelectorAll('.wf-picker-item').forEach((o) => {
            const on = o === b;
            o.classList.toggle('btn-info', on);
            o.classList.toggle('btn-outline-info', !on);
            o.setAttribute('aria-pressed', `${on}`);
          });
          refresh();
          goods.picked();
        });
        const img = el('img');
        img.src = A().mediaOf(skill, action);
        img.alt = '';
        b.append(img);
        b.setAttribute('aria-label', A().nameOf(skill, action));
        b.setAttribute('aria-pressed', `${picked === action}`);
        const item = A().itemOf(skill, action);
        if (item !== undefined) {
          tip(b, [{ item }], {
            onShow: (inst) => { inst.setContent(tips.box([{ gameItem: item }, { text: templateLangString('MOD_WF_PICKER_IN_BANK', { count: n(game.bank.getQty(item)) }), cls: 'font-w600' }])); },
          });
        }
        grid.append(b);
        tiles.push({ el: b, name: A().nameOf(skill, action) });
      });
      const goods = pickerList.build(listView, { grid, tiles, first: lines.length === 0 });
      const foot = el('div', 'wf-picker-controls text-center');
      foot.append(add);
      root.append(goods.root, row, line, foot);
      refresh();
      follow();
      names();
    };

    draw();
    const redraw = () => {
      const scroll = root.querySelector('.wf-picker-grid')?.scrollTop ?? 0;
      draw();
      const grid = root.querySelector('.wf-picker-grid');
      if (grid !== null) grid.scrollTop = scroll;
    };
    // The list changed under the open window (a pause by your click, another skill): drawn again, or closed when it is gone.
    const shape = () => JSON.stringify([K().of(folk)?.lines ?? null, K().of(folk)?.on ?? null, K().maxFor(folk)]);
    let drawn = shape();
    let shown = false;
    const timer = setInterval(() => {
      if (!root.isConnected) {
        // Another popup took its place, which closes this one without a word.
        if (shown) { clearInterval(timer); clearTips(); }
        return;
      }
      shown = true;
      if (K().skillFor(folk) !== skill || !hiring.crew.all.includes(folk)) { Swal.close(); return; }
      const now = shape();
      if (now !== drawn) { drawn = now; redraw(); } else follow();
    }, REFRESH_MS);
    SwalLocale.fire({
      didRender: popupDidRender,
      title,
      html: root,
      imageUrl: hiring.portraitOf(folk),
      imageWidth: 64,
      imageHeight: 64,
      imageAlt: folk.name,
      showConfirmButton: false,
      showCloseButton: true,
      willClose: () => { clearInterval(timer); clearTips(); },
      customClass: swalClass({ popup: 'wf-ui wf-tool wf-pic wf-queue-popup wf-keep-popup' }),
    });
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.keepView = api;
  });
  return api;
}
