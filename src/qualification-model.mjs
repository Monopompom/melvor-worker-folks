// Qualification: a Folk works a skill only once you have that skill's level for its tier, "you did it by hand
// first". On an Abyssal-realm action your abyssal level in the skill counts, against its own gates (abyssal levels end
// at 60, so the standard ones would shut Senior and Expert Folks out). Pure: no game globals.

const TIERS = ['Newbie', 'Junior', 'Middle', 'Senior', 'Expert'];
/** Your level in the skill a Folk of each tier needs. */
export const QUALIFICATION_LEVELS = { Newbie: 10, Junior: 30, Middle: 50, Senior: 70, Expert: 90 };
/** Your abyssal level in the skill a Folk of each tier needs on an Abyssal-realm action (the user, 16 Dec 2026). */
export const ABYSSAL_QUALIFICATION_LEVELS = { Newbie: 5, Junior: 15, Middle: 30, Senior: 45, Expert: 55 };
/** From this Folk mastery level on, the Folk needs the level of the tier below its own (never below Newbie's). */
export const LOWERING_MASTERY = 50;

/**
 * The level a Folk needs from you: `{ level, lowered }`, lowered when its mastery or `tiersOff` (the Union Charter, a
 * Guild Heirloom) took a tier off. Each takes one; never below a Trainee's. `abyssal`: the abyssal gates.
 */
export function requirement({ tier, masteryLevel = 1, tiersOff = 0, abyssal = false }) {
  const index = TIERS.indexOf(tier);
  if (index < 0) throw new Error(`Unknown tier: ${tier}`);
  const off = (masteryLevel >= LOWERING_MASTERY ? 1 : 0) + Math.max(0, Math.floor(Number(tiersOff) || 0));
  const at = Math.max(0, index - off);
  const levels = abyssal ? ABYSSAL_QUALIFICATION_LEVELS : QUALIFICATION_LEVELS;
  return { level: levels[TIERS[at]], lowered: at < index };
}

/**
 * `{ level, lowered, now, ok, abyssal }` for a Folk of `tier` on a skill where you are at `playerLevel`; on an
 * Abyssal-realm action (`abyssal`) `playerLevel` is your abyssal level in it.
 */
export function check({ tier, masteryLevel = 1, tiersOff = 0, playerLevel, abyssal = false }) {
  const { level, lowered } = requirement({ tier, masteryLevel, tiersOff, abyssal });
  const now = Math.max(0, Math.floor(Number(playerLevel) || 0));
  return { level, lowered, now, ok: now >= level, abyssal: abyssal === true };
}

/** True when a level-up from `oldLevel` to `newLevel` reaches `level` (the moment a Folk qualifies). */
export function reached(level, oldLevel, newLevel) {
  return oldLevel < level && newLevel >= level;
}
