// CornGram phone agent (Termux). Reverse tunnel through our worker:
// the phone only makes outbound HTTPS to workers.dev (works in Russia).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const INSTANCE = process.env.CORN_DATA || path.join(os.homedir(), '.cornserver')
const DATA = path.join(INSTANCE, 'data')
const WORKER = process.env.WORKER || 'https://ms-proxy.kirkic1.workers.dev'
fs.mkdirSync(DATA, { recursive: true })

// Every copy of the agent must share one store, otherwise a second copy keeps
// a different folder and the app sees only half of the files.
const looksLikeStore = (d, strict) => {
  try {
    const entries = fs.readdirSync(d, { withFileTypes: true })
    return entries.some((e) => {
      if (e.isDirectory()) return !strict || /^[a-f0-9]{64}$/.test(e.name)
      return e.name === 'hello.txt' || /^backup-\d+\.bin$/.test(e.name) || /^[a-f0-9]{16,64}\.(bin|jpg|webm|mp4)$/.test(e.name)
    })
  } catch { return false }
}
const LEGACY = [
  { dir: path.join(ROOT, 'data'), strict: false },
  { dir: path.join(os.homedir(), 'cornserver', 'data'), strict: false },
  { dir: path.join(os.homedir(), 'data'), strict: true }
]
for (const { dir: d, strict } of LEGACY) {
  try {
    if (d === DATA || !fs.existsSync(d) || !looksLikeStore(d, strict)) continue
    fs.cpSync(d, DATA, { recursive: true, force: false })
    console.log('Перенёс данные из ' + d)
  } catch (e) { console.log('merge ' + d + ': ' + ((e && e.message) || e)) }
}

// Last resort: another copy may have been started from a random folder.
// Scan two levels under $HOME for anything that looks like our store.
try {
  const base = os.homedir()
  const seen = new Set(LEGACY.map((x) => x.dir))
  const candidates = []
  for (const d1 of fs.readdirSync(base, { withFileTypes: true })) {
    if (!d1.isDirectory() || d1.name.startsWith('.')) continue
    const p1 = path.join(base, d1.name)
    candidates.push(path.join(p1, 'data'))
    try {
      for (const d2 of fs.readdirSync(p1, { withFileTypes: true })) {
        if (!d2.isDirectory() || d2.name.startsWith('.')) continue
        candidates.push(path.join(p1, d2.name, 'data'))
      }
    } catch {}
  }
  for (const d of candidates) {
    if (seen.has(d) || d === DATA || !fs.existsSync(d) || !looksLikeStore(d, false)) continue
    seen.add(d)
    try {
      fs.cpSync(d, DATA, { recursive: true, force: false })
      console.log('Перенёс данные из ' + d)
    } catch (e) { console.log('merge ' + d + ': ' + ((e && e.message) || e)) }
  }
} catch {}

// Only one agent per folder: two agents would process every job twice.
const LOCK = path.join(INSTANCE, 'agent.lock')
try {
  const pid = Number(fs.readFileSync(LOCK, 'utf8').trim())
  if (pid && pid !== process.pid) {
    try { process.kill(pid, 0); console.error('Агент уже запущен (PID ' + pid + '). Второй не нужен.'); process.exit(0) } catch {}
  }
} catch {}
fs.writeFileSync(LOCK, String(process.pid))
const unlock = () => { try { if (fs.readFileSync(LOCK, 'utf8').trim() === String(process.pid)) fs.unlinkSync(LOCK) } catch {} }
process.on('exit', unlock)
process.on('SIGINT', () => { unlock(); process.exit(0) })
process.on('SIGTERM', () => { unlock(); process.exit(0) })

let TOKEN = process.env.TOKEN || ''
try { if (!TOKEN) TOKEN = fs.readFileSync(path.join(ROOT, 'token.txt'), 'utf8').trim() } catch {}
if (!TOKEN) { console.error('Нет токена. Положи его в token.txt или задай TOKEN=...'); process.exit(1) }

const safeKey = (k) => String(k || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80)
const post = async (p, body) => {
  const r = await fetch(WORKER + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: TOKEN, ...body }) })
  return r.json()
}
const MAX_GET = 20 * 1024 * 1024
const disk = () => {
  try { const st = fs.statfsSync(DATA); return { free: st.bavail * st.bsize, total: st.blocks * st.bsize } } catch { return { free: 0, total: 0 } }
}

async function handle(job) {
  try {
    const dir = path.join(DATA, safeKey(job.owner || 'anon'))
    if (job.op === 'health') return { ok: true, version: 3, ...disk() }
    if (job.op === 'info') {
      let files = 0, bytes = 0
      try {
        for (const f of fs.readdirSync(dir)) {
          try { const st = fs.statSync(path.join(dir, f)); if (st.isFile()) { files++; bytes += st.size } } catch {}
        }
      } catch {}
      return { ok: true, version: 3, ...disk(), files, bytes }
    }
    if (job.op === 'put') {
      const key = safeKey(job.key)
      if (!key) return { error: 'bad key' }
      fs.mkdirSync(dir, { recursive: true })
      const buf = Buffer.from(String(job.data || ''), 'base64')
      fs.writeFileSync(path.join(dir, key), buf)
      return { ok: true, key, size: buf.length }
    }
    if (job.op === 'get') {
      const key = safeKey(job.key)
      const f = path.join(dir, key)
      if (!key || !fs.existsSync(f)) return { error: 'not found' }
      const st = fs.statSync(f)
      if (st.size > MAX_GET) return { error: 'too big' }
      return { ok: true, key, data: fs.readFileSync(f).toString('base64') }
    }
    if (job.op === 'list') {
      const items = []
      if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) { try { const st = fs.statSync(path.join(dir, f)); if (st.isFile()) items.push({ key: f, size: st.size, at: st.mtimeMs }) } catch {} }
      return { ok: true, items }
    }
    if (job.op === 'del') { try { fs.unlinkSync(path.join(dir, safeKey(job.key))) } catch {}; return { ok: true } }
    return { error: 'unknown op' }
  } catch (e) { return { error: String((e && e.message) || e) } }
}

console.log('CornGram phone-agent запущен. Воркер: ' + WORKER)
console.log('Данные: ' + DATA)
console.log('Токен: ' + TOKEN)
let backoff = 2000
for (;;) {
  try {
    const d = await post('/phone/poll', {})
    const jobs = (d && d.jobs) || []
    for (const job of jobs) {
      const res = await handle(job)
      await post('/phone/done', { id: job.id, owner: job.owner, res })
      console.log('[' + new Date().toLocaleTimeString() + '] ' + job.op + ' ' + (job.key || '') + ' -> ' + (res.error ? 'ERR ' + res.error : 'ok'))
    }
    backoff = 2000
  } catch (e) {
    console.log('сеть: ' + ((e && e.message) || e))
    backoff = Math.min(15000, backoff + 2000)
  }
  await new Promise((r) => setTimeout(r, backoff))
}
