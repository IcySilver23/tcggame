// TCG Life service worker — keeps the app shell and static files available so
// the installed app opens quickly and still paints when the network drops.
// API calls are never cached: the save lives on the TCG Life server.
const CACHE = 'tcglife-shell-v5'
// Works at the site root and under a GitHub Pages project path (/tcggame/).
const BASE = new URL(self.registration.scope).pathname
const SHELL = [
  BASE,
  `${BASE}manifest.webmanifest`,
  `${BASE}icons/icon-192.png`,
  `${BASE}icons/icon-512.png`,
  `${BASE}icons/apple-touch-icon.png`,
]

function baseRelative(url) {
  return url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) : null
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      await cache.addAll(SHELL)
      // Phone-only play needs the local server and its card catalogue offline.
      // Best effort: a desktop-only server that has not built these yet must
      // still register the service worker for the shell.
      for (const name of ['mobile-worker.js', 'catalog-seed.bin']) {
        try { await cache.add(new Request(`${BASE}${name}`, { cache: 'no-store' })) } catch { /* built by npm run build */ }
      }
    }).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith('tcglife-') && key !== CACHE).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return
  const rel = baseRelative(url)
  if (rel === 'android-latest.json') return

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((cache) => cache.put(BASE, copy)).catch(() => {})
          }
          return res
        })
        .catch(async () => (await caches.match(BASE)) || Response.error()),
    )
    return
  }

  if (rel === null) return

  // The on-device server and card catalogue get fresh files when online and
  // cached copies offline.
  if (rel === 'mobile-worker.js' || rel === 'catalog-seed.bin') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {})
          }
          return res
        })
        .catch(async () => (await caches.match(req)) || Response.error()),
    )
    return
  }

  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit
      return fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone()
            caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {})
          }
          return res
        })
        .catch(() => Response.error())
    }),
  )
})
