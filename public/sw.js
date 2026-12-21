// Firn map-file cache.
//
// Keeps map files on this device once they have been downloaded, so places you have already
// looked at (and every reload) load from disk instead of the network. Only map files are
// cached: the app's own code, the avalanche bulletin, weather and snow stations always come
// fresh from the network.
//
// Bump OWN_VERSION whenever the app's own map files (relief tiles, trees, buildings, lift
// models) are re-rendered, so devices drop their old copies.
const OWN_VERSION = 11
const OWN_CACHE = `firn-own-v${OWN_VERSION}`
const META_CACHE = 'firn-meta'
const META_KEY = '/__firn-swisstopo-state'

// swisstopo files are kept in batches of this many. When a batch is full a new one starts and
// the batch before the previous one is dropped whole, so at most about twice this many are
// kept. (A large cache cannot be listed or trimmed file by file: the browser refuses.)
const SWISSTOPO_BATCH = 30000
const SWISSTOPO_PREFIX = 'firn-swisstopo-g'

const scope = new URL(self.registration.scope)

/** Which batch new swisstopo files go into, and how full it is. */
let state
async function getState() {
  if (state) return state
  try {
    const hit = await (await caches.open(META_CACHE)).match(META_KEY)
    state = hit ? await hit.json() : { gen: 1, count: 0 }
  } catch {
    state = { gen: 1, count: 0 }
  }
  return state
}
let saveTimer = 0
function saveState() {
  if (saveTimer) return
  saveTimer = setTimeout(async () => {
    saveTimer = 0
    const cache = await caches.open(META_CACHE)
    await cache.put(META_KEY, new Response(JSON.stringify(state), { headers: { 'content-type': 'application/json' } }))
  }, 2000)
}

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const { gen } = await getState()
      const keep = new Set([OWN_CACHE, META_CACHE, SWISSTOPO_PREFIX + gen, SWISSTOPO_PREFIX + (gen - 1)])
      for (const name of await caches.keys()) {
        if (name.startsWith('firn-') && !keep.has(name)) await caches.delete(name)
      }
      await self.clients.claim()
    })(),
  )
})

/** 'own', 'swisstopo' or null (not cached). */
function kindOf(url) {
  if (url.origin === scope.origin) {
    const path = url.pathname.slice(scope.pathname.length)
    // Map tiles, tree and building tiles, lift models and Cesium's own static files.
    if (/^(tiles|models|cesium)\//.test(path)) return 'own'
    return null
  }
  if (url.hostname === '3d.geo.admin.ch' || url.hostname === 'wmts.geo.admin.ch') return 'swisstopo'
  return null
}

/** Small index-like files that may change between versions: show the copy, refresh it behind. */
function refreshBehind(url) {
  return /\.json$/.test(url.pathname)
}

async function lookup(kind, request) {
  if (kind === 'own') return (await caches.open(OWN_CACHE)).match(request, { ignoreVary: true })
  const { gen } = await getState()
  for (const g of [gen, gen - 1]) {
    const hit = await (await caches.open(SWISSTOPO_PREFIX + g)).match(request, { ignoreVary: true })
    if (hit) return hit
  }
  return undefined
}

async function store(kind, request, response) {
  if (!response || response.status !== 200 || response.type === 'opaque') return
  if (kind === 'own') return (await caches.open(OWN_CACHE)).put(request, response)
  const s = await getState()
  await (await caches.open(SWISSTOPO_PREFIX + s.gen)).put(request, response)
  if (++s.count >= SWISSTOPO_BATCH) {
    s.gen++
    s.count = 0
    await caches.delete(SWISSTOPO_PREFIX + (s.gen - 2))
  }
  saveState()
}

/** Network fetch that keeps a copy. */
function fetchAndStore(event, kind, request) {
  return fetch(request).then((response) => {
    const copy = response.clone()
    event.waitUntil(store(kind, request, copy).catch(() => {}))
    return response
  })
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || request.headers.has('range')) return
  const url = new URL(request.url)
  const kind = kindOf(url)
  if (!kind) return

  event.respondWith(
    (async () => {
      const hit = await lookup(kind, request)
      if (!hit) return fetchAndStore(event, kind, request)
      // Only small index files are refreshed behind the copy; map files never change in place.
      if (refreshBehind(url)) event.waitUntil(fetchAndStore(event, kind, request).catch(() => {}))
      return hit
    })(),
  )
})

// ── Download ahead ─────────────────────────────────────────────────────────────────────────
// The app sends a list of map files for the whole region (overview and medium detail) once the
// first view has loaded. They are fetched quietly, a few at a time, so later views of any part
// of the region load from this device. Files already saved are skipped.

let prefetching = false

self.addEventListener('message', (event) => {
  const msg = event.data
  if (!msg || msg.type !== 'prefetch' || prefetching) return
  prefetching = true
  const source = event.source
  event.waitUntil(
    prefetch(msg.urls, (done, total, fetched) => source?.postMessage({ type: 'prefetch-progress', done, total, fetched })).finally(() => {
      prefetching = false
    }),
  )
})

async function prefetch(urls, report) {
  const total = urls.length
  let next = 0
  let done = 0
  let fetched = 0
  const worker = async () => {
    while (next < total) {
      const url = urls[next++]
      try {
        const kind = kindOf(new URL(url))
        if (!kind) continue
        const request = new Request(url)
        if (!(await lookup(kind, request))) {
          const response = await fetch(request)
          await store(kind, request, response)
          fetched++
        }
      } catch {
        /* skip: offline or missing tile */
      } finally {
        done++
        if (done % 100 === 0 || done === total) report(done, total, fetched)
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
}
