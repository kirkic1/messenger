// CornGram phone server (Termux). Node built-ins only.
// Storage for media + chat backups, plus a fallback relay queue.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const DATA = path.join(ROOT, 'data')
const MSGQ = path.join(DATA, '_relay')
const TOKEN_FILE = path.join(ROOT, 'token.txt')
const PORT = Number(process.env.PORT || 8787)
const VERSION = '1'

fs.mkdirSync(DATA, { recursive: true })
fs.mkdirSync(MSGQ, { recursive: true })

let TOKEN = ''
try { TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim() } catch {}
if (!TOKEN) {
  TOKEN = crypto.randomBytes(24).toString('hex')
  fs.writeFileSync(TOKEN_FILE, TOKEN)
}

const safeKey = (k) => String(k || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80)
const json = (res, code, obj) => {
  const s = JSON.stringify(obj)
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization,Content-Type', 'Access-Control-Allow-Methods': 'GET,PUT,POST,DELETE,OPTIONS' })
  res.end(s)
}
const auth = (req) => {
  const h = req.headers['authorization'] || ''
  const t = h.startsWith('Bearer ') ? h.slice(7) : (new URL(req.url, 'http://x').searchParams.get('token') || '')
  return t === TOKEN
}
const readBody = (req, limit = 40 * 1024 * 1024) => new Promise((resolve, reject) => {
  const chunks = []
  let n = 0
  req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too big')); req.destroy() } else chunks.push(c) })
  req.on('end', () => resolve(Buffer.concat(chunks)))
  req.on('error', reject)
})

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  const p = url.pathname
  if (req.method === 'OPTIONS') return json(res, 204, {})
  if (p === '/health') return json(res, 200, { ok: true, app: 'corn-phone', version: VERSION })
  if (p === '/') {
    let files = 0, bytes = 0
    for (const f of fs.readdirSync(DATA)) { try { const st = fs.statSync(path.join(DATA, f)); if (st.isFile()) { files++; bytes += st.size } } catch {} }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    return res.end(`<h1>CornGram phone server</h1><p>Файлов: ${files} · ${(bytes / 1048576).toFixed(1)} МБ</p><p>Токен: <code>${TOKEN}</code></p>`)
  }
  if (!auth(req)) return json(res, 401, { error: 'unauthorized' })

  try {
    if (p === '/put' && (req.method === 'PUT' || req.method === 'POST')) {
      const key = safeKey(url.searchParams.get('key'))
      if (!key) return json(res, 400, { error: 'bad key' })
      const buf = await readBody(req)
      fs.writeFileSync(path.join(DATA, key), buf)
      return json(res, 200, { ok: true, key, size: buf.length })
    }
    if (p === '/get' && req.method === 'GET') {
      const key = safeKey(url.searchParams.get('key'))
      const file = path.join(DATA, key)
      if (!key || !fs.existsSync(file)) return json(res, 404, { error: 'not found' })
      const st = fs.statSync(file)
      const range = req.headers['range']
      const head = { 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' }
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range) || []
        let s = m[1] ? parseInt(m[1], 10) : 0
        let e = m[2] ? parseInt(m[2], 10) : st.size - 1
        if (isNaN(s) || s < 0) s = 0
        if (isNaN(e) || e >= st.size) e = st.size - 1
        if (s > e) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end() }
        res.writeHead(206, { ...head, 'Content-Range': `bytes ${s}-${e}/${st.size}`, 'Content-Length': e - s + 1 })
        return fs.createReadStream(file, { start: s, end: e }).pipe(res)
      }
      res.writeHead(200, { ...head, 'Content-Length': st.size })
      return fs.createReadStream(file).pipe(res)
    }
    if (p === '/del' && (req.method === 'DELETE' || req.method === 'POST')) {
      const key = safeKey(url.searchParams.get('key'))
      try { fs.unlinkSync(path.join(DATA, key)) } catch {}
      return json(res, 200, { ok: true })
    }
    if (p === '/list' && req.method === 'GET') {
      const items = []
      for (const f of fs.readdirSync(DATA)) {
        if (f === '_relay') continue
        try { const st = fs.statSync(path.join(DATA, f)); if (st.isFile()) items.push({ key: f, size: st.size, at: st.mtimeMs }) } catch {}
      }
      return json(res, 200, { items })
    }
    // ---- fallback relay queue (same shape as the worker) ----
    if (p === '/msg/send' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString() || '{}')
      const to = String(body.to || '')
      if (!/^[0-9a-f]{64}$/.test(to) || !body.ev || !body.ev.id) return json(res, 400, { error: 'bad' })
      const file = path.join(MSGQ, to + '.json')
      let list = []
      try { list = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
      if (!Array.isArray(list)) list = []
      const cutoff = Date.now() - 24 * 3600 * 1000
      list = list.filter((x) => x && x.id && (Number(x.qts) || 0) >= cutoff)
      if (!list.some((x) => x.id === body.ev.id)) {
        const lastQ = list.length ? (Number(list[list.length - 1].qts) || 0) : 0
        list.push({ ...body.ev, qts: Math.max(Date.now(), lastQ + 1) })
      }
      fs.writeFileSync(file, JSON.stringify(list.slice(-200)))
      return json(res, 200, { ok: true })
    }
    if (p === '/msg/poll' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString() || '{}')
      const who = String(body.pub || '')
      const since = Math.max(0, Number(body.since) || 0)
      if (!/^[0-9a-f]{64}$/.test(who)) return json(res, 400, { error: 'bad pub' })
      let list = []
      try { list = JSON.parse(fs.readFileSync(path.join(MSGQ, who + '.json'), 'utf8')) } catch {}
      if (!Array.isArray(list)) list = []
      const cutoff = Date.now() - 24 * 3600 * 1000
      const items = list.filter((x) => x && x.id && (Number(x.qts) || 0) >= cutoff && (Number(x.qts) || 0) > since)
      return json(res, 200, { items, serverNow: Date.now() })
    }
    return json(res, 404, { error: 'not found' })
  } catch (e) {
    return json(res, 500, { error: String(e && e.message || e) })
  }
})

server.listen(PORT, '0.0.0.0', () => {
  const nets = []
  try {
    for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) nets.push(i.address)
  } catch {}
  console.log('CornGram phone server запущен')
  console.log('  порт:  ' + PORT)
  console.log('  токен: ' + TOKEN)
  console.log('  LAN:   http://' + (nets[0] || 'localhost') + ':' + PORT)
})
