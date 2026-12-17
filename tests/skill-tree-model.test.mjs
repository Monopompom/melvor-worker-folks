import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isKeystone, keystoneFree, keystoneOf, replanPrice, restorePlan, checkTreeData, REPLAN_STEPS_MAX,
} from '../src/skill-tree-model.mjs';
import { TREE_ID, KEYSTONES, REPLAN_BASE } from '../src/skill-tree.mjs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const pack = JSON.parse(read('data/guild-tree.json'));
const hiringData = JSON.parse(read('data/hiring.json'));
const en = JSON.parse(read('languages/en.json'));
const treeData = pack.data.skillData[0].data.skillTrees[0];
const modifierIds = hiringData.data.modifiers.map((m) => m.id);
const ns = (id) => `worker_folks:${id}`;
const nodes = treeData.nodes.map((n) => ({ id: ns(n.id), points: n.costs.points, parents: n.parents ?? [] }));
const L = ['L1', 'L2', 'L3', 'L4', 'L5', 'LK'].map(ns);
const W = ['W1', 'W2', 'W3', 'W4', 'W5', 'WK'].map(ns);
const H = ['H1', 'H2', 'H3', 'H4', 'H5', 'HK'].map(ns);

test('the tree data is sound: Hiring\'s abyssal levels, 18 nodes, full parent ids, declared modifiers, three keystones', () => {
  assert.equal(pack.namespace, 'worker_folks');
  assert.equal(pack.data.skillData[0].skillID, 'worker_folks:Hiring');
  assert.equal(pack.data.skillData[0].data.hasAbyssalLevels, true);
  assert.equal(ns(treeData.id), TREE_ID);
  assert.deepEqual(pack.data.skillTreesDisplayOrder, [{ insertAt: 'End', ids: ['worker_folks:Hiring'] }]);
  assert.equal(treeData.nodes.length, 18);
  assert.deepEqual(checkTreeData(treeData, { ns: 'worker_folks', modifierIds, keystones: KEYSTONES }), []);
});

test('three wings of five nodes and a keystone, 2 to 6 points and 12 for the keystone, each keystone after its wing', () => {
  for (const wing of [L, W, H]) {
    assert.deepEqual(wing.map((id) => nodes.find((n) => n.id === id).points), [2, 3, 4, 5, 6, 12]);
    wing.slice(1).forEach((id, i) => assert.deepEqual(nodes.find((n) => n.id === id).parents, [wing[i]]));
    assert.deepEqual(nodes.find((n) => n.id === wing[0]).parents, []);
  }
  assert.deepEqual(KEYSTONES, [L[5], W[5], H[5]]);
  const total = nodes.reduce((sum, n) => sum + n.points, 0);
  assert.equal(total, 96, 'more than the 59 points of abyssal level 60: the tree is a choice');
});

test('the checker names a bare parent id, an undeclared modifier, bad points and a missing keystone', () => {
  const bad = { nodes: [{ id: 'A', costs: { points: 0 }, parents: ['A0'], modifiers: { 'worker_folks:nope': 1, 'melvorD:x': 1 } }] };
  assert.deepEqual(checkTreeData(bad, { ns: 'worker_folks', modifierIds, keystones: ['worker_folks:K'] }), [
    'A: points', 'A: parent A0', 'A: modifier worker_folks:nope', 'A: modifier melvorD:x', 'keystone worker_folks:K missing',
  ]);
});

test('every modifier the tree gives has its text in English; inverted are the three costs and the cooldown cut', () => {
  const used = new Set(treeData.nodes.flatMap((n) => Object.keys(n.modifiers).map((m) => m.slice('worker_folks:'.length))));
  for (const id of used) {
    const decl = hiringData.data.modifiers.find((m) => m.id === id);
    const langs = decl.allowedScopes.flatMap((s) => s.descriptions.map((d) => d.lang));
    assert.ok(langs.length > 0, id);
    for (const key of langs) assert.equal(typeof en[key], 'string', `${id} ${key}`);
  }
  const inverted = hiringData.data.modifiers.filter((m) => m.inverted === true).map((m) => m.id).sort();
  assert.deepEqual(inverted, ['elderRetireHours', 'folkAbyssalWage', 'folkCooldown', 'folkUnionContract']);
  // The tree is named with the game's own "Abyssal", as the game's skills name theirs, so the game translates it.
  assert.equal(treeData.nameLang, 'SPELL_CATEGORY_Abyssal');
});

test('one keystone at a time: free while none or the same one is bought', () => {
  assert.equal(isKeystone(L[5], KEYSTONES), true);
  assert.equal(isKeystone(L[4], KEYSTONES), false);
  assert.equal(keystoneFree([], W[5], KEYSTONES), true);
  assert.equal(keystoneFree([...L], W[5], KEYSTONES), false);
  assert.equal(keystoneFree([...L], L[5], KEYSTONES), true);
  assert.equal(keystoneFree([...L], W[4], KEYSTONES), true, 'other nodes stay free');
  assert.equal(keystoneOf([L[0], H[5]], KEYSTONES), H[5]);
  assert.equal(keystoneOf([L[0]], KEYSTONES), null);
  assert.equal(keystoneFree(undefined, W[5], KEYSTONES), true);
  assert.equal(keystoneFree([L[5]], W[5], undefined), true, 'no keystones named: no rule');
});

test('the re-plan costs 500K Abyssal Pieces, doubling each time, never reset, capped in growth', () => {
  assert.equal(REPLAN_BASE, 500000);
  assert.deepEqual([0, 1, 2, 3].map((n) => replanPrice(n, REPLAN_BASE)), [500000, 1000000, 2000000, 4000000]);
  assert.equal(replanPrice(-3, REPLAN_BASE), 500000);
  assert.equal(replanPrice('x', REPLAN_BASE), 500000);
  assert.equal(replanPrice(99, REPLAN_BASE), replanPrice(REPLAN_STEPS_MAX, REPLAN_BASE));
  assert.ok(Number.isSafeInteger(replanPrice(REPLAN_STEPS_MAX, REPLAN_BASE)));
  assert.equal(replanPrice(1, undefined), 0);
});

test('a backup puts back the nodes the points reach, parents first, one keystone', () => {
  // Abyssal 30: 29 points. L1..L5 = 20, then W1 (2) and W2 (3) = 25; W3 (4) = 29.
  const plan = restorePlan([W[0], ...L.slice(0, 5), W[1], W[2], W[3]], nodes, 30, KEYSTONES);
  assert.deepEqual([...plan.buy].sort(), [...L.slice(0, 5), W[0], W[1], W[2]].sort());
  assert.equal(plan.points, 0);
  // A child without its parent stays out; unknown ids are dropped.
  assert.deepEqual(restorePlan([H[1], 'worker_folks:ZZ'], nodes, 60, KEYSTONES), { buy: [], points: 59 });
  // Two keystones in an edited backup: only the first that fits goes back.
  const both = restorePlan([...L, ...W], nodes, 61, KEYSTONES);
  assert.equal(both.buy.filter((id) => KEYSTONES.includes(id)).length, 1);
  // No level, no points; junk input is an empty plan.
  assert.deepEqual(restorePlan([L[0]], nodes, 1, KEYSTONES), { buy: [], points: 0 });
  assert.deepEqual(restorePlan(null, null, 'x', KEYSTONES), { buy: [], points: 0 });
});
