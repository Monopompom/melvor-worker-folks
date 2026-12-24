// Supply lines in the game (joint order round 3): a Folk sends what it makes to another Folk whose recipe uses it. The
// rules are in supply-model.mjs. The link is set on the supplier's card ("Supplies"); what it makes goes into the
// receiver's stock as far as its room holds (room.mjs routes it from Bank.addItem, offline too), the rest to your bank.
// The receiver takes its inputs from that stock first, then your bank (room.mjs), and gains up to one tier's step of
// Produce Rate: the share of the inputs it used lately that its lines brought (what a line delivers is written down as
// credit, and spent as the receiver takes it). The share is this session's; the first action after a load sets it. A receiver stopped for want of inputs starts again once a delivery covers an
// action. Another mod's staff guard is asked at a pick ({ action: 'link', folk, receiverId }). Game-facing.

export function install(ctx, { getHiring, model, log }) {
  let hiring;
  /** Folk id → item ids it made since it took its skill (what it makes when the skill's selection can't say). */
  const madeBy = new Map();
  /** Folk id → { at, value } of its recipe's inputs, read at most every 250 ms (each read runs the recipe as the Folk). */
  const inputsCache = new Map();
  /** Receivers a delivery may have unblocked: looked at after the tick (never inside the supplier's action). */
  const toWake = new Set();
  /** Receivers a delivery found no space with: old goods they can't use make way after the tick. */
  const toClear = new Set();
  /** `supplierId|receiverId` → 'direct' | 'carried', another mod's answer, kept until a move, a load or refreshLinks. */
  const reach = new Map();
  /** Folk id → item id → how much of its stock a line brought. */
  const credit = new Map();
  /** Depot id → item id → how much of the depot's stock a carried line brought: its members draw on it. */
  const depotCredit = new Map();
  /** Whether a supplier of this Folk makes the item: goods a courier brings then count as the line's. */
  const lineMakes = (folk, itemId) => crew().suppliersOf(folk.id).some((s) => productsOf(s).includes(itemId));
  /** How much of a depot's stock of an item counts as this Folk's line; `have`, what lies there. */
  const lineAt = (folk, depotId, itemId, have) => {
    const n = Math.min(depotCredit.get(depotId)?.get(itemId) ?? 0, have);
    return n > 0 && lineMakes(folk, itemId) ? n : 0;
  };
  /** Folk id → the lines' share of what it used lately (the model's running share). */
  const share = new Map();
  /** True while a recipe is being read: its modifiers may ask for a rate, which must not read a recipe again. */
  let readingInputs = false;

  const unlocked = () => (hiring?.level ?? 0) >= model.UNLOCK_LEVEL;
  const room = () => hiring.room;
  const crew = () => hiring.crew;

  /** The recipe's inputs of a Folk now: { perAction: [{ id, qty }], intervalMs }. */
  const inputsOf = (folk) => {
    const now = Date.now();
    const kept = inputsCache.get(folk.id);
    if (kept !== undefined && now - kept.at < 250) return kept.value;
    if (readingInputs) return kept?.value ?? { perAction: [], intervalMs: 0 };
    readingInputs = true;
    let value;
    try {
      value = room()?.inputsOf?.(folk) ?? { perAction: [], intervalMs: 0 };
    } finally {
      readingInputs = false;
    }
    inputsCache.set(folk.id, { at: now, value });
    return value;
  };
  const inputIds = (folk) => (folk.job !== null ? [] : inputsOf(folk).perAction.map(({ id }) => id));

  /** How this line's goods travel: 'direct' with no hook (they reach the receiver at once), or the hook's answer. */
  const reachOf = (supplier, receiver) => {
    const hook = hiring?.linkReachHook;
    if (typeof hook !== 'function') return 'direct';
    const key = `${supplier.id}|${receiver.id}`;
    const kept = reach.get(key);
    if (kept !== undefined) return kept;
    let answer = 'direct';
    try {
      answer = model.normalizeReach(hook(supplier, receiver));
    } catch (err) {
      log('link reach hook failed', err);
    }
    reach.set(key, answer);
    return answer;
  };
  /** Whether the receiver's stock holds an action of what this supplier brings. */
  const stocked = (supplier, receiver) => model.holdsAction(inputsOf(receiver).perAction, productsOf(supplier), (id) => room()?.stockQty?.(receiver, id) ?? 0);

  /** What the Folk's skill makes with its selection now, plus what it made since it took the skill. */
  const productsOf = (folk) => {
    const ids = new Set(madeBy.get(folk?.id) ?? []);
    const skill = folk === undefined || folk.job !== null ? undefined : hiring.skillOf(folk);
    if (skill === undefined) return [...ids];
    const add = (item) => { if (typeof item?.id === 'string') ids.add(item.id); };
    // What it keeps in stock it makes in turn, whatever it is on now.
    const kept = hiring.keep?.of(folk) ?? null;
    if (kept?.on === true) {
      kept.lines.forEach((l) => {
        const action = hiring.skillActions?.find(skill, l.id);
        if (action !== undefined) hiring.skillActions.itemsOf(skill, action).forEach(add);
      });
    }
    try {
      if (typeof Woodcutting !== 'undefined' && skill instanceof Woodcutting) [...(skill.activeTrees ?? [])].forEach((t) => add(t.product));
      else if (typeof Fishing !== 'undefined' && skill instanceof Fishing) add(skill.activeFish?.product);
      else if (typeof Mining !== 'undefined' && skill instanceof Mining) add(skill.activeRock?.product);
      else if (typeof Cooking !== 'undefined' && skill instanceof Cooking) {
        const recipe = skill.activeCookingCategory !== undefined
          ? skill.activeRecipe
          : skill.categories?.allObjects?.map((c) => skill.selectedRecipes?.get(c)).find((r) => r !== undefined);
        add(recipe?.product);
        add(recipe?.perfectItem);
      } else if (typeof Firemaking !== 'undefined' && skill instanceof Firemaking) {
        (hiring.skillActions?.itemsOf(skill, skill.selectedRecipe) ?? []).forEach(add);
      } else if (typeof AltMagic !== 'undefined' && skill instanceof AltMagic) {
        add(skill.selectedSmithingRecipe?.product);
        if (typeof skill.selectedSpell?.produces === 'object') add(skill.selectedSpell.produces);
      } else {
        const recipe = skill.activeRecipe ?? skill.selectedRecipe;
        add(recipe?.product);
        (recipe?.potions ?? []).forEach(add);
      }
    } catch {
      // A skill with nothing selected has no product to read.
    }
    return [...ids];
  };

  /** Folks this supplier may feed now: [{ folk, items: [item] }] (the model's open receivers). */
  const openFor = (folk) => {
    const others = crew().all.filter((f) => f !== folk && f.job === null).map((f) => ({ id: f.id, inputs: inputIds(f) }));
    const productsById = (id) => {
      const f = crew().byId(id);
      return f === undefined ? [] : productsOf(f);
    };
    return model.receivers({ id: folk.id, products: productsOf(folk) }, others, crew().links, productsById)
      .map((r) => ({ folk: crew().byId(r.id), items: r.items.map((id) => game.items.getObjectByID(id)).filter((i) => i !== undefined) }))
      .filter((r) => r.folk !== undefined);
  };

  const names = (items) => items.map((i) => i.name).join(getLangString('MOD_WF_LIST_SEP'));

  /** Why this supplier can't feed this receiver now ('' = it can). */
  const refusal = (folk, receiverId) => {
    if (!unlocked()) return hiring.levels?.lockText(model.UNLOCK_LEVEL) ?? '';
    if (folk.job !== null) return getLangString('MOD_WF_SUPPLY_NO_JOB');
    const receiver = crew().byId(receiverId);
    if (receiver === undefined) return '';
    if (!openFor(folk).some((r) => r.folk === receiver)) return templateLangString('MOD_WF_SUPPLY_NOT_USED', { name: receiver.name });
    return hiring.refusal('staff', { action: 'link', folk, receiverId }) ?? '';
  };

  const api = {
    unlocked,
    productsOf,
    /**
     * Whether this Folk's inputs come from its stock, then your bank: it has a supplier, or stock left (a supply line's,
     * or its own queue's chain, which needs no supply lines).
     */
    fed(folk) {
      if (folk?.room === undefined) return false;
      if (Object.keys(folk.room.stock ?? {}).length > 0) return true;
      return unlocked() && crew().suppliersOf(folk.id).length > 0;
    },
    /** The lines' share of what the receiver used lately, 0 to 1; before its first action, of what its next one needs. */
    share(folk) {
      const known = share.get(folk?.id);
      if (known !== undefined || folk === undefined) return known ?? 0;
      const mine = credit.get(folk.id);
      const depotId = room()?.depotIdOf?.(folk) ?? null;
      if (mine === undefined && !depotCredit.has(depotId)) return 0;
      return model.coverage(inputsOf(folk).perAction.map(({ id, qty }) => {
        const have = room()?.stockQty?.(folk, id) ?? 0;
        return { qty, line: Math.min((mine?.get(id) ?? 0) + lineAt(folk, depotId, id, have), have) };
      })) ?? 0;
    },
    /** The receiver's Produce Rate bonus now. */
    bonus(folk) {
      if (folk === undefined || !unlocked() || crew().suppliersOf(folk.id).length === 0) return 0;
      return model.bonus(api.share(folk));
    },
    /**
     * Goods a line brought into the receiver's stock (a delivery here, or a courier's), told once they lie there. What
     * left the stock for the bank since is no longer the line's: the credit is at most what lay there before.
     */
    arrived(folk, itemId, qty) {
      if (folk === undefined || !(qty > 0)) return;
      const mine = credit.get(folk.id) ?? new Map();
      const before = Math.max(0, (room()?.stockQty?.(folk, itemId) ?? Infinity) - qty);
      mine.set(itemId, Math.min(mine.get(itemId) ?? 0, before) + qty);
      credit.set(folk.id, mine);
    },
    /** A courier's delivery: a line's goods when a supplier of this Folk makes them, else goods from anywhere. */
    carried(folk, itemId, qty) {
      if (unlocked() && lineMakes(folk, itemId)) api.arrived(folk, itemId, qty);
    },
    /** The same at a tent depot: `before`, what lay there. Goods for any member with a supplier that makes them. */
    carriedToDepot(depotId, members, itemId, qty, before) {
      if (!unlocked() || !(qty > 0) || !members.some((folk) => lineMakes(folk, itemId))) return;
      const mine = depotCredit.get(depotId) ?? new Map();
      mine.set(itemId, Math.min(mine.get(itemId) ?? 0, before) + qty);
      depotCredit.set(depotId, mine);
    },
    /**
     * What one action of a Folk used (room.mjs, as it pays): [{ id, qty, stock, left, depot }], `stock` what its stock
     * gave and `left` what is still there; `depot` { id, qty, left } the same for the depot it shares; `ms` the action's
     * time.
     */
    used(folk, items, ms) {
      const mine = credit.get(folk.id);
      if (mine === undefined && crew().suppliersOf(folk.id).length === 0) return;
      const parts = items.map(({ id, qty, stock, left, depot }) => {
        let shared = 0;
        if (depot !== undefined && depot.qty > 0) {
          const brought = lineAt(folk, depot.id, id, depot.qty + depot.left);
          shared = Math.min(brought, depot.qty);
          if (shared > 0) depotCredit.get(depot.id).set(id, Math.min(brought - shared, depot.left));
        }
        const have = mine?.get(id) ?? 0;
        const line = Math.min(have, stock);
        const rest = Math.min(have - line, left);
        if (rest > 0) mine.set(id, rest);
        else mine?.delete(id);
        return { qty, line: line + shared };
      });
      const next = model.blend(share.get(folk.id), model.coverage(parts), ms);
      if (next !== undefined) share.set(folk.id, next);
    },
    reachOf,
    /** Forgets the kept answers, for one Folk's lines or all, so the next look asks the hook again. */
    refreshLinks(folk) {
      if (folk === undefined) reach.clear();
      else [...reach.keys()].forEach((key) => { if (key.split('|').includes(folk.id)) reach.delete(key); });
      if (hiring !== undefined) hiring.renderQueue.folks = true;
    },
    /** What this supplier keeps in its room for a courier: its receiver's recipe items, on a carried line; else none. */
    carriedIds(folk) {
      if (folk?.supplies == null || !unlocked()) return [];
      const receiver = crew().byId(folk.supplies);
      if (receiver?.room === undefined || receiver.job !== null || reachOf(folk, receiver) !== 'carried') return [];
      return inputIds(receiver);
    },
    refusal,
    /** Sets who the Folk supplies (null: none). A refusal shows as a toast. True when it is set. */
    set(folk, receiverId) {
      if (folk.supplies === receiverId) return true;
      if (receiverId !== null) {
        const why = refusal(folk, receiverId);
        if (why !== '') {
          game.notifications.createErrorNotification('worker_folks:supply', why);
          return false;
        }
      }
      crew().setSupply(folk.id, receiverId);
      log(`${folk.name} supplies → ${receiverId}`);
      return true;
    },
    /**
     * A supplier's item on its way to the bank (room.mjs, inside the supplier's action): what goes into its receiver's
     * stock instead, as far as the receiver's room holds and its recipe uses the item. Returns the quantity taken.
     */
    route(acting, item, quantity) {
      const folk = acting?.folk;
      if (folk?.supplies == null || !unlocked() || !Number.isInteger(quantity) || quantity <= 0) return 0;
      const receiver = crew().byId(folk.supplies);
      if (receiver?.room === undefined || receiver.job !== null) return 0;
      const { perAction, intervalMs } = inputsOf(receiver);
      const per = model.unitMs(perAction, intervalMs, item.id);
      // Carried: it waits in the supplier's own room for a courier, as far as that holds; the rest goes on as usual.
      if (reachOf(folk, receiver) === 'carried') return per > 0 ? room().keepForLine(acting, item, quantity) : 0;
      const capMs = room().capMs(receiver);
      const free = model.freeFor({ freeMs: capMs - room().usedMs(receiver), capMs, heldMs: receiver.room.stock?.[item.id]?.ms ?? 0, inputs: perAction.length });
      const { toRoom } = model.split(quantity, free, per);
      if (toRoom < quantity && per > 0) toClear.add(receiver.id);
      if (toRoom === 0) return 0;
      room().putStock(receiver, item.id, toRoom, toRoom * per);
      api.arrived(receiver, item.id, toRoom);
      hiring.events.emit('folkSupplied', { folk, receiver, item, quantity: toRoom, offline: !game._isInOnlineLoop });
      toWake.add(receiver.id);
      return toRoom;
    },
    /** The supplier card's picker: undefined while locked or on a job. */
    view(folk) {
      if (!unlocked() || folk.job !== null) return undefined;
      // A Folk with no skill makes nothing: no row, unless a line is still set (so it can be ended).
      if (folk.skillId === null && folk.supplies === null) return undefined;
      const open = openFor(folk);
      const current = folk.supplies === null ? null : crew().byId(folk.supplies) ?? null;
      const options = [{ id: null, text: getLangString('MOD_WF_CARD_JOB_NONE'), why: '' }];
      open.forEach((r) => options.push({
        id: r.folk.id,
        text: templateLangString('MOD_WF_SUPPLY_OPTION', { name: r.folk.name, items: names(r.items) }),
        media: r.items[0]?.media,
        why: hiring.refusal('staff', { action: 'link', folk, receiverId: r.folk.id }) ?? '',
      }));
      // A receiver no longer open (its recipe changed) stays listed while it is the pick, so it can be seen and ended.
      if (current !== null && !open.some((r) => r.folk === current)) options.push({ id: current.id, text: current.name, why: '' });
      const made = productsOf(folk).map((id) => game.items.getObjectByID(id)).filter((i) => i !== undefined);
      return {
        label: getLangString('MOD_WF_CARD_SUPPLY'),
        pickLabel: getLangString('MOD_WF_CARD_SUPPLY_PICK'),
        current: current?.id ?? null,
        currentText: current?.name ?? getLangString('MOD_WF_CARD_JOB_NONE'),
        options,
        tip: [
          // The receiver's whole name first: on a narrow card the button cuts it.
          ...(current === null ? [] : [{ text: templateLangString('MOD_WF_CARD_SUPPLY_TO', { name: current.name }), cls: 'font-w600' }]),
          getLangString('MOD_WF_CARD_SUPPLY_TIP'),
          made.length > 0
            ? { text: templateLangString('MOD_WF_CARD_SUPPLY_MAKES', { items: names(made) }), cls: 'font-w600' }
            // No skill (a line left from before): give it one. A skill with no product (Thieving, or no recipe picked)
            // says so instead.
            : { text: getLangString(folk.skillId === null ? 'MOD_WF_CARD_SUPPLY_MAKES_NONE' : 'MOD_WF_CARD_SUPPLY_MAKES_NO_ITEM'), cls: 'font-w600' },
        ],
      };
    },
    /**
     * The receiver card's panel: "Supplied by", the rate step its lines earn now (green), and each supplier with the
     * items of its recipe it brings. undefined for none.
     */
    suppliedView(folk) {
      if (!unlocked()) return undefined;
      const suppliers = crew().suppliersOf(folk.id);
      if (suppliers.length === 0) return undefined;
      const inputs = new Set(inputIds(folk));
      const rows = suppliers.map((s) => ({
        name: s.name,
        items: productsOf(s).filter((id) => inputs.has(id)).map((id) => game.items.getObjectByID(id)).filter((i) => i !== undefined)
          .map((i) => ({ name: i.name, media: i.media })),
      }));
      const bonus = api.bonus(folk);
      const vars = { bonus: `${bonus}`, max: `${model.LINK_BONUS}`, percent: `${Math.round(api.share(folk) * 100)}` };
      const waiting = bonus === 0 && suppliers.some((s) => reachOf(s, folk) === 'carried' && !stocked(s, folk));
      return {
        head: getLangString('MOD_WF_SUPPLY_BY_HEAD'),
        rate: waiting ? getLangString('MOD_WF_SUPPLY_WAITING') : templateLangString('MOD_WF_SUPPLY_BY_RATE', vars),
        on: bonus > 0,
        rateTip: templateLangString(waiting ? 'MOD_WF_SUPPLY_WAITING_TIP' : 'MOD_WF_SUPPLY_BY_RATE_TIP', vars),
        rows,
      };
    },
  };

  // Receivers a delivery may have unblocked start again after the tick, as a Restock starts a Folk.
  ctx.patch(Game, 'tick').after(function () {
    if (hiring === undefined) return;
    if (toClear.size > 0) {
      const full = [...toClear];
      toClear.clear();
      full.forEach((id) => {
        const folk = crew().byId(id);
        if (folk !== undefined) room()?.clearOld?.(folk);
      });
    }
    if (toWake.size === 0) return;
    const ids = [...toWake];
    toWake.clear();
    ids.forEach((id) => {
      const folk = crew().byId(id);
      if (folk !== undefined) room()?.wake?.(folk);
    });
  });

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.supply = api;
    hiring.events.on('folkMade', ({ folk, item }) => {
      if (folk === undefined || item === undefined) return;
      const set = madeBy.get(folk.id) ?? new Set();
      if (!set.has(item.id)) {
        set.add(item.id);
        madeBy.set(folk.id, set);
      }
    });
    // A new skill makes other things.
    const forget = (folk) => { credit.delete(folk.id); share.delete(folk.id); };
    hiring.events.on('folkAssigned', ({ folk, previous, skillId }) => {
      madeBy.delete(folk.id);
      inputsCache.delete(folk.id);
      // The share was of the last skill's inputs.
      if (previous !== skillId) forget(folk);
    });
    // A fired Folk's lines go with it, and so do the kept answers about them.
    hiring.events.on('folkFired', ({ folk }) => { madeBy.delete(folk.id); inputsCache.delete(folk.id); forget(folk); api.refreshLinks(folk); });
    // On another item of its list: its inputs are others from now on.
    hiring.events.on('keepChanged', ({ folk }) => { inputsCache.delete(folk.id); });
    hiring.events.on('queueChanged', ({ folk }) => { inputsCache.delete(folk.id); });
    hiring.events.on('folkSupplyChanged', () => {
      // A Folk nobody supplies any more keeps no share from the lines it had.
      crew().all.forEach((f) => { if (share.has(f.id) && crew().suppliersOf(f.id).length === 0) forget(f); });
      hiring.renderQueue.folks = true;
    });
    hiring.events.on('folkMoved', ({ folk } = {}) => { if (folk !== undefined) api.refreshLinks(folk); });
  });

  ctx.onCharacterLoaded(() => {
    reach.clear();
    credit.clear();
    depotCredit.clear();
    share.clear();
    // Which part of a saved stock its lines brought isn't saved: what a supplier makes counts as theirs.
    if (!unlocked()) return;
    crew().all.forEach((folk) => {
      const ids = new Set(crew().suppliersOf(folk.id).flatMap((s) => productsOf(s)));
      Object.keys(folk.room?.stock ?? {}).filter((id) => ids.has(id)).forEach((id) => api.arrived(folk, id, room()?.stockQty?.(folk, id) ?? 0));
    });
  });

  // The same for a tent depot's stock, once the other mod has said which depot each Folk shares.
  ctx.onInterfaceReady?.(() => {
    if (!unlocked()) return;
    crew().all.forEach((folk) => {
      const depotId = room()?.depotIdOf?.(folk) ?? null;
      const stock = depotId === null ? undefined : hiring.depots?.roomFor(depotId)?.room?.stock;
      Object.entries(stock ?? {}).forEach(([id, { qty }]) => {
        if (lineMakes(folk, id)) depotCredit.set(depotId, (depotCredit.get(depotId) ?? new Map()).set(id, qty));
      });
    });
  });

  return api;
}
