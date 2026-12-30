import type { Box, Item, FontName } from './model.ts'
import { clamp } from './model.ts'
import { around, center, linePoints, padding } from './geometry.ts'
import { isPaper, isCell } from './widgets.ts'
export const fontFamily = (name: FontName = 'Open Sans') =>
  ['Montserrat', 'Open Sans', 'Caveat'].includes(name)
    ? '"' + name + ' Variable", Arial, sans-serif'
    : name + ', sans-serif'
export const font = (i: Item, size: number) =>
  (i.italic ? 'italic ' : '') + (i.bold ? '700 ' : '400 ') + size + 'px ' + fontFamily(i.font)
export const textColor = (i: Item) => i.ink || '#18191f'
export const readable = (color: string) => {
  if (color === 'transparent') return '#18191f'
  const n = parseInt(color.slice(1), 16)
  return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 145 ? '#18191f' : '#ffffff'
}
let helper: CanvasRenderingContext2D
function context() {
  if (!helper) helper = document.createElement('canvas').getContext('2d')!
  return helper
}
export function lineWidth(t: string, i: Item, size: number) {
  const c = context()
  c.font = font(i, size)
  return c.measureText(t).width
}
function breakLines(text: string, c: CanvasRenderingContext2D, width: number, maxRows = 1024) {
  const lines: string[] = []
  for (const para of text.split('\n')) {
    if (lines.length >= maxRows) break
    let row = ''
    if (para.length < 500 && c.measureText(para).width <= width) {
      lines.push(para)
      continue
    }
    const parts = para.match(/\S+\s*|\s+/gu) || []
    for (const word of parts) {
      if (lines.length >= maxRows) break
      if (row && c.measureText((row + word).trimEnd()).width > width) {
        lines.push(row.trimEnd())
        row = ''
      }
      if (word.length > 1 && c.measureText(word.trimEnd()).width > width) {
        for (const letter of word) {
          if (row && c.measureText(row + letter).width > width) {
            lines.push(row)
            row = ''
          }
          row += letter
          if (lines.length >= maxRows) break
        }
      } else row += word
    }
    lines.push(row.trimEnd())
  }
  return lines
}
export type Layout = {
  box: Box
  size: number
  line: number
  rows: string[]
  align: 'left' | 'right' | 'center'
  y: number
}
let memo = new WeakMap<Item, Layout>()
export function resetMetrics() {
  memo = new WeakMap()
}
export function textLayout(i: Item): Layout {
  const cached = memo.get(i)
  if (cached) return cached
  const c = context()
  const t =
    (i.bullet
      ? (i.text || '')
          .split('\n')
          .map((s) => '• ' + s)
          .join('\n')
      : i.text) || ''
  const isText = i.kind === 'text'
  let size = i.size || (i.kind === 'note' ? 42 : i.kind === 'mind' ? 22 : 18)
  let box: Box = padding(i, -Math.min(i.w * 0.08, i.h * 0.08, 14))
  if (isText) box = { x: i.x, y: i.y, w: Math.max(i.w, 10), h: i.h }
  if (isPaper(i)) {
    const pad = Math.min(24, i.w * 0.1, i.h * 0.08)
    box = { x: i.x + pad, y: i.y + 2.7 * pad, w: i.w - 2 * pad, h: i.h - 3.7 * pad }
  }
  if (i.kind === 'card')
    box = { x: i.x + 16, y: i.y + 16, w: Math.max(1, i.w - 32), h: Math.max(1, i.h - 52) }
  if (i.kind === 'column') box = { x: i.x + 16, y: i.y + 10, w: i.w - 32, h: 30 }
  if (i.kind === 'frame') box = { x: i.x, y: i.y - 26, w: Math.max(i.w, 100), h: 24 }
  if (i.kind === 'line')
    box = around(linePoints(i)[2], clamp(lineWidth(t || 'Подпись', i, size) + 12, 80, 480), size * 2)
  if (
    i.kind === 'shape' &&
    ['ellipse', 'diamond', 'triangle', 'star', 'heart', 'bubble'].includes(i.shape || '')
  ) {
    box = around(center(i), i.w * 0.65, i.h * 0.55)
    if (i.shape === 'triangle') box.y += i.h * 0.13
    if (i.shape === 'bubble') box.y -= i.h * 0.1
  }
  box.w = Math.max(1, box.w)
  box.h = Math.max(1, box.h)
  const align = i.align || (['text', 'frame', 'card', 'column'].includes(i.kind) ? 'left' : 'center')
  const wrap = (s: number, max?: number) => {
    c.font = font(i, s)
    return breakLines(t, c, Math.max(1, box.w - 0.5), max)
  }
  if ((!i.size && i.kind === 'note') || (isCell(i) && wrap(size).length * size * 1.28 > box.h)) {
    // Preserve words, only split an unbroken token that cannot fit at 6 px.
    c.font = font(i, 100)
    const wordWidth = Math.max(...t.split(/\s+/gu).map((word) => c.measureText(word).width), 1)
    let lo = 6,
      hi = Math.max(
        6,
        Math.min(isCell(i) ? size : 128, box.h * 0.54, box.w * 0.54, (100 * (box.w - 1)) / wordWidth),
      )
    for (let n = 0; n < 8; n++) {
      const s = (lo + hi) / 2,
        rows = wrap(s, Math.ceil(box.h / (s * 1.28)) + 1)
      if (rows.length * 1.28 * s <= box.h && rows.every((row) => c.measureText(row).width <= box.w)) lo = s
      else hi = s
    }
    size = Math.max(6, Math.floor(lo))
  }
  const rows = wrap(size)
  const line = size * 1.28
  const y =
    box.y + (isText || isPaper(i) || i.kind === 'card' ? 0 : Math.max(0, (box.h - line * rows.length) / 2))
  const value = { box, size, line, rows, align, y }
  memo.set(i, value)
  return value
}
export function adjustText(i: Item, autoWidth = false): Item {
  if (isPaper(i)) {
    const { line, rows } = textLayout(i)
    return { ...i, h: Math.max(i.h, Math.ceil(rows.length * line + 90)) }
  }
  if (i.kind !== 'text' && i.kind !== 'mind' && i.kind !== 'card') return i
  const size = i.size || 20
  let w = i.w
  if (autoWidth && i.kind !== 'card') {
    const c = context()
    c.font = font(i, size)
    const widths = (i.text || '').split('\n').map((row) => c.measureText(row).width)
    w = clamp(
      Math.ceil(Math.max(...widths)) + (i.bullet ? size : 0) + (i.kind === 'mind' ? 44 : 4),
      i.kind === 'mind' ? 144 : 14,
      i.kind === 'mind' ? 420 : 810,
    )
  }
  const rows = textLayout({ ...i, w }).rows
  const lineH = Math.ceil(rows.length * size * 1.28)
  const h =
    i.kind === 'text' ? lineH : i.kind === 'card' ? Math.max(i.h, lineH + 55) : Math.max(58, lineH + 26)
  return { ...i, w, h }
}
export function renderText(c: CanvasRenderingContext2D, i: Item) {
  if (!i.text) return
  const { box, size, line, rows, align, y } = textLayout(i)
  c.save()
  const x = box.x + (align === 'center' ? box.w / 2 : align === 'right' ? box.w : 0)
  c.beginPath()
  c.rect(box.x - 2, box.y - 1, box.w + 4, box.h + 4)
  c.clip()
  c.font = font(i, size)
  c.textAlign = align
  c.textBaseline = 'middle'
  c.fillStyle = textColor(i)
  for (let n = 0; n < rows.length; n++) {
    const row = rows[n],
      base = y + line * (n + 0.5)
    if (base > box.y + box.h + line * 0.5) break
    c.fillText(row, x, base, box.w)
    if (i.link || i.done) {
      const width = Math.min(c.measureText(row).width, box.w)
      c.fillRect(
        x - (align === 'center' ? width / 2 : align === 'right' ? width : 0),
        base + (i.done ? 0 : size * 0.52),
        width,
        Math.max(0.7, size * 0.055),
      )
    }
  }
  c.restore()
}
