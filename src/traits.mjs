// Earned traits, game side: counts what each Folk does and what happens to it, learns and fades its traits through the
// pure model (src/traits-model.mjs), and shows them: the card's trait icons, the Traits popup with Forget, a notice
// when a trait is learned, waits for a slot, takes one or fades. Game-facing.

const THIEVING_ID = 'melvorD:Thieving';
const GP_ID = 'melvorD:GP';
/** Time-based counts move once a second of game time, not every tick (offline catch-up runs millions of ticks). */
const FLUSH_TICKS = 20;
/** A hit that leaves a Folk at or under this share of its max HP teaches Sickly. */
const LOW_HP_SHARE = 0.25;

export function install(ctx, { swalClass, getHiring, model, popupDidRender, titleName = (s) => s, numbers, log }) {
  let hiring;
  let ticks = 0;

  const fighting = () => game.activeAction !== undefined && game.activeAction === game.combat;
  const usesMaterials = (skill) => (typeof CraftingSkill !== 'undefined' && skill instanceof CraftingSkill)
    || (typeof AltMagic !== 'undefined' && skill instanceof AltMagic);
  /** Progress toward traits, sped up by the guild tree's trait node (learning only; src/traits-model.mjs). */
  const addProgress = (state, source, amount, opts = {}) =>
    model.addProgress(state, source, amount, { ...opts, learnPercent: getHiring()?.playerModifier?.('folkTraitProgress') ?? 0 });
  const stateOf = (folk) => {
    if (folk.traitState === undefined) folk.traitState = model.emptyTraitState();
    return folk.traitState;
  };
  const where = (folk) => ({ level: hiring.masteryLevelOf(folk), tier: folk.tier });
  const skillNameOf = (skillId) => {
    const skill = skillId === undefined ? undefined : game.skills.getObjectByID(skillId);
    return skill === undefined ? (skillId ?? '') : hiring.skillName(skill);
  };

  // ---- Names and texts ------------------------------------------------------

  /**
   * Another mod's traits (API v5, Voyage's travel traits), by id: { kind, media, name, effect, effectAfter, lasts }, the
   * texts strings or functions. One that isn't registered (its mod not loaded) still shows, by its id.
   */
  const outside = (trait) => hiring?.outsideTraits?.get(trait.id);
  /** A registered trait's Worker Folks effects for this Folk: an object, or a function of { id, skillId, place }. */
  const outsideEffects = (trait, folk, skillId) => {
    const e = outside(trait)?.effects;
    if (typeof e !== 'function') return e;
    try {
      const place = folk.place === null || folk.place === undefined ? null : Object.freeze(folk.place.m === undefined ? { q: folk.place.q, r: folk.place.r } : { q: folk.place.q, r: folk.place.r, m: folk.place.m });
      return e(Object.freeze({ id: folk.id, skillId, place }));
    } catch (err) { log('trait effects failed', err); return undefined; }
  };
  const outsideText = (value) => {
    try { return String((typeof value === 'function' ? value() : value) ?? ''); } catch (e) { log('trait text failed', e); return ''; }
  };

  const nameOf = (trait) => {
    if (model.traitDef(trait.id) !== undefined) return templateLangString(`MOD_WF_TRAIT_${trait.id}`, { skill: skillNameOf(trait.skillId) });
    const o = outside(trait);
    return o === undefined ? trait.id : outsideText(o.name) || trait.id;
  };
  const effectOf = (trait) => {
    if (model.traitDef(trait.id) !== undefined) return templateLangString(`MOD_WF_TRAIT_${trait.id}_DESC`, { skill: skillNameOf(trait.skillId) });
    const o = outside(trait);
    return o === undefined ? '' : outsideText(o.effect);
  };
  /**
   * The effect after a notice's colon ("learned Loyal: never strikes…"): lower case where it starts with a plain word
   * (build .367, the colon rule); the tooltip's own line keeps the capital.
   */
  const AFTER = ['Loyal', 'Resentful', 'Workaholic'];
  const effectAfter = (trait) => {
    if (AFTER.includes(trait.id)) return getLangString(`MOD_WF_TRAIT_${trait.id}_AFTER`);
    const o = outside(trait);
    return o?.effectAfter === undefined ? effectOf(trait) : outsideText(o.effectAfter);
  };
  const lastsOf = (trait) => {
    const def = model.traitDef(trait.id);
    if (def === undefined) {
      const o = outside(trait);
      return o === undefined ? '' : outsideText(o.lasts);
    }
    return def.fade === undefined ? getLangString('MOD_WF_TRAIT_FOR_GOOD') : getLangString(`MOD_WF_TRAIT_${trait.id}_FADES`);
  };
  const kindOf = (trait) => model.traitDef(trait.id)?.kind ?? outside(trait)?.kind ?? 'mixed';
  const mediaOf = (trait) => {
    const def = model.traitDef(trait.id);
    if (def !== undefined) return hiring.getMediaURL(`assets/${def.icon}.webp`);
    return outside(trait)?.media ?? hiring.media;
  };
  /** The tooltip of a trait's icon: its name, what it does, how long it lasts. */
  const tipOf = (trait) => [{ text: nameOf(trait), cls: 'font-w600' }, effectOf(trait), { text: lastsOf(trait), cls: 'wf-subtle' }].filter((l) => l !== '');

  // ---- Learning, fading, notices ------------------------------------------------

  const notify = (folk, change) => {
    const vars = { name: folk.name, trait: nameOf(change.trait), effect: effectAfter(change.trait) };
    const kind = kindOf(change.trait);
    const n = game.notifications;
    const media = mediaOf(change.trait);
    switch (change.type) {
      case 'learned':
      case 'slotted': {
        const text = templateLangString(change.type === 'learned' ? 'MOD_WF_TRAIT_LEARNED' : 'MOD_WF_TRAIT_SLOTTED', vars);
        // Good green, mixed blue, bad red: a bad trait stays until it fades or is forgotten.
        if (kind === 'good') n.createSuccessNotification('worker_folks:trait', text, media);
        else if (kind === 'bad') n.createErrorNotification('worker_folks:trait', text, media);
        else n.createInfoNotification('worker_folks:trait', text, media);
        break;
      }
      case 'waiting':
        n.createInfoNotification('worker_folks:trait', templateLangString('MOD_WF_TRAIT_WAITING', vars), media);
        break;
      case 'faded':
        n.createSuccessNotification('worker_folks:trait', templateLangString('MOD_WF_TRAIT_FADED', vars), media);
        break;
      default:
    }
  };

  const apply = (folk, changes) => {
    if (changes.length === 0) return;
    const offline = !game._isInOnlineLoop;
    changes.forEach((change) => {
      log(`${folk.name}: trait ${change.trait.id}${change.trait.skillId ? ` (${change.trait.skillId})` : ''} ${change.type}`);
      hiring.events.emit('folkTrait', { folk, type: change.type, trait: change.trait, offline });
      if (!offline) notify(folk, change);
    });
    // Interval, XP, preservation and doubling live in the acting Folk's modifier table.
    hiring.invalidateFolkTables?.();
    hiring.renderQueue.folks = true;
  };

  const settle = (folk) => apply(folk, model.settle(stateOf(folk), where(folk)));

  const onAction = ({ skill, folk, outcome, intervalMs, offline }) => {
    if (folk === undefined || skill === undefined || !(intervalMs > 0)) return;
    const s = stateOf(folk);
    // Lazy counts idle time in a row: any work restarts it.
    model.resetProgress(s, 'work');
    addProgress(s, 'work', intervalMs, { skillId: skill.id });
    if (offline) addProgress(s, 'workAway', intervalMs);
    if (fighting()) addProgress(s, 'workFighting', intervalMs);
    // Frugal: wages paid on time, in a row. Wages off (No sweat) count for nothing either way.
    if (hiring.payroll?.enabled !== false) {
      if (hiring.owing(folk) || hiring.struck(folk)) model.resetProgress(s, 'debt');
      else addProgress(s, 'workPaid', intervalMs);
    }
    if (hiring.masteryLevelOf(folk) >= 99) addProgress(s, 'workMastered', intervalMs);
    if (hiring.perksOf(folk).overtimeActive) addProgress(s, 'workOvertime', intervalMs);
    const materials = usesMaterials(skill);
    if (materials) addProgress(s, 'materialAction', 1);
    if (outcome === 'bonus') addProgress(s, 'bonus', 1);
    // Guild Elders (round 7): time on this skill toward retiring, and the skill's lesson, by the work done on it.
    if (folk.onSkillId === skill.id) folk.onSkillMs = (folk.onSkillMs ?? 0) + intervalMs;
    for (const lesson of hiring.elders?.lessonsFor(skill.id) ?? []) {
      const given = model.addLessonWork(s, lesson.trait, { skillId: skill.id, ms: intervalMs, slot: lesson.slot });
      if (given > 0) {
        hiring.events.emit('elderLesson', {
          folk, elder: lesson.teacher, skillId: skill.id, trait: lesson.trait, lessons: model.lessonsOf(s, lesson.trait, skill.id), offline,
        });
      }
    }
    // A caught pickpocket is the NPC's doing, not clumsiness: only the Produce Rate's failures count.
    if (outcome === 'fail' && skill.id !== THIEVING_ID) {
      addProgress(s, 'fail', 1);
      if (materials) addProgress(s, 'materialFail', 1);
    }
    settle(folk);
  };

  // Hired time, idle time, an open strike and full health run on game ticks, online and offline alike.
  ctx.patch(Game, 'tick').after(function () {
    if (hiring?.crew === undefined) return;
    ticks += 1;
    if (ticks < FLUSH_TICKS) return;
    ticks = 0;
    const ms = FLUSH_TICKS * TICK_INTERVAL;
    hiring.crew.all.forEach((folk) => {
      const s = stateOf(folk);
      addProgress(s, 'hired', ms);
      if (hiring.struck(folk)) addProgress(s, 'strikeOpen', ms);
      else model.resetProgress(s, 'settled');
      // Idle by the player's choice only: not while striking, resting after one, on the road (Voyage), or standing by
      // with everything on its stock list there. A job at work is work.
      const allThere = folk.keep?.on === true && folk.keep.wait === 'full';
      if (!hiring.isWorking(folk) && !hiring.struck(folk) && folk.cooldownTicks === 0 && folk.travel === 'idle' && !allThere) addProgress(s, 'idle', ms);
      const health = hiring.health;
      if (health === undefined || health.hpOf(folk) >= health.maxHpOf(folk)) addProgress(s, 'fullHp', ms);
      else model.resetProgress(s, 'hurt');
      settle(folk);
    });
  });

  /** A job's work ends idle time and wears Lazy off as a skill's does; it is no skill, so it makes no Specialist. */
  const onJobWorked = ({ folk, ms, learns }) => {
    if (folk === undefined || learns === false || !(ms > 0)) return;
    const s = stateOf(folk);
    model.resetProgress(s, 'work');
    addProgress(s, 'work', ms);
    settle(folk);
  };

  // ---- The Traits popup and Forget ---------------------------------------------------

  const forgetPrice = (folk) => model.forgetCost(hiring.payroll?.nextHirePrice(folk.tier) ?? 0);
  const forgetUnlocked = () => hiring.levels === undefined || hiring.levels.forgetUnlocked();
  const gp = () => game.currencies.getObjectByID(GP_ID);

  const confirmForget = (folk, trait) => {
    // Found again by what it is, now and at the confirm: traits fade and move up while a popup is open, and the Folk
    // itself may have died.
    const at = () => (hiring.crew.byId(folk.id) === folk ? model.heldIndex(stateOf(folk), trait) : -1);
    if (at() === -1) {
      if (hiring.crew.byId(folk.id) === folk) api.openTraits(folk);
      return;
    }
    const cost = forgetPrice(folk);
    SwalLocale.fire({
      didRender: popupDidRender,
      title: templateLangString('MOD_WF_FORGET_TITLE', { trait: nameOf(trait) }),
      html: `<div class="text-center">${templateLangString('MOD_WF_FORGET_TEXT', { name: folk.name, amount: numbers?.shortNumber(cost) ?? numberWithCommas(cost) })}</div>`,
      imageUrl: mediaOf(trait),
      imageWidth: 64,
      imageHeight: 64,
      imageAlt: nameOf(trait),
      // The trait goes for good: red confirm, blue-outline cancel, like Fire.
      customClass: swalClass({ popup: 'wf-ui wf-pic', confirmButton: 'btn btn-danger m-1' }),
      showCancelButton: true,
      cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
      confirmButtonText: getLangString('MOD_WF_BUTTON_FORGET'),
    }).then((result) => {
      if (result.isConfirmed && at() !== -1) api.forget(folk, at());
      if (hiring.crew.byId(folk.id) === folk) api.openTraits(folk);
    });
  };

  const api = {
    fighting,
    /** What the Folk's held traits add up to while it works `skillId` (its own skill by default). */
    effectsOf(folk, skillId = folk.skillId) {
      return model.effectsOf(folk.traitState?.traits, { skillId, fighting: fighting(), outside: (t) => outsideEffects(t, folk, skillId) });
    },
    neverStrikes(folk) {
      return api.effectsOf(folk).neverStrikes;
    },
    /** True when the Folk's table depends on whether the player fights (Night Owl). */
    followsCombat(folk) {
      return model.followsCombat(folk.traitState?.traits);
    },
    /** A hit: Sickly when it left the Folk at a quarter of its HP or less; full-health time restarts either way. */
    onHurt(folk, hp, max) {
      const s = stateOf(folk);
      model.resetProgress(s, 'hurt');
      if (hp > 0 && hp <= max * LOW_HP_SHARE) addProgress(s, 'lowHp', 1);
      settle(folk);
    },
    forgetUnlocked,
    forgetPrice,
    /** Pays and forgets the held trait at `index`. Returns true when it was forgotten. */
    forget(folk, index) {
      const s = stateOf(folk);
      const cost = forgetPrice(folk);
      const cur = gp();
      if (!forgetUnlocked() || s.traits[index] === undefined || cur === undefined || !cur.canAfford(cost)) return false;
      cur.remove(cost);
      const { trait, changes } = model.forget(s, index, where(folk));
      log(`${folk.name} forgot ${trait.id} for ${cost} GP`);
      // A mod that counts its own traits (API v5) starts that count again.
      hiring.events.emit('folkTrait', { folk, type: 'forgotten', trait, offline: !game._isInOnlineLoop });
      apply(folk, changes);
      hiring.invalidateFolkTables?.();
      hiring.renderQueue.folks = true;
      return true;
    },
    /** Another mod's trait comes to the Folk (API v5): a slot or the queue, with the usual notice. False if not registered. */
    earn(folk, id) {
      if (hiring.outsideTraits?.has(id) !== true) return false;
      const changes = model.earn(stateOf(folk), id, where(folk));
      apply(folk, changes);
      return changes.length > 0;
    },
    /** Another mod's trait fades by that mod's own rule (API v5). False when the Folk doesn't have it, or it is ours. */
    drop(folk, id) {
      if (model.traitDef(id) !== undefined) return false;
      const changes = model.drop(stateOf(folk), id, where(folk));
      apply(folk, changes);
      return changes.length > 0;
    },
    /** A moment's answer: `ms` of grudge toward one of our traits (Resentful), learned with the rest of its count. */
    grudge(folk, id, ms) {
      if (!model.addGrudge(stateOf(folk), id, ms)) return false;
      settle(folk);
      return true;
    },
    grudgeOf(folk, id) {
      return model.grudgeOf(stateOf(folk), id);
    },
    clearGrudge(folk, id) {
      return model.clearGrudge(stateOf(folk), id);
    },
    /** A moment's answer: the learning toward one of our traits starts again (Specialist, all skills). */
    clearLearning(folk, id) {
      return model.clearLearning(stateOf(folk), id);
    },
    /** A moment's answer: one of our traits learned at once, with the usual notice. False when it already has it. */
    teach(folk, id) {
      const s = stateOf(folk);
      if (model.hasTrait(s, id) || !model.completeLearning(s, id)) return false;
      settle(folk);
      return true;
    },
    has(folk, id) {
      return model.hasTrait(stateOf(folk), id);
    },
    /** The ids a Folk holds and waits on: { held, waiting }. */
    idsOf(folk) {
      const s = stateOf(folk);
      return { held: s.traits.map((t) => t.id), waiting: s.waiting.map((t) => t.id) };
    },
    /** The card's row: one icon per held trait with its tooltip, and the Traits button's text. */
    cardView(folk) {
      const s = stateOf(folk);
      const open = model.openSlots(hiring.masteryLevelOf(folk));
      // A Townsfolk's Local trait comes first, beside the slots: born with it, never learned or forgotten.
      const local = hiring.commissions?.localView(folk) ?? null;
      return {
        icons: [...(local === null ? [] : [local]), ...s.traits.map((t) => ({ media: mediaOf(t), name: nameOf(t), kind: kindOf(t), tip: tipOf(t) }))],
        buttonText: templateLangString('MOD_WF_BUTTON_TRAITS', { held: `${s.traits.length}`, open: `${open}` }),
      };
    },
    openTraits(folk) {
      const s = stateOf(folk);
      const level = hiring.masteryLevelOf(folk);
      const open = model.openSlots(level);
      const root = document.createElement('div');
      root.className = 'wf-traits';
      const row = (className) => {
        const div = document.createElement('div');
        div.className = `wf-trait-row ${className}`.trim();
        root.append(div);
        return div;
      };
      const text = (tag, className, value) => {
        const el = document.createElement(tag);
        el.className = className;
        el.textContent = value;
        return el;
      };
      const cost = forgetPrice(folk);
      const canPay = gp()?.canAfford(cost) === true;
      // The price once, under the title (the UI review, 7 Dec 2026): the GP icon, the short amount in amber, red with
      // what you have when you can't pay. The buttons read only "Forget".
      if (forgetUnlocked() && s.traits.length > 0) {
        const short = (n) => numbers?.shortNumber(n) ?? numberWithCommas(n);
        const line = text('div', 'wf-trait-price', '');
        const mark = '\u0001';
        const sentence = canPay ? templateLangString('MOD_WF_FORGET_NEED', { amount: mark })
          : templateLangString('MOD_WF_FORGET_SHORT', { amount: mark, have: short(Math.floor(gp()?.amount ?? 0)) });
        const [before, after = ''] = sentence.split(mark);
        const price = document.createElement('span');
        price.className = 'text-nowrap';
        const coin = document.createElement('img');
        coin.className = 'skill-icon-xs mr-1';
        coin.src = gp()?.media ?? '';
        coin.alt = '';
        price.append(coin, text('span', `font-w600 ${canPay ? 'text-warning' : 'text-danger'}`, short(cost)));
        line.append(before, price, after);
        root.append(line);
      } else if (s.traits.length > 0) {
        // On a phone the level stands here once: in every button it left no room for the trait's name.
        root.append(text('div', 'wf-trait-price wf-trait-opens wf-subtle', templateLangString('MOD_WF_FORGET_OPENS', { level: hiring.levels.lockText(hiring.levels.forgetLevel) })));
      }
      const local = hiring.commissions?.localView(folk) ?? null;
      if (local !== null) {
        // Above the slots and outside them, with no Forget.
        const r = row('wf-trait-good wf-trait-born');
        const img = document.createElement('img');
        img.className = 'wf-trait-icon';
        img.src = local.media;
        img.alt = '';
        const body = document.createElement('div');
        body.className = 'wf-trait-body';
        local.tip.forEach((l) => body.append(typeof l === 'string' ? text('small', 'd-block', l) : text(l.cls === 'font-w600' ? 'div' : 'small', `d-block ${l.cls}`, l.text)));
        r.append(img, body);
      }
      s.traits.forEach((trait, index) => {
        const r = row(`wf-trait-${kindOf(trait)}`);
        const img = document.createElement('img');
        img.className = 'wf-trait-icon';
        img.src = mediaOf(trait);
        img.alt = '';
        const body = document.createElement('div');
        body.className = 'wf-trait-body';
        body.append(text('div', 'font-w600', nameOf(trait)), text('small', 'd-block', effectOf(trait)), text('small', 'd-block wf-subtle', lastsOf(trait)));
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm btn-outline-danger';
        button.append(text('span', '', getLangString('MOD_WF_BUTTON_FORGET')));
        if (!forgetUnlocked()) button.append(text('span', 'wf-trait-lock', templateLangString('MOD_WF_NAME_PAREN', { name: '', detail: hiring.levels.lockText(hiring.levels.forgetLevel) })));
        button.disabled = !forgetUnlocked() || !canPay;
        button.onclick = () => confirmForget(folk, trait);
        r.append(img, body, button);
      });
      for (let slot = s.traits.length; slot < model.MAX_SLOTS; slot += 1) {
        const opensAt = model.SLOT_LEVELS[slot];
        const r = row(slot < open ? 'wf-trait-empty' : 'wf-trait-locked');
        r.append(text('span', '', slot < open
          ? templateLangString('MOD_WF_TRAITS_SLOT_EMPTY', { slot: `${slot + 1}` })
          : templateLangString('MOD_WF_TRAITS_SLOT_LOCKED', { slot: `${slot + 1}`, level: `${opensAt}` })));
      }
      if (s.waiting.length > 0) {
        root.append(text('div', 'wf-trait-waiting', templateLangString('MOD_WF_TRAITS_WAITING', { traits: s.waiting.map(nameOf).join(getLangString('MOD_WF_LIST_SEP')) })));
      }
      // A Guild Elder's lesson on the skill it works (round 7), while there is one to give or one was given.
      const lessons = folk.skillId === null ? [] : hiring.elders?.lessonsFor(folk.skillId) ?? [];
      for (const lesson of lessons) {
        if (model.hasTrait(s, lesson.trait)) continue;
        const had = model.lessonsOf(s, lesson.trait, folk.skillId);
        const trait = nameOf({ id: lesson.trait, skillId: folk.skillId });
        root.append(text('div', 'wf-trait-waiting', templateLangString('MOD_WF_TRAITS_LESSON', {
          elder: lesson.teacher.name, trait, n: `${had}`, max: `${model.LESSONS_MAX}`,
        })));
      }
      // The rules as help bands (build .136; a 300-character paragraph before), one idea a band.
      const note = document.createElement('div');
      note.className = 'wf-trait-note wf-help-body text-left';
      note.id = 'wf-trait-note';
      for (const part of ['LEARN', 'SLOTS', 'FORGET']) {
        const band = document.createElement('div');
        band.className = 'wf-band';
        band.append(text('div', 'wf-help-head', getLangString(`MOD_WF_TRAITS_NOTE_${part}_HEAD`)), text('p', 'wf-help-p', getLangString(`MOD_WF_TRAITS_NOTE_${part}`)));
        note.append(band);
      }
      root.append(note);
      // A phone has no room for the rules under the traits: a "?" after the name opens them in place, above the traits
      // (a popup would close this one). Wider screens show the rules and no "?" (the stylesheet).
      const help = document.createElement('button');
      help.type = 'button';
      help.className = 'btn btn-sm wf-help wf-trait-help';
      help.setAttribute('aria-label', getLangString('MOD_WF_HELP_LABEL_traits'));
      help.setAttribute('aria-expanded', 'false');
      help.setAttribute('aria-controls', note.id);
      const mark = document.createElement('i');
      mark.className = 'fa fa-question-circle';
      mark.setAttribute('aria-hidden', 'true');
      help.append(mark);
      help.onclick = () => {
        const shown = note.classList.toggle('wf-open');
        help.setAttribute('aria-expanded', shown ? 'true' : 'false');
        if (shown && root.parentElement !== null) root.parentElement.scrollTop = 0;
      };
      SwalLocale.fire({
        // Into the name's own span before the title is fitted, so the "?" never starts a line alone.
        didRender: (popup) => { popup.querySelector('.wf-title-name')?.append(help); popupDidRender(popup); },
        title: templateLangString('MOD_WF_TRAITS_TITLE', { name: titleName(folk.name) }),
        html: root,
        imageUrl: hiring.portraitOf(folk),
        imageWidth: 64,
        imageHeight: 64,
        imageAlt: folk.name,
        showConfirmButton: false,
        showCloseButton: true,
        customClass: swalClass({ popup: 'wf-ui wf-tool wf-pic wf-traits-popup' }),
      });
    },
    nameOf,
    effectOf,
    effectAfter,
    mediaOf,
    kindOf,
    /** The dev console: learns `id` now (Specialist in the Folk's skill). */
    devTeach(folk, id) {
      if (!model.completeLearning(stateOf(folk), id, { skillId: folk.skillId })) return false;
      settle(folk);
      return true;
    },
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.traits = api;
  });
  ctx.onCharacterLoaded(() => {
    // After payroll's listener: Frugal reads whether this action's wage was paid.
    hiring.events.on('folkActionDone', onAction);
    hiring.events.on('folkJobWorked', onJobWorked);
    hiring.events.on('folkPromoted', ({ folk }) => {
      addProgress(stateOf(folk), 'promotion', 1);
      settle(folk);
    });
    hiring.events.on('folkStruck', ({ folk }) => {
      const s = stateOf(folk);
      addProgress(s, 'strike', 1);
      model.resetProgress(s, 'strike');
      settle(folk);
    });
    log('earned traits ready');
  });
  return api;
}
