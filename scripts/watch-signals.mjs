import { SimplePool, getPublicKey, nip04 } from 'nostr-tools'

const hexToBytes = (h) => Uint8Array.from(h.match(/.{2}/g).map((b) => parseInt(b, 16)))

const RELAYS = [
  'wss://nos.lol', 'wss://relay.snort.social', 'wss://nostr.mom', 'wss://relay.primal.net',
  'wss://offchain.pub', 'wss://relay.nostrcheck.me', 'wss://nostr.bitcoiner.social',
  'wss://nostr.oxtr.dev', 'wss://relay.damus.io', 'wss://relay.nostr.band'
]

const pcSk = process.argv[2]
const pcPub = getPublicKey(hexToBytes(pcSk))
const phonePub = process.argv[3]
console.log('PC pub:', pcPub.slice(0, 12))

const pool = new SimplePool()
const seen = new Map()
const counts = { offer: 0, answer: 0, ice: 0, other: 0 }
const since = Math.floor(Date.now() / 1000) - 5

const sub = pool.subscribeMany(RELAYS, { kinds: [4], '#p': [pcPub], since }, {
  onevent: async (ev) => {
    if (seen.has(ev.id)) return
    seen.set(ev.id, 1)
    try {
      const p = JSON.parse(await nip04.decrypt(pcSk, ev.pubkey, ev.content))
      if (!p.call) return
      const t = p.call.t
      if (counts[t] === undefined) counts.other++
      else counts[t]++
      const extra = t === 'ice' ? ' ' + (p.call.c && p.call.c.candidate ? p.call.c.candidate.slice(0, 60) : '') : ''
      console.log(new Date().toISOString().slice(11, 19), 'from', ev.pubkey.slice(0, 8), '->', t, extra)
    } catch (e) {
      console.log('decrypt fail', e.message)
    }
  }
})

setTimeout(() => {
  console.log('TOTALS', JSON.stringify(counts))
  try { sub.close() } catch {}
  process.exit(0)
}, 40000)
