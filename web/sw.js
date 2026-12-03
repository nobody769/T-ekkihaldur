// Lets the app open like a normal app and keeps the big text-reading files on the phone.
const VERSION = '__BUILD__';
const SHELL = `shell-${VERSION}`;
const ENGINE = 'engine-v1';

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(['./', 'index.html', 'app.js', 'style.css', 'manifest.webmanifest', 'icon-192.png', 'apple-touch-icon.png'])).catch(() => {}));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== SHELL && k !== ENGINE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/models/') || url.pathname.includes('/ort/')) {
    // Text-reading engine + model: download once (~31 MB), then always from the phone.
    e.respondWith(caches.open(ENGINE).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // App files: newest from the internet when online, saved copy when offline.
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
