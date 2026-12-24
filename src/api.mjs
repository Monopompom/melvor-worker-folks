// The API other mods read as `mod.api.worker_folks` (Voyage, phase 6): the Folks, each Folk's place and travel,
// events and guards. Everything handed out is a frozen copy, so another mod never writes a Folk record directly.
// Pure: the Hiring skill and the Folk model are injected (mod modules cannot import their siblings).

/** Bumped when something here changes in a way a caller must know about. Voyage refuses an older one. */
export const API_VERSION = 18;
/** The least of the hire price an outside hire pays (v7): a bargain, never a free Folk. */
export const HIRE_SHARE_MIN = 0.25;
/** canAssign's answer when nothing stands in the way. */
const ASSIGN_OK = Object.freeze({ ok: true, why: null, reason: '' });

const byTier = (o) => Object.freeze(Object.values(o ?? {}));
/** The per-tier numbers (build .147): first hire price, wage an hour at mastery 99 (Standard), produce rate, Hiring XP
 * an hour of work and the skill level each tier asks of you, as arrays Newbie first. */
const tierRules = (t) => (t === undefined ? {} : {
  hireBase: byTier(t.hireBase), wages: byTier(t.wages), produceRates: byTier(t.produceRates),
  hiringXPPerHour: byTier(t.hiringXPPerHour), qualification: byTier(t.qualification),
  // v18: Folk work's Hiring XP grows with your Hiring level (paced on Fishing), so `hiringXPPerHour` is the base before
  // it. The factor at your level now, and each tier's hour of Melvor-realm work at it (abyssal Hiring XP has no factor).
  ...(Number.isFinite(t.hiringXPFactor) ? {
    hiringXPFactor: t.hiringXPFactor,
    hiringXPPerHourNow: Object.freeze(Object.values(t.hiringXPPerHour ?? {}).map((xp) => xp * t.hiringXPFactor)),
  } : {}),
});
/** The Hiring level steps (build .147): the Work Orders board, Summoning marks (level, share of your chance), the
 * Foreman crew bonus, the firing severance. */
const levelRules = (l) => (l === undefined ? {} : {
  workOrdersLevel: l.workOrders,
  marksLevel: l.marks,
  marksShare: l.marksShare,
  crewBonus: Object.freeze({ ...l.crewBonus }),
  firingSeverance: Object.freeze((l.severance ?? []).map((step) => Object.freeze([...step]))),
  qualificationLowering: l.qualificationLowering,
});
/** A place as other mods see it: { q, r }, plus `m` on another map than the world's (v17, 'abyss'). */
const placeCopy = (place) => (place === null || place === undefined ? null
  : Object.freeze(place.m === undefined ? { q: place.q, r: place.r } : { q: place.q, r: place.r, m: place.m }));

/**
 * A read-only view of a Folk. `hp` null means full health; `maxHp` (v3) is undefined where health isn't known;
 * `portrait` (build .124) is the URL of its own picture, as on its card; `traits` (v5) the ids of the traits it
 * holds (a trait waiting for a slot does nothing, so it isn't listed); `mastery` (v10) its Hiring mastery level, 1 to
 * 99, where known. A Folk has no skill levels of its own: it works every skill at your level. `job` (v11) the id of
 * its job (the Quartermaster, or one another mod registered), null for none; a Folk holds a skill or a job.
 */
export function folkView(folk, status, maxHp, portrait, mastery) {
  // A URL, or a function that finds it: mods read views every tick and seldom show the picture.
  let picture = portrait;
  return Object.freeze({
    id: folk.id,
    name: folk.name,
    tier: folk.tier,
    slot: folk.slot,
    skillId: folk.skillId,
    job: folk.job ?? null,
    supplies: folk.supplies ?? null,
    status,
    place: placeCopy(folk.place),
    travel: folk.travel,
    hp: folk.hp,
    maxHp,
    get portrait() {
      if (typeof picture === 'function') picture = picture();
      return picture;
    },
    traits: Object.freeze((folk.traitState?.traits ?? []).map((t) => t.id)),
    mastery,
  });
}

const TRAIT_KINDS = ['good', 'mixed', 'bad'];
/** A trait another mod registers: its id carries the mod's namespace ('voyage:Seafarer'), so it never meets ours. */
export function checkTraitDef(def) {
  if (def === null || typeof def !== 'object') return 'trait must be an object';
  if (typeof def.id !== 'string' || !/^[A-Za-z0-9_]+:[A-Za-z0-9_]+$/.test(def.id)) return 'trait id must be namespace:Name';
  if (!TRAIT_KINDS.includes(def.kind)) return 'trait kind must be good, mixed or bad';
  if (typeof def.media !== 'string' || def.media === '') return 'trait media must be a URL';
  for (const key of ['name', 'effect', 'lasts']) {
    if (typeof def[key] !== 'string' && typeof def[key] !== 'function') return `trait ${key} must be a string or function`;
  }
  if (def.effectAfter !== undefined && typeof def.effectAfter !== 'string' && typeof def.effectAfter !== 'function') return 'trait effectAfter must be a string or function';
  if (def.effects !== undefined && (def.effects === null || (typeof def.effects !== 'object' && typeof def.effects !== 'function'))) return 'trait effects must be an object or function';
  return undefined;
}

/**
 * The same view for event payloads, where most listeners read only `id` (Voyage's per-action one does, about 400k
 * times in a 24 h catch-up): the fields are copied at once, as folkView's, except the looked-up `status`, `maxHp`,
 * `mastery` and `portrait`, which are worked out on their first read and kept. `find` holds { status, maxHp, mastery,
 * portrait }, each a function of nothing. Read those inside the listener: a view kept for later shows them as they
 * were when first read.
 */
export function lazyFolkView(folk, find) {
  const once = (fn) => {
    let done = false;
    let value;
    return () => {
      if (!done) { value = fn(); done = true; }
      return value;
    };
  };
  const status = once(() => find.status?.());
  const maxHp = once(() => find.maxHp?.());
  const mastery = once(() => find.mastery?.());
  const portrait = once(() => find.portrait?.());
  return Object.freeze({
    id: folk.id,
    name: folk.name,
    tier: folk.tier,
    slot: folk.slot,
    skillId: folk.skillId,
    job: folk.job ?? null,
    supplies: folk.supplies ?? null,
    get status() { return status(); },
    place: placeCopy(folk.place),
    travel: folk.travel,
    hp: folk.hp,
    get maxHp() { return maxHp(); },
    get portrait() { return portrait(); },
    traits: Object.freeze((folk.traitState?.traits ?? []).map((t) => t.id)),
    get mastery() { return mastery(); },
  });
}

/** A frozen copy of plain data, all the way down; the game's own objects inside it (an item) are passed as they are. */
export function plainCopy(x) {
  if (Array.isArray(x)) return Object.freeze(x.map(plainCopy));
  if (x === null || typeof x !== 'object' || Object.getPrototypeOf(x) !== Object.prototype) return x;
  return Object.freeze(Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plainCopy(v)])));
}

/** What a payload carries of the mod's own records: another mod's change to one must never reach the save. */
const COPIED = Object.freeze(['commission', 'order', 'reward', 'lost', 'trait']);

/** Event payloads with every Folk record swapped for its view, and the mod's own records as copies. */
function viewPayload(payload, view, elderView) {
  if (payload === null || typeof payload !== 'object') return payload;
  const out = { ...payload };
  if (payload.folk !== null && typeof payload.folk === 'object' && typeof payload.folk.id === 'string') out.folk = view(payload.folk);
  if (payload.receiver !== null && typeof payload.receiver === 'object' && typeof payload.receiver.id === 'string') out.receiver = view(payload.receiver);
  for (const key of COPIED) if (payload[key] !== undefined) out[key] = plainCopy(payload[key]);
  if (Array.isArray(payload.folks)) out.folks = payload.folks.map(view);
  if (elderView !== undefined && payload.elder !== null && typeof payload.elder === 'object') out.elder = elderView(payload.elder);
  return Object.freeze(out);
}

/**
 * A read-only view of a Guild Elder (v16): { id, name, skillId, path, chair (true while it holds its skill's chair),
 * portrait }. Elders are not crew: they work nothing and never appear in folks().
 */
export function elderView(elder, { chair = false, portrait } = {}) {
  return Object.freeze({ id: elder.id, name: elder.name, skillId: elder.skillId, path: elder.path, chair, portrait });
}

/**
 * The numbers other mods write about (v7, build .136; Voyage's journal typed them): promotion's Hiring level, the
 * mastery each rank asks, the share of the next hire price a promotion costs, the Shift Slot caps by licence.
 * `rules` is { promotion: { level, mastery: { Junior... }, costRate }, slotCaps: { Newbie... } } from the rule modules.
 * Build .147 adds `tiers` ({ hireBase, wages, produceRates, hiringXPPerHour, qualification }, each by tier, Newbie
 * first) and `levels` ({ workOrders, marks, marksShare, crewBonus: { per, max, topLevel, topMax }, severance: [[level, rate], ...],
 * qualificationLowering }); rules() hands them on only when given, so a caller tells an older Worker Folks by their
 * absence.
 */
export function createApi({ getHiring, model, pricing, rules, getBackup, version = API_VERSION }) {
  const { normalizePlace, samePlace, TRAVEL } = model;
  const hiring = () => getHiring();
  const view = (folk) => folkView(folk, hiring().statusOf(folk), hiring().health?.maxHpOf(folk), () => hiring().portraitOf?.(folk) ?? hiring().portrait?.(folk.tier), hiring().masteryLevelOf?.(folk));
  /** An event payload's view: the same fields, the costly ones found when read (see lazyFolkView). */
  const eventView = (folk) => lazyFolkView(folk, {
    status: () => hiring().statusOf(folk),
    maxHp: () => hiring().health?.maxHpOf(folk),
    mastery: () => hiring().masteryLevelOf?.(folk),
    portrait: () => hiring().portraitOf?.(folk) ?? hiring().portrait?.(folk.tier),
  });
  /** The room's calls (v10) go to room.mjs; an unknown Folk, or no room module, answers undefined. */
  const roomCall = (id, fn) => {
    const folk = record(id);
    const room = hiring().room;
    return folk === undefined || room === undefined ? undefined : fn(room, folk);
  };
  const skillById = (skillId) => hiring().delegableSkills.find((s) => s.id === skillId);
  const elderOf = (elder) => elderView(elder, {
    chair: hiring().crew.elderSkills?.[elder.skillId]?.chair === elder.id,
    portrait: hiring().elderPortrait?.(elder) ?? hiring().portrait?.('Expert'),
  });
  const record = (id) => hiring().crew.byId(id);
  /** `hire`'s checks, in its order; the price a share of the Shop's, never under HIRE_SHARE_MIN of it. */
  const canHire = (tier, share) => {
    const h = hiring();
    const part = Number.isFinite(share) ? Math.min(1, Math.max(HIRE_SHARE_MIN, share)) : 1;
    const full = model.TIERS.includes(tier) && pricing !== undefined ? pricing.hirePrice(tier, h.crew.countByTier(tier)) : undefined;
    const price = full === undefined ? undefined : Math.ceil(full * part);
    if (price === undefined) return Object.freeze({ ok: false, refused: 'tier' });
    if (h.hasLicence?.(tier) !== true) return Object.freeze({ ok: false, refused: 'licence', price });
    if (h.crew.freeSlot({ limit: h.folkCap }) < 0) return Object.freeze({ ok: false, refused: 'full', price });
    const gp = h.game?.gp;
    if (gp === undefined || !(gp.amount >= price)) return Object.freeze({ ok: false, refused: 'gp', price });
    return Object.freeze({ ok: true, price });
  };
  const moved = (folk, from) => {
    // A trait's effects may follow the Folk's hex (v5): its own table is built again, not every Folk's. A walk moves its
    // Folk a hex every few game minutes, and each move used to rebuild every working Folk's table and, through
    // crewChanged, redraw every skill's Worker box. What shows a Folk's place or its refusals listens to folkMoved.
    hiring().invalidateFolkTable?.(folk);
    hiring().events.emit('folkMoved', { folk, from: placeCopy(from.place), fromTravel: from.travel });
  };
  /** The backup's calls (v8) go to its module, loaded after this API is made; without it: 'unavailable'. */
  const UNAVAILABLE = Object.freeze({ ok: false, why: 'unavailable' });
  const backupCall = async (name, arg) => {
    const b = getBackup?.();
    if (typeof b?.[name] !== 'function' || hiring() === undefined) return UNAVAILABLE;
    return b[name](arg);
  };
  return Object.freeze({
    version,
    /** The hiring rules as numbers (v7): { promotionLevel, masteryGates: [20, 40, 60, 80], promotionCostRate, slotCaps: [2, 4, 7, 10] } (finite caps only). */
    rules: () => Object.freeze({
      promotionLevel: rules?.promotion?.level,
      masteryGates: Object.freeze(Object.values(rules?.promotion?.mastery ?? {})),
      promotionCostRate: rules?.promotion?.costRate,
      slotCaps: Object.freeze(Object.values(rules?.slotCaps ?? {}).filter((n) => Number.isFinite(n))),
      ...tierRules(rules?.tiers),
      ...levelRules(rules?.levels),
    }),
    folks: () => hiring().crew.all.map(view),
    /**
     * The Guild Elders (v16), in the order they retired: retired Foremen, each in its old skill's chair or gallery. The
     * events `elderRetired` { elder, folk, seat: 'chair' | 'gallery' } and `elderLesson` { folk, elder, skillId, trait,
     * lessons, offline } carry the same view as `elder`.
     */
    elders: () => (hiring().crew.elders ?? []).map(elderOf),
    folkById: (id) => {
      const folk = record(id);
      return folk === undefined ? undefined : view(folk);
    },
    placeOf: (id) => placeCopy(record(id)?.place),
    /**
     * Puts a Folk on a hex { q, r } (null: no place). Since v17 a hex may carry `m: 'abyss'` (Voyage's Abyss map); no `m`
     * is the world map, and any other `m` is dropped. False for an unknown Folk or a hex that is not plain integers.
     */
    setPlace: (id, hex) => {
      const folk = record(id);
      if (folk === undefined) return false;
      const place = hex === null ? null : normalizePlace(hex);
      if (hex !== null && place === null) return false;
      const same = place === null ? folk.place === null : samePlace(folk.place, place);
      if (same) return true;
      const from = { place: folk.place, travel: folk.travel };
      folk.place = place;
      moved(folk, from);
      return true;
    },
    travelOf: (id) => record(id)?.travel,
    /**
     * 'idle' (stays on its place), 'with' (goes along with the player) or 'walking' (on its way alone, v4). A Folk that
     * leaves its place stops its work (v3): it is unassigned, and a move waiting for it in a Worker box is dropped.
     */
    setTravel: (id, travel) => {
      const folk = record(id);
      if (folk === undefined || !TRAVEL.includes(travel)) return false;
      if (folk.travel === travel) return true;
      const from = { place: folk.place, travel: folk.travel };
      if (travel !== 'idle') {
        hiring().pending.forEach((pendingId, skill) => { if (pendingId === id) hiring().clearPending(skill); });
        if (folk.skillId !== null) hiring().crew.assign(id, null);
      }
      folk.travel = travel;
      moved(folk, from);
      return true;
    },
    /** The skills a Folk can be given: [{ id, name, holder }] (`holder`: the Folk on it, or null) (v3). */
    skills: () => Object.freeze(hiring().delegableSkills.map((s) => Object.freeze({ id: s.id, name: s.name, holder: hiring().crew.bySkill(s.id)?.id ?? null }))),
    /**
     * Gives a Folk a skill as the Worker box does, guards included (null: takes its skill away). False when refused, or
     * for an unknown Folk or skill (v3).
     */
    assign: (id, skillId) => {
      const folk = record(id);
      if (folk === undefined) return false;
      if (skillId === null) return folk.skillId === null ? true : hiring().crew.assign(id, null) !== false;
      const skill = skillById(skillId);
      if (skill === undefined) return false;
      return hiring().setWorker(skill, id) !== false;
    },
    /**
     * Whether `assign(id, skillId)` would go through, without doing it (v14): { ok, why, reason }. `why` is null when
     * it would, else 'folk' (no such Folk, or a dead one's slot), 'skill' (not one a Folk can take) or 'refused' (this
     * mod's rules or another mod's guard), and then `reason` is the line the player would see. Taking a skill away
     * (null) or the skill it already has is always ok for a known Folk. assign itself still answers only true / false.
     */
    canAssign: (id, skillId) => {
      const folk = record(id);
      if (folk === undefined) return Object.freeze({ ok: false, why: 'folk', reason: '' });
      if (skillId === null || folk.skillId === skillId) return ASSIGN_OK;
      const skill = skillById(skillId);
      if (skill === undefined) return Object.freeze({ ok: false, why: 'skill', reason: '' });
      const reason = hiring().refusal('staff', { action: 'assign', folk, skillId, skill });
      return reason === '' ? ASSIGN_OK : Object.freeze({ ok: false, why: 'refused', reason });
    },
    /**
     * Hurts a Folk by `amount` HP; it can't eat against it, and it dies at zero as from any other harm. `cause` names
     * the death ('hunger'). Returns { hp, dead }, or undefined for an unknown Folk (v3).
     */
    hurt: (id, amount, { cause } = {}) => {
      const folk = record(id);
      const health = hiring().health;
      if (folk === undefined || health === undefined) return undefined;
      const dead = health.damage(folk, amount, { eat: false, cause });
      return Object.freeze({ hp: dead ? 0 : health.hpOf(folk), dead });
    },
    /**
     * Heals a Folk by `hp` (v13), up to its max HP; `cause` ('rest', 'food') names it in the log. A Folk not in the crew
     * (dead, its slot frozen) gets nothing. Returns its HP after, or undefined for an unknown Folk. The pair of `hurt`.
     */
    heal: (id, hp, { cause } = {}) => {
      const folk = record(id);
      const health = hiring().health;
      if (folk === undefined || health === undefined) return undefined;
      return health.heal(folk, hp, { cause });
    },
    /**
     * The death keeper (v13): another mod that keeps what a Folk dying on the road had (Voyage's cairns). `def`:
     * { keep(folkView, { gear: [{ slot, itemId, qty }], room: { haul, stock, town: [{ itemId, qty }] }, purse:
     * [{ currencyId, amount }], cause }) → true when it took everything, textFor(folkId) → the frozen slot's line ('' for
     * none), heldIds?() → the item ids its cairns hold }. Asked only for a Folk with travel 'walking'. When keep answers
     * true, nothing goes to your bank and nothing is listed as lost; the slot still freezes for 24 h and the death is
     * still told. textFor is asked each time the line is drawn, so it follows the language; nothing of it is saved.
     * One keeper at a time. Returns the function that removes it.
     */
    registerDeathKeeper: (def) => {
      if (def === null || typeof def !== 'object' || typeof def.keep !== 'function') throw new Error('death keeper needs keep()');
      if (def.textFor !== undefined && typeof def.textFor !== 'function') throw new Error('death keeper textFor must be a function');
      if (def.heldIds !== undefined && typeof def.heldIds !== 'function') throw new Error('death keeper heldIds must be a function');
      const health = hiring().health;
      if (health === undefined) throw new Error('health is not loaded');
      const freeze = (things) => Object.freeze({
        gear: Object.freeze(things.gear.map((e) => Object.freeze(e))),
        room: Object.freeze(Object.fromEntries(Object.entries(things.room).map(([k, list]) => [k, Object.freeze(list.map((e) => Object.freeze(e)))]))),
        purse: Object.freeze(things.purse.map((e) => Object.freeze(e))),
        cause: things.cause,
      });
      return health.setKeeper({ keep: (folk, things) => def.keep(view(folk), freeze(things)), textFor: def.textFor, heldIds: def.heldIds });
    },
    /**
     * A band's raid toward a debt (v13): takes up to `valueGp` of sale value from `{ folk: id }`'s room or
     * `{ depot: id }`: purse GP first, then the dearest haul stacks, then stock, then town goods; never gear; whole items,
     * never past `valueGp`. What it takes is gone. { taken: [{ itemId, qty }], gp } with gp the value taken; undefined
     * for an unknown place.
     */
    raidRoom: (target, valueGp) => hiring().carry?.raid(target, valueGp),
    /**
     * Registers a moment (v13): a short question a Folk brings you, with up to three answers. `def`: { id
     * ('namespace:Name'), weight (relative to every other moment, default 1), fits(folkView) → may this Folk bring it
     * now, text(folkView) → the question, answers: [{ id, label(folkView), why?(folkView) → '' or why it can't be
     * picked now (shown on hover and in a toast), apply(folkView, { offline }) }], defaultAnswer (taken when it runs
     * out), expiresMs? (game time it stays open, 48 h by default) }. text and label return finished strings (strings are
     * fine too). Worker Folks keeps the pace (one open moment per Folk, a crew-wide gap) and the save. A moment never
     * holds a walk. One saved while its mod is off waits for it; one that runs out unregistered is dropped. Returns the
     * function that removes it.
     */
    registerMoment: (def) => {
      const moments = hiring().moments;
      if (moments === undefined) throw new Error('moments are not loaded');
      return moments.register(def, view);
    },
    /**
     * Queues an item for the "While you were away" popup (v13): { id, title (string or function), open() → a promise
     * that resolves when its own board closes }. Opened after the game's Welcome Back and Worker Folks' own moments, in
     * the order pushed; the same id again replaces the waiting one. Returns false for a bad item.
     */
    awayQueue: (item) => hiring().moments?.awayPush(item) === true,
    /** Subscribes to a Worker Folks event; payloads carry Folk views. Returns the function that unsubscribes. */
    on: (name, fn) => {
      if (typeof fn !== 'function') throw new Error('listener must be a function');
      return hiring().events.on(name, (payload) => fn(viewPayload(payload, eventView, elderOf)));
    },
    /** kind 'staff' | 'work' | 'gear'; fn(request) returns undefined or { reason }. Requests carry Folk views. */
    registerGuard: (kind, fn) => {
      if (typeof fn !== 'function') throw new Error('guard must be a function');
      const off = hiring().guards.register(kind, fn);
      hiring().refreshGuarded();
      return () => { off(); hiring().refreshGuarded(); };
    },
    /**
     * Registers a job (v11): a Folk assignment that is not a skill. `def`: { id ('namespace:Name'), name, media (strings
     * or functions), everyMs(folkView) → ms between looks, work(folkView, ms, { offline }) → '' when it worked or the
     * reason it waits (shown on the card; the wage runs either way), unlocked() → boolean, lockText() → why not yet,
     * refusal(folkView) → '' or why this Folk can't take it, describe(folkView) → lines for the card's tooltip,
     * travels: true when it works wherever the Folk is, along with the player too (else the Folk stays put for it),
     * badge(folkView) → the card's blue pill (how often it looks, say), effects(folkView) → the line under it (strings,
     * or { before, value, after }) }. A 'work' guard refusing { folk, jobId } holds the job off: no slot, no wage. The
     * job takes a Shift Slot and its Folk's tier wage for its time; the Folk earns Hiring XP and mastery as on a skill.
     * Its card lists it in the Job picker. Since v12: `working(folkView)` is the card's line while it works and doesn't
     * wait (without it, the Quartermaster's general line); `shared: true` lets several Folks hold it; `roomScale` (a number
     * from 1 up) makes the Folk's room that many times its size while on the job and the Folk a carrier, whose stock
     * stays aboard when it is collected and who moves goods with the carry calls. Register it before the first game
     * tick of a load: a Folk whose job is not registered then sends its stock home. Since v15: `learnsOnlyWorking: true`
     * pays a look that waits but gives it no Hiring XP and no Folk mastery (a ship's duty learns at sea, not in port).
     * Returns the function that removes it.
     */
    registerJob: (def) => {
      if (def === null || typeof def !== 'object' || typeof def.id !== 'string' || !/^[A-Za-z0-9_]+:[A-Za-z0-9_]+$/.test(def.id)) throw new Error('job id must be namespace:Name');
      const jobs = hiring().jobs;
      if (jobs === undefined) throw new Error('jobs are not loaded');
      const wrap = (fn) => (typeof fn === 'function' ? (folk, ...rest) => fn(view(folk), ...rest) : undefined);
      const kind = jobs.register({ ...def, everyMs: wrap(def.everyMs), work: wrap(def.work), refusal: wrap(def.refusal), describe: wrap(def.describe), working: wrap(def.working), badge: wrap(def.badge), effects: wrap(def.effects) });
      // Registered again since: the old function leaves the new job alone.
      return () => (jobs.kind(def.id) === kind ? jobs.unregister(def.id) : false);
    },
    /**
     * Every job, with the Folks on it: [{ id, name, holder, holders }] (v11; `holders`, every Folk id on it, since v12;
     * `holder` the first, or null).
     */
    jobs: () => Object.freeze((hiring().jobs?.all ?? []).map((k) => {
      const holders = hiring().crew.holdersOf(k.id).map((f) => f.id);
      return Object.freeze({ id: k.id, name: k.name, holder: holders[0] ?? null, holders: Object.freeze(holders) });
    })),
    /** Supply lines (v11): [{ supplierId, receiverId }] for every Folk that supplies another. */
    supplyLinks: () => Object.freeze(hiring().crew.links.map((l) => Object.freeze({ ...l }))),
    /**
     * Sets who a Folk supplies as its card does, refusals included (null: none): from Hiring 60, a receiver whose recipe
     * uses what it makes and has no other supplier for it, and no staff guard refusing { action: 'link', folk,
     * receiverId }. False when refused or unknown (v11).
     */
    setSupply: (id, receiverId) => {
      const folk = record(id);
      const supply = hiring().supply;
      if (folk === undefined || supply === undefined) return false;
      if (receiverId !== null && record(receiverId) === undefined) return false;
      return supply.set(folk, receiverId) === true;
    },
    /** Gives a Folk a job as its card does, refusals included (null: none). False when refused or unknown (v11). */
    setJob: (id, jobId) => {
      const folk = record(id);
      const jobs = hiring().jobs;
      if (folk === undefined || jobs === undefined) return false;
      if (jobId !== null && jobs.kind(jobId) === undefined) return false;
      return jobs.set(folk, jobId) === true;
    },
    /** The Folk a start of this skill goes to now (it runs it, or would be given it), or undefined: the player (v2). */
    workerOf: (skillId) => {
      const skill = hiring().game?.skills?.getObjectByID(skillId);
      const folk = skill === undefined ? undefined : hiring().actorFor(skill);
      return folk === undefined ? undefined : view(folk);
    },
    /**
     * The Folk a start of this skill goes to now, only where it is (v9): { id, place, travel }, or undefined for the
     * player. For calls made on every action: workerOf builds a whole view (~6 µs), this reads three fields.
     */
    actorOf: (skillId) => {
      const skill = hiring().game?.skills?.getObjectByID(skillId);
      const folk = skill === undefined ? undefined : hiring().actorFor(skill);
      return folk === undefined ? undefined : Object.freeze({ id: folk.id, place: placeCopy(folk.place), travel: folk.travel });
    },
    /**
     * True when a start of this action is the Folks' to answer, so a mod's own start check should pass it on (v12): a
     * Folk holds the skill or waits to move onto it, and the player is not taking it back. Such a start never reaches
     * the game as the player's. Reads only.
     */
    startGoesToFolk: (action) => hiring().startGoesToFolk?.(action) === true,
    /** fn(folkView) returns the card's and the Worker box's line for where the Folk is ('' for none) (v2). */
    registerLocationText: (fn) => {
      if (typeof fn !== 'function') throw new Error('location text must be a function');
      hiring().locationText = fn;
      hiring().refreshGuarded();
      return () => { if (hiring().locationText === fn) hiring().locationText = undefined; hiring().refreshGuarded(); };
    },
    /**
     * Registers another mod's trait (v5): { id: 'namespace:Name', kind: 'good' | 'mixed' | 'bad', media (URL), name,
     * effect, lasts, effectAfter?, effects? }, texts as strings or functions read when shown. It shares the four slots
     * and Forget; the mod counts it, teaches it with `earnTrait`, fades it with `dropTrait` and applies its own
     * effects. `effects` are the ones Worker Folks applies (interval, xp, preservation, doubling, masteryXP, wage, in
     * percent, at most ±50): an object, or a function of { id, skillId, place } read when the Folk's table is built.
     * Returns the function that unregisters it.
     */
    registerTrait: (def) => {
      const problem = checkTraitDef(def);
      if (problem !== undefined) throw new Error(problem);
      const h = hiring();
      if (h.outsideTraits === undefined) h.outsideTraits = new Map();
      const entry = Object.freeze({ kind: def.kind, media: def.media, name: def.name, effect: def.effect, effectAfter: def.effectAfter, lasts: def.lasts, effects: def.effects });
      h.outsideTraits.set(def.id, entry);
      h.invalidateFolkTables?.();
      if (h.renderQueue !== undefined) h.renderQueue.folks = true;
      return () => {
        if (h.outsideTraits?.get(def.id) !== entry) return;
        h.outsideTraits.delete(def.id);
        h.invalidateFolkTables?.();
        if (h.renderQueue !== undefined) h.renderQueue.folks = true;
      };
    },
    /**
     * A Folk learns a registered trait (v5): an open slot, or the queue when they are full, with the usual notice and
     * a `folkTrait` event. False for an unknown Folk, a trait not registered, or one it already has.
     */
    earnTrait: (id, traitId) => {
      const folk = record(id);
      return folk !== undefined && hiring().traits?.earn(folk, traitId) === true;
    },
    /** A Folk's registered trait fades (v5), held or waiting; the queue moves up. False when it doesn't have it. */
    dropTrait: (id, traitId) => {
      const folk = record(id);
      return folk !== undefined && hiring().traits?.drop(folk, traitId) === true;
    },
    /** The trait ids a Folk holds and waits on: { held, waiting } (v5), or undefined for an unknown Folk. */
    traitsOf: (id) => {
      const folk = record(id);
      const ids = folk === undefined ? undefined : hiring().traits?.idsOf(folk);
      return ids === undefined ? undefined : Object.freeze({ held: Object.freeze(ids.held), waiting: Object.freeze(ids.waiting) });
    },
    /** What one more Folk of `tier` costs now (v6), as the Shop prices it; undefined for an unknown tier. */
    hirePrice: (tier) => (model.TIERS.includes(tier) && pricing !== undefined ? pricing.hirePrice(tier, hiring().crew.countByTier(tier)) : undefined),
    /**
     * Whether a Folk of `tier` could be hired outside the Shop now (v7), on `hire`'s terms: { ok: true, price } or
     * { ok: false, refused: 'tier' | 'licence' | 'full' | 'gp', price }, checked in that order. `share` as in `hire`.
     */
    canHire: (tier, { share = 1 } = {}) => canHire(tier, share),
    /**
     * Hires a Folk of `tier` outside the Shop (v6: Voyage's stowaway) on the Shop's terms: its licence, a free crew slot
     * and the hire price in GP, paid here; `share` of it when the caller offers a bargain (at least HIRE_SHARE_MIN, v7:
     * never a free Folk), rounded up. It counts as a hire all the same: the next one costs more. `name` is kept;
     * `travel` 'with' puts it with the player at once. Returns { folk, price } or { refused: 'tier' | 'licence' |
     * 'full' | 'gp' }. Staff guards are not asked: the caller is the guard.
     */
    hire: (tier, { name, travel = 'idle', source = 'api', share = 1 } = {}) => {
      const h = hiring();
      const can = canHire(tier, share);
      if (!can.ok || !TRAVEL.includes(travel)) return Object.freeze({ refused: !can.ok ? can.refused : 'tier' });
      const price = can.price;
      const gp = h.game?.gp;
      const folk = h.crew.hire(tier, { name: typeof name === 'string' && name !== '' ? name : undefined, source, limit: h.folkCap, paid: price });
      if (folk === null) return Object.freeze({ refused: 'full' });
      gp.remove(price);
      if (travel !== 'idle') {
        const from = { place: folk.place, travel: folk.travel };
        folk.travel = travel;
        moved(folk, from);
      }
      return Object.freeze({ folk: view(folk), price });
    },
    /**
     * Worker Folks' backup (v8), for one backup of Worker Folks and the caller's mod. `backup()` resolves to
     * { ok: true, code, summary }: the FOLKS-BACKUP code, versioned on its own, to carry unchanged; `summary` is
     * { name, at, mod, build, mode, level, folks, itemKinds, buys, buildings, pets }.
     */
    backup: () => backupCall('backup'),
    /**
     * What restoring `code` would do now (v8): { ok: true, summary, keepsBoards, replaces, sections }. `sections` are
     * Worker Folks' confirm bands, [{ head, warn, body }], each body line a text, { html } (escaped already) or
     * { rows: [[label, value, media?]] }; `warn` marks what is lost; `replaces` is true when any band warns;
     * `keepsBoards` when the crew lived on and keeps its Work Orders and commissions. Refused: { ok: false, why }, why
     * 'empty' | 'notCode' | 'voyage' | 'broken' | 'checksum' | 'format' | 'newer' | 'record' | 'cantUnzip' |
     * 'unavailable'.
     */
    restorePlan: (code) => backupCall('restorePlan', code),
    /**
     * Restores `code` (v8) with no save and no reload, the game loop stopped: restore Worker Folks first, then the
     * caller's own part, then save and reload once. { ok: true, summary } or { ok: false, why } as restorePlan's, or
     * 'failed': it broke part way and nothing was saved, so reload without saving.
     */
    restore: (code) => backupCall('restore', code),
    /**
     * Whether a Folk may work a skill now (v10): { ok, needs }, `needs` the level of yours its tier asks for (Alt.
     * Magic: Magic), standard levels only; with the Qualification setting off, ok is always true. undefined for an
     * unknown Folk or skill. Since v15 any skill of the game with a level, combat ones too (Voyage's Gunner asks for
     * Ranged), by the same tier rule; a Folk still works only the skills it can hold.
     */
    qualifies: (id, skillId) => {
      const folk = record(id);
      const skill = skillById(skillId) ?? hiring().anySkill?.(skillId);
      const q = folk === undefined || skill === undefined ? undefined : hiring().qualification?.check(folk, skill);
      return q === undefined ? undefined : Object.freeze({ ok: q.ok, needs: q.needs });
    },
    /**
     * The haul (v10). fn(folkView) answers where that Folk's goods go: 'bank' (as today) or 'room' (everything it makes
     * waits in its room and its purse, its inputs come only from its stock; it stops "Haul full" or "Out of inputs" and
     * its wages keep running while stopped). Anything else reads 'bank'. One hook at a time; none means 'bank' for
     * every Folk. The answer is kept per Folk and asked again on folkMoved, a load and refreshBankAccess(). Returns
     * the function that removes it. Since v11 it may answer { access: 'room', depot: id } for a Folk sharing a
     * registered tent depot (registerDepot): its goods fill its own room, then the depot; its inputs come from its
     * stock, then the depot's. A depot id not registered: its own room only.
     */
    registerBankAccess: (fn) => {
      if (typeof fn !== 'function') throw new Error('bank access must be a function');
      const h = hiring();
      // Kept on the skill, as the location text is, so it holds whichever mod loads first; room.mjs reads it.
      const hook = (folk) => fn(view(folk));
      h.accessHook = hook;
      h.room?.refreshAccess();
      return () => {
        if (h.accessHook !== hook) return;
        h.accessHook = undefined;
        h.room?.refreshAccess();
      };
    },
    /** Asks the haul's hook again for one Folk (by id) or every Folk: call when its answer may change without a move. */
    refreshBankAccess: (id) => {
      const room = hiring().room;
      if (room === undefined) return;
      if (id === undefined) room.refreshAccess();
      else if (record(id) !== undefined) room.refreshAccess(record(id));
    },
    /** 'bank' or 'room' for this Folk now (v10), undefined for an unknown Folk. */
    accessOf: (id) => roomCall(id, (room, folk) => room.accessOf(folk)),
    /**
     * A Folk's room (v10), frozen: { sizeMs, usedMs, haul, stock, town, purse, state, access }. haul / stock / town are
     * [{ itemId, qty, ms }] (town: a Township commission's goods, not yours to move), purse [{ currencyId, amount }],
     * state 'ok' | 'full' | 'dry', access 'bank' | 'room', depot the shared depot's id or null (v11).
     */
    room: (id) => roomCall(id, (room, folk) => room.roomOf(folk)),
    /**
     * Collects a Folk's room (v10): what it made and its purse go to your bank (found, as new items are) and your
     * currencies, and, while its own-stock switch is off, stock its current recipe can't use. A "Haul full" Folk with
     * space again starts again. { items: [{ itemId, qty }], left: [...] (no free bank slot: still held), purse:
     * [{ currencyId, amount }] }.
     */
    collect: (id) => roomCall(id, (room, folk) => room.collect(folk)),
    /** What a Restock would take from your bank now (v10): { items: [{ itemId, qty, have }], freeMs, actions }. */
    restockPlan: (id) => roomCall(id, (room, folk) => room.restockPlanOf(folk)),
    /**
     * Restocks a Folk's free room with its current recipe's inputs from your bank (v10), at most `maxActions`
     * actions' worth, and starts an "Out of inputs" Folk again. { ok: true, actions, items: [{ itemId, qty }] } or
     * { ok: false, why: 'noStock' | 'noSkill' | 'noInputs' | 'noRoom' | 'noBank' }. Not asked of the staff guards: the
     * caller is the guard.
     */
    restock: (id, { maxActions = Infinity } = {}) => roomCall(id, (room, folk) => Object.freeze(room.restockResult(folk, maxActions, { guard: false }))),
    /**
     * Empties a Folk's room to the bank (v10), or every Folk's with no id: its haul and purse, and its stock unless its
     * own-stock switch is on (`inputs: true` sends that stock too). A commission's goods stay. With an id:
     * { items, left, purse } as collect; without: [{ id, items, left, purse }].
     */
    emptyToBank: (id, { inputs = false } = {}) => {
      const room = hiring().room;
      if (room === undefined) return undefined;
      if (id === undefined || id === null) return Object.freeze(hiring().crew.all.map((folk) => Object.freeze({ id: folk.id, ...room.emptyToBank(folk, { inputs }) })));
      const folk = record(id);
      return folk === undefined ? undefined : room.emptyToBank(folk, { inputs });
    },
    /**
     * Tent depots (v11): a shared room kept by your id, sized in hours of work (48 by default). Register every standing
     * one on each character load (before offline progress); one not registered again is emptied to the bank once the
     * game is up. Its Folks are those your bank-access hook answers { access: 'room', depot: id } for.
     */
    registerDepot: (id, opts = {}) => hiring().depots?.register(id, opts) === true,
    /**
     * The depot is gone (the tent struck): everything in it to the bank; what the bank can't take yet waits and goes
     * as space comes. { items, left, purse } as emptyToBank.
     */
    dropDepot: (id) => hiring().depots?.drop(id),
    /**
     * A depot, frozen: { id, name, sizeMs, usedMs, haul, stock, members, state }; haul (what its Folks made) and stock
     * (inputs for them) are [{ itemId, qty, ms }], members Folk ids, state 'ok' | 'full' | 'unregistered' | 'dropped'.
     * undefined for an unknown id.
     */
    depot: (id) => hiring().depots?.view(id),
    /** What its Folks made, and stock none of their recipes uses now, to the bank. { items, left, purse }. */
    collectDepot: (id) => hiring().depots?.collect(id),
    /**
     * Restock all at the depot: each member with a recipe gets an equal share of the free hours in its inputs, from the
     * bank. { ok: true, members: [{ folkId, actions, items }], items } or { ok: false, why } ('unknown' | 'noMembers' |
     * 'noRoom' | 'noBank'). Members stopped for want of inputs start again. Your staff guard is not asked.
     */
    restockDepot: (id) => hiring().depots?.restock(id),
    /** Everything in the depot to the bank, the depot staying up. { items, left, purse }. */
    emptyDepot: (id) => hiring().depots?.empty(id),
    /**
     * Carriers (v12): a Folk on a job with a roomScale moves goods in its own room. Each call is one whole move and
     * answers undefined for an unknown Folk or place, or a Folk not on such a job. A place is { folk: id } or
     * { depot: id }. carryTake takes what the place made, up to the carrier's free room and `maxMs`: `only` (item ids)
     * limits it. A Folk's commission goods come first, on the carrier's town side, unless the Folk is on its own run.
     * `forReceiver` (a Folk id) then puts that Folk's recipe items on the stock side; a carried line's goods for any other
     * receiver stay with their supplier. A Folk's purse comes too, unless `only` is given. { items: [{ itemId, qty, ms,
     * side }], purse: [{ currencyId, amount }], ms, freeMs }.
     */
    carryTake: (id, from, opts) => hiring().carry?.take(id, from, opts),
    /**
     * Hands the commission goods aboard to the town (v12), at a bank stop, before carryToBank: open commissions with a
     * Folk on them, soonest deadline first, paid and named as a delivery by this carrier, a story's credit staying with
     * the Folk who made them. What none wants moves to its haul side. { delivered: [{ commissionId, figure, itemId, qty,
     * done }], home: [{ itemId, qty }] }.
     */
    carryToTown: (id) => hiring().carry?.toTown(id),
    /** The carrier's haul and purse to your bank; its stock stays aboard. { items, left, purse } as collect (v12). */
    carryToBank: (id) => hiring().carry?.toBank(id),
    /**
     * What to load at the bank for these stops, [{ folk | depot }], nothing moved yet (v12). A short load or bank gives
     * every Folk the same hours. { stops: [{ folk | depot, actions, items: [{ itemId, qty }] }], take: [{ itemId, qty,
     * ms }], spare: [itemId] (aboard, no stop uses it), ms, short: 'load' | 'bank' | null }.
     */
    carryInputsPlan: (id, stops) => hiring().carry?.inputsPlan(id, stops),
    /**
     * Carries out that plan (v12): `spare` to the bank, `take` from the bank to the carrier's stock, each line cut to
     * what the bank and the load hold now. { items: [{ itemId, qty, ms }], home: [{ itemId, qty }], left: [{ itemId, qty }] }.
     */
    carryLoadInputs: (id, plan) => hiring().carry?.loadInputs(id, plan),
    /**
     * Hands a place the inputs aboard that its recipe uses, up to its free room and `maxMs`, weighed by that recipe; a
     * Folk stopped for want of them starts again; the rest rides on (v12). { items: [{ itemId, qty }], ms }.
     */
    carryGive: (id, to, opts) => hiring().carry?.give(id, to, opts),
    /**
     * How a supply line's goods travel (v12): fn(supplierView, receiverView) answers 'direct' (they reach the receiver
     * at once) or 'carried' (they wait in the supplier's room for a courier, up to its free room, the rest to your bank;
     * they count towards the receiver's Produce Rate step once they are delivered and used). Anything else reads 'direct', as
     * does no hook. One hook at a time. Kept per line and asked again on folkMoved, a load and refreshLinks(). Register
     * and settle it before offline progress. Returns the function that removes it.
     */
    registerLinkReach: (fn) => {
      if (typeof fn !== 'function') throw new Error('link reach must be a function');
      const h = hiring();
      const hook = (supplier, receiver) => fn(view(supplier), view(receiver));
      h.linkReachHook = hook;
      h.supply?.refreshLinks();
      return () => {
        if (h.linkReachHook !== hook) return;
        h.linkReachHook = undefined;
        h.supply?.refreshLinks();
      };
    },
    /** Asks the link-reach hook again for one Folk's lines (by id) or every line (v12). */
    refreshLinks: (id) => {
      const supply = hiring().supply;
      if (supply === undefined) return;
      if (id === undefined) supply.refreshLinks();
      else if (record(id) !== undefined) supply.refreshLinks(record(id));
    },
    /**
     * Which couriers call at a Folk (v12): fn(folkView) answers [{ courierId, share, faresPerHour }] or null. A Folk with
     * a courier whose job runs is served: it makes no Township run of its own and waits for that courier. List a depot's
     * members too. `share` (0 to 1) is this Folk's part of that courier; `faresPerHour` is the courier's whole fares in
     * GP. The Folk's net GP/h then counts `share` of the courier's wage and fares. One hook at a time. Returns the
     * function that removes it.
     */
    registerRouteShare: (fn) => {
      if (typeof fn !== 'function') throw new Error('route share must be a function');
      const h = hiring();
      const hook = (folk) => fn(view(folk));
      h.routeShareHook = hook;
      return () => { if (h.routeShareHook === hook) h.routeShareHook = undefined; };
    },
    /** Asks for the guarded buttons and the Shop's lines to be drawn again (call after the player moves). */
    refresh: () => hiring().refreshGuarded(),
  });
}
