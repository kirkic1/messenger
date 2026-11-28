import { readFileSync } from 'node:fs'

const src = readFileSync('src/App.jsx', 'utf8')
const css = readFileSync('src/styles.css', 'utf8')

const used = new Set()
const re1 = /className="([^"]+)"/g
const re2 = /className=\{`([^`]+)`\}/g
const re3 = /className=\{'([^']+)'\}/g
for (const re of [re1, re2, re3]) {
  for (const m of src.matchAll(re)) {
    for (const c of m[1].split(/\s+/)) {
      const t = c.trim()
      if (!t || t.includes('$') || t.includes('{')) continue
      used.add(t)
    }
  }
}
const defined = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]))
const list = [...used].sort()
console.log('USED (' + list.length + '):')
console.log(list.join(' '))
console.log()
console.log('USED but NOT styled:', [...used].filter((c) => !defined.has(c)).join(' '))
console.log()
console.log('CSS classes:', defined.size)
