// Minimal service worker: caches the app shell so the phone app opens fast from the Share menu.
const CACHE = 'hyst-v6';
const SHELL = ['./', 'index.html', 'app.js', 'vendor/peerjs.min.js', 'vendor/qrcode.js', 'relay.js', 'config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'fonts/archivo.woff2', 'fonts/vt323.woff2', 'fonts/bungee.woff2', 'fonts/permanent-marker.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (/\/(app|tv)$/.test(u.pathname) || u.pathname.startsWith('/media/')) return; // download redirects, videos
  // network first, so updates show up; cache as fallback
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./'))));
});
