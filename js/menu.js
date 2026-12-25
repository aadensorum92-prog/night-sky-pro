// The layers and settings menu: five tabs, one row per layer, picture tiles, one-tap looks, undo, and the small
// card that opens when something in the sky is pressed and held.
import { t } from './i18n.js';
import { LANDSCAPES } from './landscape.js';
import { ART_MODES } from './art.js';
import { darkName } from './skylight.js';

const $ = id => document.getElementById(id);
const NONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M6 18 18 6"/></svg>';
const PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';

// what a look changes; everything else stays as it is
const LOOK_BASE = { natural: false, dark: 1, milkyway: true, mw: 1.2, bright: 2, starSize: 1, faint: true, dso: true, planets: true, sats: true, lines: true, bounds: false, sky: '', artOpacity: 0.3, artColor: 0,
  nPlanets: true, nStars: true, nCons: true, nGalaxies: true, nNebulae: true, nClusters: true, nSats: true, compass: true, gridAltAz: false, gridEq: false };
export const LOOKS = [
  { id: 'standard', name: 'Standard', set: {} },
  { id: 'eye', name: 'Naked eye', set: { natural: true, dark: 0.74, mw: 0.9, bright: 1.2, faint: false, dso: false, lines: false, nCons: false, nGalaxies: false, nNebulae: false, nClusters: false, nStars: false } },
  { id: 'photo', name: 'Deep photo', set: { mw: 2.3, bright: 1.5, lines: false, nCons: false, nStars: false, nPlanets: false, nGalaxies: false, nNebulae: false, nClusters: false, nSats: false, compass: false } },
  { id: 'story', name: 'Storybook', set: { sky: 'greek', artOpacity: 0.42, mw: 1, nStars: false, nGalaxies: false, nNebulae: false, nClusters: false, nSats: false } },
  { id: 'clean', name: 'Clean', set: { lines: false, nCons: false, nStars: false, nPlanets: false, nGalaxies: false, nNebulae: false, nClusters: false, nSats: false, compass: false } },
];
const lookSettings = l => ({ ...LOOK_BASE, ...l.set });

export function createMenu(A) { // A: { S, changed(key), skies, yard, pickGround(id), toast }
  const { S } = A, undo = []; let tab = 'sky', quickHome = null, sliding = null;
  const snap = () => JSON.stringify(S);
  function remember(before) { if (undo[undo.length - 1] !== before) { undo.push(before); if (undo.length > 40) undo.shift(); } $('mUndo').hidden = false; }
  // run a change so that it can be undone
  function change(fn, key) { const b = snap(); fn(); if (snap() !== b) { remember(b); A.changed(key); } }

  function show(id) {
    tab = id;
    for (const b of $('mTabs').children) b.setAttribute('aria-selected', String(b.dataset.tab === id));
    for (const p of $('mBody').children) p.hidden = p.id !== 'mp-' + id;
    $('mTitle').textContent = $('mt-' + id).textContent.trim(); $('mBody').scrollTop = 0;
  }
  function tile(name, pic, on, click, svg) {
    const b = document.createElement('button'); b.className = 'tile'; b.setAttribute('aria-pressed', String(on));
    const p = document.createElement('i'); p.className = 'pic'; if (pic) p.style.backgroundImage = `url("${pic}")`; if (svg) p.innerHTML = svg;
    const s = document.createElement('span'); s.textContent = name; b.append(p, s); b.onclick = click; return b;
  }
  function build() {
    $('looks').replaceChildren(...LOOKS.map(l => { const b = tile(t(l.name), `img/ui/look-${l.id}.webp`, false, () => { change(() => Object.assign(S, lookSettings(l)), 'look'); }); b.dataset.look = l.id; return b; }));
    $('skies').replaceChildren(...[{ id: '', name: 'None' }, ...A.skies].map(a => { const b = tile(t(a.name), a.id && `img/ui/sky-${a.id}.webp`, false, () => change(() => { S.sky = a.id; }, 'sky'), a.id ? '' : NONE); b.dataset.sky = a.id; return b; }));
    const g = l => { const b = tile(t(l.name), l.id && !l.own && l.id !== 'black' ? `img/ui/ground-${l.id}.webp` : '', false, () => A.pickGround(l.id), l.id ? (l.own ? PLUS : '') : NONE); b.dataset.ground = l.id; return b; };
    $('grounds').replaceChildren(...[{ id: '', name: 'None' }, ...LANDSCAPES.filter(l => !l.world && !l.own)].map(g));
    $('worlds').replaceChildren(...LANDSCAPES.filter(l => l.world).map(g));
    $('ownGround').replaceChildren(...LANDSCAPES.filter(l => l.own).map(g));
    $('artColors').replaceChildren(...ART_MODES.map((m, i) => { const b = document.createElement('button'); b.className = 'chip'; b.textContent = t(m.name); b.style.setProperty('--sw', m.sw); b.onclick = () => change(() => { S.artColor = i; }, 'art'); return b; }));
    show(tab); sync();
  }
  const fmt = (k, v) => k === 'compassOffset' ? (v > 0 ? '+' : '') + v + '°' : k === 'camFov' ? v + '°' : k === 'groundOpacity' || k === 'artOpacity' ? Math.round(v * 100) + '%' : (+v).toFixed(2).replace(/\.?0+$/, '') + '×';
  function sync() {
    for (const c of document.querySelectorAll('.sw[data-k]')) c.setAttribute('aria-checked', String(!!S[c.dataset.k]));
    for (const c of document.querySelectorAll('.aa[data-k],.chip[data-k]')) c.setAttribute('aria-pressed', String(!!S[c.dataset.k]));
    for (const r of document.querySelectorAll('.lr[data-on]')) r.classList.toggle('off', !S[r.dataset.on]);
    for (const r of document.querySelectorAll('input[type=range][data-k]')) { if (document.activeElement !== r || !sliding) r.value = S[r.dataset.k]; const o = r.nextElementSibling; if (o && o.tagName === 'OUTPUT') o.textContent = fmt(r.dataset.k, S[r.dataset.k]); }
    $('darkName').textContent = t(darkName(S.dark));
    for (const b of $('skies').children) b.setAttribute('aria-pressed', String(b.dataset.sky === S.sky));
    for (const box of ['grounds', 'worlds', 'ownGround']) for (const b of $(box).children) b.setAttribute('aria-pressed', String(b.dataset.ground === S.ground));
    [...$('artColors').children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === S.artColor)));
    const now = LOOKS.find(l => { const s = lookSettings(l); return Object.keys(s).every(k => S[k] === s[k]); });
    for (const b of $('looks').children) b.setAttribute('aria-pressed', String(!!now && b.dataset.look === now.id));
    const y = A.yard(), own = $('ownGround').firstElementChild;
    if (own) { own.lastElementChild.textContent = t(y ? 'My backyard' : 'Make mine'); const p = own.firstElementChild; p.style.backgroundImage = y ? `url("${y.thumb}")` : ''; p.innerHTML = y ? '' : PLUS; }
    $('yardActs').hidden = !(y && S.ground === 'mine');
    const l = LANDSCAPES.find(a => a.id === S.ground); $('groundOpts').hidden = !l;
    $('groundCredit').textContent = !l ? '' : l.photo ? t('Photo: {who}, Poly Haven (public domain, CC0).', { who: l.photo }) : l.credit ? t(l.credit) : '';
  }

  // the card for one layer: its row is borrowed from the menu while the card is open
  function quick(layer) {
    closeQuick();
    const row = document.querySelector(`#mBody .lr[data-layer="${layer}"]`); if (!row) return false;
    quickHome = document.createComment('row'); row.before(quickHome); $('quickBody').append(row); $('quick').hidden = false; $('quick').dataset.tab = quickHome.parentNode.id.slice(3); return true;
  }
  function closeQuick() { if (!quickHome) return false; const row = $('quickBody').firstElementChild; quickHome.replaceWith(row); quickHome = null; $('quick').hidden = true; return true; }

  function wire() {
    for (const b of $('mTabs').children) b.onclick = () => show(b.dataset.tab);
    $('mTabs').addEventListener('keydown', e => { const i = [...$('mTabs').children].indexOf(document.activeElement), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (i >= 0 && d) { const n = $('mTabs').children[(i + d + 5) % 5]; n.focus(); show(n.dataset.tab); e.stopPropagation(); } });
    const flip = e => { const c = e.target.closest('.sw[data-k],.aa[data-k],.chip[data-k]'); if (!c) return; const k = c.dataset.k; change(() => { S[k] = !S[k]; }, k); };
    $('mBody').addEventListener('click', flip); $('quickBody').addEventListener('click', flip);
    for (const r of document.querySelectorAll('input[type=range][data-k]')) {
      r.oninput = () => { sliding ??= snap(); S[r.dataset.k] = +r.value; A.changed(r.dataset.k); };
      r.onchange = () => { if (sliding && sliding !== snap()) remember(sliding); sliding = null; sync(); };
    }
    $('mUndo').onclick = () => { const b = undo.pop(); if (b) { const old = JSON.parse(b); for (const k of Object.keys(S)) if (k !== 'camera') S[k] = old[k]; A.changed('undo'); } $('mUndo').hidden = !undo.length; };
    $('quickAll').onclick = () => { const id = $('quick').dataset.tab; closeQuick(); A.open(id); };
    $('quickDone').onclick = closeQuick;
    // drag the top of the menu up to see more of it, or down to close it
    const h = $('mHead'); let y0 = null;
    h.addEventListener('pointerdown', e => { if (!e.target.closest('button:not(.grab)')) { y0 = e.clientY; h.setPointerCapture(e.pointerId); } });
    h.addEventListener('pointerup', e => { if (y0 == null) return; const d = e.clientY - y0, el = $('layers'); y0 = null; if (d < -24) el.classList.add('tall2'); else if (d > 24) { if (el.classList.contains('tall2')) el.classList.remove('tall2'); else A.close(); } else el.classList.toggle('tall2'); });
    h.addEventListener('pointercancel', () => { y0 = null; });
    $('mGrab').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('layers').classList.toggle('tall2'); } });
  }
  return { build, sync, show, wire, quick, closeQuick, change, get tab() { return tab; }, get quickOpen() { return !!quickHome; } };
}
