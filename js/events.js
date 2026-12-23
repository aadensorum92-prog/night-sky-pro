// Sky events, computed on the device from the app's own ephemeris: Moon phases, eclipses (with local
// circumstances), conjunctions, oppositions and greatest elongations, equinoxes and solstices, and the
// major meteor showers (International Meteor Organization standard list).
import { computeSky, mvec, dot, D2R, R2D } from './astro.js';
import { t } from './i18n.js';

const EPS = 23.4392911 * D2R, DAY = 86400e3;
const eclLon = v => { const y = v[1] * Math.cos(EPS) + v[2] * Math.sin(EPS); return (Math.atan2(y, v[0]) * R2D + 360) % 360; };
const sep = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * R2D;
const geo = ms => computeSky(new Date(ms), 0, 0, false);
const body = (sky, id) => sky.bodies.find(b => b.id === id);
const wrap = a => ((a % 360) + 540) % 360 - 180;

// Major showers. lam: solar longitude of the peak (J2000), days: activity either side, zhr: rate at the peak
// under ideal skies, ra/dec: radiant. Source: IMO Meteor Shower Calendar.
export const SHOWERS = [
  { id: 'QUA', name: 'Quadrantids', lam: 283.15, before: 6, after: 6, zhr: 80, ra: 230, dec: 49, speed: 41, parent: 'asteroid 2003 EH1' },
  { id: 'LYR', name: 'Lyrids', lam: 32.32, before: 8, after: 5, zhr: 18, ra: 272, dec: 33, speed: 49, parent: 'comet Thatcher' },
  { id: 'ETA', name: 'Eta Aquariids', lam: 45.5, before: 25, after: 22, zhr: 50, ra: 338, dec: -1, speed: 66, parent: 'Halley’s Comet' },
  { id: 'SDA', name: 'Southern Delta Aquariids', lam: 127, before: 16, after: 20, zhr: 25, ra: 340, dec: -16, speed: 41, parent: 'comet 96P/Machholz' },
  { id: 'PER', name: 'Perseids', lam: 140.0, before: 24, after: 12, zhr: 100, ra: 48, dec: 58, speed: 59, parent: 'comet Swift–Tuttle' },
  { id: 'DRA', name: 'Draconids', lam: 195.4, before: 2, after: 2, zhr: 10, ra: 262, dec: 54, speed: 20, parent: 'comet Giacobini–Zinner' },
  { id: 'ORI', name: 'Orionids', lam: 208, before: 19, after: 21, zhr: 20, ra: 95, dec: 16, speed: 66, parent: 'Halley’s Comet' },
  { id: 'NTA', name: 'Northern Taurids', lam: 230, before: 28, after: 14, zhr: 5, ra: 58, dec: 22, speed: 29, parent: 'comet Encke', note: 'known for slow, bright fireballs' },
  { id: 'LEO', name: 'Leonids', lam: 235.27, before: 11, after: 13, zhr: 15, ra: 152, dec: 22, speed: 71, parent: 'comet Tempel–Tuttle' },
  { id: 'GEM', name: 'Geminids', lam: 262.2, before: 10, after: 3, zhr: 150, ra: 112, dec: 33, speed: 35, parent: 'asteroid 3200 Phaethon' },
  { id: 'URS', name: 'Ursids', lam: 270.7, before: 5, after: 4, zhr: 10, ra: 217, dec: 76, speed: 33, parent: 'comet Tuttle' },
];

// time when f(ms) crosses zero between a and b (f continuous, opposite signs)
function root(f, a, b, fa = f(a), it = 40) {
  for (let i = 0; i < it && b - a > 30e3; i++) {
    const m = (a + b) / 2, fm = f(m);
    if ((fm > 0) === (fa > 0)) { a = m; fa = fm; } else b = m;
  }
  return (a + b) / 2;
}
// time of minimum of f in [a, b] (golden section)
function minimize(f, a, b, tol = 30e3) {
  const g = 0.381966;
  let c = a + g * (b - a), d = b - g * (b - a), fc = f(c), fd = f(d);
  while (b - a > tol) {
    if (fc < fd) { b = d; d = c; fd = fc; c = a + g * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = b - g * (b - a); fd = f(d); }
  }
  return (a + b) / 2;
}

const sunLon = ms => eclLon(body(geo(ms), 'sun').dir);
// longitude on the ecliptic of date (equinoxes and solstices are defined against it)
const sunLonDate = ms => (sunLon(ms) + 1.396971 * (ms / DAY + 2440587.5 - 2451545) / 36525) % 360;
const moonElong = ms => { const s = geo(ms); return (eclLon(body(s, 'moon').dir) - eclLon(body(s, 'sun').dir) + 360) % 360; };

// ---- Moon phases ----
export function moonPhases(t0, t1) {
  const out = [], names = ['New Moon', 'First Quarter', 'Full Moon', 'Last Quarter'];
  const step = 0.5 * DAY;
  let prev = moonElong(t0 - step);
  for (let ms = t0; ms <= t1 + step; ms += step) {
    const e = moonElong(ms);
    for (let q = 0; q < 4; q++) {
      const target = q * 90, a = wrap(prev - target), b = wrap(e - target);
      if (a < 0 && b >= 0 && Math.abs(a - b) < 90) {
        const tm = root(x => wrap(moonElong(x) - target), ms - step, ms, a);
        if (tm >= t0 && tm <= t1) {
          const m = body(geo(tm), 'moon');
          out.push({ type: 'phase', q, t: tm, name: names[q], dist: m.distKm, super: q === 2 && m.distKm < 360500, micro: q === 2 && m.distKm > 404000 });
        }
      }
    }
    prev = e;
  }
  return out;
}

// ---- seasons ----
export function seasons(t0, t1) {
  const out = [], names = ['March equinox', 'June solstice', 'September equinox', 'December solstice'];
  const step = 2 * DAY;
  let prev = sunLonDate(t0);
  for (let ms = t0 + step; ms <= t1 + step; ms += step) {
    const l = sunLonDate(ms);
    for (let q = 0; q < 4; q++) {
      const a = wrap(prev - q * 90), b = wrap(l - q * 90);
      if (a < 0 && b >= 0) {
        const tm = root(x => wrap(sunLonDate(x) - q * 90), ms - step, ms, a);
        if (tm >= t0 && tm <= t1) out.push({ type: 'season', q, t: tm, name: names[q] });
      }
    }
    prev = l;
  }
  return out;
}

// ---- eclipses ----
const AU = 149597870.7, RE = 6378.14, RS = 696000, RM = 1737.4;
function lunarGeometry(ms) {
  const s = geo(ms), sun = body(s, 'sun'), moon = body(s, 'moon');
  const anti = sun.dir.map(x => -x), d = sep(anti, moon.dir);
  const piM = Math.asin(RE / moon.distKm) * R2D, piS = Math.asin(RE / sun.distKm) * R2D, sS = Math.asin(RS / sun.distKm) * R2D;
  const sM = Math.asin(RM / moon.distKm) * R2D;
  const umbra = 1.02 * (piM + piS - sS), pen = 1.02 * (piM + piS + sS);
  return { d, umbra, pen, sM, umag: (umbra + sM - d) / (2 * sM), pmag: (pen + sM - d) / (2 * sM) };
}
export function lunarEclipse(fullMoonMs) {
  const tg = minimize(x => lunarGeometry(x).d, fullMoonMs - 0.25 * DAY, fullMoonMs + 0.25 * DAY);
  const g = lunarGeometry(tg);
  if (g.pmag <= 0) return null;
  const kind = g.umag >= 1 ? 'total' : g.umag > 0 ? 'partial' : 'penumbral';
  // contact times: when the Moon's distance from the shadow axis equals a given limit
  const contact = (lim, sign) => {
    const f = x => lunarGeometry(x).d - lim(lunarGeometry(x));
    const far = tg + sign * 0.3 * DAY;
    return f(far) > 0 ? root(f, sign < 0 ? far : tg, sign < 0 ? tg : far) : null;
  };
  const P = [contact(q => q.pen + q.sM, -1), contact(q => q.pen + q.sM, 1)];
  const U = kind !== 'penumbral' ? [contact(q => q.umbra + q.sM, -1), contact(q => q.umbra + q.sM, 1)] : null;
  const T = kind === 'total' ? [contact(q => q.umbra - q.sM, -1), contact(q => q.umbra - q.sM, 1)] : null;
  return { type: 'eclipse', body: 'moon', kind, t: tg, umag: g.umag, pmag: g.pmag, P, U, T };
}

function solarGeometry(ms, loc) {
  const s = computeSky(new Date(ms), loc.lat, loc.lon, true), sun = body(s, 'sun'), moon = body(s, 'moon');
  const alt = Math.asin(Math.max(-1, Math.min(1, mvec(s.toEnu, sun.dir)[2]))) * R2D;
  return { d: sep(sun.dir, moon.dir), rs: sun.radius * R2D, rm: moon.radius * R2D, alt };
}
// fraction of the Sun's disc covered (0–1) for discs of radius rs, rm at separation d (all degrees)
function obscuration(d, rs, rm) {
  if (d >= rs + rm) return 0;
  if (d <= Math.abs(rm - rs)) return rm >= rs ? 1 : (rm * rm) / (rs * rs);
  const a = Math.acos((d * d + rs * rs - rm * rm) / (2 * d * rs)), b = Math.acos((d * d + rm * rm - rs * rs) / (2 * d * rm));
  const area = rs * rs * (a - Math.sin(2 * a) / 2) + rm * rm * (b - Math.sin(2 * b) / 2);
  return area / (Math.PI * rs * rs);
}
export function solarEclipse(newMoonMs, loc) {
  // global: how close the Moon's shadow axis passes to Earth's centre (gamma, in Earth radii)
  const gam = x => {
    const s = geo(x), sun = body(s, 'sun'), moon = body(s, 'moon');
    const S = sun.dir.map(v => v * sun.distKm), M = moon.dir.map(v => v * moon.distKm);
    const ax = [M[0] - S[0], M[1] - S[1], M[2] - S[2]], L = Math.hypot(...ax), u = ax.map(v => v / L);
    const tc = -dot(M, u), P = [M[0] + u[0] * tc, M[1] + u[1] * tc, M[2] + u[2] * tc];
    return { g: Math.hypot(...P) / RE, mDist: moon.distKm, sDist: sun.distKm };
  };
  const tg = minimize(x => gam(x).g, newMoonMs - 0.25 * DAY, newMoonMs + 0.25 * DAY);
  const G = gam(tg);
  if (G.g > 1.57) return null;
  let kind = 'partial';
  if (G.g < 0.9972) {
    const dm = G.mDist - RE * Math.sqrt(1 - G.g * G.g), ds = G.sDist - RE * Math.sqrt(1 - G.g * G.g);
    kind = Math.asin(RM / dm) >= Math.asin(RS / ds) ? 'total' : 'annular';
  }
  const ev = { type: 'eclipse', body: 'sun', kind, t: tg, gamma: G.g, local: null };
  if (loc) {
    // local circumstances: greatest obscuration seen from here, with the Sun above the horizon
    const f = x => { const q = solarGeometry(x, loc); return q.d - q.rs - q.rm; };
    const tl = minimize(x => solarGeometry(x, loc).d, tg - 0.2 * DAY, tg + 0.2 * DAY, 10e3);
    const q = solarGeometry(tl, loc);
    if (q.d < q.rs + q.rm) {
      const c1 = root(f, tl - 0.15 * DAY, tl), c4 = root(f, tl, tl + 0.15 * DAY);
      const obs = obscuration(q.d, q.rs, q.rm);
      const altAt = x => solarGeometry(x, loc).alt;
      const seen = [c1, tl, c4].some(x => altAt(x) > 0) || altAt((c1 + tl) / 2) > 0 || altAt((tl + c4) / 2) > 0;
      if (seen) ev.local = { c1, max: tl, c4, obscuration: obs, mag: (q.rs + q.rm - q.d) / (2 * q.rs), alt: q.alt, central: q.d < Math.abs(q.rm - q.rs) };
    }
  }
  return ev;
}

// ---- planets: conjunctions, oppositions, elongations ----
const PL = ['mercury', 'venus', 'mars', 'jupiter', 'saturn'];
const STARS = [ // bright stars and clusters near the ecliptic, for the Moon and planets to pass by (J2000)
  { id: 'Regulus', v: [152.093, 11.967] }, { id: 'Spica', v: [201.298, -11.161] }, { id: 'Antares', v: [247.352, -26.432] },
  { id: 'Aldebaran', v: [68.980, 16.509] }, { id: 'Pollux', v: [116.329, 28.026] }, { id: 'the Pleiades', v: [56.75, 24.12] },
  { id: 'the Beehive Cluster', v: [130.1, 19.67] },
].map(s => ({ id: s.id, dir: [Math.cos(s.v[1] * D2R) * Math.cos(s.v[0] * D2R), Math.cos(s.v[1] * D2R) * Math.sin(s.v[0] * D2R), Math.sin(s.v[1] * D2R)] }));

export function planetEvents(t0, t1) {
  const out = [];
  const step = DAY / 4;
  const samples = [];
  for (let ms = t0 - step; ms <= t1 + step; ms += step) samples.push([ms, geo(ms)]);
  const name = id => id.charAt(0).toUpperCase() + id.slice(1);
  const pairs = [];
  for (let i = 0; i < PL.length; i++) for (let j = i + 1; j < PL.length; j++) pairs.push([PL[i], PL[j], 2.5]);
  for (const p of PL) pairs.push(['moon', p, 3]);
  for (const s of STARS) { pairs.push(['moon', s, 1.5]); for (const p of ['venus', 'mars', 'jupiter', 'saturn']) pairs.push([p, s, 1.5]); }
  const dirOf = (sky, x) => typeof x === 'string' ? body(sky, x).dir : x.dir;
  for (const [a, b, lim] of pairs) {
    const ds = samples.map(([ms, s]) => sep(dirOf(s, a), dirOf(s, b)));
    for (let k = 1; k < ds.length - 1; k++) {
      if (!(ds[k] <= ds[k - 1] && ds[k] < ds[k + 1] && ds[k] < lim + 1)) continue;
      const tm = minimize(x => { const s = geo(x); return sep(dirOf(s, a), dirOf(s, b)); }, samples[k - 1][0], samples[k + 1][0]);
      if (tm < t0 || tm > t1) continue;
      const s = geo(tm), d = sep(dirOf(s, a), dirOf(s, b));
      if (d > lim) continue;
      const elong = sep(body(s, 'sun').dir, dirOf(s, a));
      if (elong < 15) continue; // lost in the Sun's glare
      const nm = x => typeof x === 'string' ? (x === 'moon' ? t('The Moon') : t(name(x))) : t(x.id);
      out.push({ type: 'conj', t: tm, a, b, sep: d, elong, title: t('{a} and {b}', { a: nm(a), b: nm(b) }), dirFn: sky => dirOf(sky, a) });
    }
  }
  // oppositions (outer planets) and greatest elongations (Mercury, Venus)
  for (const p of PL) {
    const el = samples.map(([ms, s]) => sep(body(s, 'sun').dir, body(s, p).dir));
    for (let k = 1; k < el.length - 1; k++) {
      if (!(el[k] >= el[k - 1] && el[k] > el[k + 1])) continue;
      if ((p === 'mercury' || p === 'venus') || el[k] > 170) {
        const tm = minimize(x => { const s = geo(x); return -sep(body(s, 'sun').dir, body(s, p).dir); }, samples[k - 1][0], samples[k + 1][0], 600e3);
        if (tm < t0 || tm > t1) continue;
        const s = geo(tm), e = sep(body(s, 'sun').dir, body(s, p).dir);
        const east = wrap(eclLon(body(s, p).dir) - eclLon(body(s, 'sun').dir)) > 0;
        out.push({ type: p === 'mercury' || p === 'venus' ? 'elong' : 'opp', t: tm, planet: p, elong: e, east, mag: body(s, p).mag, dirFn: sky => body(sky, p).dir });
      }
    }
  }
  return out;
}

// ---- meteor showers ----
export function meteorShowers(t0, t1) {
  const out = [];
  for (const sh of SHOWERS) {
    // find the date the Sun reaches the peak longitude (once per year)
    for (let y = new Date(t0).getUTCFullYear() - 1; y <= new Date(t1).getUTCFullYear() + 1; y++) {
      const approx = Date.UTC(y, 2, 20) + ((sh.lam + 360) % 360) / 360 * 365.2422 * DAY;
      const f = x => wrap(sunLon(x) - sh.lam);
      const tp = root(f, approx - 5 * DAY, approx + 5 * DAY);
      const start = tp - sh.before * DAY, end = tp + sh.after * DAY;
      if (end < t0 || start > t1) continue;
      const moon = body(geo(tp), 'moon');
      out.push({ type: 'meteor', t: tp, start, end, shower: sh, moonK: moon.k });
    }
  }
  return out;
}

// All events between t0 and t1 (ms), with local details for loc ({lat, lon}).
export function allEvents(t0, t1, loc) {
  const ph = moonPhases(t0 - 2 * DAY, t1 + 2 * DAY);
  const ev = [...ph.filter(e => e.t >= t0 && e.t <= t1), ...seasons(t0, t1), ...planetEvents(t0, t1), ...meteorShowers(t0, t1)];
  for (const p of ph) {
    if (p.q === 2) { const e = lunarEclipse(p.t); if (e && e.t >= t0 && e.t <= t1) ev.push(e); }
    if (p.q === 0) { const e = solarEclipse(p.t, loc); if (e && e.t >= t0 && e.t <= t1) ev.push(e); }
  }
  return ev.sort((a, b) => a.t - b.t);
}
