import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'

const W = 'https://ms-storage.pages.dev'
const sk = generateSecretKey()
const pub = getPublicKey(sk)
const hexToBytes = (h) => Uint8Array.from(h.match(/.{2}/g).map((b) => parseInt(b, 16)))
const auth = (url, method) => {
  const ev = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', url], ['method', method]], content: '' }, sk)
  return 'Nostr ' + btoa(JSON.stringify(ev))
}

const unauthorized = await fetch(W + '/file?path=app:/ms/x.bin')
console.log('unsigned:', unauthorized.status)

const name = Array.from(crypto.getRandomValues(new Uint8Array(16))).map((x) => x.toString(16).padStart(2, '0')).join('') + '.bin'
const payload = Buffer.from('hello-worker-' + Date.now())
const up = await fetch(W + '/upload?name=' + name, {
  method: 'POST',
  headers: { Authorization: auth(W + '/upload', 'POST') },
  body: payload
})
console.log('upload:', up.status, (await up.text()).slice(0, 120))
if (up.status !== 200) process.exit(1)

const { path } = await (async () => ({ path: 'app:/ms/' + name }))()
const down = await fetch(W + '/file?path=' + encodeURIComponent(path), {
  headers: { Authorization: auth(W + '/file', 'GET') }
})
const buf = Buffer.from(await down.arrayBuffer())
console.log('download:', down.status, buf.toString())
process.exit(down.status === 200 && buf.equals(payload) ? 0 : 1)
