import { interactive, isCell, play } from './widgets.ts'
import {
  defaultSettings,
  itemsOf,
  pagesOf,
  makeItem,
  duplicate,
  isInk,
  isItem,
  editable,
  clamp,
  uid,
  diff,
  apply,
  bounds,
} from './model.ts'
import type { Item, Doc, Box, Grid, Kind, Camera, Settings, Tool, Page, Point, Meta } from './model.ts'
import { Room, read, store, boardURL, queueNew } from './sync.ts'
import {
  union,
  center,
  point,
  offset,
  fit,
  padding,
  contains,
  around,
  screen,
  world,
  resolvedLine,
  zoomAt,
} from './geometry.ts'
import {
  setup,
  cameraTransform,
  grid,
  scene,
  paintItem,
  outline,
  selection,
  rangeBox,
  eraser,
} from './paint.ts'
import { adjustText, readable, resetMetrics } from './text.ts'
import { Interaction } from './interaction.ts'
import { fileInput, addFiles, exportFile } from './files.ts'

export const frameFormats = [
  { name: 'Произвольный', w: 720, h: 480 },
  { name: 'A4 портрет', w: 595, h: 842 },
  { name: 'A4 альбом', w: 842, h: 595 },
  { name: '16 : 9', w: 960, h: 540 },
  { name: '4 : 3', w: 800, h: 600 },
  { name: '1 : 1', w: 600, h: 600 },
]
const branchColors = ['#ed8e32', '#60b6af', '#8c81df', '#ec7090', '#4392ff', '#84bd43']
type Edit = { item: Item; original?: Item; auto: boolean; fresh: boolean; selectText: boolean }
export type ExportType = 'png' | 'pdf' | 'board'
export class Editor {
  room = new Room(location.hash.slice(1))
  interaction = new Interaction(this)
  version = 0
  private listeners = new Set<() => void>()
  private cursorListeners = new Set<() => void>()
  private cursorVersion = 0
  private cursorDirty = false
  private frameId = 0
  private alertId = 0
  private viewId = 0
  private cameraSet = false
  private sceneDirty = true
  private uiDirty = true
  private cachedDoc?: Doc
  private cachedItems: Item[] = []
  private cachedPage = ''
  private remoteOverrides = new Map<string, Item>()
  private canvas?: HTMLCanvasElement
  private top?: HTMLCanvasElement
  private observer?: ResizeObserver
  private alive = true
  width = innerWidth
  height = innerHeight
  page = read('page:' + this.room.key, 'p1')
  camera: Camera = { x: 0, y: 0, z: 1 }
  selection: string[] = []
  tools: Settings = { ...defaultSettings, ...read('preferences', {}) }
  tool: Tool = this.room.viewerOnly ? 'pan' : 'select'
  panel = ''
  modal = ''
  dock = ''
  sub = ''
  modalTarget = ''
  popupAnchor: Point = point(0, 0)
  pickerAnchor: Point = point(0, 0)
  contextPoint: Point = point(0, 0)
  loading = ''
  toast = ''
  downloadReady?: { url: string; filename: string }
  private downloadTimer = 0
  showMap = false
  screenBorder = read('screenBorder', true)
  get screenArea() {
    const x = this.isSmall ? 12 : 70,
      top = this.isSmall ? 60 : 68
    const end = this.height < 460 && this.width >= 510 ? 66 : this.isSmall ? 123 : 68
    const w = Math.max(50, this.width - x - (this.dock && !this.isSmall ? 350 : 12))
    return { x, y: top, w, h: Math.max(50, this.height - end - top) }
  }
  get lesson() {
    return this.items.find((i) => i.kind === 'frame' && i.name === 'lesson-region')
  }
  setScreen() {
    if (!this.canEdit) return
    const b = this.screenArea,
      p = this.unproject(b)
    const area = { ...p, w: b.w / this.z, h: b.h / this.z }
    const frame = this.create('frame', area, {
      color: this.room.me.color,
      fill: 'transparent',
      stroke: 2,
      name: 'lesson-region',
      text: 'Занятие · ' + this.room.me.name,
      ink: this.room.me.color,
      locked: true,
    })
    if (this.lesson) frame.id = this.lesson.id
    this.room.commit([frame])
    this.clear()
    this.notice('Границы занятия видны всем участникам')
  }
  toggleScreenBorder() {
    this.screenBorder = !this.screenBorder
    store('screenBorder', this.screenBorder)
    this.notify()
  }
  showLesson(page = this.page) {
    if (page !== this.page) this.setPage(page)
    const i = this.lesson
    if (!i) return
    const area = this.screenArea
    const z = clamp(Math.min((area.w - 16) / Math.max(1, i.w), (area.h - 16) / Math.max(1, i.h)), 0.03, 8)
    const c = center(i),
      d = center(area)
    this.setCamera({ x: c.x - (d.x - this.width / 2) / z, y: c.y - (d.y - this.height / 2) / z, z })
    this.clear()
  }
  full = false
  hideUI = false
  hidePointers = read('hidePointers', false)
  unread = 0
  customColors = read<string[]>('colors', [])
  multiNote = false
  hover?: Item
  edit?: Edit
  previews = new Map<string, Item>()
  removed = new Set<string>()
  private copied: Item[] = []
  marquee?: Box
  activeEmbed = ''
  get doc() {
    return this.room.doc
  }
  get viewer() {
    return this.room.viewerOnly
  }
  get canEdit() {
    return !this.viewer && this.room.loaded && !this.room.fatal
  }
  get pages() {
    return pagesOf(this.doc)
  }
  get z() {
    return this.camera.z
  }
  get view() {
    return around(this.camera, this.width / this.z, this.height / this.z)
  }
  get items() {
    if (this.cachedDoc !== this.doc || this.cachedPage !== this.page) {
      this.cachedPage = this.page
      this.cachedDoc = this.doc
      this.cachedItems = itemsOf(this.doc, this.page).map((i) => resolvedLine(i, this.doc))
    }
    return this.cachedItems
  }
  get active() {
    return this.selection.map((id) => this.item(id)).filter((i): i is Item => !!i)
  }
  get focus() {
    return this.selection.length === 1 ? this.item(this.selection[0]) : undefined
  }
  get nextZ() {
    return this.items.reduce((z, i) => Math.max(z, i.z), 0) + 1
  }
  get hasOverlay() {
    return this.previews.size || this.edit || this.removed.size
  }
  get canvasCenter() {
    return point(this.width / 2, this.height / 2)
  }
  get insertPoint() {
    return point(this.camera.x, this.camera.y)
  }
  get status() {
    return this.room.status
  }
  get isDark() {
    return this.doc.meta.grid === 'dark'
  }
  get isSmall() {
    return this.width < 720 || this.height < 460
  }
  get name() {
    return this.doc.meta.name
  }
  item(id: string) {
    if (this.edit?.item.id === id) return this.edit.item
    const saved = this.previews.get(id) || this.doc[id]
    if (isItem(saved) && saved.page === this.page && !this.removed.has(id))
      return resolvedLine(saved, this.doc)
  }
  project(p: Point) {
    return screen(p, this.camera, this.width, this.height)
  }
  unproject(p: Point) {
    return world(p, this.camera, this.width, this.height)
  }
  snap(p: Point) {
    return this.tools.snap ? point(Math.round(p.x / 12) * 12, Math.round(p.y / 12) * 12) : p
  }
  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
  snapshot = () => this.version
  subscribePointers = (cb: () => void) => {
    this.cursorListeners.add(cb)
    return () => this.cursorListeners.delete(cb)
  }
  pointerSnapshot = () => this.cursorVersion
  start(canvas: HTMLCanvasElement, top: HTMLCanvasElement) {
    this.canvas = canvas
    this.top = top
    this.room.onChange = this.changed
    this.room.onNotice = this.notice
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    this.interaction.attach(canvas)
    this.resize()
    this.room.start()
    document.fonts.ready.then(() => {
      resetMetrics()
      this.invalidate()
    })
    document.fonts.addEventListener('loadingdone', this.refreshFonts)
    window.addEventListener('pagehide', this.onHide)
    window.addEventListener('blur', this.onBlur)
    document.addEventListener('fullscreenchange', this.fullscreen)
    document.addEventListener('visibilitychange', this.visibility)
  }
  dispose() {
    this.onHide()
    clearTimeout(this.viewId)
    clearTimeout(this.alertId)
    this.alive = false
    this.room.stop()
    this.interaction.detach()
    this.dismissDownload()
    this.observer?.disconnect()
    cancelAnimationFrame(this.frameId)
    document.fonts.removeEventListener('loadingdone', this.refreshFonts)
    window.removeEventListener('pagehide', this.onHide)
    window.removeEventListener('blur', this.onBlur)
    document.removeEventListener('fullscreenchange', this.fullscreen)
    document.removeEventListener('visibilitychange', this.visibility)
  }
  private refreshFonts = () => {
    resetMetrics()
    this.invalidate()
  }
  private onHide = () => {
    this.finishEdit()
    this.saveView()
  }
  private onBlur = () => {
    this.interaction.space = false
    this.room.cursor(this.page, undefined, null, true)
    this.invalidate()
  }
  private visibility = () => {
    if (document.hidden) this.onHide()
  }
  private fullscreen = () => {
    this.full = !!document.fullscreenElement
    this.invalidate()
  }
  private resize() {
    this.width = this.canvas?.clientWidth || innerWidth
    this.height = this.canvas?.clientHeight || innerHeight
    this.invalidate()
  }
  private changed = (event: string) => {
    if (['cursor', 'peer', 'leave', 'change', 'offline', 'snapshot', 'local'].includes(event)) {
      // Remove transient replacements on commit, cancellation and disconnect.
      // Keep them in their original layer so connectors follow a moving object.
      const affected = new Map<string, Item>()
      for (const p of this.room.peers.values()) {
        const draft = p.preview
        if (draft && draft.page === p.page && this.doc[draft.id]) affected.set(draft.id, draft)
      }
      const changes = affected.size > 0 || this.remoteOverrides.size > 0
      this.remoteOverrides = affected
      if (event === 'cursor' || event === 'peer' || event === 'leave') {
        this.cursorDirty = true
        this.invalidate(changes, event !== 'cursor')
        return
      }
    }
    if (event === 'chat') {
      const chat = this.room.messages.at(-1)
      if (this.dock !== 'chat' && chat?.author !== this.room.client) this.unread++
    }
    if (
      this.doc[this.page]?.kind !== 'page' &&
      this.room.loaded &&
      (event !== 'opening' || this.room.pending.length)
    ) {
      this.page = this.pages[0]?.id || 'p1'
      this.selection = []
      this.edit = undefined
      this.cameraSet = false
    }
    if (!this.cameraSet && this.room.loaded && (event === 'snapshot' || this.items.length)) {
      this.restoreView()
      this.cameraSet = true
    }
    if (this.edit?.original && !this.doc[this.edit.item.id]) this.edit = undefined
    if (event === 'snapshot' && this.lesson && !read('camera:' + this.room.key + ':' + this.page, null))
      this.showLesson()
    this.selection = this.selection.filter((id) => this.item(id))
    if (this.activeEmbed && !this.item(this.activeEmbed)) this.activeEmbed = ''
    const title = this.doc.meta.name + ' — Штрих'
    if (document.title !== title) document.title = title
    this.invalidate()
  }
  private render = () => {
    this.frameId = 0
    if (!this.alive) return
    if (this.uiDirty) {
      this.version++
      this.listeners.forEach((f) => f())
      this.uiDirty = false
    } else if (this.cursorDirty) {
      this.cursorVersion++
      this.cursorListeners.forEach((f) => f())
    }
    this.cursorDirty = false
    const { canvas, top, width: w, height: h, camera: cam } = this
    if (!canvas || !top) return
    const ratio = Math.min(3, devicePixelRatio || 1)
    if (this.sceneDirty) {
      this.sceneDirty = false
      const c = setup(canvas, w, h, ratio)
      grid(c, cam, w, h, this.doc.meta.grid)
      cameraTransform(c, cam, w, h)
      if (this.hasOverlay || this.remoteOverrides.size) {
        const doc = { ...this.doc }
        for (const [id, draft] of this.remoteOverrides) doc[id] = draft
        for (const [id, i] of this.previews) doc[id] = i
        for (const id of this.removed) delete doc[id]
        if (this.edit) doc[this.edit.item.id] = this.edit.item
        const work = itemsOf(doc, this.page).map((i) => resolvedLine(i, doc))
        scene(c, work, doc, cam.z, this.view, this.edit?.item.id, this.redraw)
      } else scene(c, this.items, this.doc, cam.z, this.view, undefined, this.redraw)
    }
    const c = setup(top, w, h, ratio)
    cameraTransform(c, cam, w, h)
    if (this.interaction.ink) paintItem(c, this.interaction.ink, cam.z)
    for (const peer of this.room.peers.values()) {
      if (
        peer.page === this.page &&
        peer.preview &&
        peer.preview.page === this.page &&
        !this.remoteOverrides.has(peer.preview.id)
      ) {
        c.save()
        c.globalAlpha = isInk(peer.preview) ? 1 : 0.94
        paintItem(c, resolvedLine(peer.preview, this.doc), cam.z)
        c.restore()
      }
    }
    if (this.hover && !this.selection.includes(this.hover.id) && !this.edit) outline(c, this.hover, cam.z)
    if (this.marquee) rangeBox(c, this.marquee, cam.z)
    const active = this.active
    if (active.length && !this.hideUI) {
      selection(
        c,
        active,
        union(active),
        cam.z,
        active.some((i) => i.locked) || this.viewer,
        !!this.edit,
        this.interaction.moving,
      )
    }
    if (this.tool === 'erase' && this.interaction.pointer && !this.interaction.space)
      eraser(c, this.interaction.pointer, this.tools.eraserSize / (2 * this.z), this.z)
    if (this.interaction.laser.length) this.interaction.renderLaser(c)
  }
  invalidate = (scene = true, ui = true) => {
    this.sceneDirty ||= scene
    this.uiDirty ||= ui
    if (!this.frameId && this.alive) this.frameId = requestAnimationFrame(this.render)
  }
  redraw = () => this.invalidate(true, false)
  notify = () => this.invalidate(false, true)
  notice = (s: string) => {
    this.toast = s
    clearTimeout(this.alertId)
    this.alertId = window.setTimeout(() => {
      this.toast = ''
      this.notify()
    }, 3500)
    this.notify()
  }
  updateTools(changes: Partial<Settings>) {
    this.tools = { ...this.tools, ...changes }
    store('preferences', this.tools)
    this.invalidate()
  }
  choose(tool: Tool, keep = false) {
    if (!this.canEdit && !['select', 'pan', 'laser'].includes(tool)) return
    this.finishEdit()
    this.hideMenus()
    if (!keep) this.selection = []
    this.tool = tool
    this.hover = undefined
    this.activeEmbed = ''
    this.invalidate()
  }
  toggle(panel: string, anchor?: HTMLElement, tool?: Tool) {
    const same = this.panel === panel
    if (tool) this.choose(tool)
    else this.finishEdit()
    this.hideMenus()
    if (anchor) {
      const r = anchor.getBoundingClientRect()
      this.popupAnchor = point(r.right + 13, r.top - 5)
    }
    this.panel = same ? '' : panel
    this.notify()
  }
  dropdown(id: string, target: HTMLElement) {
    const r = target.getBoundingClientRect()
    this.pickerAnchor = point((r.right + r.left) / 2, r.bottom + 10)
    this.sub = this.sub === id ? '' : id
    this.notify()
  }
  showModal(id: string, target = '') {
    this.finishEdit()
    this.hideMenus()
    this.modal = id
    this.modalTarget = target
    this.notify()
  }
  showDock(id: string) {
    this.hideMenus()
    this.finishEdit()
    this.dock = this.dock === id ? '' : id
    if (id === 'chat') this.unread = 0
    this.notify()
  }
  hideMenus() {
    this.panel = ''
    this.sub = ''
    this.notify()
  }
  closeModal() {
    this.modal = ''
    this.modalTarget = ''
    this.notify()
  }
  clear() {
    this.selection = []
    this.activeEmbed = ''
    this.hover = undefined
    this.hideMenus()
    this.invalidate(false)
  }
  select(items: Item[]) {
    this.selection = items.map((i) => i.id)
    this.tool = 'select'
    this.hover = undefined
    this.activeEmbed = ''
    this.hideMenus()
    this.invalidate()
  }
  setCamera(next: Camera, save = true) {
    this.camera = { x: clamp(next.x, -1e7, 1e7), y: clamp(next.y, -1e7, 1e7), z: clamp(next.z, 0.03, 8) }
    this.cameraSet = true
    if (save) {
      clearTimeout(this.viewId)
      this.viewId = window.setTimeout(() => this.saveView(), 350)
    }
    this.invalidate()
  }
  saveView() {
    if (this.cameraSet) store('camera:' + this.room.key + ':' + this.page, this.camera)
    store('page:' + this.room.key, this.page)
  }
  restoreView() {
    const prev = read<Camera | null>('camera:' + this.room.key + ':' + this.page, null)
    if (prev) this.setCamera(prev, false)
    else if (this.items.length) this.setCamera(fit(union(this.items), this.width, this.height, 94, 1), false)
    else this.setCamera({ x: 0, y: 0, z: 1 }, false)
  }
  zoom(z: number, p = this.canvasCenter) {
    this.setCamera(zoomAt(this.camera, this.width, this.height, p, z))
  }
  zoomStep(up: boolean) {
    const levels = [
      0.03, 0.05, 0.1, 0.15, 0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5,
      6, 8,
    ]
    this.zoom(
      (up ? levels.find((n) => n > this.z + 0.001) : levels.reverse().find((n) => n < this.z - 0.001)) ??
        this.z,
    )
  }
  fit(items = this.items) {
    this.setCamera(items.length ? fit(union(items), this.width, this.height, 92, 2) : { x: 0, y: 0, z: 1 })
    this.hideMenus()
  }
  focusItem(i: Item) {
    if (i.page !== this.page) this.setPage(i.page)
    this.select([i])
    const cam = fit(i, this.width - (this.dock && !this.isSmall ? 300 : 0), this.height, 104, 1.5)
    if (this.dock && !this.isSmall) cam.x += 150 / cam.z
    if (this.isSmall) this.dock = ''
    this.setCamera(cam)
  }
  setPage(id: string) {
    if (this.doc[id]?.kind !== 'page') return
    this.finishEdit()
    this.saveView()
    this.page = id
    this.clear()
    this.restoreView()
    this.saveView()
    this.room.cursor(id, undefined, null, true)
  }
  addPage(copy = false) {
    if (!this.canEdit) return
    this.finishEdit()
    const base = this.doc[this.page] as Page
    const page: Page = {
      kind: 'page',
      id: uid(),
      z: (this.pages.at(-1)?.z || 0) + 1,
      name: copy ? base.name.slice(0, 109) + ' (копия)' : 'Страница ' + (this.pages.length + 1),
    }
    const entries = copy ? duplicate(this.items, page.id, 0, 0, 1) : []
    if (this.room.commit([page, ...entries])) this.setPage(page.id)
  }
  removePage(id: string) {
    const other = this.pages.find((p) => p.id !== id)
    if (!other) return
    if (this.page === id) this.setPage(other.id)
    this.room.commit([], [...itemsOf(this.doc, id).map((i) => i.id), id])
    this.closeModal()
  }
  renamePage(id: string, name: string) {
    const e = this.doc[id]
    if (e?.kind === 'page' && name.trim()) this.room.commit([{ ...e, name: name.trim().slice(0, 120) }])
  }
  meta(changes: Partial<Meta>, history = true) {
    this.room.commit([{ ...this.doc.meta, ...changes }], [], history)
  }
  async openBoard(key?: string, doc?: Doc) {
    this.finishEdit()
    if (this.room.cacheFailure && this.room.pending.length)
      return this.notice('Подождите сохранения текущей доски')
    try {
      const k = key ?? (doc ? await queueNew(doc) : uid())
      if (k === this.room.key) {
        this.hideMenus()
        return
      }
      location.assign(boardURL(k))
    } catch {
      this.notice('Не удалось создать доску. Проверьте свободное место в браузере.')
    }
  }
  copyBoard() {
    const doc = {
      ...this.doc,
      meta: { ...this.doc.meta, name: this.name.slice(0, 108) + ' (копия)', end: undefined, left: undefined },
    }
    return this.openBoard(undefined, doc)
  }
  async share(key: string) {
    try {
      await navigator.clipboard.writeText(boardURL(key))
      this.notice('Ссылка скопирована')
    } catch {
      this.notice('Выделите ссылку и скопируйте вручную')
    }
  }
  async toggleFullscreen() {
    this.hideMenus()
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      this.notice('Полноэкранный режим недоступен в этом браузере')
    }
  }
  create(kind: Kind, b: Box, extra: Partial<Item> = {}) {
    const t = this.tools
    const defaults: Partial<Record<Kind, Partial<Item>>> = {
      shape: {
        shape: t.shape,
        fill: t.shapeFill,
        color: t.shapeLine,
        stroke: t.stroke,
        size: 20,
        ink: readable(t.shapeFill),
      },
      text: { font: t.font, size: t.fontSize, ink: t.text, align: 'left' },
      pen: { color: t.pen, stroke: t.penSize },
      marker: { color: t.marker, stroke: t.markerSize },
      line: { color: t.line, stroke: t.lineSize, start: t.start, end: t.end, curve: t.curve, size: 16 },
      note: { fill: t.note, ink: readable(t.note), align: 'center', size: 0 },
      frame: {
        text: 'Фрейм ' + (this.items.filter((i) => i.kind === 'frame').length + 1),
        font: 'Montserrat',
        size: 15,
        ink: this.isDark ? '#e4e6eb' : '#677082',
        fill: '#ffffff',
      },
      card: { color: '#e38b31', size: 17, fill: '#ffffff', align: 'left', done: false },
      column: { color: '#9cabc0', size: 18, bold: true, align: 'left', font: 'Montserrat' },
      mind: {
        fill: '#2b3040',
        ink: '#ffffff',
        color: '#2b3040',
        size: 21,
        bold: true,
        align: 'center',
        font: 'Montserrat',
      },
    }
    const style = { ...defaults[kind], ...extra }
    if (this.isDark) {
      if (style.ink === defaultSettings.text || (kind === 'shape' && style.fill === 'transparent'))
        style.ink = '#f2f4fa'
      if (style.color === defaultSettings.pen || style.color === defaultSettings.line) style.color = '#f2f4fa'
    }
    return makeItem(kind, this.page, this.nextZ, b, style)
  }
  addAt(tool: Tool, p: Point) {
    if (!this.canEdit) return
    this.hideMenus()
    const scale = 1 / Math.max(0.15, this.z)
    if (tool === 'text') {
      const size = this.tools.fontSize
      this.beginEdit(this.create('text', { x: p.x, y: p.y - size * 0.64, w: 18, h: size * 1.28 }), true)
      return
    }
    if (tool === 'note') {
      const item = this.create('note', around(p, 156 * scale, 156 * scale))
      this.beginEdit(item, true)
      return
    }
    if (tool === 'card') {
      this.beginEdit(this.create('card', around(p, 252, 116)), true)
      return
    }
    if (tool === 'mind') {
      this.beginEdit(this.create('mind', around(p, 215, 68), { text: 'Главная тема' }), true)
      return
    }
    if (tool === 'shape') {
      const item = this.create('shape', around(p, 160 * scale, 120 * scale))
      this.addItems([item])
      return
    }
    if (tool === 'frame') {
      const f = frameFormats[this.tools.frame]
      const item = this.create('frame', around(p, f.w, f.h))
      this.addItems([item])
      if (f.w * this.z > this.width - 100 || f.h * this.z > this.height - 110) this.fit([item])
    }
  }
  addItems(items: Item[], focus = true) {
    if (!items.length || !this.canEdit) return
    if (this.room.commit(items)) {
      if (focus) this.select(items)
      this.invalidate()
    }
  }
  mindChild(parent: Item, sibling = false, dir?: number) {
    this.finishEdit()
    const p = sibling && parent.parent ? this.item(parent.parent) : parent
    if (!p || p.kind !== 'mind') return
    const pc = center(p)
    const children = this.items.filter((i) => i.parent === p.id)
    const prev = p.parent ? this.item(p.parent) : null
    const sign =
      dir ||
      (sibling && parent !== p
        ? parent.x > p.x
          ? 1
          : -1
        : prev
          ? p.x > prev.x
            ? 1
            : -1
          : children.length % 2
            ? -1
            : 1)
    const list = children.filter((i) => Math.sign(i.x - p.x) === sign)
    let y = pc.y
    if (list.length) y = Math.max(...list.map((i) => i.y + i.h)) + 54
    const x = pc.x + sign * (p.w / 2 + 186)
    const col = prev ? p.color : branchColors[children.length % branchColors.length]
    const b = around(point(x, y), 162, 58)
    const node = this.create('mind', b, {
      text: 'Новая ветка',
      parent: p.id,
      fill: '#ffffff',
      color: col,
      ink: '#24262b',
      bold: false,
      size: 18,
    })
    if (!contains(padding(this.view, -85 / this.z), node)) this.setCamera({ x: (pc.x + x) / 2, y, z: this.z })
    this.beginEdit(node, true)
  }
  beginEdit(i: Item, fresh = false) {
    if (!this.canEdit || !editable(i) || i.locked) return
    if (this.edit?.item.id === i.id) return
    this.finishEdit()
    if (interactive(i)) {
      play(this, i)
      return
    }
    this.edit = {
      item: i,
      original: fresh ? undefined : (this.doc[i.id] as Item),
      auto: fresh || i.kind === 'mind' || i.kind === 'text',
      fresh,
      selectText: !!i.text,
    }
    this.select([i])
    if (this.isSmall) {
      this.dock = ''
      this.panel = ''
    }
    this.invalidate()
  }
  changeText(text: string) {
    if (!this.edit) return
    const curr = this.edit.item
    this.edit.item = adjustText({ ...curr, text: text.slice(0, bounds.maxText) }, this.edit.auto)
    const live = this.edit.item
    this.room.cursor(this.page, { x: live.x + live.w, y: live.y + live.h }, live)
    this.invalidate()
  }
  finishEdit(cancel = false) {
    const edit = this.edit
    if (!edit) return
    this.edit = undefined
    const { item, original, fresh } = edit
    this.room.cursor(this.page, center(item), null, true)
    this.sub = ''
    if (!cancel) {
      const empty = !item.text?.trim()
      if (empty && item.kind === 'text') {
        if (!fresh) this.room.commit([], [item.id])
        this.selection = []
      } else if (fresh) {
        if (!empty || item.kind !== 'mind') this.room.commit([item])
        else this.selection = []
      } else if (original && isItem(this.doc[item.id])) {
        const patch = diff({ [item.id]: original, meta: this.doc.meta }, [item])
        // Keep a simultaneous remote move when the text editor closes.
        const current = apply(this.doc, patch.forward)[item.id]
        this.room.commit([current])
      }
      if (item.kind === 'note' && this.multiNote) {
        this.tool = 'note'
        this.selection = []
      }
    } else if (fresh) this.selection = []
    if (isCell(item) && item.group)
      this.selection = this.items.filter((c) => c.group === item.group).map((c) => c.id)
    this.invalidate()
  }
  patch(changes: Partial<Item>, allowLocked = false) {
    const i = this.focus
    if (i && !i.locked && !this.viewer && !i.name?.startsWith('sht:')) {
      const { color, stroke, fill, ink } = changes
      const prefs: Partial<Settings> = {}
      if (color) {
        if (i.kind === 'pen' || i.kind === 'marker' || i.kind === 'line') prefs[i.kind] = color
        if (i.kind === 'shape') prefs.shapeLine = color
      }
      if (stroke !== undefined && stroke > 0) {
        if (i.kind === 'pen') prefs.penSize = stroke
        if (i.kind === 'marker') prefs.markerSize = stroke
        if (i.kind === 'line') prefs.lineSize = stroke
        if (i.kind === 'shape') prefs.stroke = stroke
      }
      if (fill && i.kind === 'shape') prefs.shapeFill = fill
      if (fill && i.kind === 'note') prefs.note = fill
      if (ink && i.kind === 'text') prefs.text = ink
      if (Object.keys(prefs).length) this.updateTools(prefs)
    }
    const applyOne = (i: Item) => {
      const next = { ...i, ...changes }
      const reflow = ['text', 'font', 'size', 'bold', 'italic', 'bullet'].some((k) => k in changes)
      return reflow ? adjustText(next, i.kind === 'text' || i.kind === 'mind') : next
    }
    if (this.edit) {
      this.edit.item = applyOne(this.edit.item)
      this.room.cursor(this.page, center(this.edit.item), this.edit.item)
      this.invalidate()
    } else this.room.commit(this.active.filter((i) => allowLocked || !i.locked).map(applyOne))
  }
  expand(items: Item[], contents = true, includeLocked = false) {
    const ids = new Set(items.map((i) => i.id))
    const groups = new Set(items.map((i) => i.group).filter(Boolean))
    const frames = contents ? items.filter((i) => i.kind === 'frame' || i.kind === 'column') : []
    const all = this.items.filter(
      (i) =>
        ids.has(i.id) ||
        (i.group && groups.has(i.group)) ||
        frames.some((f) => f.id !== i.id && contains(f, i)),
    )
    const descendants = new Set(all.map((i) => i.id))
    if (contents && all.some((i) => i.kind === 'mind')) {
      const children = new Map<string, Item[]>()
      for (const i of this.items)
        if (i.parent) {
          const bucket = children.get(i.parent) || []
          bucket.push(i)
          children.set(i.parent, bucket)
        }
      for (const i of all)
        for (const child of children.get(i.id) || [])
          if (!descendants.has(child.id)) {
            descendants.add(child.id)
            all.push(child)
          }
    }
    return all.filter((i) => includeLocked || !i.locked)
  }
  removeSelected() {
    if (!this.canEdit) return
    this.finishEdit()
    const ids = this.active.filter((i) => !i.locked).map((i) => i.id)
    if (!ids.length) return
    const affected: Item[] = []
    for (const i of this.items) {
      if (ids.includes(i.id)) continue
      if (i.kind === 'line' && (ids.includes(i.from || '') || ids.includes(i.to || ''))) {
        affected.push({
          ...i,
          from: ids.includes(i.from || '') ? undefined : i.from,
          to: ids.includes(i.to || '') ? undefined : i.to,
        })
      }
      if (i.kind === 'mind' && ids.includes(i.parent || '')) affected.push({ ...i, parent: undefined })
    }
    this.room.commit(affected, ids)
    this.clear()
  }
  moveSelection(dx: number, dy: number) {
    const items = this.expand(this.active)
    this.room.commit(
      items.map((i) => {
        const moved = { ...i, x: i.x + dx, y: i.y + dy }
        if (i.kind === 'line' && items.length === 1) {
          moved.from = undefined
          moved.to = undefined
        }
        return moved
      }),
    )
  }
  order(front: boolean) {
    const items = this.active.filter((i) => !i.locked).sort((a, b) => a.z - b.z)
    const start = front ? this.nextZ : Math.min(...this.items.map((i) => i.z)) - items.length
    this.room.commit(items.map((i, k) => ({ ...i, z: start + k })))
    this.hideMenus()
  }
  group() {
    const a = this.active
    if (a.some(isCell)) {
      this.notice('Ячейки уже объединены в таблицу.')
      return
    }
    const all = a[0]?.group && a.every((i) => i.group === a[0].group)
    this.patch({ group: all ? undefined : uid() })
    this.hideMenus()
  }
  copy(cut = false) {
    const items = this.expand(this.active, true, true)
    if (!items.length) return
    this.copied = items
    const text = 'SHTRIH:' + JSON.stringify(items)
    navigator.clipboard?.writeText(text).catch(() => {})
    this.notice(cut ? 'Вырезано' : 'Скопировано')
    if (cut) this.removeSelected()
  }
  pasteCopy(items = this.copied, destination?: Point) {
    if (!items.length || !this.canEdit) return
    this.finishEdit()
    const c = center(union(items))
    const p = destination || offset(c, 24 / this.z, 24 / this.z)
    const group = duplicate(items, this.page, p.x - c.x, p.y - c.y, this.nextZ)
    this.addItems(group)
    this.copied = group
  }
  replicate() {
    const items = this.expand(this.active, true, true)
    this.pasteCopy(items)
  }
  undo(redo = false) {
    if (this.edit) {
      this.finishEdit(true)
      return
    }
    this.clear()
    this.room.undo(redo)
  }
  changeGrid(grid: Grid) {
    this.meta({ grid })
    this.hideMenus()
  }
  contextAt(p: Point, item?: Item) {
    this.finishEdit()
    if (item && !this.selection.includes(item.id)) this.select(this.expand([item], false, true))
    if (!item) this.clear()
    this.panel = 'context'
    this.contextPoint = p
    this.notify()
  }
  resetPage() {
    if (!this.canEdit) return
    this.finishEdit()
    this.room.commit(
      [],
      this.items.map((i) => i.id),
    )
    this.clear()
    this.closeModal()
    this.fit([])
  }
  resetBoard() {
    if (!this.canEdit) return
    this.finishEdit()
    const ids = Object.values(this.doc)
      .filter(isItem)
      .map((i) => i.id)
    if (ids.length) this.room.commit([], ids)
    this.clear()
    this.closeModal()
    this.fit([])
    this.notice('Доска очищена. Нажмите Ctrl+Z, чтобы вернуть содержимое.')
  }
  async upload(files?: File[], pos?: Point) {
    if (!this.canEdit) return
    this.finishEdit()
    this.hideMenus()
    try {
      const data = files || (await fileInput())
      if (data.length) await addFiles(this, data, pos)
    } catch (e) {
      this.notice((e as Error).message || 'Не удалось открыть файл')
    } finally {
      this.loading = ''
      this.invalidate()
    }
  }
  dismissDownload = () => {
    clearTimeout(this.downloadTimer)
    if (this.downloadReady) {
      URL.revokeObjectURL(this.downloadReady.url)
      this.downloadReady = undefined
      this.notify()
    }
  }
  async download(
    type: ExportType,
    scope: 'page' | 'selection' | 'all' = 'page',
    withGrid = false,
    transparent = false,
    scale = 2,
  ) {
    this.finishEdit()
    this.hideMenus()
    this.loading = 'Сохраняем файл…'
    this.notify()
    try {
      const { data, filename } = await exportFile(this, type, scope, withGrid, transparent, scale)
      this.dismissDownload()
      const url = URL.createObjectURL(data)
      this.downloadReady = { url, filename }
      this.downloadTimer = window.setTimeout(this.dismissDownload, 18000)
      this.closeModal()
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      document.body.append(link)
      link.click()
      link.remove()
    } catch (e) {
      this.notice((e as Error).message || 'Не удалось сохранить файл')
    } finally {
      this.loading = ''
      this.notify()
    }
  }
}
