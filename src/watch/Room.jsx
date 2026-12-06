import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../Icons'
import { humanSize, prime, storeBlob, uploadEncrypted } from '../media'
import WatchPlayer from './Player'
import useVoiceChat from './useVoice'
import { EMOJI, REACTIONS, RATES, STICKERS, fmtClock, normalizeAddress, parseCover, parseVideo, roomLink, searchUrl } from './source'
import { Ava, Cover, Sheet, Spinner, copyText, parseAva, saveHistory, useFlash, watchApi } from './ui'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const srcName = { youtube: 'YouTube', vimeo: 'Vimeo', rutube: 'RUTUBE', vk: 'VK Видео', ok: 'OK Видео', twitch: 'Twitch', dailymotion: 'Dailymotion', direct: 'Видео', hls: 'HLS', upload: 'Своё видео', web: 'Сайт' }

function expectedPos(state) {
  if (!state) return 0
  const base = Number(state.pos) || 0
  if (!state.playing) return base
  return base + Math.max(0, (Date.now() - Number(state.at || Date.now())) / 1000) * (Number(state.rate) || 1)
}

function parseAv(v) { return parseAva(v) }

export default function Room({ me, contacts, roomId, inviteToken, onExit, flash }) {
  const api = useCallback((path, body) => watchApi(me.sk, path, body), [me.sk])
  const [snap, setSnap] = useState(null)
  const [joined, setJoined] = useState(false)
  const [status, setStatus] = useState('joining')
  const [err, setErr] = useState('')
  const [gate, setGate] = useState(null)
  const [gateErr, setGateErr] = useState('')
  const [password, setPassword] = useState('')
  const [invite, setInvite] = useState(inviteToken || '')
  const [gateBusy, setGateBusy] = useState(false)
  const [pending, setPending] = useState(false)

  const [chat, setChat] = useState([])
  const [systemFeed, setSystemFeed] = useState([])
  const [eventQ, setEventQ] = useState([])
  const [reactions, setReactions] = useState([])
  const [typing, setTyping] = useState({})
  const [unread, setUnread] = useState(0)
  const [request, setRequest] = useState(null)
  const [showChat, setShowChat] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 940 : true))
  const [showMembers, setShowMembers] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [showInvite, setShowInvite] = useState(false)
  const [showPoll, setShowPoll] = useState(false)
  const [mode, setMode] = useState('video')
  const [pos, setPos] = useState(0)
  const [dur, setDur] = useState(0)
  const [volume, setVolume] = useState(() => {
    try { return Number(localStorage.getItem('ms.watch.volume') ?? 1) } catch { return 1 }
  })
  const stageRef = useRef(null)

  const snapRef = useRef(null)
  const chatRef = useRef([])
  const seqRef = useRef(0)
  const chatTsRef = useRef(0)
  const seenEvRef = useRef(new Set())
  const seenReactionRef = useRef(new Set())
  const showChatRef = useRef(showChat)
  showChatRef.current = showChat
  const posRef = useRef(pos)
  posRef.current = pos

  const apply = useCallback((d, resetChat) => {
    if (!d || d.error) return
    if (d.room) {
      snapRef.current = d
      setSnap(d)
    }
    if (typeof d.seq === 'number') seqRef.current = Math.max(seqRef.current, d.seq)
    if (Array.isArray(d.chat)) {
      const server = d.chat
      const serverIds = new Set(server.map((m) => m.id))
      setChat((prev) => {
        const keepLocal = prev.filter((m) => m.pending && !serverIds.has(m.id))
        const map = new Map((resetChat ? keepLocal : prev).map((m) => [m.id, m]))
        for (const m of server) map.set(m.id, { ...m })
        return [...map.values()].filter((m) => !m.del).sort((a, b) => (a.at || 0) - (b.at || 0)).slice(-320)
      })
      if (server.length) chatTsRef.current = Math.max(chatTsRef.current, ...server.map((m) => m.at || 0))
    }
    if (Array.isArray(d.events) && d.events.length) {
      const fresh = []
      for (const ev of d.events) {
        if (!ev || seenEvRef.current.has(ev.s)) continue
        seenEvRef.current.add(ev.s)
        fresh.push(ev)
      }
      if (fresh.length) setEventQ((q) => [...q, ...fresh])
    }
  }, [])

  const fullRefresh = useCallback(async () => {
    try {
      const d = await api('/watch/poll', { room: roomId, since: 0, chatSince: 0, lite: true })
      apply(d, true)
    } catch {}
  }, [api, roomId, apply])

  async function joinWith(extra) {
    setGateBusy(true)
    setGateErr('')
    setErr('')
    try {
      const d = await api('/watch/join', {
        room: roomId,
        invite: extra?.invite ?? invite,
        password: extra?.password ?? password,
        name: me.name || 'Участник',
        av: me.av ? JSON.stringify(me.av) : ''
      })
      if (d.pending === true) {
        setPending(true)
        setGate({ pending: true })
        setStatus('pending')
        return
      }
      apply(d, true)
      setJoined(true)
      setPending(false)
      setGate(null)
      setStatus('online')
      if (d.room) saveHistory(d.room)
      if (!d.state?.item && d.state?.browser?.url) setMode('browser')
    } catch (e) {
      if (e.status === 403 && (e.data?.needPass || e.data?.needInvite)) {
        setGate({ needPass: !!(e.data?.needPass || e.data?.needPassword), needInvite: !!e.data?.needInvite })
        setGateErr(e.message)
      } else if (e.status === 409) {
        setErr(e.message)
      } else if (e.status === 404) {
        setErr('Комната закрыта или удалена')
      } else {
        setGateErr(e.message || 'Не удалось войти')
        setGate((g) => g || { needPass: true, needInvite: true })
      }
    } finally { setGateBusy(false) }
  }

  useEffect(() => {
    let dead = false
    ;(async () => {
      if (!dead) await joinWith({})
    })()
    return () => { dead = true }
  }, [roomId])

  useEffect(() => {
    if (!joined) return
    let dead = false
    ;(async () => {
      while (!dead) {
        try {
          const d = await api('/watch/poll', { room: roomId, since: seqRef.current, chatSince: chatTsRef.current })
          if (dead) return
          if (d.closed) { setErr('Комната закрыта'); setJoined(false); return }
          apply(d)
          setStatus('online')
          if (Array.isArray(d.events) && d.events.some((e) => e.t === 'chat' && (e.b?.del || e.b?.edit || e.b?.react))) fullRefresh()
        } catch (e) {
          if (dead) return
          if (e.status === 404) { setErr('Комната закрыта'); setJoined(false); return }
          if (e.status === 403) { setErr(e.message || 'Нет доступа к комнате'); setJoined(false); return }
          setStatus('reconnecting')
          await wait(1600)
        }
      }
    })()
    return () => { dead = true }
  }, [joined, roomId, api, apply, fullRefresh])

  useEffect(() => { chatRef.current = chat }, [chat])
  useEffect(() => { if (showChat) setUnread(0) }, [showChat])

  const lastTypeRef = useRef(0)
  function notifyTyping() {
    const t = Date.now()
    if (t - lastTypeRef.current < 2500) return
    lastTypeRef.current = t
    act('typing')
  }

  function pushReaction(id, e, name) {
    if (!id || !e) return
    if (seenReactionRef.current.has(id)) return
    seenReactionRef.current.add(id)
    const item = { id, e, name, left: 8 + Math.random() * 80, top: 20 + Math.random() * 40 }
    setReactions((prev) => [...prev.slice(-40), item])
    setTimeout(() => setReactions((prev) => prev.filter((x) => x.id !== id)), 3400)
  }

  const voice = useVoiceChat({ me, members: snap?.members || [], enabled: !!snap?.room?.voice, act: (t, x) => act(t, x) })
  const voiceRef = useRef(voice)
  voiceRef.current = voice
  useEffect(() => { if (voice.error) flash(voice.error) }, [voice.error, flash])

  useEffect(() => {
    if (!eventQ.length) return
    const batch = eventQ
    setEventQ([])
    const sys = []
    for (const ev of batch) {
      const b = ev.b || {}
      if (ev.t === 'reaction') pushReaction(b.cid || ('s' + ev.s), b.e, b.name || '')
      else if (ev.t === 'rtc' && b.to === me.pub) voiceRef.current?.onSignal?.(ev.p, b.sig)
      else if (ev.t === 'typing') setTyping((prev) => ({ ...prev, [ev.p]: { name: b.name || '', until: Date.now() + 2800 } }))
      else if (ev.t === 'request') setRequest({ pub: ev.p, name: b.name || 'Участник', text: b.text || 'Просит управление', at: Date.now() })
      else if (ev.t === 'system') sys.push({ id: 'sys' + ev.s, sys: true, at: ev.at, x: b.text || '' })
      else if (ev.t === 'load') sys.push({ id: 'sys' + ev.s, sys: true, at: ev.at, x: 'Включено: ' + (b.title || 'видео') })
      else if (ev.t === 'queueAdd') sys.push({ id: 'sys' + ev.s, sys: true, at: ev.at, x: (b.name || 'Участник') + ' добавил(а) в очередь: ' + (b.title || 'видео') })
      else if (ev.t === 'poll') sys.push({ id: 'sys' + ev.s, sys: true, at: ev.at, x: 'Обновлено голосование' })
      else if (ev.t === 'chat' && !showChatRef.current) {
        if (ev.p !== me.pub) setUnread((n) => n + 1)
      } else if (ev.t === 'mic' && voiceRef.current?.on) {
        setTimeout(() => voiceRef.current?.ensurePeers?.(), 200)
      }
    }
    if (sys.length) {
      setSystemFeed((prev) => {
        const map = new Map(prev.map((x) => [x.id, x]))
        for (const x of sys) map.set(x.id, x)
        return [...map.values()].sort((a, b) => a.at - b.at).slice(-100)
      })
    }
  }, [eventQ, me.pub])

  useEffect(() => {
    const t = setInterval(() => {
      setTyping((prev) => {
        const now = Date.now()
        const next = {}
        let changed = false
        for (const [k, v] of Object.entries(prev)) {
          if (v.until > now) next[k] = v
          else changed = true
        }
        return changed ? next : prev
      })
    }, 1100)
    return () => clearInterval(t)
  }, [])

  const state = snap?.state
  const room = snap?.room
  const members = snap?.members || []
  const item = state?.item || null
  const isOwner = snap?.you?.role === 'owner'
  const isMod = isOwner || snap?.you?.role === 'mod'
  const amHost = !!state?.host && state.host === me.pub
  const myMember = members.find((m) => m.pub === me.pub)
  const freeControl = room?.mode === 'free' && room?.perms?.control
  const canPlay = !!snap && (isOwner || isMod || amHost || freeControl || Number(snap?.you?.control) > Date.now())
  const canAdd = !!snap && (canPlay || room?.perms?.add !== false)
  const hostName = members.find((m) => m.pub === state?.host)?.name || 'ведущий'

  useEffect(() => {
    if (item?.id) {
      setPos(0)
      setDur(Number(item.media?.dur) || 0)
    }
  }, [item?.id])

  useEffect(() => {
    if (!state?.playing) return
    const t = setInterval(() => setPos(expectedPos(state)), 900)
    return () => clearInterval(t)
  }, [state])

  useEffect(() => {
    if (!request) return
    const t = setTimeout(() => setRequest(null), 25000)
    return () => clearTimeout(t)
  }, [request])

  async function act(type, extra) {
    try {
      const d = await api('/watch/action', { room: roomId, type, ...(extra || {}) })
      if (d?.closed) { setErr('Комната закрыта'); setJoined(false); return null }
      if (d?.room) apply(d)
      return d
    } catch (e) {
      if (!['rtc', 'reaction', 'typing', 'mic'].includes(type)) flash(e.message || 'Не удалось выполнить действие')
      if (e.status === 404) { setErr('Комната закрыта'); setJoined(false) }
      return null
    }
  }

  async function sendMessage(text, reply) {
    const x = String(text || '').trim()
    if (!x) return false
    const id = 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
    const msg = { id, pub: me.pub, n: me.name, av: me.av ? JSON.stringify(me.av) : '', x, reply: reply || '', react: {}, at: Date.now(), pending: true }
    setChat((prev) => [...prev, msg])
    try {
      await api('/watch/send', { room: roomId, x, reply: reply || '', id })
      setChat((prev) => prev.map((m) => (m.id === id ? { ...m, pending: false } : m)))
      return true
    } catch (e) {
      setChat((prev) => prev.map((m) => (m.id === id ? { ...m, pending: false, failed: true } : m)))
      flash(e.message || 'Сообщение не отправилось')
      return false
    }
  }

  async function chatOp(op, id, extra) {
    try {
      await api('/watch/chatop', { room: roomId, id, op, ...(extra || {}) })
      if (op === 'react') {
        setChat((prev) => prev.map((m) => {
          if (m.id !== id) return m
          const react = { ...(m.react || {}) }
          const e = extra?.e
          if (!e) return m
          const list = Array.isArray(react[e]) ? react[e].filter((p) => p !== me.pub) : []
          if (extra?.on !== false) list.push(me.pub)
          if (list.length) react[e] = list
          else delete react[e]
          return { ...m, react }
        }))
      } else {
        fullRefresh()
      }
    } catch (e) { flash(e.message || 'Не удалось изменить сообщение') }
  }

  async function leaveRoom() {
    try { await api('/watch/action', { room: roomId, type: 'leave' }) } catch {}
    onExit()
  }

  function toggleFull() {
    const el = stageRef.current
    if (!el) return
    const v = el.querySelector('video')
    if (document.fullscreenElement) { document.exitFullscreen?.().catch?.(() => {}); return }
    if (el.requestFullscreen) el.requestFullscreen().catch?.(() => flash('Полный экран недоступен'))
    else if (v?.webkitEnterFullscreen) v.webkitEnterFullscreen()
    else flash('Полный экран недоступен на этом устройстве')
  }

  async function pip() {
    const v = stageRef.current?.querySelector('video')
    if (!v) return flash('Для этого источника PiP недоступен')
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture()
      else await v.requestPictureInPicture()
    } catch { flash('PiP недоступен на этом устройстве') }
  }

  function changeVolume(v) {
    setVolume(v)
    try { localStorage.setItem('ms.watch.volume', String(v)) } catch {}
  }

  function sendReaction(e) {
    const cid = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    pushReaction(cid, e, me.name)
    act('reaction', { e, pos: posRef.current, cid })
  }

  function seekTo(v) {
    const n = Math.max(0, Math.min(Number(dur) || 24 * 3600, Number(v) || 0))
    setPos(n)
    if (canPlay) act('seek', { pos: n })
  }

  useEffect(() => {
    function onKey(e) {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return
      if (e.code === 'Space') { e.preventDefault(); if (canPlay) act(state?.playing ? 'pause' : 'play') }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); seekTo(posRef.current - 10) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); seekTo(posRef.current + 10) }
      else if (e.key.toLowerCase() === 'f') toggleFull()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canPlay, state?.playing, dur])

  if (!snap && !err) {
    return (
      <div className="wpt-room wpt-room-center">
        <button className="icon wpt-back-floating" onClick={onExit}><Icon name="back" size={22} /></button>
        <Spinner label="Подключаюсь к комнате…" />
      </div>
    )
  }

  if (err && !snap) {
    return (
      <div className="wpt-room wpt-room-center">
        <button className="icon wpt-back-floating" onClick={onExit}><Icon name="back" size={22} /></button>
        <div className="wpt-error">
          <Icon name="alert" size={34} />
          <b>{err}</b>
          <button className="btn" onClick={onExit}>К комнатам</button>
        </div>
      </div>
    )
  }

  if (gate || pending) {
    return (
      <div className="wpt-room wpt-room-center">
        <button className="icon wpt-back-floating" onClick={onExit}><Icon name="back" size={22} /></button>
        <div className="wpt-gate">
          <div className="wpt-gate-art"><Icon name="lock" size={34} /></div>
          <h2>{pending ? 'Заявка отправлена' : 'Вход в комнату'}</h2>
          <p className="muted">{pending ? 'Владелец должен одобрить вход. Попробуй ещё раз через минуту.' : 'Комната приватная. Нужна ссылка-приглашение или пароль.'}</p>
          {!pending ? (
            <>
              {gate?.needInvite ? <label className="wpt-field"><span>Код приглашения</span><input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="из ссылки" autoFocus /></label> : null}
              {gate?.needPass ? <label className="wpt-field"><span>Пароль</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label> : null}
              {!gate?.needPass && !gate?.needInvite ? (
                <>
                  <label className="wpt-field"><span>Код приглашения</span><input value={invite} onChange={(e) => setInvite(e.target.value)} /></label>
                  <label className="wpt-field"><span>Пароль</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
                </>
              ) : null}
              {gateErr ? <div className="wpt-inline-err">{gateErr}</div> : null}
              <button className="btn" disabled={gateBusy} onClick={() => joinWith({})}>{gateBusy ? 'Вхожу…' : 'Войти'}</button>
            </>
          ) : (
            <button className="btn" disabled={gateBusy} onClick={() => joinWith({})}>{gateBusy ? 'Проверяю…' : 'Проверить снова'}</button>
          )}
          <button className="btn ghost" onClick={onExit}>Назад</button>
        </div>
      </div>
    )
  }

  const hostTyping = Object.values(typing).map((t) => t.name).filter(Boolean)

  return (
    <div className={'wpt-room' + (showChat ? ' chat-open' : '')}>
      <header className="wpt-top">
        <button className="icon" onClick={onExit} aria-label="Свернуть комнату"><Icon name="back" size={22} /></button>
        <Cover cover={room?.cover} title={room?.title} size={38} sk={me.sk} />
        <div className="wpt-room-title">
          <b>{room?.title}</b>
          <small>
            {status === 'reconnecting' ? 'переподключение…' : status === 'online' ? 'на связи' : 'подключение…'}
            {' · '}{members.length} участн. · {hostName}
          </small>
        </div>
        {room?.voice ? (
          <button className={'wpt-top-mic' + (voice.on ? ' on' : '')} onClick={() => (voice.on ? voice.toggleMic() : voice.start())} title="Голосовой чат">
            <Icon name={voice.on && !voice.micOn ? 'mic-off' : 'mic'} size={19} />
          </button>
        ) : null}
        <button className="icon" onClick={() => setShowMembers(true)} aria-label="Участники"><Icon name="users" size={21} /></button>
        <button className="icon" onClick={() => setShowSettings(true)} aria-label="Настройки комнаты"><Icon name="settings" size={20} /></button>
      </header>

      {err && snap ? <div className="wpt-banner warn">{err}</div> : null}
      {request ? (
        <div className="wpt-request-banner">
          <span><b>{request.name}</b>: {request.text}</span>
          {canPlay ? <button className="btn small" onClick={() => { act('grant', { pub: request.pub, minutes: 30 }); setRequest(null) }}>Разрешить 30 мин</button> : null}
          <button className="icon" onClick={() => setRequest(null)}><Icon name="close" size={17} /></button>
        </div>
      ) : null}

      <div className="wpt-hall">
        <div className="wpt-stage-col">
          <div className={'wpt-stage' + (mode === 'browser' ? ' browser' : '')} ref={stageRef}>
            {mode === 'browser' ? (
              <BrowserPane
                room={room}
                state={state}
                canPlay={canPlay}
                act={act}
                me={me}
                flash={flash}
                onClose={() => setMode('video')}
              />
            ) : item ? (
              <WatchPlayer
                key={item.id}
                item={item}
                state={state}
                canControl={canPlay}
                sk={me.sk}
                onCommand={(c, x) => act(c, x)}
                onTime={setPos}
                onDuration={setDur}
                volume={volume}
                onEnded={() => {
                  if (!canPlay) return
                  if (state?.repeat) act('seek', { pos: 0 }).then(() => act('play'))
                  else if (state?.auto) act('next').then((d) => { if (d) act('play') })
                }}
              />
            ) : (
              <div className="wpt-stage-empty">
                <div className="wpt-stage-empty-art"><Icon name="circle-video" size={44} /></div>
                <h2>Что смотрим?</h2>
                <p className="muted">Вставь ссылку на YouTube, VK, RUTUBE, Vimeo, Twitch или загрузи свой файл.</p>
                <button className="btn" onClick={() => setShowAdd(true)}><Icon name="plus" size={18} /> Добавить видео</button>
                <button className="btn ghost" onClick={() => setMode('browser')}>Открыть браузер</button>
              </div>
            )}

            {mode === 'video' ? (
              <div className="wpt-stage-overlay top">
                {item ? <span className={'wpt-stage-live' + (state?.playing ? '' : ' paused')}><i /> {state?.playing ? 'смотрим' : 'пауза'}</span> : null}
                {item ? <span className="wpt-stage-src">{srcName[item.src] || item.src}</span> : null}
                {canPlay ? <span className="wpt-stage-host">управляешь ты</span> : <span className="wpt-stage-host muted">управляет {hostName}</span>}
                <span className="wpt-spacer" />
                <button className="wpt-ghost-btn" onClick={() => setMode('browser')}>
                  <Icon name="globe" size={17} /> Браузер
                </button>
                <button className="wpt-ghost-btn" onClick={toggleFull}><Icon name="fullscreen" size={17} /></button>
              </div>
            ) : null}

            <div className="wpt-float-reactions">
              {reactions.map((r) => (
                <span key={r.id} className="wpt-float-reaction" style={{ left: r.left + '%', top: r.top + '%' }}>
                  {r.e}<small>{r.name}</small>
                </span>
              ))}
            </div>
          </div>

          <div className="wpt-controls">
            <button className="wpt-ctl primary" onClick={() => canPlay && act(state?.playing ? 'pause' : 'play')} disabled={!canPlay} aria-label={state?.playing ? 'Пауза' : 'Играть'}>
              <Icon name={state?.playing ? 'pause' : 'play'} size={21} />
            </button>
            <button className="wpt-ctl" onClick={() => canPlay && act('prev')} disabled={!canPlay} aria-label="Предыдущее"><Icon name="back" size={19} /></button>
            <button className="wpt-ctl" onClick={() => canPlay && act('next')} disabled={!canPlay} aria-label="Следующее"><Icon name="forward" size={19} /></button>
            <span className="wpt-time">{fmtClock(pos)}</span>
            <input
              className="wpt-seek"
              type="range"
              min={0}
              max={Math.max(1, dur || 0)}
              step={0.5}
              value={Math.min(pos, Math.max(1, dur || 0))}
              disabled={!canPlay || !dur}
              onChange={(e) => setPos(Number(e.target.value))}
              onPointerUp={(e) => seekTo(Number(e.currentTarget.value))}
              onKeyUp={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') seekTo(Number(e.currentTarget.value)) }}
            />
            <span className="wpt-time">{dur ? fmtClock(dur) : '—:—'}</span>
            <select className="wpt-rate" value={state?.rate || 1} onChange={(e) => canPlay && act('rate', { rate: Number(e.target.value) })} disabled={!canPlay}>
              {RATES.map((r) => <option key={r} value={r}>{r}×</option>)}
            </select>
            <span className="wpt-spacer" />
            <div className="wpt-vol">
              <Icon name={!volume ? 'volume-off' : 'volume'} size={18} />
              <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => changeVolume(Number(e.target.value))} />
            </div>
            <button className="wpt-ctl" onClick={pip} aria-label="Картинка в картинке"><Icon name="video" size={19} /></button>
            <button className="wpt-ctl" onClick={() => setShowAdd(true)} aria-label="Добавить видео"><Icon name="plus" size={20} /></button>
            <button className={'wpt-ctl' + (showChat ? ' active' : '')} onClick={() => setShowChat((v) => !v)} aria-label="Чат">
              <Icon name="chat" size={20} /><span className="wpt-ctl-badge">{unread || ''}</span>
            </button>
          </div>

          <div className="wpt-react-row">
            {REACTIONS.map((e) => <button key={e} onClick={() => sendReaction(e)} title={e}>{e}</button>)}
            <span className="wpt-spacer" />
            <button className={'wpt-pill' + (myMember?.hand ? ' on' : '')} onClick={() => act('hand', { on: !myMember?.hand })}>
              <Icon name="hand" size={16} /> Рука
            </button>
            <button className="wpt-pill" onClick={() => setShowPoll(true)}><Icon name="filter" size={16} /> Опрос</button>
            {!canPlay ? <button className="wpt-pill" onClick={() => act('request', { text: 'Можно управлять просмотром?' })}><Icon name="key" size={16} /> Запросить управление</button> : null}
          </div>

          <QueuePanel
            state={state}
            canPlay={canPlay}
            canAdd={canAdd}
            me={me}
            act={act}
            onAdd={() => setShowAdd(true)}
          />
          <PollPanel state={state} me={me} canMod={isMod || amHost} act={act} />
        </div>

        <ChatPanel
          open={showChat}
          onClose={() => setShowChat(false)}
          me={me}
          sk={me.sk}
          chat={chat}
          systemFeed={systemFeed}
          typing={hostTyping}
          canMod={isMod}
          canPlay={canPlay}
          onSend={sendMessage}
          onOp={chatOp}
          onTyping={notifyTyping}
          onSeek={seekTo}
          onMembers={() => setShowMembers(true)}
          members={members}
          room={room}
        />
      </div>

      {showMembers ? (
        <MembersPanel
          me={me}
          members={members}
          pending={snap?.pending || []}
          room={room}
          you={snap?.you}
          isOwner={isOwner}
          isMod={isMod}
          amHost={amHost}
          voice={voice}
          act={act}
          onClose={() => setShowMembers(false)}
          onInvite={() => { setShowMembers(false); setShowInvite(true) }}
        />
      ) : null}

      {showSettings ? (
        <SettingsSheet
          me={me}
          room={room}
          canEdit={canPlay || isMod}
          isOwner={isOwner}
          onClose={() => setShowSettings(false)}
          act={act}
          onLeave={leaveRoom}
          onInvite={() => { setShowSettings(false); setShowInvite(true) }}
          flash={flash}
        />
      ) : null}

      {showInvite ? (
        <InviteSheet
          room={room}
          me={me}
          contacts={contacts}
          onClose={() => setShowInvite(false)}
          onNew={async () => { await act('settings', { patch: { newInvite: true } }); flash('Новая ссылка готова') }}
          isOwner={isOwner}
          flash={flash}
        />
      ) : null}

      {showAdd ? (
        <AddVideo
          me={me}
          canPlay={canPlay}
          canAdd={canAdd}
          onClose={() => setShowAdd(false)}
          onAdd={async (it, target) => {
            if (target === 'browser') { await act('browser', { url: it.url, mode: 'follow' }); setMode('browser'); setShowAdd(false); return true }
            if (target === 'now') {
              if (!canPlay) { flash('Сейчас видео включает ведущий — добавь в очередь'); return false }
              const d = await act('load', { item: it })
              if (d) { setMode('video'); setShowAdd(false) }
              return !!d
            }
            const d = await act('queueAdd', { item: it })
            if (d) flash('Добавлено в очередь')
            return !!d
          }}
          flash={flash}
        />
      ) : null}

      {showPoll ? (
        <CreatePoll
          onClose={() => setShowPoll(false)}
          onCreate={async (q, opts) => {
            const d = await act('pollNew', { q, opts })
            if (d) { flash('Опрос создан'); setShowPoll(false) }
          }}
        />
      ) : null}
    </div>
  )
}

function QueuePanel({ state, canPlay, canAdd, me, act, onAdd }) {
  const [open, setOpen] = useState(true)
  const queue = state?.queue || []
  if (!queue.length) return null
  return (
    <div className="wpt-queue">
      <div className="wpt-queue-top">
        <button className="wpt-queue-title" onClick={() => setOpen((v) => !v)}>
          <Icon name={open ? 'chevron-down' : 'chevron-up'} size={18} /> Очередь <span>{queue.length}</span>
        </button>
        <span className="wpt-spacer" />
        <button className={'wpt-mini' + (state?.auto ? ' on' : '')} onClick={() => canPlay && act('auto', { on: !state?.auto })} title="Автопереход">авто</button>
        <button className={'wpt-mini' + (state?.shuffle ? ' on' : '')} onClick={() => canPlay && act('shuffle', { on: !state?.shuffle })} title="Перемешать">микс</button>
        <button className={'wpt-mini' + (state?.repeat ? ' on' : '')} onClick={() => canPlay && act('repeat', { on: !state?.repeat })} title="Повтор">повтор</button>
        {canAdd ? <button className="wpt-mini" onClick={onAdd}>+</button> : null}
      </div>
      {open ? (
        <div className="wpt-queue-list">
          {queue.map((q, i) => (
            <div key={q.id} className={'wpt-queue-row' + (state?.item?.id === q.id ? ' current' : '')}>
              <span className="wpt-queue-num">{i + 1}</span>
              <div className="wpt-queue-main">
                <b>{q.title || 'Видео'}</b>
                <small>{q.byName || 'участник'} · {(q.votes || []).length ? `${q.votes.length} голос(ов)` : srcName[q.src] || q.src}</small>
              </div>
              <button className={'wpt-mini' + ((q.votes || []).includes(me.pub) ? ' on' : '')} onClick={() => act('vote', { id: q.id, on: !(q.votes || []).includes(me.pub) })}>♥</button>
              {canPlay ? (
                <>
                  <button className="wpt-mini" onClick={() => act('queueMove', { id: q.id, dir: -1 })} disabled={i === 0}>↑</button>
                  <button className="wpt-mini" onClick={() => act('queueMove', { id: q.id, dir: 1 })} disabled={i === queue.length - 1}>↓</button>
                  <button className="wpt-mini play" onClick={() => act('load', { item: q })}>▶</button>
                  <button className="wpt-mini del" onClick={() => act('queueRemove', { id: q.id })}>×</button>
                </>
              ) : (q.by === me.pub && canAdd ? <button className="wpt-mini del" onClick={() => act('queueRemove', { id: q.id })}>×</button> : null)}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function PollPanel({ state, me, canMod, act }) {
  const polls = state?.polls || []
  if (!polls.length) return null
  return (
    <div className="wpt-polls">
      {polls.slice(0, 3).map((p) => {
        const total = Object.keys(p.votes || {}).length
        const mine = p.votes?.[me.pub]
        return (
          <div key={p.id} className={'wpt-poll' + (p.closed ? ' closed' : '')}>
            <div className="wpt-poll-top"><b>{p.q}</b>{canMod && !p.closed ? <button className="wpt-mini" onClick={() => act('pollClose', { id: p.id })}>закрыть</button> : null}</div>
            {(p.opts || []).map((o, i) => {
              const n = Object.values(p.votes || {}).filter((v) => v === i).length
              const pct = total ? Math.round((n / total) * 100) : 0
              return (
                <button key={i} className={'wpt-poll-opt' + (mine === i ? ' on' : '')} disabled={p.closed} onClick={() => act('pollVote', { id: p.id, opt: i })}>
                  <span style={{ width: pct + '%' }} />
                  <b>{o}</b><small>{n} · {pct}%</small>
                </button>
              )
            })}
            <small className="muted">{p.byName || 'участник'} · голосов: {total}{p.closed ? ' · закрыт' : ''}</small>
          </div>
        )
      })}
    </div>
  )
}

function ChatPanel({ open, onClose, me, sk, chat, systemFeed, typing, canMod, canPlay, onSend, onOp, onSeek, onMembers, members, room, onTyping }) {
  const [text, setText] = useState('')
  const [reply, setReply] = useState(null)
  const [editing, setEditing] = useState(null)
  const [emoji, setEmoji] = useState(false)
  const [stickers, setStickers] = useState(false)
  const [reactFor, setReactFor] = useState('')
  const listRef = useRef(null)
  const atBottom = useRef(true)
  const inputRef = useRef(null)
  const typeAt = useRef(0)

  const feed = useMemo(() => {
    const a = chat.map((m) => ({ ...m, at: m.at || 0 }))
    const b = systemFeed || []
    return [...a, ...b].sort((x, y) => (x.at || 0) - (y.at || 0)).slice(-300)
  }, [chat, systemFeed])

  useEffect(() => { atBottom.current = true }, [])
  useEffect(() => {
    const el = listRef.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [feed.length, open])

  useEffect(() => {
    if (editing) { inputRef.current?.focus(); setText(editing.x) }
  }, [editing])

  function onScroll() {
    const el = listRef.current
    if (!el) return
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70
  }

  function submit() {
    const x = text.trim()
    if (!x) return
    if (editing) {
      onOp('edit', editing.id, { x })
      setEditing(null)
      setText('')
      return
    }
    onSend(x, reply?.id || '').then((ok) => { if (ok) { setText(''); setReply(null) } })
  }

  function change(v) {
    setText(v)
    const now = Date.now()
    if (now - typeAt.current > 1700) { typeAt.current = now; onTyping?.() }
  }

  function insert(v) {
    setText((t) => t + v)
    inputRef.current?.focus()
  }

  function body(m) {
    if (m.sys) return <div className="wpt-sys">{m.x}</div>
    const x = m.x || ''
    if (x.startsWith('gif:')) return <img className="wpt-gif" src={x.slice(4)} alt="GIF" />
    if (x.startsWith('sticker:')) return <span className="wpt-sticker-big">{x.slice(8)}</span>
    return <>{renderText(x, onSeek, canPlay)}</>
  }

  return (
    <aside className={'wpt-chat' + (open ? ' open' : '')}>
      <div className="wpt-chat-top">
        <button className="icon wpt-chat-close" onClick={onClose} aria-label="Закрыть чат"><Icon name="back" size={20} /></button>
        <b>Чат комнаты</b>
        <span className="wpt-chat-live">{room?.chat ? 'только эта комната' : 'чат отключён'}</span>
        <span className="wpt-spacer" />
        <button className="icon" onClick={onMembers}><Icon name="users" size={19} /></button>
      </div>

      <div className="wpt-chat-list" ref={listRef} onScroll={onScroll}>
        {feed.length === 0 ? <div className="wpt-chat-empty"><Icon name="chat" size={30} /><span>Здесь обсуждаем то, что смотрим.</span></div> : null}
        {feed.map((m) => m.sys ? (
          <div key={m.id} className="wpt-sys-wrap">{body(m)}</div>
        ) : (
          <div key={m.id} className={'wpt-msg' + (m.pub === me.pub ? ' mine' : '') + (m.failed ? ' failed' : '')}>
            {m.pub !== me.pub ? <Ava av={m.av} name={m.n} size={28} sk={sk} /> : null}
            <div className="wpt-msg-main">
              <div className="wpt-msg-head"><b>{m.n || 'Участник'}</b><span>{new Date(m.at || Date.now()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}{m.edit ? ' · изм.' : ''}</span></div>
              {m.reply ? <button className="wpt-quote" onClick={() => { const q = chat.find((x) => x.id === m.reply); if (q) { atBottom.current = false; document.getElementById('wpt-m-' + q.id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }) } }}>{chat.find((x) => x.id === m.reply)?.n || 'сообщение'}: {String(chat.find((x) => x.id === m.reply)?.x || '').slice(0, 80)}</button> : null}
              <div id={'wpt-m-' + m.id} className="wpt-msg-text" onDoubleClick={() => setReply(m)}>{body(m)}</div>
              {m.react && Object.keys(m.react).length ? (
                <div className="wpt-msg-reacts">
                  {Object.entries(m.react).map(([e, list]) => <button key={e} onClick={() => onOp('react', m.id, { e, on: !(list || []).includes(me.pub) })}>{e} {(list || []).length}</button>)}
                </div>
              ) : null}
              <div className="wpt-msg-actions">
                <button onClick={() => { setReply(m); inputRef.current?.focus() }} title="Ответить"><Icon name="reply" size={14} /></button>
                <button onClick={() => setReactFor(reactFor === m.id ? '' : m.id)} title="Реакция"><Icon name="smile" size={14} /></button>
                {m.pub === me.pub ? <button onClick={() => { setEditing({ id: m.id, x: m.x || '' }); setReply(null) }} title="Изменить"><Icon name="edit" size={14} /></button> : null}
                {m.pub === me.pub || canMod ? <button onClick={() => onOp('del', m.id)} title="Удалить"><Icon name="trash" size={14} /></button> : null}
              </div>
              {reactFor === m.id ? (
                <div className="wpt-react-pick">
                  {REACTIONS.slice(0, 6).map((e) => <button key={e} onClick={() => { onOp('react', m.id, { e, on: !(m.react?.[e] || []).includes(me.pub) }); setReactFor('') }}>{e}</button>)}
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {typing.length ? <div className="wpt-typing">{typing.slice(0, 3).join(', ')} печатает…</div> : null}

      {reply ? (
        <div className="wpt-reply-bar">
          <Icon name="reply" size={15} /><span><b>{reply.n}:</b> {String(reply.x || '').slice(0, 90)}</span>
          <button className="icon" onClick={() => setReply(null)}><Icon name="close" size={15} /></button>
        </div>
      ) : null}
      {editing ? (
        <div className="wpt-reply-bar edit">
          <Icon name="edit" size={15} /><span>Редактирование сообщения</span>
          <button className="icon" onClick={() => { setEditing(null); setText('') }}><Icon name="close" size={15} /></button>
        </div>
      ) : null}

      {emoji || stickers ? (
        <div className="wpt-emoji-panel">
          {emoji ? EMOJI.map((e) => <button key={e} onClick={() => insert(e)}>{e}</button>) : STICKERS.map((e) => <button key={e} className="big" onClick={() => { onSend('sticker:' + e); setStickers(false) }}>{e}</button>)}
          <button className="wpt-gif-add" onClick={async () => {
            const u = window.prompt('Ссылка на GIF (https://…)')
            if (u) onSend('gif:' + u.trim())
            setEmoji(false); setStickers(false)
          }}>GIF по ссылке</button>
        </div>
      ) : null}

      <div className="wpt-composer">
        <button className="icon" onClick={() => { setEmoji((v) => !v); setStickers(false) }} title="Эмодзи"><Icon name="smile" size={20} /></button>
        <button className="icon" onClick={() => { setStickers((v) => !v); setEmoji(false) }} title="Стикеры"><Icon name="sticker" size={20} /></button>
        <button className="icon" onClick={() => setText((t) => t + '@')} title="Упоминание"><span className="wpt-at">@</span></button>
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          placeholder="Сообщение в комнату…"
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
          }}
        />
        <button className="wpt-send" onClick={submit} disabled={!text.trim()}><Icon name="send" size={19} /></button>
      </div>
    </aside>
  )
}

function renderText(text, onSeek, canPlay) {
  const out = []
  const re = /(@[\wА-Яа-яЁё-]+)|(https?:\/\/[^\s]+)|(\b\d{1,2}:\d{2}(?::\d{2})?\b)/g
  let last = 0
  let m
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[1]) out.push(<b key={m.index} className="wpt-mention">{m[1]}</b>)
    else if (m[2]) out.push(<a key={m.index} href={m[2]} target="_blank" rel="noreferrer">{m[2]}</a>)
    else if (m[3]) {
      const parts = m[3].split(':').map(Number)
      const sec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1]
      out.push(<button key={m.index} className="wpt-ts" onClick={() => onSeek?.(sec)} title={canPlay ? 'Перейти к моменту' : 'Перемотка у ведущего'}>{m[3]}</button>)
    }
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function MembersPanel({ me, members, pending, room, you, isOwner, isMod, amHost, voice, act, onClose, onInvite }) {
  const [sel, setSel] = useState('')
  const list = members || []
  return (
    <div className="wpt-drawer-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="wpt-drawer">
        <div className="wpt-drawer-top">
          <b>Участники <span>{list.length}/{room?.max || 30}</span></b>
          <button className="icon" onClick={onClose}><Icon name="close" size={20} /></button>
        </div>
        <button className="btn small wpt-invite-btn" onClick={onInvite}><Icon name="plus" size={17} /> Пригласить</button>

        {room?.voice ? (
          <div className="wpt-voice-box">
            <div className="wpt-voice-state">
              <span className={'wpt-voice-dot' + (voice.on ? ' on' : '')} />
              <b>{voice.on ? (voice.micOn ? 'Микрофон включён' : 'Микрофон выключен') : 'Голосовой чат'}</b>
              <span className="wpt-spacer" />
              <button className="btn small" onClick={() => (voice.on ? voice.stop() : voice.start())}>{voice.on ? 'Выйти' : 'Подключиться'}</button>
            </div>
            {voice.on ? (
              <div className="wpt-voice-actions">
                <button className={'wpt-pill' + (voice.micOn ? ' on' : '')} onClick={voice.toggleMic}><Icon name={voice.micOn ? 'mic' : 'mic-off'} size={16} /> {voice.micOn ? 'Микрофон' : 'Включить'}</button>
                <button className="wpt-pill" onClick={voice.muteAll}><Icon name="volume-off" size={16} /> Заглушить всех</button>
                <span className="muted small">P2P · {voice.peerCount} соедин.</span>
              </div>
            ) : null}
            {voice.error ? <div className="wpt-inline-err">{voice.error}</div> : null}
          </div>
        ) : null}

        {pending.length ? (
          <>
            <div className="section-title">Заявки</div>
            {pending.map((p) => (
              <div key={p.pub} className="wpt-member-row">
                <Ava av={p.av} name={p.name} size={34} sk={me.sk} />
                <div className="wpt-member-main"><b>{p.name || 'Участник'}</b><small>просит доступ</small></div>
                <button className="btn small" onClick={() => act('approve', { pub: p.pub })}>Пустить</button>
                <button className="wpt-mini del" onClick={() => act('deny', { pub: p.pub })}>×</button>
              </div>
            ))}
          </>
        ) : null}

        <div className="section-title">В комнате</div>
        {list.map((m) => {
          const speaking = voice.speaking?.[m.pub]
          return (
            <div key={m.pub} className={'wpt-member-row' + (speaking ? ' speaking' : '') + (m.pub === me.pub ? ' me' : '')}>
              <Ava av={m.av} name={m.name} size={36} sk={me.sk} />
              <div className="wpt-member-main">
                <b>{m.name || 'Участник'}{m.pub === me.pub ? ' · я' : ''}</b>
                <small>
                  {m.role === 'owner' ? 'владелец' : m.role === 'mod' ? 'модератор' : 'участник'}
                  {amHost && m.pub === me.pub ? ' · ведущий' : (room?.mode === 'free' ? '' : '')}
                  {m.mic ? ' · микрофон' : ''}
                  {m.online ? '' : ' · офлайн'}
                </small>
              </div>
              {m.hand ? <span className="wpt-hand" title="Поднял руку">✋</span> : null}
              {m.mic ? <Icon name="mic" size={16} /> : null}
              {speaking ? <span className="wpt-speaking" /> : null}
              {voice.on && m.pub !== me.pub ? (
                <input className="wpt-member-vol" type="range" min={0} max={1} step={0.05} value={voice.volumes?.[m.pub] ?? 1} onChange={(e) => voice.setVolume(m.pub, Number(e.target.value))} title="Громкость" />
              ) : null}
              {m.pub !== me.pub && (isMod || isOwner) ? (
                <button className="wpt-mini" onClick={() => setSel(sel === m.pub ? '' : m.pub)}>⋯</button>
              ) : null}
              {sel === m.pub ? (
                <div className="wpt-member-menu">
                  {isOwner && m.pub !== room.owner ? <button onClick={() => { act('role', { pub: m.pub, role: m.role === 'mod' ? 'member' : 'mod' }); setSel('') }}>{m.role === 'mod' ? 'Снять модератора' : 'Сделать модератором'}</button> : null}
                  {(amHost || isOwner) && m.pub !== me.pub ? <button onClick={() => { act('host', { pub: m.pub }); setSel('') }}>Передать ведущего</button> : null}
                  {(amHost || isOwner) && m.pub !== me.pub ? <button onClick={() => { act('grant', { pub: m.pub, minutes: 30 }); setSel('') }}>Разрешить управление</button> : null}
                  <button onClick={() => { act('chatban', { pub: m.pub, on: !m.chatban }); setSel('') }}>{m.chatban ? 'Разрешить чат' : 'Запретить чат'}</button>
                  <button onClick={() => { if (confirm('Удалить участника?')) { act('kick', { pub: m.pub }); setSel('') } }}>Удалить</button>
                  <button className="danger" onClick={() => { if (confirm('Заблокировать вход?')) { act('ban', { pub: m.pub }); setSel('') } }}>Заблокировать</button>
                  {isOwner ? <button className="danger" onClick={() => { if (confirm('Передать владение комнатой? Это необратимо.')) { act('transfer', { pub: m.pub }); setSel('') } }}>Передать владение</button> : null}
                </div>
              ) : null}
            </div>
          )
        })}

        <div className="wpt-drawer-tip"><Icon name="shield" size={16} /><span>Роли и права проверяются сервером при каждом действии.</span></div>
      </div>
    </div>
  )
}

function SettingsSheet({ me, room, canEdit, isOwner, onClose, act, onLeave, onInvite, flash }) {
  const [form, setForm] = useState({
    title: room?.title || '', des: room?.des || '',
    access: room?.access || 'private', max: room?.max || 12,
    mode: room?.mode || 'host', voice: !!room?.voice, chat: !!room?.chat,
    listed: !!room?.listed, password: '', inviteUses: room?.invMax || 0,
    perms: { add: room?.perms?.add !== false, control: !!room?.perms?.control, chat: room?.perms?.chat !== false, approve: !!room?.perms?.approve }
  })
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  const setPerm = (k, v) => setForm((f) => ({ ...f, perms: { ...f.perms, [k]: v } }))

  async function save() {
    setBusy(true)
    const patch = {
      title: form.title, des: form.des,
      access: form.access, max: Number(form.max), mode: form.mode,
      voice: form.voice, chat: form.chat, listed: form.listed,
      perms: form.perms, inviteUses: Number(form.inviteUses)
    }
    if (form.password.trim()) patch.password = form.password.trim()
    const d = await act('settings', { patch })
    setBusy(false)
    if (d) { flash('Настройки сохранены'); onClose() }
  }

  return (
    <Sheet title="Комната" onClose={onClose}
      actions={canEdit ? <><button className="btn ghost" onClick={onClose}>Отмена</button><button className="btn" disabled={busy} onClick={save}>{busy ? 'Сохраняю…' : 'Сохранить'}</button></> : <button className="btn ghost" onClick={onClose}>Закрыть</button>}>
      <label className="wpt-field"><span>Название</span><input value={form.title} maxLength={60} disabled={!canEdit} onChange={(e) => set('title', e.target.value)} /></label>
      <label className="wpt-field"><span>Описание</span><textarea rows={2} maxLength={240} value={form.des} disabled={!canEdit} onChange={(e) => set('des', e.target.value)} /></label>

      {isOwner ? (
        <>
          <div className="wpt-field"><span>Доступ</span>
            <div className="wpt-seg">
              {[['private', 'Приватная'], ['invite', 'По ссылке'], ['public', 'Публичная']].map(([v, l]) => <button key={v} className={form.access === v ? 'on' : ''} onClick={() => set('access', v)}>{l}</button>)}
            </div>
          </div>
          <div className="wpt-form-2">
            <label className="wpt-field"><span>Пароль</span><input type="password" value={form.password} placeholder="оставить" onChange={(e) => set('password', e.target.value)} /></label>
            <label className="wpt-field"><span>Участников</span><input type="number" min={2} max={30} value={form.max} onChange={(e) => set('max', Number(e.target.value))} /></label>
          </div>
          <div className="wpt-field"><span>Управление</span>
            <div className="wpt-seg">
              <button className={form.mode === 'host' ? 'on' : ''} onClick={() => set('mode', 'host')}>Ведущий</button>
              <button className={form.mode === 'free' ? 'on' : ''} onClick={() => set('mode', 'free')}>Все</button>
            </div>
          </div>
          <div className="wpt-toggles">
            <label className="wpt-check"><input type="checkbox" checked={form.voice} onChange={(e) => set('voice', e.target.checked)} /><span>Голосовой чат</span></label>
            <label className="wpt-check"><input type="checkbox" checked={form.chat} onChange={(e) => set('chat', e.target.checked)} /><span>Чат</span></label>
            <label className="wpt-check"><input type="checkbox" checked={form.perms.add} onChange={(e) => setPerm('add', e.target.checked)} /><span>Участники добавляют видео</span></label>
            <label className="wpt-check"><input type="checkbox" checked={form.perms.control} onChange={(e) => setPerm('control', e.target.checked)} /><span>Свободное управление</span></label>
            <label className="wpt-check"><input type="checkbox" checked={form.perms.chat} onChange={(e) => setPerm('chat', e.target.checked)} /><span>Участники пишут в чат</span></label>
            <label className="wpt-check"><input type="checkbox" checked={form.perms.approve} onChange={(e) => setPerm('approve', e.target.checked)} /><span>Одобрять заявки</span></label>
            {form.access === 'public' ? <label className="wpt-check"><input type="checkbox" checked={form.listed} onChange={(e) => set('listed', e.target.checked)} /><span>В каталоге</span></label> : null}
          </div>
          <label className="wpt-field"><span>Лимит входов по ссылке</span><input type="number" min={0} max={1000} value={form.inviteUses} onChange={(e) => set('inviteUses', Number(e.target.value))} /></label>
        </>
      ) : null}

      <button className="btn ghost" onClick={onInvite}><Icon name="copy" size={17} /> Ссылка-приглашение</button>
      {isOwner ? <button className="btn danger" onClick={async () => { if (confirm('Закрыть комнату для всех?')) { await act('close'); onLeave() } }}>Закрыть комнату</button> : null}
      <button className="btn ghost" onClick={() => { if (confirm('Выйти из комнаты? Вернуться можно по ссылке.')) onLeave() }}>Покинуть комнату</button>
    </Sheet>
  )
}

function InviteSheet({ room, me, contacts, onClose, onNew, isOwner, flash }) {
  const link = room?.invite ? roomLink(room.id, room.invite) : roomLink(room.id, '')
  return (
    <Sheet title="Пригласить" onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Закрыть</button><button className="btn" onClick={() => { copyText(link); flash('Ссылка скопирована') }}>Скопировать</button></>}>
      <div className="wpt-invite-link"><input readOnly value={link} onFocus={(e) => e.target.select()} /></div>
      <div className="wpt-invite-meta">
        <span>{room?.access === 'public' ? 'публичная комната' : 'вход по ссылке'}</span>
        {room?.invMax ? <span>{room.invUse || 0} / {room.invMax} входов</span> : <span>без лимита</span>}
      </div>
      <button className="btn ghost" onClick={async () => {
        if (navigator.share) { try { await navigator.share({ title: room?.title || 'Watch Party', text: 'Смотрим вместе в CornGram', url: link }) } catch {} }
        else { copyText(link); flash('Ссылка скопирована') }
      }}>Поделиться</button>
      {isOwner ? <button className="btn ghost" onClick={onNew}><Icon name="refresh" size={17} /> Новая ссылка (старая перестанет работать)</button> : null}

      {contacts?.length ? (
        <>
          <div className="section-title">Контакты</div>
          <div className="wpt-contact-list">
            {contacts.slice(0, 40).map((c) => {
              const pub = Array.isArray(c) ? c[0] : c.pub
              const name = Array.isArray(c) ? c[1] : c.name
              const av = Array.isArray(c) ? null : c.av
              return (
                <button key={pub} className="wpt-contact" onClick={() => { copyText(link); flash('Ссылка скопирована — отправь ' + (name || 'контакту')) }}>
                  <Ava av={av} name={name} size={32} sk={me.sk} />
                  <span>{name || pub.slice(0, 10)}</span>
                  <Icon name="copy" size={15} />
                </button>
              )
            })}
          </div>
        </>
      ) : null}
      <p className="muted small">Ссылка не содержит пароль. Для приватной комнаты пароль передай отдельно.</p>
    </Sheet>
  )
}

function CreatePoll({ onClose, onCreate }) {
  const [q, setQ] = useState('')
  const [opts, setOpts] = useState(['', ''])
  return (
    <Sheet title="Быстрый опрос" onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Отмена</button><button className="btn" disabled={!q.trim() || opts.filter((x) => x.trim()).length < 2} onClick={() => onCreate(q.trim(), opts.map((x) => x.trim()).filter(Boolean))}>Создать</button></>}>
      <label className="wpt-field"><span>Вопрос</span><input value={q} maxLength={140} onChange={(e) => setQ(e.target.value)} placeholder="Что смотрим дальше?" autoFocus /></label>
      {opts.map((o, i) => (
        <label key={i} className="wpt-field"><span>Вариант {i + 1}</span><input value={o} maxLength={60} onChange={(e) => setOpts((a) => a.map((x, j) => (j === i ? e.target.value : x)))} /></label>
      ))}
      {opts.length < 6 ? <button className="btn ghost small" onClick={() => setOpts((a) => [...a, ''])}>+ вариант</button> : null}
    </Sheet>
  )
}

function probeVideo(file) {
  return new Promise((resolve) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    let done = false
    const finish = (dur) => { if (!done) { done = true; try { URL.revokeObjectURL(v.src) } catch {}; resolve(dur) } }
    v.onloadedmetadata = () => finish(Number(v.duration) || 0)
    v.onerror = () => finish(0)
    v.src = URL.createObjectURL(file)
    setTimeout(() => finish(0), 9000)
  })
}

function AddVideo({ me, canPlay, canAdd, onClose, onAdd, flash }) {
  const [tab, setTab] = useState('link')
  const [url, setUrl] = useState('')
  const [parsed, setParsed] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(null)
  const [library, setLibrary] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ms.watch.library') || '[]') || [] } catch { return [] }
  })

  function parse() {
    const p = parseVideo(url)
    if (!p) { setErr('Не понял ссылку. Проверь адрес видео.'); setParsed(null); return }
    setParsed(p)
    setErr('')
  }

  async function add(it, target) {
    setBusy(true)
    const ok = await onAdd(it, target)
    setBusy(false)
    if (ok) onClose()
  }

  async function pickFile(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (!/^video\//i.test(f.type) && !/\.(mp4|webm|mov|m4v|ogv)$/i.test(f.name)) { setErr('Выбери видеофайл'); return }
    setFile(f)
    setErr('')
    setProgress(null)
  }

  async function upload() {
    if (!file) return
    setUploading(true)
    setErr('')
    const started = Date.now()
    const localUrl = URL.createObjectURL(file)
    try {
      const dur = await probeVideo(file)
      const up = await uploadEncrypted(file, me.sk, (p) => setProgress({ ...p, sec: (Date.now() - started) / 1000 }))
      prime(up.path, localUrl)
      storeBlob(up.path, file)
      const item = {
        id: 'up' + Date.now().toString(36),
        src: 'upload',
        url: '',
        title: file.name.replace(/\.[a-z0-9]+$/i, ''),
        media: { path: up.path, k: up.k, mime: file.type || 'video/mp4', size: file.size, dur },
        by: me.pub, byName: me.name
      }
      const next = [{ ...item, at: Date.now() }, ...library].slice(0, 30)
      setLibrary(next)
      try { localStorage.setItem('ms.watch.library', JSON.stringify(next)) } catch {}
      setUploading(false)
      await add(item, canPlay ? 'now' : 'queue')
    } catch (e) {
      setUploading(false)
      setErr('Загрузка не удалась: ' + (e.message || 'проверь соединение'))
    }
  }

  return (
    <Sheet title="Добавить видео" wide onClose={onClose}>
      <div className="wpt-tabs">
        <button className={tab === 'link' ? 'on' : ''} onClick={() => setTab('link')}>Ссылка</button>
        <button className={tab === 'upload' ? 'on' : ''} onClick={() => setTab('upload')}>Своё видео</button>
        <button className={tab === 'library' ? 'on' : ''} onClick={() => setTab('library')}>Библиотека</button>
      </div>

      {tab === 'link' ? (
        <div className="wpt-add">
          <label className="wpt-field"><span>Ссылка на видео или сайт</span>
            <input value={url} onChange={(e) => { setUrl(e.target.value); setParsed(null); setErr('') }} placeholder="https://youtube.com/watch?v=…" autoFocus onKeyDown={(e) => { if (e.key === 'Enter') parse() }} />
          </label>
          <button className="btn ghost" onClick={parse}>Определить источник</button>
          {err ? <div className="wpt-inline-err">{err}</div> : null}
          {parsed ? (
            <div className="wpt-preview">
              <div className="wpt-preview-art"><Icon name={parsed.api === 'video' ? 'circle-video' : parsed.api === 'web' ? 'globe' : 'play'} size={28} /></div>
              <div><b>{parsed.title}</b><small>{srcName[parsed.src] || parsed.src} · {parsed.note}</small></div>
            </div>
          ) : null}
          {parsed ? (
            <div className="wpt-add-actions">
              {canPlay ? <button className="btn" disabled={busy} onClick={() => add({ id: parsed.src + ':' + parsed.id, src: parsed.src, url: parsed.url, title: parsed.title, by: me.pub, byName: me.name }, 'now')}>Включить сейчас</button> : null}
              {canAdd ? <button className="btn ghost" disabled={busy} onClick={() => add({ id: parsed.src + ':' + parsed.id, src: parsed.src, url: parsed.url, title: parsed.title, by: me.pub, byName: me.name }, 'queue')}>В очередь</button> : null}
              {parsed.api === 'web' ? <button className="btn ghost" disabled={busy} onClick={() => add({ url: parsed.url, title: parsed.title }, 'browser')}>Открыть в браузере</button> : null}
            </div>
          ) : <p className="muted small">YouTube, Vimeo, RUTUBE, VK Видео, OK, Twitch, Dailymotion, прямые MP4/HLS. Сайт можно открыть во встроенном браузере.</p>}
        </div>
      ) : null}

      {tab === 'upload' ? (
        <div className="wpt-add">
          <label className="wpt-upload-drop">
            <Icon name="video" size={32} />
            <b>{file ? file.name : 'Выбери видео с устройства'}</b>
            <span>{file ? humanSize(file.size) : 'MP4, WebM, MOV · большие файлы поддерживаются'}</span>
            <input type="file" accept="video/*" onChange={pickFile} hidden />
          </label>
          {progress ? (
            <div className="wpt-progress">
              <div className="wpt-progress-bar"><span style={{ width: Math.round((progress.p || 0) * 100) + '%' }} /></div>
              <div className="wpt-progress-meta">
                <span>{progress.phase === 'encrypt' ? 'Шифрую' : progress.phase === 'upload' ? 'Загружаю' : 'Готово'} · {Math.round((progress.p || 0) * 100)}%</span>
                {progress.bps ? <span>{humanSize(progress.bps)}/с</span> : null}
                {progress.sec ? <span>{Math.round(progress.sec)} с</span> : null}
              </div>
            </div>
          ) : null}
          {err ? <div className="wpt-inline-err">{err}</div> : null}
          <button className="btn" disabled={!file || uploading} onClick={upload}>{uploading ? 'Загружаю…' : canPlay ? 'Загрузить и включить' : 'Загрузить в очередь'}</button>
          <p className="muted small">Файл шифруется на устройстве. После загрузки его можно открыть в любой своей комнате из библиотеки. Если связь прервётся — нажми «Загрузить» ещё раз.</p>
        </div>
      ) : null}

      {tab === 'library' ? (
        <div className="wpt-add">
          {library.length === 0 ? <p className="muted">Здесь появятся загруженные видео.</p> : null}
          {library.map((it) => (
            <div key={it.id} className="wpt-lib-row">
              <div className="wpt-lib-ico"><Icon name="circle-video" size={22} /></div>
              <div><b>{it.title}</b><small>{humanSize(it.media?.size)} {it.media?.dur ? '· ' + fmtClock(it.media.dur) : ''}</small></div>
              {canPlay ? <button className="btn small" onClick={() => add(it, 'now')}>Включить</button> : null}
              {canAdd ? <button className="btn small ghost" onClick={() => add(it, 'queue')}>В очередь</button> : null}
              <button className="wpt-mini del" onClick={() => {
                const next = library.filter((x) => x.id !== it.id)
                setLibrary(next)
                try { localStorage.setItem('ms.watch.library', JSON.stringify(next)) } catch {}
              }}>×</button>
            </div>
          ))}
        </div>
      ) : null}
    </Sheet>
  )
}

function BrowserPane({ room, state, canPlay, act, me, flash, onClose }) {
  const initial = state?.browser?.url || ''
  const [addr, setAddr] = useState(initial)
  const [frame, setFrame] = useState(initial || '')
  const [nav, setNav] = useState(() => ({ list: initial ? [initial] : [], i: initial ? 0 : -1 }))
  const hist = nav.list
  const idx = nav.i
  const [loading, setLoading] = useState(false)
  const [key, setKey] = useState(0)
  const syncMode = state?.browser?.mode || 'follow'

  useEffect(() => {
    const u = state?.browser?.url
    if (!u) return
    if (syncMode === 'follow' || !canPlay) {
      setAddr(u)
      setFrame(u)
      setNav((n) => {
        if (n.list[n.i] === u) return n
        const list = [...n.list.slice(0, n.i + 1), u].slice(-40)
        return { list, i: list.length - 1 }
      })
    }
  }, [state?.browser?.url, syncMode, canPlay])

  function go(raw, broadcast = true) {
    let u = normalizeAddress(raw)
    if (!u) {
      const q = String(raw || '').trim()
      if (!q) return
      u = searchUrl('google', q)
    }
    if (!/^https?:\/\//i.test(u)) { flash('Можно открывать только http(s)-сайты'); return }
    setAddr(u)
    setFrame(u)
    setLoading(true)
    setKey((k) => k + 1)
    setNav((n) => {
      const list = [...n.list.slice(0, n.i + 1), u].slice(-40)
      return { list, i: list.length - 1 }
    })
    if (broadcast && canPlay && syncMode === 'follow') act('browser', { url: u, mode: 'follow' })
  }

  function back() {
    const n = idx - 1
    if (n < 0) return
    const u = hist[n]
    setNav({ list: hist, i: n })
    setAddr(u); setFrame(u); setLoading(true); setKey((k) => k + 1)
    if (canPlay && syncMode === 'follow') act('browser', { url: u, mode: 'follow' })
  }
  function fwd() {
    const n = idx + 1
    if (n >= hist.length) return
    const u = hist[n]
    setNav({ list: hist, i: n })
    setAddr(u); setFrame(u); setLoading(true); setKey((k) => k + 1)
    if (canPlay && syncMode === 'follow') act('browser', { url: u, mode: 'follow' })
  }
  function reload() { setLoading(true); setKey((k) => k + 1) }

  return (
    <div className="wpt-browser">
      <div className="wpt-browser-bar">
        <button className="icon" onClick={back} disabled={idx <= 0}><Icon name="back" size={18} /></button>
        <button className="icon" onClick={fwd} disabled={idx >= hist.length - 1}><Icon name="forward" size={18} /></button>
        <button className="icon" onClick={reload}><Icon name="refresh" size={18} /></button>
        <input
          value={addr}
          onChange={(e) => setAddr(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') go(addr) }}
          placeholder="Адрес сайта или поисковый запрос"
        />
        <button className="btn small" onClick={() => go(addr)}>Открыть</button>
        {canPlay ? (
          <button className={'wpt-mini' + (syncMode === 'follow' ? ' on' : '')} onClick={() => act('browser', { url: frame, mode: syncMode === 'follow' ? 'free' : 'follow' })}>
            {syncMode === 'follow' ? 'вместе' : 'свободно'}
          </button>
        ) : <span className="wpt-mini">{syncMode === 'follow' ? 'за ведущим' : 'свободно'}</span>}
        <button className="icon" onClick={onClose}><Icon name="close" size={18} /></button>
      </div>
      <div className="wpt-browser-search">
        <button onClick={() => go(searchUrl('google', addr), true)}>Google</button>
        <button onClick={() => go(searchUrl('yandex', addr), true)}>Яндекс</button>
        <span className="wpt-browser-hint">Многие сайты запрещают встраивание — тогда открой их отдельно.</span>
      </div>
      <div className="wpt-browser-frame">
        {loading ? <div className="wpt-browser-load"><span className="wpt-spin" />Загружаю сайт…</div> : null}
        {frame ? (
          <iframe
            key={key}
            src={frame}
            title="Совместный браузер"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
            onLoad={() => setLoading(false)}
          />
        ) : (
          <div className="wpt-browser-start">
            <Icon name="globe" size={42} />
            <b>Введи адрес сайта</b>
            <span>Можно открыть любую http(s)-страницу. Многие сайты запрещают встраивание — тогда открой их отдельно.</span>
            <div>
              <button className="btn small ghost" onClick={() => go('https://example.com', true)}>example.com</button>
              <button className="btn small ghost" onClick={() => go('https://ru.wikipedia.org', true)}>Википедия</button>
            </div>
          </div>
        )}
      </div>
      <div className="wpt-browser-note">
        <Icon name="shield" size={16} />
        <span>Страница изолирована от мессенджера. Пароли и cookies других участников не передаются. Синхронизация переходов работает только для этого адреса; управление видео внутри чужого сайта зависит от его защиты.</span>
      </div>
    </div>
  )
}
