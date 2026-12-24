// Guild Elders, game side (joint order round 7): whether a Folk may retire, with the facts only the game knows; the
// Retire popup and the retirement itself in one commit (gear back as a firing gives it, the Folk out through the crew so
// every slice that cleans up after a leaving Folk does so, the Elder seated); the Guild Elders block on the Hiring page
// (one card per skill: the chair, its bonus, the teacher and lesson, the pupil, the gallery). Each skill's chair bonus
// and lesson are read here by payroll, the acting table, mastery XP and the traits. The rules are src/elders-model.mjs,
// the lesson counts src/traits-model.mjs. Game-facing.

export const BLOCK_ID = 'worker-folks-elders';
const CONTAINER_ID = 'worker-folks-container';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function install(ctx, { swalClass, popupParts, getHiring, model, traitModel, pricing, twoLessonsLevel = Infinity, popupDidRender, titleName = (s) => s, numbers, tips, time, log }) {
  let hiring;
  let block = null;
  let grid = null;
  let dirty = true;
  let lastDraw = 0;
  /** Skills whose gallery the player unfolded (not saved). */
  const openGalleries = new Set();

  const el = (tag, cls = '', text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const img = (src, cls) => {
    const i = el('img', cls);
    i.src = src;
    i.alt = '';
    return i;
  };
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const skillOf = (skillId) => (typeof skillId === 'string' ? game.skills.getObjectByID(skillId) : undefined);
  const skillName = (skillId) => {
    const s = skillOf(skillId);
    return s === undefined ? (skillId ?? '') : hiring.skillName(s);
  };
  // The guild tree's chair node can leave a half (15% ×1.5 = 22.5%): shown as it is, never rounded up.
  const pct = (n) => `${n > 0 ? '+' : n < 0 ? '\u2212' : ''}${formatPercent(Math.abs(n), Number.isInteger(n) ? 0 : 1)}`;
  /** What a chair of this path gives, in the card's effect words ("-4% action time"). */
  const bonusText = (path) => {
    const b = model.bonusOf(path, hiring.playerModifier?.('elderBonus') ?? 0);
    if (b.interval !== 0) return templateLangString('MOD_WF_EFFECT_INTERVAL', { value: pct(b.interval) });
    if (b.wageRelief !== 0) return templateLangString('MOD_WF_EFFECT_RELIEF', { value: pct(b.wageRelief) });
    if (b.masteryXP !== 0) return templateLangString('MOD_WF_EFFECT_MASTERY_XP', { value: pct(b.masteryXP) });
    return '';
  };
  const pathName = (path) => getLangString(`MOD_WF_PATH_${path}`);
  const traitName = (id, skillId) => hiring.traits?.nameOf({ id, skillId }) ?? id;
  const traitMedia = (id) => hiring.traits?.mediaOf({ id }) ?? hiring.media;
  /** The Elder's portrait: its Foreman face in the retirement dress (no hat, no work gear, the guild sash). */
  const portraitOf = (elder) => {
    try {
      return hiring.looks?.urlOf({ ...elder, tier: 'Expert', loadout: {}, strikes: 0, slot: -1 }, 'Expert', { elder: true }) ?? hiring.portrait('Expert');
    } catch { return hiring.portrait('Expert'); }
  };
  const served = (elder) => {
    const ms = model.serviceMs(elder);
    return ms >= DAY
      ? templateLangString('MOD_WF_ELDERS_SERVED_DAYS', { days: numberWithCommas(Math.floor(ms / DAY)) })
      : templateLangString('MOD_WF_ELDERS_SERVED_HOURS', { hours: `${Math.max(1, Math.floor(ms / HOUR))}` });
  };
  const markDirty = () => { dirty = true; };

  /** What only the game knows about a Folk, for elders-model retireCheck. */
  /** Hours on its skill before a Foreman may retire: 24, more under the guild tree's Council of Elders. */
  const onSkillHours = () => model.ON_SKILL_MS / HOUR + Math.max(0, hiring.playerModifier?.('elderRetireHours') ?? 0);
  const facts = (folk) => ({
    needMs: onSkillHours() * HOUR,
    level: hiring.masteryLevelOf(folk),
    // With wages off a debt is parked, not forgiven: it still holds the Folk here.
    owing: folk.debt > 0,
    struck: hiring.struck(folk) === true,
    // Away from the player with Voyage: the same staff refusal as Promote and Change path.
    away: hiring.refusal('staff', { action: 'retire', folk }) !== '',
    carrying: hiring.room?.isCarrier?.(folk) === true || hiring.jobs?.isReturningCarrier?.(folk) === true,
    onRun: hiring.commissions?.onRun?.(folk) === true,
  });

  // ---- The Retire popup ------------------------------------------------------------

  /** The line that says why a Folk can't retire for now (blocked), or ''. */
  const blockedText = (folk, blocked) => {
    if (blocked === null) return '';
    if (blocked === 'away') return hiring.refusal('staff', { action: 'retire', folk });
    return templateLangString(`MOD_WF_RETIRE_BLOCK_${blocked}`, { name: folk.name });
  };

  const open = (folk) => {
    if (hiring.refused('staff', { action: 'retire', folk })) return;
    const c = api.check(folk);
    const need = (id) => c.needs.find((n) => n.id === id)?.ok === true;
    const sName = skillName(folk.skillId);
    // The plain name: the popup's skill-name pass (popupDidRender) turns it into the icon-and-bold chip.
    const skillHtml = esc(sName);
    const row = (met, text, key) => `<div class="wf-req ${met ? 'text-success' : 'text-danger'}" data-wf-req="${key}" tabindex="0"><span class="wf-req-mark">${met ? '✓' : '✗'}</span><span class="wf-req-text">${text}</span></div>`;
    const pathRow = need('path')
      ? row(true, templateLangString('MOD_WF_RETIRE_PATH', { path: esc(pathName(folk.path)) }), 'path')
      : row(false, getLangString('MOD_WF_RETIRE_NO_PATH'), 'path');
    const timeRow = !need('skill')
      ? row(false, getLangString('MOD_WF_RETIRE_NO_SKILL'), 'time')
      : row(need('onSkill'), need('onSkill')
        ? templateLangString('MOD_WF_RETIRE_TIME', { hours: `${onSkillHours()}`, skill: skillHtml })
        : templateLangString('MOD_WF_RETIRE_TIME_LEFT', { time: esc(time.shortTime(c.leftMs)), skill: skillHtml }), 'time');
    const blocked = blockedText(folk, c.blocked);

    // 1. The Elder: its skill, the bonus its path gives there, the chair.
    const seat = hiring.crew.elderSkills[folk.skillId];
    const holder = seat === undefined ? undefined : hiring.crew.elderById(seat.chair);
    const bonus = need('path') ? bonusText(folk.path) : '';
    const elderBand = !need('skill') ? '' : `<div class="wf-band text-left mt-2">
        <div class="wf-band-head mb-1">${esc(getLangString('MOD_WF_RETIRE_HEAD_ELDER'))}</div>
        <div>${bonus === '' ? getLangString('MOD_WF_RETIRE_BONUS_PICK') : templateLangString('MOD_WF_RETIRE_BONUS', { skill: skillHtml, bonus: `<span class="text-success font-w600">${esc(bonus)}</span>` })}</div>
        <div class="mt-1">${holder === undefined
    ? templateLangString('MOD_WF_RETIRE_CHAIR_FREE', { skill: skillHtml })
    : templateLangString('MOD_WF_RETIRE_CHAIR_HELD', { elder: `<span class="font-w600">${esc(holder.name)}</span>`, skill: skillHtml })}</div>
      </div>`;

    // 2. What it can teach.
    const teach = model.lessonsOffered({ skillId: folk.skillId, traits: folk.traitState?.traits ?? [] }, traitModel.TEACHABLE);
    const teachBand = `<div class="wf-band text-left mt-2">
        <div class="wf-band-head mb-1">${esc(getLangString('MOD_WF_RETIRE_HEAD_TEACH'))}</div>
        ${teach.length === 0 ? `<div>${esc(getLangString('MOD_WF_RETIRE_TEACH_NONE'))}</div>`
    : `<div class="wf-elder-teach">${teach.map((id) => `<span class="wf-elder-chip"><img src="${traitMedia(id)}" alt="">${esc(traitName(id, folk.skillId))}</span>`).join('')}</div>
        <div class="wf-subtle mt-1">${templateLangString('MOD_WF_RETIRE_TEACH_HINT', { hours: `${traitModel.LESSON_MS / HOUR}`, max: `${traitModel.LESSONS_MAX}` })}</div>`}
      </div>`;

    // 3. What goes back: gear and room as a firing gives them, no severance, the next Foreman's price.
    const split = hiring.room?.leaveSplit(folk) ?? { kept: [], lost: [] };
    const count = hiring.crew.countByTier('Expert');
    const next = pricing.hirePrice('Expert', Math.max(0, count - 1));
    const price = `<span class="text-nowrap"><img class="skill-icon-xs mr-1" src="${hiring.game.gp.media}" alt="GP"><span class="font-w600 text-warning">${esc(numbers.shortNumber(next))}</span></span>`;
    const backBand = `<div class="wf-band text-left mt-2">
        <div class="wf-band-head mb-1">${esc(getLangString('MOD_WF_RETIRE_HEAD_BACK'))}</div>
        ${split.kept.length > 0 ? `<div><span class="text-success">✓</span> ${esc(getLangString('MOD_WF_FIRE_ITEMS'))}</div>${hiring.room.itemTiles(split.kept)}` : ''}
        ${split.lost.length > 0 ? `<div class="text-danger font-w600 mt-1"><span>✗</span> ${esc(templateLangString('MOD_WF_RETIRE_ITEMS_LOST', { name: folk.name }))}</div>${hiring.room.itemTiles(split.lost, { lost: true })}` : ''}
        <div class="${split.kept.length + split.lost.length > 0 ? 'mt-1' : ''}">${esc(getLangString('MOD_WF_RETIRE_NO_SEVERANCE'))}</div>
        <div class="mt-1" data-wf-req="price" tabindex="0">${templateLangString('MOD_WF_RETIRE_NEXT_PRICE', { cost: price })}</div>
      </div>`;

    const html = `<div>
        <div class="wf-band text-left">${pathRow}${timeRow}</div>
        ${blocked === '' ? '' : `<div class="text-warning mt-2">${esc(blocked)}</div>`}
        ${elderBand}${teachBand}${backBand}
        <div class="text-warning mt-2">${esc(getLangString('MOD_WF_RETIRE_FINAL'))}</div>
      </div>`;
    SwalLocale.fire({
      didRender: popupDidRender,
      title: templateLangString('MOD_WF_RETIRE_TITLE', { name: titleName(folk.name) }),
      html,
      // The Folk as it will be: its face in the Elder's dress.
      imageUrl: hiring.looks?.urlOf(folk, 'Expert', { elder: true }) ?? hiring.portraitOf(folk),
      imageWidth: 64,
      imageHeight: 64,
      imageAlt: folk.name,
      // A step with a known cost, an Elder gained and the Folk gone: the shared amber of a known risk.
      customClass: swalClass({ popup: 'wf-ui wf-pic', confirmButton: 'btn btn-warning m-1' }),
      showCancelButton: true,
      cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
      focusCancel: true,
      confirmButtonText: getLangString('MOD_WF_BUTTON_RETIRE'),
      didOpen: (root) => {
        if (!c.ok) { const b = Swal.getConfirmButton(); if (b) b.disabled = true; }
        hiring.room?.tipTiles(Swal.getHtmlContainer());
        const tip = {
          path: getLangString('MOD_WF_RETIRE_TIP_PATH'),
          time: templateLangString('MOD_WF_RETIRE_TIP_TIME', { hours: `${onSkillHours()}` }),
          price: getLangString('MOD_WF_RETIRE_TIP_PRICE'),
        };
        root.querySelectorAll('[data-wf-req]').forEach((r) => tips?.set(r, tip[r.dataset.wfReq] ?? ''));
      },
      willClose: () => Swal.getHtmlContainer()?.querySelectorAll('[data-wf-item]').forEach((e) => tips?.clear(e)),
      didDestroy: () => tips?.sweep(),
    }).then((result) => {
      if (!result.isConfirmed) return;
      const done = api.retire(folk);
      const n = hiring.game.notifications;
      if (done.elder === undefined) {
        n.createErrorNotification('worker_folks:retire', templateLangString('MOD_WF_RETIRE_FAILED', { name: folk.name }));
        return;
      }
      n.createSuccessNotification('worker_folks:retire', templateLangString(done.seat === 'chair' ? 'MOD_WF_RETIRED_CHAIR' : 'MOD_WF_RETIRED_GALLERY', {
        name: done.elder.name, skill: skillName(done.elder.skillId),
      }), portraitOf(done.elder));
    });
  };

  // ---- The Guild Elders block ----------------------------------------------------------

  /** One of the card's pickers, the card's Job row look: label, the game's dropdown. */
  const picker = (label, current, options, onPick) => {
    const row = el('div', 'wf-job mt-2');
    row.append(el('span', 'font-w600 wf-min0', label));
    const drop = el('div', 'dropdown wf-job-pick');
    const button = el('button', 'btn btn-sm btn-outline-info dropdown-toggle');
    button.type = 'button';
    button.dataset.toggle = 'dropdown';
    button.setAttribute('aria-haspopup', 'true');
    button.setAttribute('aria-expanded', 'false');
    const cur = options.find((o) => o.id === current) ?? options[0];
    button.append(el('span', 'wf-pick-text', cur?.text ?? ''));
    button.setAttribute('aria-label', templateLangString('MOD_WF_LABEL_VALUE', { label, value: cur?.text ?? '' }));
    const menu = el('div', 'dropdown-menu dropdown-menu-right font-size-sm');
    for (const o of options) {
      const b = el('button', `dropdown-item${o.id === current ? ' active' : ''}`);
      b.type = 'button';
      if (o.media) b.append(img(o.media, ''));
      b.append(document.createTextNode(o.text));
      b.onclick = () => onPick(o.id);
      menu.append(b);
    }
    drop.append(button, menu);
    row.append(drop);
    return row;
  };

  /** Whether Elders teach a second lesson (Hiring 106). */
  const twoLessons = () => (hiring?.level ?? 0) >= twoLessonsLevel;
  /** The lessons a seat gives now: the first, and the second from Hiring 106, each with its clock's slot. */
  const lessonsOf = (seat) => [[seat.lesson, 1], ...(twoLessons() ? [[seat.lesson2 ?? null, 2]] : [])];

  /** The pupil's line under the pickers: who it is, then each lesson's state on a line of its own. */
  const pupilLines = (skillId, seat) => {
    const box = el('div', 'mt-2 wf-elder-pupil');
    const pupil = hiring.crew.bySkill(skillId);
    if (pupil === undefined) {
      box.append(el('div', 'text-warning', templateLangString('MOD_WF_ELDERS_NO_PUPIL', { skill: skillName(skillId) })));
      return box;
    }
    box.append(el('div', 'wf-min0', templateLangString('MOD_WF_ELDERS_PUPIL', { name: pupil.name })));
    const lessons = lessonsOf(seat).filter(([lesson, slot]) => slot === 1 || lesson !== null);
    lessons.forEach(([lesson, slot]) => box.append(lessonLine(pupil, skillId, lesson, slot)));
    return box;
  };

  /** One lesson's state for the pupil: none, held, waiting for a slot, all given, or n of 3 with the next one's time. */
  const lessonLine = (pupil, skillId, lesson, slot) => {
    let line;
    let cls = 'wf-subtle';
    let tip = '';
    if (lesson === null) line = getLangString('MOD_WF_ELDERS_NO_LESSON');
    else {
      const name = traitName(lesson, skillId);
      const state = pupil.traitState ?? traitModel.emptyTraitState();
      const had = traitModel.lessonsOf(state, lesson, skillId);
      // Held in a slot, or learned and waiting for one: either way no lesson is owed, and the line says which.
      if ((state.traits ?? []).some((t) => t.id === lesson)) line = templateLangString('MOD_WF_ELDERS_HAS', { trait: name });
      else if (traitModel.hasTrait(state, lesson)) line = templateLangString('MOD_WF_ELDERS_WAITING', { trait: name });
      else if (had >= traitModel.LESSONS_MAX) line = templateLangString('MOD_WF_ELDERS_ALL', { trait: name, max: `${traitModel.LESSONS_MAX}` });
      else {
        line = templateLangString('MOD_WF_ELDERS_LESSON_N', { trait: name, n: `${had}`, max: `${traitModel.LESSONS_MAX}` });
        cls = 'text-success';
        tip = templateLangString('MOD_WF_ELDERS_NEXT_LESSON', { time: time.shortTime(traitModel.LESSON_MS - traitModel.lessonWorkOf(state, skillId, slot)) });
      }
    }
    const l = el('div', cls, line);
    if (tip !== '') { l.tabIndex = 0; tips?.set(l, tip); }
    return l;
  };

  const chairWaitNotice = (leftMs) => hiring.game.notifications.createErrorNotification('worker_folks:chair', templateLangString('MOD_WF_ELDERS_CHAIR_WAIT', { time: time.shortTime(leftMs) }));

  /** Gives the chair over; a chair that may not change hands yet says when it may. */
  const takeChair = (skillId, elder) => {
    const r = hiring.crew.takeChair(skillId, elder.id);
    if (!r.ok && r.why === 'wait') chairWaitNotice(r.leftMs);
    else if (r.ok) {
      hiring.game.notifications.createSuccessNotification('worker_folks:chair', templateLangString('MOD_WF_ELDERS_CHAIR_TAKEN', { name: elder.name, skill: skillName(skillId) }), portraitOf(elder));
    }
    markDirty();
  };

  /**
   * Asked first (build .401): a chair changes hands once a day, so a tap on the wrong Elder cost a day of the better
   * bonus. What ends and what starts, each beside its Elder's portrait, then how long it holds.
   */
  const askChair = (skillId, elder) => {
    const wait = model.chairWaitMs(hiring.crew.elderSkills, skillId, Date.now());
    if (wait > 0) { chairWaitNotice(wait); return; }
    const holder = hiring.crew.elderById(hiring.crew.elderSkills[skillId]?.chair);
    if (holder === undefined || holder.id === elder.id) { takeChair(skillId, elder); return; }
    const body = el('div', 'text-center wf-help-body wf-bulk');
    const band = popupParts.band('wf-part-list');
    const row = (who, key, cls) => {
      const line = el('div', 'wf-bulk-line');
      const [before, after = ''] = templateLangString(key, { name: who.name, bonus: '\u0001' }).split('\u0001');
      line.append(before, el('span', `font-w600 ${cls}`, bonusText(who.path)), after);
      band.append(popupParts.faceRow(portraitOf(who), line, { small: true }));
    };
    row(holder, 'MOD_WF_ELDERS_TAKE_OLD', 'text-danger');
    row(elder, 'MOD_WF_ELDERS_TAKE_NEW', 'text-success');
    body.append(popupParts.head(getLangString('MOD_WF_PLANS_HEAD_CHANGE')), band,
      el('div', 'text-warning wf-part-note', templateLangString('MOD_WF_ELDERS_TAKE_NOTE', { hours: `${model.CHAIR_GAP_MS / HOUR}` })));
    SwalLocale.fire({
      didRender: popupDidRender,
      title: templateLangString('MOD_WF_ELDERS_TAKE_TITLE', { name: titleName(elder.name), skill: skillName(skillId) }),
      html: body,
      showCancelButton: true,
      confirmButtonText: getLangString('MOD_WF_ELDERS_TAKE_CHAIR'),
      cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
      customClass: swalClass(),
    }).then((result) => { if (result.isConfirmed) takeChair(skillId, elder); });
  };

  const galleryTile = (skillId, elder, waitMs) => {
    const tile = el('div', 'wf-elder-tile');
    tile.append(img(portraitOf(elder), 'wf-elder-portrait-sm'));
    const who = el('div', 'wf-elder-tile-text');
    who.append(el('div', 'font-w600 wf-elder-name', elder.name), el('div', 'wf-subtle', `${pathName(elder.path)}${getLangString('MOD_WF_DOT_SEP')}${bonusText(elder.path)}`));
    tile.append(who);
    const take = el('button', `btn btn-sm btn-outline-info wf-elder-take${waitMs > 0 ? ' disabled' : ''}`, getLangString('MOD_WF_ELDERS_TAKE_CHAIR'));
    take.type = 'button';
    if (waitMs > 0) {
      take.setAttribute('aria-disabled', 'true');
      tips?.set(take, templateLangString('MOD_WF_ELDERS_CHAIR_WAIT', { time: time.shortTime(waitMs) }));
    }
    take.onclick = () => askChair(skillId, elder);
    tile.append(take);
    return tile;
  };

  const skillCard = (skillId) => {
    const seat = hiring.crew.elderSkills[skillId];
    const all = model.eldersOf(hiring.crew.elders, skillId);
    const holder = all.find((e) => e.id === seat.chair) ?? all[0];
    const card = el('div', 'wf-band wf-order wf-elder');
    // A two-line title (the user, 8 Dec 2026): the skill's icon spanning both lines, the skill, and the chair's bonus as
    // green words under it. Then the chair holder: portrait, name, path and service. The icon and the portrait share
    // one lead column, so the skill and the holder's name start on the same line.
    const head = el('div', 'd-flex align-items-center wf-elder-head');
    const lead = el('div', 'wf-elder-lead');
    const skill = skillOf(skillId);
    if (skill !== undefined) lead.append(img(skill.media, 'wf-elder-title-icon'));
    const title = el('div', 'wf-min0');
    const bonus = el('div', 'font-w600 text-success wf-elder-bonus', bonusText(holder.path));
    tips?.set(bonus, templateLangString('MOD_WF_ELDERS_BONUS_TIP', { skill: skillName(skillId) }));
    title.append(el('div', 'font-w600 wf-elder-skill', skillName(skillId)), bonus);
    head.append(lead, title);
    const chair = el('div', 'd-flex align-items-center mt-2 wf-elder-head');
    const face = el('div', 'wf-elder-lead');
    face.append(img(portraitOf(holder), 'wf-elder-portrait'));
    const who = el('div', 'wf-min0');
    who.append(el('div', 'font-w600 wf-elder-name', holder.name), el('div', 'wf-subtle', `${pathName(holder.path)}${getLangString('MOD_WF_DOT_SEP')}${served(holder)}`));
    chair.append(face, who);
    card.append(head, chair);
    // Teacher and lesson.
    if (all.length > 1) {
      card.append(picker(getLangString('MOD_WF_ELDERS_TEACHER'), seat.teacher, all.map((e) => ({ id: e.id, text: e.name, media: portraitOf(e) })), (id) => {
        hiring.crew.setTeacher(skillId, id);
        markDirty();
      }));
    }
    const teacher = all.find((e) => e.id === seat.teacher) ?? holder;
    const offered = model.lessonsOffered(teacher, traitModel.TEACHABLE);
    const none = { id: null, text: getLangString('MOD_WF_ELDERS_LESSON_NONE') };
    if (offered.length === 0) {
      card.append(el('div', 'wf-subtle mt-2', templateLangString('MOD_WF_ELDERS_NOTHING', { name: teacher.name })));
    } else {
      card.append(picker(getLangString('MOD_WF_ELDERS_LESSON'), seat.lesson, [none, ...offered.map((id) => ({
        id,
        // The trait the second lesson gives stays on offer: picking it swaps the two, and its line says so.
        text: twoLessons() && id === (seat.lesson2 ?? null) ? templateLangString('MOD_WF_ELDERS_LESSON_SWAP', { trait: traitName(id, skillId) }) : traitName(id, skillId),
        media: traitMedia(id),
      }))], (id) => {
        hiring.crew.setLesson(skillId, id);
        markDirty();
      }));
      // Hiring 106: a second lesson at once, any other trait the teacher can give.
      if (twoLessons() && offered.length > 1) {
        const rest = offered.filter((id) => id !== seat.lesson);
        card.append(picker(getLangString('MOD_WF_ELDERS_LESSON_2'), seat.lesson2 ?? null, [none, ...rest.map((id) => ({ id, text: traitName(id, skillId), media: traitMedia(id) }))], (id) => {
          hiring.crew.setLesson(skillId, id, 2);
          markDirty();
        }));
      }
      card.append(pupilLines(skillId, seat));
    }
    // The gallery: the other Elders of the skill, folded under the card.
    const gallery = all.filter((e) => e.id !== holder.id);
    if (gallery.length > 0) {
      const opened = openGalleries.has(skillId);
      const fold = el('button', 'btn btn-sm btn-outline-info btn-block mt-2 wf-elder-fold', `${opened ? '▾' : '▸'} ${templateLangString('MOD_WF_ELDERS_GALLERY', { count: `${gallery.length}` })}`);
      fold.type = 'button';
      fold.setAttribute('aria-expanded', `${opened}`);
      fold.onclick = () => {
        if (!openGalleries.delete(skillId)) openGalleries.add(skillId);
        markDirty();
      };
      card.append(fold);
      if (opened) {
        const wait = model.chairWaitMs(hiring.crew.elderSkills, skillId, Date.now());
        const list = el('div', 'wf-elder-gallery');
        gallery.forEach((e) => list.append(galleryTile(skillId, e, wait)));
        card.append(list);
      }
    }
    return card;
  };

  const wire = () => {
    if (block !== null) return;
    const column = document.getElementById(CONTAINER_ID)?.querySelector('[data-wf="blocks"]');
    if (column === undefined || column === null) return;
    block = el('div', 'block block-rounded border-top border-worker-folks border-4x d-none');
    block.id = BLOCK_ID;
    const content = el('div', 'block-content wf-dash-content');
    const head = el('div', 'd-flex align-items-center flex-wrap mb-3 wf-dash-title');
    head.append(img(hiring.getMediaURL('assets/elder_bench.webp'), 'skill-icon-sm mr-2'));
    head.append(el('h5', 'font-w600 mb-0', getLangString('MOD_WF_ELDERS_TITLE')));
    const help = el('button', 'btn btn-sm wf-help');
    help.type = 'button';
    help.setAttribute('aria-label', getLangString('MOD_WF_HELP_LABEL_elders'));
    const q = el('i', 'fa fa-question-circle');
    q.setAttribute('aria-hidden', 'true');
    help.append(q);
    help.addEventListener('click', openHelp);
    head.append(help);
    grid = el('div', 'wf-orders-grid wf-elders-grid');
    content.append(head, grid);
    block.append(content);
    column.append(block);
    markDirty();
  };

  /** The block goes, to be built again in the game's new language (its titles and buttons are written once). */
  const unwire = () => {
    block?.remove();
    block = null;
    grid = null;
  };

  const render = () => {
    if (block === null || !dirty) return;
    // At most once a second: offline catch-up and a busy crew send many changes.
    const now = Date.now();
    if (now >= lastDraw && now - lastDraw < 1000) return;
    lastDraw = now;
    dirty = false;
    const elders = hiring.crew.elders;
    block.classList.toggle('d-none', elders.length === 0);
    if (elders.length === 0) { grid.replaceChildren(); return; }
    const skills = [...new Set(elders.map((e) => e.skillId))].filter((id) => hiring.crew.elderSkills[id] !== undefined);
    skills.sort((a, b) => skillName(a).localeCompare(skillName(b)));
    grid.querySelectorAll('[data-wf-tip], .wf-elder-take, .wf-order-state').forEach((e) => tips?.clear(e));
    grid.replaceChildren(...skills.map(skillCard));
  };

  // ---- Help ---------------------------------------------------------------------------

  const openHelp = () => {
    const band = (head, lines) => `<div class="wf-band"><div class="wf-help-head">${esc(head)}</div>${lines.map((l) => `<p class="wf-help-p">${l}</p>`).join('')}</div>`;
    const t = (k, v) => esc(v === undefined ? getLangString(k) : templateLangString(k, v));
    const rows = Object.keys(model.CHAIR_BONUS).map((p) => `<tr><td>${esc(pathName(p))}</td><td class="text-right font-w600">${esc(bonusText(p))}</td></tr>`).join('');
    const html = `<div class="wf-help-body">
      ${band(getLangString('MOD_WF_HELP_ELDERS_RETIRE_HEAD'), [t('MOD_WF_HELP_ELDERS_RETIRE_1', { hours: `${onSkillHours()}` }), t('MOD_WF_HELP_ELDERS_RETIRE_2')])}
      ${band(getLangString('MOD_WF_HELP_ELDERS_CHAIR_HEAD'), [t('MOD_WF_HELP_ELDERS_CHAIR_1'), `<table class="wf-help-table"><tbody>${rows}</tbody></table>`, t('MOD_WF_HELP_ELDERS_CHAIR_2', { hours: `${model.CHAIR_GAP_MS / HOUR}` })])}
      ${band(getLangString('MOD_WF_HELP_ELDERS_TEACH_HEAD'), [t('MOD_WF_HELP_ELDERS_TEACH_1', { hours: `${traitModel.LESSON_MS / HOUR}`, max: `${traitModel.LESSONS_MAX}` }), t('MOD_WF_HELP_ELDERS_TEACH_2')])}
    </div>`;
    SwalLocale.fire({
      didRender: popupDidRender,
      title: getLangString('MOD_WF_ELDERS_TITLE'),
      width: '38rem',
      html,
      confirmButtonText: getLangString('MOD_WF_BUTTON_GOT_IT'),
      customClass: swalClass({ popup: 'wf-ui', confirmButton: 'btn btn-success m-1' }),
    });
  };

  // ---- The API other slices read -------------------------------------------------------

  const api = {
    /** elders-model retireCheck with the game's facts: { ok, needs, blocked, leftMs }. */
    check(folk) {
      return model.retireCheck(folk, facts(folk));
    },
    /** True for a Foreman at mastery 99: the card shows Retire (ready or not). */
    shown(folk) {
      return model.retireShown(folk, hiring.masteryLevelOf(folk));
    },
    /** The Retire popup: what is missing, or what the Elder will be and what goes back. */
    open,
    /**
     * Retires a Folk now, every rule asked again first (the popup may have stood open). Its gear goes back to the bank
     * as a firing's does; its room follows on the crew's folkFired. Returns { elder, seat } or { why } with why 'gone'
     * or the check's first failure.
     */
    retire(folk) {
      const now = hiring.crew.byId(folk?.id);
      if (now === undefined) return { why: 'gone' };
      const c = api.check(now);
      if (!c.ok) return { why: c.blocked ?? c.needs.find((n) => !n.ok)?.id ?? 'refused' };
      const lost = hiring.returnLoadout(now);
      const done = hiring.crew.retire(now.id, { lost });
      if (done === null) return { why: 'refused' };
      log(`${done.elder.name} retired from ${done.elder.skillId} (${done.seat})`);
      hiring.renderQueue.folks = true;
      markDirty();
      return done;
    },
    /** The Elder in a skill's chair and what it gives: { elderId, path, interval, wageRelief, masteryXP }, or undefined. */
    chairOf(skillId) {
      return hiring.crew.chairOf(skillId);
    },
    /**
     * A skill's teacher and the lessons it gives now: [{ teacher (the Elder), trait, slot }], the second (slot 2) from
     * Hiring 106; empty when it teaches nothing.
     */
    lessonsFor(skillId) {
      const s = hiring.crew.elderSkills[skillId];
      const teacher = s === undefined ? undefined : hiring.crew.elderById(s.teacher);
      if (teacher === undefined) return [];
      return lessonsOf(s).filter(([trait]) => typeof trait === 'string').map(([trait, slot]) => ({ teacher, trait, slot }));
    },
    /** The chair's bonus in the card's effect words, for tooltips ("Elder: -4% action time"), or ''. */
    chairText(skillId) {
      const c = hiring.crew.chairOf(skillId);
      return c === undefined ? '' : templateLangString('MOD_WF_ELDERS_CHAIR_LINE', { bonus: bonusText(c.path) });
    },
    bonusText,
    portraitOf,
    skillName,
    traitName,
    wire,
    unwire,
    render,
  };

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.elders = api;
    hiring.elderPortrait = portraitOf;
  });
  ctx.onCharacterLoaded(() => {
    ['elderRetired', 'elderChanged', 'elderLesson', 'folkAssigned', 'folkHired', 'folkFired', 'folkTrait', 'crewChanged'].forEach((name) => hiring.events.on(name, markDirty));
  });
  return api;
}
