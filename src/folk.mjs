// Folk record model, validation and save-root migrations. Pure: no game globals.

export const TIERS = ['Newbie', 'Junior', 'Middle', 'Senior', 'Expert'];
export const SAVE_VERSION = 15;
/** A Master's or Foreman's path (v12, round 6): the same list as src/paths-model.mjs PATH_IDS. */
export const PATH_IDS = ['Hustler', 'Steady', 'Scholar'];
/** The most steps a Folk's recipe queue holds (v11, round 5). */
export const QUEUE_MAX = 3;
/** The most saved crew plans (v11, round 5). */
export const PLANS_MAX = 5;
/** A keep list (v15): the most lines a save may bring in, the biggest amount, the restart marks and why a Folk waits. */
export const KEEP_LINES_MAX = 7;
export const KEEP_QTY_MAX = 1e9;
export const KEEP_MARKS = Object.freeze([25, 50, 75]);
export const KEEP_MARK = 50;
export const KEEP_WAITS = Object.freeze(['full', 'inputs']);
/** The levels a workshop has (v15). */
export const WORKSHOP_LEVELS = 4;
/** A moment's or job's id: the registering mod's namespace, a colon, a name ('worker_folks:DayOff', 'voyage:Ford'). */
export const NS_ID = /^[A-Za-z0-9_]+:[A-Za-z0-9_]+$/;
/**
 * A Folk's travel state: 'idle' stays on its place, 'with' goes along with the player, 'walking' is on its way somewhere
 * alone (Voyage, phase 6). Only 'idle' works.
 */
export const TRAVEL = ['idle', 'with', 'walking'];

const TIER_SET = new Set(TIERS);

/** The longest nickname the player can give a Folk. */
export const NICK_MAX = 24;
const NICK_SHAPE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .’-]*$/u;
/** More accents on one letter than any language writes: they would stack far above the line. */
const STACKED_MARKS = /\p{M}{4}/u;
/** The longest name a save or a backup code may bring in. */
const NAME_MAX = 64;

/** A typed name tidied: single spaces, trimmed, a straight apostrophe made typographic. */
export function cleanNick(text) {
  return String(text ?? '').normalize('NFC').replace(/'/g, '’').replace(/\s+/g, ' ').trim();
}

/**
 * What is wrong with a nickname: 'empty', 'long', 'chars', 'reserved', 'taken', or null when it is fine. Letters of any language,
 * digits, spaces, hyphens, full stops and apostrophes only, because a Folk's name goes into popup markup as it is.
 */
export function nickProblem(text, takenNames = [], reserved = []) {
  const nick = cleanNick(text);
  if (nick === '') return 'empty';
  if ([...nick].length > NICK_MAX) return 'long';
  if (!NICK_SHAPE.test(nick) || STACKED_MARKS.test(nick)) return 'chars';
  const low = nick.toLocaleLowerCase();
  if (reserved.some((n) => cleanNick(n).toLocaleLowerCase() === low)) return 'reserved';
  return takenNames.some((n) => cleanNick(n).toLocaleLowerCase() === low) ? 'taken' : null;
}

/** How many of each part a Folk's face can pick from. */
export const LOOK_PARTS = Object.freeze({ skin: 9, hair: 8, hairColor: 9, beard: 5, extra: 4 });
export const LOOK_COLORS = 8;
export const LOOK_MARKS = Object.freeze(['mastery', 'anchor', 'service', 'armband', 'scar', 'patch']);
export const LOOK_GEAR = Object.freeze(['hardhat', 'apron', 'ledger', 'charter', 'whistle', 'bell']);

/**
 * A face the player chose, or undefined when the save holds none that fits. Only an edited Folk has one: the others get
 * a lasting face from their id. `hide` lists earned marks kept off the portrait.
 */
export function normalizeLook(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const look = {};
  for (const [key, size] of Object.entries(LOOK_PARTS)) {
    if (!Number.isInteger(raw[key]) || raw[key] < 0 || raw[key] >= size) return undefined;
    look[key] = raw[key];
  }
  look.color = Number.isInteger(raw.color) && raw.color >= 0 && raw.color < LOOK_COLORS ? raw.color : -1;
  look.colorAt = raw.colorAt === 'band' ? 'band' : 'scarf';
  const hide = Array.isArray(raw.hide) ? [...LOOK_MARKS, ...LOOK_GEAR].filter((id) => raw.hide.includes(id)) : [];
  if (hide.length > 0) look.hide = hide;
  return look;
}

/**
 * The counts behind a Folk's earned marks, only those above zero: `ms` worked, `close` calls, `trips` home from travel
 * with you, and `from`, the hex a trip under way began on. undefined when there is nothing to keep.
 */
export function normalizeMarks(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = {};
  if (typeof raw.ms === 'number' && Number.isFinite(raw.ms) && raw.ms > 0) out.ms = raw.ms;
  if (Number.isInteger(raw.close) && raw.close > 0) out.close = raw.close;
  if (Number.isInteger(raw.trips) && raw.trips > 0) out.trips = raw.trips;
  const from = normalizePlace(raw.from ?? null);
  if (from !== null) out.from = from;
  return Object.keys(out).length === 0 ? undefined : out;
}

/** A name from a save or a backup code, with what could break popup markup taken out. */
export const plainName = (text) => [...text.replace(/[<>&"`]/g, '').trim()].slice(0, NAME_MAX).join('').trim();

export function isTier(tier) {
  return TIER_SET.has(tier);
}

export function tierIndex(tier) {
  return TIERS.indexOf(tier);
}

/** Builds a fresh Folk record. Only id, slot, tier and name are required. */
export function createFolk({ id, slot, tier, name, hiredAt = 0, paid = null }) {
  if (typeof id !== 'string' || id.length === 0) throw new Error('Folk id required');
  if (!Number.isInteger(slot) || slot < 0) throw new Error('Folk slot must be a non-negative integer');
  if (!isTier(tier)) throw new Error(`Unknown tier: ${tier}`);
  if (typeof name !== 'string' || name.length === 0) throw new Error('Folk name required');
  return {
    id,
    slot,
    tier,
    name,
    skillId: null,
    /**
     * A job (v10): an assignment not keyed by a skill, such as the Quartermaster (src/jobs.mjs), by its id; null = none.
     * A Folk holds a skill or a job, never both.
     */
    job: null,
    /** What a job remembers between looks, by its own keys (the Quartermaster: the item each slot last held). */
    jobMemory: {},
    /** A supply line (v10): the Folk id this Folk sends what it makes to, or null (src/supply.mjs). */
    supplies: null,
    loadout: {},
    debt: 0,
    debtCurrency: null,
    /** Unpaid work time in ms; the Folk strikes once it passes its grace. */
    debtMs: 0,
    onStrike: false,
    cooldownTicks: 0,
    wageCarry: 0,
    overtime: false,
    strikes: 0,
    restartWhenReady: false,
    /** Stopped by the guild tree's Union contract (v14): its cooldown waits while anyone is on strike. */
    unionHold: false,
    /** What to start on again after a strike, as plain ids (src/resume.mjs toSaved); null = a plain start. */
    restartPick: null,
    /** null = full health (max HP depends on the tier). */
    hp: null,
    /** Map hex { q, r } the Folk stands on; null = no place (no Voyage, or hired before 6b). */
    place: null,
    travel: 'idle',
    hiredAt,
    /** Earned traits: held, waiting for a free slot, and the counts toward each (src/traits-model.mjs). */
    traitState: { traits: [], waiting: [], counts: {} },
    /** GP the Folk cost you, its hire and its promotions; the firing severance is a share of it. null = not known. */
    paid: typeof paid === 'number' && Number.isFinite(paid) && paid >= 0 ? paid : null,
    /** What the Folk holds for you, in hours of work (src/room-model.mjs). */
    room: createRoom(),
    /** Work from its own stock: inputs come from its room only, never from your bank (build .152). */
    ownStock: false,
    /** Auto-restock (v9): refill the stock from your bank when it feeds fewer hours than this; null = off. */
    restockAt: null,
    /** Hired from your own town (Township Commissions, Trusted): born with the Local trait, for good. */
    townsfolk: false,
    /** What the Folk wants to end its strike, rolled when it began (src/demands-model.mjs); empty off strike. */
    demand: [],
    /**
     * The moment it has brought you (v11): { id, leftMs } (the game time it stays open), or null. One at a time, its
     * own or another mod's; an id no mod has registered yet waits as it is.
     */
    moment: null,
    /** Its recipe queue (v11): up to QUEUE_MAX steps in its skill, [{ recipeId, count (null: until inputs run out), made }]. */
    queue: [],
    /** Its keep lines (v15, normalizeKeep): the goods of its skill it keeps in stock; null = none. */
    keep: null,
    /** What it last started, as plain ids (src/resume.mjs toSaved), for Restart all and crew plans (v11); null = none. */
    pick: null,
    /** Its path (v12): one of PATH_IDS at Master or Foreman, null below Master or while a Master has not picked one. */
    path: null,
    /**
     * Work on one skill since it last moved to another (v13, Guild Elders): `onSkillId` the skill, `onSkillMs` the time
     * worked there. A Foreman retires only after 24 h of it; a stop and a start on the same skill keep the count.
     */
    onSkillId: null,
    onSkillMs: 0,
  };
}

/** An open moment from the save: { id, leftMs } with a namespaced id and time left, or null. */
export function normalizeMoment(raw) {
  if (raw === null || typeof raw !== 'object' || typeof raw.id !== 'string' || !NS_ID.test(raw.id)) return null;
  if (!(typeof raw.leftMs === 'number' && Number.isFinite(raw.leftMs) && raw.leftMs > 0)) return null;
  const moment = { id: raw.id, leftMs: Math.floor(raw.leftMs) };
  // The other Folk a moment is about (a quarrel), by id.
  if (typeof raw.with === 'string' && raw.with !== '') moment.with = raw.with;
  return moment;
}

/** A recipe queue from the save: at most QUEUE_MAX clean steps. */
export function normalizeQueue(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((s) => s !== null && typeof s === 'object' && typeof s.recipeId === 'string' && s.recipeId !== '')
    .slice(0, QUEUE_MAX)
    .map((s) => ({
      recipeId: s.recipeId,
      count: Number.isInteger(s.count) && s.count > 0 ? s.count : null,
      made: Number.isInteger(s.made) && s.made > 0 ? s.made : 0,
    }));
}

const plainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** A Folk's keep lines from the save, or null: clean lines, each action once, and what the Folk was doing with them. */
export function normalizeKeep(raw) {
  if (!plainObject(raw) || !Array.isArray(raw.lines)) return null;
  const seen = new Set();
  const lines = [];
  for (const l of raw.lines) {
    if (!plainObject(l) || typeof l.id !== 'string' || l.id === '' || seen.has(l.id)) continue;
    if (!(Number.isInteger(l.qty) && l.qty > 0)) continue;
    seen.add(l.id);
    lines.push({ id: l.id, qty: Math.min(KEEP_QTY_MAX, l.qty) });
    if (lines.length === KEEP_LINES_MAX) break;
  }
  if (lines.length === 0) return null;
  const at = (Array.isArray(raw.at) ? raw.at : []).filter((id) => typeof id === 'string' && id !== '').slice(0, KEEP_LINES_MAX);
  return {
    on: raw.on !== false,
    mark: KEEP_MARKS.includes(raw.mark) ? raw.mark : KEEP_MARK,
    last: raw.last === true,
    lines,
    // The lines the Folk is set up for (its last work), whether it works them now, and a changeover under way.
    at,
    busy: raw.busy === true,
    changing: raw.changing === true,
    // The lines not filled yet since they were added or changed: each goes up to its amount once.
    todo: lines.map((l) => l.id).filter((id) => Array.isArray(raw.todo) && raw.todo.includes(id)),
    wait: KEEP_WAITS.includes(raw.wait) ? raw.wait : null,
    // Stopped by its queue or a commission, not by you: the lines go on once those are over.
    held: raw.held === true,
  };
}

/** { slotId: { id, qty } } with whole positive quantities; anything else is dropped. */
function normalizeLoadoutShape(raw) {
  const out = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [slot, entry] of Object.entries(raw)) {
    if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string' || entry.id === '') continue;
    out[slot] = { id: entry.id, qty: Number.isInteger(entry.qty) && entry.qty > 0 ? entry.qty : 1 };
  }
  return out;
}

/** The maps a place may name besides the world map (v17, Voyage's Abyss): any other `m` is dropped. */
export const PLACE_MAPS = Object.freeze(['abyss']);

/**
 * A plain hex { q, r } with integer coordinates, or null. Never a game object. `m` names another map (v17: 'abyss')
 * and is left out on the world map, so a place saved before v17 reads as a world place.
 */
export function normalizePlace(raw) {
  if (raw === null || typeof raw !== 'object' || !Number.isInteger(raw.q) || !Number.isInteger(raw.r)) return null;
  return PLACE_MAPS.includes(raw.m) ? { q: raw.q, r: raw.r, m: raw.m } : { q: raw.q, r: raw.r };
}

/** Two places are the same hex on the same map (v17). Never true for a missing place. */
export function samePlace(a, b) {
  return (a ?? null) !== null && (b ?? null) !== null && a.q === b.q && a.r === b.r && (a.m ?? null) === (b.m ?? null);
}

/** A clean trait state from whatever the save holds: unknown ids stay (a mod that adds them may load later). */
export function normalizeTraitState(raw) {
  const entry = (t) => (t !== null && typeof t === 'object' && typeof t.id === 'string'
    ? (typeof t.skillId === 'string' ? { id: t.id, skillId: t.skillId } : { id: t.id })
    : null);
  const list = (a) => (Array.isArray(a) ? a.map(entry).filter((t) => t !== null) : []);
  const counts = {};
  if (raw?.counts !== null && typeof raw?.counts === 'object') {
    for (const [k, v] of Object.entries(raw.counts)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) counts[k] = v;
  }
  return { traits: list(raw?.traits), waiting: list(raw?.waiting), counts };
}

const nonNegNumber = (v, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);

/**
 * Returns a valid Folk built from an untrusted object, or null when the object
 * cannot be a Folk (missing id/slot/tier/name). Optional fields get defaults.
 */
export function normalizeFolk(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  if (!Number.isInteger(raw.slot) || raw.slot < 0) return null;
  if (!isTier(raw.tier)) return null;
  if (typeof raw.name !== 'string' || raw.name.length === 0) return null;
  const born = typeof raw.born === 'string' ? plainName(raw.born) : '';
  const name = plainName(raw.name) || born || 'Folk';
  const folk = createFolk({ id: raw.id, slot: raw.slot, tier: raw.tier, name, hiredAt: nonNegNumber(raw.hiredAt) });
  // Only on a renamed Folk: `born` is the name it was hired with, `name` its nickname.
  if (born !== '' && born !== name) folk.born = born;
  // Only on a Folk with an edited face, or with something counted toward a mark.
  const look = normalizeLook(raw.look);
  if (look !== undefined) folk.look = look;
  const marks = normalizeMarks(raw.marks);
  if (marks !== undefined) folk.marks = marks;
  folk.skillId = typeof raw.skillId === 'string' ? raw.skillId : null;
  folk.job = folk.skillId === null && typeof raw.job === 'string' && raw.job !== '' ? raw.job : null;
  folk.jobMemory = normalizeJobMemory(raw.jobMemory);
  folk.supplies = typeof raw.supplies === 'string' && raw.supplies !== '' && raw.supplies !== folk.id ? raw.supplies : null;
  folk.loadout = normalizeLoadoutShape(raw.loadout);
  folk.debt = nonNegNumber(raw.debt);
  folk.debtCurrency = folk.debt > 0 && typeof raw.debtCurrency === 'string' ? raw.debtCurrency : null;
  folk.debtMs = folk.debt > 0 ? nonNegNumber(raw.debtMs) : 0;
  folk.onStrike = raw.onStrike === true && folk.debt > 0;
  folk.cooldownTicks = Math.floor(nonNegNumber(raw.cooldownTicks));
  folk.wageCarry = typeof raw.wageCarry === 'number' && raw.wageCarry >= 0 && raw.wageCarry < 1 ? raw.wageCarry : 0;
  folk.overtime = raw.overtime === true;
  folk.strikes = Number.isInteger(raw.strikes) && raw.strikes >= 0 ? raw.strikes : 0;
  folk.restartWhenReady = raw.restartWhenReady === true;
  folk.unionHold = raw.unionHold === true && folk.cooldownTicks > 0;
  folk.restartPick = folk.onStrike || folk.restartWhenReady ? savedPick(raw.restartPick) : null;
  folk.hp = typeof raw.hp === 'number' && Number.isFinite(raw.hp) && raw.hp >= 0 ? Math.floor(raw.hp) : null;
  folk.place = normalizePlace(raw.place);
  folk.travel = TRAVEL.includes(raw.travel) ? raw.travel : 'idle';
  folk.traitState = normalizeTraitState(raw.traitState);
  folk.paid = typeof raw.paid === 'number' && Number.isFinite(raw.paid) && raw.paid >= 0 ? raw.paid : null;
  folk.room = normalizeRoom(raw.room);
  folk.ownStock = raw.ownStock === true;
  folk.restockAt = typeof raw.restockAt === 'number' && Number.isFinite(raw.restockAt) && raw.restockAt > 0 ? raw.restockAt : null;
  folk.townsfolk = raw.townsfolk === true;
  folk.demand = folk.onStrike ? normalizeDemands(raw.demand) : [];
  folk.moment = normalizeMoment(raw.moment);
  // A queue belongs to a skill: a Folk on none keeps none.
  folk.queue = folk.skillId === null ? [] : normalizeQueue(raw.queue);
  folk.keep = folk.skillId === null ? null : normalizeKeep(raw.keep);
  folk.pick = savedPick(raw.pick);
  // Only a Master or Foreman holds a path; an unknown id is dropped, so the Folk picks again for free.
  folk.path = (folk.tier === 'Senior' || folk.tier === 'Expert') && PATH_IDS.includes(raw.path) ? raw.path : null;
  folk.onSkillId = typeof raw.onSkillId === 'string' && raw.onSkillId !== '' ? raw.onSkillId : null;
  folk.onSkillMs = folk.onSkillId === null ? 0 : nonNegNumber(raw.onSkillMs);
  return folk;
}

/** A job's memory: plain string values by string keys; anything else is dropped. */
export function normalizeJobMemory(raw) {
  const out = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (k !== '' && typeof v === 'string' && v !== '') out[k] = v;
  return out;
}

/** A saved pick is a plain object of ids; what it names is checked when it is replayed (src/resume.mjs fromSaved). */
function savedPick(raw) {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
}

/**
 * A Folk's room (src/room-model.mjs): { haul: { itemId: { qty, ms } }, stock: { … }, town: { … } }. The haul is what it
 * made and holds for you (ms the work that made the stack), the stock the inputs it works from (ms the work they
 * feed), the town what it made for a Township commission (build .163). The purse (v9) holds currencies a Folk earned
 * while it keeps its haul away from a bank (another mod's haul): { currencyId: amount }; it takes no room.
 */
export function createRoom() {
  return { haul: {}, stock: {}, town: {}, purse: {} };
}

/** A clean room from whatever the save holds: stacks with whole positive quantities and a time of 0 or more. */
export function normalizeRoom(raw) {
  const room = createRoom();
  ['haul', 'stock', 'town'].forEach((side) => {
    const stacks = raw?.[side];
    if (stacks === null || typeof stacks !== 'object' || Array.isArray(stacks)) return;
    for (const [id, entry] of Object.entries(stacks)) {
      if (id === '' || entry === null || typeof entry !== 'object') continue;
      if (!Number.isInteger(entry.qty) || entry.qty <= 0) continue;
      room[side][id] = { qty: entry.qty, ms: Number.isFinite(entry.ms) && entry.ms > 0 ? entry.ms : 0 };
    }
  });
  const purse = raw?.purse;
  if (purse !== null && typeof purse === 'object' && !Array.isArray(purse)) {
    for (const [id, amount] of Object.entries(purse)) {
      if (id !== '' && typeof amount === 'number' && Number.isFinite(amount) && amount > 0) room.purse[id] = amount;
    }
  }
  return room;
}

/** A strike's demands: a clean list from whatever the save holds. */
export function normalizeDemands(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((d) => d !== null && typeof d === 'object' && ['item', 'kill', 'dungeon'].includes(d.kind)
    && typeof d.id === 'string' && d.id !== '' && Number.isInteger(d.qty) && d.qty > 0)
    .map((d) => (d.kind === 'item'
      ? { kind: 'item', id: d.id, qty: d.qty }
      : { kind: d.kind, id: d.id, qty: d.qty, start: Number.isFinite(d.start) && d.start >= 0 ? Math.floor(d.start) : 0 }));
}

export function createEmptyReserve() {
  return {};
}

/** Payroll Reserve: whole amounts keyed by currency id. */
export function normalizeReserve(raw) {
  const reserve = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return reserve;
  for (const [id, value] of Object.entries(raw)) {
    if (typeof id === 'string' && typeof value === 'number' && Number.isFinite(value) && value > 0) reserve[id] = Math.floor(value);
  }
  return reserve;
}

/** Frozen crew slots after a death last this long (health-model.mjs freezeUntil). */
export const FREEZE_MAX_MS = 24 * 60 * 60 * 1000;

/**
 * Frozen crew slots after a death: { slotIndex: untilMs }. Expired entries are dropped. With `now` none lasts longer than
 * a freeze from now: a clock set back since the death would hold the slot for that much more.
 */
export function normalizeFrozen(raw, now = 0) {
  const frozen = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return frozen;
  for (const [slot, until] of Object.entries(raw)) {
    const index = Number(slot);
    if (Number.isInteger(index) && index >= 0 && typeof until === 'number' && Number.isFinite(until) && until > now) frozen[index] = Math.floor(now > 0 ? Math.min(until, now + FREEZE_MAX_MS) : until);
  }
  return frozen;
}

/**
 * What a Folk's room lost when it died with the bank full, by its frozen slot: { slotIndex: [{ id, qty }] }, shown
 * on that slot's card while it stays frozen. Kept only for slots in `frozen`.
 */
export function normalizeLost(raw, frozen = {}) {
  const lost = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return lost;
  for (const [slot, list] of Object.entries(raw)) {
    if (frozen[slot] === undefined || !Array.isArray(list)) continue;
    const items = list.filter((e) => e !== null && typeof e === 'object' && typeof e.id === 'string' && Number.isInteger(e.qty) && e.qty > 0)
      .map(({ id, qty }) => ({ id, qty }));
    if (items.length > 0) lost[slot] = items;
  }
  return lost;
}

/**
 * Which frozen slots hold a Folk that died on the road and left its things with another mod (v11, Voyage's cairn):
 * { slotIndex: folkId }. The keeper gives the card's text each time it is drawn. Kept only for slots in `frozen`.
 */
export function normalizeCairns(raw, frozen = {}) {
  const cairns = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return cairns;
  for (const [slot, id] of Object.entries(raw)) if (frozen[slot] !== undefined && typeof id === 'string' && id !== '') cairns[slot] = id;
  return cairns;
}

/** The moments' crew-wide clock (v11): `gapMs` the game time before the next may open (null: not rolled yet), `warned` the general strike's warning shown. */
export function normalizeMomentClock(raw) {
  const gap = raw?.gapMs;
  return {
    gapMs: typeof gap === 'number' && Number.isFinite(gap) && gap >= 0 ? Math.floor(gap) : null,
    warned: raw?.warned === true,
  };
}

/** Saved crew plans (v11), kept as saved up to PLANS_MAX: src/crew-plans-model.mjs checks each one. */
export function normalizePlans(raw) {
  return Array.isArray(raw) ? raw.filter((p) => p !== null && typeof p === 'object' && !Array.isArray(p)).slice(0, PLANS_MAX) : [];
}

export function createEmptyRoot() {
  return {
    v: SAVE_VERSION, folks: [], reserve: createEmptyReserve(), frozen: {}, board: null, lost: {}, commissions: null, depots: {},
    moments: normalizeMomentClock(null), plans: [], cairns: {}, elders: [], elderSkills: {}, tree: normalizeTree(null), workshops: normalizeWorkshops(null),
  };
}

/**
 * The workshops (v15): `levels` each skill's level (1-4), `site` the one being built ({ skillId, made: { itemId: qty made
 * by Folks since it was opened } }) or null. Which skills can have one and what a level takes: src/workshops-model.mjs.
 */
export function normalizeWorkshops(raw) {
  const levels = {};
  if (plainObject(raw) && plainObject(raw.levels)) {
    for (const [id, n] of Object.entries(raw.levels)) if (id !== '' && Number.isInteger(n) && n > 0) levels[id] = Math.min(WORKSHOP_LEVELS, n);
  }
  let site = null;
  if (plainObject(raw) && plainObject(raw.site) && typeof raw.site.skillId === 'string' && raw.site.skillId !== '' && (levels[raw.site.skillId] ?? 0) < WORKSHOP_LEVELS) {
    const made = {};
    if (plainObject(raw.site.made)) for (const [id, n] of Object.entries(raw.site.made)) if (id !== '' && Number.isFinite(n) && n > 0) made[id] = Math.floor(n);
    site = { skillId: raw.site.skillId, made };
  }
  return { site, levels };
}

/**
 * The guild tree's own part of the save (v14): how often it was re-planned (its price doubles each time) and the
 * nodes bought, a copy of the game's own tree save that backups carry. Node ids are kept as saved: the tree checks
 * them when it applies them.
 */
export function normalizeTree(raw) {
  const ok = raw !== null && typeof raw === 'object' && !Array.isArray(raw);
  const replans = ok && Number.isInteger(raw.replans) && raw.replans >= 0 ? Math.min(raw.replans, 60) : 0;
  const nodes = ok && Array.isArray(raw.nodes) ? [...new Set(raw.nodes.filter((id) => typeof id === 'string' && id !== ''))].slice(0, 64) : [];
  return { replans, nodes };
}

/**
 * Migration steps keyed by the version they upgrade FROM. Each returns a new
 * root at version + 1. Version 0 is a root written before the `v` field existed
 * (`{ folks: [...] }` with no strike/cooldown fields).
 */
export const MIGRATIONS = {
  0: (root) => ({
    v: 1,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({
      strikes: 0,
      cooldownEnd: 0,
      debt: 0,
      ...f,
    })),
  }),
  // v2: cooldown measured in ticks instead of wall-clock time; strike counters; reserve.
  1: (root) => ({
    v: 2,
    folks: (Array.isArray(root.folks) ? root.folks : []).map(({ cooldownEnd, ...f }) => ({
      ...f,
      cooldownTicks: typeof cooldownEnd === 'number' && cooldownEnd > Date.now() ? Math.floor((cooldownEnd - Date.now()) / 50) : 0,
      debtMs: 0,
      onStrike: typeof f.debt === 'number' && f.debt > 0,
      wageCarry: 0,
    })),
    reserve: {},
  }),
  // v3: Folk hitpoints (null = full) and frozen slots after a death.
  2: (root) => ({
    ...root,
    v: 3,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, hp: null, restartWhenReady: false })),
    frozen: {},
  }),
  // v4: a place on the map and a travel state (Voyage phase 6). No place = as before.
  3: (root) => ({
    ...root,
    v: 4,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, place: null, travel: 'idle' })),
  }),
  // v5: earned traits, every Folk from zero.
  4: (root) => ({
    ...root,
    v: 5,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, traitState: { traits: [], waiting: [], counts: {} } })),
  }),
  // v6: what each Folk cost (the firing severance). Unknown for a Folk hired before: the game fills in its tier's
  // first-hire price once at load.
  5: (root) => ({
    ...root,
    v: 6,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, paid: null })),
  }),
  // v7: a room for what each Folk holds (a full bank's buffer), every one empty.
  6: (root) => ({
    ...root,
    v: 7,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, room: { haul: {}, stock: {} } })),
  }),
  // v8: Township Commissions (no board yet) and a town side in every room, empty.
  7: (root) => ({
    ...root,
    v: 8,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, room: { haul: {}, stock: {}, ...(f.room ?? {}), town: {} } })),
    commissions: null,
  }),
  // v9: a purse in every room (empty) and auto-restock off for every Folk.
  8: (root) => ({
    ...root,
    v: 9,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, room: { haul: {}, stock: {}, town: {}, ...(f.room ?? {}), purse: {} }, restockAt: null })),
  }),
  // v10: jobs (joint order round 3): no Folk has one yet.
  9: (root) => ({
    ...root,
    v: 10,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, job: null, jobMemory: {}, supplies: null })),
  }),
  // v11: decisions and risk (joint order round 5): no moment, queue or saved pick yet; no plans; no cairns.
  10: (root) => ({
    ...root,
    v: 11,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, moment: null, queue: [], pick: null })),
    moments: { gapMs: null, warned: false },
    plans: [],
    cairns: {},
  }),
  // v12: paths (joint order round 6): no Folk has picked one yet; Masters and Foremen pick for free.
  11: (root) => ({
    ...root,
    v: 12,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, path: null })),
  }),
  // v13: Guild Elders (joint order round 7): none yet; each Folk's time on its skill counts from its current one.
  12: (root) => ({
    ...root,
    v: 13,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, onSkillId: typeof f?.skillId === 'string' ? f.skillId : null, onSkillMs: 0 })),
    elders: [],
    elderSkills: {},
  }),
  // v14: the guild tree (Into the Abyss): never re-planned, no copy of its nodes yet; no Folk held by a Union contract.
  13: (root) => ({
    ...root,
    v: 14,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, unionHold: false })),
    tree: { replans: 0, nodes: [] },
  }),
  // v15: production lines: no Folk keeps anything in stock yet, no workshop built.
  14: (root) => ({
    ...root,
    v: 15,
    folks: (Array.isArray(root.folks) ? root.folks : []).map((f) => ({ ...f, keep: null })),
    workshops: { site: null, levels: {} },
  }),
};

/**
 * Upgrades a root step by step to SAVE_VERSION. Returns { root, applied } where
 * `applied` lists the versions migrated from. A root newer than SAVE_VERSION is
 * returned untouched (forward compatible: unknown fields are ignored on read).
 */
export function migrateRoot(input) {
  let root = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : createEmptyRoot();
  let version = Number.isInteger(root.v) ? root.v : 0;
  const applied = [];
  // A record that is no object would throw inside a step and take the whole crew with it: made empty, it is dropped alone.
  if (version < SAVE_VERSION && Array.isArray(root.folks)) root = { ...root, folks: root.folks.map((f) => (f !== null && typeof f === 'object' ? f : {})) };
  while (version < SAVE_VERSION) {
    const step = MIGRATIONS[version];
    if (step === undefined) throw new Error(`No migration from Worker Folks save version ${version}`);
    root = step(root);
    applied.push(version);
    version = Number.isInteger(root.v) ? root.v : version + 1;
  }
  return { root, applied };
}

/**
 * Parses a serialised root (JSON string or object), migrates it and validates
 * every Folk. Never throws: a corrupt input yields an empty crew. Duplicate ids
 * or slots keep the first occurrence.
 */
export function parseRoot(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      return { root: createEmptyRoot(), applied: [], dropped: 0, corrupt: true };
    }
  }
  let migrated;
  try {
    migrated = migrateRoot(raw);
  } catch {
    return { root: createEmptyRoot(), applied: [], dropped: 0, corrupt: true };
  }
  const folks = [];
  const ids = new Set();
  const slots = new Set();
  let dropped = 0;
  const list = Array.isArray(migrated.root.folks) ? migrated.root.folks : [];
  for (const entry of list) {
    const folk = normalizeFolk(entry);
    if (folk === null || ids.has(folk.id) || slots.has(folk.slot)) {
      dropped += 1;
      continue;
    }
    ids.add(folk.id);
    slots.add(folk.slot);
    folks.push(folk);
  }
  folks.sort((a, b) => a.slot - b.slot);
  const reserve = normalizeReserve(migrated.root.reserve);
  const frozen = normalizeFrozen(migrated.root.frozen);
  const lost = normalizeLost(migrated.root.lost, frozen);
  // The Work Orders board, kept as saved: its own model checks it when the game loads (no board yet: null).
  const saved = migrated.root.board;
  const board = saved !== null && typeof saved === 'object' && !Array.isArray(saved) ? saved : null;
  // Township Commissions' state, likewise checked by its own model (src/commissions-model.mjs).
  const town = migrated.root.commissions;
  const commissions = town !== null && typeof town === 'object' && !Array.isArray(town) ? town : null;
  // Tent depots (save v10), kept as saved: src/depot-model.mjs checks them (none yet: {}).
  const kept = migrated.root.depots;
  const depots = kept !== null && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
  const moments = normalizeMomentClock(migrated.root.moments);
  const plans = normalizePlans(migrated.root.plans);
  const cairns = normalizeCairns(migrated.root.cairns, frozen);
  // Guild Elders (save v13), kept as saved: src/elders-model.mjs checks them against the crew when it loads.
  const elders = Array.isArray(migrated.root.elders) ? migrated.root.elders : [];
  const seats = migrated.root.elderSkills;
  const elderSkills = seats !== null && typeof seats === 'object' && !Array.isArray(seats) ? seats : {};
  const tree = normalizeTree(migrated.root.tree);
  const workshops = normalizeWorkshops(migrated.root.workshops);
  return { root: { v: SAVE_VERSION, folks, reserve, frozen, board, lost, commissions, depots, moments, plans, cairns, elders, elderSkills, tree, workshops }, applied: migrated.applied, dropped, corrupt: false };
}

export function serializeRoot(folks, reserve = {}, frozen = {}, board = null, lost = {}, commissions = null, depots = {}, moments = normalizeMomentClock(null), plans = [], cairns = {}, elders = [], elderSkills = {}, tree = normalizeTree(null), workshops = normalizeWorkshops(null)) {
  return JSON.stringify({ v: SAVE_VERSION, folks, reserve, frozen, board, lost, commissions, depots, moments, plans, cairns, elders, elderSkills, tree, workshops });
}
