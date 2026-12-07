// Loadout rules: which slots a tier opens, item filters, save validation. Pure.

const S = (local) => `melvorD:${local}`;
export const SLOT_ORDER = [
  S('Cape'), S('Gloves'), S('Helmet'), S('Platebody'), S('Platelegs'), S('Boots'),
  S('Amulet'), S('Ring'), S('Weapon'), S('Shield'), S('Consumable'), S('Summon1'), S('Summon2'),
  S('Gem'), S('Enhancement1'), S('Enhancement2'), S('Enhancement3'),
];
// Weapon and Shield open with the Journeyman (the user, 7 Dec 2026): the slots hold skilling tools (Chef's Spoon,
// Golden Trowel, Mortar and Pestle, Archaeologist's Whip…), some of them strong, so not at the start. Quiver and
// Passive stay closed: Quiver is for combat, and the skilling items that fit Passive fit Shield as well.
export const SLOTS_BY_TIER = {
  Newbie: [S('Cape'), S('Gloves')],
  Junior: [S('Helmet'), S('Platebody'), S('Platelegs'), S('Boots')],
  Middle: [S('Amulet'), S('Ring'), S('Weapon'), S('Shield'), S('Consumable')],
  Senior: [S('Summon1'), S('Summon2')],
  Expert: [S('Gem'), S('Enhancement1'), S('Enhancement2'), S('Enhancement3')],
};
const TIERS = ['Newbie', 'Junior', 'Middle', 'Senior', 'Expert'];
const EXPANSION_SLOTS = { [S('Gem')]: 'hasAoD', [S('Enhancement1')]: 'hasItA', [S('Enhancement2')]: 'hasItA', [S('Enhancement3')]: 'hasItA' };

/** Slots open to a tier (cumulative), in display order; expansion slots only when present. */
export function slotsForTier(tier, { hasAoD = false, hasItA = false } = {}) {
  const index = TIERS.indexOf(tier);
  if (index < 0) throw new Error(`Unknown tier: ${tier}`);
  const open = new Set();
  for (let i = 0; i <= index; i += 1) SLOTS_BY_TIER[TIERS[i]].forEach((s) => open.add(s));
  const flags = { hasAoD, hasItA };
  return SLOT_ORDER.filter((s) => open.has(s) && (EXPANSION_SLOTS[s] === undefined || flags[EXPANSION_SLOTS[s]]));
}

/**
 * Every slot a Folk can ever have (expansion slots only when present), each with whether this tier has it open and
 * the tier that opens it: the gear window draws locked slots greyed out in their place (build .65, user request).
 */
export function slotLayout(tier, { hasAoD = false, hasItA = false } = {}) {
  const index = TIERS.indexOf(tier);
  if (index < 0) throw new Error(`Unknown tier: ${tier}`);
  const flags = { hasAoD, hasItA };
  const opensAt = (s) => TIERS.find((t) => SLOTS_BY_TIER[t].includes(s));
  return SLOT_ORDER.filter((s) => EXPANSION_SLOTS[s] === undefined || flags[EXPANSION_SLOTS[s]])
    .map((id) => ({ id, opensAt: opensAt(id), open: TIERS.indexOf(opensAt(id)) <= index }));
}

/**
 * Hiring gear (the mod's own items: outfit, capes, Lesser Relic) is worn by the player; its
 * modifiers are read from the player's table and its charges spent there, so a Folk can never
 * hold it. Everything else may go into a loadout. The bags (build .152) and the Guild Heirlooms are the exception:
 * made for a Folk's slots, they work through the slot they sit in and do nothing for the player.
 */
export const OWN_NAMESPACE = 'worker_folks';
export const FOLK_OWN_ITEMS = Object.freeze([
  'Folk_Satchel', 'Folk_Pack', 'Folk_Frame_Pack',
  'Golden_Hardhat', 'Lucky_Apron', 'Guild_Ledger', 'Union_Charter', 'Foremans_Whistle', 'Timekeepers_Bell',
]);
export function isFolkOwnItem(itemId, ownNamespace = OWN_NAMESPACE) {
  return typeof itemId === 'string' && FOLK_OWN_ITEMS.some((id) => itemId === `${ownNamespace}:${id}`);
}
export function isFolkGear(itemId, ownNamespace = OWN_NAMESPACE) {
  return typeof itemId === 'string' && (!itemId.startsWith(`${ownNamespace}:`) || isFolkOwnItem(itemId, ownNamespace));
}

/** Picker default: hide items whose only effects are combat effects. */
export function isSkillingItem({ hasNonCombatModifier = false, providesRunes = false, hasSynergy = false, isSummon = false, isConsumable = false }) {
  return hasNonCombatModifier || providesRunes || hasSynergy || isSummon || isConsumable;
}

/**
 * Modifiers that carry no skill in the game's data but only ever act inside one skill's code (or none a Folk does):
 * the extra fish of a Fishing Net, a Chef's Spoon's cook success, a Spyglass's survey range. Without this table the
 * picker and the bonus list took them as "every skill" (an Archaeology Folk was offered the Fishing Net, 7 Dec 2026).
 * Keyed by the modifier's local id; an empty list means it helps no Folk (bones, souls, combat loot).
 * Read from the 1.3.1 data packages (every unscoped modifier on an item that fits a slot, base game and expansions).
 */
const D = (local) => `melvorD:${local}`;
const AOD = (local) => `melvorAoD:${local}`;
export const SKILL_BOUND_MODIFIERS = Object.freeze({
  successfulCookChance: [D('Cooking')], perfectCookChance: [D('Cooking')], cookingSuccessCap: [D('Cooking')],
  flatCoalGainedOnCookingFailure: [D('Cooking')], additionalPerfectItemChance: [D('Cooking')],
  miningGemChance: [D('Mining')], bonusCoalMining: [D('Mining')], gemVeinChance: [D('Mining')],
  abyssalGemChance: [D('Mining')], miningNodeRespawnInterval: [D('Mining')], noMiningNodeDamageChance: [D('Mining')],
  smithingCoalCost: [D('Smithing')],
  compostPreservationChance: [D('Farming')], flatFarmingSeedCost: [D('Farming')],
  thievingStealth: [D('Thieving')], flatThievingCurrencyGain: [D('Thieving')], minThievingCurrencyGain: [D('Thieving')],
  thievingAreaUniqueChance: [D('Thieving')], thievingStunAvoidanceChance: [D('Thieving')],
  thievingStunInterval: [D('Thieving')], ignoreThievingDamageChance: [D('Thieving')],
  agilityObstacleCost: [D('Agility')], agilityPillarCost: [D('Agility')], agilityObstacleItemCost: [D('Agility')],
  townshipBuildingCost: [D('Township')],
  fishingSpecialChance: [D('Fishing')], additionalSameAreaFishChance: [D('Fishing')], fishingCookedChance: [D('Fishing')],
  woodcuttingXPAddedAsFiremakingXP: [D('Woodcutting')], woodcuttingAXPAddedAsFiremakingAXP: [D('Woodcutting')],
  meteoriteLocationChance: [D('Astrology')],
  crafting30CurrencyGainChance: [D('Crafting')], craftingEnchantedUrnChance: [D('Crafting')],
  randomHerblorePotionChance: [D('Herblore')],
  altMagicSkillXP: [D('Magic')], altMagicRunePreservationChance: [D('Magic')], gpFromItemAlchemy: [D('Magic')],
  flatAdditionalHolyDustFromBlessedOffering: [D('Magic')],
  summoningSynergy_4_5: [D('Mining'), D('Fishing')],
  mapRefinementCost: [AOD('Cartography')], cartographySurveyRange: [AOD('Cartography')],
  cartographyTravelCost: [AOD('Cartography')], travelEventChance: [AOD('Cartography')],
  cartographySurveyInterval: [AOD('Cartography')], cartographyMapUpgradeInterval: [AOD('Cartography')],
  cartographySightRange: [AOD('Cartography')],
  mapChargePreservationChance: [AOD('Archaeology')], sieveToolLevel: [AOD('Archaeology')],
  trowelToolLevel: [AOD('Archaeology')], brushToolLevel: [AOD('Archaeology')], shovelToolLevel: [AOD('Archaeology')],
  flatHarvestingIntensity: ['melvorItA:Harvesting'],
  autoLooting: [], autoBurying: [], freeProtectItem: [], convertBoneDropsIntoCake: [], doubleBoneDrops: [],
  flatSoulPointsWhenHit: [], soulPointPreservationChance: [], flatSoulPointCost: [], doubleSoulDropChance: [],
  useNoSummoningChargesAbyssalOctopus: [],
});

/**
 * The skills a printed modifier touches: [its scoped skill] when the game scopes it, the table's skills for a
 * skill-bound one, null when it acts in every skill. `modifierId` may carry its namespace ("melvorD:skillXP").
 */
export function modifierSkills(modifierId, scopedSkillId) {
  if (typeof scopedSkillId === 'string') return [scopedSkillId];
  const local = String(modifierId ?? '').split(':').pop();
  return Object.prototype.hasOwnProperty.call(SKILL_BOUND_MODIFIERS, local) ? SKILL_BOUND_MODIFIERS[local] : null;
}

/** Does a modifier with these skills (from modifierSkills) touch the skill? A Folk with no skill sees every line. */
export function modifierTouches(skills, skillId) {
  if (skills === null || typeof skillId !== 'string') return true;
  return skills.includes(skillId);
}

/**
 * Narrowed picker for a Folk that already has a skill: does the item help that skill?
 * `scopes` holds one entry per non-combat modifier the item brings (its own, conditional,
 * item-synergy and familiar-synergy ones): the skill id it is scoped to, or null when it
 * applies to every skill. Familiars count through the skills their recipe lists; rune
 * providers only for Magic.
 */
export function helpsSkill({ scopes = [], familiarSkillIds = [], providesRunes = false, skillId, magicSkillId = 'melvorD:Magic' }) {
  if (typeof skillId !== 'string') return false;
  if (scopes.some((s) => s === null || s === skillId)) return true;
  if (familiarSkillIds.includes(skillId)) return true;
  return providesRunes && skillId === magicSkillId;
}

/** Validates a saved loadout object: { slotId: { id, qty } } with whole positive quantities. */
export function normalizeLoadout(raw) {
  const out = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [slot, entry] of Object.entries(raw)) {
    if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string' || entry.id === '') continue;
    const qty = Number.isInteger(entry.qty) && entry.qty > 0 ? entry.qty : 1;
    out[slot] = { id: entry.id, qty };
  }
  return out;
}

/**
 * On load: entries in slots the tier does not open, items a Folk may not hold (isFolkGear),
 * or whose item no longer exists, leave the loadout. Returns what to give back to the bank
 * and what is simply lost.
 */
export function reconcileLoadout(loadout, { allowedSlots, itemExists, allowedItem = isFolkGear }) {
  const kept = {};
  const returned = [];
  const dropped = [];
  const allowed = new Set(allowedSlots);
  for (const [slot, entry] of Object.entries(loadout)) {
    if (!itemExists(entry.id)) dropped.push({ slot, ...entry });
    else if (!allowed.has(slot) || !allowedItem(entry.id)) returned.push({ slot, ...entry });
    else kept[slot] = entry;
  }
  return { kept, returned, dropped };
}

/**
 * What the gear amount field holds: { kind: 'all' } when empty, { kind: 'qty', qty } for a whole number of 1 or more
 * (full-width digits count), { kind: 'bad' } for anything else, so unreadable text never means the whole stack.
 */
export function equipAmount(raw) {
  const text = String(raw ?? '').normalize('NFKC').trim();
  if (text === '') return { kind: 'all' };
  if (!/^[0-9]+$/.test(text)) return { kind: 'bad' };
  const qty = Number(text);
  return Number.isSafeInteger(qty) && qty >= 1 ? { kind: 'qty', qty } : { kind: 'bad' };
}

/**
 * Slots to empty before an item goes into `slotId`, as the game does for the player: a two-handed weapon also takes
 * the Shield slot, so equipping one sends the worn shield back, and equipping a shield sends a worn two-handed weapon
 * back. `occupies` are the extra slot ids the new item takes; `worn` is [{ slot, occupies }] for the Folk's worn items.
 * The slot itself is left out: the caller swaps its own item.
 */
export function slotsToFree(slotId, occupies, worn) {
  const needed = new Set([slotId, ...(occupies ?? [])]);
  return (worn ?? [])
    .filter((w) => w.slot !== slotId && (needed.has(w.slot) || (w.occupies ?? []).some((o) => needed.has(o))))
    .map((w) => w.slot);
}

/** Quantity actually equipped: 1 unless the slot allows a stack. */
export function equipQuantity(requested, { allowQuantity, available }) {
  if (!allowQuantity) return available > 0 ? 1 : 0;
  const q = Math.floor(Number(requested));
  if (!(q > 0)) return 0;
  return Math.min(q, available);
}

/**
 * What a Folk wears, for the card's Gear button and the Worker popup (build .54): `tiles` are the gear modal's slot
 * tiles ({ name, media, qty, charges, empty, occupied }). Filled of open slots, the worn ones, and the worn ones that
 * ran out (charge items at 0 charges; a used-up stack leaves its slot empty instead). A Shield slot taken by a
 * two-handed weapon counts as filled but lists nothing: the weapon is listed once, from its own slot.
 */
export function gearSummary(tiles) {
  const all = tiles ?? [];
  const worn = all.filter((t) => !t.empty);
  const filled = all.filter((t) => !t.empty || t.occupied === true).length;
  return { filled, open: all.length, worn, out: worn.filter((t) => t.charges === 0) };
}
