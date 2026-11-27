import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'

const W = 'https://ms-storage.pages.dev'
const sk = generateSecretKey()
const pub = getPublicKey(sk)

const auth = (url, method) => {
  const ev = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', url], ['method', method]], content: '' }, sk)
  return 'Nostr ' + btoa(JSON.stringify(ev))
}

const unsigned = await fetch(W + '/push/send', { method: 'POST', body: '{}' })
console.log('unsigned:', unsigned.status)

const sub = {
  endpoint: 'https://example.com/push/fake',
  expirationTime: null,
  keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' }
}
const r1 = await fetch(W + '/push/subscribe', { method: 'POST', headers: { Authorization: auth(W + '/push/subscribe', 'POST'), 'Content-Type': 'application/json' }, body: JSON.stringify(sub) })
console.log('subscribe:', r1.status, (await r1.text()).slice(0, 120))

const r2 = await fetch(W + '/push/send', { method: 'POST', headers: { Authorization: auth(W + '/push/send', 'POST'), 'Content-Type': 'application/json' }, body: JSON.stringify({ to: [pub], title: 'Тест', body: 'Проверка пуша', chatId: 'x', tag: 'x' }) })
console.log('send:', r2.status, (await r2.text()).slice(0, 200))