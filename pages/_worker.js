import { verifyEvent } from 'nostr-tools'
import { buildPushPayload } from '@block65/webcrypto-web-push'

const API = 'https://cloud-api.yandex.net/v1/disk'
const FOLDER = 'app:/ms'
// Phone-server queue lives in the ms-proxy worker (D1). Pages only handles auth.
const PHONE_QUEUE = 'https://ms-proxy.kirkic1.workers.dev'
const AGENT_TOKEN = '7d7ae6ce469fea50078e06e72f94e65d75c9445db5df1db2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400'
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

// For endpoints that must never be cached by the client.
const jsonNS = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store, max-age=0' } })

// D1-backed reliable storage in ms-proxy (queues, calls, sessions). KV is
// only used as a fallback for data written before this migration.
async function pq(path, body) {
  try {
    const r = await fetch(PHONE_QUEUE + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-pq': AGENT_TOKEN },
      body: JSON.stringify(body || {})
    })
    const d = await r.json().catch(() => null)
    return r.ok ? d : null
  } catch {
    return null
  }
}

// Small in-isolate cache of resolved audio streams (full mp4 bytes).
const AUDIO_CACHE = new Map()

// SoundCloud public client_id (extracted once, cached in KV for a day).
async function scClientId(env) {
  try {
    if (env.PUSH_KV) { const c = await env.PUSH_KV.get('sc:cid'); if (c) return c }
  } catch {}
  try {
    const html = await (await fetch('https://soundcloud.com', { headers: { 'User-Agent': 'Mozilla/5.0' } })).text()
    const urls = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js/g)].map((m) => m[0]).slice(0, 15)
    for (const u of urls) {
      try {
        const js = await (await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } })).text()
        const m = js.match(/client_id\s*[:=]\s*"([A-Za-z0-9]{20,})"/)
        if (m) {
          if (env.PUSH_KV) { try { await env.PUSH_KV.put('sc:cid', m[1], { expirationTtl: 86400 }) } catch {} }
          return m[1]
        }
      } catch {}
    }
  } catch {}
  return null
}

// The public address the client used (workers.dev proxy), not the internal pages.dev URL.
const publicOrigin = (request, url) => {
  try {
    const o = request.headers.get('x-orig-url')
    if (o) return new URL(o).origin
  } catch {}
  return url.origin
}

function checkAuth(request, url) {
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
    // Behind the ms-proxy worker the request URL is rewritten to pages.dev, but the
    // client signs the public workers.dev URL. The proxy forwards it in x-orig-url.
    const orig = request.headers.get('x-orig-url')
    const expected = (orig && /^https:\/\/[^/]+\/[^?]*$/.test(orig)) ? orig : url.origin + url.pathname
    if (u !== expected) return null
    if (!verifyEvent(ev)) return null
    return ev.pubkey
  } catch {
    return null
  }
}

// Simple per-key rate limit backed by KV. Returns false when the limit is hit.
async function rateLimit(env, key, max, ttl) {
  if (!env.PUSH_KV) return true
  try {
    const n = parseInt((await env.PUSH_KV.get(key)) || '0', 10)
    if (n >= max) return false
    await env.PUSH_KV.put(key, String(n + 1), { expirationTtl: ttl })
    return true
  } catch {
    return true
  }
}

async function ensureFolder(token) {  await fetch(`${API}/resources?path=${encodeURIComponent(FOLDER)}`, {
    method: 'PUT',
    headers: { Authorization: 'OAuth ' + token }
  }).catch(() => {})
}

const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const maskEmail = (e) => {
  const s = String(e || '')
  const at = s.indexOf('@')
  if (at < 1) return '***'
  return s.slice(0, 2) + '***' + s.slice(at)
}

const normEmail = (e) => String(e || '').trim().toLowerCase()

async function sendEmail(env, to, subject, html) {
  if (!env.BREVO_API_KEY || !env.BREVO_SENDER) return false
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { email: env.BREVO_SENDER, name: 'Мессенджер' },
        to: [{ email: to }],
        subject,
        htmlContent: html
      })
    })
    return res.ok
  } catch {
    return false
  }
}

const tgApi = async (env, method, body) => {
  if (!env.TG_TOKEN) return null
  try {
    const res = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    })
    return await res.json()
  } catch {
    return null
  }
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function getFcmAccessToken(env) {
  const now = Math.floor(Date.now() / 1000)
  const cached = await env.PUSH_KV.get('oauth:fcm', 'json').catch(() => null)
  if (cached && cached.exp > now + 60) return cached.token
  let sa = null
  try { sa = JSON.parse(env.FCM_SERVICE_ACCOUNT) } catch { return '' }
  if (!sa || !sa.client_email || !sa.private_key) return ''
  const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)))
  const unsigned = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  })
  try {
    const pem = String(sa.private_key).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
    const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0))
    const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)))
    const jwt = unsigned + '.' + b64u(sig)
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + encodeURIComponent(jwt)
    })
    const data = await res.json().catch(() => null)
    if (!data || !data.access_token) return ''
    await env.PUSH_KV.put('oauth:fcm', JSON.stringify({ token: data.access_token, exp: now + (data.expires_in || 3500) }), { expirationTtl: 3500 }).catch(() => {})
    return data.access_token
  } catch {
    return ''
  }
}

// Public download page. The storage domain used to answer with a bare
// {"error":"unauthorized"} on its root, which looked like the update site was
// dead. Keep this page self-contained and always pointing at this origin.
const PAGE = `<!doctype html><html lang="ru"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0e0f12">
<link rel="icon" type="image/png" href="/icon">
<title>Скачать CornGram</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;color:#e8ecf4;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:radial-gradient(120% 90% at 8% -10%,#223056 0%,rgba(34,48,86,0) 58%),radial-gradient(120% 90% at 100% 108%,#2c1d49 0%,rgba(44,29,73,0) 58%),linear-gradient(165deg,#141b30 0%,#0e1224 55%,#171226 100%);display:flex;align-items:center;justify-content:center;padding:24px}
.card{width:100%;max-width:460px;background:rgba(18,22,42,.9);border:1px solid rgba(255,255,255,.08);border-radius:24px;padding:30px 24px 26px;box-shadow:0 24px 60px rgba(0,0,0,.5);text-align:center}
.logo{display:block;margin:0 auto;width:96px;height:96px;border-radius:24px;box-shadow:0 12px 30px rgba(245,166,35,.35);background:#171e2e;object-fit:cover;border:1px solid rgba(255,255,255,.08)}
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
<img class="logo" src="/icon" alt="CornGram" width="96" height="96">
<h1>CornGram</h1>
<p class="sub">Приватный мессенджер для своих. Работает без VPN.</p>
<a class="btn" href="/apk" download>📥 Скачать для Android</a>
<a class="btn ghost" href="https://ms-web.kirkic1.workers.dev">🌐 Открыть в браузере</a>
<div class="feat"><span>сообщения</span><span>звонки</span><span>кружки</span><span>голосовые</span><span>фото и видео</span><span>шифрование</span></div>
<ol>
<li>Нажми «Скачать для Android» — скачается файл <b>messenger.apk</b>.</li>
<li>Открой его и разреши установку из этого источника, если телефон спросит.</li>
<li>Запусти CornGram и войди по логину и паролю.</li>
</ol>
<p class="note">Android может предупредить об установке «неизвестного приложения» — это нормально. Сообщения шифруются на устройстве.</p>
</div></body></html>`

// Read a file bundled with this Pages deployment. Local asset fetches are fast
// and never depend on GitHub, which is what made the download button hang.
async function readAsset(env, origin, path, method) {
  try {
    if (!env.ASSETS) return null
    const r = await env.ASSETS.fetch(new Request(new URL(path, origin), { method: method || 'GET' }))
    return r && r.status !== 404 ? r : null
  } catch {
    return null
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS })

    // Public landing/download page. This also makes the update site usable when
    // opened directly on the pages.dev domain.
    if ((request.method === 'GET' || request.method === 'HEAD') &&
        (url.pathname === '/' || url.pathname === '/download' || url.pathname === '/download.html')) {
      return new Response(request.method === 'HEAD' ? null : PAGE, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' }
      })
    }

    // Real app icon for the download page and the browser tab. Served from the
    // same deployment so it works on both workers.dev and pages.dev.
    if ((request.method === 'GET' || request.method === 'HEAD') && (url.pathname === '/icon' || url.pathname === '/icon.png')) {
      const r = await readAsset(env, url.origin, '/icon-192.png', request.method)
      if (!r) return new Response('', { status: 404 })
      const h = new Headers(r.headers)
      h.set('Content-Type', 'image/png')
      h.set('Cache-Control', 'public, max-age=86400')
      h.set('Access-Control-Allow-Origin', '*')
      return new Response(request.method === 'HEAD' ? null : r.body, { status: r.status, headers: h })
    }

    if (request.method === 'POST' && url.pathname === '/auth/get') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      const rlKey = 'rl:' + login
      const attempts = parseInt((await env.PUSH_KV.get(rlKey)) || '0', 10)
      if (attempts > 40) return json({ error: 'too many attempts' }, 429)
      await env.PUSH_KV.put(rlKey, String(attempts + 1), { expirationTtl: 600 }).catch(() => {})
      const rec = await env.PUSH_KV.get('acct:' + login, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      if ((await env.PUSH_KV.get('blocked:' + login)) === '1') return json({ error: 'blocked' }, 403)
      const token = String((body && body.token) || '')
      const tgId = await env.PUSH_KV.get('tg:' + login)
      const canOtp = !!tgId || !!rec.email
      if (rec.otp && canOtp) {
        let trusted = false
        if (token) {
          const list = await env.PUSH_KV.get('trust:' + login, 'json')
          if (Array.isArray(list)) {
            const h = await sha256Hex(token)
            trusted = list.some((t) => t.h === h && t.exp > Date.now())
          }
        }
        if (!trusted) return json({ needOtp: true, hint: tgId ? 'Telegram' : maskEmail(rec.email) })
      }
      return json({ salt: rec.salt, blob: rec.blob, sblob: rec.sblob || '', email: rec.email || '', otp: !!rec.otp, tg: !!tgId })
    }

    if (request.method === 'POST' && url.pathname === '/auth/otp/request') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      if (!env.BREVO_API_KEY || !env.BREVO_SENDER) return json({ error: 'email not configured' }, 503)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      const rec = await env.PUSH_KV.get('acct:' + login, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      const tgId = await env.PUSH_KV.get('tg:' + login)
      if (!tgId && !rec.email) return json({ error: 'no channel' }, 400)
      const rlKey = 'otprl:' + login
      const n = parseInt((await env.PUSH_KV.get(rlKey)) || '0', 10)
      if (n >= 5) return json({ error: 'too many codes' }, 429)
      await env.PUSH_KV.put(rlKey, String(n + 1), { expirationTtl: 600 }).catch(() => {})
      const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000))
      await env.PUSH_KV.put('otp:' + login, JSON.stringify({ h: await sha256Hex(code), exp: Date.now() + 600000 }), { expirationTtl: 600 })
      let ok = false
      let hint = ''
      if (tgId) {
        const sent = await tgApi(env, 'sendMessage', { chat_id: Number(tgId), text: 'Код входа в мессенджер: ' + code + '\nДействует 10 минут.' })
        ok = !!(sent && sent.ok)
        hint = 'Telegram'
      } else {
        ok = await sendEmail(env, rec.email, 'Код входа в мессенджер', `<div style="font-family:sans-serif"><p>Код для входа:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>Код действует 10 минут. Если это не вы — просто игнорируйте письмо.</p></div>`)
        hint = maskEmail(rec.email)
      }
      if (!ok) return json({ error: 'send failed' }, 502)
      return json({ ok: true, hint })
    }

    if (request.method === 'POST' && url.pathname === '/auth/otp/verify') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      const code = String((body && body.code) || '').trim()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      if (!/^\d{6}$/.test(code)) return json({ error: 'bad code' }, 400)
      const rec = await env.PUSH_KV.get('acct:' + login, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      if ((await env.PUSH_KV.get('blocked:' + login)) === '1') return json({ error: 'blocked' }, 403)
      const failKey = 'otpf:' + login
      const fails = parseInt((await env.PUSH_KV.get(failKey)) || '0', 10)
      if (fails >= 6) return json({ error: 'too many attempts' }, 429)
      const stored = await env.PUSH_KV.get('otp:' + login, 'json')
      if (!stored || stored.exp < Date.now()) return json({ error: 'code expired' }, 400)
      if (stored.h !== await sha256Hex(code)) {
        await env.PUSH_KV.put(failKey, String(fails + 1), { expirationTtl: 900 }).catch(() => {})
        return json({ error: 'wrong code' }, 400)
      }
      await env.PUSH_KV.delete(failKey)
      await env.PUSH_KV.delete('otp:' + login)
      const token = Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, '0')).join('')
      const h = await sha256Hex(token)
      const prev = await env.PUSH_KV.get('trust:' + login, 'json')
      const list = (Array.isArray(prev) ? prev : []).filter((t) => t.exp > Date.now()).slice(-4)
      list.push({ h, exp: Date.now() + 30 * 24 * 3600 * 1000 })
      await env.PUSH_KV.put('trust:' + login, JSON.stringify(list)).catch(() => {})
      const tgId = await env.PUSH_KV.get('tg:' + login)
      return json({ salt: rec.salt, blob: rec.blob, sblob: rec.sblob || '', email: rec.email || '', otp: !!rec.otp, tg: !!tgId, token })
    }

    if (request.method === 'POST' && url.pathname === '/auth/recover') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      const rlKey = 'rc:' + login
      const attempts = parseInt((await env.PUSH_KV.get(rlKey)) || '0', 10)
      if (attempts > 40) return json({ error: 'too many attempts' }, 429)
      await env.PUSH_KV.put(rlKey, String(attempts + 1), { expirationTtl: 600 }).catch(() => {})
      const rec = await env.PUSH_KV.get('acct:' + login, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      if ((await env.PUSH_KV.get('blocked:' + login)) === '1') return json({ error: 'blocked' }, 403)
      return json({ rblob: rec.rblob || '' })
    }

    // Password reset via a code sent to the user's Telegram bot.
    if (request.method === 'POST' && url.pathname === '/auth/reset/request') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      const rec = await env.PUSH_KV.get('acct:' + login, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      if ((await env.PUSH_KV.get('blocked:' + login)) === '1') return json({ error: 'blocked' }, 403)
      const tgId = await env.PUSH_KV.get('tg:' + login)
      if (!tgId) return json({ error: 'no telegram' }, 400)
      const rl = 'resetrl:' + login
      const n = parseInt((await env.PUSH_KV.get(rl)) || '0', 10)
      if (n >= 5) return json({ error: 'too many' }, 429)
      await env.PUSH_KV.put(rl, String(n + 1), { expirationTtl: 600 }).catch(() => {})
      const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000))
      await env.PUSH_KV.put('reset:' + login, JSON.stringify({ h: await sha256Hex(code), exp: Date.now() + 600000 }), { expirationTtl: 600 })
      const sent = await tgApi(env, 'sendMessage', { chat_id: Number(tgId), text: '🔑 Код для сброса пароля CornGram: ' + code + '\nДействует 10 минут. Если это не ты — просто игнорируй.' })
      if (!(sent && sent.ok)) return json({ error: 'send failed' }, 502)
      return json({ ok: true, hint: 'Telegram' })
    }

    if (request.method === 'POST' && url.pathname === '/auth/reset/verify') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      const code = String((body && body.code) || '').trim()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      if (!/^\d{6}$/.test(code)) return json({ error: 'bad code' }, 400)
      const rec = await env.PUSH_KV.get('acct:' + login, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      const failKey = 'resetf:' + login
      const fails = parseInt((await env.PUSH_KV.get(failKey)) || '0', 10)
      if (fails >= 6) return json({ error: 'too many attempts' }, 429)
      const stored = await env.PUSH_KV.get('reset:' + login, 'json')
      if (!stored || stored.exp < Date.now()) return json({ error: 'code expired' }, 400)
      if (stored.h !== await sha256Hex(code)) {
        await env.PUSH_KV.put(failKey, String(fails + 1), { expirationTtl: 900 }).catch(() => {})
        return json({ error: 'wrong code' }, 400)
      }
      await env.PUSH_KV.delete(failKey)
      const recovery = await env.PUSH_KV.get('reccode:' + login)
      const key = await env.PUSH_KV.get('akey:' + login)
      return json({ ok: true, recovery: recovery || '', key: key || '', salt: rec.salt || '', blob: rec.blob || '', sblob: rec.sblob || '', rblob: rec.rblob || '' })
    }

    // Public status (maintenance banner) — no auth.
    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/status') {
      const m = env.PUSH_KV ? await env.PUSH_KV.get('maint', 'json').catch(() => null) : null
      return jsonNS({ maint: !!(m && m.on), msg: (m && m.msg) || '' })
    }

    // Public update endpoints. The APK ships next to the worker, so a normal
    // update is served straight from Cloudflare. GitHub is only a fallback: it
    // used to be the first source, and when GitHub was slow the user got zero
    // bytes and an endless spinner.
    if ((request.method === 'GET' || request.method === 'HEAD') && (url.pathname === '/messenger.apk' || url.pathname === '/version.txt')) {
      const r = await readAsset(env, url.origin, url.pathname, request.method)
      if (!r) return json({ error: 'not found' }, 404)
      const h = new Headers(r.headers)
      h.set('Access-Control-Allow-Origin', '*')
      h.set('Cache-Control', 'public, max-age=60')
      if (url.pathname === '/messenger.apk') h.set('Content-Disposition', 'attachment; filename="messenger.apk"')
      return new Response(request.method === 'HEAD' ? null : r.body, { status: r.status, headers: h })
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/changelog.json') {
      const r = await readAsset(env, url.origin, '/changelog.json', request.method)
      if (r) {
        const h = new Headers(r.headers)
        h.set('Content-Type', 'application/json; charset=utf-8')
        h.set('Access-Control-Allow-Origin', '*')
        h.set('Cache-Control', 'public, max-age=300')
        return new Response(request.method === 'HEAD' ? null : r.body, { status: r.status, headers: h })
      }
      return json({ items: [] })
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/latest') {
      // Bundled release metadata first — no external network on the hot path.
      // latest.json carries both the sha and an ISO build date: clients built
      // before the sha-based check only understand the date, so an empty version
      // made them believe they were already up to date.
      // The sha always comes from version.txt (updated with every build), so a
      // stale latest.json can never make a fresh client skip a new release.
      // latest.json only supplies the ISO build date for pre-sha clients.
      let asha = ''
      let aver = ''
      const avr = await readAsset(env, url.origin, '/version.txt')
      if (avr) asha = (await avr.text()).trim().slice(0, 64)
      const alr = await readAsset(env, url.origin, '/latest.json')
      if (alr) {
        try {
          const j = await alr.json()
          aver = String((j && j.version) || '')
          if (!asha) asha = String((j && j.sha) || '').trim().slice(0, 64)
        } catch {}
      }
      if (asha) {
        const aar = await readAsset(env, url.origin, '/messenger.apk', 'HEAD')
        const asize = aar ? Number(aar.headers.get('content-length') || 0) : 0
        return jsonNS({ version: aver, sha: asha, size: asize, url: publicOrigin(request, url) + '/apk' })
      }
      let sha = ''
      let size = 0
      let lastMod = ''
      // Fallback: the GitHub release, with a hard timeout so it can never hang.
      try {
        const vr = await fetch('https://github.com/kirkic1/messenger/releases/download/apk-latest/version.txt?cb=' + Math.floor(Date.now() / 60000), { headers: { 'User-Agent': 'messenger-update' }, redirect: 'follow', signal: AbortSignal.timeout(8000) })
        if (vr.ok) sha = (await vr.text()).trim().slice(0, 64)
      } catch {}
      try {
        const r = await fetch('https://github.com/kirkic1/messenger/releases/download/apk-latest/messenger.apk?cb=' + Math.floor(Date.now() / 60000), { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(8000) })
        if (r.ok) { lastMod = r.headers.get('last-modified') || ''; size = Number(r.headers.get('content-length') || 0) }
      } catch {}
      if (sha || lastMod) return jsonNS({ version: lastMod, sha, size, url: publicOrigin(request, url) + '/apk' })
      try {
        const r = await fetch('https://api.github.com/repos/kirkic1/messenger/releases/tags/apk-latest', {
          headers: { 'User-Agent': 'messenger-update', Accept: 'application/vnd.github+json' },
          signal: AbortSignal.timeout(8000)
        })
        if (!r.ok) return json({ error: 'latest', status: r.status }, 502)
        const rel = await r.json()
        const asset = (rel.assets || [])[0] || {}
        return jsonNS({ version: rel.updated_at || rel.published_at || '', sha: '', size: asset.size || 0, url: publicOrigin(request, url) + '/apk' })
      } catch {
        return json({ error: 'latest failed' }, 502)
      }
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/apk') {
      // Fast path: the APK bundled with this deployment. Streams immediately,
      // so the browser starts receiving bytes at once.
      const aar = await readAsset(env, url.origin, '/messenger.apk', request.method)
      if (aar) {
        const h = new Headers(aar.headers)
        h.set('Access-Control-Allow-Origin', '*')
        h.set('Content-Type', 'application/vnd.android.package-archive')
        h.set('Content-Disposition', 'attachment; filename="messenger.apk"')
        h.set('Cache-Control', 'public, max-age=300')
        return new Response(request.method === 'HEAD' ? null : aar.body, { status: aar.status, headers: h })
      }
      // Fallback: the GitHub release. Cached at the edge for 30 minutes and
      // bounded by a timeout, so a blocked GitHub cannot hang the download.
      const cacheKey = new Request(url.origin + '/apk-current')
      try { const cached = await caches.default.match(cacheKey); if (cached) return cached } catch {}
      try {
        const r = await fetch('https://github.com/kirkic1/messenger/releases/download/apk-latest/messenger.apk?cb=' + Math.floor(Date.now() / 60000), { redirect: 'follow', signal: AbortSignal.timeout(25000) })
        if (r.ok) {
          const h = new Headers(CORS)
          h.set('Content-Type', 'application/vnd.android.package-archive')
          h.set('Content-Disposition', 'attachment; filename="messenger.apk"')
          const len = r.headers.get('content-length')
          if (len) h.set('Content-Length', len)
          h.set('Cache-Control', 'public, max-age=1800')
          const res = new Response(request.method === 'HEAD' ? null : r.body, { headers: h })
          if (request.method === 'GET') { try { await caches.default.put(cacheKey, res.clone()) } catch {} }
          return res
        }
      } catch {}
      return json({ error: 'apk unavailable' }, 502)
    }

    // Music search (legal 30s previews via the public Deezer catalogue).
    if (request.method === 'GET' && url.pathname === '/itunes') {
      const term = String(url.searchParams.get('term') || '').slice(0, 100)
      if (!term.trim()) return jsonNS({ results: [] })
      const cacheKey = 'music:' + term.toLowerCase()
      if (env.PUSH_KV) {
        try { const c = await env.PUSH_KV.get(cacheKey, 'json'); if (c && Array.isArray(c.results)) return jsonNS(c) } catch {}
      }
      try {
        const r = await fetch('https://api.deezer.com/search?limit=25&q=' + encodeURIComponent(term), { headers: { 'User-Agent': 'CornGram/1.0' } })
        if (!r.ok) return json({ error: 'music', status: r.status }, 502)
        const d = await r.json()
        const results = (d.data || []).map((t) => ({
          id: String(t.id || ''),
          title: t.title_short || t.title || '',
          artist: (t.artist && t.artist.name) || '',
          album: (t.album && t.album.title) || '',
          cover: (t.album && (t.album.cover_medium || t.album.cover)) || '',
          url: t.preview || '',
          link: t.link || '',
          dur: (t.duration || 0) * 1000
        })).filter((t) => t.url)
        const out = { results }
        if (env.PUSH_KV) { try { await env.PUSH_KV.put(cacheKey, JSON.stringify(out), { expirationTtl: 600 }) } catch {} }
        return jsonNS(out)
      } catch {
        return jsonNS({ results: [] })
      }
    }

    // YouTube music search (public Piped/Invidious instances, no key).
    if (request.method === 'GET' && url.pathname === '/yt') {
      const term = String(url.searchParams.get('term') || '').slice(0, 100)
      if (!term.trim()) return jsonNS({ results: [] })
      const cacheKey = 'yt2:' + term.toLowerCase()
      if (env.PUSH_KV) {
        try { const c = await env.PUSH_KV.get(cacheKey, 'json'); if (c && Array.isArray(c.results)) return jsonNS(c) } catch {}
      }
      const srcs = [
        { u: 'https://pipedapi.kavin.rocks/search?filter=music_songs&q=', t: 'piped' },
        { u: 'https://pipedapi.adminforge.de/search?filter=music_songs&q=', t: 'piped' },
        { u: 'https://api.piped.private.coffee/search?filter=music_songs&q=', t: 'piped' },
        { u: 'https://inv.nadeko.net/api/v1/search?type=video&q=', t: 'inv' },
        { u: 'https://invidious.nerdvpn.de/api/v1/search?type=video&q=', t: 'inv' }
      ]
      for (const s of srcs) {
        try {
          const r = await fetch(s.u + encodeURIComponent(term), { headers: { 'User-Agent': 'CornGram/1.0' } })
          if (!r.ok) continue
          const d = await r.json()
          let results = []
          if (s.t === 'piped') {
            results = (d.items || []).filter((v) => v && v.url).map((v) => ({
              id: String(v.url).replace('/watch?v=', ''),
              title: v.title || '',
              author: v.uploaderName || '',
              dur: (v.duration || 0) * 1000
            }))
          } else {
            results = (Array.isArray(d) ? d : []).filter((v) => v && v.videoId).map((v) => ({
              id: v.videoId,
              title: v.title || '',
              author: v.author || '',
              dur: (v.lengthSeconds || 0) * 1000
            }))
          }
          results = results.filter((v) => v.id).map((v) => ({
            ...v,
            thumb: 'https://i.ytimg.com/vi/' + v.id + '/mqdefault.jpg'
          })).slice(0, 25)
          if (results.length) {
            const out = { results }
            if (env.PUSH_KV) { try { await env.PUSH_KV.put(cacheKey, JSON.stringify(out), { expirationTtl: 600 }) } catch {} }
            return jsonNS(out)
          }
        } catch {}
      }
      return jsonNS({ results: [] })
    }

    // Thumbnail proxy (i.ytimg.com is throttled in RU; phone loads from workers.dev).
    if (request.method === 'GET' && url.pathname === '/img') {
      const u = String(url.searchParams.get('u') || '')
      if (!/^https:\/\/(i\.ytimg\.com|[a-z0-9]+\.sndcdn\.com)\//.test(u)) return new Response('bad', { status: 400 })
      try {
        const r = await fetch(u, { headers: { 'User-Agent': 'CornGram/1.0' }, cf: { cacheEverything: true, cacheTtl: 86400 } })
        if (!r.ok) return new Response('err', { status: 502 })
        const h = new Headers()
        h.set('Content-Type', r.headers.get('Content-Type') || 'image/jpeg')
        h.set('Cache-Control', 'public, max-age=86400')
        h.set('Access-Control-Allow-Origin', '*')
        return new Response(r.body, { status: 200, headers: h })
      } catch { return new Response('err', { status: 502 }) }
    }

    // Full audio stream proxied through our worker (phone only talks to workers.dev).
    if (request.method === 'GET' && url.pathname === '/yt/audio') {
      const id = String(url.searchParams.get('id') || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20)
      if (!id) return json({ error: 'bad id' }, 400)
      const now = Date.now()
      let entry = AUDIO_CACHE.get(id)
      const dbg = []
      if (!entry || now - entry.at > 600000) {
        const insts = [
          'https://api.piped.private.coffee',
          'https://pipedapi.kavin.rocks',
          'https://pipedapi.adminforge.de'
        ]
        for (const inst of insts) {
          try {
            const r = await fetch(inst + '/streams/' + id, { headers: { 'User-Agent': 'CornGram/1.0' } })
            if (!r.ok) { dbg.push(inst + ' streams ' + r.status); continue }
            const d = await r.json()
            let cand = (d.audioStreams || []).find((a) => a && a.url)
            if (!cand) {
              const vs = (d.videoStreams || []).filter((v) => v && v.url && !v.videoOnly)
              cand = vs.find((v) => /piped|private\.coffee/.test(v.url)) || vs[0]
            }
            if (!cand) { dbg.push(inst + ' no cand'); continue }
            const mr = await fetch(cand.url, { headers: { 'User-Agent': 'CornGram/1.0', 'Referer': inst + '/' } })
            if (!mr.ok && mr.status !== 206) { dbg.push(inst + ' media ' + mr.status); continue }
            const buf = new Uint8Array(await mr.arrayBuffer())
            if (!buf.length) { dbg.push(inst + ' empty'); continue }
            const mt = String(cand.mimeType || '')
            entry = { at: now, type: mt.indexOf('audio') === 0 ? mt : 'audio/mp4', buf }
            AUDIO_CACHE.set(id, entry)
            while (AUDIO_CACHE.size > 3) { const k = AUDIO_CACHE.keys().next().value; AUDIO_CACHE.delete(k) }
            break
          } catch (e) { dbg.push(inst + ' err ' + (e && e.message ? e.message.slice(0, 60) : 'x')) }
        }
      }
      if (!entry) return json({ error: 'no stream', dbg }, 502)
      const total = entry.buf.length
      const base = {
        'Content-Type': entry.type,
        'Accept-Ranges': 'bytes',
        'Content-Disposition': 'inline',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      }
      const range = request.headers.get('Range')
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range) || []
        let start = m[1] ? parseInt(m[1], 10) : 0
        let end = m[2] ? parseInt(m[2], 10) : total - 1
        if (isNaN(start) || start < 0) start = 0
        if (isNaN(end) || end >= total) end = total - 1
        if (start > end || start >= total) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + total, 'Access-Control-Allow-Origin': '*' } })
        const slice = entry.buf.slice(start, end + 1)
        return new Response(slice, {
          status: 206,
          headers: { ...base, 'Content-Range': 'bytes ' + start + '-' + end + '/' + total, 'Content-Length': String(slice.length) }
        })
      }
      return new Response(entry.buf, { status: 200, headers: { ...base, 'Content-Length': String(total) } })
    }

    // SoundCloud search (licensed platform; full tracks). If the cached
    // client_id rotated or SoundCloud is unreachable, fall back to Deezer's
    // 30-second public previews so search never comes up empty.
    if (request.method === 'GET' && url.pathname === '/sc/search') {
      const term = String(url.searchParams.get('term') || '').slice(0, 100)
      if (!term.trim()) return jsonNS({ results: [] })
      const cacheKey = 'scs:' + term.toLowerCase()
      if (env.PUSH_KV) { try { const c = await env.PUSH_KV.get(cacheKey, 'json'); if (c && Array.isArray(c.results) && c.results.length) return jsonNS(c) } catch {} }
      const fetchSc = async (cid) => {
        try {
          const r = await fetch('https://api-v2.soundcloud.com/search/tracks?q=' + encodeURIComponent(term) + '&client_id=' + cid + '&limit=25', { headers: { 'User-Agent': 'Mozilla/5.0' } })
          if (!r.ok) return null
          const d = await r.json()
          return (d.collection || []).filter((t) => t && t.id && t.streamable !== false).map((t) => ({
            id: 'sc' + t.id,
            sc: String(t.id),
            title: t.title || '',
            artist: (t.user && t.user.username) || '',
            avatar: (t.user && t.user.avatar_url) || '',
            dur: t.duration || 0,
            art: t.artwork_url || (t.user && t.user.avatar_url) || ''
          }))
        } catch { return null }
      }
      let results = []
      let cid = await scClientId(env)
      if (cid) results = (await fetchSc(cid)) || []
      if (!results.length && cid) {
        // The cached client_id is probably stale. Drop it and extract a fresh one.
        if (env.PUSH_KV) { try { await env.PUSH_KV.delete('sc:cid') } catch {} }
        const fresh = await scClientId(env)
        if (fresh && fresh !== cid) results = (await fetchSc(fresh)) || []
      }
      if (!results.length) {
        try {
          const r = await fetch('https://api.deezer.com/search?limit=25&q=' + encodeURIComponent(term), { headers: { 'User-Agent': 'CornGram/1.0' } })
          if (r.ok) {
            const d = await r.json()
            results = (d.data || []).filter((t) => t && t.preview).map((t) => ({
              id: 'dz' + t.id,
              url: t.preview,
              title: t.title || '',
              artist: (t.artist && t.artist.name) || '',
              dur: (t.duration || 30) * 1000,
              art: (t.album && t.album.cover_medium) || '',
              preview: true
            }))
          }
        } catch {}
      }
      const out = { results }
      if (env.PUSH_KV && results.length) { try { await env.PUSH_KV.put(cacheKey, JSON.stringify(out), { expirationTtl: 900 }) } catch {} }
      return jsonNS(out)
    }

    // Direct HLS URL for one track. The client caches it for ~45 minutes, so a
    // whole listening session costs one worker request, not hundreds.
    if (request.method === 'GET' && url.pathname === '/sc/url') {
      const id = String(url.searchParams.get('id') || '').replace(/[^0-9]/g, '').slice(0, 20)
      if (!id) return json({ error: 'bad id' }, 400)
      const cid = await scClientId(env)
      if (!cid) return json({ error: 'no cid' }, 502)
      try {
        const td = await (await fetch('https://api-v2.soundcloud.com/tracks/' + id + '?client_id=' + cid, { headers: { 'User-Agent': 'Mozilla/5.0' } })).json()
        const tr = (td.media && td.media.transcodings) || []
        const hls = tr.find((x) => x.format && x.format.protocol === 'hls' && /mp4/.test(x.format.mime_type)) || tr.find((x) => x.format && x.format.protocol === 'hls') || tr[0]
        if (!hls) return json({ error: 'no stream' }, 502)
        const rd = await (await fetch(hls.url + '?client_id=' + cid, { headers: { 'User-Agent': 'Mozilla/5.0' } })).json()
        if (!rd.url) return json({ error: 'no url' }, 502)
        return json({ url: rd.url, exp: Date.now() + 45 * 60 * 1000 })
      } catch { return json({ error: 'fail' }, 502) }
    }

    // SoundCloud HLS manifest. Segment URLs stay absolute: hls.js then talks to
    // the CDN directly, which keeps streaming off our Workers quota entirely.
    // (Also keeps old app versions fast: they used to fetch every segment here.)
    if (request.method === 'GET' && url.pathname === '/sc/stream') {
      const id = String(url.searchParams.get('id') || '').replace(/[^0-9]/g, '').slice(0, 20)
      if (!id) return json({ error: 'bad id' }, 400)
      const cid = await scClientId(env)
      if (!cid) return json({ error: 'no cid' }, 502)
      try {
        const td = await (await fetch('https://api-v2.soundcloud.com/tracks/' + id + '?client_id=' + cid, { headers: { 'User-Agent': 'Mozilla/5.0' } })).json()
        const tr = (td.media && td.media.transcodings) || []
        const hls = tr.find((x) => x.format && x.format.protocol === 'hls' && /mp4/.test(x.format.mime_type)) || tr.find((x) => x.format && x.format.protocol === 'hls') || tr[0]
        if (!hls) return json({ error: 'no stream' }, 502)
        const rd = await (await fetch(hls.url + '?client_id=' + cid, { headers: { 'User-Agent': 'Mozilla/5.0' } })).json()
        if (!rd.url) return json({ error: 'no url' }, 502)
        const mp = await fetch(rd.url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
        if (!mp.ok) return json({ error: 'manifest' }, 502)
        return new Response(await mp.text(), { headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } })
      } catch { return json({ error: 'fail' }, 502) }
    }

    // SoundCloud HLS segment/init proxy.
    if (request.method === 'GET' && url.pathname === '/sc/seg') {
      const u = String(url.searchParams.get('u') || '')
      if (!/^https:\/\/[A-Za-z0-9.-]*soundcloud\.(cloud|com)\//.test(u)) return new Response('bad', { status: 400 })
      try {
        const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } })
        if (!r.ok) return new Response('err', { status: 502 })
        const h = new Headers()
        h.set('Content-Type', r.headers.get('Content-Type') || 'application/octet-stream')
        h.set('Access-Control-Allow-Origin', '*')
        h.set('Cache-Control', 'public, max-age=3600')
        return new Response(r.body, { status: 200, headers: h })
      } catch { return new Response('err', { status: 502 }) }
    }

    // Song lyrics (public lyrics.ovh, no key).
    if (request.method === 'GET' && url.pathname === '/lyrics') {
      const artist = String(url.searchParams.get('artist') || '').slice(0, 80)
      const title = String(url.searchParams.get('title') || '').slice(0, 80)
      if (!artist || !title) return json({ error: 'bad' }, 400)
      try {
        const r = await fetch('https://api.lyrics.ovh/v1/' + encodeURIComponent(artist) + '/' + encodeURIComponent(title), { headers: { 'User-Agent': 'CornGram/1.0' } })
        if (!r.ok) return json({ error: 'none' }, 404)
        const d = await r.json()
        return jsonNS({ lyrics: String(d.lyrics || '').trim() })
      } catch {
        return json({ error: 'lyrics failed' }, 502)
      }
    }

    // Proxy a public VK document (schedule changes). Server-side fetch avoids CORS.
    if (request.method === 'GET' && url.pathname === '/vk/doc') {
      const target = url.searchParams.get('url') || ''
      let u = null
      try { u = new URL(target) } catch { return json({ error: 'bad url' }, 400) }
      const host = (u.hostname || '').toLowerCase()
      const okHost = host === 'vk.com' || host === 'vk.ru' || host.endsWith('.vk.com') || host.endsWith('.vk.ru') || host.endsWith('.userapi.com') || host.endsWith('.vk-cdn.net') || host.endsWith('.mycdn.me')
      if (!okHost) return json({ error: 'bad host' }, 400)
      const isDoc = /\/doc-?\d+_\d+/.test(u.pathname)
      const cacheKey = (isDoc ? 'vkdoc:' : 'vkpage:') + u.pathname.replace(/[^a-zA-Z0-9_]/g, '_')
      const cacheTtl = isDoc ? 7 * 24 * 3600 : 600
      if (env.PUSH_KV) {
        try {
          const cached = await env.PUSH_KV.get(cacheKey, 'arrayBuffer')
          if (cached && cached.byteLength > 500) {
            return new Response(cached, { headers: { ...CORS, 'Content-Type': isDoc ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
          }
        } catch {}
      }
      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
        'Accept': '*/*',
        'Accept-Language': 'ru-RU,ru;q=0.9',
        'Referer': 'https://vk.com/'
      }
      let r = null
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          r = await fetch(u.toString(), { redirect: 'follow', headers })
          if (r.ok) break
        } catch { r = null }
        await new Promise((res) => setTimeout(res, 500))
      }
      if (!r || !r.ok) return json({ error: 'vk', status: r ? r.status : 0 }, 502)
      try {
        const buf = await r.arrayBuffer()
        if (buf.byteLength > 8 * 1024 * 1024) return json({ error: 'too big' }, 413)
        const ct = r.headers.get('content-type') || 'application/octet-stream'
        if (env.PUSH_KV && buf.byteLength > 500) {
          try { await env.PUSH_KV.put(cacheKey, buf, { expirationTtl: cacheTtl }) } catch {}
        }
        return new Response(buf, { headers: { ...CORS, 'Content-Type': ct, 'Cache-Control': 'no-store' } })
      } catch {
        return json({ error: 'vk read failed' }, 502)
      }
    }

    // Telegram bot webhook: menu with buttons + account linking.
    if (request.method === 'POST' && url.pathname === '/tg/webhook') {
      if (!env.TG_TOKEN) return json({ ok: true })
      if (env.TG_WEBHOOK_SECRET) {
        const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || ''
        if (secret !== env.TG_WEBHOOK_SECRET) return json({ error: 'forbidden' }, 403)
      }
      let update = null
      try { update = await request.json() } catch {}

      const APP_URL = 'https://ms-web.kirkic1.workers.dev'
      // Two mirrors on purpose: workers.dev and pages.dev are blocked by
      // different Russian ISPs, so at least one link always opens.
      const DOWNLOAD_URL = 'https://ms-proxy.kirkic1.workers.dev/download'
      const DOWNLOAD_MIRROR = 'https://ms-proxy.kirkic1.workers.dev/download'
      const menu = {
        keyboard: [
          [{ text: '📱 Открыть CornGram' }],
          [{ text: '🔗 Как привязать' }, { text: 'ℹ️ Помощь' }]
        ],
        resize_keyboard: true,
        is_persistent: true
      }
      const adminMenu = {
        inline_keyboard: [
          [{ text: '📊 Статистика', callback_data: 'adm:stats' }, { text: '👥 Аккаунты', callback_data: 'adm:users:0' }],
          [{ text: '🔎 Найти юзера', callback_data: 'adm:find' }, { text: '📈 Активность', callback_data: 'adm:act' }],
          [{ text: '📢 Рассылка всем', callback_data: 'adm:broadcast' }],
          [{ text: '🛠 Обслуживание', callback_data: 'adm:maint' }, { text: '🧹 Сбросить лимиты', callback_data: 'adm:cache' }],
          [{ text: '🎉 Приколы', callback_data: 'adm:fun' }, { text: '🔗 Привязки TG', callback_data: 'adm:tglist' }],
          [{ text: '🔗 Ссылка', callback_data: 'adm:link' }, { text: '❓ Помощь', callback_data: 'adm:help' }]
        ]
      }
      const backHome = [{ text: '⬅️ В меню', callback_data: 'adm:home' }]
      const fmtD = (ts) => ts ? new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

      // Inline button presses (creator menu)
      const cb = update && update.callback_query
      if (cb) {
        const cid = cb.message && cb.message.chat && cb.message.chat.id
        const data = String(cb.data || '')
        await tgApi(env, 'answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {})
        const isAdmin = cid && (await env.PUSH_KV.get('admin:' + cid)) === '1'
        if (!isAdmin) return json({ ok: true })
        const send = (payload) => tgApi(env, 'sendMessage', { chat_id: cid, ...payload }).catch(() => {})
        const editOrSend = async (payload) => {
          if (cb.message && cb.message.message_id) {
            const r = await tgApi(env, 'editMessageText', { chat_id: cid, message_id: cb.message.message_id, ...payload }).catch(() => null)
            if (r && r.ok) return
          }
          await send(payload)
        }
        const cardFor = async (login) => {
          const rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null)
          if (!rec) return { text: '❌ Аккаунт «' + login + '» не найден.', reply_markup: { inline_keyboard: [[{ text: '👥 Аккаунты', callback_data: 'adm:users:0' }], backHome] } }
          const tgId = await env.PUSH_KV.get('tg:' + login)
          const blocked = (await env.PUSH_KV.get('blocked:' + login)) === '1'
          const txt = [
            '👤 Аккаунт «' + login + '»' + (rec.username ? ' (@' + rec.username + ')' : ''),
            'Статус: ' + (blocked ? '🚫 заблокирован' : '✅ активен'),
            'Почта: ' + (rec.email ? maskEmail(rec.email) : '—'),
            'OTP: ' + (rec.otp ? 'включён' : 'выключен'),
            'Telegram: ' + (tgId ? 'привязан' : 'нет'),
            'Обновлён: ' + fmtD(rec.updatedAt),
            'Ключ: ' + String(rec.pub || '').slice(0, 12) + '…'
          ].join('\n')
          return {
            text: txt,
            reply_markup: { inline_keyboard: [
              [{ text: '🔑 Код входа', callback_data: 'adm:ucode:' + login }, { text: '🧹 Лимиты', callback_data: 'adm:ulimits:' + login }],
              [{ text: '♻️ Код восстановления', callback_data: 'adm:urcode:' + login }],
              [blocked ? { text: '✅ Разблокировать', callback_data: 'adm:uunblock:' + login } : { text: '🚫 Заблокировать', callback_data: 'adm:ublock:' + login }, { text: '🔌 Отвязать TG', callback_data: 'adm:uunlink:' + login }],
              [{ text: '🔗 Привязать TG', callback_data: 'adm:utglink:' + login }],
              [{ text: '🗑 Удалить', callback_data: 'adm:ukill:' + login }],
              backHome
            ] }
          }
        }
        if (data === 'adm:home') {
          await editOrSend({ text: '🔐 Меню создателя CornGram', reply_markup: adminMenu })
        } else if (data === 'adm:stats') {
          const accts = await env.PUSH_KV.list({ prefix: 'acct:', limit: 1000 })
          const tgs = await env.PUSH_KV.list({ prefix: 'tg:', limit: 1000 })
          const blocked = await env.PUSH_KV.list({ prefix: 'blocked:', limit: 1000 })
          const today = new Date().toISOString().slice(0, 10)
          const regToday = parseInt((await env.PUSH_KV.get('stat:reg:' + today)) || '0', 10)
          const regAll = parseInt((await env.PUSH_KV.get('stat:reg:all')) || '0', 10)
          const m = await env.PUSH_KV.get('maint', 'json').catch(() => null)
          await editOrSend({
            text: [
              '📊 Статистика CornGram',
              '',
              '👥 Аккаунтов: ' + accts.keys.length,
              '🔗 Привязано к Telegram: ' + tgs.keys.length,
              '🚫 Заблокировано: ' + blocked.keys.length,
              '📝 Регистраций сегодня: ' + regToday,
              '📈 Регистраций всего: ' + regAll,
              '🛠 Обслуживание: ' + (m && m.on ? 'ВКЛ' : 'выкл'),
              '⏱ ' + new Date().toLocaleString('ru-RU')
            ].join('\n'),
            reply_markup: { inline_keyboard: [[{ text: '🔄 Обновить', callback_data: 'adm:stats' }], backHome] }
          })
        } else if (data.startsWith('adm:users')) {
          const page = Math.max(0, parseInt(data.split(':')[2] || '0', 10) || 0)
          const per = 8
          const accts = await env.PUSH_KV.list({ prefix: 'acct:', limit: 1000 })
          const logins = accts.keys.map((k) => k.name.slice(5)).sort()
          const slice = logins.slice(page * per, page * per + per)
          const rows = []
          for (const l of slice) {
            const r = await env.PUSH_KV.get('acct:' + l, 'json').catch(() => null)
            rows.push([{ text: '👤 ' + l + (r && r.username ? ' (@' + r.username + ')' : ''), callback_data: 'adm:u:' + l }])
          }
          const nav = []
          if (page > 0) nav.push({ text: '⬅️', callback_data: 'adm:users:' + (page - 1) })
          nav.push({ text: (page + 1) + ' / ' + Math.max(1, Math.ceil(logins.length / per)), callback_data: 'adm:noop' })
          if ((page + 1) * per < logins.length) nav.push({ text: '➡️', callback_data: 'adm:users:' + (page + 1) })
          if (nav.length) rows.push(nav)
          rows.push(backHome)
          await editOrSend({ text: '👥 Аккаунты: ' + logins.length + ' (стр. ' + (page + 1) + ')', reply_markup: { inline_keyboard: rows } })
        } else if (data.startsWith('adm:u:')) {
          await editOrSend(await cardFor(data.slice(6)))
        } else if (data.startsWith('adm:ublock:')) {
          const login = data.slice(11)
          await env.PUSH_KV.put('blocked:' + login, '1')
          await editOrSend(await cardFor(login))
        } else if (data.startsWith('adm:uunblock:')) {
          const login = data.slice(13)
          await env.PUSH_KV.delete('blocked:' + login)
          await editOrSend(await cardFor(login))
        } else if (data.startsWith('adm:uunlink:')) {
          const login = data.slice(12)
          await env.PUSH_KV.delete('tg:' + login)
          await editOrSend(await cardFor(login))
        } else if (data.startsWith('adm:utglink:')) {
          const login = data.slice(12)
          await env.PUSH_KV.put('admin:tglink:' + cid, login, { expirationTtl: 600 })
          await send({ text: '🔗 Пришли числовой chat id Telegram для аккаунта «' + login + '» (список — «Привязки TG»). Отмена — /cancel.' })
        } else if (data === 'adm:tglist') {
          const tgs = await env.PUSH_KV.list({ prefix: 'tg:', limit: 1000 })
          const lines = []
          for (const k of tgs.keys) { const v = await env.PUSH_KV.get(k.name); lines.push('• ' + k.name.slice(3) + ' → ' + v) }
          await editOrSend({ text: '🔗 Привязки Telegram (' + tgs.keys.length + '):\n' + (lines.slice(0, 40).join('\n') || 'нет'), reply_markup: { inline_keyboard: [[{ text: '🔄 Обновить', callback_data: 'adm:tglist' }], backHome] } })
        } else if (data.startsWith('adm:urcode:')) {
          const login = data.slice(12)
          const rc = await env.PUSH_KV.get('reccode:' + login).catch(() => null)
          if (rc) await send({ text: '♻️ Код восстановления для «' + login + '»:\n`' + rc + '`\n\nС ним пользователь может в приложении: «Забыли пароль?» → ввести логин + этот код + новый пароль. Переписка сохранится.', reply_markup: { inline_keyboard: [[{ text: '⬅️ К аккаунту', callback_data: 'adm:u:' + login }], backHome] } })
          else await send({ text: '⚠️ Код восстановления для «' + login + '» пока не сохранён на сервере (аккаунт ещё не открывали в обновлённом приложении).', reply_markup: { inline_keyboard: [[{ text: '⬅️ К аккаунту', callback_data: 'adm:u:' + login }], backHome] } })
        } else if (data.startsWith('adm:ulimits:')) {
          const login = data.slice(12)
          for (const p of ['rl:', 'otprl:', 'otpf:', 'rc:']) await env.PUSH_KV.delete(p + login)
          await send({ text: '🧹 Лимиты для «' + login + '» сброшены.', reply_markup: { inline_keyboard: [[{ text: '⬅️ К аккаунту', callback_data: 'adm:u:' + login }], backHome] } })
        } else if (data.startsWith('adm:ucode:')) {
          const login = data.slice(10)
          const rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null)
          const tgId = await env.PUSH_KV.get('tg:' + login)
          if (!rec) { await send({ text: '❌ Аккаунт не найден.' }) }
          else if (!tgId && !rec.email) { await send({ text: '⚠️ У аккаунта нет ни Telegram, ни почты для отправки кода.' }) }
          else {
            const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000))
            await env.PUSH_KV.put('otp:' + login, JSON.stringify({ h: await sha256Hex(code), exp: Date.now() + 600000 }), { expirationTtl: 600 })
            let ok = false
            if (tgId) { const s = await tgApi(env, 'sendMessage', { chat_id: Number(tgId), text: 'Код входа в мессенджер: ' + code + '\nДействует 10 минут.' }); ok = !!(s && s.ok) }
            else ok = await sendEmail(env, rec.email, 'Код входа в мессенджер', '<div style="font-family:sans-serif"><p>Код для входа:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">' + code + '</p><p>Код действует 10 минут.</p></div>')
            await send({ text: ok ? ('🔑 Код отправлен (' + (tgId ? 'Telegram' : maskEmail(rec.email)) + ').') : '⚠️ Не удалось отправить код.', reply_markup: { inline_keyboard: [[{ text: '⬅️ К аккаунту', callback_data: 'adm:u:' + login }], backHome] } })
          }
        } else if (data.startsWith('adm:ukill2:')) {
          const login = data.slice(11)
          const rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null)
          await env.PUSH_KV.delete('acct:' + login)
          await env.PUSH_KV.delete('tg:' + login)
          await env.PUSH_KV.delete('trust:' + login)
          await env.PUSH_KV.delete('blocked:' + login)
          await env.PUSH_KV.delete('otp:' + login)
          if (rec && rec.pub) { await env.PUSH_KV.delete('sub:' + rec.pub); await env.PUSH_KV.delete('fcm:' + rec.pub) }
          await editOrSend({ text: '🗑 Аккаунт «' + login + '» удалён.', reply_markup: { inline_keyboard: [[{ text: '👥 Аккаунты', callback_data: 'adm:users:0' }], backHome] } })
        } else if (data.startsWith('adm:ukill:')) {
          const login = data.slice(10)
          await editOrSend({ text: '🗑 Удалить аккаунт «' + login + '»? Это необратимо.', reply_markup: { inline_keyboard: [[{ text: '✅ Да, удалить', callback_data: 'adm:ukill2:' + login }], [{ text: 'Отмена', callback_data: 'adm:u:' + login }]] } })
        } else if (data === 'adm:find') {
          await env.PUSH_KV.put('admin:find:' + cid, '1', { expirationTtl: 600 })
          await send({ text: '🔎 Отправь логин аккаунта следующим сообщением (например: test532896). Отмена — /cancel.' })
        } else if (data === 'adm:act') {
          const list = await env.PUSH_KV.list({ prefix: 'stat:log:', limit: 1000 })
          const keys = list.keys.map((k) => k.name).sort().slice(-15).reverse()
          const lines = keys.map((k) => { const p = k.split(':'); return '• ' + p[3] + ' — ' + fmtD(Number(p[2])) })
          await editOrSend({ text: '📈 Последние регистрации:\n' + (lines.join('\n') || 'пока нет'), reply_markup: { inline_keyboard: [[{ text: '🔄 Обновить', callback_data: 'adm:act' }], backHome] } })
        } else if (data === 'adm:broadcast') {
          await env.PUSH_KV.put('admin:bcast:' + cid, '1', { expirationTtl: 600 })
          await send({ text: '📢 Отправь текст для рассылки следующим сообщением (в течение 10 минут). Отмена — /cancel.' })
        } else if (data === 'adm:maint') {
          const m = await env.PUSH_KV.get('maint', 'json').catch(() => null)
          await editOrSend({ text: '🛠 Режим обслуживания: ' + (m && m.on ? 'ВКЛ' : 'выкл') + (m && m.msg ? ('\nТекст: ' + m.msg) : '') + '\n\nКогда включён, приложение показывает предупреждение.', reply_markup: { inline_keyboard: [[{ text: '🟢 Включить', callback_data: 'adm:maint:on' }, { text: '⚪️ Выключить', callback_data: 'adm:maint:off' }], backHome] } })
        } else if (data === 'adm:maint:on') {
          await env.PUSH_KV.put('maint', JSON.stringify({ on: true, msg: 'Ведутся технические работы. Скоро вернёмся 🌽', ts: Date.now() }))
          await editOrSend({ text: '🛠 Режим обслуживания ВКЛЮЧЁН.', reply_markup: { inline_keyboard: [[{ text: '⬅️ Назад', callback_data: 'adm:maint' }], backHome] } })
        } else if (data === 'adm:maint:off') {
          await env.PUSH_KV.put('maint', JSON.stringify({ on: false, msg: '', ts: Date.now() }))
          await editOrSend({ text: '🛠 Режим обслуживания выключен.', reply_markup: { inline_keyboard: [[{ text: '⬅️ Назад', callback_data: 'adm:maint' }], backHome] } })
        } else if (data === 'adm:cache') {
          let n = 0
          for (const p of ['rl:', 'otprl:', 'otpf:', 'rc:', 'rl:tr:', 'rl:ai:', 'rl:translate:']) {
            const list = await env.PUSH_KV.list({ prefix: p, limit: 1000 })
            for (const k of list.keys) { await env.PUSH_KV.delete(k.name); n++ }
          }
          await editOrSend({ text: '🧹 Сброшено лимитов: ' + n, reply_markup: { inline_keyboard: [backHome] } })
        } else if (data === 'adm:fun') {
          await editOrSend({ text: '🎉 Приколы и мелочи:', reply_markup: { inline_keyboard: [
            [{ text: '🎲 Кубик', callback_data: 'adm:f:dice' }, { text: '🪙 Монетка', callback_data: 'adm:f:coin' }],
            [{ text: '🎱 Шар', callback_data: 'adm:f:8ball' }, { text: '🎯 Число', callback_data: 'adm:f:random' }],
            [{ text: '🌽 Прогноз', callback_data: 'adm:f:corn' }, { text: '😄 Факт', callback_data: 'adm:f:fact' }],
            [{ text: '🎨 Цвет дня', callback_data: 'adm:f:color' }, { text: '🔐 Пароль', callback_data: 'adm:f:pass' }],
            [{ text: '🍀 Пожелание', callback_data: 'adm:f:wish' }],
            backHome
          ] } })
        } else if (data.startsWith('adm:f:')) {
          const k = data.slice(6)
          let t = ''
          if (k === 'dice') t = '🎲 Выпало: ' + (1 + Math.floor(Math.random() * 6))
          else if (k === 'coin') t = Math.random() < 0.5 ? '🪙 Орёл' : '🪙 Решка'
          else if (k === '8ball') { const a = ['Определённо да', 'Скорее да', 'Не могу сказать', 'Скорее нет', 'Определённо нет', 'Спроси позже', 'Даже не думай', 'Всё зависит от тебя']; t = '🎱 ' + a[Math.floor(Math.random() * a.length)] }
          else if (k === 'random') t = '🎯 ' + (1 + Math.floor(Math.random() * 100))
          else if (k === 'corn') { const a = ['День сложится ровно и сладко, как початок 🌽', 'Ждёт урожай хороших новостей', 'Не лузгай — действуй', 'Тянись к солнцу, как кукуруза', 'Отличный день для большого дела', 'Попкорн-настроение: лёгкое и взрывное']; t = '🌽 Кукурузный прогноз:\n' + a[Math.floor(Math.random() * a.length)] }
          else if (k === 'fact') { const a = ['Кукурузу выращивают уже более 9000 лет.', 'В початке кукурузы обычно чётное число рядов зёрен.', 'Молния в 5 раз горячее поверхности Солнца.', 'У осьминога три сердца.', 'Бананы — это ягоды, а малина — нет.', 'Мёд не портится тысячелетиями.']; t = '😄 ' + a[Math.floor(Math.random() * a.length)] }
          else if (k === 'color') { t = '🎨 Цвет дня: #' + Array.from(crypto.getRandomValues(new Uint8Array(3))).map((b) => b.toString(16).padStart(2, '0')).join('') }
          else if (k === 'pass') { const ch = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; t = '🔐 Пароль: ' + Array.from(crypto.getRandomValues(new Uint8Array(16))).map((b) => ch[b % ch.length]).join('') }
          else if (k === 'wish') { const a = ['Пусть всё получится!', 'Ты справишься 💪', 'Хорошего дня и вкусного кофе', 'Пусть удача будет рядом', 'Сегодня твой день 🌽']; t = '🍀 ' + a[Math.floor(Math.random() * a.length)] }
          await send({ text: t, reply_markup: { inline_keyboard: [[{ text: '🎉 Ещё', callback_data: 'adm:f:' + k }], [{ text: '⬅️ Назад', callback_data: 'adm:fun' }], backHome] } })
        } else if (data === 'adm:link') {
          await editOrSend({ text: '🔗 Ссылка на приложение:\n' + DOWNLOAD_URL + '\nЗеркало: ' + DOWNLOAD_MIRROR, reply_markup: { inline_keyboard: [[{ text: '📥 Открыть страницу', url: DOWNLOAD_URL }], [{ text: '📥 Зеркало', url: DOWNLOAD_MIRROR }], backHome] } })
        } else if (data === 'adm:help') {
          await editOrSend({ text: '❓ Команды создателя:\n/admin <пароль> — открыть меню\n/panel — открыть меню\n/cancel — отмена\n\nКнопки: статистика, аккаунты (блок/удаление/код/лимиты), поиск, активность, рассылка, обслуживание, приколы.', reply_markup: { inline_keyboard: [backHome] } })
        } else if (data === 'adm:noop') {
          // страница-индикатор, действий не требует
        } else {
          await send({ text: '🔐 Меню создателя', reply_markup: adminMenu })
        }
        return json({ ok: true })
      }

      const msg = update && update.message
      if (msg && msg.text) {
        const chatId = msg.chat.id
        const text = String(msg.text)
        const send = (payload) => tgApi(env, 'sendMessage', { chat_id: chatId, ...payload }).catch(() => {})

        // Secret creator command
        const adminM = text.match(/^\/admin\s+(\S+)/)
        if (adminM) {
          if (env.ADMIN_PASSWORD && adminM[1] === env.ADMIN_PASSWORD) {
            await env.PUSH_KV.put('admin:' + chatId, '1')
            await send({ text: '🔐 Доступ к меню создателя открыт.', reply_markup: adminMenu })
          } else {
            await send({ text: '⛔ Неверный пароль.' })
          }
          return json({ ok: true })
        }
        if (/^\/cancel\b/.test(text)) {
          await env.PUSH_KV.delete('admin:bcast:' + chatId)
          await env.PUSH_KV.delete('admin:find:' + chatId)
          await env.PUSH_KV.delete('admin:tglink:' + chatId)
          await send({ text: 'Отменено.', reply_markup: menu })
          return json({ ok: true })
        }
        if (/^\/admin\b/.test(text)) {
          await send({ text: '🔐 Введи пароль: /admin <пароль>' })
          return json({ ok: true })
        }
        if (/^\/panel\b/.test(text) && (await env.PUSH_KV.get('admin:' + chatId)) === '1') {
          await send({ text: '🔐 Меню создателя', reply_markup: adminMenu })
          return json({ ok: true })
        }
        // Find-user capture
        if ((await env.PUSH_KV.get('admin:find:' + chatId)) === '1') {
          await env.PUSH_KV.delete('admin:find:' + chatId)
          let login = text.trim().toLowerCase().replace(/^@/, '')
          if (!/^[a-z0-9_]{3,24}$/.test(login)) { await send({ text: '⚠️ Неверный логин.', reply_markup: adminMenu }); return json({ ok: true }) }
          let rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null)
          if (!rec) {
            const viaUname = await env.PUSH_KV.get('uname:' + login).catch(() => null)
            if (viaUname) { login = viaUname; rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null) }
          }
          if (!rec) { await send({ text: '❌ Аккаунт «' + login + '» не найден (ни по логину, ни по @юзернейму).', reply_markup: adminMenu }); return json({ ok: true }) }
          const tgId = await env.PUSH_KV.get('tg:' + login)
          const blocked = (await env.PUSH_KV.get('blocked:' + login)) === '1'
          await send({ text: '👤 «' + login + '»' + (rec.username ? ' (@' + rec.username + ')' : '') + '\nСтатус: ' + (blocked ? '🚫 заблокирован' : '✅ активен') + '\nПочта: ' + (rec.email ? maskEmail(rec.email) : '—') + '\nTelegram: ' + (tgId ? 'привязан' : 'нет') + '\nОбновлён: ' + fmtD(rec.updatedAt), reply_markup: { inline_keyboard: [[{ text: '🚫 Заблокировать', callback_data: 'adm:ublock:' + login }, { text: '🔑 Код', callback_data: 'adm:ucode:' + login }], [{ text: '🗑 Удалить', callback_data: 'adm:ukill:' + login }], backHome] } })
          return json({ ok: true })
        }
        // Fun commands
        if (/^\/dice\b/.test(text)) { await send({ text: '🎲 Выпало: ' + (1 + Math.floor(Math.random() * 6)), reply_markup: menu }); return json({ ok: true }) }
        if (/^\/coin\b/.test(text)) { await send({ text: Math.random() < 0.5 ? '🪙 Орёл' : '🪙 Решка', reply_markup: menu }); return json({ ok: true }) }
        if (/^\/8ball\b/.test(text)) {
          const ans = ['Определённо да', 'Скорее да', 'Не могу сказать', 'Скорее нет', 'Определённо нет', 'Спроси позже', 'Даже не думай', 'Всё зависит от тебя']
          await send({ text: '🎱 ' + ans[Math.floor(Math.random() * ans.length)], reply_markup: menu })
          return json({ ok: true })
        }
        if (/^\/random\b/.test(text)) {
          const m = text.match(/^\/random\s+(-?\d+)\s+(-?\d+)/)
          let a = 1, b = 100
          if (m) { a = parseInt(m[1], 10); b = parseInt(m[2], 10) }
          if (!(b > a)) b = a + 100
          await send({ text: '🎯 ' + (a + Math.floor(Math.random() * (b - a + 1))), reply_markup: menu })
          return json({ ok: true })
        }
        // TG-link capture (creator)
        if (await env.PUSH_KV.get('admin:tglink:' + chatId)) {
          const login = await env.PUSH_KV.get('admin:tglink:' + chatId)
          await env.PUSH_KV.delete('admin:tglink:' + chatId)
          const cidTxt = text.trim()
          const rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null)
          if (!/^-?\d{5,20}$/.test(cidTxt)) { await send({ text: '⚠️ Нужен числовой chat id.', reply_markup: adminMenu }); return json({ ok: true }) }
          if (!rec) { await send({ text: '❌ Аккаунт не найден.', reply_markup: adminMenu }); return json({ ok: true }) }
          await env.PUSH_KV.put('tg:' + login, cidTxt)
          await send({ text: '✅ Telegram привязан к «' + login + '».', reply_markup: adminMenu })
          return json({ ok: true })
        }
        // Broadcast capture
        if ((await env.PUSH_KV.get('admin:bcast:' + chatId)) === '1') {
          await env.PUSH_KV.delete('admin:bcast:' + chatId)
          const tgs = await env.PUSH_KV.list({ prefix: 'tg:', limit: 1000 })
          let sent = 0
          for (const k of tgs.keys) {
            const cid = await env.PUSH_KV.get(k.name)
            if (cid) { const r = await tgApi(env, 'sendMessage', { chat_id: Number(cid), text }).catch(() => null); if (r && r.ok) sent++ }
          }
          await send({ text: '📢 Рассылка отправлена: ' + sent + ' из ' + tgs.keys.length, reply_markup: adminMenu })
          return json({ ok: true })
        }

        const startM = text.match(/^\/start\s+(\S+)/)
        if (startM) {
          const link = await env.PUSH_KV.get('tglink:' + startM[1], 'json')
          if (link && link.exp > Date.now()) {
            await env.PUSH_KV.put('tg:' + link.login, String(chatId))
            await env.PUSH_KV.delete('tglink:' + startM[1])
            await send({ text: '✅ Готово! Аккаунт привязан. Сюда будут приходить коды входа и восстановления.', reply_markup: menu })
          } else {
            await send({ text: '⚠️ Ссылка устарела. Вернись в приложение → Настройки → «Telegram для кодов» → «привязать».', reply_markup: menu })
          }
        } else if (text.includes('Открыть CornGram')) {
          await send({
            text: 'CornGram — приватный мессенджер для своих. Работает без VPN.',
            reply_markup: { inline_keyboard: [[{ text: '📥 Скачать приложение', url: DOWNLOAD_URL }], [{ text: '📥 Зеркало', url: DOWNLOAD_MIRROR }], [{ text: '🌐 Открыть в браузере', url: APP_URL }]] }
          })
        } else if (text.includes('Как привязать')) {
          await send({
            text: 'Как привязать аккаунт:\n1. Открой CornGram\n2. Настройки → «Telegram для кодов»\n3. Нажми «привязать» и перейди по ссылке\n\nПосле этого сюда будут приходить коды входа.',
            reply_markup: menu
          })
        } else if (text.includes('Помощь')) {
          await send({
            text: 'Я бот CornGram 🌽\nПрисылаю коды входа и восстановления пароля.\n\nКоманды:\n/start — меню\n/menu — меню\n\nСкачать приложение: ' + DOWNLOAD_URL,
            reply_markup: menu
          })
        } else {
          await send({
            text: 'Привет! Это бот CornGram 🌽\nЗдесь приходят коды входа и восстановления пароля.\n\nСкачать приложение: ' + DOWNLOAD_URL,
            reply_markup: menu
          })
        }
      }
      return json({ ok: true })
    }

    // Distribute the Termux scripts (local server + worker agent).
    if (request.method === 'GET' && (url.pathname === '/phone-server.mjs' || url.pathname === '/phone-agent.mjs')) {
      if (env.ASSETS) {
        const ar = await env.ASSETS.fetch(new Request(new URL(url.pathname, url.origin)))
        if (ar.status !== 404) return new Response(ar.body, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
      }
      return json({ error: 'not found' }, 404)
    }

    // Phone agent (reverse tunnel): the agent polls with a shared secret.
    if ((url.pathname === '/phone/poll' || url.pathname === '/phone/done') && request.method === 'POST') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let b = null
      try { b = await request.json() } catch {}
      if (String((b && b.token) || '') !== '7d7ae6ce469fea50078e06e72f94e65d75c9445db5df1db2') return json({ error: 'bad token' }, 401)
      if (url.pathname === '/phone/poll') {
        const q = (await env.PUSH_KV.get('pj:q', 'json').catch(() => null)) || []
        const now = Date.now()
        const arr = Array.isArray(q) ? q.slice(-100) : []
        // Claim up to 3 free jobs. Finished jobs are removed even if their
        // claim has not expired yet (done no longer rewrites the queue).
        const candidates = []
        for (const e of arr) {
          if (!e || !e.id) continue
          if (e.claim && now - e.claim <= 90000) continue
          candidates.push(e)
          if (candidates.length >= 3) break
        }
        const jobs = []
        const missing = []
        let changed = false
        for (const e of candidates) {
          try {
            const j = await env.PUSH_KV.get('pj:' + e.id, 'json')
            if (j && j.id && j.op) {
              e.claim = now
              jobs.push(j)
              changed = true
            } else missing.push(e)
          } catch {
            e.claim = now
            changed = true
          }
        }
        if (missing.length) {
          const drop = new Set(missing)
          const keep = arr.filter((e) => !drop.has(e))
          await env.PUSH_KV.put('pj:q', JSON.stringify(keep)).catch(() => {})
        } else if (changed) {
          await env.PUSH_KV.put('pj:q', JSON.stringify(arr)).catch(() => {})
        }
        return json({ jobs })
      }
      const doneId = String(b.id || '')
      // Do NOT rewrite the queue here: a second agent or a concurrent enqueue
      // would be clobbered. The poll removes finished ids that lost pj:<id>.
      await env.PUSH_KV.delete('pj:' + doneId).catch(() => {})
      if (b.res !== undefined) await env.PUSH_KV.put('pr:' + doneId, JSON.stringify(b.res), { expirationTtl: 1800 }).catch(() => {})
      return json({ ok: true })
    }

    // Static files deployed alongside the worker (APK + version) — serve via ASSETS.
    if (request.method === 'GET' && (url.pathname === '/version.txt' || url.pathname === '/messenger.apk')) {
      if (env.ASSETS) {
        const ar = await env.ASSETS.fetch(request)
        if (ar.status !== 404) {
          const headers = new Headers(ar.headers)
          if (url.pathname === '/messenger.apk') headers.set('Content-Disposition', 'attachment; filename="messenger.apk"')
          return new Response(ar.body, { status: ar.status, headers })
        }
      }
      return json({ error: 'not found' }, 404)
    }

    const pub = checkAuth(request, url)
    if (!pub) return json({ error: 'unauthorized' }, 401)

    // Phone storage for the signed-in user (queued to the phone agent).
    if ((url.pathname === '/phone/job' || url.pathname === '/phone/res') && request.method === 'POST') {
      let b = null
      try { b = await request.json() } catch {}
      if (url.pathname === '/phone/job') {
        try {
          const op = String(b.op || '')
          if (!['put', 'get', 'list', 'del', 'health', 'info', 'mirror'].includes(op)) return json({ error: 'bad op' }, 400)
          const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
          let key = String(b.key || '')
          let data = b.data === undefined ? '' : String(b.data)
          let blob = false
          if (op === 'mirror') {
            // Copy files that are already on Disk: the phone downloads them
            // directly, so no media body passes through KV/D1.
            const src = Array.isArray(b.items) ? b.items.slice(0, 24) : []
            const items = []
            for (const it of src) {
              const pathIn = String((it && it.path) || '')
              const name = String((it && it.name) || pathIn.split('/').pop() || '')
              if (!pathIn.startsWith(FOLDER + '/') || pathIn.includes('..')) continue
              if (!/^[a-f0-9]{16,64}\.(bin|jpg|webm|mp4)$/.test(name)) continue
              try {
                const r = await fetch(`${API}/resources/download?path=${encodeURIComponent(pathIn)}`, { headers: { Authorization: 'OAuth ' + env.YANDEX_TOKEN } })
                if (!r.ok) continue
                const { href } = await r.json()
                if (href) items.push({ key: name, href })
              } catch {}
            }
            if (!items.length) return json({ error: 'no items' }, 400)
            key = ''
            data = JSON.stringify(items)
          } else if (op === 'put' && data.length > 800000) {
            try { await env.PUSH_KV.put('pj:' + id, data, { expirationTtl: 3600 }) } catch { return json({ error: 'queue storage' }, 500) }
            data = ''
            blob = true
          }
          const r = await fetch(PHONE_QUEUE + '/pq/enqueue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-pq': AGENT_TOKEN },
            body: JSON.stringify({ id, owner: pub, op, key, data, blob })
          })
          const d = await r.json().catch(() => null)
          if (!r.ok || !d || !d.ok) return json({ error: (d && d.error) || 'queue' }, 503)
          return json({ ok: true, id })
        } catch (e) { return json({ error: 'job: ' + String((e && e.message) || e) }, 500) }
      }
      try {
        const r = await fetch(PHONE_QUEUE + '/pq/res', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-pq': AGENT_TOKEN },
          body: JSON.stringify({ id: String(b.id || '') })
        })
        const d = await r.json().catch(() => null)
        return json({ res: (d && d.res) || null })
      } catch { return json({ res: null }) }
    }

    // Big job payloads (rare) are fetched by the agent from here.
    if (url.pathname === '/phone/blob' && request.method === 'GET') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      if (String(url.searchParams.get('token') || '') !== AGENT_TOKEN) return json({ error: 'bad token' }, 401)
      const id = String(url.searchParams.get('id') || '')
      const v = await env.PUSH_KV.get('pj:' + id)
      if (v == null) return json({ error: 'not found' }, 404)
      return new Response(v, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
    }

    // Call signaling relay (reliable fallback when Nostr relays are flaky).
    if (request.method === 'POST' && url.pathname === '/call/send') {
      let body = null
      try { body = await request.json() } catch {}
      const to = String((body && body.to) || '')
      if (!/^[0-9a-f]{64}$/.test(to)) return json({ error: 'bad to' }, 400)
      if (!body || !body.sig) return json({ error: 'bad data' }, 400)
      const now = Date.now()
      const item = { from: pub, n: String(body.n || '').slice(0, 40), i: String(body.i || '').slice(0, 16), sig: body.sig, ts: now, qts: now }
      const d = await pq('/cq/send', { to, item })
      if (d && d.ok) return json({ ok: true })
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      const key = 'callq:' + to
      const prev = await env.PUSH_KV.get(key, 'json').catch(() => null)
      const list = (Array.isArray(prev) ? prev : []).filter((x) => x && now - (Number(x.qts) || 0) < 120000)
      list.push(item)
      await env.PUSH_KV.put(key, JSON.stringify(list.slice(-60)), { expirationTtl: 180 }).catch(() => {})
      return json({ ok: true })
    }
    if (request.method === 'POST' && url.pathname === '/call/poll') {
      let body = null
      try { body = await request.json() } catch {}
      const since = Math.max(0, Number(body && body.since) || 0)
      const now = Date.now()
      const cutoff = now - 120000
      const d = await pq('/cq/poll', { to: pub, since })
      const items = (d && Array.isArray(d.items)) ? d.items : []
      if (d) return json({ items, serverNow: now })
      if (!env.PUSH_KV) return json({ items: [], serverNow: now })
      const key = 'callq:' + pub
      const prev = await env.PUSH_KV.get(key, 'json').catch(() => null)
      // Non-destructive: every signed-in device rings. Clients keep their own cursor.
      const old = (Array.isArray(prev) ? prev : []).filter((x) => {
        if (!x || !x.sig) return false
        const q = Number(x.qts) || Number(x.ts) || 0
        return q >= cutoff && q > since
      })
      return json({ items: old, serverNow: now })
    }

    // Reliable DM delivery fallback: sender queues the signed event, recipient polls for it.
    if (request.method === 'POST' && url.pathname === '/msg/send') {
      let body = null
      try { body = await request.json() } catch {}
      const to = String((body && body.to) || '')
      if (!/^[0-9a-f]{64}$/.test(to)) return json({ error: 'bad to' }, 400)
      if (!body || !body.ev || !body.ev.id) return json({ error: 'bad data' }, 400)
      const d = await pq('/mq/send', { to, ev: body.ev })
      if (d && d.ok) return json({ ok: true })
      if (!env.PUSH_KV) return json({ error: 'storage unavailable' }, 503)
      const key = 'msgq:' + to
      const prev = await env.PUSH_KV.get(key, 'json').catch(() => null)
      const now = Date.now()
      const cutoff = now - 24 * 3600 * 1000
      const list = (Array.isArray(prev) ? prev : []).filter((x) => x && x.id && ((Number(x.qts) || 0) >= cutoff || (Number(x.created_at) || 0) * 1000 >= cutoff))
      if (!list.some((x) => x && x.id === body.ev.id)) {
        const lastQ = list.length ? (Number(list[list.length - 1].qts) || 0) : 0
        list.push({ ...body.ev, qts: Math.max(now, lastQ + 1) })
      }
      await env.PUSH_KV.put(key, JSON.stringify(list.slice(-200)), { expirationTtl: 24 * 3600 }).catch(() => {})
      return json({ ok: true })
    }
    if (request.method === 'POST' && url.pathname === '/msg/poll') {
      let body = null
      try { body = await request.json() } catch {}
      const since = Math.max(0, Number(body && body.since) || 0)
      const now = Date.now()
      const cutoff = now - 24 * 3600 * 1000
      const d = await pq('/mq/poll', { to: pub, since })
      if (d && Array.isArray(d.items)) return json({ items: d.items, serverNow: d.serverNow || now })
      if (!env.PUSH_KV) return json({ items: [], serverNow: now })
      const prev = await env.PUSH_KV.get('msgq:' + pub, 'json').catch(() => null)
      const list = Array.isArray(prev) ? prev : []
      // Non-destructive: every device of this account receives the same items.
      // The client keeps its own cursor and deduplicates by event id.
      const items = list.filter((x) => {
        if (!x || !x.id) return false
        const q = Number(x.qts) || (Number(x.created_at) || 0) * 1000
        return q >= cutoff && q > since
      })
      return json({ items, serverNow: now })
    }

    // Account sessions/devices (Telegram-style "Active sessions").
    if (request.method === 'POST' && (url.pathname === '/sessions/register' || url.pathname === '/sessions/list' || url.pathname === '/sessions/remove')) {
      let body = null
      try { body = await request.json() } catch {}
      const action = url.pathname.split('/').pop()
      const d = await pq('/ss/' + action, {
        owner: pub,
        id: String((body && body.id) || ''),
        name: (body && body.name) || undefined,
        platform: (body && body.platform) || undefined,
        ua: (body && body.ua) || undefined
      })
      if (d && Array.isArray(d.items)) {
        return json(action === 'list' ? { items: d.items, serverNow: d.serverNow } : { ok: true, items: d.items, serverNow: d.serverNow })
      }
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      const key = 'sess:' + pub
      const prev = await env.PUSH_KV.get(key, 'json').catch(() => null)
      const now = Date.now()
      const maxAge = 90 * 24 * 3600 * 1000
      let list = (Array.isArray(prev) ? prev : []).filter((s) => s && s.id && now - (Number(s.lastSeen) || 0) < maxAge)
      if (url.pathname === '/sessions/list') {
        list.sort((a, b) => (Number(b.lastSeen) || 0) - (Number(a.lastSeen) || 0))
        return json({ items: list, serverNow: now })
      }
      const id = String((body && body.id) || '')
      if (!/^[a-zA-Z0-9_-]{6,40}$/.test(id)) return json({ error: 'bad id' }, 400)
      if (url.pathname === '/sessions/remove') {
        list = list.filter((s) => s.id !== id)
        await env.PUSH_KV.put(key, JSON.stringify(list), { expirationTtl: 90 * 24 * 3600 }).catch(() => {})
        return json({ ok: true, items: list })
      }
      const existing = list.find((s) => s.id === id)
      const name = String((body && body.name) || (existing && existing.name) || 'Устройство').slice(0, 60)
      const platform = String((body && body.platform) || (existing && existing.platform) || '').slice(0, 40)
      const ua = String((body && body.ua) || (existing && existing.ua) || '').slice(0, 240)
      list = list.filter((s) => s.id !== id)
      list.push({ id, name, platform, ua, created: (existing && existing.created) || now, lastSeen: now })
      list.sort((a, b) => (Number(b.lastSeen) || 0) - (Number(a.lastSeen) || 0))
      await env.PUSH_KV.put(key, JSON.stringify(list.slice(0, 20)), { expirationTtl: 90 * 24 * 3600 }).catch(() => {})
      return json({ ok: true, items: list.slice(0, 20), serverNow: now })
    }

    // Voice transcription via Groq Whisper (key stored as a worker secret).
    if (request.method === 'POST' && url.pathname === '/transcribe') {
      if (!env.GROQ_KEY) return json({ error: 'transcribe not configured' }, 500)
      if (!(await rateLimit(env, 'rl:tr:' + pub + ':' + Math.floor(Date.now() / 3600000), 80, 3600))) return json({ error: 'too many requests' }, 429)
      try {
        const blob = await request.blob()
        if (!blob || blob.size < 200) return json({ error: 'no audio' }, 400)
        if (blob.size > 24 * 1024 * 1024) return json({ error: 'too big' }, 413)
        const form = new FormData()
        form.append('file', blob, 'audio.webm')
        form.append('model', 'whisper-large-v3-turbo')
        form.append('response_format', 'json')
        const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + env.GROQ_KEY },
          body: form
        })
        if (!r.ok) return json({ error: 'groq', status: r.status, detail: (await r.text()).slice(0, 200) }, 502)
        const data = await r.json()
        return json({ text: data.text || '' })
      } catch {
        return json({ error: 'transcribe failed' }, 502)
      }
    }

    // AI assistant (Groq chat) for fixing / rewriting / composing text.
    if (request.method === 'POST' && url.pathname === '/ai') {
      if (!env.GROQ_KEY) return json({ error: 'ai not configured' }, 500)
      if (!(await rateLimit(env, 'rl:ai:' + pub + ':' + Math.floor(Date.now() / 3600000), 80, 3600))) return json({ error: 'too many requests' }, 429)
      let body = null
      try { body = await request.json() } catch {}
      const text = String((body && body.text) || '').slice(0, 4000)
      const prompt = String((body && body.prompt) || '').slice(0, 600)
      const mode = String((body && body.mode) || 'fix')
      if (!text.trim() && !prompt.trim()) return json({ error: 'empty' }, 400)
      const sys = 'Ты — встроенный помощник в мессенджере CornGram. Отвечай только готовым текстом сообщения, без пояснений, без кавычек и без markdown. Пиши на том же языке, что и исходный текст (или на русском, если текста нет).'
      let user = ''
      if (mode === 'fix') user = `Исправь грамматические, пунктуационные и орфографические ошибки. Сохрани смысл и стиль:\n\n${text}`
      else if (mode === 'short') user = `Сократи текст, оставь самое главное:\n\n${text}`
      else if (mode === 'formal') user = `Перепиши официально-деловым стилем:\n\n${text}`
      else if (mode === 'friendly') user = `Перепиши дружелюбно и тепло:\n\n${text}`
      else if (mode === 'style') user = prompt ? `Перепиши текст в таком стиле: ${prompt}. Сохрани смысл:\n\n${text}` : `Стилизуй текст ярко и выразительно, но сохрани смысл:\n\n${text}`
      else if (mode === 'continue') user = `Естественно продолжи текст:\n\n${text}`
      else if (mode === 'reply') user = `Напиши короткий уместный ответ на это сообщение:\n\n${text}`
      else if (mode === 'write') user = `Напиши сообщение: ${prompt}`
      else user = prompt ? `${prompt}${text ? '\n\nТекст: ' + text : ''}` : text
      try {
        const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + env.GROQ_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'openai/gpt-oss-120b',
            temperature: 0.6,
            max_tokens: 1200,
            messages: [{ role: 'system', content: sys }, { role: 'user', content: user }]
          })
        })
        if (!r.ok) {
          const detail = (await r.text()).slice(0, 200)
          return json({ error: 'ai', status: r.status, detail }, 502)
        }
        const d = await r.json()
        const out = (((d.choices || [])[0] || {}).message || {}).content || ''
        return json({ text: out.trim() })
      } catch {
        return json({ error: 'ai failed' }, 502)
      }
    }

    // Short-lived TURN credentials (Cloudflare Calls) for reliable calls behind any NAT/CGNAT.
    if (request.method === 'POST' && url.pathname === '/turn') {
      if (!env.CF_TURN_KEY_ID || !env.CF_TURN_KEY_SECRET) return json({ error: 'turn not configured' }, 500)
      try {
        const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.CF_TURN_KEY_ID}/credentials/generate`, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + env.CF_TURN_KEY_SECRET, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: 86400 })
        })
        if (!r.ok) return json({ error: 'turn', status: r.status }, 502)
        const d = await r.json()
        return json({ iceServers: d.iceServers })
      } catch {
        return json({ error: 'turn failed' }, 502)
      }
    }

    // Free machine translation, proxied so the app avoids CORS. Google first, MyMemory as fallback.
    if (request.method === 'GET' && url.pathname === '/translate') {
      if (!(await rateLimit(env, 'rl:tl:' + pub + ':' + Math.floor(Date.now() / 3600000), 150, 3600))) return json({ error: 'too many requests' }, 429)
      const q = url.searchParams.get('q') || ''
      const to = (url.searchParams.get('to') || 'ru').slice(0, 12)
      if (!q.trim()) return json({ error: 'no text' }, 400)
      if (q.length > 5000) return json({ error: 'too long' }, 400)

      const UA = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36' }
      let gStatus = 0
      let mStatus = 0
      let lStatus = 0
      try {
        const t = await fetch(
          `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(q)}`,
          { headers: UA }
        )
        gStatus = t.status
        if (t.ok) {
          const data = await t.json()
          const text = Array.isArray(data && data[0]) ? data[0].map((s) => (s && s[0]) || '').join('') : ''
          if (text) return json({ text, from: (data && data[2]) || '' })
        }
      } catch (e) { gStatus = 'err' }

      try {
        const m = await fetch(
          `https://api.mymemory.translated.net/get?q=${encodeURIComponent(q)}&langpair=${encodeURIComponent('Autodetect|' + to)}`,
          { headers: UA }
        )
        mStatus = m.status
        if (m.ok) {
          const data = await m.json()
          const text = (data && data.responseData && data.responseData.translatedText) || ''
          const from = (data && data.responseData && data.responseData.detectedLanguage) || ''
          if (text) return json({ text, from })
        }
      } catch (e) { mStatus = 'err' }

      for (const base of ['https://lingva.ml', 'https://lingva.garudalinux.org']) {
        try {
          const r = await fetch(`${base}/api/v1/auto/${encodeURIComponent(to)}/${encodeURIComponent(q)}`, { headers: UA })
          lStatus = r.status
          if (r.ok) {
            const data = await r.json()
            if (data && data.translation) return json({ text: data.translation, from: (data.info && data.info.detectedSource) || '' })
          }
        } catch (e) { lStatus = 'err' }
      }

      return json({ error: 'translate failed', gStatus, mStatus, lStatus }, 502)
    }

    if (request.method === 'POST' && url.pathname === '/auth/register') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      if (!body || !body.salt || !body.blob) return json({ error: 'bad data' }, 400)
      const key = 'acct:' + login
      const exists = await env.PUSH_KV.get(key)
      if (exists) return json({ error: 'login taken' }, 409)
      const uname = String(body.username || '').trim().toLowerCase().slice(0, 20)
      await env.PUSH_KV.put(key, JSON.stringify({ salt: body.salt, blob: body.blob, rblob: body.rblob || '', email: normEmail(body.email), otp: body.otp === true, username: uname, pub, updatedAt: Date.now() }))
      if (uname) { try { await env.PUSH_KV.put('uname:' + uname, login) } catch {} }
      if (body.recovery) { try { await env.PUSH_KV.put('reccode:' + login, String(body.recovery).slice(0, 80)) } catch {} }
      if (body.k && /^[A-Za-z0-9_-]{40,60}$/.test(String(body.k))) { try { await env.PUSH_KV.put('akey:' + login, String(body.k)) } catch {} }
      try {
        const day = new Date().toISOString().slice(0, 10)
        const dk = 'stat:reg:' + day
        await env.PUSH_KV.put(dk, String(parseInt((await env.PUSH_KV.get(dk)) || '0', 10) + 1), { expirationTtl: 60 * 60 * 24 * 45 })
        await env.PUSH_KV.put('stat:reg:all', String(parseInt((await env.PUSH_KV.get('stat:reg:all')) || '0', 10) + 1))
        await env.PUSH_KV.put('stat:log:' + String(Date.now()).padStart(16, '0') + ':' + login, '1', { expirationTtl: 60 * 60 * 24 * 30 })
      } catch {}
      return json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/auth/put') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      if (!body || (!body.sblob && !body.rblob && !(body.blob && body.salt))) return json({ error: 'bad data' }, 400)
      const key = 'acct:' + login
      const rec = await env.PUSH_KV.get(key, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      if (rec.pub !== pub) return json({ error: 'forbidden' }, 403)
      const next = { ...rec }
      if (body.sblob) next.sblob = String(body.sblob)
      if (body.rblob) next.rblob = String(body.rblob)
      if (body.blob && body.salt) { next.blob = String(body.blob); next.salt = String(body.salt) }
      if (body.email !== undefined) next.email = normEmail(body.email)
      if (body.username !== undefined) {
        const un = String(body.username || '').trim().toLowerCase().slice(0, 20)
        if (un !== next.username) {
          if (next.username) { try { await env.PUSH_KV.delete('uname:' + next.username) } catch {} }
          if (un) { try { await env.PUSH_KV.put('uname:' + un, login) } catch {} }
        }
        next.username = un
      }
      if (body.recovery) { try { await env.PUSH_KV.put('reccode:' + login, String(body.recovery).slice(0, 80)) } catch {} }
      if (body.k && /^[A-Za-z0-9_-]{40,60}$/.test(String(body.k))) { try { await env.PUSH_KV.put('akey:' + login, String(body.k)) } catch {} }
      next.updatedAt = Date.now()
      let saved = true
      try { await env.PUSH_KV.put(key, JSON.stringify(next)) } catch { saved = false }
      const tgNow = await env.PUSH_KV.get('tg:' + login)
      return json({ ok: true, saved, otp: next.otp === true, tg: !!tgNow, email: next.email || '' })
    }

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
      await env.PUSH_KV.put(key, JSON.stringify(next.slice(-5))).catch(() => {})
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
          tag: String(body.tag || ''),
          type: String(body.type || (body.tag === 'call' ? 'call' : 'message')),
          video: String(body.video || '')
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
      // FCM (Android app)
      if (env.FCM_SERVICE_ACCOUNT) {
        const tokens = []
        const richOff = (await env.PUSH_KV.get('fcmoff')) === '1'
        for (const p of to) {
          const t = await env.PUSH_KV.get('fcm:' + p, 'json')
          if (!Array.isArray(t)) continue
          const rich = !richOff && (await env.PUSH_KV.get('fcmr:' + p)) === '1'
          for (const token of t) tokens.push({ token, rich })
        }
        if (tokens.length) {
          const access = await getFcmAccessToken(env)
          let projectId = ''
          try { projectId = JSON.parse(env.FCM_SERVICE_ACCOUNT).project_id } catch {}
          if (access && projectId) {
            for (const item of tokens) {
              try {
                const data = {
                  title: message.data.title,
                  body: message.data.body,
                  chatId: message.data.chatId,
                  tag: message.data.tag,
                  type: message.data.type,
                  video: message.data.video
                }
                const msg = { token: item.token, data, android: { priority: 'high', ttl: '3600s' } }
                // Rich builds draw the notification natively (reply, read, call
                // buttons). Older builds get a ready notification from FCM
                // itself, so they keep working even if the app is killed.
                if (!item.rich) {
                  msg.notification = { title: message.data.title, body: message.data.body }
                  msg.android.notification = { sound: 'default' }
                }
                const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
                  method: 'POST',
                  headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
                  body: JSON.stringify({ message: msg })
                })
                if (res.ok) sent++
              } catch {}
            }
          }
        }
      }
      return json({ ok: true, sent })
    }

    if (request.method === 'POST' && url.pathname === '/push/fcm/register') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const token = body && typeof body.token === 'string' ? body.token : ''
      if (!token) return json({ error: 'bad token' }, 400)
      const key = 'fcm:' + pub
      const prev = await env.PUSH_KV.get(key, 'json')
      const list = Array.isArray(prev) ? prev.filter((t) => t !== token) : []
      list.push(token)
      await env.PUSH_KV.put(key, JSON.stringify(list.slice(-5)))
      // This build can draw rich shade notifications itself (inline reply,
      // mark-read, call actions). Until it registers, keep sending a normal
      // notification payload so older builds still get notifications.
      if (body && body.rich === true) {
        await env.PUSH_KV.put('fcmr:' + pub, '1', { expirationTtl: 90 * 24 * 3600 }).catch(() => {})
      }
      return json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/auth/email') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      const email = normEmail(body.email)
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'bad email' }, 400)
      const key = 'acct:' + login
      const rec = await env.PUSH_KV.get(key, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      if (rec.pub !== pub) return json({ error: 'forbidden' }, 403)
      await env.PUSH_KV.put(key, JSON.stringify({ ...rec, email, otp: body.otp === true ? true : body.otp === false ? false : (rec.otp === true), updatedAt: Date.now() }))
      return json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/tg/link/start') {
      if (!env.TG_TOKEN || !env.TG_BOT) return json({ error: 'telegram not configured' }, 503)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      const rec = await env.PUSH_KV.get('acct:' + login, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      if (rec.pub !== pub) return json({ error: 'forbidden' }, 403)
      const code = Array.from(crypto.getRandomValues(new Uint8Array(8))).map((b) => b.toString(16).padStart(2, '0')).join('')
      await env.PUSH_KV.put('tglink:' + code, JSON.stringify({ login, exp: Date.now() + 3600000 }), { expirationTtl: 3600 })
      return json({ url: 'https://t.me/' + env.TG_BOT + '?start=' + code, code })
    }

    if (request.method === 'POST' && url.pathname === '/tg/link/check') {
      if (!env.TG_TOKEN) return json({ error: 'telegram not configured' }, 503)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      const rec = await env.PUSH_KV.get('acct:' + login, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      if (rec.pub !== pub) return json({ error: 'forbidden' }, 403)
      // Linking is handled by the /tg/webhook endpoint; here we just report the state.
      const already = await env.PUSH_KV.get('tg:' + login)
      return json({ ok: !!already })
    }

    if (request.method === 'POST' && url.pathname === '/tg/unlink') {
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      const rec = await env.PUSH_KV.get('acct:' + login, 'json')
      if (!rec) return json({ error: 'not found' }, 404)
      if (rec.pub !== pub) return json({ error: 'forbidden' }, 403)
      await env.PUSH_KV.delete('tg:' + login)
      return json({ ok: true })
    }

    if (request.method === 'GET' && url.pathname === '/push/status') {
      const fcmAccess = env.FCM_SERVICE_ACCOUNT ? !!(await getFcmAccessToken(env)) : false
      return json({
        kv: !!env.PUSH_KV,
        vapid: !!(env.VAPID_PUBLIC && env.VAPID_PRIVATE && env.VAPID_SUBJECT),
        fcm: !!env.FCM_SERVICE_ACCOUNT,
        fcmAccess
      })
    }

    if (request.method === 'GET' && url.pathname === '/push/me') {
      const web = await env.PUSH_KV.get('sub:' + pub, 'json').catch(() => null)
      const fcm = await env.PUSH_KV.get('fcm:' + pub, 'json').catch(() => null)
      return json({ web: Array.isArray(web) ? web.length : 0, fcm: Array.isArray(fcm) ? fcm.length : 0 })
    }

    if (request.method === 'POST' && url.pathname === '/push/unsubscribe') {
      let body = null
      try { body = await request.json() } catch {}
      const endpoint = body && body.endpoint
      const key = 'sub:' + pub
      const prev = await env.PUSH_KV.get(key, 'json')
      const list = Array.isArray(prev) ? prev : []
      const next = endpoint ? list.filter((s) => s.endpoint !== endpoint) : []
      await env.PUSH_KV.put(key, JSON.stringify(next))
      return json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/push/fcm/unregister') {
      let body = null
      try { body = await request.json() } catch {}
      const token = body && body.token
      const key = 'fcm:' + pub
      const prev = await env.PUSH_KV.get(key, 'json')
      const list = Array.isArray(prev) ? prev : []
      const next = token ? list.filter((t) => t !== token) : []
      await env.PUSH_KV.put(key, JSON.stringify(next))
      return json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/push/test') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let kind = ''
      try { const b = await request.json(); kind = b && b.kind ? String(b.kind) : '' } catch {}
      const isCall = kind === 'call'
      const web = await env.PUSH_KV.get('sub:' + pub, 'json')
      const fcm = await env.PUSH_KV.get('fcm:' + pub, 'json')
      const webList = Array.isArray(web) ? web : []
      const fcmList = Array.isArray(fcm) ? fcm : []
      const out = { web: webList.length, fcm: fcmList.length, webStatus: [], fcmStatus: [] }
      const testTitle = isCall ? 'Входящий звонок' : 'Проверка'
      const testBody = isCall ? 'Тестовый звонок' : 'Уведомления работают'
      const data = isCall
        ? { title: testTitle, body: testBody, chatId: '', tag: 'test-call', type: 'call', name: testBody, video: '0', force: '1' }
        : { title: testTitle, body: testBody, chatId: 'test', tag: 'test', type: 'message', video: '', force: '1' }
      const message = { data: { title: testTitle, body: testBody, chatId: isCall ? '' : 'test', tag: isCall ? 'test-call' : 'test' }, options: { ttl: 60, urgency: 'high' } }
      if (webList.length && env.VAPID_PUBLIC && env.VAPID_PRIVATE) {
        const vapid = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC, privateKey: env.VAPID_PRIVATE }
        for (const s of webList) {
          try {
            const p = await buildPushPayload(message, s, vapid)
            const r = await fetch(s.endpoint, p)
            out.webStatus.push(r.status)
          } catch { out.webStatus.push('err') }
        }
      }
      const richOff = (await env.PUSH_KV.get('fcmoff')) === '1'
      out.rich = !richOff && (await env.PUSH_KV.get('fcmr:' + pub)) === '1'
      out.richOff = richOff
      if (fcmList.length && env.FCM_SERVICE_ACCOUNT) {
        const access = await getFcmAccessToken(env)
        let projectId = ''
        try { projectId = JSON.parse(env.FCM_SERVICE_ACCOUNT).project_id } catch {}
        if (!access) out.fcmStatus.push('no-access')
        const rich = out.rich
        for (const t of fcmList) {
          try {
            const msg = {
              token: t,
              data,
              android: { priority: 'high' }
            }
            if (!rich) {
              msg.notification = { title: testTitle, body: testBody }
              msg.android.notification = { sound: 'default' }
            }
            const r = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
              method: 'POST',
              headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
              body: JSON.stringify({ message: msg })
            })
            const txt = await r.text()
            out.fcmStatus.push(r.status + ' ' + txt.slice(0, 90))
            if (r.status === 404 || r.status === 410) {
              const rest = fcmList.filter((x) => x !== t)
              await env.PUSH_KV.put('fcm:' + pub, JSON.stringify(rest))
            }
          } catch { out.fcmStatus.push('err') }
        }
      }
      return json({ ok: true, ...out })
    }

    const token = env.YANDEX_TOKEN
    if (!token) return json({ error: 'storage not configured' }, 500)

    // Direct-to-Disk transfer: hand the client a signed Yandex URL so large media
    // bypasses the worker body limit and transfers straight to/from Disk (both hosts send CORS *).
    if (request.method === 'POST' && url.pathname === '/up-url') {
      const name = url.searchParams.get('name') || ''
      if (!/^[a-f0-9]{16,64}\.(bin|jpg|webm|mp4)$/.test(name)) return json({ error: 'bad name' }, 400)
      await ensureFolder(token)
      const path = `${FOLDER}/${name}`
      const r = await fetch(`${API}/resources/upload?path=${encodeURIComponent(path)}&overwrite=true`, {
        headers: { Authorization: 'OAuth ' + token }
      })
      if (!r.ok) return json({ error: 'upload url', status: r.status }, 502)
      const { href } = await r.json()
      return json({ path, href })
    }

    if (request.method === 'GET' && url.pathname === '/dl-url') {
      const path = url.searchParams.get('path') || ''
      if (!path.startsWith(FOLDER + '/') || path.includes('..')) return json({ error: 'bad path' }, 400)
      const r = await fetch(`${API}/resources/download?path=${encodeURIComponent(path)}`, {
        headers: { Authorization: 'OAuth ' + token }
      })
      if (!r.ok) return json({ error: 'download url', status: r.status }, 502)
      const { href } = await r.json()
      return json({ href })
    }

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
        headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' }
      })
    }

    return json({ error: 'not found' }, 404)
  }
}
