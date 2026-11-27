import { readFileSync } from 'node:fs'
const t = readFileSync(new URL('../secrets.txt', import.meta.url), 'utf8').match(/github:\s*(\S+)/i)[1]
const h = { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json' }
const API = 'https://api.github.com/repos/kirkic1/messenger'

const r = await fetch(`${API}/actions/runs?per_page=10`, { headers: h })
console.log('runs status', r.status)
const data = await r.json()
if (!data.workflow_runs) { console.log(JSON.stringify(data).slice(0, 300)); process.exit(1) }
const run = data.workflow_runs.filter((x) => x.name === 'Android APK').sort((a, b) => b.id - a.id)[0]
console.log('run', run.id, run.status, run.conclusion)
const jobs = (await (await fetch(`${API}/actions/runs/${run.id}/jobs`, { headers: h })).json()).jobs || []
for (const j of jobs) {
  console.log('JOB', j.name, j.status, j.conclusion)
  for (const s of j.steps || []) console.log(' ', s.number, s.conclusion, s.name)
}
if (jobs[0]) {
  const log = await fetch(`${API}/actions/jobs/${jobs[0].id}/logs`, { headers: h, redirect: 'follow' })
  console.log('log status', log.status, log.headers.get('content-type'))
  if (log.ok) {
    const buf = Buffer.from(await log.arrayBuffer())
    const text = buf.toString('utf8')
    const lines = text.split('\n').filter((l) => /error|FAIL|Exception|not found|Error:/i.test(l))
    console.log(lines.slice(-40).join('\n').slice(0, 4000))
  }
}