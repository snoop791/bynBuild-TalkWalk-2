/* Modular translation system. Languages are listed in locales/manifest.json; each language is one
   JSON file. Adding a language = add locales/<code>.json and one manifest entry. */
(function () {
  'use strict';
  const I18n = {
    lang: 'en',
    dir: 'ltr',
    dict: {},
    fallback: {},
    languages: [],
    defaultLang: 'en',

    async load(code) {
      const res = await fetch('locales/' + encodeURIComponent(code) + '.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('locale ' + code);
      return res.json();
    },

    async init(preferred) {
      const manifest = await (await fetch('locales/manifest.json', { cache: 'no-cache' })).json();
      this.languages = manifest.languages;
      this.defaultLang = manifest.default;
      this.fallback = await this.load(this.defaultLang);
      await this.set(this.resolve(preferred));
    },

    /* 'auto' or unknown codes resolve to the best supported language. */
    resolve(preferred) {
      const codes = this.languages.map((l) => l.code);
      if (preferred && preferred !== 'auto' && codes.includes(preferred)) return preferred;
      const nav = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']);
      for (const n of nav) {
        const base = String(n).toLowerCase().split('-')[0];
        if (codes.includes(base)) return base;
      }
      return this.defaultLang;
    },

    async set(code) {
      this.dict = code === this.defaultLang ? this.fallback : await this.load(code);
      this.lang = code;
      const meta = this.languages.find((l) => l.code === code);
      this.dir = meta && meta.dir === 'rtl' ? 'rtl' : 'ltr';
      document.documentElement.lang = code;
      document.documentElement.dir = this.dir;
      this.apply(document);
    },

    t(key, params) {
      let s = this.dict[key];
      if (s === undefined) s = this.fallback[key];
      if (s === undefined) return key;
      if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined ? params[k] : m));
      return s;
    },

    apply(root) {
      root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = this.t(el.getAttribute('data-i18n')); });
      root.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', this.t(el.getAttribute('data-i18n-aria'))); });
      document.title = this.t('app.title');
    },

    number(n, opts) { return new Intl.NumberFormat(this.lang, opts).format(n); },
    dateTime(d) { return new Intl.DateTimeFormat(this.lang, { dateStyle: 'medium', timeStyle: 'short' }).format(d); },
  };
  window.I18n = I18n;
})();
