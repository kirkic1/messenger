import { verifyEvent } from 'nostr-tools'
import { buildPushPayload } from '@block65/webcrypto-web-push'

const API = 'https://cloud-api.yandex.net/v1/disk'
const FOLDER = 'app:/ms'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400'
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

function checkAuth(request, url) {
  const h = request.headers.get('Authorization') || ''
  if (!h.startsWith('Nostr ')) return null
  try {
    const ev = JSON.parse(atob(h.slice(6)))
    if (ev.kind !== 27235) return null
    if (Math.abs(Date.now() / 1000 - ev.created_at) > 300) return null
    const u = ev.tags.find((t) => t[0] === 'u')?.[1]
    const m = ev.tags.find((t) => t[0] === 'method')?.[1]
    if (!u || !m) return null
    if (m.toUpperCase() !== request.method) return null
    if (u !== url.origin + url.pathname) return null
    if (!verifyEvent(ev)) return null
    return ev.pubkey
  } catch {
    return null
  }
}

async function ensureFolder(token) {
  await fetch(`${API}/resources?path=${encodeURIComponent(FOLDER)}`, {
    method: 'PUT',
    headers: { Authorization: 'OAuth ' + token }
  }).catch(() => {})
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS })

    const pub = checkAuth(request, url)
    if (!pub) return json({ error: 'unauthorized' }, 401)

    if (request.method === 'POST' && url.pathname === '/push/subscribe') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let sub = null
      try { sub = await request.json() } catch {}
      if (!sub || typeof sub.endpoint !== 'string' || !sub.endpoint.startsWith('https://') || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
        return json({ error: 'bad subscription' }, 400)
      }
      const key = 'sub:' + pub
      const prev = await env.PUSH_KV.get(key, 'json')
      const list = Array.isArray(prev) ? prev : []
      const next = list.filter((s) => s.endpoint !== sub.endpoint)
      next.push({ endpoint: sub.endpoint, expirationTime: sub.expirationTime ?? null, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } })
      await env.PUSH_KV.put(key, JSON.stringify(next.slice(-5)))
      return json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/push/send') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE || !env.VAPID_SUBJECT) return json({ error: 'vapid not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const to = Array.isArray(body && body.to) ? body.to.filter((x) => typeof x === 'string').slice(0, 50) : []
      if (!to.length) return json({ ok: true, sent: 0 })

      const vapid = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC, privateKey: env.VAPID_PRIVATE }
      const message = {
        data: {
          title: String(body.title || '').slice(0, 80),
          body: String(body.body || '').slice(0, 160),
          chatId: String(body.chatId || ''),
          tag: String(body.tag || '')
        },
        options: { ttl: 3600, urgency: 'high' }
      }

      let sent = 0
      for (const p of to) {
        const key = 'sub:' + p
        const subs = await env.PUSH_KV.get(key, 'json')
        if (!Array.isArray(subs) || !subs.length) continue
        const alive = []
        for (const s of subs) {
          try {
            const payload = await buildPushPayload(message, s, vapid)
            const res = await fetch(s.endpoint, payload)
            if (res.status === 200 || res.status === 201) { sent++; alive.push(s) }
            else if (res.status !== 404 && res.status !== 410) alive.push(s)
          } catch { alive.push(s) }
        }
        if (alive.length !== subs.length) await env.PUSH_KV.put(key, JSON.stringify(alive))
      }
      return json({ ok: true, sent })
    }

    const token = env.YANDEX_TOKEN
    if (!token) return json({ error: 'storage not configured' }, 500)

    if (request.method === 'POST' && url.pathname === '/upload') {
      const name = url.searchParams.get('name') || ''
      if (!/^[a-f0-9]{16,64}\.(bin|jpg|webm|mp4)$/.test(name)) return json({ error: 'bad name' }, 400)
      const body = await request.arrayBuffer()
      if (body.byteLength > 60 * 1024 * 1024) return json({ error: 'too big' }, 413)

      await ensureFolder(token)
      const path = `${FOLDER}/${name}`
      const r = await fetch(`${API}/resources/upload?path=${encodeURIComponent(path)}&overwrite=true`, {
        headers: { Authorization: 'OAuth ' + token }
      })
      if (!r.ok) return json({ error: 'upload url', status: r.status }, 502)
      const { href } = await r.json()
      const put = await fetch(href, { method: 'PUT', body })
      if (!put.ok) return json({ error: 'upload', status: put.status }, 502)
      return json({ path })
    }

    if (request.method === 'GET' && url.pathname === '/file') {
      const path = url.searchParams.get('path') || ''
      if (!path.startsWith(FOLDER + '/') || path.includes('..')) return json({ error: 'bad path' }, 400)

      const r = await fetch(`${API}/resources/download?path=${encodeURIComponent(path)}`, {
        headers: { Authorization: 'OAuth ' + token }
      })
      if (!r.ok) return json({ error: 'download url', status: r.status }, 502)
      const { href } = await r.json()
      const file = await fetch(href)
      if (!file.ok) return json({ error: 'download', status: file.status }, 502)
      return new Response(file.body, {
        headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' }
      })
    }

    return json({ error: 'not found' }, 404)
  }
}