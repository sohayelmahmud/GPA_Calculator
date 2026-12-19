const CACHE_NAME = 'studenthub-shell-v15';
const PAPERS_CACHE = 'studenthub-papers-v1';
const APP_SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icons/studenthub.svg',
  '/icons/studenthub-192.png',
  '/icons/studenthub-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith('studenthub-') && key !== CACHE_NAME && key !== PAPERS_CACHE).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  // Opened papers stay available offline (exam hall, no net).
  if (/^\/api\/studenthub\/papers\/\d+\/file$/.test(url.pathname)) {
    event.respondWith(
      caches.open(PAPERS_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        // Await the put: a fire-and-forget write can be lost if the
        // student closes the app right after opening the paper.
        if (response.ok) await cache.put(request, response.clone());
        return response;
      }),
    );
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.ok) {
            // Keep the offline shell pointing at the latest deploy:
            // without this, the cached index keeps referencing the
            // previous build's hashed assets after an update.
            const cache = await caches.open(CACHE_NAME);
            await cache.put('/', response.clone());
            if (url.pathname !== '/') {
              await cache.put(request, response.clone()).catch(() => {});
            }
          }
          return response;
        } catch {
          const cachedPage = await caches.match(request);
          return cachedPage ?? caches.match('/');
        }
      })(),
    );
    return;
  }

  // Stale-while-revalidate: serve cache instantly, but always refresh
  // it in the background so a broken deploy cannot stick forever.
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const network = fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
      return cachedResponse ?? network;
    }),
  );
});
