// Wages, Payroll Reserve, strikes, settlement and cooldowns. Game-facing.
// Math lives in wages.mjs; this module moves currency and drives the Folk state.

const GP_ID = 'melvorD:GP';
const AP_ID = 'melvorItA:AbyssalPieces';
/** The game's tick: cooldowns count in these. */
const TICK_MS = 50;
/** A strike that settles itself looks at your bank this often. */
const SETTLE_TICKS = 20;

export function install(ctx, { getHiring, numbers, wages, pricing, milestones, resume, log }) {
  const { selectionOf, startAgain, toSaved, fromSaved, realmOf } = resume;
  let hiring;
  const section = ctx.settings.section('Wages');
  section.add([
    {
      type: 'dropdown',
      name: 'wageDifficulty',
      label: getLangString('MOD_WF_SETTING_WAGE_DIFF'),
      hint: getLangString('MOD_WF_SETTING_WAGE_DIFF_HINT'),
      default: wages.DEFAULT_WAGE_PRESET,
      options: wages.WAGE_PRESETS.map((p) => ({
        value: p.key,
        display: getLangString(`MOD_WF_WAGE_PRESET_${p.key}`),
      })),
    },
    {
      type: 'switch',
      name: 'abyssalWagesInAP',
      label: getLangString('MOD_WF_SETTING_AP_WAGES'),
      hint: getLangString('MOD_WF_SETTING_AP_WAGES_HINT'),
      default: true,
    },
    {
      type: 'switch',
      name: 'strikeDemands',
      label: getLangString('MOD_WF_SETTING_DEMANDS'),
      hint: getLangString('MOD_WF_SETTING_DEMANDS_HINT'),
      default: false,
    },
    {
      // Round 5: once half the crew at work is on strike (2 at least), the rest walk out too; a warning comes first.
      type: 'switch',
      name: 'generalStrike',
      label: getLangString('MOD_WF_SETTING_GENERAL_STRIKE'),
      hint: getLangString('MOD_WF_SETTING_GENERAL_STRIKE_HINT'),
      default: false,
    },
  ]);
  const multiplier = () => wages.presetMultiplier(section.get('wageDifficulty'));
  const currency = (id) => game.currencies.getObjectByID(id);
  // The realm of the tree, rock, recipe or NPC the skill works on. A skill with nothing picked throws on some
  // getters (a recipe skill's activeRecipe). Some forget their pick as they stop, and a run to town or standing by a
  // full room is paid after that: what its Folk last started on answers then (from the save after a reload), else the
  // realm it last worked in. None known: GP.
  const lastRealm = new WeakMap();
  const workRealmOf = (skill) => {
    if (skill === undefined || skill === null) return undefined;
    let realm;
    try {
      realm = skill.masteryAction?.realm?.id;
    } catch {}
    if (realm === undefined) return realmOf(hiring?.lastPick?.(skill)) ?? lastRealm.get(skill);
    lastRealm.set(skill, realm);
    return realm;
  };

  const api = {
    get enabled() {
      return multiplier() > 0;
    },
    /** The guild tree's Union contract is bought, with wages on. */
    get unionOn() {
      return api.enabled && (hiring?.playerModifier?.('folkUnionContract') ?? 0) > 0;
    },
    /** The general strike's switch, with wages on. */
    get generalOn() {
      return section.get('generalStrike') === true && api.enabled;
    },
    /** Where the crew stands toward a general strike: { striking, working, canStrike, due, warn }. */
    generalView() {
      let striking = 0;
      let working = 0;
      let canStrike = 0;
      hiring.crew.all.forEach((f) => {
        if (f.onStrike) striking += 1;
        else if (hiring.isWorking(f)) {
          working += 1;
          if (!loyal(f)) canStrike += 1;
        }
      });
      return { striking, working, canStrike, ...wages.generalStrike({ striking, working, canStrike }) };
    },
    /** Strike demands on: a strike also wants something for each trait (src/demands-model.mjs). */
    get demandsOn() {
      return section.get('strikeDemands') === true && hiring.demands !== undefined;
    },
    /** Demands still unmet on this strike (none while the option is off: they are waived, not dropped). */
    demandsPending(folk) {
      return api.demandsOn && (folk.demand?.length ?? 0) > 0 && !hiring.demands.met(folk);
    },
    /** Rolls a starting strike's demands (with the option on). */
    rollDemands(folk) {
      folk.demand = api.demandsOn ? hiring.demands.roll(folk) : [];
      if (folk.demand.length > 0) log(`${folk.name} demands ${folk.demand.map((d) => `${d.qty} ${d.id}`).join(', ')}`);
    },
    /** Currency a skill's wages are charged in: by the realm of what it works on, whichever realm the player is in. */
    currencyIdFor(skill, pick = null) {
      return wages.wageCurrencyId({
        workRealmId: realmOf(pick) ?? workRealmOf(skill),
        apWages: section.get('abyssalWagesInAP') === true,
        apExists: currency(AP_ID) !== undefined,
        gpId: GP_ID,
        apId: AP_ID,
      });
    },
    /** The currency work on an Abyssal-realm action is paid in now: AP with the option on (and Into the Abyss), else GP. */
    abyssalCurrencyId() {
      return wages.wageCurrencyId({
        workRealmId: wages.ABYSSAL_REALM_ID,
        apWages: section.get('abyssalWagesInAP') === true,
        apExists: currency(AP_ID) !== undefined,
        gpId: GP_ID,
        apId: AP_ID,
      });
    },
    /**
     * `skillId`: the skill it would work (the Worker picker's preview; a Guild Elder's chair there is wage relief).
     * `currencyId`: the currency to price it in, by default the one that skill's work is paid in (AP has its own table).
     */
    hourlyWageOf(folk, skillId = folk.skillId, { currencyId } = {}) {
      const skill = typeof skillId === 'string' ? game.skills.getObjectByID(skillId) : undefined;
      const id = currencyId ?? (skill !== undefined ? api.currencyIdFor(skill) : GP_ID);
      return wages.hourlyWage(folk.tier, { multiplier: multiplier() * (hiring.wageFactor?.(folk, skill) ?? 1), discount: hiring.wageDiscount?.(folk, skillId) ?? 0, ap: id === AP_ID });
    },
    /** Hourly cost of the working crew, per currency id; `all` counts idle Folks too (one on no skill in GP). */
    crewPerHour({ all = false } = {}) {
      const out = {};
      hiring.crew.all.forEach((folk) => {
        const skill = hiring.skillOf(folk);
        // A running job (the Quartermaster) draws its wage like a skill, in GP.
        const job = hiring.jobs?.isRunning(folk) === true;
        const working = job || (skill !== undefined && hiring.delegated.has(skill));
        if (!working && !all) return;
        const id = skill !== undefined && !job ? api.currencyIdFor(skill) : GP_ID;
        out[id] = (out[id] ?? 0) + api.hourlyWageOf(folk, folk.skillId, { currencyId: id });
      });
      return out;
    },
    hoursCovered(currencyId) {
      return wages.hoursCovered(hiring.crew.reserveOf(currencyId), api.crewPerHour()[currencyId] ?? 0);
    },
    /** Reserve capacity in hours of the whole crew's wages (0 while the milestone is locked). */
    capacityHours() {
      const hours = hiring.levels?.reserveCapacityHours() ?? Infinity;
      return hours * api.capacityFactor();
    },
    /** The guild tree's Payroll Reserve node: the same steps, each holding more (×1.5 with it, ×1 without). */
    capacityFactor() {
      return 1 + Math.max(0, hiring.playerModifier?.('folkReserveCapacity') ?? 0) / 100;
    },
    /** The capacity written as the milestones write it: "24 h", "72 h", "7 days", "30 days" (build .136). */
    capacityText() {
      return milestones.capacityText(api.capacityHours(), templateLangString, formatFixed);
    },
    capacityOf(currencyId) {
      const hours = api.capacityHours();
      if (hours === Infinity) return Infinity;
      return milestones.reserveRoom({ hours, perHour: api.crewPerHour({ all: true })[currencyId] ?? 0, reserve: hiring.crew.reserveOf(currencyId) }).capacity;
    },
    roomFor(currencyId) {
      const hours = api.capacityHours();
      if (hours === Infinity) return Infinity;
      return milestones.reserveRoom({ hours, perHour: api.crewPerHour({ all: true })[currencyId] ?? 0, reserve: hiring.crew.reserveOf(currencyId) }).room;
    },
    /** What a deposit of `amount` would do (wages.depositPlan): the panel reports refusals instead of failing silently. */
    planDeposit(currencyId, amount) {
      return wages.depositPlan({ amount, bank: currency(currencyId)?.amount ?? 0, room: api.roomFor(currencyId) });
    },
    /** True while a non-empty reserve covers less than an hour of the working crew (the panel's amber hours). */
    reserveLow(currencyId) {
      return wages.reserveLow(api.hoursCovered(currencyId), hiring.crew.reserveOf(currencyId));
    },
    /** Moves `amount` of a currency from the bank into the reserve, clamped to the level capacity. */
    deposit(currencyId, amount) {
      const cur = currency(currencyId);
      amount = Math.min(Math.floor(amount), api.roomFor(currencyId));
      if (cur === undefined || !(amount > 0) || !cur.canAfford(amount)) return false;
      cur.remove(amount);
      hiring.crew.adjustReserve(currencyId, amount);
      log(`reserve +${amount} ${currencyId}`);
      return true;
    },
    nextHirePrice(tier) {
      return pricing.hirePrice(tier, hiring.crew.countByTier(tier));
    },
    /** Unpaid work time this Folk tolerates (mastery and pool perks). */
    graceMsOf(folk) {
      return hiring.graceMs?.(folk) ?? wages.STRIKE_GRACE_MS;
    },
    /** Unpaid work time left before this Folk strikes. */
    graceLeftMs(folk) {
      return wages.graceLeftMs(folk.debtMs, api.graceMsOf(folk));
    },
    settlementOf(folk, { apology = false } = {}) {
      const s = wages.settlement(folk.debt, hiring.severanceFree?.(folk) ? 0 : api.nextHirePrice(folk.tier), { apology });
      const debtId = folk.debtCurrency ?? GP_ID;
      // debt is paid in its own currency; severance always in GP
      const parts = {};
      if (s.debt > 0) parts[debtId] = (parts[debtId] ?? 0) + s.debt;
      const sevTotal = s.total - s.debt;
      if (sevTotal > 0) parts[GP_ID] = (parts[GP_ID] ?? 0) + sevTotal;
      return { ...s, parts, debtCurrency: debtId };
    },
    canSettle(folk, options = {}) {
      if (options.apology && hiring.levels !== undefined && !hiring.levels.apologyUnlocked()) return false;
      if (api.demandsPending(folk)) return false;
      const { parts } = api.settlementOf(folk, options);
      return Object.entries(parts).every(([id, amount]) => currency(id)?.canAfford(amount) === true);
    },
    /** Pays the settlement; the Folk leaves the strike and enters its cooldown (skipped with apology). */
    settle(folk, { apology = false } = {}) {
      if (!folk.onStrike || !api.canSettle(folk, { apology })) return false;
      const { parts } = api.settlementOf(folk, { apology });
      // The demands once, apology or not: the items leave the bank; kills and clears were only checked.
      if (api.demandsOn && (folk.demand?.length ?? 0) > 0 && !hiring.demands.take(folk)) return false;
      Object.entries(parts).forEach(([id, amount]) => currency(id).remove(amount));
      folk.demand = [];
      folk.debt = 0;
      folk.debtCurrency = null;
      folk.debtMs = 0;
      folk.onStrike = false;
      folk.cooldownTicks = Math.floor(wages.cooldownAfterSettlement(folk.tier, { apology }) * (hiring.cooldownFactor?.(folk) ?? 1));
      log(`settled ${folk.name}${apology ? ' with apology' : ''}; cooldown ${folk.cooldownTicks} ticks`);
      // Level 55: the Folk picks its skill (or its job) back up once it may work again.
      if (hiring.levels?.autoRestart() && (folk.skillId !== null || typeof folk.restartPick?.job === 'string')) {
        folk.restartWhenReady = true;
        if (folk.cooldownTicks === 0) restartFolk(folk);
      } else {
        folk.restartPick = null;
        strikeSelection.delete(folk.id);
      }
      hiring.crew.touch();
      return true;
    },
    /**
     * A break the Folk asked for (a moment's answer): it stops, rests `ms` of game time unpaid (resting isn't working)
     * and, from Hiring 55, picks its recipe back up as after a settled strike. False for a Folk on a job, on strike or
     * on no skill.
     */
    breakFor(folk, ms) {
      const skill = hiring.skillOf(folk);
      if (skill === undefined || skill.isJob === true || folk.job !== null || folk.onStrike || !(ms > 0)) return false;
      pause(folk, Math.ceil(ms / TICK_MS));
      log(`${folk.name} takes a break of ${ms} ms`);
      return true;
    },
  };

  // What the Folk was working on when it struck (build .81-.82; helpers in resume.mjs). The game's objects for this
  // session; the save keeps them as ids on the Folk (restartPick, build .164), found again after a reload.
  // Kept with its skill: a Folk put on another one since has nothing to go back to there.
  const strikeSelection = new Map();
  const keepSelection = (folk, skill, pick) => {
    if (pick === null || skill === undefined) strikeSelection.delete(folk.id);
    else strikeSelection.set(folk.id, { skillId: skill.id, pick });
    folk.restartPick = toSaved(pick);
  };

  const loyal = (folk) => hiring.traits?.neverStrikes(folk) === true;

  /**
   * Stops a Folk for `ticks` without a strike (a break, a walkout): what it worked on is kept as a strike keeps it,
   * the cooldown holds it unpaid, and from Hiring 55 it starts again after. A job is left, its Shift Slot back at once.
   */
  const pause = (folk, ticks) => {
    const working = hiring.isWorking(folk);
    if (working && folk.job !== null) {
      const kind = hiring.jobs?.of(folk);
      hiring.crew.assignJob(folk.id, null);
      if (kind !== undefined) folk.restartPick = { job: kind.id };
    } else if (working) {
      const skill = hiring.skillOf(folk);
      keepSelection(folk, skill, selectionOf(skill));
      hiring.forceStop(skill);
    }
    folk.cooldownTicks = Math.max(folk.cooldownTicks, ticks);
    if (working && hiring.levels?.autoRestart()) folk.restartWhenReady = true;
    else if (!folk.restartWhenReady) folk.restartPick = null;
    hiring.markCard(folk);
    hiring.crew.touch();
  };

  /**
   * The general strike (round 5): a new strike that brings half the crew at work out (2 at least) stops every other
   * Folk at work, each into the cooldown its tier takes after a settled strike. Loyal Folks and Folks on the road work
   * on; the ones swept up count no strike, so no Greedy or Resentful step and no demands. One notice names them.
   */
  const generalStrike = () => {
    // The guild tree's Union contract: one strike is enough, switch or not, and the others wait until it is settled.
    const union = api.unionOn;
    if (!union && (!api.generalOn || !api.generalView().due)) return;
    const out = hiring.crew.all.filter((f) => !f.onStrike && hiring.isWorking(f) && !loyal(f) && f.travel !== 'walking');
    if (out.length === 0) return;
    out.forEach((f) => {
      pause(f, Math.floor(wages.cooldownAfterSettlement(f.tier) * (hiring.cooldownFactor?.(f) ?? 1)));
      if (union) f.unionHold = true;
    });
    const offline = !game._isInOnlineLoop;
    const names = out.map((f) => f.name).join(getLangString('MOD_WF_LIST_SEP'));
    log(`general strike: ${out.length} walked out`);
    if (!offline) {
      game.notifications.createErrorNotification('worker_folks:general', templateLangString('MOD_WF_GENERAL_STRIKE', { names }), hiring.getMediaURL('assets/status_strike.webp'));
    }
    hiring.events.emit('generalStrike', { folks: out, offline });
  };

  /** Starts the Folk's last skill again (online only); clears the flag either way. */
  const restartFolk = (folk) => {
    folk.restartWhenReady = false;
    // A job the strike took: back on it (the job's own refusal, a toast, when it can't).
    if (typeof folk.restartPick?.job === 'string') {
      const jobId = folk.restartPick.job;
      folk.restartPick = null;
      const kind = hiring.jobs?.kind(jobId);
      if (!game._isInOnlineLoop || !(hiring.levels?.autoRestart()) || kind === undefined || !hiring.folkAvailable(folk)) return false;
      if (folk.skillId !== null || folk.job !== null || !hiring.jobs.set(folk, jobId)) return false;
      game.notifications.createSuccessNotification('worker_folks:restart', templateLangString('MOD_WF_AUTO_RESTARTED', { name: folk.name, skill: kind.name }), hiring.portraitOf(folk));
      log(`${folk.name} back on its job ${jobId} after settlement`);
      return true;
    }
    const skill = folk.skillId === null ? undefined : game.skills.getObjectByID(folk.skillId);
    const kept = strikeSelection.get(folk.id);
    const pick = (kept?.skillId === folk.skillId ? kept.pick : undefined) ?? fromSaved(skill, folk.restartPick, game);
    strikeSelection.delete(folk.id);
    folk.restartPick = null;
    if (!game._isInOnlineLoop || !(hiring.levels?.autoRestart())) return false;
    if (skill === undefined || skill.isActive || hiring.delegated.has(skill)) return false;
    if (!hiring.folkAvailable(folk)) return false;
    // Refused where it stands (Voyage's work guard): it stays idle and says why, rather than the skill's own lock
    // popup opening on whatever page is shown (together-check, 16 Oct 2026).
    const why = hiring.workRefusal(folk, skill);
    if (why !== '') {
      // Refused what the page shows; its stock list may hold something else.
      if (hiring.keep?.waits(folk, 'refused') === true) return true;
      game.notifications.createInfoNotification('worker_folks:restart', templateLangString('MOD_WF_AUTO_RESTART_REFUSED', { name: folk.name, skill: hiring.skillName(skill), reason: why }), hiring.portraitOf(folk));
      log(`${folk.name} not restarted on ${skill.id}: ${why}`);
      return false;
    }
    try {
      hiring.startForFolk(skill, () => startAgain(skill, pick));
    } catch (err) {
      console.warn('[Worker Folks] auto-restart failed', err);
    }
    if (!hiring.delegated.has(skill)) {
      // A start that didn't reach the Folk (nothing picked) must not leave the skill half-started: isActive with no
      // timer blocked the player's own use of the skill (build .81).
      if (skill.isActive && game.activeAction !== skill) {
        try { skill.stop(); } catch { skill.isActive = false; }
      }
      // Its inputs ran out meanwhile: with goods to keep in stock it waits for them and starts by itself.
      if (hiring.keep?.waits(folk, 'notStarted') === true) return true;
      log(`${folk.name} could not restart ${skill.id}: nothing picked to work on`);
      return false;
    }
    game.notifications.createSuccessNotification(
      'worker_folks:restart',
      templateLangString('MOD_WF_AUTO_RESTARTED', { name: folk.name, skill: hiring.skillName(skill) }),
      hiring.portraitOf(folk),
    );
    log(`${folk.name} restarted ${skill.id} after settlement`);
    return true;
  };

  /** A wage out of the bank: through the redraw hold when it is there (its draw may wait a moment online). */
  const payFromBank = (cur, amount) => (hiring.payFromBank === undefined ? cur.remove(amount) : hiring.payFromBank(cur, amount));

  /** Outstanding debt from the grace period is collected as soon as the reserve or bank can pay. */
  const repayDebt = (folk) => {
    if (folk.onStrike || !(folk.debt > 0) || folk.debtCurrency === null) return;
    const id = folk.debtCurrency;
    const cur = currency(id);
    const r = wages.repayDebt({ debt: folk.debt, debtMs: folk.debtMs }, hiring.crew.reserveOf(id), cur === undefined ? 0 : cur.amount);
    if (r.fromReserve === 0 && r.fromBank === 0) return;
    if (r.fromReserve > 0) hiring.crew.adjustReserve(id, -r.fromReserve);
    if (r.fromBank > 0) payFromBank(cur, r.fromBank);
    folk.debt = r.debt;
    folk.debtMs = r.debtMs;
    if (r.cleared) {
      folk.debtCurrency = null;
      log(`${folk.name} repaid its debt (${r.fromReserve + r.fromBank} ${id})`);
    }
    // repaid: wages of earlier work, for Welcome Back's wages line (Work Orders leave them out).
    hiring.events.emit('folkPaid', { folk, skill: hiring.skillOf(folk), currencyId: id, amount: r.fromReserve + r.fromBank, run: false, repaid: true, offline: !game._isInOnlineLoop });
    hiring.renderQueue.folks = true;
  };

  /** The currency of each Folk's leftover fraction of a coin (`wageCarry`), this session's: a fraction of a GP is no AP. */
  const carryIn = new WeakMap();

  /** One finished action: collect old debt if possible, charge the prorated wage; unpaid wages pile up into a strike. */
  const charge = ({ skill, folk, intervalMs, run = false, pick = null }) => {
    if (folk === undefined || !api.enabled || !(intervalMs > 0)) return;
    repayDebt(folk);
    const id = api.currencyIdFor(skill, pick);
    const { amount, carry } = wages.wholeCharge(wages.wageForAction(folk.tier, intervalMs, { multiplier: multiplier() * (hiring.wageFactor?.(folk, skill) ?? 1), discount: hiring.wageDiscount?.(folk) ?? 0, ap: id === AP_ID }), (carryIn.get(folk) ?? id) === id ? folk.wageCarry : 0);
    folk.wageCarry = carry;
    carryIn.set(folk, id);
    if (amount === 0) return;
    const cur = currency(id);
    const bank = cur === undefined ? 0 : cur.amount;
    const split = wages.splitPayment(amount, hiring.crew.reserveOf(id), bank);
    if (split.fromReserve > 0) hiring.crew.adjustReserve(id, -split.fromReserve);
    if (split.fromBank > 0) payFromBank(cur, split.fromBank);
    warnReserve(id);
    // What was paid, for the Welcome Back summary's wages line (build .136).
    const paid = split.fromReserve + split.fromBank;
    // run: a Township commission's run to town, paid like work (Work Orders leave it out).
    if (paid > 0) hiring.events.emit('folkPaid', { folk, skill, currencyId: id, amount: paid, run, offline: !game._isInOnlineLoop });
    if (split.unpaid === 0) {
      if (folk.debt === 0 && folk.debtMs !== 0) folk.debtMs = 0;
      return;
    }
    const wasClear = !(folk.debt > 0);
    // A debt from work paid in the other currency becomes the same work's worth of this one before the two add up.
    const owed = !wasClear && folk.debtCurrency !== null && folk.debtCurrency !== id ? wages.convertDebt(folk.debt, folk.tier, { toAp: id === AP_ID }) : folk.debt;
    // Only the part of the time nobody paid for counts: a run to town a coin short is no hour of unpaid work.
    const next = wages.onUnpaid({ debt: owed, debtMs: folk.debtMs }, split.unpaid, intervalMs * (split.unpaid / amount), api.graceMsOf(folk));
    folk.debt = next.debt;
    folk.debtCurrency = id;
    folk.debtMs = next.debtMs;
    hiring.renderQueue.folks = true;
    if (next.strike && !hiring.traits?.neverStrikes(folk)) {
      strike(folk, skill);
      return;
    }
    if (wasClear) warnDebt(folk, skill);
  };

  /** First unpaid action of an episode: one notification (online) and an event for the offline summary. */
  const warnDebt = (folk, skill) => {
    const offline = !game._isInOnlineLoop;
    hiring.events.emit('folkInDebt', { folk, skill, debt: folk.debt, graceLeftMs: api.graceLeftMs(folk), offline });
    if (offline) return;
    const d = hiring.debtText(folk);
    if (d === null) return;
    game.notifications.createInfoNotification(
      'worker_folks:debt',
      templateLangString(d.loyal ? 'MOD_WF_DEBT_NOTIFICATION_LOYAL' : 'MOD_WF_DEBT_NOTIFICATION', { name: folk.name, skill: hiring.skillName(skill), amount: d.short, minutes: d.minutes }),
      hiring.portraitOf(folk),
    );
  };

  /** Reserve dropped under RESERVE_WARN_HOURS of the working crew: warn once until it is refilled past the line. */
  const reserveWarned = new Set();
  const warnReserve = (id) => {
    // Offline the warning is never shown and the reserve only goes down: the whole crew's hourly wage was worked out
    // after every Folk action all the same, most of what a Folk action cost the offline loop.
    if (!game._isInOnlineLoop) return;
    const hours = api.hoursCovered(id);
    const reserve = hiring.crew.reserveOf(id);
    if (!wages.reserveLow(hours, reserve)) {
      if (hours >= wages.RESERVE_WARN_HOURS) reserveWarned.delete(id);
      return;
    }
    if (reserveWarned.has(id)) return;
    reserveWarned.add(id);
    // Rounded down: under an hour must not read "covers 1.0 h" (build .81).
    const cur = currency(id);
    game.notifications.createInfoNotification(
      'worker_folks:reserve-low',
      templateLangString('MOD_WF_RESERVE_LOW', { hours: formatFixed(Math.floor(hours * 10) / 10, 1), amount: numbers?.shortNumber(reserve) ?? numberWithCommas(reserve), currency: cur?.name ?? id }),
      hiring.getMediaURL('assets/payroll_reserve.webp'),
    );
  };

  const strike = (folk, skill) => {
    folk.onStrike = true;
    folk.strikes += 1;
    log(`${folk.name} strikes on ${skill.id}, owed ${folk.debt} ${folk.debtCurrency}`);
    api.rollDemands(folk);
    if (skill.isJob === true) {
      // A job: the Folk leaves it (its Shift Slot back at once) and takes it up again after settling, from Hiring 55.
      hiring.crew.assignJob(folk.id, null);
      folk.restartPick = { job: skill.id };
    } else {
      let pick = selectionOf(skill);
      // Struck while its skill stood (the wage of a run to town, of standing by a full room): the stop cleared the pick
      // in some skills, so what the Folk last worked on there is what it goes back to.
      if (toSaved(pick) === null && !skill.isActive && hiring.skillOf(folk)?.id === skill.id) pick = hiring.lastPick?.(skill) ?? pick;
      keepSelection(folk, skill, pick);
      hiring.forceStop(skill);
    }
    game.notifications.createErrorNotification(
      'worker_folks:strike',
      templateLangString('MOD_WF_STRIKE_NOTIFICATION', { name: folk.name, skill: hiring.skillName(skill) }),
      hiring.portraitOf(folk),
    );
    hiring.events.emit('folkStruck', { folk, skill, debt: folk.debt, offline: !game._isInOnlineLoop });
    selfSettle(folk);
    hiring.crew.touch();
    if (folk.onStrike) generalStrike();
  };

  /**
   * 50% pool checkpoint: a strike settles itself when the bank can pay (cooldown still applies). Tried at the strike
   * and then once a second while it lasts (build .81: only the strike-time try existed, and a strike happens exactly
   * when the bank can't pay, so the perk never fired).
   */
  const selfSettle = (folk) => {
    if (!folk.onStrike || !hiring.autoSettle?.() || !api.canSettle(folk)) return false;
    // Another mod's refusal (Voyage: the Folk is away) holds the self-settle too, as it greys the Settle buttons;
    // the next tick tries again, so the strike settles once the refusal lifts (build .337).
    if (hiring.refusal('staff', { action: 'settle', folk }) !== '') return false;
    // With strike demands the bank's items go too: the notice (and Welcome Back) says which.
    const items = api.demandsOn ? hiring.demands.itemsText(folk) : '';
    const { parts } = api.settlementOf(folk);
    if (!api.settle(folk)) return false;
    hiring.settledAway?.(folk, parts);
    if (items !== '') autoTaken.set(folk.id, items);
    else autoTaken.delete(folk.id);
    if (game._isInOnlineLoop) {
      game.notifications.createSuccessNotification(
        'worker_folks:autosettle',
        items === '' ? templateLangString('MOD_WF_AUTO_SETTLED', { name: folk.name })
          : templateLangString('MOD_WF_AUTO_SETTLED_ITEMS', { name: folk.name, items }),
        hiring.portraitOf(folk),
      );
    }
    return true;
  };
  /** What the last self-settle took from the bank for its demands, by Folk id (not saved; for Welcome Back). */
  const autoTaken = new Map();
  api.autoTakenText = (folk) => autoTaken.get(folk.id) ?? '';

  /**
   * Wages off (No sweat) parks debts and strikes instead of forgiving them (the user's call, build .86: otherwise a
   * player on a hard difficulty switches to No sweat for a moment to walk out of a strike). While off, `charge` returns
   * before any debt moves, `hiring.struck` / `hiring.owing` read false, so a struck Folk may work and nothing shows.
   * When wages come back, a struck Folk that is working stops again (the strike toast once more) and a debt's grace
   * clock goes on from where it stood. One info toast when wages go off with something parked.
   */
  let wagesWereOn;
  let settleTicks = 0;
  const parkedCount = () => hiring.crew.all.filter((f) => f.onStrike || f.debt > 0).length;
  const wagesSwitched = (on) => {
    if (on) {
      hiring.crew.all.forEach((folk) => {
        const skill = hiring.skillOf(folk);
        if (!folk.onStrike || skill === undefined || !hiring.delegated.has(skill)) return;
        log(`${folk.name}: wages are back, the strike on ${skill.id} resumes`);
        hiring.forceStop(skill);
        if (!game._isInOnlineLoop) return;
        game.notifications.createErrorNotification(
          'worker_folks:strike',
          templateLangString('MOD_WF_STRIKE_NOTIFICATION', { name: folk.name, skill: hiring.skillName(skill) }),
          hiring.portraitOf(folk),
        );
      });
    } else if (parkedCount() > 0 && game._isInOnlineLoop) {
      game.notifications.createInfoNotification('worker_folks:parked', getLangString('MOD_WF_NO_SWEAT_PARKED'), hiring.getMediaURL('assets/payroll_reserve.webp'));
    }
    hiring.crew.touch();
  };

  // Cooldowns and self-settling strikes run on game ticks, online and offline alike.
  ctx.patch(Game, 'tick').after(function () {
    if (hiring === undefined) return;
    const on = api.enabled;
    if (wagesWereOn !== undefined && on !== wagesWereOn) wagesSwitched(on);
    wagesWereOn = on;
    let changed = false;
    settleTicks += 1;
    const tryNow = settleTicks % SETTLE_TICKS === 0;
    // A Folk the Union contract stopped stays out while anyone is still on strike, and comes back as soon as nobody is
    // (or the contract is gone): its walkout ends there, cooldown and all.
    const held = hiring.crew.all.some((f) => f.unionHold) && api.unionOn && hiring.crew.all.some((f) => f.onStrike);
    hiring.crew.all.forEach((folk) => {
      if (on && tryNow && folk.onStrike && selfSettle(folk)) changed = true;
      if (folk.unionHold && !held) {
        folk.unionHold = false;
        folk.cooldownTicks = 0;
        changed = true;
      }
      if (folk.cooldownTicks > 0 && !folk.unionHold) {
        folk.cooldownTicks = wages.tickCooldown(folk.cooldownTicks, 1);
        if (folk.cooldownTicks === 0) changed = true;
      }
      if (folk.restartWhenReady && folk.cooldownTicks === 0 && game._isInOnlineLoop) restartFolk(folk);
    });
    if (changed) hiring.crew.touch();
  });

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.payroll = api;
    /** The general strike's look after a strike, at once (tests, the dev panel). */
    api.checkGeneral = generalStrike;
    /**
     * The wage for `ms` of a Folk's time that made nothing: a run to town for a Township commission (build .163).
     * `pick`: what it worked on before (selectionOf), when the skill may be on something else by now.
     */
    api.chargeTime = (folk, skill, ms, pick = null) => {
      if (folk !== undefined && api.enabled && ms > 0) hiring.events.emit('folkTimeCharged', { folk, skill, ms, currencyId: api.currencyIdFor(skill, pick) });
      charge({ skill, folk, intervalMs: ms, run: true, pick });
    };
    /** The wage for `ms` of a job's time (src/jobs.mjs): GP, as a skill's; Work Orders leave it out like a run. */
    api.chargeJob = (folk, kind, ms) => charge({ skill: kind, folk, intervalMs: ms, run: true });
  });
  /** Owed in a currency the game no longer has (AP, with Into the Abyss off): the same work's worth of GP, or it could never be paid. */
  const debtsToGp = () => hiring.crew.all.forEach((folk) => {
    if (!(folk.debt > 0) || folk.debtCurrency !== AP_ID || currency(AP_ID) !== undefined) return;
    folk.debt = wages.convertDebt(folk.debt, folk.tier, { toAp: false });
    folk.debtCurrency = GP_ID;
    log(`${folk.name}: its debt in AP is now ${folk.debt} GP`);
  });
  api.debtsToGp = debtsToGp;

  ctx.onCharacterLoaded(() => {
    debtsToGp();
    hiring.events.on('folkActionDone', charge);
    // Once a second on the Hiring page: the cooldown countdown, and the bank's GP / AP (build .81: Settle stayed
    // disabled with "Need … more" and the reserve said "no GP in your bank" after the bank filled up, until something
    // else re-rendered the page).
    let bankSeen = '';
    setInterval(() => {
      if (game.openPage?.id !== 'worker_folks:Hiring') return;
      const bank = [GP_ID, AP_ID].map((id) => currency(id)?.amount ?? 0).join('|');
      const moved = bank !== bankSeen;
      bankSeen = bank;
      // The reserve follows the bank at once; a card only when it shows a countdown, a strike or a debt.
      if (moved) {
        hiring.renderReserve();
        hiring.cardsStale = true;
      }
      // A strike's demands follow the bank's items and your kills: redrawn every second while one waits on them.
      for (const f of hiring.crew.all) {
        if (f.cooldownTicks > 0 || (api.demandsOn && f.onStrike && (f.demand?.length ?? 0) > 0) || (moved && (f.onStrike || f.debt > 0))) hiring.markCard(f);
      }
    }, 1000);
  });

  return api;
}
