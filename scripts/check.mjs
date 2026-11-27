import { readFileSync } from 'node:fs'
const t = readFileSync(new URL('../secrets.txt', import.meta.url), 'utf8').match(/github:\s*(\S+)/i)[1]
const api = async (p) => {
  const r = await fetch('https://api.github.com' + p, {
    headers: { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json' }
  })
  const txt = await r.text()
  return { status: r.status, body: txt.slice(0, 400) }
}
console.log('repos:', await api('/user/repos'))
console.log('repo:', await api('/repos/kirkic1/messenger'))
console.log('docs:', await api('/repos/kirkic1/messenger/contents/docs'))
console.log('pages:', await api('/repos/kirkic1/messenger/pages'))