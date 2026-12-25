// Worker Folks — entry point for Melvor Idle v1.3.1 mod loader.
// Everything game-facing lives in src/*.mjs and is loaded through ctx.loadModule
// (relative ES imports do not resolve inside the mod loader's resource URLs).
// Pure helpers (src/delegable.mjs, src/lang-merge.mjs) have no game globals and
// are covered by Node tests in tests/.

/** Bumped on every zip build so the console shows which build is running. */
export const BUILD = '2026-12-25.473';
/**
 * Dev tooling switch. false for shipping builds: no `[Worker Folks]` debug logging and no
 * `workerFolksDev` console helpers (src/dev.mjs is not loaded and the release build leaves it out of
 * the zip). Set to true while developing from the unpacked folder.
 */
const DEV = false;

export async function setup(ctx) {
  const log = DEV ? (...args) => console.log('[Worker Folks]', ...args) : () => {};
  console.info(`[Worker Folks] Hiring — build ${BUILD}`);

  const { selectDelegable } = await ctx.loadModule('src/delegable.mjs');
  const { mergeLang } = await ctx.loadModule('src/lang-merge.mjs');
  const lang = await ctx.loadModule('src/lang.mjs');
  const conflicts = await ctx.loadModule('src/conflicts.mjs');
  // Every popup we open runs this on render: skill names get their icon and bold.
  const { didRender: popupDidRender, titleName, setOwnNames } = await ctx.loadModule('src/skill-names.mjs');
  const { keepFocus } = await ctx.loadModule('src/popup-focus.mjs');
  // A Folk or a plan named after a skill ("Magic Cora") keeps its name plain.
  setOwnNames(() => {
    const crew = game.skills.getObjectByID('worker_folks:Hiring')?.crew;
    if (crew === undefined) return [];
    return [...crew.all, ...crew.elders].flatMap((f) => [f.name, f.born]).concat((crew.plans ?? []).map((p) => p?.name));
  });

  // 0. Incompatible mods (Multitasking): both change which skill the game treats as active.
  //    Checked now (mods loaded before us) and again once every mod is in (loaded after us).
  await lang.install(ctx, { mergeLang });
  // Before any setting is added: Mod Settings' labels, hints and choices are put in the player's language when it opens.
  const settingTexts = (await ctx.loadModule('src/setting-texts.mjs')).install(ctx, {
    model: await ctx.loadModule('src/setting-texts-model.mjs'), log,
  });
  const { swalClass, fireQuick, popupParts } = await ctx.loadModule('src/popup-class.mjs');
  const state = { disabled: false };
  const loadedNames = () => { try { return mod.manager.getLoadedModList(); } catch { return []; } };
  const hasNamespace = (ns) => { try { return game.registeredNamespaces.hasNamespace(ns); } catch { return false; } };
  const disable = (conflict) => {
    if (state.disabled) return;
    state.disabled = true;
    state.onOff?.();
    console.warn(`[Worker Folks] disabled: incompatible mod "${conflict.title}" is loaded`);
    ctx.onInterfaceReady(() => {
      SwalLocale.fire({
        icon: 'warning',
        title: getLangString('MOD_WF_CONFLICT_TITLE'),
        didRender: popupDidRender,
        // Message popup layout: centred however many lines (build .109; left past two lines before), the
        // mod's name bold each time; OK is green like every agree (build .75).
        html: `<div class="text-center">${templateLangString('MOD_WF_CONFLICT_TEXT', { mod: conflict.title })}</div>`,
        confirmButtonText: getLangString('MOD_WF_BUTTON_GOT_IT'),
        customClass: swalClass(),
      });
    });
  };
  const early = conflicts.findConflict(loadedNames(), { hasNamespace });
  if (early !== null) {
    disable(early);
    return; // nothing registered: no skill, no shop entries, no patches
  }
  ctx.onModsLoaded(() => {
    const late = conflicts.findConflict(loadedNames(), { hasNamespace });
    if (late !== null) disable(late); // registered already: delegation and the Worker box stay inert
  });

  const { liveCtx } = await ctx.loadModule('src/live-ctx.mjs');
  ctx = liveCtx(ctx, Game, () => state.disabled);

  const { createHiringClass } = await ctx.loadModule('src/hiring-skill.mjs');
  const page = await ctx.loadModule('src/page.mjs');
  const folkModel = await ctx.loadModule('src/folk.mjs');
  const { createEventBus } = await ctx.loadModule('src/events.mjs');
  const { createGuards } = await ctx.loadModule('src/guards.mjs');
  const apiModule = await ctx.loadModule('src/api.mjs');
  const { pickName } = await ctx.loadModule('src/names.mjs');
  const { createCrew } = await ctx.loadModule('src/crew.mjs');
  const { renderFolkCards, refreshFolkCards, effectsFragment, marqueeLine, LIST_ID: cardListId } = await ctx.loadModule('src/cards.mjs');
  const cardDraw = await ctx.loadModule('src/card-draw-model.mjs');
  const { renderReservePanel } = await ctx.loadModule('src/reserve-panel.mjs');
  // One way to write a time left (build .112, scan A-12 / C-26).
  const time = await ctx.loadModule('src/time-format.mjs');
  // A big number in a short form ("2.5M") where the full one is too long to read at a glance.
  const numbers = await ctx.loadModule('src/number-format.mjs');
  const wagesRules = await ctx.loadModule('src/wages.mjs');
  const perks = await ctx.loadModule('src/mastery-perks.mjs');
  const promotion = await ctx.loadModule('src/promotion.mjs');
  const paths = await ctx.loadModule('src/paths-model.mjs');
  const loadoutRules = await ctx.loadModule('src/loadout-model.mjs');
  const loadout = await ctx.loadModule('src/loadout.mjs');
  // Every tooltip in the mod goes through one module (build .91, the user: the same look as Voyage's).
  const tips = (await ctx.loadModule('src/tips.mjs')).install(ctx, { log });
  const layoutModel = await ctx.loadModule('src/layout-model.mjs');
  const layout = (await ctx.loadModule('src/layout.mjs')).install(ctx, { log, tips, model: layoutModel });
  // Stop / Restart / Restock / Settle all under the Overview's At work list (build .218).
  const bulk = (await ctx.loadModule('src/bulk.mjs')).install(ctx, { swalClass, popupParts, numbers,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: await ctx.loadModule('src/bulk-model.mjs'),
    time,
    popupDidRender,
    tips,
    log,
  });
  // Saved crew plans, the Plans button beside them (round 5).
  const plans = (await ctx.loadModule('src/crew-plans.mjs')).install(ctx, { swalClass, popupParts, titleName,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: await ctx.loadModule('src/crew-plans-model.mjs'),
    resume: await ctx.loadModule('src/resume.mjs'),
    popupDidRender,
    tips,
    log,
  });
  const dashboard = (await ctx.loadModule('src/dashboard.mjs')).install(ctx, { swalClass,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: await ctx.loadModule('src/dashboard-model.mjs'),
    milestones: await ctx.loadModule('src/milestones.mjs'),
    bulk,
    plans,
    layout,
    tips,
    marquee: marqueeLine,
    popupDidRender,
    keepFocus,
    log,
  });
  const consumptionRules = await ctx.loadModule('src/consumption-model.mjs');
  const consumption = await ctx.loadModule('src/consumption.mjs');
  const milestones = await ctx.loadModule('src/milestones.mjs');
  const levels = await ctx.loadModule('src/levels.mjs');
  const quietPopups = await ctx.loadModule('src/quiet-popups.mjs');
  const popupRules = await ctx.loadModule('src/popup-model.mjs');
  const healthRules = await ctx.loadModule('src/health-model.mjs');
  const health = await ctx.loadModule('src/health.mjs');
  const resume = await ctx.loadModule('src/resume.mjs');
  const payroll = await ctx.loadModule('src/payroll.mjs');
  const dev = DEV ? await ctx.loadModule('src/dev.mjs') : null;
  const pricingRules = await ctx.loadModule('src/pricing.mjs');
  // Tuning settings (polish round, 24 Nov 2026): every module prices hires and settles strikes through these, so the
  // Mod Settings knobs reach the Shop, payroll, promotions and Forget alike. At the defaults they are the plain rules.
  const tuningRules = await ctx.loadModule('src/tuning-model.mjs');
  const tuning = (await ctx.loadModule('src/tuning.mjs')).create(ctx, { model: tuningRules, settingTexts, log });
  const pricing = tuningRules.tunedPricing(pricingRules, tuning.value);
  const wages = tuningRules.tunedWages(wagesRules, tuning.value);
  const shop = await ctx.loadModule('src/shop.mjs');
  const hiringModule = await ctx.loadModule('src/hiring-skill.mjs');
  const delegationRules = await ctx.loadModule('src/delegation-model.mjs');
  const skillControl = await ctx.loadModule('src/skill-control.mjs');
  const delegation = await ctx.loadModule('src/delegation.mjs');
  const offline = await ctx.loadModule('src/offline.mjs');
  const produceRate = await ctx.loadModule('src/produce-rate.mjs');
  const acting = await ctx.loadModule('src/acting.mjs');
  const { createTablePool } = await ctx.loadModule('src/table-pool-model.mjs');
  const thievingRate = await ctx.loadModule('src/thieving-rate.mjs');
  const roomRules = await ctx.loadModule('src/room-model.mjs');
  const room = await ctx.loadModule('src/room.mjs');
  const depotModel = await ctx.loadModule('src/depot-model.mjs');
  const depots = await ctx.loadModule('src/depots.mjs');
  const shopData = await ctx.loadModule('src/shop-data.mjs');
  const gearData = await ctx.loadModule('src/gear-data.mjs');
  const discoveryRules = await ctx.loadModule('src/discovery-model.mjs');
  const discoveries = await ctx.loadModule('src/discoveries.mjs');
  const heirloomRules = await ctx.loadModule('src/heirloom-model.mjs');
  const heirlooms = await ctx.loadModule('src/heirlooms.mjs');
  const demandRules = await ctx.loadModule('src/demands-model.mjs');
  const demands = await ctx.loadModule('src/demands.mjs');
  const stewardRules = await ctx.loadModule('src/steward-model.mjs');
  const steward = await ctx.loadModule('src/steward.mjs');
  const traitRules = await ctx.loadModule('src/traits-model.mjs');
  const traits = await ctx.loadModule('src/traits.mjs');
  const elderRules = await ctx.loadModule('src/elders-model.mjs');
  const elders = await ctx.loadModule('src/elders.mjs');
  const treeRules = await ctx.loadModule('src/skill-tree-model.mjs');
  const skillTree = await ctx.loadModule('src/skill-tree.mjs');
  const pathsSlice = await ctx.loadModule('src/paths.mjs');
  const qualificationRules = await ctx.loadModule('src/qualification-model.mjs');
  const qualification = await ctx.loadModule('src/qualification.mjs');
  const materialRules = await ctx.loadModule('src/material-cost-model.mjs');
  const profitRules = await ctx.loadModule('src/profit-model.mjs');
  const materialCosts = await ctx.loadModule('src/material-cost.mjs');
  const workOrderRules = await ctx.loadModule('src/work-orders-model.mjs');
  const workOrders = await ctx.loadModule('src/work-orders.mjs');
  const commissionRules = await ctx.loadModule('src/commissions-model.mjs');
  const labelsModel = await ctx.loadModule('src/labels-model.mjs');
  const commissions = await ctx.loadModule('src/commissions.mjs');
  const daydreamRules = await ctx.loadModule('src/daydream-model.mjs');
  const daydream = (await ctx.loadModule('src/daydream.mjs')).install({ model: daydreamRules });

  // 1. Language strings were installed in step 0 (needed before any skill/page name is read).

  // 2. Styles + templates.
  ctx.loadStylesheet('css/worker-folks.css');
  await ctx.loadTemplates('ui/templates.html');

  // 3. Register the skill class first, then the data package that references it.
  const { Hiring } = createHiringClass({
    swalClass,
    popupDidRender, titleName, time, numbers,
    selectDelegable, log, createCrew, createEventBus, createGuards, folkView: apiModule.folkView, folkModel, elderModel: elderRules, teachable: traitRules.TEACHABLE, pickName, renderFolkCards, refreshFolkCards, cardDraw, cardListId, renderReservePanel, produceRate, paths,
    rules: delegationRules,
    perks,
    promotion,
    pricing,
    tips,
    layout,
    dashboard,
    daydream,
  });
  ctx.gameData.buildPackage((pkg) => {
    pkg.skills.add(Hiring);
  }).add();
  await ctx.gameData.addPackage('data/hiring.json');
  // With Into the Abyss, Hiring has abyssal levels 1 to 60 as the base skills do: Folk work on Abyssal-realm actions
  // and abyssal Work Orders earn abyssal Hiring XP. They count under Into the Abyss in the completion log, as theirs do.
  // Each abyssal level past the first is a point for the guild tree (data/guild-tree.json).
  await skillTree.addData(ctx);
  // 3b. The API other mods read as mod.api.worker_folks (Voyage, phase 6): Folks, places, events, guards.
  // The backup's calls (v8) reach its module through `backupApi`, set in step 12.
  let backupApi;
  ctx.api(apiModule.createApi({ getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'), model: folkModel, pricing, getBackup: () => (state.disabled ? undefined : backupApi),
    rules: { promotion: { level: milestones.PROMOTION_LEVEL, mastery: promotion.MASTERY_GATE, costRate: promotion.PROMOTION_COST_RATE }, slotCaps: pricing.SHIFT_SLOT_CAP,
      tiers: { get hireBase() { return pricing.hireBasePrice(); }, wages: wages.WAGE_PER_HOUR, produceRates: produceRate.RATE_BY_TIER,
        hiringXPPerHour: milestones.HIRING_XP_PER_HOUR, qualification: qualificationRules.QUALIFICATION_LEVELS,
        get hiringXPFactor() { return milestones.workXPFactor(game.skills.getObjectByID('worker_folks:Hiring')?.level ?? 1); } },
      levels: { workOrders: workOrderRules.BOARD_LEVEL, marks: milestones.MARKS_LEVEL, marksShare: milestones.folkMarkShare(milestones.MARKS_LEVEL),
        crewBonus: { per: produceRate.CREW_BONUS_PER_EXPERT, max: produceRate.CREW_BONUS_MAX, topLevel: milestones.CREW_CAP_LEVEL, topMax: milestones.crewBonusMax(milestones.CREW_CAP_LEVEL) },
        severance: [[1, milestones.firingSeveranceRate(1)], [milestones.SEVERANCE_HALF_LEVEL, milestones.firingSeveranceRate(milestones.SEVERANCE_HALF_LEVEL)], [milestones.SEVERANCE_NONE_LEVEL, milestones.firingSeveranceRate(milestones.SEVERANCE_NONE_LEVEL)]],
        qualificationLowering: qualificationRules.LOWERING_MASTERY } } }));
  // Shop purchases depend on which expansions are loaded (game data is registered
  // before the Mod Manager starts, so namespace presence is reliable here).
  const expansions = {
    hasTotH: game.registeredNamespaces.hasNamespace('melvorTotH'),
    hasAoD: game.registeredNamespaces.hasNamespace('melvorAoD'),
    hasItA: game.registeredNamespaces.hasNamespace('melvorItA'),
  };
  const t = (key, vars = {}) => templateLangString(key, vars);
  // The packages whose names come from the language file. The game keeps a modded object's name from the package and
  // never reads the language file again, so each one is built again when the language changes (relabel, below).
  const labelled = [];
  const addLabelled = async (build) => {
    labelled.push(build);
    await ctx.gameData.addPackage({ $schema: '', namespace: 'worker_folks', data: build() });
  };
  await addLabelled(() => shopData.buildShopData(expansions, t));
  // Overseer's Outfit, Hiring Skillcape(s), the pet Bruno and the Ancient Relics set. Added after
  // the shop package so the outfit lands after the licences in the Worker Folks category.
  await ctx.gameData.addPackage('data/extras.json');
  const hasPurchase = (id) => game.shop.purchases.getObjectByID(id) !== undefined;
  for (const pkg of gearData.expansionGearPackages(expansions, hasPurchase)) {
    await ctx.gameData.addPackage({ $schema: '', namespace: 'worker_folks', data: pkg });
  }
  // The Steward, Hiring's Summoning familiar: its tablet, recipe (Summoning 30) and synergies.
  await ctx.gameData.addPackage({ $schema: '', namespace: 'worker_folks', data: stewardRules.stewardPackage() });
  // The bags a Folk wears in its Cape slot for a bigger room (build .152): Crafting recipes among the game's Bags.
  const hasFull = game.registeredNamespaces.hasNamespace('melvorF');
  await addLabelled(() => roomRules.bagPackage({ hasFull }, (id) => ({
    name: getLangString(`MOD_WF_ITEM_${id}`),
    description: templateLangString('MOD_WF_BAG_DESC', roomRules.bagRange(id)),
  })));
  // Guild Heirlooms: six rare pieces of Folk gear, found by Folk actions once a Guild Hall stands. No game modifiers on
  // the items: the mod reads the Folk's slot, so they do nothing for the player. Only with the full game: without
  // Township's Grasslands no Hall stands, and items no one can find would bar the item log's completion.
  if (hasFull) {
    await addLabelled(() => heirloomRules.heirloomPackage((id) => ({
      name: getLangString(`MOD_WF_ITEM_${id}`),
      description: getLangString(`MOD_WF_ITEM_${id}_DESC`),
    })));
  }
  // Township Commissions at Known and Honoured: the Guild Charter and Freedom of the Town, and Township's Guild Hall and
  // Guild Square, which ask for them (Township's biomes come with the full game).
  if (hasFull) {
    const guildText = () => ({
      charter: getLangString('MOD_WF_ITEM_Guild_Charter'),
      charterDesc: getLangString('MOD_WF_ITEM_Guild_Charter_DESC'),
      hall: getLangString('MOD_WF_BUILDING_Guild_Hall'),
      freedom: getLangString('MOD_WF_ITEM_Freedom_of_the_Town'),
      freedomDesc: getLangString('MOD_WF_ITEM_Freedom_of_the_Town_DESC'),
      square: getLangString('MOD_WF_BUILDING_Guild_Square'),
    });
    await addLabelled(() => commissionRules.guildPackage(guildText()));
  }
  // Stories (Honoured): the town's projects in three commissions; each finished one hands over a deed that builds its
  // decoration in Township.
  let stories = [];
  try {
    stories = commissionRules.storiesFrom(await ctx.loadData('data/commissions.json'));
  } catch (err) { log('stories not loaded', err); }
  if (hasFull && stories.length > 0) {
    const storyText = () => Object.fromEntries(stories.map((st) => [st.id, {
      deed: getLangString(`MOD_WF_STORY_${st.id}_DEED`),
      deedDesc: getLangString(`MOD_WF_STORY_${st.id}_DEED_DESC`),
      building: getLangString(`MOD_WF_STORY_${st.id}_BUILDING`),
    }]));
    await addLabelled(() => commissionRules.storyPackage(stories, storyText()));
  }
  // Every name the mod gives a game object, from the language file in use: at load, and again when the language
  // changes without a reload (the character screen's language picker does that).
  const findLabelled = (kind, id) => {
    if (kind === 'item') return game.items.getObjectByID(id);
    if (kind === 'purchase') return game.shop.purchases.getObjectByID(id);
    if (kind === 'building') return game.township?.buildings?.getObjectByID(id);
    return undefined;
  };
  const relabel = () => {
    // Names that live in data/hiring.json and data/extras.json.
    const category = game.shop.categories.getObjectByID('worker_folks:WorkerFolks');
    if (category !== undefined) category._name = getLangString('MOD_WF_SHOP_CATEGORY');
    const token = game.items.getObjectByID('worker_folks:Mastery_Token_Hiring');
    if (token !== undefined) token._name = getLangString('MOD_WF_ITEM_MASTERY_TOKEN');
    Object.entries(gearData.LANG.items).forEach(([id, keys]) => {
      const item = game.items.getObjectByID(`worker_folks:${id}`);
      if (item === undefined) return;
      item._name = getLangString(keys.name);
      if (keys.description !== undefined) item._customDescription = getLangString(keys.description);
    });
    Object.entries(gearData.LANG.pet).forEach(([id, keys]) => {
      const pet = game.pets.getObjectByID(`worker_folks:${id}`);
      if (pet === undefined) return;
      pet._name = getLangString(keys.name);
      pet._hint = getLangString(keys.hint);
    });
    Object.entries(gearData.LANG.relics).forEach(([id, key]) => {
      const relic = game.ancientRelics.getObjectByID(`worker_folks:${id}`);
      if (relic !== undefined) relic._name = getLangString(key);
    });
    for (const build of labelled) {
      try { labelsModel.applyLabels(labelsModel.labelsOf(build()), findLabelled); } catch (e) { log('names not set again', e); }
    }
  };
  relabel();
  // The Shop's hire and Shift Slot texts follow in tuning (its listener comes later, so it runs after this one).
  document.addEventListener('worker-folks-language', () => { try { relabel(); } catch (e) { log('names not set again', e); } });
  // Ancient Relics: Hiring joins the random level-cap increase picks of the expansions' cap tables.
  const capMods = milestones.capIncreaseModifications(expansions);
  if (capMods !== undefined) await ctx.gameData.addPackage({ $schema: '', namespace: 'worker_folks', modifications: capMods });
  log('shop data built for expansions', expansions);
  const shopHooks = shop.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    pricing,
    licencePurchase: hiringModule.LICENCE_PURCHASE,
    hirePurchase: hiringModule.HIRE_PURCHASE,
    shiftSlotPurchase: hiringModule.SHIFT_SLOT_PURCHASE,
    log,
  });
  shopHooks.afterShopData();
  state.onOff = shopHooks.switchOff;

  // 4. Page container must be in the DOM before the game initialises skill menus
  //    (that happens right after the interfaceAvailable hook).
  page.install(ctx, { log });

  // 5. Delegation core: Folk-held skills run beside game.activeAction.
  delegation.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rules: delegationRules,
    resume,
    isDisabled: () => state.disabled,
    log,
  });

  // 5b. "Worker" control on every delegable skill page.
  skillControl.install(ctx, { swalClass, fireQuick,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    isDisabled: () => state.disabled,
    popupDidRender,
    effectsFragment,
    tips,
    log,
  });

  // 5b2. Loadouts: slots by tier, picker, modifier sources.
  loadout.install(ctx, { swalClass,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rules: loadoutRules,
    consumptionRules,
    numbers,
    popupDidRender,
    titleName,
    tips,
    log,
  });

  // 5b3. Tablets, consumables and charge gloves used per Folk action.
  consumption.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rules: consumptionRules,
    log,
  });

  // Mod Settings lists sections in the order they are first named: Hiring (XP share, quiet popups) above Wages
  // (the user, 22 Oct 2026). The slices below add their settings to these same sections; the names stay as they are
  // (saved values are keyed by them).
  ctx.settings.section('Hiring');
  ctx.settings.section('Wages');

  // 5c. Wages, Payroll Reserve, strikes, cooldowns (settings registered here).
  payroll.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    numbers,
    wages,
    pricing,
    milestones,
    resume,
    log,
  });

  // 5c'. Strike demands (an option in Wages): what a striking Folk wants for each trait; payroll rolls and settles.
  demands.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: demandRules,
  });

  // 5d. Hiring level milestones, Hiring XP share, level gates.
  levels.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rules: milestones,
    log,
  });

  // 5d2. "Hide Folks' gain popups" (setting in the Hiring section, after the XP share).
  quietPopups.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rules: popupRules,
    log,
  });

  // 5d3. Qualification: a Folk works a skill once your level in it reaches its tier's (setting in the Hiring section).
  qualification.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: qualificationRules,
    log,
  });

  // 5d3'. Jobs: a Folk's work that is not a skill, on a Shift Slot and a wage; the Quartermaster is the first (Hiring
  //       45), its slot lines settings in the Hiring section.
  const jobs = (await ctx.loadModule('src/jobs.mjs')).install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    log,
  });
  (await ctx.loadModule('src/quartermaster.mjs')).install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    jobs,
    model: await ctx.loadModule('src/quartermaster-model.mjs'),
    log,
  });

  // 5d3''. Supply lines (Hiring 60): a Folk sends what it makes into another Folk's stock; the room routes it.
  (await ctx.loadModule('src/supply.mjs')).install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: await ctx.loadModule('src/supply-model.mjs'),
    log,
  });

  // 5d3'''a. Recipe queues (round 5): up to three steps per Folk in its skill, a chain kept in its own stock.
  const pickerList = (await ctx.loadModule('src/picker-list.mjs')).createPickerList({ model: await ctx.loadModule('src/picker-model.mjs') });
  (await ctx.loadModule('src/queue.mjs')).install(ctx, { swalClass, keepFocus, pickerList,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: await ctx.loadModule('src/queue-model.mjs'),
    popupDidRender,
    titleName,
    tips,
    log,
  });

  // 5d3'''b. Keep in stock (Hiring 18): a Folk holds a list of goods and amounts and works whatever runs short.
  (await ctx.loadModule('src/skill-actions.mjs')).install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
  });
  const keepModel = await ctx.loadModule('src/keep-model.mjs');
  (await ctx.loadModule('src/keep.mjs')).install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: keepModel,
    numbers,
    normalizeKeep: folkModel.normalizeKeep,
    log,
  });
  (await ctx.loadModule('src/keep-view.mjs')).install(ctx, { swalClass, numbers, time, keepFocus, pickerList,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: keepModel,
    popupDidRender,
    titleName,
    tips,
  });

  // 5d3'''c. Production: workshops (Hiring 22), the planner (48) and the Production block (12) that opens both.
  const workshopRules = await ctx.loadModule('src/workshops-model.mjs');
  (await ctx.loadModule('src/workshops.mjs')).install(ctx, { swalClass, time, keepFocus,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: workshopRules,
    data: await ctx.loadData('data/workshops.json'),
    popupDidRender,
    tips,
    log,
  });
  const plannerRules = await ctx.loadModule('src/planner-model.mjs');
  (await ctx.loadModule('src/planner.mjs')).install(ctx, { swalClass, numbers, keepFocus, pickerList,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: plannerRules,
    keepModel,
    popupDidRender,
    tips,
  });
  (await ctx.loadModule('src/flow.mjs')).install(ctx, { swalClass, numbers, time,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: await ctx.loadModule('src/flow-model.mjs'),
    workshopsLevel: workshopRules.HIRING_LEVELS[0],
    plannerLevel: plannerRules.UNLOCK_LEVEL,
    popupDidRender,
    tips,
    log,
  });

  // 5d3'''. Tent depots (with Voyage): shared rooms another mod registers; the room shares them with their Folks.
  depots.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: depotModel,
    roomModel: roomRules,
    log,
  });

  // 5d3''''. Carriers (with Voyage): a job with a bigger room moves goods between Folks, depots and your bank.
  (await ctx.loadModule('src/carry.mjs')).install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: await ctx.loadModule('src/carry-model.mjs'),
    roomModel: roomRules,
    depotModel,
    log,
  });

  // 5d3'''''. Folk moments and the "While you were away" queue (joint order round 5, API v13).
  (await ctx.loadModule('src/moments.mjs')).install(ctx, { swalClass, popupParts,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: await ctx.loadModule('src/moments-model.mjs'),
    time,
    tips,
    popupDidRender,
    log,
  });
  // Worker Folks' own moments: a day off, better tools, a quarrel, another skill, a bonus, feeling poorly, a double shift.
  (await ctx.loadModule('src/folk-moments.mjs')).install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    bulk,
    numbers,
    log,
  });

  // 5d4. Mastery displays found without searching the whole page (setting in the Hiring section).
  const masteryIndex = (await ctx.loadModule('src/mastery-index.mjs')).install(ctx, { log });
  // 5d5. Wage and completion log draws held to a few a second while Folks work (the same setting).
  (await ctx.loadModule('src/redraw-hold.mjs')).install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    log,
  });

  // 5e. Folk hitpoints: Thieving damage, food, regen, death and frozen slots.
  health.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rules: healthRules,
    time,
    log,
  });

  // 5f. Each Folk's own portrait: its face, what it wears, the marks it earned, and the window that edits them.
  (await ctx.loadModule('src/looks.mjs')).install(ctx, { swalClass,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: await ctx.loadModule('src/look-model.mjs'),
    art: await ctx.loadModule('src/look-art-model.mjs'),
    popupDidRender,
    titleName,
    tips,
    log,
  });

  // 6. Offline: summary modal for Folk-only sessions, per-Folk lines, offlineTicks hook.
  offline.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    time,
    numbers,
    log,
  });

  // 7. Acting Folk: modifier table swap, Produce Rate, tier flavour.
  acting.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rate: produceRate,
    createTablePool,
    isDisabled: () => state.disabled,
    log,
  });

  // 7a. Net GP/h in the Worker popup: the recipe on the page read as each Folk, at sale prices, less its wage.
  (await ctx.loadModule('src/profit.mjs')).install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: profitRules,
    rate: produceRate,
    log,
  });

  // 7b. The Folk's own success rate under each Thieving NPC's (the game's is the player's).
  thievingRate.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rate: produceRate,
    tips,
    log,
  });

  // 7c. The Folk's room: output a full bank can't take waits there; every item a Folk makes is counted here (folkMade);
  //     a Folk set to work from its own stock takes its inputs from it.
  room.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: roomRules,
    depotModel,
    resume,
    time,
    tips,
    log,
  });

  // 8. Finds: the pet Bruno (every Folk action) and the Ancient Relics set (that gamemode only).
  discoveries.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rules: discoveryRules,
    petId: `worker_folks:${gearData.PET_ID}`,
    log,
  });

  // 8a. Guild Heirlooms: the roll on each Folk action once a Guild Hall stands; worn ones add to their Folk's effects.
  heirlooms.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: heirloomRules,
    log,
  });

  // 8b. The Steward: worn by the player, a charge per 30 s of crew work, Hiring's mark rolled at the same beat.
  steward.install(ctx, {
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    rules: stewardRules,
    log,
  });

  // 9. Earned traits: counted from what each Folk does, after payroll (Frugal reads whether a wage was paid).
  traits.install(ctx, { swalClass,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: traitRules,
    popupDidRender,
    titleName,
    numbers,
    log,
  });

  // 9b. The guild tree (Into the Abyss): its window, the one-keystone rule and the re-plan.
  skillTree.install(ctx, { swalClass,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: treeRules,
    popupDidRender,
    numbers,
    tips,
    log,
  });

  // 9a. Guild Elders: retiring a Foreman at mastery 99, each skill's chair bonus and lessons (round 7).
  elders.install(ctx, { swalClass, popupParts,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: elderRules,
    traitModel: traitRules,
    pricing,
    twoLessonsLevel: milestones.ELDERS_TWO_LEVEL,
    popupDidRender,
    titleName,
    numbers,
    tips,
    time,
    log,
  });

  // 9b. Paths at Master and Foreman: the pick in the promotion popup, the card's chip, Change path.
  pathsSlice.install(ctx, { swalClass,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: paths,
    popupDidRender,
    titleName,
    effectsFragment,
    numbers,
    tips,
    log,
  });

  // 10. Work Orders: the board on the Hiring page, after payroll (an order's wages are the ones its actions paid).
  // Board amounts count the whole chain from raw materials (build .248).
  workOrders.install(ctx, { swalClass,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: workOrderRules,
    pace: milestones,
    costs: materialCosts.create({ model: materialRules, rockMs: profitRules.rockMs, log }),
    time,
    numbers,
    tips,
    popupDidRender,
    log,
  });

  // 11. Township Commissions: the town's board on the Hiring page, after Work Orders (it reads their candidates) and
  // the room (a commission's items wait on its town side).
  commissions.install(ctx, { swalClass,
    getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
    model: commissionRules,
    pace: milestones,
    stories,
    resume,
    time,
    numbers,
    tips,
    marquee: marqueeLine,
    popupDidRender,
    log,
  });

  // 11b. Tuning settings: added last, so they come after the older settings in Hiring and Wages.
  tuning.register({ getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'), shop: shopData });

  // 12. Backups (the user, 5 Nov 2026): Back up and Restore at the Hiring page's foot, by hand only. A failure: no buttons.
  let backup;
  try {
    backup = (await ctx.loadModule('src/backup.mjs')).install(ctx, { swalClass,
      getHiring: () => game.skills.getObjectByID('worker_folks:Hiring'),
      B: await ctx.loadModule('src/backup-model.mjs'),
      folkModel,
      BUILD,
      popupDidRender,
      log,
    });
  } catch (err) { console.error('[Worker Folks] backups failed to load; the rest runs', err); }
  backupApi = backup?.api;
  // Automatic safety copies: a save made without this mod loses the crew, and the next load brings the best copy back.
  if (backup !== undefined) {
    try {
      (await ctx.loadModule('src/safety.mjs')).install(ctx, { M: await ctx.loadModule('src/safety-model.mjs'), ns: 'worker_folks', active: () => !state.disabled, hadSave: () => game.skills.getObjectByID('worker_folks:Hiring')?.saveBlockRead === true, ...backup.safety, log });
    } catch (err) { console.error('[Worker Folks] safety copies failed to load; the rest runs', err); }
  }
  ctx.onInterfaceReady(() => {
    if (state.disabled || backup === undefined) return;
    try { backup.mount(tips); } catch (err) { console.error('[Worker Folks] backup buttons failed', err); }
  });

  ctx.onCharacterLoaded(() => {
    if (state.disabled) return;
    const hiring = game.skills.getObjectByID('worker_folks:Hiring');
    if (hiring === undefined) {
      console.error('[Worker Folks] Hiring skill is not registered.');
      return;
    }
    log(`Hiring loaded. Delegable skills: ${hiring.delegableCount}`, hiring.delegableSkills.map((s) => s.id));
    hiring.events.on('folkHired', ({ folk, source }) => {
      log(`folkHired: ${folk.name} (${folk.tier}) in slot ${folk.slot + 1} via ${source}`);
      game.notifications.createSuccessNotification(
        'worker_folks:hired',
        templateLangString('MOD_WF_HIRED_NOTIFICATION', { name: folk.name, aRole: getLangString(`MOD_WF_A_ROLE_${folk.tier}`) }),
        hiring.portraitOf(folk),
      );
    });
    hiring.events.on('folkFired', ({ folk, reason }) => log(`folkFired: ${folk.name} (${reason})`));
    hiring.events.on('folkAssigned', ({ folk, skillId }) => log(`folkAssigned: ${folk.name} -> ${skillId}`));
    shopHooks.onCharacterLoaded();
    if (dev !== null) dev.install({ hiring, log, tiers: folkModel.TIERS, masteryIndex });
  });
}
