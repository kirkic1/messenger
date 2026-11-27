import { SimplePool, finalizeEvent, generateSecretKey } from 'nostr-tools'
import { genGroupKey, importKey, seal, open } from '../src/crypto.js'

const RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://offchain.pub',
  'wss://nostr.mom',
  'wss://relay.nostrcheck.me',
  'wss://nostr.oxtr.dev',
  'wss://nostr.bitcoiner.social'
]

const pool = new SimplePool()
const gid = 'chattest' + Math.random().toString(16).slice(2, 10)
const gkey = genGroupKey()
const key = await importKey(gkey)
const skA = generateSecretKey()

const payload = { g: gid, n: 'Аня', x: 'привет из автотеста', ts: Date.now(), i: 'test1' }
const content = await seal(key, payload)
const ev = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [['t', gid]], content }, skA)

const res = await Promise.allSettled(RELAYS.map((r) => pool.publish([r], ev)[0]))
const okCount = res.filter((x) => x.status === 'fulfilled').length
console.log('published to', okCount, 'relays')

await new Promise((r) => setTimeout(r, 2000))

const got = []
const sub = pool.subscribeMany(RELAYS, { kinds: [1], '#t': [gid] }, {
  onevent: async (e) => {
    if (e.id !== ev.id) return
    try { got.push(await open(key, e.content)) } catch (err) { console.log('decrypt fail:', err.message) }
  }
})
await new Promise((r) => setTimeout(r, 6000))
sub.close()
pool.close(RELAYS)

console.log('decrypted:', got.length ? JSON.stringify(got[0]) : 'NOTHING')
process.exit(got.length && got[0].x === payload.x ? 0 : 1)