import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools'

const W = 'https://ms-proxy.kirkic1.workers.dev'
const hex = (u) => [...u].map((x) => x.toString(16).padStart(2, '0')).join('')
const A = generateSecretKey()
const B = generateSecretKey()
const ap = getPublicKey(A), bp = getPublicKey(B)
const hdr = (sk, url, method = 'POST') => {
  const ev = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', url], ['method', method]], content: '' }, sk)
  return 'Nostr ' + btoa(JSON.stringify(ev))
}
async function api(sk, path, body) {
  const url = W + path
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: hdr(sk, url) }, body: JSON.stringify(body || {}) })
  const text = await r.text()
  let d = null
  try { d = JSON.parse(text) } catch { d = text }
  return { status: r.status, d }
}
const log = (x) => console.log(JSON.stringify(x))
let r = await api(A, '/watch/list', {})
log({ list: r.status, mine: r.d?.mine?.length, public: r.d?.public?.length })
r = await api(A, '/watch/create', { title: 'Test room', name: 'Alice', access: 'private', voice: true, chat: true, mode: 'host', max: 8 })
log({ create: r.status, id: r.d?.room?.id, invite: r.d?.invite, seq: r.d?.seq })
const id = r.d?.room?.id, invite = r.d?.invite
if (!id) process.exit(1)
r = await api(B, '/watch/join', { room: id, name: 'Bob' })
log({ joinNoInvite: r.status, err: r.d?.error })
r = await api(B, '/watch/join', { room: id, name: 'Bob', invite })
log({ join: r.status, members: r.d?.members?.length, role: r.d?.you?.role, seq: r.d?.seq })
// Member can add to the queue and vote before being granted playback control.
r = await api(B, '/watch/action', { room: id, type: 'queueAdd', item: { id: 'bq1', src: 'youtube', url: 'https://youtu.be/x', title: 'Bob pick', by: bp, byName: 'Bob' } })
log({ bQueueAdd: r.status, queue: r.d?.state?.queue?.length, err: r.d?.error })
r = await api(B, '/watch/action', { room: id, type: 'vote', id: 'bq1', on: true })
log({ bVote: r.status, votes: r.d?.state?.queue?.[0]?.votes?.length, err: r.d?.error })
r = await api(A, '/watch/action', { room: id, type: 'vote', id: 'bq1', on: true })
log({ aVote: r.status, votes: r.d?.state?.queue?.[0]?.votes?.length })
r = await api(B, '/watch/action', { room: id, type: 'queueRemove', id: 'bq1' })
log({ bQueueRemoveOwn: r.status, queue: r.d?.state?.queue?.length, err: r.d?.error })
r = await api(B, '/watch/action', { room: id, type: 'pollNew', q: 'Bob poll?', opts: ['A', 'B'] })
log({ bPollNew: r.status, err: r.d?.error })
const bpid = r.d?.state?.polls?.[0]?.id
r = await api(B, '/watch/action', { room: id, type: 'pollVote', id: bpid, opt: 0 })
log({ bPollVote: r.status, err: r.d?.error })
let since = 0, chatSince = 0
r = await api(A, '/watch/poll', { room: id, since, chatSince, lite: true })
since = r.d?.seq || 0
log({ pollA: r.status, seq: since, room: r.d?.room?.title })
r = await api(B, '/watch/action', { room: id, type: 'play' })
log({ bPlay: r.status, err: r.d?.error })
r = await api(A, '/watch/action', { room: id, type: 'load', item: { id: 'bbb', src: 'direct', url: 'https://example.com/a.mp4', title: 'Big Buck Bunny' } })
log({ load: r.status, item: r.d?.state?.item?.title })
r = await api(A, '/watch/action', { room: id, type: 'play' })
log({ play: r.status, playing: r.d?.state?.playing })
r = await api(B, '/watch/poll', { room: id, since, chatSince, lite: true })
since = r.d?.seq
log({ pollB: r.status, item: r.d?.state?.item?.title, playing: r.d?.state?.playing, evs: r.d?.events?.length })
r = await api(B, '/watch/action', { room: id, type: 'reaction', e: '🔥' })
log({ react: r.status })
r = await api(B, '/watch/send', { room: id, x: 'Привет из комнаты', id: 'b-msg-1' })
log({ chat: r.status, id: r.d?.id })
r = await api(A, '/watch/poll', { room: id, since, chatSince, lite: true })
log({ pollA2: r.status, evs: r.d?.events?.map((e) => e.t), chat: r.d?.chat?.map((c) => c.x) })
chatSince = r.d?.chat?.length ? r.d.chat[r.d.chat.length - 1].at : 0
since = r.d?.seq
r = await api(A, '/watch/action', { room: id, type: 'grant', pub: bp, minutes: 5 })
log({ grant: r.status, err: r.d?.error })
r = await api(B, '/watch/action', { room: id, type: 'pause' })
log({ bPause: r.status, playing: r.d?.state?.playing })
r = await api(A, '/watch/action', { room: id, type: 'pollNew', q: 'Что дальше?', opts: ['Фильм', 'Сериал'] })
log({ pollNew: r.status, polls: r.d?.state?.polls?.length })
const pid = r.d?.state?.polls?.[0]?.id
r = await api(B, '/watch/action', { room: id, type: 'pollVote', id: pid, opt: 1 })
log({ pollVote: r.status, votes: r.d?.state?.polls?.[0]?.votes?.[bp] })
r = await api(B, '/watch/action', { room: id, type: 'rtc', to: ap, sig: { sdp: { type: 'offer', sdp: 'v=0' } } })
log({ rtc: r.status })
r = await api(A, '/watch/poll', { room: id, since, chatSince, lite: true })
log({ rtcEv: r.d?.events?.filter((e) => e.t === 'rtc').length })
r = await api(A, '/watch/chatop', { room: id, id: 'b-msg-1', op: 'react', e: '❤️' })
log({ chatReact: r.status })
r = await api(B, '/watch/action', { room: id, type: 'leave' })
log({ leave: r.status })
