import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/supply-model.mjs';

test('supply lines open at Hiring 60 with one tier step of Produce Rate', () => {
  assert.equal(S.UNLOCK_LEVEL, 60);
  assert.equal(S.LINK_BONUS, 20);
});

test('a supplier may feed a Folk whose recipe uses what it makes and has no other supplier for it', () => {
  const smith = { id: 'smith', inputs: ['iron_ore', 'coal'] };
  const cook = { id: 'cook', inputs: ['raw_shrimp'] };
  const coal = { id: 'coalBurner', products: ['coal'] };
  assert.deepEqual(S.receivers(coal, [smith, cook, { id: 'coalBurner', inputs: ['coal'] }], []), [{ id: 'smith', items: ['coal'] }], 'never itself, only a recipe that uses coal');
  // One supplier per input: Mining's ore and Firemaking's coal both feed a smith.
  const iron = { id: 'ironMaster', products: ['iron_ore'] };
  const productsOf = (id) => ({ coalBurner: ['coal'], ironMaster: ['iron_ore'], coal2: ['coal'] }[id] ?? []);
  const links = [{ supplierId: 'coalBurner', receiverId: 'smith' }];
  assert.deepEqual(S.receivers(iron, [smith], links, productsOf), [{ id: 'smith', items: ['iron_ore'] }]);
  // Another Folk with coal finds the smith's coal taken.
  assert.deepEqual(S.receivers({ id: 'coal2', products: ['coal'] }, [smith], links, productsOf), []);
  // The linked supplier itself still sees it (to keep or change its pick).
  assert.deepEqual(S.receivers(coal, [smith], links, productsOf), [{ id: 'smith', items: ['coal'] }]);
  assert.deepEqual(S.receivers({ id: 'x', products: [] }, [smith], []), [], 'makes nothing yet: nobody');
});

test('a unit of input weighs its share of the receiver action, as Restock does', () => {
  const steel = [{ id: 'iron_ore', qty: 1 }, { id: 'coal', qty: 2 }];
  assert.equal(S.unitMs(steel, 2000, 'iron_ore'), 1000);
  assert.equal(S.unitMs(steel, 2000, 'coal'), 500);
  assert.equal(S.unitMs(steel, 2000, 'gold'), 0);
  assert.equal(S.unitMs(steel, 0, 'coal'), 0);
});

test('a delivery fills the free room and sends the rest to the bank', () => {
  assert.deepEqual(S.split(10, 5000, 1000), { toRoom: 5, toBank: 5 });
  assert.deepEqual(S.split(3, 5000, 1000), { toRoom: 3, toBank: 0 });
  assert.deepEqual(S.split(4, 0, 1000), { toRoom: 0, toBank: 4 });
  assert.deepEqual(S.split(4, -50, 1000), { toRoom: 0, toBank: 4 });
  assert.deepEqual(S.split(4, 5000, 0), { toRoom: 0, toBank: 4 }, 'an item it does not use never goes in');
  assert.deepEqual(S.split(0, 5000, 1000), { toRoom: 0, toBank: 0 });
});

test('the receiver takes from its stock first, then your bank', () => {
  assert.deepEqual(S.draw(5, 3), { fromStock: 3, fromBank: 2 });
  assert.deepEqual(S.draw(5, 9), { fromStock: 5, fromBank: 0 });
  assert.deepEqual(S.draw(5, 0), { fromStock: 0, fromBank: 5 });
  const steel = [{ id: 'iron_ore', qty: 1 }, { id: 'coal', qty: 2 }];
  const stock = { coal: 1 };
  const bank = { iron_ore: 1, coal: 1 };
  assert.equal(S.covers(steel, (id) => stock[id] ?? 0, (id) => bank[id] ?? 0), true);
  assert.equal(S.covers(steel, () => 0, (id) => bank[id] ?? 0), false);
});

test('the bonus is the share of the inputs the lines brought, each input an even part', () => {
  assert.equal(S.coverage([{ qty: 1, line: 0 }, { qty: 2, line: 2 }]), 0.5);
  assert.equal(S.coverage([{ qty: 4, line: 1 }]), 0.25);
  assert.equal(S.coverage([]), undefined, 'an action that used nothing says nothing');
  assert.equal(S.bonus(1), 20);
  assert.equal(S.bonus(0.5), 10);
  assert.equal(S.bonus(0), 0);
  assert.equal(S.bonus(undefined), 0);
});

test('the share follows over minutes of work', () => {
  assert.equal(S.blend(undefined, 1, 2000), 1, 'the first action sets it');
  assert.equal(S.blend(0.4, undefined, 2000), 0.4);
  let share = 1;
  for (let i = 0; i < 300; i += 1) share = S.blend(share, 0, 2000);
  assert.ok(share > 0.3 && share < 0.4, `after ten minutes without goods a third is left (${share})`);
  for (let i = 0; i < 1200; i += 1) share = S.blend(share, 1, 2000);
  assert.equal(S.bonus(share), 20);
});

test('a line reads as direct unless the answer is carried', () => {
  assert.equal(S.normalizeReach('carried'), 'carried');
  assert.equal(S.normalizeReach('direct'), 'direct');
  assert.equal(S.normalizeReach(undefined), 'direct');
  assert.equal(S.normalizeReach('far'), 'direct');
});

test('a carried line counts while the stock holds one action of every input it brings', () => {
  const perAction = [{ id: 'ore', qty: 2 }, { id: 'coal', qty: 1 }];
  const stock = { ore: 2 };
  const of = (id) => stock[id] ?? 0;
  assert.equal(S.holdsAction(perAction, ['ore'], of), true);
  assert.equal(S.holdsAction(perAction, ['ore', 'coal'], of), false);
  stock.ore = 1;
  assert.equal(S.holdsAction(perAction, ['ore'], of), false);
  assert.equal(S.holdsAction(perAction, ['gem'], of), false);
  assert.equal(S.holdsAction([], ['ore'], of), false);
});

test('a delivered input takes its even share of the room at most', () => {
  assert.equal(S.freeFor({ freeMs: 100, capMs: 100, heldMs: 0, inputs: 2 }), 50);
  assert.equal(S.freeFor({ freeMs: 60, capMs: 100, heldMs: 40, inputs: 2 }), 10);
  assert.equal(S.freeFor({ freeMs: 20, capMs: 100, heldMs: 80, inputs: 2 }), 0);
  assert.equal(S.freeFor({ freeMs: 100, capMs: 100, heldMs: 0, inputs: 1 }), 100);
  assert.equal(S.freeFor({ freeMs: 5, capMs: 100, heldMs: 0, inputs: 2 }), 5);
});
