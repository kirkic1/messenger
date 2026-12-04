// CornGram phone agent (Termux). Reverse tunnel through our worker:
// the phone only makes outbound HTTPS to workers.dev (works in Russia).
// AGENT_VERSION: 6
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
  path.join(ROOT, 'data'),
  path.join(os.homedir(), 'cornserver', 'data'),
  path.join(os.homedir(), 'data')
]
const merged = new Set([DATA])
const mergeDir = (d) => {
  if (merged.has(d) || !fs.existsSync(d) || !looksLikeStore(d, false)) return
  merged.add(d)
  try {
    fs.cpSync(d, DATA, { recursive: true, force: false })
    console.log('Перенёс данные из ' + d)
  } catch (e) { console.log('merge ' + d + ': ' + ((e && e.message) || e)) }
}
for (const d of LEGACY) mergeDir(d)

// Another copy may have been started from any random folder. Walk $HOME
// (depth 5) looking for our store and merge it. Skip junk/heavy folders.
const PRUNE = new Set(['node_modules', '.git', '.npm', '.cache', 'storage', 'Android', 'tmp', 'venv', '__pycache__'])
const walk = (dir, depth) => {
  if (depth > 5) return
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || PRUNE.has(e.name)) continue
    const p = path.join(dir, e.name)
    if (e.name === 'data') { mergeDir(p); continue }
    walk(p, depth + 1)
  }
}
try { walk(os.homedir(), 1) } catch {}

// Only one agent per folder: two agents would process every job twice.
const LOCK = path.join(INSTANCE, 'agent.lock')
if (!process.env.CORN_SKIP_LOCK) {
  try {
    const pid = Number(fs.readFileSync(LOCK, 'utf8').trim())
    if (pid && pid !== process.pid) {
      try { process.kill(pid, 0); console.error('Агент уже запущен (PID ' + pid + '). Второй не нужен.'); process.exit(0) } catch {}
    }
  } catch {}
}
fs.writeFileSync(LOCK, String(process.pid))
const unlock = () => { try { if (fs.readFileSync(LOCK, 'utf8').trim() === String(process.pid)) fs.unlinkSync(LOCK) } catch {} }
process.on('exit', unlock)
process.on('SIGINT', () => { unlock(); process.exit(0) })
process.on('SIGTERM', () => { unlock(); process.exit(0) })

let TOKEN = process.env.TOKEN || ''
try { if (!TOKEN) TOKEN = fs.readFileSync(path.join(ROOT, 'token.txt'), 'utf8').trim() } catch {}
if (!TOKEN) { console.error('Нет токена. Положи его в token.txt или задай TOKEN=...'); process.exit(1) }

// Self-update from the copy served by Pages. Bump AGENT_VERSION to roll out.
// The agent replaces its own file and re-execs detached so the tunnel survives.
async function selfUpdate() {
  try {
    const me = fileURLToPath(import.meta.url)
    const r = await fetch(WORKER + '/phone-agent.mjs?cb=' + Date.now())
    if (!r.ok) return
    const remote = await r.text()
    const ver = (t) => Number((String(t).match(/AGENT_VERSION:\s*(\d+)/) || [])[1] || 0)
    const local = fs.readFileSync(me, 'utf8')
    if (ver(remote) <= ver(local)) return
    fs.writeFileSync(me, remote)
    console.log('Агент обновлён до версии ' + ver(remote) + ', перезапуск…')
    try { fs.unlinkSync(path.join(INSTANCE, 'agent.lock')) } catch {}
    const { spawn } = await import('node:child_process')
    spawn(process.execPath, [me], { detached: true, stdio: 'ignore', env: { ...process.env, CORN_SKIP_LOCK: '1' } }).unref()
    process.exit(0)
  } catch {}
}
await selfUpdate()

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
    if (job.op === 'health') return { ok: true, version: 4, ...disk() }
    if (job.op === 'info') {
      let files = 0, bytes = 0
      try {
        for (const f of fs.readdirSync(dir)) {
          try { const st = fs.statSync(path.join(dir, f)); if (st.isFile()) { files++; bytes += st.size } } catch {}
        }
      } catch {}
      return { ok: true, version: 4, ...disk(), files, bytes }
    }
    if (job.op === 'put') {
      const key = safeKey(job.key)
      if (!key) return { error: 'bad key' }
      fs.mkdirSync(dir, { recursive: true })
      let data = String(job.data || '')
      if (job.blob) {
        const r = await fetch(WORKER + '/phone/blob?id=' + encodeURIComponent(job.id) + '&token=' + encodeURIComponent(TOKEN))
        if (!r.ok) return { error: 'blob ' + r.status }
        data = await r.text()
      }
      const buf = Buffer.from(data, 'base64')
      fs.writeFileSync(path.join(dir, key), buf)
      return { ok: true, key, size: buf.length }
    }
    if (job.op === 'mirror') {
      // Files already on Disk: download them directly (no worker body limit).
      let items = []
      try { items = JSON.parse(job.data || '[]') } catch {}
      fs.mkdirSync(dir, { recursive: true })
      const saved = []
      const failed = []
      for (const it of items.slice(0, 24)) {
        const key = safeKey(it && it.key)
        if (!key) continue
        try {
          const r = await fetch(String(it.href || ''), { redirect: 'follow' })
          if (!r.ok) { failed.push(key); continue }
          const buf = Buffer.from(await r.arrayBuffer())
          if (!buf.length || buf.length > 16 * 1024 * 1024) { failed.push(key); continue }
          fs.writeFileSync(path.join(dir, key), buf)
          saved.push(key)
        } catch { failed.push(key) }
      }
      return { ok: true, saved, failed }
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
  let jobs = []
  try {
    const d = await post('/phone/poll', {})
    jobs = (d && d.jobs) || []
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
  // Idle 6 s keeps the worker request budget low (2 s polling was ~43k/day).
  // While a batch is flowing, continue almost immediately so backups stay fast.
  await new Promise((r) => setTimeout(r, jobs.length ? 250 : Math.max(6000, backoff)))
}
