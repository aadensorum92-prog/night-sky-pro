// Your own horizon: a panorama of where you stand, made by turning round with the camera, from a photo, or drawn by hand.
// The sky is cut away along the skyline and the rest becomes a ground like the others. All of it stays on this device.
import { mvec, D2R, R2D } from './astro.js';

const $ = id => document.getElementById(id);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), wrap = a => ((a % 360) + 540) % 360 - 180, mod = (a, n) => ((a % n) + n) % n;
// the working panorama: every column a direction from north through east, rows straight in height
const PW = 4096, TOP = 58, LOW = -34, PPD = PW / 360, PH = Math.round((TOP - LOW) * PPD), NS = 720; // NS: points along the skyline
let A = null, saved = null, E = null; // app hooks, the saved horizon, and the one being edited

// ---------- kept on the device ----------
const db = () => new Promise((ok, no) => { const r = indexedDB.open('night-sky-pro', 1); r.onupgradeneeded = () => r.result.createObjectStore('yard'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function kv(mode, fn) { const d = await db(); try { return await new Promise((ok, no) => { const x = d.transaction('yard', mode), q = fn(x.objectStore('yard')); x.oncomplete = () => ok(q && q.result); x.onerror = () => no(x.error); x.onabort = () => no(x.error); }); } finally { d.close(); } }

export async function initYard(app) {
  A = app; wire();
  try { saved = await kv('readonly', s => s.get('mine')) || null; } catch { saved = null; }
}
export const yardInfo = () => saved && { thumb: saved.thumb, sky: saved.sky };
export const yardPicture = async () => saved && { blob: saved.ground, meta: saved.meta };
export async function deleteYard() { saved = null; try { await kv('readwrite', s => s.delete('mine')); } catch { /* nothing kept */ } }
export const yardOpen = () => !!A && !$('yard').hidden;
// height of your own skyline (degrees) towards a compass direction, or null when none is saved
export function yardHeight(az) { if (!saved) return null; const x = mod(az, 360) / 360 * NS, i = Math.floor(x), f = x - i, s = saved.sky; return s[i % NS] * (1 - f) + s[(i + 1) % NS] * f; }

// ---------- screens ----------
function screen(id) { for (const p of ['yStart', 'ySweep', 'yEdit']) $(p).hidden = p !== id; $('yard').hidden = !id; $('yard').classList.toggle('cam', id === 'ySweep'); $('yard').scrollTop = 0; }
export function openYard() { screen('yStart'); }
export async function editYard() {
  if (!saved) return openYard();
  const pano = canvas(PW, PH); if (saved.pano) { const i = await createImageBitmap(saved.pano); pano.getContext('2d').drawImage(i, 0, 0, PW, PH); }
  startEdit({ pano: saved.pano ? pano : null, sky: Float32Array.from(saved.sky), kind: saved.kind, photo: null, turn: 0, cover: saved.cover ? Uint8Array.from(saved.cover) : null });
}
function close() { stopSweep(); screen(''); }
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

function wire() {
  const t = A.t;
  $('yX').onclick = () => { close(); A.done(false); };
  $('yCam').onclick = sweep;
  $('yPhoto').onclick = () => $('yFile').click();
  $('yFile').onchange = () => { const f = $('yFile').files[0]; $('yFile').value = ''; if (f) fromPhoto(f); };
  $('yDraw').onclick = () => startEdit({ pano: null, sky: new Float32Array(NS).fill(4), kind: 'drawn', photo: null, turn: 0, cover: null });
  $('yStop').onclick = () => { stopSweep(); screen('yStart'); };
  $('yDone').onclick = finishSweep;
  for (const b of $('yMode').children) b.onclick = () => setMode(b.dataset.m);
  $('yAuto').onclick = () => { E.sky = findSkyline(E.pano, E.cover); draw(); };
  $('yBack').onclick = () => screen('yStart');
  $('ySave').onclick = save;
  $('yTurn').oninput = () => { E.turn = +$('yTurn').value; draw(); };
  $('yWide').oninput = $('yLevel').oninput = () => { E.photo.wide = +$('yWide').value; E.photo.level = +$('yLevel').value; layPhoto(false); draw(); };
  $('yWide').onchange = $('yLevel').onchange = () => { layPhoto(true); draw(); };
  const c = $('yStrip'); let last = null;
  c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); last = { x: e.offsetX, y: e.offsetY }; if (E.mode === 'draw') stroke(last, last); });
  c.addEventListener('pointermove', e => { if (!last) return; const p = { x: e.offsetX, y: e.offsetY }; if (E.mode === 'draw') stroke(last, p); else { E.az = mod(E.az - (p.x - last.x) / E.k, 360); E.alt = clamp(E.alt + (p.y - last.y) / E.k, -12, 34); draw(); } last = p; });
  for (const n of ['pointerup', 'pointercancel']) c.addEventListener(n, () => { last = null; });
  window.addEventListener('resize', () => { if (yardOpen() && !$('yEdit').hidden) draw(); });
}

// ---------- turning with the camera ----------
let W = null; // the sweep under way
async function sweep() {
  const t = A.t;
  if (A.inFrame) { A.toast(t('The camera sweep needs the installed app. Here you can use a photo or draw by hand.'), 6000); return; }
  A.follow();
  if (!await A.camera(true)) { return; }
  W = { frames: [], seen: new Uint8Array(72), last: null, small: canvas(640, 640) };
  screen('ySweep'); $('yDone').disabled = true; ring(0); hint(t('Hold the phone upright and slowly turn all the way round.'));
}
function stopSweep() { if (!W) return; W = null; A.camera(false); }
const hint = s => { if ($('yHint').textContent !== s) $('yHint').textContent = s; };
// called for every frame the app draws, with the view matrix (rows: right, up, back in east, north, up)
export function yardFrame(R) {
  if (!W || $('ySweep').hidden) return;
  const t = A.t, v = A.video(); if (!A.live() || !v.videoWidth) { hint(t('Waiting for the camera and compass…')); return; }
  const f = [-R[6], -R[7], -R[8]], az = Math.atan2(f[0], f[1]) * R2D, alt = Math.asin(clamp(f[2], -1, 1)) * R2D, roll = Math.atan2(R[2], R[5]) * R2D;
  if (Math.abs(roll) > 14) { hint(t('Hold the phone straight.')); return; }
  if (alt < -12) { hint(t('Tilt up a little.')); return; } if (alt > 26) { hint(t('Tilt down a little.')); return; }
  const now = performance.now(), turn = W.last ? Math.abs(wrap(az - W.last.az)) : 99, speed = W.last ? turn / Math.max(1, now - W.prevT) * 1000 : 0; W.prevT = now;
  if (turn < 6) { ring(az); hint(coverage() > 0.97 ? t('That’s the whole circle. Tap Finish.') : t('Good. Keep turning slowly.')); return; }
  if (W.last && turn > 40 && speed > 60) hint(t('A little slower.'));
  // the part of the video that shows on the screen, at a small size
  const s = 640 / Math.max(v.videoWidth, v.videoHeight), w = Math.round(v.videoWidth * s), h = Math.round(v.videoHeight * s), g = W.small.getContext('2d', { willReadFrequently: true });
  g.drawImage(v, 0, 0, w, h); W.frames.push({ R: R.slice(), az, w, h, px: g.getImageData(0, 0, w, h).data }); W.last = { az };
  for (let d = -20; d <= 20; d += 5) W.seen[Math.floor(mod(az + d, 360) / 5)] = 1;
  $('yDone').disabled = coverage() < 0.3; ring(az);
  if (W.frames.length > 90) finishSweep();
}
const coverage = () => W.seen.reduce((a, b) => a + b, 0) / 72;
function ring(az) {
  const c = $('yRing'), g = c.getContext('2d'); g.clearRect(0, 0, 480, 480); g.lineWidth = 30;
  for (let i = 0; i < 72; i++) { g.beginPath(); g.strokeStyle = W.seen[i] ? '#7fd0ff' : 'rgba(255,255,255,.18)'; const a = (i * 5 - 90) * D2R; g.arc(240, 240, 205, a + 0.012, a + 5 * D2R - 0.012); g.stroke(); }
  const a = (az - 90) * D2R; g.fillStyle = '#ffd27a'; g.beginPath(); g.arc(240 + 205 * Math.cos(a), 240 + 205 * Math.sin(a), 22, 0, 7); g.fill(); $('yPct').textContent = Math.round(coverage() * 100) + '%';
}
function finishSweep() {
  if (!W) return; const frames = W.frames; hint(A.t('Joining the pictures…')); $('yDone').disabled = true;
  setTimeout(() => { const r = stitch(frames); stopSweep(); startEdit({ pano: r.pano, cover: r.cover, sky: findSkyline(r.pano, r.cover), kind: 'camera', photo: null, turn: 0 }); }, 60);
}
// How far the picture moved between two neighbouring frames, by sliding one over the other at a small size.
// Returns how well they match (up to 1) and the shift in columns of the full frame.
const SM = 96; // width of the small copies
function small(f) {
  if (f.sm) return f.sm; const k = f.w / SM, h = Math.round(f.h / k), g = new Float32Array(SM * h), o = new Float32Array(SM * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < SM; x++) { let v = 0, n = 0; const y1 = Math.min(f.h, (y + 1) * k), x1 = Math.min(f.w, (x + 1) * k); for (let j = Math.floor(y * k); j < y1; j++) for (let i = Math.floor(x * k); i < x1; i++) { const q = (j * f.w + i) * 4; v += f.px[q] + 2 * f.px[q + 1] + f.px[q + 2]; n++; } g[y * SM + x] = v / n / 4; }
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < SM - 2; x++) o[y * SM + x] = clamp(4 * g[y * SM + x] - g[y * SM + x - 2] - g[y * SM + x + 2] - g[(y - 2) * SM + x] - g[(y + 2) * SM + x], -60, 60); // edges only
  return f.sm = { o, h };
}
function shiftBetween(a, b, guess, rise) {
  const p = small(a), q = small(b), h = p.h, k = a.w / SM, gx = guess / k, gy = Math.round(rise / k), lo = Math.round(gx * 0.45 - 3 * Math.sign(gx)), hi = Math.round(gx * 1.9 + 3 * Math.sign(gx)), tab = [];
  for (let s = Math.min(lo, hi); s <= Math.max(lo, hi); s++) { if (Math.abs(s) > SM * 0.7) continue; let top = -2;
    for (let d = gy - 3; d <= gy + 3; d++) { let xy = 0, xx = 0, yy = 0; for (let y = Math.max(2, 2 - d); y < Math.min(h - 2, h - 2 - d); y += 2) for (let x = Math.max(2, s + 2); x < Math.min(SM - 2, SM - 2 + s); x++) { const u = p.o[y * SM + x], v = q.o[(y + d) * SM + x - s]; xy += u * v; xx += u * u; yy += v * v; } const r = xy / Math.sqrt(xx * yy + 1); if (r > top) top = r; }
    tab.push([top, s]); }
  if (!tab.length) return [-1, guess]; let i = 0; tab.forEach((t, j) => { if (t[0] > tab[i][0]) i = j; });
  const l = tab[i - 1]?.[0], r = tab[i + 1]?.[0], c = tab[i][0], sub = l != null && r != null ? clamp((l - r) / (2 * (l - 2 * c + r) || 1), -0.5, 0.5) : 0; return [c, (tab[i][1] + sub) * k];
}
// Frames -> one panorama. A phone's compass wanders, so the turn between frames is measured in the pictures themselves;
// a full circle then tells how wide the camera sees. Heights and level come from gravity, which can be trusted.
export function stitch(frames) {
  const n = frames.length, side = frames[0].w; let f = side / 2 / Math.tan((frames[0].w < frames[0].h ? 21.5 : 33) * D2R); // first guess: a usual phone lens
  const step = []; for (let i = 1; i < n; i++) { const d = wrap(frames[i].az - frames[i - 1].az), g = Math.tan(clamp(d, -40, 40) * D2R) * f, up = q => Math.asin(clamp(-q.R[8], -1, 1)), [r, s] = shiftBetween(frames[i - 1], frames[i], g, (up(frames[i]) - up(frames[i - 1])) * f); step.push({ d, s: r > 0.3 ? s : null }); }
  const good = step.filter(s => s.s !== null && Math.abs(s.d) < 25);
  if (good.length > n * 0.5) { // the lens: compass turns and picture shifts must agree over the whole sweep
    let lo = f * 0.6, hi = f * 1.8; const turned = good.reduce((a, s) => a + s.d, 0), sum = F => good.reduce((a, s) => a + Math.atan(s.s / F) * R2D, 0);
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (Math.abs(sum(m)) > Math.abs(turned)) lo = m; else hi = m; } f = (lo + hi) / 2;
  }
  const yaw = [frames[0].az]; for (let i = 1; i < n; i++) { const s = step[i - 1]; yaw.push(yaw[i - 1] + (s.s !== null && Math.abs(s.d) < 25 ? Math.atan(s.s / f) * R2D : s.d)); }
  let off = 0, sx = 0, sy = 0; for (let i = 0; i < n; i++) { const d = (frames[i].az - yaw[i]) * D2R; sx += Math.cos(d); sy += Math.sin(d); } off = Math.atan2(sy, sx) * R2D; // north from all compass readings together
  const out = new Float32Array(PW * PH * 3), wt = new Float32Array(PW * PH);
  frames.forEach((fr, i) => {
    const turn = wrap(yaw[i] + off - fr.az) * D2R, c = Math.cos(turn), s = Math.sin(turn), { w, h, px, R } = fr; // turn the frame's view about the vertical by the correction
    const M = [0, 3, 6].flatMap(k => [R[k] * c + R[k + 1] * s, -R[k] * s + R[k + 1] * c, R[k + 2]]);
    const half = Math.atan(w / 2 / f) * R2D + 6, mid = yaw[i] + off, alt0 = Math.asin(clamp(-M[8], -1, 1)) * R2D, vh = Math.atan(h / 2 / f) * R2D + 6;
    const y0 = clamp(Math.floor((TOP - alt0 - vh) * PPD), 0, PH), y1 = clamp(Math.ceil((TOP - alt0 + vh) * PPD), 0, PH), x0 = Math.floor((mid - half) * PPD), x1 = Math.ceil((mid + half) * PPD);
    const cx = new Float64Array(x1 - x0), cy = new Float64Array(x1 - x0), kx = new Int32Array(x1 - x0); for (let x = x0; x < x1; x++) { const a = (x + 0.5) / PPD * D2R; cx[x - x0] = Math.sin(a); cy[x - x0] = Math.cos(a); kx[x - x0] = mod(x, PW); }
    // first a quick look at how bright this frame is against what is already there, then the frame itself
    for (let pass = 0, gain = 1; pass < 2; pass++) {
      let ga = 0, gb = 0; const inc = pass ? 1 : 7, w4 = w * 4;
      for (let y = y0; y < y1; y += inc) {
        const al = (TOP - (y + 0.5) / PPD) * D2R, ca = Math.cos(al), sa = Math.sin(al), r0 = M[2] * sa, u0 = M[5] * sa, b0 = M[8] * sa;
        for (let x = 0; x < cx.length; x += inc) {
          const e = ca * cx[x], nn = ca * cy[x], cz = -(M[6] * e + M[7] * nn + b0); if (cz <= 0.15) continue;
          const u = (M[0] * e + M[1] * nn + r0) / cz * f + w / 2 - 0.5, v = h / 2 - 0.5 - (M[3] * e + M[4] * nn + u0) / cz * f; if (u < 1 || v < 1 || u > w - 2 || v > h - 2) continue;
          const iu = u | 0, iv = v | 0, fu = u - iu, fv = v - iv, q = (iv * w + iu) * 4, a = (1 - fu) * (1 - fv), b = fu * (1 - fv), c = (1 - fu) * fv, d = fu * fv, k = y * PW + kx[x], t = q + w4;
          const cr = px[q] * a + px[q + 4] * b + px[t] * c + px[t + 4] * d, cg = px[q + 1] * a + px[q + 5] * b + px[t + 1] * c + px[t + 5] * d, cb = px[q + 2] * a + px[q + 6] * b + px[t + 2] * c + px[t + 6] * d;
          if (!pass) { if (wt[k]) { ga += (out[k * 3] + out[k * 3 + 1] + out[k * 3 + 2]) / wt[k]; gb += cr + cg + cb; } continue; }
          const ex = Math.min(u, w - u) / (w / 2), ey = Math.min(v, h - v) / (h / 2), W0 = (ex * ex) ** 3 * Math.min(1, ey * 4) + 1e-6, W1 = W0 * gain; out[k * 3] += cr * W1; out[k * 3 + 1] += cg * W1; out[k * 3 + 2] += cb * W1; wt[k] += W0;
        }
      }
      if (gb > 0) gain = clamp(ga / gb, 0.6, 1.7);
    }
  });
  const pano = canvas(PW, PH), g = pano.getContext('2d'), im = g.createImageData(PW, PH), cover = new Uint8Array(NS);
  for (let k = 0; k < PW * PH; k++) if (wt[k]) { for (let z = 0; z < 3; z++) im.data[k * 4 + z] = out[k * 3 + z] / wt[k]; im.data[k * 4 + 3] = 255; }
  const row = Math.round((TOP - 2) * PPD); for (let i = 0; i < NS; i++) cover[i] = wt[row * PW + Math.floor((i + 0.5) / NS * PW)] ? 1 : 0;
  g.putImageData(im, 0, 0); return { pano, cover, f, yaw, off };
}

// ---------- from a photo ----------
async function fromPhoto(file) {
  let img; try { img = await createImageBitmap(file); } catch { A.toast(A.t('That picture couldn’t be opened.')); return; }
  const wide = clamp(Math.round(img.width / img.height * 58), 60, 360); // phone panoramas are about 58° tall
  startEdit({ pano: canvas(PW, PH), sky: null, kind: 'photo', photo: { img, wide, level: 0 }, turn: 0, cover: null }); 
}
function layPhoto(trace) {
  const p = E.photo, g = E.pano.getContext('2d', { willReadFrequently: true }), w = p.wide * PPD, h = w * p.img.height / p.img.width, x = PW / 2 - w / 2, y = (TOP - p.level) * PPD - h / 2;
  g.clearRect(0, 0, PW, PH); g.drawImage(p.img, x, y, w, h); E.cover = new Uint8Array(NS); for (let i = 0; i < NS; i++) E.cover[i] = Math.abs((i + 0.5) / NS * PW - PW / 2) < w / 2 - 2 ? 1 : 0;
  if (trace) E.sky = findSkyline(E.pano, E.cover);
}

// ---------- finding the skyline ----------
// Column by column, the best place to split smooth sky above from everything below, kept from jumping about.
export function findSkyline(pano, cover) {
  const w = NS, h = Math.round((TOP - LOW) * 3), c = canvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(pano, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, INF = 1e9, cost = new Float32Array(w * h), from = new Int16Array(w * h);
  for (let x = 0; x < w; x++) {
    let first = -1, rough = 0; const cs = [[0], [0], [0], [0]];
    for (let y = 0; y < h; y++) { const i = (y * w + x) * 4, on = px[i + 3] > 200 ? 1 : 0; if (on && first < 0) first = y; for (let z = 0; z < 3; z++) cs[z].push(cs[z][y] + px[i + z] * on); cs[3].push(cs[3][y] + on); }
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4; if (first >= 0 && y > first + 1) { const j = i - w * 4; rough += Math.min(60, Math.abs(px[i] - px[j]) + Math.abs(px[i + 1] - px[j + 1]) + Math.abs(px[i + 2] - px[j + 2])); }
      if (first < 0 || (cover && !cover[x])) { cost[y * w + x] = Math.abs(y - (TOP - 2) * 3) * 0.4; continue; }
      const R = 7, a = Math.max(first, y - R), b = Math.min(h - 1, y + R), na = cs[3][y] - cs[3][a], nb = cs[3][b] - cs[3][y]; let d = 0, lum = 0;
      if (na > 1 && nb > 1) for (let z = 0; z < 3; z++) { const u = (cs[z][y] - cs[z][a]) / na, v = (cs[z][b] - cs[z][y]) / nb; d += Math.abs(u - v); lum += u - v; } else d = -20;
      const alt = TOP - y / 3; cost[y * w + x] = -(d + 0.5 * clamp(lum, -40, 90)) + rough * 0.10 + (alt < -4 ? (-4 - alt) * 12 : 0);
    }
  }
  const D = new Float32Array(w * h).fill(INF); for (let y = 0; y < h; y++) D[y * w] = cost[y * w];
  for (let x = 1; x < w; x++) for (let y = 0; y < h; y++) { let b = INF, k = y; for (let s = -12; s <= 12; s++) { const q = y + s; if (q < 0 || q >= h) continue; const v = D[q * w + x - 1] + Math.abs(s) * 5; if (v < b) { b = v; k = q; } } D[y * w + x] = b + cost[y * w + x]; from[y * w + x] = k; }
  let y = 0; for (let q = 1; q < h; q++) if (D[q * w + w - 1] < D[y * w + w - 1]) y = q;
  const sky = new Float32Array(NS); for (let x = w - 1; x >= 0; x--) { sky[x] = TOP - y / 3; y = from[y * w + x]; }
  return sky;
}

// ---------- the editor ----------
function startEdit(e) {
  E = { az: 180, alt: 10, mode: 'move', ...e }; screen('yEdit');
  $('yPhotoOpts').hidden = !E.photo; $('yAuto').hidden = !E.pano; $('yTurn').value = 0;
  if (E.photo) { $('yWide').value = E.photo.wide; $('yLevel').value = 0; layPhoto(true); }
  setMode(E.pano ? 'move' : 'draw');
}
function setMode(m) {
  E.mode = m; for (const b of $('yMode').children) b.setAttribute('aria-pressed', String(b.dataset.m === m)); const t = A.t;
  $('yTip').textContent = m === 'draw' ? t('Draw along your skyline. Everything under the line becomes ground.') : E.photo ? t('Drag to look around. Set how much of the circle the photo covers, then slide Turn until the directions are right.') : t('Drag to look around. If the directions are off, slide Turn until they are right.');
  draw();
}
const rowOf = alt => (TOP - alt) * PPD;
function stroke(a, b) { // the finger's path, in the part of the circle now in view, becomes the skyline
  const pt = p => [E.az + (p.x - E.w / 2) / E.k - E.turn, E.alt - (p.y - E.h / 2) / E.k], [a0, h0] = pt(a), [a1, h1] = pt(b), n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 360 * NS * 2));
  for (let i = 0; i <= n; i++) { const f = i / n; E.sky[mod(Math.round((a0 + (a1 - a0) * f) / 360 * NS), NS)] = clamp(h0 + (h1 - h0) * f, -8, TOP - 4); }
  draw();
}
function draw() {
  const c = $('yStrip'), r = c.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1); if (!r.width || !E) return;
  c.width = r.width * dpr; c.height = r.height * dpr; const g = c.getContext('2d'); g.scale(dpr, dpr); const w = E.w = r.width, h = E.h = r.height, k = E.k = Math.max(w / 100, h / 62), t = A.t;
  const X = az => w / 2 + wrap(az - E.az) * k, Y = alt => h / 2 - (alt - E.alt) * k;
  const bg = g.createLinearGradient(0, Y(60), 0, Y(0)); bg.addColorStop(0, '#060c1c'); bg.addColorStop(1, '#1b2b4d'); g.fillStyle = bg; g.fillRect(0, 0, w, h);
  if (E.pano) for (const s of [-1, 0, 1]) { const x = w / 2 + (E.turn - mod(E.az, 360) + s * 360) * k; if (x < w && x + 360 * k > 0) g.drawImage(E.pano, x, Y(TOP), 360 * k, (TOP - LOW) * k); }
  // under the line it is ground
  const n = Math.ceil(w / 3) + 1, at = i => { const az = E.az + (i * 3 - w / 2) / k - E.turn, q = mod(az, 360) / 360 * NS, j = Math.floor(q), f = q - j; return E.sky[j % NS] * (1 - f) + E.sky[(j + 1) % NS] * f; };
  g.beginPath(); g.moveTo(0, h + 5); for (let i = 0; i <= n; i++) g.lineTo(i * 3, Y(at(i))); g.lineTo(w, h + 5); g.closePath(); g.fillStyle = E.pano ? 'rgba(40,255,170,.10)' : '#0a0f12'; g.fill();
  if (E.pano) { g.beginPath(); g.moveTo(0, -5); for (let i = 0; i <= n; i++) g.lineTo(i * 3, Y(at(i))); g.lineTo(w, -5); g.closePath(); g.fillStyle = 'rgba(4,10,30,.45)'; g.fill(); }
  g.beginPath(); for (let i = 0; i <= n; i++) g.lineTo(i * 3, Y(at(i))); g.strokeStyle = '#7fd0ff'; g.lineWidth = 2.5; g.lineJoin = 'round'; g.stroke();
  // heights, directions, and the Sun, Moon and planets where they are now, to line things up
  g.font = '500 12px Jost, system-ui, sans-serif'; g.textAlign = 'left'; for (let a = 0; a <= 50; a += 10) { g.fillStyle = 'rgba(200,215,240,.75)'; g.fillText(a + '°', 6, Y(a) - 3); g.fillStyle = 'rgba(200,215,240,.14)'; g.fillRect(0, Y(a), w, 1); }
  g.textAlign = 'center'; for (const [d, z] of [['N', 0], ['NE', 45], ['E', 90], ['SE', 135], ['S', 180], ['SW', 225], ['W', 270], ['NW', 315]]) { const x = X(z); if (x < -20 || x > w + 20) continue; g.font = `600 ${d.length > 1 ? 15 : 21}px Jost, system-ui, sans-serif`; g.lineWidth = 4; g.strokeStyle = 'rgba(2,4,10,.8)'; g.strokeText(t(d), x, h - 12); g.fillStyle = '#ff8f6b'; g.fillText(t(d), x, h - 12); }
  const sky = A.skyAt(); g.font = '500 13px Jost, system-ui, sans-serif';
  for (const b of sky.bodies) { if (!['sun', 'moon', 'venus', 'jupiter'].includes(b.id)) continue; const e = mvec(sky.toEnu, b.dir), alt = Math.asin(e[2]) * R2D; if (alt < -2) continue; const x = X(Math.atan2(e[0], e[1]) * R2D), y = Y(alt); if (x < -40 || x > w + 40) continue; g.fillStyle = b.id === 'sun' ? '#ffc46b' : b.id === 'moon' ? '#f1ead8' : '#ffd27a'; g.beginPath(); g.arc(x, y, b.id === 'sun' || b.id === 'moon' ? 7 : 4, 0, 7); g.fill(); g.strokeText(t(b.name), x, y - 12); g.fillText(t(b.name), x, y - 12); }
  $('yTurn').nextElementSibling.textContent = (E.turn > 0 ? '+' : '') + E.turn + '°'; if (E.photo) { $('yWide').nextElementSibling.textContent = E.photo.wide + '°'; $('yLevel').nextElementSibling.textContent = E.photo.level + '°'; }
}

// ---------- making the ground ----------
const smoothRing = (a, s) => a.map((_, i) => { let v = 0, n = 0; for (let k = -s; k <= s; k++) { const q = 1 - Math.abs(k) / (s + 1); v += a[mod(i + k, a.length)] * q; n += q; } return v / n; });
// the colour of the sky just above the line and the way from it to the ground's colour, or null when they look alike
function edgeColours(src, x, s) {
  const mean = (lo, hi) => { const m = [0, 0, 0]; let n = 0; for (let y = Math.max(0, Math.round(rowOf(hi))); y < Math.min(PH, rowOf(lo)); y += 2) { const q = (y * PW + x) * 4; if (src[q + 3] < 200) continue; for (let z = 0; z < 3; z++) m[z] += src[q + z]; n++; } return n > 2 ? m.map(v => v / n) : null; };
  const up = mean(s + 2, s + 5), dn = mean(s - 3.5, s - 0.7); if (!up || !dn) return null; const d = dn.map((v, i) => v - up[i]), l = d.reduce((a, v) => a + v * v, 0); return l < 1200 ? null : [...up, ...d.map(v => v / l)];
}
export function makeGround(E) {
  const shift = E.turn / 360 * NS, sky = new Float32Array(NS); for (let i = 0; i < NS; i++) { const q = mod(i - shift, NS), j = Math.floor(q), f = q - j; sky[i] = E.sky[j % NS] * (1 - f) + E.sky[(j + 1) % NS] * f; }
  const GW = 4096, GH = 1024, curve = 0.7, top = clamp(Math.ceil(Math.max(...sky)) + 1, 4, 60), c = canvas(GW, GH), g = c.getContext('2d'), im = g.createImageData(GW, GH), d = im.data;
  let src = null, mean = [26, 32, 26], tone = null, blue = null; // blue: what the open sky looks like in the picture
  if (E.pano) { // typical colour of the ground in each direction, for the parts the picture does not reach
    src = E.pano.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, PW, PH).data; tone = [0, 1, 2].map(() => new Float32Array(NS)); const have = new Uint8Array(NS); let N = 0; mean = [0, 0, 0];
    for (let i = 0; i < NS; i++) { const x = Math.floor((i + 0.5) / NS * PW); let n = 0; for (let y = Math.max(0, Math.round(rowOf(Math.min(E.sky[i], 6) - 1))); y < PH; y += 6) { const q = (y * PW + x) * 4; if (src[q + 3] < 200) continue; for (let z = 0; z < 3; z++) tone[z][i] += src[q + z]; n++; } if (n) { have[i] = 1; N++; for (let z = 0; z < 3; z++) { tone[z][i] /= n; mean[z] += tone[z][i]; } } }
    { const m = [0, 0, 0]; let n = 0; for (let x = 0; x < PW; x += 16) { let y = 0; while (y < PH && src[(y * PW + x) * 4 + 3] < 200) y += 4; for (let k = 0; k < 60 && y < rowOf(20); k += 6, y += 6) { const q = (y * PW + x) * 4; for (let z = 0; z < 3; z++) m[z] += src[q + z]; n++; } } if (n > 50) blue = m.map(v => v / n); }
    if (N) mean = mean.map(v => v / N); for (let i = 0; i < NS; i++) if (!have[i]) for (let z = 0; z < 3; z++) tone[z][i] = mean[z]; tone = tone.map(a => smoothRing(a, 24));
  }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const alt = new Float32Array(GH); for (let y = 0; y < GH; y++) alt[y] = top - ((y + 0.5) / GH) ** (1 / curve) * (top + 90);
  let lum = 0, cnt = 0;
  for (let x = 0; x < GW; x++) {
    const q = (x + 0.5) / GW * NS, j = Math.floor(q) % NS, f = q % 1, s = sky[j] * (1 - f) + sky[(j + 1) % NS] * f, sx = mod((x + 0.5) / GW * PW - E.turn * PPD, PW), si = mod(Math.floor(sx / PW * NS), NS);
    const edge = src && edgeColours(src, Math.floor(sx), s);
    for (let y = 0; y < GH; y++) {
      const a = alt[y], px = (alt[Math.max(0, y - 1)] - alt[Math.min(GH - 1, y + 1)]) / 2 || 0.1; let al = clamp((s - a) / px + 0.5, 0, 1);
      // close to the line, leaves and roof edges are told from sky by their colour
      if (edge && a < s + 1.8 && a > s - 1.4) { const v = rowOf(a), p = (Math.floor(clamp(v, 0, PH - 1)) * PW + Math.floor(sx)) * 4; if (src[p + 3] > 200) { let z = 0; for (let i = 0; i < 3; i++) z += (src[p + i] - edge[i]) * edge[3 + i]; const m = clamp((z - 0.42) / 0.28, 0, 1); al = a > s ? m * clamp((s + 1.8 - a) / 0.8, 0, 1) : Math.max(m, clamp((s - a - 0.5) / 0.9, 0, 1)); } }
      if (!al) continue;
      const k = (y * GW + x) * 4, base = tone ? tone.map(q => q[si]) : mean, fall = clamp(1 - (-10 - a) / 80, 0.55, 1), grain = 0.93 + 0.14 * rnd(); let col = base.map(v => v * fall * grain);
      if (src) { const v = rowOf(edge ? a : Math.min(a, s - 0.12)); if (v < PH - 1) { const p = (Math.floor(v) * PW + Math.floor(sx)) * 4; if (src[p + 3] > 200) { const e = clamp((a - LOW - 2) / 8, 0, 1); const open_ = blue && a > 1 ? clamp(1 - (Math.abs(src[p] - blue[0]) + Math.abs(src[p + 1] - blue[1]) + Math.abs(src[p + 2] - blue[2]) - 40) / 50, 0, 1) : 0; // a line drawn across open sky: a dark shape, not a blue one
        for (let z = 0; z < 3; z++) col[z] = (src[p + z] * e + col[z] * (1 - e)) * (1 - open_) + mean[z] * 0.35 * grain * open_; } } }
      for (let z = 0; z < 3; z++) d[k + z] = clamp(col[z], 0, 255); d[k + 3] = al * 255;
      if (a > -30 && !(x & 7) && !(y & 7)) { lum += ((0.2126 * col[0] + 0.7152 * col[1] + 0.0722 * col[2]) / 255) ** 2.2; cnt++; }
    }
  }
  g.putImageData(im, 0, 0);
  const line = []; for (let i = 0; i < 1440; i++) { const q = i / 2, j = Math.floor(q); line.push(+(sky[j % NS] * (q % 1 ? 0.5 : 1) + (q % 1 ? sky[(j + 1) % NS] * 0.5 : 0)).toFixed(2)); }
  return { canvas: c, sky, meta: { top, curve, gain: E.pano ? clamp(0.12 / Math.max(lum / Math.max(1, cnt), 0.004), 0.5, 3) : 1, skyline: line } };
}
const blobOf = (c, type, q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('picture')), type, q));
async function save() {
  const b = $('ySave'), t = A.t; b.disabled = true; await new Promise(r => setTimeout(r, 30));
  try {
    const m = makeGround(E), th = canvas(240, 160), g = th.getContext('2d'); g.fillStyle = '#0b1530'; g.fillRect(0, 0, 240, 160); g.globalAlpha = 0.9; const y0 = 0, hh = (((m.meta.top + 22) / (m.meta.top + 90)) ** 0.7) * 1024; g.drawImage(m.canvas, 1700, y0, 700, hh, 0, 30, 240, 130);
    let pano = null; if (E.pano) { const q = canvas(PW, PH), z = q.getContext('2d'), dx = E.turn * PPD; for (const s of [-1, 0, 1]) z.drawImage(E.pano, dx + s * PW, 0); pano = await blobOf(q, 'image/webp', 0.86); }
    const cover = E.cover ? Array.from({ length: NS }, (_, i) => E.cover[mod(Math.round(i - E.turn / 360 * NS), NS)]) : null;
    saved = { kind: E.kind, sky: Array.from(m.sky), meta: m.meta, ground: await blobOf(m.canvas, 'image/webp', 0.9), pano, cover, thumb: th.toDataURL('image/jpeg', 0.8), made: Date.now() };
    try { await kv('readwrite', s => s.put(saved, 'mine')); } catch { A.toast(t('This device wouldn’t keep the picture, so it lasts only until you close the app.'), 6000); }
    screen(''); A.done(true);
  } catch { A.toast(t('That didn’t work. Please try again.')); } finally { b.disabled = false; }
}
