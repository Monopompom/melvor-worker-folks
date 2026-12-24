// The crew: every hired Folk, slot allocation and the events other slices
// subscribe to. Pure: no game globals (ids, names and clock are injected).
// Mod modules are served from blob URLs, so sibling modules cannot be imported
// with relative paths; the Folk model and name picker are injected instead.

const defaultId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export function createCrew({ bus, model, elderModel, teachable = [], pickName, maxSlots, now = () => Date.now(), makeId = defaultId, rng = Math.random }) {
  const { createFolk, serializeRoot, parseRoot, normalizeReserve, normalizeFrozen, normalizeLost, normalizeMomentClock, normalizePlans, normalizeCairns } = model;
  const normalizeTree = model.normalizeTree ?? ((raw) => raw ?? { replans: 0, nodes: [] });
  let reserve = {};
  let frozen = {};
  /** What a dead Folk's room lost, by its frozen slot (folk.mjs normalizeLost). */
  let lost = {};
  let folks = [];
  /** The Work Orders board (work-orders.mjs owns its shape); null until it opens. */
  let board = null;
  /** Township Commissions' state (commissions.mjs owns its shape); null until the board opens. */
  let commissions = null;
  /** Tent depots (depots.mjs owns their shape): { [depotId]: { name, hours, room, dropped } }. */
  let depots = {};
  /** The moments' crew-wide clock (v11, moments.mjs owns it): { gapMs, warned }. */
  let moments = normalizeMomentClock(null);
  /** Saved crew plans (v11, crew-plans-model.mjs owns their shape). */
  let plans = [];
  /** Frozen slots whose Folk died on the road and left a cairn with another mod (v11): { slot: folkId }. */
  let cairns = {};
  /** Guild Elders (v13, elders-model.mjs owns their shape): the retired Foremen, and each skill's chair and teacher. */
  let elders = [];
  let elderSkills = {};
  /** Each skill's chair bonus, rebuilt when an Elder retires, a chair changes hands and at load (elders-model chairTable). */
  let chairs = new Map();
  /** The guild tree's own save part (v14): { replans, nodes }; `treeNodes` reads the bought nodes from the game when set. */
  let tree = normalizeTree(null);
  let treeNodes = null;
  /** The workshops (v15, folk.mjs normalizeWorkshops; workshops.mjs owns them): { site, levels }. */
  const normalizeWorkshops = model.normalizeWorkshops ?? ((raw) => raw ?? { site: null, levels: {} });
  let workshops = normalizeWorkshops(null);
  const rebuildChairs = () => { chairs = elderModel === undefined ? new Map() : elderModel.chairTable(elders, elderSkills); };
  const cleanElders = (raw, folkIds) => (elderModel === undefined ? [] : elderModel.normalizeElders(raw, { folkIds, look: model.normalizeLook, marks: model.normalizeMarks }));

  const emitChange = () => bus.emit('crewChanged', { folks: crew.all });
  /** A Folk given work stays put. Returns what tells the others so, for once its new work is set (it may do nothing). */
  const settle = (folk) => {
    if (folk.travel === 'idle') return () => {};
    const fromTravel = folk.travel;
    const from = folk.place === null || folk.place === undefined ? null : { ...folk.place };
    folk.travel = 'idle';
    return () => {
      // Another mod that placed it while hearing of its new work has said so already.
      if (from !== null && !model.samePlace(folk.place, from)) return;
      bus.emit('folkMoved', { folk, from, fromTravel });
    };
  };
  /** A path this Folk may hold at its tier (a Master or Foreman, a known id). */
  const pathFits = (folk, path) => (folk.tier === 'Senior' || folk.tier === 'Expert') && (model.PATH_IDS ?? []).includes(path);

  const crew = {
    get all() {
      return folks.slice();
    },
    get size() {
      return folks.length;
    },
    /** Hard ceiling on slots (the registered mastery pool); the shop enforces the live cap. */
    get maxSlots() {
      return typeof maxSlots === 'function' ? maxSlots() : maxSlots;
    },
    byId(id) {
      return folks.find((f) => f.id === id);
    },
    bySlot(slot) {
      return folks.find((f) => f.slot === slot);
    },
    bySkill(skillId) {
      return folks.find((f) => f.skillId === skillId);
    },
    byJob(jobId) {
      return folks.find((f) => f.job === jobId);
    },
    /** Every Folk on this job, in crew order: a shared job has several. */
    holdersOf(jobId) {
      return folks.filter((f) => f.job === jobId);
    },
    /** Supply lines (round 3): [{ supplierId, receiverId }] for every Folk that supplies another in the crew. */
    get links() {
      return folks.filter((f) => f.supplies !== null && folks.some((r) => r.id === f.supplies)).map((f) => ({ supplierId: f.id, receiverId: f.supplies }));
    },
    /** The Folks that supply this one. */
    suppliersOf(id) {
      return folks.filter((f) => f.supplies === id);
    },
    /**
     * Sets the Folk this one sends what it makes to (null: none). The rules (who may feed whom) are the caller's
     * (src/supply.mjs); here only: a Folk in the crew, never itself.
     */
    setSupply(id, receiverId) {
      const folk = this.byId(id);
      if (folk === undefined || receiverId === id) return false;
      if (receiverId !== null && this.byId(receiverId) === undefined) return false;
      const previous = folk.supplies;
      if (previous === receiverId) return true;
      folk.supplies = receiverId;
      bus.emit('folkSupplyChanged', { folk, previous, receiverId });
      emitChange();
      return true;
    },
    countByTier(tier) {
      return folks.reduce((n, f) => (f.tier === tier ? n + 1 : n), 0);
    },
    /** Lowest slot that is neither used nor frozen, below `limit` (default: every registered slot). */
    freeSlot({ limit } = {}) {
      const used = new Set(folks.map((f) => f.slot));
      const active = this.frozenSlots();
      const max = Math.min(this.maxSlots, limit ?? this.maxSlots);
      for (let i = 0; i < max; i += 1) if (!used.has(i) && !active.has(i)) return i;
      return -1;
    },
    /** Frozen slots still in effect: Map(slot → untilMs). Expired freezes are forgotten. */
    frozenSlots() {
      const t = now();
      const out = new Map();
      for (const [slot, until] of Object.entries(frozen)) {
        if (until > t) out.set(Number(slot), until);
        else {
          delete frozen[slot];
          delete lost[slot];
          delete cairns[slot];
        }
      }
      return out;
    },
    /** Blocks a slot until `until` (ms). */
    freeze(slot, until) {
      frozen[slot] = until;
      delete lost[slot];
      delete cairns[slot];
      emitChange();
    },
    thaw(slot) {
      if (slot === undefined) {
        frozen = {};
        lost = {};
        cairns = {};
      } else {
        delete frozen[slot];
        delete lost[slot];
        delete cairns[slot];
      }
      emitChange();
    },
    /** Items a Folk's room lost when it died in this frozen slot: [{ id, qty }], [] for none. */
    lostAt(slot) {
      return (lost[slot] ?? []).map((e) => ({ ...e }));
    },
    /** Notes what the room of the Folk that died in a frozen slot lost; ignored for a slot that isn't frozen. */
    setLost(slot, items) {
      if (frozen[slot] === undefined) return;
      const list = normalizeLost({ [slot]: items }, frozen)[slot];
      if (list === undefined) delete lost[slot];
      else lost[slot] = list;
      emitChange();
    },
    /** The id of the Folk that died in this frozen slot and left a cairn (v11), or undefined. */
    cairnAt(slot) {
      return cairns[slot];
    },
    /** Notes that the Folk that died in this frozen slot left its things in a cairn; ignored for a slot that isn't frozen. */
    setCairn(slot, folkId) {
      if (frozen[slot] === undefined || typeof folkId !== 'string' || folkId === '') return;
      cairns[slot] = folkId;
      delete lost[slot];
      emitChange();
    },
    /** Earliest moment a frozen slot opens, or undefined. */
    nextThaw() {
      let min;
      this.frozenSlots().forEach((until) => { if (min === undefined || until < min) min = until; });
      return min;
    },
    /** Adds a Folk of `tier` in the lowest free slot (`paid`: the GP it cost). Returns the record or null when full. */
    hire(tier, { name, source = 'shop', limit, paid } = {}) {
      const slot = this.freeSlot({ limit });
      if (slot < 0) return null;
      // A name another mod gives goes into popup markup as it is, like a typed one.
      const given = typeof name === 'string' ? model.plainName(name) : '';
      const folk = createFolk({
        id: makeId(),
        slot,
        tier,
        name: given !== '' ? given : pickName(folks.flatMap((f) => (f.born === undefined ? [f.name] : [f.name, f.born])), rng),
        hiredAt: now(),
        paid,
      });
      folks.push(folk);
      folks.sort((a, b) => a.slot - b.slot);
      bus.emit('folkHired', { folk, source });
      emitChange();
      return folk;
    },
    /** `lost`: what the Folk's gear lost on the way to a full bank, for the room's own count (room.mjs). */
    fire(id, { reason = 'fired', lost = [] } = {}) {
      const folk = this.byId(id);
      if (folk === undefined) return false;
      folks = folks.filter((f) => f !== folk);
      // Its supply lines go with it: what it sent, and what was sent to it.
      folk.supplies = null;
      folks.filter((f) => f.supplies === id).forEach((f) => this.setSupply(f.id, null));
      bus.emit('folkFired', { folk, reason, lost });
      emitChange();
      return true;
    },
    /**
     * Gives a Folk a nickname, or its hired name back. Returns null when done, or what is wrong with it (folk.mjs
     * nickProblem), and nothing changes then.
     */
    rename(id, text, { reserved = [] } = {}) {
      const folk = this.byId(id);
      if (folk === undefined) return 'empty';
      const nick = model.cleanNick(text);
      if (nick === folk.name) return null;
      const original = folk.born ?? folk.name;
      const others = folks.filter((f) => f !== folk).map((f) => f.name);
      // A hired name may be outside the nickname rules, but two Folks still never share one.
      const problem = nick === original
        ? (model.nickProblem(nick, others) === 'taken' ? 'taken' : null)
        : model.nickProblem(nick, others, reserved);
      if (problem !== null) return problem;
      if (nick === original) delete folk.born;
      else folk.born = original;
      folk.name = nick;
      emitChange();
      return null;
    },
    /**
     * Gives a Master or Foreman a path (round 6), or none with null. False for an unknown Folk, a Folk below Master or an
     * unknown path; what it costs is the caller's (src/paths-model.mjs pickPlan).
     */
    setPath(id, path) {
      const folk = this.byId(id);
      if (folk === undefined || (path !== null && !pathFits(folk, path))) return false;
      if (path === null && !(folk.tier === 'Senior' || folk.tier === 'Expert')) return false;
      if (folk.path === path) return true;
      folk.path = path;
      emitChange();
      return true;
    },
    /** Keeps the face the player chose; null goes back to the one from its id. False for an unknown Folk or a bad look. */
    setLook(id, look) {
      const folk = this.byId(id);
      if (folk === undefined) return false;
      const clean = look === null ? undefined : model.normalizeLook(look);
      if (look !== null && clean === undefined) return false;
      if (clean === undefined) delete folk.look;
      else folk.look = clean;
      emitChange();
      return true;
    },
    /**
     * Raises a Folk one tier; everything else (skill, mastery slot, loadout, its path) stays. `paid`: the fee, added to
     * its cost. `path`: the path picked with the promotion to Master (round 6); one it may not hold is ignored.
     */
    promote(id, toTier, { paid = 0, path = null } = {}) {
      const folk = this.byId(id);
      if (folk === undefined) return false;
      const from = folk.tier;
      folk.tier = toTier;
      if (pathFits(folk, path)) folk.path = path;
      if (paid > 0 && folk.paid !== null) folk.paid += paid;
      bus.emit('folkPromoted', { folk, from, to: toTier });
      emitChange();
      return true;
    },
    /**
     * Assigns a skill (or null). One Folk per skill: a previous holder is unassigned. A Folk given a skill stops going
     * along with the player or walking (its travel becomes 'idle'): it works, so it stays put, and heals again. This
     * also frees a Folk left on the road by a mod that is no longer loaded. A skill ends the Folk's job.
     */
    assign(id, skillId) {
      const folk = this.byId(id);
      if (folk === undefined) return false;
      if (skillId !== null) {
        const holder = this.bySkill(skillId);
        if (holder !== undefined && holder !== folk) this.assign(holder.id, null);
        if (folk.job !== null) this.assignJob(folk.id, null);
      }
      const tellArrival = skillId === null ? () => {} : settle(folk);
      const previous = folk.skillId;
      if (previous === skillId) {
        tellArrival();
        return true;
      }
      folk.skillId = skillId;
      // Time on one skill (Guild Elders) restarts only on another skill: a stop and a start on the same one keep it.
      if (skillId !== null && folk.onSkillId !== skillId) {
        folk.onSkillId = skillId;
        folk.onSkillMs = 0;
      }
      bus.emit('folkAssigned', { folk, previous, skillId });
      tellArrival();
      emitChange();
      return true;
    },
    /**
     * Gives a Folk a job (or null), as `assign` gives a skill: one Folk per job (a previous holder loses it), the Folk
     * leaves its skill and stays put, unless the job `travels` (it works wherever the Folk is, along with the player
     * included). A new job starts with an empty memory.
     */
    assignJob(id, jobId, { travels = false, shared = false } = {}) {
      const folk = this.byId(id);
      if (folk === undefined) return false;
      if (jobId !== null) {
        // One Folk per job, unless the job is shared.
        const holder = shared ? undefined : this.byJob(jobId);
        if (holder !== undefined && holder !== folk) this.assignJob(holder.id, null);
        if (folk.skillId !== null) this.assign(folk.id, null);
        // A job makes nothing: its supply line ends.
        if (folk.supplies !== null) this.setSupply(folk.id, null);
      }
      const tellArrival = jobId === null || travels ? () => {} : settle(folk);
      const previous = folk.job;
      if (previous === jobId) {
        tellArrival();
        return true;
      }
      folk.job = jobId;
      folk.jobMemory = {};
      bus.emit('folkJobChanged', { folk, previous, jobId });
      tellArrival();
      emitChange();
      return true;
    },
    /** Payroll Reserve amounts by currency id (whole numbers). */
    get reserve() {
      return reserve;
    },
    reserveOf(currencyId) {
      return reserve[currencyId] ?? 0;
    },
    /**
     * Adds (or, negative, removes) from the reserve; never below zero. Returns the new amount. Emits reserveChanged,
     * not crewChanged: wages leave the reserve on every Folk action, and crewChanged rebuilds every Folk's modifier
     * table and redraws every skill's Worker box (1.5.1: offline progress three times slower with a funded reserve).
     */
    adjustReserve(currencyId, delta) {
      const next = Math.max(0, Math.floor((reserve[currencyId] ?? 0) + delta));
      if (next === 0) delete reserve[currencyId];
      else reserve[currencyId] = next;
      bus.emit('reserveChanged', { currencyId, amount: next });
      return next;
    },
    get board() {
      return board;
    },
    set board(value) {
      board = value !== null && typeof value === 'object' ? value : null;
    },
    get commissions() {
      return commissions;
    },
    get depots() {
      return depots;
    },
    set depots(value) {
      depots = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
    },
    set commissions(value) {
      commissions = value !== null && typeof value === 'object' ? value : null;
    },
    get moments() {
      return moments;
    },
    set moments(value) {
      moments = normalizeMomentClock(value);
    },
    get plans() {
      return plans;
    },
    set plans(value) {
      plans = normalizePlans(value);
    },
    /** The Guild Elders, in the order they retired. */
    /** The guild tree's save part: the re-plan count and the bought nodes as last read from the game. */
    get tree() {
      return tree;
    },
    set tree(value) {
      tree = normalizeTree(value);
    },
    get workshops() {
      return workshops;
    },
    set workshops(value) {
      workshops = normalizeWorkshops(value);
    },
    /** Lets the tree slice hand the game's bought nodes to every save and backup (null: keep the saved copy). */
    setTreeReader(fn) {
      treeNodes = typeof fn === 'function' ? fn : null;
    },
    get elders() {
      return elders.slice();
    },
    elderById(id) {
      return elders.find((e) => e.id === id);
    },
    /** Each skill's chair, chairAt, teacher and lesson (elders-model normalizeElderSkills); read only. */
    get elderSkills() {
      return elderSkills;
    },
    /** What the Elder in a skill's chair gives the Folk working it: { elderId, path, interval, wageRelief, masteryXP }, or undefined. */
    chairOf(skillId) {
      return chairs.get(skillId);
    },
    /**
     * Retires a Folk as a Guild Elder, in one go: the Elder is made and seated (its skill's chair when empty, else the
     * gallery), then the Folk leaves as a firing does (`reason` 'retired', so every slice cleans up after it), then
     * `elderRetired` { elder, folk, seat }. The rules (who may) and the gear and room are the caller's. Returns
     * { elder, seat } or null for an unknown Folk or one with no skill.
     */
    retire(id, { lost = [] } = {}) {
      const folk = this.byId(id);
      if (folk === undefined || elderModel === undefined || typeof folk.skillId !== 'string') return null;
      const elder = elderModel.makeElder(folk, { now: now() });
      elders.push(elder);
      const seat = elderModel.seat(elderSkills, elder, { teachable });
      rebuildChairs();
      this.fire(id, { reason: 'retired', lost });
      bus.emit('elderRetired', { elder, folk, seat });
      return { elder, seat };
    },
    /** Gives a skill's chair to another of its Elders (elders-model takeChair): { ok, why, leftMs }. */
    takeChair(skillId, elderId) {
      const r = elderModel?.takeChair(elderSkills, elders, skillId, elderId, now()) ?? { ok: false, why: 'unknown', leftMs: 0 };
      if (r.ok) {
        rebuildChairs();
        bus.emit('elderChanged', { skillId, what: 'chair' });
        emitChange();
      }
      return r;
    },
    /** Picks a skill's teacher among its Elders. False when it can't. */
    setTeacher(skillId, elderId) {
      if (elderModel?.setTeacher(elderSkills, elders, skillId, elderId, { teachable }) !== true) return false;
      bus.emit('elderChanged', { skillId, what: 'teacher' });
      return true;
    },
    /** Picks the lesson a skill's teacher gives (null: none); `slot` 2 the second one. False when it can't. */
    setLesson(skillId, lesson, slot = 1) {
      if (elderModel?.setLesson(elderSkills, elders, skillId, lesson, { teachable, slot }) !== true) return false;
      bus.emit('elderChanged', { skillId, what: 'lesson' });
      return true;
    },
    serialize() {
      if (treeNodes !== null) {
        try { tree = normalizeTree({ ...tree, nodes: treeNodes() }); } catch { /* keep the last copy */ }
      }
      return serializeRoot(folks, reserve, frozen, board, lost, commissions, depots, moments, plans, cairns, elders, elderSkills, tree, workshops);
    },
    /**
     * Replaces the crew from a serialised root. Returns the parse report. `restored` (a backup's Restore): every
     * chair's 24 h clock starts again now, so an old backup brings no chair change early.
     */
    load(input, { restored = false } = {}) {
      const report = parseRoot(input);
      folks = report.root.folks.filter((f) => f.slot < this.maxSlots);
      // A supply line to a Folk not in the crew (left past the slot cap, or not in a restored backup) ends.
      folks.forEach((f) => { if (f.supplies !== null && !folks.some((r) => r.id === f.supplies)) f.supplies = null; });
      reserve = normalizeReserve(report.root.reserve);
      frozen = normalizeFrozen(report.root.frozen, now());
      lost = normalizeLost(report.root.lost, frozen);
      board = report.root.board ?? null;
      commissions = report.root.commissions ?? null;
      depots = report.root.depots ?? {};
      moments = normalizeMomentClock(report.root.moments);
      plans = normalizePlans(report.root.plans);
      cairns = normalizeCairns(report.root.cairns, frozen);
      elders = cleanElders(report.root.elders, folks.map((f) => f.id));
      elderSkills = elderModel === undefined ? {} : elderModel.normalizeElderSkills(report.root.elderSkills, elders, { teachable, resetAt: restored ? now() : null });
      tree = normalizeTree(report.root.tree);
      workshops = normalizeWorkshops(report.root.workshops);
      rebuildChairs();
      report.dropped += report.root.folks.length - folks.length;
      emitChange();
      return report;
    },
    clear() {
      folks = [];
      reserve = {};
      frozen = {};
      lost = {};
      board = null;
      commissions = null;
      depots = {};
      moments = normalizeMomentClock(null);
      plans = [];
      cairns = {};
      elders = [];
      elderSkills = {};
      chairs = new Map();
      tree = normalizeTree(null);
      workshops = normalizeWorkshops(null);
      emitChange();
    },
    /** Announces an in-place change to Folk fields (debt, cooldown...). */
    touch() {
      emitChange();
    },
  };
  return crew;
}
