import { test } from 'node:test';
import { FREEZE_MS } from '../src/health-model.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { FREEZE_MAX_MS, normalizeFrozen, NICK_MAX, cleanNick, createFolk, nickProblem, normalizeFolk, migrateRoot, parseRoot, serializeRoot, normalizeLost, normalizeTree, normalizeWorkshops, samePlace, SAVE_VERSION, TIERS } from '../src/folk.mjs';

test('createFolk fills defaults and rejects bad input', () => {
  const f = createFolk({ id: 'a', slot: 0, tier: 'Newbie', name: 'Ada' });
  assert.deepEqual(f, { id: 'a', slot: 0, tier: 'Newbie', name: 'Ada', skillId: null, job: null, jobMemory: {}, supplies: null, loadout: {}, debt: 0, debtCurrency: null, debtMs: 0, onStrike: false, cooldownTicks: 0, wageCarry: 0, overtime: false, strikes: 0, restartWhenReady: false, unionHold: false, restartPick: null, hp: null, place: null, travel: 'idle', hiredAt: 0, traitState: { traits: [], waiting: [], counts: {} }, paid: null, room: { haul: {}, stock: {}, town: {}, purse: {} }, ownStock: false, restockAt: null, townsfolk: false, demand: [], moment: null, queue: [], keep: null, pick: null, path: null, onSkillId: null, onSkillMs: 0 });
  assert.equal(createFolk({ id: 'a', slot: 0, tier: 'Newbie', name: 'Ada', paid: 4200 }).paid, 4200);
  assert.throws(() => createFolk({ id: 'a', slot: -1, tier: 'Newbie', name: 'Ada' }));
  assert.throws(() => createFolk({ id: 'a', slot: 0, tier: 'Boss', name: 'Ada' }));
  assert.throws(() => createFolk({ id: '', slot: 0, tier: 'Newbie', name: 'Ada' }));
});

test('normalizeFolk repairs optional fields and rejects impossible records', () => {
  const ok = normalizeFolk({ id: 'x', slot: 3, tier: 'Expert', name: 'Bram', debt: -5, strikes: 'two', loadout: [1], skillId: 42 });
  assert.equal(ok.debt, 0);
  assert.equal(ok.strikes, 0);
  assert.deepEqual(ok.loadout, {});
  assert.equal(ok.skillId, null);
  assert.equal(normalizeFolk(null), null);
  assert.equal(normalizeFolk({ slot: 0, tier: 'Newbie', name: 'x' }), null);
  assert.equal(normalizeFolk({ id: 'a', slot: 1.5, tier: 'Newbie', name: 'x' }), null);
});

test('migrateRoot upgrades a pre-version root (v0) to the current version', () => {
  const legacy = { folks: [{ id: 'a', slot: 0, tier: 'Junior', name: 'Cora' }] };
  const { root, applied } = migrateRoot(legacy);
  assert.deepEqual(applied, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  assert.equal(root.v, SAVE_VERSION);
  assert.equal(root.folks[0].strikes, 0);
  assert.equal(root.folks[0].cooldownTicks, 0);
  assert.equal('cooldownEnd' in root.folks[0], false);
  assert.deepEqual(root.reserve, {});
});

test('a broken record in an old save is dropped alone, whatever version the save is', () => {
  for (const v of [0, 1, 4, 7, 8, 9, 12, 13, 14]) {
    const folks = [null, { id: 'a', slot: 0, tier: 'Junior', name: 'Cora' }, 'junk', { id: 'b', slot: 1, tier: 'Junior', name: 'Bo' }];
    const parsed = parseRoot({ v, folks });
    assert.deepEqual(parsed.root.folks.map((f) => f.id), ['a', 'b'], `v${v}`);
    assert.equal(parsed.dropped, 2, `v${v}`);
    assert.notEqual(parsed.corrupt, true, `v${v}`);
    assert.equal(folks[0], null, 'the save read stays as it was');
  }
});

test('v1 → v2 converts a running wall-clock cooldown into ticks and flags unpaid debt as a strike', () => {
  const v1 = { v: 1, folks: [{ id: 'a', slot: 0, tier: 'Junior', name: 'Cora', debt: 50, cooldownEnd: Date.now() + 60000, strikes: 1 }] };
  const { root } = migrateRoot(v1);
  const folk = root.folks[0];
  assert.ok(folk.cooldownTicks > 1100 && folk.cooldownTicks <= 1200);
  assert.equal(folk.onStrike, true);
  assert.equal(folk.debtMs, 0);
});

test('v4 → v5 gives every Folk an empty trait state; parseRoot keeps a saved one', () => {
  const v4 = { v: 4, folks: [{ id: 'a', slot: 0, tier: 'Senior', name: 'Cora', strikes: 3 }] };
  const { root } = migrateRoot(v4);
  assert.deepEqual(root.folks[0].traitState, { traits: [], waiting: [], counts: {} });
  const saved = { traits: [{ id: 'Loyal' }], waiting: [{ id: 'Lucky' }], counts: { Frugal: 1000 } };
  const parsed = parseRoot({ v: 5, folks: [{ id: 'a', slot: 0, tier: 'Senior', name: 'Cora', traitState: saved }] });
  assert.deepEqual(parsed.root.folks[0].traitState, saved);
});

test('migrateRoot is a no-op on a current root and leaves newer roots alone', () => {
  const current = { v: SAVE_VERSION, folks: [] };
  const r1 = migrateRoot(current);
  assert.deepEqual(r1.applied, []);
  assert.equal(r1.root, current);
  const future = { v: SAVE_VERSION + 5, folks: [], extra: true };
  assert.equal(migrateRoot(future).root, future);
});

test('parseRoot never throws: corrupt JSON, wrong shapes and missing roots yield an empty crew', () => {
  for (const bad of ['{not json', '[]', 'null', '42', undefined, { v: 1, folks: 'nope' }]) {
    const r = parseRoot(bad);
    assert.deepEqual(r.root.folks, [], `input ${String(bad)}`);
  }
  assert.equal(parseRoot('{bad').corrupt, true);
  assert.equal(parseRoot({ v: 1, folks: 'nope' }).corrupt, false);
});

test('parseRoot drops invalid, duplicate-id and duplicate-slot records and sorts by slot', () => {
  const r = parseRoot({
    v: 1,
    folks: [
      { id: 'b', slot: 2, tier: 'Middle', name: 'B' },
      { id: 'a', slot: 0, tier: 'Newbie', name: 'A' },
      { id: 'a', slot: 5, tier: 'Newbie', name: 'dup id' },
      { id: 'c', slot: 2, tier: 'Senior', name: 'dup slot' },
      { id: 'd', slot: 1, tier: 'Nope', name: 'bad tier' },
    ],
  });
  assert.deepEqual(r.root.folks.map((f) => f.id), ['a', 'b']);
  assert.equal(r.dropped, 3);
});

test('serializeRoot / parseRoot round-trip preserves every field', () => {
  const folk = createFolk({ id: 'z', slot: 7, tier: TIERS[4], name: 'Zane', hiredAt: 123 });
  folk.skillId = 'melvorD:Mining';
  folk.loadout = { 'melvorD:Cape': { id: 'melvorF:Mining_Skillcape', qty: 1 } };
  folk.debt = 500;
  folk.debtCurrency = 'melvorD:GP';
  folk.debtMs = 6000;
  folk.onStrike = true;
  folk.cooldownTicks = 999;
  folk.wageCarry = 0.25;
  folk.strikes = 2;
  folk.place = { q: 14, r: 16 };
  folk.travel = 'with';
  const back = parseRoot(serializeRoot([folk], { 'melvorD:GP': 1500 }));
  assert.deepEqual(back.root.folks, [folk]);
  assert.deepEqual(back.root.reserve, { 'melvorD:GP': 1500 });
  assert.equal(back.applied.length, 0);
});

// A real save: slot 3 (FolksScanB) in the browser, Worker Folks 1.2.0, read from the game save on 20 Oct 2026.
const realV3 = readFileSync(new URL('./fixtures/save-v3-folksscanb.json', import.meta.url), 'utf8').trim();

test('a real v3 save migrates to v15: every Folk kept as it was, with no place, not travelling, no traits, no known cost, an empty room, no job, no moment, queue or pick, no path, no union hold and no keep lines', () => {
  const before = JSON.parse(realV3);
  const r = parseRoot(realV3);
  assert.deepEqual(r.applied, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  assert.equal(r.corrupt, false);
  assert.equal(r.dropped, 0);
  assert.equal(r.root.v, SAVE_VERSION);
  assert.deepEqual(r.root.workshops, { site: null, levels: {} });
  assert.deepEqual(r.root.tree, { replans: 0, nodes: [] });
  assert.deepEqual(r.root.moments, { gapMs: null, warned: false });
  assert.deepEqual(r.root.plans, []);
  assert.deepEqual(r.root.cairns, {});
  assert.equal(r.root.commissions, null);
  assert.deepEqual(r.root.elders, []);
  assert.deepEqual(r.root.elderSkills, {});
  assert.equal(r.root.folks.length, before.folks.length);
  r.root.folks.forEach((folk, i) => {
    const { place, travel, traitState, paid, room, ownStock, restockAt, townsfolk, restartPick, demand, job, jobMemory, supplies, moment, queue, pick, path, onSkillId, onSkillMs, unionHold, keep, ...rest } = folk;
    assert.equal(keep, null);
    assert.equal(path, null);
    assert.equal(unionHold, false);
    assert.equal(onSkillId, folk.skillId, 'its time on a skill counts from the one it works');
    assert.equal(onSkillMs, 0);
    assert.equal(moment, null);
    assert.deepEqual(queue, []);
    assert.equal(pick, null);
    assert.equal(job, null);
    assert.deepEqual(jobMemory, {});
    assert.equal(restockAt, null);
    assert.equal(townsfolk, false);
    assert.deepEqual(demand, []);
    assert.equal(restartPick, null);
    assert.equal(paid, null);
    assert.deepEqual(room, { haul: {}, stock: {}, town: {}, purse: {} });
    assert.equal(ownStock, false);
    assert.equal(place, null);
    assert.equal(travel, 'idle');
    assert.deepEqual(traitState, { traits: [], waiting: [], counts: {} });
    assert.deepEqual(rest, before.folks[i], folk.name);
  });
  assert.deepEqual(r.root.reserve, before.reserve);
  // Saved again, it reads back unchanged with nothing left to migrate.
  const again = parseRoot(serializeRoot(r.root.folks, r.root.reserve, r.root.frozen, r.root.board, r.root.lost, r.root.commissions, r.root.depots, r.root.moments, r.root.plans, r.root.cairns));
  assert.deepEqual(again.applied, []);
  assert.deepEqual(again.root, r.root);
});

test('place and travel: only plain integer hexes and known states survive', () => {
  const base = { id: 'a', slot: 0, tier: 'Newbie', name: 'A' };
  assert.deepEqual(normalizeFolk({ ...base, place: { q: -3, r: 7, extra: 1 } }).place, { q: -3, r: 7 });
  for (const bad of [{ q: 1.5, r: 0 }, { q: '1', r: 0 }, [1, 2], 'here', 5]) assert.equal(normalizeFolk({ ...base, place: bad }).place, null);
  assert.equal(normalizeFolk({ ...base, travel: 'flying' }).travel, 'idle');
  assert.equal(normalizeFolk({ ...base, travel: 'walking' }).travel, 'walking');
  assert.equal(normalizeFolk({ ...base, travel: 'with' }).travel, 'with');
});

test('a place keeps its map: the Abyss survives a save, an unknown map reads as the world', () => {
  const base = { id: 'a', slot: 0, tier: 'Newbie', name: 'A' };
  assert.deepEqual(normalizeFolk({ ...base, place: { q: 2, r: -1, m: 'abyss' } }).place, { q: 2, r: -1, m: 'abyss' });
  for (const m of ['world', 'Abyss', 1, null, undefined]) assert.deepEqual(normalizeFolk({ ...base, place: { q: 2, r: -1, m } }).place, { q: 2, r: -1 });
  const folk = createFolk({ id: 'b', slot: 0, tier: 'Newbie', name: 'B' });
  folk.place = { q: 4, r: 4, m: 'abyss' };
  const back = parseRoot(serializeRoot([folk]));
  assert.deepEqual(back.root.folks[0].place, { q: 4, r: 4, m: 'abyss' });
  assert.equal(samePlace({ q: 1, r: 1 }, { q: 1, r: 1 }), true);
  assert.equal(samePlace({ q: 1, r: 1 }, { q: 1, r: 1, m: 'abyss' }), false, 'the same numbers on two maps');
  assert.equal(samePlace({ q: 1, r: 1, m: 'abyss' }, { q: 1, r: 1, m: 'abyss' }), true);
  assert.equal(samePlace(null, null), false);
});

test('a room rides in the save and reads back as it was', () => {
  const folk = createFolk({ id: 'r', slot: 0, tier: 'Junior', name: 'Rook' });
  folk.room.haul['melvorD:Bird_Nest'] = { qty: 4, ms: 12_000 };
  folk.room.stock['melvorD:Coal_Ore'] = { qty: 90, ms: 45_000 };
  folk.room.town['melvorD:Oak_Logs'] = { qty: 300, ms: 900_000 };
  folk.room.purse['melvorD:GP'] = 1_250;
  folk.ownStock = true;
  folk.restockAt = 1.5;
  const back = parseRoot(serializeRoot([folk]));
  assert.deepEqual(back.root.folks[0].room, { haul: { 'melvorD:Bird_Nest': { qty: 4, ms: 12_000 } }, stock: { 'melvorD:Coal_Ore': { qty: 90, ms: 45_000 } }, town: { 'melvorD:Oak_Logs': { qty: 300, ms: 900_000 } }, purse: { 'melvorD:GP': 1_250 } });
  assert.equal(back.root.folks[0].ownStock, true);
  assert.equal(back.root.folks[0].restockAt, 1.5);
  assert.deepEqual(normalizeFolk({ ...folk, room: { purse: { a: -1, b: 'x', c: 2.5, '': 3 } } }).room.purse, { c: 2.5 });
  for (const bad of [0, -2, 'x', Infinity]) assert.equal(normalizeFolk({ ...folk, restockAt: bad }).restockAt, null);
  assert.deepEqual(normalizeFolk({ ...folk, room: 'full' }).room, { haul: {}, stock: {}, town: {}, purse: {} });
  assert.equal(normalizeFolk({ ...folk, ownStock: 'yes' }).ownStock, false);
  assert.equal(normalizeFolk({ ...folk, ownStock: true }).ownStock, true);
});

test('a Townsfolk stays one through the save; anything but true is not one', () => {
  const folk = createFolk({ id: 't', slot: 0, tier: 'Newbie', name: 'Tam' });
  assert.equal(folk.townsfolk, false);
  folk.townsfolk = true;
  assert.equal(parseRoot(serializeRoot([folk])).root.folks[0].townsfolk, true);
  assert.equal(normalizeFolk({ ...folk, townsfolk: 'yes' }).townsfolk, false);
  assert.equal(normalizeFolk({ ...folk, townsfolk: undefined }).townsfolk, false);
});

test('normalizeLost keeps whole stacks of frozen slots only', () => {
  const frozen = { 1: 9000 };
  assert.deepEqual(normalizeLost(undefined, frozen), {});
  assert.deepEqual(normalizeLost({ 1: [{ id: 'a', qty: 2, x: 1 }, { id: 'b', qty: 1.5 }, null], 2: [{ id: 'c', qty: 1 }], 3: 'x' }, frozen), { 1: [{ id: 'a', qty: 2 }] });
  const back = parseRoot(serializeRoot([], {}, frozen, null, { 1: [{ id: 'a', qty: 2 }] }));
  assert.deepEqual(back.root.lost, { 1: [{ id: 'a', qty: 2 }] });
});

test('v7 → v8 keeps each room as it was, adds an empty town side and no commissions yet', () => {
  const v7 = { v: 7, folks: [{ id: 'a', slot: 0, tier: 'Middle', name: 'Ada', room: { haul: { x: { qty: 2, ms: 10 } }, stock: {} } }], board: null };
  const { root, applied } = migrateRoot(v7);
  assert.deepEqual(applied, [7, 8, 9, 10, 11, 12, 13, 14]);
  assert.deepEqual(root.folks[0].room, { haul: { x: { qty: 2, ms: 10 } }, stock: {}, town: {}, purse: {} });
  assert.equal(root.commissions, null);
});

test('v8 → v9 keeps each room as it was, adds an empty purse and auto-restock off', () => {
  const v8 = { v: 8, folks: [{ id: 'a', slot: 0, tier: 'Middle', name: 'Ada', ownStock: true, room: { haul: {}, stock: { c: { qty: 9, ms: 30 } }, town: { t: { qty: 1, ms: 5 } } } }], board: null, commissions: null };
  const { root, applied } = migrateRoot(v8);
  assert.deepEqual(applied, [8, 9, 10, 11, 12, 13, 14]);
  assert.equal(root.v, SAVE_VERSION);
  assert.deepEqual(root.folks[0].room, { haul: {}, stock: { c: { qty: 9, ms: 30 } }, town: { t: { qty: 1, ms: 5 } }, purse: {} });
  assert.equal(root.folks[0].restockAt, null);
  assert.equal(root.folks[0].ownStock, true);
});

test('v9 → v10 gives every Folk no job and an empty job memory, the rest as it was', () => {
  const v9 = { v: 9, folks: [{ id: 'a', slot: 0, tier: 'Middle', name: 'Ada', skillId: 'melvorD:Mining', restockAt: 2 }], board: null, commissions: null };
  const { root, applied } = migrateRoot(v9);
  assert.deepEqual(applied, [9, 10, 11, 12, 13, 14]);
  assert.equal(root.v, SAVE_VERSION);
  assert.equal(root.folks[0].job, null);
  assert.deepEqual(root.folks[0].jobMemory, {});
  assert.equal(root.folks[0].skillId, 'melvorD:Mining');
  assert.equal(root.folks[0].restockAt, 2);
});

test('a job survives a reload; a Folk on a skill holds no job; the memory keeps plain strings only', () => {
  const base = { id: 'x', slot: 0, tier: 'Junior', name: 'Bram' };
  const f = normalizeFolk({ ...base, job: 'worker_folks:Quartermaster', jobMemory: { food0: 'melvorD:Shark', ammo: 'melvorD:Rune_Arrows', bad: 3, '': 'x' } });
  assert.equal(f.job, 'worker_folks:Quartermaster');
  assert.deepEqual(f.jobMemory, { food0: 'melvorD:Shark', ammo: 'melvorD:Rune_Arrows' });
  assert.equal(normalizeFolk({ ...base, skillId: 'melvorD:Mining', job: 'worker_folks:Quartermaster' }).job, null);
  assert.equal(normalizeFolk({ ...base, job: '' }).job, null);
  assert.deepEqual(normalizeFolk({ ...base, jobMemory: ['x'] }).jobMemory, {});
  assert.equal(normalizeFolk({ ...base, supplies: 'b' }).supplies, 'b');
  assert.equal(normalizeFolk({ ...base, supplies: base.id }).supplies, null, 'never itself');
  assert.equal(normalizeFolk({ ...base, supplies: 3 }).supplies, null);
});

test('the commissions state rides in the save as an object; anything else reads as none', () => {
  const state = { commissions: [{ id: 'c1' }], ticks: 5, standing: { points: 12 } };
  assert.deepEqual(parseRoot(serializeRoot([], {}, {}, null, {}, state)).root.commissions, state);
  assert.equal(parseRoot({ v: 8, folks: [], commissions: [1, 2] }).root.commissions, null);
  assert.equal(parseRoot({ v: 8, folks: [], commissions: 'x' }).root.commissions, null);
});

test('the pick to restart on is kept only while a strike or its restart is pending', () => {
  const base = { id: 'x', slot: 0, tier: 'Newbie', name: 'Bram', debt: 10, debtCurrency: 'melvorD:GP' };
  assert.deepEqual(normalizeFolk({ ...base, onStrike: true, restartPick: { trees: ['melvorD:Oak'] } }).restartPick, { trees: ['melvorD:Oak'] });
  assert.deepEqual(normalizeFolk({ ...base, debt: 0, restartWhenReady: true, restartPick: { cook: 'melvorD:Fire' } }).restartPick, { cook: 'melvorD:Fire' });
  assert.equal(normalizeFolk({ ...base, debt: 0, restartPick: { cook: 'melvorD:Fire' } }).restartPick, null, 'nothing pending: dropped');
  assert.equal(normalizeFolk({ ...base, onStrike: true, restartPick: ['x'] }).restartPick, null);
  assert.equal(normalizeFolk({ ...base, onStrike: true }).restartPick, null);
});

test('nicknames: tidied, length, characters, taken', () => {
  assert.equal(cleanNick("  Big   O'Bram "), 'Big O’Bram');
  assert.equal(nickProblem('Big Bram'), null);
  assert.equal(nickProblem('Ólafur-2.'), null);
  assert.equal(nickProblem('李小龙'), null);
  assert.equal(nickProblem('   '), 'empty');
  assert.equal(nickProblem('x'.repeat(NICK_MAX)), null);
  assert.equal(nickProblem('x'.repeat(NICK_MAX + 1)), 'long');
  for (const bad of ['<img src=x>', 'a&b', 'a"b', 'a`b', '-dash']) assert.equal(nickProblem(bad), 'chars', bad);
  assert.equal(nickProblem('big bram', ['Big Bram']), 'taken');
});

test('a nickname survives a save; markup in a stored name does not', () => {
  const kept = normalizeFolk({ id: 'a', slot: 0, tier: 'Newbie', name: 'Big Bram', born: 'Bram the Chair Expert' });
  assert.equal(kept.name, 'Big Bram');
  assert.equal(kept.born, 'Bram the Chair Expert');
  assert.equal(normalizeFolk({ id: 'a', slot: 0, tier: 'Newbie', name: 'Ada' }).born, undefined);
  assert.equal(normalizeFolk({ id: 'a', slot: 0, tier: 'Newbie', name: '<b>Ada</b>' }).name, 'bAda/b');
  assert.equal(normalizeFolk({ id: 'a', slot: 0, tier: 'Newbie', name: '<>', born: 'Ada' }).name, 'Ada');
  assert.equal(normalizeFolk({ id: 'a', slot: 0, tier: 'Newbie', name: '<>' }).name, 'Folk');
});

test('a nickname can not be a reserved word or stack marks on one letter', () => {
  assert.equal(nickProblem('You', [], ['You']), 'reserved');
  assert.equal(nickProblem('you', [], ['You']), 'reserved');
  assert.equal(nickProblem('Youri', [], ['You']), null);
  assert.equal(nickProblem(`a${'\u0301'.repeat(23)}`), 'chars');
});

test('v10 → v11 gives every Folk no moment, queue or pick, and the root a fresh moment clock, no plans and no cairns', () => {
  const v10 = { v: 10, folks: [{ id: 'a', slot: 0, tier: 'Middle', name: 'Ada', skillId: 'melvorD:Smithing', job: null, jobMemory: {}, supplies: null }], board: null, commissions: null, depots: {} };
  const { root, applied } = migrateRoot(v10);
  assert.deepEqual(applied, [10, 11, 12, 13, 14]);
  assert.equal(root.v, SAVE_VERSION);
  assert.equal(root.folks[0].moment, null);
  assert.deepEqual(root.folks[0].queue, []);
  assert.equal(root.folks[0].pick, null);
  assert.deepEqual(root.moments, { gapMs: null, warned: false });
  assert.deepEqual(root.plans, []);
  assert.deepEqual(root.cairns, {});
});

test('a moment, a queue and a pick survive a reload; bad ones are dropped', () => {
  const base = { id: 'x', slot: 0, tier: 'Junior', name: 'Bram', skillId: 'melvorD:Smithing' };
  const f = normalizeFolk({ ...base, moment: { id: 'voyage:Ford', leftMs: 3600000.7 }, queue: [{ recipeId: 'melvorD:Steel_Bar', count: 500, made: 12 }, { recipeId: 'melvorD:Steel_Platebody', count: null }], pick: { recipeId: 'melvorD:Steel_Bar' } });
  assert.deepEqual(f.moment, { id: 'voyage:Ford', leftMs: 3600000 });
  assert.deepEqual(f.queue, [{ recipeId: 'melvorD:Steel_Bar', count: 500, made: 12 }, { recipeId: 'melvorD:Steel_Platebody', count: null, made: 0 }]);
  assert.deepEqual(f.pick, { recipeId: 'melvorD:Steel_Bar' });
  assert.equal(normalizeFolk({ ...base, moment: { id: 'Ford', leftMs: 5 } }).moment, null, 'an id with no namespace');
  assert.equal(normalizeFolk({ ...base, moment: { id: 'voyage:Ford', leftMs: 0 } }).moment, null, 'run out');
  const four = Array.from({ length: 4 }, (_, i) => ({ recipeId: `r${i}`, count: 1 }));
  assert.equal(normalizeFolk({ ...base, queue: four }).queue.length, 3, 'three steps at most');
  assert.deepEqual(normalizeFolk({ ...base, queue: [{ recipeId: '' }, null, { count: 2 }] }).queue, []);
  assert.deepEqual(normalizeFolk({ ...base, skillId: null, queue: [{ recipeId: 'r', count: 1 }] }).queue, [], 'no skill, no queue');
  assert.equal(normalizeFolk({ ...base, pick: [1] }).pick, null);
});

test('cairns are kept only for frozen slots, plans only up to five, the moment clock cleaned', () => {
  const later = Date.now() + 3600000;
  const r = parseRoot({ v: 11, folks: [], frozen: { 2: later }, cairns: { 2: 'dead-folk', 3: 'not-frozen', 4: '' }, plans: [{ id: 'p' }, null, [], ...Array.from({ length: 6 }, (_, i) => ({ id: `q${i}` }))], moments: { gapMs: -5, warned: 'yes' } });
  assert.deepEqual(r.root.cairns, { 2: 'dead-folk' });
  assert.equal(r.root.plans.length, 5);
  assert.deepEqual(r.root.plans[0], { id: 'p' });
  assert.deepEqual(r.root.moments, { gapMs: null, warned: false });
  assert.deepEqual(parseRoot({ v: 11, folks: [], moments: { gapMs: 7200000.5, warned: true } }).root.moments, { gapMs: 7200000, warned: true });
});

test('v11 → v12 gives every Folk no path, the rest as it was', () => {
  const v11 = { v: 11, folks: [{ id: 'a', slot: 0, tier: 'Senior', name: 'Ada', skillId: 'melvorD:Smithing', moment: null, queue: [], pick: null }], board: null, commissions: null, depots: {}, moments: { gapMs: null, warned: false }, plans: [], cairns: {} };
  const { root, applied } = migrateRoot(v11);
  assert.deepEqual(applied, [11, 12, 13, 14]);
  assert.equal(root.v, SAVE_VERSION);
  assert.equal(root.folks[0].path, null);
  assert.equal(root.folks[0].skillId, 'melvorD:Smithing');
});

test('a path survives a reload at Master and Foreman; below Master or unknown it is dropped', () => {
  const base = { id: 'x', slot: 0, name: 'Bram', skillId: 'melvorD:Smithing' };
  assert.equal(normalizeFolk({ ...base, tier: 'Senior', path: 'Hustler' }).path, 'Hustler');
  assert.equal(normalizeFolk({ ...base, tier: 'Expert', path: 'Scholar' }).path, 'Scholar');
  assert.equal(normalizeFolk({ ...base, tier: 'Middle', path: 'Hustler' }).path, null);
  assert.equal(normalizeFolk({ ...base, tier: 'Senior', path: 'Craftsman' }).path, null);
  assert.equal(normalizeFolk({ ...base, tier: 'Senior' }).path, null);
  assert.equal(createFolk({ id: 'n', slot: 1, tier: 'Expert', name: 'New' }).path, null);
  const f = normalizeFolk({ ...base, tier: 'Expert', path: 'Steady' });
  const again = parseRoot(serializeRoot([f], undefined, {}, null, {}, null, {}, undefined, [], {}));
  assert.deepEqual(again.applied, []);
  assert.equal(again.root.folks[0].path, 'Steady');
});

test('v13 → v14 gives every Folk no union hold and the root an empty Guild tree, the rest as it was', () => {
  const v13 = { v: 13, folks: [{ id: 'a', slot: 0, tier: 'Senior', name: 'Ada', skillId: 'melvorD:Smithing', cooldownTicks: 40, path: 'Hustler' }], elders: [], elderSkills: {} };
  const { root, applied } = migrateRoot(v13);
  assert.deepEqual(applied, [13, 14]);
  assert.equal(root.v, SAVE_VERSION);
  assert.equal(root.folks[0].unionHold, false);
  assert.equal(root.folks[0].path, 'Hustler');
  assert.deepEqual(root.tree, { replans: 0, nodes: [] });
});

test('a union hold is kept only while a cooldown runs', () => {
  const base = { id: 'x', slot: 0, tier: 'Junior', name: 'Bram' };
  assert.equal(normalizeFolk({ ...base, unionHold: true, cooldownTicks: 30 }).unionHold, true);
  assert.equal(normalizeFolk({ ...base, unionHold: true, cooldownTicks: 0 }).unionHold, false);
  assert.equal(normalizeFolk({ ...base, unionHold: 'yes', cooldownTicks: 30 }).unionHold, false);
});

test('normalizeTree keeps a whole re-plan count and unique node ids; junk becomes an empty tree', () => {
  assert.deepEqual(normalizeTree(null), { replans: 0, nodes: [] });
  assert.deepEqual(normalizeTree({ replans: 3, nodes: ['worker_folks:L1', 'worker_folks:L1', '', 5, 'worker_folks:W1'] }), { replans: 3, nodes: ['worker_folks:L1', 'worker_folks:W1'] });
  assert.deepEqual(normalizeTree({ replans: -2, nodes: 'x' }), { replans: 0, nodes: [] });
  assert.equal(normalizeTree({ replans: 3.7 }).replans, 0);
  assert.equal(normalizeTree({ replans: 999 }).replans, 60);
  assert.equal(normalizeTree({ nodes: Array.from({ length: 80 }, (_, i) => `n${i}`) }).nodes.length, 64);
  const tree = { replans: 2, nodes: ['worker_folks:H1'] };
  const back = parseRoot(serializeRoot([], undefined, {}, null, {}, null, {}, undefined, [], {}, [], {}, tree));
  assert.deepEqual(back.applied, []);
  assert.deepEqual(back.root.tree, tree);
});

test('v14 → v15 gives every Folk no keep lines and the root no workshop, the rest as it was', () => {
  const v14 = { v: 14, folks: [{ id: 'a', slot: 0, tier: 'Senior', name: 'Ada', skillId: 'melvorD:Smithing', queue: [{ recipeId: 'melvorF:Bronze_Bar', count: 5, made: 1 }] }], tree: { replans: 1, nodes: ['worker_folks:H1'] } };
  const { root, applied } = parseRoot(v14);
  assert.deepEqual(applied, [14]);
  assert.equal(root.folks[0].keep, null);
  assert.equal(root.folks[0].queue.length, 1);
  assert.deepEqual(root.tree, { replans: 1, nodes: ['worker_folks:H1'] });
  assert.deepEqual(root.workshops, { site: null, levels: {} });
});

test('keep lines belong to a skill and survive a save', () => {
  const base = { id: 'a', slot: 0, tier: 'Junior', name: 'A', keep: { lines: [{ id: 'melvorD:Copper', qty: 500 }], mark: 25, at: ['melvorD:Copper'], busy: true, changing: true } };
  assert.equal(normalizeFolk(base).keep, null);
  const f = normalizeFolk({ ...base, skillId: 'melvorD:Mining' });
  assert.deepEqual(f.keep, { on: true, mark: 25, last: false, lines: [{ id: 'melvorD:Copper', qty: 500 }], at: ['melvorD:Copper'], busy: true, changing: true, todo: [], wait: null, held: false });
  assert.deepEqual(parseRoot(serializeRoot([f])).root.folks[0].keep, f.keep);
});

test('workshops: known levels and one site with whole counts; a site for a finished one goes', () => {
  assert.deepEqual(normalizeWorkshops(null), { site: null, levels: {} });
  assert.deepEqual(normalizeWorkshops({ levels: { a: 2, b: 9, c: 0, d: 1.5, '': 1 }, site: { skillId: 'a', made: { x: 3.9, y: -1, z: 'q' } } }), { site: { skillId: 'a', made: { x: 3 } }, levels: { a: 2, b: 4 } });
  assert.equal(normalizeWorkshops({ levels: { b: 4 }, site: { skillId: 'b', made: {} } }).site, null);
  const w = { site: { skillId: 'a', made: { x: 3 } }, levels: { a: 1 } };
  const back = parseRoot(serializeRoot([], undefined, {}, null, {}, null, {}, undefined, [], {}, [], {}, undefined, w));
  assert.deepEqual(back.root.workshops, w);
});

test('a frozen slot thaws within a day whatever the clock said when it froze', () => {
  assert.equal(FREEZE_MAX_MS, FREEZE_MS);
  const now = 1e12;
  assert.deepEqual(normalizeFrozen({ 1: now + 9 * FREEZE_MAX_MS, 2: now + 5, 3: now - 1 }, now), { 1: now + FREEZE_MAX_MS, 2: now + 5 });
});
