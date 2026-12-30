// Network first, so updates arrive; falls back to the saved copy when offline.
const CACHE = 'bwizybites-v21';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'core.js', 'cloud.js', 'pdf.js', 'vendor/jspdf.js', 'vendor/NotoSans-Regular.ttf', 'vendor/NotoSans-Bold.ttf', 'config.js', 'vendor/firebase-app.js', 'vendor/firebase-auth.js', 'vendor/firebase-firestore.js', 'logo.jpg', 'logo-round.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('bwizybites-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  // no-cache asks the server every time, so nobody keeps yesterday's app.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(async () => (await caches.match(e.request)) || Response.error()));
});
