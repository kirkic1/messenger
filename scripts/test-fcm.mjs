import { readFileSync } from 'node:fs'

const sa = JSON.parse(readFileSync('C:/Users/kirki/Downloads/messenger-7037a-firebase-adminsdk-fbsvc-e9b34d0e21.json', 'utf8'))
const now = Math.floor(Date.now() / 1000)
const b64u = (u8) => Buffer.from(u8).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)))
const unsigned = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({
  iss: sa.client_email,
  scope: 'https://www.googleapis.com/auth/firebase.messaging',
  aud: 'https://oauth2.googleapis.com/token',
  iat: now,
  exp: now + 3600
})
const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
const der = Buffer.from(pem, 'base64')
const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)))
const jwt = unsigned + '.' + b64u(sig)
const res = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + encodeURIComponent(jwt)
})
const data = await res.json()
console.log('token status:', res.status, 'access_token:', !!data.access_token, data.error || '')