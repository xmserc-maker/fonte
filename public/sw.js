// Service worker : l'app s'ouvre même sans réseau (pratique dans les salles en sous-sol).
// Coquille de l'app en cache ; l'API passe toujours par le réseau.
const VERSION = 'fonte-v2';
const SHELL = [
  '/', '/index.html', '/manifest.webmanifest', '/css/app.css',
  '/js/main.js', '/js/util.js', '/js/api.js', '/js/ui.js', '/js/charts.js', '/js/cards.js', '/js/workout.js',
  '/js/views-social.js', '/js/views-progress.js', '/js/views-chat.js', '/js/views-account.js', '/js/body.js', '/js/exinfo.js',
  '/icons/icon-192.png', '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api') || url.pathname === '/ws') return;
  // réseau d'abord (toujours la dernière version), cache en secours
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html')))
  );
});
