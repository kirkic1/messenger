const te = new TextEncoder()
const td = new TextDecoder()

export function b64u(buf) {
  let s = ''
  const a = new Uint8Array(buf)
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function b64uDec(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : ''
  const bin = atob(s + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function randomId(bytes = 8) {
  const b = crypto.getRandomValues(new Uint8Array(bytes))
  return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('')
}

export function genGroupKey() {
  return b64u(crypto.getRandomValues(new Uint8Array(32)))
}

export async function importKey(keyB64) {
  return crypto.subtle.importKey('raw', b64uDec(keyB64), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj)))
  return 'v1.' + b64u(iv) + '.' + b64u(ct)
}

export async function open(key, str) {
  const parts = String(str).split('.')
  if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('bad-format')
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64uDec(parts[1]) }, key, b64uDec(parts[2]))
  return JSON.parse(td.decode(pt))
}