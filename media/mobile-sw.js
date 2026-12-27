/* Keeps the page of Corral on the phone, so that it opens with the computer off. VERSION and FILES come before this
 * text (core/mobile.cjs): one cache per version, whole or not at all. The messages (/api/) are never kept. */
const CACHE = 'corral-' + VERSION;
self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll([...FILES, '/manifest.webmanifest']);
  const page = await fetch('/', { cache: 'no-store' });
  if (!page.ok) throw Error('page');
  await cache.put('/', page);
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('corral-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // forge.mjs is imported without its version by the modules of Corral
    if (url.pathname !== '/') return (await cache.match(e.request, { ignoreSearch: true })) || fetch(e.request);
    // the page: from the computer when it answers at once, else the one kept (a sleeping computer never refuses, it waits)
    const kept = await cache.match('/');
    const fresh = fetch(e.request, { cache: 'no-store' }).then(r => (r.ok ? r : Promise.reject(Error(r.status))));
    if (!kept) return fresh;
    fresh.catch(() => {});
    return Promise.race([fresh, new Promise((_, no) => setTimeout(no, 2500))]).catch(() => kept);
  })());
});
