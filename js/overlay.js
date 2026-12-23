// 2D overlay: constellation lines, boundaries, grids, compass, labels and the search target.
// Drawn at device resolution, so text and lines stay sharp at every zoom.
import { mvec, mT, dot, norm, D2R, R2D, vec } from './astro.js';
import { ridge } from './horizon.js';
import { t, locale } from './i18n.js';

const COL = {
  line: 'rgba(120,160,230,0.42)', bound: 'rgba(150,140,210,0.28)', gridAz: 'rgba(110,190,160,0.28)',
  gridEq: 'rgba(110,150,230,0.26)', star: 'rgba(228,232,242,0.86)', desig: 'rgba(200,210,230,0.6)',
  planet: '#ffd27a', moon: '#f1ead8', sun: '#ffc46b', cons: 'rgba(140,172,232,0.78)',
  galaxies: '#d8b6ff', nebulae: '#ff9db0', clusters: '#9fe3c2', compass: '#ff8f6b', compass2: 'rgba(255,190,160,0.75)',
  horizon: 'rgba(255,170,130,0.45)', target: '#7fe0ff', sat: '#9fe0ff', station: '#ffe6a8', launch: '#ffb36b',
};

// angle above the landscape silhouette (radians); negative = hidden by the ground
export function aboveGround(e) {
  return Math.asin(Math.max(-1, Math.min(1, e[2]))) - ridge(Math.atan2(e[0], e[1]));
}

export function makeProjector(C) {
  const { k, w, h } = C;
  const cz = v => C.jToCam[6] * v[0] + C.jToCam[7] * v[1] + C.jToCam[8] * v[2];
  const P = {
    j(v) { // J2000 vector -> screen point (css px), or null when far behind
      const c = mvec(C.jToCam, v);
      if (c[2] > 0.92) return null;
      const d = 1 - c[2];
      const e = mvec(C.jToEnu, v);
      return [w / 2 + 2 * c[0] / d * k, h / 2 - 2 * c[1] / d * k, c[2], aboveGround(e)];
    },
    e(v) { // ENU vector -> screen
      const c = mvec(C.R, v);
      if (c[2] > 0.92) return null;
      const d = 1 - c[2];
      return [w / 2 + 2 * c[0] / d * k, h / 2 - 2 * c[1] / d * k, c[2], aboveGround(v)];
    },
    cz,
    on(p, m = 0) { return p && p[0] > -m && p[0] < w + m && p[1] > -m && p[1] < h + m; },
  };
  return P;
}

function slerpPts(a, b, step) {
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  const n = Math.max(1, Math.ceil(ang / step));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (ang < 1e-9) { out.push(a); continue; }
    const s = Math.sin(ang), f0 = Math.sin((1 - t) * ang) / s, f1 = Math.sin(t * ang) / s;
    out.push([a[0] * f0 + b[0] * f1, a[1] * f0 + b[1] * f1, a[2] * f0 + b[2] * f1]);
  }
  return out;
}

// stroke a polyline of screen points (null = break); clips at the horizon when asked
function strokeProjected(ctx, pts, C, clip, gap = 0) {
  const { w, h } = C;
  const runs = [];
  let cur = [], prev = null;
  const flush = () => { if (cur.length > 1) runs.push(cur); cur = []; };
  for (const p of pts) {
    if (!p) { flush(); prev = null; continue; }
    if (clip) {
      const pin = p[3] >= 0;
      if (prev && pin !== (prev[3] >= 0)) {
        const t = prev[3] / (prev[3] - p[3]);
        const x = [prev[0] + (p[0] - prev[0]) * t, prev[1] + (p[1] - prev[1]) * t, p[2], 0];
        if (pin) cur = [x]; else { cur.push(x); flush(); }
      }
      prev = p;
      if (pin) cur.push(p);
      continue;
    }
    cur.push(p); prev = p;
  }
  flush();
  for (let run of runs) {
    if (gap) run = trim(run, gap);
    if (!run) continue;
    let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    for (const p of run) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]); }
    if (maxx < 0 || minx > w || maxy < 0 || miny > h) continue;
    ctx.moveTo(run[0][0], run[0][1]);
    for (let i = 1; i < run.length; i++) ctx.lineTo(run[i][0], run[i][1]);
  }
}
function trim(run, gap) {
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  let total = 0;
  for (let i = 1; i < run.length; i++) total += len(run[i - 1], run[i]);
  if (total < gap * 2.6) return null;
  const cut = (r) => {
    let g = gap;
    while (r.length > 1) {
      const l = len(r[0], r[1]);
      if (l > g) { const t = g / l; r[0] = [r[0][0] + (r[1][0] - r[0][0]) * t, r[0][1] + (r[1][1] - r[0][1]) * t, r[0][2], r[0][3]]; return r; }
      g -= l; r.shift();
    }
    return r;
  };
  run = cut(run.slice());
  run.reverse(); run = cut(run); run.reverse();
  return run;
}

class Labeler {
  constructor(ctx, w, h, scale) { this.ctx = ctx; this.rects = []; this.w = w; this.h = h; this.s = scale; this.cache = new Map(); }
  width(text, font) {
    const key = font + '|' + text;
    let v = this.cache.get(key);
    if (v === undefined) { this.ctx.font = font; v = this.ctx.measureText(text).width; this.cache.set(key, v); }
    return v;
  }
  block(x, y, r) { this.rects.push([x - r, y - r, x + r, y + r]); }
  place(text, x, y, o) {
    const size = o.size * this.s, font = `${o.weight || 500} ${size}px Jost, system-ui, sans-serif`;
    const tw = this.width(text, font);
    const tries = o.center ? [[-tw / 2, -size / 2], ...(o.shift || []).map(d => [-tw / 2, d - size / 2])] : [[o.dx, -size * 0.5 + (o.dy || 0)], [-tw - o.dx, -size * 0.5], [-tw / 2, -size - o.dx * 0.6], [-tw / 2, o.dx * 0.6]];
    for (const [ox, oy] of tries) {
      const x0 = x + ox - 2, y0 = y + oy - 2, x1 = x + ox + tw + 2, y1 = y + oy + size + 2;
      if (x1 < 0 || y1 < 0 || x0 > this.w || y0 > this.h) return false;
      let hit = false;
      for (const r of this.rects) if (x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1]) { hit = true; break; }
      if (hit) continue;
      this.rects.push([x0, y0, x1, y1]);
      const c = this.ctx;
      c.font = font; c.textBaseline = 'top';
      c.lineWidth = 3; c.strokeStyle = 'rgba(2,4,10,0.75)'; c.lineJoin = 'round';
      c.strokeText(text, x + ox, y + oy);
      c.fillStyle = o.color; c.fillText(text, x + ox, y + oy);
      return true;
    }
    return false;
  }
}

export function drawOverlay(C) {
  const { ctx, w, h, dpr, S, D, sky } = C;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const P = makeProjector(C);
  C.P = P;
  const fov = C.fovDeg, clip = C.solid;
  const L = new Labeler(ctx, w, h, S.labelSize);
  ctx.lineCap = 'round';

  // grids: only the lines inside the view are worked out, so they cost the same at any zoom
  if (S.gridAltAz || S.gridEq) {
    const step = gridStep(fov), R = 2 * Math.atan(Math.hypot(w, h) / 2 / (2 * C.k)) * R2D; // view radius to the corners (deg)
    if (S.gridAltAz) {
      const v = [-C.R[6], -C.R[7], -C.R[8]]; // view direction (east, north, up)
      ctx.beginPath(); ctx.strokeStyle = COL.gridAz; ctx.lineWidth = 0.8;
      drawGrid(ctx, C, { lat: Math.asin(Math.max(-1, Math.min(1, v[2]))) * R2D, lon: Math.atan2(v[0], v[1]) * R2D, R, step,
        lonStep: step * (fov > 60 ? 1.5 : 1), parMin: clip ? 0 : -90, merMin: clip ? 0 : -90, merMax: 90 - step * 0.5,
        pt: (a, z) => P.e(enu(a, z)), clip: false });
      ctx.stroke();
    }
    if (S.gridEq) {
      const Pi = mT(sky.P), toJ = (ra, de) => mvec(Pi, vec(ra, de));
      const v = mvec(sky.P, [-C.jToCam[6], -C.jToCam[7], -C.jToCam[8]]); // view direction in today's RA/Dec
      const g = { lat: Math.asin(Math.max(-1, Math.min(1, v[2]))) * R2D, lon: Math.atan2(v[1], v[0]) * R2D, R, step,
        lonStep: step, parMin: -90, merMin: -90 + step, merMax: 90 - step, pt: (de, ra) => P.j(toJ(ra, de)), clip };
      ctx.beginPath(); ctx.strokeStyle = COL.gridEq; ctx.lineWidth = 0.8;
      drawGrid(ctx, C, g);
      ctx.stroke();
      // celestial equator a little brighter
      if (Math.abs(g.lat) <= R) {
        ctx.beginPath(); ctx.strokeStyle = 'rgba(130,170,250,0.45)';
        drawGrid(ctx, C, { ...g, only: 0 });
        ctx.stroke();
      }
    }
  }

  // constellation boundaries
  if (S.bounds && D.bounds && D.skyId === 'greek') { // the official borders belong to the sky of all 88 constellations
    ctx.beginPath(); ctx.strokeStyle = COL.bound; ctx.lineWidth = 0.8; ctx.setLineDash([3, 4]);
    for (const line of D.bounds) {
      const pts = [];
      for (let i = 0; i < line.length - 1; i++) {
        const sub = slerpPts(line[i], line[i + 1], 2 * D2R);
        for (let j = i ? 1 : 0; j < sub.length; j++) pts.push(P.j(sub[j]));
      }
      strokeProjected(ctx, pts, C, clip);
    }
    ctx.stroke(); ctx.setLineDash([]);
  }

  // constellation lines
  if (S.lines && D.cons) {
    ctx.beginPath(); ctx.strokeStyle = COL.line; ctx.lineWidth = fov < 20 ? 1.2 : 1;
    const gap = Math.max(3.5, Math.min(9, 600 / fov * 0.06 + 3));
    for (const c of D.cons) for (const seg of c.segs) for (let i = 0; i < seg.length - 1; i++) {
      const pts = slerpPts(seg[i], seg[i + 1], 1.5 * D2R).map(v => P.j(v));
      strokeProjected(ctx, pts, C, clip, gap);
    }
    ctx.stroke();
  }

  // horizon line and compass
  if (S.compass) {
    if (!clip) {
      ctx.beginPath(); ctx.strokeStyle = COL.horizon; ctx.lineWidth = 1;
      const pts = []; for (let z = 0; z <= 360; z += 1) pts.push(P.e(enu(0, z)));
      strokeProjected(ctx, pts, C, false); ctx.stroke();
    }
    const dirs = [['N', 0], ['NE', 45], ['E', 90], ['SE', 135], ['S', 180], ['SW', 225], ['W', 270], ['NW', 315]];
    for (const [d, z] of dirs) {
      const p = P.e(enu(1.2 + (clip ? ridge(z * D2R) * R2D : 0), z));
      if (!P.on(p, 0)) continue;
      const big = d.length === 1;
      L.place(t(d), p[0], p[1] - 10, { size: big ? 18 : 13, weight: big ? 600 : 500, color: big ? COL.compass : COL.compass2, center: true });
    }
    const zen = P.e([0, 0, 1]);
    if (P.on(zen)) L.place(t('Zenith'), zen[0], zen[1], { size: 11, color: 'rgba(255,200,170,0.6)', center: true });
  }

  // label reservations: bright bodies first
  const labelBodies = [];
  for (const b of sky.bodies) {
    if (!S.planets) break;
    const p = P.j(b.dir);
    if (!P.on(p, 30) || (clip && p[3] < -b.radius)) continue;
    const rpx = Math.max(b.radius * C.k * 2 / (1 - p[2]), 2);
    L.block(p[0], p[1], Math.min(rpx, 60) + 2);
    labelBodies.push([b, p, rpx]);
  }
  if (S.nPlanets) for (const [b, p, rpx] of labelBodies) {
    if (b.id === 'sun' && !S.showSun) continue;
    const col = b.id === 'moon' ? COL.moon : b.id === 'sun' ? COL.sun : COL.planet;
    L.place(t(b.name), p[0], p[1], { size: 14, weight: 600, color: col, dx: Math.min(rpx, 400) + 6 });
  }

  // satellites, their predicted paths and rocket launches
  if (C.satTrack && !(C.iss && C.iss.px > 40)) drawTrack(C, P, L, clip, C.satTrack, COL.sat);
  for (const tr of [].concat(C.launchTrack || [])) drawTrack(C, P, L, clip, tr, COL.launch);
  if (C.sats && C.sats.length) drawSats(C, P, L, clip);

  // stars
  const starMag = 2.5 + 2.7 * Math.log10(60 / fov);
  if (S.nStars && D.stars) {
    const st = D.stars;
    for (const i of st.named) {
      const m = st.mag[i];
      if (m > starMag + 0.4) continue;
      const v = [st.pos[i * 3], st.pos[i * 3 + 1], st.pos[i * 3 + 2]];
      const p = P.j(v);
      if (!P.on(p, 10) || (clip && p[3] < 0)) continue;
      const meta = st.meta.get(i);
      L.place(meta.name, p[0], p[1], { size: 12.5, color: COL.star, dx: 5 + Math.max(0, 2.2 - m) * 1.3 });
    }
    if (fov < 30) for (const i of st.desig) {
      const m = st.mag[i];
      if (m > starMag - 0.3) continue;
      const v = [st.pos[i * 3], st.pos[i * 3 + 1], st.pos[i * 3 + 2]];
      const p = P.j(v);
      if (!P.on(p, 10) || (clip && p[3] < 0)) continue;
      L.place(st.meta.get(i).desig, p[0], p[1], { size: 11, color: COL.desig, dx: 5 });
    }
  }

  // deep-sky labels (nebulae and star clusters only once zoomed in to a medium view, so the wide sky stays uncluttered)
  if (D.dso) {
    const dsoMag = 5.8 + 3.2 * Math.log10(60 / fov);
    for (const o of D.dso) {
      if (!S['n' + o.group[0].toUpperCase() + o.group.slice(1)]) continue;
      if (o.group !== 'galaxies' && fov > NEB_CLUSTER_NAMES_FOV) continue; // nebula and cluster names from medium zoom on
      const m = o.mag == null ? 9 : o.mag;
      if (m > dsoMag && !(o.name && m < dsoMag + 1)) continue;
      if (!o.name && !/^M\d/.test(o.id) && fov > 25) continue;
      if (S.dso && o.photo && o.photo.wide * C.k > Math.min(w, h) * 0.8) continue; // nor a name across a photo that fills the view
      const p = P.j(o.v);
      if (!P.on(p, 10) || (clip && p[3] < 0)) continue;
      const rpx = o.ar * C.k;
      L.place(o.label, p[0], p[1], { size: 11.5, color: COL[o.group], dx: Math.max(5, Math.min(rpx * 0.7, 80)) });
    }
  }

  // constellation names
  if (S.nCons && D.cons) {
    for (const c of D.cons) {
      if (fov > (c.maxFov || (c.rank === 3 ? 75 : c.rank === 2 ? 110 : 360))) continue;
      const p = P.j(c.v);
      if (!P.on(p, 0) || (clip && p[3] < 0)) continue;
      L.place(c.name, p[0], p[1], { size: fov < 40 ? 15 : 13, weight: 500, color: COL.cons, center: true, shift: c.m ? [18, -18, 36, -36] : null }); // the 28 mansions step aside for star names
    }
  }

  // search target
  if (C.target) drawTarget(C, P);

  // reticle
  if (C.reticle) {
    ctx.strokeStyle = 'rgba(200,225,255,0.45)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 16, 0, Math.PI * 2);
    for (const [a, b] of [[-26, -20], [20, 26]]) { ctx.moveTo(w / 2 + a, h / 2); ctx.lineTo(w / 2 + b, h / 2); ctx.moveTo(w / 2, h / 2 + a); ctx.lineTo(w / 2, h / 2 + b); }
    ctx.stroke();
  }
}

function drawSats(C, P, L, clip) {
  const { ctx, S } = C;
  for (const o of C.sats) {
    const p = P.e(o.enu);
    if (!P.on(p, 20) || (clip && p[3] < 0)) continue;
    const station = o.s.kind === 'station', close = C.iss && o.s.norad === 25544 ? C.iss.alpha : 0; // the real shape takes over from the dot
    ctx.globalAlpha = 1 - close;
    if (close >= 1) { /* drawn in 3D */ } else if (o.lit) {
      const r = Math.max(1.3, Math.min(4.4, 2.8 - 0.5 * o.mag)), R = r * 2.6;
      const col = station ? '255,238,205' : '220,236,255';
      const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], R);
      g.addColorStop(0, `rgba(${col},1)`); g.addColorStop(0.32, `rgba(${col},0.9)`); g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p[0], p[1], R, 0, 2 * Math.PI); ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(165,180,205,0.65)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p[0], p[1], 3, 0, 2 * Math.PI); ctx.stroke();
    }
    const named = station || o.target || o.s.train;
    if (named && close < 1) { // a small diamond marks a satellite apart from the stars
      ctx.strokeStyle = station ? 'rgba(255,230,168,0.75)' : 'rgba(159,224,255,0.7)'; ctx.lineWidth = 1;
      const d = 8; ctx.beginPath(); ctx.moveTo(p[0], p[1] - d); ctx.lineTo(p[0] + d, p[1]); ctx.lineTo(p[0], p[1] + d); ctx.lineTo(p[0] - d, p[1]); ctx.closePath(); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (S.nSats && (named || C.fovDeg < 35 || o.mag < 2)) {
      const name = o.s.train ? o.s.train.name : station ? o.s.short : o.s.label;
      L.place(o.lit ? name : name + ' · ' + t('in shadow'), p[0], p[1], { size: 12.5, weight: 600, color: station ? COL.station : COL.sat, dx: close ? Math.max(11, C.iss.px * 0.3) : 11 });
    }
  }
}

// A predicted path across the sky with a dot each minute and the time every few minutes.
function drawTrack(C, P, L, clip, tr, color) {
  const { ctx } = C, pts = tr.pts;
  if (!pts || pts.length < 2) return;
  const scr = pts.map(q => (q.alt < -1 ? null : P.e(q.enu)));
  for (const lit of [true, false]) {
    ctx.beginPath(); ctx.strokeStyle = color; ctx.globalAlpha = lit ? 0.75 : 0.35; ctx.lineWidth = lit ? 1.6 : 1.2;
    ctx.setLineDash(lit ? [] : [4, 5]);
    let pen = false;
    for (let i = 0; i < pts.length; i++) {
      const p = scr[i], ok = p && (tr.allLit || pts[i].lit !== false) === lit && (!clip || p[3] > -0.01) && p[2] < 0.5;
      if (!ok) { pen = false; continue; }
      if (!pen) { ctx.moveTo(p[0], p[1]); pen = true; } else ctx.lineTo(p[0], p[1]);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]); ctx.globalAlpha = 1;
  const every = C.fovDeg > 60 ? 2 : 1;
  ctx.fillStyle = color;
  const t0 = tr.fmt ? pts[0].t : 0; // launches: minutes after lift-off
  let named = !tr.name;
  for (let i = 0; i < pts.length; i++) {
    const q = pts[i], p = scr[i];
    if (!p || (clip && p[3] < 0) || !P.on(p, 0)) continue;
    if (!named && q.alt > 0.5) { L.place(tr.name, p[0], p[1], { size: 12, color, dx: 8, dy: -12, weight: 600 }); named = true; }
    if (q.t <= tr.now) continue;
    const m = Math.round((q.t - t0) / 60e3);
    if (Math.abs(q.t - t0 - m * 60e3) > 1000 || (tr.fmt && m === 0)) continue;
    ctx.beginPath(); ctx.arc(p[0], p[1], 2.2, 0, 2 * Math.PI); ctx.fill();
    if (m % every === 0) L.place(tr.fmt ? tr.fmt(q) : new Date(q.t).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), p[0], p[1], { size: 11, color, dx: 6 });
  }
  // where the rocket is right now
  if (tr.fmt && tr.now > pts[0].t && tr.now < pts[pts.length - 1].t) {
    const i = pts.findIndex(q => q.t > tr.now), a = pts[i - 1], b = pts[i], f = (tr.now - a.t) / (b.t - a.t);
    const e = norm([a.enu[0] + (b.enu[0] - a.enu[0]) * f, a.enu[1] + (b.enu[1] - a.enu[1]) * f, a.enu[2] + (b.enu[2] - a.enu[2]) * f]);
    const p = P.e(e);
    if (p && P.on(p, 0) && (!clip || p[3] > -0.01)) {
      const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], 9);
      g.addColorStop(0, '#fff'); g.addColorStop(0.35, color); g.addColorStop(1, 'rgba(255,179,107,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, 2 * Math.PI); ctx.fill();
    }
  }
}

function drawTarget(C, P) {
  const { ctx, w, h } = C, t = C.target;
  if (t.lines && drawFigure(C, P, t)) return;
  if (C.iss && t.sat && t.sat.norad === 25544 && C.iss.px > 40) return; // no ring across the close-up
  const v = t.dir();
  const p = P.j(v);
  const m = 40;
  const see = t.photo ? 1 - (t.photo.wide * C.k / Math.min(w, h) - 0.35) / 0.25 : 1; // the ring bows out once the photo itself is big
  if (see <= 0 && p && p[2] < 0.3 && Math.hypot(p[0] - w / 2, p[1] - h / 2) < Math.hypot(w, h) / 2) return;
  ctx.lineWidth = 1.5; ctx.strokeStyle = COL.target; ctx.fillStyle = COL.target;
  if (p && p[0] > m && p[0] < w - m && p[1] > m + 30 && p[1] < h - m - 30 && p[2] < 0.3) {
    const r = Math.max(14, Math.min(t.rpx ? t.rpx(C) + 8 : 14, 200));
    ctx.globalAlpha = Math.max(0, Math.min(1, see)); ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
    return;
  }
  // off screen: arrow at the edge pointing the shortest way round
  const c = mvec(C.jToCam, v);
  let ang = Math.atan2(-c[1], c[0]);
  if (Math.hypot(c[0], c[1]) < 1e-6) ang = Math.PI / 2;
  const cx = w / 2, cy = h / 2, rx = w / 2 - 46, ry = h / 2 - 90;
  const s = Math.min(Math.abs(rx / Math.cos(ang) || 1e9), Math.abs(ry / Math.sin(ang) || 1e9));
  const x = cx + Math.cos(ang) * s, y = cy + Math.sin(ang) * s;
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-8, -11); ctx.lineTo(-3, 0); ctx.lineTo(-8, 11); ctx.closePath(); ctx.fill();
  ctx.restore();
  const sep = Math.acos(Math.max(-1, Math.min(1, -c[2]))) * R2D;
  ctx.font = '600 13px Jost, system-ui, sans-serif'; ctx.textBaseline = 'middle';
  const txt = `${t.name} ${Math.round(sep)}°`, tw = ctx.measureText(txt).width;
  const tx = Math.max(8, Math.min(w - tw - 8, x - Math.cos(ang) * 34 - tw / 2)), ty = y - Math.sin(ang) * 30;
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(2,4,10,0.8)'; ctx.strokeText(txt, tx, ty);
  ctx.fillText(txt, tx, ty);
}

// A highlighted constellation or asterism: its stick figure in the highlight colour with a soft glow, and a ring on
// each of its stars. Parts below the ground are left out, unless all of it is down there. Returns false when none
// of it is on screen, so the arrow at the edge shows the way instead.
function drawFigure(C, P, t) {
  const { ctx, S } = C, ground = C.solid;
  const runs = [], stars = new Map();
  let above = false, any = false;
  for (const seg of t.lines) {
    for (const v of seg) stars.set(v.join(), v);
    for (let i = 0; i < seg.length - 1; i++) {
      const pts = slerpPts(seg[i], seg[i + 1], 1 * D2R).map(v => P.j(v));
      for (const p of pts) if (P.on(p, 0)) { any = true; if (p[3] >= 0) above = true; }
      runs.push(pts);
    }
  }
  if (!any) return false;
  const clip = ground && above, gap = 7;
  ctx.save();
  if (ground && !above) ctx.globalAlpha = 0.55;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [width, style] of [[7, 'rgba(127,224,255,0.22)'], [2.2, COL.target]]) {
    ctx.beginPath(); ctx.strokeStyle = style; ctx.lineWidth = width;
    for (const pts of runs) strokeProjected(ctx, pts, C, clip, gap);
    ctx.stroke();
  }
  ctx.beginPath(); ctx.lineWidth = 1.4; ctx.strokeStyle = COL.target;
  let low = null;
  for (const v of stars.values()) {
    const p = P.j(v);
    if (!P.on(p, 10) || (clip && p[3] < 0)) continue;
    ctx.moveTo(p[0] + 5, p[1]); ctx.arc(p[0], p[1], 5, 0, Math.PI * 2);
    if (!low || p[1] > low[1]) low = p;
  }
  ctx.stroke();
  // an asterism has no name on the sky of its own: write it under the figure
  if (t.label && low) {
    const c = P.j(t.dir()), x = c && P.on(c, 0) ? c[0] : low[0];
    ctx.font = '600 14px Jost, system-ui, sans-serif'; ctx.textBaseline = 'top'; ctx.textAlign = 'center';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(2,4,10,0.8)'; ctx.fillStyle = COL.target;
    ctx.strokeText(t.name, x, low[1] + 12); ctx.fillText(t.name, x, low[1] + 12);
  }
  ctx.restore();
  return true;
}

// Grid spacing for a view `fov` degrees across its short side: 3 to 7 lines across a wide view, and a
// little sparser (2.5 to 6) once zoomed in, down to one arcminute.
const STEPS = [30, 15, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05, 2 / 60, 1 / 60];
const NEB_CLUSTER_NAMES_FOV = 40; // degrees of view
function gridStep(fov) {
  const want = fov > 20 ? 3.5 : 2.5;
  for (const s of STEPS) if (fov / s >= want) return s;
  return STEPS[STEPS.length - 1];
}
const LON_STEPS = [1 / 60, 2 / 60, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 45, 90];
// One coordinate grid (alt-az or RA/Dec) drawn only where the view is. g: view centre (lat, lon) and radius R in
// degrees, line spacing, where lines stop near the poles, and pt(lat, lon) -> screen point. g.only: just that parallel.
function drawGrid(ctx, C, g) {
  const { lat, lon, R, step, pt } = g;
  const sample = Math.min(2, Math.max(R / 40, 1e-4)); // degrees between points along a line
  const lo = Math.max(-90, lat - R), hi = Math.min(90, lat + R);
  const pole = Math.abs(lat) + R >= 89.9;
  const cl = Math.max(Math.cos(lat * D2R), 1e-3);
  // meridians spread out towards the poles, so they don't bunch up into a solid fan
  const lonStep = pole ? Math.max(g.lonStep, 15) : LON_STEPS.find(s => s >= g.lonStep / cl - 1e-9) || 90;
  const half = pole ? 180 : Math.min(180, Math.asin(Math.min(1, Math.sin(R * D2R) / cl)) * R2D + lonStep);
  const l0 = pole ? 0 : lon - half, span = 2 * half;
  const line = (n, f) => { const pts = []; for (let i = 0; i <= n; i++) pts.push(f(i / n)); strokeProjected(ctx, pts, C, g.clip); };
  const parallel = a => line(Math.min(720, Math.max(8, Math.ceil(span * Math.cos(a * D2R) / sample))), u => pt(a, l0 + span * u));
  if (g.only !== undefined) { parallel(g.only); return; }
  for (let i = Math.ceil(Math.max(lo, g.parMin) / step - 1e-9); i * step <= hi + 1e-9; i++) {
    const a = i * step;
    if (a <= -90 || a >= 90 || a < g.parMin) continue;
    parallel(a);
  }
  const m0 = Math.max(lo, g.merMin), m1 = Math.min(hi, g.merMax);
  if (m1 <= m0) return;
  const n = Math.min(720, Math.max(8, Math.ceil((m1 - m0) / sample)));
  const i1 = pole ? Math.round(360 / lonStep) - 1 : Math.floor((l0 + span) / lonStep + 1e-9);
  for (let i = pole ? 0 : Math.ceil(l0 / lonStep - 1e-9); i <= i1; i++) line(n, u => pt(m0 + (m1 - m0) * u, i * lonStep));
}
function enu(altDeg, azDeg) {
  const a = altDeg * D2R, z = azDeg * D2R;
  return [Math.cos(a) * Math.sin(z), Math.cos(a) * Math.cos(z), Math.sin(a)];
}
export { enu };
