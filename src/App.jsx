import { useEffect, useRef, useState } from 'react'
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { decrypt as nip04Decrypt, encrypt as nip04Encrypt } from 'nostr-tools/nip04'
import { pool, publish, RELAYS } from './nostr'
import { genGroupKey, importKey, open, randomId, seal } from './crypto'
import { clear, load, save } from './store'

const hexToBytes = (h) => Uint8Array.from(h.match(/.{2}/g).map((b) => parseInt(b, 16)))
const bytesToHex = (b) => Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('')
const initials = (n) => (n || '?').trim().slice(0, 1).toUpperCase()
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
const dmId = (p) => 'dm:' + p
const isDm = (c) => c.type === 'dm'

const dayLabel = (ts) => {
  const d = new Date(ts)
  const today = new Date()
  const y = new Date(Date.now() - 86400000)
  const same = (a, b) => a.toDateString() === b.toDateString()
  if (same(d, today)) return 'Сегодня'
  if (same(d, y)) return 'Вчера'
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
}

const short = (p) => (p ? p.slice(0, 6) + '…' + p.slice(-4) : '')

const parseInvite = (s) => {
  const m = String(s).match(/j=([a-zA-Z0-9_-]+)\.([A-Za-z0-9_-]+)/) || String(s).match(/^([a-zA-Z0-9_-]+)\.([A-Za-z0-9_-]+)$/)
  return m ? { id: m[1], key: m[2] } : null
}

const normalize = (d) => {
  if (!d) return null
  return {
    sk: d.sk || null,
    name: d.name || '',
    chats: (d.chats || []).map((c) => ({ type: 'group', ...c })),
    msgs: d.msgs || {},
    outbox: d.outbox || [],
    unread: d.unread || {}
  }
}

export default function App() {
  const [db, setDb] = useState(() => normalize(load()) || { sk: null, name: '', chats: [], msgs: {}, outbox: [], unread: {} })
  const [view, setView] = useState('list')
  const [activeId, setActiveId] = useState(null)
  const [modal, setModal] = useState(null)
  const [draft, setDraft] = useState('')
  const [toast, setToast] = useState('')
  const [online, setOnline] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [nsecInput, setNsecInput] = useState('')
  const [authMode, setAuthMode] = useState('create')
  const [joinInput, setJoinInput] = useState('')
  const [chatName, setChatName] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [newDm, setNewDm] = useState('')

  const dbRef = useRef(db)
  dbRef.current = db
  const activeRef = useRef(activeId)
  activeRef.current = activeId
  const keyCache = useRef(new Map())
  const endRef = useRef(null)

  const pub = db.sk ? getPublicKey(hexToBytes(db.sk)) : null
  const active = db.chats.find((c) => c.id === activeId) || null
  const chatsKey = db.chats.map((c) => c.id).join('|')

  useEffect(() => { save(db) }, [db])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 2500); return () => clearTimeout(t) }, [toast])
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [activeId, Object.keys(db.msgs).length])

  // auto-join by invite link on open
  useEffect(() => {
    const m = location.hash.match(/^#j=([a-zA-Z0-9_-]+)\.([A-Za-z0-9_-]+)$/)
    if (!m) return
    const chat = { id: m[1], key: m[2], name: 'Чат', type: 'group', ts: Date.now() }
    setDb((s) => (s.chats.some((c) => c.id === chat.id) ? s : { ...s, chats: [chat, ...s.chats] }))
    setActiveId(chat.id)
    setView('chat')
    history.replaceState(null, '', location.pathname + location.search)
  }, [])

  // subscriptions
  useEffect(() => {
    if (!pub || !db.chats.length) { setOnline(false); return }
    let dead = false
    const sk = dbRef.current.sk
    const groups = dbRef.current.chats.filter((c) => !isDm(c))
    const closers = []

    const push = (arr) => {
      const seen = new Set()
      const chatId = arr.id
      for (const m of Object.values(dbRef.current.msgs)) {
        if (m.chatId === chatId) seen.add(m.id)
      }
      return seen
    }

    const store = (chatId, ev, payload) => {
      setDb((s) => {
        if (s.msgs[ev.id]) return s
        const unread = { ...(s.unread || {}) }
        if (ev.pubkey !== pub && activeRef.current !== chatId) unread[chatId] = (unread[chatId] || 0) + 1
        const chats = s.chats.some((c) => c.id === chatId) ? s.chats : s.chats
        return { ...s, chats, unread, msgs: { ...s.msgs, [ev.id]: { id: ev.id, chatId, pub: ev.pubkey, at: ev.created_at * 1000, sent: true, ...payload } } }
      })
    }

    if (groups.length) {
      closers.push(pool.subscribeMany(RELAYS, { kinds: [1], '#t': groups.map((c) => c.id), limit: 500 }, {
        onevent: async (ev) => {
          if (dead || dbRef.current.msgs[ev.id]) return
          const t = ev.tags.find((x) => x[0] === 't')?.[1]
          const chat = dbRef.current.chats.find((c) => c.id === t && !isDm(c))
          if (!chat) return
          try {
            let key = keyCache.current.get(chat.id)
            if (!key) { key = await importKey(chat.key); keyCache.current.set(chat.id, key) }
            const p = await open(key, ev.content)
            if (!p || (p.g && p.g !== chat.id)) return
            store(chat.id, ev, { n: p.n, x: p.x })
          } catch {}
        }
      }))
    }

    // all incoming DMs (auto-creates the chat)
    closers.push(pool.subscribeMany(RELAYS, { kinds: [4], '#p': [pub], limit: 300 }, {
      onevent: async (ev) => {
        if (dead || dbRef.current.msgs[ev.id] || ev.pubkey === pub) return
        try {
          const p = JSON.parse(await nip04Decrypt(sk, ev.pubkey, ev.content))
          const chatId = dmId(ev.pubkey)
          setDb((s) => {
            if (s.msgs[ev.id]) return s
            let chats = s.chats
            if (!chats.some((c) => c.id === chatId)) {
              chats = [{ id: chatId, type: 'dm', peer: ev.pubkey, name: p.n || short(ev.pubkey), ts: Date.now() }, ...chats]
            }
            const unread = { ...(s.unread || {}) }
            if (activeRef.current !== chatId) unread[chatId] = (unread[chatId] || 0) + 1
            return { ...s, chats, unread, msgs: { ...s.msgs, [ev.id]: { id: ev.id, chatId, pub: ev.pubkey, at: ev.created_at * 1000, sent: true, n: p.n, x: p.x } } }
          })
        } catch {}
      }
    }))

    // own outgoing DMs (history / other devices)
    closers.push(pool.subscribeMany(RELAYS, { kinds: [4], authors: [pub], limit: 300 }, {
      onevent: async (ev) => {
        if (dead || dbRef.current.msgs[ev.id]) return
        const peer = ev.tags.find((t) => t[0] === 'p')?.[1]
        if (!peer) return
        try {
          const p = JSON.parse(await nip04Decrypt(sk, peer, ev.content))
          const chatId = dmId(peer)
          setDb((s) => {
            if (s.msgs[ev.id]) return s
            const chats = s.chats.some((c) => c.id === chatId)
              ? s.chats
              : [{ id: chatId, type: 'dm', peer, name: p.n || short(peer), ts: Date.now() }, ...s.chats]
            return { ...s, chats, msgs: { ...s.msgs, [ev.id]: { id: ev.id, chatId, pub: ev.pubkey, at: ev.created_at * 1000, sent: true, n: p.n, x: p.x } } }
          })
        } catch {}
      }
    }))

    const t = setTimeout(() => { if (!dead) setOnline(true) }, 1500)
    return () => { dead = true; clearTimeout(t); closers.forEach((c) => c.close()) }
  }, [pub, chatsKey])

  // outbox
  useEffect(() => {
    const iv = setInterval(async () => {
      const list = dbRef.current.outbox || []
      if (!list.length) return
      const done = []
      for (const ev of list) {
        try { const ok = await publish(ev); if (ok > 0) done.push(ev.id) } catch {}
      }
      if (done.length) setDb((s) => ({
        ...s,
        outbox: (s.outbox || []).filter((e) => !done.includes(e.id)),
        msgs: Object.fromEntries(Object.entries(s.msgs).map(([k, v]) => [k, done.includes(k) ? { ...v, sent: true } : v]))
      }))
    }, 15000)
    return () => clearInterval(iv)
  }, [])

  function flash(msg) { setToast(msg) }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); flash('Скопировано') } catch { flash('Не удалось скопировать') }
  }

  function share(chat) {
    const link = inviteLink(chat)
    if (navigator.share) navigator.share({ title: 'Приглашение в чат', text: 'Заходи в чат: ' + link }).catch(() => {})
    else copy(link)
  }

  function createAccount() {
    const name = nameInput.trim()
    if (!name) return flash('Введи имя')
    const sk = generateSecretKey()
    setDb((s) => ({ ...s, sk: bytesToHex(sk), name }))
    flash('Аккаунт создан')
  }

  function loginWithKey() {
    try {
      const d = nip19.decode(nsecInput.trim())
      if (d.type !== 'nsec') throw new Error('bad')
      setDb((s) => ({ ...s, sk: bytesToHex(d.data), name: s.name || 'Пользователь' }))
      flash('Вход выполнен')
    } catch { flash('Неверный ключ') }
  }

  function createChat() {
    const name = chatName.trim() || 'Новый чат'
    const chat = { id: randomId(8), key: genGroupKey(), name, type: 'group', ts: Date.now() }
    setDb((s) => ({ ...s, chats: [chat, ...s.chats] }))
    setActiveId(chat.id)
    setView('chat')
    setChatName('')
    setModal('chat')
  }

  function joinByLink() {
    const p = parseInvite(joinInput.trim())
    if (!p) return flash('Ссылка не распознана')
    const chat = { id: p.id, key: p.key, name: 'Чат', type: 'group', ts: Date.now() }
    setDb((s) => (s.chats.some((c) => c.id === chat.id) ? s : { ...s, chats: [chat, ...s.chats] }))
    setActiveId(chat.id)
    setView('chat')
    setModal(null)
    setJoinInput('')
    flash('Чат добавлен')
  }

  function startDm(peer, name) {
    if (!peer || peer === pub) return flash('Это ты')
    const chatId = dmId(peer)
    const chat = { id: chatId, type: 'dm', peer, name: name || short(peer), ts: Date.now() }
    setDb((s) => (s.chats.some((c) => c.id === chatId) ? s : { ...s, chats: [chat, ...s.chats] }))
    setActiveId(chatId)
    setView('chat')
    setModal(null)
  }

  function openChat(id) {
    setActiveId(id)
    setView('chat')
    setDb((s) => ({ ...s, unread: { ...(s.unread || {}), [id]: 0 } }))
  }

  function inviteLink(chat) {
    return `${location.origin}${location.pathname}#j=${chat.id}.${chat.key}`
  }

  async function send() {
    const text = draft.trim()
    if (!text || !active || !db.sk) return
    setDraft('')
    const sk = hexToBytes(db.sk)
    let ev
    const payload = { n: db.name || 'Без имени', x: text, ts: Date.now(), i: randomId(6) }

    if (isDm(active)) {
      const content = await nip04Encrypt(db.sk, active.peer, JSON.stringify(payload))
      ev = finalizeEvent({ kind: 4, created_at: Math.floor(Date.now() / 1000), tags: [['p', active.peer]], content }, sk)
    } else {
      const key = await importKey(active.key)
      const content = await seal(key, { ...payload, g: active.id })
      ev = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [['t', active.id]], content }, sk)
    }

    setDb((s) => ({ ...s, msgs: { ...s.msgs, [ev.id]: { ...payload, id: ev.id, pub, chatId: active.id, at: Date.now(), sent: false } } }))
    try {
      const ok = await publish(ev)
      if (ok > 0) setDb((s) => (s.msgs[ev.id] ? { ...s, msgs: { ...s.msgs, [ev.id]: { ...s.msgs[ev.id], sent: true } } } : s))
      else setDb((s) => ({ ...s, outbox: [...(s.outbox || []), ev] }))
    } catch {
      setDb((s) => ({ ...s, outbox: [...(s.outbox || []), ev] }))
    }
  }

  function renameChat() {
    const name = chatName.trim()
    if (!name || !active) return
    setDb((s) => ({ ...s, chats: s.chats.map((c) => (c.id === active.id ? { ...c, name } : c)) }))
    setChatName('')
    flash('Название обновлено')
  }

  function leaveChat() {
    if (!active) return
    if (!confirm('Удалить чат с этого устройства? Сообщения останутся у других участников.')) return
    setDb((s) => {
      const msgs = Object.fromEntries(Object.entries(s.msgs).filter(([, m]) => m.chatId !== active.id))
      return { ...s, chats: s.chats.filter((c) => c.id !== active.id), msgs }
    })
    setActiveId(null); setView('list'); setModal(null)
  }

  function saveName() {
    const n = nameInput.trim()
    if (!n) return flash('Введи имя')
    const old = db.name
    setDb((s) => ({ ...s, name: n }))
    setNameInput('')
    flash('Имя сохранено')
    // update DM chat titles where the name came from me? not needed
  }

  function logout() {
    if (!confirm('Выйти и удалить данные на этом устройстве? Без ключа доступ не восстановить.')) return
    clear()
    setDb({ sk: null, name: '', chats: [], msgs: {}, outbox: [], unread: {} })
    setView('list'); setActiveId(null); setModal(null)
  }

  const messages = Object.values(db.msgs).filter((m) => m.chatId === activeId).sort((a, b) => (a.at || 0) - (b.at || 0))
  const memberMap = new Map()
  for (const m of messages) if (m.pub) memberMap.set(m.pub, m.n || (m.pub === pub ? db.name : short(m.pub)))
  if (pub) memberMap.set(pub, db.name || 'Я')
  const members = [...memberMap.entries()]

  const lastOf = (chat) => {
    const list = Object.values(db.msgs).filter((m) => m.chatId === chat.id)
    return list.sort((a, b) => (a.at || 0) - (b.at || 0))[list.length - 1]
  }
  const sortedChats = [...db.chats].sort((a, b) => {
    const la = lastOf(a)?.at || a.ts || 0
    const lb = lastOf(b)?.at || b.ts || 0
    return lb - la
  })
  const unreadTotal = Object.values(db.unread || {}).reduce((a, b) => a + b, 0)

  if (!pub) {
    return (
      <div className="auth">
        <div className="logo">💬</div>
        <h1>Мессенджер</h1>
        <p className="muted center">Приватный чат для своих.<br />Сообщения шифруются на устройстве.</p>
        {authMode === 'create' ? (
          <>
            <input className="field" placeholder="Твоё имя" value={nameInput} onChange={(e) => setNameInput(e.target.value)} maxLength={32} />
            <button className="btn wide" onClick={createAccount}>Создать аккаунт</button>
            <button className="link" onClick={() => setAuthMode('login')}>У меня уже есть ключ</button>
          </>
        ) : (
          <>
            <textarea className="field mono" rows={3} placeholder="nsec1..." value={nsecInput} onChange={(e) => setNsecInput(e.target.value)} />
            <button className="btn wide" onClick={loginWithKey}>Войти по ключу</button>
            <button className="link" onClick={() => setAuthMode('create')}>Создать новый аккаунт</button>
          </>
        )}
        <div className="foot muted small">Никаких серверов и регистраций. Только ключ.</div>
      </div>
    )
  }

  return (
    <div className="app">
      {view === 'list' && (
        <>
          <header className="top">
            <div className="brand"><span className="dot" data-on={online ? '1' : ''} /> Мессенджер</div>
            <div className="top-actions">
              <button className="avatar-btn" onClick={() => { setNameInput(db.name); setShowKey(false); setModal('profile') }}>{initials(db.name)}</button>
            </div>
          </header>

          <main className="list">
            {db.chats.length === 0 && (
              <div className="empty">
                <div className="empty-icon">💬</div>
                <h2>Пока нет чатов</h2>
                <p className="muted">Создай группу и пришли ссылку своим — или начни личную переписку.</p>
                <div className="row-buttons">
                  <button className="btn" onClick={() => setModal('create')}>Создать чат</button>
                  <button className="btn ghost" onClick={() => setModal('join')}>Присоединиться</button>
                </div>
              </div>
            )}

            {db.chats.length > 0 && (
              <>
                <div className="section-title">Чаты</div>
                {sortedChats.map((c) => {
                  const last = lastOf(c)
                  const u = (db.unread || {})[c.id] || 0
                  return (
                    <button key={c.id} className={`chat-row ${u ? 'has-unread' : ''}`} onClick={() => openChat(c.id)}>
                      <div className={`ava ${isDm(c) ? 'dm' : ''}`}>{initials(isDm(c) ? c.name : c.name)}</div>
                      <div className="chat-meta">
                        <div className="chat-name">{c.name}{isDm(c) && <span className="tag">личный</span>}</div>
                        <div className="chat-preview">{last ? `${!isDm(c) && last.n ? last.n + ': ' : ''}${last.x || ''}` : 'Нет сообщений'}</div>
                      </div>
                      <div className="chat-side">
                        <div className="chat-time">{last ? fmtTime(last.at) : ''}</div>
                        {u > 0 && <span className="badge">{u}</span>}
                      </div>
                    </button>
                  )
                })}
              </>
            )}
          </main>

          <div className="fab-row">
            <button className="fab" onClick={() => setModal('create')} title="Новый чат">+</button>
            <button className="fab ghost" onClick={() => setModal('join')} title="Присоединиться">↧</button>
          </div>
        </>
      )}

      {view === 'chat' && active && (
        <>
          <header className="top">
            <button className="icon" onClick={() => { setView('list'); setActiveId(null); setDraft('') }}>←</button>
            <div className="chat-title">
              <div className="chat-title-name">{active.name}</div>
              <div className="muted small">
                {isDm(active) ? (online ? 'личный чат · на связи' : 'личный чат · подключение…') : `${members.length} участн. · ${online ? 'на связи' : 'подключение…'}`}
              </div>
            </div>
            <button className="icon" onClick={() => { setChatName(active.name); setModal(isDm(active) ? 'chatdm' : 'chat') }}>⋯</button>
          </header>

          <main className="messages">
            {messages.length === 0 && (
              <div className="hint">
                <p>Сообщений пока нет.</p>
                <p className="muted">{isDm(active) ? 'Напиши первым.' : 'Открой меню ⋯ и пришли ссылку-приглашение.'}</p>
              </div>
            )}
            {messages.map((m, i) => {
              const own = m.pub === pub
              const prev = messages[i - 1]
              const grouped = prev && prev.pub === m.pub && (m.at - prev.at) < 5 * 60 * 1000
              const newDay = !prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString()
              return (
                <div key={m.id}>
                  {newDay && <div className="day">{dayLabel(m.at)}</div>}
                  <div className={`msg ${own ? 'own' : ''} ${grouped ? 'grouped' : ''}`}>
                    {!own && !grouped && <div className="msg-name">{m.n || short(m.pub)}</div>}
                    <div className="bubble">
                      <span className="text">{m.x}</span>
                      <span className="meta">{fmtTime(m.at)}{own ? (m.sent ? ' ✓' : ' ⏳') : ''}</span>
                    </div>
                  </div>
                </div>
              )
            })}
            <div ref={endRef} />
          </main>

          <form className="composer" onSubmit={(e) => { e.preventDefault(); send() }}>
            <input className="field" placeholder="Сообщение" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000} />
            <button className="send" type="submit" disabled={!draft.trim()}>➤</button>
          </form>
        </>
      )}

      {modal && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setModal(null) }}>
          <div className="sheet">
            {modal === 'create' && (
              <>
                <h3>Новый чат</h3>
                <input className="field" placeholder="Название чата" value={chatName} onChange={(e) => setChatName(e.target.value)} maxLength={48} autoFocus />
                <button className="btn wide" onClick={createChat}>Создать</button>
                <p className="muted small">После создания откроется ссылка-приглашение — отправь её участникам.</p>
              </>
            )}

            {modal === 'join' && (
              <>
                <h3>Присоединиться</h3>
                <p className="muted small">Вставь ссылку-приглашение. Или просто открой её — чат добавится сам.</p>
                <textarea className="field mono" rows={3} placeholder="https://.../#j=..." value={joinInput} onChange={(e) => setJoinInput(e.target.value)} />
                <button className="btn wide" onClick={joinByLink}>Войти в чат</button>
                <button className="btn ghost wide" onClick={() => navigator.clipboard.readText().then((t) => setJoinInput(t)).catch(() => flash('Нет доступа к буферу'))}>Вставить из буфера</button>
              </>
            )}

            {modal === 'chat' && active && (
              <>
                <h3>{active.name}</h3>
                <div className="member-count">{members.length} участник(ов)</div>
                <label className="label">Ссылка-приглашение</label>
                <div className="copy-row">
                  <input className="field mono small" readOnly value={inviteLink(active)} onFocus={(e) => e.target.select()} />
                  <button className="btn small" onClick={() => copy(inviteLink(active))}>Копировать</button>
                </div>
                <button className="btn ghost wide" onClick={() => share(active)}>Поделиться ссылкой</button>
                <p className="muted small">Любой со ссылкой сможет читать и писать. Не публикуй её открыто.</p>

                <label className="label">Участники</label>
                <div className="members">
                  {members.map(([p, n]) => (
                    <div key={p} className="member-row">
                      <div className="ava small">{initials(n)}</div>
                      <div className="member-name">{n}{p === pub ? ' (ты)' : ''}</div>
                      {p !== pub && <button className="btn tiny ghost" onClick={() => startDm(p, n)}>Написать</button>}
                    </div>
                  ))}
                </div>

                <label className="label">Переименовать</label>
                <div className="copy-row">
                  <input className="field" value={chatName} onChange={(e) => setChatName(e.target.value)} maxLength={48} placeholder="Название" />
                  <button className="btn small ghost" onClick={renameChat}>ОК</button>
                </div>
                <button className="btn danger wide" onClick={leaveChat}>Покинуть чат</button>
              </>
            )}

            {modal === 'chatdm' && active && (
              <>
                <h3>{active.name}</h3>
                <div className="member-count">личный чат · {short(active.peer)}</div>
                <label className="label">Имя собеседника</label>
                <div className="copy-row">
                  <input className="field" value={chatName} onChange={(e) => setChatName(e.target.value)} maxLength={48} />
                  <button className="btn small ghost" onClick={renameChat}>ОК</button>
                </div>
                <button className="btn danger wide" onClick={leaveChat}>Удалить переписку</button>
              </>
            )}

            {modal === 'profile' && (
              <>
                <h3>Профиль</h3>
                <div className="profile-row">
                  <div className="ava big">{initials(db.name)}</div>
                  <div>
                    <div className="profile-name">{db.name || 'Без имени'}</div>
                    <div className="muted small mono">{short(pub)}</div>
                  </div>
                </div>
                <label className="label">Имя</label>
                <div className="copy-row">
                  <input className="field" placeholder={db.name} value={nameInput} onChange={(e) => setNameInput(e.target.value)} maxLength={32} />
                  <button className="btn small" onClick={saveName}>Сохранить</button>
                </div>
                <label className="label">Ключ доступа (вход на другом устройстве)</label>
                {showKey ? (
                  <div className="copy-row">
                    <input className="field mono small" readOnly value={nip19.nsecEncode(hexToBytes(db.sk))} onFocus={(e) => e.target.select()} />
                    <button className="btn small" onClick={() => copy(nip19.nsecEncode(hexToBytes(db.sk)))}>Копировать</button>
                  </div>
                ) : (
                  <button className="btn ghost wide" onClick={() => setShowKey(true)}>Показать ключ</button>
                )}
                <p className="muted small">Ключ = доступ к аккаунту. Сохрани его: после очистки браузера без ключа чаты не вернуть.</p>
                <div className="stats">
                  <div><span className="muted small">Чатов</span><b>{db.chats.length}</b></div>
                  <div><span className="muted small">Сообщений</span><b>{Object.keys(db.msgs).length}</b></div>
                  <div><span className="muted small">В очереди</span><b>{(db.outbox || []).length}</b></div>
                </div>
                <button className="btn danger wide" onClick={logout}>Выйти на этом устройстве</button>
              </>
            )}

            <button className="link" onClick={() => setModal(null)}>Закрыть</button>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
