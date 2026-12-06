// Watch Party backend: rooms, members, playback state, queue, chat and
// realtime events on top of the existing D1 queue. State is server-authoritative:
// clients send intent, the worker checks the role and writes the next room version.
// Auth is NIP-98, so every participant is a real messenger identity.

const CORS = { 'Access-Control-Allow-Origin': '*' }
const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS }
})
const str = (v, n) => String(v == null ? '' : v).slice(0, n)
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const hex64 = (s) => /^[0-9a-f]{64}$/.test(String(s || ''))
const now = () => Date.now()
const rid = () => {
  const a = new Uint8Array(10)
  crypto.getRandomValues(a)
  return [...a].map((x) => (x % 36).toString(36)).join('')
}
const token = () => {
  const a = new Uint8Array(16)
  crypto.getRandomValues(a)
  return [...a].map((x) => x.toString(16).padStart(2, '0')).join('')
}
const sha = async (s) => {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('')
}
const parse = (v, d = null) => { try { const x = JSON.parse(v); return x == null ? d : x } catch { return d } }

let schemaReady = false
async function schema(env) {
  if (schemaReady) return
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS wp_rooms (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT, des TEXT, cover TEXT,
      access TEXT, pass TEXT, invite TEXT, invMax INTEGER, invUse INTEGER, maxp INTEGER,
      mode TEXT, perms TEXT, voice INTEGER, chat INTEGER, listed INTEGER, closed INTEGER,
      state TEXT, seq INTEGER, created INTEGER, updated INTEGER)`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_wp_rooms_updated ON wp_rooms (updated)'),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS wp_members (
      room TEXT NOT NULL, pub TEXT NOT NULL, name TEXT, av TEXT, role TEXT,
      status TEXT, joined INTEGER, seen INTEGER, mic INTEGER, hand INTEGER,
      control INTEGER, ban INTEGER, chatban INTEGER, reactAt INTEGER,
      PRIMARY KEY (room, pub))`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_wp_members_room ON wp_members (room, joined)'),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS wp_events (
      room TEXT NOT NULL, seq INTEGER NOT NULL, type TEXT, pub TEXT, body TEXT,
      ts INTEGER, PRIMARY KEY (room, seq))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS wp_chat (
      room TEXT NOT NULL, id TEXT NOT NULL, pub TEXT, name TEXT, av TEXT, x TEXT,
      reply TEXT, react TEXT, ts INTEGER, edit INTEGER, del INTEGER,
      PRIMARY KEY (room, id))`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_wp_chat_room_ts ON wp_chat (room, ts)')
  ])
  // Safe upgrades for a table created by an earlier build.
  for (const q of [
    'ALTER TABLE wp_rooms ADD COLUMN invMax INTEGER',
    'ALTER TABLE wp_rooms ADD COLUMN invUse INTEGER'
  ]) {
    try { await env.DB.prepare(q).run() } catch {}
  }
  schemaReady = true
}

async function roomRow(env, id) {
  return env.DB.prepare('SELECT * FROM wp_rooms WHERE id = ?').bind(id).first()
}
async function memberRow(env, room, pub) {
  return env.DB.prepare('SELECT * FROM wp_members WHERE room = ? AND pub = ?').bind(room, pub).first()
}
function roleOf(room, m) {
  if (!m || m.status !== 'active') return 'guest'
  if (m.pub === room.owner) return 'owner'
  return m.role === 'mod' ? 'mod' : 'member'
}
function permsOf(room) {
  const p = parse(room.perms, {}) || {}
  return {
    add: p.add !== false,
    control: p.control === true,
    chat: p.chat !== false,
    approve: p.approve === true
  }
}
function canMod(room, m) {
  const r = roleOf(room, m)
  return r === 'owner' || r === 'mod'
}
function canControl(room, m, state) {
  if (!m || m.status !== 'active') return false
  if (m.pub === room.owner) return true
  if (m.role === 'mod') return true
  if (state.host && m.pub === state.host) return true
  if (m.control && num(m.control) > now()) return true
  return room.mode === 'free' && permsOf(room).control
}
async function trimEvents(env, room, seq) {
  const roomId = room && typeof room === 'object' ? room.id : room
  try {
    await env.DB.prepare('DELETE FROM wp_events WHERE room = ? AND (ts < ? OR seq < ?)')
      .bind(roomId, now() - 10 * 60000, Math.max(0, seq - 600)).run()
  } catch {}
}
async function bump(env, room, type, pub, body) {
  const seq = num(room.seq) + 1
  await env.DB.batch([
    env.DB.prepare('UPDATE wp_rooms SET seq = ?, updated = ? WHERE id = ?').bind(seq, now(), room.id),
    env.DB.prepare('INSERT OR REPLACE INTO wp_events (room, seq, type, pub, body, ts) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(room.id, seq, type, pub || '', JSON.stringify(body || {}), now())
  ])
  room.seq = seq
  if (seq % 25 === 0) await trimEvents(env, room, seq)
  return seq
}
async function eventsSince(env, room, since) {
  const rows = (await env.DB.prepare('SELECT seq, type, pub, body, ts FROM wp_events WHERE room = ? AND seq > ? AND ts > ? ORDER BY seq LIMIT 160')
    .bind(room, num(since), now() - 10 * 60000).all()).results || []
  return rows.map((r) => ({ s: num(r.seq), t: r.type, p: r.pub, b: parse(r.body, {}), at: num(r.ts) }))
}
async function chatSince(env, room, since) {
  const rows = (await env.DB.prepare('SELECT id, pub, name, av, x, reply, react, ts, edit, del FROM wp_chat WHERE room = ? AND ts > ? ORDER BY ts LIMIT 200')
    .bind(room, num(since)).all()).results || []
  return rows.map((r) => ({
    id: r.id, pub: r.pub, n: r.name, av: r.av, x: r.x, reply: r.reply || '',
    react: parse(r.react, {}) || {}, at: num(r.ts), edit: num(r.edit), del: num(r.del)
  }))
}
async function membersOf(env, room, includePending) {
  const roomId = room && typeof room === 'object' ? room.id : room
  const rows = (await env.DB.prepare('SELECT * FROM wp_members WHERE room = ? AND (status = ?' + (includePending ? ' OR status = ?' : '') + ') ORDER BY joined LIMIT 200')
    .bind(roomId, 'active', ...(includePending ? ['pending'] : [])).all()).results || []
  return rows.map((m) => ({
    pub: m.pub, name: m.name || '', av: m.av || null,
    role: m.pub === room.owner ? 'owner' : (m.role || 'member'),
    status: m.status, joined: num(m.joined), seen: num(m.seen),
    mic: !!m.mic, hand: !!m.hand, ban: m.status === 'banned', chatban: !!m.chatban,
    control: num(m.control), online: now() - num(m.seen) < 30000
  }))
}
function publicRoom(r, count) {
  const state = parse(r.state, {}) || {}
  return {
    id: r.id, title: r.title || 'Комната', des: r.des || '', cover: r.cover || '',
    access: r.access, mode: r.mode, voice: !!r.voice, chat: !!r.chat,
    max: num(r.maxp, 12), owner: r.owner, created: num(r.created), updated: num(r.updated),
    closed: !!r.closed, listed: !!r.listed, members: count,
    perms: permsOf(r), invMax: num(r.invMax), invUse: num(r.invUse),
    now: state.item && state.item.id ? { title: state.item.title || '', src: state.item.src || '' } : null
  }
}
async function snapshot(env, room, me, extra) {
  const state = parse(room.state, {}) || {}
  const isMod = canMod(room, me)
  const members = await membersOf(env, room, isMod)
  const pending = isMod ? members.filter((m) => m.status === 'pending') : []
  return {
    room: publicRoom(room, members.filter((m) => m.status === 'active').length),
    state: { ...state, serverNow: now() },
    members: members.filter((m) => m.status === 'active'),
    pending,
    you: me ? {
      pub: me.pub, role: roleOf(room, me), name: me.name, av: me.av,
      mic: !!me.mic, hand: !!me.hand, control: num(me.control), chatban: !!me.chatban
    } : null,
    invite: me && me.status === 'active' ? room.invite : '',
    hasPass: !!room.pass,
    seq: num(room.seq),
    events: extra && extra.events ? extra.events : [],
    chat: extra && extra.chat ? extra.chat : [],
    serverNow: now()
  }
}

async function create(env, pub, b) {
  const title = str(b.title, 60).trim()
  if (!title) return json({ error: 'Укажи название комнаты' }, 400)
  const id = rid()
  const access = ['private', 'public', 'invite'].includes(b.access) ? b.access : 'private'
  const pass = str(b.password, 40)
  const invite = token()
  const perms = {
    add: b.add !== false,
    control: b.control === true,
    chat: b.chat !== false,
    approve: b.approve === true
  }
  const t = now()
  const state = {
    item: null, pos: 0, playing: false, rate: 1, at: t,
    host: pub, queue: [], auto: b.auto !== false, shuffle: false, repeat: false,
    browser: { url: '', mode: 'follow' }, requests: [], polls: []
  }
  const invMax = clamp(num(b.inviteUses, 0), 0, 1000)
  await env.DB.prepare(`INSERT INTO wp_rooms
    (id, owner, title, des, cover, access, pass, invite, invMax, invUse, maxp, mode, perms, voice, chat, listed, closed, state, seq, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?)`)
    .bind(id, pub, title, str(b.des, 240), str(b.cover, 180), access,
      pass ? await sha(id + ':' + pass) : '', invite, invMax,
      clamp(num(b.max, 12), 2, 30), b.mode === 'free' ? 'free' : 'host',
      JSON.stringify(perms), b.voice === false ? 0 : 1, b.chat === false ? 0 : 1,
      b.listed ? 1 : 0, JSON.stringify(state), t, t).run()
  await env.DB.prepare('INSERT INTO wp_members (room, pub, name, av, role, status, joined, seen, mic, hand, control, ban, chatban, reactAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0)')
    .bind(id, pub, str(b.name, 40), str(b.av, 200) || null, 'owner', 'active', t, t).run()
  const room = await roomRow(env, id)
  return json(await snapshot(env, room, await memberRow(env, id, pub)))
}

async function join(env, pub, b) {
  const room = await roomRow(env, str(b.room, 40))
  if (!room || room.closed) return json({ error: 'Комната не найдена или закрыта' }, 404)
  let me = await memberRow(env, room.id, pub)
  if (me && me.status === 'banned') return json({ error: 'Вход в эту комнату запрещён' }, 403)
  if (me && me.status === 'pending') return json({ pending: true, error: 'Заявка ещё не одобрена' })
  if (!me) {
    const active = num((await env.DB.prepare("SELECT COUNT(*) AS c FROM wp_members WHERE room = ? AND status = 'active'").bind(room.id).first()).c)
    if (active >= num(room.maxp, 12)) return json({ error: 'В комнате уже максимум участников' }, 409)
    const invite = str(b.invite, 80)
    const pass = str(b.password, 40)
    const hasPass = !!room.pass
    const passOk = !hasPass || (await sha(room.id + ':' + pass)) === room.pass
    const inviteOk = !!room.invite && invite === room.invite
    const full = num(room.invMax) > 0 && num(room.invUse) >= num(room.invMax)
    if (hasPass && !passOk) return json({ error: 'Неверный пароль', needPass: true }, 403)
    if (room.access === 'invite') {
      if (!inviteOk) return json({ error: 'Нужна ссылка-приглашение', needInvite: true }, 403)
      if (full) return json({ error: 'Приглашение больше не действует', needInvite: true }, 403)
    } else if (room.access === 'private') {
      if (!inviteOk && !(hasPass && passOk)) return json({ error: 'Нужна ссылка-приглашение или пароль', needInvite: true, needPass: hasPass }, 403)
      if (inviteOk && full) return json({ error: 'Приглашение больше не действует', needInvite: true }, 403)
    }
    const pending = permsOf(room).approve && pub !== room.owner
    const t = now()
    await env.DB.prepare('INSERT INTO wp_members (room, pub, name, av, role, status, joined, seen, mic, hand, control, ban, chatban, reactAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0)')
      .bind(room.id, pub, str(b.name, 40), str(b.av, 200) || null, 'member', pending ? 'pending' : 'active', t, t).run()
    if (inviteOk && num(room.invUse) >= 0) {
      await env.DB.prepare('UPDATE wp_rooms SET invUse = invUse + 1 WHERE id = ?').bind(room.id).run()
    }
    if (pending) {
      await bump(env, room, 'system', pub, { text: (str(b.name, 40) || 'Участник') + ' просит доступ' })
      return json({ pending: true, room: publicRoom(room, active) })
    }
    me = await memberRow(env, room.id, pub)
    await bump(env, room, 'system', pub, { text: (me.name || 'Участник') + ' присоединился' })
  } else {
    await env.DB.prepare('UPDATE wp_members SET seen = ?, name = ?, av = ? WHERE room = ? AND pub = ?')
      .bind(now(), str(b.name, 40) || me.name, str(b.av, 200) || me.av, room.id, pub).run()
    me = await memberRow(env, room.id, pub)
  }
  const fresh = await roomRow(env, room.id)
  return json(await snapshot(env, fresh, me))
}

async function listRooms(env, pub) {
  const mineRows = (await env.DB.prepare(`SELECT r.*, (SELECT COUNT(*) FROM wp_members m WHERE m.room = r.id AND m.status = 'active') AS cnt
    FROM wp_rooms r JOIN wp_members m ON m.room = r.id
    WHERE m.pub = ? AND m.status = 'active' AND r.closed = 0
    ORDER BY r.updated DESC LIMIT 30`).bind(pub).all()).results || []
  const pubRows = (await env.DB.prepare(`SELECT r.*, (SELECT COUNT(*) FROM wp_members m WHERE m.room = r.id AND m.status = 'active') AS cnt
    FROM wp_rooms r WHERE r.closed = 0 AND r.access = 'public' AND r.listed = 1
    ORDER BY r.updated DESC LIMIT 40`).all()).results || []
  return json({
    mine: mineRows.map((r) => publicRoom(r, num(r.cnt))),
    public: pubRows.map((r) => publicRoom(r, num(r.cnt)))
  })
}

async function ensureHost(env, room) {
  const state = parse(room.state, {}) || {}
  let host = state.host
  let hm = host ? await memberRow(env, room.id, host) : null
  if (!hm || hm.status !== 'active' || now() - num(hm.seen) > 90000) {
    const owner = await memberRow(env, room.id, room.owner)
    if (owner && owner.status === 'active') host = room.owner
    else {
      const first = await env.DB.prepare("SELECT pub FROM wp_members WHERE room = ? AND status = 'active' ORDER BY joined LIMIT 1").bind(room.id).first()
      host = first ? first.pub : room.owner
    }
    if (host !== state.host) {
      state.host = host
      await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), now(), room.id).run()
      await bump(env, room, 'system', '', { text: 'Ведущий отключился — управление передано' })
    }
  }
  return state
}

async function poll(env, pub, b) {
  let room0 = await roomRow(env, str(b.room, 40))
  if (!room0 || room0.closed) return json({ error: 'Комната закрыта', closed: true }, 404)
  const me = await memberRow(env, room0.id, pub)
  if (!me || me.status !== 'active') return json({ error: 'Нет доступа', denied: true }, 403)
  const seqBefore = num(room0.seq)
  await ensureHost(env, room0)
  if (num(room0.seq) !== seqBefore) room0 = await roomRow(env, room0.id)
  await env.DB.prepare('UPDATE wp_members SET seen = ? WHERE room = ? AND pub = ?').bind(now(), room0.id, pub).run()
  const since = num(b.since)
  const chatSinceTs = num(b.chatSince)
  const deadline = now() + 6000
  let first = true
  for (;;) {
    const room = await roomRow(env, room0.id)
    if (!room || room.closed) return json({ error: 'Комната закрыта', closed: true }, 404)
    const evs = await eventsSince(env, room.id, since)
    const msgs = await chatSince(env, room.id, chatSinceTs)
    if (evs.length || msgs.length || num(room.seq) !== since || (first && b.force)) {
      const fresh = num(room.seq) === since ? room : await roomRow(env, room.id)
      const snap = await snapshot(env, fresh, me, { events: evs, chat: msgs })
      return json(snap)
    }
    if (b.lite) return json({ ok: true, seq: num(room.seq), serverNow: now() })
    if (now() >= deadline) return json({ ok: true, seq: num(room.seq), serverNow: now() })
    first = false
    await new Promise((r) => setTimeout(r, 1000))
  }
}

async function action(env, pub, b) {
  const room = await roomRow(env, str(b.room, 40))
  if (!room || room.closed) return json({ error: 'Комната закрыта', closed: true }, 404)
  const me = await memberRow(env, room.id, pub)
  if (!me || me.status !== 'active') return json({ error: 'Нет доступа', denied: true }, 403)
  const state = await ensureHost(env, room)
  const type = str(b.type, 24)
  const t = now()
  const canModify = canMod(room, me)
  const canPlay = canControl(room, me, state)

  // Ephemeral signals (voice WebRTC, reactions, raise hand) are cheap and
  // rate-limited separately from destructive room changes.
  if (type === 'reaction') {
    if (!room.chat) return json({ error: 'Чат отключён' }, 403)
    if (t - num(me.reactAt) < 350) return json({ error: 'Слишком часто' }, 429)
    const e = str(b.e, 8)
    if (!e) return json({ error: 'bad reaction' }, 400)
    await env.DB.prepare('UPDATE wp_members SET reactAt = ? WHERE room = ? AND pub = ?').bind(t, room.id, pub).run()
    await bump(env, room, 'reaction', pub, { e, name: me.name || '', at: t, pos: num(b.pos), cid: str(b.cid, 24) })
    return json({ ok: true, seq: room.seq })
  }
  if (type === 'rtc') {
    const to = str(b.to, 64)
    if (!hex64(to)) return json({ error: 'bad target' }, 400)
    const sig = b.sig && typeof b.sig === 'object' ? b.sig : null
    if (!sig) return json({ error: 'bad signal' }, 400)
    const target = await memberRow(env, room.id, to)
    if (!target || target.status !== 'active') return json({ error: 'Участник отключён' }, 404)
    const body = JSON.stringify(sig).slice(0, 16000)
    await bump(env, room, 'rtc', pub, { to, sig: JSON.parse(body) })
    return json({ ok: true, seq: room.seq })
  }
  if (type === 'hand') {
    await env.DB.prepare('UPDATE wp_members SET hand = ? WHERE room = ? AND pub = ?').bind(b.on ? 1 : 0, room.id, pub).run()
    await bump(env, room, 'hand', pub, { on: b.on ? 1 : 0, name: me.name || '' })
    return json({ ok: true, seq: room.seq })
  }
  if (type === 'mic') {
    await env.DB.prepare('UPDATE wp_members SET mic = ? WHERE room = ? AND pub = ?').bind(b.on ? 1 : 0, room.id, pub).run()
    await bump(env, room, 'mic', pub, { on: b.on ? 1 : 0, name: me.name || '' })
    return json({ ok: true, seq: room.seq })
  }
  if (type === 'typing') {
    if (t - num(me.reactAt) < 1200) return json({ ok: true })
    await env.DB.prepare('UPDATE wp_members SET reactAt = ? WHERE room = ? AND pub = ?').bind(t, room.id, pub).run()
    await bump(env, room, 'typing', pub, { name: me.name || '' })
    return json({ ok: true, seq: room.seq })
  }
  if (type === 'request') {
    const text = str(b.text, 120).trim() || 'Просит управление'
    if (t - num(me.reactAt) < 3000) return json({ error: 'Слишком часто' }, 429)
    await env.DB.prepare('UPDATE wp_members SET reactAt = ? WHERE room = ? AND pub = ?').bind(t, room.id, pub).run()
    await bump(env, room, 'request', pub, { text, name: me.name || '', pub })
    return json({ ok: true, seq: room.seq })
  }

  if (type === 'settings') {
    if (!canModify) return json({ error: 'Только владелец или модератор' }, 403)
    const patch = b.patch && typeof b.patch === 'object' ? b.patch : {}
    const fields = {}
    if (patch.title != null) fields.title = str(patch.title, 60).trim()
    if (patch.des != null) fields.des = str(patch.des, 240)
    if (patch.cover != null) fields.cover = str(patch.cover, 180)
    if (me.pub === room.owner) {
      if (patch.access != null && ['private', 'public', 'invite'].includes(patch.access)) fields.access = patch.access
      if (patch.max != null) fields.maxp = clamp(num(patch.max, 12), 2, 30)
      if (patch.mode != null) fields.mode = patch.mode === 'free' ? 'free' : 'host'
      if (patch.voice != null) fields.voice = patch.voice ? 1 : 0
      if (patch.chat != null) fields.chat = patch.chat ? 1 : 0
      if (patch.listed != null) fields.listed = patch.listed ? 1 : 0
      if (patch.password != null) fields.pass = str(patch.password, 40) ? await sha(room.id + ':' + str(patch.password, 40)) : ''
      if (patch.inviteUses != null) fields.invMax = clamp(num(patch.inviteUses, 0), 0, 1000)
      if (patch.newInvite) { fields.invite = token(); fields.invUse = 0; fields.invMax = clamp(num(patch.inviteUses, 0), 0, 1000) }
      if (patch.perms && typeof patch.perms === 'object') fields.perms = JSON.stringify({
        add: patch.perms.add !== false,
        control: patch.perms.control === true,
        chat: patch.perms.chat !== false,
        approve: patch.perms.approve === true
      })
    }
    const keys = Object.keys(fields)
    if (keys.length) {
      await env.DB.prepare('UPDATE wp_rooms SET ' + keys.map((k) => k + ' = ?').join(', ') + ', updated = ? WHERE id = ?')
        .bind(...keys.map((k) => fields[k]), t, room.id).run()
      await bump(env, room, 'system', pub, { text: 'Настройки комнаты изменены' })
    }
    const fresh = await roomRow(env, room.id)
    return json(await snapshot(env, fresh, me))
  }

  if (type === 'role' || type === 'kick' || type === 'ban' || type === 'approve' || type === 'deny' || type === 'host' || type === 'grant' || type === 'transfer' || type === 'chatban') {
    const hostPowers = (type === 'host' || type === 'grant') && state.host === pub
    if (!canModify && !hostPowers) return json({ error: 'Нужны права модератора' }, 403)
    const target = str(b.pub, 64)
    if (!hex64(target)) return json({ error: 'bad target' }, 400)
    const tm = await memberRow(env, room.id, target)
    if (!tm) return json({ error: 'Участник не найден' }, 404)
    if (type === 'role') {
      if (me.pub !== room.owner) return json({ error: 'Только владелец назначает модераторов' }, 403)
      if (target === room.owner) return json({ error: 'Нельзя изменить владельца' }, 400)
      const role = b.role === 'mod' ? 'mod' : 'member'
      await env.DB.prepare('UPDATE wp_members SET role = ? WHERE room = ? AND pub = ?').bind(role, room.id, target).run()
      await bump(env, room, 'system', pub, { text: (tm.name || 'Участник') + (role === 'mod' ? ' назначен модератором' : ' больше не модератор') })
    } else if (type === 'host') {
      if (me.pub !== room.owner && state.host !== me.pub) return json({ error: 'Только ведущий передаёт управление' }, 403)
      state.host = target
      await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
      await bump(env, room, 'system', pub, { text: 'Ведущий: ' + (tm.name || 'участник') })
    } else if (type === 'grant') {
      if (!canModify && state.host !== me.pub) return json({ error: 'Только ведущий выдаёт управление' }, 403)
      const min = clamp(num(b.minutes, 30), 1, 240)
      await env.DB.prepare('UPDATE wp_members SET control = ? WHERE room = ? AND pub = ?').bind(t + min * 60000, room.id, target).run()
      await bump(env, room, 'system', pub, { text: (tm.name || 'Участник') + ' может управлять ' + min + ' мин' })
    } else if (type === 'transfer') {
      if (me.pub !== room.owner) return json({ error: 'Только владелец передаёт комнату' }, 403)
      await env.DB.batch([
        env.DB.prepare("UPDATE wp_rooms SET owner = ? WHERE id = ?").bind(target, room.id),
        env.DB.prepare("UPDATE wp_members SET role = 'member' WHERE room = ? AND pub = ?").bind(room.id, room.owner),
        env.DB.prepare("UPDATE wp_members SET role = 'owner' WHERE room = ? AND pub = ?").bind(room.id, target)
      ])
      state.host = target
      await env.DB.prepare('UPDATE wp_rooms SET state = ? WHERE id = ?').bind(JSON.stringify(state), room.id).run()
      await bump(env, room, 'system', pub, { text: 'Новый владелец: ' + (tm.name || 'участник') })
    } else if (type === 'kick' || type === 'ban') {
      if (target === room.owner) return json({ error: 'Нельзя удалить владельца' }, 400)
      if (canMod(room, tm) && me.pub !== room.owner) return json({ error: 'Нельзя удалить модератора' }, 403)
      await env.DB.prepare('DELETE FROM wp_members WHERE room = ? AND pub = ?').bind(room.id, target).run()
      if (type === 'ban') {
        await env.DB.prepare('INSERT OR REPLACE INTO wp_members (room, pub, name, av, role, status, joined, seen, mic, hand, control, ban, chatban, reactAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 1, 0, 0)')
          .bind(room.id, target, tm.name || '', tm.av || null, 'member', 'banned', t, t).run()
      }
      await bump(env, room, 'system', pub, { text: (tm.name || 'Участник') + (type === 'ban' ? ' заблокирован' : ' удалён') })
    } else if (type === 'approve' || type === 'deny') {
      if (type === 'approve') {
        await env.DB.prepare("UPDATE wp_members SET status = 'active', joined = ? WHERE room = ? AND pub = ?").bind(t, room.id, target).run()
        await bump(env, room, 'system', pub, { text: (tm.name || 'Участник') + ' допущен' })
      } else {
        await env.DB.prepare('DELETE FROM wp_members WHERE room = ? AND pub = ?').bind(room.id, target).run()
        await bump(env, room, 'system', pub, { text: 'Заявка отклонена' })
      }
    } else if (type === 'chatban') {
      await env.DB.prepare('UPDATE wp_members SET chatban = ? WHERE room = ? AND pub = ?').bind(b.on ? 1 : 0, room.id, target).run()
      await bump(env, room, 'system', pub, { text: (tm.name || 'Участник') + (b.on ? ': чат ограничен' : ': чат разрешён') })
    }
    const fresh = await roomRow(env, room.id)
    return json(await snapshot(env, fresh, me))
  }

  if (type === 'close') {
    if (me.pub !== room.owner) return json({ error: 'Только владелец закрывает комнату' }, 403)
    await env.DB.prepare('UPDATE wp_rooms SET closed = 1, updated = ? WHERE id = ?').bind(t, room.id).run()
    return json({ ok: true, closed: true })
  }
  if (type === 'leave') {
    await env.DB.prepare('DELETE FROM wp_members WHERE room = ? AND pub = ?').bind(room.id, pub).run()
    const left = await membersOf(env, room, false)
    if (state.host === pub && left.length) {
      state.host = left.some((m) => m.pub === room.owner) ? room.owner : left[0].pub
      await env.DB.prepare('UPDATE wp_rooms SET state = ? WHERE id = ?').bind(JSON.stringify(state), room.id).run()
    }
    await bump(env, room, 'system', pub, { text: (me.name || 'Участник') + ' покинул комнату' })
    return json({ ok: true })
  }

  // Members may add to the queue, remove their own items and vote even when
  // playback itself is host-only. These do not change what is playing.
  if (type === 'queueAdd') {
    if (!canPlay && !permsOf(room).add) return json({ error: 'Добавлять видео может ведущий' }, 403)
    const item = b.item && typeof b.item === 'object' ? b.item : null
    if (!item || !item.id) return json({ error: 'bad item' }, 400)
    if ((state.queue || []).length > 60) return json({ error: 'Очередь переполнена' }, 409)
    state.queue = [...(state.queue || []), {
      id: str(item.id, 48), src: str(item.src, 20), url: str(item.url, 900), title: str(item.title, 160),
      by: str(item.by, 64), byName: str(item.byName, 40), thumb: str(item.thumb, 900),
      media: item.media && typeof item.media === 'object' ? item.media : undefined,
      votes: []
    }]
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'queueAdd', pub, { title: item.title || 'Видео', name: me.name || '' })
    const fresh = await roomRow(env, room.id)
    return json(await snapshot(env, fresh, me))
  }
  if (type === 'queueRemove') {
    const id = str(b.id, 48)
    const item = (state.queue || []).find((x) => x.id === id)
    if (!canPlay && !(item && item.by === pub && permsOf(room).add)) return json({ error: 'Нет прав' }, 403)
    state.queue = (state.queue || []).filter((x) => x.id !== id)
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    const fresh = await roomRow(env, room.id)
    return json(await snapshot(env, fresh, me))
  }
  if (type === 'vote') {
    const id = str(b.id, 48)
    state.queue = (state.queue || []).map((x) => {
      if (x.id !== id) return x
      const votes = Array.isArray(x.votes) ? x.votes.filter((p) => p !== pub) : []
      if (b.on !== false) votes.push(pub)
      return { ...x, votes }
    })
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'queue', pub, {})
    const fresh = await roomRow(env, room.id)
    return json(await snapshot(env, fresh, me))
  }
  if (type === 'pollNew') {
    const q = str(b.q, 140).trim()
    const opts = (Array.isArray(b.opts) ? b.opts : []).map((x) => str(x, 60).trim()).filter(Boolean).slice(0, 6)
    if (!q || opts.length < 2) return json({ error: 'Нужен вопрос и минимум два варианта' }, 400)
    const poll = { id: rid(), q, opts, votes: {}, by: pub, byName: me.name || '', at: t, closed: false }
    state.polls = [poll, ...(state.polls || [])].slice(0, 10)
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'poll', pub, { id: poll.id })
    const fresh = await roomRow(env, room.id)
    return json(await snapshot(env, fresh, me))
  }
  if (type === 'pollVote') {
    const id = str(b.id, 48)
    const opt = num(b.opt, -1)
    state.polls = (state.polls || []).map((p) => {
      if (p.id !== id || p.closed || !p.opts[opt]) return p
      return { ...p, votes: { ...(p.votes || {}), [pub]: opt } }
    })
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'poll', pub, { id })
    const fresh = await roomRow(env, room.id)
    return json(await snapshot(env, fresh, me))
  }

  // Playback and queue require the host (or free mode permission).
  const playTypes = ['load', 'play', 'pause', 'seek', 'rate', 'next', 'prev', 'queueMove', 'queueClear', 'auto', 'shuffle', 'repeat', 'browser', 'pollClose', 'revokeControl']
  if (!playTypes.includes(type)) return json({ error: 'Неизвестное действие' }, 400)
  if (!canPlay) return json({ error: state.host && state.host !== pub ? 'Управляет ведущий' : 'Нет прав на управление' }, 403)

  if (type === 'load') {
    const item = b.item && typeof b.item === 'object' ? b.item : null
    if (!item || !item.id) return json({ error: 'bad item' }, 400)
    state.item = {
      id: str(item.id, 48), src: str(item.src, 20), url: str(item.url, 900),
      title: str(item.title, 160), by: str(item.by, 64), byName: str(item.byName, 40),
      media: item.media && typeof item.media === 'object' ? item.media : undefined,
      thumb: str(item.thumb, 900)
    }
    state.pos = 0; state.playing = false; state.at = t; state.rate = 1
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'load', pub, { title: state.item.title, src: state.item.src })
  } else if (type === 'play' || type === 'pause') {
    if (type === 'pause') {
      if (state.playing) state.pos = num(state.pos) + (t - num(state.at)) / 1000 * num(state.rate, 1)
      state.playing = false
      state.at = t
    } else if (!state.playing) {
      state.playing = true
      state.at = t
    }
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, type, pub, { pos: state.pos })
  } else if (type === 'seek') {
    state.pos = clamp(num(b.pos), 0, 24 * 3600)
    state.at = t
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'seek', pub, { pos: state.pos })
  } else if (type === 'rate') {
    const nextRate = [0.5, 0.75, 1, 1.25, 1.5, 2].includes(num(b.rate)) ? num(b.rate) : 1
    state.pos = num(state.pos) + (t - num(state.at)) / 1000 * num(state.rate, 1)
    state.rate = nextRate
    state.at = t
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'rate', pub, { rate: state.rate })
  } else if (type === 'queueMove') {
    const id = str(b.id, 48)
    const dir = b.dir === -1 ? -1 : 1
    const q = [...(state.queue || [])]
    const i = q.findIndex((x) => x.id === id)
    if (i >= 0 && i + dir >= 0 && i + dir < q.length) {
      const [x] = q.splice(i, 1); q.splice(i + dir, 0, x)
      state.queue = q
      await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    }
  } else if (type === 'queueClear') {
    state.queue = []
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
  } else if (type === 'next' || type === 'prev') {
    const q = state.queue || []
    if (!q.length) return json({ error: 'Очередь пуста' }, 400)
    const idx = state.item ? q.findIndex((x) => x.id === state.item.id) : -1
    let n = type === 'next' ? idx + 1 : idx - 1
    if (n < 0) n = q.length - 1
    if (n >= q.length) n = 0
    const item = q[n]
    state.item = { id: item.id, src: item.src, url: item.url, title: item.title, by: item.by, byName: item.byName, media: item.media, thumb: item.thumb }
    state.pos = 0; state.playing = false; state.at = t; state.rate = 1
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'load', pub, { title: item.title, src: item.src })
  } else if (type === 'auto' || type === 'shuffle' || type === 'repeat') {
    state[type] = !!b.on
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
  } else if (type === 'browser') {
    state.browser = { url: str(b.url, 1200), mode: b.mode === 'free' ? 'free' : 'follow' }
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'browser', pub, { url: state.browser.url })
  } else if (type === 'pollClose') {
    const id = str(b.id, 48)
    if (!canModify && state.host !== pub) return json({ error: 'Нет прав' }, 403)
    state.polls = (state.polls || []).map((p) => (p.id === id ? { ...p, closed: true } : p))
    await env.DB.prepare('UPDATE wp_rooms SET state = ?, updated = ? WHERE id = ?').bind(JSON.stringify(state), t, room.id).run()
    await bump(env, room, 'poll', pub, { id })
  } else if (type === 'revokeControl') {
    if (!canModify && state.host !== pub) return json({ error: 'Нет прав' }, 403)
    const target = str(b.pub, 64)
    if (!hex64(target)) return json({ error: 'bad target' }, 400)
    await env.DB.prepare('UPDATE wp_members SET control = 0 WHERE room = ? AND pub = ?').bind(room.id, target).run()
  }
  const fresh = await roomRow(env, room.id)
  return json(await snapshot(env, fresh, me))
}

async function chatSend(env, pub, b) {
  const room = await roomRow(env, str(b.room, 40))
  if (!room || room.closed) return json({ error: 'Комната закрыта', closed: true }, 404)
  if (!room.chat) return json({ error: 'Чат отключён' }, 403)
  const me = await memberRow(env, room.id, pub)
  if (!me || me.status !== 'active') return json({ error: 'Нет доступа', denied: true }, 403)
  if (me.chatban) return json({ error: 'Вам запрещено писать в этот чат' }, 403)
  const canModify = canMod(room, me)
  if (!canModify && !permsOf(room).chat) return json({ error: 'Писать в чат может только ведущий' }, 403)
  const x = str(b.x, 500).trim()
  if (!x) return json({ error: 'Пустое сообщение' }, 400)
  const t = now()
  const id = str(b.id, 40) || (pub.slice(0, 8) + '-' + t)
  const last = await env.DB.prepare('SELECT ts FROM wp_chat WHERE room = ? AND pub = ? ORDER BY ts DESC LIMIT 1').bind(room.id, pub).first()
  if (last && t - num(last.ts) < 250) return json({ error: 'Слишком часто' }, 429)
  await env.DB.prepare('INSERT OR IGNORE INTO wp_chat (room, id, pub, name, av, x, reply, react, ts, edit, del) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)')
    .bind(room.id, id, pub, str(me.name, 40), str(me.av, 200) || null, x, str(b.reply, 40), '{}', t).run()
  await bump(env, room, 'chat', pub, { id })
  return json({ ok: true, id, seq: room.seq })
}

async function chatOp(env, pub, b) {
  const room = await roomRow(env, str(b.room, 40))
  if (!room || room.closed) return json({ error: 'Комната закрыта' }, 404)
  const me = await memberRow(env, room.id, pub)
  if (!me || me.status !== 'active') return json({ error: 'Нет доступа' }, 403)
  const id = str(b.id, 40)
  const row = await env.DB.prepare('SELECT * FROM wp_chat WHERE room = ? AND id = ?').bind(room.id, id).first()
  if (!row || row.del) return json({ error: 'Сообщение не найдено' }, 404)
  const mod = canMod(room, me)
  if (b.op === 'del') {
    if (row.pub !== pub && !mod) return json({ error: 'Нет прав' }, 403)
    await env.DB.prepare('UPDATE wp_chat SET del = ? WHERE room = ? AND id = ?').bind(now(), room.id, id).run()
    await bump(env, room, 'chat', pub, { id, del: 1 })
  } else if (b.op === 'edit') {
    if (row.pub !== pub) return json({ error: 'Можно редактировать только свои сообщения' }, 403)
    const x = str(b.x, 500).trim()
    if (!x) return json({ error: 'Пустое сообщение' }, 400)
    await env.DB.prepare('UPDATE wp_chat SET x = ?, edit = ? WHERE room = ? AND id = ?').bind(x, now(), room.id, id).run()
    await bump(env, room, 'chat', pub, { id, edit: 1 })
  } else if (b.op === 'react') {
    const e = str(b.e, 8)
    if (!e) return json({ error: 'bad reaction' }, 400)
    if (now() - num(me.reactAt) < 300) return json({ error: 'Слишком часто' }, 429)
    await env.DB.prepare('UPDATE wp_members SET reactAt = ? WHERE room = ? AND pub = ?').bind(now(), room.id, pub).run()
    const react = parse(row.react, {}) || {}
    const list = Array.isArray(react[e]) ? react[e].filter((p) => p !== pub) : []
    if (b.on !== false) list.push(pub)
    if (list.length) react[e] = list
    else delete react[e]
    await env.DB.prepare('UPDATE wp_chat SET react = ? WHERE room = ? AND id = ?').bind(JSON.stringify(react), room.id, id).run()
    await bump(env, room, 'chat', pub, { id, react: 1 })
  } else if (b.op === 'banchat') {
    if (!mod) return json({ error: 'Нет прав' }, 403)
    const target = str(b.pub, 64)
    if (!hex64(target)) return json({ error: 'bad target' }, 400)
    await env.DB.prepare('UPDATE wp_members SET chatban = ? WHERE room = ? AND pub = ?').bind(b.on ? 1 : 0, room.id, target).run()
    await bump(env, room, 'system', pub, { text: 'Ограничение чата изменено' })
  } else return json({ error: 'Неизвестная операция' }, 400)
  return json({ ok: true, seq: room.seq })
}

export async function watchApi(env, request, url, pub) {
  if (!url.pathname.startsWith('/watch/')) return null
  if (!env.DB) return json({ error: 'db not configured' }, 500)
  if (!pub) return json({ error: 'unauthorized' }, 401)
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405)
  const b = await request.json().catch(() => null)
  if (!b || typeof b !== 'object') return json({ error: 'bad request' }, 400)
  await schema(env)
  const p = url.pathname
  if (p === '/watch/create') return create(env, pub, b)
  if (p === '/watch/join') return join(env, pub, b)
  if (p === '/watch/list') return listRooms(env, pub)
  if (p === '/watch/poll') return poll(env, pub, b)
  if (p === '/watch/action') return action(env, pub, b)
  if (p === '/watch/send') return chatSend(env, pub, b)
  if (p === '/watch/chatop') return chatOp(env, pub, b)
  return json({ error: 'not found' }, 404)
}
