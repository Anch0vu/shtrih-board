import type { Point, Box, Item, Doc, Shape, Camera } from './model.ts'
import { clamp, isInk, isItem, uid } from './model.ts'
export const point = (x: number, y: number) => ({ x, y })
export const center = (r: Box) => point(r.x + r.w / 2, r.y + r.h / 2)
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const delta = (a: Point, b: Point) => point(a.x - b.x, a.y - b.y)
export const offset = (a: Point, dx: number, dy: number) => point(a.x + dx, a.y + dy)
export const fromPoints = (a: Point, b: Point): Box => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(b.x - a.x),
  h: Math.abs(b.y - a.y),
})
export const around = (p: Point, w: number, h: number): Box => ({ x: p.x - w / 2, y: p.y - h / 2, w, h })
export const inside = (p: Point, r: Box, extra = 0) =>
  p.x >= r.x - extra && p.y >= r.y - extra && p.x <= r.x + r.w + extra && p.y <= r.y + r.h + extra
export const contains = (a: Box, b: Box) =>
  b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h
export const overlap = (a: Box, b: Box) =>
  a.x + a.w >= b.x && b.x + b.w >= a.x && a.y + a.h >= b.y && b.y + b.h >= a.y
export const padding = (r: Box, n: number) => ({ x: r.x - n, y: r.y - n, w: r.w + n * 2, h: r.h + n * 2 })
export const screen = (p: Point, c: Camera, w: number, h: number) =>
  point((p.x - c.x) * c.z + w / 2, (p.y - c.y) * c.z + h / 2)
export const world = (p: Point, c: Camera, w: number, h: number) =>
  point((p.x - w / 2) / c.z + c.x, (p.y - h / 2) / c.z + c.y)
export function zoomAt(c: Camera, w: number, h: number, p: Point, z: number): Camera {
  const a = world(p, c, w, h)
  z = clamp(z, 0.03, 8)
  const b = world(p, { ...c, z }, w, h)
  return { x: c.x + a.x - b.x, y: c.y + a.y - b.y, z }
}
export function union(items: Box[]): Box {
  if (!items.length) return { x: 0, y: 0, w: 0, h: 0 }
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    b = -Infinity
  for (const item of items) {
    l = Math.min(l, item.x)
    r = Math.max(r, item.x + item.w)
    t = Math.min(t, item.y)
    b = Math.max(b, item.y + item.h)
  }
  return { x: l, y: t, w: r - l, h: b - t }
}
export function fit(box: Box, w: number, h: number, margin = 100, max = 3): Camera {
  const z = Math.min(
    (w - Math.min(w * 0.38, margin * 2)) / Math.max(1, box.w),
    (h - Math.min(h * 0.38, margin * 2)) / Math.max(1, box.h),
  )
  return { ...center(box), z: clamp(z, 0.03, max) }
}
export function segmentDistance(p: Point, a: Point, b: Point) {
  const u = b.x - a.x,
    v = b.y - a.y
  const t = clamp(((p.x - a.x) * u + (p.y - a.y) * v) / (u * u + v * v || 1), 0, 1)
  return Math.hypot(p.x - a.x - u * t, p.y - a.y - v * t)
}
export function constrained(a: Point, b: Point, angle = false) {
  if (angle) {
    const phi = (Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 4) / Math.PI) * Math.PI) / 4,
      d = dist(a, b)
    return offset(a, d * Math.cos(phi), d * Math.sin(phi))
  }
  const size = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
  return offset(a, size * (b.x < a.x ? -1 : 1), size * (b.y < a.y ? -1 : 1))
}
export function inkItem(item: Item, absolute: number[]): Item {
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    b = -Infinity
  for (let n = 0; n < absolute.length; n += 3) {
    x = Math.min(x, absolute[n])
    y = Math.min(y, absolute[n + 1])
    r = Math.max(r, absolute[n])
    b = Math.max(b, absolute[n + 1])
  }
  const points = absolute.map((v, n) => (n % 3 === 0 ? v - x : n % 3 === 1 ? v - y : v))
  return { ...item, x, y, w: Math.max(0.5, r - x), h: Math.max(0.5, b - y), points }
}
export function cutStroke(item: Item, p: Point, r: number) {
  const pts = item.points!,
    parts: number[][] = []
  let part: number[] = []
  const radius = r + (item.stroke || 2) * 0.5
  const check = (x: number, y: number, pressure: number) => {
    if (Math.hypot(x - p.x, y - p.y) > radius) part.push(x, y, pressure)
    else if (part.length) {
      parts.push(part)
      part = []
    }
  }
  check(item.x + pts[0], item.y + pts[1], pts[2])
  for (let j = 3; j < pts.length; j += 3) {
    const a = point(item.x + pts[j - 3], item.y + pts[j - 2]),
      b = point(item.x + pts[j], item.y + pts[j + 1])
    if (segmentDistance(p, a, b) < radius) {
      const samples = Math.min(512, Math.ceil(dist(a, b) / Math.max(1, r * 0.35)))
      for (let i = 1; i < samples; i++) {
        const t = i / samples
        check(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, pts[j - 1] + (pts[j + 2] - pts[j - 1]) * t)
      }
    }
    check(b.x, b.y, pts[j + 2])
  }
  if (part.length) parts.push(part)
  return parts.map((points, i) => inkItem({ ...item, id: i ? uid() : item.id }, points))
}
function controlPoint(a: Point, b: Point, m: Point) {
  return point(2 * m.x - (a.x + b.x) / 2, 2 * m.y - (a.y + b.y) / 2)
}
const quadratic = (a: number, c: number, b: number, t: number) =>
  a * (1 - t) * (1 - t) + 2 * c * (1 - t) * t + b * t * t
function curveBounds(a: Point, b: Point, m: Point) {
  // A quadratic can go beyond both ends and the middle handle.
  const c = controlPoint(a, b, m)
  const at = (u: number, v: number, w: number) => {
    const t = (u - v) / (u - 2 * v + w)
    return t > 0 && t < 1 ? quadratic(u, v, w, t) : u
  }
  const edge = point(at(a.x, c.x, b.x), at(a.y, c.y, b.y))
  return union([fromPoints(a, b), fromPoints(m, edge)])
}
export function lineItem(item: Item, a: Point, b: Point, m?: Point): Item {
  const rect = fromPoints(a, b)
  const box = m ? (item.curve === 'elbow' ? union([rect, { ...m, w: 0, h: 0 }]) : curveBounds(a, b, m)) : rect
  const pts = [a.x - box.x, a.y - box.y, b.x - box.x, b.y - box.y]
  if (m) pts.push(m.x - box.x, m.y - box.y)
  return { ...item, ...box, points: pts }
}
export function canAttach(i: Item) {
  return !i.locked && !isInk(i) && !['image', 'embed', 'line', 'frame', 'column'].includes(i.kind)
}
export function connection(i: Item, a: Point, b: Point, from?: Item, to?: Item) {
  // Marks drawn within a single object are annotations, not connections to its edges.
  const same = from?.id === to?.id
  const m =
    i.curve === 'curve' ? offset(center(fromPoints(a, b)), (b.y - a.y) * 0.14, (a.x - b.x) * 0.14) : undefined
  return lineItem({ ...i, from: same ? undefined : from?.id, to: same ? undefined : to?.id }, a, b, m)
}
// Routing is derived from the connected objects, never stored in the shared document.
const verticalRoute = new WeakMap<Item, boolean>()
function verticalElbow(i: Item, a: Point, b: Point) {
  return verticalRoute.get(i) ?? Math.abs(b.x - a.x) < Math.abs(b.y - a.y)
}
export function linePoints(i: Item) {
  const p = i.points!
  const a = offset(i, p[0], p[1]),
    b = offset(i, p[2], p[3])
  const m = p.length === 6 ? offset(i, p[4], p[5]) : center(fromPoints(a, b))
  if (i.curve === 'elbow') {
    if (verticalElbow(i, a, b)) m.x = (a.x + b.x) / 2
    else m.y = (a.y + b.y) / 2
  }
  return [a, b, m]
}
export function anchor(i: Item, towards: Point) {
  const c = center(i),
    d = delta(towards, c)
  const rx = Math.max(0.5, i.w / 2),
    ry = Math.max(0.5, i.h / 2)
  const n =
    i.shape === 'ellipse'
      ? Math.hypot(d.x / rx, d.y / ry)
      : i.shape === 'diamond'
        ? Math.abs(d.x / rx) + Math.abs(d.y / ry)
        : Math.max(Math.abs(d.x) / rx, Math.abs(d.y) / ry)
  return n ? offset(c, d.x / n, d.y / n) : c
}
export function resolvedLine(i: Item, doc: Doc): Item {
  if (i.kind !== 'line' || (!i.from && !i.to)) return i
  const [a, b, m] = linePoints(i)
  const f = i.from ? doc[i.from] : null,
    t = i.to ? doc[i.to] : null
  const from = f && isItem(f) && f.page === i.page ? f : null,
    to = t && isItem(t) && t.page === i.page ? t : null
  if (i.curve === 'elbow') {
    const p = from ? center(from) : a,
      q = to ? center(to) : b
    const gapX = Math.abs(p.x - q.x) - ((from?.w || 0) + (to?.w || 0)) / 2
    const gapY = Math.abs(p.y - q.y) - ((from?.h || 0) + (to?.h || 0)) / 2
    const vertical = gapX < gapY
    const start = from ? anchor(from, vertical ? point(p.x, q.y) : point(q.x, p.y)) : a
    const end = to ? anchor(to, vertical ? point(q.x, p.y) : point(p.x, q.y)) : b
    const resolved = lineItem(i, start, end, i.points!.length === 6 ? m : undefined)
    verticalRoute.set(resolved, vertical)
    return resolved
  }
  const begin = from ? anchor(from, to ? center(to) : b) : a,
    end = to ? anchor(to, from ? center(from) : a) : b
  return lineItem(i, begin, end, i.points!.length === 6 ? m : undefined)
}
export function linePath(i: Item): Point[] {
  const [a, b, m] = linePoints(i)
  if (i.curve === 'elbow') {
    const path = verticalElbow(i, a, b)
      ? [a, point(a.x, m.y), point(b.x, m.y), b]
      : [a, point(m.x, a.y), point(m.x, b.y), b]
    // Drop zero-length segments so the arrowhead always has a direction.
    const unique = path.filter((p, k) => !k || dist(p, path[k - 1]) > 1e-7)
    return unique.length <= 2 || (a.x === b.x && m.x === a.x) || (a.y === b.y && m.y === a.y)
      ? [a, b]
      : unique
  }
  if (i.curve !== 'curve' && i.points!.length === 4) return [a, b]
  const control = controlPoint(a, b, m)
  return Array.from({ length: 33 }, (_, j) => {
    const t = j / 32
    return point(quadratic(a.x, control.x, b.x, t), quadratic(a.y, control.y, b.y, t))
  })
}
export function hit(i: Item, p: Point, tol: number, erase = false) {
  const radius = tol + (i.stroke || 0) * 0.5
  if (i.kind === 'frame' && inside(p, { x: i.x, y: i.y - 26, w: Math.max(80, i.w), h: 26 }, tol)) return true
  if (
    i.kind === 'line' &&
    i.text &&
    inside(p, around(linePoints(i)[2], Math.max(40, Math.min(480, i.text.length * 9)), 26))
  )
    return true
  if (!inside(p, i, radius)) return false
  if (isInk(i)) {
    const pts = i.points!
    let a = offset(i, pts[0], pts[1])
    if (dist(a, p) <= radius) return true
    for (let n = 3; n < pts.length; n += 3) {
      const b = offset(i, pts[n], pts[n + 1])
      if (segmentDistance(p, a, b) <= radius) return true
      a = b
    }
    return false
  }
  if (i.kind === 'line') {
    const line = linePath(i)
    for (let j = 1; j < line.length; j++) if (segmentDistance(p, line[j - 1], line[j]) <= radius) return true
    return false
  }
  if (i.kind === 'frame' || i.kind === 'column') {
    const title = i.kind === 'column' ? 48 : 0
    return p.y < i.y + title + radius || !inside(p, i, -radius)
  }
  if (i.kind === 'shape') {
    const c = center(i)
    if (i.shape === 'ellipse')
      return Math.hypot((p.x - c.x) / (i.w / 2 + radius), (p.y - c.y) / (i.h / 2 + radius)) <= 1
    if (i.shape === 'diamond')
      return Math.abs(p.x - c.x) / (i.w / 2 + radius) + Math.abs(p.y - c.y) / (i.h / 2 + radius) <= 1
    if (
      erase &&
      (!i.fill || i.fill === 'transparent') &&
      !i.text &&
      ['rect', 'round'].includes(i.shape || '')
    )
      return !inside(p, i, -radius)
  }
  return true
}
export const grips = ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w'] as const
export type Grip = (typeof grips)[number]
export function handles(b: Box) {
  const { x, y, w, h } = b
  return [
    point(x, y),
    point(x + w, y),
    point(x + w, y + h),
    point(x, y + h),
    point(x + w / 2, y),
    point(x + w, y + h / 2),
    point(x + w / 2, y + h),
    point(x, y + h / 2),
  ]
}
export function resizeBox(box: Box, grip: Grip, p: Point, proportional: boolean): Box {
  let { x, y, w, h } = box
  const right = x + w,
    bottom = y + h
  if (grip.includes('w')) {
    x = Math.min(right - 6, p.x)
    w = right - x
  }
  if (grip.includes('n')) {
    y = Math.min(bottom - 6, p.y)
    h = bottom - y
  }
  if (grip.includes('e')) w = Math.max(6, p.x - x)
  if (grip.includes('s')) h = Math.max(6, p.y - y)
  if (proportional && grip.length === 2) {
    const r = box.w / Math.max(0.1, box.h)
    if (w > h * r) h = w / Math.max(0.01, r)
    else w = h * r
    if (grip.includes('w')) x = right - w
    if (grip.includes('n')) y = bottom - h
  }
  return { x, y, w, h }
}
export function resizeItem(i: Item, old: Box, next: Box) {
  const sx = next.w / Math.max(0.01, old.w),
    sy = next.h / Math.max(0.01, old.h)
  const n: Item = {
    ...i,
    x: next.x + (i.x - old.x) * sx,
    y: next.y + (i.y - old.y) * sy,
    w: i.w * sx,
    h: i.h * sy,
  }
  if (i.points)
    n.points = i.points.map((v, k) =>
      i.kind === 'line' ? v * (k % 2 ? sy : sx) : k % 3 === 2 ? v : v * (k % 3 === 0 ? sx : sy),
    )
  if (i.size && i.kind !== 'frame') n.size = clamp(i.size * Math.min(sx, sy), 6, 512)
  return n
}
export function shapePath(b: Box, shape: Shape): Path2D {
  const p = new Path2D(),
    { x, y, w, h } = b
  const poly = (points: number[][]) => {
    points.forEach(([a, b], n) => {
      if (!n) p.moveTo(x + w * a, y + h * b)
      else p.lineTo(x + w * a, y + h * b)
    })
    p.closePath()
  }
  const radial = (count: number, offset = -Math.PI / 2, star = false) =>
    poly(
      Array.from({ length: count }, (_, n) => {
        const angle = (n * 2 * Math.PI) / count + offset,
          r = star && n % 2 ? 0.22 : 0.5
        return [0.5 + Math.cos(angle) * r, 0.5 + Math.sin(angle) * r]
      }),
    )
  switch (shape) {
    case 'rect':
      p.rect(x, y, w, h)
      break
    case 'round':
      p.roundRect(x, y, w, h, Math.min(w, h) * 0.15)
      break
    case 'ellipse':
      p.ellipse(x + w * 0.5, y + h * 0.5, Math.abs(w * 0.5), Math.abs(h * 0.5), 0, 0, Math.PI * 2)
      break
    case 'triangle':
      poly([
        [0.5, 0],
        [1, 1],
        [0, 1],
      ])
      break
    case 'rightTriangle':
      poly([
        [0, 0],
        [1, 1],
        [0, 1],
      ])
      break
    case 'diamond':
      radial(4)
      break
    case 'hexagon':
      radial(6, 0)
      break
    case 'pentagon':
      radial(5)
      break
    case 'octagon':
      radial(8, Math.PI / 8)
      break
    case 'slant':
      poly([
        [0.22, 0],
        [1, 0],
        [0.78, 1],
        [0, 1],
      ])
      break
    case 'trapezoid':
      poly([
        [0.18, 0],
        [0.82, 0],
        [1, 1],
        [0, 1],
      ])
      break
    case 'blockArrow':
      poly([
        [0, 0.28],
        [0.62, 0.28],
        [0.62, 0],
        [1, 0.5],
        [0.62, 1],
        [0.62, 0.72],
        [0, 0.72],
      ])
      break
    case 'cross':
      poly([
        [0.32, 0],
        [0.68, 0],
        [0.68, 0.32],
        [1, 0.32],
        [1, 0.68],
        [0.68, 0.68],
        [0.68, 1],
        [0.32, 1],
        [0.32, 0.68],
        [0, 0.68],
        [0, 0.32],
        [0.32, 0.32],
      ])
      break
    case 'star':
      radial(10, -Math.PI / 2, true)
      break
    case 'heart':
      p.moveTo(x + w * 0.5, y + h * 0.22)
      p.bezierCurveTo(x + w * 0.07, y - h * 0.33, x - w * 0.4, y + h * 0.35, x + w * 0.5, y + h)
      p.bezierCurveTo(x + w * 1.4, y + h * 0.35, x + w * 0.93, y - h * 0.33, x + w * 0.5, y + h * 0.22)
      p.closePath()
      break
    case 'bubble':
      p.moveTo(x + w * 0.08, y)
      p.lineTo(x + w * 0.92, y)
      p.quadraticCurveTo(x + w, y, x + w, y + h * 0.1)
      p.lineTo(x + w, y + h * 0.7)
      p.quadraticCurveTo(x + w, y + h * 0.8, x + w * 0.92, y + h * 0.8)
      p.lineTo(x + w * 0.42, y + h * 0.8)
      p.lineTo(x + w * 0.22, y + h)
      p.lineTo(x + w * 0.24, y + h * 0.8)
      p.lineTo(x + w * 0.08, y + h * 0.8)
      p.quadraticCurveTo(x, y + h * 0.8, x, y + h * 0.7)
      p.lineTo(x, y + h * 0.1)
      p.quadraticCurveTo(x, y, x + w * 0.08, y)
      p.closePath()
      break
    case 'cylinder':
      p.ellipse(x + w * 0.5, y + h * 0.14, w * 0.5, h * 0.14, 0, Math.PI, Math.PI * 2)
      p.lineTo(x + w, y + h * 0.86)
      p.ellipse(x + w * 0.5, y + h * 0.86, w * 0.5, h * 0.14, 0, 0, Math.PI)
      p.closePath()
      p.moveTo(x, y + h * 0.14)
      p.ellipse(x + w * 0.5, y + h * 0.14, w * 0.5, h * 0.14, 0, Math.PI, 0, true)
      break
    case 'cloud':
      p.moveTo(x + w * 0.26, y + h * 0.89)
      p.bezierCurveTo(x - w * 0.12, y + h * 0.92, x - w * 0.04, y + h * 0.3, x + w * 0.19, y + h * 0.38)
      p.bezierCurveTo(x + w * 0.18, y + h * 0.08, x + w * 0.4, y - h * 0.1, x + w * 0.58, y + h * 0.15)
      p.bezierCurveTo(x + w * 0.77, y, x + w * 0.92, y + h * 0.19, x + w * 0.86, y + h * 0.41)
      p.bezierCurveTo(x + w * 1.13, y + h * 0.5, x + w * 0.96, y + h * 1.05, x + w * 0.69, y + h * 0.87)
      p.bezierCurveTo(x + w * 0.61, y + h * 1.05, x + w * 0.33, y + h, x + w * 0.26, y + h * 0.89)
      p.closePath()
      break
  }
  return p
}
