// Net GP per hour for a Folk on the recipe open on a skill page, for the Worker popup's tiles (in AP for an abyssal
// recipe: what it makes and uses sells for AP, not GP). Game-facing: it reads
// the recipe's product, inputs and time as the Folk (its modifiers swapped in, src/acting.mjs) and leaves the sums to
// src/profit-model.mjs. Nothing is rolled or recorded: the game's own reward getters also count stats, mastery XP and
// pet rolls, so only the side-effect-free parts they are built from are read.
//
// Skills it knows: Woodcutting, Fishing, Mining, Thieving, Cooking, Alt. Magic, Firemaking and every crafting skill
// with a product (Smithing, Fletching, Crafting, Runecrafting, Herblore, Summoning, and mod skills built the same way).
// Anything else, or a page with nothing selected, gives no estimate.

const GP_ID = 'melvorD:GP';
const AP_ID = 'melvorItA:AbyssalPieces';
const pctOf = (v) => Math.min(100, Math.max(0, Number(v) || 0)) / 100;

export function install(ctx, { getHiring, model, rate, log }) {
  let hiring;

  /** The currency this reading counts in: GP, or AP for an abyssal recipe (set by each reading in profitOf). */
  let cur = GP_ID;
  const saleValue = (item) => (item?.sellsFor?.currency?.id === cur ? Math.max(0, item.sellsFor.quantity ?? 0) : 0);
  const out = (item, qty) => ({ item, qty, value: saleValue(item) });
  /** The game's average-drop tables are keyed by the currency object. */
  const curObj = (skill) => skill.game.currencies.getObjectByID(cur);

  /** The expected primary quantity of one action, from the same modifier reads as the game's roll. */
  const primary = (skill, item, base, action) => {
    if (typeof skill.getActionModifierQuery !== 'function') return base;
    const query = skill.getActionModifierQuery(action);
    const m = skill.game.modifiers;
    const v = (id) => m.getValue(id, query) ?? 0;
    const call = (name, ...args) => (typeof skill[name] === 'function' ? skill[name](...args) ?? 0 : 0);
    return model.expectedPrimaryQuantity({
      base,
      flatBase: call('getFlatBasePrimaryProductQuantityModifier', item, query),
      plusOneChance: v('melvorD:flatBasePrimaryProductQuantityChance'),
      basePercent: call('getBasePrimaryProductQuantityModifier', item, query),
      doublingChance: call('getDoublingChance', action),
      doublePowers: v('melvorD:doubleItemsSkill') + v('melvorD:bypassDoubleItemsSkill'),
      flatAdditional: call('getFlatAdditionalPrimaryProductQuantity', item, query),
      additionalChances: {
        1: v('melvorD:additionalPrimaryProductChance'),
        2: v('melvorD:additional2PrimaryProductChance'),
        3: v('melvorD:additional3PrimaryProductChance'),
        5: v('melvorD:additional5PrimaryProductChance'),
        8: v('melvorD:additional8PrimaryProductChance'),
      },
    });
  };

  /** One action's inputs as [{ item, qty, value }], costs in the reading's currency at 1. */
  const inputsFrom = (costs) => {
    if (costs === undefined || costs === null) return [];
    const list = costs.getItemQuantityArray().filter(({ quantity }) => quantity > 0).map(({ item, quantity }) => out(item, quantity));
    if (typeof costs.getCurrencyQuantityArray === 'function') {
      costs.getCurrencyQuantityArray().forEach(({ currency, quantity }) => {
        if (currency?.id === cur && quantity > 0) list.push({ qty: quantity, value: 1 });
      });
    }
    return list;
  };
  const currentInputs = (skill) => {
    const costs = skill.getCurrentRecipeCosts().clone();
    if (typeof skill.getCurrentRecipeRuneCosts === 'function') costs.addCosts(skill.getCurrentRecipeRuneCosts());
    return inputsFrom(costs);
  };

  /** A mining action's time, the rock's respawns shared out over the actions between them. */
  const rockTime = (skill, rock) => {
    const intervalMs = skill.actionInterval;
    // A vein that holds what was found for it never comes back by itself: no waits to share out.
    if (rock.hasPassiveRegen === false || typeof skill.getRockMaxHP !== 'function') return intervalMs;
    const query = skill.getActionModifierQuery?.(rock);
    const m = (id) => skill.game.modifiers.getValue(id, query) ?? 0;
    const respawnMs = Math.max(250, (rock.baseRespawnInterval ?? 0) * (1 + m('melvorD:miningNodeRespawnInterval') / 100));
    return model.rockMs({ intervalMs, hp: skill.getRockMaxHP(rock), respawnMs, regenMs: skill.passiveRegenInterval ?? 0, safeChance: m('melvorD:noMiningNodeDamageChance') });
  };

  /** What the recipe on the page makes and costs, read as the Folk: the arguments of model.netPerHour, or null. */
  const readRecipe = (skill) => {
    const yieldOf = (folk) => model.folkYield(hiring.rateOf(folk, skill));
    if (typeof Thieving !== 'undefined' && skill instanceof Thieving) {
      const npc = skill.currentNPC;
      if (npc === undefined) return null;
      let gp = 0;
      (npc.currencyDrops ?? []).forEach(({ currency, quantity }) => {
        if (currency?.id !== cur) return;
        const { min, max } = skill.getNPCCurrencyRange(npc, currency, quantity);
        gp += (min + max) / 2;
      });
      if (npc.lootTable?.size > 0 && typeof npc.lootTable.getAverageDropValue === 'function') {
        const drop = npc.lootTable.getAverageDropValue().get(curObj(skill)) ?? 0;
        gp += (pctOf(skill.itemChance ?? 75)) * drop * (1 + pctOf(skill.getDoublingChance(npc)));
      }
      const stunMs = typeof skill.getStunInterval === 'function' ? skill.getStunInterval(npc) * (1 - pctOf(skill.stunAvoidanceChance ?? 0)) : 0;
      return { intervalMs: skill.getNPCInterval(npc), outputs: [{ qty: gp, value: 1 }], npcRate: skill.getNPCSuccessRate(npc), failExtraMs: stunMs, yieldOf };
    }
    if (typeof Woodcutting !== 'undefined' && skill instanceof Woodcutting) {
      const trees = [...(skill.activeTrees ?? [])];
      if (trees.length === 0) return null;
      const outputs = trees.map((tree) => out(tree.product, primary(skill, tree.product, 1, tree) * (skill.getTreeMultiplier?.(tree) ?? 1)));
      return { intervalMs: skill.actionInterval, outputs, yieldOf };
    }
    if (typeof Fishing !== 'undefined' && skill instanceof Fishing) {
      const area = skill.activeFishingArea;
      if (area === undefined) return null;
      const fish = skill.activeFish;
      const share = pctOf(skill.getAreaChances(area)?.fish ?? 100);
      return { intervalMs: skill.actionInterval, outputs: [out(fish.product, share * primary(skill, fish.product, 1, fish))], yieldOf };
    }
    if (typeof Mining !== 'undefined' && skill instanceof Mining) {
      const rock = skill.activeRock;
      if (rock === undefined) return null;
      const intervalMs = rockTime(skill, rock);
      return { intervalMs, outputs: [out(rock.product, primary(skill, rock.product, rock.baseQuantity ?? 1, rock))], yieldOf };
    }
    if (typeof Cooking !== 'undefined' && skill instanceof Cooking) {
      // Before its first Cook click no category is active: the first category's chosen recipe stands in, as for Restock.
      const recipe = skill.activeCookingCategory !== undefined
        ? skill.activeRecipe
        : skill.categories?.allObjects?.map((c) => skill.selectedRecipes?.get(c)).find((r) => r !== undefined);
      if (recipe === undefined) return null;
      const perfect = pctOf(skill.getRecipePerfectChance(recipe));
      const qty = primary(skill, recipe.product, recipe.baseQuantity ?? 1, recipe);
      const value = (1 - perfect) * saleValue(recipe.product) + perfect * saleValue(recipe.perfectItem);
      return {
        intervalMs: skill.getRecipeCookingInterval(recipe),
        outputs: [{ qty, value }],
        inputs: inputsFrom(skill.getRecipeCosts(recipe)),
        preservation: skill.getPreservationChance(recipe),
        cookChance: pctOf(skill.getRecipeSuccessChance(recipe)),
        yieldOf,
      };
    }
    if (typeof AltMagic !== 'undefined' && skill instanceof AltMagic) {
      const spell = skill.selectedSpell;
      if (spell === undefined) return null;
      const ratio = spell.productionRatio ?? 1;
      const doubled = 1 + pctOf(skill.selectedSpellDoublingChance ?? 0);
      const P = typeof AltMagicProductionID === 'undefined' ? {} : AltMagicProductionID;
      let outputs;
      if (spell.produces === P.GP) {
        if (skill.selectedConversionItem === undefined) return null;
        outputs = [{ qty: skill.getAlchemyGP(skill.selectedConversionItem, ratio), value: cur === GP_ID ? 1 : 0 }];
      } else if (spell.produces === P.Bar) {
        const product = skill.selectedSmithingRecipe?.product;
        if (product === undefined) return null;
        outputs = [out(product, ratio * doubled)];
      } else if (spell.produces === P.PerfectFood) {
        const recipe = skill.game.cooking?.actions?.find((r) => r.product === skill.selectedConversionItem);
        if (recipe === undefined) return null;
        outputs = [out(recipe.perfectItem, ratio * doubled)];
      } else if (spell.produces === P.RandomGem || spell.produces === P.RandomSuperiorGem) {
        const table = spell.produces === P.RandomGem ? skill.game.randomGemTable : skill.game.randomSuperiorGemTable;
        const avg = table?.getAverageDropValue?.().get(curObj(skill));
        if (!(avg > 0)) return null;
        outputs = [{ qty: ratio * doubled, value: avg }];
      } else if (typeof spell.produces === 'object' && spell.produces?.sellsFor !== undefined) {
        outputs = [out(spell.produces, ratio * doubled)];
      } else return null;
      return { intervalMs: skill.actionInterval, outputs, inputs: currentInputs(skill), yieldOf };
    }
    if (typeof Firemaking !== 'undefined' && skill instanceof Firemaking) {
      if (skill.selectedRecipe === undefined) return null;
      // Burning makes nothing to sell here (its XP is the point); the logs and the wage are the cost.
      return { intervalMs: skill.actionInterval, outputs: [], inputs: currentInputs(skill), preservation: skill.getPreservationChance(skill.selectedRecipe), yieldOf };
    }
    // A crafting skill with a product: its recipe's item, base quantity and costs.
    if (typeof skill.getCurrentRecipeCosts === 'function' && skill.selectedRecipe !== undefined) {
      const item = skill.actionItem;
      if (item === undefined || item === null) return null;
      const action = skill.masteryAction;
      return {
        intervalMs: skill.actionInterval,
        outputs: [out(item, primary(skill, item, skill.unmodifiedActionQuantity ?? 1, action))],
        inputs: currentInputs(skill),
        preservation: typeof skill.getPreservationChance === 'function' ? skill.getPreservationChance(action) : 0,
        yieldOf,
      };
    }
    return null;
  };

  /**
   * What an hour of nothing but `action` makes and uses: { per, inputs: [{ id, perHour }] }, or null when it can't be
   * read. With a Folk its own pace, tools and Produce Rate; without one the pace you would have, at 100%.
   */
  const paceOf = (folk, skill, action) => {
    const A = hiring.skillActions;
    if (A?.kindOf(skill) === undefined || action === undefined) return null;
    const read = () => {
      const r = readRecipe(skill);
      if (r === null || !(r.intervalMs > 0)) return null;
      const perHour = model.MS_PER_HOUR / r.intervalMs;
      const { chance, batches } = folk === undefined ? { chance: 1, batches: 1 } : r.yieldOf(folk);
      const odds = chance * (r.cookChance ?? 1);
      let qty = r.outputs[0]?.qty ?? 0;
      if (A.kindOf(skill) === 'firemaking') {
        const item = A.itemOf(skill, action);
        const left = item === undefined ? undefined : skill.getPrimaryProductInfo?.(item, action);
        qty = left === undefined ? 0 : pctOf(left.chance) * primary(skill, item, left.quantity, action);
      }
      const keeps = 1 - pctOf(r.preservation ?? 0);
      return {
        per: perHour * odds * batches * qty,
        inputs: (r.inputs ?? []).filter((i) => i.item !== undefined).map((i) => ({ id: i.item.id, perHour: perHour * keeps * i.qty })),
      };
    };
    try {
      return A.withAction(skill, action, () => (folk === undefined ? read() : hiring.asFolk(folk, skill, read)));
    } catch (err) {
      log('no pace for', skill?.id, action?.id, err?.message ?? err);
      return null;
    }
  };

  /** This Folk's part of the couriers now running for it, in GP per hour. A job's wage is always in GP. */
  const courierCost = (folk) => {
    const payroll = hiring.payroll;
    const paid = payroll !== undefined && payroll.enabled;
    return model.courierPerHour((hiring.carry?.routesOf(folk) ?? []).map(({ courier, share, faresPerHour }) => ({
      share,
      faresPerHour,
      wagePerHour: paid ? payroll.hourlyWageOf(courier) : 0,
    })));
  };

  /** The recipe, tree or NPC open on the page when the player can't do it yet (level, abyssal level, mastery), or null. */
  const lockedAction = (skill) => {
    try {
      const action = skill.masteryAction;
      if (action === undefined || action === null || typeof skill.isMasteryActionUnlocked !== 'function') return null;
      return skill.isMasteryActionUnlocked(action) ? null : action;
    } catch {
      return null; // nothing selected: the getter throws in some skills
    }
  };

  /**
   * A skill this file can estimate (it says nothing for the others). The game's classes are top-level declarations,
   * not window properties, so each is named here as in readRecipe.
   */
  const knows = (skill) => (typeof Thieving !== 'undefined' && skill instanceof Thieving)
    || (typeof Woodcutting !== 'undefined' && skill instanceof Woodcutting)
    || (typeof Fishing !== 'undefined' && skill instanceof Fishing)
    || (typeof Mining !== 'undefined' && skill instanceof Mining)
    || (typeof Cooking !== 'undefined' && skill instanceof Cooking)
    || (typeof AltMagic !== 'undefined' && skill instanceof AltMagic)
    || (typeof Firemaking !== 'undefined' && skill instanceof Firemaking)
    || typeof skill.getCurrentRecipeCosts === 'function';

  /**
   * Why the Worker popup shows no net line on its tiles ('' when it does, or the skill has no estimate at all): the
   * page has nothing picked, or what it has is still locked for the player, and so for every Folk.
   */
  const profitWhy = (skill) => {
    if (skill === undefined || !knows(skill)) return '';
    const locked = lockedAction(skill);
    if (locked !== null) return templateLangString('MOD_WF_NET_LOCKED', { action: String(locked.name ?? '') });
    let read;
    try { read = readRecipe(skill); } catch { read = null; }
    return read === null || read === undefined ? getLangString('MOD_WF_NET_NONE') : '';
  };

  /**
   * The estimate for `folk` on the recipe open on `skill`'s page:
   * { actionsPerHour, makes, spends, wage, courier, net, wageCounted, otherWage, courierApart, currencyId } per hour
   * in `currencyId` (GP, or AP for an abyssal recipe), or null when there is none.
   */
  const profitOf = (folk, skill) => {
    if (folk === undefined || skill === undefined || typeof hiring?.asFolk !== 'function') return null;
    // A Folk works with your levels: what you can't start yet, it can't either (round 2: a net showed for an NPC
    // above your Thieving level).
    if (lockedAction(skill) !== null) return null;
    let read;
    try {
      // Read in GP; when nothing it makes or uses has a GP value (an abyssal recipe), read it again in AP.
      read = hiring.asFolk(folk, skill, () => {
        cur = GP_ID;
        const gp = readRecipe(skill);
        if (gp === null || gp === undefined || skill.game.currencies.getObjectByID(AP_ID) === undefined) return gp && { ...gp, currencyId: GP_ID };
        cur = AP_ID;
        const ap = readRecipe(skill);
        return model.prefersOtherCurrency(gp, ap) ? { ...ap, currencyId: AP_ID } : { ...gp, currencyId: GP_ID };
      });
    } catch (err) {
      cur = GP_ID;
      // A recipe skill with nothing selected throws on its getters: no estimate.
      log('no GP/h estimate', skill?.id, err?.message ?? err);
      return null;
    }
    cur = GP_ID;
    if (read === null || read === undefined) return null;
    const { currencyId } = read;
    const { chance, batches } = read.yieldOf(folk);
    // Thieving: the Folk's own roll, then the NPC's (src/produce-rate.mjs folkSuccessRate). Cooking: a burn gives nothing.
    const success = chance * (read.npcRate === undefined ? 1 : pctOf(read.npcRate)) * (read.cookChance ?? 1);
    const payroll = hiring.payroll;
    const wageCurrencyId = payroll !== undefined && payroll.enabled ? payroll.currencyIdFor(skill) : null;
    const wageCounted = wageCurrencyId === currencyId;
    // A wage in another currency than the estimate's (AP wages on GP work, or GP wages on an AP recipe) can't go into
    // its sum: the tooltip names it apart (build .338).
    const otherWage = wageCurrencyId !== null && !wageCounted ? { currencyId: wageCurrencyId, perHour: payroll.hourlyWageOf(folk, skill.id) } : null;
    const result = model.netPerHour({
      intervalMs: read.intervalMs,
      outputs: read.outputs,
      inputs: read.inputs ?? [],
      preservation: read.preservation ?? 0,
      chance: success,
      batches,
      failExtraMs: read.failExtraMs ?? 0,
      wagePerHour: wageCounted ? payroll.hourlyWageOf(folk, skill.id) : 0,
      courierPerHour: currencyId === GP_ID ? courierCost(folk) : 0,
    });
    // Couriers are paid in GP: on an AP estimate they are named apart, like a wage in the other currency.
    const courierApart = currencyId === GP_ID ? 0 : courierCost(folk);
    return result === null ? null : { ...result, wageCounted, otherWage, courierApart, currencyId };
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.profitOf = profitOf;
    hiring.profitWhy = profitWhy;
    hiring.paceOf = paceOf;
  });
}
