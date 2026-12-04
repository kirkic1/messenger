// Thin proxy: clients connect to *.workers.dev (reachable in RU),
// this worker forwards API calls to the Cloudflare Pages Function
// and serves a small download page at / and /download.
const UPSTREAM = 'ms-storage.pages.dev'
// Shared with the phone agent and the Pages function. Internal only.
const PQ_SECRET = '7d7ae6ce469fea50078e06e72f94e65d75c9445db5df1db2'
const BIG_RESULT = 800000

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } })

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
    const rows = (await env.DB.prepare('SELECT id, owner, op, key, data, blob FROM jobs WHERE claim < ? ORDER BY at LIMIT 3').bind(now - 90000).all()).results || []
    if (rows.length) {
      const ids = rows.map((r) => r.id)
      const marks = ids.map(() => '?').join(',')
      try { await env.DB.prepare('UPDATE jobs SET claim = ? WHERE id IN (' + marks + ')').bind(now, ...ids).run() } catch {}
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


const PAGE = `<!doctype html><html lang="ru"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0e0f12">
<title>Скачать CornGram</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;color:#e8ecf4;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:radial-gradient(120% 90% at 8% -10%,#223056 0%,rgba(34,48,86,0) 58%),radial-gradient(120% 90% at 100% 108%,#2c1d49 0%,rgba(44,29,73,0) 58%),linear-gradient(165deg,#141b30 0%,#0e1224 55%,#171226 100%);display:flex;align-items:center;justify-content:center;padding:24px}
.card{width:100%;max-width:460px;background:rgba(18,22,42,.9);border:1px solid rgba(255,255,255,.08);border-radius:24px;padding:30px 24px 26px;box-shadow:0 24px 60px rgba(0,0,0,.5);text-align:center}
.logo{width:96px;height:96px;border-radius:24px;box-shadow:0 12px 30px rgba(245,166,35,.35);background:#171e2e}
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
<img class="logo" src="https://ms-web.kirkic1.workers.dev/icon-192.png" alt="CornGram">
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
    const handled = await phoneQueue(env, request, url)
    if (handled) return handled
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
