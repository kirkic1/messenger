import { SimplePool, finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'

const RELAYS = [
  'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.snort.social', 'wss://offchain.pub',
  'wss://nostr.mom', 'wss://relay.nostrcheck.me', 'wss://nostr.oxtr.dev', 'wss://nostr.bitcoiner.social'
]
const pool = new SimplePool()
const sk = generateSecretKey()
const pub = getPublicKey(sk)
const uname = 'test_' + Math.random().toString(16).slice(2, 8)

const ev = finalizeEvent({
  kind: 1,
  created_at: Math.floor(Date.now() / 1000),
  tags: [['t', 'msuser:' + uname]],
  content: JSON.stringify({ u: uname, n: 'Тестовый' })
}, sk)

const res = await Promise.allSettled(RELAYS.map((r) => pool.publish([r], ev)[0]))
console.log('published to', res.filter((x) => x.status === 'fulfilled').length, 'relays, user:', uname)

await new Promise((r) => setTimeout(r, 2500))
const found = []
const sub = pool.subscribeMany(RELAYS, { kinds: [1], '#t': ['msuser:' + uname], limit: 20 }, {
  onevent: (e) => {
    try { const c = JSON.parse(e.content); if (c.u === uname) found.push({ pub: e.pubkey, ...c }) } catch {}
  }
})
await new Promise((r) => setTimeout(r, 5000))
sub.close(); pool.close(RELAYS)
console.log('found:', found.length, found[0] ? `${found[0].n} @${found[0].u}` : 'none')
process.exit(found.length && found[0].u === uname ? 0 : 1)