const r = await fetch('https://api.github.com/repos/kirkic1/messenger/actions/runs?per_page=3', { headers: { Accept: 'application/vnd.github+json' } })
const runs = (await r.json()).workflow_runs
const run = runs.find((x) => x.name === 'Android APK')
console.log('run', run.id, run.status, run.conclusion)
const j = await fetch(`https://api.github.com/repos/kirkic1/messenger/actions/runs/${run.id}/jobs`, { headers: { Accept: 'application/vnd.github+json' } })
const jobs = (await j.json()).jobs
for (const job of jobs) {
  console.log('JOB', job.name, job.conclusion)
  for (const s of job.steps) console.log('  ', s.number, s.conclusion, s.name)
}