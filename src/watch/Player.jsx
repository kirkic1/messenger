import { useEffect, useRef, useState } from 'react'
import { mediaUrl } from '../media'
import { fmtClock } from './source'

let ytPromise = null
function loadYouTube() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT)
  if (ytPromise) return ytPromise
  ytPromise = new Promise((resolve, reject) => {
    const old = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      try { if (old) old() } catch {}
      resolve(window.YT)
    }
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    s.async = true
    s.onerror = () => reject(new Error('YouTube API недоступен'))
    document.head.appendChild(s)
    setTimeout(() => { if (window.YT && window.YT.Player) resolve(window.YT) }, 9000)
  })
  return ytPromise
}

function expectedPos(state) {
  const rate = Number(state?.rate) || 1
  const base = Number(state?.pos) || 0
  if (!state?.playing) return base
  return base + Math.max(0, (Date.now() - Number(state.at || Date.now())) / 1000) * rate
}

function useDrift(state, getTime, seek, play, pause, setRate, canControl, onCommand) {
  const applying = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state
  useEffect(() => {
    if (!state) return
    const tick = () => {
      const s = stateRef.current
      if (!s || !s.item) return
      const pos = Number(getTime())
      if (!Number.isFinite(pos)) return
      const exp = expectedPos(s)
      const diff = pos - exp
      if (Math.abs(diff) > 1.4) {
        applying.current = true
        seek(Math.max(0, exp))
        setTimeout(() => { applying.current = false }, 700)
      } else if (s.playing && Math.abs(diff) > 0.35) {
        try { setRate((Number(s.rate) || 1) * (diff > 0 ? 0.94 : 1.06)) } catch {}
      } else {
        try { setRate(Number(s.rate) || 1) } catch {}
      }
      if (s.playing) play()
      else pause()
    }
    tick()
    const t = setInterval(tick, 2600)
    return () => clearInterval(t)
  }, [state?.at, state?.pos, state?.playing, state?.rate, state?.item?.id])
  return applying
}

function DirectPlayer({ item, state, canControl, sk, onCommand, onTime, onDuration, onEnded, volume }) {
  const ref = useRef(null)
  const hlsRef = useRef(null)
  const applyingRef = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state
  const [url, setUrl] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let dead = false
    setErr('')
    setLoading(true)
    setUrl('')
    if (item.media && item.media.path) {
      mediaUrl({ ...item.media, mime: item.media.mime || 'video/mp4' }, sk)
        .then((u) => { if (!dead) { setUrl(u); setLoading(false) } })
        .catch(() => { if (!dead) { setErr('Не удалось расшифровать видео'); setLoading(false) } })
    } else {
      setUrl(item.url || '')
      setLoading(false)
    }
    return () => { dead = true }
  }, [item.id, item.media?.path, item.url, sk])

  useEffect(() => {
    const v = ref.current
    if (!v || !url) return
    let dead = false
    if (hlsRef.current) { try { hlsRef.current.destroy() } catch {}; hlsRef.current = null }
    if (item.src === 'hls' && !v.canPlayType('application/vnd.apple.mpegurl')) {
      // Load hls.js only when an HLS stream actually plays; it is too large to
      // keep on the startup path for the whole app.
      import('hls.js').then(({ default: Hls }) => {
        if (dead) return
        if (!Hls.isSupported()) { v.src = url; return }
        const hls = new Hls({ maxBufferLength: 30, capLevelToPlayerSize: true })
        hls.loadSource(url)
        hls.attachMedia(v)
        hls.on(Hls.Events.ERROR, (_e, d) => { if (d && d.fatal) setErr('Поток HLS недоступен') })
        hlsRef.current = hls
      }).catch(() => { if (!dead) v.src = url })
    } else {
      v.src = url
    }
    return () => { dead = true; if (hlsRef.current) { try { hlsRef.current.destroy() } catch {}; hlsRef.current = null } }
  }, [url, item.src])

  useEffect(() => {
    const v = ref.current
    if (v) v.volume = Math.max(0, Math.min(1, Number(volume)))
  }, [volume])

  const applying = useDrift(
    state,
    () => ref.current?.currentTime || 0,
    (p) => { const v = ref.current; if (v) v.currentTime = p },
    () => { const v = ref.current; if (v && v.paused) v.play().catch(() => {}) },
    () => { const v = ref.current; if (v && !v.paused) v.pause() },
    (r) => { const v = ref.current; if (v && Math.abs(v.playbackRate - r) > 0.01) v.playbackRate = r },
    canControl,
    onCommand
  )
  applyingRef.current = applying.current

  useEffect(() => {
    const v = ref.current
    if (!v) return
    const t = setInterval(() => { onTime?.(v.currentTime) }, 700)
    return () => clearInterval(t)
  }, [onTime])

  function toggle() {
    if (!canControl) return
    onCommand?.(stateRef.current?.playing ? 'pause' : 'play')
  }

  if (err) return <div className="wpt-player-msg"><b>Не удалось открыть видео</b><span>{err}</span></div>
  if (loading) return <div className="wpt-player-msg"><span className="wpt-spin" />Расшифровываю видео…</div>

  return (
    <div className="wpt-video-wrap" onClick={toggle}>
      <video
        ref={ref}
        className="wpt-video"
        playsInline
        preload="metadata"
        onLoadedMetadata={(e) => onDuration?.(e.currentTarget.duration || 0)}
        onDurationChange={(e) => onDuration?.(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => onTime?.(e.currentTarget.currentTime)}
        onPlay={() => {
          if (!applyingRef.current && canControl && !stateRef.current?.playing) onCommand?.('play')
        }}
        onPause={() => {
          if (!applyingRef.current && canControl && stateRef.current?.playing) onCommand?.('pause')
        }}
        onEnded={() => onEnded?.()}
        onError={() => setErr('Формат не поддерживается или файл повреждён')}
      />
      {!canControl && <div className="wpt-view-only">управляет ведущий</div>}
    </div>
  )
}

function YouTubePlayer({ item, state, canControl, onCommand, onTime, onDuration, onEnded }) {
  const box = useRef(null)
  const player = useRef(null)
  const [ready, setReady] = useState(false)
  const [err, setErr] = useState('')
  const applyingRef = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state
  const idRef = useRef('yt' + Math.random().toString(36).slice(2))

  useEffect(() => {
    let dead = false
    setReady(false)
    setErr('')
    loadYouTube().then((YT) => {
      if (dead || !box.current) return
      player.current = new YT.Player(idRef.current, {
        width: '100%',
        height: '100%',
        videoId: item.id,
        playerVars: { autoplay: 0, controls: 1, rel: 0, playsinline: 1, enablejsapi: 1, origin: location.origin },
        events: {
          onReady: (e) => { if (!dead) { setReady(true); onDuration?.(e.target.getDuration() || 0) } },
          onStateChange: (e) => {
            if (dead || !canControl) return
            if (applyingRef.current) return
            const s = stateRef.current
            if (e.data === 1 && !s?.playing) onCommand?.('play')
            else if (e.data === 2 && s?.playing) onCommand?.('pause')
            else if (e.data === 0) onEnded?.()
          }
        }
      })
    }).catch(() => setErr('YouTube не загрузился. Проверь соединение'))
    return () => {
      dead = true
      try { player.current?.destroy?.() } catch {}
      player.current = null
    }
  }, [item.id])

  useEffect(() => {
    if (!ready || !player.current || !state) return
    const p = player.current
    const tick = () => {
      try {
        const exp = expectedPos(stateRef.current)
        const cur = p.getCurrentTime?.() || 0
        if (Math.abs(cur - exp) > 1.6) {
          applyingRef.current = true
          p.seekTo(Math.max(0, exp), true)
          setTimeout(() => { applyingRef.current = false }, 900)
        }
        if (stateRef.current?.playing && p.getPlayerState?.() !== 1) p.playVideo?.()
        if (!stateRef.current?.playing && p.getPlayerState?.() === 1) p.pauseVideo?.()
        const rate = Number(stateRef.current?.rate) || 1
        if (p.getPlaybackRate?.() !== rate) p.setPlaybackRate?.(rate)
      } catch {}
    }
    tick()
    const t = setInterval(tick, 2800)
    const u = setInterval(() => { try { onTime?.(p.getCurrentTime?.() || 0); onDuration?.(p.getDuration?.() || 0) } catch {} }, 900)
    return () => { clearInterval(t); clearInterval(u) }
  }, [ready, state?.at, state?.pos, state?.playing, state?.rate, state?.item?.id])

  return (
    <div className="wpt-embed">
      <div id={idRef.current} ref={box} />
      {err && <div className="wpt-player-msg"><b>YouTube недоступен</b><span>{err}</span></div>}
      {!canControl && <div className="wpt-view-only">управляет ведущий</div>}
    </div>
  )
}

function VimeoPlayer({ item, state, canControl, onCommand, onTime, onDuration, onEnded }) {
  const frame = useRef(null)
  const [ready, setReady] = useState(false)
  const applyingRef = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state
  const token = useRef('wp' + Math.random().toString(36).slice(2))

  const src = `https://player.vimeo.com/video/${item.id}?api=1&player_id=${token.current}&autopause=0&title=0&byline=0&portrait=0`

  function post(method, value) {
    try {
      const msg = { method }
      if (value !== undefined) msg.value = value
      frame.current?.contentWindow?.postMessage(JSON.stringify(msg), 'https://player.vimeo.com')
    } catch {}
  }

  useEffect(() => {
    const onMsg = (e) => {
      if (e.origin !== 'https://player.vimeo.com') return
      let d = e.data
      if (typeof d === 'string') { try { d = JSON.parse(d) } catch { return } }
      if (!d || !d.event) return
      if (d.event === 'ready') { setReady(true); onDuration?.(d.data?.duration || 0) }
      else if (d.event === 'timeupdate') { onTime?.(d.data?.seconds || 0); onDuration?.(d.data?.duration || 0) }
      else if (d.event === 'ended') onEnded?.()
      else if (canControl && !applyingRef.current) {
        if (d.event === 'play' && !stateRef.current?.playing) onCommand?.('play')
        else if (d.event === 'pause' && stateRef.current?.playing) onCommand?.('pause')
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [canControl, onCommand, onEnded, onTime, onDuration])

  useEffect(() => {
    if (!ready || !state) return
    const tick = () => {
      const s = stateRef.current
      const exp = expectedPos(s)
      applyingRef.current = true
      if (s.playing) post('play')
      else post('pause')
      post('setCurrentTime', Math.max(0, exp))
      if (s.rate) post('setPlaybackRate', Number(s.rate) || 1)
      setTimeout(() => { applyingRef.current = false }, 700)
    }
    tick()
    const t = setInterval(tick, 5000)
    return () => clearInterval(t)
  }, [ready, state?.at, state?.pos, state?.playing, state?.rate, state?.item?.id])

  return (
    <div className="wpt-embed">
      <iframe ref={frame} src={src} title="Vimeo" allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />
      {!ready && <div className="wpt-player-msg"><span className="wpt-spin" />Vimeo…</div>}
      {!canControl && <div className="wpt-view-only">управляет ведущий</div>}
    </div>
  )
}

function IframePlayer({ item, state, canControl }) {
  const [warn, setWarn] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setWarn(true), 9000)
    return () => clearTimeout(t)
  }, [item.id])
  return (
    <div className="wpt-embed">
      <iframe
        key={item.id}
        src={item.embed}
        title={item.title || item.src}
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture; clipboard-write"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
      />
      <div className="wpt-iframe-note">
        <b>{item.title || item.src}</b>
        <span>{item.note || 'Синхронизация управления зависит от платформы'} · позиция: {fmtClock(expectedPos(state))}</span>
        {warn && <span>Если экран пустой — сайт запрещает встраивание. Открой его отдельно, а здесь смени источник.</span>}
      </div>
      {!canControl && <div className="wpt-view-only">управляет ведущий</div>}
    </div>
  )
}

export default function WatchPlayer(props) {
  const { item } = props
  if (!item) return null
  if (item.src === 'youtube') return <YouTubePlayer {...props} />
  if (item.src === 'vimeo') return <VimeoPlayer {...props} />
  if (item.src === 'direct' || item.src === 'hls' || item.src === 'upload') return <DirectPlayer {...props} />
  return <IframePlayer {...props} />
}
