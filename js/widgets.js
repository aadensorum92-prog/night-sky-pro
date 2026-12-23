// Home-screen widgets. The app works out a short "tonight" summary (already in the user's language) and hands it
// to the native widgets of the store apps through a small bridge plugin (native/ in this project). In a web browser
// the summary is only kept in local storage, since web pages cannot put widgets on a phone's home screen.
import { nightInfo, tonightState } from './tonight.js';
import { LCH, launchVisibility, timeKnown } from './launches.js';
import { observer, sunAltAt } from './satellites.js';
import { t, getLang, locale } from './i18n.js';

const KEY = 'nightsky.widget';
const bridge = () => window.Capacitor?.Plugins?.WidgetBridge || null;
const CARD8 = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const dirWord = az => t(CARD8[Math.round(az / 45) % 8]);

export function widgetSummary(loc, nowMs = Date.now()) {
  const N = nightInfo(nowMs, loc);
  const out = {
    v: 1, updated: nowMs, lang: getLang(), lat: loc.lat, lon: loc.lon,
    title: t('Tonight'),
    sunset: N.sunset, sunrise: N.sunrise, darkStart: N.darkStart, darkEnd: N.darkEnd,
    moon: { name: t(N.moon.name), pct: Math.round(N.moon.k * 100), rise: N.moon.rise, set: N.moon.set, k: N.moon.k },
    planets: N.planets.sort((a, b) => a.mag - b.mag).map(p => t(p.name)),
    labels: { sunset: t('Sunset'), dark: t('Dark sky'), moon: t('Moon'), pass: t('Passes'), launch: t('Launches'), planets: t('Planets tonight') },
  };
  // next good satellite pass (space stations first)
  const passes = (tonightState.passes || []).filter(p => p.visible.start.t > nowMs);
  const best = passes.find(p => p.sat.kind === 'station') || passes.find(p => p.visible.mag <= 2.5 && p.maxAlt >= 20);
  if (best) {
    const v = best.visible;
    out.pass = { name: best.sat.train ? best.sat.train.name : best.sat.label, start: v.start.t, end: v.end.t, maxAlt: Math.round(best.maxAlt), mag: +v.mag.toFixed(1),
      text: t('Appears {a} in the {d1}, highest {m}° in the {d2}, disappears in the {d3}', { a: new Date(v.start.t).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), d1: dirWord(v.start.az), m: Math.round(best.maxAlt), d2: dirWord(best.max.az), d3: dirWord(v.end.az) }) };
  }
  // next launch with a known time, preferring one that can be seen from here
  const obs = observer(loc.lat, loc.lon);
  const soon = LCH.list.filter(l => timeKnown(l) && l.net > nowMs - 10 * 60e3).slice(0, 12);
  let launch = null;
  for (const l of soon) { const vis = launchVisibility(l, loc, ms => sunAltAt(ms, obs)); if (vis) { launch = { l, vis }; break; } }
  if (!launch && soon.length) launch = { l: soon[0], vis: null };
  if (launch) {
    const { l, vis } = launch;
    out.launch = { name: l.mission || l.name, rocket: l.rocket, provider: l.provider, net: l.net, visible: !!vis, text: vis ? vis.text : t('Not visible from your location.') };
  }
  return out;
}

let last = '';
export async function updateWidgets(loc) {
  let data;
  try { data = widgetSummary(loc); } catch (e) { return null; }
  const json = JSON.stringify(data);
  try { localStorage.setItem(KEY, json); } catch { /* full */ }
  const b = bridge();
  if (b && json !== last) { last = json; await b.setData({ json }).catch(() => {}); }
  return data;
}
