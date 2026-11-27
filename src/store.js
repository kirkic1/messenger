const KEY = 'messenger.v1'

export function load() {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function save(db) {
  try {
    const msgs = db.msgs || {}
    const ids = Object.keys(msgs)
    if (ids.length > 2500) {
      ids.sort((a, b) => (msgs[a].at || 0) - (msgs[b].at || 0))
      const keep = {}
      ids.slice(ids.length - 2000).forEach((id) => (keep[id] = msgs[id]))
      db = { ...db, msgs: keep }
    }
    localStorage.setItem(KEY, JSON.stringify(db))
  } catch {}
}

export function clear() {
  try {
    localStorage.removeItem(KEY)
  } catch {}
}