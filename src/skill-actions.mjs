// What a skill's actions are, for the parts of the mod that plan work: keep lines, the planner, workshops. A skill that
// makes one known item an action is of one of six kinds: a rock, a tree, a fish, a dish, a log to burn (its coal) or a
// recipe. For each: the actions you can run now, the items one makes, how to put the skill on it in place (no stop, so
// it works offline and inside a running skill), and how to read something with it selected for the moment. Skills whose
// actions make no single item (Thieving, Archaeology, Agility…) have no kind. Game-facing: the game's classes are
// top-level declarations, so each is named here behind a typeof.

const COAL = 'melvorD:Coal_Ore';

export function install(ctx, { getHiring }) {
  let hiring;

  const is = {
    mining: (s) => typeof Mining === 'function' && s instanceof Mining,
    woodcutting: (s) => typeof Woodcutting === 'function' && s instanceof Woodcutting,
    fishing: (s) => typeof Fishing === 'function' && s instanceof Fishing,
    cooking: (s) => typeof Cooking === 'function' && s instanceof Cooking,
    firemaking: (s) => typeof Firemaking === 'function' && s instanceof Firemaking,
    recipe: (s) => typeof ArtisanSkill === 'function' && s instanceof ArtisanSkill && !(typeof AltMagic === 'function' && s instanceof AltMagic),
  };
  /** The skill's kind, or undefined for one whose actions have no single product. */
  const kindOf = (skill) => {
    if (skill === undefined || skill === null || typeof skill.actions?.getObjectByID !== 'function') return undefined;
    return Object.keys(is).find((k) => is[k](skill));
  };

  /** Fishing keeps which area a fish is in on the area. */
  const areaOf = (skill, fish) => skill.areas?.allObjects?.find((a) => a.fish?.includes(fish));
  const levels = (skill, a) => (a.level ?? 1) <= skill.level && (a.abyssalLevel ?? 0) <= (skill.abyssalLevel ?? 0);

  /** A rock that holds only what was found for it (a gem vein, a meteorite) and never fills up by itself. */
  const runsDry = (action) => action?.hasPassiveRegen === false;
  /** Whether the action is open to you: your levels, and what else the game asks for it. A Folk works with yours. */
  const isOpen = (skill, action) => {
    if (action === undefined || !levels(skill, action)) return false;
    switch (kindOf(skill)) {
      case 'mining': return typeof skill.canMineOre !== 'function' || skill.canMineOre(action);
      case 'woodcutting': return typeof skill.isTreeUnlocked !== 'function' || skill.isTreeUnlocked(action);
      case 'fishing': {
        const area = areaOf(skill, action);
        if (area === undefined || (area.isSecret && !skill.secretAreaUnlocked)) return false;
        if (area.requiredItem !== undefined && skill.game.combat?.player?.equipment?.checkForItem(area.requiredItem) !== true) return false;
        return area.poiRequirement === undefined || area.poiRequirement.isMet();
      }
      case 'cooking': {
        const c = action.category;
        return c?.upgradeRequired !== true || c.highestUpgrade !== undefined;
      }
      case 'recipe': return typeof skill.getMarkCount !== 'function' || skill.getMarkCount(action) > 0;
      case 'firemaking': return true;
      default: return false;
    }
  };

  /** Whether it could be run now: open to you, and not an empty vein. */
  const canRun = (skill, action) => isOpen(skill, action) && !(runsDry(action) && !(action.currentHP > 0));

  /** The items an action makes that count as its product, the one that stands for it first. */
  const itemsOf = (skill, action) => {
    if (action === undefined) return [];
    if (kindOf(skill) === 'firemaking') {
      // A log may leave several things; coal is what other skills use, else its first.
      const left = (action.primaryProducts ?? []).filter((i) => typeof i?.id === 'string');
      const one = left.find((i) => i.id === COAL) ?? left[0];
      return one === undefined ? [] : [one];
    }
    return [...new Set([action.product, ...(action.potions ?? []), action.perfectItem].filter((i) => typeof i?.id === 'string'))];
  };
  const itemOf = (skill, action) => itemsOf(skill, action)[0];
  /** What a player calls the action: its item's name; a potion's or a log's own name, since several share an item. */
  const nameOf = (skill, action) => {
    if (action === undefined) return '?';
    try {
      const own = Array.isArray(action.potions) || kindOf(skill) === 'firemaking' ? action.log?.name ?? action.name : undefined;
      return own ?? itemOf(skill, action)?.name ?? action.name ?? action.id;
    } catch { return action.id; }
  };
  /** The action's name when its item's name doesn't say it (a log's: "Teak Logs" leaves "Coal Ore"), else ''. */
  const byOf = (skill, action) => {
    const by = nameOf(skill, action);
    const item = itemOf(skill, action)?.name;
    return item === undefined || item.includes(by) ? '' : by;
  };
  /** What an amount of the action counts: its item, a log's own name after it ("Coal Ore (Teak Logs)"). */
  const goodsOf = (skill, action) => {
    const by = byOf(skill, action);
    return by === '' ? nameOf(skill, action) : templateLangString('MOD_WF_NAME_PAREN', { name: itemOf(skill, action).name, detail: by });
  };
  const mediaOf = (skill, action) => (kindOf(skill) === 'firemaking' ? action?.log?.media : itemOf(skill, action)?.media) ?? action?.media ?? '';
  const realmOf = (action) => action?.realm?.id;
  const find = (skill, id) => {
    try { return skill.actions.getObjectByID(id); } catch { return undefined; }
  };

  /** Every action of a realm that is open to you and that makes something, in the game's order. */
  const list = (skill, realm) => {
    if (kindOf(skill) === undefined) return [];
    return skill.actions.allObjects.filter((a) => (realm === undefined || realmOf(a) === undefined || realmOf(a) === realm) && isOpen(skill, a) && itemsOf(skill, a).length > 0);
  };

  /** What the skill is on now, as its actions. */
  const current = (skill) => {
    let on;
    switch (kindOf(skill)) {
      case 'mining': on = [skill.selectedRock]; break;
      case 'woodcutting': on = [...(skill.activeTrees ?? [])]; break;
      case 'fishing': on = [skill.activeFishingArea === undefined ? undefined : skill.selectedAreaFish?.get(skill.activeFishingArea)]; break;
      case 'cooking': on = [skill.activeCookingCategory === undefined ? undefined : skill.selectedRecipes?.get(skill.activeCookingCategory)]; break;
      case 'firemaking': case 'recipe': on = [skill.selectedRecipe]; break;
      default: on = [];
    }
    return on.filter((a) => a !== undefined);
  };

  /** The skill's own fields for these actions, nothing else; returns what puts the old ones back. */
  const put = (skill, actions) => {
    const [a] = actions;
    switch (kindOf(skill)) {
      case 'mining': {
        const was = skill.selectedRock;
        skill.selectedRock = a;
        return () => { skill.selectedRock = was; };
      }
      case 'woodcutting': {
        const was = [...skill.activeTrees];
        const set = (trees) => { skill.activeTrees.clear(); trees.forEach((t) => skill.activeTrees.add(t)); };
        set(actions);
        return () => set(was);
      }
      case 'fishing': {
        const area = areaOf(skill, a);
        const was = skill.activeFishingArea;
        const fish = skill.selectedAreaFish.get(area);
        skill.activeFishingArea = area;
        skill.selectedAreaFish.set(area, a);
        return () => {
          skill.activeFishingArea = was;
          if (fish === undefined) skill.selectedAreaFish.delete(area);
          else skill.selectedAreaFish.set(area, fish);
        };
      }
      case 'cooking': {
        const was = skill.activeCookingCategory;
        const recipe = skill.selectedRecipes.get(a.category);
        skill.activeCookingCategory = a.category;
        skill.selectedRecipes.set(a.category, a);
        return () => {
          skill.activeCookingCategory = was;
          if (recipe === undefined) skill.selectedRecipes.delete(a.category);
          else skill.selectedRecipes.set(a.category, recipe);
        };
      }
      default: {
        const was = skill.selectedRecipe;
        skill.selectedRecipe = a;
        return () => { skill.selectedRecipe = was; };
      }
    }
  };

  /** Puts the skill on these actions in place (several only for trees) and has its page follow. */
  const select = (skill, actions) => {
    const [a] = actions;
    if (a === undefined) return;
    const q = skill.renderQueue ?? {};
    switch (kindOf(skill)) {
      case 'mining': {
        const old = skill.selectedRock;
        put(skill, actions);
        if (old !== undefined) q.rockStatus?.add(old);
        q.rockStatus?.add(a);
        break;
      }
      case 'woodcutting':
        put(skill, actions);
        q.selectedTrees = true;
        break;
      case 'fishing': {
        const old = skill.activeFishingArea;
        put(skill, actions);
        if (old !== undefined && old !== skill.activeFishingArea && skill.game._isInOnlineLoop && typeof fishingAreaMenus !== 'undefined') {
          try { fishingAreaMenus.get(old)?.setActionInactive(); } catch { /* the page isn't built */ }
        }
        q.activeArea = true;
        q.selectedAreaFish = true;
        q.selectedAreaFishRates = true;
        q.areaChances = true;
        q.actionMastery?.add(a);
        break;
      }
      case 'cooking':
        // The game lets a category cook on its own beside the active one: not the one a cook now stands at.
        if (skill.passiveCookTimers?.has(a.category)) skill.stopPassiveCooking?.(a.category);
        put(skill, actions);
        q.selectedRecipes?.add(a.category);
        q.recipeRates = true;
        q.quantities = true;
        break;
      case 'firemaking':
        put(skill, actions);
        ['selectedLog', 'logQty', 'logInfo', 'bonfireStatus', 'bonfireInfo'].forEach((k) => { q[k] = true; });
        q.actionMastery?.add(a);
        break;
      default:
        put(skill, actions);
        skill.selectedRecipeInRealm?.set?.(a.realm, a);
        q.selectedRecipe = true;
        q.quantities = true;
        q.recipeInfo = true;
    }
    q.progressBar = true;
  };

  /** Runs fn with the skill on this action for the moment. Nothing is drawn, and the old pick is back after it. */
  const withAction = (skill, action, fn) => {
    const back = put(skill, [action]);
    try { return fn(); } finally { back(); }
  };

  /**
   * Runs fn with the skill showing the realm of what it is set to. Another mod may judge a Folk's work by the realm the
   * skill shows, which follows you through the portal: a Folk's work belongs to the realm of its own action.
   */
  const inOwnRealm = (skill, fn) => {
    let realm;
    try { realm = (current(skill)[0] ?? skill.masteryAction)?.realm; } catch { /* nothing picked */ }
    const was = skill?.currentRealm;
    if (realm === undefined || was === undefined || realm === was) return fn();
    skill.currentRealm = realm;
    try { return fn(); } finally { skill.currentRealm = was; }
  };

  /** A start that failed: the pick a stopped skill keeps none of is dropped again (a rock, the trees). */
  const clear = (skill) => {
    if (skill.isActive) return;
    if (kindOf(skill) === 'mining') skill.selectedRock = undefined;
    else if (kindOf(skill) === 'woodcutting') skill.activeTrees.clear();
  };

  const NONE = Object.freeze({ perAction: Object.freeze([]), intervalMs: 0 });
  /** One action's inputs as this Folk, and its time: { perAction: [{ id, qty }], intervalMs }. */
  const inputsOf = (folk, skill, action) => {
    if (action === undefined || typeof skill.getCurrentRecipeCosts !== 'function') return NONE;
    return withAction(skill, action, () => hiring.room?.inputsOf(folk) ?? NONE);
  };
  /** How many actions the Folk runs at once: the trees it can cut. */
  const limitOf = (folk, skill) => {
    if (kindOf(skill) !== 'woodcutting') return 1;
    try { return Math.max(1, hiring.asFolk(folk, skill, () => skill.treeCutLimit) || 1); } catch { return 1; }
  };

  const api = { kindOf, levels, canRun, runsDry, itemsOf, itemOf, nameOf, byOf, goodsOf, mediaOf, realmOf, find, list, current, select, withAction, inOwnRealm, clear, inputsOf, limitOf };
  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.skillActions = api;
  });
  return api;
}
