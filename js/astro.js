// Astronomy: time, frames, Sun, Moon and planets.
// Frames: positions are unit vectors in the J2000 equatorial frame unless noted.
// Horizon frame is East-North-Up (ENU).

export const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const AU_KM = 149597870.7; const EARTH_R = 6378.137;

export function vec(raDeg, decDeg) {
  const a = raDeg * D2R, d = decDeg * D2R, c = Math.cos(d);
  return [c * Math.cos(a), c * Math.sin(a), Math.sin(d)];
}
export function toRaDec(v) {
  const r = Math.hypot(v[0], v[1], v[2]);
  let ra = Math.atan2(v[1], v[0]) * R2D;
  if (ra < 0) ra += 360;
  return [ra, Math.asin(v[2] / r) * R2D];
}
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

// 3x3 matrices stored row-major as flat arrays of 9
export function mmul(A, B) {
  const C = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    C[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j];
  return C;
}
export const mvec = (M, v) => [
  M[0] * v[0] + M[1] * v[1] + M[2] * v[2],
  M[3] * v[0] + M[4] * v[1] + M[5] * v[2],
  M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
export const mT = M => [M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]];
const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rotZ = a => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };

export const jd = date => date.getTime() / 86400000 + 2440587.5;
export const DT = 69.2 / 86400; // TT - UT (days), good for the 2020s

export function gmstDeg(jdUT) {
  const d = jdUT - 2451545.0, T = d / 36525;
  return ((280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - T * T * T / 38710000) % 360 + 360) % 360;
}

// IAU 1976 precession, J2000 mean equator -> mean equator of date
export function precession(T) {
  const as = D2R / 3600;
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T ** 3) * as;
  const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T ** 3) * as;
  const th = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T ** 3) * as;
  return mmul(rotZ(z), mmul(rotY(-th), rotZ(zeta)));
}

// Equatorial-of-date -> ENU for latitude and local sidereal time (radians)
export function eqToEnu(lat, lst) {
  const sl = Math.sin(lat), cl = Math.cos(lat), st = Math.sin(lst), ct = Math.cos(lst);
  return [-st, ct, 0, -sl * ct, -sl * st, cl, cl * ct, cl * st, sl];
}

export const EQ2GAL = [-0.0548755604, -0.8734370902, -0.4838350155,
  0.4941094279, -0.4448296300, 0.7469822445,
  -0.8676661490, -0.1980763734, 0.4559837762];

const EPS0 = 23.43928 * D2R;
export const eclToEq = v => {
  const c = Math.cos(EPS0), s = Math.sin(EPS0);
  return [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]];
};

// JPL "Approximate positions of the planets", 3000 BC - 3000 AD set (Standish)
// a, e, I, L, varpi, Omega and their rates per century; extra terms b, c, s, f
const EL = {
  mercury: [0.38709843, 0, 0.20563661, 0.00002123, 7.00559432, -0.00590158, 252.25166724, 149472.67486623, 77.45771895, 0.15940013, 48.33961819, -0.12214182],
  venus: [0.72332102, -0.00000026, 0.00676399, -0.00005107, 3.39777545, 0.00043494, 181.97970850, 58517.81560260, 131.76755713, 0.05679648, 76.67261496, -0.27274174],
  earth: [1.00000018, -0.00000003, 0.01673163, -0.00003661, -0.00054346, -0.01337178, 100.46691572, 35999.37306329, 102.93005885, 0.31795260, -5.11260389, -0.24123856],
  mars: [1.52371243, 0.00000097, 0.09336511, 0.00009149, 1.85181869, -0.00724757, -4.56813164, 19140.29934243, -23.91744784, 0.45223625, 49.71320984, -0.26852431],
  // Uranus and Neptune: the 1800-2050 set, which fits these years better
  uranus: [19.18916464, -0.00196176, 0.04725744, -0.00004397, 0.77263783, -0.00242939, 313.23810451, 428.48202785, 170.95427630, 0.40805281, 74.01692503, 0.04240589],
  neptune: [30.06992276, 0.00026291, 0.00859048, 0.00005105, 1.77004347, 0.00035372, -55.12002969, 218.45945325, 44.96476227, -0.32241464, 131.78422574, -0.00508664],
};

// Jupiter and Saturn: mean elements of date plus their mutual perturbations (P. Schlyter)
function jupSat(name, T) {
  const d = T * 36525 + 1.5, s = x => Math.sin(x * D2R), c = x => Math.cos(x * D2R);
  const Mj = 19.8950 + 0.0830853001 * d, Ms = 316.9670 + 0.0334442282 * d;
  let N, i, w, a, e, M;
  if (name === 'jupiter') { N = 100.4542 + 2.76854e-5 * d; i = 1.3030 - 1.557e-7 * d; w = 273.8777 + 1.64505e-5 * d; a = 5.20256; e = 0.048498 + 4.469e-9 * d; M = Mj; }
  else { N = 113.6634 + 2.38980e-5 * d; i = 2.4886 - 1.081e-7 * d; w = 339.3939 + 2.97661e-5 * d; a = 9.55475; e = 0.055546 - 9.499e-9 * d; M = Ms; }
  const Mr = M * D2R;
  let E = Mr + e * Math.sin(Mr);
  for (let k = 0; k < 8; k++) E -= (E - e * Math.sin(E) - Mr) / (1 - e * Math.cos(E));
  const xv = a * (Math.cos(E) - e), yv = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const v = Math.atan2(yv, xv), r = Math.hypot(xv, yv), u = v + w * D2R, Nr = N * D2R, ir = i * D2R;
  const xh = r * (Math.cos(Nr) * Math.cos(u) - Math.sin(Nr) * Math.sin(u) * Math.cos(ir));
  const yh = r * (Math.sin(Nr) * Math.cos(u) + Math.cos(Nr) * Math.sin(u) * Math.cos(ir));
  const zh = r * Math.sin(u) * Math.sin(ir);
  let lon = Math.atan2(yh, xh) * R2D, lat = Math.atan2(zh, Math.hypot(xh, yh)) * R2D;
  if (name === 'jupiter') {
    lon += -0.332 * s(2 * Mj - 5 * Ms - 67.6) - 0.056 * s(2 * Mj - 2 * Ms + 21) + 0.042 * s(3 * Mj - 5 * Ms + 21)
      - 0.036 * s(Mj - 2 * Ms) + 0.022 * c(Mj - Ms) + 0.023 * s(2 * Mj - 3 * Ms + 52) - 0.016 * s(Mj - 5 * Ms - 69);
  } else {
    lon += 0.812 * s(2 * Mj - 5 * Ms - 67.6) - 0.229 * c(2 * Mj - 4 * Ms - 2) + 0.119 * s(Mj - 2 * Ms - 3)
      + 0.046 * s(2 * Mj - 6 * Ms - 69) + 0.014 * s(Mj - 3 * Ms + 32);
    lat += -0.020 * c(2 * Mj - 4 * Ms - 2) + 0.018 * s(2 * Mj - 6 * Ms - 49);
  }
  lon = (lon - 1.396971 * T) * D2R; lat *= D2R; // ecliptic of date -> J2000
  return [r * Math.cos(lat) * Math.cos(lon), r * Math.cos(lat) * Math.sin(lon), r * Math.sin(lat)];
}

export function helio(name, T) { // heliocentric ecliptic J2000, AU
  if (name === 'jupiter' || name === 'saturn') return jupSat(name, T);
  const k = EL[name];
  const a = k[0] + k[1] * T, e = k[2] + k[3] * T, I = (k[4] + k[5] * T) * D2R;
  const L = k[6] + k[7] * T, vp = k[8] + k[9] * T, Om = k[10] + k[11] * T;
  let M = L - vp;
  M = ((M % 360) + 540) % 360 - 180;
  const w = (vp - Om) * D2R, O = Om * D2R, Mr = M * D2R;
  let E = Mr + e * Math.sin(Mr);
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - Mr) / (1 - e * Math.cos(E));
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), cI = Math.cos(I), sI = Math.sin(I);
  return [(cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
    (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
    (sw * sI) * xp + (cw * sI) * yp];
}

// Moon: truncated ELP / Meeus ch. 47. Returns geocentric ecliptic-of-date lon, lat (deg), distance km
const ML = [ // D M M' F  sum_l  sum_r
  [0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111], [2, 0, 0, 0, 658314, -2955968],
  [0, 0, 2, 0, 213618, -569925], [0, 1, 0, 0, -185116, 48888], [0, 0, 0, 2, -114332, -3149],
  [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138], [2, 0, 1, 0, 53322, -170733],
  [2, -1, 0, 0, 45758, -204586], [0, 1, -1, 0, -40923, -129620], [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321], [0, 0, 1, 2, -12528, 0],
  [0, 0, 1, -2, 10980, 79661], [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208], [2, 1, 0, 0, -6766, 30824],
  [1, 0, -1, 0, -5163, -8379], [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831],
  [2, 0, 2, 0, 3994, -10445], [4, 0, 0, 0, 3861, -11650], [2, 0, -3, 0, 3665, 14403],
  [0, 1, -2, 0, -2689, -7003], [2, 0, -1, 2, -2602, 0], [2, -1, -2, 0, 2390, 10056],
  [1, 0, 1, 0, -2348, 6322], [2, -2, 0, 0, 2236, -9884], [0, 1, 2, 0, -2120, 5751],
  [0, 2, 0, 0, -2069, 0], [2, -2, -1, 0, 2048, -4950], [2, 0, 1, -2, -1773, 4130],
  [2, 0, 0, 2, -1595, 0], [4, -1, -1, 0, 1215, -3958], [0, 0, 2, 2, -1110, 0],
  [3, 0, -1, 0, -892, 3258], [2, 1, 1, 0, -810, 2616], [4, -1, -2, 0, 759, -1897],
  [0, 2, -1, 0, -713, -2117], [2, 2, -1, 0, -700, 2354], [2, 1, -2, 0, 691, 0],
  [2, -1, 0, -2, 596, 0], [4, 0, 1, 0, 549, -1423], [0, 0, 4, 0, 537, -1117],
  [4, -1, 0, 0, 520, -1571], [1, 0, -2, 0, -487, -1739], [2, 1, 0, -2, -399, 0],
  [0, 0, 2, -2, -381, -4421], [1, 1, 1, 0, 351, 0], [3, 0, -2, 0, -340, 0],
  [4, 0, -3, 0, 330, 0], [2, -1, 2, 0, 327, 0], [0, 2, 1, 0, -323, 1165],
  [1, 1, -1, 0, 299, 0], [2, 0, 3, 0, 294, 0], [2, 0, -1, -2, 0, 8752]];
const MB = [ // D M M' F sum_b
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237],
  [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198],
  [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324],
  [2, 0, 1, 1, 4200], [2, 1, 0, -1, -3359], [2, -1, -1, 1, 2463], [2, -1, 0, 1, 2211],
  [2, -1, -1, -1, 2065], [0, 1, -1, -1, -1870], [4, 0, -1, -1, 1828], [0, 1, 0, 1, -1794],
  [0, 0, 0, 3, -1749], [0, 1, -1, 1, -1565], [1, 0, 0, 1, -1491], [0, 1, 1, 1, -1475],
  [0, 1, 1, -1, -1410], [0, 1, 0, -1, -1344], [1, 0, 0, -1, -1335], [0, 0, 3, 1, 1107],
  [4, 0, 0, -1, 1021], [4, 0, -1, 1, 833]];

export function moonEcl(T) {
  const n = x => ((x % 360) + 360) % 360 * D2R;
  const Lp = n(218.3164477 + 481267.88123421 * T - 0.0015786 * T * T + T ** 3 / 538841);
  const D = n(297.8501921 + 445267.1114034 * T - 0.0018819 * T * T + T ** 3 / 545868);
  const M = n(357.5291092 + 35999.0502909 * T - 0.0001536 * T * T);
  const Mp = n(134.9633964 + 477198.8675055 * T + 0.0087414 * T * T + T ** 3 / 69699);
  const F = n(93.2720950 + 483202.0175233 * T - 0.0036539 * T * T);
  const A1 = n(119.75 + 131.849 * T), A2 = n(53.09 + 479264.290 * T), A3 = n(313.45 + 481266.484 * T);
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  let sl = 0, sr = 0, sb = 0;
  for (const [d, m, mp, f, l, r] of ML) {
    const arg = d * D + m * M + mp * Mp + f * F, ef = m === 0 ? 1 : (Math.abs(m) === 1 ? E : E * E);
    sl += l * ef * Math.sin(arg); sr += r * ef * Math.cos(arg);
  }
  for (const [d, m, mp, f, b] of MB) {
    const ef = m === 0 ? 1 : (Math.abs(m) === 1 ? E : E * E);
    sb += b * ef * Math.sin(d * D + m * M + mp * Mp + f * F);
  }
  sl += 3958 * Math.sin(A1) + 1962 * Math.sin(Lp - F) + 318 * Math.sin(A2);
  sb += -2235 * Math.sin(Lp) + 382 * Math.sin(A3) + 175 * Math.sin(A1 - F) + 175 * Math.sin(A1 + F)
    + 127 * Math.sin(Lp - Mp) - 115 * Math.sin(Lp + Mp);
  return [Lp * R2D + sl / 1e6, sb / 1e6, 385000.56 + sr / 1000];
}

// Physical data: radius km, magnitude function (r, delta AU, phase angle deg)
export const PLANETS = [
  { id: 'mercury', name: 'Mercury', R: 2439.7, col: [0.78, 0.74, 0.70], mag: (r, d, i) => -0.42 + 5 * Math.log10(r * d) + 0.038 * i - 0.000273 * i * i + 0.000002 * i ** 3 },
  { id: 'venus', name: 'Venus', R: 6051.8, col: [1.0, 0.96, 0.86], mag: (r, d, i) => -4.40 + 5 * Math.log10(r * d) + 0.0009 * i + 0.000239 * i * i - 0.00000065 * i ** 3 },
  { id: 'mars', name: 'Mars', R: 3389.5, col: [0.95, 0.55, 0.36], mag: (r, d, i) => -1.52 + 5 * Math.log10(r * d) + 0.016 * i },
  { id: 'jupiter', name: 'Jupiter', R: 71492, flat: 0.0649, col: [0.93, 0.85, 0.74], pole: [268.057, 64.495], mag: (r, d, i) => -9.40 + 5 * Math.log10(r * d) + 0.005 * i },
  { id: 'saturn', name: 'Saturn', R: 60268, flat: 0.098, col: [0.93, 0.84, 0.64], pole: [40.589, 83.537], mag: (r, d, i) => -8.88 + 5 * Math.log10(r * d) + 0.044 * i },
  { id: 'uranus', name: 'Uranus', R: 25559, col: [0.70, 0.88, 0.92], mag: (r, d, i) => -7.19 + 5 * Math.log10(r * d) + 0.002 * i },
  { id: 'neptune', name: 'Neptune', R: 24764, col: [0.55, 0.68, 0.98], mag: (r, d, i) => -6.87 + 5 * Math.log10(r * d) },
];

// Observer position (km) in J2000 equatorial frame
function observerJ2000(latR, lstR, Pinv) {
  const v = [EARTH_R * Math.cos(latR) * Math.cos(lstR), EARTH_R * Math.cos(latR) * Math.sin(lstR), EARTH_R * Math.sin(latR) * 0.99665];
  return mvec(Pinv, v);
}

// Everything the renderer needs for one instant and place.
export function computeSky(date, latDeg, lonDeg, topo = true) {
  const jdUT = jd(date), jdTT = jdUT + DT, T = (jdTT - 2451545) / 36525;
  const lst = ((gmstDeg(jdUT) + lonDeg) % 360 + 360) % 360;
  const lat = latDeg * D2R;
  const P = precession(T), Pinv = mT(P);
  const toEnu = mmul(eqToEnu(lat, lst * D2R), P); // J2000 -> ENU
  const obs = topo ? observerJ2000(lat, lst * D2R, Pinv) : [0, 0, 0];

  const earth = helio('earth', T);
  const sunGeoKm = eclToEq(earth.map(x => -x * AU_KM));
  const bodies = [];
  const sunTopo = sub(sunGeoKm, obs), sunDist = Math.hypot(...sunTopo);
  bodies.push({ id: 'sun', name: 'Sun', type: 'Star', dir: norm(sunTopo), distKm: sunDist, mag: -26.74,
    radius: Math.asin(695700 / sunDist), col: [1, 0.97, 0.9], phase: 1, k: 1 });

  const sunDirHelio = norm(sunGeoKm);
  for (const p of PLANETS) {
    const h = helio(p.id, T);
    const g = [h[0] - earth[0], h[1] - earth[1], h[2] - earth[2]];
    const r = Math.hypot(...h), d = Math.hypot(...g);
    const geoKm = eclToEq(g).map(x => x * AU_KM);
    const topo = sub(geoKm, obs);
    const cosi = (r * r + d * d - Math.hypot(...earth) ** 2) / (2 * r * d);
    const i = Math.acos(Math.max(-1, Math.min(1, cosi))) * R2D;
    const dir = norm(topo);
    let mag = p.mag(r, d, i);
    const b = { id: p.id, name: p.name, type: 'Planet', dir, distKm: Math.hypot(...topo), distAU: d, mag,
      radius: Math.asin(p.R / Math.hypot(...topo)), col: p.col, phaseAngle: i, k: (1 + Math.cos(i * D2R)) / 2,
      flat: p.flat || 0 };
    // direction of the Sun as seen from the planet, for the terminator
    b.sunDir = norm(sub(sunGeoKm, geoKm));
    if (p.pole) {
      const pole = vec(p.pole[0], p.pole[1]);
      b.pole = pole;
      b.tilt = Math.asin(-dot(pole, dir)); // planetocentric latitude of Earth (rad), for rings and bands
      if (p.id === 'saturn') {
        const sB = Math.abs(Math.sin(b.tilt));
        b.mag += -2.60 * sB + 1.25 * sB * sB;
      }
    }
    bodies.push(b);
  }

  // Moon
  const [lam, bet, dist] = moonEcl(T);
  const lamJ = (lam - 1.396971 * T) * D2R, betR = bet * D2R; // precess longitude back to J2000
  const mGeo = eclToEq([Math.cos(betR) * Math.cos(lamJ), Math.cos(betR) * Math.sin(lamJ), Math.sin(betR)]).map(x => x * dist);
  const mTopo = sub(mGeo, obs), mDist = Math.hypot(...mTopo);
  const mDir = norm(mTopo);
  const elong = Math.acos(Math.max(-1, Math.min(1, dot(norm(mGeo), sunDirHelio))));
  const iMoon = Math.PI - elong; // phase angle approx
  const iDeg = iMoon * R2D;
  bodies.push({ id: 'moon', name: 'Moon', type: 'Moon', dir: mDir, distKm: mDist,
    mag: -12.73 + 0.026 * iDeg + 4e-9 * iDeg ** 4, radius: Math.asin(1737.4 / mDist), col: [1, 0.98, 0.94],
    phaseAngle: iDeg, k: (1 + Math.cos(iMoon)) / 2, sunDir: norm(sub(sunGeoKm, mGeo)), pole: vec(0, 90) });

  return { date, jdUT, T, lst, lat: latDeg, lon: lonDeg, P, toEnu, bodies, sunDir: norm(sunTopo) };
}

export function altAz(enu) {
  const alt = Math.asin(Math.max(-1, Math.min(1, enu[2]))) * R2D;
  let az = Math.atan2(enu[0], enu[1]) * R2D;
  if (az < 0) az += 360;
  return [alt, az];
}

export function moonPhaseName(k, waxing) {
  if (k < 0.03) return 'New Moon';
  if (k > 0.97) return 'Full Moon';
  if (Math.abs(k - 0.5) < 0.06) return waxing ? 'First Quarter' : 'Last Quarter';
  return waxing ? (k < 0.5 ? 'Waxing Crescent' : 'Waxing Gibbous') : (k < 0.5 ? 'Waning Crescent' : 'Waning Gibbous');
}
