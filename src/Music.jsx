import { useEffect, useRef, useState } from 'react'
import Icon from './Icons'
import { WORKER } from './push'
import { saveDownload, listDownloads, getDownloadBlob, removeDownload } from './musicStore'
import { Capacitor, registerPlugin } from '@capacitor/core'

const Notif = registerPlugin('Notif')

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
const canDownload = (t) => !!(t && (t.sc || t.yt))

async function thumbDataUrl(thumb) {
  try {
    if (!thumb) return ''
    const url = /ytimg\.com|sndcdn\.com/.test(thumb) ? WORKER + '/img?u=' + encodeURIComponent(thumb) : thumb
    const r = await fetch(url)
    if (!r.ok) return ''
    const b = await r.blob()
    if (b.size > 250000) return ''
    return await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result || ''); fr.onerror = () => res(''); fr.readAsDataURL(b) })
  } catch { return '' }
}

// Build a single playable file from a SoundCloud HLS stream (all via our worker).
async function fetchScBlob(sc) {
  const m = await (await fetch(WORKER + '/sc/stream?id=' + sc)).text()
  const lines = m.split('\n').map((l) => l.trim()).filter(Boolean)
  const mapLine = lines.find((l) => l.startsWith('#EXT-X-MAP'))
  const init = mapLine ? (mapLine.match(/URI="([^"]+)"/) || [])[1] : null
  const segs = lines.filter((l) => l.startsWith('http'))
  const parts = []
  if (init) { const r = await fetch(init); if (r.ok) parts.push(await r.blob()) }
  for (let i = 0; i < segs.length; i += 4) {
    const batch = await Promise.all(segs.slice(i, i + 4).map((u) => fetch(u).then((r) => (r.ok ? r.blob() : null)).catch(() => null)))
    for (const b of batch) if (b) parts.push(b)
  }
  return new Blob(parts, { type: 'audio/mp4' })
}

// Deezer has no CORS headers, but it supports JSONP. Used only when our worker
// is unavailable (for example the free daily quota is spent), so search still
// returns something instead of "ничего не найдено".
function deezerSearch(term) {
  return new Promise((resolve, reject) => {
    const cb = 'dz' + Date.now().toString(36) + Math.floor(Math.random() * 1e4)
    const s = document.createElement('script')
    const to = setTimeout(() => { cleanup(); reject(new Error('timeout')) }, 9000)
    function cleanup() { clearTimeout(to); try { delete window[cb] } catch {}; try { s.remove() } catch {} }
    window[cb] = (d) => {
      cleanup()
      const list = ((d && d.data) || []).filter((t) => t && t.preview).map((t) => ({
        id: 'dz' + t.id,
        url: t.preview,
        title: t.title || '',
        artist: (t.artist && t.artist.name) || '',
        dur: 30000,
        thumb: (t.album && (t.album.cover_medium || t.album.cover)) || '',
        preview: true
      }))
      resolve(list)
    }
    s.onerror = () => { cleanup(); reject(new Error('net')) }
    s.src = 'https://api.deezer.com/search?output=jsonp&limit=25&q=' + encodeURIComponent(term) + '&callback=' + cb
    document.head.appendChild(s)
  })
}

export default function Music({ playlists, onPlaylists, likes, onLikes }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState(null)
  const [busy, setBusy] = useState(false)
  const [searchErr, setSearchErr] = useState('')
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
  const [showDl, setShowDl] = useState(false)
  const [downloads, setDownloads] = useState([])
  const [artist, setArtist] = useState(null)
  const [artistTracks, setArtistTracks] = useState(null)
  const [artistBusy, setArtistBusy] = useState(false)
  const [shuffle, setShuffle] = useState(false)
  const [dlBusy, setDlBusy] = useState(null)
  const [newName, setNewName] = useState('')
  const [pickFor, setPickFor] = useState(null)
  const audioRef = useRef(null)
  const idxRef = useRef(idx)
  const queueRef = useRef(queue)
  const dlIdsRef = useRef(new Set())
  const urlsRef = useRef(new Map())
  idxRef.current = idx
  queueRef.current = queue

  const cur = idx >= 0 ? queue[idx] : null
  const liked = likes || []
  const isLiked = (t) => !!(t && liked.some((x) => x.id === t.id))
  const isDownloaded = (t) => !!(t && dlIdsRef.current.has(t.id))
  const inList = (t) => !!(t && (t.url || t.sc || t.yt))

  useEffect(() => {
    listDownloads().then((list) => { dlIdsRef.current = new Set(list.map((d) => d.id)); setDownloads(list) }).catch(() => {})
  }, [])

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
    const onErr = () => {
      const t = queueRef.current[idxRef.current]
      if (t && t.sc && !dlIdsRef.current.has(t.id)) return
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

  // Mirror the player into the Android shade. The WebView keeps playing, the
  // service only shows controls and forwards taps back as msAction events.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    if (!cur) { try { Notif.mediaStop().catch(() => {}) } catch {} ; return }
    const a = audioRef.current
    try {
      Notif.mediaUpdate({
        title: cur.title || cur.name || '',
        artist: cur.author || cur.artist || '',
        playing,
        position: Math.round((a?.currentTime || 0) * 1000),
        duration: Math.round((a?.duration || dur || 0) * 1000),
        art: cur.thumb || cur.cover || ''
      }).catch(() => {})
    } catch {}
  }, [cur && cur.id, playing, dur])

  useEffect(() => {
    const onAction = (e) => {
      try {
        const raw = e && e.detail !== undefined ? e.detail : e && e.data
        const d = typeof raw === 'string' ? JSON.parse(raw) : (raw || {})
        const a = audioRef.current
        if (!a) return
        if (d.action === 'media_play_pause') {
          if (a.paused) a.play().catch(() => {}); else a.pause()
        } else if (d.action === 'media_next') goNext()
        else if (d.action === 'media_prev') goPrev()
        else if (d.action === 'media_stop') {
          a.pause()
          try { Notif.mediaStop().catch(() => {}) } catch {}
        } else if (d.action === 'media_seek') {
          const s = Number(d.text)
          if (isFinite(s) && s >= 0) a.currentTime = s / 1000
        }
      } catch {}
    }
    window.addEventListener('msAction', onAction)
    return () => window.removeEventListener('msAction', onAction)
  }, [])

  useEffect(() => () => {
    if (!Capacitor.isNativePlatform()) return
    try { Notif.mediaStop().catch(() => {}) } catch {}
  }, [])

  async function getLocalUrl(id) {
    if (urlsRef.current.has(id)) return urlsRef.current.get(id)
    const blob = await getDownloadBlob(id)
    if (!blob) return null
    const url = URL.createObjectURL(blob)
    urlsRef.current.set(id, url)
    return url
  }

  async function streamUrl(t) {
    if (!t || !t.sc) return null
    const key = 'ms.sc.' + t.sc
    try {
      const c = JSON.parse(localStorage.getItem(key) || 'null')
      if (c && c.url && c.exp > Date.now() + 60000) return c.url
    } catch {}
    try {
      const r = await fetch(WORKER + '/sc/url?id=' + encodeURIComponent(t.sc))
      if (r.ok) {
        const d = await r.json()
        if (d.url) {
          try { localStorage.setItem(key, JSON.stringify({ url: d.url, exp: d.exp || Date.now() + 40 * 60 * 1000 })) } catch {}
          return d.url
        }
      }
    } catch {}
    // Fallback for an older worker build: it returns the manifest itself.
    return WORKER + '/sc/stream?id=' + encodeURIComponent(t.sc)
  }

  async function attachStream(a, t) {
    if (t.sc) {
      const src = await streamUrl(t)
      // hls.js is a large module used only for SoundCloud streams; load it on
      // demand instead of parsing it on every app start.
      let Hls = null
      try { ({ default: Hls } = await import('hls.js')) } catch {}
      if (Hls && Hls.isSupported()) {
        const hls = new Hls({ enableWorker: true })
        hls.loadSource(src)
        hls.attachMedia(a)
        hls.on(Hls.Events.MANIFEST_PARSED, () => { a.play().catch(() => {}) })
        hls.on(Hls.Events.ERROR, (e, data) => {
          if (data && data.fatal) {
            try { localStorage.removeItem('ms.sc.' + t.sc) } catch {}
            goNext()
          }
        })
        return { hls }
      }
      a.src = src
      a.play().catch(() => {})
      return {}
    }
    if (t.url) { a.src = t.url; a.currentTime = 0; a.play().catch(() => {}); return {} }
    return {}
  }

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const t = withUrl(cur)
    let hls = null
    let cancelled = false
    const run = async () => {
      try { a.pause() } catch {}
      try { a.removeAttribute('src'); a.load() } catch {}
      setPos(0); setDur(0)
      if (!t) return
      let local = null
      if (isDownloaded(t)) local = await getLocalUrl(t.id).catch(() => null)
      if (cancelled) return
      if (local) { a.src = local; a.play().catch(() => {}); return }
      const s = await attachStream(a, t)
      if (cancelled) { if (s && s.hls) { try { s.hls.destroy() } catch {} } return }
      hls = (s && s.hls) || null
    }
    run()
    return () => { cancelled = true; if (hls) { try { hls.destroy() } catch {} } }
  }, [idx, queue])

  function playList(list, start = 0) {
    let q2 = (list || []).map(withUrl).filter(inList)
    if (!q2.length) return
    if (shuffle) {
      const first = q2[start]
      const rest = q2.filter((_, i) => i !== start)
      for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]] }
      q2 = first ? [first, ...rest] : rest
      start = 0
    }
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

  async function downloadTrack(track) {
    const t = withUrl(track)
    if (!canDownload(t) || isDownloaded(t)) return
    setDlBusy(t.id)
    try {
      const blob = t.sc ? await fetchScBlob(t.sc) : await (async () => { const r = await fetch(t.url); if (!r.ok) throw new Error('x'); return await r.blob() })()
      if (!blob || !blob.size) throw new Error('empty')
      const art = await thumbDataUrl(t.thumb || t.cover)
      const meta = { id: t.id, sc: t.sc, yt: t.yt, title: t.title, artist: t.artist || t.author || '', dur: t.dur || 0, thumb: art || t.thumb || '', size: blob.size }
      await saveDownload(meta, blob)
      dlIdsRef.current = new Set([...dlIdsRef.current, t.id])
      setDownloads((list) => [meta, ...list.filter((x) => x.id !== t.id)])
    } catch {}
    setDlBusy(null)
  }
  async function dropDownload(id) {
    try { await removeDownload(id) } catch {}
    const u = urlsRef.current.get(id)
    if (u) { try { URL.revokeObjectURL(u) } catch {} urlsRef.current.delete(id) }
    dlIdsRef.current = new Set([...dlIdsRef.current].filter((x) => x !== id))
    setDownloads((list) => list.filter((x) => x.id !== id))
  }

  async function search() {
    const term = q.trim()
    if (!term) return
    setBusy(true); setResults(null); setSearchErr(''); setShowLikes(false); setShowDl(false); setOpenPl(null); setArtist(null)
    let workerErr = ''
    try {
      const r = await fetch(WORKER + '/sc/search?term=' + encodeURIComponent(term))
      if (r.ok) {
        const d = await r.json()
        setResults((d.results || []).map((t) => ({ ...t, thumb: t.art || t.thumb })))
        setBusy(false)
        return
      }
      workerErr = r.status === 429 ? 'Поиск временно перегружен' : 'Поиск недоступен (код ' + r.status + ')'
    } catch {
      workerErr = 'Нет связи с сервисом поиска'
    }
    // Fallback that does not touch our worker quota at all: Deezer previews.
    try {
      const dz = await deezerSearch(term)
      if (dz.length) {
        setResults(dz)
        setSearchErr(workerErr + ' — включил 30-секундные превью Deezer')
      } else {
        setResults([])
        setSearchErr(workerErr + ' — попробуй ещё раз через минуту')
      }
    } catch {
      setResults([])
      setSearchErr(workerErr + ' — проверь интернет и попробуй ещё раз')
    }
    setBusy(false)
  }
  function goHome() { setOpenPl(null); setShowLikes(false); setShowDl(false); setResults(null); setArtist(null); setArtistTracks(null); setBusy(false); setSearchErr('') }
  async function openArtist(name) {
    const n = String(name || '').trim()
    if (!n) return
    setArtist(n); setArtistTracks(null); setArtistBusy(true); setShowLikes(false); setShowDl(false); setOpenPl(null); setResults(null)
    try {
      const r = await fetch(WORKER + '/sc/search?term=' + encodeURIComponent(n))
      const d = await r.json()
      setArtistTracks((d.results || []).map((t) => ({ ...t, thumb: t.art || t.thumb })))
    } catch { setArtistTracks([]) }
    setArtistBusy(false)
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
  const back = !!(openPl || showLikes || showDl || results || artist)

  const TrackRow = (t, i, list, onRight) => (
    <div key={t.id || i} className={'music-row' + (cur && cur.id === t.id ? ' on' : '')} onClick={() => playList(list, i)}>
      <TrackCover t={t} />
      <div className="music-meta">
        <b>{t.title}</b>
        <span className="muted small">
          <span className="music-artist-link" onClick={(e) => { e.stopPropagation(); openArtist(t.author || t.artist) }}>{t.author || t.artist}</span>
          {t.dur ? ' · ' + fmt(t.dur / 1000) : ''}
        </span>
      </div>
      <button className={'icon like' + (isLiked(t) ? ' on' : '')} onClick={(e) => { e.stopPropagation(); toggleLike(t) }} title="В любимые">
        <Icon name={isLiked(t) ? 'heart-fill' : 'heart'} size={18} />
      </button>
      {canDownload(t) ? (
        <button className={'icon dl' + (isDownloaded(t) ? ' on' : '')} onClick={(e) => { e.stopPropagation(); if (isDownloaded(t)) dropDownload(t.id); else downloadTrack(t) }} title={isDownloaded(t) ? 'Удалить из скачанных' : 'Скачать'}>
          {dlBusy === t.id ? <span className="spinner" /> : <Icon name={isDownloaded(t) ? 'download-done' : 'download'} size={18} />}
        </button>
      ) : null}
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
            <h2>{openPl && pl ? pl.name : showLikes ? 'Любимые' : showDl ? 'Скачанные' : artist ? artist : 'Музыка'}</h2>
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
        ) : showDl ? (
          <div className="music-section">
            {downloads.length === 0 ? <p className="muted small">Пока ничего не скачано. Жми ⬇ у трека — он сохранится на телефон и будет играть без интернета.</p> : downloads.map((t, i) => TrackRow(t, i, downloads))}
          </div>
        ) : showLikes ? (
          <div className="music-section">
            {liked.length === 0 ? <p className="muted small">Пока пусто. Жми ♥ у трека, чтобы добавить в любимые.</p> : liked.map((t, i) => TrackRow(t, i, liked))}
          </div>
        ) : artist ? (
          <div className="music-section">
            <div className="music-artist-head">
              <div className="music-artist-avatar">
                {artistTracks && artistTracks[0] && artistTracks[0].avatar
                  ? <img src={WORKER + '/img?u=' + encodeURIComponent(artistTracks[0].avatar)} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} />
                  : <Icon name="user" size={26} />}
              </div>
              <div className="music-artist-info"><b>{artist}</b><span className="muted small">{artistTracks ? artistTracks.length + ' треков' : ''}</span></div>
              {artistTracks && artistTracks.length ? <button className="music-pill" onClick={() => playList(artistTracks)}><Icon name="play" size={16} /> Слушать</button> : null}
            </div>
            {artistBusy ? <p className="muted small">Ищу…</p> : (artistTracks || []).length === 0 ? <p className="muted small">Треки не найдены.</p> : artistTracks.map((t, i) => TrackRow(t, i, artistTracks))}
          </div>
        ) : results ? (
          <div className="music-section">
            {busy ? <p className="muted small">Ищу…</p>
              : results.length === 0 ? <p className="muted small">{searchErr || 'Ничего не найдено.'}</p>
              : <>
                  {searchErr ? <p className="muted small">{searchErr}</p> : null}
                  {results.map((t, i) => TrackRow(t, i, results))}
                </>}
          </div>
        ) : (
          <div className="music-section">
            <div className="music-pls">
              <button className="music-pl" onClick={() => setShowDl(true)}>
                <div className="music-pl-cover dl"><Icon name="download-done" size={22} /></div>
                <span>Скачанные</span>
                <small className="muted">{downloads.length} трек.</small>
              </button>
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
            {canDownload(cur) ? (
              <button className={'music-pill' + (isDownloaded(cur) ? ' on' : '')} onClick={() => { if (isDownloaded(cur)) dropDownload(cur.id); else downloadTrack(cur) }}>
                {dlBusy === cur.id ? <span className="spinner" /> : <Icon name={isDownloaded(cur) ? 'download-done' : 'download'} size={16} />} {isDownloaded(cur) ? 'Скачано' : 'Скачать'}
              </button>
            ) : null}
            <button className={'music-pill' + (shuffle ? ' on' : '')} onClick={() => setShuffle((v) => !v)}><Icon name="shuffle" size={16} /> Перемешать</button>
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
