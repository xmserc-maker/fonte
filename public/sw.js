// Service worker : l'app s'ouvre même sans réseau (pratique dans les salles en sous-sol).
// Coquille de l'app en cache ; les données (Supabase) passent toujours par le réseau.
const VERSION = 'fonte-v10';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'config.js', 'css/app.css', 'vendor/supabase.js',
  'js/main.js', 'js/util.js', 'js/api.js', 'js/backend.js', 'js/ui.js', 'js/charts.js', 'js/cards.js', 'js/workout.js',
  'js/views-social.js', 'js/views-progress.js', 'js/views-chat.js', 'js/views-account.js', 'js/body.js', 'js/exinfo.js',
  'js/share.js', 'js/programs.js', 'js/importer.js', 'js/bodyscan.js',
  'icons/icon-192.png', 'icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/local/') || url.pathname.includes('/vendor/pglite/')) return; // mode local : pas de cache
  // réseau d'abord (toujours la dernière version), cache en secours
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});

// Clic sur une notification (fin de repos) : revenir dans l'app
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('./'))));
});
