// Satellites in the sky view: which ones to show this instant, their sky track, tap-to-identify and info.
import { sat, look, observer, passes } from './satellites.js';
import { t, locale } from './i18n.js';

const MAX_ELEMENT_AGE = 21 * 86400e3; // beyond this the orbit data is too old to place a satellite usefully
const D2R = Math.PI / 180;

export const SL = { obs: null, obsKey: '', vis: [], t: 0, passCache: new Map() };

function obsFor(loc) {
  const key = loc.lat.toFixed(4) + ',' + loc.lon.toFixed(4);
  if (key !== SL.obsKey) { SL.obs = observer(loc.lat, loc.lon, 0); SL.obsKey = key; SL.passCache.clear(); }
  return SL.obs;
}

// Satellites to draw at time ms. magLimit grows as the user zooms in.
export function satFrame(ms, loc, magLimit, targetId) {
  const obs = obsFor(loc);
  if (!sat.list.length) { SL.vis = []; return SL.vis; }
  if (Math.abs(ms - SL.t) < 40 && SL.vis.length) return SL.vis; // same instant
  const out = [];
  for (const s of sat.list) {
    if (Math.abs(ms - s.epochMs) > MAX_ELEMENT_AGE) continue;
    if (s.debris && s.norad !== targetId) continue;
    const l = look(s, ms, obs);
    const isT = s.norad === targetId;
    if (!l || (l.alt < -2 && !isT)) continue;
    const station = s.kind === 'station';
    if (!isT && !station && (!l.lit || l.mag > magLimit)) continue;
    out.push({ s, enu: l.enu, alt: l.alt, az: l.az, lit: l.lit, mag: l.mag, height: l.height, range: l.range, speed: l.speed, target: isT });
  }
  SL.vis = out; SL.t = ms;
  return out;
}

// Where a satellite will be, minute by minute, around ms (ENU points with times), for drawing its path.
export function satTrack(s, ms, loc) {
  const obs = obsFor(loc), pts = [];
  for (let dt = -6 * 60e3; dt <= 14 * 60e3; dt += 15e3) {
    const l = look(s, ms + dt, obs);
    if (!l) continue;
    pts.push({ t: ms + dt, enu: l.enu, alt: l.alt, lit: l.lit });
  }
  return pts;
}

export function satLook(s, ms, loc) { return look(s, ms, obsFor(loc)); }
export function satEnu(s, ms, loc) {
  const l = look(s, ms, obsFor(loc));
  return l ? l.enu : [0, 0, -1];
}

export function satByTap(v, tolRad) {
  let best = null;
  for (const o of SL.vis) {
    const a = Math.acos(Math.max(-1, Math.min(1, v[0] * o.enu[0] + v[1] * o.enu[1] + v[2] * o.enu[2])));
    const w = a - (o.s.kind === 'station' ? 0.4 * tolRad : 0); // stations are easier to hit
    if (a < tolRad && (!best || w < best[1])) best = [o, w];
  }
  return best ? best[0].s : null;
}

// Next passes of one satellite (cached for a few minutes)
export function nextPasses(s, ms, loc, hours = 72) {
  const obs = obsFor(loc), key = s.norad + ':' + Math.floor(ms / 300e3);
  if (SL.passCache.has(key)) return SL.passCache.get(key);
  const res = passes(s, obs, ms, ms + hours * 3600e3, { minAlt: 10 });
  SL.passCache.set(key, res);
  return res;
}

export function satInfoRows(s, ms, loc, fmtTime, fmtDay) {
  const obs = obsFor(loc), l = look(s, ms, obs), rows = [];
  if (!l) return rows;
  rows.push([t('Brightness'), l.lit ? t('magnitude {m}', { m: l.mag.toFixed(1) }) : t('In Earth’s shadow (not visible)')]);
  rows.push([t('Height'), Math.round(l.height).toLocaleString() + ' km'], [t('Distance'), Math.round(l.range).toLocaleString() + ' km']);
  rows.push([t('Speed'), (l.speed).toFixed(1) + ' km/s (' + Math.round(l.speed * 3600).toLocaleString() + ' km/h)']);
  const vis = nextPasses(s, ms, loc).filter(p => p.visible).slice(0, 3);
  if (vis.length) rows.push([t('Next visible'), vis.map(p => passLine(p, fmtTime, fmtDay)).join('\n')]);
  else rows.push([t('Next visible'), t('No visible passes in the next 3 days')]);
  if (s.intl) rows.push([t('Launched'), launchText(s)]);
  rows.push([t('Catalogue no.'), String(s.norad)]);
  return rows;
}
export function passLine(p, fmtTime, fmtDay) {
  const v = p.visible, card = az => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(az / 45) % 8];
  const mins = Math.max(1, Math.round((v.end.t - v.start.t) / 60e3));
  return `${fmtDay(new Date(v.start.t))} ${fmtTime(new Date(v.start.t))} · ${card(v.start.az)}→${card(v.end.az)} · ${t('max {a}°', { a: Math.round(p.maxAlt) })} · ${mins} min · mag ${v.mag.toFixed(1)}`;
}
function launchText(s) {
  const y = s.intl.slice(0, 4);
  if (s.launchMs && Date.now() - s.launchMs < 400 * 86400e3) return new Date(s.launchMs).toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' });
  return y;
}

export function satSubtitle(s) {
  if (s.kind === 'station') return t('Space station');
  if (s.train) return t('Satellite train · {n} satellites', { n: s.train.count });
  if (/rocket body/i.test(s.label)) return t('Rocket stage');
  if (s.kind === 'recent') return t('Recently launched satellite');
  return t('Satellite');
}

// Search entries for the find sheet
export function satSearchEntries() {
  const out = [];
  for (const s of sat.list) {
    if (s.debris) continue;
    if (s.kind === 'station') out.push({ name: s.label, sub: t('Space station'), key: (s.label + ' ' + s.short + ' ' + s.name).toLowerCase(), sel: { kind: 'sat', id: s.norad }, rank: -20 });
    else if (s.kind === 'bright') out.push({ name: s.label, sub: t('Satellite'), key: (s.label + ' ' + s.name).toLowerCase(), sel: { kind: 'sat', id: s.norad }, rank: 6 });
  }
  for (const tr of sat.trains) out.push({ name: tr.name, sub: t('Satellite train · {n} satellites', { n: tr.count }), key: (tr.name + ' train starlink').toLowerCase(), sel: { kind: 'sat', id: tr.lead.norad }, rank: -2 });
  return out;
}
export { D2R };
