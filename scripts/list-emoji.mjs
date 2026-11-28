import { readFileSync } from 'node:fs'

const src = readFileSync('src/App.jsx', 'utf8').split('\n')
const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{FE0F}\u{23F0}-\u{23FF}\u{2000}-\u{206F}]/u
const out = []
src.forEach((l, i) => {
  if (emojiRe.test(l)) out.push((i + 1) + ': ' + l.trim().slice(0, 150))
})
console.log(out.join('\n'))
console.log('\ntotal lines with emoji:', out.length)
