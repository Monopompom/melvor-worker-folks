// Offline progress for delegated skills. The engine's offline loop runs
// Game.tick, which (patched in delegation.mjs) already ticks delegated skills.
// This module: opens the summary modal when only Folks were working, appends a
// per-Folk block to the summary, and emits `offlineTicks` for later timers.

export function install(ctx, { getHiring, time, log }) {
  let hiring;
  /** Per offline session: actions completed and skills released, by skill id; wages paid, by currency id. */
  let tracker = { actions: new Map(), released: new Set(), died: [], debts: new Map(), struck: [], walkouts: [], traits: [], lessons: new Map(), wages: new Map(), wageMs: new Map(), orders: [], refills: new Map(), refillOut: [], supplied: new Map(), active: false };
  const reset = () => {
    tracker = { actions: new Map(), released: new Set(), died: [], debts: new Map(), struck: [], walkouts: [], traits: [], lessons: new Map(), wages: new Map(), wageMs: new Map(), orders: [], refills: new Map(), refillOut: [], supplied: new Map(), active: true };
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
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

  // Summary modal when the main slot is idle but Folks are working.
  ctx.patch(Game, 'enterOfflineLoop').after(function () {
    if (hiring === undefined) return;
    reset();
    // What each currency held when you left: if the wages are all you spent, Welcome Back's line skips the sum the
    // game's own "You spent" line has just given.
    tracker.startAmounts = new Map((this.currencies?.allObjects ?? []).map((c) => [c.id, c.amount]));
    hiring.delegated.forEach((skill) => skill.createOfflineSnapshot?.());
    const info = this._offlineInfo;
    if (info.action !== undefined || hiring.delegated.size === 0) return;
    const [first] = hiring.delegated;
    openSummary(info, first);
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
    if (info.offlineProgress === undefined || (tracker.actions.size === 0 && tracker.released.size === 0 && tracker.died.length === 0 && tracker.debts.size === 0 && tracker.struck.length === 0 && tracker.walkouts.length === 0 && tracker.traits.length === 0 && tracker.lessons.size === 0 && tracker.wages.size === 0 && tracker.orders.length === 0 && tracker.refills.size === 0 && tracker.refillOut.length === 0 && tracker.supplied.size === 0 && !hiring.crew.all.some((f) => (hiring.room?.heldList(f).length ?? 0) > 0))) return;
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
    const lines = [];
    const describe = (skillId) => {
      const folk = hiring.crew.bySkill(skillId);
      const skill = this.skills.getObjectByID(skillId);
      return { name: folk?.name ?? '?', skill: skill !== undefined ? hiring.skillName(skill) : skillId, media: skill?.media };
    };
    tracker.actions.forEach((count, skillId) => {
      const d = describe(skillId);
      lines.push({ media: d.media, html: fill(count === 1 ? 'MOD_WF_OFFLINE_LINE_ONE' : 'MOD_WF_OFFLINE_LINE', { name: d.name, skill: d.skill, count: numberWithCommas(count) }, { count: 'text-success' }, d.media) });
    });
    // The wages paid while you were away, one line a currency, its icon before the amount (the game's own "You spent"
    // line says the total without the reason); the hours as the Payroll band writes them (the user, 22 Oct 2026): the
    // Folks' hours of work in that currency (build .151), not the time away, which a Folk that stopped didn't work.
    tracker.wages.forEach((amount, currencyId) => {
      const currency = this.currencies.getObjectByID(currencyId);
      const paid = numberWithCommas(Math.floor(amount));
      const worked = (tracker.wageMs.get(currencyId) ?? 0) / 3600000;
      // A few minutes of work read "<0.1", never "0.0" (as the room's band).
      const hours = worked > 0 && worked < 0.1 ? '<0.1' : time.hoursText(worked);
      // What was paid is a loss, red as the game's own "You spent" line (the UI review, 7 Dec 2026); kept in full.
      const spent = `<span class="text-nowrap">${currency?.media ? `<img class="skill-icon-xs" src="${currency.media}" alt=""> ` : ''}<span class="text-danger">${esc(paid)}</span></span>`;
      const before = tracker.startAmounts?.get(currencyId);
      const allSpent = before !== undefined && currency !== undefined && Math.abs((before - currency.amount) - Math.floor(amount)) <= 1;
      lines.push({ media: currency?.media, html: allSpent
        ? templateLangString('MOD_WF_OFFLINE_WAGES_ALL', { currency: esc(currency?.name ?? currencyId), hours })
        : templateLangString('MOD_WF_OFFLINE_WAGES', { amount: spent, currency: esc(currency?.name ?? currencyId), hours }) });
    });
    // A job's work (the Quartermaster): what each Folk refilled, one line a Folk, and what ran out in your bank, red.
    tracker.refills.forEach(({ folk, items }) => {
      const job = hiring.jobs?.of(folk);
      const list = [...items.values()].map(({ item, qty }) => templateLangString('MOD_WF_QTY_ITEM', { qty: numberWithCommas(qty), item: item.name })).join(getLangString('MOD_WF_LIST_SEP'));
      lines.push({ media: job?.media, html: fill('MOD_WF_OFFLINE_REFILLED', { name: folk.name, skill: job?.name ?? '', items: list }, { items: 'text-success' }, job?.media) });
    });
    tracker.refillOut.forEach(({ folk, item }) => {
      const job = hiring.jobs?.of(folk);
      lines.push({ media: job?.media, html: fill('MOD_WF_OFFLINE_REFILL_OUT', { name: folk.name, skill: job?.name ?? '', item: item.name }, { item: 'text-danger' }, job?.media) });
    });
    // Supply lines: what each supplier sent down its line, one line a supplier and receiver.
    tracker.supplied.forEach(({ folk, receiver, items }) => {
      const skill = hiring.skillOf(folk);
      const list = [...items.values()].map(({ item, qty }) => templateLangString('MOD_WF_QTY_ITEM', { qty: numberWithCommas(qty), item: item.name })).join(getLangString('MOD_WF_LIST_SEP'));
      lines.push({ media: skill?.media, html: fill('MOD_WF_OFFLINE_SUPPLIED', { name: folk.name, skill: skill === undefined ? '' : hiring.skillName(skill), items: list, receiver: receiver.name }, { items: 'text-success' }, skill?.media) });
    });
    // Work Orders: a delivered one green with what it paid, one gone undelivered red; the order's size icon first.
    tracker.orders.forEach(({ order, text, delivered }) => {
      const media = hiring.getMediaURL(`assets/work_order_${order.size.toLowerCase()}.webp`);
      const what = templateLangString('MOD_WF_ORDER_ASK', { qty: numberWithCommas(order.qty), item: this.items.getObjectByID(order.itemId)?.name ?? order.itemId });
      const line = delivered ? text : templateLangString('MOD_WF_ORDER_EXPIRED', { what });
      lines.push({ media, html: `<span class="text-nowrap"><img class="skill-icon-xs" src="${media}" alt=""></span> <span class="${delivered ? 'text-success' : 'text-danger'}">${esc(line)}</span>` });
    });
    // A skill a strike or a death released already has its own line: no "stopped: restock" line for it (C-10).
    const explained = new Set([...tracker.struck.map((t) => t.skillId), ...tracker.died.map((t) => t.skillId)]);
    // A Folk stopped by a full room or haul: its stopped line says so, no second "holds …" line for it (build .204).
    const stoppedFull = new Set();
    tracker.released.forEach((skillId) => {
      if (explained.has(skillId)) return;
      // Delegated again by now: the skill went from one Folk to another (Voyage's walker taking it over), not stopped.
      const skill = this.skills.getObjectByID(skillId);
      if (skill !== undefined && hiring.isDelegated(skill)) return;
      const d = describe(skillId);
      // Stopped by a full bank and room (build .151), or out of its own stock (build .152): that reason and its fix,
      // not "out of materials".
      const folk = hiring.crew.bySkill(skillId);
      // It waits on its stock list and starts by itself: nothing to say with all in stock, else what it waits for.
      if (hiring.keep?.running(folk) === true && hiring.keep.of(folk).wait !== null) {
        if (!hiring.keep.allFull(folk)) lines.push({ media: d.media, html: fill('MOD_WF_OFFLINE_WAITS', { name: d.name, skill: d.skill, why: hiring.keep.waitText(folk) }, {}, d.media) });
        return;
      }
      const full = hiring.room?.isFull(folk) === true;
      const out = !full && hiring.room?.isDry(folk) === true;
      // On another mod's haul (API v10) a full room is a full haul: collecting it is the fix.
      const key = full ? (hiring.room?.onHaul(folk) === true ? 'HAUL_' : 'ROOM_') : out ? 'DRY_' : '';
      // "Haul full" needs no fix line: collecting it is what a haul is for (build .205).
      if (full) stoppedFull.add(folk.id);
      lines.push({ media: d.media, html: fill('MOD_WF_OFFLINE_STOPPED', { name: d.name, skill: d.skill, why: getLangString(`MOD_WF_OFFLINE_STOPPED_${key}WHY`) }, { why: 'text-danger' }, d.media), fix: key === 'HAUL_' ? '' : getLangString(`MOD_WF_OFFLINE_STOPPED_${key}FIX`) });
    });
    // What a Folk's room holds on your return, its skill's icon first: kept there while the bank had no free slot.
    if (hiring.room !== undefined) hiring.crew.all.forEach((folk) => {
      // A carrier's load is on its way: its own mod reports the trips.
      if (stoppedFull.has(folk.id) || hiring.room.isCarrier(folk)) return;
      const held = hiring.room.heldList(folk);
      if (held.length === 0) return;
      const skill = hiring.skillOf(folk);
      const media = skill?.media;
      const key = hiring.room.onHaul(folk) ? 'MOD_WF_OFFLINE_HAUL' : 'MOD_WF_OFFLINE_ROOM';
      lines.push({ media, html: `${media ? `<span class="text-nowrap"><img class="skill-icon-xs" src="${media}" alt=""></span> ` : ''}${templateLangString(key, { name: esc(folk.name), items: esc(hiring.room.kindsText(held)) })}` });
    });
    tracker.died.forEach(({ name, skill, media, lost, cairnId }) => {
      lines.push({ media, html: `<span class="text-danger">${fill('MOD_WF_OFFLINE_DIED', { name, skill }, {}, media)}</span>` });
      // A Folk that died on the road and left a cairn (v13): the keeper's line, in the language of the moment.
      const cairn = cairnId === undefined ? '' : (hiring.health?.cairnText(cairnId) ?? '');
      if (cairn !== '') lines.push({ html: `<span class="text-danger">${esc(cairn)}</span>` });
      // What its gear and room lost to the full bank, red under the death, as a count: the frozen slot's card lists it.
      if (lost.length > 0) lines.push({ html: `<span class="text-danger">${templateLangString('MOD_WF_OFFLINE_DIED_LOST', { name: esc(name), items: esc(hiring.room.kindsText(lost)) })}</span>` });
    });
    // Debt and strikes are reported with their state on return (a strike may have settled itself).
    tracker.debts.forEach(({ folk, skill, media }) => {
      const d = hiring.debtText(folk);
      if (d !== null) lines.push({ media, html: fill(d.loyal ? 'MOD_WF_OFFLINE_DEBT_LOYAL' : 'MOD_WF_OFFLINE_DEBT', { name: folk.name, skill, amount: d.amount, minutes: d.minutes }, { amount: 'text-danger' }, media) });
    });
    tracker.struck.forEach(({ folk, skill, media }) => {
      const currency = this.currencies.getObjectByID(folk.debtCurrency ?? 'melvorD:GP');
      // Still on strike: the amount red and how to fix it; settled itself from the bank: plain, nothing to do (build .55).
      if (folk.onStrike) {
        // Strike demands: what it still wants goes in the advice line.
        const wants = hiring.payroll?.demandsPending(folk) ? hiring.demands.missingText(folk) : '';
        const fix = wants === '' ? getLangString('MOD_WF_OFFLINE_STRUCK_FIX') : templateLangString('MOD_WF_OFFLINE_STRUCK_FIX_DEMANDS', { list: wants });
        lines.push({ media, html: fill('MOD_WF_OFFLINE_STRUCK', { name: folk.name, skill, amount: templateLangString('MOD_WF_AMOUNT', { amount: numberWithCommas(folk.debt), currency: currency?.name ?? '' }).trim() }, { amount: 'text-danger' }, media), fix });
      } else {
        const taken = hiring.payroll?.autoTakenText?.(folk) ?? '';
        lines.push({ media, html: fill(taken === '' ? 'MOD_WF_OFFLINE_STRUCK_SETTLED' : 'MOD_WF_OFFLINE_STRUCK_SETTLED_ITEMS', { name: folk.name, skill, items: taken }, {}, media) });
      }
    });
    // A general strike (round 5): who walked out with the strikers, one line each time it came, all of it red.
    tracker.walkouts.forEach((names) => {
      lines.push({ media: hiring.getMediaURL('assets/status_strike.webp'), html: `<span class="text-danger">${fill('MOD_WF_OFFLINE_GENERAL_STRIKE', { names })}</span>` });
    });
    // Traits: what a Folk learned or lost while you were away, the trait's own icon first; a good one green, a bad one
    // red, a fade green (a bad trait gone).
    // Guild Elders' lessons (round 7): one line a pupil and trait, before the traits they may have taught.
    tracker.lessons.forEach(({ folk, elder, trait, skillId, count }) => {
      const t = hiring.traits;
      if (t === undefined) return;
      const text = fill('MOD_WF_OFFLINE_LESSONS', { name: folk.name, count: `${count}`, trait: t.nameOf({ id: trait, skillId }), elder: elder.name }, { count: 'text-success' });
      lines.push({ html: `<span class="text-nowrap"><img class="skill-icon-xs" src="${t.mediaOf({ id: trait })}" alt=""></span> ${text}` });
    });
    tracker.traits.forEach(({ folk, type, trait }) => {
      const t = hiring.traits;
      if (t === undefined) return;
      const kind = t.kindOf(trait);
      const tone = type === 'faded' ? 'text-success' : type === 'waiting' ? '' : kind === 'good' ? 'text-success' : kind === 'bad' ? 'text-danger' : '';
      const key = { learned: 'MOD_WF_TRAIT_LEARNED', waiting: 'MOD_WF_TRAIT_WAITING', slotted: 'MOD_WF_TRAIT_SLOTTED', faded: 'MOD_WF_TRAIT_FADED' }[type];
      if (key === undefined) return;
      const text = fill(key, { name: folk.name, trait: t.nameOf(trait), effect: (t.effectAfter ?? t.effectOf)(trait) }, tone === '' ? {} : { trait: tone });
      lines.push({ html: `<span class="text-nowrap"><img class="skill-icon-xs" src="${t.mediaOf(trait)}" alt=""></span> ${text}` });
    });
    if (lines.length === 0) return;
    // The header: icon and text on one centred flex row. The lines: plain centred text that wraps, the icon inline.
    const header = createElement('h5', { className: 'd-flex align-items-center justify-content-center font-w600 mb-1 mt-3', parent: container });
    header.innerHTML = `<img class="skill-icon-xs mr-1" src="${hiring.media}" alt=""><span>${esc(getLangString('MOD_WF_OFFLINE_HEADER'))}</span>`;
    const row = (className, html) => { createElement('h5', { className, parent: container }).innerHTML = html; };
    lines.forEach((line) => {
      row('font-w600 mb-1 wf-offline-line', line.html);
      if (line.fix) row('font-w400 mb-2 wf-offline-line', esc(line.fix));
    });
    log(`offline: ${ticks} ticks, ${tracker.actions.size} delegated skill(s) acted`);
  });

  ctx.onCharacterLoaded(() => {
    // Nobody at work when you left, and a Folk that waited on its stock list started while you were away: from here on
    // there is something to tell. The popups wait for the end of the catch-up.
    hiring.events.on('folkStarted', ({ folk } = {}) => {
      const info = game._offlineInfo;
      const skill = tracker.active ? hiring.skillOf?.(folk) : undefined;
      if (skill === undefined || info === undefined || info.action !== undefined || info.offlineProgress !== undefined) return;
      skill.createOfflineSnapshot?.();
      openSummary(info, skill);
    });
    hiring.events.on('folkActionDone', ({ skill, intervalMs }) => {
      if (!tracker.active) return;
      tracker.actions.set(skill.id, (tracker.actions.get(skill.id) ?? 0) + 1);
      // The hours of work wages are paid for, by the currency they're paid in.
      const currencyId = hiring.payroll?.enabled !== false ? hiring.payroll?.currencyIdFor(skill) : undefined;
      if (currencyId !== undefined && intervalMs > 0) tracker.wageMs.set(currencyId, (tracker.wageMs.get(currencyId) ?? 0) + intervalMs);
    });
    // So does paid time that made nothing: a run to town, standing by a full room on the haul.
    hiring.events.on('folkTimeCharged', ({ currencyId, ms }) => {
      if (tracker.active) tracker.wageMs.set(currencyId, (tracker.wageMs.get(currencyId) ?? 0) + ms);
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
      tracker.died.push({ name: folk.name, skill: skill === undefined ? '' : hiring.skillName(skill), media: skill?.media, skillId: skill?.id, lost, cairnId: cairn === true ? folk.id : undefined });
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
