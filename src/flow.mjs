// The Production block on the Hiring page: what the crew made and used in the last hour, how long the bank lasts, and
// how each Folk's hour went (working, changing over, waiting and for what). Counted as it happens, offline too, and
// kept in memory only: a reload starts again, like Made this session. The sums are in flow-model.mjs. Game-facing.

export const BLOCK_ID = 'worker-folks-flow';
const CONTAINER_ID = 'worker-folks-container';
/** Game ticks between two looks at what every Folk is doing. */
const LOOK_TICKS = 20;
const DRAW_MS = 2000;
const FIRST = 10;
const LONG_MS = 30 * 24 * 3_600_000;

export function install(ctx, { getHiring, model, plannerLevel, workshopsLevel, swalClass, popupDidRender, numbers, time, tips, log }) {
  let hiring;
  let flow = model.createFlow();
  let ticks = 0;
  let block = null;
  let body = null;
  let pill = null;
  let foot = null;
  let lastDraw = 0;
  let drawn = '';
  let all = false;

  const t = (key, vars) => (vars === undefined ? getLangString(`MOD_WF_FLOW${key}`) : templateLangString(`MOD_WF_FLOW${key}`, vars));
  const n = (value) => numberWithCommas(value);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const img = (src, cls) => {
    const i = el('img', cls);
    i.src = src ?? '';
    i.alt = '';
    return i;
  };
  const itemOf = (id) => game.items.getObjectByID(id);
  const unlocked = () => (hiring?.level ?? 0) >= model.UNLOCK_LEVEL;

  /** What a Folk is doing now: { state, item }, or null for one that isn't meant to work. */
  const doing = (folk) => {
    if ((folk.job ?? null) !== null || hiring.skillOf(folk) === undefined) return null;
    if (hiring.isWorking(folk)) return { state: hiring.keep?.stateOf(folk) === 'changing' ? 'change' : 'work', item: null };
    if (hiring.keep?.of(folk)?.on === true && hiring.keep.of(folk).wait !== null) return { state: hiring.keep.allFull(folk) ? 'full' : 'wait', item: hiring.keep.missingOf(folk) };
    // Out of inputs or its room full: it stands still for want of you.
    if (hiring.room?.stoppedDry(folk) === true || hiring.room?.isFull(folk) === true) return { state: 'wait', item: null };
    return null;
  };

  ctx.patch(Game, 'tick').after(function () {
    if (hiring === undefined || this.isGolbinRaid || this._isPaused) return;
    ticks += 1;
    if (ticks % LOOK_TICKS !== 0) return;
    const ms = LOOK_TICKS * (typeof TICK_INTERVAL === 'number' ? TICK_INTERVAL : 50);
    hiring.crew.all.forEach((folk) => {
      const now = doing(folk);
      if (now !== null) model.addTime(flow, folk.id, now.state, ms, now.item);
    });
    model.tick(flow, ms);
  });

  const api = {
    /** room.mjs: a Folk's action used these, from your bank or its room. */
    used(id, qty) { model.addUsed(flow, id, qty); },
    /** The last hour as the block shows it. */
    view: () => {
      // What the crew's rooms and the depots hold is there to be used too.
      const rooms = [...hiring.crew.all, ...Object.values(hiring.crew.depots ?? {})].map((x) => x?.room);
      const held = (id) => rooms.reduce((sum, r) => sum + (r?.stock?.[id]?.qty ?? 0) + (r?.haul?.[id]?.qty ?? 0), 0);
      return model.view(flow, (id) => { const i = itemOf(id); return i === undefined ? 0 : game.bank.getQty(i); }, held);
    },
    wire,
    unwire,
    render,
  };

  const openHelp = () => {
    const root = el('div', 'text-center wf-help-body');
    ['GOODS', 'FOLKS', 'KEEP', 'MORE'].forEach((k) => {
      const b = el('div', 'wf-band');
      b.append(el('div', 'wf-help-head', t(`_HELP_${k}_HEAD`)));
      t(`_HELP_${k}`).split(/(?<=[.!?])\s+|(?<=[。！？])(?![”」』）])/).filter(Boolean).forEach((line) => b.append(el('p', 'wf-help-p', line)));
      root.append(b);
    });
    SwalLocale.fire({
      didRender: popupDidRender,
      title: t('_TITLE'),
      width: '38rem',
      html: root,
      confirmButtonText: getLangString('MOD_WF_BUTTON_GOT_IT'),
      customClass: swalClass({ popup: 'wf-ui', confirmButton: 'btn btn-success m-1' }),
    });
  };

  function wire() {
    if (block !== null) return;
    const column = document.getElementById(CONTAINER_ID)?.querySelector('[data-wf="blocks"]');
    if (column === undefined || column === null) return;
    block = el('div', 'block block-rounded border-top border-worker-folks border-4x d-none');
    block.id = BLOCK_ID;
    const content = el('div', 'block-content wf-dash-content');
    const head = el('div', 'd-flex align-items-center flex-wrap mb-3 wf-dash-title');
    head.append(img(hiring.getMediaURL('assets/production.webp'), 'skill-icon-sm mr-2'));
    head.append(el('h5', 'font-w600 mb-0', t('_TITLE')));
    const help = el('button', 'btn btn-sm wf-help');
    help.type = 'button';
    help.setAttribute('aria-label', getLangString('MOD_WF_HELP_LABEL_flow'));
    const q = el('i', 'fa fa-question-circle');
    q.setAttribute('aria-hidden', 'true');
    help.append(q);
    help.addEventListener('click', openHelp);
    const right = el('div', 'ml-auto d-flex align-items-center wf-dash-right');
    pill = el('div', 'wf-dash-pill wf-flow-pill');
    right.append(pill);
    head.append(help, right);
    body = el('div', 'wf-flow-grid');
    foot = el('div', 'wf-flow-foot');
    content.append(head, body, foot);
    block.append(content);
    column.append(block);
  }

  /** The block goes, to be built again in the game's new language (its titles and buttons are written once). */
  function unwire() {
    block?.remove();
    block = null;
    drawn = '';
    lastDraw = 0;
  }

  const lasts = (g) => {
    if (model.isShort(g)) return { text: t('_SHORT'), cls: 'text-warning font-w600' };
    // Over a month at this pace is no news: it holds.
    if (g.lastsMs !== null && g.lastsMs < LONG_MS) return { text: time.shortTime(g.lastsMs), cls: g.lastsMs < model.SOON_MS ? 'text-warning font-w600' : '' };
    return g.made > g.used ? { text: t('_GROWS'), cls: 'text-success' } : { text: t('_STEADY'), cls: 'wf-subtle' };
  };
  const rate = (v) => (v <= 0 ? '0' : v < 0.05 ? `<${formatFixed(0.1, 1)}` : v < 10 ? formatFixed(v, 1) : numbers.shortNumber(v));

  const goodsBand = (v) => {
    const band = el('div', 'wf-band wf-flow-goods');
    band.append(el('div', 'wf-band-head', t('_GOODS')));
    if (v.goods.length === 0) {
      band.append(el('div', 'wf-subtle', t('_EMPTY')));
      return band;
    }
    const table = el('div', 'wf-flow-table');
    table.dataset.noSkillNames = '';
    const cols = ['MADE', 'USED', 'HAVE', 'LASTS'].map((k) => t(`_COL_${k}`));
    const top = el('div', 'wf-flow-row wf-flow-top wf-subtle');
    top.append(el('span', '', t('_COL_ITEM')), ...cols.map((c) => el('span', '', c)));
    table.append(top);
    v.goods.slice(0, all ? undefined : FIRST).forEach((g) => {
      const item = itemOf(g.id);
      const row = el('div', 'wf-flow-row');
      const name = el('span', 'wf-flow-item');
      name.append(img(item?.media, 'wf-flow-icon'), el('span', 'font-w600', item?.name ?? g.id));
      if (item !== undefined) tips?.set(name.firstChild, [{ item }]);
      const last = lasts(g);
      row.append(name);
      [[v.ready ? rate(g.made) : '…'], [v.ready ? rate(g.used) : '…'], [numbers.shortNumber(g.have)], v.ready ? [last.text, last.cls] : ['…']].forEach(([text, cls], i) => {
        const cell = el('span', `wf-flow-cell${cls ? ` ${cls}` : ''}`, text);
        cell.dataset.label = cols[i];
        row.append(cell);
      });
      table.append(row);
    });
    band.append(table);
    if (v.goods.length > FIRST) {
      const more = el('button', 'btn btn-sm btn-outline-info wf-flow-more', all ? t('_LESS') : t('_ALL', { count: `${v.goods.length}` }));
      more.type = 'button';
      more.onclick = () => { all = !all; draw(); };
      band.append(more);
    }
    return band;
  };

  const folksBand = (v) => {
    const band = el('div', 'wf-band wf-flow-folks');
    band.append(el('div', 'wf-band-head', t('_FOLKS')));
    const known = v.folks.map((f) => ({ ...f, folk: hiring.crew.byId(f.id) })).filter((f) => f.folk !== undefined);
    if (known.length === 0) {
      band.append(el('div', 'wf-subtle', t('_FOLKS_EMPTY')));
      return band;
    }
    known.forEach((f) => {
      const row = el('div', 'wf-flow-folk');
      const text = el('div', 'wf-face-text');
      const top = el('div', 'wf-keep-top');
      const pct = { work: Math.round(f.work * 100), change: Math.round(f.change * 100), full: Math.round(f.full * 100) };
      pct.wait = f.wait > 0 ? Math.max(0, 100 - pct.work - pct.change - pct.full) : 0;
      top.append(el('span', 'font-w600', f.folk.name), el('span', 'wf-keep-amount', getLangString('MOD_WF_PERCENT').replace('${n}', `${pct.work}`)));
      // All in stock is no trouble: that part of the bar stays empty.
      const track = el('div', 'progress wf-room-bar');
      [['work', 'bg-success'], ['change', 'bg-info'], ['wait', 'bg-warning']].forEach(([k, cls]) => {
        if (pct[k] <= 0) return;
        const bar = el('div', `progress-bar ${cls}`);
        bar.style.width = `${pct[k]}%`;
        track.append(bar);
      });
      text.append(top, track);
      const notes = [];
      if (pct.change > 0) notes.push(t('_CHANGE', { percent: `${pct.change}` }));
      if (pct.wait > 0) notes.push(f.item === null ? t('_WAIT', { percent: `${pct.wait}` }) : t('_WAIT_FOR', { percent: `${pct.wait}`, item: itemOf(f.item)?.name ?? f.item }));
      if (pct.full > 0) notes.push(t('_FULL', { percent: `${pct.full}` }));
      if (notes.length > 0) text.append(el('small', `d-block${pct.wait >= 25 ? ' text-warning font-w600' : ' wf-subtle'}`, notes.join(getLangString('MOD_WF_DOT_SEP'))));
      const face = img(hiring.portraitOf(f.folk), 'wf-face wf-face-sm');
      row.append(face, text);
      band.append(row);
    });
    return band;
  };

  const footButtons = () => {
    const site = hiring.workshops?.site() ?? null;
    const make = (key, level, open, note) => {
      const locked = hiring.level < level;
      const b = el('button', `btn btn-sm btn-outline-info${locked ? ' disabled' : ''}`, t(key));
      b.type = 'button';
      if (locked) {
        b.setAttribute('aria-disabled', 'true');
        tips?.set(b, hiring.levels.lockText(level));
      } else b.onclick = open;
      if (note !== '') {
        const wrap = el('span', 'wf-flow-act');
        wrap.append(b, el('small', note.cls, note.text));
        return wrap;
      }
      return b;
    };
    const siteNote = site === null ? '' : site.ready ? { text: t('_SITE_READY', { skill: hiring.skillName(game.skills.getObjectByID(site.skillId)) }), cls: 'text-success font-w600' }
      : { text: t('_SITE', { skill: hiring.skillName(game.skills.getObjectByID(site.skillId)), percent: `${site.percent}` }), cls: 'wf-subtle' };
    foot.querySelectorAll('.btn').forEach((e) => tips?.clear(e));
    foot.replaceChildren(
      make('_WORKSHOPS', workshopsLevel, () => hiring.workshops?.open(), siteNote),
      make('_PLANNER', plannerLevel, () => hiring.planner?.open(), ''),
    );
  };

  const headPill = (v) => {
    let text;
    let cls = '';
    const name = v.head.id === undefined ? '' : itemOf(v.head.id)?.name ?? v.head.id;
    if (v.goods.length === 0 && v.folks.length === 0) { pill.classList.add('d-none'); return; }
    if (!v.ready) text = t('_COUNTING');
    else if (v.head.kind === 'wait') { text = t('_PILL_WAIT', { item: name }); cls = 'text-warning font-w600'; }
    else if (v.head.kind === 'out') { text = t('_PILL_OUT', { item: name, time: time.shortTime(v.head.lastsMs) }); cls = 'text-warning font-w600'; }
    else { text = t('_PILL_FINE'); cls = 'text-success'; }
    pill.classList.remove('d-none');
    pill.replaceChildren(el('span', cls, text));
  };

  const draw = () => {
    const v = api.view();
    body.querySelectorAll('[data-wf-tip], .wf-flow-icon').forEach((e) => tips?.clear(e));
    headPill(v);
    body.replaceChildren(goodsBand(v), folksBand(v));
    footButtons();
  };

  function render() {
    if (block === null || hiring === undefined) return;
    const now = Date.now();
    if ((now >= lastDraw && now - lastDraw < DRAW_MS) || document.getElementById(CONTAINER_ID)?.classList.contains('d-none')) return;
    lastDraw = now;
    const show = unlocked();
    block.classList.toggle('d-none', !show);
    if (!show) return;
    try {
      // Redrawn only when something shown moved: a tooltip or a press stays where it is.
      const v = api.view();
      const sign = JSON.stringify([v.ready, v.head, all, hiring.level, hiring.workshops?.site(), v.goods.map((g) => [g.id, rate(g.made), rate(g.used), numbers.shortNumber(g.have), lasts(g).text]), v.folks.map((f) => { const folk = hiring.crew.byId(f.id); return [f.id, folk?.name, folk === undefined ? '' : hiring.portraitOf(folk), Math.round(f.work * 100), Math.round(f.change * 100), Math.round(f.full * 100), Math.round(f.wait * 100), f.item]; })]);
      if (sign === drawn) return;
      drawn = sign;
      draw();
    } catch (err) { log('production block not drawn', err); }
  }

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.flow = api;
    hiring.events.on('folkMade', ({ item, quantity, town }) => { if (town !== true && item?.id !== undefined) model.addMade(flow, item.id, quantity); });
    ['folkAssigned', 'folkFired'].forEach((name) => hiring.events.on(name, ({ folk }) => model.dropFolk(flow, folk?.id)));
  });
  ctx.onCharacterLoaded(() => { flow = model.createFlow(); drawn = ''; });
  return api;
}
