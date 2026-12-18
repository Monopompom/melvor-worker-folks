// Hiring level milestones wired to the engine: milestone list in the skill's
// "View Milestones" modal and level-up modal, Hiring XP for the time Folks work
// (rate setting), and the live gates other slices read via hiring.levels. Game-facing.

const XP_RATE_MIN = 0;
const XP_RATE_MAX = 1000;
const validRate = (value) => { const v = Number(value); return value !== '' && value !== null && Number.isFinite(v) && v >= XP_RATE_MIN && v <= XP_RATE_MAX; };

export function install(ctx, { getHiring, rules, log }) {
  let hiring;
  const section = ctx.settings.section('Hiring');
  section.add([
    {
      type: 'number',
      name: 'hiringXPRate',
      label: getLangString('MOD_WF_SETTING_XP_RATE'),
      hint: getLangString('MOD_WF_SETTING_XP_RATE_HINT'),
      default: rules.DEFAULT_XP_RATE,
      min: XP_RATE_MIN,
      max: XP_RATE_MAX,
      // Refused with its limits, so the box never shows a rate the game doesn't use.
      onChange: (value) => (validRate(value) ? undefined : getLangString('MOD_WF_SETTING_XP_RATE_BAD')),
    },
  ]);
  const xpRate = () => {
    const v = Number(section.get('hiringXPRate'));
    return Number.isFinite(v) ? Math.min(XP_RATE_MAX, Math.max(XP_RATE_MIN, v)) : rules.DEFAULT_XP_RATE;
  };
  // A rate kept from before the limits were enforced, or from a backup code, comes back to what is really used.
  ctx.onCharacterLoaded(() => {
    try {
      const stored = section.get('hiringXPRate');
      if (!validRate(stored)) section.set('hiringXPRate', xpRate());
    } catch (e) { log('xp rate check failed', e); }
  });

  const api = {
    level: () => hiring.level,
    levelCap: () => hiring.currentLevelCap,
    xpRate,
    reserveCapacityHours: () => rules.reserveCapacityHours(hiring.level),
    promotionsUnlocked: () => rules.promotionsUnlocked(hiring.level),
    promotionLevel: rules.PROMOTION_LEVEL,
    apologyUnlocked: () => rules.apologyUnlocked(hiring.level),
    forgetUnlocked: () => hiring.level >= rules.FORGET_LEVEL,
    forgetLevel: rules.FORGET_LEVEL,
    apologyLevel: rules.APOLOGY_LEVEL,
    autoRestart: () => rules.autoRestartUnlocked(hiring.level),
    autoRestock: () => rules.autoRestockUnlocked(hiring.level),
    autoRestockLevel: rules.AUTO_RESTOCK_LEVEL,
    overtimeWageFactor: () => rules.overtimeWageFactor(hiring.level),
    freeShiftSlots: () => rules.freeShiftSlots(hiring.level),
    wageDiscount: () => rules.levelWageDiscount(hiring.level),
    promotionCostRate: () => rules.promotionCostRate(hiring.level),
    firingSeverance: (cost) => rules.firingSeverance(cost, hiring.level),
    firingSeveranceRate: () => rules.firingSeveranceRate(hiring.level),
    folkMarkShare: () => rules.folkMarkShare(hiring.level),
    crewBonusMax: () => rules.crewBonusMax(hiring.level),
    reserveLevel: 5,
    /** "Hiring N" label for a locked control. */
    lockText: (level) => templateLangString('MOD_WF_LOCKED_LEVEL', { level: `${level}` }),
  };

  const mediaFor = (m) => {
    if (m.icon === 'reserve') return hiring.getMediaURL('assets/payroll_reserve.webp');
    if (m.icon === 'hiring') return hiring.media;
    return hiring.portrait(m.icon);
  };

  /** Milestone objects for the engine's milestone modal: { level, name, media }. */
  const buildMilestones = () => {
    hiring.milestones = hiring.milestones.filter((m) => m.wfKey === undefined);
    rules.visibleMilestones(hiring.maxLevelCap).forEach((m) => {
      hiring.milestones.push({
        wfKey: m.key,
        level: m.level,
        abyssalLevel: 0,
        get name() {
          const text = getLangString(`MOD_WF_MILESTONE_${m.key}`);
          return rules.milestoneState(m.level, { level: hiring.level, levelCap: hiring.currentLevelCap }) === 'capped'
            ? `${text} ${getLangString('MOD_WF_MILESTONE_CAPPED')}`
            : text;
        },
        get media() { return mediaFor(m); },
      });
    });
    hiring.sortMilestones();
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.levels = api;
  });

  ctx.onCharacterLoaded(() => {
    buildMilestones();
    // Hiring XP: the Folk's tier rate for the time each action took, failed ones included (time worked, like
    // wages), so the skill a Folk works makes no difference. The engine's "+N XP" toast drops fractions, so they
    // are carried and shown once whole.
    let toastCarry = 0;
    hiring.events.on('folkActionDone', ({ folk, skill, intervalMs }) => {
      if (folk === undefined) return;
      // An Abyssal-realm action earns abyssal Hiring XP only, as a base skill's abyssal actions do (Into the Abyss).
      if (hiring.hasAbyssalLevels && hiring.isAbyssalWork(skill)) {
        const axp = rules.hiringAbyssalXPForWork(folk.tier, intervalMs, xpRate());
        if (axp > 0) hiring.addAbyssalXP(axp);
        return;
      }
      const xp = rules.hiringXPForWork(folk.tier, intervalMs, xpRate(), hiring.level);
      if (!(xp > 0)) return;
      hiring.addXP(xp);
      const { extra, carry } = rules.xpToastSplit(xp, toastCarry);
      toastCarry = carry;
      if (extra > 0) game.combat.notifications.add({ type: 'SkillXP', args: [hiring, extra] });
    });
    // A job's time earns Hiring XP as a skill's does (time worked, waits included, except a wait on a job that learns
    // only while it works); the game's own "+N XP" toast stays with the skill actions, so a job's few seconds never toast.
    hiring.events.on('folkJobWorked', ({ folk, ms, learns }) => {
      if (learns === false) return;
      const xp = rules.hiringXPForWork(folk.tier, ms, xpRate(), hiring.level);
      if (xp > 0) hiring.addXP(xp);
    });
    // Level-ups change gates everywhere: cards, reserve panel, shop requirements.
    const original = hiring.onLevelUp;
    hiring.onLevelUp = function (oldLevel, newLevel) {
      original.call(this, oldLevel, newLevel);
      log(`Hiring level ${oldLevel} → ${newLevel}`);
      hiring.crew.touch();
      hiring.renderReserve?.();
    };
    log(`milestones ready (${hiring.milestones.length}); XP rate ${xpRate()}%`);
  });
  return api;
}
