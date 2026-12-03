// Offline music storage (IndexedDB). Stores downloaded tracks + their audio blobs.
const DB_NAME = 'corngram-music'
const DB_VER = 1

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no-indexeddb')); return }
    const req = indexedDB.open(DB_NAME, DB_VER)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function run(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    let req
    try {
      const t = db.transaction(store, mode)
      req = fn(t.objectStore(store))
      t.oncomplete = () => resolve(req ? req.result : undefined)
      t.onerror = () => reject(t.error)
      t.onabort = () => reject(t.error)
    } catch (e) { reject(e) }
  })
}

export async function saveDownload(meta, blob) {
  const db = await openDb()
  await run(db, 'tracks', 'readwrite', (s) => s.put({ ...meta, at: Date.now() }))
  await run(db, 'blobs', 'readwrite', (s) => s.put(blob, meta.id))
  db.close()
}

export async function listDownloads() {
  const db = await openDb()
  const list = await run(db, 'tracks', 'readonly', (s) => s.getAll())
  db.close()
  return (list || []).sort((a, b) => (b.at || 0) - (a.at || 0))
}

export async function getDownloadBlob(id) {
  const db = await openDb()
  const blob = await run(db, 'blobs', 'readonly', (s) => s.get(id))
  db.close()
  return blob || null
}

export async function removeDownload(id) {
  const db = await openDb()
  await run(db, 'tracks', 'readwrite', (s) => s.delete(id))
  await run(db, 'blobs', 'readwrite', (s) => s.delete(id))
  db.close()
}
