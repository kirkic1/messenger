import { SimplePool, finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'

const RELAYS = [
  'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.snort.social', 'wss://offchain.pub',
  'wss://nostr.mom', 'wss://relay.nostrcheck.me', 'wss://nostr.oxtr.dev', 'wss://nostr.bitcoiner.social',
  'wss://relay.damus.io', 'wss://relay.nostr.band', 'wss://nostr-pub.wellorder.net', 'wss://relay.nostr.bg',
  'wss://relay.snort.social', 'wss://nostr.wine', 'wss://relay.current.fyi', 'wss://nostr.land',
  'wss://relay.8333.space', 'wss://nostr21.com', 'wss://relay.nostrview.com', 'wss://relay.nostr.place',
  'wss://purplepag.es', 'wss://relay.siamdev.xyz', 'wss://nostr-relay.app', 'wss://relay.mostr.pub',
  'wss://nostr-pub.semisol.dev', 'wss://relay.nostr.com', 'wss://nostr.einundzwanzig.space'
].filter((v, i, a) => a.indexOf(v) === i)

const pool = new SimplePool()
const sk = generateSecretKey()
const pub = getPublicKey(sk)
const gid = 'rltest' + Math.random().toString(16).slice(2, 8)
const ev = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [['t', gid]], content: 'ping-' + gid }, sk)

const res = await Promise.allSettled(RELAYS.map((r) => pool.publish([r], ev)[0]))
const good = []
res.forEach((x, i) => {
  const ok = x.status === 'fulfilled'
  if (ok) good.push(RELAYS[i])
  console.log(ok ? 'PUB-OK ' : 'PUB-FAIL', RELAYS[i], ok ? '' : (x.reason?.message || ''))
})

await new Promise((r) => setTimeout(r, 2500))
const found = new Set()
const sub = pool.subscribeMany(good, { kinds: [1], '#t': [gid] }, { onevent: (e) => found.add(e.id) })
await new Promise((r) => setTimeout(r, 6000))
sub.close()
pool.close(RELAYS)
console.log('\nREAD-OK relays:', good.length, 'of', RELAYS.length, '| event found:', found.size > 0)
console.log('GOOD:', JSON.stringify(good))