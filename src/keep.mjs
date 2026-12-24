// Keep in stock on the game side: a Folk holds a list of goods of its skill and amounts, and works whatever is short
// (the rules are in keep-model.mjs, what a skill's actions are in skill-actions.mjs). The list is looked at after the
// tick in which the Folk finished an action, never inside the action, and once a second while it waits. Another line is
// taken in place: the skill never stops, so it works offline too. The way there is a changeover: the skill's own action
// timer runs for the changeover's minutes and its end resolves no action (acting.mjs asks `changeDone` first), so the
// wage is paid for the time and nothing is made; the game saves the timer, so a reload goes on with it. A Folk with
// nothing to do is stopped (no wage, its Shift Slot free) and starts again by itself. Game-facing; the window and the
// card's rows are in keep-view.mjs.

const LOOK_TICKS = 20;
/**
 * Offline a list is read whole every ten seconds of game time at most: every second for five that wait cost 4 s of a 24 h
 * catch-up, after every action for five that work 6 s. A line that fills up or runs out is still seen at once.
 */
const LOOK_TICKS_OFFLINE = 200;

export function install(ctx, { getHiring, model, numbers, normalizeKeep, log }) {
  let hiring;
  /** Folks whose lines are looked at after this tick. */
  const due = new Set();
  /** Folk id → the tick its list was last read whole; none = read it now, whatever it is at. */
  const readAt = new Map();
  const readNow = (id) => { due.add(id); readAt.delete(id); };
  /** Folks that wait with a line to work and no free Shift Slot. */
  const noSlot = new Set();
  /** True while this file stops, starts or selects: what follows is not the player's doing. */
  let own = false;
  /** What each waiting Folk lacks, by item id. */
  const missing = new Map();
  /** Folk id → the items it lacks for even one action of a line: whoever keeps one of them fills it up. */
  const wants = new Map();
  /** Folk id → the lines a changeover under way goes to. */
  const going = new Map();
  /** True while the game puts a skill on its realm's own recipe. */
  let realmPick = false;
  let ticks = 0;

  const A = () => hiring.skillActions;
  const room = () => hiring.room;
  const unlocked = () => (hiring?.level ?? 0) >= model.UNLOCK_LEVEL;
  const quietly = (fn) => {
    const was = own;
    own = true;
    try { return fn(); } finally { own = was; }
  };

  /** The Folk's skill when it can keep stock, else undefined. */
  const skillFor = (folk) => {
    if (folk === undefined || (folk.job ?? null) !== null) return undefined;
    const skill = hiring.skillOf(folk);
    return A()?.kindOf(skill) === undefined ? undefined : skill;
  };
  const maxFor = (folk) => model.linesFor(folk.tier, hiring.workshops?.extraLines(folk.skillId) ?? 0);
  const changeMsOf = (folk) => model.changeMs(folk.tier, hiring.workshops?.changeFactor(folk.skillId) ?? 1);
  const working = (skill) => hiring.delegated.has(skill) && skill.isActive === true;

  /** Item id → the least that stays in stock of it, by the lists of the crew; read again after any list changed. */
  let floors = null;
  const floorOf = (id) => {
    if (floors === null) {
      floors = new Map();
      hiring.crew.all.forEach((f) => {
        const skill = (f.keep ?? null) !== null && f.keep.on ? skillFor(f) : undefined;
        if (skill === undefined) return;
        f.keep.lines.slice(0, maxFor(f)).forEach((l) => {
          const mark = model.markOf(l.qty, f.keep.mark);
          A().itemsOf(skill, A().find(skill, l.id)).forEach((i) => floors.set(i.id, Math.min(floors.get(i.id) ?? Infinity, mark)));
        });
      });
    }
    return floors.get(id) ?? Infinity;
  };
  const wanted = (items) => [...wants.values()].some((ids) => items.some((i) => ids.has(i.id)));

  const changed = (folk) => {
    floors = null;
    hiring.markCard(folk);
    hiring.renderQueue.folks = true;
    hiring.events.emit('keepChanged', { folk });
  };

  /** How much of an item lies in the rooms of the Folks this one supplies. */
  const delivered = (folk, id) => hiring.crew.links.reduce((sum, l) => sum + (l.supplierId === folk.id ? room()?.stockQty(hiring.crew.byId(l.receiverId), id) ?? 0 : 0), 0);
  /** It is needed in your bank: some Folk waits for it, or another line of the same list is made from it. */
  const lacked = (folk, skill, id) => [...missing.values()].includes(id) || [...wants.values()].some((ids) => ids.has(id))
    || (folk.keep?.lines ?? []).some((l) => (A().find(skill, l.id)?.itemCosts ?? []).some(({ item }) => item?.id === id));

  /**
   * What counts as in stock for an action's items: your bank, and what the Folk's room holds of them for you (a full
   * bank's buffer). Away from a bank: its room and the depot it shares. What lies with the Folk it supplies counts too
   * (its goods go there first: a line that only looked at the bank would never fill while that room takes everything),
   * but not a good that some Folk stands without, or that its own list uses: that one is needed in the bank.
   */
  const stockOf = (folk, skill, action) => {
    const away = room()?.onHaul(folk) === true;
    const depot = away ? room().depotOf(folk) : undefined;
    return A().itemsOf(skill, action).reduce((sum, item) => {
      const sent = delivered(folk, item.id);
      return sum
        + (away ? depot?.room?.haul?.[item.id]?.qty ?? 0 : game.bank.getQty(item))
        + (folk.room?.haul?.[item.id]?.qty ?? 0)
        + (sent > 0 && !lacked(folk, skill, item.id) ? sent : 0);
    }, 0);
  };

  /** Auto-restock can fetch this Folk's inputs from your bank. */
  const fetches = (folk) => folk.ownStock === true && (folk.restockAt ?? null) !== null && hiring.levels?.autoRestock?.() === true && room()?.onHaul(folk) !== true;

  /** How much of an input the Folk can get at for a line. */
  const reachOf = (folk, id) => {
    const bank = () => game.bank.getQty(game.items.getObjectByID(id));
    const own2 = room()?.stockQty(folk, id) ?? 0;
    return own2 + (room()?.usesStock(folk) !== true || fetches(folk) ? bank() : 0);
  };
  /** The first input that doesn't cover `n` actions, or undefined. */
  const needOf = ({ id, qty }, n) => model.batchNeed(qty, n, n > 1 ? floorOf(id) : Infinity);
  const lacks = (folk, inputs, n) => inputs.perAction.find((input) => reachOf(folk, input.id) < needOf(input, n));
  /** The input a line lacks before it can start, { id, have, need }, or undefined. */
  const shortfall = (folk, line, stock, action, inputs) => {
    const n = model.batchActions(Math.max(1, line.qty - stock), action.baseQuantity ?? 1, inputs.intervalMs);
    const input = lacks(folk, inputs, n);
    return input === undefined ? undefined : { id: input.id, have: reachOf(folk, input.id), need: needOf(input, n) };
  };
  const lackOf = (...args) => shortfall(...args)?.id;

  const can = (skill, action) => action !== undefined && A().canRun(skill, action);
  /** Nothing refuses the Folk this action: your level for its tier, the ground it stands on. Judged on the action itself, not on what the page shows. */
  const may = (folk, skill, action) => A().withAction(skill, action, () => hiring.workRefusal(folk, skill)) === '';

  /** A line as the rules read it. Inputs are read only when the rules ask, a refusal only for a line that may be worked. */
  const viewOf = (folk, skill, note) => (line) => {
    const action = A().find(skill, line.id);
    const runs = can(skill, action);
    const stock = runs ? stockOf(folk, skill, action) : 0;
    const open = runs && ((stock >= line.qty && !folk.keep.last) || may(folk, skill, action));
    let inputs;
    const read = () => (inputs ??= A().inputsOf(folk, skill, action));
    return {
      stock,
      open,
      get next() {
        const lack = lacks(folk, read(), 1)?.id;
        if (note !== undefined && lack !== undefined) note.set(line.id, lack);
        return lack === undefined;
      },
      get batch() {
        const lack = lackOf(folk, line, stock, action, read());
        if (note !== undefined && lack !== undefined) note.set(line.id, lack);
        return lack === undefined;
      },
      group: A().realmOf(action),
      get wanted() { return wants.size > 0 && wanted(A().itemsOf(skill, action)); },
    };
  };

  /** Puts the Folk's lines out of a changeover and off what they were at. */
  const settle = (keep, at) => {
    keep.at = at;
    keep.changing = false;
  };

  /** Starts the timer of a changeover on a running skill. */
  const startChange = (folk, skill, ids) => {
    folk.keep.changing = true;
    going.set(folk.id, ids);
    skill.actionTimer.stop();
    skill.actionTimer.start(changeMsOf(folk));
    skill.renderQueue.progressBar = true;
    log(`keep: ${folk.name} changes over (${changeMsOf(folk) / 60_000} min)`);
  };

  /** Own stock: the old line's inputs go home and the new line's come, as far as auto-restock may fetch them. */
  const restock = (folk, skill, actions) => {
    if (!fetches(folk)) return;
    const uses = new Set(actions.flatMap((a) => A().inputsOf(folk, skill, a).perAction.map(({ id }) => id)));
    const spare = Object.keys(folk.room?.stock ?? {}).filter((id) => !uses.has(id));
    if (spare.length > 0) room().stockHome(folk, spare);
    room().restockResult(folk, Infinity, { quiet: true });
  };

  /** Puts the Folk on these lines: at once if it is on them, else over a changeover; an idle one is started. */
  const work = (folk, skill, ids) => {
    const { keep } = folk;
    const actions = ids.map((id) => A().find(skill, id));
    const on = A().current(skill);
    const same = on.length === actions.length && actions.every((a) => on.includes(a));
    const change = model.needsChange(keep.at, ids);
    const running = working(skill);
    if (running && same && !change) {
      keep.at = ids;
      keep.busy = true;
      keep.wait = null;
      return;
    }
    if (!same) A().select(skill, actions);
    if (!running) {
      // Stopped inside its last action (inputs ran out): off the roster now rather than on the next tick.
      if (hiring.delegated.has(skill)) hiring.release(skill);
      keep.changing = change;
      if (change) going.set(folk.id, ids);
      // With no Shift Slot free it only looks: its goods stay in your bank until it can start.
      if ((hiring.decideStart?.(skill) ?? 'delegate') === 'delegate') restock(folk, skill, actions);
      const why = working(skill) ? '' : A().inOwnRealm(skill, () => room()?.startFolk(folk)) ?? 'notStarted';
      if (!working(skill)) {
        keep.changing = false;
        A().clear(skill);
        if ((why === 'noSlot') !== noSlot.has(folk.id)) {
          if (why === 'noSlot') noSlot.add(folk.id);
          else noSlot.delete(folk.id);
          hiring.markCard(folk);
        }
        keep.wait ??= 'inputs';
        return;
      }
    } else {
      restock(folk, skill, actions);
      if (change) startChange(folk, skill, ids);
      // The timer was started for the last action: again for this one, as the Folk (acting.mjs).
      else skill.startActionTimer?.();
    }
    noSlot.delete(folk.id);
    if (!keep.changing) keep.at = ids;
    keep.busy = true;
    keep.wait = null;
    changed(folk);
  };

  const inputName = (id) => game.items.getObjectByID(id)?.name ?? id;
  /** Something on the list can be made now; false with only an empty gem vein on it: not the same as all in stock. */
  const anyOpen = (folk, skill) => folk.keep.lines.slice(0, maxFor(folk)).some((l) => can(skill, A().find(skill, l.id)));
  /** A line is under its amount and can't be worked now: what is in stock is only the rest. */
  const blocked = (folk, skill) => folk.keep.lines.slice(0, maxFor(folk)).some((l) => {
    const a = A().find(skill, l.id);
    return a !== undefined && stockOf(folk, skill, a) < l.qty && !(can(skill, a) && may(folk, skill, a));
  });
  const FINE = Object.freeze({ text: '', tip: '' });
  /** Why the Folk may work none of its lines, as a line on a card ({ text, tip }): empty when one is free to go, or none can be made at all. */
  const refusal = (folk) => {
    const skill = skillFor(folk);
    if (skill === undefined || (folk.keep ?? null) === null) return FINE;
    const all = folk.keep.lines.slice(0, maxFor(folk)).map((l) => A().find(skill, l.id)).filter((a) => can(skill, a));
    if (all.length === 0 || all.some((a) => may(folk, skill, a))) return FINE;
    return A().withAction(skill, all[0], () => hiring.shortRefusal(folk, skill));
  };
  /** What the Folk waits for, in words. */
  const waitText = (folk) => {
    const keep = folk?.keep ?? null;
    const skill = skillFor(folk);
    if (keep === null || !keep.on || keep.wait === null || skill === undefined) return '';
    if (noSlot.has(folk.id)) return getLangString('MOD_WF_IDLE_NO_SLOT');
    if (hiring.commissions?.holds?.(folk) === true) return getLangString('MOD_WF_KEEP_COMMISSION_FIRST');
    const refused = refusal(folk).text;
    if (refused !== '') return refused;
    if (keep.wait === 'full') return getLangString(!anyOpen(folk, skill) ? 'MOD_WF_KEEP_ROW_LOCKED' : blocked(folk, skill) ? 'MOD_WF_KEEP_WAIT_REST' : 'MOD_WF_KEEP_WAIT_FULL');
    const short = shortOf(folk);
    if (short === undefined) return getLangString('MOD_WF_KEEP_WAIT_ANY');
    const item = inputName(short.id);
    // Some is there, not enough to start on: how much of what, or "waiting for logs" beside a bank with logs reads wrong.
    return short.have > 0 && short.need > short.have ? templateLangString('MOD_WF_KEEP_WAIT_PART', { item, have: numbers.shortNumber(short.have), need: numbers.shortNumber(short.need) })
      : templateLangString('MOD_WF_KEEP_WAIT_INPUTS', { item });
  };
  /** The input the Folk's first short line lacks: { id, have, need }. */
  const shortOf = (folk) => {
    const skill = skillFor(folk);
    if (skill === undefined || (folk.keep ?? null) === null) return undefined;
    const r = model.pick(folk.keep, viewOf(folk, skill), { max: maxFor(folk), limit: 1 });
    if (r.short === null) return undefined;
    const line = folk.keep.lines.find((l) => l.id === r.short);
    const action = A().find(skill, r.short);
    return shortfall(folk, line, stockOf(folk, skill, action), action, A().inputsOf(folk, skill, action));
  };

  const wait = (folk, skill, why, short) => {
    const { keep } = folk;
    const was = keep.wait;
    keep.busy = false;
    keep.wait = why;
    keep.changing = false;
    if (hiring.delegated.has(skill)) {
      hiring.forceStop(skill);
      // Stopped inside its own action: the roster still holds it.
      if (hiring.delegated.has(skill)) hiring.release(skill);
    }
    // Its own stock: the card's Restock fills the line it waits on.
    if (why === 'inputs' && short !== null && !skill.isActive && A().kindOf(skill) !== 'mining' && A().kindOf(skill) !== 'woodcutting') {
      const action = A().find(skill, short);
      if (action !== undefined && !A().current(skill).includes(action)) A().select(skill, [action]);
    }
    if (was !== why) {
      log(`keep: ${folk.name} waits (${why}${short === null ? '' : ` ${short}`})`);
      changed(folk);
    }
  };

  /** Notes what the Folk lacks for even one action of its short lines; whoever keeps that looks at its list again. */
  const want = (folk, skill, note) => {
    const ids = new Set();
    note.forEach((item, id) => {
      const inputs = A().inputsOf(folk, skill, A().find(skill, id));
      inputs.perAction.forEach((i) => { if (reachOf(folk, i.id) < i.qty) ids.add(i.id); });
    });
    if (ids.size > 0) wants.set(folk.id, ids);
    else wants.delete(folk.id);
  };

  /** A rock that is empty and never fills up by itself: its miner stands there with no timer. */
  const stuck = (folk) => {
    const skill = skillFor(folk);
    if (skill === undefined || A().kindOf(skill) !== 'mining' || !working(skill) || skill.actionTimer.isActive) return false;
    const rock = skill.selectedRock;
    return rock !== undefined && !rock.isRespawning && !A().canRun(skill, rock);
  };

  /** An idle Folk may be started: no strike or cooldown, room for its goods. What refuses a line is asked line by line. */
  const free = (folk) => hiring.folkAvailable(folk) && room()?.isFull(folk) !== true;
  /** Nothing refuses the Folk its queue's first step (a step that is gone is the queue's to drop). */
  const mayQueue = (folk, skill) => {
    const step = A().find(skill, folk.queue[0]?.recipeId);
    return step === undefined || may(folk, skill, step);
  };

  /** Waiting on its lines and given a queue: the queue goes first. With no Shift Slot it waits for one, as its lines do. */
  const startQueue = (folk, skill) => {
    const why = hiring.queue?.go(folk) ?? 'notStarted';
    if (!working(skill) && why === 'noSlot') {
      if (!noSlot.has(folk.id)) { noSlot.add(folk.id); hiring.markCard(folk); }
      return;
    }
    // Started, or stopped on the step with its reason: the queue waits there, as any Folk's does.
    noSlot.delete(folk.id);
    wants.delete(folk.id);
    missing.delete(folk.id);
    folk.keep.wait = null;
    folk.keep.held = !working(skill);
    changed(folk);
  };

  /** One look at a Folk's lines: on with this one, over to another, or wait. */
  const look = (folk, acted) => {
    const keep = folk.keep ?? null;
    if (keep === null || !keep.on || !unlocked()) return;
    const skill = skillFor(folk);
    if (skill === undefined) return;
    const running = working(skill);
    // Yours, or waiting for you: hands off, its page's pick too.
    if (!running && (skill.isActive || hiring.pending?.get(skill) === null)) return;
    // A Folk you stopped, or that never started, stays stopped; so does one that something else stopped.
    if (!running && keep.wait === null && !acted && !keep.held) return;
    if (running && keep.changing) return;
    if ((folk.queue ?? []).length > 0 || hiring.commissions?.holds?.(folk) === true) {
      // Its queue or a commission has it: the lines go on from what that leaves it set up for.
      if (running) settle(keep, A().current(skill).map((a) => a.id));
      else if (keep.wait !== null && (folk.queue ?? []).length > 0 && free(folk) && mayQueue(folk, skill)) startQueue(folk, skill);
      // Stopped at the end of an action of theirs (out of inputs, a step it can't work): once they are over, the lines go on.
      else if (keep.wait === null && acted) keep.held = true;
      return;
    }
    if (keep.held) {
      keep.held = false;
      if (!running) keep.wait ??= 'inputs';
    }
    if (running ? !hiring.folkAvailable(folk) || room()?.isFull(folk) === true : !free(folk)) return;
    const note = new Map();
    const r = model.pick(keep, viewOf(folk, skill, note), { max: maxFor(folk), limit: A().limitOf(folk, skill) });
    if (r.work.length === 0 && r.short !== null && note.has(r.short)) missing.set(folk.id, note.get(r.short));
    else missing.delete(folk.id);
    if (keep.todo.length > 0) keep.todo = keep.todo.filter((id) => !r.filled.includes(id));
    want(folk, skill, note);
    if (r.work.length > 0) work(folk, skill, r.work);
    else wait(folk, skill, r.wait, r.short);
  };

  /** Offline, right after a whole reading: the line in hand isn't full and its next action runs, so there is nothing to decide. */
  const goesOn = (folk) => {
    if (game._isInOnlineLoop === true || ticks - (readAt.get(folk.id) ?? -Infinity) >= LOOK_TICKS_OFFLINE) return false;
    const { keep } = folk;
    const skill = skillFor(folk);
    if (!keep?.on || keep.changing || !keep.busy || skill === undefined || !working(skill)) return false;
    const on = A().current(skill);
    return on.length === keep.at.length && on.every((a) => {
      const line = keep.at.includes(a.id) ? keep.lines.find((l) => l.id === a.id) : undefined;
      return line !== undefined && stockOf(folk, skill, a) < line.qty;
    });
  };

  const run = () => {
    ticks += 1;
    if (ticks % (game._isInOnlineLoop === true ? LOOK_TICKS : LOOK_TICKS_OFFLINE) === 0) hiring.crew.all.forEach((f) => { if ((f.keep ?? null) !== null && (f.keep.wait !== null || (f.keep.on && (f.keep.held || stuck(f))))) due.add(f.id); });
    if (due.size === 0) return;
    const list = [...due];
    due.clear();
    list.forEach((id) => {
      const folk = hiring.crew.byId(id);
      if (folk === undefined) return;
      const acted = actedNow.delete(id);
      if (acted && goesOn(folk)) return;
      readAt.set(id, ticks);
      try {
        quietly(() => look(folk, acted));
      } catch (err) {
        log(`keep: ${folk.name}'s lines failed`, err);
      }
    });
    actedNow.clear();
  };
  /** Folks that finished an action this tick: one that stopped inside it (inputs ran out) is looked at all the same. */
  const actedNow = new Set();

  const api = {
    unlocked,
    /** The game is putting a skill on its realm's own recipe: that click is not the player's. */
    realmPicking: () => realmPick,
    skillFor,
    maxFor,
    changeMsOf,
    stockOf,
    waitText,
    shortOf,
    /** The item a waiting Folk lacks, as of its last look, or null. */
    missingOf: (folk) => (folk?.keep?.wait === 'inputs' ? missing.get(folk.id) ?? null : null),
    /** It waits with all of its list in stock. */
    allFull: (folk) => folk?.keep?.wait === 'full' && skillFor(folk) !== undefined && anyOpen(folk, skillFor(folk)) && refusal(folk).text === '',
    refusal,
    /** The lines as saved, or null. */
    of: (folk) => folk?.keep ?? null,
    /** The lines are on and the Folk may act on them: its own stops and starts need no words. */
    running: (folk) => folk?.keep?.on === true && unlocked() && skillFor(folk) !== undefined,
    /** Every item a line uses: its own stock keeps them when the room is collected. */
    inputIds(folk) {
      const skill = skillFor(folk);
      const keep = folk?.keep ?? null;
      if (keep === null || !keep.on || skill === undefined) return [];
      // The lines it is at only: a change of line sends the last one's inputs home.
      return keep.at.map((id) => A().find(skill, id)).filter((a) => a !== undefined).flatMap((a) => (a.itemCosts ?? []).map(({ item }) => item?.id)).filter((id) => typeof id === 'string');
    },
    /**
     * Sets the Folk's lines: { lines, mark, last, on } over what is there. No lines left = none. A line that is new or
     * has another amount goes up to it once, every line after the list was off; the list is looked at now.
     */
    set(folk, change) {
      const before = folk.keep ?? null;
      const next = normalizeKeep({ ...(before ?? { on: true }), ...change });
      const skill = skillFor(folk);
      if (next !== null) {
        const lineIds = next.lines.map((l) => l.id);
        const turnedOn = next.on && (before === null || !before.on);
        const same = (l) => before?.lines.some((b) => b.id === l.id && b.qty === l.qty) === true;
        next.todo = next.lines.filter((l) => turnedOn || !same(l) || before.todo.includes(l.id)).map((l) => l.id);
        // Switched on while the Folk works: it is set up for what it works now.
        if (turnedOn && skill !== undefined && working(skill)) next.at = A().current(skill).map((a) => a.id);
        if (!next.on) {
          next.wait = null;
          next.held = false;
          next.changing = false;
        }
        if (!next.at.some((id) => lineIds.includes(id))) next.busy = false;
      }
      folk.keep = next;
      wants.delete(folk.id);
      missing.delete(folk.id);
      noSlot.delete(folk.id);
      // A list taken off or paused ends a changeover at once: the action it was going to starts.
      if ((next === null || !next.on) && before?.changing === true) {
        going.delete(folk.id);
        if (skill !== undefined && working(skill)) {
          if (next !== null) next.at = A().current(skill).map((a) => a.id);
          skill.actionTimer.stop();
          skill.startActionTimer?.();
        }
      }
      if (next !== null && next.on) readNow(folk.id);
      changed(folk);
    },
    /** Starts an idle Folk on its lines (the window's Start): what is short is worked, or it waits for it. */
    begin(folk) {
      if (folk.keep === null) return;
      if (!folk.keep.on) this.set(folk, { on: true });
      folk.keep.held = false;
      if (folk.keep.wait === null && !working(skillFor(folk) ?? {})) folk.keep.wait = 'inputs';
      readNow(folk.id);
      changed(folk);
    },
    /**
     * A start by the crew (Restart all, a crew plan, a settled strike) that failed, with the room's reason: a Folk with
     * its list on waits for its goods, or for a Shift Slot, and starts by itself. True when it does. Refused is what the
     * page has picked: its lines are asked too.
     */
    waits(folk, why) {
      if (!['notStarted', 'noSlot', 'refused'].includes(why) || folk?.keep?.on !== true || !this.running(folk)) return false;
      if (why === 'refused' && refusal(folk).text !== '') return false;
      this.begin(folk);
      return true;
    },
    /** You stopped it (its Stop, Stop all): it no longer starts by itself. */
    halt(folk) {
      if ((folk?.keep ?? null) === null) return;
      const { keep } = folk;
      const waited = keep.wait !== null || keep.held;
      keep.wait = null;
      keep.held = false;
      // What it lacked goes too, or whoever makes that would go on filling it up for nobody.
      noSlot.delete(folk.id);
      wants.delete(folk.id);
      missing.delete(folk.id);
      if (waited) changed(folk);
    },
    /**
     * Around a restored backup, before the crew is replaced and after it (`restored`): a changeover belongs to the timer
     * of the game as it is now, so the ones under way end, and the lists that came back start from no line.
     */
    settleAll({ restored = false } = {}) {
      hiring.crew.all.forEach((f) => {
        const keep = f.keep ?? null;
        if (keep === null) return;
        const skill = skillFor(f);
        const mid = keep.changing && skill !== undefined && working(skill);
        settle(keep, restored ? [] : keep.at);
        if (restored) keep.busy = false;
        else if (mid) {
          skill.actionTimer.stop();
          skill.startActionTimer?.();
        }
      });
      going.clear();
      floors = null;
    },
    /** acting.mjs, as the timer of a Folk-held skill fires: true when that was a changeover, so no action is done. */
    changeDone(skill) {
      const folk = hiring.crew.bySkill(skill.id);
      if (folk?.keep?.changing !== true) return false;
      settle(folk.keep, A().current(skill).map((a) => a.id));
      going.delete(folk.id);
      readNow(folk.id);
      skill.startActionTimer?.();
      log(`keep: ${folk.name} is set up for ${folk.keep.at.join(', ')}`);
      changed(folk);
      return true;
    },
    /** acting.mjs, as a timer is started for the skill: a changeover under way keeps its own. True when it did. */
    holdTimer(skill) {
      const folk = hiring.crew.bySkill(skill.id);
      if (folk?.keep?.changing !== true) return false;
      if (!skill.actionTimer.isActive) {
        skill.actionTimer.start(changeMsOf(folk));
        skill.renderQueue.progressBar = true;
      }
      return true;
    },
    /**
     * Each line as a player reads it: { id, action, qty, stock, state, item }. `state`: 'locked' (can't be made now; `why`: what refuses the Folk),
     * 'off' (past what its tier works), 'changing', 'now', 'full', 'enough' (over its restart mark: `from` is where it
     * starts again), 'inputs' (`item`: the id of what is missing) or 'next'.
     */
    lines(folk) {
      const keep = folk?.keep ?? null;
      const skill = skillFor(folk);
      if (keep === null || skill === undefined) return [];
      const view = viewOf(folk, skill);
      const max = maxFor(folk);
      const on = working(skill) && keep.on && (folk.queue ?? []).length === 0 && hiring.commissions?.holds?.(folk) !== true ? A().current(skill).map((a) => a.id) : [];
      return keep.lines.map((line, i) => {
        const action = A().find(skill, line.id);
        const v = view(line);
        const runs = can(skill, action);
        const out = { id: line.id, action, qty: line.qty, stock: runs ? v.stock : action === undefined ? 0 : stockOf(folk, skill, action), from: model.markOf(line.qty, keep.mark), item: null };
        const atIt = on.includes(line.id);
        if (!v.open) {
          out.state = 'locked';
          if (runs) out.why = A().withAction(skill, action, () => hiring.shortRefusal(folk, skill).text);
        }
        else if (i >= max) out.state = 'off';
        else if (atIt) out.state = keep.changing ? 'changing' : 'now';
        else if (v.stock >= line.qty) out.state = 'full';
        else if (!keep.todo.includes(line.id) && !v.wanted && v.stock >= out.from) out.state = 'enough';
        else if (!v.batch) {
          out.state = 'inputs';
          out.item = lackOf(folk, line, v.stock, action, A().inputsOf(folk, skill, action)) ?? null;
        } else out.state = 'next';
        return out;
      });
    },
    /** What is left of a changeover, in milliseconds. */
    changeLeft(folk) {
      const skill = skillFor(folk);
      if (skill === undefined || folk?.keep?.changing !== true) return 0;
      return Math.max(0, (skill.actionTimer.ticksLeft ?? 0) * (typeof TICK_INTERVAL === 'number' ? TICK_INTERVAL : 50));
    },
    /** What the Folk is doing with its lines: 'changing', 'full', 'inputs' or null. */
    stateOf(folk) {
      const keep = folk?.keep ?? null;
      if (keep === null) return null;
      const skill = skillFor(folk);
      if (keep.changing && skill !== undefined && working(skill)) return 'changing';
      return keep.on ? keep.wait : null;
    },
  };

  ctx.patch(Game, 'tick').after(function () {
    if (hiring === undefined || this.isGolbinRaid || this._isPaused) return;
    run();
  });

  /** Your own pick on the page while lines run: off the list pauses it, on the list it goes on from there. */
  const picked = (skill, action) => {
    if (hiring === undefined || own || realmPick || action === undefined || hiring.startingFor === skill || hiring.acting !== undefined) return;
    const folk = hiring.crew.bySkill(skill.id);
    const keep = folk?.keep ?? null;
    if (keep === null || !keep.on || !unlocked() || hiring.pending?.get(skill) === null) return;
    const on = A().current(skill);
    if (on.length === 0 || (on.length === 1 && keep.at.length === 1 && on[0].id === keep.at[0] && !keep.changing)) return;
    const changing = keep.changing;
    // A click on what it is changing over to: on with the changeover.
    const to = going.get(folk.id);
    if (changing && working(skill) && to?.length === on.length && on.every((a) => to.includes(a.id))) return;
    going.delete(folk.id);
    settle(keep, on.map((a) => a.id));
    // The game started its own timer for the click unless one was held for the changeover.
    if (changing && working(skill)) {
      skill.actionTimer.stop();
      skill.startActionTimer?.();
    }
    if (on.every((a) => keep.lines.some((l) => l.id === a.id))) {
      keep.busy = true;
      changed(folk);
      return;
    }
    // On a commission the lines stand aside anyway: your pick is for the town, and they go on after it.
    const aside = hiring.commissions?.holds?.(folk) === true;
    keep.on = aside;
    keep.busy = false;
    keep.wait = null;
    keep.held = aside && keep.held;
    wants.delete(folk.id);
    missing.delete(folk.id);
    changed(folk);
    if (!aside && game._isInOnlineLoop === true) game.notifications.createInfoNotification('worker_folks:keep', templateLangString('MOD_WF_KEEP_PAUSED_NOTICE', { name: folk.name }), hiring.media);
  };
  const watch = (Class, method) => {
    if (typeof Class !== 'function' || typeof Class.prototype[method] !== 'function') return;
    ctx.patch(Class, method).after(function (_, ...args) { picked(this, args[0]); });
  };
  watch(typeof ArtisanSkill === 'undefined' ? undefined : ArtisanSkill, 'selectRecipeOnClick');
  // Another realm shown, or a load: the game puts an idle skill on that realm's recipe by the same click, not you.
  if (typeof ArtisanSkill === 'function' && typeof ArtisanSkill.prototype.resetToDefaultSelectedRecipeBasedOnRealm === 'function') {
    ctx.patch(ArtisanSkill, 'resetToDefaultSelectedRecipeBasedOnRealm').replace(function (original, ...args) {
      const was = realmPick;
      realmPick = true;
      try { return original(...args); } finally { realmPick = was; }
    });
  }
  watch(typeof Mining === 'undefined' ? undefined : Mining, 'onRockClick');
  watch(typeof Woodcutting === 'undefined' ? undefined : Woodcutting, 'selectTree');
  watch(typeof Fishing === 'undefined' ? undefined : Fishing, 'onAreaFishSelection');
  watch(typeof Fishing === 'undefined' ? undefined : Fishing, 'onAreaStartButtonClick');
  watch(typeof Cooking === 'undefined' ? undefined : Cooking, 'onRecipeSelectionClick');
  watch(typeof Cooking === 'undefined' ? undefined : Cooking, 'onActiveCookButtonClick');
  watch(typeof Firemaking === 'undefined' ? undefined : Firemaking, 'selectLog');

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    hiring.keep = api;
    hiring.events.on('folkActionDone', ({ folk }) => {
      if ((folk?.keep ?? null) === null) return;
      due.add(folk.id);
      actedNow.add(folk.id);
    });
    hiring.events.on('folkStarted', ({ folk } = {}) => {
      if ((folk?.keep ?? null) === null) return;
      folk.keep.wait = null;
      folk.keep.held = false;
      readNow(folk.id);
    });
    // Its queue or its list ended or changed: the lines go on.
    hiring.events.on('queueChanged', ({ folk }) => { if ((folk?.keep ?? null) !== null) readNow(folk.id); });
    // Another skill (or none, or a job): its lines were actions of the last one.
    hiring.events.on('folkAssigned', ({ folk, previous, skillId }) => {
      if (previous === skillId || (folk?.keep ?? null) === null) return;
      folk.keep = null;
      wants.delete(folk.id);
      missing.delete(folk.id);
      going.delete(folk.id);
      changed(folk);
    });
    hiring.events.on('folkFired', ({ folk }) => { [due, readAt, noSlot, missing, wants, going].forEach((m) => m.delete(folk.id)); floors = null; });
  });
  ctx.onCharacterLoaded(() => {
    due.clear();
    readAt.clear();
    noSlot.clear();
    missing.clear();
    wants.clear();
    going.clear();
    floors = null;
    hiring.crew.all.forEach((f) => {
      if ((f.keep ?? null) === null) return;
      due.add(f.id);
      const skill = f.keep.changing ? skillFor(f) : undefined;
      if (skill !== undefined) going.set(f.id, A().current(skill).map((a) => a.id));
    });
  });

  return api;
}
