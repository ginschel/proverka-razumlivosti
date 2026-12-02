const BUILD_ID = __BUILD_ID__
const CACHE_PREFIX = 'proverka:' + self.registration.scope + ':'
const CACHE_NAME = CACHE_PREFIX + BUILD_ID
const ASSETS = __ASSETS__
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS.map(path => new URL(path, self.registration.scope).href)))) })
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name)
    await self.clients.claim()
  })())
})
self.addEventListener('message', event => { if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting() })
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  // Keep the installed app shell internally consistent until the user accepts
  // an update. GitHub requests remain network-only and are never cached here.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME)
    const key = event.request.mode === 'navigate' ? new URL('index.html', self.registration.scope).href : event.request
    return await cache.match(key, { ignoreSearch: true }) || fetch(event.request)
  })())
})
