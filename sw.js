const CACHE_NAME = 'mindhub-pwa-v19';
const STATIC_ASSETS = [
  './',
  './index.html',
  './style.css',
  './db.js',
  './zip-utils.js',
  './docx-utils.js',
  './migrations.js',
  './backup.js',
  './drive-sync.js',
  './audio-vault.js',
  './abbreviations.js',
  './dictionary.js',
  './stickers.js',
  './home.js',
  './mindgraph.js',
  './cometolive.js',
  './mindflow.js',
  './modules-stub.js',
  './main.js',
  './manifest.json',
  './icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      }).catch(() => {
        if (event.request.mode === 'navigate') return caches.match('./index.html');
      });
    })
  );
});
