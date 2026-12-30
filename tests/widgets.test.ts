import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, Path2D, Image } from '@napi-rs/canvas'
import { emptyDoc, makeItem, apply, validEntry, diff, validateDoc, duplicate } from '../src/board/model.ts'
import type { Item, Doc } from '../src/board/model.ts'
import type { Editor } from '../src/board/editor.ts'
import {
  tableCells,
  tableEdit,
  orderedCells,
  singleTable,
  insertion,
  parseGraph,
  diagramItems,
  play,
  rollValues,
  faces,
  diceValues,
  wheelOptions,
  onSpinButton,
} from '../src/board/widgets.ts'
import { overlap, union, linePoints, resolvedLine } from '../src/board/geometry.ts'
import { paintItem } from '../src/board/paint.ts'
import { adjustText, textLayout } from '../src/board/text.ts'
Object.assign(globalThis, {
  Path2D,
  Image,
  document: { fonts: { ready: Promise.resolve() }, createElement: () => createCanvas(1, 1) },
})
const box = { x: 0, y: 0, w: 365, h: 412 }
const table = tableCells('p1', 1, { x: -234, y: -90, w: 620, h: 240 }, 4, 4)
function fake(items: Item[]) {
  const doc = emptyDoc()
  for (const i of items) doc[i.id] = i
  return {
    active: items,
    items,
    doc,
    view: { x: -775, y: -502, w: 1550, h: 1004 },
    insertPoint: { x: 0, y: 0 },
    z: 1,
    item: (id: string) => doc[id] as Item,
    nextZ: 1 + items.length,
    canEdit: true,
    room: {
      commit: (updates: Item[], deletes: string[] = []) => {
        const ch = diff(doc, updates, deletes).forward
        Object.assign(doc, apply(doc, ch, true))
        for (const id of deletes) delete doc[id]
        return true
      },
    },
    finishEdit() {},
    select(this: { active: Item[]; items: Item[] }, list: Item[]) {
      this.active = list
      this.items = list
    },
  } as unknown as Editor
}
test('table stays a group, supports row/column edits and independent copies', () => {
  const e = fake(table)
  assert.equal(singleTable(e.items), true)
  assert.ok(e.items.every(validEntry))
  const copy = duplicate(e.items, 'p1', 11, 23, 20)
  assert.equal(singleTable(copy), true)
  assert.notEqual(copy[0].group, table[0].group)
  const first = orderedCells([...e.items].reverse())
  assert.deepEqual(first, table)
  tableEdit(e, 'row')
  assert.equal(e.items.length, 20)
  tableEdit(e, 'column')
  assert.equal(e.items.length, 25)
  assert.ok(validateDoc(e.doc))
  tableEdit(e, 'row', true)
  tableEdit(e, 'column', true)
  assert.deepEqual(orderedCells(e.items), table)
})
test('new wheel has space beside the table even when the previous placement is occupied', () => {
  const e = fake([
    ...table,
    makeItem('shape', 'p1', 24, { x: -666, y: -90, w: 410, h: 460 }),
    makeItem('shape', 'p1', 25, { x: -78, y: -276, w: 248, h: 164 }),
  ])
  const placed = insertion(e, 365, 412)
  assert.ok(!e.items.some((i) => overlap(placed, i)))
  assert.equal(onSpinButton(makeItem('shape', 'p1', 6, box, { name: 'sht:wheel' }), { x: 182, y: 179 }), true)
  assert.ok(!overlap(insertion(fake([makeItem('shape', 'p1', 1, box)]), 240, 100), box))
})
test('diagrams handle chains, cycles and branches without discarding arrow connections', () => {
  const raw = 'А -> Б → В\nВ → А\nБ → Г\nБ → Г'
  const items = diagramItems('p1', 2, { x: 330, y: 450 }, raw)
  const doc: Doc = apply(
    emptyDoc(),
    items.map((i) => [i.id, i]),
    true,
  )
  const lines = items.filter((i) => i.kind === 'line')
  assert.equal(lines.length, 4)
  assert.ok(validateDoc(doc))
  assert.equal(parseGraph('A->B\nC').levels.length, 2)
  assert.throws(() => parseGraph('А → А'))
  assert.throws(() => parseGraph('Б -> '))
  const line = lines[0],
    target = doc[line.to!] as Item
  const before = linePoints(resolvedLine(line, doc))[1]
  doc[target.id] = { ...target, y: target.y + 165 }
  const after = linePoints(resolvedLine(line, doc))[1]
  assert.notDeepEqual(before, after)
  assert.ok(union(items).w > 200)
})
test('dice, wheel and flash cards commit a single shared result and support rendering without an animation frame', () => {
  const items = ['dice', 'wheel', 'flash'].map((type, n) =>
    makeItem('shape', 'p1', 2 + n, box, {
      shape: 'round',
      name: 'sht:' + type,
      text: ['3 6', 'А\nБ\nВ', '7 × 8\f56'][n],
    }),
  )
  const [d, w, f] = items
  const e = fake(items)
  play(e, d, 6)
  play(e, w)
  play(e, f)
  assert.equal(diceValues(e.item(d.id)!).length, 6)
  assert.equal(rollValues(999).split(' ').length, 6)
  const winner = Number(e.item(w.id)!.tag?.split('|')[0])
  assert.ok(wheelOptions(w)[winner])
  assert.deepEqual(faces(f), ['7 × 8', '56'])
  assert.equal(e.item(f.id)?.done, true)
  assert.ok(validateDoc(e.doc))
  const canvas = createCanvas(400, 430)
  const c = canvas.getContext('2d')
  for (const original of items) {
    c.clearRect(0, 0, 400, 430)
    paintItem(c as unknown as CanvasRenderingContext2D, e.item(original.id)!)
    assert.equal(c.getImageData(180, 194, 1, 1).data[3], 255)
  }
  const prev = e.item(w.id)!
  Object.assign(e, { canEdit: false })
  play(e, w)
  assert.equal(e.item(w.id), prev)
})
test('documents grow in height and dense table labels fit within a cell', () => {
  const doc = makeItem('shape', 'p1', 2, box, { name: 'sht:document', text: 'Задача\n'.repeat(30), size: 18 })
  const paper = adjustText(doc, true)
  assert.equal(paper.w, box.w)
  assert.ok(paper.h > doc.h)
  assert.equal(textLayout(paper).y, textLayout(paper).box.y)
  const l = textLayout({ ...table[0], text: 'Несколько вариантов решения уравнения' })
  assert.ok(l.rows.length * l.line <= l.box.h)
})
