import { finalizeEvent, generateSecretKey } from 'nostr-tools'
import { webcrypto as crypto } from 'node:crypto'

const WORKER = 'https://ms-storage.pages.dev'
const path = process.argv[2]
const k = process.argv[3]

const hexToBytes = (h) => Uint8Array.from(h.match(/.{2}/g).map((b) => parseInt(b, 16)))
const b64uDec = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')

const sk = generateSecretKey()
const target = WORKER + '/file'
const url = target + '?path=' + encodeURIComponent(path)
const ev = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', target], ['method', 'GET']], content: '' }, sk)
const auth = 'Nostr ' + Buffer.from(JSON.stringify(ev)).toString('base64')

const res = await fetch(url, { headers: { Authorization: auth } })
console.log('status:', res.status, 'type:', res.headers.get('content-type'))
if (!res.ok) { console.log('body:', (await res.text()).slice(0, 120)); process.exit(1) }
const buf = new Uint8Array(await res.arrayBuffer())
console.log('bytes:', buf.length)
const iv = buf.subarray(0, 12)
const ct = buf.subarray(12)
const key = await crypto.subtle.importKey('raw', b64uDec(k), 'AES-GCM', false, ['decrypt'])
const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
console.log('decrypted bytes:', pt.byteLength)
const head = Buffer.from(pt).subarray(0, 4)
console.log('magic:', [...head], 'looks-like-webm:', head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3)
