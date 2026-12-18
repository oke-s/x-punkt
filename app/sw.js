// Service Worker: nur für Installierbarkeit und schnelleres Laden der App-Hülle.
// Network-first: immer die neueste Version, Cache nur als Rückfall. API-Aufrufe werden nie gecacht.
const CACHE = 'x-punkt-v19';
const KEEP = [CACHE, 'x-punkt-proofs']; // Beweisbilder überleben Deploys
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'admin.js',
  'api.js',
  'format.js',
  'emojis.js',
  'cache.js',
  'optimistic.js',
  'proofs.js',
  'reactions.js',
  'members.js',
  'invite.js',
  'news.js',
  'shareimage.js',
  'config.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    // no-cache: am HTTP-Cache vorbei (GitHub Pages: max-age=600), damit nach einem Deploy
    // nie alte und neue Module gemischt werden.
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
