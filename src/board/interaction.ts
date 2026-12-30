import type { Editor } from './editor.ts'
import type { Camera, Point, Item, Box, Tool } from './model.ts'
import { bounds, isInk, validEntry, isItem, editable, clamp } from './model.ts'
import { adjustText } from './text.ts'
import { interactive, isPaper, singleTable, onSpinButton, play } from './widgets.ts'
import {
  canAttach,
  connection,
  center,
  offset,
  delta,
  fromPoints,
  handles,
  hit,
  resizeBox,
  constrained,
  grips,
  resizeItem,
  inkItem,
  lineItem,
  cutStroke,
  point,
  contains,
  dist,
  linePoints,
  union,
  inside,
  overlap,
  around,
  world,
} from './geometry.ts'
import { frameFormats } from './editor.ts'

type Gesture = {
  action:
    | 'pan'
    | 'ink'
    | 'erase'
    | 'laser'
    | 'move'
    | 'marquee'
    | 'resize'
    | 'lineHandle'
    | 'draw'
    | 'place'
    | 'click'
  start: Point
  origin: Point
  cam: Camera
  last: Point
  changed: boolean
  id: number
  items: Item[]
  handle: number
  box: Box
  draft?: Item
  pts: number[]
  extend: string[]
  clicked?: Item
  started: number
}
function typing(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    !!target.closest('input:not([type="range"]):not([type="color"]),textarea,select,[contenteditable="true"]')
  )
}
const pos = (e: PointerEvent | MouseEvent | WheelEvent | DragEvent) => point(e.clientX, e.clientY)
const pressure = (e: PointerEvent) => (e.pointerType === 'pen' ? clamp(e.pressure || 0.32, 0.08, 1) : 0.5)
export class Interaction {
  private e: Editor
  private node?: HTMLCanvasElement
  private g?: Gesture
  private points = new Map<number, Point>()
  private pinch?: { start: Point; dist: number; cam: Camera }
  private touchTap?: { p: Point; time: number }
  private penDown = false
  ink?: Item
  laser: Array<Point & { time: number }> = []
  pointer?: Point
  space = false
  constructor(e: Editor) {
    this.e = e
  }
  get moving() {
    return !!this.g?.changed && ['move', 'resize', 'lineHandle', 'marquee'].includes(this.g.action)
  }
  get dragging() {
    return !!this.g
  }
  attach(node: HTMLCanvasElement) {
    this.node = node
    node.addEventListener('pointerdown', this.down)
    node.addEventListener('pointermove', this.move)
    node.addEventListener('pointerup', this.up)
    node.addEventListener('pointercancel', this.cancel)
    node.addEventListener('lostpointercapture', this.lost)
    node.addEventListener('pointerleave', this.leave)
    node.addEventListener('dblclick', this.double)
    node.addEventListener('contextmenu', this.context)
    node.addEventListener('wheel', this.wheel, { passive: false })
    window.addEventListener('keydown', this.keyDown)
    window.addEventListener('keyup', this.keyUp)
    window.addEventListener('paste', this.paste)
    window.addEventListener('dragover', this.drag)
    window.addEventListener('drop', this.drop)
  }
  detach() {
    const node = this.node
    if (!node) return
    node.removeEventListener('pointerdown', this.down)
    node.removeEventListener('pointermove', this.move)
    node.removeEventListener('pointerup', this.up)
    node.removeEventListener('pointercancel', this.cancel)
    node.removeEventListener('lostpointercapture', this.lost)
    node.removeEventListener('pointerleave', this.leave)
    node.removeEventListener('dblclick', this.double)
    node.removeEventListener('contextmenu', this.context)
    node.removeEventListener('wheel', this.wheel)
    window.removeEventListener('keydown', this.keyDown)
    window.removeEventListener('keyup', this.keyUp)
    window.removeEventListener('paste', this.paste)
    window.removeEventListener('dragover', this.drag)
    window.removeEventListener('drop', this.drop)
  }
  hitTest(p: Point, connect = false) {
    const e = this.e
    return e.items.findLast(
      (i) => !e.removed.has(i.id) && (!connect || canAttach(i)) && hit(i, p, (connect ? 8 : 4) / e.z),
    )
  }
  private handleAt(p: Point, touch = false) {
    const e = this.e,
      a = e.active
    if (!a.length || a.some((i) => i.locked) || e.viewer) return -1
    const b = union(a)
    const targets =
      a.length === 1 && a[0].kind === 'line'
        ? linePoints(a[0])
        : handles(b).slice(0, b.w * e.z < 56 || b.h * e.z < 56 ? 4 : 8)
    return targets.findIndex((h) => dist(p, h) * e.z <= (touch ? 14 : 8))
  }
  get cursor() {
    const e = this.e
    if (this.g?.action === 'pan') return 'grabbing'
    if (this.space || e.tool === 'pan') return 'grab'
    if (e.tool === 'text') return 'text'
    if (e.tool === 'erase') return 'none'
    if (e.tool !== 'select') return 'crosshair'
    if (this.g?.action === 'move' && this.g.changed) return 'move'
    const handle = this.pointer ? this.handleAt(this.pointer) : -1
    if (handle >= 0) return e.focus?.kind === 'line' ? 'crosshair' : grips[handle] + '-resize'
    if (e.hover)
      return e.hover.link || (this.pointer && onSpinButton(e.hover, this.pointer))
        ? 'pointer'
        : e.hover.locked
          ? 'default'
          : 'move'
    return 'default'
  }
  private down = (evt: PointerEvent) => {
    const e = this.e,
      origin = pos(evt),
      p = e.unproject(origin)
    if ((evt.button === 2 && evt.pointerType !== 'pen') || e.modal || e.loading) return
    if (evt.pointerType === 'touch' && this.penDown) return
    evt.preventDefault()
    if (evt.pointerType === 'pen') this.penDown = true
    this.points.set(evt.pointerId, origin)
    this.node?.setPointerCapture(evt.pointerId)
    if (evt.pointerType === 'touch' && this.points.size >= 2) {
      this.abort()
      const [a, b] = [...this.points.values()]
      this.pinch = { start: center(fromPoints(a, b)), dist: Math.max(1, dist(a, b)), cam: e.camera }
      return
    }
    if (this.g) return
    e.finishEdit()
    e.hideMenus()
    e.activeEmbed = ''
    if (e.isSmall) e.dock = ''
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    this.pointer = p
    e.hover = undefined
    const g: Gesture = {
      action: 'click',
      start: p,
      origin,
      cam: e.camera,
      last: p,
      changed: false,
      id: evt.pointerId,
      items: [],
      handle: -1,
      pts: [],
      extend: [],
      box: around(p, 0, 0),
      started: performance.now(),
    }
    this.g = g
    const add = evt.shiftKey || evt.ctrlKey || evt.metaKey
    const swapEraser =
      evt.pointerType === 'pen' && (evt.button === 5 || evt.button === 2 || evt.buttons === 32)
    if (swapEraser && e.canEdit) {
      g.action = 'erase'
      this.erase(p)
    } else if (
      this.space ||
      evt.button === 1 ||
      e.tool === 'pan' ||
      (evt.pointerType === 'touch' && e.tools.penOnly && e.tool !== 'select')
    ) {
      g.action = 'pan'
    } else if (e.tool === 'laser') {
      g.action = 'laser'
      this.addLaser(p)
    } else if (e.tool === 'select') {
      const h = this.handleAt(p, evt.pointerType === 'touch')
      const target = this.hitTest(p)
      g.clicked = target
      if (h >= 0) {
        g.action = e.focus?.kind === 'line' ? 'lineHandle' : 'resize'
        g.items = e.active
        g.box = union(g.items)
        g.handle = h
      } else if (target) {
        const group = e.expand([target], false, true)
        if (add) {
          const selected = e.selection.includes(target.id)
          const ids = group.map((i) => i.id)
          e.selection = selected
            ? e.selection.filter((id) => !ids.includes(id))
            : [...new Set([...e.selection, ...ids])]
        } else if (!e.selection.includes(target.id)) e.select(group)
        if (target.link && (evt.metaKey || evt.ctrlKey)) {
          window.open(target.link, '_blank', 'noopener,noreferrer')
          this.abort()
          return
        }
        if (e.canEdit && !target.locked && e.selection.includes(target.id)) {
          if (evt.altKey) e.replicate()
          g.action = 'move'
          g.items = e.expand(e.active)
          g.box = union(g.items)
        }
      } else if (e.active.length > 1 && inside(p, union(e.active)) && !add && e.canEdit) {
        g.action = 'move'
        g.items = e.expand(e.active)
        g.box = union(g.items)
      } else {
        if (!add) e.selection = []
        g.action = 'marquee'
        g.extend = e.selection.slice()
      }
    } else if (e.canEdit) {
      if (e.tool === 'erase' || swapEraser) {
        g.action = 'erase'
        this.erase(p)
      } else if (e.tool === 'pen' || e.tool === 'marker') {
        g.action = 'ink'
        g.pts = [p.x, p.y, pressure(evt)]
        this.ink = inkItem(e.create(e.tool, around(p, 1, 1)), g.pts)
        e.room.cursor(e.page, p, this.ink, true)
      } else if (e.tool === 'shape' || e.tool === 'frame' || e.tool === 'line') {
        g.action = 'draw'
        g.start = e.snap(p)
        const target = e.tool === 'line' && !evt.altKey ? this.hitTest(p, true) : null
        g.draft = e.create(e.tool, around(p, 1, 1), target ? { from: target.id } : {})
      } else {
        g.action = 'place'
      }
    }
    e.invalidate()
  }
  private move = (evt: PointerEvent) => {
    const e = this.e,
      at = pos(evt),
      p = e.unproject(at)
    if (evt.pointerType === 'touch' && this.penDown) return
    if (this.points.has(evt.pointerId)) this.points.set(evt.pointerId, at)
    if (this.pinch) {
      if (this.points.size >= 2) {
        const [a, b] = [...this.points.values()],
          mid = center(fromPoints(a, b)),
          start = this.pinch
        const fixed = world(start.start, start.cam, e.width, e.height)
        const z = clamp((start.cam.z * dist(a, b)) / start.dist, 0.03, 8)
        e.setCamera({ x: fixed.x - (mid.x - e.width / 2) / z, y: fixed.y - (mid.y - e.height / 2) / z, z })
      }
      return
    }
    this.pointer = p
    const g = this.g
    if (!g || evt.pointerId !== g.id) {
      const hover = e.tool === 'select' && !this.space ? this.hitTest(p) : undefined
      if (hover !== e.hover || e.tool === 'erase' || e.active.length || hover?.name === 'sht:wheel') {
        e.hover = hover
        e.invalidate(false, true)
      }
      e.room.cursor(e.page, p, e.edit?.item)
      return
    }
    const dp = delta(p, g.start)
    if (dist(at, g.origin) > 2.5) g.changed = true
    let preview: Item | undefined
    switch (g.action) {
      case 'pan':
        e.setCamera({
          ...g.cam,
          x: g.cam.x - (at.x - g.origin.x) / e.z,
          y: g.cam.y - (at.y - g.origin.y) / e.z,
        })
        break
      case 'laser':
        this.addLaser(p)
        break
      case 'ink': {
        const events = evt.getCoalescedEvents?.()
        for (const ev of events?.length ? events : [evt]) {
          const q = e.unproject(pos(ev))
          if (dist(q, g.last) * e.z < 0.75 || g.pts.length >= bounds.maxPoints) continue
          g.pts.push(q.x, q.y, pressure(ev))
          g.last = q
        }
        if (this.ink) {
          this.ink = inkItem(this.ink, g.pts)
          if (e.room.peers.size) {
            const points = this.ink.points!,
              stride = Math.ceil(points.length / 3600) * 3
            const sample: number[] = []
            for (let k = 0; k < points.length; k += stride)
              sample.push(
                Math.round(points[k] * 10) / 10,
                Math.round(points[k + 1] * 10) / 10,
                Math.round(points[k + 2] * 100) / 100,
              )
            if ((points.length - 3) % stride) sample.push(...points.slice(-3))
            preview = { ...this.ink, points: sample }
          }
        }
        e.invalidate(false, false)
        break
      }
      case 'erase': {
        const steps = Math.min(
          80,
          Math.max(1, Math.ceil((dist(p, g.last) * e.z) / (e.tools.eraserSize * 0.45))),
        )
        for (let n = 1; n <= steps; n++)
          this.erase(offset(g.last, ((p.x - g.last.x) * n) / steps, ((p.y - g.last.y) * n) / steps))
        g.last = p
        break
      }
      case 'marquee': {
        if (!g.changed) break
        e.marquee = fromPoints(g.start, p)
        const box = e.marquee
        const items = e.items.filter((i) =>
          i.kind === 'frame' || i.kind === 'column' ? contains(box, i) : overlap(i, box),
        )
        e.selection = [...new Set([...g.extend, ...e.expand(items, false, true).map((i) => i.id)])]
        e.invalidate(false)
        break
      }
      case 'move': {
        if (!g.changed) break
        const start = e.snap(offset(g.box, dp.x, dp.y))
        const x = evt.shiftKey && Math.abs(dp.x) < Math.abs(dp.y) ? 0 : start.x - g.box.x
        const y = evt.shiftKey && Math.abs(dp.y) <= Math.abs(dp.x) ? 0 : start.y - g.box.y
        for (const i of g.items) {
          let next = { ...i, x: i.x + x, y: i.y + y }
          if (i.kind === 'line' && g.items.length === 1) {
            next.from = undefined
            next.to = undefined
          }
          e.previews.set(i.id, next)
        }
        if (g.items.length === 1 && g.items[0].kind !== 'image') preview = e.previews.get(g.items[0].id)
        e.invalidate()
        break
      }
      case 'resize': {
        if (!g.changed) break
        const proportional =
          evt.shiftKey ||
          (g.items.length > 1 && !singleTable(g.items)) ||
          interactive(g.items[0]) ||
          (g.items[0].kind === 'image' && !evt.altKey)
        const box = resizeBox(g.box, grips[g.handle], e.snap(p), proportional)
        for (const i of g.items) {
          const n = resizeItem(i, g.box, box)
          if ((i.kind === 'text' || isPaper(i)) && grips[g.handle].length === 1) {
            n.size = i.size
            e.previews.set(i.id, adjustText(n))
          } else e.previews.set(i.id, n)
        }
        if (g.items.length === 1) preview = e.previews.get(g.items[0].id)
        e.invalidate()
        break
      }
      case 'lineHandle': {
        if (!g.changed) break
        const i = g.items[0]
        const [a, b, m] = linePoints(i)
        const bound = !evt.altKey && g.handle !== 2 ? this.hitTest(p, true) : undefined
        const q = evt.shiftKey ? constrained(g.handle === 0 ? b : a, p, true) : e.snap(p)
        const n = lineItem(
          i,
          g.handle === 0 ? q : a,
          g.handle === 1 ? q : b,
          g.handle === 2 ? p : i.points!.length === 6 ? m : undefined,
        )
        if (g.handle === 0) n.from = bound?.id === n.to ? undefined : bound?.id
        if (g.handle === 1) n.to = bound?.id === n.from ? undefined : bound?.id
        if (g.handle === 2 && i.curve !== 'elbow') n.curve = 'curve'
        e.hover = bound
        preview = n
        e.previews.set(i.id, n)
        e.invalidate()
        break
      }
      case 'draw': {
        if (!g.changed || !g.draft) break
        const d = g.draft,
          a = g.start
        let q = evt.shiftKey ? constrained(a, p, d.kind === 'line') : e.snap(p)
        if (d.kind === 'line') {
          const from = !evt.altKey && d.from ? e.item(d.from) : undefined
          const to = evt.altKey ? undefined : this.hitTest(p, true)
          if (dist(a, q) * e.z < 1) {
            e.previews.delete(d.id)
            e.invalidate()
            break
          }
          preview = connection(d, a, q, from, to)
          e.hover = preview.to ? to : undefined
        } else {
          if (d.kind === 'frame' && e.tools.frame > 0) {
            const f = frameFormats[e.tools.frame]
            const w = Math.max(Math.abs(q.x - a.x), (Math.abs(q.y - a.y) * f.w) / f.h)
            q = offset(a, Math.sign(q.x - a.x || 1) * w, (Math.sign(q.y - a.y || 1) * w * f.h) / f.w)
          }
          const b = fromPoints(a, q)
          preview = { ...d, ...b, w: Math.max(b.w, 1), h: Math.max(b.h, 1) }
        }
        e.previews.set(preview.id, preview)
        e.invalidate()
        break
      }
    }
    if (preview?.points && preview.points.length > 3800) preview = undefined
    if (preview?.src || (preview?.text && preview.text.length > 1000)) preview = undefined
    if (g.action !== 'laser') e.room.cursor(e.page, p, e.edit?.item || preview)
  }
  private erase(p: Point) {
    const e = this.e,
      r = e.tools.eraserSize / (2 * e.z)
    const all = [
      ...e.items.map((i) => e.previews.get(i.id) || i),
      ...[...e.previews.values()].filter((i) => !e.doc[i.id]),
    ]
    for (const i of all) {
      if (e.removed.has(i.id) || i.locked || !isInk(i) || !hit(i, p, r, true)) continue
      if (e.tools.eraseMode === 'part') {
        const pieces = cutStroke(i, p, r)
        if (pieces.length) {
          for (const piece of pieces) e.previews.set(piece.id, piece)
        } else {
          e.previews.delete(i.id)
          e.removed.add(i.id)
        }
      } else e.removed.add(i.id)
    }
    e.redraw()
  }
  private up = (evt: PointerEvent) => {
    const e = this.e,
      g = this.g
    const p = e.unproject(pos(evt))
    this.points.delete(evt.pointerId)
    if (evt.pointerType === 'pen') this.penDown = false
    if (this.pinch) {
      if (this.points.size < 2) this.pinch = undefined
      return
    }
    if (!g || evt.pointerId !== g.id) return
    if (['draw', 'move', 'lineHandle', 'resize'].includes(g.action) && dist(pos(evt), g.origin) > 2.5)
      this.move(evt)
    if (
      !g.changed &&
      g.action === 'move' &&
      g.clicked &&
      onSpinButton(g.clicked, p) &&
      !evt.shiftKey &&
      !evt.altKey &&
      !evt.ctrlKey &&
      !evt.metaKey
    ) {
      this.abort()
      this.touchTap = undefined
      if (Date.now() - (Number(g.clicked.tag?.split('|')[1]) || 0) > 450) play(e, g.clicked)
      return
    }
    if (evt.pointerType === 'touch' && !g.changed && e.tool === 'select') {
      if (
        this.touchTap &&
        dist(g.origin, this.touchTap.p) < 24 &&
        performance.now() - this.touchTap.time < 385
      ) {
        this.touchTap = undefined
        this.abort()
        this.double(evt)
        return
      }
      this.touchTap = { p: g.origin, time: performance.now() }
    }
    if (g.action === 'ink' && this.ink) {
      if (dist(p, g.last) * e.z > 1 && g.pts.length < bounds.maxPoints) {
        g.pts.push(p.x, p.y, g.pts.at(-1) ?? 0.5)
        this.ink = inkItem(this.ink, g.pts)
      }
      e.room.commit([this.ink])
    } else if (g.action === 'draw' && (!g.changed || !e.previews.size)) {
      if (e.tool === 'line') {
        const [a, b] = [offset(p, -80 / e.z, 0), offset(p, 80 / e.z, 0)]
        e.addItems([connection(g.draft!, a, b)])
      } else e.addAt(e.tool, p)
    } else if (g.action === 'place') {
      e.addAt(e.tool, e.snap(g.start))
    } else if (e.previews.size || e.removed.size) {
      const ps = [...e.previews.values()]
      if (g.action === 'draw') e.addItems(ps)
      else {
        const list: Item[] = []
        for (const n of ps) {
          const saved = e.doc[n.id]
          const old = g.items.find((i) => i.id === n.id)
          if (!old) {
            list.push(n)
            continue
          }
          if (!isItem(saved)) continue
          if (g.action === 'move') {
            const moved = { ...saved, x: saved.x + (n.x - old.x), y: saved.y + (n.y - old.y) }
            if (n.kind === 'line' && g.items.length === 1) {
              moved.from = undefined
              moved.to = undefined
              moved.points = n.points
              moved.w = n.w
              moved.h = n.h
            }
            list.push(moved)
          } else {
            const resized = { ...saved, x: n.x, y: n.y, w: n.w, h: n.h }
            if (n.points) resized.points = n.points
            if (n.size !== undefined) resized.size = n.size
            if (n.kind === 'line') {
              resized.from = n.from
              resized.to = n.to
              resized.curve = n.curve
            }
            list.push(resized)
          }
        }
        e.room.commit(list, [...e.removed])
      }
    }
    if (evt.pointerType === 'touch') this.pointer = undefined
    this.abort(false)
    e.room.cursor(e.page, p, e.edit?.item || null, true)
  }
  private abort(clearPreview = true) {
    const e = this.e
    if (clearPreview && this.g) e.room.cursor(e.page, this.pointer, null, true)
    this.g = undefined
    this.ink = undefined
    e.hover = undefined
    e.previews.clear()
    e.removed.clear()
    e.marquee = undefined
    e.invalidate()
  }
  private cancel = (evt: PointerEvent) => {
    this.points.delete(evt.pointerId)
    if (evt.pointerType === 'pen') this.penDown = false
    if (this.points.size < 2) this.pinch = undefined
    if (this.g?.id === evt.pointerId) this.abort()
  }
  private lost = (evt: PointerEvent) => {
    if (this.g?.id === evt.pointerId) this.cancel(evt)
  }
  private leave = () => {
    if (!this.g) {
      this.pointer = undefined
      this.e.hover = undefined
      this.e.invalidate(false)
      if (!this.e.edit) this.e.room.cursor(this.e.page, undefined, null, true)
    }
  }
  private double = (evt: MouseEvent) => {
    const e = this.e
    if (!['select', 'pan'].includes(e.tool) || this.space) return
    const p = e.unproject(pos(evt)),
      item = this.hitTest(p)
    if (item?.kind === 'embed') {
      e.activeEmbed = item.id
      e.notify()
      return
    }
    if (e.viewer || e.tool !== 'select') return
    if (item) {
      if (editable(item) && !onSpinButton(item, p)) e.beginEdit(item)
    } else if (!e.edit) e.addAt('text', p)
  }
  private context = (evt: MouseEvent) => {
    evt.preventDefault()
    if (this.g) return
    const p = pos(evt)
    this.e.contextAt(p, this.hitTest(this.e.unproject(p)))
  }
  private wheel = (evt: WheelEvent) => {
    const e = this.e
    evt.preventDefault()
    if (this.g || e.modal) return
    const amount = evt.deltaMode === 1 ? 20 : 1
    if (evt.shiftKey || (!evt.ctrlKey && Math.abs(evt.deltaX) > 0)) {
      const x = evt.shiftKey && !evt.deltaX ? evt.deltaY : evt.deltaX
      e.setCamera({
        x: e.camera.x + (x * amount) / e.z,
        y: e.camera.y + ((evt.shiftKey ? 0 : evt.deltaY) * amount) / e.z,
        z: e.z,
      })
    } else {
      const k = evt.ctrlKey ? 0.009 : 0.0018
      let z = e.z * Math.exp(-evt.deltaY * k * amount)
      if (Math.abs(z - 1) < 0.015) z = 1
      e.zoom(z, pos(evt))
    }
    e.hover = undefined
  }
  private addLaser(p: Point) {
    const time = performance.now()
    this.laser.push({ ...p, time })
    if (this.laser.length > 100) this.laser.shift()
    const preview = inkItem(
      this.e.create('pen', around(p, 1, 1), { color: '#ff452c', stroke: 5 / this.e.z }),
      this.laser.flatMap((v) => [v.x, v.y, 0.5]),
    )
    this.e.room.cursor(this.e.page, p, preview)
    this.e.invalidate(false, false)
  }
  renderLaser(c: CanvasRenderingContext2D) {
    const now = performance.now(),
      z = this.e.z
    this.laser = this.laser.filter((p) => now - p.time < 700)
    if (!this.laser.length) return
    c.save()
    c.strokeStyle = '#ff4026'
    c.lineCap = 'round'
    c.lineJoin = 'round'
    c.shadowColor = '#ff422866'
    c.shadowBlur = 9
    for (let i = 0; i < this.laser.length; i++) {
      const p = this.laser[i],
        a = this.laser[i - 1] || p,
        k = 1 - (now - p.time) / 700
      c.globalAlpha = k
      c.lineWidth = Math.max(0.15, k * 6) / z
      c.beginPath()
      c.moveTo(a.x, a.y)
      c.lineTo(p.x, p.y)
      c.stroke()
    }
    c.restore()
    this.e.invalidate(false, false)
  }
  private keyDown = (evt: KeyboardEvent) => {
    const e = this.e,
      key = evt.code,
      cmd = evt.ctrlKey || evt.metaKey
    if (evt.isComposing) return
    if (key === 'Escape') {
      if (e.sub) {
        e.sub = ''
        e.notify()
      } else if (e.modal) e.closeModal()
      else if (e.panel) e.hideMenus()
      else if (e.edit) e.finishEdit(true)
      else if (e.dock) e.showDock(e.dock)
      else if (e.hideUI) {
        e.hideUI = false
        e.notify()
      } else if (this.g) this.abort()
      else if (e.activeEmbed) {
        e.activeEmbed = ''
        e.notify()
      } else {
        e.clear()
        e.choose(e.viewer ? 'pan' : 'select')
      }
      evt.preventDefault()
      return
    }
    if (typing(evt.target) || e.modal || e.loading) return
    if (
      evt.target instanceof HTMLInputElement &&
      evt.target.type === 'range' &&
      /^(Arrow|Page|Home|End)/.test(key)
    )
      return
    if (
      evt.target instanceof HTMLButtonElement &&
      ['Space', 'Enter'].includes(key) &&
      evt.target.matches(':focus-visible')
    )
      return
    if (cmd) {
      switch (key) {
        case 'KeyZ':
          if (this.g) this.abort()
          else e.undo(evt.shiftKey)
          break
        case 'KeyY':
          e.undo(true)
          break
        case 'KeyA':
          e.select(e.items)
          break
        case 'KeyC':
          if (e.active.length) e.copy()
          else return
          break
        case 'KeyX':
          if (e.canEdit) e.copy(true)
          break
        case 'KeyD':
          e.replicate()
          break
        case 'KeyG':
          e.group()
          break
        case 'KeyF':
          e.toggle('search')
          break
        case 'KeyS':
          e.showModal('export')
          break
        case 'Backspace':
          if (e.canEdit) e.showModal('clearAll')
          break
        case 'KeyB':
          e.patch({ bold: !e.focus?.bold })
          break
        case 'KeyI':
          e.patch({ italic: !e.focus?.italic })
          break
        case 'Digit0':
          e.zoom(1)
          break
        case 'Equal':
          e.zoomStep(true)
          break
        case 'Minus':
          e.zoomStep(false)
          break
        default:
          return
      }
      evt.preventDefault()
      return
    }
    if (evt.altKey || this.g) return
    const tools: Record<string, Tool> = {
      KeyV: 'select',
      KeyH: 'pan',
      KeyP: 'pen',
      KeyB: 'pen',
      KeyM: 'marker',
      KeyE: 'erase',
      KeyT: 'text',
      KeyN: 'note',
      KeyF: 'frame',
      KeyK: 'card',
      KeyL: 'line',
      KeyA: 'line',
      KeyR: 'shape',
      KeyO: 'shape',
      KeyD: 'mind',
      KeyQ: 'laser',
    }
    if (tools[key]) {
      if (key === 'KeyR' || key === 'KeyO') e.updateTools({ shape: key === 'KeyO' ? 'ellipse' : 'rect' })
      if (key === 'KeyA' || key === 'KeyL')
        e.updateTools({ start: 'none', end: key === 'KeyA' ? 'arrow' : 'none' })
      e.choose(tools[key])
    } else
      switch (key) {
        case 'Space':
          this.space = true
          e.hover = undefined
          e.notify()
          break
        case 'Delete':
        case 'Backspace':
          e.removeSelected()
          break
        case 'Tab':
          if (e.focus?.kind === 'mind') e.mindChild(e.focus)
          else return
          break
        case 'Enter':
          if (e.focus?.kind === 'mind' && !evt.shiftKey) e.mindChild(e.focus, true)
          else if (e.focus?.kind === 'embed') {
            e.activeEmbed = e.focus.id
            e.notify()
          } else if (e.focus) e.beginEdit(e.focus)
          else return
          break
        case 'F2':
          if (e.viewer) return
          if (e.focus) e.beginEdit(e.focus)
          else e.showModal('rename')
          break
        case 'KeyI':
          e.upload()
          break
        case 'KeyS':
          e.showModal('share')
          break
        case 'KeyC':
          e.showDock('chat')
          break
        case 'Digit0':
          e.zoom(1)
          break
        case 'Digit1':
        case 'Home':
          e.fit()
          break
        case 'Digit2':
          if (e.active.length) e.fit(e.active)
          break
        case 'Minus':
        case 'NumpadSubtract':
          e.zoomStep(false)
          break
        case 'Equal':
        case 'NumpadAdd':
          e.zoomStep(true)
          break
        case 'KeyG':
          e.toggle('screen')
          break
        case 'KeyU':
          e.hideUI = !e.hideUI
          e.notify()
          break
        case 'Slash':
          e.showModal('help')
          break
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          const n = evt.shiftKey ? 10 : 1,
            x = key === 'ArrowLeft' ? -n : key === 'ArrowRight' ? n : 0,
            y = key === 'ArrowUp' ? -n : key === 'ArrowDown' ? n : 0
          if (e.selection.length) e.moveSelection(x, y)
          else e.setCamera({ ...e.camera, x: e.camera.x + (x * 36) / e.z, y: e.camera.y + (y * 36) / e.z })
          break
        }
        default:
          return
      }
    evt.preventDefault()
  }
  private keyUp = (evt: KeyboardEvent) => {
    if (evt.code === 'Space') {
      this.space = false
      this.e.notify()
    }
  }
  private paste = (evt: ClipboardEvent) => {
    const e = this.e,
      cb = evt.clipboardData
    if (!e.canEdit || typing(evt.target) || !cb || e.modal) return
    const text = cb.getData('text/plain')
    if (cb.files.length) {
      evt.preventDefault()
      e.upload([...cb.files], this.pointer)
      return
    }
    if (!text) return
    evt.preventDefault()
    if (text.startsWith('SHTRIH:')) {
      try {
        const list = JSON.parse(text.slice(7))
        if (Array.isArray(list) && list.every((i) => isItem(i) && validEntry(i))) {
          e.pasteCopy(list, this.pointer)
          return
        }
      } catch {}
      e.notice('Не удалось вставить объекты')
      return
    }
    const p = this.pointer || e.insertPoint
    const i = adjustText(e.create('text', around(p, 8, 24), { text: text.slice(0, bounds.maxText) }), true)
    e.addItems([{ ...i, ...around(p, i.w, i.h) }])
  }
  private drag = (evt: DragEvent) => {
    if (evt.dataTransfer?.types.includes('Files')) evt.preventDefault()
  }
  private drop = (evt: DragEvent) => {
    if (!evt.dataTransfer?.files.length) return
    evt.preventDefault()
    if (!this.e.modal) this.e.upload([...evt.dataTransfer.files], this.e.unproject(pos(evt)))
  }
}
