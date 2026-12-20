/**
 * Materialize assets/sample-scene.png when the binary asset is absent
 * (for example in a fresh git clone). Pure Node: draws a 1200x675 abstract
 * scene (gradient background, soft circles, ascending bars and trend line)
 * and encodes it as a PNG with zlib.
 */
import { access, mkdir, writeFile } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const target = join(root, 'assets/sample-scene.png')

const W = 1200
const H = 675

function makeCanvas() {
  return { w: W, h: H, data: Buffer.alloc(W * H * 3) }
}

function setPixel(c, x, y, [r, g, b], alpha = 1) {
  if (x < 0 || y < 0 || x >= c.w || y >= c.h) return
  const i = (y * c.w + x) * 3
  c.data[i] = Math.round(c.data[i] * (1 - alpha) + r * alpha)
  c.data[i + 1] = Math.round(c.data[i + 1] * (1 - alpha) + g * alpha)
  c.data[i + 2] = Math.round(c.data[i + 2] * (1 - alpha) + b * alpha)
}

const hex = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]

function fillGradient(c, top, bottom) {
  const a = hex(top)
  const b = hex(bottom)
  for (let y = 0; y < c.h; y += 1) {
    const t = y / (c.h - 1)
    const col = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
    for (let x = 0; x < c.w; x += 1) setPixel(c, x, y, col)
  }
}

function circle(c, cx, cy, r, color, alpha = 1) {
  const [cr, cg, cb] = hex(color)
  const r2 = r * r
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(c.h - 1, Math.ceil(cy + r)); y += 1) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(c.w - 1, Math.ceil(cx + r)); x += 1) {
      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy <= r2) setPixel(c, x, y, [cr, cg, cb], alpha)
    }
  }
}

function rect(c, x, y, w, h, color, alpha = 1) {
  const [cr, cg, cb] = hex(color)
  for (let yy = Math.floor(y); yy < Math.floor(y + h); yy += 1) {
    for (let xx = Math.floor(x); xx < Math.floor(x + w); xx += 1) setPixel(c, xx, yy, [cr, cg, cb], alpha)
  }
}

function thickLine(c, x0, y0, x1, y1, width, color, alpha = 1) {
  const [cr, cg, cb] = hex(color)
  const dx = x1 - x0
  const dy = y1 - y0
  const steps = Math.ceil(Math.hypot(dx, dy) * 2)
  const half = width / 2
  for (let s = 0; s <= steps; s += 1) {
    const t = s / steps
    const cx = x0 + dx * t
    const cy = y0 + dy * t
    for (let yy = Math.floor(cy - half); yy <= Math.ceil(cy + half); yy += 1) {
      for (let xx = Math.floor(cx - half); xx <= Math.ceil(cx + half); xx += 1) {
        if ((xx - cx) ** 2 + (yy - cy) ** 2 <= half * half) setPixel(c, xx, yy, [cr, cg, cb], alpha)
      }
    }
  }
}

function crc32(buf) {
  let c
  let crc = 0xffffffff
  for (let n = 0; n < buf.length; n += 1) {
    c = (crc ^ buf[n]) & 0xff
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = c ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function encodePng(c) {
  const stride = c.w * 3 + 1
  const raw = Buffer.alloc(stride * c.h)
  for (let y = 0; y < c.h; y += 1) {
    raw[y * stride] = 0
    c.data.copy(raw, y * stride + 1, y * c.w * 3, (y + 1) * c.w * 3)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(c.w, 0)
  ihdr.writeUInt32BE(c.h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function draw() {
  const c = makeCanvas()
  fillGradient(c, 'F4F8FE', 'DCE9FA')
  circle(c, 1010, 130, 210, '38BDF8', 0.18)
  circle(c, 140, 590, 170, '1D4ED8', 0.12)
  rect(c, 0, 540, W, 135, '1E3A8A', 0.08)

  const bars = [
    { x: 170, h: 150, color: '93C5FD' },
    { x: 330, h: 225, color: '60A5FA' },
    { x: 490, h: 310, color: '3B82F6' },
    { x: 650, h: 405, color: '2563EB' },
    { x: 810, h: 490, color: '1D4ED8' },
  ]
  const baseY = 575
  bars.forEach((b) => rect(c, b.x, baseY - b.h, 110, b.h, b.color, 0.92))
  thickLine(c, 225, baseY - 150, 385, baseY - 225, 12, 'F59E0B')
  thickLine(c, 385, baseY - 225, 545, baseY - 310, 12, 'F59E0B')
  thickLine(c, 545, baseY - 310, 705, baseY - 405, 12, 'F59E0B')
  thickLine(c, 705, baseY - 405, 865, baseY - 490, 12, 'F59E0B')
  ;[[225, baseY - 150], [385, baseY - 225], [545, baseY - 310], [705, baseY - 405], [865, baseY - 490]].forEach(([x, y]) => circle(c, x, y, 15, 'FFFFFF'))
  ;[[225, baseY - 150], [385, baseY - 225], [545, baseY - 310], [705, baseY - 405], [865, baseY - 490]].forEach(([x, y]) => circle(c, x, y, 9, 'D97706'))
  return encodePng(c)
}

try {
  await access(target)
} catch {
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, draw())
  console.log('assets/sample-scene.png generated')
}
