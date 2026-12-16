// Developer console commands (window.workerFolksDev). Lets later slices be
// tested before the shop exists. Ticket 14 decides whether to gate this.

/**
 * Dev builds only (15 Dec 2026): gives Hiring abyssal levels and a small test tree, to see what the game does with
 * them on a mod skill (header, total level, completion log, level caps, points on level-up). Data only: the save
 * already holds abyssal XP and trees for every skill, and a tree that later disappears loads as a dummy.
 */
export async function addAbyssTest(ctx, log) {
  try {
    await addAbyssTestData(ctx, log);
  } catch (e) {
    globalThis.workerFolksAbyssError = String(e?.stack ?? e);
    console.error('[Worker Folks] abyss test failed', e);
  }
}

async function addAbyssTestData(ctx, log) {
  const node = (id, points, value, parents) => ({ id, name: id, costs: { points }, ...(parents ? { parents } : {}),
    modifiers: { 'worker_folks:folkWageDiscount': value } });
  await ctx.gameData.addPackage({
    $schema: 'https://melvoridle.com/assets/schema/gameData.json',
    namespace: 'worker_folks',
    data: { skillData: [{ skillID: 'worker_folks:Hiring', data: { hasAbyssalLevels: true, skillTrees: [{
      id: 'GuildTest', name: 'Guild (test)', media: 'assets/icon.webp',
      nodes: [node('T1', 1, 1), node('T2', 2, 2, ['worker_folks:T1']), node('T3', 1, 1, ['worker_folks:T1'])],
    }] } }] },
  });
  const hiring = game.skills.getObjectByID('worker_folks:Hiring');
  // The game's own button opens only the tree with id melvorItA:Abyssal; Hiring opens its own.
  hiring.openSkillTreeModal = function openTestTree() {
    const tree = this.skillTrees.getObjectByID('worker_folks:GuildTest');
    if (tree === undefined) return;
    $('#modal-skill-tree').modal('show');
    skillTreeMenu.updateMenu(this);
    skillTreeMenu.setSkillTree(tree, this.game);
  };
  log('abyss test: Hiring has abyssal levels and the tree worker_folks:GuildTest (T1, T2, T3)');
}

export function install({ hiring, log, tiers, masteryIndex }) {
  /**
   * Which Folk a command means: its row in workerFolksDev.list() (0, 1, …), its id, or its name (any case). Returns
   * the id, or the input unchanged so the command reports "no Folk".
   */
  const ref = (x) => {
    const all = hiring.crew.all;
    if (typeof x === 'number' && Number.isInteger(x)) return all[x]?.id ?? x;
    if (typeof x !== 'string') return x;
    if (all.some((f) => f.id === x)) return x;
    const byName = all.filter((f) => f.name?.toLowerCase() === x.toLowerCase());
    return byName.length === 1 ? byName[0].id : x;
  };
  const api = {
    /** workerFolksDev.spawn('Middle', 'Ada') — adds a Folk and emits folkHired. */
    spawn(tier = 'Newbie', name) {
      if (!tiers.includes(tier)) {
        console.error(`[Worker Folks] unknown tier "${tier}"; use one of ${tiers.join(', ')}`);
        return null;
      }
      const folk = hiring.crew.hire(tier, { name, source: 'dev', limit: hiring.folkCap });
      if (folk === null) console.error('[Worker Folks] no free Folk slot');
      return folk;
    },
    fire(id) {
      return hiring.crew.fire(ref(id), { reason: 'dev' });
    },
    /** workerFolksDev.path('Mira', 'Hustler') — sets a Master's or Foreman's path (round 6; free, no diploma; null: none) and reports what it adds now. */
    path(id, pathId = null) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined) return 'no such Folk';
      if (!hiring.crew.setPath(folk.id, pathId)) return `refused: ${folk.name} is ${folk.tier}, path ${pathId}`;
      return { name: folk.name, tier: folk.tier, path: folk.path, effects: hiring.pathEffects(folk), rate: hiring.rateOf(folk), wagePerHour: hiring.payroll?.hourlyWageOf(folk) };
    },
    /** workerFolksDev.job(0, 'worker_folks:Quartermaster') — puts a Folk on a job (null: none), its rules applied. */
    job(id, jobId = 'worker_folks:Quartermaster') {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined || hiring.jobs === undefined) return false;
      return hiring.jobs.set(folk, jobId);
    },
    /** workerFolksDev.supply(0, 1) — Folk 0 supplies Folk 1 (null: none), its rules applied. */
    supply(id, receiver = null) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined || hiring.supply === undefined) return false;
      return hiring.supply.set(folk, receiver === null ? null : ref(receiver));
    },
    /** Every supply line: supplier → receiver, what the supplier makes, the receiver's bonus now. */
    links() {
      return hiring.crew.links.map(({ supplierId, receiverId }) => {
        const s = hiring.crew.byId(supplierId);
        const r = hiring.crew.byId(receiverId);
        return { supplier: s.name, receiver: r.name, makes: hiring.supply?.productsOf(s) ?? [], bonus: hiring.supply?.bonus(r) ?? 0, rate: hiring.rateOf(r) };
      });
    },
    /**
     * workerFolksDev.access(0, { access: 'room', depot: 'tent1' }) — answers for a Folk ahead of the bank-access hook
     * (null: the hook again); with depot(…) tests depots without Voyage.
     */
    access(id, answer = null) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined) return false;
      hiring.room?.setDevAccess(folk, answer);
      return hiring.room?.roomOf(folk);
    },
    /** workerFolksDev.depot('tent1', 48, 'Test tent') — registers a depot; depot('tent1', null) drops it to the bank. */
    depot(id, hours = 48, name = 'Test tent') {
      if (hours === null) return hiring.depots?.drop(id);
      hiring.depots?.register(id, { hours, name });
      return hiring.depots?.view(id);
    },
    /** A depot's view; restockDepot / collectDepot / emptyDepot through workerFolksDev.depotCall('restock', id). */
    depotCall(action, id) {
      return hiring.depots?.[action]?.(id);
    },
    /** Every registered job, with who holds it and whether it runs. */
    jobs() {
      return hiring.jobs?.all.map((k) => {
        const holder = hiring.crew.all.find((f) => f.job === k.id);
        return { id: k.id, name: k.name, holder: holder?.name ?? null, running: holder !== undefined && hiring.jobs.isRunning(holder), wait: holder ? hiring.jobs.waitText(holder) : '' };
      }) ?? [];
    },
    /** Sets a Folk's current HP (clamped to its tier max). */
    hp(id, hp) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined || hiring.health === undefined) return false;
      hiring.health.setHp(folk, hp);
      hiring.crew.touch();
      return true;
    },
    /** Kills a Folk: slot frozen for 24 h. */
    kill(id) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined || hiring.health === undefined) return false;
      hiring.health.kill(folk);
      return true;
    },
    /** Lifts every frozen slot (or one). */
    thaw(slot) {
      hiring.crew.thaw(slot);
      return true;
    },
    /** Forces a strike with the given debt (GP) for UI testing. */
    strike(id, debt = 1000) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined) return false;
      folk.debt = debt;
      folk.debtCurrency = 'melvorD:GP';
      folk.onStrike = true;
      folk.strikes += 1;
      hiring.payroll?.rollDemands(folk);
      hiring.forceStop(hiring.skillOf(folk));
      hiring.crew.touch();
      return true;
    },
    /** Puts the Folk in debt (unpaid wages, still allowed to work) without a strike; `minutesUsed` of the grace already spent. */
    debt(id, debt = 500, minutesUsed = 0) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined) return false;
      folk.debt = debt;
      folk.debtCurrency = 'melvorD:GP';
      folk.debtMs = Math.max(0, minutesUsed) * 60000;
      folk.onStrike = false;
      folk.demand = [];
      hiring.crew.touch();
      return true;
    },
    /** Clears strike, debt and cooldown: back to Idle (or Working if its skill still runs). */
    reset(id) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined) return false;
      folk.onStrike = false;
      folk.demand = [];
      folk.debt = 0;
      folk.cooldownTicks = 0;
      hiring.crew.touch();
      return true;
    },
    cooldown(id, ticks) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined) return false;
      folk.cooldownTicks = ticks;
      hiring.crew.touch();
      return true;
    },
    /**
     * Prints what a Folk's worn items contribute: each item's plain and conditional
     * modifiers (and whether the condition holds right now), its charges, the entries
     * those items put into the Folk's modifier table, and the Details summary lines.
     */
    loadout(id) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined || hiring.loadout === undefined) return false;
      const skill = hiring.skillOf(folk);
      const items = hiring.loadout.items(folk);
      console.table(items.map(({ item, qty }) => ({
        item: item.id,
        qty,
        modifiers: (item.modifiers ?? []).length,
        conditional: (item.conditionalModifiers ?? []).map((cm) => `${cm.condition?.type ?? '?'}: ${hiring.loadout.conditionHolds(cm) ? 'holds' : 'NOT met'}`).join(', ') || '-',
        charges: hiring.consumption?.chargesOf(item) ?? '-',
      })));
      if (skill === undefined || hiring.debugTable === undefined) {
        console.log('[Worker Folks] Folk has no skill: table not built');
        return true;
      }
      const table = hiring.debugTable(folk, skill);
      const rows = [];
      items.forEach(({ item }) => (table.entries.get(item) ?? []).forEach((e) => rows.push({
        source: item.id,
        modifier: e.modValue.modifier.id,
        value: e.modValue.value,
        skill: e.modValue.skill?.id ?? '-',
        category: e.modValue.category?.id ?? '-',
        action: e.modValue.action?.id ?? '-',
      })));
      console.table(rows);
      console.log('summary:', hiring.loadout.summaryLines(folk, skill).map((l) => l.text));
      return true;
    },
    /**
     * workerFolksDev.gear(id, skillId?, { replace, qty }) — fills every open slot of a Folk with the best item for its
     * skill (or `skillId`), taken from the whole game: the item is added to the bank, then equipped through the normal
     * equip path, so every Folk-gear rule still applies. Items made for that skill win over all-skill ones, then the
     * higher sell price. Stackable slots (consumable, familiars) get `qty` (1000). Filled slots are kept unless
     * `replace` is true. Prints and returns what went where.
     */
    gear(id, skillId, { replace = false, qty = 1000 } = {}) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined || hiring.loadout === undefined) { console.error(`[Worker Folks] no Folk "${id}"; pass its row in workerFolksDev.list(), its name or its id`); return false; }
      if (skillId !== undefined && typeof skillId !== 'string') { console.error('[Worker Folks] the second argument is a skill id, e.g. gear(0, "melvorD:Woodcutting"); leave it out for the Folk\'s own skill'); return false; }
      const skill = skillId !== undefined ? game.skills.getObjectByID(skillId) : hiring.skillOf(folk);
      if (skill === undefined) { console.error('[Worker Folks] the Folk has no skill: assign one or pass a skill id, e.g. gear(id, "melvorD:Woodcutting")'); return false; }
      const L = hiring.loadout;
      const isGear = (item) => typeof EquipmentItem !== 'undefined' && item instanceof EquipmentItem;
      const own = (item) => L.skillScopes(item).includes(skill.id);
      const used = new Set(L.items(folk).map((e) => e.item.id));
      const rows = [];
      for (const slot of L.slotsFor(folk)) {
        if (L.entry(folk, slot.id) !== undefined && !replace) { rows.push({ slot: slot.id, item: L.entry(folk, slot.id).item.id, result: 'kept' }); continue; }
        const pool = game.items.allObjects
          .filter((item) => isGear(item) && item.fitsInSlot(slot.id) && !used.has(item.id) && L.helpsSkill(item, skill))
          .filter((item) => game.checkRequirements(item.equipRequirements, false))
          .sort((a, b) => (own(b) - own(a)) || ((b.sellsFor ?? 0) - (a.sellsFor ?? 0)));
        let done;
        for (const item of pool) {
          const n = slot.allowQuantity ? qty : 1;
          if (!game.bank.addItem(item, n, false, false, true, false, 'worker_folks:Dev')) continue;
          if (L.equip(folk, slot.id, item, n)) { done = { item: item.id, qty: n }; used.add(item.id); break; }
          game.bank.removeItemQuantity(item, n, false); // not Folk gear after all: take it back and try the next
        }
        rows.push({ slot: slot.id, item: done?.item ?? '-', qty: done?.qty ?? '-', result: done ? 'equipped' : `nothing fits for ${skill.name}` });
      }
      console.table(rows);
      return rows;
    },
    /** Sets a Folk's mastery level directly (XP of that level). */
    mastery(id, level) {
      const folk = hiring.crew.byId(ref(id));
      const slot = folk === undefined ? undefined : hiring.slotOf(folk);
      if (slot === undefined) return false;
      hiring.actionMastery.delete(slot);
      hiring.addMasteryXP(slot, exp.levelToXP(level) + 1);
      hiring.updateTotalCurrentMasteryLevel();
      hiring.crew.touch();
      return true;
    },
    /** workerFolksDev.trait(0, 'Lucky'): the Folk learns that trait now (Specialist in its current skill). */
    trait(id, traitId) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined || hiring.traits === undefined) return false;
      return hiring.traits.devTeach(folk, traitId);
    },
    /** workerFolksDev.onSkill(0, 24): counts that many hours of work on the Folk's current skill (Guild Elders' 24 h). */
    onSkill(id, hours = 24) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined || folk.skillId === null) return false;
      folk.onSkillId = folk.skillId;
      folk.onSkillMs = hours * 3_600_000;
      hiring.crew.touch();
      return hiring.elders?.check(folk);
    },
    /** workerFolksDev.retire(0): retires the Folk as a Guild Elder now, every rule asked (no popup). */
    retire(id) {
      const folk = hiring.crew.byId(ref(id));
      return folk === undefined ? 'no such Folk' : hiring.elders?.retire(folk);
    },
    /** The Guild Elders and each skill's chair, teacher and lesson. */
    elders() {
      return { elders: hiring.crew.elders, skills: hiring.crew.elderSkills };
    },
    /** workerFolksDev.chair('melvorD:Fishing', elderId): gives the skill's chair to another of its Elders (24 h rule). */
    chair(skillId, elderId) {
      return hiring.crew.takeChair(skillId, elderId);
    },
    /** workerFolksDev.lesson('melvorD:Fishing', 'Frugal', elderId?): sets the skill's teacher (optional) and lesson. */
    lesson(skillId, traitId, elderId) {
      if (elderId !== undefined && !hiring.crew.setTeacher(skillId, elderId)) return false;
      return hiring.crew.setLesson(skillId, traitId);
    },
    /** A Folk's traits: held, waiting for a slot, and the counts toward the others. */
    traits(id) {
      return hiring.crew.byId(ref(id))?.traitState;
    },
    poolXP(xp) {
      hiring.addMasteryPoolXP(game.defaultRealm, xp);
      return hiring.poolPercent();
    },
    reserve(currencyId = 'melvorD:GP') {
      return hiring.crew.reserveOf(currencyId);
    },
    assign(id, skillId) {
      return hiring.crew.assign(ref(id), skillId);
    },
    list() {
      const rows = hiring.crew.all.map((f) => ({ id: f.id, slot: f.slot + 1, tier: f.tier, name: f.name, skill: f.skillId ?? '-' }));
      console.table(rows);
      return rows;
    },
    clear() {
      // Fires everyone the way the Fire button does, so their skills are released and the slots' mastery goes back to 1
      // (build .83). Emptying the crew alone left a delegated skill with no Folk: a tick error on its next action
      // (live check, build .116). Then the reserve and frozen slots go too.
      hiring.crew.all.slice().forEach((folk) => hiring.crew.fire(folk.id, { reason: 'dev' }));
      hiring.crew.clear();
    },
    /** The exact JSON that goes into the save. */
    dump() {
      return hiring.crew.serialize();
    },
    /** Loads a root object/JSON (e.g. a pre-version root) through the migration runner. */
    load(root) {
      return hiring.crew.load(root);
    },
    /** Temporary Shift Slots for testing without licences (not saved). */
    shiftSlots(extra) {
      hiring.devExtraShiftSlots = Math.max(0, Math.floor(extra));
      return hiring.shiftSlots;
    },
    delegated() {
      return Array.from(hiring.delegated, (s) => s.id);
    },
    /** Unlocks the Hiring pet now. */
    pet() {
      const pet = hiring.discoveries?.pet();
      if (pet !== undefined) game.petManager.unlockPet(pet);
      return pet?.id;
    },
    /** Finds `count` random Hiring relics now (Ancient Relics gamemode only); returns found ids. */
    relics(count = 1) {
      const set = hiring.discoveries?.relicSet();
      if (set !== undefined && game.currentGamemode.allowAncientRelicDrops) hiring.unlockRelicDrops(set, count);
      return set === undefined ? [] : Array.from(set.foundRelics.keys(), (r) => r.id);
    },
    /** The Work Orders board as a table (null before Hiring 8). */
    orders() {
      const board = hiring.workOrders?.board ?? null;
      if (board === null) return null;
      const rows = board.orders.map((o) => ({ id: o.id, size: o.size, skill: o.skillId, item: o.itemId, done: `${o.delivered}/${o.qty}`, state: o.state, aged: o.aged, gpRate: o.gpRate, wages: Math.floor(o.wages), extra: o.extra === null ? '-' : JSON.stringify(o.extra) }));
      console.table(rows);
      return rows;
    },
    /** Moves the board's clock by `hours` of game time (a refresh when it reaches 24 h). */
    orderClock(hours = 24) {
      hiring.workOrders?.advance(Math.round(hours * 72000));
      return hiring.workOrders?.board?.ticks;
    },
    /** The Township Commissions board as a table (null before it opens), with Standing and runs under way. */
    commissions() {
      const state = hiring.commissions?.state ?? null;
      if (state === null) return null;
      const rows = state.commissions.map((c) => ({ id: c.id, figure: c.figure, item: c.itemId, done: `${c.delivered}/${c.qty}`, hours: c.hours, state: c.state, late: c.late, folk: c.folkId ?? '-', deadlineH: +(c.deadline / 72000).toFixed(1), age: +(c.age / 72000).toFixed(1), resources: c.resources }));
      console.table(rows);
      log('standing', state.standing, 'runs', state.runs, 'board clock h', +(state.ticks / 72000).toFixed(2));
      return rows;
    },
    /** Moves every commission clock by `hours` of game time: the board, deadlines, runs, Standing's fading. */
    commissionClock(hours = 1) {
      hiring.commissions?.advance(Math.round(hours * 72000));
      return hiring.commissions?.state?.ticks;
    },
    /** Ends every run now; `reroll()`: a new board, keeping commissions a Folk is on. */
    finishRuns() { hiring.commissions?.finishRuns(); },
    rerollCommissions() { hiring.commissions?.reroll(); },
    /** The next commission a story's step (Honoured), in place of an untouched one. */
    story() { return hiring.commissions?.story(); },
    /** What a Folk holds in its room: one row a stack (haul or stock), its work in minutes. */
    room(id) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined) return null;
      const rows = ['haul', 'stock'].flatMap((side) => Object.entries(folk.room?.[side] ?? {})
        .map(([item, e]) => ({ side, item, qty: e.qty, minutes: Math.round((e.ms / 60000) * 100) / 100 })));
      console.table(rows);
      return rows;
    },
    /** ownStock(id, on): the Folk's "Work from its own stock" switch, as its button does it. */
    ownStock(id, on = true) {
      const folk = hiring.crew.byId(ref(id));
      if (folk === undefined) return null;
      hiring.room?.setOwnStock(folk, on);
      return folk.ownStock;
    },
    /** restock(id, actions?): the card's Restock; with a count, at most that many actions' inputs (the slider). */
    restock(id, actions) {
      const folk = hiring.crew.byId(ref(id));
      return folk === undefined ? null : hiring.room?.restock(folk, actions ?? Infinity);
    },
    /** bankFull(true): the bank reads as having no free slot (nothing is moved); bankFull(false) puts it back. */
    bankFull(on = true) {
      if (on) Object.defineProperty(game.bank, 'maximumSlots', { get: () => game.bank.occupiedSlots, configurable: true });
      else delete game.bank.maximumSlots;
      return { occupied: game.bank.occupiedSlots, maximum: game.bank.maximumSlots };
    },
    tiers: tiers.slice(),
    /** poolIndex(false): mastery pool bars found by the game's whole-page search again (timing); true: the index. */
    /** abyssXP(xp): abyssal Hiring XP (dev builds give Hiring abyssal levels); returns level, cap, tree points. */
    abyssXP(xp = 0) {
      if (xp !== 0) hiring.addAbyssalXP(xp);
      return api.abyss();
    },
    /** abyss(): what the game holds for abyssal Hiring and its test tree. */
    abyss() {
      const tree = hiring.skillTrees.getObjectByID('worker_folks:GuildTest');
      return { has: hiring.hasAbyssalLevels, shown: hiring.shouldShowAbyssalLevels, level: hiring.abyssalLevel,
        xp: hiring.abyssalXP, cap: hiring.currentAbyssalLevelCap, capSet: hiring.abyssalLevelCapSet,
        realm: hiring.currentRealm?.id, points: tree?.points, spent: tree?.getTotalPointsSpent(),
        unlocked: tree?.unlockedNodes.map((n) => n.localID), completion: hiring.levelCompletionBreakdown,
        abyssalCompletion: hiring.abyssalLevelCompletionBreakdown };
    },
    poolIndex(on = true) {
      return masteryIndex?.setPools(on) ?? null;
    },
  };
  globalThis.workerFolksDev = api;
  log('dev commands (a Folk = its row in list(), its name or its id): workerFolksDev.spawn(tier, name?) | fire(id) | assign(id, skillId) | strike(id, debt?) | debt(id, gp?) | cooldown(id, ticks) | reset(id) | hp(id, hp) | kill(id) | thaw(slot?) | loadout(id) | gear(id, skillId?, {replace, qty}) | reserve() | mastery(id, level) | poolXP(xp) | list() | clear() | dump() | load(root) | shiftSlots(n) | delegated() | pet() | relics(n) | orders() | orderClock(hours) | commissions() | commissionClock(hours) | finishRuns() | rerollCommissions() | story() | room(id) | ownStock(id, on) | restock(id, actions?) | bankFull(on) | poolIndex(on)');
  return api;
}
