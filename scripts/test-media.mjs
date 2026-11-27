import { generateSecretKey } from 'nostr-tools'
import { uploadEncrypted, mediaUrl } from '../src/media.js'

const sk = Array.from(generateSecretKey()).map((x) => x.toString(16).padStart(2, '0')).join('')
const text = 'media-roundtrip-' + Date.now()
const blob = new Blob([new TextEncoder().encode(text)], { type: 'text/plain' })

const up = await uploadEncrypted(blob, sk)
console.log('uploaded:', up.path)

const url = await mediaUrl({ path: up.path, k: up.k, mime: 'text/plain' }, sk)
console.log('resolved:', url.slice(0, 30))

const res = await fetch(url)
const back = await res.text()
console.log('download ok:', back === text)
process.exit(back === text ? 0 : 1)