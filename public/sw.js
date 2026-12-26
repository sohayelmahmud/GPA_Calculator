const CACHE_NAME = 'studenthub-shell-v106';
const PAPERS_CACHE = 'studenthub-papers-v1';
const MATERIALS_CACHE = 'studenthub-materials-v1';
// Opened papers stay available offline, but the cache is bounded:
// at most this many papers, oldest evicted first. The whole cache
// is kept across guest -> login (public catalogue PDFs) and deleted
// on logout or an account-to-account switch (activeAccount.ts), so
// papers opened by one account never linger for the next account on
// a shared phone.
const PAPERS_CACHE_MAX = 20;
const APP_SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icons/studenthub.svg',
  '/icons/studenthub-192.png',
  '/icons/studenthub-512.png',
];

self.addEventListener('install', (event) => {
  // Cache each shell asset independently: one missing icon must not
  // fail the whole install (cache.addAll is all-or-nothing).
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(APP_SHELL.map((path) => cache.add(path))),
    ),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith('studenthub-') && key !== CACHE_NAME && key !== PAPERS_CACHE && key !== MATERIALS_CACHE).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

async function trimPapersCache(cache) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - PAPERS_CACHE_MAX))) {
    await cache.delete(key);
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  // Opened papers stay available offline (exam hall, no net).
  // Thumbnail fetches are no-store: scrolling past a paper must not
  // permanently cache its full PDF.
  const isPaperFile = /^\/api\/studenthub\/papers\/\d+\/file$/.test(url.pathname);
  const isMaterialFile = /^\/api\/materials\/\d+\/file$/.test(url.pathname);
  if ((isPaperFile || isMaterialFile) && request.cache !== 'no-store') {
    event.respondWith(
      caches.open(isMaterialFile ? MATERIALS_CACHE : PAPERS_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) {
          // Best-effort: a quota failure must never reject an
          // otherwise successful paper fetch.
          try {
            await cache.put(request, response.clone());
            await trimPapersCache(cache);
          } catch {
            try {
              const keys = await cache.keys();
              for (const key of keys.slice(0, Math.ceil(keys.length / 2))) {
                await cache.delete(key);
              }
              await cache.put(request, response.clone());
              await trimPapersCache(cache);
            } catch { /* offline copy is a bonus, not a requirement */ }
          }
        }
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
          // Keep the offline shell pointing at the latest deploy,
          // but only cache a recognizable app shell: maintenance,
          // login or error HTML must not poison '/' offline.
          if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) {
            const html = await response.clone().text().catch(() => '');
            if (html.includes('id="root"') && html.includes('/assets/')) {
              const cache = await caches.open(CACHE_NAME);
              await cache.put('/', response.clone()).catch(() => {});
            }
          }
          return response;
        } catch {
          return caches.match('/');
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
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      });
      return cachedResponse ?? network;
    }),
  );
});
