import { useEffect, useRef, useState } from 'react'
import Hls from 'hls.js'
import Icon from './Icons'
import { WORKER } from './push'

const fmt = (s) => {
  s = Math.max(0, Math.floor(s || 0))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

// Route plain YouTube tracks through our worker (kept for old playlists).
const withUrl = (t) => {
  if (!t) return t
  if (t.url) return t
  if (t.yt) return { ...t, url: WORKER + '/yt/audio?id=' + encodeURIComponent(t.yt) }
  return t
}

export default function Music({ playlists, onPlaylists, likes, onLikes }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState(null)
  const [busy, setBusy] = useState(false)
  const [queue, setQueue] = useState([])
  const [idx, setIdx] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(0)
  const [dur, setDur] = useState(0)
  const [lyrics, setLyrics] = useState(null)
  const [lyricsFor, setLyricsFor] = useState(null)
  const [addOpen, setAddOpen] = useState(false)
  const [addUrl, setAddUrl] = useState('')
  const [addTitle, setAddTitle] = useState('')
  const [addArtist, setAddArtist] = useState('')
  const [openPl, setOpenPl] = useState(null)
  const [showLikes, setShowLikes] = useState(false)
  const [newName, setNewName] = useState('')
  const [pickFor, setPickFor] = useState(null)
  const audioRef = useRef(null)
  const idxRef = useRef(idx)
  const queueRef = useRef(queue)
  idxRef.current = idx
  queueRef.current = queue

  const cur = idx >= 0 ? queue[idx] : null
  const liked = likes || []
  const isLiked = (t) => !!(t && liked.some((x) => x.id === t.id))
  const inList = (t) => !!(t && (t.url || t.sc || t.yt))

  function goNext() {
    const i = idxRef.current, q2 = queueRef.current
    if (i >= 0 && i < q2.length - 1) setIdx(i + 1)
    else setPlaying(false)
  }
  function goPrev() { if (idxRef.current > 0) setIdx(idxRef.current - 1) }

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const onTime = () => setPos(a.currentTime)
    const onMeta = () => setDur(a.duration || 0)
    const onEnd = () => goNext()
    const onPlay = () => setPlaying(true)
    const onPause = () => setPlaying(false)
    // Skip a track that cannot be fetched (HLS errors are handled separately).
    const onErr = () => {
      const t = queueRef.current[idxRef.current]
      if (t && t.sc) return
      goNext()
    }
    a.addEventListener('timeupdate', onTime)
    a.addEventListener('loadedmetadata', onMeta)
    a.addEventListener('ended', onEnd)
    a.addEventListener('play', onPlay)
    a.addEventListener('pause', onPause)
    a.addEventListener('error', onErr)
    return () => {
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('loadedmetadata', onMeta)
      a.removeEventListener('ended', onEnd)
      a.removeEventListener('play', onPlay)
      a.removeEventListener('pause', onPause)
      a.removeEventListener('error', onErr)
    }
  }, [])

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const t = withUrl(cur)
    let hls = null
    if (t && t.sc) {
      try { a.pause() } catch {}
      try { a.removeAttribute('src'); a.load() } catch {}
      setPos(0); setDur(0)
      const src = WORKER + '/sc/stream?id=' + t.sc
      if (Hls.isSupported()) {
        hls = new Hls({ enableWorker: true })
        hls.loadSource(src)
        hls.attachMedia(a)
        hls.on(Hls.Events.MANIFEST_PARSED, () => { a.play().catch(() => {}) })
        hls.on(Hls.Events.ERROR, (e, data) => { if (data && data.fatal) goNext() })
      } else {
        a.src = src
        a.play().catch(() => {})
      }
    } else if (t && t.url) {
      a.src = t.url; a.currentTime = 0; setPos(0); setDur(0); a.play().catch(() => {})
    } else {
      try { a.pause() } catch {}
      a.removeAttribute('src')
    }
    return () => { if (hls) { try { hls.destroy() } catch {} } }
  }, [idx, queue])

  function playList(list, start = 0) {
    const q2 = (list || []).map(withUrl).filter(inList)
    if (!q2.length) return
    setQueue(q2)
    setIdx(start)
  }
  function toggle() {
    const a = audioRef.current
    if (!a || !cur) return
    if (a.paused) a.play().catch(() => {}); else a.pause()
  }
  function seek(e) {
    const a = audioRef.current
    if (a && dur) a.currentTime = (Number(e.target.value) / 1000) * dur
  }
  function toggleLike(track) {
    if (!track || !onLikes) return
    const t = withUrl(track)
    if (isLiked(t)) onLikes(liked.filter((x) => x.id !== t.id))
    else onLikes([t, ...liked])
  }

  async function search() {
    const term = q.trim()
    if (!term) return
    setBusy(true); setResults(null); setShowLikes(false); setOpenPl(null)
    try {
      const r = await fetch(WORKER + '/sc/search?term=' + encodeURIComponent(term))
      const d = await r.json()
      setResults((d.results || []).map((t) => ({ ...t, thumb: t.art || t.thumb })))
    } catch { setResults([]) }
    setBusy(false)
  }
  function goHome() { setOpenPl(null); setShowLikes(false); setResults(null); setBusy(false) }

  function createPlaylist() {
    const name = newName.trim()
    if (!name) return
    const id = 'p' + Date.now().toString(36)
    onPlaylists([...(playlists || []), { id, name, tracks: [] }])
    setNewName('')
    setOpenPl(id)
  }
  function addToPlaylist(plId, track) {
    const t = withUrl(track)
    onPlaylists((playlists || []).map((p) => (p.id === plId ? (p.tracks.some((x) => x.id === t.id) ? p : { ...p, tracks: [...p.tracks, t] }) : p)))
    setPickFor(null)
  }
  function removeFromPlaylist(plId, id) {
    onPlaylists((playlists || []).map((p) => (p.id === plId ? { ...p, tracks: p.tracks.filter((t) => t.id !== id) } : p)))
  }
  function deletePlaylist(plId) {
    onPlaylists((playlists || []).filter((p) => p.id !== plId))
    setOpenPl(null)
  }
  function addCustom() {
    const url = addUrl.trim()
    if (!url) return
    playList([{ id: 'c' + Date.now().toString(36), title: addTitle.trim() || 'Свой трек', artist: addArtist.trim() || 'Я', cover: '', url, dur: 0, custom: true }], 0)
    setAddOpen(false); setAddUrl(''); setAddTitle(''); setAddArtist('')
  }

  async function showLyrics(track) {
    if (!track) return
    setLyricsFor(track); setLyrics('…')
    try {
      const r = await fetch(WORKER + '/lyrics?artist=' + encodeURIComponent(track.artist || track.author || '') + '&title=' + encodeURIComponent(track.title || ''))
      if (!r.ok) { setLyrics(''); return }
      const d = await r.json()
      setLyrics(d.lyrics || '')
    } catch { setLyrics('') }
  }

  const pl = (playlists || []).find((p) => p.id === openPl) || null
  const back = !!(openPl || showLikes || results)

  const TrackRow = (t, i, list, onRight) => (
    <div key={t.id || i} className={'music-row' + (cur && cur.id === t.id ? ' on' : '')} onClick={() => playList(list, i)}>
      <TrackCover t={t} />
      <div className="music-meta">
        <b>{t.title}</b>
        <span className="muted small">{t.author || t.artist}{t.dur ? ' · ' + fmt(t.dur / 1000) : ''}</span>
      </div>
      <button className={'icon like' + (isLiked(t) ? ' on' : '')} onClick={(e) => { e.stopPropagation(); toggleLike(t) }} title="В любимые">
        <Icon name={isLiked(t) ? 'heart-fill' : 'heart'} size={18} />
      </button>
      {onRight ? onRight(t) : (
        <button className="icon" onClick={(e) => { e.stopPropagation(); setPickFor(t) }} title="В плейлист"><Icon name="plus" size={18} /></button>
      )}
    </div>
  )

  return (
    <main className="music">
      <div className="music-body">
        <div className="music-head">
          <div className="music-head-l">
            {back ? (
              <button className="icon music-back" onClick={goHome} title="Назад">
                <Icon name="chevron-down" size={22} style={{ transform: 'rotate(90deg)' }} />
              </button>
            ) : null}
            <h2>{openPl && pl ? pl.name : showLikes ? 'Любимые' : 'Музыка'}</h2>
          </div>
          <button className="icon" onClick={() => setAddOpen(true)} title="Добавить свой трек"><Icon name="plus" size={20} /></button>
        </div>

        <div className="music-search">
          <Icon name="search" size={18} />
          <input
            className="field"
            placeholder="Найти песню или исполнителя"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') search() }}
          />
          <button className="music-go" onClick={search}>Найти</button>
        </div>

        {openPl && pl ? (
          <div className="music-section">
            <div className="music-pl-head">
              <button className="btn small" onClick={() => playList(pl.tracks)}><Icon name="play" size={16} /> Слушать</button>
              <span className="grow" />
              <button className="icon" onClick={() => deletePlaylist(pl.id)} title="Удалить"><Icon name="trash" size={18} /></button>
            </div>
            {pl.tracks.length === 0 ? <p className="muted small">Плейлист пуст. Добавляй треки кнопкой «+».</p> : pl.tracks.map((t, i) => TrackRow(t, i, pl.tracks, (tt) => (
              <button className="icon" onClick={(e) => { e.stopPropagation(); removeFromPlaylist(pl.id, tt.id) }} title="Убрать"><Icon name="close" size={16} /></button>
            )))}
          </div>
        ) : showLikes ? (
          <div className="music-section">
            {liked.length === 0 ? <p className="muted small">Пока пусто. Жми ♥ у трека, чтобы добавить в любимые.</p> : liked.map((t, i) => TrackRow(t, i, liked))}
          </div>
        ) : results ? (
          <div className="music-section">
            {busy ? <p className="muted small">Ищу…</p> : results.length === 0 ? <p className="muted small">Ничего не найдено.</p> : results.map((t, i) => TrackRow(t, i, results))}
          </div>
        ) : (
          <div className="music-section">
            <div className="music-pls">
              <button className="music-pl" onClick={() => setShowLikes(true)}>
                <div className="music-pl-cover like"><Icon name="heart-fill" size={22} /></div>
                <span>Любимые</span>
                <small className="muted">{liked.length} трек.</small>
              </button>
              {(playlists || []).map((p) => (
                <button key={p.id} className="music-pl" onClick={() => setOpenPl(p.id)}>
                  <div className="music-pl-cover"><Icon name="play" size={22} /></div>
                  <span>{p.name}</span>
                  <small className="muted">{p.tracks.length} трек.</small>
                </button>
              ))}
            </div>
            <div className="section-title">Новый плейлист</div>
            <div className="music-newpl">
              <input className="field" placeholder="Название" value={newName} onChange={(e) => setNewName(e.target.value)} />
              <button className="btn small" onClick={createPlaylist}>Создать</button>
            </div>
          </div>
        )}
      </div>

      {cur && (
        <div className="music-player">
          <div className="music-p-row">
            <TrackCover t={cur} small />
            <div className="music-p-meta">
              <b>{cur.title}</b>
              <span className="muted small">{cur.author || cur.artist}</span>
              <div className="music-prog">
                <span className="music-times">{fmt(pos)}</span>
                <input className="music-seek" type="range" min="0" max="1000" value={dur ? Math.round((pos / dur) * 1000) : 0} onChange={seek} />
                <span className="music-times">{fmt(dur)}</span>
              </div>
            </div>
            <div className="music-p-actions">
              <button className="icon" onClick={goPrev} disabled={idx <= 0} title="Предыдущий"><Icon name="chevron-down" size={20} style={{ transform: 'rotate(90deg)' }} /></button>
              <button className="music-play" onClick={toggle} title={playing ? 'Пауза' : 'Играть'}>{playing ? <Icon name="pause" size={22} /> : <Icon name="play" size={22} />}</button>
              <button className="icon" onClick={goNext} disabled={idx >= queue.length - 1} title="Следующий"><Icon name="chevron-down" size={20} style={{ transform: 'rotate(-90deg)' }} /></button>
            </div>
          </div>
          <div className="music-p-sub">
            <button className={'music-pill' + (isLiked(cur) ? ' on' : '')} onClick={() => toggleLike(cur)}>
              <Icon name={isLiked(cur) ? 'heart-fill' : 'heart'} size={16} /> {isLiked(cur) ? 'В любимых' : 'В любимые'}
            </button>
            <button className="music-pill" onClick={() => showLyrics(cur)}><Icon name="transcribe" size={16} /> Текст песни</button>
          </div>
        </div>
      )}

      {pickFor && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setPickFor(null) }}>
          <div className="sheet">
            <h3>Добавить в плейлист</h3>
            {(playlists || []).length === 0 && <p className="muted small">Сначала создай плейлист.</p>}
            {(playlists || []).map((p) => (
              <button key={p.id} className="settings-row" onClick={() => addToPlaylist(p.id, pickFor)}><span>{p.name}</span><span className="settings-value">{p.tracks.length}</span></button>
            ))}
            <button className="link" onClick={() => setPickFor(null)}>Отмена</button>
          </div>
        </div>
      )}

      {addOpen && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setAddOpen(false) }}>
          <div className="sheet">
            <h3>Свой трек</h3>
            <p className="muted small">Выбери аудиофайл с устройства или вставь прямую ссылку на mp3/ogg.</p>
            <input className="field" type="file" accept="audio/*" onChange={(e) => {
              const f = e.target.files && e.target.files[0]
              if (!f) return
              const url = URL.createObjectURL(f)
              playList([{ id: 'f' + Date.now().toString(36), title: (addTitle.trim() || f.name.replace(/\.[^.]+$/, '')), artist: (addArtist.trim() || 'Файл'), cover: '', url, dur: 0, custom: true }], 0)
              setAddOpen(false); setAddTitle(''); setAddArtist('')
            }} />
            <input className="field" placeholder="…или https://…/track.mp3" value={addUrl} onChange={(e) => setAddUrl(e.target.value)} />
            <input className="field" placeholder="Название" value={addTitle} onChange={(e) => setAddTitle(e.target.value)} />
            <input className="field" placeholder="Исполнитель" value={addArtist} onChange={(e) => setAddArtist(e.target.value)} />
            <button className="btn wide" onClick={addCustom}>Добавить и включить</button>
            <button className="link" onClick={() => setAddOpen(false)}>Отмена</button>
          </div>
        </div>
      )}

      {lyricsFor && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setLyricsFor(null) }}>
          <div className="sheet">
            <h3>{lyricsFor.title}</h3>
            <p className="muted small">{lyricsFor.author || lyricsFor.artist}</p>
            <pre className="music-lyrics">{lyrics === '…' ? 'Загружаю…' : (lyrics || 'Текст не найден.')}</pre>
            <button className="link" onClick={() => setLyricsFor(null)}>Закрыть</button>
          </div>
        </div>
      )}

      <audio ref={audioRef} preload="none" />
    </main>
  )
}

function TrackCover({ t, small }) {
  const raw = t.thumb || t.cover || ''
  const [cur, setCur] = useState(raw)
  const [failed, setFailed] = useState(false)
  useEffect(() => { setCur(raw); setFailed(false) }, [raw])
  const src = /ytimg\.com|sndcdn\.com/.test(cur) ? WORKER + '/img?u=' + encodeURIComponent(cur) : cur
  const cls = 'music-cover' + (small ? ' small' : '')
  if (src && !failed) {
    return (
      <img
        className={cls}
        src={src}
        alt=""
        onError={() => {
          if (cur.indexOf('mqdefault') >= 0) setCur(cur.replace('mqdefault', 'hqdefault'))
          else setFailed(true)
        }}
      />
    )
  }
  return <div className={cls + ' ph'}><Icon name="note" size={small ? 18 : 20} /></div>
}
