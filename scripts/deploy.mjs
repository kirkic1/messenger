import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const OWNER = 'kirkic1'
const REPO = 'messenger'
const TOKEN = readFileSync(new URL('../secrets.txt', import.meta.url), 'utf8').match(/github:\s*(\S+)/i)?.[1]
if (!TOKEN) throw new Error('github token not found in secrets.txt')

const api = async (path, opts = {}) => {
  const res = await fetch('https://api.github.com' + path, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.headers || {})
    }
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data }
}

// 1. repo
let r = await api(`/repos/${OWNER}/${REPO}`)
if (r.status === 404) {
  r = await api('/user/repos', {
    method: 'POST',
    body: JSON.stringify({ name: REPO, private: false, auto_init: true, description: 'Private messenger PWA' })
  })
  console.log('repo created:', r.status)
  await new Promise((res) => setTimeout(res, 1500))
} else {
  console.log('repo exists:', r.status)
}

// 2. upload docs/
const root = fileURLToPath(new URL('../docs/', import.meta.url))
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else files.push(p)
  }
}
walk(root)

for (const f of files) {
  const rel = 'docs/' + relative(root, f).replace(/\\/g, '/')
  const existing = await api(`/repos/${OWNER}/${REPO}/contents/${rel.split('/').map(encodeURIComponent).join('/')}`)
  const body = {
    message: 'deploy: ' + rel,
    content: readFileSync(f).toString('base64'),
    branch: 'main'
  }
  if (existing.status === 200) body.sha = existing.data.sha
  const up = await api(`/repos/${OWNER}/${REPO}/contents/${rel.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT',
    body: JSON.stringify(body)
  })
  if (up.status === 200 || up.status === 201) console.log('uploaded', rel)
  else console.log('FAIL', rel, up.status, JSON.stringify(up.data).slice(0, 200))
}

// 3. pages
let pages = await api(`/repos/${OWNER}/${REPO}/pages`)
if (pages.status === 404) {
  pages = await api(`/repos/${OWNER}/${REPO}/pages`, {
    method: 'POST',
    body: JSON.stringify({ build_type: 'legacy', source: { branch: 'main', path: '/docs' } })
  })
  console.log('pages created:', pages.status, JSON.stringify(pages.data).slice(0, 240))
} else {
  console.log('pages exists:', pages.status, pages.data?.html_url || '')
}