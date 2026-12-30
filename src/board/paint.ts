import { getStroke } from 'perfect-freehand'
import type { Camera, Doc, Grid, Item, Point, Box, Tip } from './model.ts'
import { isItem, clamp } from './model.ts'
import {
  center,
  anchor,
  around,
  padding,
  shapePath,
  linePath,
  linePoints,
  overlap,
  handles,
  point,
} from './geometry.ts'
import { renderText, fontFamily, textLayout } from './text.ts'
import { interactive, isPaper } from './widgets.ts'
import { paintInteractive } from './widget-paint.ts'
type Ctx = CanvasRenderingContext2D
export const blue = '#4d87ff'
export function setup(canvas: HTMLCanvasElement, w: number, h: number, dpr: number) {
  const px = Math.max(1, Math.round(w * dpr)),
    py = Math.max(1, Math.round(h * dpr))
  if (canvas.width !== px || canvas.height !== py) {
    canvas.width = px
    canvas.height = py
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return ctx
}
export function cameraTransform(c: Ctx, cam: Camera, w: number, h: number) {
  c.translate(w / 2, h / 2)
  c.scale(cam.z, cam.z)
  c.translate(-cam.x, -cam.y)
}
export function grid(c: Ctx, cam: Camera, w: number, h: number, type: Grid) {
  const dark = type === 'dark'
  c.fillStyle = dark ? '#22252c' : type === 'plain' ? '#ffffff' : '#f7f7f7'
  c.fillRect(0, 0, w, h)
  if (type === 'plain') return
  let step = 12 * cam.z
  while (step < 6) step *= 4
  while (step >= 24) step /= 4
  const x0 = w / 2 - cam.x * cam.z,
    y0 = h / 2 - cam.y * cam.z
  if (type === 'dots') {
    const gap = step * 2
    c.fillStyle = '#cdd1d7'
    for (let x = x0 % gap; x < w; x += gap)
      for (let y = y0 % gap; y < h; y += gap) {
        c.beginPath()
        c.arc(x, y, 1.05, 0, Math.PI * 2)
        c.fill()
      }
    return
  }
  for (const major of [false, true]) {
    if (type === 'ruled' && !major) continue
    c.fillStyle = dark
      ? major
        ? '#363a43'
        : '#292c34'
      : type === 'ruled'
        ? '#dce4ef'
        : major
          ? '#e6e6e6'
          : '#f4f4f4'
    const gap = major ? step * 4 : step
    if (type !== 'ruled') for (let x = x0 % gap; x < w; x += gap) c.fillRect(Math.floor(x), 0, 1, h)
    for (let y = y0 % gap; y < h; y += gap) c.fillRect(0, Math.floor(y), w, 1)
  }
}
const inkCache = new WeakMap<Item, Path2D>()
export function brush(i: Item) {
  let path = inkCache.get(i)
  if (path) return path
  path = new Path2D()
  const pts = i.points!,
    size = i.stroke || 3
  const arr: [number, number, number][] = []
  for (let n = 0; n < pts.length; n += 3) arr.push([pts[n], pts[n + 1], pts[n + 2]])
  if (arr.length === 1) {
    path.arc(arr[0][0], arr[0][1], size * 0.5, 0, Math.PI * 2)
  } else {
    const poly = getStroke(arr, {
      size,
      thinning: i.kind === 'marker' ? 0 : 0.55,
      simulatePressure: false,
      streamline: 0.32,
      smoothing: 0.6,
      last: true,
    })
    if (poly.length) {
      path.moveTo(poly[0][0], poly[0][1])
      for (let n = 0; n < poly.length; n++) {
        const [x, y] = poly[n],
          next = poly[(n + 1) % poly.length]
        path.quadraticCurveTo(x, y, (x + next[0]) / 2, (y + next[1]) / 2)
      }
      path.closePath()
    }
  }
  inkCache.set(i, path)
  return path
}
export function drawInk(c: Ctx, i: Item) {
  c.save()
  c.translate(i.x, i.y)
  c.fillStyle = i.color || '#0c0c0c'
  c.globalAlpha *= i.kind === 'marker' ? 0.42 : 1
  c.fill(brush(i))
  c.restore()
}

function dot(c: Ctx, p: Point, r: number) {
  c.beginPath()
  c.arc(p.x, p.y, r, 0, Math.PI * 2)
  c.fill()
  c.stroke()
}
function tip(c: Ctx, tip: Tip | undefined, a: Point, b: Point, size: number) {
  if (!tip || tip === 'none') return
  const d = clamp(7 + size * 2.15, 9, 65)
  c.save()
  c.setLineDash([])
  c.translate(a.x, a.y)
  c.rotate(Math.atan2(b.y - a.y, b.x - a.x))
  if (tip === 'circle') dot(c, point(0, 0), d * 0.32)
  else {
    const dx = tip === 'bar' ? 0 : d
    c.beginPath()
    c.moveTo(dx, -d * 0.48)
    c.lineTo(0, 0)
    c.lineTo(dx, d * 0.48)
    c.stroke()
  }
  c.restore()
}
export function line(c: Ctx, i: Item) {
  const pts = linePath(i),
    a = pts[0],
    b = pts[pts.length - 1]
  c.beginPath()
  c.moveTo(a.x, a.y)
  for (const p of pts.slice(1)) c.lineTo(p.x, p.y)
  c.stroke()
  c.fillStyle = c.strokeStyle
  tip(c, i.start, a, pts[1], c.lineWidth)
  tip(c, i.end, b, pts[pts.length - 2], c.lineWidth)
}
function shadow(c: Ctx, zoom: number, strength = 0.12, offset = 5) {
  c.shadowBlur = Math.min(60, 12 * zoom)
  c.shadowOffsetY = Math.min(24, offset * zoom)
  c.shadowColor = 'rgba(25,33,45,' + strength + ')'
}
function round(c: Ctx, b: Box, r: number, fill: string, border?: string) {
  c.fillStyle = fill
  c.beginPath()
  c.roundRect(b.x, b.y, b.w, b.h, r)
  c.fill()
  if (border) {
    c.strokeStyle = border
    c.stroke()
  }
}
function label(
  c: Ctx,
  s: string,
  x: number,
  y: number,
  width: number,
  size: number,
  color = '#576074',
  weight = 500,
) {
  c.font = weight + ' ' + size + 'px ' + fontFamily('Montserrat')
  c.fillStyle = color
  c.textAlign = 'left'
  c.textBaseline = 'middle'
  c.fillText(s, x, y, Math.max(1, width))
}
const pictures = new Map<string, HTMLImageElement>()
export function picture(i: Item, refresh?: () => void) {
  if (!i.src) return
  let img = pictures.get(i.src)
  if (!img) {
    img = new Image()
    img.onload = () => {
      img!.onload = null
      refresh?.()
    }
    img.src = i.src
    if (pictures.size >= 64) pictures.delete(pictures.keys().next().value!)
    pictures.set(i.src, img)
  } else if (!img.complete && refresh)
    img.onload = () => {
      img!.onload = null
      refresh()
    }
  return img
}
export function paintItem(c: Ctx, i: Item, z = 1, editing = false, refresh?: () => void) {
  c.save()
  c.globalAlpha *= i.opacity ?? 1
  c.lineCap = 'round'
  c.lineJoin = 'round'
  c.strokeStyle = i.color || '#222630'
  c.lineWidth = i.stroke || 1
  if (i.dash === 'dash') c.setLineDash([6 * c.lineWidth, 4 * c.lineWidth])
  if (i.dash === 'dot') c.setLineDash([0.1, 3 * c.lineWidth])
  const { x, y, w, h } = i
  switch (i.kind) {
    case 'pen':
    case 'marker':
      drawInk(c, i)
      break
    case 'text':
      if (i.fill && i.fill !== 'transparent') {
        round(c, padding(i, 3), 3, i.fill)
      }
      break
    case 'shape': {
      if (interactive(i)) {
        paintInteractive(c, i, refresh)
        c.restore()
        return
      }
      if (isPaper(i)) {
        const margin = Math.min(24, w * 0.1, h * 0.08)
        shadow(c, z, 0.07, 8)
        round(c, i, Math.min(margin, 11), i.fill || '#ffffff', i.color || '#d8deea')
        c.shadowColor = 'transparent'
        label(
          c,
          i.tag || 'Документ',
          x + margin,
          y + margin * 1.2,
          w - 2 * margin,
          margin * 0.69,
          '#617192',
          630,
        )
        c.fillStyle = '#d9e1ef'
        c.fillRect(x + margin, y + margin * 2, w - 2 * margin, 1)
        break
      }
      const path = shapePath(i, i.shape || 'rect')
      if (i.fill && i.fill !== 'transparent') {
        c.fillStyle = i.fill
        c.fill(path)
      }
      if (i.stroke !== 0) c.stroke(path)
      break
    }
    case 'line': {
      line(c, i)
      if (i.text || editing) {
        const { box, size } = textLayout(i)
        round(c, around(center(box), box.w, size * 1.35), 5, i.fill || '#fff')
      }
      break
    }
    case 'note':
      shadow(c, z, 0.12, 6)
      c.fillStyle = i.fill || '#fff89a'
      c.fillRect(x, y, w, h)
      c.shadowColor = 'transparent'
      break
    case 'frame': {
      if (i.name === 'lesson-region') break
      shadow(c, z, 0.065)
      c.lineWidth = 1 / z
      round(c, i, 1, i.fill || '#ffffff', i.color || '#d6dae0')
      c.shadowColor = 'transparent'
      break
    }
    case 'mind':
      c.lineWidth = i.stroke ?? 1.5
      round(c, i, Math.min(24, h * 0.5), i.fill || '#ffffff', i.color || '#ff9431')
      break
    case 'column':
      round(c, i, 15, i.fill || '#edeff3')
      c.fillStyle = i.color || '#9cadcf'
      c.beginPath()
      c.roundRect(x + 16, y + 46, Math.max(1, w - 32), 3, 2)
      c.fill()
      break
    case 'card': {
      shadow(c, z, 0.11, 3)
      round(c, i, 12, i.fill || '#ffffff')
      c.shadowColor = 'transparent'
      c.save()
      c.beginPath()
      c.rect(x, y, w, h)
      c.clip()
      c.fillStyle = i.done ? '#24b681' : i.color || '#f69b4c'
      c.beginPath()
      c.roundRect(x + 14, y + 3, Math.max(12, w * 0.23), 4, 2)
      c.fill()
      label(
        c,
        i.done ? 'Готово' : i.tag || 'Задача',
        x + 16,
        y + h - 20,
        i.owner ? w * 0.45 - 16 : w - 32,
        13,
        i.done ? '#169566' : i.color || '#9a6831',
        600,
      )
      if (i.owner) label(c, i.owner, x + w * 0.52, y + h - 20, w * 0.48 - 12, 13)
      c.restore()
      break
    }
    case 'image': {
      const img = picture(i, refresh)
      if (img?.complete && img.naturalWidth) c.drawImage(img, x, y, w, h)
      else {
        c.fillStyle = '#eef1f4'
        c.fillRect(x, y, w, h)
      }
      break
    }
    case 'embed': {
      c.lineWidth = 1.5
      round(c, i, 14, '#ffffff', '#dce0e6')
      const width = Math.max(2, w - 48),
        u = new URL(i.src!)
      label(c, u.hostname, x + 24, y + h * 0.42, width, Math.min(27, w * 0.07), '#20242c', 650)
      label(c, 'Двойной щелчок, чтобы открыть', x + 24, y + h * 0.62, width, Math.min(16, w * 0.04))
      break
    }
  }
  if (!editing && i.name !== 'lesson-region') renderText(c, i)
  c.restore()
}
export function branches(c: Ctx, i: Item, doc: Doc) {
  if (i.kind !== 'mind' || !i.parent) return
  const parent = doc[i.parent]
  if (!isItem(parent) || parent.kind !== 'mind' || parent.page !== i.page) return
  const a = center(parent),
    b = center(i)
  const horizontal = Math.abs(b.x - a.x) > Math.abs(b.y - a.y)
  const from = anchor(parent, horizontal ? point(b.x, a.y) : point(a.x, b.y))
  const to = anchor(i, horizontal ? point(a.x, b.y) : point(b.x, a.y))
  const m = point((from.x + to.x) / 2, (from.y + to.y) / 2)
  c.save()
  c.strokeStyle = i.color || '#faab59'
  c.lineWidth = 2.8
  c.beginPath()
  c.moveTo(from.x, from.y)
  if (horizontal) c.bezierCurveTo(m.x, from.y, m.x, to.y, to.x, to.y)
  else c.bezierCurveTo(from.x, m.y, to.x, m.y, to.x, to.y)
  c.stroke()
  c.restore()
}
export function scene(
  c: Ctx,
  items: Item[],
  doc: Doc,
  z = 1,
  viewport?: Box,
  edit?: string,
  refresh?: () => void,
) {
  const visible = (i: Item) => !viewport || overlap(viewport, padding(i, Math.max((i.stroke || 0) * 2, 45)))
  for (const i of items)
    if ((i.kind === 'frame' || i.kind === 'column') && visible(i)) paintItem(c, i, z, edit === i.id, refresh)
  for (const i of items) if (i.kind === 'mind') branches(c, i, doc)
  for (const i of items)
    if (i.kind !== 'frame' && i.kind !== 'column' && visible(i)) paintItem(c, i, z, edit === i.id, refresh)
  for (const i of items)
    if (i.kind === 'frame' && i.name === 'lesson-region' && visible(i)) {
      c.save()
      c.strokeStyle = i.color || blue
      c.lineWidth = 1.8 / z
      c.setLineDash([7 / z, 4 / z])
      c.strokeRect(i.x, i.y, i.w, i.h)
      c.setLineDash([])
      const size = 12 / z,
        txt = i.text || 'Занятие'
      c.font = '600 ' + size + 'px ' + fontFamily('Montserrat')
      const width = Math.min(i.w, c.measureText(txt).width + 18 / z)
      // When the frame is partly outside the view, keep the full label on its visible edge.
      const gap = viewport ? (i.y - viewport.y) * z : Infinity
      const left = Math.max(
        i.x - 1 / z,
        viewport ? viewport.x + (viewport.w * z < 720 ? 12 : 70) / z : i.x - 1 / z,
      )
      const top = gap < 86 ? i.y : i.y - 22 / z
      if (viewport && (gap < 58 || left + width > Math.min(viewport.x + viewport.w, i.x + i.w))) {
        c.restore()
        continue
      }
      round(c, { x: left, y: top, w: width, h: 22 / z }, 5 / z, i.color || blue)
      label(c, txt, left + 8 / z, top + 11 / z, width - 14 / z, size, '#fff', 600)
      c.restore()
    }
}
export function selection(
  c: Ctx,
  items: Item[],
  box: Box,
  z: number,
  locked = false,
  editing = false,
  move = false,
) {
  c.save()
  const color = locked ? '#8f96a5' : blue
  c.lineWidth = 1.5 / z
  c.strokeStyle = color
  if (items.length === 1 && items[0].kind === 'line') {
    const i = items[0]
    if (!move) {
      linePoints(i).forEach((p, k) => {
        c.strokeStyle = '#fff'
        c.fillStyle = k === 2 ? '#b9bfcc' : blue
        dot(c, p, 6 / z)
      })
    }
  } else {
    if (items.length > 1) {
      c.strokeStyle = '#80afff'
      for (const i of items) c.strokeRect(i.x, i.y, i.w, i.h)
    }
    c.strokeStyle = color
    c.strokeRect(box.x, box.y, box.w, box.h)
    if (!locked && !move) {
      const simple = box.w * z < 56 || box.h * z < 56
      handles(box).forEach((p, k) => {
        if (k >= 4 && (simple || editing)) return
        c.strokeStyle = '#fff'
        c.fillStyle = k < 4 ? blue : '#b2caff'
        dot(c, p, (k < 4 ? 6 : 4.2) / z)
      })
    }
  }
  c.restore()
}
export function rangeBox(c: Ctx, b: Box, z: number) {
  c.save()
  c.fillStyle = '#4387ff15'
  c.fillRect(b.x, b.y, b.w, b.h)
  c.lineWidth = 1 / z
  c.strokeStyle = blue
  c.strokeRect(b.x, b.y, b.w, b.h)
  c.restore()
}
export function outline(c: Ctx, i: Item, z: number) {
  c.save()
  c.lineWidth = 1.3 / z
  c.strokeStyle = '#81aeff'
  if (i.kind === 'shape') c.stroke(shapePath(i, i.shape || 'rect'))
  else if (i.kind === 'line') line(c, { ...i, start: 'none', end: 'none' })
  else {
    const b = padding(i, 2 / z)
    c.strokeRect(b.x, b.y, b.w, b.h)
  }
  c.restore()
}
export function eraser(c: Ctx, p: Point, r: number, z: number) {
  c.save()
  c.fillStyle = 'rgba(255,255,255,.55)'
  c.strokeStyle = '#646e80'
  c.lineWidth = 1 / z
  dot(c, p, r)
  c.restore()
}
