import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectionOf, startAgain, forgetPick, toSaved, fromSaved, realmOf } from '../src/resume.mjs';

test('trees: the pick is the tree set, replayed through selectTree', () => {
  const calls = [];
  const wc = { activeTrees: new Set(['oak', 'willow']), selectTree(t) { calls.push(t); this.activeTrees.add(t); }, start() { calls.push('start'); } };
  const pick = selectionOf(wc);
  assert.deepEqual(pick, { trees: ['oak', 'willow'] });
  wc.activeTrees.clear();
  startAgain(wc, pick);
  assert.deepEqual(calls, ['oak', 'willow']);
});

test('rock, vein and dig site go back through the game\'s click starters', () => {
  const calls = [];
  const mining = { selectedRock: 'copper', onRockClick(r) { calls.push(`rock ${r}`); } };
  const pick = selectionOf(mining);
  mining.selectedRock = undefined;
  startAgain(mining, pick);
  const harvesting = { selectedVein: 'v1', onVeinClick(v) { calls.push(`vein ${v}`); } };
  const vein = selectionOf(harvesting);
  harvesting.selectedVein = undefined;
  startAgain(harvesting, vein);
  const arch = { currentDigSite: 'old', startDigging(d) { calls.push(`dig ${d}`); }, start() { calls.push('start'); } };
  const site = selectionOf(arch);
  arch.currentDigSite = undefined;
  startAgain(arch, site);
  assert.deepEqual(calls, ['rock copper', 'vein v1', 'dig old']);
});

test('Cartography restarts by mode; the survey queue is rebuilt in order', () => {
  const calls = [];
  const queue = { items: ['a', 'b'], forEachForward(fn) { this.items.forEach(fn); }, queue(h) { calls.push(`queue ${h}`); } };
  const carto = { _actionMode: 1, surveyQueue: queue, startAutoSurvey(h) { calls.push(`auto ${h}`); }, startSurveyQueue() { calls.push('queue start'); },
    startMakingPaper(r) { calls.push(`paper ${r}`); }, startUpgradingMap(d) { calls.push(`upgrade ${d}`); } };
  const q = selectionOf(carto);
  assert.deepEqual(q, { mode: 1, hexes: ['a', 'b'] });
  startAgain(carto, q);
  Object.assign(carto, { _actionMode: 2, autoSurveyHex: 'h' }); startAgain(carto, selectionOf(carto));
  Object.assign(carto, { _actionMode: 3, selectedPaperRecipe: 'p' }); startAgain(carto, selectionOf(carto));
  Object.assign(carto, { _actionMode: 4, selectedMapUpgradeDigsite: 'd' }); startAgain(carto, selectionOf(carto));
  carto._actionMode = 0;
  assert.equal(selectionOf(carto), null);
  assert.deepEqual(calls, ['queue a', 'queue b', 'queue start', 'auto h', 'paper p', 'upgrade d']);
});

test('Woodcutting with no tree to go back to is not started', () => {
  let started = 0;
  const wc = { activeTrees: new Set(), selectTree() {}, start() { started += 1; } };
  startAgain(wc, undefined);
  startAgain(wc, { trees: [] });
  assert.equal(started, 0);
  wc.activeTrees.add('oak');
  startAgain(wc, undefined);
  assert.equal(started, 1, 'a tree still selected: a plain start()');
});

test('Thieving with no NPC to go back to is not started', () => {
  let started = 0;
  const thieving = { currentNPC: undefined, currentArea: undefined, startThieving() { started += 10; }, start() { started += 1; } };
  startAgain(thieving, null);
  assert.equal(started, 0);
  thieving.currentNPC = 'man';
  startAgain(thieving, null);
  assert.equal(started, 1, 'an NPC still chosen: a plain start()');
});

test('a skill that keeps its own pick gets a plain start()', () => {
  let started = 0;
  const fishing = { selectedFish: 'shrimp', start() { started += 1; } };
  assert.equal(selectionOf(fishing), null);
  startAgain(fishing, null);
  assert.equal(started, 1);
});

test('Fishing and Thieving: area and NPC come back through their starters once a reload has dropped them', () => {
  const calls = [];
  const fishing = { activeFishingArea: 'sea', onAreaStartButtonClick(a) { calls.push(`fish ${a}`); }, start() { calls.push('start'); } };
  const area = selectionOf(fishing);
  assert.deepEqual(area, { area: 'sea' });
  startAgain(fishing, area);
  fishing.activeFishingArea = undefined;
  assert.equal(selectionOf(fishing), null, 'no area: nothing to keep');
  startAgain(fishing, area);
  const thieving = { currentArea: 'town', currentNPC: 'man', startThieving(a, n) { calls.push(`thieve ${a} ${n}`); }, start() { calls.push('start'); } };
  const npc = selectionOf(thieving);
  assert.deepEqual(npc, { area: 'town', npc: 'man' });
  startAgain(thieving, npc);
  Object.assign(thieving, { currentArea: undefined, currentNPC: undefined });
  assert.equal(selectionOf(thieving), null);
  startAgain(thieving, npc);
  assert.deepEqual(calls, ['start', 'fish sea', 'start', 'thieve town man']);
});

test('Fishing and Thieving picks go into the save as ids and come back as objects', () => {
  const fishing = { areas: registry('sea'), actions: registry('crab'), onAreaStartButtonClick() {} };
  const saved = toSaved({ area: { id: 'sea' } });
  assert.deepEqual(saved, { area: 'sea' });
  assert.equal(fromSaved(fishing, saved).area, fishing.areas.getObjectByID('sea'));
  assert.equal(fromSaved(fishing, { area: 'lake' }), null, 'an area the game lacks');
  const thieving = { areas: registry('town'), actions: registry('man'), startThieving() {} };
  const npc = toSaved({ area: { id: 'town' }, npc: { id: 'man' } });
  assert.deepEqual(npc, { area: 'town', npc: 'man' });
  const back = fromSaved(thieving, npc);
  assert.equal(back.npc, thieving.actions.getObjectByID('man'));
  assert.equal(back.area, thieving.areas.getObjectByID('town'));
  assert.equal(fromSaved(thieving, { area: 'town', npc: 'king' }), null, 'an NPC the game lacks');
  assert.equal(fromSaved(fishing, npc), null, 'an NPC pick on Fishing');
  assert.equal(fromSaved(thieving, { area: 'town' }), null, 'an area pick on Thieving');
  assert.equal(toSaved({ npc: { id: 'man' } }), null, 'an NPC with no area');
});

test('Cooking: the pick is the active category, replayed through its Cook button once the category is gone', () => {
  const calls = [];
  const cooking = { selectedRecipes: new Map(), activeCookingCategory: 'fire', onActiveCookButtonClick(c) { calls.push(`cook ${c}`); }, start() { calls.push('start'); } };
  const pick = selectionOf(cooking);
  assert.deepEqual(pick, { cook: 'fire' });
  startAgain(cooking, pick);
  cooking.activeCookingCategory = undefined;
  startAgain(cooking, pick);
  assert.deepEqual(calls, ['start', 'cook fire']);
  assert.equal(selectionOf(cooking), null, 'no category: nothing to keep');
});

const registry = (...ids) => {
  const objs = new Map(ids.map((id) => [id, { id }]));
  return { getObjectByID: (id) => objs.get(id) };
};

test('forgetPick: a stopped skill drops what it kept, so the start goes to the pick asked for', () => {
  const calls = [];
  const thieving = { isActive: false, currentArea: 'farm', currentNPC: 'man', startThieving(a, n) { calls.push(`steal ${a} ${n}`); }, start() { calls.push('start'); } };
  const pick = { area: 'town', npc: 'guard' };
  startAgain(thieving, pick);
  assert.deepEqual(calls.splice(0), ['start'], 'it would go back to the one it kept');
  forgetPick(thieving, pick);
  startAgain(thieving, pick);
  assert.deepEqual(calls.splice(0), ['steal town guard']);
  const running = { isActive: true, selectedRock: 'tin' };
  forgetPick(running, { rock: 'copper' });
  assert.equal(running.selectedRock, 'tin', 'a running skill is left alone');
  const fishing = { isActive: false, activeFishingArea: 'sea' };
  forgetPick(fishing, null);
  forgetPick(fishing, { mode: 2, hex: {} });
  assert.equal(fishing.activeFishingArea, 'sea', 'no pick to go to');
  forgetPick(fishing, { area: 'lake' });
  assert.equal(fishing.activeFishingArea, undefined);
  const cutting = { isActive: false, activeTrees: new Set(['oak']) };
  forgetPick(cutting, { trees: ['yew'] });
  assert.equal(cutting.activeTrees.size, 0);
});

test('a pick goes into the save as ids and comes back as the skill\'s own objects', () => {
  const wc = { actions: registry('oak', 'willow'), activeTrees: new Set(), selectTree() {} };
  const saved = toSaved({ trees: [{ id: 'oak' }, { id: 'willow' }] });
  assert.deepEqual(saved, { trees: ['oak', 'willow'] });
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), saved);
  const back = fromSaved(wc, saved);
  assert.equal(back.trees[0], wc.actions.getObjectByID('oak'));
  assert.equal(back.trees.length, 2);
  const mining = { actions: registry('copper'), onRockClick() {} };
  assert.equal(fromSaved(mining, toSaved({ rock: { id: 'copper' } })).rock, mining.actions.getObjectByID('copper'));
  const harvesting = { actions: registry('v1'), onVeinClick() {} };
  assert.equal(fromSaved(harvesting, toSaved({ vein: { id: 'v1' } })).vein.id, 'v1');
  const arch = { actions: registry('site'), startDigging() {} };
  assert.equal(fromSaved(arch, toSaved({ digSite: { id: 'site' } })).digSite.id, 'site');
  const cooking = { categories: registry('fire'), onActiveCookButtonClick() {} };
  assert.equal(fromSaved(cooking, toSaved({ cook: { id: 'fire' } })).cook.id, 'fire');
});

test('Cartography picks keep hex coordinates and recipe or dig site ids', () => {
  const hexes = new Map([['1,2', { q: 1, r: 2, extra: 'hex a' }], ['3,4', { q: 3, r: 4 }]]);
  const carto = { startAutoSurvey() {}, activeMap: { getHex: ({ q, r }) => hexes.get(`${q},${r}`) }, paperRecipes: registry('paper') };
  const game = { archaeology: { actions: registry('site') } };
  const queue = toSaved({ mode: 1, hexes: [hexes.get('1,2'), hexes.get('3,4')] });
  assert.deepEqual(queue, { mode: 1, hexes: [{ q: 1, r: 2 }, { q: 3, r: 4 }] });
  assert.equal(fromSaved(carto, queue, game).hexes[0].extra, 'hex a');
  assert.equal(fromSaved(carto, toSaved({ mode: 2, hex: hexes.get('3,4') }), game).hex, hexes.get('3,4'));
  assert.equal(fromSaved(carto, toSaved({ mode: 3, recipe: { id: 'paper' } }), game).recipe.id, 'paper');
  assert.equal(fromSaved(carto, toSaved({ mode: 4, digSite: { id: 'site' } }), game).digSite.id, 'site');
  assert.equal(fromSaved(carto, { mode: 2, hex: { q: 9, r: 9 } }, game), null, 'a hex the map lacks');
});

test('a saved pick another skill or a gone id cannot use gives null: a plain start', () => {
  const smithing = { actions: registry('bar'), categories: registry('fire'), start() {} };
  assert.equal(fromSaved(smithing, { cook: 'fire' }), null, 'categories but no Cook button');
  assert.equal(fromSaved(smithing, { rock: 'bar' }), null, 'no rock starter');
  const mining = { actions: registry('copper'), onRockClick() {} };
  assert.equal(fromSaved(mining, { rock: 'mithril' }), null);
  assert.equal(fromSaved(mining, { trees: ['copper'] }), null);
  assert.equal(fromSaved(mining, null), null);
  assert.equal(fromSaved(undefined, { rock: 'copper' }), null);
  assert.equal(toSaved(null), null);
  assert.equal(toSaved({ trees: [] }), null);
  assert.equal(toSaved({ mode: 0 }), null);
});

test('the realm of a pick is its action\'s; a recipe skill has no pick and so none', () => {
  const abyss = { realm: { id: 'melvorItA:Abyssal' } };
  for (const pick of [{ rock: abyss }, { vein: abyss }, { trees: [abyss] }, { area: {}, npc: abyss }, { digSite: abyss }]) assert.equal(realmOf(pick), 'melvorItA:Abyssal');
  for (const pick of [null, undefined, { trees: [] }, { area: {} }, { mode: 2, hex: {} }]) assert.equal(realmOf(pick), undefined);
});
