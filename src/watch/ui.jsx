import { useEffect, useState } from 'react'
import Icon from '../Icons'
import { WORKER, nip98Header } from '../push'
import { mediaUrl } from '../media'
import { initials, nameHue } from './source'

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

export async function watchApi(sk, path, body) {
  const url = WORKER + path
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: nip98Header(url, 'POST', sk) },
      body: JSON.stringify(body || {})
    })
  } catch {
    throw new ApiError('Нет связи с сервером', 0, null)
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError((data && data.error) || `Ошибка ${res.status}`, res.status, data)
  return data
}

export function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text))
  } catch {}
  return Promise.resolve(fallbackCopy(text))
}
function fallbackCopy(text) {
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  } catch {}
}

export function useFlash() {
  const [toast, setToast] = useState('')
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 2600)
    return () => clearTimeout(t)
  }, [toast])
  return [toast, setToast]
}

const HISTORY_KEY = 'ms.watch.history'
export function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') || [] } catch { return [] }
}
export function saveHistory(room) {
  if (!room || !room.id) return
  try {
    const list = loadHistory().filter((r) => r.id !== room.id)
    list.unshift({ id: room.id, title: room.title, cover: room.cover || '', at: Date.now(), members: room.members || 0 })
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 30)))
  } catch {}
}

export function Cover({ cover, title, size = 48, className = '', sk }) {
  const parsed = typeof cover === 'string' ? safeCover(cover) : cover
  const [url, setUrl] = useState('')
  useEffect(() => {
    let dead = false
    if (!parsed?.path) { setUrl(''); return }
    mediaUrl({ path: parsed.path, k: parsed.k, mime: parsed.mime || 'image/jpeg' }, sk)
      .then((u) => { if (!dead) setUrl(u) })
      .catch(() => {})
    return () => { dead = true }
  }, [parsed?.path, parsed?.k, sk])
  if (url) return <img className={'wpt-cover ' + className} style={{ width: size, height: size }} src={url} alt="" />
  const hue = nameHue(title)
  return (
    <div className={'wpt-cover wpt-cover-fallback ' + className} style={{
      width: size, height: size,
      background: `linear-gradient(140deg, hsl(${hue} 70% 48%), hsl(${(hue + 58) % 360} 72% 42%))`
    }}>
      {initials(title)}
    </div>
  )
}
function safeCover(s) {
  try { const v = JSON.parse(s); return v && v.path && v.k ? v : null } catch { return null }
}

export function parseAva(av) {
  if (!av) return null
  if (typeof av === 'object') return av.path && av.k ? av : null
  try { const v = JSON.parse(av); return v && v.path && v.k ? v : null } catch { return null }
}

export function Ava({ av, name, size = 36, sk }) {
  const [url, setUrl] = useState('')
  const a = parseAva(av)
  useEffect(() => {
    let dead = false
    if (!a?.path) { setUrl(''); return }
    mediaUrl({ ...a, mime: a.mime || 'image/jpeg' }, sk)
      .then((u) => { if (!dead) setUrl(u) })
      .catch(() => {})
    return () => { dead = true }
  }, [a?.path, sk])
  if (url) return <img className="wpt-ava" style={{ width: size, height: size }} src={url} alt="" />
  const hue = nameHue(name)
  return (
    <span className="wpt-ava wpt-ava-fallback" style={{
      width: size, height: size, fontSize: Math.max(9, Math.round(size / 2.6)),
      background: `linear-gradient(135deg, hsl(${hue} 68% 55%), hsl(${(hue + 38) % 360} 70% 44%))`
    }}>{initials(name)}</span>
  )
}

export function Toggle({ on, onChange, label, hint, disabled }) {
  return (
    <button type="button" className={'wpt-toggle-row' + (disabled ? ' disabled' : '')} onClick={() => { if (!disabled) onChange(!on) }}>
      <span className="wpt-toggle-text"><b>{label}</b>{hint ? <small>{hint}</small> : null}</span>
      <span className={'wpt-toggle' + (on ? ' on' : '')}><i /></span>
    </button>
  )
}

export function Sheet({ title, onClose, children, actions, wide }) {
  return (
    <div className="wpt-sheet-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className={'wpt-sheet' + (wide ? ' wide' : '')}>
        <div className="wpt-sheet-top">
          <b>{title}</b>
          <button className="icon" onClick={onClose} aria-label="Закрыть"><Icon name="close" size={20} /></button>
        </div>
        <div className="wpt-sheet-body">{children}</div>
        {actions ? <div className="wpt-sheet-actions">{actions}</div> : null}
      </div>
    </div>
  )
}

export function Spinner({ label }) {
  return <div className="wpt-loading"><span className="wpt-spin" />{label || 'Загрузка…'}</div>
}

export function ErrorBox({ text, onRetry }) {
  return (
    <div className="wpt-error">
      <Icon name="alert" size={30} />
      <b>{text || 'Что-то пошло не так'}</b>
      {onRetry ? <button className="btn small" onClick={onRetry}>Повторить</button> : null}
    </div>
  )
}
