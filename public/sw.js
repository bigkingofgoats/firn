// Firn map-file cache.
//
// Keeps map files on this device once they have been downloaded, so places you have already
// looked at (and every reload) load from disk instead of the network. Only map files are
// cached: the app's own code, the avalanche bulletin, weather and snow stations always come
// fresh from the network.
//
// Bump OWN_VERSION whenever the app's own map files (relief tiles, trees, buildings, lift
// models) are re-rendered, so devices drop their old copies.
const OWN_VERSION = 1
const OWN_CACHE = `firn-own-v${OWN_VERSION}`
const SWISSTOPO_CACHE = 'firn-swisstopo-v1'
const CACHES = [OWN_CACHE, SWISSTOPO_CACHE]

// swisstopo files change rarely; keep at most this many (oldest dropped first).
const SWISSTOPO_MAX = 60000

const scope = new URL(self.registration.scope)

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('firn-') && !CACHES.includes(name)) await caches.delete(name)
      }
      await self.clients.claim()
    })(),
  )
})

/** Which cache a request belongs in, if any. */
function cacheFor(url) {
  if (url.origin === scope.origin) {
    const path = url.pathname.slice(scope.pathname.length)
    // Map tiles, tree and building tiles, lift models and Cesium's own static files.
    if (/^(tiles|models|cesium)\//.test(path)) return OWN_CACHE
    return null
  }
  if (url.hostname === '3d.geo.admin.ch' || url.hostname === 'wmts.geo.admin.ch') return SWISSTOPO_CACHE
  return null
}

/** Small index-like files that may change between versions: show the copy, refresh it behind. */
function refreshBehind(url) {
  return /\.json$/.test(url.pathname)
}

let puts = 0

async function trim() {
  const cache = await caches.open(SWISSTOPO_CACHE)
  const keys = await cache.keys()
  const extra = keys.length - SWISSTOPO_MAX
  for (let i = 0; i < extra; i++) await cache.delete(keys[i])
}

async function store(cacheName, request, response) {
  if (!response || response.status !== 200 || response.type === 'opaque') return
  const cache = await caches.open(cacheName)
  await cache.put(request, response)
  if (cacheName === SWISSTOPO_CACHE && ++puts % 500 === 0) await trim()
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || request.headers.has('range')) return
  const url = new URL(request.url)
  const cacheName = cacheFor(url)
  if (!cacheName) return

  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName)
      const hit = await cache.match(request, { ignoreVary: true })
      const fromNetwork = fetch(request).then((response) => {
        const copy = response.clone()
        event.waitUntil(store(cacheName, request, copy).catch(() => {}))
        return response
      })
      if (hit) {
        if (refreshBehind(url)) event.waitUntil(fromNetwork.catch(() => {}))
        return hit
      }
      return fromNetwork
    })(),
  )
})
