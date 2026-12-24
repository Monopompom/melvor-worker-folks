import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGuards, GUARD_KINDS } from '../src/guards.mjs';
import { createApi, folkView, lazyFolkView, API_VERSION } from '../src/api.mjs';
import { createEventBus } from '../src/events.mjs';
import { createCrew } from '../src/crew.mjs';
import * as model from '../src/folk.mjs';
import * as traitsModel from '../src/traits-model.mjs';
import * as elderModel from '../src/elders-model.mjs';
import { install as installMoments } from '../src/moments.mjs';
import * as momentsModel from '../src/moments-model.mjs';

test('guards: none means allowed; the first refusal wins; a throwing or odd guard allows', () => {
  const errors = [];
  const g = createGuards({ onError: (err, kind) => errors.push(kind) });
  assert.deepEqual(GUARD_KINDS, ['staff', 'work', 'gear']);
  assert.equal(g.check('staff', { action: 'hire' }), undefined);
  g.register('staff', () => { throw new Error('boom'); });
  g.register('staff', () => 'no');
  g.register('staff', () => ({ reason: '' }));
  assert.equal(g.check('staff', { action: 'hire' }), undefined);
  assert.deepEqual(errors, ['staff']);
  const off = g.register('staff', (r) => (r.action === 'hire' ? { reason: 'Hiring works only in a town.' } : undefined));
  g.register('staff', () => ({ reason: 'second' }));
  assert.deepEqual(g.check('staff', { action: 'hire' }), { reason: 'Hiring works only in a town.' });
  assert.deepEqual(g.check('staff', { action: 'fire' }), { reason: 'second' });
  off();
  assert.deepEqual(g.check('staff', { action: 'hire' }), { reason: 'second' });
  assert.equal(g.count('work'), 0);
  assert.throws(() => g.register('travel', () => undefined));
  assert.throws(() => g.register('work', 'nope'));
});

function makeHiring() {
  let n = 0;
  const events = createEventBus();
  const crew = createCrew({ bus: events, model, elderModel, teachable: traitsModel.TEACHABLE, pickName: () => `Folk${n}`, maxSlots: 4, makeId: () => `id${(n += 1)}`, now: () => 0 });
  const guards = createGuards();
  let refreshed = 0;
  const pending = new Map();
  const hiring = {
    events, crew, guards, pending,
    statusOf: () => 'idle',
    refreshGuarded: () => { refreshed += 1; },
    clearPending: (skill) => pending.delete(skill),
    delegableSkills: [],
  };
  return { hiring, refreshed: () => refreshed };
}

test('api: an event hands out no live record: the receiver is a view, a commission and an order are copies', () => {
  const { hiring } = makeHiring();
  const api = createApi({ getHiring: () => hiring, model });
  const [folk, receiver] = [hiring.crew.hire('Junior'), hiring.crew.hire('Junior')];
  const commission = { id: 'c1', qty: 5 };
  const got = [];
  api.on('folkSupplied', (p) => got.push(p));
  api.on('commissionRun', (p) => got.push(p));
  hiring.events.emit('folkSupplied', { folk, receiver, quantity: 1 });
  hiring.events.emit('commissionRun', { folk, commission });
  assert.equal(got[0].receiver.id, receiver.id);
  assert.notEqual(got[0].receiver, receiver);
  assert.ok(Object.isFrozen(got[0].receiver));
  assert.deepEqual(got[1].commission, commission);
  assert.throws(() => { got[1].commission.qty = 0; });
  assert.equal(commission.qty, 5);
});

test('api: version, read-only views, places and travel with a folkMoved event', () => {
  const { hiring } = makeHiring();
  const api = createApi({ getHiring: () => hiring, model });
  assert.equal(api.version, API_VERSION);
  const folk = hiring.crew.hire('Junior');
  const v = api.folkById(folk.id);
  assert.deepEqual(v, { id: folk.id, name: folk.name, tier: 'Junior', slot: 0, skillId: null, job: null, supplies: null, status: 'idle', place: null, travel: 'idle', hp: null, maxHp: undefined, portrait: undefined, traits: [], mastery: undefined });
  assert.ok(Object.isFrozen(v));
  assert.equal(api.folkById('nobody'), undefined);

  const moves = [];
  api.on('folkMoved', (p) => moves.push(p));
  assert.equal(api.setPlace(folk.id, { q: 14, r: 16 }), true);
  assert.deepEqual(folk.place, { q: 14, r: 16 });
  assert.deepEqual(api.placeOf(folk.id), { q: 14, r: 16 });
  // A returned place is a copy: writing to it does not move the Folk.
  assert.throws(() => { api.placeOf(folk.id).q = 0; });
  assert.equal(api.setPlace(folk.id, { q: 14, r: 16 }), true, 'same hex: no event');
  assert.equal(api.setPlace(folk.id, { q: 1.5, r: 0 }), false);
  assert.equal(api.setPlace('nobody', { q: 0, r: 0 }), false);
  assert.equal(api.setTravel(folk.id, 'with'), true);
  assert.equal(api.travelOf(folk.id), 'with');
  assert.equal(api.setTravel(folk.id, 'flying'), false);
  assert.equal(api.setPlace(folk.id, null), true);
  assert.equal(moves.length, 3);
  assert.deepEqual(moves[0].from, null);
  assert.deepEqual(moves[0].folk.place, { q: 14, r: 16 });
  assert.equal(moves[1].fromTravel, 'idle');
  assert.deepEqual(moves[2].from, { q: 14, r: 16 });
  assert.ok(Object.isFrozen(moves[0].folk), 'listeners get views, not records');

  // v17: a place on Voyage's Abyss keeps its map; the same numbers on the world map are another place.
  assert.equal(api.setPlace(folk.id, { q: 14, r: 16, m: 'abyss' }), true);
  assert.deepEqual(api.placeOf(folk.id), { q: 14, r: 16, m: 'abyss' });
  assert.deepEqual(api.folkById(folk.id).place, { q: 14, r: 16, m: 'abyss' });
  const before = moves.length;
  assert.equal(api.setPlace(folk.id, { q: 14, r: 16, m: 'abyss' }), true);
  assert.equal(moves.length, before, 'same hex on the same map: no event');
  assert.equal(api.setPlace(folk.id, { q: 14, r: 16 }), true);
  assert.equal(moves.length, before + 1, 'back to the world map is a move');
  assert.deepEqual(moves.at(-1).from, { q: 14, r: 16, m: 'abyss' });
  assert.deepEqual(api.placeOf(folk.id), { q: 14, r: 16 });
  assert.equal(api.setPlace(folk.id, { q: 0, r: 0, m: 'moon' }), true);
  assert.deepEqual(api.placeOf(folk.id), { q: 0, r: 0 }, 'an unknown map is dropped');
});

test('api: a move rebuilds only the moved Folk\'s table and is no crew change', () => {
  const { hiring } = makeHiring();
  const api = createApi({ getHiring: () => hiring, model });
  const walker = hiring.crew.hire('Newbie');
  hiring.crew.hire('Expert');
  const one = [];
  let all = 0;
  let crewChanges = 0;
  hiring.invalidateFolkTable = (folk) => one.push(folk.id);
  hiring.invalidateFolkTables = () => { all += 1; };
  hiring.events.on('crewChanged', () => { crewChanges += 1; });
  assert.equal(api.setPlace(walker.id, { q: 3, r: 4 }), true);
  assert.equal(api.setPlace(walker.id, { q: 4, r: 4 }), true);
  assert.equal(api.setTravel(walker.id, 'walking'), true);
  assert.deepEqual(one, [walker.id, walker.id, walker.id]);
  assert.equal(all, 0);
  assert.equal(crewChanges, 0);
});

test('api: guards registered through it reach the skill and redraw its buttons', () => {
  const { hiring, refreshed } = makeHiring();
  const api = createApi({ getHiring: () => hiring, model });
  const off = api.registerGuard('staff', (r) => (r.action === 'hire' ? { reason: 'In a town only.' } : undefined));
  assert.equal(refreshed(), 1);
  assert.deepEqual(hiring.guards.check('staff', { action: 'hire' }), { reason: 'In a town only.' });
  off();
  assert.equal(refreshed(), 2);
  assert.equal(hiring.guards.check('staff', { action: 'hire' }), undefined);
  assert.throws(() => api.registerGuard('staff'));
});

test('api v11: a job is registered with Folk views, listed with its holder, set through the job module; the view names it', () => {
  const { hiring } = makeHiring();
  const folk = hiring.crew.hire('Junior');
  const registered = [];
  const kinds = new Map();
  hiring.jobs = {
    register: (def) => { registered.push(def); kinds.set(def.id, { id: def.id, name: 'Courier', def }); return kinds.get(def.id); },
    unregister: (id) => kinds.delete(id),
    kind: (id) => kinds.get(id),
    get all() { return [...kinds.values()]; },
    set: (f, jobId) => hiring.crew.assignJob(f.id, jobId),
  };
  const api = createApi({ getHiring: () => hiring, model });
  assert.ok(api.version >= 11);
  assert.throws(() => api.registerJob({ id: 'nonamespace', work: () => '', everyMs: () => 1 }));
  const seen = [];
  const off = api.registerJob({ id: 'voyage:Courier', name: 'Courier', everyMs: (v) => { seen.push(Object.isFrozen(v)); return 1000; }, work: (v, ms) => { seen.push(v.id, ms); return ''; } });
  registered[0].everyMs(folk);
  registered[0].work(folk, 500);
  assert.deepEqual(seen, [true, folk.id, 500], 'the job sees a frozen view, never the record');
  assert.equal(registered[0].refusal, undefined);
  assert.deepEqual(api.jobs(), [{ id: 'voyage:Courier', name: 'Courier', holder: null, holders: [] }]);
  assert.equal(api.setJob(folk.id, 'voyage:Nope'), false);
  assert.equal(api.setJob('nobody', 'voyage:Courier'), false);
  assert.equal(api.setJob(folk.id, 'voyage:Courier'), true);
  assert.equal(api.folkById(folk.id).job, 'voyage:Courier');
  assert.deepEqual(api.jobs(), [{ id: 'voyage:Courier', name: 'Courier', holder: folk.id, holders: [folk.id] }]);
  const again = api.registerJob({ id: 'voyage:Courier', name: 'Courier', everyMs: () => 1, work: () => '' });
  off();
  assert.equal(api.jobs().length, 1, 'the function of the first registration leaves the second alone');
  again();
  assert.deepEqual(api.jobs(), []);
});

test('api: an event\'s trait, reward and lost goods are copies all the way down', () => {
  const { hiring } = makeHiring();
  const api = createApi({ getHiring: () => hiring, model });
  const folk = hiring.crew.hire('Junior');
  const item = new (class Item { constructor() { this.id = 'x:Ore'; } })();
  const trait = { id: 'Lucky', skillId: null };
  const order = { id: 'o1', itemIds: ['x:Ore'], pay: { gp: 5 } };
  const got = [];
  api.on('folkTrait', (p) => got.push(p));
  api.on('orderDelivered', (p) => got.push(p));
  hiring.events.emit('folkTrait', { folk, type: 'learned', trait, offline: false });
  hiring.events.emit('orderDelivered', { folk, order, reward: { items: [{ item, qty: 2 }] } });
  assert.deepEqual(got[0].trait, trait);
  assert.throws(() => { got[0].trait.id = 'Resentful'; });
  assert.throws(() => { got[1].order.pay.gp = 0; });
  assert.throws(() => { got[1].order.itemIds.push('y'); });
  assert.equal(got[1].reward.items[0].item, item, 'the game\'s own objects are passed as they are');
  assert.deepEqual(order, { id: 'o1', itemIds: ['x:Ore'], pay: { gp: 5 } });
});

test('folkView copies the place and leaves the record alone', () => {
  const folk = model.createFolk({ id: 'a', slot: 0, tier: 'Newbie', name: 'A' });
  folk.place = { q: 2, r: 3 };
  const v = folkView(folk, 'working');
  folk.place.q = 9;
  assert.deepEqual(v.place, { q: 2, r: 3 });
  assert.equal(v.status, 'working');
});

test('folkView finds a portrait only when it is read, and once', () => {
  const folk = model.createFolk({ id: 'a', slot: 0, tier: 'Newbie', name: 'A' });
  let calls = 0;
  const v = folkView(folk, 'idle', undefined, () => { calls += 1; return 'a.svg'; });
  assert.equal(calls, 0);
  assert.equal(v.portrait, 'a.svg');
  assert.equal(v.portrait, 'a.svg');
  assert.equal(calls, 1);
  assert.equal(folkView(folk, 'idle', undefined, 'b.svg').portrait, 'b.svg');
  assert.equal(folkView(folk, 'idle').portrait, undefined);
});

test('lazyFolkView reads like folkView, finding the costly fields only when read, and once', () => {
  const folk = model.createFolk({ id: 'a', slot: 1, tier: 'Junior', name: 'A' });
  folk.place = { q: 2, r: 3 };
  const calls = { status: 0, maxHp: 0, mastery: 0, portrait: 0 };
  const find = {
    status: () => { calls.status += 1; return 'working'; },
    maxHp: () => { calls.maxHp += 1; return 120; },
    mastery: () => { calls.mastery += 1; return 7; },
    portrait: () => { calls.portrait += 1; return 'a.svg'; },
  };
  const v = lazyFolkView(folk, find);
  assert.ok(Object.isFrozen(v));
  assert.equal(v.id, 'a');
  assert.deepEqual(calls, { status: 0, maxHp: 0, mastery: 0, portrait: 0 }, 'reading the id finds nothing');
  assert.deepEqual({ ...v }, { ...folkView(folk, 'working', 120, 'a.svg', 7) });
  assert.equal(v.status, 'working');
  assert.equal(v.maxHp, 120);
  assert.deepEqual(calls, { status: 1, maxHp: 1, mastery: 1, portrait: 1 }, 'each found once');
  folk.place.q = 9;
  assert.deepEqual(v.place, { q: 2, r: 3 }, 'the place as it was when made');
});

test('api.on payloads carry lazy views: a listener reading only the id costs no status', () => {
  const { hiring } = makeHiring();
  let looked = 0;
  hiring.statusOf = () => { looked += 1; return 'idle'; };
  const api = createApi({ getHiring: () => hiring, model });
  const folk = hiring.crew.hire('Junior');
  const ids = [];
  const statuses = [];
  api.on('folkMoved', (p) => ids.push(p.folk.id));
  api.setPlace(folk.id, { q: 1, r: 1 });
  assert.deepEqual(ids, [folk.id]);
  assert.equal(looked, 0);
  api.on('folkMoved', (p) => statuses.push(p.folk.status));
  api.setPlace(folk.id, { q: 2, r: 1 });
  assert.deepEqual(statuses, ['idle']);
  assert.equal(looked, 1);
});

test('api v2: workerOf asks the skill who would act; registerLocationText sets and clears the line', () => {
  const { hiring, refreshed } = makeHiring();
  const folk = hiring.crew.hire('Junior');
  const mining = { id: 'melvorD:Mining' };
  hiring.game = { skills: { getObjectByID: (id) => (id === mining.id ? mining : undefined) } };
  hiring.actorFor = (skill) => (skill === mining ? folk : undefined);
  const api = createApi({ getHiring: () => hiring, model });
  assert.ok(api.version >= 2);
  assert.equal(api.workerOf('melvorD:Mining').id, folk.id);
  assert.equal(api.workerOf('melvorD:Fishing'), undefined);
  // v9: the same Folk, only where it is, for calls made on every action.
  folk.place = { q: 3, r: 4 };
  const actor = api.actorOf('melvorD:Mining');
  assert.deepEqual(actor, { id: folk.id, place: { q: 3, r: 4 }, travel: folk.travel });
  assert.deepEqual(Object.keys(actor), ['id', 'place', 'travel']);
  assert.throws(() => { actor.place.q = 0; });
  assert.equal(actor.place === folk.place, false);
  assert.equal(api.actorOf('melvorD:Fishing'), undefined);
  assert.equal(api.actorOf('nomod:Nothing'), undefined);
  const fn = (v) => `At ${v.name}'s hex`;
  const off = api.registerLocationText(fn);
  assert.equal(hiring.locationText, fn);
  off();
  assert.equal(hiring.locationText, undefined);
  assert.equal(refreshed(), 2);
});

test('api v3: a Folk going along stops its work and its pending move; skills, assign and maxHp', () => {
  const { hiring } = makeHiring();
  const mining = { id: 'melvorD:Mining', name: 'Mining' };
  const fishing = { id: 'melvorD:Fishing', name: 'Fishing' };
  hiring.delegableSkills = [mining, fishing];
  const set = [];
  hiring.setWorker = (skill, id) => { set.push([skill.id, id]); return hiring.crew.assign(id, skill.id); };
  hiring.health = { maxHpOf: () => 200 };
  const folk = hiring.crew.hire('Junior');
  const api = createApi({ getHiring: () => hiring, model });
  assert.ok(api.version >= 3);
  assert.equal(api.folkById(folk.id).maxHp, 200);
  hiring.portrait = (tier) => `assets/worker_folk_${tier.toLowerCase()}.webp`;
  assert.equal(api.folkById(folk.id).portrait, `assets/worker_folk_${folk.tier.toLowerCase()}.webp`);

  assert.equal(api.assign(folk.id, 'melvorD:Mining'), true);
  assert.deepEqual(set, [['melvorD:Mining', folk.id]], 'assign goes through the Worker box path, guards included');
  assert.deepEqual(api.skills().map((s) => [s.id, s.holder]), [['melvorD:Mining', folk.id], ['melvorD:Fishing', null]]);
  assert.equal(api.assign(folk.id, 'melvorD:Nope'), false);
  assert.equal(api.assign('nobody', 'melvorD:Mining'), false);

  hiring.pending.set(fishing, folk.id);
  assert.equal(api.setTravel(folk.id, 'with'), true);
  assert.equal(folk.skillId, null, 'going along unassigns');
  assert.equal(hiring.pending.has(fishing), false, 'and drops a move waiting for it');
  assert.equal(api.travelOf(folk.id), 'with');

  assert.equal(api.assign(folk.id, null), true);
  hiring.setWorker = () => false;
  assert.equal(api.assign(folk.id, 'melvorD:Mining'), false, 'a refused pick is false');
});

test('api v4: a Folk walking alone stops its work as one going along does', () => {
  const { hiring } = makeHiring();
  const mining = { id: 'melvorD:Mining', name: 'Mining' };
  hiring.delegableSkills = [mining];
  hiring.setWorker = (skill, id) => hiring.crew.assign(id, skill.id);
  const folk = hiring.crew.hire('Middle');
  const api = createApi({ getHiring: () => hiring, model });
  assert.ok(api.version >= 4);
  assert.equal(api.assign(folk.id, 'melvorD:Mining'), true);
  hiring.pending.set(mining, folk.id);
  assert.equal(api.setTravel(folk.id, 'walking'), true);
  assert.equal(api.travelOf(folk.id), 'walking');
  assert.equal(folk.skillId, null, 'walking unassigns');
  assert.equal(hiring.pending.has(mining), false);
  assert.equal(api.folkById(folk.id).travel, 'walking');
  // Arriving: given its work, it is no longer walking.
  assert.equal(api.assign(folk.id, 'melvorD:Mining'), true);
  assert.equal(api.travelOf(folk.id), 'idle');
});

test('api v3: hurt never eats, names the cause and reports a death', () => {
  const { hiring } = makeHiring();
  const folk = hiring.crew.hire('Junior');
  const calls = [];
  let hp = 100;
  hiring.health = {
    maxHpOf: () => 100,
    hpOf: () => hp,
    damage: (f, amount, opts) => { calls.push([f.id, amount, opts]); hp -= amount; return hp <= 0; },
  };
  const api = createApi({ getHiring: () => hiring, model });
  assert.deepEqual(api.hurt(folk.id, 10, { cause: 'hunger' }), { hp: 90, dead: false });
  assert.deepEqual(calls[0], [folk.id, 10, { eat: false, cause: 'hunger' }]);
  assert.deepEqual(api.hurt(folk.id, 90, { cause: 'hunger' }), { hp: 0, dead: true });
  assert.equal(api.hurt('nobody', 5), undefined);
});

test('api v5: another mod registers a trait, teaches it, fades it; views list held ids', () => {
  const { hiring } = makeHiring();
  // The game side's earn, drop and idsOf over the real model, as src/traits.mjs does them.
  const where = () => ({ level: 1, tier: 'Newbie' });
  hiring.traits = {
    earn: (folk, id) => hiring.outsideTraits?.has(id) === true && traitsModel.earn(folk.traitState, id, where()).length > 0,
    drop: (folk, id) => traitsModel.drop(folk.traitState, id, where()).length > 0,
    idsOf: (folk) => ({ held: folk.traitState.traits.map((t) => t.id), waiting: folk.traitState.waiting.map((t) => t.id) }),
  };
  const api = createApi({ getHiring: () => hiring, model });
  assert.ok(api.version >= 5);
  const folk = hiring.crew.hire('Junior');
  const def = { id: 'voyage:Seafarer', kind: 'good', media: 'seafarer.webp', name: 'Seafarer', effect: () => 'Half fuel as crew', lasts: 'For good' };
  assert.equal(api.earnTrait(folk.id, 'voyage:Seafarer'), false, 'not registered yet');
  const off = api.registerTrait(def);
  assert.equal(hiring.outsideTraits.get('voyage:Seafarer').name, 'Seafarer');
  assert.equal(api.earnTrait(folk.id, 'voyage:Seafarer'), true);
  assert.equal(api.earnTrait(folk.id, 'voyage:Seafarer'), false, 'already held');
  assert.equal(api.earnTrait('nobody', 'voyage:Seafarer'), false);
  assert.deepEqual(api.folkById(folk.id).traits, ['voyage:Seafarer']);
  assert.ok(Object.isFrozen(api.folkById(folk.id).traits));
  api.registerTrait({ ...def, id: 'voyage:Hardy' });
  assert.equal(api.earnTrait(folk.id, 'voyage:Hardy'), true, 'waits: one slot open');
  assert.deepEqual(api.traitsOf(folk.id), { held: ['voyage:Seafarer'], waiting: ['voyage:Hardy'] });
  assert.equal(api.dropTrait(folk.id, 'voyage:Seafarer'), true);
  assert.deepEqual(api.traitsOf(folk.id), { held: ['voyage:Hardy'], waiting: [] });
  assert.equal(api.dropTrait(folk.id, 'voyage:Seafarer'), false);
  assert.equal(api.traitsOf('nobody'), undefined);
  off();
  assert.equal(hiring.outsideTraits.has('voyage:Seafarer'), false);
  // A bad definition is refused at once.
  assert.throws(() => api.registerTrait({ ...def, id: 'Seafarer' }), /namespace/);
  assert.throws(() => api.registerTrait({ ...def, kind: 'great' }), /kind/);
  assert.throws(() => api.registerTrait({ ...def, media: '' }), /media/);
  assert.throws(() => api.registerTrait({ ...def, lasts: 3 }), /lasts/);
});

test('api v6: hirePrice and hire on the Shop\'s terms (licence, a free slot, the price in GP)', async () => {
  const pricing = await import('../src/pricing.mjs');
  const { hiring } = makeHiring();
  const paid = [];
  const licences = new Set();
  hiring.hasLicence = (tier) => licences.has(tier);
  hiring.folkCap = 2;
  hiring.game = { gp: { amount: 400000, remove(n) { this.amount -= n; paid.push(n); } } };
  const moves = [];
  hiring.events.on('folkMoved', (e) => moves.push(e));
  const api = createApi({ getHiring: () => hiring, model, pricing });
  assert.ok(api.version >= 6);
  assert.equal(api.hirePrice('Newbie'), 1000000);
  assert.equal(api.hirePrice('Captain'), undefined);
  assert.deepEqual(api.hire('Captain'), { refused: 'tier' });
  assert.deepEqual(api.hire('Newbie'), { refused: 'licence' });
  licences.add('Newbie');
  assert.deepEqual(api.hire('Newbie'), { refused: 'gp' });
  hiring.game.gp.amount = 2000000;
  const r = api.hire('Newbie', { name: 'Pip', travel: 'with', source: 'voyage' });
  assert.equal(r.folk.name, 'Pip');
  assert.equal(r.folk.travel, 'with');
  assert.equal(r.price, 1000000);
  assert.deepEqual(paid, [1000000]);
  assert.equal(moves.length, 1, 'coming along is told as a move');
  assert.equal(api.hirePrice('Newbie'), 1200000, 'the next one costs more, as in the Shop');
  hiring.crew.hire('Junior');
  assert.deepEqual(api.hire('Newbie'), { refused: 'full' }, 'the crew cap counts every Folk');
  assert.deepEqual(paid, [1000000], 'a refused hire pays nothing');
});

test('api v6: a hire at a share of the price pays that share, rounded up, and still raises the next price', async () => {
  const pricing = await import('../src/pricing.mjs');
  const { hiring } = makeHiring();
  const paid = [];
  hiring.hasLicence = () => true;
  hiring.folkCap = 5;
  hiring.game = { gp: { amount: 520000, remove(n) { this.amount -= n; paid.push(n); } } };
  const api = createApi({ getHiring: () => hiring, model, pricing });
  assert.deepEqual(api.hire('Newbie', { share: 0.6 }), { refused: 'gp' }, 'the share is what must be in hand');
  const r = api.hire('Newbie', { share: 0.5 });
  assert.equal(r.price, 500000);
  assert.deepEqual(paid, [500000]);
  assert.equal(api.hirePrice('Newbie'), 1200000);
  hiring.game.gp.amount = 1e9;
  assert.equal(api.hire('Newbie', { share: 1 / 3 }).price, 400000);
  assert.equal(api.hire('Newbie', { share: 7 }).price, pricing.hirePrice('Newbie', 2), 'never more than the full price');
  assert.equal(api.hire('Newbie', { share: 0 }).price, Math.ceil(pricing.hirePrice('Newbie', 3) * 0.25), 'never less than a quarter (v7)');
});

test('api v7: rules tells the hiring numbers another mod writes about', async () => {
  const pricing = await import('../src/pricing.mjs');
  const promotion = await import('../src/promotion.mjs');
  const milestones = await import('../src/milestones.mjs');
  const { hiring } = makeHiring();
  const api = createApi({ getHiring: () => hiring, model, rules: { promotion: { level: milestones.PROMOTION_LEVEL, mastery: promotion.MASTERY_GATE, costRate: promotion.PROMOTION_COST_RATE }, slotCaps: pricing.SHIFT_SLOT_CAP } });
  assert.deepEqual(api.rules(), { promotionLevel: 10, masteryGates: [20, 40, 60, 80], promotionCostRate: 0.6, slotCaps: [2, 4, 7, 10] });
  assert.deepEqual(createApi({ getHiring: () => hiring, model }).rules(), { promotionLevel: undefined, masteryGates: [], promotionCostRate: undefined, slotCaps: [] }, 'nothing injected: empty, never a throw');
});

test('api rules: the per-tier numbers and Hiring level steps, only when given (build .147)', async () => {
  const pricing = await import('../src/pricing.mjs');
  const milestones = await import('../src/milestones.mjs');
  const wages = await import('../src/wages.mjs');
  const produceRate = await import('../src/produce-rate.mjs');
  const qualification = await import('../src/qualification-model.mjs');
  const { hiring } = makeHiring();
  const api = createApi({ getHiring: () => hiring, model, rules: {
    tiers: { hireBase: pricing.HIRE_BASE_PRICE, wages: wages.WAGE_PER_HOUR, produceRates: produceRate.RATE_BY_TIER, hiringXPPerHour: milestones.HIRING_XP_PER_HOUR, qualification: qualification.QUALIFICATION_LEVELS },
    levels: { workOrders: 8, marks: 50, marksShare: 0.5, crewBonus: { per: 3, max: 15, topLevel: 99, topMax: 20 }, severance: [[1, 0.1], [45, 0.05], [90, 0]], qualificationLowering: 50 },
  } });
  const r = api.rules();
  assert.deepEqual(r.hireBase, [1000000, 5000000, 15000000, 40000000, 120000000]);
  assert.deepEqual(r.wages, [75000, 300000, 1000000, 3000000, 8000000]);
  assert.deepEqual(r.produceRates, [60, 80, 100, 120, 140]);
  assert.deepEqual(r.hiringXPPerHour, [60, 140, 220, 380, 600]);
  assert.deepEqual(r.qualification, [10, 30, 50, 70, 90]);
  assert.equal(r.workOrdersLevel, 8);
  assert.equal(r.marksLevel, 50);
  assert.equal(r.marksShare, 0.5);
  assert.deepEqual(r.crewBonus, { per: 3, max: 15, topLevel: 99, topMax: 20 });
  assert.deepEqual(r.firingSeverance, [[1, 0.1], [45, 0.05], [90, 0]]);
  assert.equal(r.qualificationLowering, 50);
  assert.ok(Object.isFrozen(r.hireBase) && Object.isFrozen(r.firingSeverance[0]), 'copies, frozen');
  assert.equal('hireBase' in createApi({ getHiring: () => hiring, model }).rules(), false, 'absent when not given');
  assert.equal('hiringXPFactor' in r, false, 'no factor given: no level-paced figures');
});

test('api v18: Hiring XP an hour at your Hiring level, read fresh on every call', async () => {
  const milestones = await import('../src/milestones.mjs');
  const { hiring } = makeHiring();
  let level = 50;
  const api = createApi({ getHiring: () => hiring, model, rules: {
    tiers: { hiringXPPerHour: milestones.HIRING_XP_PER_HOUR, get hiringXPFactor() { return milestones.workXPFactor(level); } },
  } });
  assert.ok(api.version >= 18);
  const at50 = api.rules();
  assert.equal(at50.hiringXPFactor, milestones.workXPFactor(50));
  assert.deepEqual(at50.hiringXPPerHourNow, [60, 140, 220, 380, 600].map((xp) => xp * milestones.workXPFactor(50)));
  assert.deepEqual(at50.hiringXPPerHour, [60, 140, 220, 380, 600], 'the base table stays as it was');
  assert.ok(Object.isFrozen(at50.hiringXPPerHourNow));
  level = 110;
  assert.equal(api.rules().hiringXPFactor, milestones.workXPFactor(110));
  assert.ok(api.rules().hiringXPPerHourNow[0] > at50.hiringXPPerHourNow[0], 'more at a higher level');
});

test('api v7: canHire says why a hire would be refused, and at what price', async () => {
  const pricing = await import('../src/pricing.mjs');
  const { hiring } = makeHiring();
  const licences = new Set();
  hiring.hasLicence = (tier) => licences.has(tier);
  hiring.folkCap = 1;
  hiring.game = { gp: { amount: 100, remove() {} } };
  const api = createApi({ getHiring: () => hiring, model, pricing });
  assert.ok(api.version >= 7);
  assert.deepEqual(api.canHire('Captain'), { ok: false, refused: 'tier' });
  assert.deepEqual(api.canHire('Newbie', { share: 0.5 }), { ok: false, refused: 'licence', price: 500000 });
  licences.add('Newbie');
  assert.deepEqual(api.canHire('Newbie', { share: 0.5 }), { ok: false, refused: 'gp', price: 500000 });
  hiring.game.gp.amount = 1e9;
  assert.deepEqual(api.canHire('Newbie', { share: 0.5 }), { ok: true, price: 500000 });
  hiring.crew.hire('Junior');
  assert.deepEqual(api.canHire('Newbie'), { ok: false, refused: 'full', price: 1000000 });
});

test('api v8: backup, restorePlan and restore go to the backup module, with the code as given', async () => {
  const { hiring } = makeHiring();
  const calls = [];
  const module = {
    backup: async () => { calls.push(['backup']); return { ok: true, code: 'FOLKS-BACKUP:j:x', summary: {} }; },
    restorePlan: async (code) => { calls.push(['restorePlan', code]); return { ok: true }; },
    restore: async (code) => { calls.push(['restore', code]); return { ok: true }; },
  };
  const api = createApi({ getHiring: () => hiring, model, getBackup: () => module });
  assert.ok(api.version >= 8);
  assert.equal((await api.backup()).code, 'FOLKS-BACKUP:j:x');
  assert.deepEqual(await api.restorePlan('FOLKS-BACKUP:z:abc'), { ok: true });
  assert.deepEqual(await api.restore('FOLKS-BACKUP:z:abc'), { ok: true });
  assert.deepEqual(calls, [['backup'], ['restorePlan', 'FOLKS-BACKUP:z:abc'], ['restore', 'FOLKS-BACKUP:z:abc']]);
});

test('api v8: without the backup module, with the mod off or before the skill exists, every backup call is unavailable', async () => {
  const { hiring } = makeHiring();
  const unavailable = { ok: false, why: 'unavailable' };
  for (const api of [
    createApi({ getHiring: () => hiring, model }),
    createApi({ getHiring: () => hiring, model, getBackup: () => undefined }),
    createApi({ getHiring: () => undefined, model, getBackup: () => ({ backup: async () => ({ ok: true }) }) }),
  ]) {
    assert.deepEqual(await api.backup(), unavailable);
    assert.deepEqual(await api.restorePlan('FOLKS-BACKUP:j:x'), unavailable);
    assert.deepEqual(await api.restore('FOLKS-BACKUP:j:x'), unavailable);
  }
  // A module found later (it loads after the API is made) is used from then on.
  let module;
  const api = createApi({ getHiring: () => hiring, model, getBackup: () => module });
  assert.deepEqual(await api.backup(), unavailable);
  module = { backup: async () => ({ ok: true, code: 'c' }) };
  assert.equal((await api.backup()).code, 'c');
});

test('api v10: mastery in the view, qualifies, and the haul calls go to the room module', () => {
  const { hiring } = makeHiring();
  const skill = { id: 'melvorD:Mining', name: 'Mining' };
  hiring.delegableSkills = [skill];
  hiring.masteryLevelOf = () => 42;
  hiring.qualification = { check: (folk, s) => ({ ok: s === skill && folk.tier !== 'Newbie', needs: 30 }) };
  const calls = [];
  const fakeRoom = {
    refreshAccess: (folk) => calls.push(['refresh', folk?.id]),
    accessOf: (folk) => (hiring.accessHook === undefined ? 'bank' : hiring.accessHook(folk)),
    roomOf: (folk) => ({ id: folk.id }),
    collect: (folk) => ({ collected: folk.id }),
    restockPlanOf: (folk) => ({ plan: folk.id }),
    restockResult: (folk, max, opts) => { calls.push(['restock', folk.id, max, opts.guard]); return { ok: true, actions: 3, items: [] }; },
    emptyToBank: (folk, opts) => { calls.push(['empty', folk.id, opts.inputs]); return { items: [], left: [], purse: [] }; },
  };
  const api = createApi({ getHiring: () => hiring, model });
  assert.ok(api.version >= 10);
  const junior = hiring.crew.hire('Junior');
  const newbie = hiring.crew.hire('Newbie');
  assert.equal(api.folkById(junior.id).mastery, 42);
  assert.deepEqual(api.qualifies(junior.id, 'melvorD:Mining'), { ok: true, needs: 30 });
  assert.deepEqual(api.qualifies(newbie.id, 'melvorD:Mining'), { ok: false, needs: 30 });
  assert.equal(api.qualifies('nobody', 'melvorD:Mining'), undefined);
  assert.equal(api.qualifies(junior.id, 'melvorD:Nope'), undefined);
  // v15: a combat skill with a level (Voyage's Gunner asks for Ranged), by the same rule; still nothing for an unknown id.
  const ranged = { id: 'melvorD:Ranged', level: 40 };
  hiring.anySkill = (id) => (id === ranged.id ? ranged : undefined);
  hiring.qualification = { check: (folk, s) => ({ ok: s === ranged && folk.tier !== 'Newbie', needs: 30 }) };
  assert.deepEqual(api.qualifies(junior.id, 'melvorD:Ranged'), { ok: true, needs: 30 });
  assert.deepEqual(api.qualifies(newbie.id, 'melvorD:Ranged'), { ok: false, needs: 30 });
  assert.equal(api.qualifies(junior.id, 'melvorD:Nope'), undefined);

  // Registered before the room module is there (either load order): the hook waits on the skill.
  const seen = [];
  const off = api.registerBankAccess((view) => { seen.push(view); return view.tier === 'Junior' ? 'room' : 'bank'; });
  assert.equal(typeof hiring.accessHook, 'function');
  assert.equal(api.room(junior.id), undefined, 'no room module yet');
  hiring.room = fakeRoom;
  assert.equal(api.accessOf(junior.id), 'room');
  assert.equal(api.accessOf(newbie.id), 'bank');
  assert.ok(Object.isFrozen(seen[0]), 'the hook gets views');
  assert.deepEqual(api.room(junior.id), { id: junior.id });
  assert.deepEqual(api.collect(junior.id), { collected: junior.id });
  assert.deepEqual(api.restockPlan(junior.id), { plan: junior.id });
  assert.equal(api.restock(junior.id, { maxActions: 5 }).actions, 3);
  assert.deepEqual(calls.at(-1), ['restock', junior.id, 5, false], 'the API caller is the guard');
  assert.equal(api.collect('nobody'), undefined);
  api.emptyToBank(junior.id, { inputs: true });
  assert.deepEqual(calls.at(-1), ['empty', junior.id, true]);
  const all = api.emptyToBank();
  assert.deepEqual(all.map((r) => r.id), [junior.id, newbie.id]);
  api.refreshBankAccess(junior.id);
  assert.deepEqual(calls.at(-1), ['refresh', junior.id]);
  api.refreshBankAccess();
  assert.deepEqual(calls.at(-1), ['refresh', undefined]);
  assert.throws(() => api.registerBankAccess('room'));
  off();
  assert.equal(hiring.accessHook, undefined);
  assert.equal(api.accessOf(junior.id), 'bank');
  assert.deepEqual(calls.at(-1), ['refresh', undefined], 'removing the hook asks every Folk again');
});

test('api v18: version is still a plain property, now 18', () => {
  const { hiring } = makeHiring();
  const api = createApi({ getHiring: () => hiring, model });
  assert.equal(API_VERSION, 18);
  assert.equal(typeof api.version, 'number');
  assert.ok(api.version >= 12, 'what released Voyage reads');
});

test('api v13: heal goes to health with its cause; an unknown Folk answers undefined', () => {
  const { hiring } = makeHiring();
  const folk = hiring.crew.hire('Junior');
  const calls = [];
  hiring.health = { heal: (f, hp, opts) => { calls.push([f.id, hp, opts]); return 321; } };
  const api = createApi({ getHiring: () => hiring, model });
  assert.equal(api.heal(folk.id, 125, { cause: 'rest' }), 321);
  assert.deepEqual(calls, [[folk.id, 125, { cause: 'rest' }]]);
  assert.equal(api.heal('nobody', 5), undefined);
});

test('api v13: the death keeper sees a Folk view and frozen things; bad defs are refused', () => {
  const { hiring } = makeHiring();
  const folk = hiring.crew.hire('Junior');
  let set;
  hiring.health = { maxHpOf: () => 500, setKeeper: (def) => { set = def; return () => { set = undefined; }; } };
  const api = createApi({ getHiring: () => hiring, model });
  assert.throws(() => api.registerDeathKeeper({}), /keep/);
  assert.throws(() => api.registerDeathKeeper({ keep: () => true, textFor: 'x' }), /textFor/);
  const seen = [];
  const off = api.registerDeathKeeper({ keep: (view, things) => { seen.push([view, things]); return true; }, textFor: () => 'cairn' });
  const things = { gear: [{ slot: 'Cape', itemId: 'bag', qty: 1 }], room: { haul: [{ itemId: 'ore', qty: 2 }], stock: [], town: [] }, purse: [], cause: 'band' };
  assert.equal(set.keep(folk, things), true);
  const [view, got] = seen[0];
  assert.equal(view.id, folk.id);
  assert.ok(Object.isFrozen(view) && Object.isFrozen(got) && Object.isFrozen(got.room.haul[0]));
  assert.deepEqual(got, things);
  assert.equal(set.textFor(folk.id), 'cairn');
  off();
  assert.equal(set, undefined);
});

test('api v13: raidRoom goes to the carriers module', () => {
  const { hiring } = makeHiring();
  hiring.carry = { raid: (target, gp) => ({ taken: [], gp: Math.min(gp, 5), target }) };
  const api = createApi({ getHiring: () => hiring, model });
  assert.deepEqual(api.raidRoom({ depot: 'tent' }, 9), { taken: [], gp: 5, target: { depot: 'tent' } });
});

test('api v13: a registered moment sees Folk views; a bad one throws; awayQueue opens items in turn', async () => {
  const { hiring } = makeHiring();
  const folk = hiring.crew.hire('Junior');
  globalThis.game = { _isInOnlineLoop: true };
  globalThis.Game ??= class {};
  const moments = installMoments({ onModsLoaded: (fn) => fn(), patch: () => ({ after: () => {} }) }, { getHiring: () => hiring, model: momentsModel, log: () => {} });
  const api = createApi({ getHiring: () => hiring, model });
  assert.throws(() => api.registerMoment({ id: 'voyage:Ford' }), /fits/);
  const seen = [];
  const off = api.registerMoment({
    id: 'voyage:Ford', fits: (v) => { seen.push(v); return v.travel === 'walking'; }, text: (v) => `${v.name} at a ford`,
    answers: [{ id: 'wade', label: 'Wade', apply: () => {} }, { id: 'wait', label: () => 'Wait', why: () => '', apply: () => {} }], defaultAnswer: 'wait',
  });
  const def = moments.get('voyage:Ford');
  assert.equal(def.fits(folk), false);
  assert.equal(seen[0].id, folk.id);
  assert.ok(Object.isFrozen(seen[0]), 'a view, not the record');
  assert.equal(def.text(folk), `${folk.name} at a ford`);
  assert.equal(def.answers[1].label(folk), 'Wait');
  assert.equal(def.weight, 1);
  off();
  assert.equal(moments.get('voyage:Ford'), undefined);

  assert.equal(api.awayQueue({ id: 'bad' }), false);
  const opened = [];
  let release;
  assert.equal(api.awayQueue({ id: 'voyage:fold', title: 'Bands', open: () => new Promise((r) => { opened.push('fold'); release = r; }) }), true);
  assert.equal(api.awayQueue({ id: 'other:x', title: 'X', open: async () => { opened.push('x'); } }), true);
  await new Promise((r) => { setTimeout(r, 2200); });
  assert.deepEqual(opened, ['fold'], 'the second waits for the first board to close');
  release();
  await new Promise((r) => { setTimeout(r, 900); });
  assert.deepEqual(opened, ['fold', 'x']);
  assert.deepEqual(moments.awayIds, []);
});

test('api v14: canAssign says why assign would refuse, without assigning', () => {
  const { hiring } = makeHiring();
  const mining = { id: 'melvorD:Mining', name: 'Mining' };
  const fishing = { id: 'melvorD:Fishing', name: 'Fishing' };
  hiring.delegableSkills = [mining, fishing];
  const asked = [];
  hiring.refusal = (kind, request) => { asked.push([kind, request.action, request.skillId]); return request.skillId === 'melvorD:Fishing' ? 'Not by the sea.' : ''; };
  const folk = hiring.crew.hire('Junior');
  const api = createApi({ getHiring: () => hiring, model });
  assert.ok(api.version >= 14);
  assert.deepEqual(api.canAssign(folk.id, 'melvorD:Mining'), { ok: true, why: null, reason: '' });
  assert.deepEqual(api.canAssign(folk.id, 'melvorD:Fishing'), { ok: false, why: 'refused', reason: 'Not by the sea.' });
  assert.deepEqual(asked, [['staff', 'assign', 'melvorD:Mining'], ['staff', 'assign', 'melvorD:Fishing']], 'the Worker box\'s own question');
  assert.equal(folk.skillId, null, 'nothing assigned');
  assert.deepEqual(api.canAssign(folk.id, 'melvorD:Nope'), { ok: false, why: 'skill', reason: '' });
  assert.deepEqual(api.canAssign('nobody', 'melvorD:Mining'), { ok: false, why: 'folk', reason: '' });
  assert.equal(api.canAssign(folk.id, null).ok, true, 'taking a skill away');
  hiring.crew.assign(folk.id, 'melvorD:Fishing');
  assert.equal(api.canAssign(folk.id, 'melvorD:Fishing').ok, true, 'the skill it already has is not asked again');
  assert.equal(asked.length, 2);
  assert.ok(Object.isFrozen(api.canAssign(folk.id, 'melvorD:Mining')));
});

test('api v16: elders() lists the Guild Elders as frozen views; elderRetired carries one', () => {
  const { hiring } = makeHiring();
  hiring.portrait = (tier) => `p-${tier}`;
  const api = createApi({ getHiring: () => hiring, model });
  const got = [];
  api.on('elderRetired', (p) => got.push(p));
  const a = hiring.crew.hire('Expert');
  const b = hiring.crew.hire('Expert');
  for (const f of [a, b]) {
    hiring.crew.setPath(f.id, 'Scholar');
    hiring.crew.assign(f.id, 'melvorD:Fishing');
    hiring.crew.retire(f.id);
  }
  const list = api.elders();
  assert.deepEqual(list.map((e) => [e.name, e.skillId, e.path, e.chair, e.portrait]), [
    [a.name, 'melvorD:Fishing', 'Scholar', true, 'p-Expert'],
    [b.name, 'melvorD:Fishing', 'Scholar', false, 'p-Expert'],
  ]);
  assert.ok(Object.isFrozen(list[0]));
  assert.equal(api.folks().length, 0, 'Elders are not crew');
  assert.equal(got.length, 2);
  assert.equal(got[1].seat, 'gallery');
  assert.ok(Object.isFrozen(got[1].elder));
  assert.equal(got[1].folk.id, b.id);
});
