import { writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const crcTable = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()

function crc32(buf) {
  let c = ~0
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return ~c >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const t = Buffer.from(type)
  const cr = Buffer.alloc(4)
  cr.writeUInt32BE(crc32(Buffer.concat([t, data])))
  return Buffer.concat([len, t, data, cr])
}

function png(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const mix = (a, b, t) => a + (b - a) * t

function draw(size, round) {
  const px = Buffer.alloc(size * size * 4)
  const cx = size / 2
  const cy = size / 2
  const R = size * 0.5
  const bubbleR = size * 0.33
  const bx = size * 0.5
  const by = size * 0.48
  const dotR = size * 0.032

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      let r = 14, g = 15, b = 18, a = 255

      if (round) {
        const d = Math.hypot(x - cx, y - cy)
        if (d > R) a = 0
        else if (d > R - 1.5) a = Math.round(255 * (R - d) / 1.5)
      } else {
        const rad = size * 0.22
        const dx = Math.max(Math.abs(x - cx) - (cx - rad), 0)
        const dy = Math.max(Math.abs(y - cy) - (cy - rad), 0)
        if (Math.hypot(dx, dy) > rad) a = 0
      }

      const d = Math.hypot(x - bx, y - by)
      if (d < bubbleR) {
        const t = Math.max(0, Math.min(1, (x - (bx - bubbleR)) / (2 * bubbleR)))
        r = Math.round(mix(59, 139, t))
        g = Math.round(mix(130, 92, t))
        b = Math.round(mix(246, 246, t))
      }

      for (const ox of [-size * 0.11, 0, size * 0.11]) {
        if (Math.hypot(x - (bx + ox), y - by) < dotR) { r = 14; g = 15; b = 18 }
      }

      px[i] = r
      px[i + 1] = g
      px[i + 2] = b
      px[i + 3] = a
    }
  }
  return png(size, size, px)
}

const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 }
mkdirSync('android-config/icons', { recursive: true })
for (const [name, size] of Object.entries(sizes)) {
  writeFileSync(`android-config/icons/ic_launcher_${name}.png`, draw(size, false))
  writeFileSync(`android-config/icons/ic_launcher_round_${name}.png`, draw(size, true))
}
console.log('icons generated:', Object.keys(sizes).join(', '))