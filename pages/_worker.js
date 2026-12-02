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

// For endpoints that must never be cached by the client.
const jsonNS = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store, max-age=0' } })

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
        sender: { email: env.BREVO_SENDER, name: 'РњРµСЃСЃРµРЅРґР¶РµСЂ' },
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS })

    if (request.method === 'POST' && url.pathname === '/auth/get') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const login = String((body && body.login) || '').trim().toLowerCase()
      if (!/^[a-z0-9_]{3,24}$/.test(login)) return json({ error: 'bad login' }, 400)
      const rlKey = 'rl:' + login
      const attempts = parseInt((await env.PUSH_KV.get(rlKey)) || '0', 10)
      if (attempts > 40) return json({ error: 'too many attempts' }, 429)
      await env.PUSH_KV.put(rlKey, String(attempts + 1), { expirationTtl: 600 })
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
      await env.PUSH_KV.put(rlKey, String(n + 1), { expirationTtl: 600 })
      const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000))
      await env.PUSH_KV.put('otp:' + login, JSON.stringify({ h: await sha256Hex(code), exp: Date.now() + 600000 }), { expirationTtl: 600 })
      let ok = false
      let hint = ''
      if (tgId) {
        const sent = await tgApi(env, 'sendMessage', { chat_id: Number(tgId), text: 'РљРѕРґ РІС…РѕРґР° РІ РјРµСЃСЃРµРЅРґР¶РµСЂ: ' + code + '\nР”РµР№СЃС‚РІСѓРµС‚ 10 РјРёРЅСѓС‚.' })
        ok = !!(sent && sent.ok)
        hint = 'Telegram'
      } else {
        ok = await sendEmail(env, rec.email, 'РљРѕРґ РІС…РѕРґР° РІ РјРµСЃСЃРµРЅРґР¶РµСЂ', `<div style="font-family:sans-serif"><p>РљРѕРґ РґР»СЏ РІС…РѕРґР°:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>РљРѕРґ РґРµР№СЃС‚РІСѓРµС‚ 10 РјРёРЅСѓС‚. Р•СЃР»Рё СЌС‚Рѕ РЅРµ РІС‹ вЂ” РїСЂРѕСЃС‚Рѕ РёРіРЅРѕСЂРёСЂСѓР№С‚Рµ РїРёСЃСЊРјРѕ.</p></div>`)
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
        await env.PUSH_KV.put(failKey, String(fails + 1), { expirationTtl: 900 })
        return json({ error: 'wrong code' }, 400)
      }
      await env.PUSH_KV.delete(failKey)
      await env.PUSH_KV.delete('otp:' + login)
      const token = Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, '0')).join('')
      const h = await sha256Hex(token)
      const prev = await env.PUSH_KV.get('trust:' + login, 'json')
      const list = (Array.isArray(prev) ? prev : []).filter((t) => t.exp > Date.now()).slice(-4)
      list.push({ h, exp: Date.now() + 30 * 24 * 3600 * 1000 })
      await env.PUSH_KV.put('trust:' + login, JSON.stringify(list))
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
      await env.PUSH_KV.put(rlKey, String(attempts + 1), { expirationTtl: 600 })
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
      await env.PUSH_KV.put(rl, String(n + 1), { expirationTtl: 600 })
      const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000))
      await env.PUSH_KV.put('reset:' + login, JSON.stringify({ h: await sha256Hex(code), exp: Date.now() + 600000 }), { expirationTtl: 600 })
      const sent = await tgApi(env, 'sendMessage', { chat_id: Number(tgId), text: 'рџ”‘ РљРѕРґ РґР»СЏ СЃР±СЂРѕСЃР° РїР°СЂРѕР»СЏ CornGram: ' + code + '\nР”РµР№СЃС‚РІСѓРµС‚ 10 РјРёРЅСѓС‚. Р•СЃР»Рё СЌС‚Рѕ РЅРµ С‚С‹ вЂ” РїСЂРѕСЃС‚Рѕ РёРіРЅРѕСЂРёСЂСѓР№.' })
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
        await env.PUSH_KV.put(failKey, String(fails + 1), { expirationTtl: 900 })
        return json({ error: 'wrong code' }, 400)
      }
      await env.PUSH_KV.delete(failKey)
      const recovery = await env.PUSH_KV.get('reccode:' + login)
      const key = await env.PUSH_KV.get('akey:' + login)
      return json({ ok: true, recovery: recovery || '', key: key || '', salt: rec.salt || '', blob: rec.blob || '', sblob: rec.sblob || '', rblob: rec.rblob || '' })
    }

    // Public status (maintenance banner) вЂ” no auth.
    if (request.method === 'GET' && url.pathname === '/status') {
      const m = env.PUSH_KV ? await env.PUSH_KV.get('maint', 'json').catch(() => null) : null
      return jsonNS({ maint: !!(m && m.on), msg: (m && m.msg) || '' })
    }

    // Public update endpoints: serve the latest APK through Cloudflare so it is
    // reachable from anywhere (GitHub can be slow/blocked for some Russian ISPs).
    if (request.method === 'GET' && url.pathname === '/latest') {
      let sha = ''
      let size = 0
      let lastMod = ''
      // Source of truth: the GitHub release (always fresh). Cached briefly at the edge.
      try {
        const vr = await fetch(('https://github.com/kirkic1/messenger/releases/download/apk-latest/version.txt?cb=' + Math.floor(Date.now() / 60000)), { headers: { 'User-Agent': 'messenger-update' }, redirect: 'follow', cf: { cacheTtl: 60 } })
        if (vr.ok) sha = (await vr.text()).trim().slice(0, 64)
      } catch {}
      try {
        const r = await fetch('https://github.com/kirkic1/messenger/releases/download/apk-latest/messenger.apk?cb=' + Math.floor(Date.now() / 60000), { method: 'HEAD', redirect: 'follow', cf: { cacheTtl: 60 } })
        if (r.ok) { lastMod = r.headers.get('last-modified') || ''; size = Number(r.headers.get('content-length') || 0) }
      } catch {}
      if (sha || lastMod) return jsonNS({ version: lastMod, sha, size, url: publicOrigin(request, url) + '/apk' })
      // Fallbacks: static assets, then GitHub API.
      try {
        const req = new Request(new URL('/version.txt', url.origin))
        const vr = env.ASSETS ? await env.ASSETS.fetch(req) : null
        if (vr && vr.ok) sha = (await vr.text()).trim().slice(0, 64)
      } catch {}
      if (sha) return jsonNS({ version: '', sha, size: 0, url: publicOrigin(request, url) + '/apk' })
      try {
        const r = await fetch('https://api.github.com/repos/kirkic1/messenger/releases/tags/apk-latest', {
          headers: { 'User-Agent': 'messenger-update', Accept: 'application/vnd.github+json' }
        })
        if (!r.ok) return json({ error: 'latest', status: r.status }, 502)
        const rel = await r.json()
        const asset = (rel.assets || [])[0] || {}
        return jsonNS({ version: rel.updated_at || rel.published_at || '', sha: '', size: asset.size || 0, url: publicOrigin(request, url) + '/apk' })
      } catch {
        return json({ error: 'latest failed' }, 502)
      }
    }

    if (request.method === 'GET' && url.pathname === '/apk') {
      // Cache the APK at the edge, keyed by the current build sha (fresh + fast).
      let sha = ''
      try {
        const vr = await fetch(('https://github.com/kirkic1/messenger/releases/download/apk-latest/version.txt?cb=' + Math.floor(Date.now() / 60000)), { headers: { 'User-Agent': 'messenger-update' }, redirect: 'follow', cf: { cacheTtl: 60 } })
        if (vr.ok) sha = (await vr.text()).trim().slice(0, 40)
      } catch {}
      const cacheKey = new Request(url.origin + '/apk-cache/' + (sha || 'latest'))
      try { const cached = await caches.default.match(cacheKey); if (cached) return cached } catch {}
      // If the static asset matches the current build, serve it (fastest).
      if (sha) {
        try {
          const ar = env.ASSETS ? await env.ASSETS.fetch(new Request(new URL('/messenger.apk', url.origin))) : null
          const avr = env.ASSETS ? await env.ASSETS.fetch(new Request(new URL('/version.txt', url.origin))) : null
          const asha = avr && avr.ok ? (await avr.text()).trim().slice(0, 40) : ''
          if (ar && ar.ok && asha && asha === sha) {
            const headers = new Headers(ar.headers)
            headers.set('Content-Disposition', 'attachment; filename="messenger.apk"')
            return new Response(ar.body, { headers })
          }
        } catch {}
      }
      const r = await fetch('https://github.com/kirkic1/messenger/releases/download/apk-latest/messenger.apk', { redirect: 'follow' })
      if (!r.ok) return json({ error: 'apk', status: r.status }, 502)
      const buf = await r.arrayBuffer()
      const res = new Response(buf, {
        headers: {
          ...CORS,
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': 'attachment; filename="messenger.apk"',
          'Content-Length': String(buf.byteLength),
          'Cache-Control': 'public, max-age=300'
        }
      })
      try { await caches.default.put(cacheKey, res.clone()) } catch {}
      return res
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

      const APP_URL = 'https://corngram.pages.dev'
      const DOWNLOAD_URL = 'https://corngram.pages.dev/download'
      const menu = {
        keyboard: [
          [{ text: 'рџ“± РћС‚РєСЂС‹С‚СЊ CornGram' }],
          [{ text: 'рџ”— РљР°Рє РїСЂРёРІСЏР·Р°С‚СЊ' }, { text: 'в„№пёЏ РџРѕРјРѕС‰СЊ' }]
        ],
        resize_keyboard: true,
        is_persistent: true
      }
      const adminMenu = {
        inline_keyboard: [
          [{ text: 'рџ“Љ РЎС‚Р°С‚РёСЃС‚РёРєР°', callback_data: 'adm:stats' }, { text: 'рџ‘Ґ РђРєРєР°СѓРЅС‚С‹', callback_data: 'adm:users:0' }],
          [{ text: 'рџ”Ћ РќР°Р№С‚Рё СЋР·РµСЂР°', callback_data: 'adm:find' }, { text: 'рџ“€ РђРєС‚РёРІРЅРѕСЃС‚СЊ', callback_data: 'adm:act' }],
          [{ text: 'рџ“ў Р Р°СЃСЃС‹Р»РєР° РІСЃРµРј', callback_data: 'adm:broadcast' }],
          [{ text: 'рџ›  РћР±СЃР»СѓР¶РёРІР°РЅРёРµ', callback_data: 'adm:maint' }, { text: 'рџ§№ РЎР±СЂРѕСЃРёС‚СЊ Р»РёРјРёС‚С‹', callback_data: 'adm:cache' }],
          [{ text: 'рџЋ‰ РџСЂРёРєРѕР»С‹', callback_data: 'adm:fun' }, { text: 'рџ”— РџСЂРёРІСЏР·РєРё TG', callback_data: 'adm:tglist' }],
          [{ text: 'рџ”— РЎСЃС‹Р»РєР°', callback_data: 'adm:link' }, { text: 'вќ“ РџРѕРјРѕС‰СЊ', callback_data: 'adm:help' }]
        ]
      }
      const backHome = [{ text: 'в¬…пёЏ Р’ РјРµРЅСЋ', callback_data: 'adm:home' }]
      const fmtD = (ts) => ts ? new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'вЂ”'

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
          if (!rec) return { text: 'вќЊ РђРєРєР°СѓРЅС‚ В«' + login + 'В» РЅРµ РЅР°Р№РґРµРЅ.', reply_markup: { inline_keyboard: [[{ text: 'рџ‘Ґ РђРєРєР°СѓРЅС‚С‹', callback_data: 'adm:users:0' }], backHome] } }
          const tgId = await env.PUSH_KV.get('tg:' + login)
          const blocked = (await env.PUSH_KV.get('blocked:' + login)) === '1'
          const txt = [
            'рџ‘¤ РђРєРєР°СѓРЅС‚ В«' + login + 'В»' + (rec.username ? ' (@' + rec.username + ')' : ''),
            'РЎС‚Р°С‚СѓСЃ: ' + (blocked ? 'рџљ« Р·Р°Р±Р»РѕРєРёСЂРѕРІР°РЅ' : 'вњ… Р°РєС‚РёРІРµРЅ'),
            'РџРѕС‡С‚Р°: ' + (rec.email ? maskEmail(rec.email) : 'вЂ”'),
            'OTP: ' + (rec.otp ? 'РІРєР»СЋС‡С‘РЅ' : 'РІС‹РєР»СЋС‡РµРЅ'),
            'Telegram: ' + (tgId ? 'РїСЂРёРІСЏР·Р°РЅ' : 'РЅРµС‚'),
            'РћР±РЅРѕРІР»С‘РЅ: ' + fmtD(rec.updatedAt),
            'РљР»СЋС‡: ' + String(rec.pub || '').slice(0, 12) + 'вЂ¦'
          ].join('\n')
          return {
            text: txt,
            reply_markup: { inline_keyboard: [
              [{ text: 'рџ”‘ РљРѕРґ РІС…РѕРґР°', callback_data: 'adm:ucode:' + login }, { text: 'рџ§№ Р›РёРјРёС‚С‹', callback_data: 'adm:ulimits:' + login }],
              [{ text: 'в™»пёЏ РљРѕРґ РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅРёСЏ', callback_data: 'adm:urcode:' + login }],
              [blocked ? { text: 'вњ… Р Р°Р·Р±Р»РѕРєРёСЂРѕРІР°С‚СЊ', callback_data: 'adm:uunblock:' + login } : { text: 'рџљ« Р—Р°Р±Р»РѕРєРёСЂРѕРІР°С‚СЊ', callback_data: 'adm:ublock:' + login }, { text: 'рџ”Њ РћС‚РІСЏР·Р°С‚СЊ TG', callback_data: 'adm:uunlink:' + login }],
              [{ text: 'рџ”— РџСЂРёРІСЏР·Р°С‚СЊ TG', callback_data: 'adm:utglink:' + login }],
              [{ text: 'рџ—‘ РЈРґР°Р»РёС‚СЊ', callback_data: 'adm:ukill:' + login }],
              backHome
            ] }
          }
        }
        if (data === 'adm:home') {
          await editOrSend({ text: 'рџ”ђ РњРµРЅСЋ СЃРѕР·РґР°С‚РµР»СЏ CornGram', reply_markup: adminMenu })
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
              'рџ“Љ РЎС‚Р°С‚РёСЃС‚РёРєР° CornGram',
              '',
              'рџ‘Ґ РђРєРєР°СѓРЅС‚РѕРІ: ' + accts.keys.length,
              'рџ”— РџСЂРёРІСЏР·Р°РЅРѕ Рє Telegram: ' + tgs.keys.length,
              'рџљ« Р—Р°Р±Р»РѕРєРёСЂРѕРІР°РЅРѕ: ' + blocked.keys.length,
              'рџ“ќ Р РµРіРёСЃС‚СЂР°С†РёР№ СЃРµРіРѕРґРЅСЏ: ' + regToday,
              'рџ“€ Р РµРіРёСЃС‚СЂР°С†РёР№ РІСЃРµРіРѕ: ' + regAll,
              'рџ›  РћР±СЃР»СѓР¶РёРІР°РЅРёРµ: ' + (m && m.on ? 'Р’РљР›' : 'РІС‹РєР»'),
              'вЏ± ' + new Date().toLocaleString('ru-RU')
            ].join('\n'),
            reply_markup: { inline_keyboard: [[{ text: 'рџ”„ РћР±РЅРѕРІРёС‚СЊ', callback_data: 'adm:stats' }], backHome] }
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
            rows.push([{ text: 'рџ‘¤ ' + l + (r && r.username ? ' (@' + r.username + ')' : ''), callback_data: 'adm:u:' + l }])
          }
          const nav = []
          if (page > 0) nav.push({ text: 'в¬…пёЏ', callback_data: 'adm:users:' + (page - 1) })
          nav.push({ text: (page + 1) + ' / ' + Math.max(1, Math.ceil(logins.length / per)), callback_data: 'adm:noop' })
          if ((page + 1) * per < logins.length) nav.push({ text: 'вћЎпёЏ', callback_data: 'adm:users:' + (page + 1) })
          if (nav.length) rows.push(nav)
          rows.push(backHome)
          await editOrSend({ text: 'рџ‘Ґ РђРєРєР°СѓРЅС‚С‹: ' + logins.length + ' (СЃС‚СЂ. ' + (page + 1) + ')', reply_markup: { inline_keyboard: rows } })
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
          await send({ text: 'рџ”— РџСЂРёС€Р»Рё С‡РёСЃР»РѕРІРѕР№ chat id Telegram РґР»СЏ Р°РєРєР°СѓРЅС‚Р° В«' + login + 'В» (СЃРїРёСЃРѕРє вЂ” В«РџСЂРёРІСЏР·РєРё TGВ»). РћС‚РјРµРЅР° вЂ” /cancel.' })
        } else if (data === 'adm:tglist') {
          const tgs = await env.PUSH_KV.list({ prefix: 'tg:', limit: 1000 })
          const lines = []
          for (const k of tgs.keys) { const v = await env.PUSH_KV.get(k.name); lines.push('вЂў ' + k.name.slice(3) + ' в†’ ' + v) }
          await editOrSend({ text: 'рџ”— РџСЂРёРІСЏР·РєРё Telegram (' + tgs.keys.length + '):\n' + (lines.slice(0, 40).join('\n') || 'РЅРµС‚'), reply_markup: { inline_keyboard: [[{ text: 'рџ”„ РћР±РЅРѕРІРёС‚СЊ', callback_data: 'adm:tglist' }], backHome] } })
        } else if (data.startsWith('adm:urcode:')) {
          const login = data.slice(12)
          const rc = await env.PUSH_KV.get('reccode:' + login).catch(() => null)
          if (rc) await send({ text: 'в™»пёЏ РљРѕРґ РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅРёСЏ РґР»СЏ В«' + login + 'В»:\n`' + rc + '`\n\nРЎ РЅРёРј РїРѕР»СЊР·РѕРІР°С‚РµР»СЊ РјРѕР¶РµС‚ РІ РїСЂРёР»РѕР¶РµРЅРёРё: В«Р—Р°Р±С‹Р»Рё РїР°СЂРѕР»СЊ?В» в†’ РІРІРµСЃС‚Рё Р»РѕРіРёРЅ + СЌС‚РѕС‚ РєРѕРґ + РЅРѕРІС‹Р№ РїР°СЂРѕР»СЊ. РџРµСЂРµРїРёСЃРєР° СЃРѕС…СЂР°РЅРёС‚СЃСЏ.', reply_markup: { inline_keyboard: [[{ text: 'в¬…пёЏ Рљ Р°РєРєР°СѓРЅС‚Сѓ', callback_data: 'adm:u:' + login }], backHome] } })
          else await send({ text: 'вљ пёЏ РљРѕРґ РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅРёСЏ РґР»СЏ В«' + login + 'В» РїРѕРєР° РЅРµ СЃРѕС…СЂР°РЅС‘РЅ РЅР° СЃРµСЂРІРµСЂРµ (Р°РєРєР°СѓРЅС‚ РµС‰С‘ РЅРµ РѕС‚РєСЂС‹РІР°Р»Рё РІ РѕР±РЅРѕРІР»С‘РЅРЅРѕРј РїСЂРёР»РѕР¶РµРЅРёРё).', reply_markup: { inline_keyboard: [[{ text: 'в¬…пёЏ Рљ Р°РєРєР°СѓРЅС‚Сѓ', callback_data: 'adm:u:' + login }], backHome] } })
        } else if (data.startsWith('adm:ulimits:')) {
          const login = data.slice(12)
          for (const p of ['rl:', 'otprl:', 'otpf:', 'rc:']) await env.PUSH_KV.delete(p + login)
          await send({ text: 'рџ§№ Р›РёРјРёС‚С‹ РґР»СЏ В«' + login + 'В» СЃР±СЂРѕС€РµРЅС‹.', reply_markup: { inline_keyboard: [[{ text: 'в¬…пёЏ Рљ Р°РєРєР°СѓРЅС‚Сѓ', callback_data: 'adm:u:' + login }], backHome] } })
        } else if (data.startsWith('adm:ucode:')) {
          const login = data.slice(10)
          const rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null)
          const tgId = await env.PUSH_KV.get('tg:' + login)
          if (!rec) { await send({ text: 'вќЊ РђРєРєР°СѓРЅС‚ РЅРµ РЅР°Р№РґРµРЅ.' }) }
          else if (!tgId && !rec.email) { await send({ text: 'вљ пёЏ РЈ Р°РєРєР°СѓРЅС‚Р° РЅРµС‚ РЅРё Telegram, РЅРё РїРѕС‡С‚С‹ РґР»СЏ РѕС‚РїСЂР°РІРєРё РєРѕРґР°.' }) }
          else {
            const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000))
            await env.PUSH_KV.put('otp:' + login, JSON.stringify({ h: await sha256Hex(code), exp: Date.now() + 600000 }), { expirationTtl: 600 })
            let ok = false
            if (tgId) { const s = await tgApi(env, 'sendMessage', { chat_id: Number(tgId), text: 'РљРѕРґ РІС…РѕРґР° РІ РјРµСЃСЃРµРЅРґР¶РµСЂ: ' + code + '\nР”РµР№СЃС‚РІСѓРµС‚ 10 РјРёРЅСѓС‚.' }); ok = !!(s && s.ok) }
            else ok = await sendEmail(env, rec.email, 'РљРѕРґ РІС…РѕРґР° РІ РјРµСЃСЃРµРЅРґР¶РµСЂ', '<div style="font-family:sans-serif"><p>РљРѕРґ РґР»СЏ РІС…РѕРґР°:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">' + code + '</p><p>РљРѕРґ РґРµР№СЃС‚РІСѓРµС‚ 10 РјРёРЅСѓС‚.</p></div>')
            await send({ text: ok ? ('рџ”‘ РљРѕРґ РѕС‚РїСЂР°РІР»РµРЅ (' + (tgId ? 'Telegram' : maskEmail(rec.email)) + ').') : 'вљ пёЏ РќРµ СѓРґР°Р»РѕСЃСЊ РѕС‚РїСЂР°РІРёС‚СЊ РєРѕРґ.', reply_markup: { inline_keyboard: [[{ text: 'в¬…пёЏ Рљ Р°РєРєР°СѓРЅС‚Сѓ', callback_data: 'adm:u:' + login }], backHome] } })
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
          await editOrSend({ text: 'рџ—‘ РђРєРєР°СѓРЅС‚ В«' + login + 'В» СѓРґР°Р»С‘РЅ.', reply_markup: { inline_keyboard: [[{ text: 'рџ‘Ґ РђРєРєР°СѓРЅС‚С‹', callback_data: 'adm:users:0' }], backHome] } })
        } else if (data.startsWith('adm:ukill:')) {
          const login = data.slice(10)
          await editOrSend({ text: 'рџ—‘ РЈРґР°Р»РёС‚СЊ Р°РєРєР°СѓРЅС‚ В«' + login + 'В»? Р­С‚Рѕ РЅРµРѕР±СЂР°С‚РёРјРѕ.', reply_markup: { inline_keyboard: [[{ text: 'вњ… Р”Р°, СѓРґР°Р»РёС‚СЊ', callback_data: 'adm:ukill2:' + login }], [{ text: 'РћС‚РјРµРЅР°', callback_data: 'adm:u:' + login }]] } })
        } else if (data === 'adm:find') {
          await env.PUSH_KV.put('admin:find:' + cid, '1', { expirationTtl: 600 })
          await send({ text: 'рџ”Ћ РћС‚РїСЂР°РІСЊ Р»РѕРіРёРЅ Р°РєРєР°СѓРЅС‚Р° СЃР»РµРґСѓСЋС‰РёРј СЃРѕРѕР±С‰РµРЅРёРµРј (РЅР°РїСЂРёРјРµСЂ: test532896). РћС‚РјРµРЅР° вЂ” /cancel.' })
        } else if (data === 'adm:act') {
          const list = await env.PUSH_KV.list({ prefix: 'stat:log:', limit: 1000 })
          const keys = list.keys.map((k) => k.name).sort().slice(-15).reverse()
          const lines = keys.map((k) => { const p = k.split(':'); return 'вЂў ' + p[3] + ' вЂ” ' + fmtD(Number(p[2])) })
          await editOrSend({ text: 'рџ“€ РџРѕСЃР»РµРґРЅРёРµ СЂРµРіРёСЃС‚СЂР°С†РёРё:\n' + (lines.join('\n') || 'РїРѕРєР° РЅРµС‚'), reply_markup: { inline_keyboard: [[{ text: 'рџ”„ РћР±РЅРѕРІРёС‚СЊ', callback_data: 'adm:act' }], backHome] } })
        } else if (data === 'adm:broadcast') {
          await env.PUSH_KV.put('admin:bcast:' + cid, '1', { expirationTtl: 600 })
          await send({ text: 'рџ“ў РћС‚РїСЂР°РІСЊ С‚РµРєСЃС‚ РґР»СЏ СЂР°СЃСЃС‹Р»РєРё СЃР»РµРґСѓСЋС‰РёРј СЃРѕРѕР±С‰РµРЅРёРµРј (РІ С‚РµС‡РµРЅРёРµ 10 РјРёРЅСѓС‚). РћС‚РјРµРЅР° вЂ” /cancel.' })
        } else if (data === 'adm:maint') {
          const m = await env.PUSH_KV.get('maint', 'json').catch(() => null)
          await editOrSend({ text: 'рџ›  Р РµР¶РёРј РѕР±СЃР»СѓР¶РёРІР°РЅРёСЏ: ' + (m && m.on ? 'Р’РљР›' : 'РІС‹РєР»') + (m && m.msg ? ('\nРўРµРєСЃС‚: ' + m.msg) : '') + '\n\nРљРѕРіРґР° РІРєР»СЋС‡С‘РЅ, РїСЂРёР»РѕР¶РµРЅРёРµ РїРѕРєР°Р·С‹РІР°РµС‚ РїСЂРµРґСѓРїСЂРµР¶РґРµРЅРёРµ.', reply_markup: { inline_keyboard: [[{ text: 'рџџў Р’РєР»СЋС‡РёС‚СЊ', callback_data: 'adm:maint:on' }, { text: 'вљЄпёЏ Р’С‹РєР»СЋС‡РёС‚СЊ', callback_data: 'adm:maint:off' }], backHome] } })
        } else if (data === 'adm:maint:on') {
          await env.PUSH_KV.put('maint', JSON.stringify({ on: true, msg: 'Р’РµРґСѓС‚СЃСЏ С‚РµС…РЅРёС‡РµСЃРєРёРµ СЂР°Р±РѕС‚С‹. РЎРєРѕСЂРѕ РІРµСЂРЅС‘РјСЃСЏ рџЊЅ', ts: Date.now() }))
          await editOrSend({ text: 'рџ›  Р РµР¶РёРј РѕР±СЃР»СѓР¶РёРІР°РЅРёСЏ Р’РљР›Р®Р§РЃРќ.', reply_markup: { inline_keyboard: [[{ text: 'в¬…пёЏ РќР°Р·Р°Рґ', callback_data: 'adm:maint' }], backHome] } })
        } else if (data === 'adm:maint:off') {
          await env.PUSH_KV.put('maint', JSON.stringify({ on: false, msg: '', ts: Date.now() }))
          await editOrSend({ text: 'рџ›  Р РµР¶РёРј РѕР±СЃР»СѓР¶РёРІР°РЅРёСЏ РІС‹РєР»СЋС‡РµРЅ.', reply_markup: { inline_keyboard: [[{ text: 'в¬…пёЏ РќР°Р·Р°Рґ', callback_data: 'adm:maint' }], backHome] } })
        } else if (data === 'adm:cache') {
          let n = 0
          for (const p of ['rl:', 'otprl:', 'otpf:', 'rc:', 'rl:tr:', 'rl:ai:', 'rl:translate:']) {
            const list = await env.PUSH_KV.list({ prefix: p, limit: 1000 })
            for (const k of list.keys) { await env.PUSH_KV.delete(k.name); n++ }
          }
          await editOrSend({ text: 'рџ§№ РЎР±СЂРѕС€РµРЅРѕ Р»РёРјРёС‚РѕРІ: ' + n, reply_markup: { inline_keyboard: [backHome] } })
        } else if (data === 'adm:fun') {
          await editOrSend({ text: 'рџЋ‰ РџСЂРёРєРѕР»С‹ Рё РјРµР»РѕС‡Рё:', reply_markup: { inline_keyboard: [
            [{ text: 'рџЋІ РљСѓР±РёРє', callback_data: 'adm:f:dice' }, { text: 'рџЄ™ РњРѕРЅРµС‚РєР°', callback_data: 'adm:f:coin' }],
            [{ text: 'рџЋ± РЁР°СЂ', callback_data: 'adm:f:8ball' }, { text: 'рџЋЇ Р§РёСЃР»Рѕ', callback_data: 'adm:f:random' }],
            [{ text: 'рџЊЅ РџСЂРѕРіРЅРѕР·', callback_data: 'adm:f:corn' }, { text: 'рџ„ Р¤Р°РєС‚', callback_data: 'adm:f:fact' }],
            [{ text: 'рџЋЁ Р¦РІРµС‚ РґРЅСЏ', callback_data: 'adm:f:color' }, { text: 'рџ”ђ РџР°СЂРѕР»СЊ', callback_data: 'adm:f:pass' }],
            [{ text: 'рџЌЂ РџРѕР¶РµР»Р°РЅРёРµ', callback_data: 'adm:f:wish' }],
            backHome
          ] } })
        } else if (data.startsWith('adm:f:')) {
          const k = data.slice(6)
          let t = ''
          if (k === 'dice') t = 'рџЋІ Р’С‹РїР°Р»Рѕ: ' + (1 + Math.floor(Math.random() * 6))
          else if (k === 'coin') t = Math.random() < 0.5 ? 'рџЄ™ РћСЂС‘Р»' : 'рџЄ™ Р РµС€РєР°'
          else if (k === '8ball') { const a = ['РћРїСЂРµРґРµР»С‘РЅРЅРѕ РґР°', 'РЎРєРѕСЂРµРµ РґР°', 'РќРµ РјРѕРіСѓ СЃРєР°Р·Р°С‚СЊ', 'РЎРєРѕСЂРµРµ РЅРµС‚', 'РћРїСЂРµРґРµР»С‘РЅРЅРѕ РЅРµС‚', 'РЎРїСЂРѕСЃРё РїРѕР·Р¶Рµ', 'Р”Р°Р¶Рµ РЅРµ РґСѓРјР°Р№', 'Р’СЃС‘ Р·Р°РІРёСЃРёС‚ РѕС‚ С‚РµР±СЏ']; t = 'рџЋ± ' + a[Math.floor(Math.random() * a.length)] }
          else if (k === 'random') t = 'рџЋЇ ' + (1 + Math.floor(Math.random() * 100))
          else if (k === 'corn') { const a = ['Р”РµРЅСЊ СЃР»РѕР¶РёС‚СЃСЏ СЂРѕРІРЅРѕ Рё СЃР»Р°РґРєРѕ, РєР°Рє РїРѕС‡Р°С‚РѕРє рџЊЅ', 'Р–РґС‘С‚ СѓСЂРѕР¶Р°Р№ С…РѕСЂРѕС€РёС… РЅРѕРІРѕСЃС‚РµР№', 'РќРµ Р»СѓР·РіР°Р№ вЂ” РґРµР№СЃС‚РІСѓР№', 'РўСЏРЅРёСЃСЊ Рє СЃРѕР»РЅС†Сѓ, РєР°Рє РєСѓРєСѓСЂСѓР·Р°', 'РћС‚Р»РёС‡РЅС‹Р№ РґРµРЅСЊ РґР»СЏ Р±РѕР»СЊС€РѕРіРѕ РґРµР»Р°', 'РџРѕРїРєРѕСЂРЅ-РЅР°СЃС‚СЂРѕРµРЅРёРµ: Р»С‘РіРєРѕРµ Рё РІР·СЂС‹РІРЅРѕРµ']; t = 'рџЊЅ РљСѓРєСѓСЂСѓР·РЅС‹Р№ РїСЂРѕРіРЅРѕР·:\n' + a[Math.floor(Math.random() * a.length)] }
          else if (k === 'fact') { const a = ['РљСѓРєСѓСЂСѓР·Сѓ РІС‹СЂР°С‰РёРІР°СЋС‚ СѓР¶Рµ Р±РѕР»РµРµ 9000 Р»РµС‚.', 'Р’ РїРѕС‡Р°С‚РєРµ РєСѓРєСѓСЂСѓР·С‹ РѕР±С‹С‡РЅРѕ С‡С‘С‚РЅРѕРµ С‡РёСЃР»Рѕ СЂСЏРґРѕРІ Р·С‘СЂРµРЅ.', 'РњРѕР»РЅРёСЏ РІ 5 СЂР°Р· РіРѕСЂСЏС‡РµРµ РїРѕРІРµСЂС…РЅРѕСЃС‚Рё РЎРѕР»РЅС†Р°.', 'РЈ РѕСЃСЊРјРёРЅРѕРіР° С‚СЂРё СЃРµСЂРґС†Р°.', 'Р‘Р°РЅР°РЅС‹ вЂ” СЌС‚Рѕ СЏРіРѕРґС‹, Р° РјР°Р»РёРЅР° вЂ” РЅРµС‚.', 'РњС‘Рґ РЅРµ РїРѕСЂС‚РёС‚СЃСЏ С‚С‹СЃСЏС‡РµР»РµС‚РёСЏРјРё.']; t = 'рџ„ ' + a[Math.floor(Math.random() * a.length)] }
          else if (k === 'color') { t = 'рџЋЁ Р¦РІРµС‚ РґРЅСЏ: #' + Array.from(crypto.getRandomValues(new Uint8Array(3))).map((b) => b.toString(16).padStart(2, '0')).join('') }
          else if (k === 'pass') { const ch = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; t = 'рџ”ђ РџР°СЂРѕР»СЊ: ' + Array.from(crypto.getRandomValues(new Uint8Array(16))).map((b) => ch[b % ch.length]).join('') }
          else if (k === 'wish') { const a = ['РџСѓСЃС‚СЊ РІСЃС‘ РїРѕР»СѓС‡РёС‚СЃСЏ!', 'РўС‹ СЃРїСЂР°РІРёС€СЊСЃСЏ рџ’Є', 'РҐРѕСЂРѕС€РµРіРѕ РґРЅСЏ Рё РІРєСѓСЃРЅРѕРіРѕ РєРѕС„Рµ', 'РџСѓСЃС‚СЊ СѓРґР°С‡Р° Р±СѓРґРµС‚ СЂСЏРґРѕРј', 'РЎРµРіРѕРґРЅСЏ С‚РІРѕР№ РґРµРЅСЊ рџЊЅ']; t = 'рџЌЂ ' + a[Math.floor(Math.random() * a.length)] }
          await send({ text: t, reply_markup: { inline_keyboard: [[{ text: 'рџЋ‰ Р•С‰С‘', callback_data: 'adm:f:' + k }], [{ text: 'в¬…пёЏ РќР°Р·Р°Рґ', callback_data: 'adm:fun' }], backHome] } })
        } else if (data === 'adm:link') {
          await editOrSend({ text: 'рџ”— РЎСЃС‹Р»РєР° РЅР° РїСЂРёР»РѕР¶РµРЅРёРµ:\n' + DOWNLOAD_URL, reply_markup: { inline_keyboard: [[{ text: 'рџ“Ґ РћС‚РєСЂС‹С‚СЊ СЃС‚СЂР°РЅРёС†Сѓ', url: DOWNLOAD_URL }], backHome] } })
        } else if (data === 'adm:help') {
          await editOrSend({ text: 'вќ“ РљРѕРјР°РЅРґС‹ СЃРѕР·РґР°С‚РµР»СЏ:\n/admin <РїР°СЂРѕР»СЊ> вЂ” РѕС‚РєСЂС‹С‚СЊ РјРµРЅСЋ\n/panel вЂ” РѕС‚РєСЂС‹С‚СЊ РјРµРЅСЋ\n/cancel вЂ” РѕС‚РјРµРЅР°\n\nРљРЅРѕРїРєРё: СЃС‚Р°С‚РёСЃС‚РёРєР°, Р°РєРєР°СѓРЅС‚С‹ (Р±Р»РѕРє/СѓРґР°Р»РµРЅРёРµ/РєРѕРґ/Р»РёРјРёС‚С‹), РїРѕРёСЃРє, Р°РєС‚РёРІРЅРѕСЃС‚СЊ, СЂР°СЃСЃС‹Р»РєР°, РѕР±СЃР»СѓР¶РёРІР°РЅРёРµ, РїСЂРёРєРѕР»С‹.', reply_markup: { inline_keyboard: [backHome] } })
        } else if (data === 'adm:noop') {
          // СЃС‚СЂР°РЅРёС†Р°-РёРЅРґРёРєР°С‚РѕСЂ, РґРµР№СЃС‚РІРёР№ РЅРµ С‚СЂРµР±СѓРµС‚
        } else {
          await send({ text: 'рџ”ђ РњРµРЅСЋ СЃРѕР·РґР°С‚РµР»СЏ', reply_markup: adminMenu })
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
            await send({ text: 'рџ”ђ Р”РѕСЃС‚СѓРї Рє РјРµРЅСЋ СЃРѕР·РґР°С‚РµР»СЏ РѕС‚РєСЂС‹С‚.', reply_markup: adminMenu })
          } else {
            await send({ text: 'в›” РќРµРІРµСЂРЅС‹Р№ РїР°СЂРѕР»СЊ.' })
          }
          return json({ ok: true })
        }
        if (/^\/cancel\b/.test(text)) {
          await env.PUSH_KV.delete('admin:bcast:' + chatId)
          await env.PUSH_KV.delete('admin:find:' + chatId)
          await env.PUSH_KV.delete('admin:tglink:' + chatId)
          await send({ text: 'РћС‚РјРµРЅРµРЅРѕ.', reply_markup: menu })
          return json({ ok: true })
        }
        if (/^\/admin\b/.test(text)) {
          await send({ text: 'рџ”ђ Р’РІРµРґРё РїР°СЂРѕР»СЊ: /admin <РїР°СЂРѕР»СЊ>' })
          return json({ ok: true })
        }
        if (/^\/panel\b/.test(text) && (await env.PUSH_KV.get('admin:' + chatId)) === '1') {
          await send({ text: 'рџ”ђ РњРµРЅСЋ СЃРѕР·РґР°С‚РµР»СЏ', reply_markup: adminMenu })
          return json({ ok: true })
        }
        // Find-user capture
        if ((await env.PUSH_KV.get('admin:find:' + chatId)) === '1') {
          await env.PUSH_KV.delete('admin:find:' + chatId)
          let login = text.trim().toLowerCase().replace(/^@/, '')
          if (!/^[a-z0-9_]{3,24}$/.test(login)) { await send({ text: 'вљ пёЏ РќРµРІРµСЂРЅС‹Р№ Р»РѕРіРёРЅ.', reply_markup: adminMenu }); return json({ ok: true }) }
          let rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null)
          if (!rec) {
            const viaUname = await env.PUSH_KV.get('uname:' + login).catch(() => null)
            if (viaUname) { login = viaUname; rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null) }
          }
          if (!rec) { await send({ text: 'вќЊ РђРєРєР°СѓРЅС‚ В«' + login + 'В» РЅРµ РЅР°Р№РґРµРЅ (РЅРё РїРѕ Р»РѕРіРёРЅСѓ, РЅРё РїРѕ @СЋР·РµСЂРЅРµР№РјСѓ).', reply_markup: adminMenu }); return json({ ok: true }) }
          const tgId = await env.PUSH_KV.get('tg:' + login)
          const blocked = (await env.PUSH_KV.get('blocked:' + login)) === '1'
          await send({ text: 'рџ‘¤ В«' + login + 'В»' + (rec.username ? ' (@' + rec.username + ')' : '') + '\nРЎС‚Р°С‚СѓСЃ: ' + (blocked ? 'рџљ« Р·Р°Р±Р»РѕРєРёСЂРѕРІР°РЅ' : 'вњ… Р°РєС‚РёРІРµРЅ') + '\nРџРѕС‡С‚Р°: ' + (rec.email ? maskEmail(rec.email) : 'вЂ”') + '\nTelegram: ' + (tgId ? 'РїСЂРёРІСЏР·Р°РЅ' : 'РЅРµС‚') + '\nРћР±РЅРѕРІР»С‘РЅ: ' + fmtD(rec.updatedAt), reply_markup: { inline_keyboard: [[{ text: 'рџљ« Р—Р°Р±Р»РѕРєРёСЂРѕРІР°С‚СЊ', callback_data: 'adm:ublock:' + login }, { text: 'рџ”‘ РљРѕРґ', callback_data: 'adm:ucode:' + login }], [{ text: 'рџ—‘ РЈРґР°Р»РёС‚СЊ', callback_data: 'adm:ukill:' + login }], backHome] } })
          return json({ ok: true })
        }
        // Fun commands
        if (/^\/dice\b/.test(text)) { await send({ text: 'рџЋІ Р’С‹РїР°Р»Рѕ: ' + (1 + Math.floor(Math.random() * 6)), reply_markup: menu }); return json({ ok: true }) }
        if (/^\/coin\b/.test(text)) { await send({ text: Math.random() < 0.5 ? 'рџЄ™ РћСЂС‘Р»' : 'рџЄ™ Р РµС€РєР°', reply_markup: menu }); return json({ ok: true }) }
        if (/^\/8ball\b/.test(text)) {
          const ans = ['РћРїСЂРµРґРµР»С‘РЅРЅРѕ РґР°', 'РЎРєРѕСЂРµРµ РґР°', 'РќРµ РјРѕРіСѓ СЃРєР°Р·Р°С‚СЊ', 'РЎРєРѕСЂРµРµ РЅРµС‚', 'РћРїСЂРµРґРµР»С‘РЅРЅРѕ РЅРµС‚', 'РЎРїСЂРѕСЃРё РїРѕР·Р¶Рµ', 'Р”Р°Р¶Рµ РЅРµ РґСѓРјР°Р№', 'Р’СЃС‘ Р·Р°РІРёСЃРёС‚ РѕС‚ С‚РµР±СЏ']
          await send({ text: 'рџЋ± ' + ans[Math.floor(Math.random() * ans.length)], reply_markup: menu })
          return json({ ok: true })
        }
        if (/^\/random\b/.test(text)) {
          const m = text.match(/^\/random\s+(-?\d+)\s+(-?\d+)/)
          let a = 1, b = 100
          if (m) { a = parseInt(m[1], 10); b = parseInt(m[2], 10) }
          if (!(b > a)) b = a + 100
          await send({ text: 'рџЋЇ ' + (a + Math.floor(Math.random() * (b - a + 1))), reply_markup: menu })
          return json({ ok: true })
        }
        // TG-link capture (creator)
        if (await env.PUSH_KV.get('admin:tglink:' + chatId)) {
          const login = await env.PUSH_KV.get('admin:tglink:' + chatId)
          await env.PUSH_KV.delete('admin:tglink:' + chatId)
          const cidTxt = text.trim()
          const rec = await env.PUSH_KV.get('acct:' + login, 'json').catch(() => null)
          if (!/^-?\d{5,20}$/.test(cidTxt)) { await send({ text: 'вљ пёЏ РќСѓР¶РµРЅ С‡РёСЃР»РѕРІРѕР№ chat id.', reply_markup: adminMenu }); return json({ ok: true }) }
          if (!rec) { await send({ text: 'вќЊ РђРєРєР°СѓРЅС‚ РЅРµ РЅР°Р№РґРµРЅ.', reply_markup: adminMenu }); return json({ ok: true }) }
          await env.PUSH_KV.put('tg:' + login, cidTxt)
          await send({ text: 'вњ… Telegram РїСЂРёРІСЏР·Р°РЅ Рє В«' + login + 'В».', reply_markup: adminMenu })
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
          await send({ text: 'рџ“ў Р Р°СЃСЃС‹Р»РєР° РѕС‚РїСЂР°РІР»РµРЅР°: ' + sent + ' РёР· ' + tgs.keys.length, reply_markup: adminMenu })
          return json({ ok: true })
        }

        const startM = text.match(/^\/start\s+(\S+)/)
        if (startM) {
          const link = await env.PUSH_KV.get('tglink:' + startM[1], 'json')
          if (link && link.exp > Date.now()) {
            await env.PUSH_KV.put('tg:' + link.login, String(chatId))
            await env.PUSH_KV.delete('tglink:' + startM[1])
            await send({ text: 'вњ… Р“РѕС‚РѕРІРѕ! РђРєРєР°СѓРЅС‚ РїСЂРёРІСЏР·Р°РЅ. РЎСЋРґР° Р±СѓРґСѓС‚ РїСЂРёС…РѕРґРёС‚СЊ РєРѕРґС‹ РІС…РѕРґР° Рё РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅРёСЏ.', reply_markup: menu })
          } else {
            await send({ text: 'вљ пёЏ РЎСЃС‹Р»РєР° СѓСЃС‚Р°СЂРµР»Р°. Р’РµСЂРЅРёСЃСЊ РІ РїСЂРёР»РѕР¶РµРЅРёРµ в†’ РќР°СЃС‚СЂРѕР№РєРё в†’ В«Telegram РґР»СЏ РєРѕРґРѕРІВ» в†’ В«РїСЂРёРІСЏР·Р°С‚СЊВ».', reply_markup: menu })
          }
        } else if (text.includes('РћС‚РєСЂС‹С‚СЊ CornGram')) {
          await send({
            text: 'CornGram вЂ” РїСЂРёРІР°С‚РЅС‹Р№ РјРµСЃСЃРµРЅРґР¶РµСЂ РґР»СЏ СЃРІРѕРёС…. Р Р°Р±РѕС‚Р°РµС‚ Р±РµР· VPN.',
            reply_markup: { inline_keyboard: [[{ text: 'рџ“Ґ РЎРєР°С‡Р°С‚СЊ РїСЂРёР»РѕР¶РµРЅРёРµ', url: DOWNLOAD_URL }], [{ text: 'рџЊђ РћС‚РєСЂС‹С‚СЊ РІ Р±СЂР°СѓР·РµСЂРµ', url: APP_URL }]] }
          })
        } else if (text.includes('РљР°Рє РїСЂРёРІСЏР·Р°С‚СЊ')) {
          await send({
            text: 'РљР°Рє РїСЂРёРІСЏР·Р°С‚СЊ Р°РєРєР°СѓРЅС‚:\n1. РћС‚РєСЂРѕР№ CornGram\n2. РќР°СЃС‚СЂРѕР№РєРё в†’ В«Telegram РґР»СЏ РєРѕРґРѕРІВ»\n3. РќР°Р¶РјРё В«РїСЂРёРІСЏР·Р°С‚СЊВ» Рё РїРµСЂРµР№РґРё РїРѕ СЃСЃС‹Р»РєРµ\n\nРџРѕСЃР»Рµ СЌС‚РѕРіРѕ СЃСЋРґР° Р±СѓРґСѓС‚ РїСЂРёС…РѕРґРёС‚СЊ РєРѕРґС‹ РІС…РѕРґР°.',
            reply_markup: menu
          })
        } else if (text.includes('РџРѕРјРѕС‰СЊ')) {
          await send({
            text: 'РЇ Р±РѕС‚ CornGram рџЊЅ\nРџСЂРёСЃС‹Р»Р°СЋ РєРѕРґС‹ РІС…РѕРґР° Рё РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅРёСЏ РїР°СЂРѕР»СЏ.\n\nРљРѕРјР°РЅРґС‹:\n/start вЂ” РјРµРЅСЋ\n/menu вЂ” РјРµРЅСЋ\n\nРЎРєР°С‡Р°С‚СЊ РїСЂРёР»РѕР¶РµРЅРёРµ: ' + DOWNLOAD_URL,
            reply_markup: menu
          })
        } else {
          await send({
            text: 'РџСЂРёРІРµС‚! Р­С‚Рѕ Р±РѕС‚ CornGram рџЊЅ\nР—РґРµСЃСЊ РїСЂРёС…РѕРґСЏС‚ РєРѕРґС‹ РІС…РѕРґР° Рё РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅРёСЏ РїР°СЂРѕР»СЏ.\n\nРЎРєР°С‡Р°С‚СЊ РїСЂРёР»РѕР¶РµРЅРёРµ: ' + DOWNLOAD_URL,
            reply_markup: menu
          })
        }
      }
      return json({ ok: true })
    }

    // Static files deployed alongside the worker (APK + version) вЂ” serve via ASSETS.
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

    // Call signaling relay (reliable fallback when Nostr relays are flaky).
    if (request.method === 'POST' && url.pathname === '/call/send') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const to = String((body && body.to) || '')
      if (!/^[0-9a-f]{64}$/.test(to)) return json({ error: 'bad to' }, 400)
      if (!body || !body.sig) return json({ error: 'bad data' }, 400)
      const key = 'callq:' + to
      const prev = await env.PUSH_KV.get(key, 'json').catch(() => null)
      const list = Array.isArray(prev) ? prev : []
      list.push({ from: pub, n: String(body.n || '').slice(0, 40), i: String(body.i || '').slice(0, 16), sig: body.sig, ts: Date.now() })
      await env.PUSH_KV.put(key, JSON.stringify(list.slice(-40)), { expirationTtl: 180 })
      return json({ ok: true })
    }
    if (request.method === 'POST' && url.pathname === '/call/poll') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      const key = 'callq:' + pub
      const prev = await env.PUSH_KV.get(key, 'json').catch(() => null)
      if (Array.isArray(prev) && prev.length) await env.PUSH_KV.delete(key)
      return json({ items: Array.isArray(prev) ? prev : [] })
    }

    // Reliable DM delivery fallback: sender queues the signed event, recipient polls for it.
    if (request.method === 'POST' && url.pathname === '/msg/send') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      let body = null
      try { body = await request.json() } catch {}
      const to = String((body && body.to) || '')
      if (!/^[0-9a-f]{64}$/.test(to)) return json({ error: 'bad to' }, 400)
      if (!body || !body.ev || !body.ev.id) return json({ error: 'bad data' }, 400)
      const key = 'msgq:' + to
      const prev = await env.PUSH_KV.get(key, 'json').catch(() => null)
      const list = Array.isArray(prev) ? prev : []
      if (!list.some((x) => x && x.id === body.ev.id)) list.push(body.ev)
      await env.PUSH_KV.put(key, JSON.stringify(list.slice(-60)), { expirationTtl: 600 })
      return json({ ok: true })
    }
    if (request.method === 'POST' && url.pathname === '/msg/poll') {
      if (!env.PUSH_KV) return json({ error: 'kv not configured' }, 500)
      const key = 'msgq:' + pub
      const prev = await env.PUSH_KV.get(key, 'json').catch(() => null)
      if (Array.isArray(prev) && prev.length) await env.PUSH_KV.delete(key)
      return json({ items: Array.isArray(prev) ? prev : [] })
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
      const sys = 'РўС‹ вЂ” РІСЃС‚СЂРѕРµРЅРЅС‹Р№ РїРѕРјРѕС‰РЅРёРє РІ РјРµСЃСЃРµРЅРґР¶РµСЂРµ CornGram. РћС‚РІРµС‡Р°Р№ С‚РѕР»СЊРєРѕ РіРѕС‚РѕРІС‹Рј С‚РµРєСЃС‚РѕРј СЃРѕРѕР±С‰РµРЅРёСЏ, Р±РµР· РїРѕСЏСЃРЅРµРЅРёР№, Р±РµР· РєР°РІС‹С‡РµРє Рё Р±РµР· markdown. РџРёС€Рё РЅР° С‚РѕРј Р¶Рµ СЏР·С‹РєРµ, С‡С‚Рѕ Рё РёСЃС…РѕРґРЅС‹Р№ С‚РµРєСЃС‚ (РёР»Рё РЅР° СЂСѓСЃСЃРєРѕРј, РµСЃР»Рё С‚РµРєСЃС‚Р° РЅРµС‚).'
      let user = ''
      if (mode === 'fix') user = `РСЃРїСЂР°РІСЊ РіСЂР°РјРјР°С‚РёС‡РµСЃРєРёРµ, РїСѓРЅРєС‚СѓР°С†РёРѕРЅРЅС‹Рµ Рё РѕСЂС„РѕРіСЂР°С„РёС‡РµСЃРєРёРµ РѕС€РёР±РєРё. РЎРѕС…СЂР°РЅРё СЃРјС‹СЃР» Рё СЃС‚РёР»СЊ:\n\n${text}`
      else if (mode === 'short') user = `РЎРѕРєСЂР°С‚Рё С‚РµРєСЃС‚, РѕСЃС‚Р°РІСЊ СЃР°РјРѕРµ РіР»Р°РІРЅРѕРµ:\n\n${text}`
      else if (mode === 'formal') user = `РџРµСЂРµРїРёС€Рё РѕС„РёС†РёР°Р»СЊРЅРѕ-РґРµР»РѕРІС‹Рј СЃС‚РёР»РµРј:\n\n${text}`
      else if (mode === 'friendly') user = `РџРµСЂРµРїРёС€Рё РґСЂСѓР¶РµР»СЋР±РЅРѕ Рё С‚РµРїР»Рѕ:\n\n${text}`
      else if (mode === 'style') user = prompt ? `РџРµСЂРµРїРёС€Рё С‚РµРєСЃС‚ РІ С‚Р°РєРѕРј СЃС‚РёР»Рµ: ${prompt}. РЎРѕС…СЂР°РЅРё СЃРјС‹СЃР»:\n\n${text}` : `РЎС‚РёР»РёР·СѓР№ С‚РµРєСЃС‚ СЏСЂРєРѕ Рё РІС‹СЂР°Р·РёС‚РµР»СЊРЅРѕ, РЅРѕ СЃРѕС…СЂР°РЅРё СЃРјС‹СЃР»:\n\n${text}`
      else if (mode === 'continue') user = `Р•СЃС‚РµСЃС‚РІРµРЅРЅРѕ РїСЂРѕРґРѕР»Р¶Рё С‚РµРєСЃС‚:\n\n${text}`
      else if (mode === 'reply') user = `РќР°РїРёС€Рё РєРѕСЂРѕС‚РєРёР№ СѓРјРµСЃС‚РЅС‹Р№ РѕС‚РІРµС‚ РЅР° СЌС‚Рѕ СЃРѕРѕР±С‰РµРЅРёРµ:\n\n${text}`
      else if (mode === 'write') user = `РќР°РїРёС€Рё СЃРѕРѕР±С‰РµРЅРёРµ: ${prompt}`
      else user = prompt ? `${prompt}${text ? '\n\nРўРµРєСЃС‚: ' + text : ''}` : text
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
      await env.PUSH_KV.put(key, JSON.stringify(next))
      const tgNow = await env.PUSH_KV.get('tg:' + login)
      return json({ ok: true, otp: next.otp === true, tg: !!tgNow, email: next.email || '' })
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
      // FCM (Android app)
      if (env.FCM_SERVICE_ACCOUNT) {
        const tokens = []
        for (const p of to) {
          const t = await env.PUSH_KV.get('fcm:' + p, 'json')
          if (Array.isArray(t)) tokens.push(...t)
        }
        if (tokens.length) {
          const access = await getFcmAccessToken(env)
          let projectId = ''
          try { projectId = JSON.parse(env.FCM_SERVICE_ACCOUNT).project_id } catch {}
          if (access && projectId) {
            for (const token of tokens) {
              try {
                const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
                  method: 'POST',
                  headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    message: {
                      token,
                      notification: { title: message.data.title, body: message.data.body },
                      data: { chatId: String(message.data.chatId || '') },
                      android: { priority: 'high', notification: { sound: 'default' } }
                    }
                  })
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
      const web = await env.PUSH_KV.get('sub:' + pub, 'json')
      const fcm = await env.PUSH_KV.get('fcm:' + pub, 'json')
      const webList = Array.isArray(web) ? web : []
      const fcmList = Array.isArray(fcm) ? fcm : []
      const out = { web: webList.length, fcm: fcmList.length, webStatus: [], fcmStatus: [] }
      const message = { data: { title: 'РџСЂРѕРІРµСЂРєР°', body: 'РЈРІРµРґРѕРјР»РµРЅРёСЏ СЂР°Р±РѕС‚Р°СЋС‚', chatId: 'test', tag: 'test' }, options: { ttl: 60, urgency: 'high' } }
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
      if (fcmList.length && env.FCM_SERVICE_ACCOUNT) {
        const access = await getFcmAccessToken(env)
        let projectId = ''
        try { projectId = JSON.parse(env.FCM_SERVICE_ACCOUNT).project_id } catch {}
        if (!access) out.fcmStatus.push('no-access')
        for (const t of fcmList) {
          try {
            const r = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
              method: 'POST',
              headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                message: {
                  token: t,
                  notification: { title: 'РџСЂРѕРІРµСЂРєР°', body: 'РЈРІРµРґРѕРјР»РµРЅРёСЏ СЂР°Р±РѕС‚Р°СЋС‚' },
                  data: { chatId: 'test' },
                  android: { priority: 'high', notification: { sound: 'default' } }
                }
              })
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
