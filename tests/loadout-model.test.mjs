import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotsForTier, isSkillingItem, helpsSkill, normalizeLoadout, reconcileLoadout, equipQuantity, isFolkGear, gearSummary, slotsToFree } from '../src/loadout-model.mjs';

test('slots open cumulatively by tier; expansion slots need the expansion', () => {
  assert.deepEqual(slotsForTier('Newbie'), ['melvorD:Cape', 'melvorD:Gloves']);
  assert.equal(slotsForTier('Junior').length, 6);
  assert.equal(slotsForTier('Middle').length, 11);
  assert.equal(slotsForTier('Senior').length, 13);
  assert.equal(slotsForTier('Expert').length, 13);
  assert.equal(slotsForTier('Expert', { hasAoD: true }).length, 14);
  assert.equal(slotsForTier('Expert', { hasAoD: true, hasItA: true }).length, 17);
  assert.equal(slotsForTier('Expert', { hasAoD: true })[0], 'melvorD:Cape');
  assert.throws(() => slotsForTier('Boss'));
});

test('skilling filter', () => {
  assert.equal(isSkillingItem({}), false);
  assert.equal(isSkillingItem({ hasNonCombatModifier: true }), true);
  assert.equal(isSkillingItem({ isSummon: true }), true);
});

test('helpsSkill narrows the picker to one skill', () => {
  const wc = 'melvorD:Woodcutting';
  assert.equal(helpsSkill({ scopes: [wc], skillId: wc }), true);
  assert.equal(helpsSkill({ scopes: ['melvorD:Mining'], skillId: wc }), false);
  assert.equal(helpsSkill({ scopes: [null], skillId: wc }), true); // applies to every skill
  assert.equal(helpsSkill({ scopes: [], familiarSkillIds: [wc], skillId: wc }), true);
  assert.equal(helpsSkill({ scopes: [], familiarSkillIds: ['melvorD:Mining'], skillId: wc }), false);
  assert.equal(helpsSkill({ providesRunes: true, skillId: 'melvorD:Magic' }), true);
  assert.equal(helpsSkill({ providesRunes: true, skillId: wc }), false);
  assert.equal(helpsSkill({ scopes: [null], skillId: undefined }), false);
});

test('normalizeLoadout drops junk and defaults quantities', () => {
  assert.deepEqual(normalizeLoadout({ a: { id: 'x', qty: 3 }, b: { id: '' }, c: null, d: { id: 'y', qty: -2 } }), { a: { id: 'x', qty: 3 }, d: { id: 'y', qty: 1 } });
  assert.deepEqual(normalizeLoadout([1]), {});
});

test('reconcileLoadout keeps valid entries, returns disallowed slots and Hiring gear, drops missing items', () => {
  const r = reconcileLoadout({ cape: { id: 'c', qty: 1 }, ring: { id: 'r', qty: 1 }, gone: { id: 'z', qty: 2 }, consumable: { id: 'worker_folks:Hiring_Lesser_Relic', qty: 300 } }, { allowedSlots: ['cape', 'consumable'], itemExists: (id) => id !== 'z' });
  assert.deepEqual(r.kept, { cape: { id: 'c', qty: 1 } });
  assert.deepEqual(r.returned, [{ slot: 'ring', id: 'r', qty: 1 }, { slot: 'consumable', id: 'worker_folks:Hiring_Lesser_Relic', qty: 300 }]);
  assert.deepEqual(r.dropped, [{ slot: 'gone', id: 'z', qty: 2 }]);
});

test('Hiring gear is never Folk gear', () => {
  assert.equal(isFolkGear('melvorD:Bronze_Axe'), true);
  assert.equal(isFolkGear('melvorAoD:Woodcutting_Lesser_Relic'), true);
  assert.equal(isFolkGear('worker_folks:Hiring_Lesser_Relic'), false);
  assert.equal(isFolkGear('worker_folks:Overseers_Hat'), false);
  assert.equal(isFolkGear(undefined), false);
});

test('equipQuantity caps stacks to what the bank holds and forces 1 for single slots', () => {
  assert.equal(equipQuantity(50, { allowQuantity: true, available: 20 }), 20);
  assert.equal(equipQuantity('7', { allowQuantity: true, available: 20 }), 7);
  assert.equal(equipQuantity(0, { allowQuantity: true, available: 20 }), 0);
  assert.equal(equipQuantity(99, { allowQuantity: false, available: 3 }), 1);
  assert.equal(equipQuantity(1, { allowQuantity: false, available: 0 }), 0);
});

test('gearSummary counts filled of open slots and flags charge items at zero', () => {
  const tiles = [
    { name: 'Cape', empty: true },
    { name: 'Gem Gloves', empty: false, qty: 0, charges: 0 },
    { name: 'Scroll', empty: false, qty: 500, charges: undefined },
    { name: 'Mining Gloves', empty: false, qty: 0, charges: 12 },
  ];
  const s = gearSummary(tiles);
  assert.equal(s.filled, 3);
  assert.equal(s.open, 4);
  assert.deepEqual(s.out.map((t) => t.name), ['Gem Gloves']);
  assert.deepEqual(gearSummary([]), { filled: 0, open: 0, worn: [], out: [] });
  assert.deepEqual(gearSummary(undefined), { filled: 0, open: 0, worn: [], out: [] });
});

test('Weapon and Shield open with the Journeyman, never Quiver or Passive', () => {
  assert.equal(slotsForTier('Junior').includes('melvorD:Weapon'), false);
  assert.equal(slotsForTier('Junior').includes('melvorD:Shield'), false);
  assert.equal(slotsForTier('Middle').includes('melvorD:Weapon'), true);
  assert.equal(slotsForTier('Middle').includes('melvorD:Shield'), true);
  const all = slotsForTier('Expert', { hasAoD: true, hasItA: true });
  assert.equal(all.includes('melvorD:Quiver'), false);
  assert.equal(all.includes('melvorD:Passive'), false);
});

test('gearSummary: a Shield slot under a two-handed weapon is filled but lists nothing', () => {
  const tiles = [
    { name: 'Fishing Net', empty: false, qty: 0 },
    { name: 'Shield', empty: true, occupied: true },
    { name: 'Ring', empty: true },
  ];
  const s = gearSummary(tiles);
  assert.equal(s.filled, 2);
  assert.equal(s.open, 3);
  assert.deepEqual(s.worn.map((t) => t.name), ['Fishing Net']);
});

test('slotsToFree: a two-handed weapon and a shield never sit together', () => {
  const W = 'melvorD:Weapon';
  const SH = 'melvorD:Shield';
  // A two-handed weapon sends the worn shield back; the Weapon slot itself is the caller's swap.
  assert.deepEqual(slotsToFree(W, [SH], [{ slot: W, occupies: [] }, { slot: SH, occupies: [] }]), [SH]);
  // A shield sends a worn two-handed weapon back.
  assert.deepEqual(slotsToFree(SH, [], [{ slot: W, occupies: [SH] }]), [W]);
  // A one-handed weapon and a shield stay together.
  assert.deepEqual(slotsToFree(W, [], [{ slot: SH, occupies: [] }]), []);
  assert.deepEqual(slotsToFree(SH, [], [{ slot: W, occupies: [] }]), []);
  // Other slots are never touched.
  assert.deepEqual(slotsToFree(W, [SH], [{ slot: 'melvorD:Ring', occupies: [] }]), []);
  assert.deepEqual(slotsToFree(W, undefined, undefined), []);
});

test('slotLayout: every slot with the tier that opens it; expansion slots only when present', async () => {
  const { slotLayout } = await import('../src/loadout-model.mjs');
  const junior = slotLayout('Junior');
  assert.deepEqual(junior.filter((s) => s.open).map((s) => s.id), slotsForTier('Junior'));
  assert.equal(junior.find((s) => s.id === 'melvorD:Ring').opensAt, 'Middle');
  assert.equal(junior.find((s) => s.id === 'melvorD:Ring').open, false);
  assert.equal(junior.some((s) => s.id === 'melvorD:Gem'), false);
  const all = slotLayout('Expert', { hasAoD: true, hasItA: true });
  assert.equal(all.length, 17);
  assert.ok(all.every((s) => s.open));
  assert.equal(junior.find((s) => s.id === 'melvorD:Weapon').opensAt, 'Middle');
});

test('equipAmount: empty means all, a whole number is that amount, anything else is refused', async () => {
  const { equipAmount } = await import('../src/loadout-model.mjs');
  assert.deepEqual(equipAmount(''), { kind: 'all' });
  assert.deepEqual(equipAmount('  '), { kind: 'all' });
  assert.deepEqual(equipAmount('5'), { kind: 'qty', qty: 5 });
  assert.deepEqual(equipAmount('９９'), { kind: 'qty', qty: 99 });
  for (const bad of ['0', '-5', '0.5', '1.5', '5-', '1e', '1e9', '1,000', '-', 'abc', '99999999999999999999']) {
    assert.deepEqual(equipAmount(bad), { kind: 'bad' }, bad);
  }
});

test('modifierSkills: unscoped modifiers that only one skill reads count for that skill alone', async () => {
  const { modifierSkills, modifierTouches, helpsSkill } = await import('../src/loadout-model.mjs');
  const arch = 'melvorAoD:Archaeology';
  const fish = 'melvorD:Fishing';
  // The game's scope wins.
  assert.deepEqual(modifierSkills('melvorD:skillXP', arch), [arch]);
  // Global modifiers stay global.
  assert.equal(modifierSkills('melvorD:skillXP'), null);
  assert.equal(modifierSkills('globalItemDoublingChance'), null);
  // Skill-bound ones, with or without a namespace.
  assert.deepEqual(modifierSkills('melvorD:additionalSameAreaFishChance'), [fish]);
  assert.deepEqual(modifierSkills('successfulCookChance'), ['melvorD:Cooking']);
  assert.deepEqual(modifierSkills('melvorD:cartographySurveyRange'), ['melvorAoD:Cartography']);
  assert.deepEqual(modifierSkills('altMagicSkillXP'), ['melvorD:Magic']);
  assert.deepEqual(modifierSkills('summoningSynergy_4_5'), ['melvorD:Mining', fish]);
  // Combat-only effects help no Folk.
  assert.deepEqual(modifierSkills('autoBurying'), []);
  // A prototype name is not a table entry.
  assert.equal(modifierSkills('toString'), null);

  assert.equal(modifierTouches([fish], arch), false);
  assert.equal(modifierTouches([fish], fish), true);
  assert.equal(modifierTouches(null, arch), true);
  assert.equal(modifierTouches([fish], undefined), true); // a Folk with no skill sees every line

  // The Fishing Net no longer helps an Archaeology Folk; the whip still does.
  assert.equal(helpsSkill({ scopes: modifierSkills('additionalSameAreaFishChance'), skillId: arch }), false);
  assert.equal(helpsSkill({ scopes: modifierSkills('additionalSameAreaFishChance'), skillId: fish }), true);
  assert.equal(helpsSkill({ scopes: [arch, arch], skillId: arch }), true);
  // An item whose only effect helps no Folk is offered to none.
  assert.equal(helpsSkill({ scopes: modifierSkills('autoLooting'), skillId: arch }), false);
});
