const CACHE = 'siddhi-v9';
const STATIC = 'siddhi-static-v9';

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(STATIC).then((c) =>
      c.addAll(['/icons/icon-192.png', '/icons/icon-512.png', '/icons/favicon.png', '/icons/icon-maskable-192.png', '/manifest.json']).catch(() => {})
    )
  );
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== STATIC).map((k) => caches.delete(k))))
    ])
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method !== 'GET') return;
  if (/^\/(api|internal)\//.test(url.pathname)) return; // network-only, never cache

  const isHTML = e.request.mode === 'navigate' || /\.html$|^\/(app|internal)?\/?$/.test(url.pathname) || url.pathname.endsWith('/');
  if (isHTML) {
    e.respondWith(
      fetch(e.request).then((resp) => {
        if (resp && resp.ok) { const clone = resp.clone(); caches.open(CACHE).then((c) => c.put(e.request, clone)); }
        return resp;
      }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('/')))
    );
    return;
  }

  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((resp) => {
      if (resp && resp.ok && resp.type === 'basic') { const clone = resp.clone(); caches.open(STATIC).then((c) => c.put(e.request, clone)); }
      return resp;
    }).catch(() => caches.match('/')))
  );
});
