import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveCtx } from '../src/live-ctx.mjs';

class Game { tick() {} }
class Bank { addItem() {} }

function world() {
  const hooks = {};
  let off = false;
  class Ctx {
    #name = 'mod';
    get name() { return this.#name; }
    onModsLoaded(fn) { return [this.#name, fn]; }
    patch(Class, name) {
      const put = (kind) => (fn) => { hooks[`${Class.name}.${name} ${kind}`] = fn; };
      return { before: put('before'), after: put('after'), replace: put('replace') };
    }
  }
  const ctx = liveCtx(Object.freeze(new Ctx()), Game, () => off);
  return { ctx, hooks, setOff: (v) => { off = v; } };
}

test('the loop hooks run while the mod is on and do nothing while it is off', () => {
  const { ctx, hooks, setOff } = world();
  const seen = [];
  ctx.patch(Game, 'tick').after(function (result) { seen.push(['tick', this, result]); });
  ctx.patch(Game, 'exitOfflineLoop').before(function () { seen.push('exit'); });
  ctx.patch(Game, 'enterOfflineLoop').replace(function (original, a) { seen.push(['enter', a]); return original(a); });
  const self = {};
  hooks['Game.tick after'].call(self, 'r');
  assert.deepEqual(seen, [['tick', self, 'r']]);
  hooks['Game.exitOfflineLoop before'].call(self);
  assert.equal(hooks['Game.enterOfflineLoop replace'].call(self, (a) => `game ${a}`, 1), 'game 1');
  assert.equal(seen.length, 3);
  setOff(true);
  hooks['Game.tick after'].call(self, 'r');
  hooks['Game.exitOfflineLoop before'].call(self);
  assert.equal(hooks['Game.enterOfflineLoop replace'].call(self, (a) => `game ${a}`, 1), 'game 1');
  assert.equal(seen.length, 3);
});

test('everything else of the context is the mod loader\'s own', () => {
  const { ctx, hooks, setOff } = world();
  assert.equal(ctx.name, 'mod');
  const fn = () => {};
  assert.deepEqual(ctx.onModsLoaded(fn), ['mod', fn]);
  setOff(true);
  let ran = 0;
  ctx.patch(Bank, 'addItem').after(() => { ran += 1; });
  hooks['Bank.addItem after']();
  assert.equal(ran, 1);
});
