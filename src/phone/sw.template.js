// Service worker of the phone app. vite.config.ts fills in the version and the file list.
// The map itself is stored separately by the app (src/phone/pack.ts) and is never touched here.
const CACHE = 'firn-phone-shell-__VERSION__'
const SHELL = __SHELL__

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('firn-phone-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return
  const wanted = request.mode === 'navigate' ? SHELL[0] : request
  event.respondWith(caches.open(CACHE).then((c) => c.match(wanted, { ignoreVary: true })).then((hit) => hit ?? fetch(request)))
})
