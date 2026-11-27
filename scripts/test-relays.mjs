import { SimplePool, finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'

const RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://offchain.pub',
  'wss://relay.damus.io',
  'wss://nostr.mom',
  'wss://relay.nostrcheck.me',
  'wss://nostr.oxtr.dev',
  'wss://relay.8333.space',
  'wss://nostr21.com',
  'wss://relay.nostrview.com',
  'wss://nostr.bitcoiner.social',
  'wss://relay.nostr.place',
  'wss://nostr.einundzwanzig.space'
]

const pool = new SimplePool()
const sk = generateSecretKey()
const pub = getPublicKey(sk)
const gid = 'mstest' + Math.random().toString(16).slice(2, 8)

const ev = finalizeEvent({
  kind: 1,
  created_at: Math.floor(Date.now() / 1000),
  tags: [['t', gid]],
  content: 'secret-test-' + gid
}, sk)

console.log('group:', gid, 'pub:', pub.slice(0, 12))

const results = await Promise.allSettled(RELAYS.map((r) => pool.publish([r], ev)[0]))
const good = []
RELAYS.forEach((r, i) => {
  const x = results[i]
  const ok = x.status === 'fulfilled'
  if (ok) good.push(r)
  console.log(ok ? 'OK  ' : 'FAIL', r, ok ? String(x.value).slice(0, 50) : (x.reason?.message || 'error'))
})

await new Promise((r) => setTimeout(r, 2500))

const found = []
const sub = pool.subscribeMany(good, { kinds: [1], '#t': [gid] }, {
  onevent: (e) => { found.push(e.id) }
})
await new Promise((r) => setTimeout(r, 6000))
sub.close()
pool.close(RELAYS)
console.log('publish ok on', good.length, 'of', RELAYS.length)
console.log('received events:', found.length, found.includes(ev.id) ? '(own event found)' : '')
process.exit(found.length > 0 ? 0 : 1)