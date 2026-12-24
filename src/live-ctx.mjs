// The mod's context, with the game's loop left alone while the mod is off for the session (another mod that can't run
// beside it came in after it, so everything is registered already). Every module hooks Game's tick and the time you were
// away on its own: one place switches them all off. Only those: the other patches wait on a Folk at work, and there is
// none then. Pure: no game globals.

/** Game's methods that run the mod by themselves. */
export const LOOP_METHODS = Object.freeze(['tick', 'enterOfflineLoop', 'exitOfflineLoop']);

/** `ctx` as the modules get it: patches on the loop methods of `Game` do nothing while `isOff()`. */
export function liveCtx(ctx, Game, isOff) {
  const gate = (hooks) => ({
    before: (fn) => hooks.before(function (...args) { return isOff() ? undefined : fn.apply(this, args); }),
    after: (fn) => hooks.after(function (...args) { return isOff() ? undefined : fn.apply(this, args); }),
    replace: (fn) => hooks.replace(function (original, ...args) { return isOff() ? original(...args) : fn.call(this, original, ...args); }),
  });
  const patch = (Class, name) => {
    const hooks = ctx.patch(Class, name);
    return Class === Game && LOOP_METHODS.includes(name) ? gate(hooks) : hooks;
  };
  // Not a proxy on ctx itself: a frozen object's own members can't be answered differently.
  return new Proxy({}, {
    get: (_, key) => {
      if (key === 'patch') return patch;
      const value = ctx[key];
      return typeof value === 'function' ? value.bind(ctx) : value;
    },
    has: (_, key) => key in ctx,
  });
}
