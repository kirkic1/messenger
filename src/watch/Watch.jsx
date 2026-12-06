import { useEffect, useMemo, useState } from 'react'
import Icon from '../Icons'
import { compressImage, uploadEncrypted } from '../media'
import Room from './Room'
import { ago, parseCover, parseRoomLink, deepLink, roomLink } from './source'
import { ApiError, Cover, Sheet, Spinner, ErrorBox, copyText, loadHistory, saveHistory, useFlash, watchApi } from './ui'

export default function Watch({ me, contacts }) {
  const [route, setRoute] = useState(() => deepLink())
  const [toast, flash] = useFlash()

  function open(id, invite) {
    if (!id) return
    setRoute({ id, invite: invite || '' })
    try {
      const u = new URL(location.href)
      u.searchParams.set('watch', id)
      if (invite) u.searchParams.set('i', invite)
      history.replaceState({}, '', u.toString())
    } catch {}
  }
  function exit() {
    setRoute(null)
    try {
      const u = new URL(location.href)
      u.searchParams.delete('watch')
      u.searchParams.delete('i')
      history.replaceState({}, '', u.toString())
    } catch {}
  }

  if (!me?.sk || !me?.pub) {
    return <main className="list"><div className="empty"><h2>Нужен вход</h2><p className="muted">Watch Party работает внутри аккаунта CornGram.</p></div></main>
  }

  return (
    <div className="wpt-root">
      {route ? (
        <Room me={me} contacts={contacts} roomId={route.id} inviteToken={route.invite} onExit={exit} flash={flash} />
      ) : (
        <Home me={me} onOpen={open} flash={flash} />
      )}
      {toast ? <div className="toast wpt-toast">{toast}</div> : null}
    </div>
  )
}

function Home({ me, onOpen, flash }) {
  const [rooms, setRooms] = useState(null)
  const [err, setErr] = useState('')
  const [create, setCreate] = useState(false)
  const [join, setJoin] = useState(false)
  const [joinText, setJoinText] = useState('')
  const [joinErr, setJoinErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(() => loadHistory())

  async function load() {
    setErr('')
    try {
      const d = await watchApi(me.sk, '/watch/list', {})
      setRooms(d)
      setHistory(loadHistory())
    } catch (e) {
      setErr(e.message || 'Не удалось загрузить комнаты')
    }
  }
  useEffect(() => { load() }, [me.sk])
  useEffect(() => {
    const t = setInterval(load, 45000)
    return () => clearInterval(t)
  }, [me.sk])

  function openLink() {
    const p = parseRoomLink(joinText)
    if (!p) { setJoinErr('Не понял ссылку. Вставь ссылку на комнату или её код.'); return }
    setJoin(false)
    setJoinText('')
    onOpen(p.id, p.invite)
  }

  const mine = rooms?.mine || []
  const publicRooms = rooms?.public || []
  const known = new Set([...mine.map((r) => r.id), ...publicRooms.map((r) => r.id)])
  const recent = history.filter((h) => !known.has(h.id)).slice(0, 8)

  return (
    <main className="list wpt-home">
      <div className="wpt-home-top">
        <div>
          <div className="wpt-eyebrow"><Icon name="circle-video" size={18} /> WATCH PARTY</div>
          <h1>Смотрим вместе</h1>
          <p className="muted">Комната, видео, голос и чат — внутри CornGram.</p>
        </div>
        <button className="btn wpt-create-btn" onClick={() => setCreate(true)}><Icon name="plus" size={18} /> Создать</button>
      </div>

      <div className="wpt-home-actions">
        <button className="wpt-action-card" onClick={() => { setJoin(true); setJoinErr('') }}>
          <span className="wpt-action-ico"><Icon name="key" size={21} /></span>
          <span><b>Войти по ссылке</b><small>приглашение или код комнаты</small></span>
        </button>
        <button className="wpt-action-card" onClick={load}>
          <span className="wpt-action-ico"><Icon name="refresh" size={21} /></span>
          <span><b>Обновить</b><small>список комнат и каталог</small></span>
        </button>
      </div>

      {!rooms && !err ? <Spinner label="Загружаю комнаты…" /> : null}
      {err ? <ErrorBox text={err} onRetry={load} /> : null}

      {mine.length ? (
        <>
          <div className="section-title">Мои комнаты</div>
          <div className="wpt-room-grid">
            {mine.map((r) => <RoomCard key={r.id} room={r} me={me} onOpen={() => onOpen(r.id)} />)}
          </div>
        </>
      ) : null}

      {publicRooms.length ? (
        <>
          <div className="section-title">Публичные комнаты</div>
          <div className="wpt-room-grid">
            {publicRooms.map((r) => <RoomCard key={r.id} room={r} me={me} onOpen={() => onOpen(r.id)} />)}
          </div>
        </>
      ) : null}

      {recent.length ? (
        <>
          <div className="section-title">Недавние</div>
          <div className="wpt-recent">
            {recent.map((r) => (
              <button key={r.id} className="wpt-recent-row" onClick={() => onOpen(r.id)}>
                <Cover cover={r.cover} title={r.title} size={38} sk={me.sk} />
                <span><b>{r.title}</b><small>{ago(r.at)}</small></span>
                <Icon name="forward" size={18} />
              </button>
            ))}
          </div>
        </>
      ) : null}

      {rooms && !mine.length && !publicRooms.length ? (
        <div className="wpt-empty">
          <div className="wpt-empty-art"><Icon name="circle-video" size={44} /></div>
          <h2>Пока ни одной комнаты</h2>
          <p className="muted">Создай комнату, отправь ссылку другу — и смотрите одно видео одновременно.</p>
          <button className="btn" onClick={() => setCreate(true)}>Создать комнату</button>
        </div>
      ) : null}

      <div className="wpt-tip">
        <Icon name="shield" size={18} />
        <span>Комната живёт на сервере: позиция, очередь и чат восстанавливаются после перезапуска приложения. Видео с внешних платформ синхронизируется в пределах их официальных API.</span>
      </div>

      {create ? (
        <CreateRoom
          me={me}
          onClose={() => setCreate(false)}
          onCreated={(d) => {
            setCreate(false)
            if (d?.room) saveHistory(d.room)
            onOpen(d.room.id, d.invite || '')
          }}
          flash={flash}
        />
      ) : null}

      {join ? (
        <Sheet title="Войти в комнату" onClose={() => setJoin(false)}
          actions={<><button className="btn ghost" onClick={() => setJoin(false)}>Отмена</button><button className="btn" onClick={openLink}>Войти</button></>}>
          <label className="wpt-field">
            <span>Ссылка или код комнаты</span>
            <input value={joinText} onChange={(e) => { setJoinText(e.target.value); setJoinErr('') }} placeholder="https://…?watch=abc&i=…" autoFocus />
          </label>
          {joinErr ? <div className="wpt-inline-err">{joinErr}</div> : null}
          <p className="muted small">Если комната приватная, ссылка должна содержать приглашение. Пароль спросим на следующем шаге.</p>
        </Sheet>
      ) : null}
    </main>
  )
}

function RoomCard({ room, me, onOpen }) {
  return (
    <button className="wpt-room-card" onClick={onOpen}>
      <Cover cover={room.cover} title={room.title} size={58} sk={me.sk} />
      <span className="wpt-room-card-main">
        <b>{room.title}</b>
        <small>{room.now ? room.now.title : room.des || 'видео ещё не выбрано'}</small>
        <span className="wpt-room-badges">
          <span className={'wpt-badge ' + room.access}>{room.access === 'public' ? 'публичная' : room.access === 'invite' ? 'по ссылке' : 'приватная'}</span>
          <span className="wpt-badge">{room.members || 1} участн.</span>
          {room.voice ? <span className="wpt-badge voice">голос</span> : null}
          {room.mode === 'free' ? <span className="wpt-badge">свободно</span> : <span className="wpt-badge">ведущий</span>}
        </span>
      </span>
      <Icon name="forward" size={19} />
    </button>
  )
}

function CreateRoom({ me, onClose, onCreated, flash }) {
  const [form, setForm] = useState({
    title: '', des: '', access: 'private', password: '', max: 12, mode: 'host',
    voice: true, chat: true, add: true, control: false, approve: false, listed: false,
    inviteUses: 0, cover: '', auto: true
  })
  const [coverUrl, setCoverUrl] = useState('')
  const [coverBusy, setCoverBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  async function pickCover(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setCoverBusy(true)
    setErr('')
    try {
      const c = await compressImage(f, 900, 0.8)
      const up = await uploadEncrypted(c.blob, me.sk)
      set('cover', JSON.stringify({ path: up.path, k: up.k, mime: c.blob.type || 'image/jpeg' }))
      setCoverUrl(URL.createObjectURL(c.blob))
    } catch {
      setErr('Не удалось загрузить обложку')
    } finally { setCoverBusy(false) }
  }

  async function submit() {
    if (!form.title.trim()) { setErr('Укажи название комнаты'); return }
    setBusy(true)
    setErr('')
    try {
      const d = await watchApi(me.sk, '/watch/create', {
        ...form,
        title: form.title.trim(),
        des: form.des.trim(),
        name: me.name,
        av: me.av ? JSON.stringify(me.av) : '',
        cover: form.cover
      })
      onCreated(d)
    } catch (e) {
      setErr(e.message || 'Не удалось создать комнату')
    } finally { setBusy(false) }
  }

  return (
    <Sheet title="Новая комната" wide onClose={onClose}
      headAction={<button className="btn small" disabled={busy || !form.title.trim()} onClick={submit}>{busy ? 'Создаю…' : 'Создать'}</button>}
      actions={<><button className="btn ghost" onClick={onClose}>Отмена</button><button className="btn" disabled={busy} onClick={submit}>{busy ? 'Создаю…' : 'Создать'}</button></>}>
      <div className="wpt-create">
        <div className="wpt-cover-edit">
          {coverUrl ? <img src={coverUrl} alt="" /> : <Cover cover={form.cover} title={form.title || 'WP'} size={92} sk={me.sk} />}
          <label className="btn small ghost wpt-cover-pick">
            {coverBusy ? 'Загрузка…' : 'Обложка'}
            <input type="file" accept="image/*" onChange={pickCover} hidden />
          </label>
        </div>

        <label className="wpt-field"><span>Название</span><input value={form.title} maxLength={60} onChange={(e) => set('title', e.target.value)} placeholder="Например: Вечер пятницы" autoFocus /></label>
        <label className="wpt-field"><span>Описание <i>необязательно</i></span><textarea value={form.des} maxLength={240} onChange={(e) => set('des', e.target.value)} placeholder="Что смотрим и почему" rows={2} /></label>

        <div className="wpt-field"><span>Доступ</span>
          <div className="wpt-seg">
            {[['private', 'Приватная'], ['invite', 'По ссылке'], ['public', 'Публичная']].map(([v, l]) => (
              <button key={v} type="button" className={form.access === v ? 'on' : ''} onClick={() => set('access', v)}>{l}</button>
            ))}
          </div>
        </div>

        <div className="wpt-form-2">
          <label className="wpt-field"><span>Пароль <i>необязательно</i></span><input type="password" value={form.password} maxLength={40} onChange={(e) => set('password', e.target.value)} placeholder="нет" /></label>
          <label className="wpt-field"><span>Участников</span><input type="number" min={2} max={30} value={form.max} onChange={(e) => set('max', Number(e.target.value))} /></label>
        </div>

        {form.access !== 'public' ? (
          <label className="wpt-field"><span>Лимит входов по ссылке <i>0 — без лимита</i></span>
            <input type="number" min={0} max={1000} value={form.inviteUses} onChange={(e) => set('inviteUses', Number(e.target.value))} />
          </label>
        ) : null}

        <div className="wpt-field"><span>Управление видео</span>
          <div className="wpt-seg">
            <button type="button" className={form.mode === 'host' ? 'on' : ''} onClick={() => set('mode', 'host')}>Ведущий</button>
            <button type="button" className={form.mode === 'free' ? 'on' : ''} onClick={() => set('mode', 'free')}>Все</button>
          </div>
        </div>

        <div className="wpt-toggles">
          <label className="wpt-check"><input type="checkbox" checked={form.voice} onChange={(e) => set('voice', e.target.checked)} /><span>Голосовой чат</span></label>
          <label className="wpt-check"><input type="checkbox" checked={form.chat} onChange={(e) => set('chat', e.target.checked)} /><span>Чат комнаты</span></label>
          <label className="wpt-check"><input type="checkbox" checked={form.add} onChange={(e) => set('add', e.target.checked)} /><span>Участники добавляют видео</span></label>
          <label className="wpt-check"><input type="checkbox" checked={form.control} onChange={(e) => set('control', e.target.checked)} /><span>Свободное управление в режиме «Все»</span></label>
          <label className="wpt-check"><input type="checkbox" checked={form.approve} onChange={(e) => set('approve', e.target.checked)} /><span>Одобрять заявки на вход</span></label>
          {form.access === 'public' ? <label className="wpt-check"><input type="checkbox" checked={form.listed} onChange={(e) => set('listed', e.target.checked)} /><span>Показывать в каталоге</span></label> : null}
        </div>

        {err ? <div className="wpt-inline-err">{err}</div> : null}
      </div>
    </Sheet>
  )
}
