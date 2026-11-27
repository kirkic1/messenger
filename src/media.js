import { b64u, b64uDec } from './crypto'

const API = 'https://cloud-api.yandex.net/v1/disk'
const TOKEN_KEY = 'ms.diskToken'
const FOLDER = 'app:/ms'
const cache = new Map()

export const getDiskToken = () => {
  if (typeof localStorage === 'undefined') return ''
  return localStorage.getItem(TOKEN_KEY) || import.meta.env.VITE_DISK_TOKEN || ''
}
export const setDiskToken = (t) => {
  if (!t) localStorage.removeItem(TOKEN_KEY)
  else localStorage.setItem(TOKEN_KEY, t.trim())
}

const auth = (token) => ({ Authorization: 'OAuth ' + token })
const hex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n))).map((x) => x.toString(16).padStart(2, '0')).join('')

async function ensureFolder(token) {
  await fetch(`${API}/resources?path=${encodeURIComponent(FOLDER)}`, { method: 'PUT', headers: auth(token) }).catch(() => {})
}

export async function uploadEncrypted(blob, token) {
  await ensureFolder(token)

  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await blob.arrayBuffer()
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data))

  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv, 0)
  out.set(ct, iv.length)

  const name = `${FOLDER}/${hex(16)}.bin`
  const r = await fetch(`${API}/resources/upload?path=${encodeURIComponent(name)}&overwrite=true`, { headers: auth(token) })
  if (!r.ok) throw new Error('upload-url:' + r.status)
  const { href } = await r.json()
  const put = await fetch(href, { method: 'PUT', body: out })
  if (!put.ok) throw new Error('upload:' + put.status)

  return { path: name, k: b64u(keyBytes) }
}

export async function mediaUrl(at, token) {
  if (cache.has(at.path)) return cache.get(at.path)
  const job = (async () => {
    const r = await fetch(`${API}/resources/download?path=${encodeURIComponent(at.path)}`, { headers: auth(token) })
    if (!r.ok) throw new Error('dl-url:' + r.status)
    const { href } = await r.json()
    const file = await fetch(href)
    const buf = new Uint8Array(await file.arrayBuffer())
    const iv = buf.subarray(0, 12)
    const ct = buf.subarray(12)
    const key = await crypto.subtle.importKey('raw', b64uDec(at.k), 'AES-GCM', false, ['decrypt'])
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
    return URL.createObjectURL(new Blob([pt], { type: at.mime || 'application/octet-stream' }))
  })()
  cache.set(at.path, job)
  job.catch(() => cache.delete(at.path))
  return job
}

export async function compressImage(file, max = 1600, quality = 0.82) {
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

export function humanSize(n) {
  if (!n) return ''
  if (n < 1024) return n + ' Б'
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' КБ'
  return (n / 1024 / 1024).toFixed(1) + ' МБ'
}