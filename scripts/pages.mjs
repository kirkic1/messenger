import { readFileSync } from 'node:fs'
const t = readFileSync(new URL('../secrets.txt', import.meta.url), 'utf8').match(/github:\s*(\S+)/i)[1]
const call = async (method, body) => {
  const r = await fetch('https://api.github.com/repos/kirkic1/messenger/pages', {
    method,
    headers: { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  })
  console.log(method, r.status, (await r.text()).slice(0, 300))
}
await call('PUT', { build_type: 'legacy', source: { branch: 'main', path: '/docs' } })
await call('GET')