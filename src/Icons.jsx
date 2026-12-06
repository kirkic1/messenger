import React, { memo } from 'react'

// Telegram-style line icons. Stroke uses currentColor, 24x24 grid.
const P = {
  back: <path d="M15 19l-7-7 7-7" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20.5 20.5l-4-4" /></>,
  more: <><circle cx="12" cy="5" r="1.7" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" /><circle cx="12" cy="19" r="1.7" fill="currentColor" stroke="none" /></>,
  attach: <path d="M20.5 11.5l-8.6 8.6a5.4 5.4 0 01-7.6-7.6l8.6-8.6a3.6 3.6 0 015.1 5.1l-8.6 8.6a1.8 1.8 0 01-2.6-2.6l7.9-7.9" />,
  send: <><path d="M21.5 2.5L10.8 13.2" /><path d="M21.5 2.5l-6.8 19-3.9-8.3-8.3-3.9z" /></>,
  mic: <><rect x="9" y="2.5" width="6" height="11.5" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0013 0" /><path d="M12 18v3.2" /></>,
  'mic-off': <><path d="M15 9.5V5.5a3 3 0 00-5.6-1.5" /><path d="M9 9v4.5a3 3 0 004.6 2.6" /><path d="M5.5 11.5a6.5 6.5 0 0010.3 5.3" /><path d="M12 18v3.2" /><path d="M4 3l16 16" /></>,
  video: <><rect x="2.5" y="6" width="13" height="12" rx="3" /><path d="M15.5 10.5l6-3.5v10l-6-3.5z" /></>,
  'video-off': <><path d="M15.5 10.5l6-3.5v10l-2-1.2" /><path d="M13 6H5.5a3 3 0 00-3 3v6a3 3 0 003 3H13a2.5 2.5 0 002.5-2.5V8.5A2.5 2.5 0 0013 6z" /><path d="M4 4l16 16" /></>,
  'circle-video': <><circle cx="12" cy="12" r="9" /><path d="M10 9.2l5.2 2.8-5.2 2.8z" fill="currentColor" stroke="none" /></>,
  games: <><circle cx="12" cy="7.6" r="3.1" /><path d="M12 10.7c-2.4 0-3.7 1.4-2.9 3.3l.7 1.7h4.4l.7-1.7c.8-1.9-.5-3.3-2.9-3.3z" /><path d="M9.3 15.7h5.4l1.2 4.3H8.1z" /></>,
  refresh: <><path d="M20 11a8 8 0 10-1.9 5.5" /><path d="M20 5.5V11h-5.5" /></>,
  cloud: <path d="M7 18h10a4 4 0 000-8 5.6 5.6 0 00-10.7 1.7A3.6 3.6 0 007 18z" />,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8.4 14.2a4.4 4.4 0 007.2 0" /><circle cx="9.2" cy="9.8" r="1.1" fill="currentColor" stroke="none" /><circle cx="14.8" cy="9.8" r="1.1" fill="currentColor" stroke="none" /></>,
  phone: <path d="M21.5 16.8v2.5a2 2 0 01-2.2 2 19.6 19.6 0 01-8.5-3 19.3 19.3 0 01-6-6 19.6 19.6 0 01-3-8.6A2 2 0 013.8 1.5h2.5a2 2 0 012 1.7c.1 1 .4 2 .7 2.9a2 2 0 01-.5 2.1L7.4 9.3a16 16 0 006 6l1.1-1.1a2 2 0 012.1-.5c.9.3 1.9.6 2.9.7a2 2 0 011.7 2z" />,
  'phone-off': <><path d="M21.5 16.8v2.5a2 2 0 01-2.2 2 19.6 19.6 0 01-8.5-3 19.3 19.3 0 01-6-6 19.6 19.6 0 01-3-8.6A2 2 0 013.8 1.5h2.5a2 2 0 012 1.7c.1 1 .4 2 .7 2.9a2 2 0 01-.5 2.1L7.4 9.3a16 16 0 006 6l1.1-1.1a2 2 0 012.1-.5c.9.3 1.9.6 2.9.7a2 2 0 011.7 2z" /><path d="M4 3l16 16" /></>,
  check: <path d="M4.5 12.6l4.8 4.8L19.5 7.2" />,
  'check-double': <><path d="M1.8 12.6l4.6 4.6L14.4 9.2" /><path d="M9.4 15.6l1.6 1.6L21.6 6.6" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5.2l3.4 2" /></>,
  alert: <><path d="M12 3.5L21.5 20H2.5z" /><path d="M12 9.5v4.5" /><circle cx="12" cy="17" r="1" fill="currentColor" stroke="none" /></>,
  pin: <><path d="M9.5 3.5h5l-.8 6 3.8 2.8H6.5L10.3 9.5z" /><path d="M12 12.3V20.5" /></>,
  bell: <><path d="M18 8.5a6 6 0 10-12 0c0 6.5-2.6 8.5-2.6 8.5h17.2S18 15 18 8.5" /><path d="M13.7 20.6a2 2 0 01-3.4 0" /></>,
  'bell-off': <><path d="M17.7 17H3.4S6 15 6 8.5a6 6 0 019.3-5" /><path d="M18 8.5c0 2.2.3 3.9.7 5.1" /><path d="M13.7 20.6a2 2 0 01-3.4 0" /><path d="M4 3l16 16" /></>,
  alarm: <><circle cx="12" cy="13.2" r="7.2" /><path d="M12 9.6v3.8l2.6 1.6" /><path d="M4.4 5.2l2.2-2.2" /><path d="M19.6 5.2l-2.2-2.2" /><path d="M6.2 20.6l-1.4 1.6" /><path d="M17.8 20.6l1.4 1.6" /></>,
  archive: <><rect x="3" y="4" width="18" height="4" rx="1.2" /><path d="M5 8v11.5a1 1 0 001 1h12a1 1 0 001-1V8" /><path d="M10 12.5h4" /></>,
  trash: <><path d="M4 7h16" /><path d="M9.5 7V5.2A1.2 1.2 0 0110.7 4h2.6a1.2 1.2 0 011.2 1.2V7" /><path d="M6.5 7l.9 12.1a1.2 1.2 0 001.2 1.1h6.8a1.2 1.2 0 001.2-1.1L17.5 7" /></>,
  forward: <><path d="M4 12h13" /><path d="M12 6.5l5.5 5.5-5.5 5.5" /></>,
  reply: <><path d="M20 12H7" /><path d="M12 6.5L6.5 12l5.5 5.5" /></>,
  copy: <><rect x="9" y="9" width="11.5" height="11.5" rx="2.4" /><path d="M5.5 15.5A1.5 1.5 0 014 14V6a2 2 0 012-2h8a1.5 1.5 0 011.5 1.5" /></>,
  edit: <><path d="M4 20h4.2L20 8.2 15.8 4 4 15.8z" /><path d="M13.6 6.2l4.2 4.2" /></>,
  star: <path d="M12 3.2l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.5l-5.5 2.9 1-6.2L3 9.8l6.2-.9z" />,
  heart: <path d="M12 20.3l-1.5-1.4C5.4 14.2 2.5 11.5 2.5 8.2 2.5 5.6 4.5 3.6 7.1 3.6c1.5 0 3 .7 3.9 1.9.9-1.2 2.4-1.9 3.9-1.9 2.6 0 4.6 2 4.6 4.6 0 3.3-2.9 6-8 10.7z" />,
  'heart-fill': <path d="M12 20.3l-1.5-1.4C5.4 14.2 2.5 11.5 2.5 8.2 2.5 5.6 4.5 3.6 7.1 3.6c1.5 0 3 .7 3.9 1.9.9-1.2 2.4-1.9 3.9-1.9 2.6 0 4.6 2 4.6 4.6 0 3.3-2.9 6-8 10.7z" fill="currentColor" stroke="none" />,
  note: <><path d="M9 17.5V6.2l9-2v11" /><circle cx="6.8" cy="17.5" r="2.6" /><circle cx="15.8" cy="15.2" r="2.6" /></>,
  download: <><path d="M12 3.5v11" /><path d="M7.5 10l4.5 4.5 4.5-4.5" /><path d="M4.5 20.5h15" /></>,
  'download-done': <><circle cx="12" cy="12" r="9" /><path d="M8 12.3l2.7 2.7L16 9.6" /></>,
  shuffle: <><path d="M3 7h4l10 10h4" /><path d="M3 17h4l3-3.2" /><path d="M13 9.2L16 6h5" /><path d="M18 3.5L20.5 6 18 8.5" /><path d="M18 15.5l2.5 2.5-2.5 2.5" /></>,
  settings: <><circle cx="12" cy="12" r="3.2" /><path d="M19.2 14.6a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1v.3a2 2 0 11-4 0v-.2a1.6 1.6 0 00-2.8-1.1l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.6 1.6 0 00-1.1-2.7H3.4a2 2 0 110-4h.2a1.6 1.6 0 001.1-2.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.6 1.6 0 002.7-1.1V3.4a2 2 0 114 0v.2a1.6 1.6 0 002.8 1.1l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 001.1 2.7h.2a2 2 0 110 4h-.2a1.6 1.6 0 00-1.5 1z" /></>,
  image: <><rect x="3" y="4.5" width="18" height="15" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="M4.5 18l4.6-4.6 3.4 3.4 2.8-2.8 4.2 4.2" /></>,
  camera: <><path d="M4 8.5h3l1.6-2.3a1 1 0 01.8-.4h5.2a1 1 0 01.8.4L17 8.5h3a1.5 1.5 0 011.5 1.5v7A1.5 1.5 0 0120 18.5H4A1.5 1.5 0 012.5 17v-7A1.5 1.5 0 014 8.5z" /><circle cx="12" cy="13" r="3.4" /></>,
  file: <><path d="M14 3.5H7.5a2 2 0 00-2 2v13a2 2 0 002 2h9a2 2 0 002-2V8z" /><path d="M14 3.5V8h4.5" /></>,
  location: <><path d="M12 21.5s6.8-6.3 6.8-11.7a6.8 6.8 0 10-13.6 0C5.2 15.2 12 21.5 12 21.5z" /><circle cx="12" cy="9.8" r="2.6" /></>,
  sticker: <><path d="M12 3a9 9 0 019 9c0 4.8-4.2 9-9 9a9 9 0 01-9-9 9 9 0 019-9z" /><path d="M20.6 14H16a2 2 0 00-2 2v4.6" /></>,
  user: <><circle cx="12" cy="8.2" r="4" /><path d="M4.5 20.5a7.5 7.5 0 0115 0" /></>,
  play: <path d="M8 5.2l11 6.8-11 6.8z" fill="currentColor" stroke="none" />,
  pause: <><rect x="7" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" /><rect x="13.4" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" /></>,
  volume: <><path d="M4.5 9.2v5.6h3.6l4.6 3.7V5.5L8.1 9.2z" fill="currentColor" stroke="none" /><path d="M16 9a4.4 4.4 0 010 6" /><path d="M18.6 6.6a8 8 0 010 10.8" /></>,
  'volume-off': <><path d="M4.5 9.2v5.6h3.6l4.6 3.7V5.5L8.1 9.2z" fill="currentColor" stroke="none" /><path d="M16.5 9.5l4.5 5" /><path d="M21 9.5l-4.5 5" /></>,
  fullscreen: <><path d="M4 9.5V4.5h5" /><path d="M20 9.5V4.5h-5" /><path d="M4 14.5v5h5" /><path d="M20 14.5v5h-5" /></>,
  close: <><path d="M6 6l12 12" /><path d="M18 6L6 18" /></>,
  plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
  'chevron-down': <path d="M6 9.5l6 6 6-6" />,
  'chevron-up': <path d="M6 14.5l6-6 6 6" />,
  lock: <><rect x="4.5" y="10" width="15" height="10.5" rx="2.4" /><path d="M8 10V7.2a4 4 0 018 0V10" /></>,
  key: <><circle cx="8" cy="15.5" r="4" /><path d="M11 12.5l8.5-8.5" /><path d="M16.5 7l2.5 2.5" /></>,
  logout: <><path d="M15 3.5h3.5a2 2 0 012 2v13a2 2 0 01-2 2H15" /><path d="M10 16.5l4.5-4.5L10 7.5" /><path d="M14.5 12H3.5" /></>,
  eye: <><path d="M2.5 12S6.5 5.5 12 5.5 21.5 12 21.5 12 17.5 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  flip: <><path d="M20.5 12a8.5 8.5 0 01-14.6 5.9" /><path d="M3.5 12A8.5 8.5 0 0118 6.1" /><path d="M3.5 8.5v3.7h3.7" /><path d="M20.5 15.5v-3.7h-3.7" /></>,
  'arrow-down': <><path d="M12 4.5v14" /><path d="M6.5 13l5.5 5.5 5.5-5.5" /></>,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2.4" fill="currentColor" stroke="none" />,
  users: <><circle cx="9" cy="8" r="3.4" /><path d="M2.8 19.5a6.2 6.2 0 0112.4 0" /><path d="M16.5 5.2a3.4 3.4 0 010 6.6" /><path d="M17.5 13.6a6.2 6.2 0 013.7 5.9" /></>,
  channel: <><path d="M3.5 10.5v3l3 .8v4.2a1 1 0 001 1h1.6a1 1 0 001-1v-3.4l7.4 2V5.9l-14 3.6z" /></>,
  saved: <path d="M6 3.5h12a1 1 0 011 1v16l-7-4.2-7 4.2v-16a1 1 0 011-1z" />,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a15 15 0 010 18" /><path d="M12 3a15 15 0 000 18" /></>,
  'mail': <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 7.5l7.3 5.2a1.2 1.2 0 001.4 0L20 7.5" /></>,
  'shield': <><path d="M12 3l7.5 3v6c0 4.6-3.2 8-7.5 9.5C7.7 20 4.5 16.6 4.5 12V6z" /><path d="M9 12.2l2.2 2.2L15.5 10" /></>,
  'palette': <><path d="M12 3a9 9 0 000 18c1.5 0 2-1 2-2 0-1.4-1.2-1.6-1.2-2.8 0-.9.7-1.7 1.7-1.7h1.4A5.1 5.1 0 0021 9.4C21 5.8 17 3 12 3z" /><circle cx="7.6" cy="11" r="1.2" fill="currentColor" stroke="none" /><circle cx="10.4" cy="7.6" r="1.2" fill="currentColor" stroke="none" /><circle cx="15" cy="7.6" r="1.2" fill="currentColor" stroke="none" /></>,
  'speaker': <><path d="M4.5 9.2v5.6h3.6l4.6 3.7V5.5L8.1 9.2z" fill="currentColor" stroke="none" /><path d="M16 9.5a4 4 0 010 5" /></>,
  'transcribe': <><path d="M5 6.5h14" /><path d="M5 11h9" /><path d="M5 15.5h11" /></>,
  'chat': <path d="M20.5 11.5a8 8 0 01-11.6 7.1L4 20.5l1.9-4.9A8 8 0 1120.5 11.5z" />,
  'filter': <path d="M4 6h16l-6.2 7.2v5.3l-3.6-1.8v-3.5z" />,
  'hand': <><path d="M8 13.2V6.6a1.5 1.5 0 013 0v4.2" /><path d="M11 10.8V5.4a1.5 1.5 0 013 0v5.4" /><path d="M14 10.8V6.4a1.5 1.5 0 013 0v6.9c0 3.8-2.8 6.7-6.6 6.7h-.8a5 5 0 01-4.6-3l-1.9-4.2a1.6 1.6 0 012.7-1.6L8 13.2" /></>,
  'send-circle': <><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-6.8 2.4 2.3 2.3 4.5-4.7z" fill="currentColor" stroke="none" /></>,
  'ai': <><path d="M11 3.2l1.7 4.4 4.4 1.7-4.4 1.7L11 15.4 9.3 11 4.9 9.3l4.4-1.7z" /><path d="M17.8 14.4l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z" /></>
}

export const Icon = memo(function Icon({ name, size = 22, stroke = 1.8, className = '', style, ...rest }) {
  const d = P[name]
  if (!d) return null
  return (
    <svg
      className={'ic' + (className ? ' ' + className : '')}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      aria-hidden="true"
      {...rest}
    >
      {d}
    </svg>
  )
})

export default Icon
