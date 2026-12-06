import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools'

const W = 'https://ms-proxy.kirkic1.workers.dev'
const A = generateSecretKey(), B = generateSecretKey(), C = generateSecretKey(), D = generateSecretKey()
const ap = getPublicKey(A), bp = getPublicKey(B), cp = getPublicKey(C), dp = getPublicKey(D)
const hdr = (sk, url, method = 'POST') => {
  const ev = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', url], ['method', method]], content: '' }, sk)
  return 'Nostr ' + btoa(JSON.stringify(ev))
}
async function api(sk, path, body) {
  const url = W + path
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: hdr(sk, url) }, body: JSON.stringify(body || {}) })
  let d = null
  try { d = await r.json() } catch {}
  return { status: r.status, d }
}
const log = (x) => console.log(JSON.stringify(x))
async function create(sk, name, extra) {
  const r = await api(sk, '/watch/create', { title: name, name, access: 'private', voice: true, chat: true, mode: 'host', max: 8, ...extra })
  return r.d
}

// invite-limited room
let d = await create(A, 'Invite limit', { access: 'invite', inviteUses: 1 })
const inv = d.invite, id1 = d.room.id
let r = await api(B, '/watch/join', { room: id1, invite: inv, name: 'B' })
log({ inviteJoin1: r.status, members: r.d?.members?.length })
r = await api(C, '/watch/join', { room: id1, invite: inv, name: 'C' })
log({ inviteJoin2: r.status, err: r.d?.error })
r = await api(C, '/watch/join', { room: id1, name: 'C' })
log({ inviteMissing: r.status, err: r.d?.error })

// private + password
d = await create(A, 'Password room', { access: 'private', password: 'swordfish' })
const id2 = d.room.id
r = await api(D, '/watch/join', { room: id2, name: 'D', password: 'nope' })
log({ badPass: r.status, err: r.d?.error, needPass: r.d?.needPass })
r = await api(D, '/watch/join', { room: id2, name: 'D', password: 'swordfish' })
log({ goodPass: r.status, members: r.d?.members?.length })

// approval gate
d = await create(A, 'Approval room', { access: 'invite', approve: true })
const id3 = d.room.id, inv3 = d.invite
r = await api(D, '/watch/join', { room: id3, invite: inv3, name: 'D' })
log({ pendingJoin: r.status, pending: r.d?.pending })
r = await api(A, '/watch/action', { room: id3, type: 'approve', pub: dp })
log({ approve: r.status, members: r.d?.members?.length, pending: r.d?.pending?.length })
r = await api(D, '/watch/join', { room: id3, invite: inv3, name: 'D' })
log({ afterApprove: r.status, role: r.d?.you?.role })

// chatban + moderator
d = await create(A, 'Mod room', { access: 'invite' })
const id4 = d.room.id, inv4 = d.invite
await api(B, '/watch/join', { room: id4, invite: inv4, name: 'B' })
r = await api(A, '/watch/action', { room: id4, type: 'chatban', pub: bp, on: true })
log({ chatban: r.status, err: r.d?.error })
r = await api(B, '/watch/send', { room: id4, x: 'should fail', id: 'ban-1' })
log({ bannedChat: r.status, err: r.d?.error })
await api(A, '/watch/action', { room: id4, type: 'chatban', pub: bp, on: false })
r = await api(B, '/watch/send', { room: id4, x: 'works', id: 'ban-2' })
log({ unbannedChat: r.status })
r = await api(A, '/watch/action', { room: id4, type: 'role', pub: bp, role: 'mod' })
log({ makeMod: r.status })
r = await api(B, '/watch/action', { room: id4, type: 'settings', patch: { title: 'Mod renamed' } })
log({ modSettings: r.status, title: r.d?.room?.title, err: r.d?.error })

// public listing
d = await create(A, 'Public listed', { access: 'public', listed: true })
r = await api(B, '/watch/list', {})
log({ publicListed: r.status, has: r.d?.public?.some((x) => x.id === d.room.id) })
r = await api(B, '/watch/join', { room: d.room.id, name: 'B' })
log({ publicJoin: r.status, members: r.d?.members?.length })

// leave + rejoin
r = await api(B, '/watch/action', { room: id4, type: 'leave' })
log({ leave: r.status })
r = await api(B, '/watch/join', { room: id4, invite: inv4, name: 'B' })
log({ rejoin: r.status, members: r.d?.members?.length })
