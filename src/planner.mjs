// The Production planner: pick an item and an amount an hour, see every step down to raw goods, who does it and how
// much of its time it takes, and have the amounts written into the crew's keep-in-stock lists. The sums are in
// planner-model.mjs, a Folk's pace in profit.mjs. It moves, hires and starts nobody. Game-facing.

const NOTICE = 'worker_folks:planner';
const FIRST_AMOUNT = 100;

export function install(ctx, { getHiring, model, keepModel, swalClass, popupDidRender, numbers, tips, keepFocus, pickerList }) {
  let hiring;
  const A = () => hiring.skillActions;
  const t = (key, vars) => (vars === undefined ? getLangString(`MOD_WF_PLANNER${key}`) : templateLangString(`MOD_WF_PLANNER${key}`, vars));
  const n = (value) => numberWithCommas(value);
  const rate = (v) => (v < 0.05 ? `<${formatFixed(0.1, 1)}` : v < 10 ? formatFixed(v, 1) : numbers.shortNumber(v));
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const picture = (src, cls) => {
    const i = el('img', cls);
    i.src = src ?? '';
    i.alt = '';
    return i;
  };
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const itemOf = (id) => game.items.getObjectByID(id);
  const nameOf = (id) => itemOf(id)?.name ?? id;
  const unlocked = () => (hiring?.level ?? 0) >= model.UNLOCK_LEVEL;
  const skills = () => game.skills.allObjects.filter((s) => A().kindOf(s) !== undefined && s.isUnlocked !== false && steady(s).length > 0);
  /** What a plan can count on: a vein that never fills up again gives no amount an hour. */
  const steady = (skill) => A().list(skill).filter((action) => !A().runsDry(action));
  const folkOn = (skill) => hiring.crew.bySkill(skill.id);
  const pctText = (x) => templateLangString('MOD_WF_PERCENT', { n: `${Math.ceil(x * 100 - 1e-9)}` });

  /** One reading of the crew: each item's makers, and each action's pace asked for once. */
  const book = () => {
    const makers = new Map();
    skills().forEach((skill) => steady(skill).forEach((action) => A().itemsOf(skill, action).forEach((item) => {
      if (!makers.has(item.id)) makers.set(item.id, []);
      makers.get(item.id).push({ skill, action });
    })));
    const paces = new Map();
    const recipe = ({ skill, action }) => {
      if (!paces.has(action)) {
        const p = hiring.paceOf(folkOn(skill), skill, action);
        paces.set(action, p === null || !(p.per > 0) ? null : { key: action.id, skillId: skill.id, action, per: p.per, inputs: p.inputs });
      }
      return paces.get(action);
    };
    /** The best maker of an item: a skill with a Folk first, one that uses nothing up before one that does, then the fastest. */
    const best = (id) => (makers.get(id) ?? []).map((m) => ({ m, r: recipe(m) })).filter((x) => x.r !== null)
      .sort((a, b) => (folkOn(b.m.skill) !== undefined) - (folkOn(a.m.skill) !== undefined) || (a.r.inputs.length > 0) - (b.r.inputs.length > 0) || b.r.per - a.r.per)[0]?.r ?? null;
    return { best, recipe };
  };

  const planOf = (goal, perHour, fromBank) => {
    const b = book();
    const id = A().itemOf(goal.skill, goal.action).id;
    return model.plan(id, perHour, (x) => (x === id ? b.recipe(goal) : b.best(x)), fromBank, (skillId) => {
      const skill = game.skills.getObjectByID(skillId);
      const folk = folkOn(skill);
      return folk === undefined ? 1 : A().limitOf(folk, skill);
    });
  };

  const holderOf = (skillId) => {
    const folk = hiring.crew.bySkill(skillId);
    if (folk === undefined || hiring.keep.skillFor(folk) === undefined) return undefined;
    return { folkId: folk.id, lines: hiring.keep.of(folk)?.lines ?? [], max: hiring.keep.maxFor(folk) };
  };

  const api = {
    unlocked,
    planOf,
    open: () => openPopup(),
  };

  // ---- The window ----------------------------------------------------------------

  /** What was planned last, kept while the game is open. */
  let last = null;

  const openPopup = () => {
    if (!unlocked()) return;
    const root = el('div', 'text-left wf-planner-pop');
    const list = skills();
    let skill = last?.goal.skill ?? list.find((s) => folkOn(s) !== undefined) ?? list[0];
    let goal = last?.goal ?? null;
    let amount = last?.amount ?? `${FIRST_AMOUNT}`;
    let fromBank = new Set(last?.fromBank ?? []);
    /** How many lists the last press of Write changed, until the plan is another one. */
    let wrote = 0;
    const listView = pickerList.state();
    const tipped = [];
    const tip = (e, content) => { tips?.set(e, content); tipped.push(e); };
    const clearTips = () => tipped.splice(0).forEach((e) => tips?.clear(e));
    const names = () => { try { if (Swal.isVisible()) popupDidRender?.(Swal.getPopup()); } catch { /* closed meanwhile */ } };
    const button = (cls, text, onclick) => {
      const b = el('button', `btn ${cls}`, text);
      b.type = 'button';
      b.onclick = onclick;
      return b;
    };

    const drawPick = () => {
      root.append(el('small', 'd-block text-center wf-subtle wf-gear-head', t('_HINT')));
      const row = el('div', 'wf-workshops-skills');
      list.forEach((s) => {
        const on = s === skill;
        const b = button(`${on ? 'btn-info' : 'btn-outline-info'} wf-workshops-skill`, undefined, () => { skill = s; listView.text = ''; draw(); });
        b.append(picture(s.media));
        b.setAttribute('aria-label', hiring.skillName(s));
        b.setAttribute('aria-pressed', `${on}`);
        tip(b, [{ media: s.media, text: hiring.skillName(s) }]);
        row.append(b);
      });
      const grid = el('div', 'wf-picker-grid');
      const tiles = [];
      steady(skill).forEach((action) => {
        const b = button('btn-outline-info wf-picker-item', undefined, () => {
          goal = { skill, action };
          fromBank = new Set();
          wrote = 0;
          draw();
        });
        b.append(picture(A().mediaOf(skill, action)));
        b.setAttribute('aria-label', A().nameOf(skill, action));
        const item = A().itemOf(skill, action);
        tip(b, [{ item }]);
        grid.append(b);
        tiles.push({ el: b, name: A().nameOf(skill, action) });
      });
      root.append(row, pickerList.build(listView, { grid, tiles, folds: false }).root);
      names();
    };

    const drawPlan = () => {
      const goalItem = A().itemOf(goal.skill, goal.action);
      const head = el('div', 'wf-planner-goal');
      // The amount is of the item, so the head names the item; a log's own name goes under it ("Coal Ore", "Firemaking · Teak Logs").
      const name = el('div', 'wf-min0');
      name.append(el('div', 'font-w700', goalItem.name));
      const by = A().byOf(goal.skill, goal.action);
      if (by !== '') name.append(el('small', 'd-block wf-subtle', `${hiring.skillName(goal.skill)}${getLangString('MOD_WF_DOT_SEP')}${by}`));
      name.dataset.noSkillNames = '';
      const icon = picture(goalItem.media, 'wf-queue-icon');
      tip(icon, [{ item: goalItem }]);
      head.append(icon, name, button('btn-sm btn-outline-info', t('_OTHER'), () => { listView.text = ''; skill = goal.skill; goal = null; draw(); }));
      const row = el('div', 'd-flex align-items-center justify-content-center flex-wrap wf-picker-qty-row mb-2');
      const qty = el('input', 'form-control wf-picker-qty');
      qty.type = 'text';
      qty.inputMode = 'numeric';
      qty.maxLength = 16;
      qty.value = amount;
      qty.setAttribute('aria-label', t('_AMOUNT'));
      row.append(el('span', 'font-w600', t('_AMOUNT')), qty);
      const out = el('div', 'wf-planner-out');
      const say = el('div', 'wf-workshops-say');
      root.append(head, row, say, out);

      const show = () => keepFocus(out, fill);
      const fill = () => {
        const q = keepModel.qtyOf(amount);
        out.querySelectorAll('*').forEach((e) => tips?.clear(e));
        out.replaceChildren();
        if (q.bad) {
          say.className = 'wf-workshops-say font-w600 text-warning';
          say.textContent = getLangString('MOD_WF_KEEP_AMOUNT_BAD').replace('${max}', n(keepModel.QTY_MAX));
          return;
        }
        last = { goal, amount, fromBank };
        const plan = planOf(goal, q.qty, fromBank);
        if (plan.steps.length === 0) {
          say.className = 'wf-workshops-say font-w600 text-warning';
          say.textContent = t('_NO_PACE');
          return;
        }
        const busiest = Object.entries(plan.loads).sort((a, b) => b[1] - a[1])[0];
        const over = busiest[1] > 1;
        const who = (skillId) => hiring.crew.bySkill(skillId)?.name ?? hiring.skillName(game.skills.getObjectByID(skillId));
        const most = Math.max(1, Math.floor(plan.most));
        say.className = `wf-workshops-say font-w600 ${over ? 'text-warning' : 'text-success'}`;
        const slow = plan.most < 1;
        say.textContent = over && slow ? t('_OVER_SLOW', { name: who(busiest[0]) }) : over ? t('_OVER', { name: who(busiest[0]), count: n(most) }) : t('_FITS', { name: who(busiest[0]), percent: pctText(busiest[1]) });
        if (over && !slow) {
          const set = button('btn-sm btn-outline-info wf-planner-most', t('_SET_MOST', { count: n(most) }), () => { amount = `${most}`; qty.value = amount; wrote = 0; show(); });
          out.append(set);
        }
        const steps = el('div', 'wf-band wf-planner-steps');
        steps.append(el('div', 'wf-band-head', t('_STEPS')));
        plan.steps.forEach((s) => {
          const sk = game.skills.getObjectByID(s.skillId);
          const folk = folkOn(sk);
          const r = el('div', 'wf-queue-row wf-planner-row');
          const icon = picture(itemOf(s.id)?.media, 'wf-queue-icon');
          tip(icon, [{ item: itemOf(s.id) }]);
          const text = el('div', 'wf-min0');
          const top = el('span', 'wf-keep-top');
          const label = el('span', 'font-w600', nameOf(s.id));
          label.dataset.noSkillNames = '';
          top.append(label, el('span', 'wf-keep-amount', t('_RATE', { count: rate(s.perHour) })));
          const does = el('small', `d-block${folk === undefined ? ' font-w600 text-warning' : ' wf-subtle'}`);
          does.textContent = folk === undefined ? t('_NOBODY', { skill: hiring.skillName(sk) }) : t('_LOAD', { name: folk.name, percent: pctText(s.load) });
          text.append(top, does);
          // It may not work this step: your level for its tier, the ground it stands on.
          const why = folk === undefined ? '' : A().withAction(sk, A().find(sk, s.key), () => hiring.shortRefusal(folk, sk)).text;
          if (why !== '') text.append(el('small', 'd-block font-w600 text-warning', why));
          r.append(icon, text);
          if (s.id !== goalItem.id) r.append(button('btn-sm btn-outline-info', t('_FROM_BANK'), () => { fromBank = new Set([...fromBank, s.id]); wrote = 0; show(); }));
          steps.append(r);
        });
        out.append(steps);

        if (plan.bank.length > 0) {
          const bank = el('div', 'wf-band wf-planner-steps');
          bank.append(el('div', 'wf-band-head', t('_BANK')));
          plan.bank.forEach((b) => {
            const r = el('div', 'wf-queue-row wf-planner-row');
            const icon = picture(itemOf(b.id)?.media, 'wf-queue-icon');
            tip(icon, [{ item: itemOf(b.id) }]);
            const text = el('div', 'wf-min0');
            const top = el('span', 'wf-keep-top');
            const label = el('span', 'font-w600', nameOf(b.id));
            label.dataset.noSkillNames = '';
            top.append(label, el('span', 'wf-keep-amount', t('_RATE', { count: rate(b.perHour) })));
            text.append(top, el('small', 'd-block wf-subtle', templateLangString('MOD_WF_PICKER_IN_BANK', { count: n(game.bank.getQty(itemOf(b.id))) })));
            r.append(icon, text);
            if (fromBank.has(b.id)) r.append(button('btn-sm btn-outline-info', t('_MAKE'), () => { fromBank = new Set([...fromBank].filter((x) => x !== b.id)); wrote = 0; show(); }));
            bank.append(r);
          });
          out.append(bank);
        }

        const mergeNow = () => model.merge(model.amounts(plan.steps, keepModel.QTY_MAX), holderOf);
        /** Lists that are not like this yet: another amount or item, or switched off. */
        const toWrite = (m) => m.writes.filter((w) => {
          const keep = hiring.keep.of(hiring.crew.byId(w.folkId));
          return keep?.on !== true || keep.lines.length !== w.lines.length || w.lines.some((l, i) => l.id !== keep.lines[i].id || l.qty !== keep.lines[i].qty);
        });
        const merged = mergeNow();
        const write = el('div', 'wf-band wf-planner-steps');
        write.append(el('div', 'wf-band-head', getLangString('MOD_WF_KEEP')));
        const label = (skillId, key) => { const s = game.skills.getObjectByID(skillId); return A().goodsOf(s, A().find(s, key)); };
        merged.writes.forEach((w) => {
          const line = el('div', 'wf-planner-write');
          const goods = el('span', '', w.added.map((a) => templateLangString('MOD_WF_NAME_QTY', { name: label(w.skillId, a.id), qty: n(a.qty) })).join(getLangString('MOD_WF_LIST_SEP')));
          goods.dataset.noSkillNames = '';
          line.append(el('span', 'font-w600', hiring.crew.byId(w.folkId).name), goods);
          write.append(line);
        });
        const full = merged.left.filter((l) => l.why === 'full');
        full.forEach((l) => write.append(el('small', 'd-block font-w600 text-warning', t('_LEFT_FULL', { item: label(l.skillId, l.key), name: who(l.skillId) }))));
        if (merged.writes.length === 0 && full.length === 0) write.append(el('small', 'd-block font-w600 text-warning', t('_WRITE_NONE')));
        write.append(el('small', 'd-block wf-subtle', t('_WRITE_HINT', { way: `${model.WAY_HOURS}`, goal: `${model.GOAL_HOURS}` })));
        out.append(write);
        const foot = el('div', 'wf-workshops-foot');
        const go = button('btn-success wf-picker-equip', t('_WRITE'), () => {
          const lists = toWrite(mergeNow());
          // A list you had paused goes on: its Folk is part of the plan.
          lists.forEach((w) => hiring.keep.set(hiring.crew.byId(w.folkId), { lines: w.lines, on: true }));
          game.notifications.createSuccessNotification(NOTICE, t('_WROTE', { count: `${lists.length}` }), hiring.media);
          wrote = lists.length;
          show();
          // The pressed button is off now: a second Enter must not land on the plan's own buttons.
          Swal.getCloseButton()?.focus({ preventScroll: true });
        });
        go.disabled = toWrite(merged).length === 0;
        // A grey button says why: these are written. Nobody is started: who stands still is named.
        if (go.disabled && merged.writes.length > 0) {
          out.append(el('div', 'wf-workshops-say font-w600 text-success', wrote > 0 ? t('_WROTE', { count: `${wrote}` }) : t('_WRITTEN')));
          const still = merged.writes.map((w) => hiring.crew.byId(w.folkId)).filter((f) => !hiring.isWorking(f) && hiring.keep.of(f)?.wait === null);
          if (still.length > 0) out.append(el('div', 'wf-workshops-say font-w600 text-warning', t('_IDLE', { names: still.map((f) => f.name).join(getLangString('MOD_WF_LIST_SEP')) })));
        }
        foot.append(go);
        out.append(foot);
        names();
      };
      qty.addEventListener('input', () => { amount = qty.value; wrote = 0; show(); });
      show();
    };

    const draw = () => keepFocus(root, build);
    const build = () => {
      clearTips();
      root.replaceChildren();
      if (goal === null) drawPick();
      else drawPlan();
    };
    draw();
    SwalLocale.fire({
      didRender: popupDidRender,
      title: esc(t('')),
      html: root,
      showConfirmButton: false,
      showCloseButton: true,
      willClose: () => clearTips(),
      customClass: swalClass({ popup: 'wf-ui wf-tool wf-pic wf-queue-popup wf-planner-popup' }),
    });
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.planner = api;
  });
  ctx.onCharacterLoaded(() => { last = null; });
  return api;
}
