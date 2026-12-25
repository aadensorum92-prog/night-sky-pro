// How bright the sky itself is: twilight and daylight, moonlight and the glow of towns. All three work the same way,
// by lifting the background until faint things drown in it. The Milky Way goes first, then the faint stars.
import { mvec, R2D } from './astro.js';

// colours of a clear sky by the Sun's height (degrees): overhead, at the horizon, and the glow above the Sun
const EARTH = [
  [-18, [0, 0, 0], [0, 0, 0], [0, 0, 0]],
  [-13, [0.003, 0.007, 0.022], [0.010, 0.020, 0.045], [0.035, 0.030, 0.030]],
  [-8, [0.012, 0.030, 0.085], [0.050, 0.080, 0.140], [0.250, 0.130, 0.060]],
  [-4, [0.030, 0.070, 0.180], [0.120, 0.160, 0.250], [0.520, 0.250, 0.090]],
  [-1, [0.050, 0.115, 0.260], [0.190, 0.230, 0.330], [0.620, 0.320, 0.120]],
  [4, [0.075, 0.170, 0.350], [0.240, 0.320, 0.440], [0.420, 0.290, 0.160]],
  [15, [0.080, 0.200, 0.410], [0.230, 0.360, 0.520], [0.160, 0.140, 0.100]],
  [90, [0.075, 0.190, 0.420], [0.210, 0.340, 0.520], [0.080, 0.080, 0.070]],
];
// Mars turns this inside out: a butterscotch day, and a blue glow round the setting Sun
const MARS = [
  [-16, [0, 0, 0], [0, 0, 0], [0, 0, 0]],
  [-9, [0.010, 0.008, 0.008], [0.030, 0.024, 0.022], [0.020, 0.030, 0.045]],
  [-4, [0.045, 0.034, 0.028], [0.100, 0.078, 0.064], [0.060, 0.120, 0.190]],
  [0, [0.130, 0.094, 0.068], [0.230, 0.172, 0.126], [0.110, 0.240, 0.380]],
  [8, [0.260, 0.188, 0.126], [0.400, 0.300, 0.206], [0.120, 0.170, 0.220]],
  [90, [0.330, 0.245, 0.165], [0.470, 0.360, 0.250], [0.080, 0.070, 0.060]],
];
// brightness of the twilight sky overhead, as a power of ten above a dark night
const DUSK = [[-18, 0], [-15, 0.2], [-12, 0.95], [-9, 2], [-6, 3.2], [0, 5], [90, 6]];
const lerp = (a, b, f) => a + (b - a) * f;
function table(T, x) {
  if (x <= T[0][0]) return T[0].slice(1);
  for (let i = 1; i < T.length; i++) if (x <= T[i][0]) { const a = T[i - 1], b = T[i], f = (x - a[0]) / (b[0] - a[0]); return a.slice(1).map((c, k) => Array.isArray(c) ? c.map((v, j) => lerp(v, b[k + 1][j], f)) : lerp(c, b[k + 1], f)); }
  return T[T.length - 1].slice(1);
}
const Z3 = [0, 0, 0];

// natural: let the Sun and Moon light the sky; dark: 0 (city centre) to 1 (the darkest place on Earth)
export function skyLight(sky, natural, dark) {
  const by = id => sky.bodies.find(b => b.id === id), enu = b => mvec(sky.toEnu, b.dir);
  const sun = by('sun'), se = enu(sun), sunAlt = Math.asin(Math.max(-1, Math.min(1, se[2]))) * R2D;
  const L = { sunAlt, sunE: se, zen: Z3, hor: Z3, glow: Z3, moonE: [0, 0, -1], moonC: Z3, city: Z3, air: sky.world === 'moon' ? 0 : 1, day: 0, moon: 0, town: 0 };
  let extra = 0; // light added to the sky, in dark nights
  if (natural && sky.world !== 'moon') {
    [L.zen, L.hor, L.glow] = table(sky.world === 'mars' ? MARS : EARTH, sunAlt);
    extra += 10 ** table(DUSK, sunAlt)[0] - 1; L.day = Math.max(0, Math.min(1, (sunAlt + 12) / 14));
    const m = !sky.world && by('moon');
    if (m) {
      const e = enu(m), up = Math.max(0, Math.min(1, e[2] * 2.4 + 0.06)), f = 10 ** (-0.4 * (m.mag + 12.73)) * up ** 0.7;
      L.moonE = e; L.moon = f; extra += 14 * f; const g = f ** 0.75; L.moonC = [0.036 * g, 0.050 * g, 0.076 * g];
    }
  }
  if (!sky.world && dark < 1) {
    const t = L.town = (1 - dark) ** 1.15, c = 10 ** (1.8 * t) - 1; extra += c;
    const g = t ** 1.3; L.city = [0.215 * g, 0.158 * g, 0.105 * g];
  }
  L.mw = 1 / (1 + 0.42 * extra) ** 0.92;        // what is left of the Milky Way
  L.loss = Math.min(4.4, 1.5 * Math.log10(1 + extra)); // magnitudes of faint stars lost
  return L;
}
// a word for each part of the slider
export const DARKNESS = [[0.12, 'City centre'], [0.37, 'Town'], [0.62, 'Suburbs'], [0.87, 'Countryside'], [2, 'Darkest place on Earth']];
export const darkName = v => DARKNESS.find(d => v < d[0])[1];
