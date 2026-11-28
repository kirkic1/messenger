import { SimplePool, nip04 } from 'nostr-tools'

const RELAYS = [
  'wss://nos.lol', 'wss://relay.snort.social', 'wss://nostr.mom', 'wss://relay.primal.net',
  'wss://offchain.pub', 'wss://relay.nostrcheck.me', 'wss://nostr.bitcoiner.social',
  'wss://nostr.oxtr.dev', 'wss://relay.damus.io', 'wss://relay.nostr.band'
]

const sk = process.argv[2]
const pool = new SimplePool()
const since = Math.floor(Date.now() / 1000) - 3
const counts = {}

const mode = process.argv[5] || 'authors'
const filter = mode === 'p' ? { kinds: [4], '#p': [process.argv[3]], since } : { kinds: [4], authors: [process.argv[3]], since }
const sub = pool.subscribeMany(RELAYS, filter, {
  onevent: async (ev) => {
    try {
      const p = JSON.parse(await nip04.decrypt(sk, process.argv[4] || ev.pubkey, ev.content))
      const kind = p.call ? 'call:' + p.call.t : p.ty ? 'typing' : p.rd ? 'read' : p.pr ? 'presence' : (p.x ? 'text' : p.a ? 'media' : 'other')
      counts[kind] = (counts[kind] || 0) + 1
      console.log(new Date().toISOString().slice(11, 19), 'from', ev.pubkey.slice(0, 8), '->', kind, '| tags:', ev.tags.map((t) => t[0]).join(','))
    } catch (e) { console.log('decrypt fail', e.message) }
  }
})

setTimeout(() => {
  console.log('TOTALS', JSON.stringify(counts))
  try { sub.close() } catch {}
  process.exit(0)
}, 30000)
