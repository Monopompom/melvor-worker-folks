// Offline progress for delegated skills. The engine's offline loop runs
// Game.tick, which (patched in delegation.mjs) already ticks delegated skills.
// This module: opens the summary modal when only Folks were working, adds the
// crew's lines to the summary, and emits `offlineTicks` for later timers.

/** Names in the line of what needs you, before the rest is a count. */
const NAMES_MAX = 3;

export function install(ctx, { getHiring, time, numbers, log }) {
  let hiring;
  /** Per offline session: actions completed and skills released, by skill id; wages paid, by currency id. */
  const blank = (active) => ({ actions: new Map(), names: new Map(), released: new Set(), died: [], debts: new Map(), struck: [], walkouts: [], walkedOut: new Set(), traits: [], lessons: new Map(), settled: new Map(), taken: new Map(), wages: new Map(), wageMs: new Map(), orders: [], told: [], refills: new Map(), refillOut: [], supplied: new Map(), active });
  let tracker = blank(false);
  const reset = () => { tracker = blank(true); };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    /** A notice's words for Welcome Back, for what happens while nobody sees notices: { kind, text, icon }. */
    hiring.tellAway = (told) => {
      if (!tracker.active) return;
      tracker.told.push(told);
      needSummary();
    };
    /** What a strike that settled itself took from your bank while you were away: coins by currency id, goods as { id, qty }. */
    hiring.settledAway = (folk, parts, items = []) => {
      if (!tracker.active) return;
      const sums = tracker.settled.get(folk.id) ?? new Map();
      Object.entries(parts).forEach(([id, amount]) => sums.set(id, (sums.get(id) ?? 0) + amount));
      tracker.settled.set(folk.id, sums);
      const goods = tracker.taken.get(folk.id) ?? new Map();
      items.forEach(({ id, qty }) => goods.set(id, (goods.get(id) ?? 0) + qty));
      tracker.taken.set(folk.id, goods);
    };
  });

  /** The game's summary popup, headed by a Folk's skill: the game makes its own only when you were doing something. */
  const openSummary = (info, skill) => {
    info.action = skill;
    const offlineProgress = createElement('offline-progress');
    addModalToQueue({
      title: getLangString('MISC_STRING_3'),
      html: offlineProgress,
      imageUrl: hiring.media,
      imageWidth: 64,
      imageHeight: 64,
      imageAlt: getLangString('CHARACTER_SELECT_88'),
      allowOutsideClick: false,
      allowEscapeKey: false,
    });
    info.offlineProgress = offlineProgress;
  };

  /**
   * Nobody at work when you left, and something to tell since (a Folk started, a run to town was paid, an order came
   * in): the popup is made then. The popups wait for the end of the catch-up.
   */
  const needSummary = (skill) => {
    const info = game._offlineInfo;
    if (info === undefined || info.action !== undefined || info.offlineProgress !== undefined) return;
    skill?.createOfflineSnapshot?.();
    openSummary(info, skill ?? hiring);
  };

  // Summary modal when the main slot is idle but Folks are working.
  ctx.patch(Game, 'enterOfflineLoop').after(function () {
    if (hiring === undefined) return;
    reset();
    // What each currency held when you left: if the wages are all you spent, Welcome Back's line skips the sum the
    // game's own "You spent" line has just given.
    tracker.startAmounts = new Map((this.currencies?.allObjects ?? []).map((c) => [c.id, c.amount]));
    hiring.delegated.forEach((skill) => skill.createOfflineSnapshot?.());
    const info = this._offlineInfo;
    if (info.action !== undefined) return;
    const [first] = hiring.delegated;
    if (first !== undefined) openSummary(info, first);
    // Only Folks on jobs: their wages and refills are to be told too.
    else if ((hiring.jobs?.runningCount ?? 0) > 0) openSummary(info, hiring);
  });

  let exiting;
  ctx.patch(Game, 'exitOfflineLoop').before(function () {
    exiting = this._offlineInfo;
  });
  ctx.patch(Game, 'exitOfflineLoop').after(function () {
    if (hiring === undefined || exiting === undefined) return;
    const info = exiting;
    exiting = undefined;
    const ms = info.timeProcessed;
    const ticks = Math.floor(ms / TICK_INTERVAL);
    tracker.active = false;
    hiring.events.emit('offlineTicks', { ticks, ms });
    if (info.offlineProgress === undefined || (tracker.actions.size === 0 && tracker.released.size === 0 && tracker.died.length === 0 && tracker.debts.size === 0 && tracker.struck.length === 0 && tracker.walkouts.length === 0 && tracker.traits.length === 0 && tracker.lessons.size === 0 && tracker.wages.size === 0 && tracker.orders.length === 0 && tracker.told.length === 0 && tracker.refills.size === 0 && tracker.refillOut.length === 0 && tracker.supplied.size === 0 && !hiring.crew.all.some((f) => (hiring.room?.heldList(f).length ?? 0) > 0))) return;
    const container = info.offlineProgress.messageContainer;
    if (container === undefined) return;
    // Welcome Back lines in the game's own style (scan C-08, C-09, C-10, build .112):
    // h5 600 like the game's, the skill's icon just before the skill's name (the user, .114: an icon at the front of
    // a wrapped line sat apart from it), a gain green, what was lost or owed red, and the advice on its own plain line
    // under it.
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    /** The language line as HTML, the marked values in their colour. */
    const fill = (key, vars, marks = {}, media) => {
      // In brackets, "(Woodcutting)": the icon's 4 px margin after "(" is matched before ")" (the user, 20 Oct 2026).
      const raw = getLangString(key);
      const boxed = media !== undefined && raw.includes('(${skill})');
      const values = Object.fromEntries(Object.entries(vars)
        .map(([k, v]) => [k, k === 'skill' && media ? icon(media, v, boxed) : marks[k] ? `<span class="${marks[k]}">${esc(v)}</span>` : esc(v)]));
      if (!boxed) return templateLangString(key, values);
      // The brackets, the icon and the name never wrap apart (the user, build .194: "( [icon] Crafting )" broke after
      // the "("): the whole "(…)" goes in one no-wrap span.
      values.skill = `<span class="text-nowrap">(${values.skill})</span>`;
      return raw.replace('(${skill})', '${skill}').replace(/\$\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m));
    };
    /** The skill's name with its icon in front: icon, a plain space, the name, as the game writes "8 [icon] Normal Logs"
     *  (no margin class), kept together on one line. */
    const icon = (media, name, boxed = false) => `<span class="text-nowrap${boxed ? ' pr-1' : ''}"><img class="skill-icon-xs" src="${media}" alt=""> ${esc(name)}</span>`;
    /** The lines behind the caret, and what needs you by kind: whose names, for the one line shown under the summary. */
    const lines = [];
    const calls = new Map();
    const call = (key, tone, name) => {
      if (!calls.has(key)) calls.set(key, { tone, names: new Set() });
      calls.get(key).names.add(name);
    };
    const describe = (skillId) => {
      const folk = hiring.crew.bySkill(skillId);
      const skill = this.skills.getObjectByID(skillId);
      // Its Folk may have died or left since: the one that did the work.
      return { name: folk?.name ?? tracker.names.get(skillId) ?? '?', skill: skill !== undefined ? hiring.skillName(skill) : skillId, media: skill?.media };
    };
    const currencyOf = (id) => this.currencies.getObjectByID(id);
    const goods = (items) => [...items.values()].map(({ item, qty }) => templateLangString('MOD_WF_QTY_ITEM', { qty: numberWithCommas(qty), item: item.name })).join(getLangString('MOD_WF_LIST_SEP'));
    /** A picture at the front of a line. */
    const pic = (media) => (media ? `<span class="text-nowrap"><img class="skill-icon-xs" src="${media}" alt=""></span> ` : '');
    const died = (folk) => tracker.died.some((d) => d.folk === folk);

    // A skill a strike or a death released already has its own line: no "stopped" for it (C-10).
    const explained = new Set([...tracker.struck.map((t) => t.skillId), ...tracker.died.map((t) => t.skillId), ...tracker.walkedOut]);
    // A Folk stopped by a full room or haul: its work line says so, no second "holds …" line for it (build .204).
    const stoppedFull = new Set();
    /** The name of the first input of the Folk's recipe your bank can't cover one action of. */
    const lackOf = (folk) => {
      const input = hiring.room?.inputsOf?.(folk)?.perAction?.find(({ id, qty }) => this.bank.getQty(this.items.getObjectByID(id)) < qty);
      return input === undefined ? undefined : this.items.getObjectByID(input.id)?.name;
    };
    /** Why the Folk of a skill is no longer at work: { why, stopped }, or undefined with nothing to say. */
    const whyIdle = (skillId) => {
      if (!tracker.released.has(skillId) || explained.has(skillId)) return undefined;
      // Delegated again by now: the skill went from one Folk to another (Voyage's walker taking it over), not stopped.
      const skill = this.skills.getObjectByID(skillId);
      if (skill !== undefined && hiring.isDelegated(skill)) return undefined;
      const folk = hiring.crew.bySkill(skillId);
      // Nobody holds it any more, or its Folk is on its way to town with a commission's goods: nothing stopped.
      if (folk === undefined || hiring.commissions?.onRun?.(folk) === true) return undefined;
      // It waits on its stock list and starts by itself: nothing to say with all in stock, else what it waits for.
      if (hiring.keep?.running(folk) === true && hiring.keep.of(folk).wait !== null) return hiring.keep.allFull(folk) ? undefined : { why: hiring.keep.waitText(folk), stopped: false };
      // Stopped by a full bank and room (build .151), or out of its own stock (build .152): that reason, not "out of
      // materials". On another mod's haul (API v10) a full room is a full haul.
      const full = hiring.room?.isFull(folk) === true;
      if (full) stoppedFull.add(folk.id);
      // The first input its recipe lacks, or what the mod stopped it for, says more than "out of materials or interrupted".
      if (!full && hiring.room?.isDry(folk) !== true) {
        const lack = lackOf(folk);
        if (lack !== undefined) return { why: templateLangString('MOD_WF_OFFLINE_STOPPED_OUT_WHY', { item: lack }), stopped: true };
        const note = hiring.stopNotes?.get(folk.id);
        if (note?.skillId === skillId) return { why: note.text, stopped: true };
      }
      const key = full ? (hiring.room?.onHaul(folk) === true ? 'HAUL_' : 'ROOM_') : hiring.room?.isDry(folk) === true ? 'DRY_' : '';
      return { why: getLangString(`MOD_WF_OFFLINE_STOPPED_${key}WHY`), stopped: true };
    };
    // One line a Folk: what it did, and why it no longer works.
    let actions = 0;
    new Set([...tracker.actions.keys(), ...tracker.released]).forEach((skillId) => {
      const count = tracker.actions.get(skillId) ?? 0;
      actions += count;
      const idle = whyIdle(skillId);
      if (count === 0 && idle === undefined) return;
      const d = describe(skillId);
      const tone = idle?.stopped === true ? 'text-danger' : '';
      if (idle?.stopped === true) call('MOD_WF_KEEP_STOPPED', 'text-warning', d.name);
      if (count === 0) { lines.push(fill('MOD_WF_OFFLINE_WAITS', { name: d.name, skill: d.skill, why: idle.why }, { why: tone }, d.media)); return; }
      const work = fill(count === 1 ? 'MOD_WF_OFFLINE_LINE_ONE' : 'MOD_WF_OFFLINE_LINE', { name: d.name, skill: d.skill, count: numberWithCommas(count) }, { count: 'text-success' }, d.media);
      lines.push(idle === undefined ? work : `${work}${getLangString('MOD_WF_LIST_SEP')}<span class="${tone}">${esc(idle.why)}</span>`);
    });
    // The wages paid while you were away, one line a currency, its icon before the amount (the game's own "You spent"
    // line says the total without the reason); the hours as the Payroll band writes them (the user, 22 Oct 2026): the
    // Folks' hours of work in that currency (build .151), not the time away, which a Folk that stopped didn't work.
    tracker.wages.forEach((amount, currencyId) => {
      const currency = currencyOf(currencyId);
      const paid = numberWithCommas(Math.floor(amount));
      const worked = (tracker.wageMs.get(currencyId) ?? 0) / 3600000;
      // A few minutes of work read "<0.1", never "0.0" (as the room's band).
      const hours = time.workHoursText(worked);
      // What was paid is a loss, red as the game's own "You spent" line (the UI review, 7 Dec 2026); kept in full.
      const spent = `<span class="text-nowrap">${currency?.media ? `<img class="skill-icon-xs" src="${currency.media}" alt=""> ` : ''}<span class="text-danger">${esc(paid)}</span></span>`;
      const before = tracker.startAmounts?.get(currencyId);
      const allSpent = before !== undefined && currency !== undefined && Math.abs((before - currency.amount) - Math.floor(amount)) <= 1;
      lines.push(allSpent
        ? templateLangString('MOD_WF_OFFLINE_WAGES_ALL', { currency: esc(currency?.name ?? currencyId), hours })
        : templateLangString('MOD_WF_OFFLINE_WAGES', { amount: spent, currency: esc(currency?.name ?? currencyId), hours }));
    });
    // A job's work (the Quartermaster): what each Folk refilled, one line a Folk, and what ran out in your bank, red.
    tracker.refills.forEach(({ folk, items }) => {
      const job = hiring.jobs?.of(folk);
      lines.push(fill('MOD_WF_OFFLINE_REFILLED', { name: folk.name, skill: job?.name ?? '', items: goods(items) }, { items: 'text-success' }, job?.media));
    });
    tracker.refillOut.forEach(({ folk, item }) => {
      const job = hiring.jobs?.of(folk);
      call('MOD_WF_OFFLINE_OUT', 'text-warning', item.name);
      lines.push(fill('MOD_WF_OFFLINE_REFILL_OUT', { name: folk.name, skill: job?.name ?? '', item: item.name }, { item: 'text-danger' }, job?.media));
    });
    // Supply lines: what each supplier sent down its line, one line a supplier and receiver.
    tracker.supplied.forEach(({ folk, receiver, items }) => {
      const skill = hiring.skillOf(folk);
      lines.push(fill('MOD_WF_OFFLINE_SUPPLIED', { name: folk.name, skill: skill === undefined ? '' : hiring.skillName(skill), items: goods(items), receiver: receiver.name }, { items: 'text-success' }, skill?.media));
    });
    // Work Orders: a delivered one green with what it paid, one gone undelivered red; the order's size icon first.
    tracker.orders.forEach(({ order, text, delivered }) => {
      const what = templateLangString('MOD_WF_ORDER_ASK', { qty: numberWithCommas(order.qty), item: this.items.getObjectByID(order.itemId)?.name ?? order.itemId });
      const line = delivered ? text : templateLangString('MOD_WF_ORDER_EXPIRED', { what });
      lines.push(`${pic(hiring.getMediaURL(`assets/work_order_${order.size.toLowerCase()}.webp`))}<span class="${delivered ? 'text-success' : 'text-danger'}">${esc(line)}</span>`);
    });
    // Township Commissions: delivered and paid, withdrawn, a story's end, what the town's full storage lost.
    tracker.told.forEach(({ kind, text, icon: media }) => lines.push(`${pic(media)}<span class="${kind === 'error' ? 'text-danger' : 'text-success'}">${esc(text)}</span>`));
    // What a Folk's room holds on your return, its skill's icon first: kept there while the bank had no free slot.
    if (hiring.room !== undefined) hiring.crew.all.forEach((folk) => {
      // A carrier's load is on its way: its own mod reports the trips.
      if (stoppedFull.has(folk.id) || hiring.room.isCarrier(folk)) return;
      const held = hiring.room.heldList(folk);
      if (held.length === 0) return;
      const key = hiring.room.onHaul(folk) ? 'MOD_WF_OFFLINE_HAUL' : 'MOD_WF_OFFLINE_ROOM';
      lines.push(`${pic(hiring.skillOf(folk)?.media)}${templateLangString(key, { name: esc(folk.name), items: esc(hiring.room.kindsText(held)) })}`);
    });
    tracker.died.forEach(({ name, skill, media, lost, cairnId }) => {
      call('MOD_WF_OFFLINE_DEAD', 'text-danger', name);
      lines.push(`<span class="text-danger">${fill('MOD_WF_OFFLINE_DIED', { name, skill }, {}, media)}</span>`);
      // A Folk that died on the road and left a cairn (v13): the keeper's line, in the language of the moment.
      const cairn = cairnId === undefined ? '' : (hiring.health?.cairnText(cairnId) ?? '');
      if (cairn !== '') lines.push(`<span class="text-danger">${esc(cairn)}</span>`);
      // What its gear and room lost to the full bank, red under the death, as a count: the frozen slot's card lists it.
      if (lost.length > 0) lines.push(`<span class="text-danger">${templateLangString('MOD_WF_OFFLINE_DIED_LOST', { name: esc(name), items: esc(hiring.room.kindsText(lost)) })}</span>`);
    });
    // Debt and strikes are reported with their state on return (a strike may have settled itself).
    // One that died has its own line, and owes nothing.
    tracker.debts.forEach(({ folk, skill, media }) => {
      if (died(folk)) return;
      const d = hiring.debtText(folk);
      if (d === null) return;
      if (!d.loyal) call('MOD_WF_STATUS_debt', 'text-warning', folk.name);
      lines.push(fill(d.loyal ? 'MOD_WF_OFFLINE_DEBT_LOYAL' : 'MOD_WF_OFFLINE_DEBT', { name: folk.name, skill, amount: d.amount, minutes: d.minutes }, { amount: 'text-danger' }, media));
    });
    // One line a Folk, however often it struck and settled: the line says what all of it cost.
    const toldStrike = new Set();
    tracker.struck.forEach(({ folk, skill, media }) => {
      if (died(folk) || toldStrike.has(folk.id)) return;
      toldStrike.add(folk.id);
      const currency = currencyOf(folk.debtCurrency ?? 'melvorD:GP');
      // Still on strike: the amount red; settled itself from the bank: plain, nothing to do (build .55).
      if (folk.onStrike) {
        call('MOD_WF_STATUS_strike', 'text-danger', folk.name);
        lines.push(fill('MOD_WF_OFFLINE_STRUCK', { name: folk.name, skill, amount: templateLangString('MOD_WF_AMOUNT', { amount: numberWithCommas(folk.debt), currency: currency?.name ?? '' }).trim() }, { amount: 'text-danger' }, media));
      } else {
        const taken = [...(tracker.taken.get(folk.id) ?? [])].map(([id, qty]) => templateLangString('MOD_WF_QTY_ITEM', { qty: numberWithCommas(qty), item: this.items.getObjectByID(id)?.name ?? id })).join(getLangString('MOD_WF_LIST_SEP'));
        const paid = [...(tracker.settled.get(folk.id) ?? [])].map(([id, amount]) => templateLangString('MOD_WF_AMOUNT', { amount: numberWithCommas(amount), currency: currencyOf(id)?.name ?? '' })).join(getLangString('MOD_WF_LIST_SEP'));
        // Settled by you, or by an apology that cost nothing: no sum to name.
        const key = `MOD_WF_OFFLINE_STRUCK_SETTLED${taken === '' ? '' : '_ITEMS'}${paid === '' ? '' : '_PAID'}`;
        lines.push(fill(key, { name: folk.name, skill, items: taken, amount: paid }, { amount: 'text-danger' }, media));
      }
    });
    // A general strike (round 5): who walked out with the strikers, one line each time it came, all of it red.
    tracker.walkouts.forEach((names) => lines.push(`<span class="text-danger">${fill('MOD_WF_OFFLINE_GENERAL_STRIKE', { names })}</span>`));
    // Guild Elders' lessons (round 7): one line a pupil and trait, before the traits they may have taught.
    const t = hiring.traits;
    if (t !== undefined) tracker.lessons.forEach(({ folk, elder, trait, skillId, count }) => {
      lines.push(pic(t.mediaOf({ id: trait })) + fill('MOD_WF_OFFLINE_LESSONS', { name: folk.name, count: `${count}`, trait: t.nameOf({ id: trait, skillId }), elder: elder.name }, { count: 'text-success' }));
    });
    // Traits: what a Folk learned or lost while you were away, the trait's own icon first; a good one green, a bad one
    // red, a fade green (a bad trait gone).
    if (t !== undefined) tracker.traits.forEach(({ folk, type, trait }) => {
      const kind = t.kindOf(trait);
      const tone = type === 'faded' ? 'text-success' : type === 'waiting' ? '' : kind === 'good' ? 'text-success' : kind === 'bad' ? 'text-danger' : '';
      const key = { learned: 'MOD_WF_TRAIT_LEARNED', waiting: 'MOD_WF_TRAIT_WAITING', slotted: 'MOD_WF_TRAIT_SLOTTED', faded: 'MOD_WF_TRAIT_FADED' }[type];
      if (key !== undefined) lines.push(pic(t.mediaOf(trait)) + fill(key, { name: folk.name, trait: t.nameOf(trait), effect: (t.effectAfter ?? t.effectOf)(trait) }, { trait: tone }));
    });
    if (lines.length === 0) return;

    // What shows (the user, 24 Dec 2026: "the info should be there but it shouldn't spam or feel 'too much'"): one line
    // for the whole crew, and one for what needs you when something does. Everything above opens behind the caret.
    const sums = [];
    if (actions > 0) sums.push(actions === 1 ? getLangString('MOD_WF_OFFLINE_ACTION') : templateLangString('MOD_WF_OFFLINE_ACTIONS', { count: `<span class="text-success">${numberWithCommas(actions)}</span>` }));
    if (tracker.wages.size > 0) {
      const paid = [...tracker.wages].map(([id, amount]) => templateLangString('MOD_WF_AMOUNT', { amount: numbers.shortNumber(Math.floor(amount)), currency: esc(currencyOf(id)?.name ?? '') }));
      sums.push(templateLangString('MOD_WF_OFFLINE_PAID', { amount: `<span class="text-danger text-nowrap">${paid.join(getLangString('MOD_WF_LIST_SEP'))}</span>` }));
    }
    // Each part stays on one line with its comma, which would else open the next line.
    const sep = getLangString('MOD_WF_LIST_SEP');
    const sumText = sums.map((s, i) => `<span class="wf-offline-sum">${s}${i < sums.length - 1 ? sep.trimEnd() : ''}</span>`).join(sep.slice(sep.trimEnd().length));
    const title = getLangString('MOD_WF_OFFLINE_HEADER');
    const head = createElement('h5', { className: 'mb-1 mt-3', parent: container });
    const toggle = createElement('button', { className: 'btn wf-offline-toggle', parent: head });
    toggle.type = 'button';
    toggle.innerHTML = `<img class="skill-icon-xs" src="${hiring.media}" alt=""> ${sums.length === 0 ? title : templateLangString('MOD_WF_LABEL_VALUE', { label: title, value: sumText })} <i class="fa fa-caret-right" aria-hidden="true"></i>`;
    if (calls.size > 0) {
      const urgent = createElement('h5', { className: 'font-w600 mb-1 wf-offline-line', parent: container });
      urgent.innerHTML = [...calls].sort(([, a], [, b]) => (a.tone === b.tone ? 0 : a.tone === 'text-danger' ? -1 : 1)).map(([key, { tone, names }]) => {
        const shown = [...names].slice(0, names.size === NAMES_MAX + 1 ? names.size : NAMES_MAX).map(esc);
        if (names.size > shown.length) shown.push(templateLangString('MOD_WF_DASH_MORE', { count: `${names.size - shown.length}` }));
        return `<span class="wf-offline-call">${templateLangString('MOD_WF_LABEL_VALUE', { label: `<span class="${tone}">${getLangString(key)}</span>`, value: shown.join(getLangString('MOD_WF_LIST_SEP')) })}</span>`;
      }).join(' ');
    }
    const more = createElement('div', { className: 'wf-offline-more', parent: container });
    more.hidden = true;
    lines.forEach((html) => { createElement('h5', { className: 'font-w400 mb-1 wf-offline-line', parent: more }).innerHTML = html; });
    toggle.setAttribute('aria-expanded', 'false');
    toggle.onclick = () => {
      more.hidden = !more.hidden;
      toggle.setAttribute('aria-expanded', `${!more.hidden}`);
      toggle.querySelector('.fa').className = `fa fa-caret-${more.hidden ? 'right' : 'down'}`;
    };
    log(`offline: ${ticks} ticks, ${tracker.actions.size} delegated skill(s) acted`);
  });

  ctx.onCharacterLoaded(() => {
    // A Folk that waited on its stock list started while you were away.
    hiring.events.on('folkStarted', ({ folk } = {}) => {
      const skill = tracker.active ? hiring.skillOf?.(folk) : undefined;
      if (skill !== undefined) needSummary(skill);
    });
    hiring.events.on('folkActionDone', ({ folk, skill, intervalMs }) => {
      if (!tracker.active) return;
      if (folk !== undefined) tracker.names.set(skill.id, folk.name);
      tracker.actions.set(skill.id, (tracker.actions.get(skill.id) ?? 0) + 1);
      // The hours of work wages are paid for, by the currency they're paid in.
      const currencyId = hiring.payroll?.enabled !== false ? hiring.payroll?.currencyIdFor(skill) : undefined;
      if (currencyId !== undefined && intervalMs > 0) tracker.wageMs.set(currencyId, (tracker.wageMs.get(currencyId) ?? 0) + intervalMs);
    });
    // So does paid time that made nothing: a run to town, standing by a full room on the haul.
    hiring.events.on('folkTimeCharged', ({ skill, currencyId, ms }) => {
      if (!tracker.active) return;
      tracker.wageMs.set(currencyId, (tracker.wageMs.get(currencyId) ?? 0) + ms);
      needSummary(skill);
    });
    // A job's time counts toward the wages' hours like a skill's (in GP); its refills and run-outs get their lines.
    hiring.events.on('folkJobWorked', ({ ms }) => {
      if (!tracker.active || hiring.payroll?.enabled === false || !(ms > 0)) return;
      tracker.wageMs.set('melvorD:GP', (tracker.wageMs.get('melvorD:GP') ?? 0) + ms);
    });
    hiring.events.on('folkRefilled', ({ folk, item, quantity }) => {
      if (!tracker.active || item === undefined) return;
      const entry = tracker.refills.get(folk.id) ?? { folk, items: new Map() };
      const was = entry.items.get(item.id);
      entry.items.set(item.id, { item, qty: (was?.qty ?? 0) + quantity });
      tracker.refills.set(folk.id, entry);
    });
    hiring.events.on('folkSupplied', ({ folk, receiver, item, quantity }) => {
      if (!tracker.active || item === undefined || receiver === undefined) return;
      const key = `${folk.id}>${receiver.id}`;
      const entry = tracker.supplied.get(key) ?? { folk, receiver, items: new Map() };
      const was = entry.items.get(item.id);
      entry.items.set(item.id, { item, qty: (was?.qty ?? 0) + quantity });
      tracker.supplied.set(key, entry);
    });
    hiring.events.on('folkRefillOut', ({ folk, item }) => {
      if (tracker.active && item !== undefined) tracker.refillOut.push({ folk, item });
    });
    hiring.events.on('folkReleased', ({ skill }) => {
      if (!tracker.active) return;
      tracker.released.add(skill.id);
    });
    hiring.events.on('folkDied', ({ folk, skill, cairn }) => {
      if (!tracker.active) return;
      // The room was emptied on folkFired, just before this event: what it lost is noted on the frozen slot.
      const lost = hiring.room === undefined ? [] : hiring.crew.lostAt(folk.slot);
      tracker.died.push({ folk, name: folk.name, skill: skill === undefined ? '' : hiring.skillName(skill), media: skill?.media, skillId: skill?.id, lost, cairnId: cairn === true ? folk.id : undefined });
    });
    // One line a Folk, however often it fell into debt again: the line says what it owes now.
    hiring.events.on('folkInDebt', ({ folk, skill }) => {
      if (!tracker.active) return;
      tracker.debts.set(folk.id, { folk, skill: hiring.skillName(skill), media: skill?.media });
    });
    hiring.events.on('folkStruck', ({ folk, skill }) => {
      if (!tracker.active) return;
      tracker.struck.push({ folk, skill: hiring.skillName(skill), media: skill?.media, skillId: skill?.id });
    });
    hiring.events.on('generalStrike', ({ folks }) => {
      if (!tracker.active) return;
      tracker.walkouts.push(folks.map((f) => f.name).join(getLangString('MOD_WF_LIST_SEP')));
      folks.forEach((f) => tracker.walkedOut.add(f.skillId));
    });
    hiring.events.on('elderLesson', ({ folk, elder, skillId, trait }) => {
      if (!tracker.active) return;
      const key = `${folk.id}|${trait}`;
      const had = tracker.lessons.get(key);
      if (had === undefined) tracker.lessons.set(key, { folk, elder, trait, skillId, count: 1 });
      else had.count += 1;
    });
    hiring.events.on('folkTrait', ({ folk, type, trait }) => {
      if (!tracker.active) return;
      tracker.traits.push({ folk, type, trait });
    });
    hiring.events.on('folkPaid', ({ currencyId, amount }) => {
      if (!tracker.active) return;
      tracker.wages.set(currencyId, (tracker.wages.get(currencyId) ?? 0) + amount);
    });
    // Work Orders delivered (green) or gone undelivered (red) while you were away.
    hiring.events.on('orderDelivered', ({ order, text }) => {
      if (tracker.active) tracker.orders.push({ order, text, delivered: true });
    });
    hiring.events.on('orderExpired', ({ order }) => {
      if (tracker.active) tracker.orders.push({ order, delivered: false });
    });
  });
}
