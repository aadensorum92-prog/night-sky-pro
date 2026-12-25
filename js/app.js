// Night Sky — app shell: state, input, sensors, UI, render loop.
import { computeSky, mmul, mvec, mT, dot, cross, norm, vec, toRaDec, altAz, D2R, R2D, EQ2GAL, moonPhaseName } from './astro.js';
import { Renderer } from './render.js';
import { ART_STYLES } from './art.js';
import { sat, loadSatellites, observer, sunAltAt } from './satellites.js';
import { LCH, launchTrack, launchVisibility, timeKnown } from './launches.js';
import { initTonight, openTonight, renderTonight, refreshAutoAlerts, getLaunches, tonightState } from './tonight.js';
import { initAlerts } from './alerts.js';
import { updateWidgets } from './widgets.js';
import { satFrame, satTrack, satByTap, satInfoRows, satSubtitle, satSearchEntries, satEnu, satLook } from './satlayer.js';
import { drawOverlay, aboveGround } from './overlay.js';
import { LANDSCAPES } from './landscape.js';
import { skyLight } from './skylight.js';
import { WORLDS, worldSky } from './worlds.js';
import { createMenu } from './menu.js';
import { initYard, yardPicture, yardInfo, openYard, editYard, deleteYard, yardOpen, yardFrame } from './backyard.js';
import { ISS_NORAD, ISS_SPAN, issPose } from './iss.js';
import { ASTERISMS } from './asterisms.js';
import { fetchText, loadImage, parseStars, newCatalog, prepConstellations, prepChinese, nameChinese, prepBounds, prepDso } from './data.js';
import { declination } from './wmm.js';
import { guessLocation } from './tz.js';
import { t, LANG_NAMES, loadLang, getLang, translatePage, guessLang, locale } from './i18n.js';

const $ = id => document.getElementById(id);
// Settings are kept under 'nightskypro.', apart from the first Night Sky app's 'nightsky.' ones, because both can be
// installed from the same site. The preview page saved under the old name, so its settings are carried over once.
try {
  if (window.self !== window.top && !localStorage.getItem('nightskypro.settings')) for (const k of Object.keys(localStorage))
    if (k.startsWith('nightsky.')) localStorage.setItem('nightskypro.' + k.slice(9), localStorage.getItem(k));
} catch { /* storage blocked */ }
const store = {
  get(k, d) { try { const v = localStorage.getItem('nightskypro.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('nightskypro.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

const STAR_SIZE_1X = 0.6; // the renderer's size for a star size setting of 1x
const DEFAULTS = {
  nPlanets: true, nStars: true, nCons: true, nGalaxies: true, nNebulae: true, nClusters: true,
  planets: true, lines: true, bounds: false, milkyway: true, dso: true, ground: 'black', groundOpacity: 1, compass: true,
  gridAltAz: false, gridEq: false, faint: true, camera: false, red: false, showSun: true,
  bright: 2, starSize: 1, mw: 1.2, labelSize: 0.8, compassOffset: 0, camFov: 80,
  sky: '', artColor: 0, artOpacity: 0.3, sats: true, nSats: true, launches: true,
  dark: 1, natural: false, // how dark the sky is (0 city, 1 desert), and whether the Sun and Moon light it
  v: 8,
};
// Saved settings from before version 2 get the new starting values for star brightness and size, the Milky Way,
// label size and the artwork (the atmosphere option was removed); version 3 changed the Milky Way's again,
// and version 4 the artwork opacity's. Version 5 joined the artwork switch, the zodiac switch and the sky tradition into one choice, and version 6 made the ground a choice of landscapes.
// Version 7 renumbered the star size: 1x is what used to be called 0.6x, so a saved size is converted and looks the same.
// Version 8 brought NASA's Milky Way map, whose brightness is counted afresh.
const saved = store.get('settings', {});
if (!(saved.v >= 2)) for (const k of ['bright', 'starSize', 'mw', 'labelSize', 'art', 'artOpacity']) delete saved[k];
if (!(saved.v >= 3)) delete saved.mw;
if (!(saved.v >= 4)) delete saved.artOpacity;
if (!(saved.v >= 5)) saved.sky = saved.artStyle === 'chinese' ? 'chinese' : saved.art ? (saved.artZodiac ? 'zodiac' : 'greek') : '';
if (!(saved.v >= 6) && 'ground' in saved) saved.ground = saved.ground ? 'black' : '';
if (!(saved.v >= 7) && saved.starSize) saved.starSize = Math.max(0.5, Math.round(saved.starSize / STAR_SIZE_1X * 20) / 20);
if (!(saved.v >= 8)) delete saved.mw;
if (saved.starSize > 2) saved.starSize = 2; // the slider's end
for (const k of ['art', 'artStyle', 'artZodiac', 'extinction', 'v']) delete saved[k];
const S = Object.assign({}, DEFAULTS, saved);
if (S.ground === 'moon' || S.ground === 'mars') S.ground = ''; // and the app always opens on Earth
S.camera = false; // the camera always starts off; it needs a fresh permission
const saveSettings = () => store.set('settings', S);

const st = {
  mode: 'drag', az: 180 * D2R, alt: 35 * D2R, fov: 75 * D2R,
  vel: [0, 0], anim: null, dirty: true, lastDraw: 0,
  loc: store.get('loc', null), timeOffset: 0, uiVisible: true, target: null, infoObj: null,
  follow: { raw: null, smooth: null, events: 0, absolute: false, iosDelta: null, lastEvent: 0, warned: false },
  w: 0, h: 0, dpr: 1, sky: null, view: null, launch: null, launchSeen: new Set(),
};
if (!st.loc) st.loc = { ...guessLocation(), src: 'tz' };

// cons is the sky in use, named by skyId: greek (the 88 official constellations), zodiac (12 of them) or chinese
const D = { stars: newCatalog(), cons: null, western: null, chinese: null, skyId: 'greek', bounds: null, dso: null };
let R; // renderer
const inFrame = (() => { try { return window.self !== window.top; } catch { return true; } })();
// false only when the page's permissions policy says the feature is blocked (e.g. in a sandboxed preview)
const policyAllows = f => { try { const p = document.permissionsPolicy || document.featurePolicy; return !p || p.allowsFeature(f); } catch { return true; } };

// ---------------- helpers ----------------
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const fmtDeg = (d, p = 0) => d.toFixed(p) + '°';
const CARD = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const cardinal = az => CARD[Math.round(az / 22.5) % 16];
function fmtRa(ra) { const h = ra / 15, H = Math.floor(h), m = (h - H) * 60, M = Math.floor(m), s = Math.round((m - M) * 60); return `${H}h ${String(M).padStart(2, '0')}m ${String(s % 60).padStart(2, '0')}s`; }
function fmtDec(d) { const s = d < 0 ? '−' : '+', a = Math.abs(d), D0 = Math.floor(a), m = Math.round((a - D0) * 60); return `${s}${D0}° ${String(m % 60).padStart(2, '0')}′`; }
const fmtTime = d => d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const fmtDay = d => {
  const n = new Date(), day = x => Math.floor((x.getTime() - x.getTimezoneOffset() * 60e3) / 86400e3), k = day(d) - day(n);
  return k === 0 ? t('Today') : k === 1 ? t('Tomorrow') : d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric' });
};
const now = () => new Date(Date.now() + st.timeOffset);
let toastT;
function toast(msg, ms = 4200, action = null) {
  const el = $('toast'); el.textContent = msg; el.classList.add('on');
  el.classList.toggle('act', !!action);
  el.onclick = action ? () => { el.classList.remove('on', 'act'); action(); } : null;
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on', 'act'), ms);
}
const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
const mark = () => { st.dirty = true; };

// ---------------- where you stand ----------------
const world = () => LANDSCAPES.find(l => l.id === S.ground)?.world || '';
const skyAt = date => { const w = world(); return w ? worldSky(date, w) : computeSky(date, st.loc.lat, st.loc.lon); };

// ---------------- view ----------------
function dragMatrix(az, alt) {
  const f = [Math.sin(az) * Math.cos(alt), Math.cos(az) * Math.cos(alt), Math.sin(alt)];
  const r = [Math.cos(az), -Math.sin(az), 0];
  const u = cross(r, f);
  return [...r, ...u, -f[0], -f[1], -f[2]]; // rows: right, up, back (ENU -> camera)
}
function viewAzAlt(Rv) { // forward direction of a view matrix
  const f = [-Rv[6], -Rv[7], -Rv[8]];
  return [Math.atan2(f[0], f[1]), Math.asin(clamp(f[2], -1, 1))];
}
const kScale = () => (Math.min(st.w, st.h) / 2) / (2 * Math.tan(st.fov / 4));

// ---------------- device orientation ----------------
function rotFromEuler(a, b, g) { // W3C: device -> earth (ENU)
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  return [
    ca * cg - sa * sb * sg, -cb * sa, ca * sg + cg * sa * sb,
    cg * sa + ca * sb * sg, ca * cb, sa * sg - ca * cg * sb,
    -cb * sg, sb, cb * cg];
}
function onOrient(e, absEvent) {
  if (e.alpha == null && e.beta == null) return;
  const f = st.follow;
  const absolute = absEvent || e.absolute === true;
  if (f.absolute && !absolute) return; // prefer the absolute stream once we have it
  f.absolute = absolute;
  let alpha = e.alpha || 0;
  const h = e.webkitCompassHeading;
  if (typeof e.webkitCompassAccuracy === 'number') f.acc = e.webkitCompassAccuracy;
  if (!absolute && typeof h === 'number' && h >= 0) {
    // iOS: alpha is relative to an arbitrary start; tie it to the compass while the phone is upright-ish
    if (Math.abs(e.gamma || 0) < 25) {
      const d = ((alpha - (360 - h)) % 360 + 540) % 360 - 180;
      if (f.iosDelta == null) f.iosDelta = d;
      else f.iosDelta += ((d - f.iosDelta + 540) % 360 - 180) * 0.04;
    }
    if (f.iosDelta != null) alpha -= f.iosDelta;
  } else if (!absolute && !f.warned && f.events > 30) {
    f.warned = true; toast(t('This browser gives no compass heading, so the direction may be off. Tap for compass help.'), 7000, openCompassHelp);
  }
  const decl = st.decl || 0;
  alpha = alpha - decl - S.compassOffset;
  f.raw = rotFromEuler(alpha * D2R, (e.beta || 0) * D2R, (e.gamma || 0) * D2R);
  f.events++; f.lastEvent = performance.now();
}
let orientBound = false;
function bindOrientation() {
  if (orientBound) return;
  orientBound = true;
  if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', e => onOrient(e, true));
  window.addEventListener('deviceorientation', e => onOrient(e, false));
}
async function enableFollow(fromGesture) {
  try {
    if (fromGesture && typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r === 'denied') throw new Error('denied');
    }
  } catch {
    setMode('drag');
    toast(t('Motion access was not allowed, so the sky follows your finger instead.'));
    return;
  }
  bindOrientation();
  setMode('follow');
  const start = st.follow.events;
  setTimeout(() => {
    if (st.mode === 'follow' && st.follow.events === start) {
      setMode('drag');
      toast(inFrame
        ? t('This preview can’t read your phone’s motion sensors. Drag to explore here, or open the installed app to point at the sky.')
        : t('No motion sensor data arrived, so the sky follows your finger instead.'), 7000);
    }
  }, 1600);
}
function screenAngle() {
  const a = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
  return a * D2R;
}
function followMatrix(dt) {
  const f = st.follow;
  if (!f.raw) return null;
  const o = screenAngle(), M = f.raw;
  const right = mvec(M, [Math.cos(o), -Math.sin(o), 0]);
  const up = mvec(M, [Math.sin(o), Math.cos(o), 0]);
  const back = mvec(M, [0, 0, 1]);
  if (!f.smooth) f.smooth = [right, up, back];
  const tau = clamp(0.05 * Math.sqrt(60 / (st.fov * R2D)), 0.04, 0.35);
  const k = 1 - Math.exp(-dt / tau);
  const sm = f.smooth;
  let change = 0;
  for (let i = 0; i < 3; i++) {
    const t = [right, up, back][i];
    for (let j = 0; j < 3; j++) { const d = (t[j] - sm[i][j]) * k; sm[i][j] += d; change = Math.max(change, Math.abs(d)); }
  }
  // re-orthonormalise
  const b = norm(sm[2]); let r = norm(sub3(sm[0], scale3(b, dot(sm[0], b)))); const u = cross(b, r);
  f.smooth = [r, u, b];
  if (change > 1e-6) st.dirty = true;
  return [...r, ...u, ...b];
}
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

function setMode(m) {
  if (m === 'drag' && st.mode === 'follow' && st.view) {
    const [az, alt] = viewAzAlt(st.view);
    st.az = az; st.alt = alt;
  }
  st.mode = m;
  for (const b of document.querySelectorAll('#mode button')) b.setAttribute('aria-pressed', String(b.dataset.m === m));
  $('point').style.display = 'none';
  if (m === 'follow') st.hold = null;
  if (m === 'follow') st.fov = Math.min(st.fov, 100 * D2R);
  mark();
}

// ---------------- frame ----------------
function resize() {
  st.w = window.innerWidth; st.h = window.innerHeight;
  st.dpr = Math.min(window.devicePixelRatio || 1, 3) * (st.quality || 1);
  R && R.resize(st.w, st.h, st.dpr);
  const ov = $('ov');
  ov.width = Math.round(st.w * st.dpr); ov.height = Math.round(st.h * st.dpr);
  mark();
}

let lastT = performance.now(), slowFrames = 0;
function loop(t) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
  if (!R) return;
  let view;
  if (st.mode === 'follow') {
    view = followMatrix(dt) || dragMatrix(st.az, st.alt);
  } else {
    if (st.anim) {
      st.dirty = true;
    } else if (!pointers.size && (Math.abs(st.vel[0]) + Math.abs(st.vel[1]) > 1e-5)) {
      st.az += st.vel[0] * dt; st.alt = clamp(st.alt + st.vel[1] * dt, -Math.PI / 2, Math.PI / 2);
      const decay = Math.exp(-dt * 4.5); st.vel = [st.vel[0] * decay, st.vel[1] * decay];
      st.dirty = true;
    }
    view = null; // built in render(), after the sky for this instant is known
  }
  // keep the sky turning with time: redraw more often when zoomed in
  let tick = st.fov * R2D < 2 ? 250 : st.fov * R2D < 15 ? 1000 : 3000;
  if (st.satsUp || st.rocketUp || st.hold) tick = Math.min(tick, st.hold && st.fov * R2D < 3 ? 15 : st.fov * R2D < 20 ? 40 : 100); // satellites and rockets move visibly
  if (TB.play) { st.timeOffset += dt * 1000 * (TB.play * SPEEDS[TB.speed][0] - 1); st.dirty = true; if (t - TB.shown > 120) { TB.shown = t; syncTimebar(); } }
  if (t - st.lastDraw > tick) st.dirty = true;
  if (!st.dirty) return;
  st.dirty = false; st.lastDraw = t;
  const t0 = performance.now();
  render(view);
  const ft = performance.now() - t0;
  // keep pointing mode smooth on slower phones
  if (st.mode === 'follow' && ft > 30) { if (++slowFrames > 40 && (st.quality || 1) > 0.55) { st.quality = (st.quality || 1) * 0.8; slowFrames = 0; resize(); } }
  else slowFrames = Math.max(0, slowFrames - 1);
}

function render(view) {
  const date = now();
  const sky = skyAt(date), away = !!sky.world;
  st.sky = sky;
  if (!view) {
    // drag mode: when zoomed in, hold the same patch of sky in view while the Earth turns
    const held = !st.anim && holdDir();
    const busy = pointers.size || Math.abs(st.vel[0]) + Math.abs(st.vel[1]) > 1e-5;
    if (st.anim) {
      const a = st.anim, p = clamp((performance.now() - a.t0) / a.dur, 0, 1), ease = q => q < 0.5 ? 2 * q * q : 1 - (-2 * q + 2) ** 2 / 2;
      const e = ease(a.dur > 1000 ? Math.min(1, p / 0.55) : p), ez = ease(a.dur > 1000 ? clamp((p - 0.25) / 0.75, 0, 1) : p); // a long dive: turn first, then zoom
      const tv = a.dirFn(sky), te = mvec(sky.toEnu, tv);
      const az1 = Math.atan2(te[0], te[1]), alt1 = Math.asin(clamp(te[2], -1, 1));
      const daz = ((az1 - a.az0) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
      st.az = a.az0 + daz * e; st.alt = a.alt0 + (alt1 - a.alt0) * e;
      if (a.fov1) st.fov = a.fov0 * (a.fov1 / a.fov0) ** ez;
      if (p >= 1) { st.anim = null; st.lockJ = tv; st.az = az1; st.alt = alt1; }
    } else if (held) { // a satellite being followed stays in the middle
      const g = st.holdOff ? Math.exp(-(performance.now() - st.holdT) / 180) : 0, o = st.holdOff || [0, 0]; if (g < 1e-5) st.holdOff = null; // glide to it
      st.az = Math.atan2(held[0], held[1]) + o[0] * g; st.alt = Math.asin(clamp(held[2], -1, 1)) + o[1] * g;
    } else if (!busy && st.lockJ && st.fov < 20 * D2R) {
      const e = mvec(sky.toEnu, st.lockJ);
      st.az = Math.atan2(e[0], e[1]); st.alt = Math.asin(clamp(e[2], -1, 1));
    }
    view = dragMatrix(st.az, st.alt);
    st.lockJ = mvec(mT(sky.toEnu), [-view[6], -view[7], -view[8]]);
  }
  st.view = view;
  yardFrame(view);
  const jToEnu = sky.toEnu, jToCam = mmul(view, jToEnu);
  const k = kScale(), fovDeg = st.fov * R2D;
  const light = skyLight(sky, S.natural && !S.camera, S.dark);
  // a bright sky hides faint stars, less so through a telescope's narrow view
  const mlim = clamp(6.4 + 2.5 * Math.log10(60 / fovDeg), 5.2, 13.5) - (S.camera ? 0 : light.loss * (0.4 + 0.6 * clamp((fovDeg - 2) / 40, 0, 1)));
  st.mlim = mlim; st.k = k; st.jToCam = jToCam;

  // bodies: point glare + resolved discs
  const pts = { n: 0, pos: new Float32Array(30), mag: new Float32Array(10), col: new Float32Array(30), fade: new Float32Array(10) };
  const discs = [];
  if (S.planets) for (const b of sky.bodies) {
    const c = mvec(jToCam, b.dir);
    if (c[2] > 0.6) continue;
    const rpx = b.radius * k * 2 / (1 - c[2]);
    const isDisc = b.id === 'sun' || b.id === 'moon';
    const fade = isDisc ? (b.id === 'sun' ? 1 : 0.6) : 1 - clamp((rpx - 1.2) / 2.5, 0, 1);
    const i = pts.n++;
    pts.pos.set(b.dir, i * 3); pts.mag[i] = b.mag + (b.id === 'sun' ? 8 : b.id === 'moon' ? 3 : 0); pts.col.set(b.col, i * 3); pts.fade[i] = fade;
    if (rpx >= 0.9 || isDisc) discs.push(discFor(b, c, rpx, jToCam, k, date));
  }
  const groundLight = sky.bodies[0] ? sunGlow(sky) : [0, 0, 0];
  // satellites
  let sats = null, track = null;
  const tSat = st.target && st.target.sat;
  if (!away && (S.sats || tSat) && sat.list.length) {
    const ms = date.getTime();
    sats = satFrame(ms, st.loc, clamp(3.8 + 2.5 * Math.log10(60 / fovDeg), 3.8, 7.5), tSat ? tSat.norad : -1);
    if (!S.sats) sats = sats.filter(o => o.target);
    st.satsUp = sats.some(o => o.alt > 0);
    if (tSat) {
      if (!st.trackCache || st.trackCache.id !== tSat.norad || Math.abs(ms - st.trackCache.t) > 20e3) st.trackCache = { id: tSat.norad, t: ms, pts: satTrack(tSat, ms, st.loc) };
      track = { pts: st.trackCache.pts, now: ms };
    }
  } else st.satsUp = false;
  const iss = away ? null : issFrame(date.getTime(), view, k, mvec(sky.toEnu, sky.bodies[0].dir));
  const ground = S.ground && !(iss && iss.under) ? { kind: S.ground, alpha: S.groundOpacity, light: nightLight(sky, light) } : null;
  st.solid = !!ground && !S.camera && S.groundOpacity > 0.9; // a see-through ground hides nothing
  const lt = away ? [] : launchTracks(date.getTime());
  if (away && sky.bodies.some(b => b.id === 'earth')) loadEarth();
  R.draw({
    k, radPerPx: 1 / k, camToJ: mT(jToCam), camToEnu: mT(view), jToCam, jToEnu, gal: EQ2GAL, light, mirror: mmul(view, [jToEnu[0], jToEnu[1], jToEnu[2], jToEnu[3], jToEnu[4], jToEnu[5], -jToEnu[6], -jToEnu[7], -jToEnu[8]]),
    mw: S.milkyway ? 0.8 * S.mw * (0.10 + 0.90 * clamp((fovDeg - 2) / 24, 0, 1)) : 0 /* close up, its glow is only a flat haze */, mlim, faint: S.faint ? 1 : 0, ext: 0, bright: S.bright,
    starSize: S.starSize * STAR_SIZE_1X, dso: S.dso, dsoI: 0.9 * (0.25 + 0.75 * light.mw), photos: S.dso, points: pts, discs, ground, iss, camera: S.camera, groundLight,
    art: S.sky && artFade() > 0 ? { mode: S.artColor, alpha: S.artOpacity * artFade(), fade: artFade(), gain: S.camera ? 1 : 0.82, only: S.sky === 'zodiac' ? ZODIAC : null,
      planets: S.planets && S.sky === 'chinese' ? Object.fromEntries(sky.bodies.map(b => [b.name, b.dir])) : null } : null,
  });
  drawOverlay({
    ctx: $('ov').getContext('2d'), w: st.w, h: st.h, dpr: st.dpr, k, jToCam, jToEnu, R: view, S, D, sky,
    fovDeg, target: st.target, reticle: st.uiVisible && st.mode === 'follow', sats, satTrack: track, launchTrack: lt, solid: st.solid, iss,
  });
  if (R.fading) mark();
  if (S.camera) syncCamera();
  hud(view, date);
}
// The station close up: needed once it is more than a few dots wide. The pictures are fetched a little before that.
function issFrame(ms, view, k, sunEnu) {
  const s = sat.byId.get(ISS_NORAD); if (!s || !(S.sats || (st.target && st.target.sat === s))) return null;
  const at = t => satLook(s, t, st.loc), l = at(ms); if (!l) return null;
  const c = mvec(view, l.enu); if (c[2] > -0.2) return null;
  const px = ISS_SPAN / (l.range * 1000) * k * 2 / (1 - c[2]) * st.dpr, held = st.hold && st.hold.norad === ISS_NORAD;
  if (px > 3 || (held && st.fov < 25 * D2R)) R.issLayer(mark).load('art/iss/');
  if (px < 6 || !R.iss || R.iss.state !== 'ready') return null;
  if (Math.hypot(2 * c[0] / (1 - c[2]) * k, 2 * c[1] / (1 - c[2]) * k) > Math.hypot(st.w, st.h) / 2 + px / st.dpr) return null; // off screen
  const under = l.alt < 0 && held; // the close-up also works while the station is on the other side of the Earth
  if (l.alt < 0 && !held && st.solid) return null;
  return { pose: issPose(at, ms, st.loc.lat, sunEnu), c, toCam: view, alpha: clamp((px - 6) / 8, 0, 1), px: px / st.dpr, under };
}
// a followed satellite's direction right now (east, north, up)
function holdDir() { return st.hold && st.mode === 'drag' ? satEnu(st.hold, now().getTime(), st.loc) : null; }
// how brightly a photographed landscape shows: starlight, more under the Moon, and twilight. The last value is how far colours fade.
function nightLight(sky, L) {
  const alt = L.sunAlt;
  if (sky.world === 'moon') { // no air: full sunshine, or the light of the Earth
    const s = clamp(alt / 6 + 0.1, 0, 1), e = sky.bodies.find(b => b.id === 'earth'), l = 0.04 + 0.10 * e.k; return [lerp(l * 0.8, 0.95, s), lerp(l * 0.95, 0.94, s), lerp(l * 1.25, 0.92, s), 0.5 * (1 - s)];
  }
  if (sky.world === 'mars') { const s = clamp((alt + 9) / 20, 0, 1), l = 0.10 + 0.62 * s; return [l, l * (0.92 + 0.06 * s), l * (1.0 - 0.02 * s), 0.35 * (1 - s)]; }
  const moon = sky.bodies.find(b => b.id === 'moon'), up = mvec(sky.toEnu, moon.dir)[2];
  const m = clamp(up * 3, 0, 1) * moon.k, s = clamp((Math.sin(alt * D2R) + 0.2) * 3, 0, 1), l = 0.17 + 0.12 * m + (S.natural ? 0.52 : 0.32) * s, c = 0.07 * L.town * (1 - s);
  return [l * (0.92 + 0.12 * s) + c, l * (0.96 + 0.05 * s) + c * 0.75, l * (1.10 - 0.08 * s) + c * 0.5, 0.30 - 0.2 * s, 1 - 0.85 * L.day];
}
const lerp = (a, b, f) => a + (b - a) * f;
let earthPic = null;
function loadEarth() { earthPic ??= loadImage('img/earth.webp').then(i => { R.setImage('earth', i, true); mark(); }).catch(() => { earthPic = null; }); }
function sunGlow(sky) {
  const sun = sky.bodies[0];
  const alt = mvec(sky.toEnu, sun.dir)[2];
  const moon = sky.bodies.find(b => b.id === 'moon');
  const malt = moon ? mvec(sky.toEnu, moon.dir)[2] : -1;
  const m = malt > 0 ? 0.012 * moon.k : 0;
  const s = clamp((alt + 0.2) * 0.12, 0, 0.08);
  return [m + s * 0.8, m + s * 0.9, m * 1.1 + s];
}

function screenAngleOf(c0, dir, t, jToCam, k) {
  // screen angle (y up) of a small step from dir along tangent t
  const eps = 1e-4;
  const p0 = proj(c0, k), w = norm([dir[0] + t[0] * eps, dir[1] + t[1] * eps, dir[2] + t[2] * eps]);
  const p1 = proj(mvec(jToCam, w), k);
  return Math.atan2(-(p1[1] - p0[1]), p1[0] - p0[0]);
}
const proj = (c, k) => [st.w / 2 + 2 * c[0] / (1 - c[2]) * k, st.h / 2 - 2 * c[1] / (1 - c[2]) * k];
const MOON_POLE = vec(270, 66.56), MARS_POLE = vec(317.68, 52.89);
const KIND = { sun: 0, moon: 1, jupiter: 2, saturn: 3, mars: 4, earth: 6 };
function discFor(b, c, rpx, jToCam, k, date) {
  const p = proj(c, k);
  const tang = v => { const d = dot(v, b.dir); return [v[0] - d * b.dir[0], v[1] - d * b.dir[1], v[2] - d * b.dir[2]]; };
  let sun = [0, 0, 1];
  if (b.sunDir) {
    const i = b.phaseAngle * D2R, phs = screenAngleOf(c, b.dir, tang(b.sunDir), jToCam, k);
    sun = [Math.sin(i) * Math.cos(phs), Math.sin(i) * Math.sin(phs), Math.cos(i)];
  }
  const lon0 = b.lon0 || 0, pole = b.id === 'moon' ? MOON_POLE : b.id === 'mars' ? MARS_POLE : (b.pole || MOON_POLE);
  const php = screenAngleOf(c, b.dir, tang(pole), jToCam, k);
  const sB = dot(pole, b.dir) * -1, cB = Math.sqrt(Math.max(0, 1 - sB * sB));
  const kind = KIND[b.id] ?? 5;
  const gain = b.id === 'moon' ? 1.35 : b.id === 'sun' ? 1 : 1.25;
  return { x: p[0] - st.w / 2, y: st.h / 2 - p[1], r: Math.max(rpx, 0.7), extent: b.id === 'saturn' ? 2.35 : b.id === 'sun' ? 3.2 : b.id === 'earth' ? 1.16 : 1.06, lon0,
    kind, sun, pole: [cB * Math.cos(php), cB * Math.sin(php), sB], col: b.col, flat: b.flat || 0, gain, earth: 1 - (b.k ?? 1) };
}

// Constellation artwork fades out as you zoom in: fully shown at a 20° view, gone by 10°.
// Close-up views stay clean, and the large artwork images are neither drawn nor loaded there.
const ART_FULL = 20, ART_GONE = 10;
function artFade() {
  const x = clamp((st.fov * R2D - ART_GONE) / (ART_FULL - ART_GONE), 0, 1);
  return x * x * (3 - 2 * x);
}
// The choices under “Sky tradition”; at most one is on. With none, the 88 constellations have lines and names but no artwork.
const SKIES = [{ id: 'greek', name: 'Greek & Roman', art: 'greek' }, { id: 'zodiac', name: 'Zodiac only', art: 'greek' }, { id: 'chinese', name: 'Chinese', art: 'chinese' }];
const ZODIAC = new Set(['Ari', 'Tau', 'Gem', 'Cnc', 'Leo', 'Vir', 'Lib', 'Sco', 'Sgr', 'Cap', 'Aqr', 'Psc']);
function artHint() { if (S.sky && artFade() === 0) toast(t('Zoom out to see the artwork.'), 2600); }

// ---------------- HUD ----------------
function hud(view, date) {
  if (!st.uiVisible) return;
  const [az, alt] = viewAzAlt(view);
  const azd = ((az * R2D) % 360 + 360) % 360;
  const fov = st.fov * R2D;
  const loc = world() ? t(WORLDS[world()].name) : `${Math.abs(st.loc.lat).toFixed(1)}°${st.loc.lat >= 0 ? 'N' : 'S'} ${Math.abs(st.loc.lon).toFixed(1)}°${st.loc.lon >= 0 ? 'E' : 'W'}`;
  const ds = date.toLocaleDateString(locale(), { month: 'short', day: 'numeric' }) + ' ' + fmtTime(date);
  const off = Math.abs(st.timeOffset) > 60000;
  $('hud').innerHTML = `<b>${t(cardinal(azd))} ${Math.round(azd)}°</b> · ${t('alt')} ${Math.round(alt * R2D)}° · ${fov < 0.1 ? fov.toPrecision(2) : fov < 1 ? fov.toFixed(2) : fov < 10 ? fov.toFixed(1) : Math.round(fov)}° ${t('view')}<br><span class="tm${off ? ' off' : ''}">${ds}</span> · ${loc}`;
}

// ---------------- picking ----------------
function tapDir(x, y) {
  const k = st.k, q = [(x - st.w / 2) / k / 2, (st.h / 2 - y) / k / 2], r2 = q[0] * q[0] + q[1] * q[1];
  const d = [2 * q[0] / (1 + r2), 2 * q[1] / (1 + r2), -(1 - r2) / (1 + r2)];
  return mvec(mT(st.jToCam), d);
}
function pick(x, y, tolPx = 22) {
  if (!st.sky || !st.jToCam) return null;
  const k = st.k, tol = tolPx / k, v = tapDir(x, y), cosTol = Math.cos(tol);
  const hidden = u => st.solid && aboveGround(mvec(st.sky.toEnu, u)) < -0.002;
  // satellites (small and moving: checked first)
  if (!world() && (S.sats || (st.target && st.target.sat))) {
    const s = satByTap(mvec(st.sky.toEnu, v), tol * 1.2);
    if (s) { const e = satEnu(s, now().getTime(), st.loc); if (!(st.solid && aboveGround(e) < -0.002)) return { kind: 'sat', o: s }; }
  }
  // Sun, Moon and planets
  if (S.planets) {
    let best = null;
    for (const b of st.sky.bodies) {
      const a = Math.acos(clamp(dot(b.dir, v), -1, 1));
      if (a < b.radius + tol && !hidden(b.dir) && (!best || a - b.radius < best[1])) best = [b, a - b.radius];
    }
    if (best) return { kind: 'body', o: best[0] };
  }
  // stars
  let bs = null;
  const st0 = D.stars, n = R.starCount(st.mlim + 0.3);
  for (let i = 0; i < n; i++) {
    const d = st0.pos[i * 3] * v[0] + st0.pos[i * 3 + 1] * v[1] + st0.pos[i * 3 + 2] * v[2];
    if (d < cosTol) continue;
    const a = Math.acos(Math.min(1, d)) * k - (st.mlim - st0.mag[i]) * 1.6;
    if (!bs || a < bs[1]) bs = [i, a];
  }
  // deep-sky objects
  let bd = null;
  if (D.dso) for (const o of D.dso) {
    const a = Math.acos(clamp(dot(o.v, v), -1, 1));
    const r = Math.max(o.ar, tol * 0.8);
    if (a < r && (!bd || a / r < bd[1])) bd = [o, a / r];
  }
  if (bd && (!bs || bd[1] < 0.6 || bs[1] > 8)) { if (!hidden(bd[0].v)) return { kind: 'dso', o: bd[0] }; }
  if (bs) { const i = bs[0]; const u = [st0.pos[i * 3], st0.pos[i * 3 + 1], st0.pos[i * 3 + 2]]; if (!hidden(u)) return { kind: 'star', i }; }
  if (bd && !hidden(bd[0].v)) return { kind: 'dso', o: bd[0] };
  // constellation under the finger
  if (D.cons) {
    let bc = null;
    for (const c of D.cons) { if (st.fov * R2D > (c.maxFov || 360)) continue; const a = Math.acos(clamp(dot(c.v, v), -1, 1)); if (!bc || a < bc[1]) bc = [c, a]; }
    if (bc && bc[1] * k < Math.min(st.w, st.h) * 0.3) return { kind: 'cons', o: bc[0] };
  }
  return null;
}

// how far (radians) a stick figure reaches from its centre, to frame it when it is found
function figureRadius(segs, v) { let r = 0; for (const s of segs) for (const u of s) r = Math.max(r, Math.acos(clamp(dot(u, v), -1, 1))); return r; }
const SPEC = { O: 'blue', B: 'blue-white', A: 'white', F: 'yellow-white', G: 'yellow', K: 'orange', M: 'red' };
let consByAbbr = {};
function objInfo(sel) {
  const rows = [];
  let name, sub, dirFn, thr = -0.5667, size = 0, lines = null;
  if (sel.kind === 'body') {
    const b = sel.o; name = t(b.name); size = b.radius;
    dirFn = sky => sky.bodies.find(x => x.id === b.id).dir;
    if (b.id === 'moon' && !st.sky.world) {
      const waxing = isWaxing();
      sub = t(moonPhaseName(b.k, waxing));
      rows.push([t('Illuminated'), Math.round(b.k * 100) + '%'], [t('Distance'), Math.round(b.distKm).toLocaleString() + ' km']);
      thr = 0.125;
    } else if (b.id === 'sun') {
      sub = t('Star'); rows.push([t('Distance'), (b.distKm / 1.495978707e8).toFixed(4) + ' AU']); thr = -0.833;
    } else {
      sub = t('Planet');
      if (b.distAU < 0.05) rows.push([t('Distance'), Math.round(b.distKm).toLocaleString() + ' km']); else rows.push([t('Distance'), t('{au} AU ({km} million km)', { au: b.distAU.toFixed(2), km: Math.round(b.distKm / 1e6).toLocaleString() })]);
      rows.push([t('Apparent size'), (b.radius * 2 * R2D * 3600).toFixed(1) + '″'], [t('Illuminated'), Math.round(b.k * 100) + '%']);
    }
    rows.unshift([t('Magnitude'), b.mag.toFixed(1)]);
  } else if (sel.kind === 'star') {
    const i = sel.i, m = D.stars.meta.get(i) || {}, mag = D.stars.mag[i];
    const u = [D.stars.pos[i * 3], D.stars.pos[i * 3 + 1], D.stars.pos[i * 3 + 2]];
    name = m.name || m.desig || t('Star');
    const con = m.desig ? consByAbbr[m.desig.split(' ').pop()] : null;
    sub = [t('Star'), m.sp ? t('{s}-type, {c}', { s: m.sp, c: t(SPEC[m.sp]) }) : '', con ? t('in {c}', { c: con.name }) : ''].filter(Boolean).join(' · ');
    if (m.name && m.desig) sub = m.desig + ' · ' + sub;
    rows.push([t('Magnitude'), mag.toFixed(2)]);
    if (m.ly) rows.push([t('Distance'), t('{n} light years', { n: (+m.ly).toLocaleString() })]);
    dirFn = () => u;
  } else if (sel.kind === 'dso') {
    const o = sel.o; name = o.name || o.id; size = o.ar;
    sub = [o.name ? o.id + (o.alt ? ' / ' + o.alt : '') : (o.alt || ''), t(o.kind)].filter(Boolean).join(' · ');
    if (o.mag != null) rows.push([t('Magnitude'), o.mag.toFixed(1)]);
    if (o.a) rows.push([t('Size'), o.b && o.b !== o.a ? `${fmtArc(o.a)} × ${fmtArc(o.b)}` : fmtArc(o.a)]);
    if (o.photo) rows.push([t('Photo'), o.photo.credit]);
    dirFn = () => o.v;
  } else if (sel.kind === 'launch') {
    const l = sel.o, vis = launchVis(l);
    name = l.mission || l.name; sub = `${l.rocket} · ${l.provider}`;
    rows.push([t('Launch'), timeKnown(l) ? `${fmtDay(new Date(l.net))} ${fmtTime(new Date(l.net))}` : t('Not before {d}', { d: new Date(l.net).toLocaleDateString() })]);
    rows.push([t('From'), [l.pad, l.site].filter(Boolean).join(', ')]);
    rows.push([t('From here'), vis ? vis.text : t('Not visible from your location.')]);
    if (l.orbit) rows.push([t('Orbit'), l.orbit]);
    rows.push([t('Data'), 'The Space Devs, Launch Library 2']);
    return { name, sub, rows, dirFn: launchDirFn(l), size: 0, key: selKey(sel), sel };
  } else if (sel.kind === 'event') {
    return { name: sel.name, sub: '', rows: [], dirFn: sel.dirFn, size: 0, key: 'ev:' + sel.name, sel };
  } else if (sel.kind === 'sat') {
    const s = sel.o;
    name = s.train ? s.train.name : s.label; sub = satSubtitle(s);
    dirFn = sky => mvec(mT(sky.toEnu), satEnu(s, now().getTime(), st.loc));
    const e = satEnu(s, now().getTime(), st.loc), [alt, az] = altAz(e);
    rows.push([t('Position'), `${t('alt')} ${fmtDeg(alt, 1)}, ${t('az')} ${fmtDeg(az, 1)} ${t(cardinal(az))}`]);
    rows.push(...satInfoRows(s, now().getTime(), st.loc, fmtTime, fmtDay));
    return { name, sub, rows, dirFn, size: 0, key: selKey(sel), sel };
  } else if (sel.kind === 'ast') {
    const a = sel.o; name = t(a.name); sub = astSub(a); lines = a.segs;
    rows.push([t('Stars'), a.stars.join(', ')]);
    rows.push([t('What is it'), t('A well-known star pattern, but not one of the 88 official constellations.')]);
    dirFn = () => a.v;
  } else {
    const c = sel.o; name = c.name; sub = consSub(c); lines = c.segs.some(s => s.length > 1) ? c.segs : null; // a one-star constellation has no lines
    dirFn = () => c.v;
  }
  const dir = dirFn(st.sky);
  const [alt, az] = altAz(mvec(st.sky.toEnu, dir));
  rows.push([t('Position'), `${t('alt')} ${fmtDeg(alt, 1)}, ${t('az')} ${fmtDeg(az, 1)} ${t(cardinal(az))}`]);
  const [ra, de] = toRaDec(dir);
  rows.push([t('RA / Dec'), `${fmtRa(ra)}  ${fmtDec(de)}`]);
  const rs = riseSet(dirFn, thr);
  if (rs) rows.push([t('Rise / set'), rs]);
  return { name, sub, rows, dirFn, size, key: selKey(sel), sel, lines };
}
const consSub = c => c.han
  ? [c.m ? t('Lunar mansion {n} of 28', { n: c.m }) : t('Chinese constellation'), getLang() === 'zh' ? '' : getLang() === 'ja' ? (c.han !== c.name ? c.han : '') : c.py].filter(Boolean).join(' · ')
  : t('Constellation') + (c.en && c.en !== c.name ? ' · ' + t(c.en) : '') + (D.skyId === 'chinese' ? ' · ' + t('Greek & Roman') : '');
const astSub = a => {
  const cons = a.cons.map(id => consByAbbr[id]?.name || id);
  return t('Asterism') + ' · ' + (cons.length === 1 ? t('in {c}', { c: cons[0] }) : cons.join(', '));
};
const fmtArc = a => a >= 60 ? (a / 60).toFixed(1) + '°' : (a < 1 ? (a * 60).toFixed(0) + '″' : (+a).toFixed(a < 10 ? 1 : 0) + '′');
function isWaxing() {
  const d = now(), a = computeSky(d, 0, 0, false), b = computeSky(new Date(d.getTime() + 3600e3), 0, 0, false);
  return b.bodies.find(x => x.id === 'moon').k > a.bodies.find(x => x.id === 'moon').k;
}
function riseSet(dirFn, thr) {
  if (world() === 'moon') return null; // a day there lasts a month
  const t0 = now().getTime(), step = 10 * 60e3;
  let prev = null, rise = null, set = null, up = 0, n = 0;
  for (let t = t0; t <= t0 + 24 * 3600e3; t += step) {
    const sky = skyAt(new Date(t));
    const alt = Math.asin(clamp(mvec(sky.toEnu, dirFn(sky))[2], -1, 1)) * R2D - thr;
    n++; if (alt > 0) up++;
    if (prev !== null) {
      const tc = t - step * alt / (alt - prev[1]);
      if (prev[1] <= 0 && alt > 0 && !rise) rise = tc;
      if (prev[1] > 0 && alt <= 0 && !set) set = tc;
    }
    prev = [t, alt];
  }
  if (up === n) return t('Above the horizon all day');
  if (up === 0) return t('Stays below the horizon today');
  const parts = [];
  if (rise) parts.push([rise, t('rises {time}', { time: fmtTime(new Date(rise)) })]);
  if (set) parts.push([set, t('sets {time}', { time: fmtTime(new Date(set)) })]);
  return parts.sort((a, b) => a[0] - b[0]).map(x => x[1]).join(', ').replace(/^./, c => c.toUpperCase());
}

function showInfo(sel) {
  if (!sel) { hideInfo(); return; }
  const info = objInfo(sel);
  st.infoObj = info;
  $('iName').textContent = info.name; $('iSub').textContent = info.sub;
  const dl = $('iRows'); dl.textContent = '';
  for (const [k, v] of info.rows) { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); }
  $('iGo').style.display = st.mode === 'drag' ? '' : 'none';
  $('iClose').hidden = !((sel.kind === 'sat' && sel.o.norad === ISS_NORAD) || (sel.kind === 'dso' && sel.o.photo));
  syncInfoActs();
  $('info').classList.add('open');
}
function hideInfo() { $('info').classList.remove('open'); st.infoObj = null; }

function setTarget(info) {
  st.target = { name: info.name, key: info.key, photo: S.dso && info.sel.kind === 'dso' ? info.sel.o.photo : null, dir: () => info.dirFn(st.sky), rpx: () => (info.sel.kind === 'sat' && info.sel.o.norad === ISS_NORAD ? issAngle() / 2 : info.size) * st.k, sat: info.sel.kind === 'sat' ? info.sel.o : null, launch: info.sel.kind === 'launch' ? info.sel.o : null,
    lines: info.lines || null, label: info.sel.kind === 'ast' };
  syncTarget(); mark();
}
function clearTarget(say) {
  if (!st.target) return;
  const n = st.target.name;
  if (st.target.launch && st.launch === st.target.launch) st.launch = null;
  st.target = null; syncTarget(); mark();
  if (say) toast(t('{name} is no longer highlighted', { name: n }), 2200);
}
// identity of a selection, so a highlighted object can be recognised when it is tapped or listed again
function selKey(s) { if (s.kind === 'sat') return 'sat:' + (s.o ? s.o.norad : s.id); return s.kind === 'body' ? 'b:' + (s.o?.id || s.id) : s.kind === 'star' ? 's:' + s.i : s.kind === 'dso' ? 'd:' + s.o.id : s.kind === 'cons' ? 'c:' + s.o.id : s.kind + ':' + (s.o?.id ?? s.o?.name ?? ''); }
function syncTarget() {
  const tg = st.target, pill = $('tgtPill');
  pill.hidden = !tg;
  if (tg) $('tgtName').textContent = tg.name;
  if (st.infoObj) syncInfoActs();
  if ($('search').classList.contains('open')) search($('q').value);
}
function syncInfoActs() {
  const on = st.target && st.infoObj && st.target.key === st.infoObj.key;
  $('iTrack').textContent = on ? t('Remove highlight') : t('Guide me to it');
  $('iTrack').classList.toggle('on', !!on);
}
function goTo(dirFn, zoomTo) {
  st.vel = [0, 0]; st.hold = st.holdOff = null;
  st.anim = { t0: performance.now(), dur: zoomTo && zoomTo < 3 * D2R ? 2400 : 900, dirFn, az0: st.az, alt0: st.alt, fov0: st.fov, fov1: zoomTo || 0 };
  mark();
}

// how wide the station looks from here (radians)
function issAngle() { const s = sat.byId.get(ISS_NORAD), l = s && satLook(s, now().getTime(), st.loc); return l ? ISS_SPAN / (l.range * 1000) : 0; }
// fly to a satellite and stay with it
function followSat(o, fov) { goTo(sk => mvec(mT(sk.toEnu), satEnu(o, now().getTime(), st.loc)), fov); st.hold = o; }
// where to look, and how wide, so that the object's photograph fills the screen; a galaxy that is small in a wide picture is centred itself
function photoView(o, k) {
  const p = o.photo; if (o.group === 'galaxies' && o.ar * 3.2 < p.wide * 0.7) return [() => o.v, clamp(o.ar * 4 * k, 0.012 * D2R, 40 * D2R)];
  return [() => (p.for.length === 1 ? p.v : o.v), clamp(p.wide * k, 0.012 * D2R, 40 * D2R)];
}
// fly in until it does
function photoCloseUp(o) {
  if (st.mode !== 'drag') setMode('drag');
  hideInfo(); closeSheets(); goTo(...photoView(o, 0.8));
}
function issCloseUp() {
  const o = sat.byId.get(ISS_NORAD); if (!o) return;
  if (st.mode !== 'drag') setMode('drag');
  setTarget(objInfo({ kind: 'sat', o })); hideInfo(); closeSheets();
  followSat(o, issAngle() / 0.8);
  if (satLook(o, now().getTime(), st.loc).alt < 0) toast(t('The station is below your horizon right now. You are looking through the Earth.'), 4500);
}

// ---------------- search ----------------
let index = null;
// α¹ Cen is also written Alpha Centauri or Alpha Cen: the Greek letter's name with the Latin genitive of the constellation
const GREEK = Object.fromEntries('α Alpha,β Beta,γ Gamma,δ Delta,ε Epsilon,ζ Zeta,η Eta,θ Theta,ι Iota,κ Kappa,λ Lambda,μ Mu,ν Nu,ξ Xi,ο Omicron,π Pi,ρ Rho,σ Sigma,τ Tau,υ Upsilon,φ Phi,χ Chi,ψ Psi,ω Omega'.split(',').map(x => x.split(' ')));
const GENITIVE = Object.fromEntries('And Andromedae|Ant Antliae|Aps Apodis|Aqr Aquarii|Aql Aquilae|Ara Arae|Ari Arietis|Aur Aurigae|Boo Bootis|Cae Caeli|Cam Camelopardalis|Cnc Cancri|CVn Canum Venaticorum|CMa Canis Majoris|CMi Canis Minoris|Cap Capricorni|Car Carinae|Cas Cassiopeiae|Cen Centauri|Cep Cephei|Cet Ceti|Cha Chamaeleontis|Cir Circini|Col Columbae|Com Comae Berenices|CrA Coronae Australis|CrB Coronae Borealis|Crv Corvi|Crt Crateris|Cru Crucis|Cyg Cygni|Del Delphini|Dor Doradus|Dra Draconis|Equ Equulei|Eri Eridani|For Fornacis|Gem Geminorum|Gru Gruis|Her Herculis|Hor Horologii|Hya Hydrae|Hyi Hydri|Ind Indi|Lac Lacertae|Leo Leonis|LMi Leonis Minoris|Lep Leporis|Lib Librae|Lup Lupi|Lyn Lyncis|Lyr Lyrae|Men Mensae|Mic Microscopii|Mon Monocerotis|Mus Muscae|Nor Normae|Oct Octantis|Oph Ophiuchi|Ori Orionis|Pav Pavonis|Peg Pegasi|Per Persei|Phe Phoenicis|Pic Pictoris|Psc Piscium|PsA Piscis Austrini|Pup Puppis|Pyx Pyxidis|Ret Reticuli|Sge Sagittae|Sgr Sagittarii|Sco Scorpii|Scl Sculptoris|Sct Scuti|Ser Serpentis|Sex Sextantis|Tau Tauri|Tel Telescopii|Tri Trianguli|TrA Trianguli Australis|Tuc Tucanae|UMa Ursae Majoris|UMi Ursae Minoris|Vel Velorum|Vir Virginis|Vol Volantis|Vul Vulpeculae'.split('|').map(x => [x.slice(0, 3), x.slice(4)]));
function bayerName(desig) {
  const m = /^([α-ω])[¹²³⁴-⁹]* (\w{3})$/u.exec(desig || '');
  return m && GREEK[m[1]] && GENITIVE[m[2]] ? { full: GREEK[m[1]] + ' ' + GENITIVE[m[2]], short: GREEK[m[1]] + ' ' + m[2], sym: m[1] + ' ' + m[2] } : null;
}
function buildIndex() {
  index = [];
  const sky = st.sky;
  for (const b of sky.bodies) index.push({ name: t(b.name), sub: t(b.id === 'sun' ? 'Star' : b.id === 'moon' ? 'Moon' : 'Planet'), key: (b.name + ' ' + t(b.name)).toLowerCase(), sel: { kind: 'body', id: b.id }, rank: -30 });
  if (D.skyId === 'chinese') for (const c of D.chinese) {
    const py = c.py.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); // pinyin can be typed without its accents
    index.push({ name: c.name, sub: consSub(c), key: [c.loc, c.en, c.zh, c.py, py].join(' ').toLowerCase(), alt: [c.loc, c.en, c.zh, c.py, py].map(x => x.toLowerCase()), sel: { kind: 'cons', o: c }, rank: c.rank - 10 });
  }
  // the 88 official constellations can be found in either sky
  for (const c of D.western || []) index.push({ name: c.name, sub: consSub(c), key: (c.name + ' ' + c.en + ' ' + t(c.en) + ' ' + c.id).toLowerCase(), alt: [c.en.toLowerCase(), t(c.en).toLowerCase()], sel: { kind: 'cons', o: c }, rank: -5 });
  for (const a of D.ast || []) index.push({ name: t(a.name), sub: astSub(a), key: (a.name + ' ' + t(a.name) + ' ' + a.alt + ' ' + t('Asterism')).toLowerCase(), sel: { kind: 'ast', o: a }, rank: -4 });
  const astNames = new Set((D.ast || []).map(a => a.name.replace(/’/g, "'").toLowerCase()));
  for (const i of D.stars.named) { const m = D.stars.meta.get(i), b = bayerName(m.desig); index.push({ name: m.name, sub: t('Star') + (m.desig ? ' · ' + m.desig : ''), aka: b?.full, key: [m.name, m.desig, b?.full, b?.short, b?.sym].filter(Boolean).join(' ').toLowerCase(), alt: b ? [b.full, b.short, b.sym].map(x => x.toLowerCase()) : undefined, sel: { kind: 'star', i }, rank: D.stars.mag[i] }); }
  if (sat.list.length && !world()) index.push(...satSearchEntries());
  for (const o of D.dso || []) if ((o.name || /^M\d/.test(o.id) || o.mag < 9) && !astNames.has((o.name || '').toLowerCase())) index.push({ name: o.label, sub: [o.name ? o.id : '', t(o.kind)].filter(Boolean).join(' · '), key: (o.label + ' ' + o.id + ' ' + o.id.replace(' ', '') + ' ' + (o.alt || '')).toLowerCase(), sel: { kind: 'dso', o }, rank: (o.mag ?? 9) });
}
function search(q) {
  if (!index) buildIndex();
  q = q.trim().toLowerCase();
  const ul = $('results'); ul.textContent = '';
  let res;
  if (!q) res = index.filter(x => x.sel.kind === 'body').concat(index.filter(x => x.sel.kind === 'star' && x.rank < 1.5));
  else {
    // an exact name comes first (Leo before Leo Minor), then names that start with the text, then the rest; the shorter name wins a tie
    const tier = x => x.name.toLowerCase() === q ? 0 : x.alt?.includes(q) ? 1 : x.key.startsWith(q) ? 2 : 3;
    res = index.filter(x => x.key.includes(q)).map(x => [tier(x), x]).sort(([i, a], [j, b]) => i - j || a.rank - b.rank || a.name.length - b.name.length).slice(0, 40).map(r => r[1]);
  }
  for (const r of res) {
    const sel = resolveSel(r.sel);
    const dir = selDir(sel);
    const alt = Math.asin(clamp(mvec(st.sky.toEnu, dir)[2], -1, 1)) * R2D;
    const li = document.createElement('li'), b = document.createElement('button');
    const s1 = document.createElement('span'); s1.textContent = r.name;
    const s2 = document.createElement('small'); s2.textContent = `${r.sub}${r.aka && q && !r.name.toLowerCase().includes(q) && r.aka.toLowerCase().includes(q) ? ' · ' + r.aka : ''} · ${alt > 0 ? t('up {d}°', { d: Math.round(alt) }) : t('below horizon')}`;
    b.append(s1, s2);
    const isT = st.target && st.target.key === selKey(sel);
    if (isT) { b.classList.add('hl'); const x = document.createElement('em'); x.textContent = t('Highlighted · tap to remove'); b.append(x); }
    b.onclick = () => {
      if (isT) { clearTarget(true); return; }
      closeSheets();
      const info = objInfo(sel); setTarget(info);
      if (st.mode === 'drag') goTo(...(sel.kind === 'dso' && sel.o.photo ? photoView(sel.o, 1.15) : [info.dirFn, sel.kind === 'cons' || sel.kind === 'ast' ? clamp(sel.o.r * 2.6, Math.min(25, sel.o.maxFov || 25) * D2R, 110 * D2R) : (sel.kind === 'dso' && sel.o.ar ? clamp(sel.o.ar * 8, 1 * D2R, 40 * D2R) : null)]));
      showInfo(sel);
    };
    li.append(b); ul.append(li);
  }
}
const resolveSel = s => s.kind === 'body' ? { kind: 'body', o: st.sky.bodies.find(b => b.id === s.id) } : s.kind === 'sat' ? { kind: 'sat', o: sat.byId.get(s.id) } : s;
const selDir = s => s.kind === 'sat' ? mvec(mT(st.sky.toEnu), satEnu(s.o, now().getTime(), st.loc)) : s.kind === 'body' ? s.o.dir : s.kind === 'star' ? [D.stars.pos[s.i * 3], D.stars.pos[s.i * 3 + 1], D.stars.pos[s.i * 3 + 2]] : s.o.v;

// ---------------- input ----------------
const pointers = new Map();
let gesture = null, lastTap = null, tapTimer = null, holdTimer = null;
function onDown(e) {
  if (e.target !== $('ov')) return;
  $('ov').setPointerCapture?.(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
  st.vel = [0, 0]; st.anim = null;
  clearTimeout(holdTimer);
  if (pointers.size === 1) { gesture = { x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: 0, hist: [] }; holdTimer = setTimeout(() => { if (gesture && gesture.moved < 9 && pointers.size === 1) { gesture.moved = 99; pressAndHold(e.clientX, e.clientY); } }, 520); }
  else gesture && (gesture.moved = 99);
  if (pointers.size === 2) pinchStart();
}
let pinch = null;
function pinchStart() {
  const [a, b] = [...pointers.values()];
  pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
}
function onMove(e) {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 1 && gesture) {
    gesture.moved = Math.max(gesture.moved, Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0));
    if (st.mode === 'drag' && gesture.moved > 4) {
      st.hold = null;
      const k = kScale();
      st.az -= dx / k; st.alt = clamp(st.alt + dy / k, -Math.PI / 2, Math.PI / 2);
      gesture.hist.push([performance.now(), -dx / k, dy / k]);
      if (gesture.hist.length > 6) gesture.hist.shift();
      mark();
    }
  } else if (pointers.size === 2 && pinch) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (d > 10) zoomBy(pinch.d / d);
    if (st.mode === 'drag') { const k = kScale(); st.az -= (mx - pinch.mx) / k; st.alt = clamp(st.alt + (my - pinch.my) / k, -Math.PI / 2, Math.PI / 2); }
    pinch = { d, mx, my };
    mark();
  }
}
function onUp(e) {
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (pointers.size === 1) { pinchStart(); pinch = null; const q = [...pointers.values()][0]; gesture = { x0: q.x, y0: q.y, t0: performance.now(), moved: 99, hist: [] }; return; }
  if (pointers.size) return;
  pinch = null;
  if (!gesture || !p) return;
  const g = gesture; gesture = null;
  if (g.moved < 9 && performance.now() - g.t0 < 400) { tap(p.x, p.y); return; }
  if (st.mode === 'drag' && g.hist.length > 1) {
    const h = g.hist, dt = (h[h.length - 1][0] - h[0][0]) / 1000;
    if (dt > 0 && performance.now() - h[h.length - 1][0] < 80) {
      let sx = 0, sy = 0; for (const x of h.slice(1)) { sx += x[1]; sy += x[2]; }
      st.vel = [sx / dt, sy / dt];
    }
  }
}
function tap(x, y) {
  const t = performance.now();
  if (lastTap && t - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 40) {
    clearTimeout(tapTimer); lastTap = null; setUi(!st.uiVisible); return;
  }
  lastTap = { t, x, y };
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => {
    if (!st.uiVisible) { flashShowUi(); return; }
    if (menu.closeQuick()) return;
    if (document.querySelector('.sheet.open')) { closeSheets(); return; }
    if (st.target && tapHitsTarget(x, y)) { hideInfo(); clearTarget(true); return; }
    const sel = pick(x, y);
    if (sel) showInfo(sel); else hideInfo();
  }, 260);
}
// press and hold: the settings of whatever is under the finger
function pressAndHold(x, y) {
  if (!st.uiVisible || !st.sky || yardOpen()) return;
  navigator.vibrate?.(12); closeSheets(); hideInfo();
  const v = tapDir(x, y), e = mvec(st.sky.toEnu, v);
  if (S.ground && aboveGround(e) < 0) { openMenu('ground'); return; }
  const sel = pick(x, y), g = mvec(EQ2GAL, v), band = Math.abs(Math.asin(clamp(g[2], -1, 1))) * R2D < 11, art = S.sky && artFade() > 0.3;
  const kind = !sel ? 'dark' : sel.kind === 'body' ? 'planets' : sel.kind === 'sat' ? 'sats' : sel.kind === 'star' && D.stars.mag[sel.i] < 2.6 ? 'stars' : sel.kind === 'dso' && (!band || st.fov < 20 * D2R) ? 'dso' : band && S.milkyway ? 'milkyway' : sel.kind === 'star' && D.stars.mag[sel.i] < 4.6 ? 'stars' : sel.kind === 'cons' || art ? 'cons' : 'dark';
  menu.quick(kind);
}
// J2000 direction -> screen point in CSS px (same stereographic projection as the renderer)
function project(v) {
  const c = mvec(st.jToCam, v), d = 1 - c[2];
  return [st.w / 2 + 2 * c[0] / d * st.k, st.h / 2 - 2 * c[1] / d * st.k];
}
function tapHitsTarget(x, y) {
  const sel = pick(x, y);
  if (sel && selKey(sel) === st.target.key) return true;
  // a highlighted constellation or asterism: a tap on or near its lines
  if (st.target.lines) {
    // each side is checked in short pieces, since long ones curve on screen
    const pieces = [];
    for (const seg of st.target.lines) for (let i = 0; i < seg.length - 1; i++) {
      const n = Math.max(1, Math.ceil(Math.acos(clamp(dot(seg[i], seg[i + 1]), -1, 1)) / (3 * D2R)));
      for (let j = 0; j < n; j++) pieces.push([0, 1].map(e => norm(seg[i].map((x, k) => x * (1 - (j + e) / n) + seg[i + 1][k] * (j + e) / n))));
    }
    for (const [a, b] of pieces) {
      if (mvec(st.jToCam, a)[2] >= 0 || mvec(st.jToCam, b)[2] >= 0) continue;
      const p = project(a), q = project(b), dx = q[0] - p[0], dy = q[1] - p[1];
      const u = clamp(((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      if (Math.hypot(p[0] + u * dx - x, p[1] + u * dy - y) < 18) return true;
    }
    return false;
  }
  // or within the highlight ring drawn around it
  const c = mvec(st.jToCam, st.target.dir());
  if (c[2] >= 0) return false;
  const p = project(st.target.dir());
  const r = Math.max(14, Math.min(st.target.rpx() + 8, 200)) + 10;
  return Math.hypot(p[0] - x, p[1] - y) <= r;
}
function zoomBy(f) {
  if (!st.hold && f < 1 && st.mode === 'drag' && st.fov < 40 * D2R && st.view) { // zooming in on a satellite: keep it in the middle from here on
    const near = [sat.byId.get(ISS_NORAD), st.target && st.target.sat].find(o => { if (!o) return false; const l = satLook(o, now().getTime(), st.loc); if (!l || (l.alt < 0 && st.solid)) return false; const p = mvec(st.view, l.enu); return p[2] < 0 && Math.hypot(p[0], p[1]) * st.k < Math.min(st.w, st.h) * 0.22; });
    if (near) { const e = satEnu(near, now().getTime(), st.loc), [az, alt] = viewAzAlt(st.view); st.hold = near; st.holdOff = [((az - Math.atan2(e[0], e[1])) + 3 * Math.PI) % (2 * Math.PI) - Math.PI, alt - Math.asin(e[2])]; st.holdT = performance.now(); }
  }
  const iss = st.hold && st.hold.norad === ISS_NORAD, ph = S.dso && st.lockJ && R.photos && R.photos.at(st.lockJ), min = Math.min(0.03 * D2R, Math.max(st.fov, 0), iss ? issAngle() * 0.7 : 1, ph ? ph.wide * 0.3 : 1);
  const t = clamp(Math.tan(st.fov / 4) * f, Math.tan(min / 4), Math.tan((st.mode === 'follow' ? 110 : 170) * D2R / 4));
  st.fov = 4 * Math.atan(t);
  mark();
}

// ---------------- UI ----------------
function setUi(on) {
  st.uiVisible = on;
  document.body.classList.toggle('noui', !on);
  $('showui').classList.remove('on');
  if (on) toast(t('Double-tap the sky to hide controls'), 1800); else toast(t('Double-tap to bring controls back'), 1800);
  mark();
}
let showUiT;
function flashShowUi() { const b = $('showui'); b.classList.add('on'); clearTimeout(showUiT); showUiT = setTimeout(() => b.classList.remove('on'), 3000); }
function closeSheets() {
  menu.closeQuick();
  for (const s of document.querySelectorAll('.sheet')) s.classList.remove('open');
  if (document.activeElement?.closest?.('.sheet')) document.activeElement.blur(); // and put the keyboard away
}
function showTonightTab(tab) {
  if (!$('tonight').classList.contains('open')) openSheet('tonight');
  openTonight(tab);
}
function openMenu(tab) { if (!$('layers').classList.contains('open')) { syncWhen(); openSheet('layers'); } if (tab) menu.show(tab); }
function openSheet(id) {
  const s = $(id), was = s.classList.contains('open');
  closeSheets(); hideInfo();
  if (!was) s.classList.add('open');
}
function syncControls() {
  menu.sync();
  document.body.classList.toggle('red', !!S.red);
  syncArt(); syncGround();
  if (S.sats && st.booted) loadSats();
  $('lat').value = (+st.loc.lat).toFixed(4); $('lon').value = (+st.loc.lon).toFixed(4);
  const src = t({ gps: 'from your device', manual: 'set by hand', tz: 'estimated from your time zone' }[st.loc.src] || '');
  st.decl = declination(st.loc.lat, st.loc.lon, new Date());
  $('locNote').textContent = t('Location {src}. Magnetic declination here: {d}°.', { src, d: (st.decl >= 0 ? '+' : '') + st.decl.toFixed(1) });
  syncWhen();
}
const menu = createMenu({ S, skies: SKIES, toast, yard: () => yardInfo(), open: tab => openMenu(tab), close: () => closeSheets(),
  changed(k) {
    saveSettings(); syncControls(); mark();
    if (k === 'camera' || (k === 'undo' && !!camStream !== S.camera)) setCamera(S.camera);
    if (k === 'sky' || k === 'art' || k === 'look') artHint();
  },
  pickGround(id) {
    if (id === 'mine' && !yardInfo()) { startYard(); return; }
    setGround(S.ground === id && id ? 'black' : id);
  } });
let homeGround = 'black'; // where to land when coming back to Earth
function setGround(id) {
  const from = world(); if (!from) homeGround = S.ground;
  menu.change(() => { S.ground = id; }, 'ground');
  const w = world(); if (w === from) return;
  if (st.target) clearTarget(); hideInfo(); st.hold = null; st.lockJ = null; index = null;
  if (w && st.mode === 'drag') { // turn to what there is to see
    const sky = skyAt(now()), b = sky.bodies.find(b => b.id === (w === 'moon' ? 'earth' : 'sun')), [alt, az] = altAz(mvec(sky.toEnu, b.dir));
    st.az = (w === 'mars' && alt < 0 ? 180 : az) * D2R; st.alt = (w === 'moon' ? clamp(alt - 24, 5, 60) : clamp(alt - 10, 6, 35)) * D2R; st.fov = Math.max(st.fov, 75 * D2R); mark();
  }
  toast(w === 'moon' ? t('You are standing where Apollo 17 landed. This is the real sky there right now.') : w === 'mars' ? t('You are on Mars, where the rover Spirit stood. This is the real sky there right now.') : t('Back on Earth.'), 5000);
}
function backToEarth() { if (world()) setGround(homeGround); }
function startYard(edit) { closeSheets(); hideInfo(); (edit ? editYard : openYard)(); }
// Which sky is shown: its constellation lines, names and artwork. The Chinese one is loaded the first time it is chosen.
async function syncSky() {
  if (!D.western) return; // the app is still loading its data
  if (S.sky === 'chinese' && !D.chinese) {
    try {
      const list = prepChinese(JSON.parse(await fetchText('data/chinese.json', () => {})));
      for (const c of list) c.r = figureRadius(c.segs, c.v);
      D.chinese = D.chinese || list;
    } catch {
      toast(t('Couldn’t load the Chinese sky. Check your connection.'), 4000);
      if (S.sky === 'chinese') { S.sky = ''; saveSettings(); syncControls(); }
      return;
    }
  }
  const id = S.sky || 'greek';
  if (D.chinese) nameChinese(D.chinese, getLang());
  if (id === D.skyId) { mark(); return; }
  if (id === 'chinese' || D.skyId === 'chinese') { // a constellation highlighted in the other sky is let go
    if (st.target && st.target.key.startsWith('c:')) clearTarget();
    if (st.infoObj && st.infoObj.sel.kind === 'cons') hideInfo();
  }
  D.skyId = id; D.cons = id === 'chinese' ? D.chinese : id === 'zodiac' ? D.western.filter(c => ZODIAC.has(c.id)) : D.western; index = null;
  if ($('search').classList.contains('open')) search($('q').value);
  mark();
}
function syncGround() {
  if (S.ground === 'mine' && !yardInfo() && st.booted) S.ground = 'black';
  if (R) R.landscape(mark).use(S.ground === 'black' ? '' : S.ground, 'img/ground/', S.ground === 'mine' ? yardPicture : null).catch(() => toast(t('Couldn’t load the landscape.')));
}
function syncArt() {
  const sky = SKIES.find(a => a.id === S.sky), style = sky && ART_STYLES.find(a => a.id === sky.art);
  $('artOpts').hidden = !sky; // colour and opacity only matter while there is artwork
  $('artCredit').textContent = style ? t(style.credit) : '';
  document.querySelector('[data-layer=bounds]').hidden = S.sky === 'chinese' || S.sky === 'zodiac'; // those borders belong to all 88 official constellations
  syncSky();
  if (R && sky) R.artLayer(mark).setStyle(sky.art, 'art/').catch(() => toast(t('Couldn’t load the artwork.')));
}
// satellites: orbit data from CelesTrak, kept for 12 hours
function loadSats(force) {
  if (st.satLoading && !force) return st.satLoading;
  st.satLoading = loadSatellites(force).then(r => { index = null; mark(); if (r.status !== 'ok' && S.sats) toast(t('Couldn’t download satellite data. Check your connection.'), 4000); return r; });
  return st.satLoading;
}
function syncWhen() {
  const d = now(), pad = n => String(n).padStart(2, '0');
  $('when').value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function setLoc(lat, lon, src) {
  st.loc = { lat: clamp(lat, -90, 90), lon: ((lon + 540) % 360) - 180, src };
  store.set('loc', st.loc); syncControls(); mark();
  LV.clear(); refreshAutoAlerts();
  if ($('tonight').classList.contains('open')) renderTonight();
}
function requestGps(quiet) {
  if (!navigator.geolocation) { if (!quiet) toast(t('Location is not available on this device.')); return; }
  const fail = () => { if (!quiet || st.loc.src === 'tz') toast(inFrame ? t('Location isn’t available in this preview. Using an estimate from your time zone; you can type yours in Layers.') : t('Couldn’t get your location. Using an estimate from your time zone; you can type yours in Layers.'), 6000); };
  if (!policyAllows('geolocation')) { fail(); return; }
  navigator.geolocation.getCurrentPosition(
    p => { setLoc(p.coords.latitude, p.coords.longitude, 'gps'); if (!quiet) toast(t('Location updated.')); },
    fail, { enableHighAccuracy: false, timeout: 12000, maximumAge: 30 * 60e3 });
}
let camStream = null;
async function setCamera(on) {
  const v = $('cam');
  if (on) {
    try {
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } }, audio: false });
      v.srcObject = camStream; v.style.display = 'block'; await v.play().catch(() => {});
    } catch {
      S.camera = false; syncControls();
      toast(inFrame ? t('The camera isn’t available in this preview.') : t('Camera access was not allowed.'));
      return;
    }
  } else {
    if (camStream) camStream.getTracks().forEach(t => t.stop());
    camStream = null; v.srcObject = null; v.style.display = 'none';
  }
  mark();
}
function syncCamera() {
  // scale the video so the camera's field of view matches the sky's zoom
  const s = Math.tan(S.camFov * D2R / 2) / Math.tan(st.fov / 2);
  $('cam').style.transform = `scale(${clamp(s, 0.2, 40)})`;
}
let wakeLock = null;
async function keepAwake() { if (!policyAllows('screen-wake-lock')) return; try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wakeLock) keepAwake(); });
async function goFullscreen() {
  const el = document.documentElement;
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else throw 0;
  } catch {
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent);
    toast(ios ? t('On iPhone, tap Share then “Add to Home Screen” to run full screen.') : t('Full screen isn’t available here. Install the app from your browser menu for a full-screen view.'), 6000);
  }
}

function wireUi() {
  for (const b of document.querySelectorAll('#mode button')) b.onclick = () => b.dataset.m === 'follow' ? enableFollow(true) : setMode('drag');
  $('bSearch').onclick = () => { openSheet('search'); search($('q').value); setTimeout(() => $('search').classList.contains('open') && $('q').focus({ preventScroll: true }), 300); };
  $('bLayers').onclick = () => { if ($('layers').classList.contains('open')) closeSheets(); else openMenu(); };
  menu.wire();
  $('bSlider').onclick = () => { closeSheets(); openTimebar(true); };
  $('yardEdit').onclick = () => startYard(true); $('yardNew').onclick = () => startYard();
  $('yardDel').onclick = () => { deleteYard().then(() => { S.ground = 'black'; saveSettings(); syncControls(); mark(); toast(t('Your horizon was deleted.')); }); };
  $('bHide').onclick = () => setUi(false);
  $('showui').onclick = () => setUi(true);
  $('bFull').onclick = goFullscreen;
  $('bTonight').onclick = () => { openSheet('tonight'); if ($('tonight').classList.contains('open')) openTonight(); };
  $('bGuide').onclick = () => { closeSheets(); startGuide(); };
  $('bCompassHelp').onclick = openCompassHelp;
  $('hud').onclick = () => openTimebar(!TB.open);
  wireTimebar();
  $('lang').onchange = () => setLanguage($('lang').value);
  $('zin').onclick = () => zoomBy(1 / 1.6);
  $('zout').onclick = () => zoomBy(1.6);
  for (const x of document.querySelectorAll('[data-close]')) x.onclick = closeSheets;
  $('infoX').onclick = hideInfo;
  $('iClose').onclick = () => { const sel = st.infoObj && st.infoObj.sel; if (sel && sel.kind === 'dso' && sel.o.photo) { setTarget(st.infoObj); photoCloseUp(sel.o); } else issCloseUp(); };
  $('iGo').onclick = () => { if (st.infoObj) { goTo(st.infoObj.dirFn); hideInfo(); } };
  $('iTrack').onclick = () => {
    if (!st.infoObj) return;
    if (st.target && st.target.key === st.infoObj.key) { hideInfo(); clearTarget(true); return; }
    setTarget(st.infoObj); hideInfo();
    toast(t('Follow the arrow to find {name}. Tap it again, or the × above, to remove the highlight.', { name: st.target.name }), 4200);
  };
  $('tgtX').onclick = () => clearTarget(true);
  $('tgtName').onclick = () => { if (st.target && st.mode === 'drag') goTo(st.target.dir.bind(null)); };
  for (const b of document.querySelectorAll('[data-dt]')) b.onclick = () => setTimeOffset(st.timeOffset + +b.dataset.dt);
  $('now').onclick = () => setTimeOffset(0);
  $('when').onchange = () => { const d = new Date($('when').value); if (!isNaN(d)) setTimeOffset(d.getTime() - Date.now()); };
  $('gps').onclick = () => requestGps(false);
  $('setLoc').onclick = () => { const a = parseFloat($('lat').value), o = parseFloat($('lon').value); if (isFinite(a) && isFinite(o)) setLoc(a, o, 'manual'); };
  $('reset').onclick = () => { menu.change(() => Object.assign(S, DEFAULTS), 'camera'); toast(t('All settings are back to the start. Tap Undo to change your mind.')); };
  $('q').oninput = () => search($('q').value);
  // Enter (the keyboard's Search key) puts the keyboard away and goes to the top result
  $('q').onkeydown = e => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); $('q').blur();
    $('results').querySelector('button')?.click();
  };
  // scrolling the results also puts the keyboard away, so the whole list can be seen
  $('results').addEventListener('touchmove', () => { if (document.activeElement === $('q')) $('q').blur(); }, { passive: true });
  // the height left above the on-screen keyboard, where the browser reports it
  if (window.visualViewport) {
    const vv = window.visualViewport, fit = () => document.documentElement.style.setProperty('--vvh', Math.round(vv.height) + 'px');
    vv.addEventListener('resize', fit); fit();
  }
  const ov = $('ov');
  ov.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  ov.addEventListener('wheel', e => { e.preventDefault(); zoomBy(Math.exp(e.deltaY * 0.0015)); }, { passive: false });
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || yardOpen()) return;
    const s = st.fov / 20;
    if (e.key === 'ArrowLeft') st.az -= s; else if (e.key === 'ArrowRight') st.az += s;
    else if (e.key === 'ArrowUp') st.alt = clamp(st.alt + s, -1.57, 1.57); else if (e.key === 'ArrowDown') st.alt = clamp(st.alt - s, -1.57, 1.57);
    else if (e.key === '+' || e.key === '=') zoomBy(1 / 1.3); else if (e.key === '-') zoomBy(1.3);
    else if (e.key === 'h') setUi(!st.uiVisible); else if (e.key === 'Escape') { if (!menu.closeQuick()) closeSheets(); hideInfo(); endGuide(); }
    else if (e.key === 't') openTimebar(!TB.open);
    else return;
    mark();
  });
  window.addEventListener('resize', () => { resize(); fitTopBar(); });
  screen.orientation?.addEventListener?.('change', () => { st.follow.smooth = null; resize(); });
  document.addEventListener('gesturestart', e => e.preventDefault());
  // pointing-at readout in follow mode
  setInterval(() => {
    const el = $('point');
    if (st.mode !== 'follow' || !st.uiVisible || !st.sky) { el.style.display = 'none'; return; }
    const sel = pick(st.w / 2, st.h / 2, 26);
    if (!sel || sel.kind === 'cons') { el.style.display = 'none'; return; }
    const name = sel.kind === 'sat' ? (sel.o.train ? sel.o.train.name : sel.o.label) : sel.kind === 'body' ? t(sel.o.name) : sel.kind === 'dso' ? sel.o.label : (D.stars.meta.get(sel.i)?.name || D.stars.meta.get(sel.i)?.desig);
    if (!name) { el.style.display = 'none'; return; }
    el.textContent = name; el.style.display = 'block';
  }, 400);
}

// ---------------- rocket launches in the sky ----------------
const LV = new Map(); // launch id -> { key, vis, pts }
function launchData(l) {
  const key = l.net + '|' + st.loc.lat.toFixed(3) + ',' + st.loc.lon.toFixed(3);
  let c = LV.get(l.id);
  if (!c || c.key !== key) {
    const obs = observer(st.loc.lat, st.loc.lon);
    const vis = launchVisibility(l, st.loc, ms => sunAltAt(ms, obs));
    c = { key, vis, pts: vis ? vis.track : launchTrack(l, st.loc) };
    LV.set(l.id, c);
  }
  return c;
}
const launchVis = l => launchData(l).vis;
// where to look for the rocket: where it is now during the flight, otherwise where it first clears the horizon
function launchEnu(l) {
  const { pts, vis } = launchData(l), ms = now().getTime();
  if (ms > pts[0].t && ms < pts[pts.length - 1].t) {
    const i = pts.findIndex(q => q.t > ms), a = pts[i - 1], b = pts[i], f = (ms - a.t) / (b.t - a.t);
    const e = norm(a.enu.map((x, j) => x + (b.enu[j] - x) * f));
    if (e[2] > -0.02) return e;
  }
  if (vis) { const q = pts.find(p => p.alt > Math.min(8, vis.best.alt * 0.6)) || vis.best; return q.enu; }
  return pts[pts.length - 1].enu;
}
const launchDirFn = l => sky => mvec(mT(sky.toEnu), launchEnu(l));
const tPlus = q => 'T+' + Math.round(q.s / 60) + ' min';
function launchTracks(ms) {
  const list = [];
  if (st.launch) list.push(st.launch);
  if (S.launches && LCH.list.length) for (const l of LCH.list) {
    if (l === st.launch || !timeKnown(l) || ms < l.net - 30 * MIN || ms > l.net + 12 * MIN || !launchVis(l)) continue;
    list.push(l);
    if (!st.launchSeen.has(l.id) && Math.abs(st.timeOffset) < MIN) {
      st.launchSeen.add(l.id);
      const v = launchVis(l);
      toast(t('Rocket launch {when}: {name}. {vis}', { when: ms < l.net ? t('in {m} min', { m: Math.round((l.net - ms) / MIN) }) : t('under way'), name: `${l.rocket} · ${l.mission || l.name}`, vis: v.text }), 9000,
        () => showThing({ launch: l, name: l.mission || l.name, fov: 100 }));
    }
  }
  st.rocketUp = list.some(l => ms > l.net - 60e3 && ms < l.net + 12 * MIN);
  return list.map(l => ({ pts: launchData(l).pts, now: ms, fmt: tPlus, allLit: true, name: `${l.rocket.replace(/ Block 5$/, '')} · ${l.mission || l.name}` }));
}

// Tonight screen asks the sky to show something: a planet, satellite, launch or event direction, maybe at another time
function showThing(o) {
  backToEarth(); closeSheets(); hideInfo();
  if (o.time != null) {
    setTimeOffset(o.time - Date.now());
    openTimebar(true);
  }
  st.sky = computeSky(now(), st.loc.lat, st.loc.lon);
  let sel;
  if (o.sat) sel = { kind: 'sat', o: o.sat };
  else if (o.launch) { st.launch = o.launch; sel = { kind: 'launch', o: o.launch }; }
  else if (o.body) sel = { kind: 'body', o: st.sky.bodies.find(b => b.id === o.body) };
  else if (o.dirFn) sel = { kind: 'event', name: o.name || '', dirFn: o.dirFn };
  if (!sel) return;
  const info = objInfo(sel);
  if (o.name && sel.kind !== 'launch' && sel.kind !== 'sat') info.name = o.name;
  setTarget(info);
  if (st.mode === 'drag') goTo(info.dirFn, o.fov ? Math.min(o.fov, 120) * D2R : null);
  if (sel.kind === 'launch' || sel.kind === 'sat') setTimeout(() => showInfo(sel), 950);
  else toast(st.mode === 'drag' ? info.name : t('Follow the arrow to find {name}.', { name: info.name }), 3500);
  mark();
}

// ---------------- time travel ----------------
const SPEEDS = [[60, '1 min/s'], [600, '10 min/s'], [3600, '1 h/s'], [86400, '1 day/s']];
const TB = { open: false, base: 0, play: 0, speed: 1, shown: 0 };
function setTimeOffset(off) {
  st.timeOffset = Math.abs(off) < 30e3 ? 0 : off;
  syncWhen(); syncTimebar(); mark();
}
function openTimebar(on) {
  TB.open = on;
  $('timebar').hidden = !on;
  document.body.classList.toggle('tb', on);
  if (on) { TB.base = Math.round(now().getTime() / MIN) * MIN; syncTimebar(); } else setPlay(0);
}
function setPlay(dir) {
  TB.play = dir;
  $('tbPlay').setAttribute('aria-pressed', String(dir > 0)); $('tbRev').setAttribute('aria-pressed', String(dir < 0));
  $('tbPlay').innerHTML = dir > 0 ? '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>' : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5v14l11-7Z"/></svg>';
  $('tbPlay').setAttribute('aria-label', dir > 0 ? t('Pause') : t('Play'));
  if (!dir) syncTimebar();
}
function syncTimebar() {
  if (!TB.open) return;
  const ms = now().getTime();
  let v = (ms - TB.base) / MIN;
  if (v < -720 || v > 720) { TB.base = ms; v = 0; }
  const r = $('tbRange'); if (document.activeElement !== r || TB.play) r.value = v;
  const d = new Date(ms);
  $('tbLabel').textContent = `${fmtDay(d)} · ${fmtTime(d)}`;
  const off = st.timeOffset, a = Math.abs(off), o = $('tbOff');
  o.className = a < MIN ? '' : 'off';
  o.textContent = a < MIN ? t('Now') : (off > 0 ? '+' : '−') + (a >= 2 * DAY ? Math.round(a / DAY) + ' ' + t('days') : a >= HOUR ? Math.floor(a / HOUR) + ' h ' + Math.round((a % HOUR) / MIN) + ' min' : Math.round(a / MIN) + ' min') + ' ' + t('from now');
  const ticks = $('tbTicks'), labels = [-12, -6, 0, 6, 12].map(h => fmtTime(new Date(TB.base + h * HOUR)));
  if (ticks.dataset.k !== labels.join()) { ticks.dataset.k = labels.join(); ticks.replaceChildren(...labels.map(s => { const e = document.createElement('span'); e.textContent = s; return e; })); }
  $('tbSpeed').textContent = SPEEDS[TB.speed][1];
}
function wireTimebar() {
  $('tbRange').oninput = () => { setPlay(0); setTimeOffset(TB.base + +$('tbRange').value * MIN - Date.now()); };
  $('tbBack').onclick = () => { TB.base -= DAY; setTimeOffset(st.timeOffset - DAY); };
  $('tbFwd').onclick = () => { TB.base += DAY; setTimeOffset(st.timeOffset + DAY); };
  $('tbNow').onclick = () => { setPlay(0); setTimeOffset(0); TB.base = Math.round(Date.now() / MIN) * MIN; syncTimebar(); };
  $('tbPlay').onclick = () => setPlay(TB.play > 0 ? 0 : 1);
  $('tbRev').onclick = () => setPlay(TB.play < 0 ? 0 : -1);
  $('tbSpeed').onclick = () => { TB.speed = (TB.speed + 1) % SPEEDS.length; syncTimebar(); };
  $('tbX').onclick = () => openTimebar(false);
}

// ---------------- first-run guide ----------------
let G = null;
function guideSteps() {
  const touch = matchMedia('(pointer: coarse)').matches;
  return [
    { title: t('Welcome to Night Sky'), text: st.mode === 'follow' ? t('Hold your phone up to the sky and the map follows it. Pinch to zoom in and out.') : touch ? t('Drag to look around the sky and pinch to zoom in and out.') : t('Drag to look around the sky and scroll to zoom in and out.') },
    { el: '#mode', title: t('Point or drag'), text: t('Point: the sky follows your phone. Drag: move it with your finger.') },
    { title: t('Tap anything'), text: t('Tap a star, planet, satellite or constellation to see what it is. Tap a highlighted object again to remove the highlight.') },
    { el: '#bTonight', title: t('Tonight'), text: t('What’s up tonight, space station passes, rocket launches, meteor showers and eclipses, with alerts so you don’t miss them.') },
    { el: '#bSearch', title: t('Find'), text: t('Search for any planet, star, galaxy or satellite, and an arrow guides you to it.') },
    { el: '#bLayers', title: t('Layers'), text: t('Change how the sky looks, choose the ground you stand on, or press and hold anything in the sky to adjust just that.') },
    { el: '#hud', title: t('Time travel'), text: t('Tap the date and time to slide through the night, or play the sky forwards and backwards.') },
    { el: '#bHide', title: t('Just the sky'), text: t('Hide the controls for a clean full-screen view. Double-tap the sky to bring them back.') },
  ];
}
function startGuide() {
  G = { i: 0, steps: guideSteps() };
  $('guide').hidden = false;
  $('gDots').replaceChildren(...G.steps.map(() => document.createElement('i')));
  showGuideStep();
}
function showGuideStep() {
  const s = G.steps[G.i], ring = $('gRing'), card = $('gCard');
  $('gTitle').textContent = s.title; $('gText').textContent = s.text;
  [...$('gDots').children].forEach((d, i) => d.classList.toggle('on', i === G.i));
  $('gNext').textContent = G.i === G.steps.length - 1 ? t('Done') : t('Next');
  const el = s.el && document.querySelector(s.el);
  const r = el && el.offsetParent !== null ? el.getBoundingClientRect() : null;
  if (r) {
    const pad = 6;
    Object.assign(ring.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + 2 * pad + 'px', height: r.height + 2 * pad + 'px', borderWidth: '2px' });
    const ch = card.offsetHeight || 170;
    card.style.top = (r.top + r.height / 2 < innerHeight / 2 ? r.bottom + 20 : Math.max(10, r.top - ch - 20)) + 'px';
  } else {
    Object.assign(ring.style, { left: innerWidth / 2 + 'px', top: innerHeight / 2 + 'px', width: 0, height: 0, borderWidth: 0 });
    card.style.top = Math.max(10, innerHeight / 2 - (card.offsetHeight || 170) / 2) + 'px';
  }
}
function endGuide() { if (!G) return; G = null; $('guide').hidden = true; store.set('guided', true); }
$('gNext').onclick = () => { if (++G.i >= G.steps.length) endGuide(); else showGuideStep(); };
$('gSkip').onclick = endGuide;

// ---------------- compass help ----------------
let chTimer = null;
function openCompassHelp() {
  openSheet('compassHelp');
  clearInterval(chTimer);
  const upd = () => {
    if (!$('compassHelp').classList.contains('open')) { clearInterval(chTimer); return; }
    const f = st.follow, el = $('chStatus'), live = performance.now() - f.lastEvent < 2000;
    const parts = [];
    if (!live) parts.push(t('Switch to Point mode to use the compass.'));
    else if (typeof f.acc === 'number') parts.push(f.acc < 0 ? t('Compass: not calibrated yet. Try the figure-eight.') : t('Compass accuracy: ±{d}° ({q}).', { d: Math.round(f.acc), q: f.acc <= 15 ? t('good') : f.acc <= 30 ? t('fair') : t('poor, try the figure-eight') }));
    else parts.push(f.absolute ? t('Compass: working.') : t('This browser gives no compass heading, so use the heading correction.'));
    parts.push(t('Magnetic declination here: {d}°, corrected automatically.', { d: (st.decl >= 0 ? '+' : '') + (st.decl || 0).toFixed(1) }));
    el.textContent = parts.join(' ');
  };
  upd(); chTimer = setInterval(upd, 700);
}
// suggest calibrating when the phone reports a poor compass in pointing mode
setInterval(() => {
  const f = st.follow;
  if (st.mode !== 'follow' || f.helpShown || typeof f.acc !== 'number') { f.poor = 0; return; }
  f.poor = (f.acc < 0 || f.acc > 30) ? (f.poor || 0) + 1 : 0;
  if (f.poor >= 4) { f.helpShown = true; toast(t('Your compass needs calibrating. Tap for help.'), 8000, openCompassHelp); }
}, 1000);

// ---------------- language ----------------
async function setLanguage(code) {
  await loadLang(code).catch(() => {});
  store.set('lang', code);
  translatePage(); fitTopBar();
  tonightState.eventsKey = null; // event titles are worded when they are worked out
  menu.build(); syncControls(); index = null;
  if ($('tonight').classList.contains('open')) renderTonight();
  if (st.infoObj) showInfo(st.infoObj.sel);
  mark();
}
// long words for Point / Drag (in some languages) don't fit beside the buttons on a narrow phone: show just the icons then
function fitTopBar() {
  const top = document.querySelector('.top'), seg = $('mode');
  seg.classList.remove('compact');
  const need = seg.scrollWidth + document.querySelector('.tools').scrollWidth + 8;
  if (need > top.clientWidth) seg.classList.add('compact');
}
function buildLangMenu() {
  $('lang').replaceChildren(...LANG_NAMES.map(([c, n]) => { const o = document.createElement('option'); o.value = c; o.textContent = n; return o; }));
  $('lang').value = getLang();
}

// ---------------- boot ----------------
// test hook: ?debug exposes the state for automated screenshots
if (new URLSearchParams(location.search).has('debug')) window.__sky = { menu, setGround, openMenu, pressAndHold, skyAt, st, S, D, mark, goTo, syncControls, saveSettings, showThing, setTimeOffset, openTimebar, startGuide, openCompassHelp, setLanguage, issCloseUp, zoomBy, LCH, get R() { return R; } };
async function boot() {
  const bar = $('bar'), prog = $('prog');
  try { R = new Renderer($('sky')); }
  catch (err) { prog.textContent = t('Sorry, this device can’t run the 3D sky ({e})', { e: err.message }); return; }
  resize();
  const lang = store.get('lang', guessLang());
  if (lang !== 'en') await loadLang(lang).catch(() => {});
  translatePage(); buildLangMenu(); fitTopBar();
  if (!SKIES.some(a => a.id === S.sky)) S.sky = '';
  if (!LANDSCAPES.some(a => a.id === S.ground)) S.ground = S.ground ? 'black' : '';
  await initYard({ t, toast, skyAt: () => computeSky(now(), st.loc.lat, st.loc.lon), follow: () => enableFollow(true), camera: on => { S.camera = on; return setCamera(on).then(() => !!camStream); }, video: () => $('cam'), live: () => st.mode === 'follow' && performance.now() - st.follow.lastEvent < 1500, inFrame,
    done(saved) { if (saved) { st.want = null; R.landscape(mark).want = ''; S.ground = 'mine'; saveSettings(); toast(t('Saved. That’s your horizon now.')); } syncControls(); mark(); } }).catch(() => {});
  menu.build(); wireUi(); syncControls();
  initTonight({ now, loc: () => st.loc, show: showThing, toast, loadSats, resetTime: () => { setTimeOffset(0); openTimebar(false); } });
  // a notification or widget tap can arrive while the sky data is still loading: keep it until the app can start
  let startApp = null, pendingTab = null;
  const openFromOutside = tab => {
    if (!startApp) pendingTab = tab;
    else if ($('splash') && !$('splash').classList.contains('gone')) startApp(false, tab);
    else showTonightTab(tab);
  };
  const alertTab = r => r.kind === 'launch' ? 'launches' : r.kind === 'pass' ? 'passes' : 'events';
  initAlerts(r => toast(r.title + (r.body ? ' — ' + r.body : ''), 10000, () => showTonightTab(alertTab(r))),
    r => openFromOutside(alertTab(r)));
  let got = 0; const total = 4.9e6;
  const onBytes = n => { got += n; bar.style.width = Math.min(100, got / total * 100) + '%'; };
  const [a, cons, bounds, dso, mw, moon] = await Promise.all([
    fetchText('data/stars-a.csv', onBytes), fetchText('data/constellations.json', onBytes).then(JSON.parse),
    fetchText('data/bounds.json', onBytes).then(JSON.parse), fetchText('data/dso.json', onBytes).then(JSON.parse),
    loadImage('img/milkyway.webp'), loadImage('img/moon.jpg'),
  ]).catch(err => { prog.textContent = t('Couldn’t load sky data: {e}', { e: err.message }); throw err; });
  parseStars(a, D.stars);
  D.western = D.cons = prepConstellations(cons);
  consByAbbr = Object.fromEntries(D.cons.map(c => [c.id, c]));
  for (const c of D.cons) c.r = figureRadius(c.segs, c.v);
  D.ast = ASTERISMS.map(a => {
    const segs = a.lines.map(l => l.map(([ra, de]) => vec(ra, de)));
    const v = norm(segs.flat().reduce((m, u) => [m[0] + u[0], m[1] + u[1], m[2] + u[2]], [0, 0, 0]));
    return { ...a, segs, v, r: figureRadius(segs, v) };
  });
  D.bounds = prepBounds(bounds);
  D.dso = prepDso(dso);
  syncSky();
  R.setDso(D.dso.filter(o => o.si > 0));
  R.photoLayer(mark).load('art/photos/').then(list => { D.photos = list; for (const p of list) for (const id of p.for || []) { const o = D.dso.find(o => o.id === id); if (o && !(o.photo && o.photo.wide < p.wide)) o.photo = p; }
    for (const p of list) { const near = Math.cos(p.wide * 0.42); p.hides = D.dso.filter(o => (p.for || []).includes(o.id) || (o.group !== 'clusters' && o.ar < p.wide && dot(o.v, p.v) > near)).map(o => o.id); } }).catch(() => {}); // the drawn glows a photo replaces
  R.setImage('mw', mw, true); R.setImage('moon', moon, true);
  setTimeout(() => loadImage('img/milkyway-band.webp').then(i => { R.setImage('band', i, true); mark(); }).catch(() => {}), 1500); // the sharper strip along the Milky Way
  R.setStars(D.stars.pos.subarray(0, D.stars.n * 3), D.stars.mag.subarray(0, D.stars.n), D.stars.col.subarray(0, D.stars.n * 3));
  prog.textContent = t('Ready. Loading fainter stars in the background…');
  const hasTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  $('goPoint').disabled = false; $('goDrag').disabled = false;
  if (!hasTouch) { $('goPoint').style.display = 'none'; $('goDrag').textContent = t('Start'); $('goDrag').classList.add('pri'); }
  const start = async (follow, tab = deepTab) => {
    $('splash').classList.add('gone');
    setTimeout(() => $('splash').remove(), 600);
    if (follow) enableFollow(true);
    keepAwake();
    if (st.loc.src !== 'manual') requestGps(true);
    if (hasTouch && !inFrame && document.documentElement.requestFullscreen && !/iP(hone|ad|od)/.test(navigator.userAgent)) document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    if (tab) { setTimeout(() => showTonightTab(tab), 400); return; }
    if (!store.get('guided', false)) setTimeout(startGuide, 900);
    else setTimeout(() => toast(follow ? t('Hold your phone up to the sky. Pinch to zoom, tap anything to identify it.') : t('Drag to look around, pinch to zoom, tap anything to identify it.'), 5000), 700);
  };
  // opened from a notification or a home-screen shortcut: go straight to the Tonight screen
  const deepTab = new URLSearchParams(location.search).get('tonight');
  $('goPoint').onclick = () => start(true);
  $('goDrag').onclick = () => start(false);
  startApp = start;
  if (deepTab || pendingTab) start(false, deepTab || pendingTab);
  // store apps: a tap on the home-screen widget opens nightsky://tonight (or nightsky://tonight/passes etc.)
  const capApp = window.Capacitor?.Plugins?.App;
  if (capApp) {
    const onLink = url => {
      const m = /^nightsky:\/\/tonight\/?(\w+)?/.exec(url || '');
      if (m) openFromOutside(m[1] || 'sky');
    };
    capApp.addListener('appUrlOpen', e => onLink(e.url));
    capApp.getLaunchUrl?.().then(r => r && onLink(r.url)).catch(() => {});
  }
  requestAnimationFrame(loop);
  st.booted = true;
  const widgets = () => updateWidgets(st.loc);
  if (S.sats) loadSats().then(() => refreshAutoAlerts()).then(widgets);
  setTimeout(() => getLaunches().then(widgets), 2500);
  setInterval(() => refreshAutoAlerts(), 3 * HOUR);
  setInterval(widgets, 30 * MIN);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') widgets(); });
  // second half of the catalogue: fainter stars for deep zoom
  fetchText('data/stars-b.csv', onBytes).then(b => {
    parseStars(b, D.stars);
    R.setStars(D.stars.pos.subarray(0, D.stars.n * 3), D.stars.mag.subarray(0, D.stars.n), D.stars.col.subarray(0, D.stars.n * 3));
    if ($('prog')) $('prog').textContent = t('Ready');
    bar.style.width = '100%';
    mark();
  }).catch(() => {});
  window.nightSky = { st, S, mark, search, pick, showInfo }; // handy for debugging from the console
  if ('serviceWorker' in navigator && !inFrame && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
