// The sky from other worlds: where the Sun, Earth and planets stand right now for somebody on the Moon or on Mars.
// The directions of the poles and the turning of both bodies follow the IAU's formulas (Archinal et al., 2011).
import { D2R, R2D, vec, dot, cross, norm, sub, jd, DT, precession, helio, moonEcl, PLANETS, eclToEq, AU_KM, gmstDeg } from './astro.js';

export const WORLDS = {
  moon: { name: 'The Moon', site: 'Apollo 17 landing site', lat: 20.19, lon: 30.77 },
  mars: { name: 'Mars', site: 'Husband Hill, Gusev crater', lat: -14.6, lon: 175.53 },
};
const S = x => Math.sin(x * D2R), C = x => Math.cos(x * D2R);

// pole (right ascension, declination) and the turn of the zero meridian, in degrees, d days after J2000
function spin(world, d, T) {
  if (world === 'mars') return [317.68143 - 0.1061 * T, 52.88650 - 0.0609 * T, 176.630 + 350.89198226 * d];
  const E1 = 125.045 - 0.0529921 * d, E2 = 250.089 - 0.1059842 * d, E3 = 260.008 + 13.0120009 * d, E4 = 176.625 + 13.3407154 * d, E5 = 357.529 + 0.9856003 * d, E6 = 311.589 + 26.4057084 * d;
  return [269.9949 + 0.0031 * T - 3.8787 * S(E1) - 0.1204 * S(E2) + 0.0700 * S(E3) - 0.0172 * S(E4) + 0.0072 * S(E6),
    66.5392 + 0.0130 * T + 1.5419 * C(E1) + 0.0239 * C(E2) - 0.0278 * C(E3) + 0.0068 * C(E4) - 0.0029 * C(E6),
    38.3213 + 13.17635815 * d - 1.4e-12 * d * d + 3.5610 * S(E1) + 0.1208 * S(E2) - 0.0642 * S(E3) + 0.0158 * S(E4) + 0.0252 * S(E5) - 0.0066 * S(E6)];
}
// J2000 directions -> east, north, up at a place on that world
export function worldFrame(world, d, T) {
  const w = WORLDS[world], [ra, de, W] = spin(world, d, T);
  const Z = vec(ra, de), Nd = vec(ra + 90, 0), Q = cross(Z, Nd);
  const c = C(W), s = S(W), X = [0, 1, 2].map(i => c * Nd[i] + s * Q[i]), Y = cross(Z, X);
  const cl = C(w.lon), sl = S(w.lon), cp = C(w.lat), sp = S(w.lat);
  const out = [0, 1, 2].map(i => cl * X[i] + sl * Y[i]), up = [0, 1, 2].map(i => cp * out[i] + sp * Z[i]);
  const east = [0, 1, 2].map(i => -sl * X[i] + cl * Y[i]), north = cross(up, east);
  return [...east, ...north, ...up];
}

// The same description of the sky that computeSky() gives for a place on Earth.
export function worldSky(date, world) {
  const jdUT = jd(date), d = jdUT + DT - 2451545, T = d / 36525, P = precession(T);
  const toEnu = worldFrame(world, d, T);
  const earthH = helio('earth', T);
  const [lam, bet, dist] = moonEcl(T), lamJ = (lam - 1.396971 * T) * D2R, betR = bet * D2R;
  const moonGeo = eclToEq([Math.cos(betR) * Math.cos(lamJ), Math.cos(betR) * Math.sin(lamJ), Math.sin(betR)]).map(x => x * dist); // km from Earth
  const earthKm = eclToEq(earthH).map(x => x * AU_KM);
  const me = world === 'moon' ? [0, 1, 2].map(i => earthKm[i] + moonGeo[i]) : eclToEq(helio('mars', T)).map(x => x * AU_KM);
  const bodies = [];
  const sunV = me.map(x => -x), sunD = Math.hypot(...sunV);
  bodies.push({ id: 'sun', name: 'Sun', type: 'Star', dir: norm(sunV), distKm: sunD, mag: -26.74 + 5 * Math.log10(sunD / AU_KM), radius: Math.asin(695700 / sunD), col: [1, 0.97, 0.9], phase: 1, k: 1 });
  const add = (id, name, at, R, mag, extra) => {
    const v = sub(at, me), dKm = Math.hypot(...v), r = Math.hypot(...at), i = Math.acos(Math.max(-1, Math.min(1, dot(norm(at), norm(v))))) * R2D;
    const b = { id, name, type: 'Planet', dir: norm(v), distKm: dKm, distAU: dKm / AU_KM, radius: Math.asin(R / dKm), phaseAngle: i, k: (1 + Math.cos(i * D2R)) / 2, flat: 0, sunDir: norm(at.map(x => -x)), ...extra };
    b.mag = mag(r / AU_KM, dKm / AU_KM, i); bodies.push(b); return b;
  };
  for (const p of PLANETS) {
    if (p.id === world) continue;
    const b = add(p.id, p.name, eclToEq(helio(p.id, T)).map(x => x * AU_KM), p.R, p.mag, { col: p.col, flat: p.flat || 0 });
    if (p.pole) { b.pole = vec(...p.pole); b.tilt = Math.asin(-dot(b.pole, b.dir)); }
    if (p.id === 'saturn') { const sB = Math.abs(Math.sin(b.tilt)); b.mag += -2.60 * sB + 1.25 * sB * sB; }
  }
  // Earth, with the side it is turning towards us
  const e = add('earth', 'Earth', earthKm, 6371, (r, dl, i) => -3.99 + 5 * Math.log10(r * dl) - 1.060e-3 * i + 2.054e-4 * i * i, { col: [0.62, 0.78, 1.0], pole: norm([P[6], P[7], P[8]]) });
  const back = e.dir.map(x => -x); e.lon0 = (Math.atan2(back[1], back[0]) * R2D - gmstDeg(jdUT)) * D2R;
  if (world === 'mars') add('moon', 'Moon', [0, 1, 2].map(i => earthKm[i] + moonGeo[i]), 1737.4, (r, dl, i) => 0.23 + 5 * Math.log10(r * dl) + 0.026 * i + 4e-9 * i ** 4, { col: [1, 0.98, 0.94], pole: vec(270, 66.56) });
  return { date, jdUT, T, lst: 0, lat: WORLDS[world].lat, lon: WORLDS[world].lon, P, toEnu, bodies, sunDir: norm(sunV), world };
}
