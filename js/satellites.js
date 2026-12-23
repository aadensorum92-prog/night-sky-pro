// Satellites: orbit data from CelesTrak (cached), positions in the observer's sky, brightness, and pass predictions.
import { fromOmm, propagateAt } from './sgp4.js';
import { locale } from './i18n.js';
import { gmstDeg, jd } from './astro.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const RE = 6378.137, F = 1 / 298.257223563;
const GROUPS = [['stations', 'stations'], ['visual', 'visual'], ['recent', 'last-30-days']];
const SRC = g => `https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=json`;
const MAX_AGE = 12 * 3600e3; // CelesTrak updates every 2 h and asks apps not to download more often than needed

// Well-known objects: display name and standard magnitude (at 1000 km, half lit)
const KNOWN = {
  25544: ['International Space Station', -1.8, 'ISS'],
  48274: ['Tiangong space station', -0.8, 'CSS'],
  20580: ['Hubble Space Telescope', 2.2, 'HST'],
};

export const sat = { list: [], byId: new Map(), trains: [], fetchedAt: 0, status: 'idle', error: '', snapshot: 0 };

// When live data can't be downloaded and nothing is cached, use a saved copy shipped with the app, if there is one
// (data/snapshot/). Its date is shown, since orbits drift and launch times change.
export async function snapshot(name) {
  try {
    const r = await fetch('data/snapshot/' + name + '.json');
    if (!r.ok) return null;
    const c = await r.json();
    return c && c.t ? { ...c, snapshot: true } : null;
  } catch { return null; }
}

function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } }
function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }

export async function loadSatellites(force = false) {
  sat.status = 'loading'; sat.snapshot = 0;
  const out = new Map();
  let newest = 0, err = '';
  for (const [kind, g] of GROUPS) {
    const key = 'nightskypro.sat.' + g;
    let c = load(key);
    if (force || !c || Date.now() - c.t > MAX_AGE) {
      try {
        const r = await fetch(SRC(g), { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const txt = await r.text();
        const data = txt.trim().startsWith('[') ? JSON.parse(txt) : [];
        c = { t: Date.now(), data };
        store(key, c);
      } catch (e) { err = String(e.message || e); }
    }
    if (!c) c = await snapshot('sat-' + g);
    if (!c) continue;
    if (c.snapshot) sat.snapshot = c.t;
    newest = Math.max(newest, c.t);
    for (const o of c.data) {
      if (out.has(+o.NORAD_CAT_ID)) continue;
      const s = fromOmm(o);
      if (!s || s.deep) continue;
      decorate(s, kind);
      out.set(s.norad, s);
    }
  }
  markDocked(out);
  sat.list = [...out.values()].filter(s => !s.docked);
  sat.byId = out;
  sat.trains = findTrains(sat.list);
  sat.fetchedAt = newest;
  sat.status = sat.list.length ? 'ok' : 'error';
  sat.error = err;
  return sat;
}

// Modules and visiting spacecraft attached to a station are listed separately but fly with it: hide them.
function markDocked(out) {
  for (const id of Object.keys(KNOWN)) {
    const st = out.get(+id);
    if (!st) continue;
    const t = st.epochMs, p0 = propagateAt(st, t);
    if (!p0) continue;
    for (const s of out.values()) {
      if (s === st || KNOWN[s.norad] || Math.abs(s.epochMs - t) > 3 * 86400e3) continue;
      const p = propagateAt(s, t);
      if (p && Math.hypot(p.r[0] - p0.r[0], p.r[1] - p0.r[1], p.r[2] - p0.r[2]) < 25) { s.docked = true; s.dockedTo = st.norad; }
    }
  }
}

function decorate(s, kind) {
  const k = KNOWN[s.norad];
  const raw = s.name;
  s.kind = k ? 'station' : kind === 'recent' ? 'recent' : 'bright';
  s.label = k ? k[0] : tidy(raw);
  s.short = k ? k[2] : s.label;
  s.stdMag = k ? k[1] : /R\/B|ROCKET/.test(raw) ? 4.2 : kind === 'recent' ? 5 : 4;
  s.debris = /\bDEB\b/.test(raw);
  // launch time ≈ epoch minus the revolutions flown so far
  if (s.revs) s.launchMs = s.epochMs - s.revs / (s.no * 1440 / (2 * Math.PI)) * 86400e3;
}
function tidy(n) {
  return n.replace(/\s+/g, ' ').replace(/ R\/B$/, ' rocket body').replace(/\bDEB\b/, 'debris')
    .toLowerCase().replace(/(^|[\s(-])([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\b(Iss|Css|Hst|Noaa|Gosat|Ers|Cz|Sl|Atlas|Delta)\b/g, w => w.toUpperCase());
}

// Groups of five or more satellites from one launch: shortly after launch they fly in a visible "train"
function findTrains(list) {
  const by = new Map();
  for (const s of list) {
    if (s.kind !== 'recent' || s.debris || /R\/B/.test(s.name)) continue;
    const k = s.intl.slice(0, 8);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(s);
  }
  const out = [];
  for (const [k, m] of by) {
    if (m.length < 5) continue;
    m.sort((a, b) => a.intl.localeCompare(b.intl));
    const base = tidy(m[0].name.replace(/[-\s]*\d+$/, '').replace(/\s+/g, ' ').trim()).replace(/^Oneweb\b/, 'OneWeb');
    const name = base;
    const tr = { id: k, name: name + ' train', count: m.length, lead: m[0], members: m, launchMs: m[0].launchMs };
    m[0].train = tr;
    out.push(tr);
  }
  // two launches of the same kind: tell them apart by launch date
  const dup = out.filter(tr => out.some(o => o !== tr && o.name === tr.name));
  for (const tr of dup) if (tr.launchMs)
    tr.name += ' (' + new Date(tr.launchMs).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }) + ')';
  return out;
}

// ---- geometry ----
export function observer(latDeg, lonDeg, hKm = 0) {
  const lat = latDeg * D2R, lon = lonDeg * D2R, e2 = F * (2 - F);
  const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon);
  const N = RE / Math.sqrt(1 - e2 * sl * sl);
  return {
    lat, lon, ecef: [(N + hKm) * cl * co, (N + hKm) * cl * so, (N * (1 - e2) + hKm) * sl],
    // rows: east, north, up
    E: [-so, co, 0], N: [-sl * co, -sl * so, cl], U: [cl * co, cl * so, sl],
  };
}

// Low-precision Sun (Astronomical Almanac), unit vector in the equator-of-date frame
export function sunEq(ms) {
  const n = ms / 86400000 + 2440587.5 - 2451545.0;
  const L = (280.46 + 0.9856474 * n) * D2R, g = (357.528 + 0.9856003 * n) * D2R;
  const lam = L + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R, eps = (23.439 - 4e-7 * n) * D2R;
  return [Math.cos(lam), Math.cos(eps) * Math.sin(lam), Math.sin(eps) * Math.sin(lam)];
}
const rotZ = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[1], -s * v[0] + c * v[1], v[2]]; };
const d3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function sunAltAt(ms, obs) {
  const s = rotZ(sunEq(ms), gmstDeg(jd(new Date(ms))) * D2R);
  return Math.asin(d3(s, obs.U)) * R2D;
}

// Where a satellite appears for an observer: ENU unit vector, range, altitude, azimuth, sunlit, magnitude
export function look(s, ms, obs) {
  const p = propagateAt(s, ms);
  if (!p) return null;
  const th = gmstDeg(jd(new Date(ms))) * D2R;
  const r = rotZ(p.r, th);
  const d = [r[0] - obs.ecef[0], r[1] - obs.ecef[1], r[2] - obs.ecef[2]];
  const range = Math.hypot(d[0], d[1], d[2]);
  const enu = [d3(d, obs.E) / range, d3(d, obs.N) / range, d3(d, obs.U) / range];
  const sun = rotZ(sunEq(ms), th);
  // Earth's shadow as a cylinder
  const along = d3(r, sun);
  const perp = Math.hypot(r[0] - along * sun[0], r[1] - along * sun[1], r[2] - along * sun[2]);
  const lit = along > 0 || perp > RE;
  let mag = 99;
  if (lit) {
    // phase angle at the satellite between the Sun and the observer
    const toObs = [-d[0] / range, -d[1] / range, -d[2] / range];
    const ph = Math.acos(Math.max(-1, Math.min(1, d3(toObs, sun))));
    const f = Math.max(1e-3, Math.sin(ph) + (Math.PI - ph) * Math.cos(ph));
    mag = s.stdMag + 5 * Math.log10(range / 1000) - 2.5 * Math.log10(f);
  }
  return { enu, range, alt: Math.asin(enu[2]) * R2D, az: (Math.atan2(enu[0], enu[1]) * R2D + 360) % 360, lit, mag, speed: Math.hypot(...p.v), height: Math.hypot(...r) - RE };
}

// ---- passes ----
// Every pass above `minAlt` between t0 and t1, with the part that is actually visible
// (satellite sunlit while the observer's sky is dark).
export function passes(s, obs, t0, t1, { minAlt = 10, step = 60e3 } = {}) {
  const out = [];
  const el = t => { const l = look(s, t, obs); return l ? l.alt : -90; };
  let prevT = t0, prev = el(t0);
  for (let t = t0 + step; t <= t1 + step; t += step) {
    const e = el(t);
    if (prev <= 0 && e > 0 || (t === t0 + step && prev > 0)) {
      const rise = prev > 0 ? t0 : bisect(el, prevT, t, true);
      // find set
      let u = t, eu = e;
      while (eu > 0 && u < t1 + 3 * 3600e3) { u += 20e3; eu = el(u); }
      const set = eu > 0 ? u : bisect(el, u - 20e3, u, false);
      const p = describe(s, obs, rise, set);
      if (p && p.geoMaxAlt >= minAlt) {
        // a pass that is only visible low down (the rest in Earth's shadow) does not count as visible
        if (p.visible && p.visible.top.alt < minAlt) { p.visible = null; p.max = p.geoMax; p.maxAlt = p.geoMaxAlt; }
        out.push(p);
      }
      t = Math.max(t, set);
      prevT = t; prev = el(t);
      continue;
    }
    prevT = t; prev = e;
  }
  return out;
}
function bisect(f, a, b, rising) {
  for (let i = 0; i < 18; i++) { const m = (a + b) / 2; (f(m) > 0) === rising ? (b = m) : (a = m); }
  return (a + b) / 2;
}
function describe(s, obs, rise, set) {
  let best = null, vis0 = null, vis1 = null, minMag = 99, visBest = null, visTop = null;
  for (let t = rise; t <= set; t += 5e3) {
    const l = look(s, t, obs);
    if (!l) return null;
    if (!best || l.alt > best.alt) best = { t, alt: l.alt, az: l.az, mag: l.mag, lit: l.lit };
    const dark = sunAltAt(t, obs) < -6;
    if (l.lit && dark && l.alt > 0) {
      if (vis0 === null) vis0 = { t, alt: l.alt, az: l.az };
      vis1 = { t, alt: l.alt, az: l.az };
      if (l.mag < minMag) { minMag = l.mag; visBest = { t, alt: l.alt, az: l.az, mag: l.mag }; }
      if (!visTop || l.alt > visTop.alt) visTop = { t, alt: l.alt, az: l.az, mag: l.mag, lit: true };
    }
  }
  const r = look(s, rise, obs), z = look(s, set, obs);
  // max / maxAlt: the highest point you can actually see (the geometric top may be in Earth's shadow)
  const top = visTop || best;
  return {
    sat: s, rise: { t: rise, az: r.az }, max: top, set: { t: set, az: z.az }, maxAlt: top.alt, geoMax: best, geoMaxAlt: best.alt,
    visible: vis0 ? { start: vis0, end: vis1, peak: visBest, top: visTop, mag: minMag } : null,
  };
}

// Visible passes of the ISS, Tiangong, Hubble, bright satellites and new satellite trains, soonest first.
// Runs in small slices so the app stays responsive.
export async function visiblePasses(obs, t0, hours = 24, { limitMag = 4.5, include = 'all' } = {}) {
  const t1 = t0 + hours * 3600e3, res = [];
  const pick = sat.list.filter(s => s.kind === 'station' || (include === 'all' && s.kind === 'bright' && !s.debris));
  const trains = include === 'all' ? sat.trains : [];
  let n = 0;
  for (const s of [...pick, ...trains.map(tr => tr.lead)]) {
    for (const p of passes(s, obs, t0, t1, { minAlt: 10 })) if (p.visible && p.visible.mag <= (s.kind === 'station' || s.train ? 6 : limitMag)) res.push(p);
    if (++n % 8 === 0) await new Promise(r => setTimeout(r, 0));
  }
  return res.sort((a, b) => a.visible.start.t - b.visible.start.t);
}
