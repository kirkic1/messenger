import { verifyEvent } from 'nostr-tools'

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