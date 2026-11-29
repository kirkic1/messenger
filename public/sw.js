const CACHE = 'messenger-v5'

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  )
})

self.addEventListener('push', (e) => {
  let d = {}
  try { d = e.data ? e.data.json() : {} } catch {}
  e.waitUntil((async () => {
    let visible = false
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      visible = clients.some((c) => c.visibilityState === 'visible')
      for (const c of clients) { try { c.postMessage({ refresh: true }) } catch {} }
    } catch {}
    if (visible) return
    await self.registration.showNotification(d.title || 'Новое сообщение', {
      body: d.body || '',
      tag: d.tag || 'msg',
      data: { chatId: d.chatId || '' },
      icon: './icon.svg',
      badge: './icon.svg'
    })
  })())
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const chatId = e.notification.data && e.notification.data.chatId
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          client.focus()
          if (chatId) client.postMessage({ openChat: chatId })
          return
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(chatId ? ('./?open=' + encodeURIComponent(chatId)) : './')
    })
  )
})

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return

  // HTML: network first (no-store) so updates arrive immediately
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request, { cache: 'no-store' })
        .then((res) => {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(e.request, copy))
          return res
        })
        .catch(() => caches.match(e.request).then((r) => r || caches.match('./')))
    )
    return
  }

  // assets: cache first
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request)
      if (cached) return cached
      const res = await fetch(e.request)
      if (res && res.status === 200) cache.put(e.request, res.clone())
      return res
    })
  )
})