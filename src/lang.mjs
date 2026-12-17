// Language installation for the 1.3.1 loader.
// The game keeps strings in the global lexical binding `loadedLangJson`, replaced
// wholesale by setLanguage() with the object returned from fetchLanguageJSON().
// We therefore (a) merge into the current object if it already exists and
// (b) wrap fetchLanguageJSON so the object *returned* for any later language
// change already carries our keys.

const SUPPORTED = ['en', 'de', 'fr', 'zh-CN', 'zh-TW', 'ja'];

export async function install(ctx, { mergeLang }) {
  const pick = (lang) => (SUPPORTED.includes(lang) ? lang : 'en');
  const read = async (code) => {
    try {
      return await ctx.loadData(`languages/${code}.json`);
    } catch (e) {
      console.error('[Worker Folks] Failed to load language file', code, e);
      return {};
    }
  };
  // English first, the language on top: a string a translation lacks still reads as English.
  const load = async (lang) => {
    const code = pick(lang);
    const en = await read('en');
    return code === 'en' ? en : { ...en, ...(await read(code)) };
  };

  // Japanese line breaks: the game keeps <html lang="en"> in every language, so the browser breaks Japanese inside
  // words. Marked "ja", the page breaks at phrases (word-break: auto-phrase in the stylesheet). Only while the game is
  // in Japanese; the page's own value comes back after. Another mod may already have marked it "ja" on load.
  const own = document.documentElement.getAttribute('lang');
  const pageLang = own && own !== 'ja' ? own : 'en';
  const markLang = (lang) => {
    try {
      const html = document.documentElement;
      if (lang === 'ja') html.setAttribute('lang', 'ja');
      else if (html.getAttribute('lang') === 'ja') html.setAttribute('lang', pageLang);
    } catch {}
  };

  const original = globalThis.fetchLanguageJSON;
  if (typeof original === 'function') {
    globalThis.fetchLanguageJSON = async (lang) => {
      const json = await original(lang);
      markLang(lang);
      return mergeLang(json, await load(lang));
    };
  }

  // Names set once on game objects, shop texts and the cards keep the language they were made in: setLanguage()
  // switches in place, without a reload. setLanguage stores the new strings, then calls updateUIForLanguageChange(),
  // so the event goes out first thing in that call. A timer started after fetchLanguageJSON can fire too early, while
  // another mod's wrapper of that function still awaits, and the old names would stay.
  const uiUpdate = globalThis.updateUIForLanguageChange;
  if (typeof uiUpdate === 'function') {
    globalThis.updateUIForLanguageChange = function (...args) {
      try { document.dispatchEvent(new CustomEvent('worker-folks-language')); } catch {}
      return uiUpdate.apply(this, args);
    };
  }

  // eslint-disable-next-line no-undef
  if (typeof loadedLangJson !== 'undefined' && loadedLangJson) {
    // eslint-disable-next-line no-undef
    const current = typeof setLang === 'string' ? setLang : 'en';
    markLang(current);
    // eslint-disable-next-line no-undef
    mergeLang(loadedLangJson, await load(current));
  }
}
