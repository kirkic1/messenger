import { SimplePool } from 'nostr-tools'

export const RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://offchain.pub',
  'wss://nostr.mom',
  'wss://relay.nostrcheck.me',
  'wss://nostr.oxtr.dev',
  'wss://nostr.bitcoiner.social'
]

export const pool = new SimplePool()

export async function publish(ev) {
  const results = await Promise.allSettled(RELAYS.map((r) => pool.publish([r], ev)[0]))
  return results.filter((r) => r.status === 'fulfilled').length
}

export function subscribe(filters, handlers) {
  return pool.subscribeMany(RELAYS, filters, handlers)
}