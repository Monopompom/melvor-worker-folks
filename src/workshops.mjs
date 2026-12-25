// Workshops on the game side: what each skill's workshop is at, the one open site and what the crew made for it, what
// a level gives the Folk working there (keep.mjs asks for the changeover and the extra item, room.mjs for the hours),
// and the window that opens, closes and builds them. The rules are in workshops-model.mjs. Game-facing.

const NOTICE = 'worker_folks:workshops';
const REFRESH_MS = 1000;

export function install(ctx, { getHiring, model, data, swalClass, popupDidRender, time, tips, keepFocus, log }) {
  let hiring;
  const A = () => hiring.skillActions;
  const t = (key, vars) => (vars === undefined ? getLangString(`MOD_WF_WORKSHOPS${key}`) : templateLangString(`MOD_WF_WORKSHOPS${key}`, vars));
  const n = (value) => numberWithCommas(value);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const itemOf = (id) => game.items.getObjectByID(id);
  const skillOf = (id) => game.skills.getObjectByID(id);
  const skillName = (id) => { const s = skillOf(id); return s === undefined ? id : hiring.skillName(s); };

  const state = () => hiring.crew.workshops;
  const levelOf = (skillId) => state().levels[skillId] ?? 0;
  const billOf = (skillId) => model.nextBill(data, skillId, levelOf(skillId), (id) => itemOf(id) !== undefined);
  const siteBill = () => (state().site === null ? null : billOf(state().site.skillId));
  /** item id → every item its action makes, for goods that come in several (built once: the data never changes). */
  let kin = null;
  /** The item and what counts as it: a perfect dish, another tier of the potion. The item itself first. */
  const familyOf = (id) => {
    if (kin === null) {
      kin = new Map();
      skills().map(skillOf).forEach((s) => s.actions.allObjects.forEach((a) => {
        const items = A().itemsOf(s, a);
        if (items.length > 1) items.forEach((i) => kin.set(i.id, items.map((o) => o.id)));
      }));
    }
    return [id, ...(kin.get(id) ?? []).filter((o) => o !== id)];
  };
  const bankOf = (id) => familyOf(id).reduce((sum, o) => sum + game.bank.getQty(itemOf(o)), 0);
  const progressOf = (bill, made) => model.progress(bill, made, bankOf, game.gp.amount);
  const unlocked = () => (hiring?.level ?? 0) >= model.HIRING_LEVELS[0];
  /** In the game's own order, as the planner lists them. */
  const skills = () => game.skills.allObjects.map((s) => s.id).filter((id) => data[id] !== undefined);
  const changed = (skillId, what) => {
    hiring.renderQueue.folks = true;
    hiring.events.emit('workshopChanged', { skillId, what });
  };

  const api = {
    unlocked,
    levelOf,
    /** keep.mjs: more goods the skill's Folk may keep, and a changeover's length as a share of its tier's. */
    extraLines: (skillId) => model.extraLines(levelOf(skillId)),
    changeFactor: (skillId) => model.changeFactor(levelOf(skillId)),
    /** room.mjs: hours the workshop adds to the room of the Folk working there. */
    roomHours: (folk) => (folk?.job == null && typeof folk?.skillId === 'string' ? model.roomHours(levelOf(folk.skillId)) : 0),
    /** The open site: { skillId, level, ready, percent } or null. */
    site() {
      const { site } = state();
      const bill = siteBill();
      if (site === null || bill === null) return null;
      const p = progressOf(bill, site.made);
      const percent = Math.floor((p.items.reduce((s, i) => s + i.made / i.qty, 0) / p.items.length) * 100);
      return { skillId: site.skillId, level: bill.level, ready: p.ready, percent };
    },
    /** Opens a skill's next site. False while another is open, the level is locked or there is nothing to build. */
    openSite(skillId) {
      const bill = billOf(skillId);
      if (bill === null || state().site !== null || hiring.level < bill.hiring) return false;
      hiring.crew.workshops = { ...state(), site: { skillId, made: {} } };
      log(`workshop: site for ${skillId} ${bill.level}`);
      changed(skillId, 'open');
      return true;
    },
    closeSite() {
      const { site } = state();
      if (site === null) return;
      hiring.crew.workshops = { ...state(), site: null };
      changed(site.skillId, 'close');
    },
    /** Builds the open site: its goods and GP go. False when something is missing now. */
    build() {
      const { site, levels } = state();
      const bill = siteBill();
      if (site === null || bill === null || hiring.level < bill.hiring || !progressOf(bill, site.made).ready) return false;
      bill.items.forEach(({ id, qty }) => {
        let left = qty;
        familyOf(id).forEach((o) => {
          const take = Math.min(left, game.bank.getQty(itemOf(o)));
          if (take > 0) game.bank.removeItemQuantity(itemOf(o), take, true);
          left -= take;
        });
      });
      game.gp.remove(bill.gp);
      hiring.crew.workshops = { site: null, levels: { ...levels, [site.skillId]: bill.level } };
      log(`workshop: ${site.skillId} is level ${bill.level}`);
      changed(site.skillId, 'built');
      return true;
    },
    open: (skillId) => openPopup(skillId),
  };

  const onMade = ({ skill, item, quantity, town }) => {
    const { site } = state();
    if (site === null || town === true || item === undefined) return;
    // What a thief picks up was made by someone else.
    if (typeof Thieving === 'function' && skill instanceof Thieving) return;
    const bill = siteBill();
    if (bill === null) return;
    const id = familyOf(item.id).find((o) => bill.items.some((i) => i.id === o));
    if (id === undefined) return;
    const made = model.count(site.made, bill, id, quantity);
    if (made === site.made) return;
    const before = progressOf(bill, site.made).allMade;
    site.made = made;
    if (!before && progressOf(bill, made).allMade) {
      changed(site.skillId, 'made');
      if (game._isInOnlineLoop === true) game.notifications.createSuccessNotification(NOTICE, t('_MADE_NOTICE', { skill: skillName(site.skillId) }), hiring.media);
    }
  };
  // ---- The window ----------------------------------------------------------------

  const openPopup = (first) => {
    if (!unlocked()) return;
    const root = el('div', 'text-left wf-workshops-pop');
    const list = skills();
    let picked = first ?? state().site?.skillId ?? hiring.crew.all.find((f) => list.includes(f.skillId))?.skillId ?? list[0];
    let asking = false;
    const tipped = [];
    const tip = (e, content) => { tips?.set(e, content); tipped.push(e); };
    const clearTips = () => tipped.splice(0).forEach((e) => tips?.clear(e));
    const names = () => { try { if (Swal.isVisible()) popupDidRender?.(Swal.getPopup()); } catch { /* closed meanwhile */ } };
    let follow = () => {};
    const button = (cls, text, onclick) => {
      const b = el('button', `btn ${cls}`, text);
      b.type = 'button';
      b.onclick = onclick;
      return b;
    };
    const effects = (level) => {
      const g = model.gains(level);
      const parts = [t('_CHANGE', { percent: `${g.change}` }), t('_ROOM', { hours: templateLangString('MOD_WF_HOURS_SHORT', { hours: time.hoursText(g.room) }) })];
      const lines = model.extraLines(level);
      if (lines > 0) parts.push(t('_LINES', { count: `${lines}` }));
      return parts;
    };

    const draw = () => keepFocus(root, build);
    const build = () => {
      clearTips();
      root.replaceChildren();
      const grid = el('div', 'wf-workshops-skills');
      list.forEach((id) => {
        const skill = skillOf(id);
        const on = id === picked;
        const b = button(`${on ? 'btn-info' : 'btn-outline-info'} wf-workshops-skill`, undefined, () => { picked = id; asking = false; draw(); });
        const img = el('img');
        img.src = skill.media;
        img.alt = '';
        b.append(img, el('small', '', `${levelOf(id)} / ${model.LEVELS}`));
        b.setAttribute('aria-label', templateLangString('MOD_WF_LABEL_VALUE', { label: hiring.skillName(skill), value: t('_LEVEL_OF', { level: `${levelOf(id)}`, max: `${model.LEVELS}` }) }));
        b.setAttribute('aria-pressed', `${on}`);
        b.classList.toggle('wf-workshops-site', state().site?.skillId === id);
        tip(b, [{ media: skill.media, text: hiring.skillName(skill) }, t('_LEVEL_OF', { level: `${levelOf(id)}`, max: `${model.LEVELS}` }), ...(state().site?.skillId === id ? [t('_SITE_OPEN')] : [])]);
        grid.append(b);
      });
      root.append(grid);

      const level = levelOf(picked);
      const now = el('div', 'wf-band');
      const head = el('div', 'wf-workshops-head');
      head.dataset.noSkillNames = ''; // its big icon is there already
      const img = el('img', 'skill-icon-sm');
      img.src = skillOf(picked).media;
      img.alt = '';
      head.append(img, el('span', 'font-w700', skillName(picked)), el('span', 'badge badge-info', t('_LEVEL_OF', { level: `${level}`, max: `${model.LEVELS}` })));
      now.append(head);
      const gives = (label, l) => {
        const row = el('div', 'wf-workshops-gives');
        row.append(el('span', 'wf-subtle', label));
        const says = el('span', 'font-w600');
        // A line never ends on the dot: it goes down with what follows. The Japanese one has no space and may not start a
        // line, so it stays with what came before.
        const sep = getLangString('MOD_WF_DOT_SEP');
        const spaced = sep !== sep.trimStart();
        effects(l).forEach((x, i, all) => {
          if (i > 0) says.append(spaced ? ' ' : document.createElement('wbr'));
          says.append(el('span', 'text-nowrap', `${spaced && i > 0 ? sep.trimStart() : ''}${x}${!spaced && i < all.length - 1 ? sep : ''}`));
        });
        row.append(says);
        return row;
      };
      if (level > 0) now.append(gives(t('_NOW'), level));
      if (level < model.LEVELS) now.append(gives(t('_AT_LEVEL', { level: `${level + 1}` }), level + 1));
      root.append(now);
      follow = () => {};

      const bill = billOf(picked);
      const { site } = state();
      const mine = site?.skillId === picked;
      const foot = el('div', 'wf-workshops-foot');
      const say = el('div', 'wf-workshops-say');
      /** The two buttons of the question a Close asks first: the count is gone for good. */
      const closeAsk = () => [
        button('btn-danger', t('_CLOSE'), () => { api.closeSite(); asking = false; draw(); }),
        button('btn-outline-info', getLangString('MOD_WF_BUTTON_CANCEL'), () => { asking = false; draw(); }),
      ];
      const amber = (text) => { say.className = 'wf-workshops-say font-w600 text-warning'; say.textContent = text; };
      if (level >= model.LEVELS) {
        say.classList.add('text-success', 'font-w600');
        say.textContent = t('_FINISHED');
        root.append(say);
        names();
        return;
      }
      if (bill === null) {
        amber(t(asking ? '_CLOSE_TEXT' : '_FULL_GAME'));
        root.append(say);
        // A site left open from before: it can still be closed, or no other could open.
        if (mine) {
          foot.append(...(asking ? closeAsk() : [button('btn-outline-danger', t('_CLOSE'), () => { asking = true; draw(); })]));
          root.append(foot);
        }
        names();
        return;
      }
      const rows = [];
      const box = el('div', 'wf-band wf-workshops-bill');
      box.dataset.noSkillNames = '';
      bill.items.forEach(({ id }) => {
        const item = itemOf(id);
        const row = el('div', 'wf-queue-row wf-workshops-row');
        const icon = el('img', 'wf-queue-icon');
        icon.src = item.media;
        icon.alt = '';
        tip(icon, [{ item }]);
        const text = el('div', 'wf-min0');
        const top = el('span', 'wf-keep-top');
        const amount = el('span', 'wf-keep-amount');
        top.append(el('span', 'font-w600', item.name), amount);
        const track = el('div', 'progress wf-room-bar');
        const bar = el('div', '');
        track.append(bar);
        const note = el('small', 'd-block');
        text.append(top, track, note);
        row.append(icon, text);
        box.append(row);
        rows.push({ id, amount, bar, note });
      });
      const gpRow = el('div', 'wf-queue-row wf-workshops-row');
      const coin = el('img', 'wf-queue-icon');
      coin.src = game.gp.media;
      coin.alt = '';
      const gpText = el('div', 'wf-keep-top');
      const gpShort = el('span', 'wf-keep-amount font-w600 text-warning');
      gpText.append(el('span', 'font-w600', t('_GP', { gp: n(bill.gp) })), gpShort);
      gpRow.append(coin, gpText);
      box.append(gpRow);
      root.append(box, say, foot);

      const locked = hiring.level < bill.hiring;
      let main;
      if (asking) {
        amber(t('_CLOSE_TEXT'));
        foot.append(...closeAsk());
      } else if (mine) {
        main = button('btn-success wf-picker-equip', t('_BUILD'), () => {
          if (api.build()) game.notifications.createSuccessNotification(NOTICE, t('_BUILT_NOTICE', { skill: skillName(picked), level: `${levelOf(picked)}` }), hiring.media);
          draw();
        });
        foot.append(main, button('btn-outline-danger', t('_CLOSE'), () => { asking = true; draw(); }));
      } else {
        main = button('btn-success wf-picker-equip', t('_OPEN'), () => { api.openSite(picked); draw(); });
        main.disabled = locked || site !== null;
        foot.append(main);
        if (locked) amber(hiring.levels.lockText(bill.hiring));
        else if (site !== null) amber(t('_OTHER', { skill: skillName(site.skillId) }));
        else { say.className = 'wf-workshops-say wf-subtle'; say.textContent = t('_RULE'); }
      }
      follow = () => {
        const p = progressOf(bill, mine ? state().site?.made ?? {} : {});
        p.items.forEach((i, at) => {
          const r = rows[at];
          r.amount.textContent = mine ? t('_MADE', { made: n(i.made), want: n(i.qty) }) : n(i.qty);
          const pct = Math.floor((i.made / i.qty) * 100);
          r.bar.className = `progress-bar ${pct >= 100 ? 'bg-success' : 'bg-info'}`;
          r.bar.style.width = `${pct}%`;
          r.bar.parentElement.classList.toggle('d-none', !mine);
          const short = mine && i.made >= i.qty && i.bank < i.qty;
          r.note.className = short ? 'd-block font-w600 text-warning' : 'd-none';
          r.note.textContent = short ? t('_BANK_SHORT', { count: n(i.bank) }) : '';
        });
        gpShort.textContent = mine && p.gpShort > 0 ? t('_GP_SHORT', { gp: n(p.gpShort) }) : '';
        if (mine && !asking) {
          main.disabled = !p.ready || locked;
          say.className = `wf-workshops-say ${p.ready ? 'font-w600 text-success' : 'wf-subtle'}`;
          say.textContent = p.ready ? t('_READY') : t('_RULE');
        }
      };
      follow();
      names();
    };
    draw();
    const shape = () => JSON.stringify([state().site?.skillId ?? null, state().levels, hiring.level]);
    let drawn = shape();
    let shown = false;
    const timer = setInterval(() => {
      if (!root.isConnected) {
        // Another popup took its place, which closes this one without a word.
        if (shown) { clearInterval(timer); clearTips(); }
        return;
      }
      shown = true;
      const s = shape();
      if (s !== drawn) { drawn = s; draw(); } else follow();
    }, REFRESH_MS);
    SwalLocale.fire({
      didRender: popupDidRender,
      title: esc(t('')),
      html: root,
      showConfirmButton: false,
      showCloseButton: true,
      willClose: () => { clearInterval(timer); clearTips(); },
      customClass: swalClass({ popup: 'wf-ui wf-tool wf-pic wf-queue-popup wf-workshops-popup' }),
    });
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.workshops = api;
    hiring.events.on('folkMade', onMade);
  });
  return api;
}
