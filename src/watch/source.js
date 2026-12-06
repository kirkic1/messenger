// Watch Party helpers: URL adapters, time formatting and room links.
// Kept framework-free so the room UI stays readable.

export const REACTIONS = ['❤️', '😂', '🔥', '😭', '👍', '👎', '😮', '😡', '👏', '💀']
export const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]
export const STICKERS = ['😂', '😍', '🔥', '👏', '🤯', '😭', '🫡', '🍿', '🎬', '💀', '🤝', '❤️', '👀', '🥶', '🤡', '✨']
export const EMOJI = ['😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '😴', '😭', '😡', '🤯', '🥳', '👍', '👎', '👏', '🙏', '🔥', '❤️', '💔', '✨', '🍿', '🎬', '🎵', '☕', '💀', '🤝', '👀', '🫡']

export function fmtClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

export function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map((x) => x[0] || '').join('').toUpperCase().slice(0, 2) || '?'
}

export function nameHue(name) {
  const s = String(name || '?')
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360
  return h
}

export function normalizeAddress(input) {
  let s = String(input || '').trim()
  if (!s) return ''
  if (/^(https?:)?\/\//i.test(s)) return s.startsWith('//') ? 'https:' + s : s
  if (/^[\w.-]+\.[a-z]{2,}(\/|$|\?)/i.test(s)) return 'https://' + s
  return ''
}

export function searchUrl(engine, q) {
  const text = encodeURIComponent(String(q || '').trim())
  return engine === 'yandex' ? 'https://yandex.ru/search/?text=' + text : 'https://www.google.com/search?q=' + text
}

function ytId(u) {
  const s = String(u)
  return (s.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/))([\w-]{6,})/i) || [])[1] || ''
}

export function parseVideo(raw) {
  const url = String(raw || '').trim()
  if (!url) return null
  let u
  try { u = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url) } catch { return null }
  const host = u.hostname.replace(/^www\./i, '').toLowerCase()
  const href = u.toString()

  const yt = ytId(href)
  if (yt) return {
    src: 'youtube', id: yt, url: href, title: 'YouTube',
    embed: `https://www.youtube.com/embed/${yt}?enablejsapi=1&playsinline=1&rel=0&modestbranding=1&origin=${encodeURIComponent(location.origin)}`,
    api: 'youtube', note: 'YouTube: синхронизация через официальный IFrame API'
  }

  const vm = href.match(/vimeo\.com\/(?:video\/)?(\d+)/i)
  if (host.endsWith('vimeo.com') && vm) return {
    src: 'vimeo', id: vm[1], url: href, title: 'Vimeo',
    embed: `https://player.vimeo.com/video/${vm[1]}?api=1&player_id=wp${vm[1]}&autopause=0`,
    api: 'vimeo', note: 'Vimeo: синхронизация через официальный Player API'
  }

  const rt = href.match(/rutube\.ru\/(?:video|play\/embed)\/([a-z0-9]+)/i)
  if (rt) return {
    src: 'rutube', id: rt[1], url: href, title: 'RUTUBE',
    embed: `https://rutube.ru/play/embed/${rt[1]}`,
    api: 'iframe', note: 'RUTUBE: встраивание. Управление плеером платформа не отдаёт внешнему API'
  }

  const vk = href.match(/(?:vk\.com|vkvideo\.ru)\/video(-?\d+)_(\d+)/i)
  if (vk) return {
    src: 'vk', id: `${vk[1]}_${vk[2]}`, url: href, title: 'VK Видео',
    embed: `https://vk.com/video_ext.php?oid=${vk[1]}&id=${vk[2]}&hd=2`,
    api: 'iframe', note: 'VK Видео: встраивание. Для закрытых видео нужен hash-доступ'
  }

  const ok = href.match(/ok\.ru\/video(?:embed)?\/(\d+)/i)
  if (ok) return {
    src: 'ok', id: ok[1], url: href, title: 'OK Видео',
    embed: `https://ok.ru/videoembed/${ok[1]}`,
    api: 'iframe', note: 'OK Видео: встраивание. Внешнее управление плеером недоступно'
  }

  const twVid = href.match(/twitch\.tv\/videos\/(\d+)/i)
  if (twVid) return {
    src: 'twitch', id: twVid[1], url: href, title: 'Twitch',
    embed: `https://player.twitch.tv/?video=${twVid[1]}&parent=${encodeURIComponent(location.hostname)}&autoplay=true`,
    api: 'iframe', note: 'Twitch: встраивание. Управление через официальный API недоступно без авторизации'
  }
  const twCh = href.match(/twitch\.tv\/([a-z0-9_]+)/i)
  if (twCh && !['directory', 'videos', 'settings'].includes(twCh[1].toLowerCase())) return {
    src: 'twitch', id: twCh[1], url: href, title: 'Twitch',
    embed: `https://player.twitch.tv/?channel=${encodeURIComponent(twCh[1])}&parent=${encodeURIComponent(location.hostname)}&autoplay=true`,
    api: 'iframe', note: 'Twitch: прямой эфир. Позиция не синхронизируется'
  }

  const dm = href.match(/dailymotion\.com\/video\/([a-z0-9]+)/i)
  if (dm) return {
    src: 'dailymotion', id: dm[1], url: href, title: 'Dailymotion',
    embed: `https://www.dailymotion.com/embed/video/${dm[1]}?autoplay=1`,
    api: 'iframe', note: 'Dailymotion: встраивание. Управление ограничено платформой'
  }

  if (/\.(mp4|webm|ogg|ogv|m3u8)(\?|#|$)/i.test(href) || /^blob:/i.test(href)) {
    const direct = /\.m3u8(\?|#|$)/i.test(href)
    return {
      src: direct ? 'hls' : 'direct', id: 'u' + Math.abs(hash(href)), url: href,
      title: decodeURIComponent((u.pathname.split('/').pop() || 'Видео').replace(/\.[a-z0-9]+$/i, '')),
      api: 'video', note: direct ? 'HLS: адаптивное качество и точная синхронизация' : 'Прямой файл: точная синхронизация'
    }
  }

  return {
    src: 'web', id: 'w' + Math.abs(hash(href)), url: href, title: host || 'Сайт',
    embed: href, api: 'web', note: 'Обычный сайт можно открыть во встроенном браузере. Сайт может запретить встраивание.'
  }
}

function hash(s) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return h
}

export function roomLink(id, invite) {
  const u = new URL(location.href)
  u.search = ''
  u.hash = ''
  u.searchParams.set('watch', id)
  if (invite) u.searchParams.set('i', invite)
  return u.toString()
}

export function parseRoomLink(input) {
  const s = String(input || '').trim()
  if (!s) return null
  try {
    const u = new URL(s, location.href)
    const id = u.searchParams.get('watch') || u.searchParams.get('room')
    if (id) return { id, invite: u.searchParams.get('i') || u.searchParams.get('invite') || '' }
    if (/^[a-z0-9]{8,20}$/i.test(s)) return { id: s, invite: '' }
  } catch {}
  const m = s.match(/watch=([a-z0-9]{8,20})(?:[&?]i=([a-f0-9]+))?/i)
  return m ? { id: m[1], invite: m[2] || '' } : null
}

export function deepLink() {
  try {
    const u = new URL(location.href)
    const id = u.searchParams.get('watch')
    if (id) return { id, invite: u.searchParams.get('i') || '' }
    const h = u.hash.replace(/^#/, '')
    if (h) {
      const p = new URLSearchParams(h)
      if (p.get('watch')) return { id: p.get('watch'), invite: p.get('i') || '' }
    }
  } catch {}
  return null
}

export function parseCover(raw) {
  if (!raw) return null
  if (typeof raw === 'object' && raw.path && raw.k) return raw
  try {
    const v = JSON.parse(raw)
    return v && v.path && v.k ? v : null
  } catch { return null }
}

export function ago(ts) {
  const d = Date.now() - Number(ts || 0)
  if (d < 60000) return 'только что'
  if (d < 3600000) return Math.floor(d / 60000) + ' мин назад'
  if (d < 86400000) return Math.floor(d / 3600000) + ' ч назад'
  return new Date(Number(ts)).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })
}
