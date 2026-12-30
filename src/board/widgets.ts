import type { Editor } from './editor.ts'
import type { Box, Item, Point } from './model.ts'
import { clamp, makeItem, uid } from './model.ts'
import { around, center, connection, contains, offset, overlap, padding, union } from './geometry.ts'

// All tools use the existing shared shape / text / connector vocabulary. They can be
// copied, resized, undone, printed and stored in the same file as freehand drawings.
export const isCell = (i: Item) => i.kind === 'shape' && i.name === 'sht:cell'
export const isPaper = (i: Item) => i.kind === 'shape' && i.name === 'sht:document'
export const interactive = (i: Item) =>
  i.kind === 'shape' && ['sht:dice', 'sht:wheel', 'sht:flash'].includes(i.name || '')
export function singleTable(items: Item[]) {
  return !!items[0]?.group && items.every((i) => isCell(i) && i.group === items[0].group)
}
export function insertion(e: Editor, w: number, h: number): Box {
  const origin = around(e.insertPoint, w, h)
  const visible = padding(e.view, -(e.isSmall ? 52 : 76) / e.z)
  const near = padding(e.view, Math.max(w, h))
  const current = e.items.filter(
    (i) => i.kind !== 'frame' && i.kind !== 'column' && i.kind !== 'image' && overlap(near, i),
  )
  const open = (b: Box) => {
    const spaced = padding(b, 8 / e.z)
    return !current.some((i) => overlap(spaced, i))
  }
  if (open(origin)) return origin
  const gap = 22 / e.z
  const distance = (b: Box) => Math.hypot(origin.x - b.x, origin.y - b.y)
  const adjacent = (i: Box) => [
    { ...origin, x: i.x + i.w + gap, y: i.y },
    { ...origin, x: i.x - w - gap, y: i.y },
    { ...origin, x: i.x, y: i.y + i.h + gap },
    { ...origin, x: i.x, y: i.y - h - gap },
  ]
  // Limit candidate count on large boards full of small marks.
  const neighbors = current.filter((i) => overlap(e.view, i)).sort((a, b) => distance(a) - distance(b))
  const bounds = union(neighbors.length ? neighbors : current)
  const candidates = [...neighbors.slice(0, 42), bounds].flatMap(adjacent)
  const right = visible.x + visible.w - w,
    bottom = visible.y + visible.h - h
  const local = candidates.map((b) => ({
    ...b,
    x: clamp(b.x, visible.x, right),
    y: clamp(b.y, visible.y, bottom),
  }))
  for (const x of [visible.x, right]) for (const y of [visible.y, bottom]) local.push({ ...origin, x, y })
  const closest = (list: Box[]) => list.sort((a, b) => distance(a) - distance(b)).find(open)
  // When the whole view is occupied, make space on the infinite canvas.
  return (
    closest(local.filter((b) => contains(visible, b))) ||
    closest(candidates) ||
    closest(adjacent(union(current))) ||
    origin
  )
}
export function ensureVisible(e: Editor, items: Item[]) {
  if (!items.length || contains(padding(e.view, -70 / e.z), union(items))) return
  const visible = e.items.filter((i) => i.kind !== 'frame' && i.kind !== 'image' && overlap(e.view, i))
  const together = union([...visible, ...items])
  if (together.w <= 1.55 * e.view.w && together.h <= 1.55 * e.view.h) e.fit([...visible, ...items])
  else e.fit(items)
}
export function onSpinButton(i: Item, p: Point) {
  if (i.name !== 'sht:wheel' || !interactive(i)) return false
  const s = Math.min(i.w / 365, i.h / 412)
  const q = offset(center(i), 0, -27 * s)
  return Math.hypot(p.x - q.x, p.y - q.y) <= s * 30
}
export function insertPaper(e: Editor) {
  e.choose('select')
  const paper = e.create('shape', insertion(e, 410, 460), {
    shape: 'round',
    name: 'sht:document',
    size: 19,
    font: 'Open Sans',
    align: 'left',
    ink: '#222736',
    fill: '#ffffff',
    stroke: 1,
    color: '#d8deea',
  })
  ensureVisible(e, [paper])
  e.beginEdit(paper, true)
}
export function insertSticker(e: Editor, symbol: string) {
  e.choose('select')
  const k = 1 / Math.max(0.1, e.z)
  const i = e.create('text', insertion(e, 104 * k, 100 * k), {
    text: symbol,
    align: 'center',
    size: 74 * k,
    font: 'Arial',
    ink: '#212535',
    name: 'sht:emoji',
  })
  e.addItems([i])
  ensureVisible(e, [i])
}
const cellWidth = 155,
  cellHeight = 60
export function tableCells(page: string, z: number, box: Box, cols: number, rows: number) {
  const group = uid()
  const w = box.w / cols,
    h = box.h / rows
  return Array.from({ length: cols * rows }, (_, n) => {
    const header = n < cols && rows > 1
    const b = { x: box.x + (n % cols) * w, y: box.y + Math.floor(n / cols) * h, w, h }
    return makeItem('shape', page, z + n, b, {
      group,
      shape: 'rect',
      name: 'sht:cell',
      text: '',
      color: '#a9b5ca',
      fill: header ? '#eaf1ff' : '#ffffff',
      bold: header,
      stroke: 1,
      align: 'center',
      size: 17,
      ink: '#252c41',
    })
  })
}
export function insertTable(e: Editor, cols: number, rows: number) {
  e.choose('select')
  const cells = tableCells(e.page, e.nextZ, insertion(e, cols * cellWidth, rows * cellHeight), cols, rows)
  e.addItems(cells)
  ensureVisible(e, cells)
  e.notice('Двойной щелчок по ячейке для ввода. Tab переходит к следующей.')
}
export function orderedCells(cells: Item[]) {
  return [...cells].sort((a, b) => (Math.abs(a.y - b.y) < 0.001 ? a.x - b.x : a.y - b.y))
}
export function tableNeighbor(e: Editor, i: Item, back: boolean) {
  e.finishEdit()
  if (!i.group) return
  const cells = orderedCells(e.items.filter((c) => isCell(c) && c.group === i.group && !c.locked))
  const target =
    cells[(cells.findIndex((c) => c.id === i.id) + (back ? -1 : 1) + cells.length) % cells.length]
  if (target) {
    if (!contains(padding(e.view, -46 / e.z), target)) e.setCamera({ ...center(target), z: e.z })
    e.beginEdit(target)
  }
}
export function tableEdit(e: Editor, dir: 'row' | 'column', remove = false) {
  if (!e.canEdit || !singleTable(e.active)) return
  const id = e.active[0].group
  e.finishEdit()
  const cells = orderedCells(e.items.filter((i) => isCell(i) && i.group === id))
  if (!cells.length || cells.some((i) => i.locked)) return
  const row = dir === 'row',
    axis = row ? 'y' : 'x',
    span = row ? 'h' : 'w'
  const end = Math.max(...cells.map((i) => i[axis]))
  const last = cells.filter((i) => Math.abs(i[axis] - end) < 0.001)
  if (remove) {
    if (last.length === cells.length) {
      e.notice('В таблице должна остаться хотя бы одна ячейка.')
      return
    }
    if (
      e.room.commit(
        [],
        last.map((i) => i.id),
      )
    )
      e.select(cells.filter((c) => !last.includes(c)))
  } else {
    if (last.length + cells.length > 400) {
      e.notice('В одной таблице помещается до 400 ячеек.')
      return
    }
    const z = e.nextZ
    const next = last.map((i, n) => ({
      ...i,
      id: uid(),
      z: z + n,
      [axis]: i[axis] + i[span],
      text: '',
      link: undefined,
      ...(row && cells.length === last.length ? { fill: '#ffffff', bold: false } : {}),
    }))
    if (e.room.commit(next)) {
      const full = [...cells, ...next]
      e.select(full)
      ensureVisible(e, full)
    }
  }
}
export const defaultGraph = 'Идея → Обсуждение\nОбсуждение → Принять\nОбсуждение → Доработать'
export function parseGraph(raw: string) {
  const edges: [string, string][] = []
  const nodes = new Set<string>()
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    const parts = line.split(/\s*(?:->|→|=>)\s*/u)
    if (parts.some((t) => !t.trim() || t.trim().length > 52))
      throw Error('Каждому блоку нужно название длиной до 52 символов.')
    let prev = ''
    for (const part of parts) {
      const node = part.trim()
      if (prev === node) throw Error('Для связи нужны два разных блока.')
      if (prev && !edges.some(([a, b]) => a === prev && b === node)) edges.push([prev, node])
      nodes.add(node)
      prev = node
    }
  }
  if (!nodes.size) throw Error('Введите названия блоков и соедините их стрелками.')
  if (nodes.size > 40 || edges.length > 60)
    throw Error('В одной схеме можно создать до 40 блоков и 60 связей.')
  // Breadth-first placement also works for disconnected components and cycles.
  const levels = new Map<string, number>()
  const starts = [...nodes].filter((n) => !edges.some(([, b]) => b === n))
  const queue = [...starts]
  for (const s of queue) levels.set(s, 0)
  while (queue.length || levels.size < nodes.size) {
    if (!queue.length) {
      const extra = [...nodes].find((n) => !levels.has(n))!
      levels.set(extra, 0)
      queue.push(extra)
    }
    const node = queue.shift()!
    for (const [a, b] of edges)
      if (node === a && !levels.has(b)) {
        levels.set(b, levels.get(node)! + 1)
        queue.push(b)
      }
  }
  const levelsArray: string[][] = []
  for (const [label, level] of levels) (levelsArray[level] ??= []).push(label)
  return { levels: levelsArray, edges }
}
export function diagramItems(page: string, z: number, point: Point, raw: string) {
  const { levels, edges } = parseGraph(raw)
  const nodes = new Map<string, Item>()
  const colors = ['#dfeaff', '#fff0d6', '#daf5e7', '#f7e5fc', '#ffe3e6']
  levels.forEach((column, k) =>
    column.forEach((text, j) => {
      const pos = offset(point, (k - (levels.length - 1) / 2) * 302, (j - (column.length - 1) / 2) * 142)
      const box = around(pos, 212, 90)
      nodes.set(
        text,
        makeItem('shape', page, z + edges.length + nodes.size, box, {
          shape: 'round',
          color: '#7a8fad',
          fill: colors[k % colors.length],
          stroke: 1.6,
          text,
          font: 'Montserrat',
          size: text.length > 32 ? 15 : 18,
          ink: '#29344b',
          align: 'center',
        }),
      )
    }),
  )
  const lines = edges.map(([a, b], n) => {
    const from = nodes.get(a)!,
      to = nodes.get(b)!
    const line = makeItem('line', page, z + n, around(point, 1, 1), {
      color: '#677b9c',
      stroke: 2,
      start: 'none',
      end: 'arrow',
      curve: 'elbow',
      size: 16,
    })
    return connection(line, center(from), center(to), from, to)
  })
  return [...lines, ...nodes.values()]
}
export function insertDiagram(e: Editor, raw: string) {
  const source = diagramItems(e.page, e.nextZ, e.insertPoint, raw)
  const box = union(source)
  const b = insertion(e, box.w, box.h)
  const nodes = source.map((i) => ({ ...i, x: i.x + b.x - box.x, y: i.y + b.y - box.y }))
  e.choose('select')
  e.addItems(nodes)
  ensureVisible(e, nodes)
}
export function faces(i: Item) {
  return (i.text || '').split('\f', 2)
}
export function entries(text: string) {
  return text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
}
export function wheelOptions(i: Item) {
  const options = entries(i.text || '')
    .slice(0, 24)
    .map((v) => v.slice(0, 48))
  return options.length > 1 ? options : ['1', '2']
}
export function diceValues(i: Item) {
  const values = (i.text?.match(/[1-6]/g) || []).slice(0, 6).map(Number)
  return values.length ? values : [1]
}
export function rollValues(count: number) {
  return Array.from({ length: clamp(count, 1, 6) }, () => 1 + Math.floor(Math.random() * 6)).join(' ')
}
export function play(e: Editor, item: Item, count?: number) {
  const i = e.item(item.id)
  if (!i || i.locked || !e.canEdit || !interactive(i)) return
  let changes: Partial<Item>
  if (i.name === 'sht:wheel')
    changes = { tag: Math.floor(Math.random() * wheelOptions(i).length) + '|' + Date.now() }
  else if (i.name === 'sht:dice')
    changes = { text: rollValues(count ?? diceValues(i).length), tag: String(Date.now()) }
  else changes = { done: !i.done }
  if (e.room.commit([{ ...i, ...changes }])) e.select([i])
}
export function putWidget(e: Editor, type: 'wheel' | 'dice' | 'flash', text: string, target?: Item) {
  if (!e.canEdit) return
  if (target) {
    const saved = e.item(target.id)
    if (!saved || saved.locked || saved.name !== 'sht:' + type) {
      e.notice('Объект изменён или удалён.')
      return
    }
    const updated = { ...saved, text, tag: '', done: false }
    e.room.commit([updated])
    e.select([updated])
    return
  }
  e.choose('select')
  const [w, h] = { wheel: [365, 412], dice: [248, 164], flash: [310, 198] }[type]
  const item = e.create('shape', insertion(e, w, h), {
    name: 'sht:' + type,
    shape: 'round',
    stroke: 1,
    fill: '#ffffff',
    color: '#d9e0ed',
    ink: '#202941',
    text,
    done: false,
    tag: '',
  })
  e.addItems([item])
  ensureVisible(e, [item])
}
