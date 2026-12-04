/* MaleoCloud panel service worker — offline shell only, never caches API state. */
const CACHE = 'maleo-shell-v2'
const SHELL = ['/app/', '/app/manifest.webmanifest', '/app/maleo-mark.svg']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/preview/')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match('/app/').then(
          (cached) =>
            cached ??
            new Response(
              '<!doctype html><meta charset="utf-8"><title>Offline</title><body style="font-family:system-ui;padding:40px;background:#f8fafc;color:#0b1324"><h1>Offline</h1><p>The MaleoCloud panel needs a connection to reach the control plane.</p></body>',
              { headers: { 'content-type': 'text/html; charset=utf-8' } },
            ),
        ),
      ),
    )
    return
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ??
        fetch(request)
          .then((response) => {
            if (response.ok && response.type === 'basic') {
              const clone = response.clone()
              caches.open(CACHE).then((cache) => cache.put(request, clone))
            }
            return response
          })
          .catch(() => Response.error()),
    ),
  )
})
