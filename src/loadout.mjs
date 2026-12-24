// Folk loadouts: slot grid, bank picker, item moves, modifier sources for the
// acting-Folk table. Game-facing.

const CAPE = 'melvorD:Cape';
const SUMMON1 = 'melvorD:Summon1';
const SUMMON2 = 'melvorD:Summon2';
const SUMMON_SLOTS = new Set([SUMMON1, SUMMON2]);
const CONSUMABLE = 'melvorD:Consumable';
const SOURCE = 'Skill.worker_folks:Hiring';
/** Capes that carry every skillcape's effect; AoD skillcapes are inherited like the player does. */
const MAX_CAPES = new Set(['melvorF:Max_Skillcape', 'melvorTotH:Superior_Max_Skillcape', 'melvorF:Cape_of_Completion', 'melvorTotH:Superior_Cape_Of_Completion']);
const AOD_INHERIT = {
  'melvorAoD:Archaeology': ['melvorAoD:Archaeology_Skillcape', 'melvorAoD:Superior_Archaeology_Skillcape'],
  'melvorAoD:Cartography': ['melvorAoD:Cartography_Skillcape', 'melvorAoD:Superior_Cartography_Skillcape'],
};

export function install(ctx, { swalClass, getHiring, rules, consumptionRules, numbers, popupDidRender, titleName, tips, log }) {
  let hiring;
  const expansions = () => ({
    hasAoD: game.registeredNamespaces.hasNamespace('melvorAoD'),
    hasItA: game.registeredNamespaces.hasNamespace('melvorItA'),
  });
  const slotObj = (id) => game.equipmentSlots.getObjectByID(id);
  const itemObj = (id) => game.items.getObjectByID(id);
  const isEquipment = (item) => typeof EquipmentItem !== 'undefined' && item instanceof EquipmentItem;
  const fits = (item, slotId) => isEquipment(item) && item.fitsInSlot(slotId);

  const api = {
    /** EquipmentSlot objects the Folk's tier opens (registered ones only). */
    slotsFor(folk) {
      return rules.slotsForTier(folk.tier, expansions()).map(slotObj).filter((s) => s !== undefined);
    },
    entry(folk, slotId) {
      const e = folk.loadout[slotId];
      if (e === undefined) return undefined;
      const item = itemObj(e.id);
      return item === undefined ? undefined : { item, qty: e.qty };
    },
    items(folk) {
      return Object.keys(folk.loadout).map((slotId) => api.entry(folk, slotId)).filter((e) => e !== undefined);
    },
    /** Any non-combat modifier, plain or conditional (charge gloves only have conditional ones). */
    hasNonCombat(item) {
      const nonCombat = (mvs) => (mvs ?? []).some((mv) => !mv.modifier.isCombat);
      return nonCombat(item.modifiers) || (item.conditionalModifiers ?? []).some((cm) => nonCombat(cm.modifiers));
    },
    isSkilling(item, slotId) {
      return rules.isSkillingItem({
        hasNonCombatModifier: api.hasNonCombat(item),
        providesRunes: (item.providedRunes?.length ?? 0) > 0,
        hasSynergy: game.itemSynergies.has(item),
        isSummon: SUMMON_SLOTS.has(slotId),
        isConsumable: slotId === CONSUMABLE,
      });
    },
    /**
     * Skill ids (null = every skill) of every non-combat modifier the item can bring. A modifier the game leaves
     * unscoped but that only one skill reads (a Fishing Net's extra fish) counts for that skill alone.
     */
    skillScopes(item) {
      const scopes = [];
      const take = (mvs) => (mvs ?? []).forEach((mv) => {
        if (mv.modifier.isCombat) return;
        const skills = rules.modifierSkills(mv.modifier.id, mv.skill?.id);
        if (skills === null) scopes.push(null);
        else scopes.push(...skills);
      });
      take(item.modifiers);
      (item.conditionalModifiers ?? []).forEach((cm) => take(cm.modifiers));
      (game.itemSynergies.get(item) ?? []).forEach((synergy) => take(synergy.playerModifiers));
      const partners = game.summoning.synergiesByItem.get(item);
      if (partners !== undefined) partners.forEach((synergy) => take(synergy.modifiers));
      return scopes;
    },
    /** Does the item help this skill (narrowed picker)? */
    helpsSkill(item, skill) {
      const recipe = game.summoning.actions.allObjects.find((a) => a.product === item);
      return rules.helpsSkill({
        scopes: api.skillScopes(item),
        familiarSkillIds: recipe === undefined ? [] : recipe.skills.map((s) => s.id),
        providesRunes: (item.providedRunes?.length ?? 0) > 0,
        skillId: skill.id,
      });
    },
    /**
     * Bank items that fit the slot. Default: items that help the Folk's skill, or any
     * skilling item when the Folk has no skill yet. showAll: everything that fits.
     */
    candidates(folk, slotId, { showAll = false } = {}) {
      const skill = hiring.skillOf(folk);
      return game.bank.filterItems((bankItem) => {
        const item = bankItem.item;
        if (!fits(item, slotId) || !rules.isFolkGear(item.id)) return false;
        // A bag or an heirloom helps every Folk, whatever the skill.
        if (showAll || rules.isFolkOwnItem(item.id)) return true;
        return skill === undefined ? api.isSkilling(item, slotId) : api.helpsSkill(item, skill);
      });
    },
    /** Moves `qty` of the item from the bank into the Folk's slot; a previous item goes back. */
    equip(folk, slotId, item, requested = 1) {
      const slot = slotObj(slotId);
      // The picker may have stayed open while its Folk died or was let go: the item would be gone with it.
      if (hiring.crew.byId(folk.id) !== folk) return false;
      if (slot === undefined || !fits(item, slotId) || !rules.isFolkGear(item.id)) return false;
      if (!api.slotsFor(folk).includes(slot)) return false;
      if (!game.checkRequirements(item.equipRequirements, true)) return false;
      // The game's own rule for you: one item is worn once, so no familiar in both Summon slots.
      if (api.entry(folk, slotId)?.item !== item && Object.keys(folk.loadout).some((id) => id !== slotId && api.entry(folk, id)?.item === item)) {
        game.notifications.createErrorNotification('worker_folks:worn', templateLangString('TOASTS_ITEM_ALREADY_EQUIPPED', { itemName: item.name }));
        return false;
      }
      // Nor what the game never lets you wear together, unless one takes the other's slot.
      const clash = (item.cantEquipWith ?? []).find((other) => Object.keys(folk.loadout).some((id) => id !== slotId && api.entry(folk, id)?.item === other));
      if (clash !== undefined) {
        game.notifications.createErrorNotification('worker_folks:worn', templateLangString('TOASTS_CANNOT_EQUIP_WITH', { itemName: item.name, conflictingItemName: clash.name }));
        return false;
      }
      const qty = rules.equipQuantity(requested, { allowQuantity: slot.allowQuantity, available: game.bank.getQty(item) });
      if (qty === 0) return false;
      // A two-handed weapon and a shield never sit together: the other one goes back to the bank first, as for the player.
      const worn = Object.keys(folk.loadout)
        .map((id) => ({ slot: id, occupies: (api.entry(folk, id)?.item.occupiesSlots ?? []).map((s) => s.id) }));
      const toFree = rules.slotsToFree(slotId, (item.occupiesSlots ?? []).map((s) => s.id), worn);
      for (const id of toFree) if (!api.unequip(folk, id)) return false;
      const previous = api.entry(folk, slotId);
      if (previous !== undefined && previous.item === item && slot.allowQuantity) {
        game.bank.removeItemQuantity(item, qty, false); // false: leaving the bank must keep the item's charges
        folk.loadout[slotId] = { id: item.id, qty: previous.qty + qty };
      } else {
        if (previous !== undefined && !api.unequip(folk, slotId)) return false;
        game.bank.removeItemQuantity(item, qty, false); // false: leaving the bank must keep the item's charges
        folk.loadout[slotId] = { id: item.id, qty };
      }
      log(`${folk.name} equips ${qty}× ${item.id} in ${slotId}`);
      api.changed(folk);
      return true;
    },
    /** Returns the slot's item to the bank. Fails (and keeps the item) when the bank is full. */
    unequip(folk, slotId, { force = false } = {}) {
      const e = api.entry(folk, slotId);
      if (e === undefined) {
        delete folk.loadout[slotId];
        return true;
      }
      if (!game.bank.addItem(e.item, e.qty, false, true, force, true, SOURCE)) {
        game.notifications.createErrorNotification('worker_folks:bankfull', getLangString('MOD_WF_LOADOUT_BANK_FULL'));
        return false;
      }
      delete folk.loadout[slotId];
      api.changed(folk);
      return true;
    },
    /** Loadout edits: tables rebuild on crewChanged, consumption handlers on loadoutChanged. */
    changed(folk) {
      hiring.crew.touch();
      hiring.events.emit('loadoutChanged', { folk });
    },
    /**
     * Leaving the crew (fired, died): each item goes back while the bank has room for it (its kind there, or a free
     * slot); the rest is lost with the Folk (the user, 29 Oct 2026). Returns what was lost, [{ id, qty }].
     */
    returnAll(folk) {
      const lost = [];
      Object.keys(folk.loadout).forEach((slotId) => {
        const e = api.entry(folk, slotId);
        const fits = e !== undefined && (game.bank.items.has(e.item) || game.bank.occupiedSlots < game.bank.maximumSlots);
        if (e !== undefined && !(fits && game.bank.addItem(e.item, e.qty, false, true, false, true, SOURCE))) lost.push({ id: e.item.id, qty: e.qty });
        delete folk.loadout[slotId];
      });
      api.changed(folk);
      return lost;
    },
    /** After load: items from removed mods are dropped; slots the tier cannot use and Hiring gear are returned. */
    reconcile() {
      hiring.crew.all.forEach((folk) => {
        const r = rules.reconcileLoadout(folk.loadout, {
          allowedSlots: rules.slotsForTier(folk.tier, expansions()),
          itemExists: (id) => itemObj(id) !== undefined,
        });
        if (r.returned.length === 0 && r.dropped.length === 0) return;
        folk.loadout = r.kept;
        r.returned.forEach(({ id, qty }) => game.bank.addItem(itemObj(id), qty, false, true, true, false, SOURCE));
        r.dropped.forEach(({ id, qty }) => console.warn(`[Worker Folks] ${folk.name}: item ${id} ×${qty} no longer exists and was dropped`));
        log(`${folk.name}: loadout reconciled (${r.returned.length} returned, ${r.dropped.length} dropped)`);
        hiring.events.emit('loadoutChanged', { folk });
      });
    },
    /** Modifier sources for the Folk's table: items, item synergies, inherited capes, summoning synergy. */
    modifierSources(folk, skill) {
      const sources = [];
      // Once each: a familiar put in both Summon slots before that was refused counts as one.
      const items = [...new Set(api.items(folk).map((e) => e.item))];
      items.forEach((item) => {
        if (item.modifiers !== undefined && item.modifiers.length > 0) sources.push({ source: item, modifiers: item.modifiers });
        (item.conditionalModifiers ?? []).forEach((cm) => {
          if (!api.conditionHolds(cm)) return;
          if (cm.modifiers !== undefined && cm.modifiers.length > 0) sources.push({ source: item, modifiers: cm.modifiers });
        });
      });
      const ids = new Set(items.map((i) => i.id));
      const seen = new Set();
      items.forEach((item) => {
        (game.itemSynergies.get(item) ?? []).forEach((synergy) => {
          if (seen.has(synergy)) return;
          seen.add(synergy);
          const complete = synergy.items.every((i) => (typeof i === 'string' ? ids.has(i) : ids.has(i.id)));
          if (complete && synergy.playerModifiers !== undefined) sources.push({ source: synergy, modifiers: synergy.playerModifiers });
        });
      });
      const cape = api.entry(folk, CAPE)?.item;
      if (cape !== undefined && MAX_CAPES.has(cape.id) && skill !== undefined) {
        const pair = AOD_INHERIT[skill.id];
        if (pair !== undefined) {
          const inherit = itemObj(skill.level < 120 ? pair[0] : pair[1]);
          if (inherit !== undefined && isEquipment(inherit) && game.checkRequirements(inherit.equipRequirements) && inherit.modifiers !== undefined) {
            sources.push({ source: cape, modifiers: inherit.modifiers });
          }
        }
      }
      const s1 = api.entry(folk, SUMMON1)?.item;
      const s2 = api.entry(folk, SUMMON2)?.item;
      if (s1 !== undefined && s2 !== undefined) {
        const synergy = game.summoning.getUnlockedSynergy(s1, s2);
        if (synergy !== undefined && synergy.modifiers.length > 0) sources.push({ source: synergy, modifiers: synergy.modifiers });
      }
      return sources;
    },
    /**
     * Charge gloves and bank-item conditions read pools the Folk shares with the player
     * (game.itemCharges, the bank); the combat manager exposes both to the condition.
     */
    conditionHolds(cm) {
      const type = cm.condition?.type;
      if (!consumptionRules.folkEvaluatesCondition(type)) return false;
      try {
        return cm.condition.checkIfMet(game.combat) === true;
      } catch (err) {
        console.warn('[Worker Folks] conditional modifier check failed', err);
        return false;
      }
    },
    /** Printed non-combat modifiers of the whole loadout that touch the Folk's skill (or every skill). */
    summaryLines(folk, skill) {
      const lines = [];
      api.modifierSources(folk, skill).forEach(({ modifiers }) => {
        modifiers.forEach((mv) => {
          if (mv.modifier.isCombat) return;
          // A line for another skill does nothing for this Folk: scoped ones and the skill-bound unscoped ones alike.
          if (!rules.modifierTouches(rules.modifierSkills(mv.modifier.id, mv.skill?.id), skill?.id)) return;
          const { text, isNegative } = mv.print();
          lines.push({ text, isNegative });
        });
      });
      return [...lines, ...(hiring.heirlooms?.lines(folk) ?? [])];
    },
    /** Filled / open slots, worn items and the ones that ran out (card button, Worker popup). */
    summary(folk) {
      return rules.gearSummary(api.slotTiles(folk));
    },
    /** The worn item that also takes this slot (a two-handed weapon for the Shield slot), or undefined. */
    occupant(folk, slotId) {
      for (const id of Object.keys(folk.loadout)) {
        if (id === slotId) continue;
        const item = api.entry(folk, id)?.item;
        if (item !== undefined && (item.occupiesSlots ?? []).some((s) => s.id === slotId)) return item;
      }
      return undefined;
    },
    /** Slot tiles for the gear modal: { id, name, media, qty, charges, empty, occupied }. */
    slotTiles(folk) {
      return api.slotsFor(folk).map((slot) => {
        const e = api.entry(folk, slot.id);
        const by = e === undefined ? api.occupant(folk, slot.id) : undefined;
        return {
          id: slot.id,
          name: e === undefined ? slot.emptyName : e.item.name,
          media: e === undefined ? slot.emptyMedia : e.item.media,
          qty: e !== undefined && slot.allowQuantity ? e.qty : 0,
          charges: e === undefined ? undefined : hiring.consumption?.chargesOf(e.item),
          empty: e === undefined,
          occupied: by !== undefined,
          occupiedBy: by,
        };
      });
    },
    /**
     * The gear modal: the Folk's slot grid with the bonus summary; clicking a slot swaps
     * the modal body for the bank picker of that slot (Back returns). One modal, sized
     * to its content.
     */
    openLoadout(folk, initialSlotId) {
      const root = document.createElement('div');
      root.className = 'text-left wf-gear'; // body size, as every popup (scan B-19, build .112)
      const skill = hiring.skillOf(folk);
      // Tooltips of buttons this modal replaces: a shown tooltip never gets its mouseleave once its button is gone,
      // so it stayed on screen after a view change (user report, build .51). Destroyed before every redraw and on close.
      // Every tooltip through src/tips.mjs (build .91): centred, an item's icon before its name; on a phone a tap
      // selects or opens, holding shows the tooltip.
      const tipped = [];
      const tip = (el, content, opts) => { tips?.set(el, content, opts); tipped.push(el); };
      // The game's full item tooltip (a player's idea: a name alone says nothing about a bag or an Heirloom), built when
      // it is shown: a picker can list hundreds of items. `extra()` gives the lines under it, read at that moment.
      const itemTip = (el, item, extra) => tip(el, [{ item }], {
        onShow: (inst) => { inst.setContent(tips.box([{ gameItem: item }, ...extra()])); },
      });
      const clearTips = () => { tipped.splice(0).forEach((el) => tips?.clear(el)); };

      // The views redraw inside the open popup, so the skill-name pass (didRender) runs again after each one.
      const names = () => { try { if (Swal.isVisible()) popupDidRender?.(Swal.getPopup()); } catch {} };
      // The title names the slot while picking (build .64, user layout): "Jel's gear – [icon] Feet".
      const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      // The Folk's name is marked so the title pass keeps it whole with its "'s" when it fits.
      const baseTitle = esc(templateLangString('MOD_WF_GEAR_TITLE', { name: '\u0000' })).replace('\u0000', titleName ? titleName(folk.name) : esc(folk.name));
      let title = baseTitle;
      const setTitle = (html) => {
        title = html;
        try { const el = Swal.isVisible() ? Swal.getTitle() : null; if (el !== null && el.innerHTML !== html) el.innerHTML = html; } catch {}
      };
      const showGrid = () => {
        setTitle(baseTitle);
        clearTips();
        root.replaceChildren();
        const head = document.createElement('small');
        head.className = 'wf-subtle d-block text-center wf-gear-head';
        // Who and what on the first line, the hint on its own line under it (the user, 29 Oct 2026).
        head.textContent = `${hiring.roleName(folk.tier)}${getLangString('MOD_WF_DOT_SEP')}${skill === undefined ? getLangString('MOD_WF_UNASSIGNED') : hiring.skillName(skill)}`;
        const hint = document.createElement('span');
        hint.className = 'd-block';
        hint.textContent = getLangString('MOD_WF_GEAR_HINT');
        head.append(hint);
        root.append(head);
        // Laid out like the character's equipment (build .65, user request): every slot at the game's own grid
        // position; slots this tier hasn't opened yet greyed out in place, a tap saying which tier opens them.
        const grid = document.createElement('div');
        grid.className = 'wf-slot-grid';
        const lockedLine = document.createElement('div');
        lockedLine.className = 'wf-slot-locked-line text-warning d-none'; // amber like the picker's locked line (build .136)
        const layout = rules.slotLayout(folk.tier, expansions())
          .map((l) => ({ ...l, slot: slotObj(l.id) }))
          .filter((l) => l.slot !== undefined);
        const pos = (l) => l.slot.gridPosition ?? { col: 0, row: 0 };
        const minCol = Math.min(...layout.map((l) => pos(l).col));
        const rows = [...new Set(layout.map((l) => pos(l).row))].sort((x, y) => x - y);
        const tiles = new Map(api.slotTiles(folk).map((t) => [t.id, t]));
        for (const l of layout) {
          const b = document.createElement('button');
          b.type = 'button';
          b.style.gridColumn = `${pos(l).col - minCol + 1}`;
          b.style.gridRow = `${rows.indexOf(pos(l).row) + 1}`;
          const img = document.createElement('img');
          img.alt = '';
          b.append(img);
          if (!l.open) {
            const reason = templateLangString('MOD_WF_GEAR_LOCKED', { slot: l.slot.emptyName, role: hiring.roleName(l.opensAt) });
            b.className = 'btn btn-sm wf-slot wf-slot-locked';
            b.setAttribute('aria-disabled', 'true');
            b.setAttribute('aria-label', reason);
            img.src = l.slot.emptyMedia;
            tip(b, reason);
            b.onclick = () => { lockedLine.textContent = reason; lockedLine.classList.remove('d-none'); };
            grid.append(b);
            continue;
          }
          const slot = tiles.get(l.id);
          if (slot.occupied) {
            // The Shield slot under a two-handed weapon: the weapon drawn faded, as on the player's own equipment.
            // Pressing it still opens the Shield picker; equipping a shield sends the weapon back to the bank.
            b.className = 'btn btn-sm wf-slot btn-outline-info wf-slot-occupied';
            img.src = slot.occupiedBy.media;
            b.setAttribute('aria-label', slot.occupiedBy.name);
            itemTip(b, slot.occupiedBy, () => []);
            b.onclick = () => showPicker(slot.id);
            grid.append(b);
            continue;
          }
          b.className = `btn btn-sm wf-slot${slot.empty ? ' btn-outline-info' : ' btn-info'}`;
          img.src = slot.media;
          b.setAttribute('aria-label', slot.empty ? templateLangString('MOD_WF_SLOT_EMPTY', { slot: slot.name }) : slot.qty > 0 ? templateLangString('MOD_WF_NAME_QTY', { name: slot.name, qty: numberWithCommas(slot.qty) }) : slot.name); // "Consumable: empty" (C-34)
          if (slot.charges !== undefined) {
            const q = document.createElement('span');
            q.className = `wf-slot-qty${slot.charges === 0 ? ' text-danger' : ''}`;
            // One short line on the tile (12.3K, 2.5M); the exact count is in its tooltip.
            q.textContent = numbers.shortNumber(slot.charges);
            b.append(q);
          } else if (slot.qty > 0) {
            const q = document.createElement('small');
            q.className = 'wf-slot-qty';
            q.textContent = numbers.shortNumber(slot.qty);
            b.append(q);
          }
          const e = api.entry(folk, slot.id);
          if (e === undefined) tip(b, [slot.name]);
          else {
            itemTip(b, e.item, () => {
              if (slot.charges !== undefined) return [{ text: templateLangString('MOD_WF_GEAR_CHARGES', { count: numberWithCommas(slot.charges) }), cls: 'font-w600' }];
              return slot.qty > 0 ? [{ text: templateLangString('MOD_WF_GEAR_HELD', { count: numberWithCommas(slot.qty) }), cls: 'font-w600' }] : [];
            });
          }
          b.onclick = () => showPicker(slot.id);
          grid.append(b);
        }
        root.append(grid, lockedLine);
        // A worn item that ran out of charges does nothing: say so in the window, not only on the card's tooltip.
        const out = api.summary(folk).out;
        if (out.length > 0) {
          const warn = document.createElement('div');
          warn.className = 'text-warning font-w600 text-center mt-2';
          warn.textContent = templateLangString('MOD_WF_GEAR_OUT', { items: out.map((t) => t.name).join(getLangString('MOD_WF_LIST_SEP')) });
          root.append(warn);
        }
        // The bonuses fold behind a toggle at the bottom (build .65, user request), closed by default; the choice
        // is a per-browser convenience.
        const STATS_KEY = 'wf-gear-stats-open';
        let statsOpen = false;
        try { statsOpen = localStorage.getItem(STATS_KEY) === '1'; } catch {}
        const lines = api.summaryLines(folk, skill);
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'btn btn-sm wf-stats-toggle';
        const summary = document.createElement('div');
        summary.className = 'wf-gear-summary';
        summary.id = `wf-gear-stats-${String(folk.id).replace(/[^A-Za-z0-9_-]/g, '_')}`;
        toggle.setAttribute('aria-controls', summary.id);
        const drawToggle = () => {
          // The caret hidden from screen readers; aria-expanded says it (scan C-33).
          const glyph = document.createElement('span');
          glyph.setAttribute('aria-hidden', 'true');
          glyph.textContent = statsOpen ? '▾ ' : '▸ ';
          toggle.replaceChildren(glyph, document.createTextNode(templateLangString('MOD_WF_GEAR_STATS', { count: `${lines.length}` })));
          toggle.setAttribute('aria-expanded', statsOpen ? 'true' : 'false');
          summary.classList.toggle('d-none', !statsOpen);
        };
        toggle.onclick = () => {
          statsOpen = !statsOpen;
          try { localStorage.setItem(STATS_KEY, statsOpen ? '1' : '0'); } catch {}
          drawToggle();
        };
        if (lines.length === 0) {
          const s = document.createElement('div');
          s.className = 'wf-subtle';
          s.textContent = getLangString('MOD_WF_LOADOUT_EMPTY');
          summary.append(s);
        }
        for (const line of lines) {
          const s = document.createElement('div');
          s.className = line.isNegative ? 'text-danger' : 'text-success';
          s.textContent = line.text;
          summary.append(s);
        }
        drawToggle();
        root.append(toggle, summary);
        names();
      };

      const showPicker = (slotId, { all = false } = {}) => {
        const slot = slotObj(slotId);
        if (slot === undefined) return;
        clearTips();
        root.replaceChildren();
        const current = api.entry(folk, slotId);
        // Order (build .55, .62, .64): the popup title names the slot → current item, centred → "Showing …" line → quantity
        // with its All preset → item grid on a grey band (when empty, the reason in its middle) → picked item → one
        // row: Back, green Equip, Show all with its "?" (build .71) → the explanation under it.
        // A tap only selects; Equip commits, so a stray tap on a phone moves nothing out of the bank.
        setTitle(`${baseTitle} – <span class="wf-title-slot"><img src="${slot.emptyMedia}" alt="">${esc(slot.emptyName)}</span>`);
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'btn btn-outline-info wf-picker-back';
        back.textContent = `← ${getLangString('MOD_WF_BUTTON_BACK')}`;
        back.onclick = showGrid;
        const showAll = document.createElement('input');
        showAll.type = 'checkbox';
        showAll.className = 'custom-control-input';
        showAll.id = `wf-show-all-${slotId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
        showAll.checked = all;
        const hint = document.createElement('small');
        hint.className = 'wf-block text-center mb-2'; // not d-block: it outranks the d-none that hides this line (build .63)
        if (current !== undefined) {
          const cur = document.createElement('div');
          cur.className = 'mb-2 d-flex align-items-center justify-content-center wf-picker-cur';
          // The name in its own span: as a bare flex text run it lost its spaces around a skill-name chip, and an
          // item name is not a skill mention ("Meteorite Woodcutting Amulet", build .67).
          cur.innerHTML = `<img class="skill-icon-xs mr-1" src="${current.item.media}" alt=""><span data-no-skill-names>${esc(slot.allowQuantity ? templateLangString('MOD_WF_NAME_QTY', { name: current.item.name, qty: numberWithCommas(current.qty) }) : current.item.name)}</span>`;
          const un = document.createElement('button');
          un.type = 'button';
          un.className = 'btn btn-sm btn-outline-danger ml-2';
          un.textContent = getLangString('MOD_WF_BUTTON_UNEQUIP');
          // Stay on this slot's picker after Unequip, Show all as it was, so the next item can go straight in (build .69).
          un.onclick = () => { if (api.unequip(folk, slotId)) showPicker(slotId, { all: showAll.checked }); };
          cur.append(un);
          root.append(cur);
        }
        root.append(hint);

        let picked;
        let qtyInput;
        let allQty;
        // Starts on the whole stack, as the game's own bank slider does (a player's idea: nobody refills tablets one at a
        // time). A typed number stays through other picks; All, or an emptied field, goes back to the whole stack.
        let qtyAll = true;
        const stack = () => (picked === undefined ? 0 : game.bank.getQty(picked));
        const badQty = () => qtyInput !== undefined && !qtyAll && rules.equipAmount(qtyInput.value).kind === 'bad';
        const markAll = () => {
          allQty.classList.toggle('btn-info', qtyAll);
          allQty.classList.toggle('btn-outline-info', !qtyAll);
          allQty.setAttribute('aria-pressed', `${qtyAll}`);
        };
        const showQty = () => {
          if (qtyInput === undefined) return;
          markAll();
          if (qtyAll) qtyInput.value = picked === undefined ? '' : `${stack()}`;
        };
        if (slot.allowQuantity) {
          const row = document.createElement('div');
          row.className = 'd-flex align-items-center justify-content-center flex-wrap wf-picker-qty-row mb-2';
          const qtyLabel = document.createElement('span');
          qtyLabel.className = 'font-w600';
          qtyLabel.textContent = getLangString('MOD_WF_PICKER_QTY');
          qtyInput = document.createElement('input');
          // Text, not a number field: that one reports "" for what it can't read, which would mean the whole stack.
          qtyInput.type = 'text';
          qtyInput.inputMode = 'numeric';
          qtyInput.value = '';
          qtyInput.placeholder = getLangString('MOD_WF_RESERVE_QUICK_ALL');
          qtyInput.className = 'form-control wf-picker-qty';
          qtyInput.setAttribute('aria-label', getLangString('MOD_WF_PICKER_QTY'));
          allQty = document.createElement('button');
          allQty.type = 'button';
          allQty.className = 'btn btn-sm btn-info';
          allQty.textContent = getLangString('MOD_WF_RESERVE_QUICK_ALL');
          allQty.disabled = true;
          allQty.onclick = () => { qtyAll = true; showQty(); refreshPicked(); };
          qtyInput.addEventListener('input', () => { qtyAll = rules.equipAmount(qtyInput.value).kind === 'all'; markAll(); refreshPicked(); });
          row.append(qtyLabel, qtyInput, allQty);
          root.append(row);
        }

        const grid = document.createElement('div');
        grid.className = 'wf-picker-grid mb-2';
        const pickedLine = document.createElement('div');
        pickedLine.className = 'wf-picked text-center mb-2';
        const equip = document.createElement('button');
        equip.type = 'button';
        equip.className = 'btn btn-success wf-picker-equip';
        equip.textContent = getLangString('MOD_WF_BUTTON_EQUIP');
        equip.onclick = () => {
          if (picked === undefined || badQty()) return;
          if (api.equip(folk, slotId, picked, qtyInput === undefined ? 1 : qtyAll ? stack() : rules.equipAmount(qtyInput.value).qty)) showGrid();
        };
        const select = (item, button) => {
          picked = item;
          grid.querySelectorAll('.wf-picker-item').forEach((b) => {
            const on = b === button;
            b.classList.toggle('btn-info', on);
            b.classList.toggle('btn-outline-info', !on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
          showQty();
          refreshPicked();
        };
        // Your levels gate what a Folk may wear: such items stay listed (greyed, last) and say what they need,
        // instead of Equip ending in the game's level toast (regression pass, build .83).
        const needs = (item) => {
          if (game.checkRequirements(item.equipRequirements, false)) return null;
          const levels = (item.equipRequirements ?? [])
            .filter((r) => r.type === 'SkillLevel' && r.skill !== undefined && r.skill.level < r.level)
            .map((r) => `${r.skill.name} ${r.level}`); // the game's skill name: an equip level is the player's Magic, not "Alt. Magic" (B-16)
          return levels.length > 0 ? levels.join(getLangString('MOD_WF_LIST_SEP')) : getLangString('MOD_WF_PICKER_LOCKED_OTHER');
        };
        const refreshPicked = () => {
          const missing = picked === undefined ? null : needs(picked);
          const bad = picked !== undefined && missing === null && badQty();
          equip.disabled = picked === undefined || missing !== null || bad;
          if (allQty !== undefined) allQty.disabled = picked === undefined || missing !== null;
          pickedLine.classList.toggle('font-w600', picked !== undefined);
          pickedLine.classList.toggle('text-warning', missing !== null || bad);
          pickedLine.textContent = picked === undefined ? getLangString('MOD_WF_PICKER_PICK')
            : missing !== null ? templateLangString('MOD_WF_PICKER_LOCKED', { item: picked.name, needs: missing })
              : bad ? getLangString('MOD_WF_PICKER_QTY_BAD')
              : templateLangString(qtyInput !== undefined && qtyAll ? 'MOD_WF_PICKER_PICKED_ALL' : 'MOD_WF_PICKER_PICKED', { item: picked.name, count: numberWithCommas(game.bank.getQty(picked)) });
        };
        const fill = () => {
          clearTips();
          grid.replaceChildren();
          picked = undefined;
          showQty();
          refreshPicked();
          const narrowed = !showAll.checked && skill !== undefined;
          const all = api.candidates(folk, slotId, { showAll: showAll.checked });
          const items = [...all.filter((it) => needs(it) === null), ...all.filter((it) => needs(it) !== null)];
          pickedLine.classList.toggle('d-none', items.length === 0);
          equip.classList.toggle('d-none', items.length === 0);
          hint.classList.toggle('d-none', items.length === 0);
          grid.classList.toggle('wf-picker-grid-empty', items.length === 0);
          if (items.length === 0) {
            // The reason fills the empty grid, centred both ways (build .62, user layout).
            const none = document.createElement('div');
            none.className = 'wf-picker-none';
            none.textContent = narrowed ? templateLangString('MOD_WF_PICKER_NONE_FOR_SKILL', { skill: hiring.skillName(skill) }) : getLangString('MOD_WF_PICKER_NONE');
            grid.append(none);
            return;
          }
          hint.textContent = narrowed ? templateLangString('MOD_WF_PICKER_FOR_SKILL', { skill: hiring.skillName(skill) }) : getLangString('MOD_WF_PICKER_ALL');
          items.forEach((item) => {
            const count = numberWithCommas(game.bank.getQty(item));
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `btn btn-sm btn-outline-info wf-picker-item${needs(item) !== null ? ' wf-picker-locked' : ''}`;
            b.innerHTML = `<img src="${item.media}" alt=""><small>${numbers.shortNumber(game.bank.getQty(item))}</small>`;
            b.setAttribute('aria-label', templateLangString('MOD_WF_NAME_QTY', { name: item.name, qty: count }));
            b.setAttribute('aria-pressed', 'false');
            // A greyed item says why in its tooltip, as a locked slot does (scan B-17, build .112).
            const missing = needs(item);
            itemTip(b, item, () => [
              { text: templateLangString('MOD_WF_PICKER_IN_BANK', { count: numberWithCommas(game.bank.getQty(item)) }), cls: 'font-w600' },
              ...(missing === null ? [] : [{ text: templateLangString('MOD_WF_PICKER_LOCKED', { item: item.name, needs: missing }), cls: 'text-warning' }]),
            ]);
            b.onclick = () => select(item, b);
            grid.append(b);
          });
        };
        showAll.addEventListener('change', () => { fill(); names(); });
        fill();
        root.append(grid, pickedLine);
        const controls = document.createElement('div');
        controls.className = 'wf-picker-controls';
        const row = document.createElement('div');
        row.className = 'wf-picker-foot';
        // One line (build .71): Back left, Equip in the middle, Show all and its "?" right in a frame that only lines
        // them up with the buttons (not a button itself). Phones: Equip on top, Back and Show all under it.
        // Without Show all (no skill), Equip fills the rest of the line after Back, phones too (build .72).
        row.append(back, equip);
        row.classList.toggle('wf-picker-foot-solo', skill === undefined);
        controls.append(row);
        root.append(controls);
        // Show all, with its explanation behind "?". Inline, not a second popup: that would close this one.
        if (skill !== undefined) {
          const right = document.createElement('div');
          right.className = 'wf-picker-showall';
          const box = document.createElement('div');
          box.className = 'custom-control custom-checkbox';
          const showAllLabel = document.createElement('label');
          showAllLabel.className = 'custom-control-label pointer-enabled font-w600';
          showAllLabel.htmlFor = showAll.id;
          showAllLabel.textContent = getLangString('MOD_WF_PICKER_SHOW_ALL');
          box.append(showAll, showAllLabel);
          const desc = document.createElement('small');
          // Not d-block: Bootstrap's d-block outranks d-none, so the text never hid and "?" did nothing (build .63).
          desc.className = 'wf-picker-desc mt-2 d-none';
          desc.id = `${showAll.id}-desc`;
          desc.textContent = templateLangString('MOD_WF_PICKER_SHOW_ALL_DESC', { skill: hiring.skillName(skill) });
          const help = document.createElement('button');
          help.type = 'button';
          help.className = 'btn btn-sm wf-help ml-2';
          help.innerHTML = '<i class="fa fa-question-circle" aria-hidden="true"></i>';
          help.setAttribute('aria-label', getLangString('MOD_WF_HELP_LABEL_showall'));
          help.setAttribute('aria-expanded', 'false');
          help.setAttribute('aria-controls', desc.id);
          help.onclick = () => {
            const open = desc.classList.toggle('d-none') === false;
            help.setAttribute('aria-expanded', open ? 'true' : 'false');
          };
          right.append(box, help);
          row.append(right);
          controls.append(desc);
        }
        names();
      };

      if (initialSlotId !== undefined) showPicker(initialSlotId);
      else showGrid();
      SwalLocale.fire({
        didRender: popupDidRender,
        title,
        html: root,
        // 64px like Fire, Promote and the offline popup (scan B-31, C-24, build .112).
        imageUrl: hiring.portraitOf(folk),
        imageWidth: 64,
        imageHeight: 64,
        imageAlt: folk.name,
        showConfirmButton: false,
        showCloseButton: true,
        willClose: clearTips,
        customClass: swalClass({ popup: 'wf-ui wf-tool wf-pic' }),
      });
    },
    /** Kept for callers that open one slot directly. */
    openPicker(folk, slotId) {
      return api.openLoadout(folk, slotId);
    },
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.loadout = api;
  });
  ctx.onCharacterLoaded(() => api.reconcile());
  return api;
}
