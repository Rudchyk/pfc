/* global self, caches, fetch, Request, Response, URL */
// Bump the version whenever this worker or its offline document changes.
const CACHE_PREFIX = 'pfc-pwa-offline-';
const CACHE_NAME = CACHE_PREFIX + 'v1';
const OFFLINE = new URL('/pwa/offline.html', self.location.origin).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const response = await fetch(
        new Request(OFFLINE, {
          cache: 'reload',
          credentials: 'omit',
          redirect: 'error',
        }),
      );
      if (!response.ok || !(response.headers.get('content-type') ?? '').startsWith('text/html')) {
        throw new Error('Offline document unavailable');
      }
      const cache = await caches.open(CACHE_NAME);
      await cache.put(OFFLINE, response);
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  // No interception of mutations, RSC, API, static assets or third-party requests.
  if (
    request.method !== 'GET' ||
    request.mode !== 'navigate' ||
    url.origin !== self.location.origin ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/_next/') ||
    url.pathname.startsWith('/pwa/') ||
    url.pathname === '/sw.js'
  )
    return;
  event.respondWith(
    (async () => {
      try {
        return await fetch(request, { cache: 'no-store' });
      } catch {
        const cache = await caches.open(CACHE_NAME);
        return (
          (await cache.match(OFFLINE)) ??
          new Response('Немає з’єднання з мережею. Спробуйте знову.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
        );
      }
    })(),
  );
});
