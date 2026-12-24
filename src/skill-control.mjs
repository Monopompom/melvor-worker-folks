// The "Worker" control on every delegable skill's page: choose who works the
// skill (you or a Folk), see what the Folk is doing, stop the Folk. Game-facing.

const TEMPLATE_ID = 'wf-skill-control-template';
const EVENTS = ['crewChanged', 'folkAssigned', 'folkFired', 'folkHired', 'folkStarted', 'folkReleased', 'folkPromoted', 'folkPending', 'folkMoved', 'queueChanged'];

export function install(ctx, { swalClass, fireQuick, getHiring, isDisabled = () => false, popupDidRender, effectsFragment, tips, log }) {
  let hiring;
  /** skill → control root element */
  const controls = new Map();

  /** Where the control goes: { parent, after } — after the skill header when there is one. */
  const mountPointFor = (skill) => {
    // 1. Registered page (base game, expansions and mods that register a page).
    const pages = game.pages.allObjects.filter((p) => p.action === skill || (Array.isArray(p.skills) && p.skills.includes(skill)));
    // A skill shown on several pages (Magic: Combat and Alt. Magic) belongs to the one that is only about it.
    pages.sort((a, b) => (a.skills?.length ?? 0) - (b.skills?.length ?? 0));
    for (const page of pages) {
      const container = document.getElementById(page.containerID);
      if (container === null) continue;
      const header = container.querySelector(':scope > .skill-info') ?? container.querySelector(`skill-header[data-skill-id="${skill.id}"]`);
      return { parent: container, after: header };
    }
    // 2. A mod that inserts its own container: find its skill header anywhere.
    const header = document.querySelector(`skill-header[data-skill-id="${skill.id}"]`);
    if (header !== null) {
      const wrap = header.closest('.skill-info') ?? header;
      return { parent: wrap.parentElement, after: wrap };
    }
    // 3. Naming convention used by the base game containers.
    const byName = document.getElementById(`${skill.localID.toLowerCase()}-container`);
    return byName === null ? null : { parent: byName, after: null };
  };

  const mount = () => {
    const template = document.getElementById(TEMPLATE_ID);
    if (template === null) {
      console.error('[Worker Folks] skill control template missing');
      return;
    }
    let mounted = 0;
    for (const skill of hiring.delegableSkills) {
      if (controls.has(skill)) continue;
      const point = mountPointFor(skill);
      if (point === null) {
        log(`no page found for ${skill.id}; no worker control`);
        continue;
      }
      const root = document.importNode(template.content, true).firstElementChild;
      root.dataset.wfSkill = skill.id;
      if (point.after !== null) point.after.after(root);
      else point.parent.prepend(root);
      // A page without the game's padded `.content` (Cartography's map) put the box edge to edge: a `.content`
      // wrapper gives it the same responsive gutter as the other skill pages (scan B-10, build .112).
      if (root.closest('.content') === null) {
        const gutter = document.createElement('div');
        gutter.className = 'content wf-ctrl-gutter';
        root.before(gutter);
        gutter.append(root);
      }
      controls.set(skill, root);
      mounted += 1;
    }
    log(`worker controls mounted on ${mounted} skill page(s)`);
  };

  /** Modal: one tile per choice (You + every Folk), up to three per row, popup hugs the tiles; one column on phones. */
  const openWorkerModal = (skill) => {
    const holder = hiring.crew.bySkill(skill.id);
    const pending = hiring.pendingFor(skill);
    const shown = pending === undefined ? holder : pending ?? undefined;
    const root = document.createElement('div');
    root.className = 'wf-worker-grid';
    const options = hiring.workerOptions(skill);
    // Every Folk on your hex said "On your hex (Grasslands)" on its own tile: when all share one place, once over them.
    const wheres = options.map((o) => o.lines.find((l) => l?.kind === 'where')?.text ?? '');
    const sharedWhere = options.length > 1 && wheres[0] !== '' && wheres.every((w) => w === wheres[0]) ? wheres[0] : '';
    const tile = ({ media, title, lines = [], gear, active = false, disabled = false, why = '', onClick }) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `wf-worker-tile${active ? ' wf-worker-tile-active' : ''}`;
      // Unavailable stays focusable (aria-disabled, not disabled): greyed, its reason on hover and, when pressed, in a
      // toast, never written on the tile. The chosen tile says so beyond its colour (scan C-34, build .112).
      if (disabled) {
        b.setAttribute('aria-disabled', 'true');
        if (why !== '') tips?.set(b, why);
      }
      if (active) b.setAttribute('aria-current', 'true');
      // The portrait beside the name only; every other line takes the tile's whole width (the UI review, 7 Dec 2026).
      const top = document.createElement('div');
      top.className = 'wf-worker-top';
      const img = document.createElement('img');
      img.className = 'wf-worker-portrait';
      img.src = media;
      img.alt = '';
      const head = document.createElement('div');
      head.className = 'font-w700 wf-worker-name';
      head.textContent = title;
      top.append(img, head);
      b.append(top);
      // The tier's effects are the same on every Folk of a tier and written on its card: the name's tooltip holds them.
      const effects = lines.find((l) => l?.kind === 'effects');
      if (effects !== undefined) tips?.set(head, effects.effects.map((e) => `${e.before}${e.value}${e.after}`));
      // A tile that can't be picked shrinks to its name and one line, its status and where it is.
      let shownLines = lines.filter((l) => l?.kind !== 'effects');
      // Where every Folk stands, when it is the same for all, is said once over the tiles (sharedWhere), not on each.
      if (sharedWhere !== '') shownLines = shownLines.filter((l) => l?.kind !== 'where');
      if (disabled) {
        const status = lines.find((l) => l?.kind === 'status');
        const where = sharedWhere === '' ? lines.find((l) => l?.kind === 'where') : undefined;
        const refusal = lines.find((l) => l?.kind === 'refusal');
        shownLines = status === undefined ? [] : [{
          cls: status.cls,
          tip: refusal?.tip || undefined,
          segments: [{ icon: status.icon, text: status.text },
            ...(refusal === undefined ? [] : [{ text: `${getLangString('MOD_WF_DOT_SEP')}${refusal.text}`, cls: 'text-warning font-w400' }]),
            ...(where === undefined ? [] : [{ text: `${getLangString('MOD_WF_DOT_SEP')}${where.text}`, cls: 'wf-subtle font-w400' }])],
        }];
      }
      const text = document.createElement('div');
      text.className = 'wf-worker-text';
      for (const line of shownLines) {
        const entry = typeof line === 'string' ? { text: line } : line;
        if (Array.isArray(entry.badges)) {
          const row = document.createElement('div');
          row.className = 'wf-worker-line wf-worker-badges';
          for (const badge of entry.badges) {
            const span = document.createElement('span');
            span.className = badge.cls;
            span.textContent = badge.text;
            row.append(span);
          }
          text.append(row);
          continue;
        }
        if (Array.isArray(entry.effects)) {
          const row = document.createElement('div');
          row.className = 'wf-worker-line wf-effects wf-subtle';
          row.append(effectsFragment(entry.effects));
          text.append(row);
          continue;
        }
        const segments = Array.isArray(entry.segments) ? entry.segments : (entry.text ? [{ icon: entry.icon, text: entry.text }] : []);
        if (segments.length === 0) continue;
        const s = document.createElement('small');
        s.className = `d-block wf-worker-line ${entry.cls ?? ''}`.trim();
        for (const seg of segments) {
          if (seg.icon) {
            const icon = document.createElement('img');
            icon.className = 'wf-line-icon';
            icon.src = seg.icon;
            icon.alt = '';
            s.append(icon);
          }
          if (seg.text && seg.cls) {
            const span = document.createElement('span');
            span.className = seg.cls;
            span.textContent = seg.text;
            s.append(span);
          } else if (seg.text) s.append(document.createTextNode(seg.text));
        }
        if (entry.tip !== undefined) tips?.set(s, entry.tip);
        text.append(s);
      }
      // What the Folk wears, as one short line like the card's Gear button: "Gear 13/15", then "1 ran out" in amber
      // (build .74; the row of 20px item icons was too small to read). Nothing when the Folk wears nothing.
      if (!disabled && gear !== undefined && gear.filled > 0) {
        const s = document.createElement('small');
        s.className = 'd-block wf-worker-line wf-subtle';
        s.textContent = templateLangString('MOD_WF_BUTTON_GEAR_COUNT', { filled: `${gear.filled}`, open: `${gear.open}` });
        if (gear.out.length > 0) {
          const out = document.createElement('span');
          out.className = 'text-warning font-w600';
          out.textContent = `${getLangString('MOD_WF_DOT_SEP')}${templateLangString('MOD_WF_TILE_GEAR_OUT', { count: `${gear.out.length}` })}`;
          s.append(out);
        }
        text.append(s);
      }
      if (text.childElementCount > 0) b.append(text);
      b.onclick = () => {
        if (disabled) {
          if (why !== '') game.notifications.createErrorNotification('wf-worker-pick', why);
          return;
        }
        onClick();
        Swal.close();
      };
      root.append(b);
    };
    tile({
      media: skill.media,
      title: getLangString('MOD_WF_CTRL_YOU'),
      lines: [getLangString('MOD_WF_CTRL_YOU_LINE')],
      active: shown === undefined,
      onClick: () => hiring.setWorker(skill, null),
    });
    options.forEach((opt) => tile({
      media: (() => { const f = hiring.crew.byId(opt.id); return f === undefined ? hiring.portrait(opt.tier) : hiring.portraitOf(f); })(),
      title: templateLangString('MOD_WF_NAME_PAREN', { name: opt.name, detail: hiring.roleName(opt.tier) }),
      lines: opt.lines,
      gear: (() => { const f = hiring.crew.byId(opt.id); return f === undefined ? undefined : hiring.loadout?.summary(f); })(),
      active: shown !== undefined && opt.id === shown.id,
      disabled: !opt.available,
      why: opt.why,
      onClick: () => hiring.setWorker(skill, opt.id),
    }));
    if (options.length === 0) {
      // No Folk hired yet: a tile-shaped hint beside "You" until the first hire, with the way to the Shop (scan B-07, C-05, build .112).
      const none = document.createElement('div');
      none.className = 'wf-worker-none';
      const line = document.createElement('div');
      line.textContent = getLangString('MOD_WF_CTRL_NO_FOLKS');
      const shop = document.createElement('button');
      shop.type = 'button';
      shop.className = 'btn btn-outline-info';
      shop.textContent = getLangString('MOD_WF_BUTTON_OPEN_SHOP');
      shop.onclick = () => { Swal.close(); hiring.openShop(); };
      none.append(line, shop);
      root.append(none);
    }
    // Columns: up to three, never more than there are tiles, so the popup hugs the grid (build .52, user report:
    // on a ~960px window two columns sat left with an empty third on the right). The CSS picks 3, 2 or 1 by width.
    const n = root.childElementCount;
    root.style.setProperty('--wf-cols3', `${Math.max(1, Math.min(n, 3))}`);
    root.style.setProperty('--wf-cols2', `${Math.max(1, Math.min(n, 2))}`);
    // Save as plan (round 5): the whole crew as it works now, in the Crew plans popup with its name field ready. Under
    // the tiles across the grid, so it never adds a column.
    if (options.length > 0 && hiring.plans !== undefined) {
      const foot = document.createElement('div');
      foot.className = 'wf-worker-foot';
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'btn btn-outline-info';
      save.textContent = getLangString('MOD_WF_CTRL_SAVE_PLAN');
      tips?.set(save, getLangString('MOD_WF_CTRL_SAVE_PLAN_TIP'));
      save.onclick = () => { Swal.close(); setTimeout(() => hiring.plans.open(), 0); };
      foot.append(save);
      root.append(foot);
    }
    // No net GP/h on the tiles: said once, over them, not on every tile (round 2 finding).
    let netWhy = '';
    try { netWhy = options.length > 0 ? hiring.profitWhy?.(skill) ?? '' : ''; } catch (err) { log('net hint failed', err); }
    if (netWhy !== '') {
      const hint = document.createElement('p');
      hint.className = 'wf-worker-hint';
      hint.textContent = netWhy;
      root.prepend(hint);
    }
    if (sharedWhere !== '') {
      const hint = document.createElement('p');
      hint.className = 'wf-worker-hint';
      hint.textContent = templateLangString('MOD_WF_CTRL_ALL_WHERE', { where: sharedWhere });
      root.prepend(hint);
    }
    fireQuick({
      didRender: popupDidRender,
      title: templateLangString('MOD_WF_CTRL_PICK_TITLE', { skill: hiring.skillName(skill) }),
      html: root,
      showConfirmButton: false,
      showCloseButton: true,
      // A tile's tooltip shown when the popup closes under the pointer would stay: the gone tiles' tooltips go with it.
      didClose: () => tips?.sweep(),
      customClass: swalClass({ popup: 'wf-worker-popup wf-ui wf-tool' }),
    });
  };

  const renderOne = (skill, root) => {
    const q = (key) => root.querySelector(`[data-wf="${key}"]`);
    const holder = hiring.crew.bySkill(skill.id);
    const pending = hiring.pendingFor(skill); // Folk | null (you, at next start) | undefined
    const shown = pending === undefined ? holder : pending ?? undefined;
    const working = holder !== undefined && hiring.delegated.has(skill);
    const icon = q('icon');
    if (icon.getAttribute('src') !== hiring.media) icon.src = hiring.media;

    const button = q('folk-button');
    const who = shown === undefined ? getLangString('MOD_WF_CTRL_YOU') : templateLangString('MOD_WF_NAME_PAREN', { name: shown.name, detail: hiring.roleName(shown.tier) });
    const shownPortrait = shown === undefined ? '' : hiring.portraitOf(shown);
    const buttonKey = `${who}|${shownPortrait}`;
    if (button.dataset.wfKey !== buttonKey) {
      button.dataset.wfKey = buttonKey;
      button.replaceChildren();
      if (shown !== undefined) {
        const img = document.createElement('img');
        img.className = 'wf-ctrl-portrait mr-1';
        img.alt = '';
        img.src = shownPortrait;
        button.append(img);
      }
      button.append(document.createTextNode(who));
      // The caret is decoration; the label says what the button does and that it opens a picker (scan C-33, C-34).
      const caret = document.createElement('span');
      caret.setAttribute('aria-hidden', 'true');
      caret.textContent = ' ▾';
      button.append(caret);
      button.setAttribute('aria-label', templateLangString('MOD_WF_CTRL_BUTTON_LABEL', { name: who }));
      button.setAttribute('aria-haspopup', 'dialog');
    }
    button.onclick = () => openWorkerModal(skill);

    // "N of M Shift Slots in use", its own piece that never splits and never takes the status colour (scan B-09, B-22).
    const slots = templateLangString('MOD_WF_CTRL_SLOTS', { used: `${hiring.slotsUsed}`, slots: `${hiring.shiftSlots}` });
    let status;
    let statusTip = '';
    let tone = 'wf-subtle';
    let showSlots = true;
    let goto = false;
    if (holder === undefined && pending === undefined && hiring.highestLicence === null) {
      // Before the first licence: what the box is for and where to start, no "Shift Slots 0/0" (scan C-04, build .112).
      status = getLangString('MOD_WF_CTRL_NO_LICENCE');
      showSlots = false;
      goto = true;
    } else if (pending === null) {
      status = templateLangString('MOD_WF_CTRL_PENDING_YOU', { name: holder?.name ?? '?' });
      tone = 'text-warning font-w600';
    } else if (pending !== undefined) {
      const from = pending.skillId === null ? '' : hiring.skillName(pending.skillId);
      status = templateLangString('MOD_WF_CTRL_PENDING', { name: pending.name, skill: from });
      tone = 'text-warning font-w600';
    } else if (holder === undefined) status = '';
    // Steady states leave the name out: the Worker button beside the line shows it (the UI review, 7 Dec 2026).
    // The handovers above keep theirs, as they name another Folk.
    else if (!working && hiring.struck(holder)) {
      // A striking or resting Folk isn't ready to work (build .81: the box said "ready" through the whole strike).
      status = templateLangString('MOD_WF_CTRL_STRIKE', { name: holder.name });
      tone = 'text-danger font-w600';
      goto = true; // the line sends the player to the Hiring page: a link there (scan B-37)
    } else if (!working && holder.cooldownTicks > 0) {
      // "Cooling down" in blue with the time left, as the card and the popup tile (scan B-02, C-17, build .112).
      status = templateLangString('MOD_WF_CTRL_RESTING', { name: holder.name, time: hiring.cooldownLeft(holder) });
      tone = 'wf-text-cooldown font-w600';
    } else if (!working && hiring.refusalLine(holder, skill).text !== '') {
      // Not qualified yet, or refused where it stands (Voyage): idle with the reason, in amber, never "start any action".
      // Short, the whole reason in the line's tooltip (the box repeated the Folk's name inside Voyage's long reason).
      const line = hiring.refusalLine(holder, skill);
      status = templateLangString('MOD_WF_CTRL_REFUSED', { name: holder.name, reason: line.text });
      statusTip = line.tip;
      tone = 'text-warning font-w600';
    } else if (!working && hiring.idleWhy(holder) !== '') {
      // Every Shift Slot taken, or stopped by the mod (haul full): the start would be refused, so not "start any
      // action" but why, in amber, beside the skill's own start button (round 2 finding: only a toast said so).
      status = templateLangString('MOD_WF_CTRL_REFUSED', { name: holder.name, reason: hiring.idleWhy(holder) });
      // All of its list in stock is how it should be, no warning.
      tone = hiring.keep?.allFull(holder) === true ? 'font-w600' : 'text-warning font-w600';
    } else if (!working) {
      // Ready to work is news, not a footnote: normal text, not muted (build .55); "idle" like the card (B-38).
      status = templateLangString('MOD_WF_CTRL_READY', { name: holder.name });
      tone = 'font-w600';
    }
    else if (hiring.debtText(holder) !== null) {
      const d = hiring.debtText(holder);
      status = templateLangString(d.loyal ? 'MOD_WF_CTRL_DEBT_LOYAL' : 'MOD_WF_CTRL_DEBT', { name: holder.name, amount: d.short, minutes: d.minutes });
      tone = 'text-warning font-w600';
    } else {
      const action = hiring.currentActionName(skill);
      const change = hiring.keepView?.changeText(holder) ?? '';
      // A changeover is paid work in a Shift Slot, never "Idle"; blue, as in the Folk's stock list and its hour's bar.
      if (change !== '') status = change;
      else status = action === null
        ? templateLangString('MOD_WF_CTRL_WORKING', { name: holder.name })
        : templateLangString('MOD_WF_CTRL_WORKING_ON', { name: holder.name, action });
      tone = `${change !== '' ? 'text-info' : 'text-success'} font-w600`;
    }
    const statusEl = q('status');
    const parts = [];
    if (status !== '') parts.push(document.createTextNode(status));
    if (showSlots) {
      const piece = document.createElement('span');
      piece.className = 'wf-ctrl-slots wf-subtle font-w400';
      // The space stays outside the no-wrap piece: a long status (German, 375px) can then end its line there
      // and put "· 0 of 11 …" on the next, instead of pushing it past the card's edge (build .369).
      const sep = getLangString('MOD_WF_DOT_SEP');
      const spaced = sep !== sep.trimStart();
      piece.textContent = status === '' || !spaced ? slots : `${sep.trimStart()}${slots}`;
      if (status !== '' && spaced) parts.push(document.createTextNode(' '));
      else if (status !== '') {
        // The Japanese dot has no space and may not start a line: it stays with the status and the line can end after
        // it. Inside the no-wrap piece it tore the status's last character off onto the next line.
        const dot = document.createElement('span');
        dot.className = 'wf-subtle font-w400';
        dot.textContent = sep;
        parts.push(dot, document.createElement('wbr'));
      }
      parts.push(piece);
    }
    const key = JSON.stringify([status, showSlots ? slots : '', tone]);
    if (statusEl.dataset.wfKey !== key) {
      statusEl.dataset.wfKey = key;
      statusEl.replaceChildren(...parts);
      statusEl.className = `mr-3 my-1 ${tone}`;
    }
    tips?.set(statusEl, statusTip);
    const gotoEl = q('goto');
    if (gotoEl !== null) {
      gotoEl.classList.toggle('d-none', !goto);
      if (gotoEl.textContent !== getLangString('MOD_WF_CTRL_HIRING_PAGE')) gotoEl.textContent = getLangString('MOD_WF_CTRL_HIRING_PAGE');
      gotoEl.onclick = () => hiring.openPage();
    }

    // The Folk's recipe queue, "Queue 1/3", on the skills whose recipe it can switch.
    const queueEl = q('queue');
    if (queueEl !== null) {
      const qv = pending === undefined ? hiring.queue?.buttonView(skill) ?? null : null;
      queueEl.classList.toggle('d-none', qv === null);
      if (qv !== null) {
        if (queueEl.textContent !== qv.label) queueEl.textContent = qv.label;
        queueEl.setAttribute('aria-haspopup', 'dialog');
        queueEl.onclick = () => hiring.queue?.open(qv.folk);
      }
    }

    // What it keeps in stock, "Keep in stock 2/3", on the skills that make one known item an action.
    const keepEl = q('keep');
    if (keepEl !== null) {
      const kv = pending === undefined ? hiring.keepView?.buttonView(skill) ?? null : null;
      keepEl.classList.toggle('d-none', kv === null);
      if (kv !== null) {
        if (keepEl.textContent !== kv.label) keepEl.textContent = kv.label;
        keepEl.setAttribute('aria-haspopup', 'dialog');
        keepEl.onclick = () => hiring.keepView?.open(kv.folk);
      }
    }

    // A Folk that waits to keep its goods in stock starts by itself: Stop ends that too.
    const waits = holder !== undefined && !working && (hiring.keep?.stateOf(holder) ?? null) !== null;
    const stop = q('stop');
    stop.classList.toggle('d-none', !working && !waits);
    if (stop.textContent !== getLangString('MOD_WF_BUTTON_STOP')) stop.textContent = getLangString('MOD_WF_BUTTON_STOP');
    stop.onclick = () => { if (holder !== undefined) hiring.stopFolk(holder); };
  };

  const drawAll = () => controls.forEach((root, skill) => renderOne(skill, root));
  /** Offline nobody sees the boxes: the events only mark them, and the timer below draws them once back online. */
  let heldOffline = false;
  const renderAll = () => {
    if (!game._isInOnlineLoop) { heldOffline = true; return; }
    heldOffline = false;
    drawAll();
  };

  ctx.onCharacterLoaded(() => {
    if (isDisabled()) return;
    hiring = getHiring();
    mount();
    drawAll();
    EVENTS.forEach((name) => hiring.events.on(name, renderAll));
    // Debt has no event of its own per action (build .81): the box showed "is working on" for a whole debt episode.
    // Re-render a skill's box after each action while its Folk owes wages (the minutes count down), and once more on
    // the action that clears the debt. Deferred, so the payroll listener on the same event has charged first.
    const owing = new Set();
    hiring.events.on('folkActionDone', ({ skill, folk, offline }) => {
      if (offline || folk === undefined) return;
      queueMicrotask(() => {
        const inDebt = folk.debt > 0 || folk.onStrike;
        if (!inDebt && !owing.has(skill)) return;
        if (inDebt) owing.add(skill);
        else owing.delete(skill);
        const root = controls.get(skill);
        if (root !== undefined) renderOne(skill, root);
      });
    });
    hiring.events.on('folkStruck', renderAll);
    // A working Folk's stock list: its count, and the changeover that starts or ends.
    hiring.events.on('keepChanged', renderAll);
    // A cooling-down Folk's time left counts down in the box (build .112), an idle one's reason follows the Shift Slots:
    // its open page redraws once a second, and only the line that changed is written.
    setInterval(() => {
      if (heldOffline && game._isInOnlineLoop) renderAll();
      const open = game.openPage;
      controls.forEach((root, skill) => {
        const holder = hiring.crew.bySkill(skill.id);
        // An idle Folk's line follows the Shift Slots too (one bought in the Shop, a Folk stopped on another page).
        // A changeover's time left counts down as well, though its Folk works.
        if (holder === undefined || (!(holder.cooldownTicks > 0) && hiring.delegated.has(skill) && hiring.keep?.stateOf(holder) !== 'changing')) return;
        if (open !== undefined && !(open.action === skill || open.skills?.includes?.(skill))) return;
        renderOne(skill, root);
      });
    }, 1000);
  });
}
