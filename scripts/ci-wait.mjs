const API = 'https://api.github.com/repos/kirkic1/messenger'
const h = { Accept: 'application/vnd.github+json' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let run = null
for (let i = 0; i < 40; i++) {
  const runs = (await (await fetch(`${API}/actions/runs?per_page=10`, { headers: h })).json()).workflow_runs
  const list = runs.filter((x) => x.name === 'Android APK').sort((a, b) => b.id - a.id)
  run = list[0]
  if (run && run.id > 46061441399) break
  await sleep(3000)
}
console.log('run', run.id, run.status, run.conclusion, run.created_at)

for (let i = 0; i < 45; i++) {
  if (run.status === 'completed') break
  await sleep(15000)
  const r = await fetch(`${API}/actions/runs/${run.id}`, { headers: h })
  run = await r.json()
  const jobs = (await (await fetch(`${API}/actions/runs/${run.id}/jobs`, { headers: h })).json()).jobs || []
  const steps = jobs[0]?.steps || []
  const cur = steps.find((s) => s.status === 'in_progress')
  process.stdout.write(`\r${run.status} ${run.conclusion || ''} :: ${cur ? cur.name : ''}          `)
}

console.log('\nDONE', run.status, run.conclusion)
const jobs = (await (await fetch(`${API}/actions/runs/${run.id}/jobs`, { headers: h })).json()).jobs || []
for (const s of jobs[0].steps) console.log(s.number, s.conclusion, s.name)
if (run.conclusion === 'success') {
  const rel = await fetch(`${API}/releases/tags/apk-latest`, { headers: h })
  const data = await rel.json()
  console.log('release:', rel.status, (data.assets || []).map((a) => `${a.name} ${a.size}`).join(', '))
}
