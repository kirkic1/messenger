import { SimplePool } from 'nostr-tools'

export const RELAYS = [
  'wss://nos.lol',
  'wss://relay.snort.social',
  'wss://nostr.mom',
  'wss://relay.primal.net',
  'wss://offchain.pub',
  'wss://relay.nostrcheck.me',
  'wss://nostr.bitcoiner.social',
  'wss://relay.nostrplebs.com',
  'wss://relay.nostr.net',
  'wss://nostr.land',
  'wss://purplepag.es',
  'wss://relay.noswhere.com'
]

export const pool = new SimplePool()

const cooldown = new Map()

export function activeRelays() {
  const now = Date.now()
  const alive = RELAYS.filter((r) => (cooldown.get(r) || 0) < now)
  return alive.length ? alive : RELAYS
}

function markFail(r) {
  cooldown.set(r, Date.now() + 5 * 60 * 1000)
}

function markOk(r) {
  if (cooldown.has(r)) cooldown.delete(r)
}

export async function publish(ev) {
  const list = activeRelays()
  const results = await Promise.allSettled(
    list.map((r) =>
      pool.publish([r], ev)[0].then(
        (x) => { markOk(r); return x },
        (e) => { markFail(r); throw e }
      )
    )
  )
  return results.filter((r) => r.status === 'fulfilled').length
}

export function subscribe(filters, handlers) {
  return pool.subscribeMany(activeRelays(), filters, handlers)
}