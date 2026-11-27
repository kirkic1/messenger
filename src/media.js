import { finalizeEvent } from 'nostr-tools'
import { b64u, b64uDec } from './crypto.js'

const WORKER = 'https://ms-storage.pages.dev'
const cache = new Map()
const CACHE_NAME = 'ms-media-v1'
const cacheKey = (p) => 'https://ms-media.local/' + encodeURIComponent(p)

export function prime(path, url) { cache.set(path, Promise.resolve(url)) }

export async function storeBlob(path, blob) {
  try {
    const c = await caches.open(CACHE_NAME)
    await c.put(cacheKey(path), new Response(blob))
  } catch {}
}

async function fromDiskCache(path) {
  try {
    const c = await caches.open(CACHE_NAME)
    const r = await c.match(cacheKey(path))
    if (r) return URL.createObjectURL(await r.blob())
  } catch {}
  return ''
}

const hex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n))).map((x) => x.toString(16).padStart(2, '0')).join('')
const hexToBytes = (h) => Uint8Array.from(h.match(/.{2}/g).map((b) => parseInt(b, 16)))

function authHeader(url, method, skHex) {
  const ev = finalizeEvent(
    { kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', url], ['method', method]], content: '' },
    hexToBytes(skHex)
  )
  return 'Nostr ' + btoa(JSON.stringify(ev))
}

export async function uploadEncrypted(blob, skHex) {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await blob.arrayBuffer()
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data))

  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv, 0)
  out.set(ct, iv.length)

  const target = WORKER + '/upload'
  const res = await fetch(target + '?name=' + hex(16) + '.bin', {
    method: 'POST',
    headers: { Authorization: authHeader(target, 'POST', skHex) },
    body: out
  })
  if (!res.ok) throw new Error('upload:' + res.status)
  const { path } = await res.json()
  return { path, k: b64u(keyBytes) }
}

export async function mediaUrl(at, skHex) {
  if (cache.has(at.path)) return cache.get(at.path)
  const job = (async () => {
    const local = await fromDiskCache(at.path)
    if (local) return local
    const target = WORKER + '/file'
    const res = await fetch(target + '?path=' + encodeURIComponent(at.path), {
      headers: { Authorization: authHeader(target, 'GET', skHex) }
    })
    if (!res.ok) throw new Error('download:' + res.status)
    const buf = new Uint8Array(await res.arrayBuffer())
    const iv = buf.subarray(0, 12)
    const ct = buf.subarray(12)
    const key = await crypto.subtle.importKey('raw', b64uDec(at.k), 'AES-GCM', false, ['decrypt'])
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
    const blob = new Blob([pt], { type: at.mime || 'application/octet-stream' })
    storeBlob(at.path, blob)
    return URL.createObjectURL(blob)
  })()
  cache.set(at.path, job)
  job.catch(() => cache.delete(at.path))
  return job
}

export async function compressImage(file, max = 1280, quality = 0.72) {
  if (!file.type.startsWith('image/') || /gif/i.test(file.type)) return { blob: file }
  let bmp
  try { bmp = await createImageBitmap(file) } catch { return { blob: file } }
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * scale))
  const h = Math.max(1, Math.round(bmp.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bmp, 0, 0, w, h)
  const blob = await new Promise((res) => canvas.toBlob((b) => res(b), 'image/jpeg', quality))
  if (!blob) return { blob: file }
  return { blob, w, h }
}

export async function renderEdited(file, rotation = 0, filterCss = 'none', max = 1600, quality = 0.8) {
  let bmp
  try { bmp = await createImageBitmap(file) } catch { return file }
  const rot = ((rotation % 360) + 360) % 360
  const swap = rot === 90 || rot === 270
  const srcW = bmp.width
  const srcH = bmp.height
  const outW0 = swap ? srcH : srcW
  const outH0 = swap ? srcW : srcH
  const scale = Math.min(1, max / Math.max(outW0, outH0))
  const w = Math.max(1, Math.round(outW0 * scale))
  const h = Math.max(1, Math.round(outH0 * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  try { ctx.filter = filterCss } catch {}
  ctx.translate(w / 2, h / 2)
  ctx.rotate((rot * Math.PI) / 180)
  const dw = (swap ? h : w)
  const dh = (swap ? w : h)
  ctx.drawImage(bmp, -dw / 2, -dh / 2, dw, dh)
  const blob = await new Promise((res) => canvas.toBlob((b) => res(b), 'image/jpeg', quality))
  return blob || file
}

export function humanSize(n) {
  if (!n) return ''
  if (n < 1024) return n + ' Б'
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' КБ'
  return (n / 1024 / 1024).toFixed(1) + ' МБ'
}
