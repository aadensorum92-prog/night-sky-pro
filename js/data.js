// Loads catalogues with byte progress and turns them into render-ready arrays.
import { vec, D2R } from './astro.js';
import { bvToRgb, DSO_TYPE } from './render.js';

export async function fetchText(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url + ': ' + res.status);
  if (!res.body || !onBytes) return res.text();
  const reader = res.body.getReader(), dec = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onBytes(value.length);
    out += dec.decode(value, { stream: true });
  }
  return out + dec.decode();
}

export function loadImage(url) {
  return new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error(url)); i.src = url; });
}

// CSV rows: ra,dec,mag,ci,sp,ly,name,desig  (sorted by magnitude)
export function parseStars(text, catalog) {
  const lines = text.split('\n');
  const n0 = catalog.n, add = lines.length - 2;
  grow(catalog, n0 + add);
  let n = n0;
  for (let i = 1; i < lines.length; i++) {
    const L = lines[i];
    if (!L) continue;
    const f = L.split(',');
    const ra = +f[0], dec = +f[1], mag = +f[2];
    const v = vec(ra, dec);
    catalog.pos[n * 3] = v[0]; catalog.pos[n * 3 + 1] = v[1]; catalog.pos[n * 3 + 2] = v[2];
    catalog.mag[n] = mag;
    const c = bvToRgb(f[3] === '' ? NaN : +f[3]);
    catalog.col[n * 3] = c[0]; catalog.col[n * 3 + 1] = c[1]; catalog.col[n * 3 + 2] = c[2];
    catalog.ra[n] = ra; catalog.dec[n] = dec;
    if (f[4] || f[5] || f[6] || f[7]) catalog.meta.set(n, { sp: f[4], ly: f[5], name: f[6], desig: f[7] });
    if (f[6]) catalog.named.push(n);
    else if (f[7] && mag < 5.5) catalog.desig.push(n);
    n++;
  }
  catalog.n = n;
  return catalog;
}
function grow(c, size) {
  if (c.mag.length >= size) return;
  const g = (A, k) => { const B = new A.constructor(size * k); B.set(A); return B; };
  c.pos = g(c.pos, 3); c.col = g(c.col, 3); c.mag = g(c.mag, 1); c.ra = g(c.ra, 1); c.dec = g(c.dec, 1);
}
export const newCatalog = () => ({ n: 0, pos: new Float32Array(0), col: new Float32Array(0), mag: new Float32Array(0),
  ra: new Float32Array(0), dec: new Float32Array(0), meta: new Map(), named: [], desig: [] });

export function prepConstellations(list) {
  return list.map(c => ({
    ...c,
    v: vec(c.pos[0], c.pos[1]),
    segs: c.lines.map(seg => seg.map(([a, d]) => vec(a, d))),
  }));
}

// The Chinese sky (data/chinese.json, built by tools/chinese). Smaller constellations get their names on the sky
// only once the view is zoomed in far enough: maxFov is the widest view, in degrees, that still shows the name.
export function prepChinese(list) {
  return prepConstellations(list).map(c => ({ ...c, han: c.zh, maxFov: [0, 180, 80, 45, 25][c.rank] }));
}
// names in the app's language: the Chinese characters together with their meaning
export function nameChinese(list, lang) {
  for (const c of list) {
    c.loc = c.n[lang] || c.en;
    c.name = lang === 'zh' ? c.zh : lang === 'ja' ? c.loc : c.zh + ' ' + c.loc;
  }
}

export function prepBounds(list) {
  return list.map(line => line.map(([a, d]) => vec(a, d)));
}

const DSO_KIND = { s: 'Spiral galaxy', s0: 'Lenticular galaxy', sd: 'Dwarf spheroidal galaxy', e: 'Elliptical galaxy', i: 'Irregular galaxy',
  bn: 'Bright nebula', en: 'Emission nebula', sfr: 'Star-forming nebula', rn: 'Reflection nebula', pn: 'Planetary nebula',
  snr: 'Supernova remnant', gc: 'Globular cluster', oc: 'Open cluster', ast: 'Asterism' };
const GAL = new Set(['s', 's0', 'sd', 'e', 'i']), CLU = new Set(['oc', 'gc', 'ast']);
export const dsoGroup = t => GAL.has(t) ? 'galaxies' : CLU.has(t) ? 'clusters' : 'nebulae';

export function prepDso(list) {
  return list.map(o => {
    const a = (o.a || 1) / 2 / 60 * D2R, b = (o.b || o.a || 1) / 2 / 60 * D2R; // radius, radians
    const area = Math.PI * (o.a || 1) * (o.b || o.a || 1) / 4; // arcmin^2
    const mag = o.mag == null ? 9 : o.mag;
    const sb = mag + 2.5 * Math.log10(Math.max(area, 0.05));
    let si = Math.min(1.6, Math.pow(10, -0.4 * (sb - 13.2)));
    if (o.mc || o.t === 'oc' || o.t === 'ast') si = 0;
    return { ...o, v: vec(o.ra, o.dec), ar: a, br: b, par: (o.pa || 0) * D2R, code: DSO_TYPE[o.t] || 0, si,
      kind: DSO_KIND[o.t] || 'Deep-sky object', group: dsoGroup(o.t), label: o.name || o.id };
  });
}
