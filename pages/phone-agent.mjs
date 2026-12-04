// CornGram phone agent (Termux). Reverse tunnel through our worker:
// the phone only makes outbound HTTPS to workers.dev (works in Russia).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const DATA = path.join(ROOT, 'data')
const WORKER = process.env.WORKER || 'https://ms-proxy.kirkic1.workers.dev'
fs.mkdirSync(DATA, { recursive: true })

let TOKEN = process.env.TOKEN || ''
try { if (!TOKEN) TOKEN = fs.readFileSync(path.join(ROOT, 'token.txt'), 'utf8').trim() } catch {}
if (!TOKEN) { console.error('Нет токена. Положи его в token.txt или задай TOKEN=...'); process.exit(1) }

const safeKey = (k) => String(k || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80)
const post = async (p, body) => {
  const r = await fetch(WORKER + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: TOKEN, ...body }) })
  return r.json()
}

async function handle(job) {
  try {
    if (job.op === 'health') return { ok: true, version: 1, files: fs.readdirSync(DATA).length }
    if (job.op === 'put') {
      const key = safeKey(job.key)
      if (!key) return { error: 'bad key' }
      const buf = Buffer.from(String(job.data || ''), 'base64')
      fs.writeFileSync(path.join(DATA, key), buf)
      return { ok: true, key, size: buf.length }
    }
    if (job.op === 'get') {
      const key = safeKey(job.key)
      const f = path.join(DATA, key)
      if (!key || !fs.existsSync(f)) return { error: 'not found' }
      return { ok: true, key, data: fs.readFileSync(f).toString('base64') }
    }
    if (job.op === 'list') {
      const items = []
      for (const f of fs.readdirSync(DATA)) { try { const st = fs.statSync(path.join(DATA, f)); if (st.isFile()) items.push({ key: f, size: st.size, at: st.mtimeMs }) } catch {} }
      return { ok: true, items }
    }
    if (job.op === 'del') { try { fs.unlinkSync(path.join(DATA, safeKey(job.key))) } catch {}; return { ok: true } }
    return { error: 'unknown op' }
  } catch (e) { return { error: String((e && e.message) || e) } }
}

console.log('CornGram phone-agent запущен. Воркер: ' + WORKER)
console.log('Токен: ' + TOKEN)
for (;;) {
  try {
    const d = await post('/phone/poll', {})
    const jobs = (d && d.jobs) || []
    for (const job of jobs) {
      const res = await handle(job)
      await post('/phone/done', { id: job.id, res })
      console.log('[' + new Date().toLocaleTimeString() + '] ' + job.op + ' ' + (job.key || '') + ' -> ' + (res.error ? 'ERR ' + res.error : 'ok'))
    }
  } catch (e) { console.log('сеть: ' + ((e && e.message) || e)) }
  await new Promise((r) => setTimeout(r, 1500))
}
