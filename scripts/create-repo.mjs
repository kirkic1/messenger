import { readFileSync } from 'node:fs'
const t = readFileSync(new URL('../secrets.txt', import.meta.url), 'utf8').match(/github:\s*(\S+)/i)[1]
const r = await fetch('https://api.github.com/user/repos', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'messenger', private: false, auto_init: true, description: 'Private messenger PWA' })
})
console.log(r.status)
console.log(await r.text())