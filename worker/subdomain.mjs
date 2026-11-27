const TOKEN = process.env.CF_TOKEN
const ACC = process.env.CF_ACC
const call = async (method, path, body) => {
  const r = await fetch('https://api.cloudflare.com/client/v4' + path, {
    method,
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  })
  const t = await r.text()
  console.log(method, path, r.status, t.slice(0, 400))
  return { status: r.status, text: t }
}
for (const name of ['kirkic1', 'kirkic1-ms', 'kirkicmsg']) {
  const r = await call('PUT', `/accounts/${ACC}/workers/subdomain`, { subdomain: name })
  if (r.status === 200) break
}
await call('GET', `/accounts/${ACC}/workers/subdomain`)