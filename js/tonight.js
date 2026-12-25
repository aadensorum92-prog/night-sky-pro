// The Tonight screen: what is up tonight, satellite passes, rocket launches, upcoming sky events, and alerts.
import { yardHeight } from './backyard.js';
import { computeSky, mvec, vec, D2R, R2D, moonPhaseName } from './astro.js';
import { sat, observer, visiblePasses, sunAltAt } from './satellites.js';
import { LCH, loadLaunches, launchVisibility, providerGroup, timeKnown } from './launches.js';
import { allEvents } from './events.js';
import { addReminder, removeReminder, reminders, hasReminder, permission, setAutoAlerts, downloadIcs, alertsAreNative } from './alerts.js';
import { t, locale } from './i18n.js';

const $ = id => document.getElementById(id);
const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const card = az => t(CARD[Math.round(az / 45) % 8]);
const dirWord = az => t(['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(az / 45) % 8]);

let A = null; // app interface
const UI = { tab: 'sky', passFilter: 'top', provider: 'all', nearOnly: false, passes: null, passesAt: 0, passesBusy: false, events: null, eventsAt: 0 };
const ASET_KEY = 'nightskypro.alerts';
const ADEF = { iss: true, sats: false, launchNear: true, spacex: false, blue: false, allLaunch: false, meteors: true, eclipses: true, planets: false, moon: false, lead: 15 };
export const alertSettings = () => { try { return Object.assign({}, ADEF, JSON.parse(localStorage.getItem(ASET_KEY)) || {}); } catch { return { ...ADEF }; } };
const saveAlertSettings = s => { try { localStorage.setItem(ASET_KEY, JSON.stringify(s)); } catch { /* full */ } };

// ---------- small DOM helpers ----------
const snapNote = ms => h('p', 'note', t('Live data couldn’t be downloaded, so this uses a saved copy from {date}.', { date: new Date(ms).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }) }));
function h(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function btn(label, fn, cls = 'btn sm') { const b = h('button', cls, label); b.onclick = fn; return b; }
const fmtTime = ms => new Date(ms).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
function fmtDay(ms) {
  const n = new Date(), day = x => Math.floor((x - new Date(x).getTimezoneOffset() * MIN) / DAY), k = day(ms) - day(n.getTime());
  if (k === 0) return t('Today'); if (k === 1) return t('Tomorrow'); if (k === -1) return t('Yesterday');
  return new Date(ms).toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' });
}
const when = ms => `${fmtDay(ms)} ${fmtTime(ms)}`;
function countdown(ms) {
  const d = ms - Date.now(), a = Math.abs(d);
  const s = a < HOUR ? Math.round(a / MIN) + ' min' : a < 2 * DAY ? Math.floor(a / HOUR) + ' h ' + Math.round((a % HOUR) / MIN) + ' min' : Math.round(a / DAY) + ' ' + t('days');
  return d >= 0 ? t('in {s}', { s }) : t('{s} ago', { s });
}

// ---------- Sun, Moon and planets for tonight ----------
function altOf(ms, id, loc) {
  const sky = computeSky(new Date(ms), loc.lat, loc.lon);
  const b = sky.bodies.find(x => x.id === id), e = mvec(sky.toEnu, b.dir);
  return { alt: Math.asin(Math.max(-1, Math.min(1, e[2]))) * R2D, az: (Math.atan2(e[0], e[1]) * R2D + 360) % 360, b, sky };
}
function crossing(f, a, b, level, rising) {
  for (let i = 0; i < 24; i++) { const m = (a + b) / 2; ((f(m) > level) === rising) ? (b = m) : (a = m); }
  return (a + b) / 2;
}
// times when body `id` crosses `level` (deg) going up / down between t0 and t1
function crossings(id, loc, t0, t1, level, step = 10 * MIN) {
  const f = ms => altOf(ms, id, loc).alt, out = [];
  let pa = f(t0);
  for (let ms = t0 + step; ms <= t1; ms += step) {
    const a = f(ms);
    if (pa <= level && a > level) out.push({ t: crossing(f, ms - step, ms, level, true), up: true });
    if (pa > level && a <= level) out.push({ t: crossing(f, ms - step, ms, level, false), up: false });
    pa = a;
  }
  return out;
}
export function nightInfo(nowMs, loc) {
  // the night we are in, or the coming one
  const sunNow = altOf(nowMs, 'sun', loc).alt;
  const t0 = sunNow < -0.833 ? nowMs - 16 * HOUR : nowMs - HOUR, t1 = t0 + 40 * HOUR;
  const sc = crossings('sun', loc, t0, t1, -0.833, 15 * MIN);
  const set = sc.find(c => !c.up && (sunNow < -0.833 ? c.t < nowMs : c.t > nowMs - HOUR));
  let start = set ? set.t : null;
  if (sunNow < -0.833 && !set) start = sc.filter(c => !c.up && c.t < nowMs).pop()?.t ?? null;
  const rise = sc.find(c => c.up && c.t > (start ?? nowMs));
  const end = rise ? rise.t : null;
  const N = { sunset: start, sunrise: end, polar: !start && !end ? (sunNow > 0 ? 'day' : 'night') : null };
  const s0 = start ?? nowMs, s1 = end ?? s0 + 12 * HOUR;
  const tw = (lvl) => { const c = crossings('sun', loc, s0 - HOUR, s1 + HOUR, lvl, 10 * MIN); return [c.find(x => !x.up)?.t ?? null, c.find(x => x.up)?.t ?? null]; };
  [N.civilEnd, N.civilStart] = tw(-6);
  [N.darkStart, N.darkEnd] = tw(-18);
  const mid = (s0 + s1) / 2, m = altOf(mid, 'moon', loc);
  N.moon = { k: m.b.k, name: moonPhaseName(m.b.k, altOf(mid + 6 * HOUR, 'moon', loc).b.k > m.b.k) };
  const mc = crossings('moon', loc, s0 - 8 * HOUR, s1 + 8 * HOUR, 0.125, 15 * MIN);
  N.moon.rise = mc.find(c => c.up)?.t ?? null; N.moon.set = mc.find(c => !c.up && c.t > (N.moon.rise ?? s0 - 8 * HOUR))?.t ?? mc.find(c => !c.up)?.t ?? null;
  // planets: when they are up while the sky is dark enough to see them
  N.planets = [];
  const ids = ['mercury', 'venus', 'mars', 'jupiter', 'saturn'];
  const samples = [];
  for (let ms = s0; ms <= s1; ms += 15 * MIN) {
    const sky = computeSky(new Date(ms), loc.lat, loc.lon), sun = sky.bodies[0];
    const sa = Math.asin(mvec(sky.toEnu, sun.dir)[2]) * R2D;
    samples.push({ ms, sky, sa });
  }
  for (const id of ids) {
    let best = null, first = null, last = null;
    for (const s of samples) {
      const b = s.sky.bodies.find(x => x.id === id), e = mvec(s.sky.toEnu, b.dir), alt = Math.asin(e[2]) * R2D;
      const dark = s.sa < (id === 'mercury' || id === 'venus' ? -3 : -8);
      if (!dark || alt < 6) continue;
      if (!first) first = s.ms; last = s.ms;
      if (!best || alt > best.alt) best = { ms: s.ms, alt, az: (Math.atan2(e[0], e[1]) * R2D + 360) % 360, mag: b.mag, name: b.name };
    }
    if (best) N.planets.push({ id, ...best, first, last });
  }
  return N;
}

// ---------- rendering ----------
export function initTonight(app) {
  A = app;
  for (const b of document.querySelectorAll('#tnTabs button')) b.onclick = () => { UI.tab = b.dataset.tab; renderTonight(); };
}
export function openTonight(tab) {
  if (tab) UI.tab = tab;
  renderTonight();
}

export function renderTonight() {
  if (!A) return;
  for (const b of document.querySelectorAll('#tnTabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === UI.tab));
  const body = $('tnBody'); body.textContent = '';
  const loc = A.loc(), now = A.now().getTime();
  if (Math.abs(now - Date.now()) > 2 * MIN) {
    const n = h('div', 'tn-shift');
    n.append(h('span', '', t('Showing the sky for {d}.', { d: when(now) })), btn(t('Back to now'), () => { A.resetTime(); renderTonight(); }, 'btn sm'));
    body.append(n);
  }
  if (UI.tab === 'sky') renderSky(body, loc, now);
  else if (UI.tab === 'passes') renderPasses(body, loc, now);
  else if (UI.tab === 'launches') renderLaunches(body, loc, now);
  else if (UI.tab === 'events') renderEvents(body, loc, now);
  else renderAlerts(body);
}

function item(title, lines, actions, opts = {}) {
  const li = h('div', 'tn-item' + (opts.dim ? ' dim' : '') + (opts.hl ? ' hl' : ''));
  const head = h('div', 'tn-h');
  if (opts.icon) head.append(h('span', 'tn-ic ' + opts.icon));
  head.append(h('b', '', title));
  if (opts.badge) head.append(h('span', 'tn-badge ' + (opts.badgeCls || ''), opts.badge));
  li.append(head);
  for (const l of lines.filter(Boolean)) li.append(h('div', 'tn-l', l));
  if (actions && actions.length) { const a = h('div', 'tn-acts'); a.append(...actions); li.append(a); }
  return li;
}
function remindBtn(r) {
  const on = hasReminder(r.id);
  const b = btn(on ? t('Reminder set') : t('Remind me'), async () => {
    if (hasReminder(r.id)) { await removeReminder(r.id); A.toast(t('Reminder removed')); }
    else {
      const p = await permission(true);
      await addReminder(r);
      A.toast(p === 'granted' ? t('Reminder set for {time}', { time: when(r.t) }) : t('Reminder set. Allow notifications to be alerted, or add it to your calendar.'), 4500);
    }
    renderTonight();
  }, 'btn sm' + (on ? ' on' : ''));
  return b;
}
const calBtn = ev => btn(t('Calendar'), () => downloadIcs(ev));

function renderSky(body, loc, now) {
  let N;
  try { N = nightInfo(now, loc); } catch (e) { body.append(h('p', 'note', String(e))); return; }
  const sum = h('div', 'tn-sum');
  const cell = (k, v) => { const c = h('div', 'tn-c'); c.append(h('small', '', k), h('b', '', v)); sum.append(c); };
  if (N.polar) cell(t('Sun'), N.polar === 'day' ? t('Up all night') : t('Down all day'));
  else {
    cell(t('Sunset'), N.sunset ? fmtTime(N.sunset) : '—');
    cell(t('Dark sky'), N.darkStart && N.darkEnd ? `${fmtTime(N.darkStart)}–${fmtTime(N.darkEnd)}` : t('Never fully dark'));
    cell(t('Sunrise'), N.sunrise ? fmtTime(N.sunrise) : '—');
  }
  cell(t('Moon'), `${t(N.moon.name)} · ${Math.round(N.moon.k * 100)}%`);
  cell(t('Moonrise'), N.moon.rise ? fmtTime(N.moon.rise) : '—');
  cell(t('Moonset'), N.moon.set ? fmtTime(N.moon.set) : '—');
  body.append(sum);
  body.append(h('h3', '', t('Planets tonight')));
  if (!N.planets.length) body.append(h('p', 'note', t('No bright planets are well placed tonight.')));
  for (const p of N.planets.sort((a, b) => a.mag - b.mag)) {
    const span = p.first && p.last && p.last - p.first > 20 * MIN ? t('Visible {a}–{b}', { a: fmtTime(p.first), b: fmtTime(p.last) }) : t('Briefly visible around {a}', { a: fmtTime(p.ms) });
    const yard = yardLine(p, loc);
    body.append(item(t(p.name), [span, yard, t('Best at {time}: {alt}° high in the {dir}', { time: fmtTime(p.ms), alt: Math.round(p.alt), dir: dirWord(p.az) }), t('Brightness: magnitude {m}', { m: p.mag.toFixed(1) })],
      [btn(t('Show in sky'), () => A.show({ body: p.id, name: t(p.name), time: Math.abs(p.ms - now) < 30 * MIN || (now > p.first && now < p.last) ? null : p.ms, fov: 40 }))], { icon: 'planet' }));
  }
  // the next few things worth knowing
  const soon = [];
  if (UI.passes) soon.push(...UI.passes.filter(p => highlight(p) && p.visible.start.t > now && p.visible.start.t < now + 18 * HOUR).slice(0, 2).map(p => ['passes', `${satName(p.sat)} · ${when(p.visible.start.t)}`]));
  for (const l of LCH.list.filter(l => l.net > now && l.net < now + 2 * DAY).slice(0, 3)) soon.push(['launches', `${l.mission || l.name} · ${when(l.net)}`]);
  if (soon.length) {
    body.append(h('h3', '', t('Coming up')));
    for (const [tab, s] of soon) { const b = btn(s, () => { UI.tab = tab; renderTonight(); }, 'tn-link'); body.append(b); }
  }
  if (!UI.passes && !UI.passesBusy && sat.list.length) computePasses(loc, now);
  if (LCH.status === 'idle') getLaunches();
}

// With your own horizon saved: when a planet clears your trees and roofs, and when it goes behind them again.
function yardLine(p, loc) {
  if (yardHeight(0) === null || !p.first) return null;
  const seen = ms => { const q = altOf(ms, p.id, loc); return q.alt > yardHeight(q.az); }, step = 5 * MIN;
  const edge = (a, b) => { const up = seen(b); for (let i = 0; i < 12; i++) { const m = (a + b) / 2; if (seen(m) === up) b = m; else a = m; } return (a + b) / 2; };
  let from = null, to = null, was = seen(p.first), longest = null;
  if (was) from = p.first;
  for (let ms = p.first + step; ms <= p.last + step; ms += step) {
    const is = ms <= p.last && seen(ms);
    if (is && !was) from = edge(ms - step, ms);
    if (!is && was) { to = ms > p.last ? p.last : edge(ms - step, ms); if (!longest || to - from > longest[1] - longest[0]) longest = [from, to]; }
    was = is;
  }
  if (!longest || longest[1] - longest[0] < 5 * MIN) return t('Stays behind your horizon all night');
  const [a, b] = longest, late = a > p.first + 4 * MIN, early = b < p.last - 4 * MIN;
  return late && early ? t('Clears your horizon at {a}, gone behind it at {b}', { a: fmtTime(a), b: fmtTime(b) }) : late ? t('Clears your horizon at {a}', { a: fmtTime(a) }) : early ? t('Goes behind your horizon at {b}', { b: fmtTime(b) }) : t('Clear of your horizon the whole time');
}

const satName = s => s.train ? s.train.name : s.label;
// the passes most people want to see: space stations, satellite trains and bright, high passes
const highlight = p => p.sat.kind === 'station' || (p.sat.train && p.visible.mag <= 4.5) || (p.visible.mag <= 2.5 && p.maxAlt >= 20);
const PASS_FILTERS = { top: highlight, station: p => p.sat.kind === 'station', train: p => !!p.sat.train, all: () => true };
async function computePasses(loc, now) {
  if (UI.passesBusy) return;
  UI.passesBusy = true;
  try {
    UI.passes = await visiblePasses(observer(loc.lat, loc.lon), now - 10 * MIN, 48);
    UI.passesAt = now; UI.passesLoc = loc.lat + ',' + loc.lon;
  } finally { UI.passesBusy = false; }
  if ($('tonight').classList.contains('open')) renderTonight();
  refreshAutoAlerts();
}
function brightWord(m) { return m < -2 ? t('very bright') : m < 0 ? t('bright') : m < 2 ? t('easy to see') : m < 3.5 ? t('faint') : t('very faint'); }

function renderPasses(body, loc, now) {
  if (!sat.list.length) {
    if (sat.status === 'error') { body.append(h('p', 'note', t('Couldn’t download satellite data. Check your connection.')), btn(t('Try again'), () => { A.loadSats(true).then(() => renderTonight()); renderTonight(); })); return; }
    body.append(h('p', 'note', t('Satellite data is loading…')));
    if (sat.status !== 'loading') A.loadSats().then(() => { if (UI.tab === 'passes') renderTonight(); });
    return;
  }
  if (sat.snapshot) body.append(snapNote(sat.snapshot));
  const stale = !UI.passes || Math.abs(now - UI.passesAt) > 20 * MIN || UI.passesLoc !== loc.lat + ',' + loc.lon;
  if (stale) { body.append(h('p', 'note', t('Working out passes over your location…'))); computePasses(loc, now); if (!UI.passes) return; }
  const all = UI.passes.filter(p => p.visible.end.t > now - 2 * MIN);
  const chips = h('div', 'chips');
  for (const [k, label] of [['top', t('Best')], ['station', t('Space stations')], ['train', t('Satellite trains')], ['all', t('All')]]) {
    const c = btn(`${label} (${all.filter(PASS_FILTERS[k]).length})`, () => { UI.passFilter = k; renderTonight(); }, 'chip'); c.setAttribute('aria-pressed', String(UI.passFilter === k)); chips.append(c);
  }
  body.append(chips);
  const list = all.filter(PASS_FILTERS[UI.passFilter]);
  body.append(h('p', 'note', t('Passes visible from here in the next 2 days: the satellite is lit by the Sun while your sky is dark.')));
  if (!list.length) body.append(h('p', 'note', t('No visible passes in the next 2 days.')));
  for (const p of list.slice(0, 40)) {
    const v = p.visible, s = p.sat, name = satName(s);
    const live = v.start.t <= now && v.end.t >= now;
    const lines = [
      live ? t('Passing over now!') : `${when(v.start.t)} · ${countdown(v.start.t)}`,
      t('Appears {a} in the {d1}, highest {m}° in the {d2}, disappears in the {d3}', { a: fmtTime(v.start.t), d1: dirWord(v.start.az), m: Math.round(p.maxAlt), d2: dirWord(p.max.az), d3: dirWord(v.end.az) }),
      `${t('Brightness')}: ${v.mag.toFixed(1)} (${brightWord(v.mag)}) · ${Math.max(1, Math.round((v.end.t - v.start.t) / MIN))} min`,
      yardHeight(0) !== null && p.maxAlt < yardHeight(p.max.az) ? t('Hidden behind your horizon') : null,
      s.train ? t('{n} satellites in a line, launched {d}', { n: s.train.count, d: new Date(s.train.launchMs).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }) }) : null,
    ];
    const r = { id: `pass:${s.norad}:${Math.round(v.start.t / MIN)}`, t: v.start.t - alertSettings().lead * MIN, at: v.start.t, title: t('{name} pass soon', { name }), body: lines[1], kind: 'pass' };
    body.append(item(name, lines, [
      btn(t('Show in sky'), () => A.show({ sat: s, time: live ? null : v.start.t - 20e3, fov: 90 })),
      remindBtn(r), calBtn({ id: r.id, start: v.start.t, end: v.end.t, title: name, body: lines[1] + '\n' + lines[2], alarmMin: alertSettings().lead }),
    ], { icon: s.kind === 'station' ? 'iss' : 'sat', hl: live, badge: s.kind === 'station' ? t('Crewed') : null }));
  }
}

let lchBusy = null;
export function getLaunches(force) {
  if (!lchBusy) lchBusy = loadLaunches(force).then(r => { lchBusy = null; if (UI.tab === 'launches' && $('tonight').classList.contains('open')) renderTonight(); refreshAutoAlerts(); return r; });
  return lchBusy;
}
function renderLaunches(body, loc, now) {
  if (!LCH.list.length) {
    if (LCH.status === 'error') { body.append(h('p', 'note', t('Couldn’t load the launch schedule. Check your connection.')), btn(t('Try again'), () => { getLaunches(true); renderTonight(); })); return; }
    body.append(h('p', 'note', t('Loading upcoming launches…')));
    getLaunches();
    return;
  }
  if (LCH.snapshot) body.append(snapNote(LCH.snapshot));
  const chips = h('div', 'chips');
  for (const [k, label] of [['all', t('All')], ['SpaceX', 'SpaceX'], ['Blue Origin', 'Blue Origin'], ['Rocket Lab', 'Rocket Lab'], ['ULA', 'ULA'], ['other', t('Others')]]) {
    const c = btn(label, () => { UI.provider = k; renderTonight(); }, 'chip'); c.setAttribute('aria-pressed', String(UI.provider === k)); chips.append(c);
  }
  const near = btn(t('Visible from here'), () => { UI.nearOnly = !UI.nearOnly; renderTonight(); }, 'chip'); near.setAttribute('aria-pressed', String(UI.nearOnly)); near.style.setProperty('--c', '#ffb36b');
  chips.append(near);
  body.append(chips);
  const obs = observer(loc.lat, loc.lon);
  let n = 0;
  for (const l of LCH.list) {
    const g = providerGroup(l);
    if (UI.provider !== 'all' && (UI.provider === 'other' ? ['SpaceX', 'Blue Origin', 'Rocket Lab', 'ULA'].includes(g) : g !== UI.provider)) continue;
    const vis = launchVisibility(l, loc, ms => sunAltAt(ms, obs));
    if (UI.nearOnly && !vis) continue;
    const exact = timeKnown(l), past = l.net < now;
    const time = exact ? `${when(l.net)} · ${countdown(l.net)}` : t('Not before {d}', { d: new Date(l.net).toLocaleDateString(locale(), { month: 'long', day: l.prec === 'MON' ? undefined : 'numeric', year: 'numeric' }) });
    const lines = [`${l.rocket} · ${l.provider}`, time, l.site.split(',')[0] + (l.country ? ` (${l.country})` : ''),
      vis ? '★ ' + vis.text : t('Not visible from your location.')];
    const acts = [];
    if (vis && exact) acts.push(btn(t('Show path'), () => A.show({ launch: l, name: l.mission || l.name, time: now > l.net + 10 * MIN || now < l.net - 30 * MIN ? l.net - 20e3 : null, fov: 100 })));
    if (exact && !past) {
      const r = { id: `launch:${l.id}`, t: l.net - alertSettings().lead * MIN, at: l.net, title: t('Launch soon: {m}', { m: l.mission || l.name }), body: `${l.rocket} · ${l.site.split(',')[0]}` + (vis ? ' — ' + vis.text : ''), kind: 'launch' };
      acts.push(remindBtn(r), calBtn({ id: r.id, start: l.ws || l.net, end: Math.max(l.we || 0, (l.ws || l.net) + 30 * MIN), title: `${l.mission || l.name} (${l.rocket})`, body: r.body + '\n' + t('Launch data: The Space Devs'), alarmMin: alertSettings().lead }));
    }
    const st = l.status === 'Go' ? ['Go', 'go'] : l.status === 'TBC' ? [t('To be confirmed'), 'tbc'] : l.status === 'TBD' ? [t('Date not set'), 'tbd'] : [l.statusName, ''];
    body.append(item(l.mission || l.name, lines, acts, { icon: 'rocket', badge: st[0], badgeCls: st[1], dim: !vis && !UI.nearOnly && false, hl: vis && vis.quality >= 2 }));
    if (++n >= 40) break;
  }
  if (!n) body.append(h('p', 'note', UI.nearOnly ? t('None of the upcoming launches can be seen from here.') : t('No launches match.')));
  body.append(h('p', 'note', t('Launch times and status: The Space Devs, Launch Library 2 (free open data), updated every 2 hours. Paths in the sky are estimates from a typical ascent and the likely orbit.')));
}

function eventInfo(e, loc) {
  const sh = e.shower;
  switch (e.type) {
    case 'meteor': {
      const visible = sh.dec > loc.lat - 90 + 10;
      const moon = e.moonK > 0.6 ? t('Bright Moon ({p}% lit) will hide fainter meteors.', { p: Math.round(e.moonK * 100) }) : e.moonK < 0.3 ? t('Dark Moon: good conditions.') : t('Moon {p}% lit.', { p: Math.round(e.moonK * 100) });
      return { icon: 'meteor', title: t('{name} meteor shower peak', { name: t(sh.name) }),
        lines: [visible ? t('Up to about {n} meteors an hour under a dark sky; best after midnight.', { n: sh.zhr }) : t('The radiant stays low or below your horizon: few meteors from here.'), moon, t('Active {a} – {b}. From {p}.', { a: fmtDate(e.start), b: fmtDate(e.end), p: sh.parent })],
        dir: () => vec(sh.ra, sh.dec), showTime: nightOf(e.t, 2), good: visible && e.moonK < 0.5 && sh.zhr >= 15, alertAt: eveningOf(e.t), cat: 'meteors' };
    }
    case 'eclipse': {
      if (e.body === 'moon') {
        const kinds = { total: t('Total lunar eclipse'), partial: t('Partial lunar eclipse'), penumbral: t('Penumbral lunar eclipse') };
        const up = altOf(e.t, 'moon', loc).alt > 0;
        const lines = [up ? t('Visible from here: the Moon is up at mid-eclipse ({time}).', { time: fmtTime(e.t) }) : t('Not visible from here: the Moon is below your horizon.')];
        if (e.T) lines.push(t('Totality {a}–{b}', { a: fmtTime(e.T[0]), b: fmtTime(e.T[1]) }));
        else if (e.U) lines.push(t('Partial phase {a}–{b}', { a: fmtTime(e.U[0]), b: fmtTime(e.U[1]) }));
        if (e.kind === 'penumbral') lines.push(t('A subtle shading of the Moon; hard to notice.'));
        return { icon: 'eclipse', title: kinds[e.kind], lines, body: 'moon', showTime: e.t, good: up && e.kind !== 'penumbral', alertAt: (e.U ? e.U[0] : e.t) - 30 * MIN, cat: 'eclipses' };
      }
      const kinds = { total: t('Total solar eclipse'), annular: t('Annular solar eclipse'), partial: t('Partial solar eclipse') };
      const L = e.local;
      const lines = L ? [L.central ? (e.kind === 'total' ? t('TOTAL from here at {time}!', { time: fmtTime(L.max) }) : t('Ring of fire from here at {time}!', { time: fmtTime(L.max) })) : t('Partial from here: {p}% of the Sun covered at {time}.', { p: Math.min(99, Math.round(L.obscuration * 100)), time: fmtTime(L.max) }),
        t('Starts {a}, ends {b}.', { a: fmtTime(L.c1), b: fmtTime(L.c4) }), t('Never look at the Sun without certified eclipse glasses.')] : [t('Not visible from your location.')];
      return { icon: 'eclipse', title: kinds[e.kind], lines, body: 'sun', showTime: L ? L.max : e.t, good: !!L, alertAt: L ? L.c1 - 30 * MIN : null, cat: 'eclipses' };
    }
    case 'conj': {
      const v = bestDark(e.t, loc, e.dirFn);
      return { icon: 'conj', title: e.title, lines: [t('{d}° apart', { d: e.sep < 1 ? e.sep.toFixed(1) : e.sep.toFixed(1) }), v ? t('Look {dir}, {alt}° high, around {time}.', { dir: dirWord(v.az), alt: Math.round(v.alt), time: fmtTime(v.ms) }) : t('Too close to the Sun or below your horizon in darkness.')],
        dir: e.dirFn, showTime: v ? v.ms : e.t, good: !!v, alertAt: v ? v.ms - HOUR : null, cat: e.a === 'moon' ? 'moon' : 'planets' };
    }
    case 'opp': {
      const nm = t(e.planet.charAt(0).toUpperCase() + e.planet.slice(1));
      return { icon: 'planet', title: t('{p} at opposition', { p: nm }), lines: [t('Closest and brightest of the year (magnitude {m}), up all night.', { m: e.mag.toFixed(1) })], dir: e.dirFn, showTime: nightOf(e.t, 0), good: true, alertAt: eveningOf(e.t), cat: 'planets' };
    }
    case 'elong': {
      const nm = t(e.planet.charAt(0).toUpperCase() + e.planet.slice(1));
      return { icon: 'planet', title: t('{p} at greatest elongation', { p: nm }), lines: [e.east ? t('{d}° from the Sun: best seen in the west after sunset.', { d: Math.round(e.elong) }) : t('{d}° from the Sun: best seen in the east before sunrise.', { d: Math.round(e.elong) })],
        dir: e.dirFn, showTime: e.east ? eveningOf(e.t) + HOUR : nightOf(e.t, 5), good: true, alertAt: e.east ? eveningOf(e.t) : null, cat: 'planets' };
    }
    case 'phase': {
      const lines = [];
      if (e.super) lines.push(t('A supermoon: the Moon is near its closest ({km} km), so it looks a little bigger and brighter.', { km: Math.round(e.dist).toLocaleString() }));
      if (e.q === 0) lines.push(t('Darkest nights of the month: best for faint galaxies and the Milky Way.'));
      return { icon: 'moon' + e.q, title: t(e.name) + (e.super ? ' · ' + t('Supermoon') : ''), lines, body: 'moon', showTime: e.q === 0 ? null : e.t, good: e.super || e.q === 0, alertAt: e.q === 2 ? eveningOf(e.t) : null, cat: 'moon' };
    }
    case 'season': {
      const longest = (e.q === 3) === (loc.lat >= 0);
      const lines = e.q % 2 ? [longest ? t('The longest night of the year.') : t('The shortest night of the year.')] : [t('Day and night are about equal everywhere.')];
      return { icon: 'season', title: t(e.name), lines, good: false, cat: 'season' };
    }
  }
  return { title: e.type, lines: [] };
}
function fmtDate(ms) { return new Date(ms).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }); }
// local clock time `hour` in the night after the day of ms
function nightOf(ms, hour) { const d = new Date(ms); d.setHours(hour, 0, 0, 0); if (hour < 12 && d.getTime() < ms - 12 * HOUR) d.setDate(d.getDate() + 1); return d.getTime(); }
function eveningOf(ms) { const d = new Date(ms); d.setHours(19, 30, 0, 0); if (d.getTime() > ms + 12 * HOUR) d.setDate(d.getDate() - 1); return d.getTime(); }
// best moment in the dark around ms to see a direction (highest while the Sun is down)
function bestDark(ms, loc, dirFn) {
  let best = null;
  for (let x = ms - 14 * HOUR; x <= ms + 14 * HOUR; x += 30 * MIN) {
    const sky = computeSky(new Date(x), loc.lat, loc.lon), sa = Math.asin(mvec(sky.toEnu, sky.bodies[0].dir)[2]) * R2D;
    if (sa > -7) continue;
    const e = mvec(sky.toEnu, dirFn(sky)), alt = Math.asin(e[2]) * R2D;
    if (alt > 8 && (!best || alt > best.alt + 2 || (Math.abs(alt - best.alt) <= 2 && Math.abs(x - ms) < Math.abs(best.ms - ms)))) best = { ms: x, alt, az: (Math.atan2(e[0], e[1]) * R2D + 360) % 360 };
  }
  return best;
}

function eventsFor(loc, now) {
  const key = loc.lat.toFixed(2) + ',' + loc.lon.toFixed(2) + ',' + Math.floor(now / (6 * HOUR));
  if (UI.eventsKey !== key) { UI.events = allEvents(now - DAY, now + 75 * DAY, loc); UI.eventsKey = key; }
  return UI.events;
}

function renderEvents(body, loc, now) {
  const list = eventsFor(loc, now);
  body.append(h('p', 'note', t('Worked out on your phone for your location, for the next 75 days.')));
  let lastMonth = '';
  for (const e of list) {
    if (e.type === 'phase' && !(e.q === 0 || e.q === 2)) continue;
    if (e.t < now - 12 * HOUR && !(e.end > now)) continue; // already over
    const info = eventInfo(e, loc);
    const m = new Date(e.t).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
    if (m !== lastMonth) { body.append(h('h3', '', m)); lastMonth = m; }
    const acts = [];
    if (info.dir || info.body) acts.push(btn(t('Show in sky'), () => A.show({ dirFn: info.dir, body: info.body, name: info.title, time: info.showTime, fov: info.icon === 'meteor' ? 100 : 30 })));
    if (info.alertAt && info.alertAt > now) {
      const r = { id: `ev:${e.type}:${Math.round(e.t / MIN)}`, t: info.alertAt, at: e.t, title: info.title, body: info.lines[0] || '', kind: 'event' };
      acts.push(remindBtn(r), calBtn({ id: r.id, start: info.showTime || e.t, end: (info.showTime || e.t) + HOUR, title: info.title, body: info.lines.join('\n'), alarmMin: 30 }));
    }
    body.append(item(info.title, [`${when(e.t)} · ${countdown(e.t)}`, ...info.lines], acts, { icon: info.icon, hl: info.good, dim: !info.good && e.type !== 'season' && e.type !== 'phase' }));
  }
}

function renderAlerts(body) {
  const S = alertSettings();
  const perm = h('div', 'tn-perm');
  body.append(perm);
  permission(false).then(p => {
    perm.textContent = '';
    if (p === 'granted') perm.append(h('p', 'note', alertsAreNative() ? t('Notifications are on.') : t('Notifications are on. In a web browser they arrive while Night Sky is open (also in a background tab). Use Calendar for reminders that always arrive.')));
    else if (p === 'unsupported') perm.append(h('p', 'note', t('This browser can’t show notifications. Use Calendar to get reminders.')));
    else if (p === 'denied') perm.append(h('p', 'note', t('Notifications are blocked for Night Sky. Allow them in your browser or phone settings.')));
    else perm.append(btn(t('Allow notifications'), async () => { await permission(true); renderTonight(); refreshAutoAlerts(); }, 'btn pri'));
  });
  body.append(h('h3', '', t('Alert me about')));
  const chips = h('div', 'chips');
  const opts = [['iss', t('Space station passes')], ['sats', t('Bright satellites & trains')], ['launchNear', t('Launches I can see')], ['spacex', t('All SpaceX launches')], ['blue', t('All Blue Origin launches')],
    ['allLaunch', t('Every launch')], ['meteors', t('Meteor showers')], ['eclipses', t('Eclipses')], ['planets', t('Planets & conjunctions')], ['moon', t('Full Moon & Moon events')]];
  for (const [k, label] of opts) {
    const c = btn(label, () => { S[k] = !S[k]; saveAlertSettings(S); renderTonight(); refreshAutoAlerts(); }, 'chip');
    c.setAttribute('aria-pressed', String(!!S[k])); chips.append(c);
  }
  body.append(chips);
  const row = h('div', 'row');
  row.append(h('label', '', t('Alert this long before')));
  const sel = h('select'); for (const m of [5, 10, 15, 30, 60]) { const o = h('option', '', m + ' min'); o.value = m; if (m === S.lead) o.selected = true; sel.append(o); }
  sel.onchange = () => { S.lead = +sel.value; saveAlertSettings(S); refreshAutoAlerts(); };
  row.append(sel); body.append(row);
  body.append(h('h3', '', t('Scheduled')));
  const list = reminders().filter(r => r.t > Date.now());
  if (!list.length) body.append(h('p', 'note', t('Nothing scheduled yet.')));
  for (const r of list.slice(0, 30)) body.append(item(r.title, [`${when(r.at || r.t)} · ${t('alert at {time}', { time: fmtTime(r.t) })}`, r.body], [btn(t('Remove'), async () => { await removeReminder(r.id); renderTonight(); })], { icon: r.kind === 'launch' ? 'rocket' : r.kind === 'pass' ? 'sat' : 'bell' }));
}

// Automatic alerts from the settings, for the next few days
let autoBusy = false;
export async function refreshAutoAlerts() {
  if (!A || autoBusy) return;
  autoBusy = true;
  try {
    const S = alertSettings(), loc = A.loc(), now = Date.now(), lead = S.lead * MIN, out = [];
    if ((S.iss || S.sats) && sat.list.length) {
      if (!UI.passes || Math.abs(now - UI.passesAt) > 3 * HOUR) { autoBusy = false; await computePasses(loc, now); autoBusy = true; }
      for (const p of UI.passes || []) {
        const s = p.sat, isSt = s.kind === 'station';
        if (!(isSt ? S.iss : S.sats) || p.visible.start.t < now || p.visible.start.t > now + 2 * DAY) continue;
        if (!isSt && p.visible.mag > 2.5 && !s.train) continue;
        out.push({ id: `auto:pass:${s.norad}:${Math.round(p.visible.start.t / MIN)}`, t: p.visible.start.t - lead, at: p.visible.start.t, auto: true, kind: 'pass',
          title: t('{name} pass in {m} min', { name: satName(s), m: S.lead }), body: t('Look {dir}, rising to {alt}°. Brightness {mag}.', { dir: dirWord(p.visible.start.az), alt: Math.round(p.maxAlt), mag: p.visible.mag.toFixed(1) }) });
      }
    }
    if (S.launchNear || S.spacex || S.blue || S.allLaunch) {
      if (LCH.status === 'idle') await getLaunches();
      const obs = observer(loc.lat, loc.lon);
      for (const l of LCH.list) {
        if (!timeKnown(l) || l.net < now || l.net > now + 7 * DAY) continue;
        const g = providerGroup(l), vis = launchVisibility(l, loc, ms => sunAltAt(ms, obs));
        if (!(S.allLaunch || (S.spacex && g === 'SpaceX') || (S.blue && g === 'Blue Origin') || (S.launchNear && vis))) continue;
        out.push({ id: `auto:launch:${l.id}:${Math.round(l.net / MIN)}`, t: l.net - lead, at: l.net, auto: true, kind: 'launch',
          title: t('Launch in {m} min: {name}', { m: S.lead, name: l.mission || l.name }), body: `${l.rocket} · ${l.provider}` + (vis ? ' — ' + vis.text : '') });
      }
    }
    if (S.meteors || S.eclipses || S.planets || S.moon) {
      for (const e of eventsFor(loc, now)) {
        const info = eventInfo(e, loc);
        if (!info.alertAt || info.alertAt < now || info.alertAt > now + 14 * DAY || !info.good) continue;
        if (!S[info.cat]) continue;
        out.push({ id: `auto:ev:${e.type}:${Math.round(e.t / MIN)}`, t: info.alertAt, at: e.t, auto: true, kind: 'event', title: info.title, body: info.lines[0] || '' });
      }
    }
    await setAutoAlerts(out.sort((a, b) => a.t - b.t).slice(0, 60)); // iOS keeps at most 64 pending
  } finally { autoBusy = false; }
}
export { UI as tonightState };
