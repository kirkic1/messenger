import { SimplePool } from 'nostr-tools'

const RELAYS = [
  'wss://nos.lol', 'wss://relay.snort.social', 'wss://nostr.mom', 'wss://relay.primal.net',
  'wss://offchain.pub', 'wss://relay.nostrcheck.me', 'wss://nostr.bitcoiner.social',
  'wss://nostr.oxtr.dev', 'wss://relay.damus.io', 'wss://relay.nostr.band'
]

const pub = process.argv[2]
const pool = new SimplePool()
const found = []
const sub = pool.subscribeMany(RELAYS, { kinds: [1], authors: [pub], limit: 50 }, {
  onevent: (ev) => {
    const t = (ev.tags.find((x) => x[0] === 't') || [])[1]
    if (t && t.startsWith('msuser:')) found.push({ t, content: ev.content, at: ev.created_at })
  }
})
setTimeout(() => {
  try { sub.close() } catch {}
  console.log('directory events for', pub.slice(0, 10) + ':', JSON.stringify(found, null, 1))
  process.exit(0)
}, 7000)
