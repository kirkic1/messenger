import { useEffect, useRef, useState } from 'react'
import Icon from './Icons'
import { WORKER } from './push'

const fmt = (s) => {
  s = Math.max(0, Math.floor(s || 0))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

export default function Music({ playlists, onPlaylists }) {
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
  const [newName, setNewName] = useState('')
  const [pickFor, setPickFor] = useState(null)
  const [ytReady, setYtReady] = useState(false)
  const audioRef = useRef(null)
  const ytRef = useRef(null)
  const idxRef = useRef(idx)
  const queueRef = useRef(queue)
  idxRef.current = idx
  queueRef.current = queue

  const cur = idx >= 0 ? queue[idx] : null
  const isYt = !!(cur && cur.yt)

  function goNext() {
    const i = idxRef.current, q2 = queueRef.current
    if (i >= 0 && i < q2.length - 1) setIdx(i + 1)
    else setPlaying(false)
  }
  function goPrev() { if (idxRef.current > 0) setIdx(idxRef.current - 1) }

  // Load the official YouTube IFrame API once.
  useEffect(() => {
    if (window.YT && window.YT.Player) { setYtReady(true); return }
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => { try { if (typeof prev === 'function') prev() } catch {} setYtReady(true) }
    if (!document.getElementById('yt-api')) {
      const s = document.createElement('script')
      s.id = 'yt-api'
      s.src = 'https://www.youtube.com/iframe_api'
      s.async = true
      document.head.appendChild(s)
    }
  }, [])

  // Create the hidden player.
  useEffect(() => {
    if (!ytReady || ytRef.current) return
    const el = document.getElementById('yt-holder')
    if (!el) return
    ytRef.current = new window.YT.Player('yt-holder', {
      width: '200', height: '200',
      playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1, modestbranding: 1, rel: 0, fs: 0 },
      events: {
        onStateChange: (e) => {
          const S = window.YT.PlayerState
          if (e.data === S.PLAYING) setPlaying(true)
          else if (e.data === S.PAUSED) setPlaying(false)
          else if (e.data === S.ENDED) goNext()
        },
        onError: () => goNext()
      }
    })
  }, [ytReady])

  // Load the current YouTube track (audio only, video stays hidden).
  useEffect(() => {
    const p = ytRef.current
    if (!p || !p.loadVideoById) return
    if (cur && cur.yt) {
      try { p.loadVideoById(cur.yt) } catch {}
      setPos(0)
    } else {
      try { p.stopVideo() } catch {}
    }
  }, [idx, queue, ytReady])

  // Plain audio element (custom files / links).
  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const onTime = () => setPos(a.currentTime)
    const onMeta = () => setDur(a.duration || 0)
    const onEnd = () => goNext()
    const onPlay = () => setPlaying(true)
    const onPause = () => setPlaying(false)
    a.addEventListener('timeupdate', onTime)
    a.addEventListener('loadedmetadata', onMeta)
    a.addEventListener('ended', onEnd)
    a.addEventListener('play', onPlay)
    a.addEventListener('pause', onPause)
    return () => {
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('loadedmetadata', onMeta)
      a.removeEventListener('ended', onEnd)
      a.removeEventListener('play', onPlay)
      a.removeEventListener('pause', onPause)
    }
  }, [idx, queue])

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    if (cur && cur.url && !cur.yt) { a.src = cur.url; a.currentTime = 0; a.play().catch(() => {}) }
    else { try { a.pause() } catch {}; a.removeAttribute('src') }
  }, [idx, queue])

  // Tick the progress for YouTube tracks.
  useEffect(() => {
    if (!playing || !isYt) return
    const t = setInterval(() => {
      const p = ytRef.current
      if (p && p.getCurrentTime) {
        setPos(p.getCurrentTime() || 0)
        setDur(p.getDuration() || 0)
      }
    }, 500)
    return () => clearInterval(t)
  }, [playing, isYt])

  function playList(list, start = 0) {
    const q2 = (list || []).filter((t) => t && (t.yt || t.url))
    if (!q2.length) return
    setQueue(q2)
    setIdx(start)
  }
  function toggle() {
    if (isYt) {
      const p = ytRef.current
      if (!p || !p.playVideo) return
      const st = p.getPlayerState && p.getPlayerState()
      if (st === window.YT.PlayerState.PLAYING) p.pauseVideo(); else p.playVideo()
      return
    }
    const a = audioRef.current
    if (!a || !cur) return
    if (a.paused) a.play().catch(() => {}); else a.pause()
  }
  function seek(e) {
    const frac = Number(e.target.value) / 1000
    if (isYt) {
      const p = ytRef.current
      if (p && p.seekTo && dur) p.seekTo(frac * dur, true)
      return
    }
    const a = audioRef.current
    if (a && dur) a.currentTime = frac * dur
  }

  async function search() {
    const term = q.trim()
    if (!term) return
    setBusy(true); setResults(null)
    try {
      const r = await fetch(WORKER + '/yt?term=' + encodeURIComponent(term))
      const d = await r.json()
      setResults((d.results || []).map((t) => ({ ...t, yt: t.yt || t.id })))
    } catch { setResults([]) }
    setBusy(false)
  }

  function createPlaylist() {
    const name = newName.trim()
    if (!name) return
    const id = 'p' + Date.now().toString(36)
    onPlaylists([...(playlists || []), { id, name, tracks: [] }])
    setNewName('')
    setOpenPl(id)
  }
  function addToPlaylist(plId, track) {
    onPlaylists((playlists || []).map((p) => (p.id === plId ? (p.tracks.some((t) => t.id === track.id) ? p : { ...p, tracks: [...p.tracks, track] }) : p)))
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

  return (
    <main className="music">
      <div className="music-head">
        <h2>Музыка</h2>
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
          <button className="link" onClick={() => setOpenPl(null)}>← Все плейлисты</button>
          <div className="music-pl-head">
            <b>{pl.name}</b>
            <button className="btn small" onClick={() => playList(pl.tracks)}>Слушать</button>
            <button className="icon" onClick={() => deletePlaylist(pl.id)} title="Удалить"><Icon name="trash" size={18} /></button>
          </div>
          {pl.tracks.length === 0 ? <p className="muted small">Плейлист пуст. Добавляй треки кнопкой «+».</p> : pl.tracks.map((t, i) => (
            <div key={t.id || i} className="music-row" onClick={() => playList(pl.tracks, i)}>
              <TrackCover t={t} />
              <div className="music-meta"><b>{t.title}</b><span className="muted small">{t.author || t.artist}</span></div>
              <button className="icon" onClick={(e) => { e.stopPropagation(); removeFromPlaylist(pl.id, t.id) }}><Icon name="close" size={16} /></button>
            </div>
          ))}
        </div>
      ) : results ? (
        <div className="music-section">
          {busy ? <p className="muted small">Ищу…</p> : results.length === 0 ? <p className="muted small">Ничего не найдено.</p> : results.map((t, i) => (
            <div key={t.id || i} className={'music-row' + (cur && cur.id === t.id ? ' on' : '')} onClick={() => playList(results, i)}>
              <TrackCover t={t} />
              <div className="music-meta"><b>{t.title}</b><span className="muted small">{t.author}{t.dur ? ' · ' + fmt(t.dur / 1000) : ''}</span></div>
              <button className="icon" onClick={(e) => { e.stopPropagation(); setPickFor(t) }} title="В плейлист"><Icon name="plus" size={18} /></button>
            </div>
          ))}
        </div>
      ) : (
        <div className="music-section">
          <div className="section-title">Плейлисты</div>
          <div className="music-pls">
            {(playlists || []).map((p) => (
              <button key={p.id} className="music-pl" onClick={() => setOpenPl(p.id)}>
                <div className="music-pl-cover"><Icon name="play" size={22} /></div>
                <span>{p.name}</span>
                <small className="muted">{p.tracks.length} трек.</small>
              </button>
            ))}
          </div>
          <div className="music-newpl">
            <input className="field" placeholder="Новый плейлист" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <button className="btn small" onClick={createPlaylist}>Создать</button>
          </div>
          {(!playlists || playlists.length === 0) && <p className="muted small">Найди треки через поиск и добавь их в плейлисты.</p>}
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
            <button className="link" onClick={() => showLyrics(cur)}>Текст песни</button>
            {cur.yt ? <button className="link" onClick={() => { try { window.open('https://www.youtube.com/watch?v=' + cur.yt, '_blank') } catch {} }}>Открыть на YouTube</button> : null}
          </div>
        </div>
      )}
      <audio ref={audioRef} preload="none" />
      <div id="yt-holder" className="yt-hidden" aria-hidden="true" />
    </main>
  )
}

function TrackCover({ t, small }) {
  const orig = t.thumb || t.cover || ''
  const [src, setSrc] = useState(orig)
  const [failed, setFailed] = useState(false)
  useEffect(() => { setSrc(orig); setFailed(false) }, [orig])
  const cls = 'music-cover' + (small ? ' small' : '')
  if (src && !failed) {
    return (
      <img
        className={cls}
        src={src}
        alt=""
        onError={() => {
          if (src.indexOf('mqdefault') >= 0) setSrc(src.replace('mqdefault', 'hqdefault'))
          else setFailed(true)
        }}
      />
    )
  }
  return <div className={cls + ' ph'}><Icon name="play" size={small ? 16 : 20} /></div>
}
