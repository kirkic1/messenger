import { SimplePool, finalizeEvent, generateSecretKey } from 'nostr-tools'

const RELAYS = [
  'wss://nos.lol', 'wss://relay.snort.social', 'wss://nostr.mom', 'wss://nostr.oxtr.dev',
  'wss://relay.primal.net', 'wss://offchain.pub', 'wss://relay.nostrcheck.me', 'wss://nostr.bitcoiner.social',
  'wss://relay.damus.io', 'wss://relay.nostr.band', 'wss://nostr-pub.wellorder.net', 'wss://relay.nostr.bg',
  'wss://nostr.wine', 'wss://relay.nostrview.com', 'wss://nostr21.com', 'wss://relay.nostr.place',
  'wss://relay.snort.social', 'wss://purplepag.es', 'wss://relay.mostr.pub', 'wss://nostr.land',
  'wss://relay.current.fyi', 'wss://relay.8333.space', 'wss://nostr-relay.app', 'wss://relay.nostr.com'
].filter((v, i, a) => a.indexOf(v) === i)

const pool = new SimplePool()
const sk = generateSecretKey()
const gid = 'r' + Math.random().toString(16).slice(2, 10)
const ev = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [['t', gid]], content: 'x' }, sk)

const res = await Promise.allSettled(RELAYS.map((r) => pool.publish([r], ev)[0]))
const good = []
res.forEach((x, i) => { if (x.status === 'fulfilled') good.push(RELAYS[i]) })

await new Promise((r) => setTimeout(r, 2500))
const seen = new Set()
const sub = pool.subscribeMany(good, { kinds: [1], '#t': [gid] }, { onevent: (e) => seen.add(e.id) })
await new Promise((r) => setTimeout(r, 5000))
sub.close()
pool.close(RELAYS)
console.log('READ OK:', seen.size > 0)
console.log(JSON.stringify(good))