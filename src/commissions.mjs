// Township Commissions on the Hiring page (build .163): the town's board, sending a Folk, runs to town, paying the
// town's rewards. Game-facing; the rules are in commissions-model.mjs, passed in from setup.mjs.
//
// Only with Township in the game (the full game), once your town is founded and Hiring reaches 30. A Folk sent on a
// commission is the one that holds its skill; from then on every item of the commission it makes goes to its room's
// town side (room.mjs asks `claim`). After each of its actions, when the room holds the rest of the amount or what it
// made leaves no space for one more action (its own stock left out), the Folk stops at the next tick and sets off: for 45 minutes of game time it makes
// nothing, the 'work' guard refuses a start ("On its way to the Miller"), and at the end what it carried is delivered,
// its time is paid as wages, anything past the amount goes home and the Folk starts its skill again on what it was
// doing. The clocks (the board's day, each commission's deadline, runs, Standing's fading) are our own tick count on
// Game.tick, so offline time counts.
//
// What it does not do yet (H1): switch a Folk's recipe to the asked item (the card says when it makes something else);
// remember what a Folk was doing across a reload in the middle of a run (it then waits to be started again).

const CONTAINER_ID = 'worker-folks-container';
export const BLOCK_ID = 'worker-folks-commissions';
const CHECK_TICKS = 20;
/** A board nothing can fill (too few things you can make yet) looks again after this many ticks, not every second. */
const REFILL_TICKS = 1200;
/** How often the board looks whether the town still owes the charter (every 10 s). */
const CHARTER_CHECK_TICKS = 200;

export function install(ctx, { swalClass, getHiring, model, pace, stories = [], resume, time, numbers, tips, marquee, popupDidRender, log }) {
  let hiring;
  let state = null;
  let ticks = 0;
  /** When a board left with an empty place is filled again (REFILL_TICKS). */
  let refillAt = 0;
  /** Folks whose run starts at the next tick (decided after an action, started outside it). */
  const due = new Set();
  /** Folks a courier serves whose room filled up: they stop at the next tick, until a courier takes the load. */
  const fullDue = new Set();
  /** Folk id → { tick, value }: whether a courier serves it, looked up at most once a second. */
  const servedKept = new Map();
  /** Commission id → { tick, qty }: its items aboard carriers, counted at most once a second. */
  const aboardKept = new Map();
  /** The tick of the last load: the jobs' first tick is still to come just after it. */
  let loadedAt = 0;
  /** What a Folk was working on when it set off, to start it again on its return (not saved). */
  const picks = new Map();
  let nextId = 0;
  const makeId = () => `tc${Date.now().toString(36)}${(nextId++).toString(36)}`;

  let dirty = true;
  let block = null;
  let grid = null;
  let clock = null;
  let standingEl = null;
  let lastClockText = '';

  const township = () => game.township;
  const exists = () => township() !== undefined;
  const founded = () => exists() && township().isUnlocked !== false && township().townData?.townCreated === true;
  const level = () => hiring?.level ?? 0;
  const isOpen = () => founded() && level() >= model.BOARD_LEVEL;
  const tier = () => model.tierOf(state?.standing.points ?? 0);
  const slots = () => model.slotsFor(tier());
  const media = (path) => hiring.getMediaURL(path);
  const portraitOf = (figure) => media(`assets/figure_${figure.toLowerCase()}.webp`);
  const figureName = (id) => getLangString(`MOD_WF_FIGURE_${id}`);
  const itemOf = (id) => game.items.getObjectByID(id);
  const resourceOf = (id) => township()?.resources?.getObjectByID(id);
  // Shown numbers: the short form past 9,999 ("540K", "169.5K"), built on the game's formatters; the exact one in
  // tooltips. Amounts here are hours of work, so a big recipe yield reaches six digits.
  const n = (v) => numbers.shortNumber(Math.floor(v));
  const full = (v) => numberWithCommas(Math.floor(v));
  const isShort = (v) => n(v) !== full(v);
  const markDirty = () => { dirty = true; };
  const online = () => game._isInOnlineLoop;
  const byId = (id) => (id === null ? undefined : hiring.crew.byId(id));
  const commissionById = (id) => state?.commissions.find((c) => c.id === id);
  // Hiring XP for a commission: hours of the Hiring pace for the work it asks, at your level when it is delivered.
  const xpOf = (c) => Math.max(1, Math.ceil(pace.commissionXP(c.hours, level())));

  // ---- the board ---------------------------------------------------------------------------------------------------

  const rollOpts = () => ({
    candidates: hiring.workOrders?.candidates() ?? [],
    townshipLevel: township()?.level ?? 1,
    stock: Object.fromEntries(model.FIGURES.map((f) => [f.resource, resourceOf(f.resource)?.amount ?? 0])),
    season: township()?.townData?.season?.localID ?? null,
    tier: tier(),
    stories,
    makeId,
  });
  const fillNow = () => {
    if (!isOpen()) return;
    if (state === null) {
      state = model.createState();
      hiring.crew.commissions = state;
    }
    if (model.fill(state, rollOpts(), slots()).length > 0) markDirty();
    refillAt = state.commissions.length < slots() ? ticks + REFILL_TICKS : 0;
  };

  // ---- the Guild Charter (Known) -----------------------------------------------------------------------------------

  const charterItem = (id = model.CHARTER_ID) => game.items.getObjectByID(`worker_folks:${id}`);
  const buildingOf = (id) => township()?.buildings?.getObjectByID(`worker_folks:${id}`);
  const hallOf = () => buildingOf(model.HALL_ID);
  const found = (item) => {
    try { return item !== undefined && game.stats.itemFindCount(item) > 0; } catch { return false; }
  };
  /**
   * The town hands over each charter once its tier is reached (Known: the Guild Charter; Honoured: Freedom of the
   * Town), and again if it was never found (lost to a full bank in an older build, say). Bank space or not: it is one
   * item, and the Township building it opens asks for it.
   */
  const grantCharter = () => {
    for (const ch of model.CHARTERS) {
      const item = charterItem(ch.itemId);
      if (item === undefined || buildingOf(ch.buildingId) === undefined || !model.charterDue(state, found(item), ch.tier)) continue;
      try {
        game.bank.addItem(item, 1, true, true, true, true, 'worker_folks.Commissions');
      } catch (err) { log(`${ch.itemId} not given`, err); continue; }
      notify('success', getLangString(`MOD_WF_COMM_CHARTER_GIVEN_${ch.itemId}`), item.media);
      log(`${ch.itemId} given`);
      markDirty();
    }
    // A finished story's deed, likewise once and again if it was never found.
    for (const id of model.deedsDue(state, (storyId) => found(charterItem(model.deedId(storyId))))) {
      const item = charterItem(model.deedId(id));
      if (item === undefined || buildingOf(model.storyBuildingId(id)) === undefined) continue;
      try {
        game.bank.addItem(item, 1, true, true, true, true, 'worker_folks.Commissions');
      } catch (err) { log(`deed ${id} not given`, err); continue; }
      notify('success', templateLangString('MOD_WF_STORY_DEED_GIVEN', { story: storyTitle(id), building: getLangString(`MOD_WF_STORY_${id}_BUILDING`) }), item.media);
      log(`deed ${id} given`);
      markDirty();
    }
  };
  const storyTitle = (id) => getLangString(`MOD_WF_STORY_${id}_TITLE`);
  /** The Guild Square's stages built in Grasslands and what they give the town now (efficiency counted), or null without them. */
  const squares = () => {
    const square = buildingOf(model.SQUARE_ID);
    const biome = township()?.biomes?.getObjectByID(model.HALL_BIOME);
    if (square === undefined || biome === undefined) return null;
    try {
      const built = biome.getBuildingCount(square);
      const share = built * (biome.getBuildingEfficiency(square) / 100);
      const r = (v) => Math.round(share * v * 10) / 10;
      return { built, happiness: r(model.SQUARE_HAPPINESS), education: r(model.SQUARE_EDUCATION) };
    } catch { return null; }
  };

  // ---- Townsfolk and Local (Trusted) -------------------------------------------------------------------------------

  /** The town's happiness in percent, or NaN when it can't be read. */
  const happiness = () => {
    const ts = township();
    const v = ts?.currentHappiness ?? ts?.townData?.happiness;
    return typeof v === 'number' ? v : NaN;
  };
  /** A shop hire from Trusted on is one in four times from your own town: the Local trait, for good. */
  const onHired = ({ folk, source }) => {
    if (source !== 'shop' || state === null || !founded() || folk === undefined) return;
    if (!model.townsfolkRoll(tier())) return;
    folk.townsfolk = true;
    log(`${folk.name} is a Townsfolk`);
    notify('success', templateLangString('MOD_WF_COMM_TOWNSFOLK_HIRED', { name: folk.name }), media('assets/town_badge.webp'));
    hiring.renderQueue.folks = true;
  };
  /** With a Hall built: how many Guild Heirlooms the guild holds and what the town makes of the find chance. */

  /** The Guild Hall's stages built in Grasslands and the wage relief they give now (efficiency counted), or null without them. */
  const halls = () => {
    const hall = hallOf();
    const biome = township()?.biomes?.getObjectByID(model.HALL_BIOME);
    if (hall === undefined || biome === undefined) return null;
    let built = 0;
    let efficiency = 0;
    let relief = 0;
    try {
      built = biome.getBuildingCount(hall);
      efficiency = biome.getBuildingEfficiency(hall);
      relief = built > 0 ? Math.max(1, built * (efficiency / 100)) * model.HALL_WAGE_DISCOUNT : 0;
    } catch { return null; }
    return { built, efficiency, relief: Math.round(relief * 10) / 10 };
  };
  /**
   * Township recomputes the player's modifiers only on some events (a season change, worship), not when a building is
   * built, destroyed or wears down, so a new Hall's wage relief would wait for an unrelated stat change. When the Halls'
   * count or efficiency changes (each 1% of wear counts, though the shown relief is rounded), recompute once. The first
   * check after load only records them: loading computes every stat already.
   */
  let hallKey;
  const syncHalls = () => {
    const h = halls();
    const key = h === null ? '' : `${h.built}:${h.efficiency}`;
    if (hallKey !== undefined && key !== hallKey) {
      try {
        // Township keeps each building's count x efficiency multiplier until told to refresh it.
        township().setBuildingProvidedStatsMultiplier(hallOf());
        township().computeProvidedStats(true);
      } catch (err) { log('hall stats not updated', err); }
    }
    hallKey = key;
  };

  /** `away`: the line Welcome Back shows for it when it happens while you are away (none: only the board says it). */
  const notify = (kind, text, icon, away) => {
    if (!online()) {
      if (away !== undefined) hiring.tellAway?.({ kind, text: away, icon });
      return;
    }
    if (kind === 'error') game.notifications.createErrorNotification('worker_folks:commission', text);
    else game.notifications.createSuccessNotification('worker_folks:commission', text, icon);
  };
  /** The same words in the notice and in Welcome Back. */
  const tell = (kind, text, icon) => notify(kind, text, icon, text);
  const line = (c, kind, index) => getLangString(`MOD_WF_FIGURE_${c.figure}_${kind}_${index}`);
  // The amount never ends a line apart from its item ("60 / Golden Potion I"): the space after it does not break.
  const tieQty = (text) => text.replace('\u0001 ', '\u00a0').replace('\u0001', '');
  const askText = (c) => tieQty(templateLangString('MOD_WF_COMM_ASK', { qty: `${n(c.qty)}\u0001`, item: itemOf(c.itemId)?.name ?? c.itemId }));
  // The same for a popup: the item's name is kept from the skill chips ("Crafting Potion I" is no Crafting skill).
  const askHtml = (c) => tieQty(templateLangString('MOD_WF_COMM_ASK', { qty: `${n(c.qty)}\u0001`, item: `<span class="wf-item-name">${itemOf(c.itemId)?.name ?? c.itemId}</span>` }));

  /** Room left in the town's storage (all resources share it); Infinity when it can't be read. */
  const storageFree = () => {
    const ts = township();
    if (ts === undefined) return Infinity;
    try { return Math.max(0, Math.floor(ts.getMaxStorage() - ts.getUsedStorage())); } catch { return Infinity; }
  };

  /** Township resources, as far as the town's storage takes them; returns what went in. */
  const addResources = (id, amount) => {
    const ts = township();
    const resource = resourceOf(id);
    if (ts === undefined || resource === undefined || !(amount > 0)) return 0;
    const add = Math.min(Math.floor(amount), storageFree());
    if (add > 0) {
      resource.amount += add;
      try { ts.onResourceAmountChange(); } catch {}
    }
    return add;
  };
  const resourceText = (id, amount) => templateLangString('MOD_WF_COMM_REWARD_RESOURCE', { qty: n(amount), resource: resourceOf(id)?.name ?? id });

  /** What a commission pays now, your Town Standing bonus (the guild tree's) counted: what the card says is what comes. */
  const payoutOf = (c) => {
    const p = model.payout(c);
    return { ...p, standing: Math.round(p.standing * (1 + Math.max(0, hiring.playerModifier?.('townStanding') ?? 0) / 100)) };
  };

  /** Pays a delivered commission: resources, Standing, Hiring XP; shown even with Folks' gain popups hidden. */
  const payDelivered = (c, folk, credit = folk) => {
    const p = payoutOf(c);
    const added = addResources(c.resourceId, p.resources);
    const tiers = model.gainStanding(state.standing, p.standing);
    model.noteReached(state);
    const xp = xpOf(c);
    const turn = hiring.folkTurn;
    hiring.folkTurn = false;
    try { hiring.addXP(xp); } finally { hiring.folkTurn = turn; }
    state.delivered += 1;
    // lost: what the town's full storage turned away, so the card can say so rather than show "0 Food".
    c.paid = { resources: added, lost: Math.max(0, Math.floor(p.resources) - added), standing: p.standing, late: p.late };
    const thanks = line(c, p.late ? 'LATE' : 'THANKS', 1 + Math.floor(Math.random() * (p.late ? model.LINES.late : model.LINES.thanks)));
    const parts = [...(added > 0 ? [resourceText(c.resourceId, added)] : []), templateLangString('MOD_WF_COMM_REWARD_STANDING', { points: n(p.standing) }), templateLangString('MOD_WF_COMM_REWARD_XP', { xp: n(xp) })];
    notify('success', templateLangString('MOD_WF_COMM_DELIVERED', { figure: figureName(c.figure), name: folk?.name ?? '', what: askText(c), line: thanks, rewards: parts.join(getLangString('MOD_WF_LIST_SEP')) }), portraitOf(c.figure), templateLangString('MOD_WF_COMM_DELIVERED_AWAY', { what: askText(c), rewards: parts.join(getLangString('MOD_WF_LIST_SEP')) }));
    if (added < p.resources) tell('error', templateLangString('MOD_WF_COMM_STORAGE_LOST', { lost: resourceText(c.resourceId, p.resources - added) }));
    if (tiers.after > tiers.before) {
      const id = model.TIERS[tiers.after].id;
      // What the tier does now (Trusted: a fourth commission and Townsfolk); the charters bring their own notice.
      const gives = id === 'Trusted' ? ` ${getLangString('MOD_WF_COMM_TIER_GIVES_Trusted')}` : '';
      tell('success', `${templateLangString('MOD_WF_COMM_TIER_UP', { tier: getLangString(`MOD_WF_STANDING_${id}`) })}${gives}`, township()?.media);
    }
    hiring.events.emit('commissionDelivered', { commission: c, folk: credit ?? folk, carriedBy: credit === folk ? null : folk?.id ?? null, reward: { ...p, resources: added, xp }, offline: !online() });
    log(`commission delivered: ${c.id} ${c.figure} ${c.itemId} ×${c.qty}`, p);
    if (c.story !== undefined) {
      // The next step takes the card's place; the last one finishes the story and the town hands over its deed.
      const r = model.advanceStory(state, c, rollOpts(), (credit ?? folk)?.name ?? null, Date.now());
      if (r.finished !== null) {
        tell('success', templateLangString('MOD_WF_STORY_FINISHED', { story: storyTitle(r.finished.id), line: getLangString(`MOD_WF_STORY_${r.finished.id}_DONE`) }), media(model.storyMedia(r.finished.id)));
        log(`story finished: ${r.finished.id}`);
      } else {
        const step = state.stories.active?.step ?? c.story.step + 1;
        notify('success', templateLangString('MOD_WF_STORY_NEXT', { story: storyTitle(c.story.id), step: full(step), steps: full(model.storyOf(stories, c.story.id)?.steps.length ?? 3) }), portraitOf(c.figure));
      }
    }
    grantCharter();
    markDirty();
  };

  /** A figure withdraws a commission a day past its deadline: what came is paid without the bonus, the rest goes home. */
  const onWithdrawn = (c) => {
    const folk = byId(c.folkId);
    c.folkId = null;
    if (folk !== undefined && state.runs[folk.id] === undefined) hiring.room?.townHome(folk);
    const due = Math.floor(model.proRata(c).resources);
    const paid = addResources(c.resourceId, due);
    const lost = Math.max(0, due - paid);
    c.paid = { resources: paid, lost, standing: 0, late: true };
    const key = due <= 0 ? 'MOD_WF_COMM_WITHDRAWN_NONE' : paid > 0 ? 'MOD_WF_COMM_WITHDRAWN' : 'MOD_WF_COMM_WITHDRAWN_LOST';
    tell('error', templateLangString(key, { figure: figureName(c.figure), what: askText(c), paid: resourceText(c.resourceId, paid), lost: resourceText(c.resourceId, lost) }));
    if (paid > 0 && lost > 0) tell('error', templateLangString('MOD_WF_COMM_STORAGE_LOST', { lost: resourceText(c.resourceId, lost) }));
    if (c.story !== undefined) tell('error', templateLangString('MOD_WF_STORY_ENDED', { story: storyTitle(c.story.id), figure: figureName(c.figure) }));
    hiring.events.emit('commissionWithdrawn', { commission: c, folk, offline: !online() });
    hiring.renderQueue.folks = true;
    markDirty();
  };

  // ---- sending a Folk, runs ----------------------------------------------------------------------------------------

  /** Whether a courier on its job calls at this Folk: it then makes no run of its own. */
  const served = (folk) => {
    const kept = servedKept.get(folk.id);
    if (kept !== undefined && ticks - kept.tick < CHECK_TICKS) return kept.value;
    const value = (hiring.carry?.servedBy(folk, { running: ticks - loadedAt >= CHECK_TICKS * 2 }).length ?? 0) > 0;
    servedKept.set(folk.id, { tick: ticks, value });
    return value;
  };
  /** How many of this commission's items ride with carriers. */
  const aboardFor = (c) => {
    const kept = aboardKept.get(c.id);
    if (kept !== undefined && ticks - kept.tick < CHECK_TICKS) return kept.qty;
    const qty = hiring.crew.all.filter((f) => hiring.room?.isCarrier(f) === true).reduce((sum, f) => sum + hiring.room.townQty(f, c.itemIds), 0);
    aboardKept.set(c.id, { tick: ticks, qty });
    return qty;
  };
  const claimsMore = (folk, c) => model.claimsMore({ townQty: hiring.room?.townQty(folk, c.itemIds) ?? 0, aboard: aboardFor(c), remaining: model.remaining(c) });

  /** The commission this Folk's action fills with `item`, or undefined (room.mjs diverts the item when there is one). */
  const claim = (folk, item) => {
    if (state === null || folk === undefined || item === undefined || state.runs[folk.id] !== undefined) return undefined;
    const c = model.commissionOf(state, folk.id);
    if (c === undefined || !c.itemIds.includes(item.id)) return undefined;
    // A served Folk has no run to size its load: it stops claiming once enough is on its way.
    return served(folk) && !claimsMore(folk, c) ? undefined : c;
  };

  /** On no run and not working its skill: sent, but making nothing. */
  const idle = (folk) => {
    if (state?.runs[folk.id] !== undefined) return false;
    const skill = hiring.skillOf(folk);
    return skill === undefined || !hiring.delegated.has(skill);
  };
  /** The Folk still walking for this commission after you recalled it, or undefined. */
  const walkerOf = (c) => {
    const id = Object.keys(state?.runs ?? {}).find((folkId) => state.runs[folkId].commissionId === c.id && folkId !== c.folkId);
    return id === undefined ? undefined : byId(id);
  };

  const send = (c) => {
    if (state === null || c.state !== 'open' || c.folkId !== null) return;
    const folk = hiring.crew.bySkill(c.skillId);
    const skillName = hiring.skillName(c.skillId);
    if (folk === undefined) { notify('error', templateLangString('MOD_WF_COMM_NO_FOLK', { skill: skillName })); return; }
    const other = model.commissionOf(state, folk.id);
    if (other !== undefined) { notify('error', templateLangString('MOD_WF_COMM_BUSY', { name: folk.name, figure: figureName(other.figure) })); return; }
    if (hiring.struck(folk)) { notify('error', templateLangString('MOD_WF_ORDER_FOOT_STRIKE', { name: folk.name })); return; }
    c.folkId = folk.id;
    // A Folk not at work makes nothing for the town until its skill is started: the notice asks for it.
    notify('success', templateLangString(idle(folk) ? 'MOD_WF_COMM_SENT_IDLE' : 'MOD_WF_COMM_SENT', { name: folk.name, figure: figureName(c.figure), item: itemOf(c.itemId)?.name ?? c.itemId }), portraitOf(c.figure));
    log(`commission ${c.id}: ${folk.name} sent`);
    hiring.renderQueue.folks = true;
    markDirty();
  };

  /** Takes a Folk off its commission: the commission waits for another, what its room holds for the town goes home. */
  const recall = (c) => {
    const folk = byId(c.folkId);
    c.folkId = null;
    if (folk !== undefined && state.runs[folk.id] === undefined) hiring.room?.townHome(folk);
    hiring.renderQueue.folks = true;
    markDirty();
  };

  /**
   * Declining a commission no Folk is on (build .248): a quarter of its Standing, asked first. The figure withdraws it:
   * what came is paid without the bonus, and its place stays empty until the board refreshes.
   */
  const decline = (c) => {
    if (state === null) return;
    const r = model.decline(state, c);
    if (r === null) return;
    const paid = addResources(c.resourceId, r.resources);
    const lost = Math.max(0, Math.floor(r.resources) - paid);
    c.paid = { resources: paid, lost, standing: 0, late: false, price: r.price };
    notify('error', templateLangString('MOD_WF_COMM_DECLINED', { figure: figureName(c.figure), what: askText(c), points: standingText(r.price) }), portraitOf(c.figure));
    if (lost > 0) notify('error', templateLangString('MOD_WF_COMM_STORAGE_LOST', { lost: resourceText(c.resourceId, lost) }));
    if (c.story !== undefined) notify('error', templateLangString('MOD_WF_STORY_ENDED', { story: storyTitle(c.story.id), figure: figureName(c.figure) }));
    hiring.events.emit('commissionWithdrawn', { commission: c, folk: undefined, declined: true, offline: false });
    log(`commission declined: ${c.id} ${c.figure} ${c.itemId}, ${r.price} Standing`);
    markDirty();
  };
  /** Standing points as a card shows them: a whole number, or one decimal under 10 (a quarter of 8 h is 2). */
  const standingText = (points) => numberWithCommas(points >= 10 ? Math.round(points) : Math.round(points * 10) / 10);
  const openDecline = (c) => {
    if (state === null || !model.canDecline(c)) return;
    const price = model.declinePrice(state, c);
    const body = `<div class="text-center">${templateLangString('MOD_WF_COMM_DECLINE_TEXT', { figure: `<span class="font-w600">${figureName(c.figure)}</span>`, what: askHtml(c) })}</div>`
      + `<div class="wf-band text-center mt-3">${templateLangString('MOD_WF_COMM_DECLINE_COST', { points: `<span class="font-w600 text-warning">${standingText(price)}</span>` })}</div>`;
    SwalLocale.fire({
      didRender: popupDidRender,
      title: getLangString('MOD_WF_COMM_DECLINE_TITLE'),
      html: body,
      imageUrl: portraitOf(c.figure),
      imageWidth: 64,
      imageHeight: 64,
      imageAlt: '',
      // Standing goes for good: red confirm, blue-outline cancel, like Forget.
      customClass: swalClass({ popup: 'wf-ui wf-pic', confirmButton: 'btn btn-danger m-1' }),
      showCancelButton: true,
      confirmButtonText: getLangString('MOD_WF_COMM_DECLINE'),
      cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
    }).then((result) => {
      // Asked again: a Folk may have been sent while the popup was open.
      if (result.isConfirmed && model.canDecline(c)) decline(c);
    });
  };

  /**
   * Commissions posted before materials counted (build .248): each open one shrinks to the hours it asks for, never
   * below what came (one that already has as much is delivered and paid); an untouched one on an item the town no
   * longer asks for (a monster drop in its chain) goes, and the board fills its place. Every load: a commission
   * posted since already has its amount.
   */
  const resizeOld = () => {
    if (state === null) return;
    const gone = [];
    for (const c of state.commissions) {
      if (c.state !== 'open') continue;
      const cand = hiring.workOrders?.candidateFor(c.skillId, c.itemId);
      // What counts for it as the recipe has it now (a dish's perfect version did not before).
      if (cand !== undefined) c.itemIds = [...new Set([...c.itemIds, ...cand.itemIds])];
      if ((cand?.askable === false || hiring.workOrders?.locked?.(c.skillId) === true) && c.delivered === 0 && c.folkId === null && c.story === undefined) { gone.push(c); continue; }
      const qty = hiring.workOrders?.amountFor(c.skillId, c.itemId, c.hours) ?? null;
      if (qty === null) continue;
      const folk = byId(c.folkId);
      const before = c.qty;
      if (model.shrink(c, qty)) {
        if (folk !== undefined && state.runs[folk.id] === undefined) hiring.room?.townHome(folk);
        payDelivered(c, folk);
      }
      if (c.qty !== before) log(`commission ${c.id} ${c.itemId}: ${before} → ${c.qty}`);
    }
    if (gone.length > 0) {
      state.commissions = state.commissions.filter((c) => !gone.includes(c));
      log(`commissions withdrawn: ${gone.map((c) => c.itemId).join(', ')}`);
    }
  };

  const nextMs = (folk, intervalMs) => (intervalMs > 0 ? intervalMs : (hiring.skillOf(folk)?.actionTimer?.maxTicks ?? 0) * TICK_INTERVAL);

  const afterAction = ({ folk, intervalMs }) => {
    if (state === null || folk === undefined || state.runs[folk.id] !== undefined) return;
    const c = model.commissionOf(state, folk.id);
    if (c === undefined || hiring.room === undefined) return;
    const townQty = hiring.room.townQty(folk, c.itemIds);
    const madeMs = hiring.room.madeMs(folk);
    const capMs = hiring.room.capMs(folk);
    if (served(folk)) {
      if (townQty > 0 && claimsMore(folk, c) && madeMs + Math.max(0, nextMs(folk, intervalMs)) > capMs) fullDue.add(folk.id);
      return;
    }
    if (model.runDue({ townQty, remaining: model.remaining(c), madeMs, capMs, nextMs: nextMs(folk, intervalMs) })) due.add(folk.id);
  };

  /**
   * Once a second. A Folk with town goods and no courier now sets off by itself with a room's worth of them or the rest
   * (one stopped full starts again after the run). Town goods nothing will hand in go over to the haul side. Stock the
   * growing load leaves no space for goes home.
   */
  const townCheck = () => {
    for (const folk of hiring.crew.all) {
      if (folk.room === undefined || Object.keys(folk.room.town ?? {}).length === 0) continue;
      const c = model.commissionOf(state, folk.id);
      const onRun = state.runs[folk.id] !== undefined;
      if (c === undefined) {
        if (model.townStray({ hasCommission: false, onRun, onStrike: folk.onStrike === true, carrier: hiring.room?.isCarrier(folk) === true || hiring.jobs?.isReturningCarrier(folk) === true })) hiring.room?.townHome(folk);
        continue;
      }
      if (!onRun) hiring.room.trimStock(folk);
      if (onRun || due.has(folk.id) || !hiring.folkAvailable(folk) || served(folk)) continue;
      const townQty = hiring.room.townQty(folk, c.itemIds);
      const wasFull = hiring.room.isFull(folk);
      if (townQty > 0 && (wasFull || model.runDue({ townQty, remaining: model.remaining(c), madeMs: hiring.room.madeMs(folk), capMs: hiring.room.capMs(folk), nextMs: nextMs(folk, 0) }))) startRun(folk.id, { wasFull });
    }
  };

  /**
   * A carrier hands in what it holds for the town: each open commission, soonest deadline first. The notice names the
   * carrier; a story's credit stays with the Folk on the commission. What none wants goes to the carrier's haul side.
   */
  const handIn = (courier) => {
    const delivered = [];
    if (state !== null) {
      for (const c of model.handInOrder(state.commissions)) {
        const taken = hiring.room.takeTown(courier, c.itemIds, model.remaining(c));
        if (taken <= 0) continue;
        // Read first: a finished commission lets go of its Folk.
        const maker = byId(c.folkId);
        const { added, done } = model.deliver(c, taken);
        delivered.push({ commissionId: c.id, figure: c.figure, itemId: c.itemId, qty: added, done });
        if (done) {
          payDelivered(c, courier, maker);
          if (maker !== undefined && state.runs[maker.id] === undefined) hiring.room.townHome(maker);
        } else if (added > 0) {
          notify('success', templateLangString('MOD_WF_COMM_RUN_DONE', { name: courier.name, figure: figureName(c.figure), qty: n(added), left: n(model.remaining(c)) }), portraitOf(c.figure));
        }
      }
    }
    const home = (hiring.room.roomOf(courier)?.town ?? []).map(({ itemId, qty }) => ({ itemId, qty }));
    hiring.room.townHome(courier);
    aboardKept.clear();
    hiring.renderQueue.folks = true;
    markDirty();
    return { delivered, home };
  };

  const startRun = (folkId, { wasFull = false } = {}) => {
    const folk = byId(folkId);
    const c = folk === undefined ? undefined : model.commissionOf(state, folkId);
    if (c === undefined || state.runs[folkId] !== undefined) return;
    // The wage of the action that filled the load may have ended in a strike: it goes once it is back (townCheck).
    if (!hiring.folkAvailable(folk)) return;
    const skill = hiring.skillOf(folk);
    const working = skill !== undefined && hiring.delegated.has(skill);
    // Its last inputs often go into the load's last action: it goes back to work once it has inputs again.
    const wasDry = !working && hiring.room?.stoppedDry(folk) === true;
    // A Folk stopped full has lost its pick in some skills: what it last worked on is what it goes back to.
    const pick = working ? resume.selectionOf(skill) : wasFull || wasDry ? hiring.lastPick?.(skill) ?? null : null;
    if (working) {
      picks.set(folkId, pick);
      hiring.forceStop(skill);
    }
    // The pick goes into the save as ids too, so the Folk starts on the same thing after a reload.
    // A Local Folk knows the way: half the time.
    // The skill too: its wage pays for the run, whatever the Folk is put on meanwhile.
    state.runs[folkId] = { ticks: model.runTicksFor(folk.townsfolk === true), commissionId: c.id, restart: working || wasFull || wasDry, pick: resume.toSaved(pick), skillId: skill?.id ?? null };
    const carried = hiring.room?.townQty(folk, c.itemIds) ?? 0;
    notify('success', templateLangString('MOD_WF_COMM_RUN_START', { name: folk.name, figure: figureName(c.figure), qty: n(carried), item: itemOf(c.itemId)?.name ?? c.itemId }), portraitOf(c.figure));
    hiring.events.emit('commissionRun', { commission: c, folk, qty: carried, offline: !online() });
    hiring.renderQueue.folks = true;
    markDirty();
  };

  /** Back at work after a run: the skill started again on what it was doing, as an auto-restart would. */
  const restart = (folk, saved, kept) => {
    const skill = hiring.skillOf(folk);
    const pick = kept ?? resume.fromSaved(skill, saved, game);
    if (skill === undefined || skill.isActive || hiring.delegated.has(skill) || !hiring.folkAvailable(folk)) return;
    if (hiring.workRefusal(folk, skill) !== '') {
      // Refused what it was on; its stock list may hold something it can work.
      hiring.keep?.waits(folk, 'refused');
      return;
    }
    try {
      hiring.startForFolk(skill, () => resume.startAgain(skill, pick ?? resume.selectionOf(skill)));
    } catch (err) {
      log('commission restart failed', err);
    }
    if (!hiring.delegated.has(skill) && skill.isActive && game.activeAction !== skill) {
      try { skill.stop(); } catch { skill.isActive = false; }
    }
    // Out of inputs meanwhile: with goods to keep in stock it waits for them and starts by itself.
    if (!hiring.delegated.has(skill)) hiring.keep?.waits(folk, 'notStarted');
  };

  const finishRun = (folkId) => {
    const run = state.runs[folkId];
    delete state.runs[folkId];
    const folk = byId(folkId);
    if (folk === undefined) return;
    const c = commissionById(run.commissionId);
    const skill = hiring.skillOf(folk);
    if (c !== undefined && c.state === 'open' && c.folkId === folk.id) {
      const taken = hiring.room?.takeTown(folk, c.itemIds, model.remaining(c)) ?? 0;
      const { added, done } = model.deliver(c, taken);
      hiring.room?.townHome(folk);
      if (done) payDelivered(c, folk);
      else if (added > 0) notify('success', templateLangString('MOD_WF_COMM_RUN_DONE', { name: folk.name, figure: figureName(c.figure), qty: n(added), left: n(model.remaining(c)) }), portraitOf(c.figure));
    } else {
      hiring.room?.townHome(folk);
    }
    // Taken off its skill during the run (You picked there), it walked all the same: paid by the skill it left from,
    // for what it worked on there.
    const paidFor = hiring.delegableSkills.find((s) => s.id === run.skillId) ?? skill;
    const kept = picks.get(folkId);
    picks.delete(folkId);
    const workedOn = kept ?? resume.fromSaved(paidFor, run.pick, game);
    if (paidFor !== undefined) hiring.payroll?.chargeTime?.(folk, paidFor, model.runTicksFor(folk.townsfolk === true) * TICK_INTERVAL, workedOn);
    if (run.restart) {
      // A Folk stopped full: its room has space again.
      // Put on another skill meanwhile, it starts on what is picked there.
      if (hiring.room?.afterRun(folk) !== false) restart(folk, run.pick, skill?.id === run.skillId ? kept : undefined);
      // Its own stock can't feed an action: with a stock list it waits for that, or works another line.
      else if (skill !== undefined && !hiring.delegated.has(skill)) hiring.keep?.waits(folk, 'notStarted');
    }
    hiring.renderQueue.folks = true;
    markDirty();
  };

  // ---- the clock ---------------------------------------------------------------------------------------------------

  ctx.patch(Game, 'tick').after(function () {
    if (hiring === undefined || this.isGolbinRaid) return;
    ticks += 1;
    if (state === null) {
      if (ticks % CHECK_TICKS === 0) fillNow();
      return;
    }
    const r = model.advance(state, 1);
    r.late.forEach((c) => notify('error', templateLangString('MOD_WF_COMM_LATE', { figure: figureName(c.figure), what: askText(c) })));
    r.withdrawn.forEach(onWithdrawn);
    if (r.refresh && isOpen()) {
      model.refresh(state, rollOpts(), slots());
      markDirty();
    }
    for (const [folkId, run] of Object.entries(state.runs)) {
      run.ticks -= 1;
      if (run.ticks <= 0) finishRun(folkId);
    }
    if (due.size > 0) {
      const ids = [...due];
      due.clear();
      ids.forEach((id) => startRun(id));
    }
    if (fullDue.size > 0) {
      const ids = [...fullDue];
      fullDue.clear();
      ids.forEach((id) => {
        const folk = byId(id);
        if (folk !== undefined && served(folk)) hiring.room?.stopFull(folk);
      });
    }
    if (ticks % CHECK_TICKS === 0) townCheck();
    if (ticks % CHECK_TICKS === 0 && ticks >= refillAt && state.commissions.length < slots()) fillNow();
    if (ticks % CHARTER_CHECK_TICKS === 0) {
      grantCharter();
      syncHalls();
    }
  });

  // ---- the card line -----------------------------------------------------------------------------------------------

  /** What the commission's item is made by now, as far as the skill says (undefined: can't tell). */
  const makesItem = (folk, c) => {
    const skill = hiring.skillOf(folk);
    if (skill === undefined || !hiring.delegated.has(skill)) return undefined;
    try {
      const action = skill.masteryAction;
      const ids = [action?.product?.id, action?.perfectItem?.id, ...(Array.isArray(action?.potions) ? action.potions.map((p) => p?.id) : [])].filter(Boolean);
      return ids.length === 0 ? undefined : ids.some((id) => c.itemIds.includes(id));
    } catch { return undefined; }
  };

  const cardView = (folk) => {
    if (state === null || folk === undefined) return undefined;
    const c = model.commissionOf(state, folk.id);
    const run = state.runs[folk.id];
    // Recalled on its way: it still finishes the trip, and its card says for how long.
    if (run !== undefined && run.commissionId !== c?.id) {
      const from = commissionById(run.commissionId);
      return { icon: from === undefined ? township()?.media : portraitOf(from.figure), text: templateLangString('MOD_WF_COMM_FOLK_RECALLED', { name: folk.name, time: time.shortTime(run.ticks * TICK_INTERVAL) }), warn: true, tip: [] };
    }
    if (c === undefined) return undefined;
    const figure = figureName(c.figure);
    if (run !== undefined) {
      return { icon: portraitOf(c.figure), text: templateLangString('MOD_WF_COMM_CARD_RUN', { figure, time: time.shortTime(run.ticks * TICK_INTERVAL) }), warn: false, tip: [askText(c)] };
    }
    // Actions a room holds; one item each (a guess: double drops and multi-item recipes make it fewer runs).
    const perRun = Math.max(0, Math.floor((hiring.room?.capMs(folk) ?? 0) / Math.max(1, nextMs(folk, 0))));
    const runs = model.runsLeft({ rest: model.remaining(c), perRunQty: perRun });
    const left = model.deadlineLeft(c);
    const when = left > 0 ? templateLangString('MOD_WF_COMM_DUE', { time: time.shortTime(left * TICK_INTERVAL) }) : getLangString('MOD_WF_COMM_LATE_SHORT');
    const makes = makesItem(folk, c);
    const way = served(folk) ? getLangString('MOD_WF_COMM_SERVED') : templateLangString(runs === 1 ? 'MOD_WF_COMM_RUNS_ONE' : 'MOD_WF_COMM_RUNS', { count: full(runs) });
    return {
      icon: portraitOf(c.figure),
      text: templateLangString('MOD_WF_COMM_CARD', { figure, done: n(Math.min(c.qty, c.delivered + (hiring.room?.townQty(folk, c.itemIds) ?? 0) + aboardFor(c))), qty: n(c.qty), item: itemOf(c.itemId)?.name ?? c.itemId }),
      sub: makes === false ? templateLangString('MOD_WF_COMM_CARD_WRONG', { skill: hiring.skillName(c.skillId), item: itemOf(c.itemId)?.name ?? c.itemId })
        : `${way}${getLangString('MOD_WF_DOT_SEP')}${when}`,
      warn: makes === false || left <= 0,
      tip: [templateLangString('MOD_WF_COMM_ASK', { qty: full(c.qty), item: itemOf(c.itemId)?.name ?? c.itemId }), templateLangString('MOD_WF_COMM_CARD_TIP', { figure })],
    };
  };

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
    const helpLines = (text) => text.split(/(?<=[.!?])\s+|(?<=[。！？])(?![”」』）])/).filter(Boolean);
    for (const k of [1, 2, 3, 'RANKS', 4, 5]) {
      const b = el('div', 'wf-band');
      b.append(el('div', 'wf-help-head', getLangString(`MOD_WF_COMM_HELP_${k}_HEAD`)));
      if (k === 'RANKS') {
        // What each Standing brings, its name over its text: two columns squeeze the text to a word a line on a phone.
        const ranks = el('div', 'wf-help-ranks');
        for (const n of [1, 2, 3]) {
          const rank = el('div', 'wf-help-rank');
          rank.append(el('div', 'font-w600', getLangString(`MOD_WF_COMM_HELP_RANK_${n}`)), el('div', '', getLangString(`MOD_WF_COMM_HELP_GIVES_${n}`)));
          ranks.append(rank);
        }
        b.append(ranks);
        helpLines(getLangString('MOD_WF_COMM_HELP_RANKS_NOTE')).forEach((l) => b.append(el('p', 'wf-help-p', l)));
      } else {
        helpLines(getLangString(`MOD_WF_COMM_HELP_${k}`)).forEach((l) => b.append(el('p', 'wf-help-p', l)));
      }
      body.append(b);
    }
    const cls = { popup: 'wf-ui', confirmButton: 'btn btn-success m-1' };
    SwalLocale.fire({
      didRender: popupDidRender,
      title: getLangString('MOD_WF_COMM_TITLE'),
      width: '38rem',
      html: body,
      confirmButtonText: getLangString('MOD_WF_BUTTON_GOT_IT'),
      customClass: swalClass(cls),
    });
  };

  /** The Town history: the stories told, with the Folks who worked on them, and how many are still to come. */
  const openHistory = () => {
    const body = el('div', 'text-left wf-help-body');
    const done = state?.stories.done ?? [];
    const active = state?.stories.active ?? null;
    // The guild in town first (build .210): its Halls, Squares and Heirlooms now.
    const guild = guildTiles();
    if (guild !== null) body.append(guild);
    // The stories from Honoured, or once one was told.
    if ((state?.reached ?? 0) < model.STORY_TIER && done.length === 0) {
      openPopup(body);
      return;
    }
    body.append(el('p', 'wf-subtle text-center wf-help-p', templateLangString('MOD_WF_STORY_HISTORY_COUNT', { told: full(done.length), all: full(stories.length) })));
    if (active !== null) {
      const b = el('div', 'wf-band d-flex align-items-center wf-history-row');
      b.append(img(portraitOf(model.storyOf(stories, active.id)?.figure ?? 'Miller'), 'wf-comm-portrait mr-2'));
      const words = el('div', 'wf-min0');
      words.append(el('div', 'font-w600', storyTitle(active.id)),
        el('small', 'wf-subtle d-block', templateLangString('MOD_WF_STORY_HISTORY_ACTIVE', { step: full(active.step), steps: full(model.storyOf(stories, active.id)?.steps.length ?? 3) })));
      b.append(words);
      body.append(b);
    }
    [...done].reverse().forEach((d) => {
      const b = el('div', 'wf-band d-flex align-items-center wf-history-row');
      b.append(img(media(model.storyMedia(d.id)), 'wf-history-img mr-2'));
      const words = el('div', 'wf-min0');
      words.append(el('div', 'font-w600', storyTitle(d.id)), el('small', 'd-block', getLangString(`MOD_WF_STORY_${d.id}_HISTORY`)));
      if (d.folks.length > 0) words.append(el('small', 'wf-subtle d-block', templateLangString('MOD_WF_STORY_HISTORY_FOLKS', { names: d.folks.join(getLangString('MOD_WF_LIST_SEP')) })));
      b.append(words);
      body.append(b);
    });
    if (done.length === 0 && active === null) body.append(el('p', 'wf-subtle text-center wf-help-p', getLangString('MOD_WF_STORY_HISTORY_NONE')));
    openPopup(body);
  };
  const openPopup = (body) => {
    const cls = { popup: 'wf-ui', confirmButton: 'btn btn-success m-1' };
    SwalLocale.fire({
      didRender: popupDidRender,
      title: getLangString('MOD_WF_STORY_HISTORY_TITLE'),
      width: '38rem',
      html: body,
      confirmButtonText: getLangString('MOD_WF_BUTTON_GOT_IT'),
      customClass: swalClass(cls),
    });
  };
  let historyButton = null;

  const wire = () => {
    if (block !== null || !exists()) return;
    const column = document.getElementById(CONTAINER_ID)?.querySelector('[data-wf="blocks"]');
    if (column === undefined || column === null) return;
    block = el('div', 'block block-rounded border-top border-worker-folks border-4x');
    block.id = BLOCK_ID;
    const content = el('div', 'block-content wf-dash-content');
    const head = el('div', 'd-flex align-items-center flex-wrap mb-3 wf-dash-title');
    head.append(img(township().media, 'skill-icon-sm mr-2'));
    // The full title, and a short one a phone shows (its title row is too narrow for both words and the grip).
    const title = el('h5', 'font-w600 mb-0');
    title.append(el('span', 'wf-title-long', getLangString('MOD_WF_COMM_TITLE')), el('span', 'wf-title-short', getLangString('MOD_WF_COMM_TITLE_SHORT')));
    head.append(title);
    const help = el('button', 'btn btn-sm wf-help');
    help.type = 'button';
    help.setAttribute('aria-label', getLangString('MOD_WF_HELP_LABEL_commissions'));
    const q = el('i', 'fa fa-question-circle');
    q.setAttribute('aria-hidden', 'true');
    help.append(q);
    help.addEventListener('click', openHelp);
    head.append(help);
    const right = el('div', 'ml-auto d-flex align-items-center wf-dash-right');
    standingEl = el('span', 'badge badge-info wf-comm-standing');
    historyButton = el('button', 'btn btn-sm btn-outline-info ml-2 d-none wf-comm-history');
    historyButton.type = 'button';
    const book = el('i', 'fa fa-book-open');
    book.setAttribute('aria-hidden', 'true');
    historyButton.append(book);
    historyButton.setAttribute('aria-label', getLangString('MOD_WF_STORY_HISTORY_TITLE'));
    tips?.set(historyButton, getLangString('MOD_WF_STORY_HISTORY_TITLE'));
    historyButton.addEventListener('click', openHistory);
    clock = el('span', 'wf-subtle wf-orders-clock ml-2');
    right.append(standingEl, historyButton, clock);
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

  /** One reward a line; `exact`: the full number's text, a tooltip when the line shows the short one. */
  const rewardRow = (list, icon, text, exact, cls = '') => {
    const row = el('div', `d-flex align-items-center wf-order-reward${cls === '' ? '' : ` ${cls}`}`);
    row.append(img(icon, 'skill-icon-xs mr-1'), el('span', '', text));
    if (exact !== undefined && exact !== text) tips?.set(row, exact);
    list.append(row);
  };

  const commissionCard = (c) => {
    const done = c.state !== 'open';
    const card = el('div', `wf-band wf-order wf-comm${done ? ' wf-order-done' : ''}`);
    const top = el('div', 'd-flex align-items-center wf-order-head');
    top.append(img(portraitOf(c.figure), 'wf-comm-portrait mr-2'));
    const who = el('div', 'wf-min0 flex-fill');
    // Every line of a card stays one line: one longer than the card slides to its end and back (the user, 4 Nov 2026).
    who.append(marquee('div', 'font-w600', templateLangString('MOD_WF_COMM_FIGURE_TITLE', { figure: figureName(c.figure) })));
    top.append(who);
    const stateKey = c.state === 'done' ? 'MOD_WF_COMM_STATE_DONE' : c.declined === true ? 'MOD_WF_COMM_STATE_DECLINED'
      : c.state === 'withdrawn' ? 'MOD_WF_COMM_STATE_WITHDRAWN' : c.late ? 'MOD_WF_COMM_STATE_LATE' : 'MOD_WF_COMM_STATE_OPEN';
    const badgeCls = c.state === 'done' ? 'badge-success' : c.state === 'withdrawn' ? 'badge-secondary' : c.late ? 'badge-warning' : 'badge-info';
    top.append(el('span', `badge ${badgeCls} wf-order-state`, getLangString(stateKey)));
    card.append(top);
    // A story step: the story's name and the step on a ribbon, and the story's own line for the step in place of the
    // figure's everyday asking line.
    if (c.story !== undefined) {
      const steps = model.storyOf(stories, c.story.id)?.steps.length ?? 3;
      const ribbon = el('div', 'd-flex align-items-center mt-1 wf-comm-story');
      const book = el('i', 'fa fa-book-open mr-1');
      book.setAttribute('aria-hidden', 'true');
      ribbon.append(book, marquee('span', 'wf-min0 flex-fill', templateLangString('MOD_WF_STORY_RIBBON', { story: storyTitle(c.story.id), step: full(c.story.step), steps: full(steps) })));
      tips?.set(ribbon, getLangString('MOD_WF_STORY_RIBBON_TIP'));
      card.append(ribbon);
    } else {
      // The ribbon's room, shown only in a row with a story card so the asking lines line up (build .210).
      const pad = el('div', 'mt-1 wf-comm-story wf-comm-story-pad d-none', '\u00a0');
      pad.setAttribute('aria-hidden', 'true');
      card.append(pad);
    }
    card.classList.toggle('wf-comm-is-story', c.story !== undefined);
    // The figure's asking line on its own row under the head, the card's full width (a narrow column beside the
    // portrait wrapped it to five lines).
    card.append(el('small', 'wf-subtle d-block mt-1 wf-comm-line', c.story !== undefined
      ? getLangString(`MOD_WF_STORY_${c.story.id}_STEP_${c.story.step}`) : line(c, 'ASK', c.line)));

    const ask = el('div', 'd-flex align-items-center mt-2 font-w600');
    ask.append(img(itemOf(c.itemId)?.media, 'skill-icon-xs mr-1'), marquee('span', 'wf-min0 flex-fill', askText(c)));
    if (isShort(c.qty)) tips?.set(ask, templateLangString('MOD_WF_COMM_ASK', { qty: full(c.qty), item: itemOf(c.itemId)?.name ?? c.itemId }));
    card.append(ask);
    const skill = game.skills.getObjectByID(c.skillId);
    // Short enough for one line on the narrowest card; the whole sentence in the tooltip.
    const skillLine = el('small', 'wf-subtle d-flex align-items-center');
    if (skill !== undefined) {
      const args = { skill: hiring.skillName(skill), hours: full(c.hours) };
      skillLine.append(img(skill.media, 'skill-icon-xs mr-1'), marquee('span', 'wf-min0 flex-fill', templateLangString('MOD_WF_COMM_HOURS', args)));
      tips?.set(skillLine, templateLangString('MOD_WF_COMM_HOURS_TIP', args));
    }
    card.append(skillLine);

    const folk = byId(c.folkId);
    const held = folk === undefined ? 0 : (hiring.room?.townQty(folk, c.itemIds) ?? 0) + aboardFor(c);
    const bar = el('div', 'progress wf-order-bar mt-2');
    const fillBar = el('div', `progress-bar ${done ? 'bg-success' : 'bg-info'}`);
    fillBar.setAttribute('role', 'progressbar');
    fillBar.style.width = `${Math.min(100, (c.delivered / c.qty) * 100)}%`;
    const heldBar = el('div', 'progress-bar bg-info wf-comm-held');
    heldBar.style.width = `${Math.min(100 - Math.min(100, (c.delivered / c.qty) * 100), (held / c.qty) * 100)}%`;
    bar.append(fillBar, heldBar);
    card.append(bar);
    const progress = el('small', 'd-block text-center', templateLangString('MOD_WF_COMM_PROGRESS', { done: n(c.delivered), qty: n(c.qty) }));
    if (isShort(c.qty)) tips?.set(progress, templateLangString('MOD_WF_COMM_PROGRESS', { done: full(c.delivered), qty: full(c.qty) }));
    card.append(progress);
    // What the Folk holds for it on a line of its own: beside the count it wrapped mid-phrase on a narrow card.
    if (held > 0) {
      const heldLine = el('small', 'd-block text-center', templateLangString('MOD_WF_COMM_HELD', { held: n(held) }));
      if (isShort(held)) tips?.set(heldLine, templateLangString('MOD_WF_COMM_HELD', { held: full(held) }));
      card.append(heldLine);
    }

    if (!done) {
      const left = model.deadlineLeft(c);
      const due = left > 0
        ? templateLangString('MOD_WF_COMM_DUE', { time: time.shortTime(left * TICK_INTERVAL) })
        : templateLangString('MOD_WF_COMM_OVERDUE', { time: time.shortTime((left + model.OVERDUE_TICKS) * TICK_INTERVAL) });
      card.append(el('small', `d-block text-center ${left > 0 ? 'wf-subtle' : 'text-warning'}`, due));
    }

    const list = el('div', 'wf-order-rewards mt-2');
    const shown = done && c.paid !== null ? c.paid : payoutOf(c);
    const resource = resourceOf(c.resourceId);
    const exactResource = (qty) => templateLangString('MOD_WF_COMM_REWARD_RESOURCE', { qty: full(qty), resource: resource?.name ?? c.resourceId });
    if (!done) {
      // Amber with the room left when the town's storage couldn't take the whole reward now.
      const free = storageFree();
      const short = free < Math.floor(shown.resources);
      const roomTip = free > 0 ? templateLangString('MOD_WF_COMM_REWARD_ROOM', { free: full(free) }) : getLangString('MOD_WF_COMM_REWARD_ROOM_NONE');
      const tip = short ? roomTip : exactResource(shown.resources);
      // The reason in the line itself, not only its colour and tooltip (the UI review, 7 Dec 2026).
      const room = !short ? '' : free > 0 ? templateLangString('MOD_WF_COMM_STORAGE_ROOM', { free: n(free) }) : getLangString('MOD_WF_COMM_STORAGE_FULL');
      rewardRow(list, resource?.media, room === '' ? resourceText(c.resourceId, shown.resources) : `${resourceText(c.resourceId, shown.resources)}${getLangString('MOD_WF_DOT_SEP')}${room}`, tip, short ? 'text-warning' : '');
    } else {
      // What went in, and apart from it what a full storage turned away; no row at all when nothing was paid
      // (a withdrawn commission nothing came for), never a "0 Food" line.
      if (shown.resources > 0) rewardRow(list, resource?.media, resourceText(c.resourceId, shown.resources), exactResource(shown.resources));
      if (shown.lost > 0) {
        rewardRow(list, resource?.media, templateLangString('MOD_WF_COMM_REWARD_LOST', { qty: n(shown.lost), resource: resource?.name ?? c.resourceId }),
          getLangString('MOD_WF_COMM_REWARD_LOST_TIP'), 'text-warning');
      }
    }
    if (c.state !== 'withdrawn') rewardRow(list, township()?.media, templateLangString('MOD_WF_COMM_REWARD_STANDING', { points: n(shown.standing) }));
    // What declining it cost, as a loss.
    else if (c.declined === true && (c.paid?.price ?? 0) > 0) rewardRow(list, township()?.media, templateLangString('MOD_WF_COMM_DECLINE_PAID', { points: standingText(c.paid.price) }), undefined, 'text-danger');
    if (!done) {
      const xp = xpOf(c);
      rewardRow(list, hiring.media, templateLangString('MOD_WF_COMM_REWARD_XP', { xp: n(xp) }), templateLangString('MOD_WF_COMM_REWARD_XP', { xp: full(xp) }));
    }
    card.append(list);

    if (!done) {
      const foot = el('div', 'd-flex align-items-center flex-wrap mt-2 wf-comm-foot');
      if (folk !== undefined) {
        // One row: the Folk's face, two lines (its name, what it does; each one line that runs when longer than its
        // room, the whole sentence in the tooltip) and Recall at the right (the user, 4 Nov 2026).
        const run = state.runs[folk.id];
        const backIn = run === undefined ? '' : time.shortTime(run.ticks * TICK_INTERVAL);
        const still = idle(folk);
        // At work, but on another item: "works on it" would be wrong, and its card says the same.
        const other = run === undefined && !still && makesItem(folk, c) === false;
        const text = run !== undefined
          ? templateLangString('MOD_WF_COMM_FOLK_RUN', { name: folk.name, time: backIn })
          : still ? templateLangString('MOD_WF_COMM_FOLK_IDLE', { name: folk.name, item: itemOf(c.itemId)?.name ?? c.itemId })
            : other ? templateLangString('MOD_WF_COMM_CARD_WRONG', { skill: hiring.skillName(c.skillId), item: itemOf(c.itemId)?.name ?? c.itemId })
              : templateLangString('MOD_WF_COMM_FOLK_ON', { name: folk.name });
        const row = el('div', 'd-flex align-items-center wf-comm-folk');
        const who = el('div', 'd-flex align-items-center wf-min0 flex-fill wf-comm-folk');
        const words = el('div', 'wf-min0 flex-fill');
        words.append(marquee('div', 'font-w600 wf-comm-folk-name', folk.name),
          marquee('small', still || other ? 'text-warning' : 'wf-subtle', run !== undefined
            ? templateLangString('MOD_WF_COMM_FOLK_RUN_SHORT', { time: backIn })
            : getLangString(still ? 'MOD_WF_COMM_FOLK_IDLE_SHORT' : other ? 'MOD_WF_COMM_FOLK_OTHER_SHORT' : 'MOD_WF_COMM_FOLK_ON_SHORT')));
        who.append(img(hiring.portraitOf(folk), 'wf-comm-icon'), words);
        tips?.set(who, text);
        const back = el('button', 'btn btn-sm btn-outline-info flex-shrink-0', getLangString('MOD_WF_COMM_RECALL'));
        back.type = 'button';
        back.addEventListener('click', () => recall(c));
        tips?.set(back, run === undefined ? getLangString('MOD_WF_COMM_RECALL_TIP')
          : [getLangString('MOD_WF_COMM_RECALL_TIP'), templateLangString('MOD_WF_COMM_RECALL_RUN_TIP', { time: backIn })]);
        row.append(who, back);
        foot.append(row);
      } else {
        const holder = hiring.crew.bySkill(c.skillId);
        const busy = holder === undefined ? undefined : model.commissionOf(state, holder.id);
        // Two rows on every card (the UI review, 7 Dec 2026): first who would go, its name right above Send, or why no
        // Folk can, in amber at the left, wrapping and still; then Decline at the left (the user, 19 Nov 2026) and Send
        // at the right. The foot sits at the card's bottom, so Decline lines up across a row.
        const no = el('button', 'btn btn-sm btn-outline-danger flex-shrink-0 wf-comm-decline', getLangString('MOD_WF_COMM_DECLINE'));
        no.type = 'button';
        no.addEventListener('click', () => openDecline(c));
        tips?.set(no, templateLangString('MOD_WF_COMM_DECLINE_TIP', { points: standingText(model.declinePrice(state, c)) }));
        const pair = el('div', 'd-flex align-items-center wf-comm-pair');
        pair.append(no);
        const walker = walkerOf(c);
        if (walker !== undefined) {
          foot.append(el('small', 'text-warning wf-comm-who wf-comm-why', templateLangString('MOD_WF_COMM_FOLK_RECALLED', { name: walker.name, time: time.shortTime(state.runs[walker.id].ticks * TICK_INTERVAL) })));
        }
        if (holder === undefined) {
          foot.append(el('small', `${model.missesFolk(c) ? 'text-warning' : 'wf-subtle'} wf-comm-who wf-comm-why`, templateLangString('MOD_WF_COMM_NO_FOLK', { skill: hiring.skillName(c.skillId) })));
        } else if (busy !== undefined) {
          foot.append(el('small', 'text-warning wf-comm-who wf-comm-why', templateLangString('MOD_WF_COMM_BUSY', { name: holder.name, figure: figureName(busy.figure) })));
        } else if (hiring.struck(holder)) {
          // On strike: said in amber as the Work Orders say it, and no Send (it went at once and then did nothing).
          foot.append(el('small', 'text-warning wf-comm-who wf-comm-why', templateLangString('MOD_WF_ORDER_FOOT_STRIKE', { name: holder.name })));
        } else {
          // The button keeps its whole verb in every language; the Folk's name goes on the line above it and wraps.
          if (walker !== holder) foot.append(el('small', 'wf-subtle wf-comm-who', holder.name));
          const go = el('button', 'btn btn-sm btn-success flex-shrink-0 ml-auto', getLangString('MOD_WF_COMM_SEND'));
          go.type = 'button';
          go.addEventListener('click', () => send(c));
          // Its own trip: a Folk of the town walks half as long, and one a courier serves makes none.
          tips?.set(go, templateLangString(served(holder) ? 'MOD_WF_COMM_SEND_TIP_SERVED' : 'MOD_WF_COMM_SEND_TIP', {
            name: holder.name, figure: figureName(c.figure), minutes: `${Math.round((model.runTicksFor(holder.townsfolk === true) * TICK_INTERVAL) / 60_000)}`,
          }));
          pair.append(go);
        }
        foot.append(pair);
      }
      card.append(foot);
    }
    return card;
  };

  const lockedText = () => {
    if (!founded()) return getLangString('MOD_WF_COMM_LOCKED_TOWN');
    return templateLangString('MOD_WF_COMM_LOCKED', { level: full(model.BOARD_LEVEL) });
  };

  const viewKey = () => JSON.stringify({
    open: isOpen(),
    lv: level(),
    tier: tier(),
    points: Math.floor(state?.standing.points ?? 0),
    crew: hiring.crew.all.map((f) => [f.id, f.skillId, f.name, f.townsfolk === true]),
    // Who works, and whom a courier serves: only for the Folks a card names.
    at: state?.commissions.filter((c) => c.state === 'open').map((c) => {
      const f = byId(c.folkId) ?? hiring.crew.bySkill(c.skillId);
      return f === undefined ? null : [idle(f), served(f), makesItem(f, c) === false];
    }) ?? null,
    c: state?.commissions.map((c) => [c.id, c.story?.step ?? 0, c.delivered, c.state, c.late, c.folkId, Math.floor(model.deadlineLeft(c) / 72000),
      c.folkId === null ? 0 : (hiring.room?.townQty(byId(c.folkId), c.itemIds) ?? 0) + aboardFor(c)]) ?? null,
    runs: state === null ? null : Object.entries(state.runs).map(([id, r]) => [id, Math.floor(r.ticks / 1200)]),
    room: state?.commissions.some((c) => c.state === 'open' && storageFree() < Math.floor(model.payout(c).resources)) ?? false,
  });
  let shownKey = '';

  const drawBoard = () => {
    const nodes = [];
    if (!isOpen() || state === null) nodes.push(el('div', 'wf-band wf-orders-locked', lockedText()));
    else {
      state.commissions.forEach((c) => nodes.push(commissionCard(c)));
      for (let i = state.commissions.length; i < slots(); i += 1) nodes.push(el('div', 'wf-band wf-order wf-order-empty wf-subtle', getLangString('MOD_WF_COMM_EMPTY')));
      // The fourth slot before Trusted, with the Standing it needs: the row stays full and says what is ahead.
      const top = model.slotsFor(model.TIERS.length - 1);
      // From the cards shown: Standing that faded under Trusted leaves its fourth commission on the board.
      for (let i = Math.max(slots(), state.commissions.length); i < top; i += 1) {
        const slot = el('div', 'wf-band wf-order wf-order-empty wf-order-slot wf-subtle');
        const lock = el('i', 'fa fa-lock');
        lock.setAttribute('aria-hidden', 'true');
        slot.append(lock, el('div', '', templateLangString('MOD_WF_COMM_SLOT_LOCKED', { points: n(state.standing.points), need: n(model.TIERS[model.TIERS.findIndex((_, t) => model.slotsFor(t) > i)].points) })));
        nodes.push(slot);
      }
    }
    grid.replaceChildren(...nodes);
    tips?.sweep?.();
    scheduleAlign();
  };

  /**
   * Lines the cards of each grid row up (build .210): a row with a story card gives the others its ribbon's room, and
   * every asking line in the row takes the tallest one's height, so the items start on one line.
   */
  const alignCards = () => {
    if (grid === null || grid.offsetParent === null) return;
    const cards = Array.from(grid.querySelectorAll(':scope > .wf-comm'));
    const lineOf = (card) => card.querySelector('.wf-comm-line');
    cards.forEach((card) => {
      card.querySelector('.wf-comm-story-pad')?.classList.add('d-none');
      const l = lineOf(card);
      if (l !== null) l.style.minHeight = '';
    });
    const rows = new Map();
    cards.forEach((card) => {
      const top = Math.round(card.offsetTop);
      if (!rows.has(top)) rows.set(top, []);
      rows.get(top).push(card);
    });
    rows.forEach((row) => {
      if (row.length < 2) return;
      if (row.some((card) => card.classList.contains('wf-comm-is-story'))) {
        row.forEach((card) => card.querySelector('.wf-comm-story-pad')?.classList.remove('d-none'));
      }
      const lines = row.map(lineOf).filter((l) => l !== null);
      const tallest = Math.max(...lines.map((l) => l.offsetHeight));
      lines.forEach((l) => { l.style.minHeight = `${tallest}px`; });
    });
  };
  let alignPending = false;
  let alignWidth = -1;
  /** Once per frame at most; again whenever the grid's width changes (a resize, the page shown). */
  const scheduleAlign = () => {
    if (grid !== null && grid.wfAlign !== true && typeof ResizeObserver === 'function') {
      grid.wfAlign = true;
      new ResizeObserver(() => { if (grid !== null && grid.clientWidth !== alignWidth) { alignWidth = grid.clientWidth; scheduleAlign(); } }).observe(grid);
    }
    if (alignPending) return;
    alignPending = true;
    requestAnimationFrame(() => { alignPending = false; try { alignCards(); } catch {} });
  };

  /**
   * What the guild has in town now, as tiles side by side (build .211): the Guild Hall from Known, the Guild Square from
   * Honoured, the Heirlooms once a hall stands. Each its picture, the count large, its effects a short line each.
   * null when there is none.
   */
  const guildTiles = () => {
    if (state === null) return null;
    const h = state.reached >= model.CHARTER_TIER ? halls() : null;
    const sq = state.reached >= model.FREEDOM_TIER ? squares() : null;
    const tiles = [];
    const tile = (pic, nameKey, count, effects) => {
      const t = el('div', 'wf-guild-tile');
      if (pic !== null) t.append(pic);
      t.append(el('div', 'wf-guild-name', getLangString(nameKey)), count);
      effects.forEach(([text, cls]) => t.append(el('div', `wf-guild-effect ${cls}`, text)));
      tiles.push(t);
    };
    const count = (have, of) => {
      const d = el('div', 'wf-guild-count', full(have));
      d.append(el('span', 'wf-guild-of', ` / ${full(of)}`));
      return d;
    };
    const pic = (path) => img(hiring.getMediaURL(path), 'wf-guild-img');
    if (h !== null) {
      tile(pic('assets/guild_hall.webp'), 'MOD_WF_GUILD_HALLS', count(h.built, model.HALL_MAX),
        h.built > 0 ? [[templateLangString('MOD_WF_GUILD_WAGES', { relief: `${h.relief}` }), 'text-success']] : [[getLangString('MOD_WF_GUILD_NONE_YET'), 'wf-subtle']]);
    }
    if (sq !== null) {
      tile(pic('assets/guild_square.webp'), 'MOD_WF_GUILD_SQUARES', count(sq.built, model.SQUARE_MAX), sq.built > 0 ? [
        [templateLangString('MOD_WF_GUILD_HAPPINESS', { value: `${sq.happiness}` }), 'text-success'],
        [templateLangString('MOD_WF_GUILD_EDUCATION', { value: `${sq.education}` }), 'text-success'],
      ] : [[getLangString('MOD_WF_GUILD_NONE_YET'), 'wf-subtle']]);
    }
    const hl = hiring.heirlooms;
    if (h !== null && h.built > 0 && hl?.list !== undefined) {
      const list = hl.list();
      const heldCount = list.filter((x) => x.held).length;
      // The six side by side, the ones no one holds faint; each named in its tooltip.
      const row = el('div', 'wf-guild-heirlooms');
      list.forEach((x) => {
        const i = img(x.item?.media, `wf-guild-heirloom${x.held ? '' : ' wf-guild-missing'}`);
        tips?.set(i, x.item?.name ?? x.id);
        row.append(i);
      });
      const raw = Math.round(hl.multiplier() * 100) / 100;
      const mult = formatFixed(raw, Number.isInteger(raw) ? 0 : Number.isInteger(raw * 10) ? 1 : 2);
      tile(row, 'MOD_WF_GUILD_HEIRLOOMS', count(heldCount, list.length),
        [heldCount >= list.length ? [getLangString('MOD_WF_GUILD_HEIRLOOMS_ALL'), 'text-success'] : [templateLangString('MOD_WF_GUILD_HEIRLOOMS_FIND', { mult }), 'wf-subtle']]);
    }
    if (tiles.length === 0) return null;
    const box = el('div', 'wf-guild');
    box.append(...tiles);
    return box;
  };
  const drawHead = () => {
    const on = isOpen() && state !== null;
    const text = on ? templateLangString('MOD_WF_COMM_REFRESH', { time: time.shortTime(model.ticksLeft(state) * TICK_INTERVAL) }) : '';
    if (text !== lastClockText) {
      clock.textContent = text;
      lastClockText = text;
    }
    standingEl.classList.toggle('d-none', !on);
    // The Town history from Known (the guild's buildings), or once a story was told.
    historyButton?.classList.toggle('d-none', !on || (state.reached < model.CHARTER_TIER && state.stories.done.length === 0));
    if (!on) return;
    const points = state.standing.points;
    const next = model.nextTierPoints(points);
    const label = templateLangString(next === null ? 'MOD_WF_COMM_STANDING_TOP' : 'MOD_WF_COMM_STANDING', {
      tier: getLangString(`MOD_WF_STANDING_${model.TIERS[tier()].id}`), points: n(points), next: next === null ? '' : n(next),
    });
    // No tooltip (build .213, the user: "too much text"): the badge shows the points to the next tier, the section's
    // help what each tier gives, the Town history what the guild has built.
    if (standingEl.textContent !== label) standingEl.textContent = label;
  };

  let lastDraw = 0;
  const render = () => {
    if (hiring === undefined || grid === null) return;
    if (document.getElementById(CONTAINER_ID)?.classList.contains('d-none')) return;
    const now = Date.now();
    if (!dirty && now >= lastDraw && now - lastDraw < 1000) return;
    lastDraw = now;
    try {
      drawHead();
      const key = viewKey();
      if (!dirty && key === shownKey) return;
      dirty = false;
      if (key === shownKey) return;
      shownKey = key;
      drawBoard();
    } catch (err) { log('commissions failed', err); }
  };

  const api = {
    get state() { return state; },
    claim,
    handIn,
    /** Whether a commission has this Folk: its keep lines wait until it is delivered. */
    holds(folk) { return state !== null && folk !== undefined && model.commissionOf(state, folk.id) !== undefined; },
    /** Whether this Folk is on its own run to town now. */
    onRun(folk) { return state?.runs[folk?.id] !== undefined; },
    cardView,
    wire,
    unwire,
    render,
    markDirty,
    /** Why a Folk can't work now ('' when nothing here stops it): on its way to town. */
    runText(folk) {
      const run = state?.runs[folk?.id];
      if (run === undefined) return '';
      const c = commissionById(run.commissionId);
      return templateLangString('MOD_WF_COMM_RUN_REFUSAL', { figure: c === undefined ? '' : figureName(c.figure), time: time.shortTime(run.ticks * TICK_INTERVAL) });
    },
    /** The factor on a strike's cooldown for this Folk: halved for a Townsfolk while the town is happy. */
    localCooldownFactor(folk) {
      return model.localCooldownFactor(folk?.townsfolk === true, happiness());
    },
    /**
     * A Townsfolk's Local trait for the card and the Traits popup ({ media, name, tip, badge, badgeTip }), or null. The
     * tip says whether the happy-town half applies now.
     */
    localView(folk) {
      if (folk?.townsfolk !== true) return null;
      const name = getLangString('MOD_WF_TRAIT_Local');
      const happy = model.localCooldownFactor(true, happiness()) < 1;
      const now = Number.isNaN(happiness()) ? '' : templateLangString(happy ? 'MOD_WF_TRAIT_Local_NOW_ON' : 'MOD_WF_TRAIT_Local_NOW_OFF', { happiness: full(happiness()), need: full(model.LOCAL_HAPPINESS) });
      const desc = templateLangString('MOD_WF_TRAIT_Local_DESC', { need: full(model.LOCAL_HAPPINESS) });
      return {
        media: media('assets/trait_local.webp'),
        name,
        kind: 'good',
        tip: [{ text: name, cls: 'font-w600' }, desc, ...(now === '' ? [] : [now]), { text: getLangString('MOD_WF_TRAIT_Local_LASTS'), cls: 'wf-subtle' }],
        badge: media('assets/town_badge.webp'),
        badgeTip: getLangString('MOD_WF_TOWNSFOLK_BADGE'),
      };
    },
    /** Dev aid: makes a Folk a Townsfolk (or not). */
    setTownsfolk(folk, on = true) {
      if (folk === undefined) return;
      folk.townsfolk = on === true;
      hiring.renderQueue.folks = true;
    },
    /** Dev aid: every clock moved by `ticks` (the board's day, deadlines, runs, fading). */
    advance(n = 1) {
      if (state === null) return;
      const r = model.advance(state, n);
      r.late.forEach((c) => notify('error', templateLangString('MOD_WF_COMM_LATE', { figure: figureName(c.figure), what: askText(c) })));
      r.withdrawn.forEach(onWithdrawn);
      if (r.refresh && isOpen()) model.refresh(state, rollOpts(), slots());
      for (const [folkId, run] of Object.entries(state.runs)) { run.ticks -= n; if (run.ticks <= 0) finishRun(folkId); }
      markDirty();
    },
    /** Dev aid: a run that ends now. */
    finishRuns() { if (state !== null) Object.keys(state.runs).forEach(finishRun); },
    /** Dev aid: the next new commission is a story (an untouched plain one makes room for it); Honoured needed. */
    story() {
      if (state === null || !isOpen()) return null;
      state.stories.count = model.STORY_EVERY - 1;
      if (state.commissions.length >= slots()) {
        const i = state.commissions.findIndex((c) => c.story === undefined && (c.folkId === null || c.state !== 'open'));
        if (i >= 0) state.commissions.splice(i, 1);
      }
      fillNow();
      markDirty();
      return state.commissions.find((c) => c.story !== undefined && c.state === 'open') ?? null;
    },
    /** Dev aid: a new board now. */
    reroll() { if (state !== null && isOpen()) { state.commissions = state.commissions.filter((c) => c.folkId !== null); model.fill(state, rollOpts(), slots()); markDirty(); } },
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.commissions = api;
    hiring.ownGuards.register('work', ({ folk }) => {
      const reason = api.runText(folk);
      return reason === '' ? undefined : { reason };
    });
  });

  ctx.onCharacterLoaded(() => {
    const saved = hiring.crew.commissions;
    state = saved === null ? null : model.normalizeState(saved, stories);
    hiring.crew.commissions = state;
    // A commission for a Folk no longer hired, or no longer on its skill, waits for another.
    state?.commissions.forEach((c) => {
      const folk = byId(c.folkId);
      if (c.folkId !== null && (folk === undefined || folk.skillId !== c.skillId)) c.folkId = null;
    });
    due.clear();
    fullDue.clear();
    servedKept.clear();
    aboardKept.clear();
    loadedAt = ticks;
    picks.clear();
    try { resizeOld(); } catch (err) { log('old commissions not resized', err); }
    fillNow();
    hiring.events.on('folkActionDone', afterAction);
    hiring.events.on('folkHired', onHired);
    hiring.events.on('folkFired', ({ folk }) => {
      if (state === null) return;
      delete state.runs[folk.id];
      due.delete(folk.id);
      fullDue.delete(folk.id);
      servedKept.delete(folk.id);
      state.commissions.forEach((c) => { if (c.folkId === folk.id) c.folkId = null; });
      markDirty();
    });
    hiring.events.on('folkAssigned', ({ folk, skillId }) => {
      const c = state === null ? undefined : model.commissionOf(state, folk.id);
      if (c !== undefined && c.skillId !== skillId) recall(c);
      markDirty();
    });
    ['crewChanged', 'folkPromoted', 'folkStarted', 'folkReleased'].forEach((name) => hiring.events.on(name, markDirty));
    log('commissions ready', state === null ? (exists() ? 'board locked' : 'no Township') : `${state.commissions.length} commission(s)`);
  });

  return api;
}
