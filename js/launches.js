// Rocket launches: upcoming launches from The Space Devs' Launch Library 2 (free, open data), and an
// approximate ascent path so the app can say whether a launch can be seen from where the user is,
// in which direction, and draw the expected path across the sky.
import { observer, sunEq, snapshot } from './satellites.js';
import { gmstDeg, jd } from './astro.js';
import { t } from './i18n.js';

const API = 'https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=40&mode=normal&hide_recent_previous=true';
const KEY = 'nightskypro.launches';
const MAX_AGE = 2 * 3600e3; // the free tier allows 15 requests an hour per device; this stays far below it
const RE = 6371.0, D2R = Math.PI / 180, R2D = 180 / Math.PI;

export const LCH = { list: [], fetchedAt: 0, status: 'idle', snapshot: 0 };

function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
function save(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* full or blocked */ } }

export async function loadLaunches(force = false) {
  let c = load();
  if (force || !c || Date.now() - c.t > MAX_AGE) {
    LCH.status = 'loading';
    try {
      const r = await fetch(API, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      c = { t: Date.now(), list: (j.results || []).map(trim).filter(Boolean) };
      save(c);
    } catch (e) { LCH.error = String(e.message || e); }
  }
  if (!c) c = await snapshot('launches');
  LCH.snapshot = c && c.snapshot ? c.t : 0;
  LCH.list = c ? c.list.filter(l => l.net > Date.now() - 3 * 3600e3) : [];
  LCH.fetchedAt = c ? c.t : 0;
  LCH.status = LCH.list.length ? 'ok' : 'error';
  return LCH;
}

// keep only what the app uses (the full record is ~10 kB)
function trim(r) {
  const p = r.pad || {}, lsp = r.launch_service_provider || {}, m = r.mission || {}, cfg = (r.rocket || {}).configuration || {};
  const lat = +p.latitude, lon = +p.longitude;
  if (!isFinite(lat) || !isFinite(lon)) return null;
  return {
    id: r.id, name: r.name, net: Date.parse(r.net), ws: Date.parse(r.window_start), we: Date.parse(r.window_end),
    prec: (r.net_precision || {}).abbrev || '', status: (r.status || {}).abbrev || '', statusName: (r.status || {}).name || '',
    provider: lsp.name || '', providerType: lsp.type ? lsp.type.name || lsp.type : '', abbrev: lsp.abbrev || '',
    rocket: cfg.full_name || cfg.name || (r.name || '').split(' | ')[0], mission: m.name || (r.name || '').split(' | ')[1] || '',
    desc: m.description || '', orbit: m.orbit ? m.orbit.abbrev || '' : '', mtype: m.type || '',
    pad: p.name || '', site: p.location ? p.location.name : '', lat, lon, country: p.country ? p.country.alpha_3_code : '',
  };
}

// The exact minute is known only when LL2 says "Go" or gives the time to the minute or second
export const timeKnown = l => /^(MIN|SEC)$/.test(l.prec) || (l.status === 'Go' && !/^(HR|DAY|MON|Q|H|Y|FY|TBD)/.test(l.prec) && l.prec !== '');

// ---- ascent model ----
// A typical two-stage climb to low orbit: [seconds, altitude km, downrange km]
const ORBITAL = [[0, 0, 0], [30, 3, 0.3], [60, 11, 4], [90, 25, 15], [120, 44, 38], [150, 65, 75], [180, 85, 120], [240, 118, 230],
  [300, 148, 380], [360, 170, 580], [420, 186, 820], [480, 196, 1100], [540, 202, 1450], [600, 206, 1850]];
const SUBORBITAL = [[0, 0, 0], [30, 4, 0], [60, 18, 0.5], [90, 40, 1], [120, 66, 1.5], [150, 88, 2], [180, 102, 2.5], [210, 107, 3], [240, 104, 3]];

function profile(l) {
  if (/new shepard/i.test(l.rocket)) return SUBORBITAL;
  return ORBITAL;
}

// Likely inclination of the target orbit (degrees), from the mission and launch site.
function inclination(l) {
  const n = (l.name + ' ' + l.mission + ' ' + l.desc).toLowerCase(), lat = Math.abs(l.lat), o = l.orbit;
  if (/\b(iss|crew-?\d|crs|cygnus|dragon|soyuz ms|progress ms|starliner|axiom|ax-\d|htv|dream chaser)\b/.test(n)) return 51.6;
  if (/shenzhou|tianzhou/.test(n)) return 41.5;
  if (o === 'SSO' || /sun-synchronous/.test(n)) return 97.6;
  if (o === 'PO' || /polar/.test(n)) return 90;
  if (/^(GTO|GEO|GSO|MEO|HEO|TLI|LO|L1|L2|Helio|Heliocentric|Sub|BEO)/i.test(o)) return lat;
  const site = l.site.toLowerCase();
  if (/vandenberg/.test(site)) return /starlink/.test(n) ? 70 : 97.6; // only southward flights from here
  if (/starlink/.test(n)) return lat > 33 ? 53 : 43;
  if (/taiyuan|jiuquan/.test(site)) return 97.6;
  if (/guiana|kourou/.test(site) && /vega/i.test(l.rocket)) return 97.6;
  if (/kuiper|amazon leo/.test(n)) return 51.9;
  if (/oneweb/.test(n)) return 87.9;
  return Math.max(lat, lat > 33 ? 53 : 45);
}

// Launch heading from the pad (degrees from north)
export function launchAzimuth(l) {
  if (/starbase|boca chica/i.test(l.site + l.pad)) return 97; // test flights head east over the Gulf
  const inc = inclination(l), cl = Math.cos(l.lat * D2R);
  const s = Math.max(-1, Math.min(1, Math.cos(inc * D2R) / cl));
  const az = Math.asin(s) * R2D; // north-going branch
  // sites where polar/sun-synchronous flights head south
  const south = /vandenberg/i.test(l.site) || l.lat < 0 ||
    (inc > 80 && /taiyuan|jiuquan|sriharikota|satish|wenchang|xichang/i.test(l.site));
  return ((south ? 180 - az : az) + 360) % 360;
}

function destination(lat, lon, az, dKm) {
  const d = dKm / RE, la = lat * D2R, lo = lon * D2R, a = az * D2R;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(a));
  const lo2 = lo + Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return [la2 * R2D, lo2 * R2D];
}
function ecef(lat, lon, h) {
  const la = lat * D2R, lo = lon * D2R, r = RE + h;
  return [r * Math.cos(la) * Math.cos(lo), r * Math.cos(la) * Math.sin(lo), r * Math.sin(la)];
}

// Expected path of the rocket in the observer's sky: ENU points with times, sunlit flag and distance.
export function launchTrack(l, loc, t0 = l.net) {
  const prof = profile(l), az = launchAzimuth(l);
  const o = observer(loc.lat, loc.lon, 0);
  const os = ecef(loc.lat, loc.lon, 0); // spherical, to match the rocket positions
  const out = [];
  for (let i = 0; i < prof.length - 1; i++) {
    const [ta, ha, da] = prof[i], [tb, hb, db] = prof[i + 1];
    for (let tt = ta; tt < tb || (i === prof.length - 2 && tt <= tb); tt += 10) {
      const f = (tt - ta) / (tb - ta), h = ha + (hb - ha) * f, dr = da + (db - da) * f;
      const [la, lo] = destination(l.lat, l.lon, az, dr);
      const p = ecef(la, lo, h), d = [p[0] - os[0], p[1] - os[1], p[2] - os[2]], range = Math.hypot(...d);
      const enu = range < 1e-6 ? [0, 0, 1] : [dot(d, o.E) / range, dot(d, o.N) / range, dot(d, o.U) / range];
      const ms = t0 + tt * 1000;
      const sun = rotZ(sunEq(ms), gmstDeg(jd(new Date(ms))) * D2R);
      const along = dot(p, sun), perp = Math.hypot(p[0] - along * sun[0], p[1] - along * sun[1], p[2] - along * sun[2]);
      out.push({ t: ms, s: tt, enu, alt: Math.asin(Math.max(-1, Math.min(1, enu[2]))) * R2D, az: (Math.atan2(enu[0], enu[1]) * R2D + 360) % 360, h, range, lit: along > 0 || perp > RE });
    }
  }
  return out;
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const rotZ = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[1], -s * v[0] + c * v[1], v[2]]; };

export function distanceKm(l, loc) {
  const a = ecef(l.lat, l.lon, 0), b = ecef(loc.lat, loc.lon, 0);
  return 2 * RE * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / (2 * RE)));
}

// Can it be seen from here? Returns null when it stays below the horizon.
export function launchVisibility(l, loc, sunAltAt) {
  const tr = launchTrack(l, loc);
  const up = tr.filter(p => p.alt > 1.5);
  if (!up.length) return null;
  const best = up.reduce((a, b) => (b.alt > a.alt ? b : a));
  const first = up[0], dist = distanceKm(l, loc);
  const sunAlt = sunAltAt(l.net);
  const dark = sunAlt < -6, twilightGlow = sunAlt < -4 && sunAlt > -18 && up.some(p => p.lit && p.h > 80);
  const card = az => [t('north'), t('northeast'), t('east'), t('southeast'), t('south'), t('southwest'), t('west'), t('northwest')][Math.round(az / 45) % 8];
  let quality, text;
  if (dist < 150) { quality = 3; text = t('Visible and audible from here. Look {dir}.', { dir: card(first.az) }); }
  else if (twilightGlow) { quality = 3; text = t('The plume may light up in sunlight high above you: look {dir}, up to {a}° high.', { dir: card(best.az), a: Math.round(best.alt) }); }
  else if (best.alt > 10) { quality = dark ? 2 : 1; text = t('Should be visible low in the {dir}, up to {a}° high.', { dir: card(best.az), a: Math.round(best.alt) }); }
  else { quality = dark ? 1 : 0; text = t('Low on the horizon toward the {dir} (up to {a}°); needs a clear, open view.', { dir: card(best.az), a: Math.max(2, Math.round(best.alt)) }); }
  if (!dark && !twilightGlow && dist >= 150) text += ' ' + t('It launches in daylight here, so it will be hard to see.');
  return { quality, text, first, best, dist, track: tr, dark, twilightGlow };
}

export function providerGroup(l) {
  const p = l.provider.toLowerCase();
  if (p.includes('spacex')) return 'SpaceX';
  if (p.includes('blue origin')) return 'Blue Origin';
  if (p.includes('rocket lab')) return 'Rocket Lab';
  if (p.includes('united launch')) return 'ULA';
  return l.providerType === 'Commercial' ? 'Other commercial' : 'Government';
}
