// Translations. Strings are written in English in the code and looked up here by their English text,
// so a missing translation simply shows the English. Each language lives in js/lang/<code>.js and is
// loaded only when chosen.
const dicts = {};
let lang = 'en';
export const LANG_NAMES = [
  ['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'], ['it', 'Italiano'], ['pt', 'Português'],
  ['ja', '日本語'], ['zh', '中文（简体）'],
];
export const LANGS = LANG_NAMES; // kept for older callers
export function addLang(code, dict) { dicts[code] = dict; }
export async function loadLang(code) {
  if (code !== 'en' && !dicts[code]) {
    if (!LANG_NAMES.some(l => l[0] === code)) throw new Error('unknown language ' + code);
    const m = await import(`./lang/${code}.js`);
    dicts[code] = m.default;
  }
  setLang(code);
}
export function setLang(code) { lang = dicts[code] || code === 'en' ? code : 'en'; document.documentElement.lang = lang; }
export function getLang() { return lang; }
// locale for dates and times: the phone's own regional format when it speaks the chosen language, otherwise the chosen language
export const locale = () => (lang === String(navigator.language || 'en').slice(0, 2).toLowerCase() ? [] : lang);
// the phone's own language, if we have it
export function guessLang() {
  for (const l of navigator.languages || [navigator.language || 'en']) {
    const c = String(l).toLowerCase().split('-')[0];
    if (LANG_NAMES.some(x => x[0] === c)) return c;
  }
  return 'en';
}
export function t(s, vars) {
  let r = (lang !== 'en' && dicts[lang]?.[s]) || s;
  if (vars) r = r.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return r;
}
// Static page text: elements with data-t take their English text as the key; data-t-attr="aria-label,placeholder" does attributes.
export function translatePage(root = document) {
  for (const el of root.querySelectorAll('[data-t]')) {
    if (!el.dataset.en) el.dataset.en = el.textContent.trim();
    el.textContent = t(el.dataset.en);
  }
  for (const el of root.querySelectorAll('[data-t-attr]')) {
    for (const a of el.dataset.tAttr.split(',')) {
      const k = 'en' + a.replace(/(^|-)(\w)/g, (m, d, c) => c.toUpperCase());
      if (!el.dataset[k]) el.dataset[k] = el.getAttribute(a) || '';
      el.setAttribute(a, t(el.dataset[k]));
    }
  }
}
