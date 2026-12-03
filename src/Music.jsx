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
  const [pickFor, setPickFor] = useState(null) // track awaiting playlist choice
  const audioRef = useRef(null)

  const cur = idx >= 0 ? queue[idx] : null

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const onTime = () => setPos(a.currentTime)
    const onMeta = () => setDur(a.duration || 0)
    const onEnd = () => { if (idx < queue.length - 1) playIdx(idx + 1); else setPlaying(false) }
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

  function playIdx(i) {
    if (i < 0 || i >= queue.length) return
    setIdx(i)
    const a = audioRef.current
    if (!a) return
    a.src = queue[i].url
    a.currentTime = 0
    a.play().catch(() => {})
  }
  function playList(list, start = 0) {
    const q2 = (list || []).filter((t) => t && t.url)
    if (!q2.length) return
    setQueue(q2)
    setIdx(start)
    const a = audioRef.current
    if (a) { a.src = q2[start].url; a.currentTime = 0; a.play().catch(() => {}) }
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

  async function search() {
    const term = q.trim()
    if (!term) return
    setBusy(true); setResults(null)
    try {
      const r = await fetch(WORKER + '/itunes?term=' + encodeURIComponent(term))
      const d = await r.json()
      setResults(d.results || [])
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
    onPlaylists((playlists || []).map((p) => (p.id === plId ? (p.tracks.some((t) => t.url === track.url) ? p : { ...p, tracks: [...p.tracks, track] }) : p)))
    setPickFor(null)
  }
  function removeFromPlaylist(plId, url) {
    onPlaylists((playlists || []).map((p) => (p.id === plId ? { ...p, tracks: p.tracks.filter((t) => t.url !== url) } : p)))
  }
  function deletePlaylist(plId) {
    onPlaylists((playlists || []).filter((p) => p.id !== plId))
    setOpenPl(null)
  }
  function addCustom() {
    const url = addUrl.trim()
    if (!url) return
    const track = { id: 'c' + Date.now().toString(36), title: addTitle.trim() || 'Свой трек', artist: addArtist.trim() || 'Я', cover: '', url, dur: 0, custom: true }
    playList([track], 0)
    setAddOpen(false); setAddUrl(''); setAddTitle(''); setAddArtist('')
  }

  async function showLyrics(track) {
    if (!track) return
    setLyricsFor(track); setLyrics('…')
    try {
      const r = await fetch(WORKER + '/lyrics?artist=' + encodeURIComponent(track.artist || '') + '&title=' + encodeURIComponent(track.title || ''))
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
          {pl.tracks.length === 0 ? <p className="muted small">Плейлист пуст. Добавляй треки кнопкой «+» у песни.</p> : pl.tracks.map((t, i) => (
            <div key={i} className="music-row" onClick={() => playList(pl.tracks, i)}>
              <TrackCover t={t} />
              <div className="music-meta"><b>{t.title}</b><span className="muted small">{t.artist}</span></div>
              <button className="icon" onClick={(e) => { e.stopPropagation(); removeFromPlaylist(pl.id, t.url) }}><Icon name="close" size={16} /></button>
            </div>
          ))}
        </div>
      ) : results ? (
        <div className="music-section">
          {busy ? <p className="muted small">Ищу…</p> : results.length === 0 ? <p className="muted small">Ничего не найдено.</p> : (
            <>
              <p className="muted small">Превью 30 сек. Полностью — по кнопке 🌐 (откроется в Deezer).</p>
              {results.map((t, i) => (
                <div key={t.id || i} className={'music-row' + (cur && cur.url === t.url ? ' on' : '')} onClick={() => playList(results, i)}>
                  <TrackCover t={t} />
                  <div className="music-meta"><b>{t.title}</b><span className="muted small">{t.artist}</span></div>
                  {t.link ? <button className="icon" onClick={(e) => { e.stopPropagation(); try { window.open(t.link, '_blank') } catch {} }} title="Открыть полностью"><Icon name="globe" size={18} /></button> : null}
                  <button className="icon" onClick={(e) => { e.stopPropagation(); setPickFor(t) }} title="В плейлист"><Icon name="plus" size={18} /></button>
                </div>
              ))}
            </>
          )}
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
          {(!playlists || playlists.length === 0) && <p className="muted small">Создай плейлист и добавляй в него песни из поиска или свои треки.</p>}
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
            <p className="muted small">Выбери аудиофайл с устройства (полное прослушивание) или вставь прямую ссылку на mp3/ogg.</p>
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
            <p className="muted small">{lyricsFor.artist}</p>
            <pre className="music-lyrics">{lyrics === '…' ? 'Загружаю…' : (lyrics || 'Текст не найден.')}</pre>
            <button className="link" onClick={() => setLyricsFor(null)}>Закрыть</button>
          </div>
        </div>
      )}

      {cur && (
        <div className="music-player">
          <TrackCover t={cur} small />
          <div className="music-p-meta">
            <b>{cur.title}</b>
            <span className="muted small">{cur.artist}</span>
            <input className="music-seek" type="range" min="0" max="1000" value={dur ? Math.round((pos / dur) * 1000) : 0} onChange={seek} />
            <span className="music-times">{fmt(pos)} / {fmt(dur)}</span>
          </div>
          <div className="music-p-actions">
            {cur.link ? <button className="icon" onClick={() => { try { window.open(cur.link, '_blank') } catch {} }} title="Открыть полностью"><Icon name="globe" size={18} /></button> : null}
            <button className="icon" onClick={() => showLyrics(cur)} title="Текст песни"><Icon name="transcribe" size={18} /></button>
            <button className="icon" onClick={() => playIdx(idx - 1)} disabled={idx <= 0}><Icon name="chevron-down" size={20} style={{ transform: 'rotate(90deg)' }} /></button>
            <button className="music-play" onClick={toggle}>{playing ? <Icon name="pause" size={22} /> : <Icon name="play" size={22} />}</button>
            <button className="icon" onClick={() => playIdx(idx + 1)} disabled={idx >= queue.length - 1}><Icon name="chevron-down" size={20} style={{ transform: 'rotate(-90deg)' }} /></button>
          </div>
        </div>
      )}
      <audio ref={audioRef} preload="none" />
    </main>
  )
}

function TrackCover({ t, small }) {
  const [err, setErr] = useState(false)
  if (t.cover && !err) {
    return <img className={'music-cover' + (small ? ' small' : '')} src={t.cover.replace('100x100', '200x200')} alt="" onError={() => setErr(true)} />
  }
  return <div className={'music-cover ph' + (small ? ' small' : '')}><Icon name="play" size={small ? 16 : 20} /></div>
}
