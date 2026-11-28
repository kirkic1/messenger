import { SimplePool } from 'nostr-tools'

export const RELAYS = [
  'wss://nos.lol',
  'wss://relay.snort.social',
  'wss://nostr.mom',
  'wss://nostr.oxtr.dev',
  'wss://relay.primal.net',
  'wss://offchain.pub',
  'wss://relay.nostrcheck.me',
  'wss://nostr.bitcoiner.social',
  'wss://relay.damus.io',
  'wss://relay.nostr.band'
]

export const pool = new SimplePool()

export async function publish(ev) {
  const results = await Promise.allSettled(RELAYS.map((r) => pool.publish([r], ev)[0]))
  return results.filter((r) => r.status === 'fulfilled').length
}

export function subscribe(filters, handlers) {
  return pool.subscribeMany(RELAYS, filters, handlers)
}