import { finalizeEvent } from 'nostr-tools'
import { b64u, b64uDec } from './crypto.js'

const WORKER = 'https://ms-proxy.kirkic1.workers.dev'
const cache = new Map()

// Abortable fetch: a stalled direct link (Yandex/CDN) must not hang the UI.
async function fetchT(url, init, ms) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try { return await fetch(url, { ...(init || {}), signal: ctrl.signal }) } finally { clearTimeout(timer) }
}
let phonePutFn = null, phoneGetFn = null, phoneMirrorFn = null, phoneEnabledFn = () => false
const MIRROR_KEY = 'ms.phoneMirror'
function mirrorHas(name) {
  try { return JSON.parse(localStorage.getItem(MIRROR_KEY) || '[]').includes(name) } catch { return false }
}
function mirrorAdd(name) {
  try {
    const a = JSON.parse(localStorage.getItem(MIRROR_KEY) || '[]')
    if (!a.includes(name)) { a.push(name); localStorage.setItem(MIRROR_KEY, JSON.stringify(a.slice(-800))) }
  } catch {}
}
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

const CHUNK = 4 * 1024 * 1024
const MAGIC = new Uint8Array([0x4d, 0x53, 0x47, 0x43, 0x01, 0x00, 0x00, 0x00]) // "MSGC\1\0\0\0"

function isChunked(head) {
  if (head.length < MAGIC.length) return false
  for (let i = 0; i < MAGIC.length; i++) if (head[i] !== MAGIC[i]) return false
  return true
}

// Encrypts a (possibly huge, disk-backed) blob chunk by chunk so the whole file is
// never held in JS memory at once. Flushes into composite blobs to bound heap use.
async function encryptChunked(blob, onProgress) {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
  let out = new Blob([MAGIC])
  let buf = []
  for (let off = 0; off < blob.size; off += CHUNK) {
    const pt = new Uint8Array(await blob.slice(off, off + CHUNK).arrayBuffer())
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt))
    const len = new Uint8Array(4)
    new DataView(len.buffer).setUint32(0, ct.length, false)
    buf.push(iv, len, ct)
    if (buf.length >= 12) { out = new Blob([out, ...buf]); buf = [] }
    if (onProgress && blob.size) onProgress(Math.min(0.46, ((off + CHUNK) / blob.size) * 0.46))
  }
  if (buf.length) out = new Blob([out, ...buf])
  return { out, keyBytes }
}

function putWithProgress(url, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    let started = Date.now()
    x.open('PUT', url)
    x.timeout = 600000
    x.upload.onprogress = (e) => {
      if (!e.lengthComputable || !onProgress) return
      const sec = Math.max(0.2, (Date.now() - started) / 1000)
      onProgress({ phase: 'upload', p: 0.48 + (e.loaded / e.total) * 0.47, loaded: e.loaded, total: e.total, bps: e.loaded / sec })
    }
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) resolve(true)
      else reject(new Error('upload:' + x.status))
    }
    x.onerror = () => reject(new Error('upload:network'))
    x.ontimeout = () => reject(new Error('upload:timeout'))
    x.send(blob)
  })
}

async function decryptBlob(enc, key, mime) {
  const head = new Uint8Array(await enc.slice(0, MAGIC.length).arrayBuffer())
  if (!isChunked(head)) {
    const buf = new Uint8Array(await enc.arrayBuffer())
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12) }, key, buf.subarray(12))
    return new Blob([pt], { type: mime })
  }
  let off = MAGIC.length
  let out = new Blob([])
  let buf = []
  while (off < enc.size) {
    const iv = new Uint8Array(await enc.slice(off, off + 12).arrayBuffer()); off += 12
    const lenB = new DataView(await enc.slice(off, off + 4).arrayBuffer()); off += 4
    const len = lenB.getUint32(0, false)
    const ct = new Uint8Array(await enc.slice(off, off + len).arrayBuffer()); off += len
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
    buf.push(new Uint8Array(pt))
    if (buf.length >= 8) { out = new Blob([out, ...buf]); buf = [] }
  }
  if (buf.length) out = new Blob([out, ...buf])
  return new Blob([out], { type: mime })
}

export async function uploadEncrypted(blob, skHex, onProgress) {
  const { out, keyBytes } = await encryptChunked(blob, (p) => onProgress?.({ phase: 'encrypt', p }))
  const name = hex(16) + '.bin'
  let result = null

  // Preferred: upload straight to Disk (no worker body limit, faster).
  try {
    const target = WORKER + '/up-url'
    const res = await fetchT(target + '?name=' + name, {
      method: 'POST',
      headers: { Authorization: authHeader(target, 'POST', skHex) }
    }, 12000)
    if (res.ok) {
      const { path, href } = await res.json()
      onProgress?.({ phase: 'upload', p: 0.48, loaded: 0, total: out.size, bps: 0 })
      let ok = false
      try { ok = await putWithProgress(href, out, onProgress) } catch { ok = false }
      if (!ok) {
        const put = await fetchT(href, { method: 'PUT', body: out }, 600000)
        ok = put.ok
      }
      if (ok) result = { path, k: b64u(keyBytes) }
    }
  } catch {}

  // Fallback: proxy through the worker.
  if (!result) {
    onProgress?.({ phase: 'upload', p: 0.6, loaded: 0, total: out.size, bps: 0 })
    const target = WORKER + '/upload'
    const res = await fetchT(target + '?name=' + name, {
      method: 'POST',
      headers: { Authorization: authHeader(target, 'POST', skHex) },
      body: out
    }, 600000)
    if (!res.ok) throw new Error('upload:' + res.status)
    const { path } = await res.json()
    result = { path, k: b64u(keyBytes) }
  }
  onProgress?.({ phase: 'done', p: 1 })

  // Best-effort mirror on the phone server (photos, voice, short video).
  // The phone downloads the encrypted file straight from Disk, so no media
  // body goes through the worker and the daily KV write budget is untouched.
  if (phoneEnabledFn() && phoneMirrorFn && out.size <= 12 * 1024 * 1024) {
    try {
      Promise.resolve(phoneMirrorFn([{ path: result.path, name }]))
        .then((r) => { if (r && r.ok && Array.isArray(r.saved) && r.saved.includes(name)) mirrorAdd(name) })
        .catch(() => {})
    } catch {}
  }
  return result
}

export function setPhoneStorage(cfg) {
  phonePutFn = (cfg && cfg.put) || null
  phoneGetFn = (cfg && cfg.get) || null
  phoneMirrorFn = (cfg && cfg.mirror) || null
  phoneEnabledFn = (cfg && cfg.enabled) || (() => false)
}

// Ask the phone to copy already-uploaded files directly from Disk.
export async function mirrorToPhone(items) {
  if (!phoneEnabledFn() || !phoneMirrorFn || !Array.isArray(items) || !items.length) {
    return { saved: [], failed: [] }
  }
  const clean = []
  for (const it of items) {
    const path = String((it && it.path) || '')
    const name = String((it && it.name) || path.split('/').pop() || '')
    if (!path || !/^[a-f0-9]{16,64}\.(bin|jpg|webm|mp4)$/.test(name)) continue
    clean.push({ path, name })
  }
  if (!clean.length) return { saved: [], failed: [] }
  try {
    const r = await phoneMirrorFn(clean)
    if (r && r.ok && Array.isArray(r.saved)) {
      for (const n of r.saved) mirrorAdd(n)
      return { saved: r.saved, failed: Array.isArray(r.failed) ? r.failed : [] }
    }
  } catch {}
  return { saved: [], failed: clean.map((x) => x.name) }
}

export async function mediaUrl(at, skHex) {
  if (cache.has(at.path)) return cache.get(at.path)
  const job = (async () => {
    const local = await fromDiskCache(at.path)
    if (local) return local
    const key = await crypto.subtle.importKey('raw', b64uDec(at.k), 'AES-GCM', false, ['decrypt'])
    let enc
    const name = String(at.path).split('/').pop()
    // Phone storage first (fast, saves data) вЂ” only files mirrored by this device.
    if (phoneEnabledFn() && phoneGetFn && mirrorHas(name)) {
      try { enc = await phoneGetFn(name) } catch {}
    }
    // Preferred: fetch straight from Disk.
    if (!enc) try {
      const target = WORKER + '/dl-url'
      const meta = await fetchT(target + '?path=' + encodeURIComponent(at.path), {
        headers: { Authorization: authHeader(target, 'GET', skHex) }
      }, 12000)
      if (meta.ok) {
        const { href } = await meta.json()
        const res = await fetchT(href, undefined, 180000)
        if (res.ok) enc = await res.blob()
      }
    } catch {}
    // Fallback: proxy through the worker.
    if (!enc) {
      const target = WORKER + '/file'
      const res = await fetchT(target + '?path=' + encodeURIComponent(at.path), {
        headers: { Authorization: authHeader(target, 'GET', skHex) }
      }, 600000)
      if (!res.ok) throw new Error('download:' + res.status)
      enc = await res.blob()
    }
    const blob = await decryptBlob(enc, key, at.mime || 'application/octet-stream')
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

// Renders the photo with rotation/filter plus the editor annotations (brush strokes,
// text, emoji). Annotation coordinates are normalised (0..1) in the image's own space.
export async function renderAnnotated(file, rotation = 0, filterCss = 'none', annos = [], displayW = 0, max = 1600, quality = 0.85) {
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
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.filter = 'none'

  const mapUV = (u, v) => {
    const lx = u * dw - dw / 2
    const ly = v * dh - dh / 2
    const r = (rot * Math.PI) / 180
    return [w / 2 + (lx * Math.cos(r) - ly * Math.sin(r)), h / 2 + (lx * Math.sin(r) + ly * Math.cos(r))]
  }
  const k = displayW ? dw / displayW : 1
  for (const a of annos) {
    if (a.t === 'draw' && a.pts && a.pts.length) {
      ctx.strokeStyle = a.color || '#ff3b30'
      ctx.lineWidth = Math.max(1, (a.size || 8) * k)
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.beginPath()
      a.pts.forEach(([u, v], i) => {
        const [x, y] = mapUV(u, v)
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.stroke()
    } else if (a.t === 'text' && a.text) {
      const size = Math.max(8, (a.size || 26) * k)
      ctx.font = `600 ${size}px -apple-system, "Segoe UI", Roboto, sans-serif`
      ctx.fillStyle = a.color || '#fff'
      ctx.textBaseline = 'top'
      ctx.shadowColor = 'rgba(0,0,0,.55)'
      ctx.shadowBlur = size * 0.18
      a.text.split('\n').forEach((line, li) => {
        const [x, y] = mapUV(a.x, a.y + (li * size) / (dh || 1))
        ctx.fillText(line, x, y)
      })
      ctx.shadowBlur = 0
    } else if (a.t === 'emoji' && a.e) {
      const size = Math.max(12, (a.size || 44) * k)
      const [x, y] = mapUV(a.x, a.y)
      ctx.font = `${size}px sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(a.e, x, y)
      ctx.textAlign = 'left'
    }
  }
  const blob = await new Promise((res) => canvas.toBlob((b) => res(b), 'image/jpeg', quality))
  return blob || file
}

export function humanSize(n) {
  if (!n) return ''
  if (n < 1024) return n + ' Р‘'
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' РљР‘'
  return (n / 1024 / 1024).toFixed(1) + ' РњР‘'
}
