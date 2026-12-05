import { finalizeEvent } from 'nostr-tools'

const WORKER = 'https://ms-proxy.kirkic1.workers.dev'
const VAPID_PUBLIC = 'BEkj9E2KkKw71Yoz5DUJyM9J0uIrAMdbhS0GnE_ygQ4Jb9GxlXgtUDbsmTABGO2kuGyYtmQNzhiiAaYeTmSbj3s'

const hexToBytes = (h) => Uint8Array.from(h.match(/.{2}/g).map((b) => parseInt(b, 16)))

export function b64ToU8(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4)
  const s = (base64 + pad).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(s)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function authHeader(url, method, skHex) {
  const ev = finalizeEvent(
    { kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', url], ['method', method]], content: '' },
    hexToBytes(skHex)
  )
  return 'Nostr ' + btoa(JSON.stringify(ev))
}

export { WORKER }

export function nip98Header(url, method, skHex) {
  return authHeader(url, method, skHex)
}

export async function registerFcmToken(skHex, token) {
  try {
    localStorage.setItem('ms.fcmToken', token)
    const target = WORKER + '/push/fcm/register'
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader(target, 'POST', skHex) },
      body: JSON.stringify({ token, platform: 'android', rich: true })
    })
    return res.ok
  } catch {
    return false
  }
}

export async function pushStatus(skHex) {
  try {
    const target = WORKER + '/push/me'
    const res = await fetch(target, { headers: { Authorization: authHeader(target, 'GET', skHex) } })
    if (!res.ok) return { web: 0, fcm: 0 }
    return await res.json()
  } catch {
    return { web: 0, fcm: 0 }
  }
}

export async function unsubscribePush(skHex) {
  try {
    const reg = await navigator.serviceWorker?.ready
    const sub = await reg?.pushManager.getSubscription()
    if (sub) {
      const target = WORKER + '/push/unsubscribe'
      await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader(target, 'POST', skHex) },
        body: JSON.stringify({ endpoint: sub.endpoint })
      }).catch(() => {})
      await sub.unsubscribe().catch(() => {})
    }
  } catch {}
  const token = localStorage.getItem('ms.fcmToken')
  if (token) {
    try {
      const target = WORKER + '/push/fcm/unregister'
      await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader(target, 'POST', skHex) },
        body: JSON.stringify({ token })
      })
      localStorage.removeItem('ms.fcmToken')
    } catch {}
  }
}

export async function registerPush(skHex) {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false
    const reg = await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64ToU8(VAPID_PUBLIC)
      })
    }
    const target = WORKER + '/push/subscribe'
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader(target, 'POST', skHex) },
      body: JSON.stringify(sub.toJSON())
    })
    return res.ok
  } catch {
    return false
  }
}

export async function sendPush(skHex, to, payload) {
  try {
    if (!Array.isArray(to) || !to.length) return
    const target = WORKER + '/push/send'
    await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader(target, 'POST', skHex) },
      body: JSON.stringify({
        to,
        title: payload.title || '',
        body: payload.body || '',
        chatId: payload.chatId || '',
        tag: payload.tag || '',
        type: payload.type || (payload.tag === 'call' ? 'call' : 'message'),
        video: payload.video ? '1' : ''
      })
    })
  } catch {}
}