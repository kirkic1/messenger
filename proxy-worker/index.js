// Thin proxy: clients connect to *.workers.dev (reachable in RU),
// this worker forwards API calls to the Cloudflare Pages Function
// and serves a small download page at / and /download.
import { verifyEvent } from 'nostr-tools'

const UPSTREAM = 'ms-storage.pages.dev'
// Shared with the phone agent and the Pages function. Internal only.
const PQ_SECRET = '7d7ae6ce469fea50078e06e72f94e65d75c9445db5df1db2'
const BIG_RESULT = 800000

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } })

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400'
}

// NIP-98: the client signs the exact URL it calls. Verified here so the
// high-frequency queues no longer make the extra hop through Pages.
function nipAuth(request, url) {
  const h = request.headers.get('Authorization') || ''
  if (!h.startsWith('Nostr ')) return null
  try {
    const ev = JSON.parse(atob(h.slice(6)))
    if (ev.kind !== 27235) return null
    if (!Number.isFinite(ev.created_at) || Math.abs(Date.now() / 1000 - ev.created_at) > 300) return null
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

// Messages and call signals are polled every few seconds by every device.
// Serving them here (instead of ms-proxy -> Pages -> ms-proxy) halves the
// request count; holding the request for a while cuts it roughly fourfold
// while keeping delivery instant: as soon as a row appears, it is returned.
async function fastQueue(env, request, url) {
  const p = url.pathname
  if (!['/msg/poll', '/msg/send', '/call/poll', '/call/send'].includes(p)) return null
  if (!env.DB) return json({ error: 'db not configured' }, 500)
  const pub = nipAuth(request, url)
  if (!pub) return json({ error: 'unauthorized' }, 401)
  const b = await request.json().catch(() => null)
  if (!b) return json({ error: 'bad request' }, 400)
  await rtSchema(env)
  const now = Date.now()

  if (p === '/msg/send') {
    const to = String(b.to || '')
    if (!hex64(to) || !b.ev || !b.ev.id) return json({ error: 'bad data' }, 400)
    const body = JSON.stringify(b.ev)
    if (body.length > 120000) return json({ error: 'too big' }, 413)
    const last = await env.DB.prepare('SELECT MAX(qts) AS m FROM msgq WHERE owner = ?').bind(to).first()
    const qts = Math.max(now, Number((last && last.m) || 0) + 1)
    await env.DB.prepare('INSERT OR IGNORE INTO msgq (owner, id, body, qts, exp) VALUES (?, ?, ?, ?, ?)')
      .bind(to, String(b.ev.id), body, qts, now + 24 * 3600000).run()
    return json({ ok: true, qts })
  }

  if (p === '/call/send') {
    const to = String(b.to || '')
    if (!hex64(to) || !b.sig) return json({ error: 'bad data' }, 400)
    const item = {
      from: pub,
      n: String(b.n || '').slice(0, 40),
      i: String(b.i || '').slice(0, 16),
      sig: b.sig,
      ts: now,
      qts: now
    }
    const last = await env.DB.prepare('SELECT MAX(qts) AS m FROM callq WHERE owner = ?').bind(to).first()
    const qts = Math.max(now, Number((last && last.m) || 0) + 1)
    item.qts = qts
    await env.DB.prepare('INSERT OR REPLACE INTO callq (owner, sig, body, qts, exp) VALUES (?, ?, ?, ?, ?)')
      .bind(to, String(item.sig), JSON.stringify(item), qts, now + 120000).run()
    return json({ ok: true, qts })
  }

  const since = Math.max(0, Number(b.since) || 0)
  const deadline = now + 18000
  const table = p === '/msg/poll' ? 'msgq' : 'callq'
  const limit = p === '/msg/poll' ? 500 : 60
  for (;;) {
    const rows = (await env.DB.prepare(
      'SELECT body, qts FROM ' + table + ' WHERE owner = ? AND qts > ? AND exp > ? ORDER BY qts LIMIT ' + limit
    ).bind(pub, since, Date.now()).all()).results || []
    if (rows.length) {
      const items = []
      for (const r of rows) { try { const ev = JSON.parse(r.body); if (ev) { ev.qts = Number(r.qts); items.push(ev) } } catch {} }
      return json({ items, serverNow: Date.now() })
    }
    if (Date.now() >= deadline) return json({ items: [], serverNow: Date.now() })
    await new Promise((r) => setTimeout(r, 1500))
  }
}

// Phone queue in D1. The Pages function authenticates NIP-98 and calls
// /pq/enqueue + /pq/res with x-pq; the agent uses /phone/poll + /phone/done.
async function phoneQueue(env, request, url) {
  const p = url.pathname
  if (p !== '/pq/enqueue' && p !== '/pq/res' && p !== '/phone/poll' && p !== '/phone/done') return null
  if (!env.DB) return json({ error: 'db not configured' }, 500)
  const now = Date.now()
  // Cheap housekeeping, not on every 2s poll.
  if (p === '/pq/enqueue' || Math.random() < 0.01) {
    try {
      await env.DB.prepare('DELETE FROM jobs WHERE at < ?').bind(now - 2 * 3600000).run()
      await env.DB.prepare('DELETE FROM results WHERE exp < ?').bind(now).run()
    } catch {}
  }
  if (p === '/pq/enqueue') {
    if (request.headers.get('x-pq') !== PQ_SECRET) return json({ error: 'unauthorized' }, 401)
    const b = await request.json().catch(() => null)
    if (!b || !b.id || !b.op) return json({ error: 'bad request' }, 400)
    await env.DB.prepare('INSERT OR REPLACE INTO jobs (id, owner, op, key, data, at, claim, blob) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
      .bind(String(b.id), String(b.owner || ''), String(b.op), String(b.key || ''), String(b.data || ''), now, b.blob ? 1 : 0).run()
    return json({ ok: true, id: b.id })
  }
  if (p === '/pq/res') {
    if (request.headers.get('x-pq') !== PQ_SECRET) return json({ error: 'unauthorized' }, 401)
    const b = await request.json().catch(() => null)
    const id = String((b && b.id) || '')
    const row = await env.DB.prepare('SELECT body, big, exp FROM results WHERE id = ?').bind(id).first()
    if (!row || Number(row.exp) < now) return json({ res: null })
    let body = row.body
    if (row.big) { try { body = await env.PUSH_KV.get('pr:' + id) } catch {} }
    let res = null
    try { res = body ? JSON.parse(body) : null } catch {}
    return json({ res })
  }
  if (p === '/phone/poll') {
    const b = await request.json().catch(() => null)
    if (String((b && b.token) || '') !== PQ_SECRET) return json({ error: 'bad token' }, 401)
    // Long-poll: hold the request up to 15s and answer the moment a job appears.
    // The agent used to poll every 2s (≈43k worker requests/day on its own);
    // this keeps delivery instant while using ~7x fewer requests.
    const claimBefore = Date.now() - 90000
    const deadline = Date.now() + 15000
    let rows = []
    for (;;) {
      rows = (await env.DB.prepare('SELECT id, owner, op, key, data, blob FROM jobs WHERE claim < ? ORDER BY at LIMIT 3').bind(claimBefore).all()).results || []
      if (rows.length) break
      if (Date.now() >= deadline) break
      await new Promise((r) => setTimeout(r, 1500))
    }
    if (rows.length) {
      const ids = rows.map((r) => r.id)
      const marks = ids.map(() => '?').join(',')
      try { await env.DB.prepare('UPDATE jobs SET claim = ? WHERE id IN (' + marks + ')').bind(Date.now(), ...ids).run() } catch {}
    }
    return json({ jobs: rows.map((r) => ({ id: r.id, owner: r.owner, op: r.op, key: r.key, data: r.data || '', blob: !!r.blob })) })
  }
  if (p === '/phone/done') {
    const b = await request.json().catch(() => null)
    if (String((b && b.token) || '') !== PQ_SECRET) return json({ error: 'bad token' }, 401)
    const id = String((b && b.id) || '')
    try { await env.DB.prepare('DELETE FROM jobs WHERE id = ?').bind(id).run() } catch {}
    if (b && b.res !== undefined) {
      const body = JSON.stringify(b.res)
      if (body.length <= BIG_RESULT) {
        try { await env.DB.prepare('INSERT OR REPLACE INTO results (id, body, big, exp) VALUES (?, ?, 0, ?)').bind(id, body, now + 1800000).run() } catch {}
      } else {
        try { await env.PUSH_KV.put('pr:' + id, body, { expirationTtl: 1800 }) } catch {}
        try { await env.DB.prepare('INSERT OR REPLACE INTO results (id, body, big, exp) VALUES (?, ?, 1, ?)').bind(id, '', now + 1800000).run() } catch {}
      }
    }
    return json({ ok: true })
  }
  return null
}


// Reliable delivery / presence / sessions in D1. Same idea as the phone
// queue: KV has a 1k writes/day cap, and one DM fallback write per message
// was enough to hit it and break login, calls and devices for the whole day.
// Pages verifies NIP-98 and calls these with x-pq; the agent queue above
// shares the same D1 database.
let rtSchemaReady = false
async function rtSchema(env) {
  if (rtSchemaReady) return
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS msgq (owner TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, qts INTEGER NOT NULL, exp INTEGER NOT NULL, PRIMARY KEY (owner, id))'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_msgq_owner_qts ON msgq (owner, qts)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS callq (owner TEXT NOT NULL, sig TEXT NOT NULL, body TEXT NOT NULL, qts INTEGER NOT NULL, exp INTEGER NOT NULL, PRIMARY KEY (owner, sig))'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_callq_owner_qts ON callq (owner, qts)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS sess (owner TEXT NOT NULL, id TEXT NOT NULL, name TEXT, platform TEXT, ua TEXT, created INTEGER, lastSeen INTEGER, PRIMARY KEY (owner, id))'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sess_owner_seen ON sess (owner, lastSeen)')
  ])
  rtSchemaReady = true
}

const hex64 = (s) => /^[0-9a-f]{64}$/.test(String(s || ''))

async function rtStore(env, request, url) {
  const p = url.pathname
  if (!['/mq/send', '/mq/poll', '/cq/send', '/cq/poll', '/ss/register', '/ss/list', '/ss/remove'].includes(p)) return null
  if (!env.DB) return json({ error: 'db not configured' }, 500)
  if (request.headers.get('x-pq') !== PQ_SECRET) return json({ error: 'unauthorized' }, 401)
  const b = await request.json().catch(() => null)
  if (!b) return json({ error: 'bad request' }, 400)
  await rtSchema(env)
  const now = Date.now()

  if (p === '/mq/send') {
    const to = String(b.to || '')
    const ev = b.ev
    if (!hex64(to) || !ev || !ev.id) return json({ error: 'bad data' }, 400)
    const body = JSON.stringify(ev)
    if (body.length > 120000) return json({ error: 'too big' }, 413)
    const last = await env.DB.prepare('SELECT MAX(qts) AS m FROM msgq WHERE owner = ?').bind(to).first()
    const qts = Math.max(now, Number((last && last.m) || 0) + 1)
    await env.DB.prepare('INSERT OR IGNORE INTO msgq (owner, id, body, qts, exp) VALUES (?, ?, ?, ?, ?)')
      .bind(to, String(ev.id), body, qts, now + 24 * 3600000).run()
    if (Math.random() < 0.05) {
      try {
        await env.DB.prepare('DELETE FROM msgq WHERE exp < ?').bind(now).run()
        await env.DB.prepare('DELETE FROM msgq WHERE owner = ? AND id NOT IN (SELECT id FROM msgq WHERE owner = ? ORDER BY qts DESC LIMIT 200)').bind(to, to).run()
      } catch {}
    }
    return json({ ok: true, qts })
  }

  if (p === '/mq/poll') {
    const to = String(b.to || '')
    if (!hex64(to)) return json({ error: 'bad to' }, 400)
    const since = Math.max(0, Number(b.since) || 0)
    const rows = (await env.DB.prepare('SELECT body, qts FROM msgq WHERE owner = ? AND qts > ? AND exp > ? ORDER BY qts LIMIT 500')
      .bind(to, since, now).all()).results || []
    const items = []
    for (const r of rows) { try { const ev = JSON.parse(r.body); if (ev && ev.id) { ev.qts = Number(r.qts); items.push(ev) } } catch {} }
    return json({ items, serverNow: now })
  }

  if (p === '/cq/send') {
    const to = String(b.to || '')
    const item = b.item
    if (!hex64(to) || !item || !item.sig) return json({ error: 'bad data' }, 400)
    const body = JSON.stringify(item)
    if (body.length > 40000) return json({ error: 'too big' }, 413)
    const last = await env.DB.prepare('SELECT MAX(qts) AS m FROM callq WHERE owner = ?').bind(to).first()
    const qts = Math.max(now, Number((last && last.m) || 0) + 1)
    await env.DB.prepare('INSERT OR REPLACE INTO callq (owner, sig, body, qts, exp) VALUES (?, ?, ?, ?, ?)')
      .bind(to, String(item.sig), body, qts, now + 120000).run()
    if (Math.random() < 0.1) {
      try { await env.DB.prepare('DELETE FROM callq WHERE exp < ?').bind(now).run() } catch {}
    }
    return json({ ok: true, qts })
  }

  if (p === '/cq/poll') {
    const to = String(b.to || '')
    if (!hex64(to)) return json({ error: 'bad to' }, 400)
    const since = Math.max(0, Number(b.since) || 0)
    const rows = (await env.DB.prepare('SELECT body, qts FROM callq WHERE owner = ? AND qts > ? AND exp > ? ORDER BY qts LIMIT 60')
      .bind(to, since, now).all()).results || []
    const items = []
    for (const r of rows) { try { const it = JSON.parse(r.body); if (it && it.sig) { it.qts = Number(r.qts); items.push(it) } } catch {} }
    return json({ items, serverNow: now })
  }

  const owner = String(b.owner || '')
  if (p === '/ss/list' || p === '/ss/register' || p === '/ss/remove') {
    if (!hex64(owner)) return json({ error: 'bad owner' }, 400)
    if (p === '/ss/list') {
      const rows = (await env.DB.prepare('SELECT id, name, platform, ua, created, lastSeen FROM sess WHERE owner = ? ORDER BY lastSeen DESC LIMIT 20')
        .bind(owner).all()).results || []
      return json({ items: rows, serverNow: now })
    }
    const id = String(b.id || '')
    if (!/^[a-zA-Z0-9_-]{6,40}$/.test(id)) return json({ error: 'bad id' }, 400)
    if (p === '/ss/remove') {
      await env.DB.prepare('DELETE FROM sess WHERE owner = ? AND id = ?').bind(owner, id).run()
    } else {
      const prev = await env.DB.prepare('SELECT created FROM sess WHERE owner = ? AND id = ?').bind(owner, id).first()
      const created = Number((prev && prev.created) || 0) || now
      await env.DB.prepare('INSERT INTO sess (owner, id, name, platform, ua, created, lastSeen) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner, id) DO UPDATE SET name = excluded.name, platform = excluded.platform, ua = excluded.ua, lastSeen = excluded.lastSeen')
        .bind(owner, id, String(b.name || 'Устройство').slice(0, 60), String(b.platform || '').slice(0, 40), String(b.ua || '').slice(0, 240), created, now).run()
      if (Math.random() < 0.2) {
        try {
          await env.DB.prepare('DELETE FROM sess WHERE owner = ? AND (lastSeen < ? OR id NOT IN (SELECT id FROM sess WHERE owner = ? ORDER BY lastSeen DESC LIMIT 20))').bind(owner, now - 90 * 24 * 3600000, owner).run()
        } catch {}
      }
    }
    const rows = (await env.DB.prepare('SELECT id, name, platform, ua, created, lastSeen FROM sess WHERE owner = ? ORDER BY lastSeen DESC LIMIT 20')
      .bind(owner).all()).results || []
    return json({ ok: true, items: rows, serverNow: now })
  }

  return null
}

const PAGE = `<!doctype html><html lang="ru"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0e0f12">
<title>Скачать CornGram</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;color:#e8ecf4;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:radial-gradient(120% 90% at 8% -10%,#223056 0%,rgba(34,48,86,0) 58%),radial-gradient(120% 90% at 100% 108%,#2c1d49 0%,rgba(44,29,73,0) 58%),linear-gradient(165deg,#141b30 0%,#0e1224 55%,#171226 100%);display:flex;align-items:center;justify-content:center;padding:24px}
.card{width:100%;max-width:460px;background:rgba(18,22,42,.9);border:1px solid rgba(255,255,255,.08);border-radius:24px;padding:30px 24px 26px;box-shadow:0 24px 60px rgba(0,0,0,.5);text-align:center}
.logo{display:block;margin:0 auto;width:96px;height:96px;border-radius:24px;box-shadow:0 12px 30px rgba(245,166,35,.35);background:#171e2e}
h1{margin:16px 0 4px;font-size:26px}
.sub{color:#9aa3b5;margin:0 0 22px}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;padding:16px;border-radius:16px;font-size:17px;font-weight:700;text-decoration:none;border:none;cursor:pointer;background:linear-gradient(135deg,#f5a623,#ffca3a);color:#2a1a00;box-shadow:0 12px 30px rgba(245,166,35,.4)}
.btn:active{transform:scale(.98)}
.btn.ghost{background:rgba(255,255,255,.08);color:#e8ecf4;box-shadow:none;margin-top:10px;font-weight:600}
ol{text-align:left;color:#c3cad8;margin:22px 0 6px;padding-left:20px;font-size:14.5px}
ol li{margin:7px 0}
.note{color:#7f8a9e;font-size:12.5px;margin-top:16px}
.feat{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin:18px 0 4px}
.feat span{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.08);border-radius:999px;padding:6px 12px;font-size:12.5px;color:#c3cad8}
</style></head><body><div class="card">
<svg class="logo" viewBox="0 0 512 512" role="img" aria-label="CornGram"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="#0e0f12"/><path d="M256 96c-88 0-160 62-160 138 0 44 24 83 62 108l-14 62 70-34c14 3 28 5 42 5 88 0 160-62 160-138S344 96 256 96z" fill="url(#g)"/><circle cx="196" cy="234" r="18" fill="#0e0f12"/><circle cx="256" cy="234" r="18" fill="#0e0f12"/><circle cx="316" cy="234" r="18" fill="#0e0f12"/></svg>
<h1>CornGram</h1>
<p class="sub">Приватный мессенджер для своих. Работает без VPN.</p>
<a class="btn" href="/apk" download>📥 Скачать для Android</a>
<a class="btn ghost" href="https://ms-web.kirkic1.workers.dev">🌐 Открыть в браузере</a>
<div class="feat"><span>сообщения</span><span>звонки</span><span>кружки</span><span>голосовые</span><span>фото и видео</span><span>шифрование</span></div>
<ol>
<li>Нажми «Скачать для Android» — скачается файл <b>messenger.apk</b>.</li>
<li>Открой его и разреши установку из этого источника, если телефон спросит.</li>
<li>Запусти CornGram, зарегистрируйся по логину и паролю.</li>
<li>Попроси у друга его @username, чтобы начать переписку.</li>
</ol>
<p class="note">Android может предупредить об установке «неизвестного приложения» — это нормально. Данные не собираются: сообщения шифруются на устройстве.</p>
</div></body></html>`

const DIAG = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CornGram — диагностика</title>
<style>
body{margin:0;font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#0f1420;color:#eef2f8;padding:18px}
h1{font-size:20px;margin:0 0 12px}
pre{white-space:pre-wrap;word-break:break-word;background:#171e2e;padding:14px;border-radius:14px;font-size:13px;line-height:1.5}
button{padding:12px 18px;border:0;border-radius:12px;background:#f5b301;color:#2a1e00;font-weight:700;font-size:15px;margin-bottom:14px}
</style></head><body>
<h1>🌽 Диагностика связи</h1>
<button onclick="run()">Проверить ещё раз</button>
<pre id="out">Проверяю…</pre>
<script>
const out = document.getElementById('out')
const lines = []
function render(){ out.textContent = lines.join('\\n') }
async function test(name, url, opts){
  const t0 = performance.now()
  try {
    const r = await fetch(url, opts)
    let body = ''
    try { body = await r.text() } catch(e) {}
    let info = body.slice(0, 240)
    try {
      const j = JSON.parse(body)
      info = Object.keys(j).map(k => k + '=' + (String(j[k]).length > 40 ? '<' + String(j[k]).length + ' симв.>' : JSON.stringify(j[k]))).join(', ')
    } catch(e) {}
    lines.push(name + ': HTTP ' + r.status + ' (' + Math.round(performance.now()-t0) + ' мс)\\n  ' + info)
  } catch(e) {
    lines.push(name + ': СБОЙ (' + Math.round(performance.now()-t0) + ' мс)\\n  ' + (e && (e.message || String(e))))
  }
  render()
}
async function run(){
  lines.length = 0
  lines.push('UA: ' + navigator.userAgent)
  lines.push('online: ' + navigator.onLine + ', время: ' + new Date().toLocaleString())
  lines.push('')
  render()
  const post = { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({login:'ceo', token:''}) }
  await test('API через ms-proxy', 'https://ms-proxy.kirkic1.workers.dev/auth/get', post)
  await test('API напрямую pages.dev', 'https://ms-storage.pages.dev/auth/get', post)
  await test('обновления /latest', 'https://ms-proxy.kirkic1.workers.dev/latest', { cache:'no-store' })
}
run()
</script></body></html>`

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    const fq = await fastQueue(env, request, url)
    if (fq) return fq
    const handled = await phoneQueue(env, request, url)
    if (handled) return handled
    const rt = await rtStore(env, request, url)
    if (rt) return rt
    if (url.pathname === '/diag') {
      return new Response(DIAG, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
    }
    if (url.pathname === '/' || url.pathname === '/download' || url.pathname === '/download.html') {
      return new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    }
    url.protocol = 'https:'
    url.hostname = UPSTREAM
    url.port = ''
    const headers = new Headers(request.headers)
    headers.delete('host')
    // Preserve the address the client signed (NIP-98 binds the signature to the URL).
    const orig = new URL(request.url)
    headers.set('x-orig-url', orig.origin + orig.pathname)
    const init = { method: request.method, headers, redirect: 'manual' }
    if (request.method !== 'GET' && request.method !== 'HEAD') init.body = request.body
    const res = await fetch(url.toString(), init)
    const out = new Headers(res.headers)
    out.set('Access-Control-Allow-Origin', '*')
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out })
  }
}
