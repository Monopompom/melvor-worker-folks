// Stop all, Restart all, Restock all and Settle all: four buttons under the Overview's At work list (build .218, joint
// order round 2). Each does for the whole crew what a card's own button does for one Folk, through the same code:
// stopFolk, the room's start and Restock, payroll's settle. Stop and Restart act at once (Restart all undoes Stop
// all: each skill starts again on what its Folk last started on); Restock all and Settle all show their bill first.
// Nothing goes in the save. Game-facing; the rules are in bulk-model.mjs.

export function install(ctx, { swalClass, popupParts, getHiring, model, time, popupDidRender, tips, log, numbers }) {
  let hiring;
  /** Called once a bulk action has run (the Overview redraws). */
  let after = () => {};
  ctx.onModsLoaded(() => { hiring = getHiring(); });

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const notify = (kind, text) => {
    const n = hiring.game.notifications;
    if (kind === 'success') n.createSuccessNotification('worker_folks:bulk', text, hiring.media);
    else if (kind === 'error') n.createErrorNotification('worker_folks:bulk', text);
    else n.createInfoNotification('worker_folks:bulk', text, hiring.media);
  };
  /** "Ingrid stopped." for one, "3 Folks stopped." for more. */
  const done = (key, folks) => (folks.length === 1
    ? templateLangString(`${key}_ONE`, { name: folks[0].name })
    : templateLangString(key, { count: `${folks.length}` }));
  const names = (folks) => folks.map((f) => f.name).join(getLangString('MOD_WF_LIST_SEP'));
  const room = () => hiring.room;
  /**
   * A bill's rows in a band, read from the left as the While you were away popup (the user, 17 Dec 2026: centred rows
   * put each portrait somewhere else): the portrait, the name, then the amount or reason, all starting in one column
   * across the full band, a rule between rows. `rows` are { folk, value (a node or text), cls }; a row with no Folk
   * (the total) leaves the portrait cell empty.
   */
  const rowsTable = (rows) => {
    const table = el('table', 'wf-bulk-table wf-bulk-rows');
    for (const { folk, label, value, cls = '', valueCls = '' } of rows) {
      const tr = el('tr', cls);
      const pic = el('td', 'wf-bulk-face');
      const face = folk === undefined ? null : popupParts.face(hiring.portraitOf?.(folk), { small: true });
      if (face !== null) pic.append(face);
      const value_ = el('td', `wf-bulk-value ${valueCls}`.trim());
      value_.append(value);
      tr.append(pic, el('td', 'wf-bulk-name', label ?? folk.name), value_);
      table.append(tr);
    }
    return table;
  };
  /** The "can't" part of a bill: a Folk and its reason a row, in an amber-edged band. */
  const whyBand = (rowsOf) => {
    const band = popupParts.band('wf-band-warn');
    band.append(rowsTable(rowsOf.map(({ folk, why }) => ({ folk, value: why, valueCls: 'wf-subtle' }))));
    return band;
  };

  const rowOf = (folk) => {
    const skill = hiring.skillOf(folk);
    const working = skill !== undefined && hiring.delegated.has(skill);
    return {
      folk,
      skill,
      working,
      waiting: !working && (hiring.keep?.stateOf(folk) ?? null) !== null,
      hasSkill: skill !== undefined,
      // May start now: not on strike or cooldown, its skill free (not yours) and nothing refusing it there.
      available: skill !== undefined && !working && !skill.isActive && hiring.folkAvailable(folk)
        && (hiring.workRefusal(folk, skill) === '' || (hiring.keep?.running(folk) === true && hiring.keep.refusal(folk).text === '')),
      onStrike: folk.onStrike === true,
      ownStock: room()?.usesStock(folk) === true,
      onHaul: room()?.onHaul(folk) === true,
      // A gathering skill (Fishing, Woodcutting…) has no recipe costs: there is nothing to restock it with.
      noInputs: skill !== undefined && typeof skill.getCurrentRecipeCosts !== 'function',
    };
  };
  const rows = () => hiring.crew.all.map(rowOf);

  /** What the buttons show: counts, and whether Restock all and Settle all have a place at all. */
  const view = () => {
    const all = rows();
    const c = model.counts(all);
    return {
      ...c,
      // Restock all only once some Folk's stock can be filled; Settle all only while wages are on.
      showRestock: all.some(model.restockable),
      showSettle: hiring.payroll?.enabled !== false,
    };
  };

  // ---- Stop all, Restart all: at once ----

  const stopAll = () => {
    const stopped = [];
    for (const r of rows()) {
      if (!r.working && !r.waiting) continue;
      try { hiring.stopFolk(r.folk, { evenStunned: true }); } catch (err) { log('stop all: stop failed', r.folk.name, err); }
      if (!hiring.delegated.has(r.skill)) stopped.push(r.folk);
    }
    if (stopped.length > 0) notify('info', done('MOD_WF_BULK_STOPPED', stopped));
    log(`stop all: ${stopped.length} stopped`);
  };

  const restartAll = () => {
    const started = [];
    const misses = [];
    for (const r of rows()) {
      if (r.working || r.waiting || !r.hasSkill || !hiring.folkAvailable(r.folk)) continue;
      const why = room()?.startFolk(r.folk, hiring.lastPick?.(r.skill) ?? null) ?? 'notStarted';
      if (why === '') started.push(r.folk);
      // Nothing to work now, but goods to keep in stock: it waits for them and starts by itself.
      else if (hiring.keep?.waits(r.folk, why) === true && why !== 'noSlot') started.push(r.folk);
      // Its own stock is empty: that is why, and its card holds the Restock.
      else misses.push({ why: why === 'notStarted' && room()?.isDry(r.folk) === true ? 'dry' : why, name: r.folk.name, folk: r.folk });
    }
    if (misses.length === 0) {
      if (started.length > 0) notify('success', done('MOD_WF_BULK_STARTED', started));
    } else {
      // Some stayed idle: who and why in a popup, never a toast that goes by unread (round 2). Laid out as Settle all's
      // "Can't settle:": a head, then a band of one row a Folk, the name flush right and its reason flush left.
      const body = el('div', 'text-center wf-help-body wf-bulk');
      if (started.length > 0) body.append(line(done('MOD_WF_BULK_STARTED', started), 'font-w600 text-success wf-part-note'));
      body.append(popupParts.head(getLangString('MOD_WF_BULK_RESTART_LEFT_HEAD')));
      const grouped = model.byReason(misses).flatMap(([why]) => misses.filter((m) => m.why === why));
      body.append(whyBand(grouped.map((m) => ({ folk: m.folk, why: getLangString(`MOD_WF_BULK_RESTART_WHY_${m.why}`) }))));
      SwalLocale.fire({
        didRender: popupDidRender,
        title: getLangString('MOD_WF_BULK_RESTART'),
        width: '38rem',
        html: body,
        // A popup that only tells: closed with the help popups' "Got it".
        confirmButtonText: getLangString('MOD_WF_BUTTON_GOT_IT'),
        customClass: swalClass(),
      });
    }
    log(`restart all: ${started.length} started, ${misses.length} not`);
  };

  // ---- Restock all, Settle all: the bill first ----

  /** Each Folk's Restock in crew order, every later one reading the bank the earlier ones left. */
  const restockBill = () => {
    const bank = model.runningBank((id) => hiring.game.bank.getQty(hiring.game.items.getObjectByID(id)));
    const fill = [];
    const left = [];
    for (const r of rows()) {
      if (!r.ownStock || r.onHaul || !r.hasSkill) continue;
      // Each one left out with its own reason: a full room, an item the bank is short of, or a skill that takes nothing.
      if (r.noInputs) { left.push({ folk: r.folk, why: 'inputs', skill: r.skill }); continue; }
      const plan = room().restockPlanOf(r.folk, bank.qty);
      if (plan === undefined || plan.actions === 0) { left.push({ folk: r.folk, why: (plan?.short ?? null) === null ? 'full' : 'bank', item: plan?.short }); continue; }
      plan.items.forEach(({ itemId, qty }) => bank.take(itemId, qty));
      fill.push({ folk: r.folk, actions: plan.actions, ms: plan.ms, items: plan.items.map(({ itemId, qty }) => ({ id: itemId, qty })) });
    }
    return { fill, left, total: model.mergeItems(fill.map((f) => f.items)) };
  };

  const line = (text, cls = '') => el('div', `wf-bulk-line ${cls}`.trim(), text);
  // Under 0.1 h the time is said in whole minutes ("+4 min"), never "+<0.1 h", which read as two signs in a row.
  const workTime = (ms) => {
    const h = ms / 3_600_000;
    if (h > 0 && h < 0.1) return templateLangString('MOD_WF_BULK_RESTOCK_MIN', { minutes: `${Math.max(1, Math.ceil(ms / 60_000))}` });
    return templateLangString('MOD_WF_BULK_RESTOCK_TIME', { hours: time.hoursText(h) });
  };

  // A bill that can change while it is open (watch) is asked again this often; it is drawn again only when it changed.
  const WATCH_MS = 500;

  const confirm = ({ title, body, go, ok, onConfirm, watch }) => {
    let timer;
    const clearTips = () => Swal.getHtmlContainer()?.querySelectorAll('[data-wf-item], [data-wf-exact]').forEach((e) => tips?.clear(e));
    SwalLocale.fire({
      didRender: popupDidRender,
      title,
      width: '38rem',
      html: body,
      showCancelButton: true,
      focusCancel: !ok,
      confirmButtonText: go,
      cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
      customClass: swalClass(),
      didOpen: () => {
        room()?.tipTiles?.(Swal.getHtmlContainer());
        tipExact(Swal.getHtmlContainer());
        if (!ok) { const b = Swal.getConfirmButton(); if (b) b.disabled = true; }
        if (typeof watch === 'function') {
          timer = setInterval(() => {
            try {
              // Another popup fired over this one: stop watching, never draw into it.
              const box = Swal.getHtmlContainer();
              if (!Swal.isVisible() || !box?.querySelector('.wf-bulk')) { clearInterval(timer); return; }
              const next = watch();
              if (next === null) return;
              clearTips();
              box.replaceChildren(next.body);
              room()?.tipTiles?.(box);
              tipExact(box);
              const b = Swal.getConfirmButton();
              if (b) b.disabled = !next.ok;
            } catch (err) {
              clearInterval(timer);
              log('bulk bill refresh failed', err);
            }
          }, WATCH_MS);
        }
      },
      // A tile's tooltip shown as the popup closes would stay on screen once its tile is gone.
      willClose: () => { clearInterval(timer); clearTips(); },
    }).then((result) => {
      if (!result.isConfirmed) return;
      try { onConfirm(); } catch (err) { log('bulk confirm failed', err); }
      hiring.renderQueue.folks = true;
      after();
    });
  };

  const restockBody = (bill) => {
    const body = el('div', 'text-center wf-help-body wf-bulk');
    if (bill.fill.length === 0) body.append(line(getLangString('MOD_WF_BULK_RESTOCK_NOTHING'), 'wf-subtle'));
    else {
      // What leaves the bank in one band, then each Folk's share of work beside its portrait in another.
      body.append(popupParts.head(getLangString('MOD_WF_BULK_RESTOCK_HEAD')));
      const tiles = popupParts.band();
      tiles.innerHTML = room().itemTiles(bill.total, { small: true });
      body.append(tiles);
      const work = popupParts.band('wf-part-list');
      // A name bold, a time bold blue, as message popups write them.
      for (const f of bill.fill) {
        const time = esc(workTime(f.ms));
        const text = richLine('MOD_WF_BULK_RESTOCK_LINE', { name: `<span class="font-w600">${esc(f.folk.name)}</span>`, time: `<span class="font-w600 text-info">${time}</span>` });
        work.append(popupParts.faceRow(hiring.portraitOf?.(f.folk), text, { small: true }));
      }
      body.append(work);
    }
    // Who is left out, a row each with its reason; amber only where the bank is short, the one thing to act on.
    if (bill.left.length > 0) {
      body.append(popupParts.head(getLangString('MOD_WF_BULK_RESTOCK_LEFT_HEAD')));
      const left = popupParts.band('wf-part-list');
      for (const r of bill.left) {
        const text = templateLangString(`MOD_WF_BULK_RESTOCK_WHY_${r.why}`, {
          name: r.folk.name,
          item: hiring.game.items.getObjectByID(r.item)?.name ?? r.item ?? '',
          skill: r.skill === undefined ? '' : hiring.skillName(r.skill),
        });
        left.append(popupParts.faceRow(hiring.portraitOf?.(r.folk), line(text, r.why === 'bank' ? 'text-warning' : ''), { small: true }));
      }
      body.append(left);
    }
    return body;
  };

  const restockAll = () => {
    let bill = restockBill();
    confirm({
      title: getLangString('MOD_WF_BULK_RESTOCK'),
      body: restockBody(bill),
      go: getLangString('MOD_WF_BUTTON_RESTOCK'),
      ok: bill.fill.length > 0,
      // A queue moved on to another recipe, or a Folk came or went: the bill is drawn again. Amounts alone, which move
      // with every action, leave it standing.
      watch: () => {
        const next = restockBill();
        if (model.billKey(next) === model.billKey(bill)) return null;
        bill = next;
        return { body: restockBody(bill), ok: bill.fill.length > 0 };
      },
      onConfirm: () => {
        // Each Folk's own Restock, capped at the bill's actions: the bank may have changed while the popup was open. A
        // Folk let go meanwhile is left out.
        const still = bill.fill.filter((f) => hiring.crew.all.includes(f.folk));
        // The bill may be up to one refresh old: a Folk on other ingredients by now than it showed takes nothing.
        const sameItems = (f) => model.sameItems(f.items, room().restockPlanOf(f.folk)?.items ?? []);
        const filled = still.filter((f) => sameItems(f) && room().restockResult(f.folk, f.actions, { quiet: true }).ok).map((f) => f.folk);
        if (filled.length > 0) notify('success', done('MOD_WF_BULK_RESTOCKED', filled));
        if (filled.length < still.length) notify('error', templateLangString('MOD_WF_BULK_RESTOCK_FAILED', { names: names(still.map((f) => f.folk).filter((f) => !filled.includes(f))) }));
        log(`restock all: ${filled.length} of ${bill.fill.length}`);
      },
    });
  };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  /**
   * A price as the cards write it: the currency's icon, then the amount bold amber in short form ("[GP] 2.9M + [SC]
   * 12"), the exact sum in its tooltip (the card said 2.9M where this popup said 2,905,000).
   */
  const amountHtml = (parts) => Object.entries(parts).map(([id, amount]) => {
    const c = hiring.game.currencies.getObjectByID(id);
    const icon = c?.media ? `<img class="skill-icon-xs mr-1" src="${esc(c.media)}" alt="${esc(c.name)}">` : '';
    const whole = Math.ceil(amount);
    const short = numbers?.shortNumber(whole) ?? numberWithCommas(whole);
    const exact = numberWithCommas(whole);
    const tip = short === exact ? '' : ` data-wf-exact="${esc(exact)}" tabindex="0"`;
    return `<span class="text-nowrap">${icon}<span class="font-w600 text-warning"${tip}>${esc(short)}</span>${c?.media ? '' : ` ${esc(c?.name ?? id)}`}</span>`;
  }).join(' + ');
  /** The exact sum as the tooltip of every short amount under `box`. */
  const tipExact = (box) => box?.querySelectorAll('[data-wf-exact]').forEach((e) => tips?.set(e, e.dataset.wfExact));
  /** A line from a language string whose values are HTML (names bold, prices as above); the string itself is escaped. */
  const richLine = (key, values, cls = '') => {
    const e = el('div', `wf-bulk-line ${cls}`.trim());
    const marks = Object.keys(values).map((k, i) => [k, `\u0001${i}\u0001`]);
    let text = esc(templateLangString(key, Object.fromEntries(marks)));
    marks.forEach(([k, m]) => { text = text.split(m).join(values[k]); });
    e.innerHTML = text;
    return e;
  };

  /** Who Settle all pays now, in crew order, and who it can't; `key` changes whenever the bill would read differently. */
  const settleBill = () => {
    const payroll = hiring.payroll;
    const strikers = rows().filter((r) => r.onStrike).map((r) => r.folk);
    // Only what can be paid now: demands met, nothing refusing it (Voyage: you stand by the Folk), the money there.
    const open = strikers.filter((f) => payroll.canSettle(f) && hiring.refusal('staff', { action: 'settle', folk: f }) === '');
    const parts = new Map(open.map((f) => [f, payroll.settlementOf(f).parts]));
    const { pay } = model.payable(open.map((f) => ({ key: f, parts: parts.get(f) })), (id) => hiring.game.currencies.getObjectByID(id)?.amount ?? 0);
    // Each one left out says why (an in-game test, 10 Nov 2026: it named them and never said why).
    const left = strikers.filter((f) => !pay.includes(f)).map((f) => ({
      folk: f,
      why: model.settleWhy({
        refused: hiring.refusal('staff', { action: 'settle', folk: f }) !== '',
        walking: f.travel === 'walking',
        demandsPending: payroll.demandsPending(f),
      }),
    }));
    const at = (f) => hiring.crew.all.indexOf(f);
    const key = JSON.stringify([pay.map((f) => [at(f), parts.get(f), (f.demand?.length ?? 0) > 0]), left.map((l) => [at(l.folk), l.why])]);
    return { pay, left, parts, key };
  };

  const settleBody = ({ pay, left, parts }) => {
    const body = el('div', 'text-center wf-help-body wf-bulk');
    // With someone left out, its heading and reasons say it all; the "can't pay any" line only for a bill of nothing.
    if (pay.length === 0 && left.length === 0) body.append(line(getLangString('MOD_WF_BULK_SETTLE_NOTHING'), 'wf-subtle'));
    else if (pay.length > 0) {
      body.append(popupParts.head(getLangString('MOD_WF_BULK_SETTLE_HEAD')));
      // The amounts start in one column however long the names are (the user, 10 Nov 2026), now read from the left.
      const band = popupParts.band();
      const amount = (html) => {
        const s = el('span');
        s.innerHTML = html;
        return s;
      };
      const rows = pay.map((f) => {
        const demands = (f.demand?.length ?? 0) > 0 ? ` ${esc(getLangString('MOD_WF_BULK_SETTLE_DEMANDS'))}` : '';
        return { folk: f, value: amount(`${amountHtml(parts.get(f))}${demands}`), valueCls: 'wf-bulk-amount' };
      });
      const total = model.payable(pay.map((f) => ({ key: f, parts: parts.get(f) })), () => Infinity).total;
      if (pay.length > 1) rows.push({ label: getLangString('MOD_WF_BULK_SETTLE_TOTAL'), value: amount(amountHtml(total)), cls: 'wf-bulk-total', valueCls: 'wf-bulk-amount' });
      band.append(rowsTable(rows));
      body.append(band);
    }
    // Who it leaves out, under a heading like "You pay:" (the user, 10 Nov 2026): one row a Folk, the name flush right
    // and its reason flush left, as the table above.
    if (left.length > 0) {
      body.append(popupParts.head(getLangString('MOD_WF_BULK_SETTLE_LEFT_HEAD')));
      body.append(whyBand(left.map(({ folk, why }) => ({ folk, why: getLangString(`MOD_WF_BULK_SETTLE_WHY_${why}`) }))));
    }
    return body;
  };

  const settleAll = () => {
    const payroll = hiring.payroll;
    let bill = settleBill();
    confirm({
      title: getLangString('MOD_WF_BULK_SETTLE'),
      body: settleBody(bill),
      go: getLangString('MOD_WF_BUTTON_SETTLE'),
      ok: bill.pay.length > 0,
      // A strike settled while the bill is open (the mastery pool's self-settle, or the card), a new strike, a Folk let
      // go or a wallet that changed: the bill is drawn again, so its lines and Confirm say what Confirm will do.
      watch: () => {
        const next = settleBill();
        if (next.key === bill.key) return null;
        bill = next;
        return { body: settleBody(bill), ok: bill.pay.length > 0 };
      },
      onConfirm: () => {
        // The bill may be up to one refresh old: a Folk settled or let go since is left out (its own notice already
        // said so), and payroll.settle asks again, so a settlement the bank no longer covers is left as it is.
        const pay = bill.pay;
        const still = pay.filter((f) => f.onStrike === true && hiring.crew.all.includes(f));
        const settled = still.filter((f) => payroll.settle(f));
        if (settled.length > 0) notify('success', done('MOD_WF_BULK_SETTLED', settled));
        if (settled.length < still.length) notify('error', templateLangString('MOD_WF_BULK_SETTLE_FAILED', { names: names(still.filter((f) => !settled.includes(f))) }));
        log(`settle all: ${settled.length} of ${pay.length}`);
      },
    });
  };

  const run = (kind, onDone) => {
    if (hiring === undefined) return;
    after = typeof onDone === 'function' ? onDone : () => {};
    try {
      ({ stop: stopAll, restart: restartAll, restock: restockAll, settle: settleAll })[kind]?.();
    } catch (err) {
      log(`bulk ${kind} failed`, err);
    }
    hiring.renderQueue.folks = true;
    after();
  };

  return { view, run };
}
