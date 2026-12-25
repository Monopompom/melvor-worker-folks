// Work Orders on the Hiring page: the board's clock, counting what Folks make, paying delivered orders and the board's
// block. Game-facing; the rules are in work-orders-model.mjs, passed in from setup.mjs.
//
// Abyssal orders: Abyssal-realm recipes are asked for too (their own pool per skill, by abyssal level). Their wages may
// come in AP (the Abyssal Realm wages option): an order keeps a GP and an AP sum and pays its share of each; it pays
// abyssal Hiring XP and, for a Large order's gems, abyssal gems.
//
// Counting: an item counts when a Folk's action makes it (`folkMade`, sent by room.mjs while `hiring.acting` is set,
// whether the item goes to the bank or waits in the Folk's room), so what you make yourself never does, and selling or using it later changes nothing. Wages: payroll pays each action
// right after it (`folkPaid` inside `folkActionDone`); that wage goes to the order the action delivered to. A failed
// action brings nothing but costs its wage: it goes to the order the same Folk delivered to last, until one of its
// actions brings something else (a Folk switched to another recipe stops paying into the order).
// The clock is our own tick count on Game.tick, so offline time counts (game.tickTimestamp doesn't move per tick
// during the offline catch-up).

const CONTAINER_ID = 'worker-folks-container';
export const BLOCK_ID = 'worker-folks-orders';
const GP_ID = 'melvorD:GP';
const AP_ID = 'melvorItA:AbyssalPieces';
const ABYSSAL_REALM_ID = 'melvorItA:Abyssal';

export function install(ctx, { swalClass, getHiring, model, pace, costs = null, time, numbers, tips, popupDidRender, log }) {
  let hiring;
  let board = null;
  let seenLevel = -1;
  let paying = false;
  /** folk id → { matched: Set<order id>, added: boolean } for the action running now. */
  const actions = new Map();
  /** folk id → the order its last delivering action filled: a failed action's wage goes there. */
  const sticky = new Map();
  /** folk id → { itemId, counted } of what it made last: an order's foot says when its work goes elsewhere. */
  const lastMade = new Map();
  /** Orders finished during an action, paid once its wage is in (folkActionDone). */
  const due = [];
  let nextId = 0;
  const makeId = () => `wo${Date.now().toString(36)}${(nextId++).toString(36)}`;

  let dirty = true;
  let block = null;
  let grid = null;
  let clock = null;
  let rerollButton = null;
  let lastClockText = '';

  const level = () => hiring?.level ?? 0;
  const media = (path) => hiring.getMediaURL(path);
  const sizeIcon = (size) => media(`assets/work_order_${size.toLowerCase()}.webp`);
  // Shown numbers: the short form past 9,999 ("540K", "2.5M"), as Township Commissions show them, built on the game's
  // formatters; the exact one in tooltips. A price (the reroll) stays exact.
  const n = (v) => numbers.shortNumber(Math.floor(v));
  const full = (v) => numberWithCommas(Math.floor(v));
  const isShort = (v) => n(v) !== full(v);
  // A multiplier in the player's decimal form, as the heirloom bonus writes it: ×1.75, or ×1,75 in French and German.
  const rateText = (v) => { const raw = Math.round(v * 100) / 100; return formatFixed(raw, Number.isInteger(raw) ? 0 : Number.isInteger(raw * 10) ? 1 : 2); };
  const markDirty = () => { dirty = true; };

  // ---- what can be asked for ------------------------------------------------------------------------------------

  const productsOf = (action) => {
    const items = [];
    if (action.product instanceof Item) items.push(action.product);
    // A cooked food's perfect version counts too; a potion's every tier (the tier follows the Folk's mastery).
    if (action.perfectItem instanceof Item) items.push(action.perfectItem);
    if (Array.isArray(action.potions)) action.potions.forEach((p) => { if (p instanceof Item) items.push(p); });
    return items;
  };
  const intervalOf = (skill, action) => {
    const own = Number(action.baseInterval);
    if (own > 0) return own;
    const lo = Number(action.baseMinInterval);
    const hi = Number(action.baseMaxInterval);
    if (lo > 0 && hi > 0) return (lo + hi) / 2;
    const base = Number(skill.baseInterval);
    return base > 0 ? base : 0;
  };
  const unlocked = (skill, action) => {
    try {
      // The game's own check looks at levels only: a skill still locked (Adventure mode, an expansion's) makes nothing.
      if (skill.isUnlocked === false) return false;
      if (typeof skill.isMasteryActionUnlocked === 'function' && !skill.isMasteryActionUnlocked(action)) return false;
      if (typeof skill.canMineOre === 'function' && !skill.canMineOre(action)) return false;
      if (typeof skill.isTreeUnlocked === 'function' && !skill.isTreeUnlocked(action)) return false;
      // A tablet needs its mark found first.
      if (typeof skill.getMarkLevel === 'function' && !(skill.getMarkLevel(action) > 0)) return false;
      // A fish in a secret area or one that needs a worn item isn't something to ask every player for.
      if (action.area !== undefined && (action.area.isSecret || action.area.requiredItem !== undefined)) return false;
      return true;
    } catch { return false; }
  };
  /**
   * Recipes you have unlocked, on skills a Folk may work, in the Melvor and Abyssal realms (`abyssal`, its `level` the
   * abyssal one; never the Eternal realm). Each with
   * `unitMs`, the whole chain per item from raw materials (build .248, a player's report: a 16 h commission asked for
   * 76,000 Zephyte Bolts, a gem a vein gives about once in two hours of Mining), so a card's hours are the hours it
   * takes; `askable` false for what no Folk can get (a monster drop in the chain) or what 8 h make fewer than ten of.
   * Without the cost book (it failed to build) a candidate has no `unitMs` and the boards count the Folk's own time.
   */
  const allCandidates = () => {
    const out = [];
    for (const skill of hiring.delegableSkills ?? []) {
      if (skill?.actions === undefined) continue;
      skill.actions.forEach((action) => {
        const abyssal = action.realm?.id === ABYSSAL_REALM_ID;
        if (action.realm !== undefined && action.realm !== game.defaultRealm && !abyssal) return;
        const items = productsOf(action);
        if (items.length === 0 || !unlocked(skill, action)) return;
        const intervalMs = intervalOf(skill, action);
        if (!(intervalMs > 0)) return;
        let cost = null;
        try { cost = costs?.actionCost(skill, action) ?? null; } catch (err) { log('material cost failed', err); }
        out.push({
          skillId: skill.id,
          itemId: items[0].id,
          itemIds: items.map((i) => i.id),
          level: (abyssal ? action.abyssalLevel : action.level) ?? 0,
          abyssal,
          intervalMs,
          perAction: Math.max(1, Number(action.baseQuantity) || 1),
          ...(cost === null ? {} : { unitMs: cost.unitMs, knownMs: cost.knownMs, askable: cost.askable }),
        });
      });
    }
    return out;
  };
  const candidates = () => allCandidates().filter((c) => c.askable !== false);
  /**
   * The candidate an item on a card comes from (asked or not), or undefined. Several recipes may make it: the one that
   * takes the least time, so a card is never cut to what a slower recipe makes in its hours.
   */
  const candidateFor = (skillId, itemId) => {
    const time = (c) => (Number.isFinite(c.unitMs) ? c.unitMs : Infinity);
    return allCandidates().filter((c) => c.skillId === skillId && c.itemIds.includes(itemId))
      .sort((a, b) => (a.askable === false) - (b.askable === false) || (time(a) === time(b) ? 0 : time(a) - time(b)))[0];
  };
  const locked = (skillId) => (hiring.delegableSkills ?? []).some((s) => s?.id === skillId && s.isUnlocked === false);
  /**
   * Items in `hours` of work on a card's item now: the chain per item, or, for an item no Folk can get in full (a
   * monster drop in it), the part a Folk can. null when it can't be told (then the card stays as it is).
   */
  const amountFor = (c, hours) => {
    if (c === undefined) return null;
    const ms = Number.isFinite(c.unitMs) ? c.unitMs : c.knownMs;
    return ms > 0 && Number.isFinite(ms) ? model.quantityFor({ hours, unitMs: ms }) : null;
  };
  /**
   * Orders posted before materials counted (build .248): each open one shrinks to the hours it asks for, never below
   * what came (an order that already has as much is delivered); one nobody started on an item no board asks for now,
   * or of a skill you haven't unlocked, goes, and the board fills its place. Every load: an order posted since already
   * has its amount.
   */
  const resizeOld = () => {
    if (board === null) return;
    const gone = [];
    for (const o of board.orders) {
      if (o.state !== 'open') continue;
      const c = candidateFor(o.skillId, o.itemId);
      // What counts for it as the recipe has it now (a dish's perfect version did not before).
      if (c !== undefined) o.itemIds = [...new Set([...o.itemIds, ...c.itemIds])];
      if ((c?.askable === false || locked(o.skillId)) && o.delivered === 0) { gone.push(o); continue; }
      const qty = amountFor(c, model.SIZE[o.size].hours);
      if (qty === null) continue;
      const before = o.qty;
      if (model.shrink(o, qty)) due.push(o);
      if (o.qty !== before) log(`work order ${o.id} ${o.itemId}: ${before} → ${o.qty}`);
    }
    if (gone.length > 0) {
      board.orders = board.orders.filter((o) => !gone.includes(o));
      log(`work orders withdrawn: ${gone.map((o) => o.itemId).join(', ')}`);
    }
    while (due.length > 0) payout(due.shift());
  };
  const diplomaId = () => {
    const tier = hiring.highestLicence;
    return hiring.diplomaItem(tier === null || tier === undefined || tier === 'Newbie' ? 'Junior' : tier)?.id ?? null;
  };
  const rollOpts = () => ({
    candidates: candidates(),
    level: level(),
    makeId,
    diplomaId: diplomaId(),
    junkIds: (game.fishing?.junkItems ?? []).map((i) => i.id),
  });

  // ---- the board ---------------------------------------------------------------------------------------------------

  const ensureBoard = () => {
    if (board !== null || model.slotsFor(level()) === 0) return;
    board = model.createBoard();
    hiring.crew.board = board;
  };
  const fillNow = () => {
    ensureBoard();
    if (board === null) return;
    if (model.fill(board, rollOpts()).length > 0) markDirty();
  };
  const refreshNow = () => {
    if (board === null) return;
    const { expired } = model.refresh(board, rollOpts());
    expired.forEach((order) => hiring.events.emit('orderExpired', { order, offline: !game._isInOnlineLoop }));
    if (expired.length > 0 && game._isInOnlineLoop) {
      expired.forEach((order) => game.notifications.createErrorNotification('worker_folks:order', templateLangString('MOD_WF_ORDER_EXPIRED', { what: askText(order) })));
    }
    markDirty();
  };

  const itemOf = (id) => game.items.getObjectByID(id);
  const askText = (order) => templateLangString('MOD_WF_ORDER_ASK', { qty: n(order.qty), item: itemOf(order.itemId)?.name ?? order.itemId });
  /** An abyssal order pays abyssal Hiring XP (Hiring has abyssal levels with Into the Abyss); else Hiring XP. */
  const paysAbyssalXP = (order) => order.abyssal === true && hiring.hasAbyssalLevels === true;
  const xpToNext = (order) => {
    try {
      if (paysAbyssalXP(order)) {
        const lv = hiring.abyssalLevel;
        return Math.max(0, abyssalExp.levelToXP(lv + 1) - abyssalExp.levelToXP(lv));
      }
      const lv = level();
      return Math.max(0, exp.levelToXP(lv + 1) - exp.levelToXP(lv));
    } catch { return 0; }
  };
  const wagesOn = () => hiring.payroll?.enabled !== false;
  const rewardOf = (order) => model.rewardFor(order, {
    xpUnit: pace.orderXPPerUnit(level()), xpToNext: xpToNext(order), abyssalXP: paysAbyssalXP(order),
    wagesOn: wagesOn(), bonus: hiring.playerModifier?.('workOrderReward') ?? 0,
  });
  const apCurrency = () => game.currencies.getObjectByID(AP_ID);
  const gemTableOf = (order) => (order.abyssal === true && game.randomAbyssalGemTable?.size > 0 ? game.randomAbyssalGemTable : game.randomGemTable);
  const xpText = (order, xp) => templateLangString(paysAbyssalXP(order) ? 'MOD_WF_ORDER_REWARD_AXP' : 'MOD_WF_ORDER_REWARD_XP', { xp });
  const gemsText = (order, count) => templateLangString(gemTableOf(order) === game.randomGemTable ? 'MOD_WF_ORDER_REWARD_GEMS' : 'MOD_WF_ORDER_REWARD_ABYSSAL_GEMS', { count });

  const rewardParts = (r, order) => {
    const parts = [];
    if (r.gp > 0) parts.push(templateLangString('MOD_WF_ORDER_REWARD_GP', { gp: n(r.gp) }));
    if (r.ap > 0) parts.push(templateLangString('MOD_WF_ORDER_REWARD_AP', { ap: n(r.ap) }));
    parts.push(xpText(order, n(r.xp)));
    if (r.tokens > 0) parts.push(r.tokens === 1 ? getLangString('MOD_WF_ORDER_REWARD_TOKEN') : templateLangString('MOD_WF_ORDER_REWARD_TOKENS', { count: full(r.tokens) }));
    r.items.forEach(({ itemId, qty }) => parts.push(templateLangString('MOD_WF_ORDER_REWARD_ITEM', { qty: n(qty), item: itemOf(itemId)?.name ?? itemId })));
    if (r.gems > 0) parts.push(gemsText(order, full(r.gems)));
    return parts;
  };

  /** Pays a delivered order: GP, Hiring XP, tokens and items, shown even with Folks' gain popups hidden. */
  const payout = (order) => {
    const r = rewardOf(order);
    const turn = hiring.folkTurn;
    paying = true;
    hiring.folkTurn = false;
    try {
      if (r.gp > 0) game.gp.add(r.gp);
      if (r.ap > 0) apCurrency()?.add(r.ap);
      if (paysAbyssalXP(order)) hiring.addAbyssalXP(r.xp);
      else hiring.addXP(r.xp);
      const token = hiring.masteryTokens?.get(game.defaultRealm)?.[0];
      if (r.tokens > 0 && token !== undefined) game.bank.addItem(token, r.tokens, true, true, true, true, `Skill.${hiring.id}`);
      r.items.forEach(({ itemId, qty }) => {
        const item = itemOf(itemId);
        if (item !== undefined) game.bank.addItem(item, qty, true, true, true, true, `Skill.${hiring.id}`);
      });
      const gemTable = gemTableOf(order);
      if (r.gems > 0 && gemTable !== undefined) {
        const gems = new Map();
        for (let i = 0; i < r.gems; i += 1) {
          const { item, quantity } = gemTable.getDrop();
          gems.set(item, (gems.get(item) ?? 0) + quantity);
        }
        gems.forEach((qty, item) => game.bank.addItem(item, qty, true, true, true, true, `Skill.${hiring.id}`));
      }
    } finally {
      paying = false;
      hiring.folkTurn = turn;
    }
    order.paid = { gp: r.gp, ap: r.ap, xp: r.xp };
    const text = templateLangString('MOD_WF_ORDER_DELIVERED', { what: askText(order), rewards: rewardParts(r, order).join(getLangString('MOD_WF_LIST_SEP')) });
    if (game._isInOnlineLoop) game.notifications.createSuccessNotification('worker_folks:order', text, sizeIcon(order.size));
    hiring.events.emit('orderDelivered', { order, reward: r, text, offline: !game._isInOnlineLoop });
    log(`work order delivered: ${order.id} ${order.itemId} ×${order.qty}`, r);
    markDirty();
  };

  // ---- counting ------------------------------------------------------------------------------------------------------

  const onMade = ({ folk, item, quantity, town, supplied }) => {
    // What a Folk makes for a Township commission goes to the town: no order counts it (the user, 4 Nov 2026). Nor
    // what it sends down a supply line: the receiver uses it up, and what it makes from it counts.
    if (folk !== undefined && item !== undefined) {
      const was = lastMade.get(folk.id);
      const now = { itemId: item.id, counted: town !== true && supplied !== true };
      lastMade.set(folk.id, now);
      if (was?.itemId !== now.itemId || was?.counted !== now.counted) markDirty(); // the foot line may change
    }
    if (paying || folk === undefined || board === null || item === undefined) return;
    const folkId = folk.id;
    let a = actions.get(folkId);
    if (a === undefined) { a = { matched: new Set(), added: false }; actions.set(folkId, a); }
    // Made something, wherever it goes: the action didn't fail, so its wage isn't the last order's.
    a.added = true;
    if (town === true || supplied === true) return;
    const order = model.orderFor(board, item.id);
    if (order === undefined) return;
    const { added: counted, done } = model.deliver(order, quantity);
    if (counted > 0) {
      a.matched.add(order.id);
      markDirty();
    }
    if (done) due.push(order);
  };

  const onPaid = ({ folk, currencyId, amount, run, repaid }) => {
    if (board === null || run === true || repaid === true || (currencyId !== GP_ID && currencyId !== AP_ID) || !(amount > 0) || folk === undefined) return;
    const a = actions.get(folk.id);
    let ids = a?.matched.size > 0 ? [...a.matched] : [];
    // A failed action: its wage goes to the order this Folk was filling.
    if (ids.length === 0 && a?.added !== true && sticky.has(folk.id)) ids = [sticky.get(folk.id)];
    if (ids.length === 0) return;
    const share = amount / ids.length;
    ids.forEach((id) => {
      const order = board.orders.find((o) => o.id === id);
      if (order === undefined) return;
      if (currencyId === AP_ID) order.apWages = (order.apWages ?? 0) + share;
      else order.wages += share;
    });
    markDirty();
  };

  const onActionDone = ({ folk }) => {
    if (folk !== undefined) {
      const a = actions.get(folk.id);
      if (a?.matched.size > 0) sticky.set(folk.id, [...a.matched][a.matched.size - 1]);
      else if (a?.added === true) sticky.delete(folk.id);
      actions.delete(folk.id);
      const s = sticky.get(folk.id);
      if (s !== undefined && !board?.orders.some((o) => o.id === s && o.state === 'open')) sticky.delete(folk.id);
    }
    while (due.length > 0) payout(due.shift());
  };

  // ---- the clock ---------------------------------------------------------------------------------------------------

  ctx.patch(Game, 'tick').after(function () {
    if (hiring === undefined || this.isGolbinRaid) return;
    const lv = level();
    if (lv !== seenLevel) {
      seenLevel = lv;
      fillNow();
    }
    if (board === null) return;
    if (model.advance(board)) refreshNow();
  });

  // ---- the block ---------------------------------------------------------------------------------------------------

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

  const openHelp = () => {
    const body = el('div', 'text-center wf-help-body');
    // The band past level 99 only where the cap can get there (Throne of the Herald).
    for (const k of (hiring.maxLevelCap ?? 99) >= model.FIFTH_LEVEL ? [1, 2, 3, 4] : [1, 2, 3]) {
      const b = el('div', 'wf-band');
      b.append(el('div', 'wf-help-head', getLangString(`MOD_WF_ORDERS_HELP_${k}_HEAD`)));
      getLangString(`MOD_WF_ORDERS_HELP_${k}`).split(/(?<=[.!?])\s+|(?<=[。！？])(?![”」』）])/).filter(Boolean).forEach((line) => b.append(el('p', 'wf-help-p', line)));
      body.append(b);
    }
    const cls = { popup: 'wf-ui', confirmButton: 'btn btn-success m-1' };
    SwalLocale.fire({
      didRender: popupDidRender,
      title: getLangString('MOD_WF_ORDERS_TITLE'),
      width: '38rem',
      html: body,
      confirmButtonText: getLangString('MOD_WF_BUTTON_GOT_IT'),
      customClass: swalClass(cls),
    });
  };

  const openReroll = () => {
    if (board === null || !model.rerollUnlocked(level())) return;
    const short = game.gp.amount < model.REROLL_COST;
    const none = !model.canReroll(board);
    const fee = `<img class="skill-icon-xs mr-1" src="${game.gp.media}" alt="GP"><span class="font-w600 ${short ? 'text-danger' : 'text-warning'}">${n(model.REROLL_COST)}</span>`;
    const band = `<div class="wf-band text-left mt-2"><span class="${short ? 'text-danger' : 'text-success'}">${short ? '✗' : '✓'}</span> ${templateLangString('MOD_WF_ORDERS_REROLL_COST', { cost: fee })}</div>`;
    const why = none ? getLangString('MOD_WF_ORDERS_REROLL_NONE') : short ? templateLangString('MOD_WF_ORDERS_REROLL_SHORT', { cost: n(model.REROLL_COST) }) : '';
    const cls = { popup: 'wf-ui wf-pic', confirmButton: 'btn btn-warning m-1' };
    SwalLocale.fire({
      didRender: popupDidRender,
      title: getLangString('MOD_WF_ORDERS_REROLL_TITLE'),
      html: `<div class="text-center">${getLangString('MOD_WF_ORDERS_REROLL_TEXT')}</div>${band}${why === '' ? '' : `<div class="text-danger mt-2">${why}</div>`}`,
      imageUrl: media('assets/work_order_board.webp'),
      imageWidth: 64,
      imageHeight: 64,
      imageAlt: '',
      showCancelButton: true,
      cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
      focusCancel: why !== '',
      confirmButtonText: getLangString('MOD_WF_ORDERS_REROLL'),
      customClass: swalClass(cls),
      didOpen: () => { if (why !== '') { const b = Swal.getConfirmButton(); if (b) b.disabled = true; } },
    }).then((result) => {
      if (!result.isConfirmed || board === null) return;
      // Asked again: the GP or the board may have changed while the popup was open.
      if (game.gp.amount < model.REROLL_COST || !model.canReroll(board)) {
        game.notifications.createErrorNotification('worker_folks:order', !model.canReroll(board) ? getLangString('MOD_WF_ORDERS_REROLL_NONE') : templateLangString('MOD_WF_ORDERS_REROLL_SHORT', { cost: n(model.REROLL_COST) }));
        return;
      }
      game.gp.remove(model.REROLL_COST);
      model.reroll(board, rollOpts());
      markDirty();
    });
  };

  const wire = () => {
    if (block !== null) return;
    const column = document.getElementById(CONTAINER_ID)?.querySelector('[data-wf="blocks"]');
    if (column === undefined || column === null) return;
    block = el('div', 'block block-rounded border-top border-worker-folks border-4x');
    block.id = BLOCK_ID;
    const content = el('div', 'block-content wf-dash-content');
    // Title row as the Overview's: icon, title, "?"; right side the refresh clock and the reroll. layout.mjs adds the
    // fold caret and the grip.
    const head = el('div', 'd-flex align-items-center flex-wrap mb-3 wf-dash-title');
    head.append(img(media('assets/work_order_board.webp'), 'skill-icon-sm mr-2'));
    head.append(el('h5', 'font-w600 mb-0', getLangString('MOD_WF_ORDERS_TITLE')));
    const help = el('button', 'btn btn-sm wf-help');
    help.type = 'button';
    help.setAttribute('aria-label', getLangString('MOD_WF_HELP_LABEL_orders'));
    const q = el('i', 'fa fa-question-circle');
    q.setAttribute('aria-hidden', 'true');
    help.append(q);
    help.addEventListener('click', openHelp);
    head.append(help);
    const right = el('div', 'ml-auto d-flex align-items-center wf-dash-right');
    clock = el('span', 'wf-subtle wf-orders-clock');
    rerollButton = el('button', 'btn btn-sm btn-outline-warning d-none', getLangString('MOD_WF_ORDERS_REROLL'));
    rerollButton.type = 'button';
    rerollButton.addEventListener('click', openReroll);
    tips?.set(rerollButton, templateLangString('MOD_WF_ORDERS_REROLL_TIP', { cost: n(model.REROLL_COST) }));
    right.append(clock, rerollButton);
    head.append(right);
    grid = el('div', 'wf-orders-grid');
    content.append(head, grid);
    block.append(content);
    column.append(block);
    markDirty();
  };

  /** The block goes, to be built again in the game's new language (its titles and buttons are written once). */
  const unwire = () => {
    block?.remove();
    block = null;
    grid = null;
    shownKey = '';
    lastClockText = '';
  };

  const orderCard = (order) => {
    const done = order.state === 'done';
    const card = el('div', `wf-band wf-order${done ? ' wf-order-done' : ''}`);
    const top = el('div', 'd-flex align-items-center wf-order-head');
    top.append(img(sizeIcon(order.size), 'wf-order-icon mr-2'));
    const who = el('div', 'wf-min0 flex-fill');
    who.append(el('div', 'font-w600', getLangString(`MOD_WF_ORDER_SIZE_${order.size}`)));
    const skill = game.skills.getObjectByID(order.skillId);
    const skillLine = el('small', 'wf-subtle d-flex align-items-center');
    if (skill !== undefined) skillLine.append(img(skill.media, 'skill-icon-xs mr-1'), document.createTextNode(hiring.skillName(skill)));
    who.append(skillLine);
    top.append(who);
    const badge = el('span', `badge ${done ? 'badge-success' : order.aged > 0 ? 'badge-warning' : 'badge-info'} wf-order-state`,
      getLangString(done ? 'MOD_WF_ORDER_DONE' : order.aged > 0 ? 'MOD_WF_ORDER_LAST_DAY' : 'MOD_WF_ORDER_OPEN'));
    top.append(badge);
    if (order.aged > 0 && !done) tips?.set(badge, getLangString('MOD_WF_ORDER_LAST_DAY_TIP'));
    card.append(top);

    const ask = el('div', 'd-flex align-items-center mt-2 font-w600');
    const item = itemOf(order.itemId);
    ask.append(img(item?.media, 'skill-icon-xs mr-1'), document.createTextNode(askText(order)));
    if (isShort(order.qty)) tips?.set(ask, templateLangString('MOD_WF_ORDER_ASK', { qty: full(order.qty), item: item?.name ?? order.itemId }));
    card.append(ask);
    const bar = el('div', 'progress wf-order-bar mt-2');
    const fillBar = el('div', `progress-bar ${done ? 'bg-success' : 'bg-info'}`);
    fillBar.setAttribute('role', 'progressbar');
    fillBar.style.width = `${Math.min(100, (order.delivered / order.qty) * 100)}%`;
    bar.append(fillBar);
    card.append(bar);
    const progress = el('small', 'd-block wf-order-progress', templateLangString('MOD_WF_ORDER_PROGRESS', { done: n(order.delivered), qty: n(order.qty) }));
    if (isShort(order.qty)) tips?.set(progress, templateLangString('MOD_WF_ORDER_PROGRESS', { done: full(order.delivered), qty: full(order.qty) }));
    card.append(progress);

    // A delivered order shows what it paid; an open one what it would pay at today's level.
    const r = done && order.paid !== null ? { ...rewardOf(order), ...order.paid } : rewardOf(order);
    const list = el('div', 'wf-order-rewards mt-2');
    /** One reward a line; `exact`: the line with the full number, its tooltip when the line shows the short one. */
    const line = (icon, text, exact) => {
      const row = el('div', 'd-flex align-items-center wf-order-reward');
      row.append(img(icon, 'skill-icon-xs mr-1'), el('span', '', text));
      if (exact !== undefined && exact !== text) tips?.set(row, exact);
      list.append(row);
    };
    // The wage share, a line per currency its wages came in (an abyssal order's may be AP, or both after the option
    // changed); a delivered order with neither keeps its GP line.
    const rate = rateText(order.gpRate);
    const ap = apCurrency();
    if (done && order.paid !== null) {
      if (order.paid.gp > 0 || !(order.paid.ap > 0)) line(game.gp.media, templateLangString('MOD_WF_ORDER_GP_PAID', { rate, gp: numbers.shortNumber(order.paid.gp) }));
      if (order.paid.ap > 0) line(ap?.media, templateLangString('MOD_WF_ORDER_AP_PAID', { rate, ap: numbers.shortNumber(order.paid.ap) }));
    } else if (wagesOn()) {
      const gpDue = order.wages * order.gpRate;
      const apDue = (order.apWages ?? 0) * order.gpRate;
      if (gpDue >= 1) line(game.gp.media, templateLangString('MOD_WF_ORDER_GP', { rate, gp: numbers.shortNumber(gpDue) }));
      if (apDue >= 1) line(ap?.media, templateLangString('MOD_WF_ORDER_AP', { rate, ap: numbers.shortNumber(apDue) }));
      // Nothing paid in wages yet: the rate alone ("×1.5 its wages on delivery"), never "0 GP", which read as no pay;
      // its icon the currency the order's work is paid in now.
      if (gpDue < 1 && apDue < 1) {
        const inAP = order.abyssal === true && hiring.payroll?.abyssalCurrencyId?.() === AP_ID && ap !== undefined;
        line(inAP ? ap.media : game.gp.media, templateLangString('MOD_WF_ORDER_GP_RATE', { rate }));
      }
    }
    line(hiring.media, xpText(order, n(r.xp)), xpText(order, full(r.xp)));
    const token = hiring.masteryTokens?.get(game.defaultRealm)?.[0];
    if (r.tokens > 0) line(token?.media, r.tokens === 1 ? getLangString('MOD_WF_ORDER_REWARD_TOKEN') : templateLangString('MOD_WF_ORDER_REWARD_TOKENS', { count: full(r.tokens) }));
    r.items.forEach(({ itemId, qty }) => line(itemOf(itemId)?.media, templateLangString('MOD_WF_ORDER_REWARD_ITEM', { qty: n(qty), item: itemOf(itemId)?.name ?? itemId }),
      templateLangString('MOD_WF_ORDER_REWARD_ITEM', { qty: full(qty), item: itemOf(itemId)?.name ?? itemId })));
    if (r.gems > 0) line(gemTableOf(order)?.sortedDropsArray?.[0]?.item?.media, gemsText(order, full(r.gems)));
    card.append(list);
    const foot = footOf(order);
    if (foot !== null) card.append(el('small', `wf-order-foot ${foot.warn ? 'text-warning' : 'wf-subtle'}`, foot.text));
    return card;
  };

  /**
   * An open order's foot (the UI review, 7 Dec 2026): who fills it, or the first reason nothing counts, in amber: no
   * Folk on the skill (grey until the order is begun or on its last day), on strike, idle, or what it makes now isn't the item or goes to a commission or supply line.
   * { text, warn } or null for a delivered order.
   */
  const footOf = (order) => {
    if (order.state === 'done') return null;
    const folk = hiring.crew.bySkill(order.skillId);
    if (folk === undefined) return { text: templateLangString('MOD_WF_COMM_NO_FOLK', { skill: hiring.skillName(order.skillId) }), warn: model.missesFolk(order) };
    if (hiring.struck(folk)) return { text: templateLangString('MOD_WF_ORDER_FOOT_STRIKE', { name: folk.name }), warn: true };
    if (!hiring.isWorking(folk)) return { text: templateLangString('MOD_WF_ORDER_FOOT_IDLE', { name: folk.name }), warn: true };
    let makes = true;
    let made;
    try {
      const action = game.skills.getObjectByID(order.skillId)?.masteryAction;
      if (action !== undefined && action !== null) {
        const products = productsOf(action);
        makes = products.some((i) => i.id === order.itemId);
        made = products[0];
      }
    } catch { makes = true; }
    // What it makes against what the order wants, when that is the reason ("Nothing … counts" said neither).
    if (!makes && made !== undefined) {
      return { text: templateLangString('MOD_WF_ORDER_FOOT_MAKES', { name: folk.name, made: made.name, wanted: itemOf(order.itemId)?.name ?? order.itemId }), warn: true };
    }
    const last = lastMade.get(folk.id);
    if (!makes || (last?.itemId === order.itemId && !last.counted)) return { text: templateLangString('MOD_WF_ORDER_FOOT_OTHER', { name: folk.name }), warn: true };
    return { text: templateLangString('MOD_WF_ORDER_FOOT_WORKS', { name: folk.name }), warn: false };
  };

  const lockedSlot = (text) => {
    const slot = el('div', 'wf-band wf-order wf-order-empty wf-order-slot wf-subtle');
    const lock = el('i', 'fa fa-lock');
    lock.setAttribute('aria-hidden', 'true');
    slot.append(lock, el('div', '', text));
    return slot;
  };

  const viewKey = () => JSON.stringify({
    lv: level(),
    wages: wagesOn(),
    orders: board?.orders.map((o) => [o.id, o.delivered, o.state, o.aged, Math.floor(o.wages), Math.floor(o.apWages ?? 0), footOf(o)?.text ?? '']) ?? null,
  });
  let shownKey = '';

  const drawBoard = () => {
    const nodes = [];
    const slots = model.slotsFor(level());
    if (slots === 0 || board === null) {
      nodes.push(el('div', 'wf-band wf-orders-locked', templateLangString('MOD_WF_ORDERS_LOCKED', { level: `${model.BOARD_LEVEL}` })));
    } else {
      board.orders.forEach((o) => nodes.push(orderCard(o)));
      for (let i = board.orders.length; i < slots; i += 1) nodes.push(el('div', 'wf-band wf-order wf-order-empty wf-subtle', getLangString('MOD_WF_ORDER_EMPTY')));
      // Slots still to come, each with the Hiring level that opens it: the row stays full and says what is ahead. A
      // slot past the highest level cap (the fifth without Throne of the Herald) is never shown.
      for (let i = Math.max(slots, board.orders.length); i < model.MAX_ORDERS; i += 1) {
        const at = model.SLOT_LEVELS[i];
        if (at > (hiring.maxLevelCap ?? 99)) break;
        nodes.push(lockedSlot(templateLangString('MOD_WF_ORDER_SLOT_LOCKED', { level: `${at}` })));
      }
    }
    grid.classList.toggle('wf-orders-5', nodes.length > 4);
    grid.replaceChildren(...nodes);
    tips?.sweep?.();
  };

  const drawClock = () => {
    const on = board !== null && model.slotsFor(level()) > 0;
    const text = on ? templateLangString('MOD_WF_ORDERS_REFRESH', { time: time.shortTime(model.ticksLeft(board) * TICK_INTERVAL) }) : '';
    if (text !== lastClockText) {
      clock.textContent = text;
      lastClockText = text;
    }
    rerollButton.classList.toggle('d-none', !(on && model.rerollUnlocked(level())));
  };

  let lastDraw = 0;
  const render = () => {
    if (hiring === undefined || grid === null) return;
    if (document.getElementById(CONTAINER_ID)?.classList.contains('d-none')) return; // drawn when the page shows
    const now = Date.now();
    // A clock set back would hold the countdown until it caught up.
    if (!dirty && now >= lastDraw && now - lastDraw < 1000) return;
    lastDraw = now;
    try {
      drawClock();
      if (!dirty) return;
      dirty = false;
      const key = viewKey();
      if (key === shownKey) return;
      shownKey = key;
      drawBoard();
    } catch (err) { log('work orders failed', err); }
  };

  const api = {
    get board() { return board; },
    wire,
    unwire,
    render,
    markDirty,
    candidates: () => candidates(),
    candidateFor: (skillId, itemId) => candidateFor(skillId, itemId),
    /** Whether this skill is one you haven't unlocked: no board asks for its goods. */
    locked,
    amountFor: (skillId, itemId, hours) => amountFor(candidateFor(skillId, itemId), hours),
    refreshNow: () => { refreshNow(); },
    /** Dev aid: the board's clock moved by `ticks`. */
    advance: (ticks) => { if (board !== null && model.advance(board, ticks)) refreshNow(); markDirty(); },
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.workOrders = api;
  });

  ctx.onCharacterLoaded(() => {
    // The saved board (null before it opened, or in a save from an older build).
    const saved = hiring.crew.board;
    board = saved === null ? null : model.normalizeBoard(saved);
    hiring.crew.board = board;
    seenLevel = level();
    costs?.reset();
    try { resizeOld(); } catch (err) { log('old orders not resized', err); }
    fillNow();
    // After payroll's: the wage of the action that just ran is in by then.
    hiring.events.on('folkPaid', onPaid);
    hiring.events.on('folkActionDone', onActionDone);
    hiring.events.on('folkMade', onMade);
    hiring.events.on('folkFired', ({ folk }) => { sticky.delete(folk.id); actions.delete(folk.id); lastMade.delete(folk.id); markDirty(); });
    hiring.events.on('folkAssigned', ({ folk }) => sticky.delete(folk.id));
    ['crewChanged', 'folkPromoted', 'folkStarted', 'folkReleased', 'folkStruck', 'folkHired', 'folkAssigned'].forEach((name) => hiring.events.on(name, markDirty));
    log('work orders ready', board === null ? 'board locked' : `${board.orders.length} order(s)`);
  });

  return api;
}
