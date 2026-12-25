// The Hiring skill: a SkillWithMastery whose mastery actions are Folk slots.
// A fixed pool of slots is registered from data (registration happens before the
// save is read, and other mods may add skills later), and only the first
// `delegableCount` slots are exposed to the mastery UI, pool cap and token odds.

export const SKILL_ID = 'worker_folks:Hiring';
export const MAX_FOLK_SLOTS = 24;
/** Shop purchase ids (local part) per tier. */
export const LICENCE_PURCHASE = { Newbie: 'Licence_Newbie', Junior: 'Licence_Junior', Middle: 'Licence_Middle', Senior: 'Licence_Senior', Expert: 'Licence_Expert' };
export const HIRE_PURCHASE = { Newbie: 'Hire_Newbie', Junior: 'Hire_Junior', Middle: 'Hire_Middle', Senior: 'Hire_Senior', Expert: 'Hire_Expert' };
export const SHIFT_SLOT_PURCHASE = 'Shift_Slot';
/** Marks the start of mod data inside the skill's save region ("WOLK"). */
export const SAVE_MAGIC = 0x574f4c4b;


export function createHiringClass({ swalClass, popupDidRender, titleName = (s) => s, time, numbers, selectDelegable, log, createCrew, createEventBus, createGuards, folkView, folkModel, elderModel, teachable = [], pickName, renderFolkCards, refreshFolkCards, cardDraw, cardListId, renderReservePanel, produceRate, paths, rules, perks, promotion, pricing, tips, layout, dashboard, daydream }) {
  class FolkSlotAction extends MasteryAction {
    constructor(namespace, data, game, skill) {
      super(namespace, data, game);
      this.index = data.index;
      this.hiring = skill;
    }
    get name() {
      return this.hiring.getSlotName(this);
    }
    get media() {
      return this.hiring.getSlotMedia(this);
    }
  }

  class Hiring extends SkillWithMastery {
    constructor(namespace, game) {
      super(namespace, 'Hiring', game, 'FolkSlot');
      // The gold-ringed icon, as Voyage's in the sidebar (the user, build .90).
      this._media = 'assets/icon.webp';
      this.renderQueue = new MasterySkillRenderQueue();
      /** Active actions a Folk may hold, computed on character load. */
      this.delegableSkills = [];
      /** Skill ids excluded by the player (settings, later ticket). */
      this.excludedSkillIds = [];
      /** Mod-wide event bus; other slices subscribe here instead of patching each other. */
      this.events = createEventBus();
      /** What other mods refuse (src/guards.mjs, through the API): none registered = everything as before. */
      this.guards = createGuards({ onError: (err, kind) => console.error(`[Worker Folks] a ${kind} guard failed; allowed`, err) });
      /** This mod's own rules in the same shape (qualification.mjs), asked first; they see the Folk record itself. */
      this.ownGuards = createGuards({ onError: (err, kind) => console.error(`[Worker Folks] a built-in ${kind} guard failed; allowed`, err) });
      /** True once a save's Hiring block was read: without one the character is new, or was saved without this mod. */
      this.saveBlockRead = false;
      /**
       * True while this game's crew stands in for a lost one: its save had no block, or one written like that before.
       * The save says so, so the safety copies (safety.mjs) tell it from a crew of the save's own.
       */
      this.blockLost = true;
      /** Every hired Folk. Persisted inside this skill's save region (see encode). */
      this.crew = createCrew({
        bus: this.events,
        model: folkModel,
        elderModel,
        teachable,
        pickName,
        maxSlots: MAX_FOLK_SLOTS,
      });
      this.renderQueue.folks = false;
      /** Folks whose own card has new work to show, and whether other cards may need to catch up. */
      this.cardMarks = new Set();
      this.sweepLeft = []; // the cards a catch-up has still to redraw
      this.cardsStale = false;
      /** Skills currently running beside the main action (delegation.mjs). */
      this.delegated = new Set();
      /** The delegated skill whose stop() is in progress (delegation.mjs). */
      this.stopping = undefined;
      /** True while forceStop runs: the mod stops a skill, not the player (delegation.mjs hand-over). */
      this.forcing = false;
      /** The skill whose Folk a hand-over click is stopping: the player's start right after takes it (delegation.mjs). */
      this.handingOver = undefined;
      /** True while stopFolk runs: a Stop button only stops, it never hands the skill over (delegation.mjs). */
      this.stoppingFolk = false;
      /** The skill the mod is starting its own Folk on (startForFolk): a pick waiting for your start there stays. */
      this.startingFor = undefined;
      /**
       * skill → folk id | null: a working Folk picked on another page moves when that page
       * starts; null means the player takes the skill over at its next start.
       */
      this.pending = new Map();
      /**
       * folk id → { skillId, text }: why the mod last stopped this Folk on that skill (not saved). An Idle tile and the
       * skill page's Worker box say it until the Folk starts again, leaves the skill or the game reloads.
       */
      this.stopNotes = new Map();
      /** Testing aid: extra Shift Slots granted by the dev console (not saved). */
      this.devExtraShiftSlots = 0;
      /** { folk, skill, table, outcome } while a delegated skill resolves (acting.mjs). */
      this.acting = undefined;
      /** Outcome of the most recent delegated action: 'fail' | 'ok' | 'bonus'. */
      this.lastOutcome = undefined;
      /**
       * folk → { level, overtime, perks } while the delegated skills tick (delegation.mjs): a Folk action asks for its
       * perks a dozen times (wages, traits, status). A mastery level or an Overtime switch counts at once; anything else
       * on the next tick.
       */
      this.perksMemo = undefined;
      this.events.on('crewChanged', () => {
        this.renderQueue.folks = true;
        this.sortedMasteryActions.forEach((a) => this.renderQueue.actionMastery.add(a));
      });
      // The reserve panel and the Payroll bar are drawn with the Folk cards; a Folk's card shows what its hex allows.
      ['reserveChanged', 'folkMoved'].forEach((name) => this.events.on(name, () => { this.renderQueue.folks = true; }));
      document.addEventListener('worker-folks-language', () => { this.renderQueue.folks = true; this.nextCardDraw = 0; this.rebuildBlocks = true; });
      this.events.on('folkActionDone', ({ folk }) => this.markCard(folk));
      this.events.on('folkReleased', ({ skill: released, folk }) => {
        // The mod's own stop (a strike, a run to town, a full room) moves nobody: a pick waits for your start.
        if (folk === undefined || this.forcing) return;
        this.pending.forEach((id, skill) => {
          if (id === null) {
            // A hand-over click: the player's start that follows takes the skill, once it is accepted (delegation.mjs).
            if (skill === released && this.handingOver !== skill) this.applyPending(skill);
            return;
          }
          if (id !== folk.id) return;
          // A click on the skill's own page stops the Folk before it starts it on the thing you clicked: whether it stays
          // stopped is known once the click is over. A Stop button and a stop inside an action are over already.
          if (this.stoppingFolk || this.folkTurn || !this.game._isInOnlineLoop) this.moveReleased(folk, skill);
          else queueMicrotask(() => { if (!this.delegated.has(released)) this.moveReleased(folk, skill); });
        });
      });
      this.events.on('folkFired', ({ folk }) => {
        this.clearMovesOf(folk);
        // You picked for the skill it held: it is free now, and a Folk put there later isn't yours to replace.
        this.pending.forEach((id, skill) => { if (id === null && skill.id === folk.skillId) this.clearPending(skill); });
        this.resetSlotMastery(folk.slot);
      });
      /** Cards unfolded by the player (not saved). */
      this.expanded = new Set();
    }

    // ---- persistence -------------------------------------------------------
    // Folks live in the game save (cloud-synced, no 8 KB characterStorage cap).
    // The game wraps each skill's region with a byte length, so a save made with
    // this mod still loads when the mod is removed. A magic word guards against
    // saves written by builds that wrote nothing after the base skill data.

    encode(writer) {
      super.encode(writer);
      writer.writeUint32(SAVE_MAGIC);
      const json = this.crew.serialize();
      writer.writeString(this.blockLost ? markStandIn(json) : json);
      return writer;
    }

    /** The crew is the character's own: a copy came back, or there was none to bring back. */
    blockKept() { this.blockLost = false; }

    decode(reader, version) {
      this.saveBlockRead = true;
      this.blockLost = false;
      super.decode(reader, version);
      if (peekUint32(reader) !== SAVE_MAGIC) return;
      reader.getUint32();
      const json = reader.getString();
      this.blockLost = isStandIn(json);
      const report = this.crew.load(json);
      if (report.corrupt) {
        // As good as no block at all: the safety copy, when there is one, brings the crew back (safety.mjs).
        this.saveBlockRead = false;
        this.blockLost = true;
        console.warn('[Worker Folks] crew data was unreadable; starting with an empty crew');
      }
      if (report.applied.length > 0) log(`migrated crew save from v${report.applied[0]} to v${folkModel.SAVE_VERSION}`);
      if (report.dropped > 0) console.warn(`[Worker Folks] dropped ${report.dropped} invalid Folk record(s)`);
      // A Folk hired before its cost was kept is taken to have cost its tier's first-hire price, set once here.
      this.crew.all.forEach((folk) => { if (folk.paid === null) folk.paid = pricing.hirePrice(folk.tier, 0); });
    }

    // ---- presentation --------------------------------------------------------

    /**
     * Never greyed in the sidebar: the game fades a skill with no mastery actions in the realm you have picked, and
     * Hiring's slots are all Melvor ones, but Folks work and are paid in every realm (16 Dec 2026, the Abyssal realm
     * without Voyage).
     */
    shouldShowSkillInSidebar() {
      return true;
    }

    roleName(tier) {
      return getLangString(`MOD_WF_ROLE_${tier}`);
    }

    portrait(tier) {
      return this.getMediaURL(`assets/worker_folk_${tier.toLowerCase()}.webp`);
    }

    /** This Folk's own picture, at its rank or at `tier`; its rank's picture until the portraits are in. */
    portraitOf(folk, tier = folk.tier) {
      return this.looks?.urlOf(folk, tier) ?? this.portrait(tier);
    }

    /**
     * On strike / owing wages right now. With wages off (No sweat) both are parked, not forgiven: the Folk works free
     * and the state comes back when a paid difficulty returns, so No sweat is no free way out of a strike (build .86).
     */
    struck(folk) {
      return folk.onStrike && this.payroll?.enabled !== false;
    }

    owing(folk) {
      return folk.debt > 0 && this.payroll?.enabled !== false;
    }

    statusOf(folk) {
      if (this.struck(folk)) return 'strike';
      if (folk.cooldownTicks > 0) return 'cooldown';
      if (this.owing(folk)) return 'debt';
      // A job (src/jobs.mjs) works while it holds a Shift Slot; it has no Overtime.
      if (folk.job !== null) return this.jobs?.isRunning(folk) ? 'working' : 'idle';
      const skill = this.skillOf(folk);
      if (skill === undefined || !this.delegated.has(skill)) return 'idle';
      return this.perksOf(folk).overtimeActive ? 'overtime' : 'working';
    }

    /** May the Folk start work? Debt alone is fine (grace time); strikes and cooldowns are not. */
    folkAvailable(folk) {
      const status = this.statusOf(folk);
      return status !== 'cooldown' && status !== 'strike';
    }

    /**
     * Why this mod's own rules (qualification) or another mod (Voyage) refuse this, or '' when nothing does. Another
     * mod's guards see a read-only view of the Folk.
     */
    refusal(kind, request = {}) {
      const own = this.ownGuards.check(kind, request)?.reason;
      if (own !== undefined) return own;
      if (this.guards.count(kind) === 0) return '';
      const { folk } = request;
      return this.guards.check(kind, folk === undefined ? request : { ...request, folk: folkView(folk, this.statusOf(folk)) })?.reason ?? '';
    }

    /**
     * Why this Folk can't be picked in this skill's Worker box ('' = it can): its own hex for the Folk already on the
     * skill, and for any other the move (Voyage 6b: assigning puts the Folk on your hex, within 1 hex of it).
     */
    pickRefusal(folk, skill) {
      if (folk === undefined || skill === undefined) return '';
      return folk.skillId === skill.id ? this.workRefusal(folk, skill) : this.refusal('staff', { action: 'assign', folk, skillId: skill.id, skill });
    }

    /**
     * The Folk a start of this skill goes to right now (it runs the skill, or the next start is delegated to it), or
     * undefined when the player would do it. Another mod reads this to judge the start where that Folk stands.
     */
    actorFor(skill) {
      if (skill === undefined) return undefined;
      const pending = this.pendingFor(skill);
      // You picked: the next start is yours even while the Folk still works it, so it is judged where you stand.
      if (pending === null) return undefined;
      if (this.delegated.has(skill)) return this.crew.bySkill(skill.id);
      const folk = pending ?? this.crew.bySkill(skill.id);
      if (folk === undefined) return undefined;
      const way = rules.decideStart({ hasFolk: true, folkAvailable: this.folkAvailable(folk), isDelegated: false, delegatedCount: this.slotsUsed, shiftSlots: this.shiftSlots });
      return way === 'delegate' ? folk : undefined;
    }

    /** The line another mod gives for where a Folk is ('' without one): the card and the Worker box show it. */
    whereText(folk) {
      if (typeof this.locationText !== 'function') return '';
      try {
        const text = this.locationText(folkView(folk, this.statusOf(folk)));
        return typeof text === 'string' ? text : '';
      } catch (err) {
        console.error('[Worker Folks] location text failed', err);
        return '';
      }
    }

    /** Where a Folk away on its own is, as its card says it ("Rowing home, 10m left"), or "On the road"; '' for any other. */
    awayText(folk) {
      return folk.travel !== 'walking' ? '' : this.whereText(folk) || getLangString('MOD_WF_ATWORK_WALKING');
    }

    /**
     * Whether this skill works on an Abyssal-realm action now (its tree, rock, recipe or NPC). A skill with nothing
     * picked throws on some getters (a recipe skill's activeRecipe): not Abyssal then.
     */
    isAbyssalWork(skill) {
      try {
        return skill?.masteryAction?.realm?.id === 'melvorItA:Abyssal';
      } catch {
        return false;
      }
    }

    /** Whether this Folk may work this skill where it stands ('' = yes). */
    workRefusal(folk, skill) {
      if (folk === undefined || skill === undefined) return '';
      const ask = () => this.refusal('work', { folk, skillId: skill.id, skill });
      return this.skillActions === undefined ? ask() : this.skillActions.inOwnRealm(skill, ask);
    }

    /**
     * The refusal as a line on a card, a tile or the Worker box: { text, tip }. A long reason (Voyage's ground: "Mira
     * stands on Grasslands: Mining needs Mountain, … (the journal's Guide lists them)") becomes "Can't work on Mining
     * here" with the whole reason in the tooltip, which may hold it when it keeps the page clear (the user, 15 Dec
     * 2026); a short one stays as it is. A long Qualification reason gets its own short line ("Needs your Fishing at
     * Abyssal Level 45"): "here" would blame the place (16 Dec 2026). A Folk that waits on its stock list is judged by
     * its lines, not by what the page shows.
     */
    refusalLine(folk, skill) {
      return this.cardWaits(folk) ? this.keep.refusal(folk) : this.shortRefusal(folk, skill);
    }

    /** It stands still on its stock list and starts by itself. */
    cardWaits(folk) {
      return ['full', 'inputs'].includes(this.keep?.stateOf(folk) ?? null);
    }

    /** The refusal for what the skill has picked, as such a line. */
    shortRefusal(folk, skill) {
      const full = this.workRefusal(folk, skill);
      if (full === '' || [...full].length <= 48) return { text: full, tip: '' };
      const own = this.qualification?.reasonFor(folk, skill) === full ? this.qualification.shortFor(folk, skill) : '';
      return { text: own !== '' ? own : templateLangString('MOD_WF_REFUSED_SHORT', { skill: this.skillName(skill) }), tip: full };
    }

    /** True (with the reason in a toast) when refused: for paths that reach an action without its button. */
    refused(kind, request) {
      const why = this.refusal(kind, request);
      if (why !== '') this.game.notifications.createErrorNotification(`worker_folks:${kind}`, why);
      return why !== '';
    }

    /** This Folk's card has something new. Cards that show it from elsewhere catch up on the next full draw. */
    markCard(folk) {
      if (folk === undefined) return;
      this.cardMarks.add(folk.id);
      this.cardsStale = true;
    }

    /** Guarded buttons and the Shop's lines follow a change outside this mod (the player moved, a guard came). */
    refreshGuarded() {
      this.renderQueue.folks = true;
      this.refreshShop?.();
    }

    /**
     * A Stop button. `evenStunned`: a stunned thief too (Stop all, a crew plan, which stop many at once); the card's own
     * Stop gets the game's "not while stunned" instead.
     */
    stopFolk(folk, { evenStunned = false } = {}) {
      // A job's Stop ends the job: its Shift Slot and wage stop at once.
      if (folk.job !== null) return this.jobs?.set(folk, null) ?? false;
      this.keep?.halt(folk);
      const skill = this.skillOf(folk);
      if (skill === undefined || !this.delegated.has(skill)) return false;
      if (evenStunned) this.clearStun(skill);
      const previous = this.stoppingFolk;
      this.stoppingFolk = true;
      let stopped;
      try {
        stopped = skill.stop();
      } finally {
        this.stoppingFolk = previous;
      }
      this.renderQueue.folks = true;
      return stopped;
    }

    /** Thieving refuses stop() while stunned: a stop that must happen ends the stun first, as the game does on a death. */
    clearStun(skill) {
      if (skill.stunTimer === undefined || !('stunState' in skill)) return;
      skill.stunState = 0;
      skill.stunTimer.stop();
    }

    /**
     * Runs the mod's own start of the Folk on `skill` (Restart all, a crew plan, a settled strike, back from a run). A
     * pick that waits for your start there, another Folk or You, is left waiting: this start isn't yours.
     */
    startForFolk(skill, start) {
      const previous = this.startingFor;
      this.startingFor = skill;
      try {
        return start();
      } finally {
        this.startingFor = previous;
      }
    }

    /**
     * Ends a delegated run no matter what: a death, a strike or a firing must not
     * leave the skill active. Thieving refuses stop() while stunned, so the stun is
     * cleared first (the engine does the same in its own stopOnDeath). When the
     * engine still refuses (Golbin Raid) the skill is dropped from the roster.
     */
    forceStop(skill, why) {
      if (skill === undefined || !this.delegated.has(skill)) return; // never touches the player's own run
      if (typeof why === 'string' && why !== '') this.noteStop(this.crew.bySkill(skill.id), skill, why);
      this.clearStun(skill);
      // forcing: the mod's own stop (strike, fire, reassign…), never the player's hand-over click (delegation.mjs).
      const previous = this.forcing;
      this.forcing = true;
      try {
        if (!skill.stop()) this.release(skill);
        // The game refused (a Golbin Raid): nobody holds it any more, so it must not stay running with nobody at it.
        if (skill.isActive && !this.delegated.has(skill)) skill.resetActionState?.();
      } finally {
        this.forcing = previous;
      }
      // stop() inside an action: GatheringSkill.action restarts the timer afterwards
      // (acting.mjs clears it); outside one, nothing should keep ticking.
      if (!skill.isActive && skill.actionTimer?.isActive && this.acting?.skill !== skill) skill.actionTimer.stop();
      skill.renderQueue.progressBar = true;
    }

    /**
     * Keeps why the mod stopped this Folk on `skill`, for its Idle line; `still` (optional) says whether the cause
     * lasts, so the line goes once it is gone (the room emptied).
     */
    noteStop(folk, skill, text, still) {
      if (folk === undefined || skill === undefined || typeof text !== 'string' || text === '') return;
      this.stopNotes.set(folk.id, { skillId: skill.id, text, still });
      this.renderQueue.folks = true;
    }

    /**
     * Why an idle Folk on a skill isn't working, '' when there is nothing to say: no free Shift Slot for its start, or
     * why the mod last stopped it there. Strikes, cooldowns and refusals where it stands have their own lines.
     */
    idleWhy(folk) {
      if (folk === undefined || folk.skillId === null || folk.job !== null || this.statusOf(folk) !== 'idle') return '';
      const waits = this.keep?.waitText(folk) ?? '';
      if (waits !== '') return waits;
      if (this.slotsUsed >= this.shiftSlots) return getLangString('MOD_WF_IDLE_NO_SLOT');
      const note = this.stopNotes.get(folk.id);
      if (note === undefined || note.skillId !== folk.skillId) return '';
      try {
        if (typeof note.still === 'function' && !note.still()) return '';
      } catch { return ''; }
      return note.text;
    }

    /** What a delegated skill is doing right now (tree, recipe, NPC...) as `{ name, media }`, or null. */
    currentAction(skill) {
      if (skill === undefined || !this.delegated.has(skill)) return null;
      try {
        const action = skill.masteryAction;
        if (typeof action?.name !== 'string') return null;
        let media;
        try { media = action.media; } catch { media = undefined; }
        return { name: action.name, media: typeof media === 'string' ? media : undefined };
      } catch {
        return null;
      }
    }

    currentActionName(skill) {
      return this.currentAction(skill)?.name ?? null;
    }

    /** Hourly wage for working `skill` as `{ text, icon }` (its currency), or null when wages are off. */
    wageLine(folk, skill) {
      const payroll = this.payroll;
      if (payroll === undefined || !payroll.enabled) return null;
      const currencyId = payroll.currencyIdFor(skill);
      const currency = this.game.currencies.getObjectByID(currencyId);
      return {
        // Short (43.7K) like the net line under it on a Worker tile and every other amount on a card.
        text: templateLangString('MOD_WF_CTRL_WAGE', { wage: numbers.shortNumber(Math.round(payroll.hourlyWageOf(folk))), currency: currency?.name ?? currencyId }),
        icon: currency?.media,
      };
    }

    /**
     * The tile line "Net +412K GP/h" (AP/h on an abyssal recipe) for a Folk on the recipe open on `skill`'s page, green when it
     * pays and red when it costs, with the sums in its tooltip; null when there is no estimate.
     */
    netLine(folk, skill) {
      const p = this.profitOf?.(folk, skill);
      if (p === null || p === undefined) return null;
      const own = this.game.currencies.getObjectByID(p.currencyId ?? 'melvorD:GP');
      const currency = own?.name ?? 'GP';
      // Rounded before the sign, so a net of -0.4 reads "+0", never "-0". The tile's line is short (412K); its tooltip
      // gives every sum in full, all in one format (round 2: "+9818" beside "-32.7K").
      const signed = (n, form = numbers.shortNumber) => { const r = Math.round(n); return `${r < 0 ? '\u2212' : '+'}${form(Math.abs(r))}`; };
      const full = (n) => signed(n, numberWithCommas);
      const tip = [getLangString('MOD_WF_CTRL_NET_TIP'), templateLangString('MOD_WF_CTRL_NET_MAKES', { amount: full(p.makes), currency })];
      if (p.spends > 0) tip.push(templateLangString('MOD_WF_CTRL_NET_INPUTS', { amount: full(-p.spends), currency }));
      if (p.wageCounted && p.wage > 0) tip.push(templateLangString('MOD_WF_CTRL_NET_WAGE', { amount: full(-p.wage), currency }));
      if (p.otherWage != null && p.otherWage.perHour > 0) {
        const other = this.game.currencies.getObjectByID(p.otherWage.currencyId);
        tip.push(templateLangString('MOD_WF_CTRL_NET_WAGE_APART', { amount: full(-p.otherWage.perHour), currency: other?.name ?? p.otherWage.currencyId }));
      }
      if (p.courier > 0) tip.push(templateLangString('MOD_WF_CTRL_NET_COURIER', { amount: full(-p.courier), currency }));
      if (p.courierApart > 0) {
        const gp = this.game.currencies.getObjectByID('melvorD:GP');
        tip.push(templateLangString('MOD_WF_CTRL_NET_COURIER_APART', { amount: full(-p.courierApart), currency: gp?.name ?? 'GP' }));
      }
      // The path is already in these sums (its Produce Rate, action time and wage); named so a change is explained.
      if (paths.isPath(folk.path) && paths.holdsPath(folk.tier) && this.paths !== undefined) {
        tip.push(templateLangString('MOD_WF_CTRL_NET_PATH', { path: this.paths.nameOf(folk.path, folk.tier) }));
      }
      // The Guild Elder in this skill's chair (round 7), likewise already in the sums.
      const chair = folk.job === null ? this.crew.chairOf(skill.id) : undefined;
      if (chair !== undefined) {
        tip.push(templateLangString('MOD_WF_CTRL_NET_ELDER', { name: this.crew.elderById(chair.elderId)?.name ?? '', bonus: this.elders?.bonusText(chair.path) ?? '' }));
      }
      tip.push({ text: templateLangString('MOD_WF_CTRL_NET', { amount: full(p.net), currency }), cls: 'font-w600' });
      tip.push({ text: getLangString('MOD_WF_CTRL_NET_LEFT_OUT'), cls: 'text-muted' });
      return {
        segments: [{ icon: own?.media, text: templateLangString('MOD_WF_CTRL_NET', { amount: signed(p.net), currency }) }],
        // Coloured by the rounded net like its sign, so a net of -0.4 reads "+0" in green, never in red. wf-worker-net:
        // on a tile you can't pick it fades with the portrait and badges.
        cls: `wf-worker-net ${Math.round(p.net) < 0 ? 'text-danger' : 'text-success'} font-w600`,
        tip,
      };
    }

    /** A cooldown's time left as the page writes times ("4m 59s", never "0h 4m 60s"; src/time-format.mjs, build .112). */
    cooldownLeft(folk) {
      return time.shortTime(folk.cooldownTicks * TICK_INTERVAL);
    }

    /** Opens the Shop on the Worker Folks tab (the empty card, the Worker popup with nobody hired). */
    openShop() {
      // false, false: a page link must not toggle the game menu open on narrow screens (the plain changePage call does that below 992px).
      const page = this.game.pages.getObjectByID('melvorD:Shop');
      if (page === undefined) return;
      changePage(page, -1, undefined, false, false);
      // The Shop opens on its last tab (General Upgrades on a fresh character); show ours (build .83).
      try {
        const category = this.game.shop.categories.getObjectByID('worker_folks:WorkerFolks');
        if (category !== undefined) shopMenu.showSingleTab(category);
      } catch (err) { log('shop tab failed', err); }
      this.closeNarrowMenu();
    }

    /** Opens the Hiring page from another page (the Worker box's link). */
    openPage() {
      const page = this.game.pages.getObjectByID('worker_folks:Hiring');
      if (page === undefined) return;
      changePage(page, -1, undefined, false, false);
      this.closeNarrowMenu();
    }

    /** Below 992px a page link left the game menu open over the page (Voyage's lesson, build .83). */
    closeNarrowMenu() {
      try {
        const narrow = !window.matchMedia('(min-width: 992px)').matches;
        if (narrow && document.getElementById('page-container')?.classList.contains('sidebar-o-xs')) One.layout('sidebar_close');
      } catch (err) { log('menu close failed', err); }
    }

    /**
     * Worker-modal tile lines under "name (role)", styled like the Hiring card:
     * Produce Rate (blue badge) and wage (yellow badge) on their own lines, the tier effects as pieces,
     * then the status in colour with its icon, skill and action ("Idle · Fishing · Raw Shrimp").
     */
    folkLines(folk, pageSkill) {
      // Rate and wage badges on one line (the UI review, 7 Dec 2026).
      const badges = [{ cls: 'badge badge-info', text: templateLangString('MOD_WF_CARD_RATE', { rate: `${this.rateOf(folk)}` }) }];
      const wage = this.wageLine(folk, pageSkill);
      if (wage !== null) badges.push({ cls: 'badge badge-warning', text: wage.text });
      const lines = [{ badges }];
      const net = this.netLine(folk, pageSkill);
      if (net !== null) lines.push(net);
      const effects = this.tierEffects(folk.tier);
      if (effects.length > 0) lines.push({ effects, kind: 'effects' });
      const status = this.statusOf(folk);
      const skill = this.skillOf(folk);
      const cls = `wf-text-${status} font-w700`;
      lines.push({ icon: this.getMediaURL(`assets/status_${status}.webp`), text: getLangString(`MOD_WF_STATUS_${status}`), cls, kind: 'status' });
      // Idle for a reason (no free Shift Slot, stopped by the mod): one short amber line. A tile that can't be picked
      // gives its reason on hover and in a toast instead, never on the tile.
      const idle = this.pickRefusal(folk, pageSkill) === '' ? this.idleWhy(folk) : '';
      // All of its list in stock is how it should be, no warning.
      if (idle !== '') lines.push({ text: idle, cls: this.keep?.allFull(folk) === true ? 'wf-subtle' : 'text-warning' });
      // Idle on this page's skill because it may not work where it stands (Voyage's ground): said short on the tile.
      if (status === 'idle' && folk.skillId === pageSkill?.id) {
        const refused = this.refusalLine(folk, pageSkill);
        if (refused.text !== '') lines.push({ text: refused.text, tip: refused.tip, cls: 'text-warning', kind: 'refusal' });
      }
      const where = this.whereText(folk);
      if (where !== '') lines.push({ text: where, cls: 'wf-subtle', kind: 'where' });
      // On a job: its icon and name, as a skill's line.
      const job = this.jobs?.of(folk);
      if (job !== undefined) lines.push({ segments: [{ icon: job.media, text: job.name }], cls });
      if (folk.skillId !== null) {
        // "⛏ Woodcutting (🌳 Oak Tree)": skill icon + name, then the current action in brackets.
        const segments = [{ icon: this.game.skills.getObjectByID(folk.skillId)?.media, text: this.skillName(folk.skillId) }];
        const action = this.currentAction(skill);
        if (action !== null) {
          // The brackets as the language writes them: " (…)" or full-width "（…）".
          const [open, close] = templateLangString('MOD_WF_NAME_PAREN', { name: '\u0001', detail: '\u0002' }).split('\u0001')[1].split('\u0002');
          segments.push({ text: open }, { icon: action.media, text: action.name }, { text: close });
        }
        lines.push({ segments, cls });
      }
      return lines;
    }

    /** Any skill of the game that has a level, combat ones included (API v15 qualifies: Voyage's Gunner asks for Ranged). */
    anySkill(skillId) {
      const skill = typeof skillId === 'string' ? this.game.skills.getObjectByID(skillId) : undefined;
      return skill !== undefined && skill !== null && Number.isFinite(skill.level) ? skill : undefined;
    }

    /**
     * A skill's name as the mod prints it (a skill or its id). Magic is one skill shared by combat and Alt. Magic, and
     * the game names it "Magic"; a Folk only ever does Alt. Magic, so it is named after its page (build .83).
     */
    skillName(skillOrId) {
      const skill = typeof skillOrId === 'string' ? this.game.skills.getObjectByID(skillOrId) : skillOrId;
      if (skill === undefined || skill === null) return typeof skillOrId === 'string' ? skillOrId : '';
      if (typeof AltMagic !== 'undefined' && skill instanceof AltMagic) return getLangString('PAGE_NAME_AltMagic');
      return skill.name;
    }

    /** Why a Worker tile can't be picked ('' = it can): on hover and in a toast, never written on the tile. */
    pickWhy(folk, skill) {
      const status = this.statusOf(folk);
      if (status === 'strike') return getLangString('MOD_WF_TILE_FIX_strike');
      if (status === 'cooldown') return templateLangString('MOD_WF_TILE_FIX_cooldown', { time: this.cooldownLeft(folk) });
      const refused = this.pickRefusal(folk, skill);
      if (refused !== '') return refused;
      return this.folkAvailable(folk) ? '' : getLangString(`MOD_WF_STATUS_${status}`);
    }

    /** Entries for a skill page's Worker dropdown. */
    workerOptions(skill) {
      return rules.workerOptions({
        folks: this.crew.all.map((f) => ({ id: f.id, name: f.name, tier: f.tier, skillId: f.skillId, available: this.folkAvailable(f) && this.pickRefusal(f, skill) === '', why: this.pickWhy(f, skill), lines: this.folkLines(f, skill) })),
        skillId: skill.id,
        skillNameOf: (id) => this.skillName(id),
      });
    }

    /**
     * Who takes this skill at its next start: a Folk waiting to move here, null when
     * the player takes it back from a working Folk, undefined when nothing is pending.
     */
    pendingFor(skill) {
      const id = this.pending.get(skill);
      if (id === undefined) return undefined;
      if (id === null) return null;
      const folk = this.crew.byId(id);
      if (folk === undefined) this.pending.delete(skill);
      return folk;
    }

    clearPending(skill) {
      if (this.pending.delete(skill)) this.events.emit('folkPending', { skill, folk: undefined });
    }

    /** Drops the moves this Folk waits for: it left, or was put somewhere else since. */
    clearMovesOf(folk) {
      this.pending.forEach((id, skill) => { if (id === folk.id) this.clearPending(skill); });
    }

    /**
     * Puts a Folk on a skill (folkId null: the player works it; the holder is unassigned).
     * A Folk busy on another skill keeps working there until this skill is started, and a
     * Folk working this skill keeps going until the player starts an action here.
     */
    setWorker(skill, folkId) {
      this.clearPending(skill);
      if (folkId === null) {
        const holder = this.crew.bySkill(skill.id);
        if (holder === undefined) return true;
        if (rules.releaseMode({ working: this.delegated.has(skill) }) === 'now') return this.crew.assign(holder.id, null);
        this.pending.set(skill, null);
        this.events.emit('folkPending', { skill, folk: null });
        return true;
      }
      const folk = this.crew.byId(folkId);
      if (folk === undefined) return false;
      if (folk.skillId !== skill.id && this.refused('staff', { action: 'assign', folk, skillId: skill.id, skill })) return false;
      const current = this.skillOf(folk);
      const mode = rules.moveMode({
        currentSkillId: folk.skillId,
        targetSkillId: skill.id,
        working: current !== undefined && this.delegated.has(current),
      });
      if (mode === 'none') return true;
      this.clearMovesOf(folk);
      if (mode === 'now') return this.crew.assign(folkId, skill.id);
      this.pending.set(skill, folkId);
      this.events.emit('folkPending', { skill, folk });
      return true;
    }

    /**
     * Called when a skill starts: a pending Folk moves onto it now (its old skill stops),
     * or the player takes it back (the working Folk is unassigned and stops).
     */
    applyPending(skill) {
      const folk = this.pendingFor(skill);
      if (folk === undefined) return;
      this.pending.delete(skill);
      if (folk === null) {
        const holder = this.crew.bySkill(skill.id);
        if (holder !== undefined) this.crew.assign(holder.id, null);
        else this.events.emit('folkPending', { skill, folk: undefined });
        return;
      }
      this.crew.assign(folk.id, skill.id);
    }

    /**
     * A Folk that stopped goes to the skill it waited for, when that is free: another Folk there keeps it until your
     * start, and so do you while you work it yourself, as the page says.
     */
    moveReleased(folk, skill) {
      if (this.pending.get(skill) !== folk.id) return;
      if (this.crew.bySkill(skill.id) !== undefined || this.game.activeAction === skill) return;
      this.applyPending(skill);
    }

    assignmentText(folk) {
      const job = this.jobs?.of(folk);
      if (job !== undefined) return job.name;
      if (folk.skillId === null) return getLangString('MOD_WF_UNASSIGNED');
      return this.skillName(folk.skillId);
    }

    /** The "?" buttons on the Hiring page (reserve, frozen slot): explanations live behind them. */
    wireHelp() {
      const container = document.getElementById('worker-folks-container');
      // Its own flag: `dataset.wfHelp` would be `data-wf-help`, the "?" buttons' own attribute, so closest() below
      // matched the page itself and every click on it opened the frozen-slot popup (user report, build .57).
      if (container === null || container.dataset.wfHelpWired === '1') return;
      container.dataset.wfHelpWired = '1';
      // Each "?" is named after its topic, as Voyage's (scan A-29, C-33, build .112).
      container.querySelectorAll('[data-wf-help]').forEach((b) => b.setAttribute('aria-label', getLangString(`MOD_WF_HELP_LABEL_${b.dataset.wfHelp}`)));
      container.addEventListener('click', (e) => {
        const button = e.target instanceof Element ? e.target.closest('[data-wf-help]') : null;
        if (button === null) return;
        const topic = button.dataset.wfHelp;
        if (topic !== 'reserve' && topic !== 'frozen') return;
        const capacity = this.payroll?.capacityHours?.() ?? 0;
        // Help popup layout: a grey band per idea, a heading, one sentence a line.
        // Every band with its heading (scan A-28, C-23, build .112).
        const sections = topic === 'reserve'
          ? [
            { head: getLangString('MOD_WF_RESERVE_HELP_ORDER_HEAD'), body: [getLangString('MOD_WF_RESERVE_HELP_ORDER'), getLangString('MOD_WF_RESERVE_HELP_STRIKE')] },
            ...(capacity > 0 && capacity !== Infinity ? [{
              head: getLangString('MOD_WF_RESERVE_HELP_CAP_HEAD'),
              // "30 days", as the milestone and the Tips table say it, never "720 h" (build .136).
              body: [templateLangString('MOD_WF_RESERVE_HELP_CAP', { capacity: this.payroll.capacityText() }), getLangString('MOD_WF_RESERVE_HELP_COVERS'), getLangString('MOD_WF_RESERVE_HELP_GROWS')],
            }] : []),
          ]
          : [{ head: getLangString('MOD_WF_SLOT_FROZEN_HEAD'), body: (this.health?.freezeReason() ?? '').split(/(?<=[.!?])\s+|(?<=[。！？])(?![”」』）])/) }]; // one sentence a line
        const html = sections.map((sec) => `<div class="wf-band">${sec.head ? `<div class="wf-help-head">${sec.head}</div>` : ''}`
          + `${sec.body.filter(Boolean).map((l) => `<p class="wf-help-p">${l}</p>`).join('')}</div>`).join('');
        // Centred, as every popup (the user, 20 Oct 2026, of the frozen slot's: "this should be at least centered").
        SwalLocale.fire({
          didRender: popupDidRender,
          title: getLangString(topic === 'reserve' ? 'MOD_WF_RESERVE_TITLE' : 'MOD_WF_SLOT_FROZEN_TITLE'),
          width: '38rem', // a little wider than the game's 32em default
          html: `<div class="text-center wf-help-body">${html}</div>`,
          confirmButtonText: getLangString('MOD_WF_BUTTON_GOT_IT'),
          customClass: swalClass(),
        });
      });
    }

    renderReserve() {
      const payroll = this.payroll;
      if (payroll === undefined) return;
      const capacityHours = payroll.capacityHours();
      // Owed wages per currency (a Folk in debt, not on strike: a strike is settled on its card), for the band's amber
      // line (scan A-13, build .112: strikes were counted in, against this comment).
      const owed = new Map();
      this.crew.all.forEach((f) => {
        if (!this.owing(f) || this.struck(f)) return;
        const id = f.debtCurrency ?? 'melvorD:GP';
        owed.set(id, (owed.get(id) ?? 0) + f.debt);
      });
      renderReservePanel({
        off: !payroll.enabled,
        locked: capacityHours === 0,
        noCrew: this.crew.size === 0,
        tip: (el, content) => tips?.set(el, content),
        short: numbers.shortNumber,
        owed: [...owed].map(([id, amount]) => ({ amount, name: this.game.currencies.getObjectByID(id)?.name ?? id })),
        currencies: ['melvorD:GP', 'melvorItA:AbyssalPieces']
          .map((id) => ({ id, currency: this.game.currencies.getObjectByID(id) }))
          .filter(({ id, currency }) => currency !== undefined && (id === 'melvorD:GP' || this.crew.reserveOf(id) > 0 || (payroll.crewPerHour()[id] ?? 0) > 0))
          .map(({ id, currency }) => ({
            id,
            name: currency.name,
            media: currency.media,
            amount: this.crew.reserveOf(id),
            perHour: Math.round(payroll.crewPerHour()[id] ?? 0),
            hours: payroll.hoursCovered(id),
            low: payroll.reserveLow?.(id) ?? false,
            capacity: payroll.capacityOf(id),
            room: payroll.roomFor(id),
            bank: currency.amount,
          })),
        // A deposit says what happened (build .55): refused, cut to the room, or done.
        onDeposit: (id, amount) => {
          const plan = payroll.planDeposit(id, amount);
          const cur = this.game.currencies.getObjectByID(id);
          const name = cur?.name ?? id;
          const n = (v) => numbers.shortNumber(Math.floor(v));
          const error = (key, args) => { this.game.notifications.createErrorNotification('worker_folks:reserve', templateLangString(key, { currency: name, ...args })); return false; };
          if (plan.outcome === 'empty') return error('MOD_WF_RESERVE_NO_AMOUNT', {});
          if (plan.outcome === 'full') return error(payroll.capacityOf(id) === 0 ? 'MOD_WF_RESERVE_UNUSED' : 'MOD_WF_RESERVE_FULL', { capacity: n(payroll.capacityOf(id)) });
          if (plan.outcome === 'nothing') return error('MOD_WF_RESERVE_NOTHING', {});
          if (!payroll.deposit(id, plan.deposit)) return false;
          // More than the room or the bank: what fits goes in, and the toast says so (scan A-25, build .112).
          const doneKey = { cut: 'MOD_WF_RESERVE_CUT', bank: 'MOD_WF_RESERVE_BANK' }[plan.outcome] ?? 'MOD_WF_RESERVE_DONE';
          this.game.notifications.createSuccessNotification('worker_folks:reserve',
            templateLangString(doneKey, { amount: n(plan.deposit), currency: name }),
            this.getMediaURL('assets/payroll_reserve.webp'));
          return true;
        },
      });
    }

    renderFolks() {
      const marks = this.cardMarks;
      if (!this.renderQueue.folks && marks.size === 0 && !this.cardsStale && this.sweepLeft.length === 0) return;
      // The cards show on this page alone. On any other the flag waits, and opening the page draws them once.
      if (game.openPage?.id !== 'worker_folks:Hiring') return;
      if (this.cardInput === undefined) {
        this.cardInput = -Infinity;
        for (const type of ['pointerup', 'keyup', 'change']) {
          document.addEventListener(type, () => { this.cardInput = performance.now(); }, { capture: true, passive: true });
        }
      }
      // Work redraws at most once a second, and only the cards it touched; what the player just did shows at once.
      const now = performance.now();
      let draw = cardDraw.planCardDraw({
        all: this.renderQueue.folks,
        marked: marks.size,
        stale: this.cardsStale,
        now,
        lastInput: this.cardInput,
        nextDraw: this.nextCardDraw ?? 0,
        nextSweep: this.nextCardSweep ?? 0,
      });
      if (draw === 'sweep') {
        // A frozen slot's countdown is drawn with the whole grid; without one the catch-up goes a few cards at a time.
        if ((this.health?.frozenSlotsView()?.length ?? 0) > 0) draw = 'all';
        else {
          this.sweepLeft = this.crew.all.map((folk) => folk.id);
          this.cardsStale = false;
          this.nextCardSweep = now + cardDraw.CARD_SWEEP_MS;
          this.nextSweepSlice = 0;
          dashboard?.markDirty();
          draw = marks.size > 0 ? 'some' : 'none';
        }
      }
      const sliceDue = draw !== 'all' && this.sweepLeft.length > 0 && now >= (this.nextSweepSlice ?? 0);
      if (draw === 'none' && !sliceDue) return;
      if (draw !== 'none') this.nextCardDraw = now + cardDraw.CARD_WORK_MS;
      if (draw === 'all') {
        this.wireHelp();
        // The game's language changed: the blocks' titles, buttons and tooltips are written once, so they are built again.
        if (this.rebuildBlocks === true) {
          this.rebuildBlocks = false;
          layout?.unwire();
          [dashboard, this.flow, this.workOrders, this.commissions, this.elders].forEach((part) => part?.unwire?.());
        }
        dashboard?.wire(); // before the layout: it finds the Overview block by id
        this.flow?.wire(); // the Production block
        this.workOrders?.wire(); // the Work Orders block, likewise
        this.commissions?.wire(); // and the Township Commissions block
        this.elders?.wire(); // and the Guild Elders block (hidden until the first Elder)
        layout?.wire({ rerender: () => { this.renderQueue.folks = true; } });
        this.renderReserve();
        layout?.refresh();
      }
      if (draw !== 'none') dashboard?.markDirty();
      const view = {
        tip: (el, content) => tips?.set(el, content),
        dream: daydream === undefined ? undefined : (el, folk) => daydream.fill(el, folk),
        dreamSpare: daydream?.minSpare,
        roleName: (tier) => this.roleName(tier),
        portrait: (tier) => this.portrait(tier),
        folkPortrait: (folk) => this.portraitOf(folk),
        lookLabel: (folk) => templateLangString('MOD_WF_LOOK_LABEL', { name: folk.name }),
        lookTip: () => getLangString('MOD_WF_LOOK_TIP'),
        onLook: (folk) => this.looks?.openEdit(folk),
        slotText: (folk) => templateLangString('MOD_WF_CARD_SLOT', { slot: `${folk.slot + 1}` }),
        helpLabel: (topic) => getLangString(`MOD_WF_HELP_LABEL_${topic}`),
        emptyText: () => getLangString(this.hasLicence('Newbie') ? 'MOD_WF_NO_WORKERS_DESC_LICENSED' : 'MOD_WF_NO_WORKERS_DESC'),
        onOpenShop: () => this.openShop(),
        status: (folk) => this.statusOf(folk),
        statusIcon: (status) => this.getMediaURL(`assets/status_${status}.webp`),
        statusText: (status) => getLangString(`MOD_WF_STATUS_${status}`),
        assignmentText: (folk) => this.assignmentText(folk),
        // The assignment line says it on its own; the line under it says how (build .61, user layout).
        unassignedText: () => getLangString('MOD_WF_CARD_SKILL_NONE'),
        skillMedia: (folk) => this.workOf(folk)?.media,
        // A job Folk's card keeps its shape with the job's own content (the user, 10 Nov 2026: "hide them but smart"):
        // the blue pill says how often it looks, the effects line what it does; the skill switches are hidden.
        rateText: (folk) => {
          const job = this.jobs?.of(folk);
          if (job !== undefined) return this.jobText(job, 'badge', folk);
          return templateLangString('MOD_WF_CARD_RATE', { rate: `${this.rateOf(folk)}` });
        },
        effects: (folk) => {
          const job = this.jobs?.of(folk);
          return job !== undefined ? this.jobEffects(job, folk) : this.tierEffects(folk.tier);
        },
        isWorking: (folk) => this.isWorking(folk),
        detailText: (folk) => {
          const job = this.jobs?.of(folk);
          if (job !== undefined) {
            if (this.struck(folk)) return templateLangString('MOD_WF_CARD_STOPPED_STRIKE', { skill: job.name });
            if (!this.jobs.isRunning(folk)) {
              if (!this.jobs.unlocked(job)) return this.jobs.refusal(folk, job.id);
              const held = this.jobs.heldText(folk);
              if (held !== '') return held;
              return getLangString(folk.travel !== 'idle' && job.def.travels !== true ? 'MOD_WF_CARD_JOB_AWAY' : 'MOD_WF_CARD_JOB_NO_SLOT');
            }
            const wait = this.jobs.waitText(folk);
            if (wait !== '') return wait;
            return this.jobs.workingText(folk) || getLangString('MOD_WF_CARD_JOB_WORKING');
          }
          const skill = this.skillOf(folk);
          if (skill === undefined) {
            // Away on its own it takes no work, so nothing asks for any; the line under this one says where it is.
            if (folk.travel === 'walking') return this.whereText(folk) === '' ? this.awayText(folk) : '';
            return getLangString('MOD_WF_CARD_SKILL_NONE_HINT');
          }
          if (!this.delegated.has(skill)) {
            // Not "ready" while striking (build .81); the strike band says the rest. A cooling-down Folk never gets
            // here: the card prints the cooldown line (with its time left) in place of this text (build .136).
            if (this.struck(folk)) return templateLangString('MOD_WF_CARD_STOPPED_STRIKE', { skill: this.skillName(skill) });
            // Nor while its bank and room are full or its own stock is out: the alert band says why and holds the fix.
            if (this.room?.isFull(folk) || this.room?.isDry(folk)) return templateLangString('MOD_WF_CARD_STOPPED', { skill: this.skillName(skill) });
            // Not qualified yet, or refused where it stands (Voyage): the reason, not "ready".
            const why = this.refusalLine(folk, skill).text;
            if (why !== '') return why;
            // Its goods are all in stock, or it waits for inputs: it starts by itself.
            const waits = this.keep?.waitText(folk) ?? '';
            if (waits !== '') return waits;
            return templateLangString('MOD_WF_CARD_READY', { skill: this.skillName(skill) });
          }
          const change = this.keepView?.changeText(folk) ?? '';
          if (change !== '') return change;
          const action = this.currentActionName(skill);
          return action === null ? getLangString('MOD_WF_CARD_WORKING') : templateLangString('MOD_WF_CARD_WORKING_ON', { action });
        },
        /** The whole refusal when the detail line shows it short ('' otherwise): the line's tooltip. */
        detailTip: (folk) => {
          if (folk.job !== null) return '';
          const skill = this.skillOf(folk);
          if (skill === undefined || this.delegated.has(skill) || this.struck(folk) || this.room?.isFull(folk) || this.room?.isDry(folk)) return '';
          return this.refusalLine(folk, skill).tip;
        },
        /** True when the detail line is a refusal (amber): the Folk may not start its skill. */
        workRefused: (folk) => {
          if (folk.job !== null) return this.jobs?.isRunning(folk) === true ? this.jobs.waitText(folk) !== '' : !this.struck(folk);
          const skill = this.skillOf(folk);
          return skill !== undefined && !this.delegated.has(skill) && !this.struck(folk) && this.refusalLine(folk, skill).text !== '';
        },
        onStop: (folk) => this.stopFolk(folk),
        waits: (folk) => this.cardWaits(folk),
        stopText: () => getLangString('MOD_WF_BUTTON_STOP'),
        // In the currency the Folk's skill pays right now (AP on an Abyssal action), like the Worker popup (build .55).
        wageText: (folk) => this.wageLine(folk, this.workOf(folk))?.text ?? '',
        /** The card's Job picker (src/jobs.mjs): hidden until a job opens; the jobs with why one can't be taken. */
        job: (folk) => this.jobView(folk),
        onPickJob: (folk, jobId) => { this.jobs?.set(folk, jobId); },
        /** The Supplies picker (src/supply.mjs): from Hiring 60, on a Folk with no job. */
        supply: (folk) => this.supply?.view(folk),
        onPickSupply: (folk, receiverId) => { this.supply?.set(folk, receiverId); },
        supplied: (folk) => this.supply?.suppliedView(folk),
        strikeInfo: (folk) => {
          const payroll = this.payroll;
          if (payroll === undefined) return null;
          if (!this.struck(folk)) {
            const d = this.debtText(folk);
            if (d === null) return null;
            // Idle, the grace doesn't run: the debt waits for its next action (scan A-24, build .112).
            const working = this.isWorking(folk);
            // The amount on one line, what happens next on its own line under it (the user, build .112).
            return {
              debtOnly: true,
              // Short on the card, the exact figure in its tooltip (the UI review, 7 Dec 2026).
              owedText: templateLangString('MOD_WF_DEBT_OWED', { amount: d.short }),
              owedTip: d.short === d.amount ? '' : d.amount,
              noteText: !working ? getLangString('MOD_WF_DEBT_NOTE_IDLE')
                : d.loyal ? getLangString('MOD_WF_DEBT_NOTE_LOYAL') : templateLangString('MOD_WF_DEBT_NOTE_WORKING', { minutes: d.minutes }),
            };
          }
          const fmtWith = (show) => (parts) => Object.entries(parts).map(([id, amount]) => templateLangString('MOD_WF_AMOUNT', { amount: show(amount), currency: this.game.currencies.getObjectByID(id)?.name ?? id })).join(' + ');
          const fmt = fmtWith(numberWithCommas);
          const fmtShort = fmtWith((amount) => numbers.shortNumber(amount));
          const plain = payroll.settlementOf(folk);
          const apology = payroll.settlementOf(folk, { apology: true });
          // What is missing, per currency, for a settlement the bank can't cover.
          const shortOf = (parts) => fmt(Object.fromEntries(Object.entries(parts)
            .map(([id, amount]) => [id, Math.ceil(amount - (this.game.currencies.getObjectByID(id)?.amount ?? 0))])
            .filter(([, missing]) => missing > 0)));
          // Another mod's refusal (Voyage) comes first: it greys both buttons and is the line under them.
          const blocked = this.refusal('staff', { action: 'settle', folk });
          const canSettle = blocked === '' && payroll.canSettle(folk);
          const apologyOpen = this.levels === undefined || this.levels.apologyUnlocked();
          const canApologise = blocked === '' && payroll.canSettle(folk, { apology: true });
          // What is missing goes in each button's tooltip (the user, build .155); only a refusal stays as the line.
          // Strike demands (an option): what is still missing comes first in both tooltips, then the GP short.
          const demandWhy = payroll.demandsPending(folk) ? templateLangString('MOD_WF_SETTLE_DEMANDS', { list: this.demands.missingText(folk) }) : '';
          const need = (key, parts) => (shortOf(parts) === '' ? '' : templateLangString(key, { amount: shortOf(parts) }));
          // A refusal is the tooltip too: a greyed button with an empty tooltip said nothing (an in-game test, 10 Nov 2026).
          const settleWhy = blocked !== '' ? [blocked] : !canSettle ? [demandWhy, need('MOD_WF_SETTLE_NEED', plain.parts)].filter((l) => l !== '') : [];
          const apologyWhy = blocked !== '' ? (apologyOpen ? [blocked] : []) : apologyOpen && !canApologise ? [demandWhy, need('MOD_WF_APOLOGY_NEED', apology.parts)].filter((l) => l !== '') : [];
          return {
            reason: blocked,
            settleWhy,
            apologyWhy,
            // Short on the card, the exact figures first in the line's tooltip (the UI review, 7 Dec 2026).
            owedText: templateLangString('MOD_WF_STRIKE_OWED', { amount: fmtShort({ [plain.debtCurrency]: plain.debt }) }),
            owedTip: plain.debt >= 10000 ? fmt({ [plain.debtCurrency]: plain.debt }) : '',
            // its own line (the user, build .108): a long amount never wraps the severance; none when it is free
            severanceText: plain.severance > 0 ? templateLangString('MOD_WF_STRIKE_SEVERANCE', { severance: numbers.shortNumber(plain.severance) }) : '',
            severanceTip: plain.severance >= 10000 ? templateLangString('MOD_WF_STRIKE_SEVERANCE', { severance: numberWithCommas(plain.severance) }) : '',
            // What it wants besides the GP, one line each with how far it is (none with the option off).
            demandsHead: getLangString('MOD_WF_DEMANDS_HEAD'),
            demandLines: payroll.demandsOn ? this.demands.lines(folk) : [],
            // Settle and Apologise side by side (build .153): the word, the price on the line under it.
            settleLabel: getLangString('MOD_WF_BUTTON_SETTLE'),
            // Short on the half-width buttons; the exact price is the first line of each tooltip.
            settleAmount: fmtShort(plain.parts),
            settleTip: [fmt(plain.parts), ...settleWhy],
            apologyLabel: getLangString('MOD_WF_BUTTON_APOLOGY'),
            apologyAmount: this.levels !== undefined && !this.levels.apologyUnlocked()
              ? templateLangString('MOD_WF_NAME_PAREN', { name: fmtShort(apology.parts), detail: this.levels.lockText(this.levels.apologyLevel) })
              : fmtShort(apology.parts),
            // What it buys sits in its tooltip, not on the button (the user, build .155), above what is missing.
            apologyTip: [fmt(apology.parts), getLangString('MOD_WF_APOLOGY_NO_COOLDOWN'), ...apologyWhy],
            canSettle,
            canApologise,
            onSettle: () => { if (!this.refused('staff', { action: 'settle', folk })) payroll.settle(folk); },
            onApologise: () => { if (!this.refused('staff', { action: 'settle', folk })) payroll.settle(folk, { apology: true }); },
          };
        },
        masterySlot: (folk) => this.slotOf(folk),
        masteryProgress: (folk) => this.masteryProgressOf(folk),
        shortNumber: (value) => numbers.shortNumber(value),
        skill: this,
        isExpanded: (folk) => this.expanded.has(folk.id),
        onToggleExpand: (folk) => {
          if (!this.expanded.delete(folk.id)) this.expanded.add(folk.id);
          this.renderQueue.folks = true;
        },
        detailsText: () => getLangString('MOD_WF_BUTTON_DETAILS'),
        promoteText: () => (this.levels !== undefined && !this.levels.promotionsUnlocked()
          ? templateLangString('MOD_WF_NAME_PAREN', { name: getLangString('MOD_WF_BUTTON_PROMOTE'), detail: this.levels.lockText(this.levels.promotionLevel) })
          : getLangString('MOD_WF_BUTTON_PROMOTE')),
        fireText: () => getLangString('MOD_WF_BUTTON_FIRE'),
        canPromote: (folk) => promotion.NEXT_TIER[folk.tier] !== null,
        promoteReady: (folk) => this.promotionPlanFor(folk).ok,
        onPromote: (folk) => this.promote(folk),
        /**
         * Retire on a Foreman at mastery 99 (Guild Elders, round 7), in the Promote row a Foreman never uses: null when
         * it doesn't show, else { text, ready, icon } (icon: the hard hat hung on its peg).
         */
        retire: (folk) => (this.elders?.shown(folk) === true
          ? { text: getLangString('MOD_WF_BUTTON_RETIRE'), ready: this.elders.check(folk).ok, icon: this.getMediaURL('assets/elder_retire.webp') }
          : null),
        onRetire: (folk) => this.elders?.open(folk),
        onFire: (folk) => this.fire(folk),
        /** What another mod refuses on this card ('' each when nothing): Promote (and Retire in its row), Fire, Gear. */
        refusals: (folk) => ({
          promote: this.refusal('staff', { action: promotion.NEXT_TIER[folk.tier] === null ? 'retire' : 'promote', folk }),
          fire: this.refusal('staff', { action: 'fire', folk }),
          gear: this.refusal('gear', { folk }),
        }),
        perkLines: (folk) => this.perkLines(folk),
        overtime: (folk) => {
          if (folk.job !== null) return { unlocked: false, on: false, text: '', sub: '' };
          const p = this.perksOf(folk);
          // The switch exists only once mastery 30 unlocks it; the perk list says the rest.
          return { unlocked: p.overtimeUnlocked, on: p.overtimeActive, text: getLangString('MOD_WF_SWITCH_OVERTIME'), sub: getLangString('MOD_WF_SWITCH_OVERTIME_SUB') };
        },
        onToggleOvertime: (folk) => this.setOvertime(folk, !folk.overtime),
        ownStock: (folk) => (folk.job !== null ? undefined : this.room?.ownStockView(folk)),
        onToggleOwnStock: (folk) => this.room?.setOwnStock(folk, !folk.ownStock),
        autoRestock: (folk) => (folk.job !== null ? undefined : this.room?.autoRestockView(folk)),
        onToggleAutoRestock: (folk) => this.room?.toggleAutoRestock(folk),
        onPickRestockAt: (folk, hours) => this.room?.setRestockAt(folk, hours),
        onRestock: (folk, actions) => this.room?.restock(folk, actions ?? Infinity),
        restockView: (folk) => this.room?.restockView(folk),
        /** A language string for the card's own labels (the Restock panel). */
        text: (key, vars) => (vars === undefined ? getLangString(key) : templateLangString(key, vars)),
        perksTitle: () => getLangString('MOD_WF_PERKS_TITLE'),
        /** The card's Gear button: "Gear 3/9", worn items in the tooltip, amber when something ran out (build .54). */
        gear: (folk) => {
          const s = this.loadout?.summary(folk);
          if (s === undefined) return { text: getLangString('MOD_WF_BUTTON_GEAR'), tip: [], out: false };
          // One line per worn item, its icon before its name (src/tips.mjs, build .91); a run-out line names each item
          // with its icon too.
          const line = (t) => {
            const base = t.qty > 0 ? templateLangString('MOD_WF_NAME_QTY', { name: t.name, qty: numberWithCommas(t.qty) }) : t.name;
            const text = t.charges === undefined ? base : templateLangString('MOD_WF_NAME_PAREN', { name: base, detail: t.charges === 1 ? getLangString('MOD_WF_GEAR_TIP_CHARGES_ONE') : templateLangString('MOD_WF_GEAR_TIP_CHARGES', { count: numberWithCommas(t.charges) }) });
            return { media: t.media, text };
          };
          const tip = s.filled === 0 ? [getLangString('MOD_WF_GEAR_TIP_EMPTY')] : s.worn.map(line);
          if (s.out.length > 0) {
            const [before, after = ''] = templateLangString('MOD_WF_GEAR_TIP_OUT', { items: '\u0000' }).split('\u0000');
            const parts = [{ text: before }];
            s.out.forEach((t, i) => { if (i > 0) parts.push({ text: getLangString('MOD_WF_LIST_SEP') }); parts.push({ media: t.media, text: t.name }); });
            parts.push({ text: after });
            tip.push({ parts });
          }
          // Amber with its reason on the button (build .136), as the Worker tile says it.
          const count = templateLangString('MOD_WF_BUTTON_GEAR_COUNT', { filled: `${s.filled}`, open: `${s.open}` });
          return { text: s.out.length > 0 ? `${count}${getLangString('MOD_WF_DOT_SEP')}${templateLangString('MOD_WF_TILE_GEAR_OUT', { count: `${s.out.length}` })}` : count, tip, out: s.out.length > 0 };
        },
        onGear: (folk) => { if (!this.refused('gear', { folk })) this.loadout?.openLoadout(folk); },
        renameLabel: (folk) => templateLangString('MOD_WF_RENAME_LABEL', { name: folk.name }),
        onRename: (folk) => this.openRename(folk),
        traits: (folk) => this.traits?.cardView(folk),
        local: (folk) => this.commissions?.localView(folk) ?? null,
        onTraits: (folk) => this.traits?.openTraits(folk),
        // The chip greys like Promote when another mod (Voyage) refuses staff actions for this Folk; the line under the
        // card's buttons says why.
        path: (folk) => {
          const view = this.paths?.cardView(folk) ?? null;
          return view === null ? null : { ...view, refused: this.refusal('staff', { action: 'path', folk }) };
        },
        onPath: (folk) => this.paths?.openPick(folk),
        hp: (folk) => this.health?.hpView(folk),
        room: (folk) => this.room?.cardView(folk),
        moment: (folk) => this.moments?.cardView(folk) ?? null,
        commission: (folk) => this.commissions?.cardView(folk),
        queue: (folk) => this.queue?.cardView(folk) ?? null,
        keep: (folk) => this.keepView?.cardRow(folk),
        keepTiles: (folk) => this.keepView?.cardTiles(folk) ?? null,
        onKeep: (folk) => this.keepView?.open(folk),
        frozenSlots: () => this.health?.frozenSlotsView() ?? [],
        tipItems: (root) => this.room?.tipTiles(root),
        frozenTitle: () => getLangString('MOD_WF_SLOT_FROZEN_TITLE'),
        frozenReason: () => this.health?.freezeReason() ?? '',
        whereText: (folk) => this.whereText(folk),
        cooldownText: (folk) => (folk.unionHold === true && folk.cooldownTicks > 0 ? getLangString('MOD_WF_CARD_UNION_HOLD')
          : folk.cooldownTicks > 0 ? templateLangString('MOD_WF_CARD_COOLDOWN', { time: this.cooldownLeft(folk) }) : ''),
      };
      if (draw !== 'all') {
        const ids = draw === 'some' ? [...marks] : [];
        const drawn = new Set(ids);
        if (sliceDue) {
          const next = cardDraw.nextSweepSlice(this.sweepLeft, drawn);
          ids.push(...next.slice);
          this.sweepLeft = next.left;
          this.nextSweepSlice = now + cardDraw.CARD_SWEEP_GAP_MS;
        } else if (drawn.size > 0) this.sweepLeft = this.sweepLeft.filter((id) => !drawn.has(id));
        if (draw === 'some') marks.clear();
        const folks = ids.map((id) => this.crew.byId(id)).filter((folk) => folk !== undefined);
        if (!refreshFolkCards(folks, view)) this.renderQueue.folks = true;
        return;
      }
      const done = renderFolkCards(layout?.orderFolks(this.crew.all) ?? this.crew.all, view);
      layout?.dressCards();
      if (!done) return;
      this.renderQueue.folks = false;
      marks.clear();
      this.cardsStale = false;
      this.sweepLeft = [];
      this.nextCardSweep = now + cardDraw.CARD_SWEEP_MS;
    }

    render() {
      this.renderPageOpen();
      super.render();
      this.renderFolks();
      dashboard?.render();
      this.flow?.render();
      this.workOrders?.render();
      this.commissions?.render();
      this.elders?.render();
    }

    /**
     * The page-open work. changePage only calls page.action.onPageChange(), and a page with only `skills` has no
     * action, so an onPageChange here never ran: it runs from the render loop instead (scan C-02, build .112).
     */
    renderPageOpen() {
      const open = game.openPage?.id === 'worker_folks:Hiring';
      // Cards show live skill state: refresh whenever this page opens.
      if (open && !this.pageWasOpen) { this.renderQueue.folks = true; this.nextCardDraw = 0; }
      this.pageWasOpen = open;
      if (!open) return;
      // The game shows "Game Guide" under every skill page's title, but Hiring has no guide page, so the link did
      // nothing. changePage shows it again on the next skill page.
      const link = document.getElementById('game-guide-header-link');
      if (link !== null && !link.classList.contains('d-none')) link.classList.add('d-none');
    }

    // Hiring is never an active action itself: no activeTick/passiveTick here,
    // so Game.registerSkill does not put it into game.activeActions. The skill minibar
    // (settings, pet, mastery, milestones, relics, quick-equip of Hiring gear) is the engine's.

    get delegableCount() {
      return this.delegableSkills.length;
    }

    /** Shared cap: total Folks can never exceed the delegable-skill count. */
    get folkCap() {
      return this.delegableCount;
    }

    purchase(localId) {
      return this.game.shop.purchases.getObjectByID(`${this.namespace}:${localId}`);
    }

    purchaseCount(localId) {
      const purchase = this.purchase(localId);
      return purchase === undefined ? 0 : this.game.shop.getPurchaseCount(purchase);
    }

    hasLicence(tier) {
      return this.purchaseCount(LICENCE_PURCHASE[tier]) > 0;
    }

    /** Highest tier licence owned, or null. */
    get highestLicence() {
      const tiers = Object.keys(LICENCE_PURCHASE);
      for (let i = tiers.length - 1; i >= 0; i -= 1) if (this.hasLicence(tiers[i])) return tiers[i];
      return null;
    }

    /** Shift Slots outside the licence cap: the dev console only (`workerFolksDev`). */
    get extraShiftSlots() {
      return this.devExtraShiftSlots;
    }

    /**
     * The card's Job picker, or undefined while no job is open (and the Folk has none): the current job, then None and
     * each job with why this Folk can't take it ('' = it can); the tooltip says what a job is and what this one does.
     */
    jobView(folk) {
      const jobs = this.jobs;
      if (jobs === undefined || jobs.all.length === 0) return undefined;
      const current = jobs.of(folk);
      if (current === undefined && !jobs.all.some((k) => jobs.unlocked(k))) return undefined;
      const none = getLangString('MOD_WF_CARD_JOB_NONE');
      let about = [];
      try { about = current?.def.describe?.(folk) ?? []; } catch { about = []; }
      return {
        label: getLangString('MOD_WF_CARD_JOB'),
        pickLabel: getLangString('MOD_WF_CARD_JOB_PICK'),
        current: current?.id ?? null,
        currentText: current?.name ?? none,
        options: [{ id: null, text: none, why: '' }, ...jobs.all.map((k) => ({ id: k.id, text: k.name, media: k.media, why: k.id === folk.job ? '' : jobs.refusal(folk, k.id) }))],
        tip: [getLangString('MOD_WF_CARD_JOB_TIP'), ...about.map((text) => ({ text, cls: 'font-w600' }))],
      };
    }

    /** Shift Slots in use: the skills Folks run, and the jobs that run (src/jobs.mjs). */
    get slotsUsed() {
      return this.delegated.size + (this.jobs?.runningCount ?? 0);
    }

    /** What the Folk works at: its skill, or its job (named and drawn like a skill), or undefined. */
    workOf(folk) {
      return this.skillOf(folk) ?? this.jobs?.of(folk);
    }

    /** Working right now: its skill runs, or its job holds a Shift Slot. */
    isWorking(folk) {
      if (folk.job !== null) return this.jobs?.isRunning(folk) === true;
      const skill = this.skillOf(folk);
      return skill !== undefined && this.delegated.has(skill);
    }

    /** Folks allowed to work at once: 1 from the Trainee licence + bought Shift Slots + free level slots, within the licence cap, plus extras. */
    get shiftSlots() {
      return this.shiftSlotsWith(this.freeShiftSlots());
    }

    /** The Shift Slots with `free` free ones. */
    shiftSlotsWith(free) {
      const owned = (this.hasLicence('Newbie') ? 1 : 0) + this.purchaseCount(SHIFT_SLOT_PURCHASE);
      const cap = pricing.shiftSlotCap(this.highestLicence, this.folkCap);
      return Math.min(owned + free, Math.max(cap, owned)) + this.extraShiftSlots;
    }

    /** The Folks at work past `slots` Shift Slots: the last to start a skill first, a Folk on a job only after them. */
    overSlots(slots = this.shiftSlots) {
      const over = this.slotsUsed - slots;
      if (over <= 0) return [];
      const onSkills = [...this.delegated].reverse().map((skill) => this.crew.bySkill(skill.id)).filter((f) => f !== undefined);
      return [...onSkills, ...(this.jobs?.runningFolks() ?? []).reverse()].slice(0, over);
    }

    /** Stops the Folks past the Shift Slots there are now; their cards then say a slot is missing. */
    stopOverSlots() {
      const folks = this.overSlots();
      folks.forEach((f) => { if (f.job !== null) this.jobs.stop(f); else this.forceStop(this.skillOf(f)); });
      return folks;
    }

    /** Free Shift Slots: from Hiring levels and the guild tree, still within the licence cap. */
    freeShiftSlots() {
      return (this.levels?.freeShiftSlots() ?? 0) + Math.max(0, Math.floor(this.playerModifier('folkFreeShiftSlots')));
    }

    /**
     * A `worker_folks:*` modifier from the player's own table. Read there, not through
     * `game.modifiers`, because while a Folk acts that getter returns the Folk's table, which
     * leaves out what the player wears (Overseer's Outfit, Hiring Skillcape).
     */
    playerModifier(localId) {
      const table = this.game.combat?.player?.modifiers;
      if (table === undefined || typeof table.getValue !== 'function') return 0;
      return table.getValue(`worker_folks:${localId}`, ModifierQuery.EMPTY);
    }

    /** Pool bonuses, pet, worn gear and relics, as one perk object (see mastery-perks.bonusPerks); the Master Relic's free overtime included. */
    bonusPerks() {
      return perks.bonusPerks({
        wageDiscountPercent: this.playerModifier('folkWageDiscount'),
        graceMinutes: this.playerModifier('folkStrikeGrace'),
        cooldownPercent: this.playerModifier('folkCooldown'),
        autoSettle: this.playerModifier('folkAutoSettle') > 0,
        freeOvertime: this.playerModifier('folkFreeOvertime') > 0,
      });
    }

    /** Hiring is the player's skill: its XP modifiers come from the player's own table even while a Folk is acting. */
    getXPModifier(action) {
      const table = this.game.combat.player.modifiers;
      return table.getValue('melvorD:skillXP', this.getActionModifierQuery(action)) + table.getValue('melvorD:nonCombatSkillXP', ModifierQuery.EMPTY);
    }

    getMasteryXPModifier(action) {
      const table = this.game.combat.player.modifiers;
      let modifier = table.getValue('melvorD:masteryXP', this.getActionModifierQuery(action));
      this.game.astrology.masteryXPConstellations.forEach((constellation) => {
        const value = table.getValue(constellation.masteryXPModifier.id, this.modQuery);
        if (value > 0) modifier += value * constellation.maxValueModifiers;
      });
      return modifier;
    }

    isDelegated(skill) {
      return this.delegated.has(skill);
    }

    /** Removes a skill from the delegated set and tells the other slices. */
    release(skill) {
      if (!this.delegated.delete(skill)) return;
      this.renderQueue.folks = true;
      log(`released: ${skill.id}`);
      this.events.emit('folkReleased', { skill, folk: this.crew.bySkill(skill.id), offline: !this.game._isInOnlineLoop });
    }

    /**
     * A delegated skill's action timer just fired: mastery, tokens, then the wage/offline listeners. `worker`: who held
     * the skill when it fired. Its last batch may have taken it off the skill since (out of materials with You picked):
     * the work was its own all the same. One that died in the action has left.
     */
    delegatedActionDone(skill, intervalMs = 0, worker = this.crew.bySkill(skill.id)) {
      const folk = worker !== undefined && this.crew.byId(worker.id) === worker ? worker : undefined;
      const outcome = this.lastOutcome ?? 'ok';
      this.lastOutcome = undefined;
      // A changeover to another item: time that made nothing, paid and no more (no XP, no finds, no traits).
      if (outcome === 'change') {
        this.payroll?.chargeTime?.(folk, skill, intervalMs);
        return;
      }
      if (folk !== undefined && intervalMs > 0) this.addFolkMastery(folk, intervalMs);
      this.events.emit('folkActionDone', { skill, folk, outcome, intervalMs, offline: !this.game._isInOnlineLoop });
    }

    // ---- Folk mastery ---------------------------------------------------------

    slotOf(folk) {
      return this.sortedMasteryActions[folk.slot];
    }

    masteryLevelOf(folk) {
      const slot = this.slotOf(folk);
      return slot === undefined ? 1 : this.getMasteryLevel(slot);
    }

    masteryProgressOf(folk) {
      const slot = this.slotOf(folk);
      return slot === undefined ? { xp: 0, level: 1, percent: 0, nextLevelXP: 0 } : this.getMasteryProgress(slot);
    }

    poolPercent() {
      return this.getMasteryPoolProgress(this.game.defaultRealm);
    }

    perksOf(folk) {
      const level = this.masteryLevelOf(folk);
      const memo = this.perksMemo?.get(folk);
      if (memo !== undefined && memo.level === level && memo.overtime === folk.overtime) return memo.perks;
      // Workaholic makes Overtime cheaper, on top of the Hiring 85 milestone.
      // The guild tree's Overtime node takes a share off as well.
      const treeOvertime = 1 - Math.min(100, Math.max(0, this.playerModifier('folkOvertimeDiscount'))) / 100;
      const overtimeWageFactor = (this.levels?.overtimeWageFactor() ?? 2) * this.traitEffects(folk).overtimeWageFactor * treeOvertime;
      const result = perks.combinedPerks(level, this.bonusPerks(), { overtimeOn: folk.overtime, overtimeWageFactor });
      this.perksMemo?.set(folk, { level, overtime: folk.overtime, perks: result });
      return result;
    }

    /**
     * A Hiring mastery shows only on its Folk's card. The game looks for a mastery's displays in the whole page (over
     * 100,000 elements with the skill pages built): each Folk action paid that search once more, and a crew change once
     * per slot. The search stays inside the card list.
     */
    updateMasteryDisplays(action) {
      const list = document.getElementById(cardListId);
      if (list === null) {
        super.updateMasteryDisplays(action);
        return;
      }
      const progress = this.getMasteryProgress(action);
      list.querySelectorAll(`mastery-display[data-action-id="${action.id}"]`).forEach((display) => display.updateValues(progress));
    }

    /** What the Folk's earned traits and worn Guild Heirlooms add up to. */
    traitEffects(folk) {
      const traits = this.traits?.effectsOf(folk) ?? { interval: 0, xp: 0, preservation: 0, doubling: 0, masteryXP: 0, wageFactor: 1, overtimeWageFactor: 1, graceFactor: 1, cooldownFactor: 1, neverStrikes: false };
      return this.heirlooms?.addTo(folk, traits) ?? traits;
    }

    /**
     * What the Folk's path adds (round 6): { rate, interval, xp, masteryXP, wageFactor }, nothing below Master, without
     * a path or while it holds a job.
     */
    pathEffects(folk) {
      return paths.pathEffects(folk.path, folk.tier, { onJob: folk.job !== null && folk.job !== undefined });
    }

    /**
     * What the Guild Elder in a skill's chair gives this Folk (round 7): { interval, wageRelief, masteryXP }, for the
     * skill it works or `skillId` (the Worker picker's preview); nothing while it holds a job.
     */
    chairEffects(folk, skillId = folk.skillId) {
      const none = { interval: 0, wageRelief: 0, masteryXP: 0 };
      if ((folk.job !== null && folk.job !== undefined) || typeof skillId !== 'string') return none;
      const chair = this.crew.chairOf(skillId);
      if (chair === undefined) return none;
      // The guild tree's Council of Elders raises every chair's bonus.
      return elderModel?.scaleBonus(chair, this.playerModifier('elderBonus')) ?? chair;
    }

    // Hooks read by payroll.mjs and acting.mjs
    wageDiscount(folk, skillId = folk.skillId) {
      const p = this.perksOf(folk);
      // The Hiring 100 milestone is in percent (10), the other parts are fractions: it used to fill the cap on its own.
      // A Steady Elder's chair is relief too, inside the same cap.
      return perks.totalWageDiscount(p.wageRaise, p.wageDiscount, (this.levels?.wageDiscount() ?? 0) / 100, this.chairEffects(folk, skillId).wageRelief / 100);
    }

    /**
     * Multiplier on the tier wage: the seniority raise (40% → 100% by mastery) times the overtime factor and traits;
     * on an Abyssal-realm action (`skill`, its Folk's own by default) the guild tree's Abyssal crews keystone too.
     */
    wageFactor(folk, skill = this.skillOf(folk)) {
      const p = this.perksOf(folk);
      return p.wageFactor * p.wageRaise * this.traitEffects(folk).wageFactor * this.pathEffects(folk).wageFactor * this.abyssalWageFactor(skill);
    }

    /** The guild tree's wage rise on Abyssal-realm work (Abyssal crews): 1 elsewhere. */
    abyssalWageFactor(skill) {
      const up = this.playerModifier('folkAbyssalWage');
      return up > 0 && skill !== undefined && this.isAbyssalWork(skill) ? 1 + up / 100 : 1;
    }

    wageRaise(folk) {
      return this.perksOf(folk).wageRaise;
    }

    graceMs(folk) {
      return this.perksOf(folk).graceMs * this.traitEffects(folk).graceFactor;
    }

    /** "In debt" details for the card, the Worker box and the offline summary, or null. */
    debtText(folk) {
      const payroll = this.payroll;
      if (payroll === undefined || this.struck(folk) || !this.owing(folk)) return null;
      const currency = this.game.currencies.getObjectByID(folk.debtCurrency ?? 'melvorD:GP');
      const minutes = Math.ceil(payroll.graceLeftMs(folk) / 60000);
      // Loyal never strikes: its lines say the wages wait instead of a countdown.
      const amount = (n) => templateLangString('MOD_WF_AMOUNT', { amount: n, currency: currency?.name ?? '' }).trim();
      return { amount: amount(numberWithCommas(folk.debt)), short: amount(numbers.shortNumber(folk.debt)), minutes: `${minutes}`, loyal: this.traits?.neverStrikes(folk) === true };
    }

    cooldownFactor(folk) {
      // A Townsfolk's Local trait halves it while the town is happy (Township Commissions).
      return this.perksOf(folk).cooldownMult * this.traitEffects(folk).cooldownFactor * (this.commissions?.localCooldownFactor?.(folk) ?? 1);
    }

    severanceFree(folk) {
      return this.perksOf(folk).trusted;
    }

    autoSettle() {
      return this.bonusPerks().autoSettle;
    }

    setOvertime(folk, on) {
      if (!this.perksOf(folk).overtimeUnlocked) on = false;
      if (folk.overtime === on) return;
      folk.overtime = on;
      this.crew.touch(); // acting tables rebuild on crewChanged
    }

    addFolkMastery(folk, intervalMs) {
      const slot = this.slotOf(folk);
      if (slot === undefined) return;
      const modifierPercent = this.getMasteryXPModifier(slot) + this.traitEffects(folk).masteryXP + this.pathEffects(folk).masteryXP + this.chairEffects(folk).masteryXP
        + this.playerModifier('folkMasteryXP');
      let xp = perks.masteryXPForAction({ level: this.getMasteryLevel(slot), intervalMs, tier: folk.tier, modifierPercent });
      if (this.game.modifiers.halveMasteryXP > 0) xp /= 2;
      this.addMasteryXP(slot, xp);
      this.addMasteryPoolXP(slot.realm, this.getMasteryXPToAddToPool(xp));
      this.rollFolkMasteryToken(slot.realm);
    }

    rollFolkMasteryToken(realm) {
      const tokens = this.masteryTokens.get(realm);
      if (tokens === undefined) return;
      tokens.forEach((token) => {
        if (!token.rollInSkill || !rollPercentage(this.masteryTokenChance)) return;
        this.game.bank.addItem(token, 1 + this.game.modifiers.flatMasteryTokens, true, true, false, true, `Skill.${this.id}`);
      });
    }

    /** Firing clears the slot's mastery; the next hire in that slot starts at 1. */
    resetSlotMastery(slotIndex) {
      const slot = this.sortedMasteryActions[slotIndex];
      if (slot === undefined || !this.actionMastery.has(slot)) return;
      this.actionMastery.delete(slot);
      this.updateTotalCurrentMasteryLevel();
      this.renderQueue.actionMastery.add(slot);
      this.updateMasteryDisplays(slot);
    }

    // ---- promotion and firing ---------------------------------------------------

    diplomaItem(targetTier) {
      const id = promotion.diplomaFor(targetTier);
      return id === null ? undefined : this.game.items.getObjectByID(id);
    }

    promotionPlanFor(folk) {
      const nextTier = promotion.NEXT_TIER[folk.tier] ?? null;
      const diploma = nextTier === null ? undefined : this.diplomaItem(nextTier);
      const plan = promotion.promotionPlan({
        tier: folk.tier,
        masteryLevel: this.masteryLevelOf(folk),
        hasLicence: nextTier !== null && this.hasLicence(nextTier),
        nextHirePrice: nextTier === null ? 0 : pricing.hirePrice(nextTier, this.crew.countByTier(nextTier)),
        hasDiploma: diploma !== undefined && this.game.bank.getQty(diploma) > 0,
        gp: this.game.gp.amount,
        hiringLevel: this.level,
        promotionLevel: this.levels?.promotionLevel ?? 0,
        costRate: this.levels?.promotionCostRate() ?? promotion.PROMOTION_COST_RATE,
      });
      return { ...plan, diploma };
    }

    /** Opens the promotion modal; applies the promotion when confirmed and still valid. */
    promote(folk) {
      if (this.refused('staff', { action: 'promote', folk })) return;
      const plan = this.promotionPlanFor(folk);
      if (plan.nextTier === null) return;
      // The requirements on a grey band; the fee after the GP icon in bold amber, red when you can't pay (scan C-22, build .112). Body size throughout.
      // Each row says in its tooltip what the requirement is and where it comes from (build .367, the user).
      const row = (met, text, key) => `<div class="wf-req ${met ? 'text-success' : 'text-danger'}" data-wf-req="${key}" tabindex="0"><span class="wf-req-mark">${met ? '✓' : '✗'}</span><span class="wf-req-text">${text}</span></div>`;
      const masteryIcon = typeof cdnMedia === 'function' ? `<img class="skill-icon-xs mr-1" src="${cdnMedia('assets/media/main/mastery_header.png')}" alt="">` : '';
      const diplomaText = plan.diploma === undefined ? '?' : `<img class="skill-icon-xs mr-1" src="${plan.diploma.media}" alt="">${plan.diploma.name}`;
      const gpShort = plan.blockers.includes('gp');
      const fee = `<img class="skill-icon-xs mr-1" src="${this.game.gp.media}" alt="GP"><span class="font-w600 ${gpShort ? 'text-danger' : 'text-warning'}">${numbers.shortNumber(plan.cost)}</span>`;
      // A higher tier may need more of your level on the Folk's skill: said before the click, never a blocker.
      const qualifyAfter = this.qualification?.afterPromotion(folk, plan.nextTier) ?? '';
      // To Master: pick a path (part of the promotion, so Cancel keeps neither); to Foreman: the path's stronger step,
      // or a free pick for a Master without one. Promote stays grey until a path is picked, the ✗ row says so.
      const pathPart = this.paths?.promotionPart(folk, plan.nextTier) ?? null;
      let chosen = null;
      const pathMissing = () => pathPart !== null && pathPart.needsPick && chosen === null;
      const feeRow = `<div class="wf-req" data-wf-req="gp" tabindex="0"><span class="wf-req-mark ${gpShort ? 'text-danger' : 'text-success'}">${gpShort ? '✗' : '✓'}</span><span class="wf-req-text">${templateLangString('MOD_WF_PROMO_COST', { cost: fee, percent: `${Math.round((this.levels?.promotionCostRate() ?? promotion.PROMOTION_COST_RATE) * 100)}` })}</span></div>`;
      const html = `
        <div>
          ${pathPart === null ? '' : '<div class="mb-2" data-wf-paths></div>'}
          <div class="wf-band text-left">
          ${this.levels === undefined ? '' : row(!plan.blockers.includes('level'), templateLangString('MOD_WF_PROMO_LEVEL', { level: `${this.levels.promotionLevel}`, now: `${this.level}` }), 'level')}
          ${row(!plan.blockers.includes('licence'), templateLangString('MOD_WF_PROMO_LICENCE', { role: this.roleName(plan.nextTier) }), 'licence')}
          ${row(!plan.blockers.includes('mastery'), masteryIcon + templateLangString('MOD_WF_PROMO_MASTERY', { gate: `${plan.gate}`, level: `${this.masteryLevelOf(folk)}` }), 'mastery')}
          ${row(!plan.blockers.includes('diploma'), templateLangString('MOD_WF_PROMO_DIPLOMA', { item: diplomaText }), 'diploma')}
          ${pathPart === null ? '' : row(!pathPart.needsPick, pathPart.rowText(null), 'path')}
          ${feeRow}
          </div>
          <div class="mt-2">${getLangString(qualifyAfter === '' ? 'MOD_WF_PROMO_KEEPS' : 'MOD_WF_PROMO_KEEPS_STOPS')}</div>
          ${qualifyAfter === '' ? '' : `<div class="text-warning mt-2">${templateLangString('MOD_WF_PROMO_QUALIFY', { name: folk.name, aRole: getLangString(`MOD_WF_A_ROLE_${plan.nextTier}`), reason: qualifyAfter })}</div>`}
        </div>`;
      SwalLocale.fire({
        didRender: popupDidRender,
        // The Folk's name kept whole when it fits; the title wraps, never cut (build .109).
        title: templateLangString('MOD_WF_PROMO_TITLE', { name: titleName(folk.name), role: this.roleName(plan.nextTier) }),
        html,
        imageUrl: this.portraitOf(folk, plan.nextTier),
        imageWidth: 64,
        imageHeight: 64,
        imageAlt: folk.name,
        // Promote is an upgrade: the game's primary blue, not the green of agreeing (user, build .55).
        customClass: swalClass({ popup: 'wf-ui wf-pic', confirmButton: 'btn btn-primary m-1' }),
        showCancelButton: true,
        cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
        // Blocked: focus on Cancel, so a keyboard user lands in the dialog (scan C-32, build .112).
        focusCancel: !plan.ok || pathMissing(),
        confirmButtonText: getLangString('MOD_WF_BUTTON_PROMOTE'),
        // Disabled while a requirement is missing: the red rows and the amber line say which.
        didOpen: (el) => {
          const confirm = Swal.getConfirmButton();
          if (confirm && (!plan.ok || pathMissing())) confirm.disabled = true;
          const box = el.querySelector('[data-wf-paths]');
          if (pathPart !== null && box !== null) {
            pathPart.mount(box, (id) => {
              chosen = id;
              const r = el.querySelector('[data-wf-req="path"]');
              if (r !== null) {
                r.className = 'wf-req text-success';
                r.querySelector('.wf-req-mark').textContent = '✓';
                r.querySelector('.wf-req-text').textContent = pathPart.rowText(id);
              }
              if (confirm) confirm.disabled = !plan.ok;
            });
          }
          const role = this.roleName(plan.nextTier);
          const tip = {
            level: templateLangString('MOD_WF_PROMO_TIP_LEVEL', { level: `${this.levels?.promotionLevel ?? ''}` }),
            licence: templateLangString('MOD_WF_PROMO_TIP_LICENCE', { role }),
            mastery: templateLangString('MOD_WF_PROMO_TIP_MASTERY', { name: folk.name, gate: `${plan.gate}`, role }),
            diploma: plan.diploma === undefined ? '' : [{ parts: [{ text: getLangString('MOD_WF_PROMO_TIP_DIPLOMA') }, { item: plan.diploma }] }],
            gp: getLangString('MOD_WF_PROMO_TIP_GP'),
            path: getLangString('MOD_WF_PROMO_TIP_PATH'),
          };
          el.querySelectorAll('[data-wf-req]').forEach((r) => tips?.set(r, tip[r.dataset.wfReq] ?? ''));
        },
        didDestroy: () => tips?.sweep(),
      }).then((result) => {
        if (!result.isConfirmed || pathMissing()) return;
        const fresh = this.promotionPlanFor(folk);
        if (!fresh.ok) {
          this.game.notifications.createErrorNotification('worker_folks:promo', this.promotionNeedsText(folk, fresh));
          return;
        }
        this.game.gp.remove(fresh.cost);
        this.game.bank.removeItemQuantity(fresh.diploma, 1, true);
        this.crew.promote(folk.id, fresh.nextTier, { paid: fresh.cost, path: chosen });
        this.game.notifications.createSuccessNotification(
          'worker_folks:promoted',
          templateLangString('MOD_WF_PROMOTED', { name: folk.name, role: this.roleName(fresh.nextTier), aRole: getLangString(`MOD_WF_A_ROLE_${fresh.nextTier}`) }),
          this.portraitOf(folk),
        );
      });
    }

    /** "Can't promote X yet. Still needed: …", naming each missing requirement. */
    promotionNeedsText(folk, plan) {
      return this.promotionNeedsLines(folk, plan).join(' ');
    }

    /** The same as two lines: "Can't promote X yet." and "Still needed: …" (the dialog puts each on its own line). */
    promotionNeedsLines(folk, plan) {
      const needs = plan.blockers.map((b) => {
        switch (b) {
          case 'level': return templateLangString('MOD_WF_PROMO_NEED_level', { level: `${this.levels?.promotionLevel ?? ''}` });
          case 'licence': return templateLangString('MOD_WF_PROMO_NEED_licence', { role: this.roleName(plan.nextTier) });
          case 'mastery': return templateLangString('MOD_WF_PROMO_NEED_mastery', { gate: `${plan.gate}` });
          case 'diploma': return templateLangString('MOD_WF_PROMO_NEED_diploma', { item: plan.diploma?.name ?? '?' });
          case 'gp': return templateLangString('MOD_WF_PROMO_NEED_gp', { cost: numbers.shortNumber(plan.cost) });
          default: return b;
        }
      });
      return [templateLangString('MOD_WF_PROMO_BLOCKED', { name: folk.name }), templateLangString('MOD_WF_PROMO_STILL_NEEDED', { needs: needs.join(getLangString('MOD_WF_LIST_SEP')) })];
    }

    /** The Folk's gear back to the bank as far as it has space; returns what was lost, [{ id, qty }]. */
    returnLoadout(folk) {
      return this.loadout?.returnAll(folk) ?? [];
    }

    /** GP this Folk cost you (hire and promotions); its tier's first-hire price when that was never kept. */
    costOf(folk) {
      return folk.paid ?? pricing.hirePrice(folk.tier, 0);
    }

    /** The GP firing this Folk costs now (0 from Hiring 90). */
    severanceOf(folk) {
      return this.levels?.firingSeverance(this.costOf(folk)) ?? 0;
    }

    /** Confirms (the severance shown, Fire disabled while you can't pay it), returns the loadout, then fires. */
    fire(folk) {
      if (this.refused('staff', { action: 'fire', folk })) return;
      const severance = this.severanceOf(folk);
      const short = severance > this.game.gp.amount;
      // The severance on a grey band like the promotion fee: amber, red with ✗ when you can't pay it.
      const fee = `<img class="skill-icon-xs mr-1" src="${this.game.gp.media}" alt="GP"><span class="font-w600 ${short ? 'text-danger' : 'text-warning'}">${numbers.shortNumber(severance)}</span>`;
      const severanceBand = severance > 0
        ? `<div class="wf-band text-left mt-2"><span class="${short ? 'text-danger' : 'text-success'}">${short ? '✗' : '✓'}</span> ${templateLangString('MOD_WF_FIRE_SEVERANCE', { cost: fee, percent: `${Math.round((this.levels?.firingSeveranceRate() ?? 0) * 100)}`, paid: numbers.shortNumber(this.costOf(folk)) })}</div>`
          + (short ? `<div class="text-danger mt-2">${templateLangString('MOD_WF_FIRE_SHORT', { cost: numbers.shortNumber(severance) })}</div>` : '')
        : '';
      // Its gear and room on the same grey band (build .151): what reaches the bank, and in red what its free slots
      // can't take, each item with its own icon.
      const split = this.room?.leaveSplit(folk) ?? { kept: [], lost: [] };
      const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      // As tiles, the look of the bank (the user: a line of names was pale), each with its item tooltip.
      const roomBand = split.kept.length + split.lost.length === 0 ? '' : '<div class="wf-band text-left mt-2">'
        + (split.kept.length > 0 ? `<div class="font-w600"><span class="text-success">✓</span> ${esc(getLangString('MOD_WF_FIRE_ITEMS'))}</div>${this.room.itemTiles(split.kept)}` : '')
        + (split.lost.length > 0 ? `<div class="text-danger font-w600${split.kept.length > 0 ? ' mt-2' : ''}"><span>✗</span> ${esc(templateLangString('MOD_WF_FIRE_ITEMS_LOST', { name: folk.name }))}</div>${this.room.itemTiles(split.lost, { lost: true })}` : '')
        + '</div>';
      SwalLocale.fire({
        didRender: popupDidRender,
        title: templateLangString('MOD_WF_FIRE_TITLE', { name: titleName(folk.name) }),
        html: `<div class="text-center text-warning">${getLangString('MOD_WF_FIRE_TEXT')}</div>${severanceBand}${roomBand}`,
        imageUrl: this.portraitOf(folk),
        imageWidth: 64,
        imageHeight: 64,
        imageAlt: folk.name,
        // Firing loses the Folk for good: red confirm, blue-outline cancel; the portrait alone, no second icon.
        customClass: swalClass({ popup: 'wf-ui wf-pic', confirmButton: 'btn btn-danger m-1' }),
        showCancelButton: true,
        cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
        focusCancel: short,
        confirmButtonText: getLangString('MOD_WF_BUTTON_FIRE'),
        didOpen: () => {
          this.room?.tipTiles(Swal.getHtmlContainer());
          if (short) { const b = Swal.getConfirmButton(); if (b) b.disabled = true; }
        },
        // A tile's tooltip shown as the popup closes would stay on screen once its tile is gone.
        willClose: () => Swal.getHtmlContainer()?.querySelectorAll('[data-wf-item]').forEach((el) => tips?.clear(el)),
      }).then((result) => {
        // It may have died while the popup was open: nobody to fire, nothing to pay.
        if (!result.isConfirmed || this.crew.byId(folk.id) !== folk) return;
        // Asked again: the GP may have gone while the popup was open.
        const due = this.severanceOf(folk);
        if (due > this.game.gp.amount) {
          this.game.notifications.createErrorNotification('worker_folks:fire', templateLangString('MOD_WF_FIRE_SHORT', { cost: numbers.shortNumber(due) }));
          return;
        }
        if (due > 0) this.game.gp.remove(due);
        const lost = this.returnLoadout(folk);
        this.crew.fire(folk.id, { reason: 'fired', lost });
      });
    }

    /** A nickname for a Folk (a player's idea), kept in the save; its hired name stays one click away. */
    openRename(folk) {
      const original = folk.born ?? folk.name;
      const node = (tag, cls, text) => {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
      };
      const body = node('div', 'text-left wf-rename-form');
      const inputId = 'wf-rename-input';
      const label = node('label', 'font-w600 mb-1', getLangString('MOD_WF_RENAME_FIELD'));
      label.htmlFor = inputId;
      const input = node('input', 'form-control');
      input.id = inputId;
      input.type = 'text';
      input.autocomplete = 'off';
      // The field stops at the limit in characters, as its counter counts; a hired name may be longer. The browser's own
      // limit counts UTF-16 units, so it only stands behind that.
      const fieldMax = Math.max(folkModel.NICK_MAX, [...original].length, [...folk.name].length);
      input.maxLength = 2 * fieldMax;
      const stopAtLimit = () => { const chars = [...input.value]; if (chars.length > fieldMax) input.value = chars.slice(0, fieldMax).join(''); };
      input.value = folk.name;
      const foot = node('div', 'wf-rename-foot');
      const was = node('small', 'wf-subtle', templateLangString('MOD_WF_RENAME_ORIGINAL', { name: original }));
      const count = node('small', 'wf-subtle');
      const showCount = () => {
        const nick = folkModel.cleanNick(input.value);
        const size = [...nick].length;
        // The name it has now and the one it was hired with may be longer than a nickname may be.
        const long = size > folkModel.NICK_MAX && nick !== folkModel.cleanNick(folk.name) && nick !== folkModel.cleanNick(original);
        count.textContent = templateLangString('MOD_WF_RENAME_COUNT', { count: `${size}`, max: `${folkModel.NICK_MAX}` });
        count.className = long ? 'text-warning' : 'wf-subtle';
        Swal.resetValidationMessage?.();
        const save = Swal.getConfirmButton?.();
        if (save) save.disabled = long;
        if (long) Swal.showValidationMessage(templateLangString('MOD_WF_RENAME_LONG', { max: `${folkModel.NICK_MAX}` }));
      };
      foot.append(was, count);
      body.append(label, input, foot);
      if (typeof folk.born === 'string') {
        const back = node('button', 'btn btn-sm btn-outline-info mt-2', getLangString('MOD_WF_RENAME_USE_ORIGINAL'));
        back.type = 'button';
        back.addEventListener('click', () => { input.value = original; showCount(); input.focus(); });
        body.append(back);
      }
      input.addEventListener('input', (e) => { if (!e.isComposing) stopAtLimit(); showCount(); });
      input.addEventListener('compositionend', () => { stopAtLimit(); showCount(); });
      input.addEventListener('keydown', (e) => {
        // The Enter that accepts a word in a Japanese or Chinese keyboard is the keyboard's, not the popup's.
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        Swal.clickConfirm();
      });
      SwalLocale.fire({
        didRender: popupDidRender,
        title: templateLangString('MOD_WF_RENAME_TITLE', { name: titleName(folk.name) }),
        html: body,
        imageUrl: this.portraitOf(folk),
        imageWidth: 64,
        imageHeight: 64,
        imageAlt: folk.name,
        customClass: swalClass({ popup: 'wf-ui wf-pic', confirmButton: 'btn btn-success m-1' }),
        showCancelButton: true,
        cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
        confirmButtonText: getLangString('MOD_WF_BUTTON_SAVE'),
        didOpen: () => { showCount(); input.focus(); input.select(); },
        preConfirm: () => {
          const problem = this.crew.rename(folk.id, input.value, { reserved: ['You', getLangString('MOD_WF_CTRL_YOU')] });
          if (problem === null) return true;
          Swal.showValidationMessage(templateLangString(`MOD_WF_RENAME_${problem.toUpperCase()}`, { max: `${folkModel.NICK_MAX}` }));
          return false;
        },
      });
    }

    /** Text lines for the card's details panel: unlocked and next perks. */
    perkLines(folk) {
      const level = this.masteryLevelOf(folk);
      const lines = [];
      // With wages off (No sweat) the wage and strike lines say nothing true: left out (scan C-31, build .112).
      const paid = this.payroll?.enabled !== false;
      if (paid) {
        // The wage is a fact, not a bonus: body ink; the cut green only once one applies (scan A-16).
        // Numbers through the game's own formatters, so they follow the player's number setting.
        lines.push({ tone: 'info', text: templateLangString('MOD_WF_PERK_WAGE', { value: numberWithCommas(Math.round(this.wageRaise(folk) * 100)) }) });
        // No cut yet read "−0.0%" (regression pass, build .83).
        // Without the Elder's chair, which has its own line under the milestones' sources.
        const relief = Math.round(this.wageDiscount(folk, null) * 1000) / 10;
        lines.push(relief === 0 ? { tone: 'info', text: getLangString('MOD_WF_PERK_RELIEF_NONE') } : { met: true, text: templateLangString('MOD_WF_PERK_RELIEF', { value: formatFixed(relief, 1) }) });
      }
      // The Guild Elder in the chair of the skill it works (round 7): its bonus, said once here.
      const chair = folk.job === null && folk.skillId !== null ? this.elders?.chairText(folk.skillId) ?? '' : '';
      if (chair !== '') lines.push({ met: true, text: chair });
      const wageOnly = new Set(['grace', 'cooldown60', 'cooldown90', 'trusted']);
      perks.LEVEL_MILESTONES.forEach(([at, key]) => {
        if (!paid && wageOnly.has(key)) return;
        // A Newbie has no tier below; with Qualification switched off the perk is moot.
        if (key === 'qualify' && (folk.tier === 'Newbie' || this.qualification?.enabled() !== true)) return;
        lines.push({ met: level >= at, text: templateLangString('MOD_WF_PERK_LINE', { at: String(at), text: getLangString(`MOD_WF_PERK_${key}`) }) });
      });
      return lines;
    }

    /**
     * A tier's effects (Produce Rate is shown separately) as { before, value, after, tone } pieces, so the value can
     * stand out in its colour: 'good' green, 'bad' amber (build .73). The value's place comes from the language string.
     */
    /**
     * The Folk's Produce Rate now: its tier's with its path's step (round 6, never below 100 through a path), plus a
     * supply line's step while a supplier of it works (round 3).
     */
    rateOf(folk, skill = this.skillOf(folk)) {
      return paths.rateWithPath(produceRate.produceRate(folk.tier), this.pathEffects(folk).rate) + (this.supply?.bonus(folk) ?? 0) + this.abyssalRate(skill);
    }

    /** The guild tree's Produce Rate on Abyssal-realm work (Workbench and Abyssal crews): 0 elsewhere. */
    abyssalRate(skill) {
      const up = this.playerModifier('folkAbyssalProduceRate');
      return up > 0 && skill !== undefined && this.isAbyssalWork(skill) ? up : 0;
    }

    /** A job's text from its definition (`badge`): '' when it has none or it fails. */
    jobText(job, key, folk) {
      try { return String(job.def[key]?.(folk) ?? ''); } catch { return ''; }
    }

    /**
     * A job's effects line, the tier effects' format: its definition's `effects(folk)` → strings, or { before, value,
     * after } pieces (the value bold).
     */
    jobEffects(job, folk) {
      let list = [];
      try { list = job.def.effects?.(folk) ?? []; } catch { list = []; }
      return (Array.isArray(list) ? list : []).map((e) => (typeof e === 'string'
        ? { before: e, value: '', after: '', tone: 'good' }
        : { before: String(e?.before ?? ''), value: String(e?.value ?? ''), after: String(e?.after ?? ''), tone: e?.tone === 'bad' ? 'bad' : 'good' }));
    }

    tierEffects(tier) {
      const mods = produceRate.tierModifiers(tier, { preservationDisabled: !!this.game.currentGamemode.disablePreservation });
      // The game's percent, so German and French get their space before "%" as in the badges beside these lines.
      const pct = (n) => `${n > 0 ? '+' : n < 0 ? '\u2212' : ''}${formatPercent(Math.abs(n), Number.isInteger(n) ? 0 : 1)}`;
      const piece = (key, value, tone, extra = {}) => {
        const [before, after = ''] = templateLangString(key, { ...extra, value: '\u0001' }).split('\u0001');
        return { before, value, after, tone };
      };
      const out = [];
      // A shorter action is the good direction for the interval.
      if (mods.skillInterval !== 0) out.push(piece('MOD_WF_EFFECT_INTERVAL', pct(mods.skillInterval), mods.skillInterval < 0 ? 'good' : 'bad'));
      if (mods.skillPreservationChance !== 0) out.push(piece('MOD_WF_EFFECT_PRESERVATION', pct(mods.skillPreservationChance), mods.skillPreservationChance > 0 ? 'good' : 'bad'));
      if (mods.skillXP !== 0) out.push(piece('MOD_WF_EFFECT_XP', pct(mods.skillXP), mods.skillXP > 0 ? 'good' : 'bad'));
      if (!produceRate.rollsPets(tier)) out.push({ before: '', value: getLangString('MOD_WF_EFFECT_NO_PETS'), after: '', tone: 'bad' });
      if (tier === 'Expert') out.push(piece('MOD_WF_EFFECT_CREW_BONUS', pct(3), 'good', { max: pct(this.levels?.crewBonusMax() ?? 15) }));
      return out;
    }

    skillOf(folk) {
      return folk.skillId === null ? undefined : this.delegableSkills.find((s) => s.id === folk.skillId);
    }

    registerData(namespace, data) {
      super.registerData(namespace, data);
      if (data.folkSlots !== undefined) {
        data.folkSlots.forEach((slotData) => {
          this.actions.registerObject(new FolkSlotAction(namespace, slotData, this.game, this));
        });
      }
    }

    postDataRegistration() {
      super.postDataRegistration();
      this.sortedMasteryActions = this.actions.allObjects.sort((a, b) => a.index - b.index);
    }

    /** Only the first N slots exist from the player's point of view. */
    isMasteryActionUnlocked(action) {
      return action.index < this.delegableCount;
    }

    /** Mastery screens list hired Folks only. */
    getSortedMasteryActionsInRealm(realm) {
      return this.sortedMasteryActions.filter((a) => a.realm === realm && this.isMasteryActionUnlocked(a) && this.crew.bySlot(a.index) !== undefined);
    }

    getBaseMasteryPoolCap(realm) {
      const count = realm === this.game.defaultRealm ? this.delegableCount : 0;
      return count * 500000;
    }

    getSlotName(action) {
      const folk = this.crew.bySlot(action.index);
      if (folk !== undefined) return templateLangString('MOD_WF_NAME_PAREN', { name: folk.name, detail: this.roleName(folk.tier) });
      return templateLangString('MOD_WF_FOLK_SLOT', { index: `${action.index + 1}` });
    }

    getSlotMedia(action) {
      const folk = this.crew.bySlot(action.index);
      return folk !== undefined ? this.portraitOf(folk) : this.portrait('Newbie');
    }

    computeDelegableSkills() {
      const combatLikeIds = [this.game.combat.id, this.game.golbinRaid.id];
      this.delegableSkills = selectDelegable(this.game.activeActions.allObjects, {
        combatLikeIds,
        excludeIds: this.excludedSkillIds,
      });
    }

    /**
     * True when the current gamemode could lock Hiring with no way to unlock it:
     * it ships a fixed starting-skill list (so a new character locks every other
     * skill) and sells no skill unlocks. Ancient Relics is the shipped example.
     */
    get mustStayUnlocked() {
      const mode = this.game.currentGamemode;
      return mode.startingSkills !== undefined && !mode.allowSkillUnlock;
    }

    setUnlock(isUnlocked) {
      // Game.setupCurrentGamemode() runs AFTER skill.onLoad() on a new character
      // and calls setUnlock(startingSkills.has(skill)) — false for a mod skill.
      super.setUnlock(isUnlocked || this.mustStayUnlocked);
    }

    onLoad() {
      this.computeDelegableSkills();
      // A skill added to an existing save starts locked. In gamemodes without
      // skill-unlock purchases that would just show a padlock forever.
      if (!this._unlocked && !this.game.currentGamemode.allowSkillUnlock) {
        this._unlocked = true;
      }
      super.onLoad();
      this.renderQueue.folks = true;
      log(`delegable skills: ${this.delegableCount}; crew: ${this.crew.size}`);
    }

    getErrorLog() {
      return `Delegable skills: ${this.delegableCount}\nUnlocked: ${this._unlocked}\n`;
    }
  }

  return { Hiring, FolkSlotAction };
}

/** The crew's text saying it stands in for a lost one (`standIn: 1`, dropped by the crew's own checks), and whether one does. */
export const markStandIn = (json) => JSON.stringify({ ...JSON.parse(json), standIn: 1 });
export const isStandIn = (json) => { try { return JSON.parse(json)?.standIn === 1; } catch { return false; } };

/** Reads the next Uint32 without consuming it (undefined when fewer than 4 bytes remain). */
function peekUint32(reader) {
  if (reader.dataView.byteLength - reader.byteOffset < 4) return undefined;
  return reader.dataView.getUint32(reader.byteOffset);
}
