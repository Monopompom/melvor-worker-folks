// The guild tree in play (Into the Abyss): Hiring's own skill tree, its window and dropdown entry, the one-keystone
// rule as a requirement the game's own window shows, the re-plan and what a backup puts back. Points come from abyssal
// Hiring levels, as every base skill's tree does; the nodes and points are saved by the game in the skill's block.

const AP_ID = 'melvorItA:AbyssalPieces';
export const TREE_ID = 'worker_folks:Guild';
/** The three keystones, one at the end of each wing; only one of them may be bought at a time. */
export const KEYSTONES = Object.freeze(['worker_folks:LK', 'worker_folks:WK', 'worker_folks:HK']);
/** The first re-plan's price in Abyssal Pieces; each re-plan doubles it, for good. */
export const REPLAN_BASE = 500000;

/** Adds Hiring's abyssal levels and the guild tree, with Into the Abyss only. True when they were added. */
export async function addData(ctx) {
  if (!game.registeredNamespaces.hasNamespace('melvorItA')) return false;
  await ctx.gameData.addPackage('data/guild-tree.json');
  return true;
}

export function install(ctx, { model, getHiring, swalClass, popupDidRender, numbers, tips, log }) {
  let hiring;
  let tree;
  let replanBtn = null;

  const el = (tag, className = '', text) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const ap = () => game.currencies.getObjectByID(AP_ID);
  const bought = () => (tree === undefined ? [] : tree.unlockedNodes.map((n) => n.id));
  const replans = () => hiring?.crew?.tree?.replans ?? 0;

  /** After a node is bought or given up: the Folks' tables, cards and the save's copy follow at once. */
  const changed = () => {
    hiring.invalidateFolkTables?.();
    hiring.renderQueue.folks = true;
    hiring.crew.touch();
  };

  /**
   * The one-keystone rule: a requirement on each keystone. The game's own unlock check, the node window's red line,
   * the icon and edge colours all read it, so nothing of the game's is patched for it.
   */
  const keystoneRequirement = (nodeId) => {
    class KeystoneRequirement extends GameRequirement {
      constructor() {
        super(game);
        this.type = 'WorkerFolksKeystone';
        this.nodeId = nodeId;
      }
      isMet() {
        return model.keystoneFree(bought(), this.nodeId, KEYSTONES);
      }
      // A line of its own: the game writes its requirement lines one after another with no break between them.
      getNodes() {
        return [el('div', '', getLangString('MOD_WF_TREE_ONE_KEYSTONE'))];
      }
      notifyFailure() {
        game.notifications.createErrorNotification('worker_folks:keystone', getLangString('MOD_WF_TREE_ONE_KEYSTONE'));
      }
      _assignHandler() {}
      _unassignHandler() {}
    }
    return new KeystoneRequirement();
  };

  // ---- Re-plan -----------------------------------------------------------------------------

  /** Gives up every bought node for Abyssal Pieces: all points back, the price doubles for next time. */
  const replan = () => {
    if (tree === undefined) return false;
    const nodes = [...tree.unlockedNodes];
    if (nodes.length === 0) return false;
    const price = model.replanPrice(replans(), REPLAN_BASE);
    const cur = ap();
    if (cur === undefined || !cur.canAfford(price)) {
      game.notifications.createErrorNotification('worker_folks:replan', getLangString('MOD_WF_TREE_REPLAN_SHORT'));
      return false;
    }
    cur.remove(price);
    const spent = tree.getTotalPointsSpent();
    nodes.forEach((n) => { n.isUnlocked = false; });
    tree.unlockedNodes.length = 0;
    tree.addPoints(spent);
    hiring.crew.tree = { ...hiring.crew.tree, replans: replans() + 1, nodes: [] };
    hiring.computeProvidedStats(true);
    game.queueRequirementRenders();
    if (skillTreeMenu.currentSkillTree === tree) skillTreeMenu.setSkillTree(tree, game);
    changed();
    log(`guild tree re-planned (${nodes.length} nodes, ${spent} points back, ${price} AP)`);
    game.notifications.createSuccessNotification('worker_folks:replan', templateLangString('MOD_WF_TREE_REPLANNED', { points: `${tree.points}` }), hiring.media);
    return true;
  };

  /** An Abyssal Pieces amount as the game's icon and a short number, amber, red when the bank is short. */
  const apNode = (amount, short) => {
    const span = el('span', 'text-nowrap');
    const img = el('img', 'skill-icon-xs mr-1');
    img.src = ap()?.media ?? '';
    img.alt = '';
    span.append(img, el('span', `font-w600 ${short ? 'text-danger' : 'text-warning'}`, numbers.shortNumber(amount)));
    return span;
  };

  const openReplan = () => {
    if (tree === undefined) return;
    const count = tree.unlockedNodes.length;
    const spent = tree.getTotalPointsSpent();
    const price = model.replanPrice(replans(), REPLAN_BASE);
    const next = model.replanPrice(replans() + 1, REPLAN_BASE);
    const can = ap()?.canAfford(price) === true;
    const ok = count > 0 && can;
    const root = el('div', 'wf-help-body');
    const what = el('div', 'wf-band');
    what.append(
      el('p', 'wf-help-p', count === 0 ? getLangString('MOD_WF_TREE_REPLAN_NOTHING') : templateLangString('MOD_WF_TREE_REPLAN_BODY', { nodes: `${count}`, points: `${spent}` })),
      el('p', 'wf-help-p', getLangString('MOD_WF_TREE_REPLAN_KEEPS')),
    );
    const cost = el('div', 'wf-band text-left wf-path-cost');
    const row = el('div', 'wf-req');
    row.tabIndex = 0;
    const text = el('span', 'wf-req-text');
    const [before, after = ''] = templateLangString('MOD_WF_TREE_REPLAN_COST', { cost: '\u0001' }).split('\u0001');
    text.append(before, apNode(price, !can), after);
    row.append(el('span', `wf-req-mark ${can ? 'text-success' : 'text-danger'}`, can ? '✓' : '✗'), text);
    cost.append(row, el('p', 'wf-help-p wf-subtle mt-1', templateLangString('MOD_WF_TREE_REPLAN_NEXT', { cost: numbers.shortNumber(next) })));
    tips?.set(row, templateLangString('MOD_WF_TREE_REPLAN_TIP', { cost: numberWithCommas(price) }));
    root.append(what, cost);
    if (!ok) root.append(el('div', 'text-warning mt-2', getLangString(count === 0 ? 'MOD_WF_TREE_REPLAN_NONE' : 'MOD_WF_TREE_REPLAN_SHORT')));
    SwalLocale.fire({
      didRender: popupDidRender,
      title: getLangString('MOD_WF_TREE_REPLAN_TITLE'),
      width: '38rem',
      html: root,
      // Going ahead with a known loss of the nodes and the Pieces: amber, as Retire.
      customClass: swalClass({ popup: 'wf-ui', confirmButton: 'btn btn-warning m-1' }),
      showCancelButton: true,
      cancelButtonText: getLangString('MOD_WF_BUTTON_CANCEL'),
      confirmButtonText: getLangString('MOD_WF_TREE_REPLAN'),
      focusCancel: true,
      didOpen: () => { const b = Swal.getConfirmButton(); if (b) b.disabled = !ok; },
      didDestroy: () => tips?.sweep(),
    }).then((result) => {
      if (result.isConfirmed) replan();
    });
  };

  /**
   * The Re-plan button under the tree window's zoom buttons, stacked with them in one column so it has their left edge
   * and width, shown only on the guild tree. Another mod's tree may have stacked the zoom buttons already: the button
   * joins that column instead of making a second one.
   */
  const showReplan = (menu, ours) => {
    if (replanBtn === null) {
      const zoom = menu.zoomOut?.parentElement;
      if (zoom === undefined || zoom === null) return;
      let stack = zoom.parentElement;
      if (stack === null || !stack.classList.contains('flex-column')) {
        stack = el('div', 'd-inline-flex flex-column wf-tree-zoom');
        zoom.before(stack);
        stack.append(zoom);
      }
      replanBtn = el('button', 'btn btn-outline-warning wf-tree-replan', getLangString('MOD_WF_TREE_REPLAN'));
      replanBtn.type = 'button';
      replanBtn.addEventListener('click', openReplan);
      stack.append(replanBtn);
    }
    replanBtn.classList.toggle('d-none', !ours);
    if (ours) {
      replanBtn.textContent = getLangString('MOD_WF_TREE_REPLAN');
      tips?.set(replanBtn, templateLangString('MOD_WF_TREE_REPLAN_BTN_TIP', { cost: numbers.shortNumber(model.replanPrice(replans(), REPLAN_BASE)) }));
    }
  };

  // ---- Wiring ------------------------------------------------------------------------------

  ctx.onModsLoaded(() => {
    hiring = getHiring();
    tree = hiring?.skillTrees?.getObjectByID(TREE_ID);
    if (hiring === undefined || tree === undefined) return;
    hiring.guildTree = api;
    for (const id of KEYSTONES) {
      const node = tree.nodes.getObjectByID(id);
      if (node !== undefined && !node.requirements.some((r) => r.type === 'WorkerFolksKeystone')) node.requirements.push(keystoneRequirement(id));
    }
    // The game's button opens only the tree with id melvorItA:Abyssal; Hiring opens its own.
    hiring.openSkillTreeModal = function openGuildTree() {
      $('#modal-skill-tree').modal('show');
      skillTreeMenu.updateMenu(this);
      skillTreeMenu.setSkillTree(tree, this.game);
    };
    // Every save and backup carries a copy of the bought nodes (a restore buys them back).
    hiring.crew.setTreeReader(() => bought());
    tree.on('nodeUnlocked', () => changed());
  });

  // The skill-tree dropdown reads the tree melvorItA:Abyssal of every skill listed; Hiring's has another id.
  // It may run before this slice has found the tree, so it looks the tree up itself.
  ctx.patch(SkillTreeMenuElement, 'updateDropdownItem').replace(function (o, skill) {
    if (skill?.id !== 'worker_folks:Hiring') return o(skill);
    const own = skill.skillTrees.getObjectByID(TREE_ID);
    const menu = this.dropdownItemMap.get(skill);
    if (menu === undefined || own === undefined) return undefined;
    if (own.points > 0) {
      menu.textContent = ` (${own.points})`;
      toggleDangerSuccess(menu, own.canAffordAnyNode());
    } else {
      menu.textContent = '';
    }
    return undefined;
  });
  /**
   * A node's effect lines sit in a box of fixed height that scrolls with the browser's own bar when they don't fit
   * (the keystones' two effects at the smaller zooms and in the longer languages). On the guild tree each box that
   * overflows gets a smaller font, step by step down to 70% of its own, so the lines fit; the tooltip keeps the full
   * size. The game reuses the node boxes for every tree, so another tree's boxes get their own size back.
   */
  const FIT_MIN = 0.7;
  const fitNodes = (menu) => {
    const ours = tree !== undefined && menu.currentSkillTree === tree;
    menu.classList.toggle('wf-guild-tree', ours);
    for (const icon of menu.nodeIcons ?? []) {
      const box = icon.querySelector?.('.overflow-y-auto');
      if (box === null || box === undefined) continue;
      if (box.dataset.wfFit !== undefined) { box.style.removeProperty('font-size'); delete box.dataset.wfFit; }
      if (!ours || box.clientHeight === 0 || box.scrollHeight <= box.clientHeight + 1) continue;
      const base = parseFloat(getComputedStyle(box).fontSize);
      if (!(base > 0)) continue;
      box.dataset.wfFit = '';
      for (let size = base - 0.5; size >= base * FIT_MIN && box.scrollHeight > box.clientHeight + 1; size -= 0.5) box.style.setProperty('font-size', `${size}px`, 'important'); // the game's class size is !important
    }
  };
  /** After the layout and once the window has drawn it (the boxes have no height while it is hidden). */
  const fitSoon = (menu) => {
    try { fitNodes(menu); } catch (e) { log('node fit', e); }
    requestAnimationFrame(() => { try { fitNodes(menu); } catch (e) { log('node fit', e); } });
  };
  ctx.patch(SkillTreeMenuElement, 'setSkillTree').after(function (r, shown) {
    try { showReplan(this, tree !== undefined && shown === tree); } catch (e) { log('re-plan button', e); }
    fitSoon(this);
    return r;
  });
  ctx.patch(SkillTreeMenuElement, 'onZoomChange').after(function (r) {
    fitSoon(this);
    return r;
  });
  $('#modal-skill-tree').on('shown.bs.modal', () => { if (typeof skillTreeMenu !== 'undefined') fitSoon(skillTreeMenu); });
  // The window reuses its node boxes for every tree, and a box keeps the requirement lines it built for the node it
  // showed last. The keystones carry one requirement more than most nodes, so going to the guild tree from another
  // tree ran past those lines and threw, which stopped the switch halfway (no re-plan button, no node fit). A box
  // shown a new node builds its lines afresh. Another mod may add the same guard: clearing twice is harmless.
  const shownNode = new WeakMap();
  ctx.patch(SkillTreeNodeInfoElement, 'setNode').before(function (_tree, node) {
    try {
      if (shownNode.get(this) !== node) { this.clearRequirements(); shownNode.set(this, node); }
    } catch (e) { log('node box requirements', e); }
  });

  const api = {
    get tree() {
      return tree;
    },
    bought,
    replan,
    openReplan,
    /** The re-plan's price now and next: { now, next, nowText, nextText } (short numbers, the game's formatter). */
    prices() {
      const now = model.replanPrice(replans(), REPLAN_BASE);
      const next = model.replanPrice(replans() + 1, REPLAN_BASE);
      return { now, next, nowText: numbers.shortNumber(now), nextText: numbers.shortNumber(next) };
    },
    /**
     * After a backup's restore: its bought nodes back (those the points reach), the rest unbought; points as the
     * abyssal level gives them. `saved` the crew's tree part, `level` the restored abyssal Hiring level.
     */
    restore(saved, level) {
      if (tree === undefined || saved === undefined || saved === null) return;
      const nodes = tree.nodes.allObjects.map((n) => ({ id: n.id, points: n.costs.points, parents: (n.parents ?? []).map((p) => p.id) }));
      const plan = model.restorePlan(saved.nodes, nodes, level, KEYSTONES);
      tree.nodes.forEach((n) => { n.isUnlocked = plan.buy.includes(n.id); });
      tree.unlockedNodes.length = 0;
      tree.nodes.forEach((n) => { if (n.isUnlocked) tree.unlockedNodes.push(n); });
      tree._points = plan.points;
      hiring.computeProvidedStats(true);
      log(`guild tree restored: ${plan.buy.length} nodes, ${plan.points} points`);
    },
  };
  return api;
}
