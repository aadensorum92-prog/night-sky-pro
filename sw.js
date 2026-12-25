// Offline support: cache the app and its data after the first visit.
// Only this app's own files (and its web font) are cached here. Live data such as satellite orbits and the
// launch schedule is fetched fresh, and the app keeps its own dated copy of it.
// The names start with night-sky-pro so that the first Night Sky app, which can be installed from the same site, keeps its own copy.
const CACHE = 'night-sky-pro-v42';
const UI = ['look-standard', 'look-eye', 'look-photo', 'look-story', 'look-clean', 'sky-greek', 'sky-zodiac', 'sky-chinese', 'ground-desert', 'ground-meadow', 'ground-lake', 'ground-forest', 'ground-beach', 'ground-city', 'ground-moon', 'ground-mars'].map(n => `img/ui/${n}.webp`);
const FILES = ['./', 'index.html', 'manifest.webmanifest',
  'js/app.js', 'js/astro.js', 'js/render.js', 'js/overlay.js', 'js/data.js', 'js/wmm.js', 'js/tz.js', 'js/horizon.js', 'js/i18n.js', 'js/menu.js', 'js/skylight.js', 'js/worlds.js', 'js/backyard.js',
  'js/lang/es.js', 'js/lang/fr.js', 'js/lang/de.js', 'js/lang/it.js', 'js/lang/pt.js', 'js/lang/ja.js', 'js/lang/zh.js',
  'js/art.js', 'js/iss.js', 'js/photos.js', 'js/landscape.js', 'js/asterisms.js', 'js/sgp4.js', 'js/satellites.js', 'js/satlayer.js', 'js/launches.js', 'js/events.js', 'js/alerts.js', 'js/tonight.js', 'js/widgets.js',
  'data/stars-a.csv', 'data/stars-b.csv', 'data/constellations.json', 'data/bounds.json', 'data/chinese.json', 'data/dso.json', 'art/photos/photos.json',
  'img/milkyway.webp', 'img/milkyway-band.webp', 'img/moon.jpg',
  ...UI, 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('night-sky-pro-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.origin !== location.origin && !/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return; // live data: straight to the network
  e.respondWith(caches.match(req, { ignoreSearch: req.mode === 'navigate' }).then(hit => {
    if (hit && /\/(art|img\/ground)\/.*\.webp$/.test(url.pathname)) return hit; // large pictures never change within a version: no need to fetch them again
    const net = fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});
// tapping an alert opens (or brings back) the app on the Tonight screen
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./?tonight=alerts');
  }));
});
