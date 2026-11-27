import { SimplePool, finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { decrypt as nip04Decrypt, encrypt as nip04Encrypt } from 'nostr-tools/nip04'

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
const skA = generateSecretKey()
const skB = generateSecretKey()
const pubA = getPublicKey(skA)
const pubB = getPublicKey(skB)

const payload = { n: 'Аня', x: 'личное сообщение', ts: Date.now(), i: 'dm1' }
const content = await nip04Encrypt(skA, pubB, JSON.stringify(payload))
const ev = finalizeEvent({ kind: 4, created_at: Math.floor(Date.now() / 1000), tags: [['p', pubB]], content }, skA)

const res = await Promise.allSettled(RELAYS.map((r) => pool.publish([r], ev)[0]))
console.log('published to', res.filter((x) => x.status === 'fulfilled').length, 'relays')

await new Promise((r) => setTimeout(r, 2000))

const got = []
const sub = pool.subscribeMany(RELAYS, { kinds: [4], '#p': [pubB], limit: 50 }, {
  onevent: async (e) => {
    if (e.id !== ev.id) return
    try { got.push(JSON.parse(await nip04Decrypt(skB, e.pubkey, e.content))) } catch (err) { console.log('decrypt fail:', err.message) }
  }
})
await new Promise((r) => setTimeout(r, 6000))
sub.close()
pool.close(RELAYS)
console.log('decrypted:', got.length ? JSON.stringify(got[0]) : 'NOTHING')
process.exit(got.length && got[0].x === payload.x ? 0 : 1)
