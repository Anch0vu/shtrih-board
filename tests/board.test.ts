import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  apply,
  defaultSettings,
  diff,
  duplicate,
  emptyDoc,
  inverse,
  isItem,
  makeItem,
  uid,
  validateDoc,
  validEntry,
} from '../src/board/model.ts'
import type { Item, Doc, Point } from '../src/board/model.ts'
import {
  canAttach,
  center,
  connection,
  cutStroke,
  dist,
  hit,
  inkItem,
  lineItem,
  linePath,
  linePoints,
  point,
  resolvedLine,
  screen,
  world,
  zoomAt,
} from '../src/board/geometry.ts'
import { templates } from '../src/board/templates.ts'

const box = { x: 100, y: 100, w: 400, h: 300 }
const shape = makeItem('shape', 'p1', 1, box, { shape: 'rect' })
const arrow = makeItem('line', 'p1', 2, box, { end: 'arrow', curve: 'straight' })
const start = point(120, 380),
  end = point(300, 225)
const makeDoc = (...items: Item[]) =>
  apply(
    emptyDoc(),
    items.map((i) => [i.id, i]),
    true,
  )

test('annotations inside a worksheet, picture or single shape stay exactly under the pointer', () => {
  assert.equal(canAttach({ ...shape, kind: 'image' }), false)
  assert.equal(canAttach({ ...shape, kind: 'embed' }), false)
  assert.equal(canAttach({ ...shape, locked: true }), false)
  assert.equal(canAttach(shape), true)
  const line = connection(arrow, start, end, shape, shape)
  assert.equal(line.from, undefined)
  assert.equal(line.to, undefined)
  assert.deepEqual(linePoints(resolvedLine(line, makeDoc(shape))).slice(0, 2), [start, end])
  assert.ok(validEntry(line))
})
test('links follow separate targets, vertical elbows have no zero-length end segments', () => {
  const lower = { ...shape, id: uid(), y: 700 }
  const link = connection({ ...arrow, curve: 'elbow' }, center(shape), center(lower), shape, lower)
  const path = linePath(resolvedLine(link, makeDoc(shape, lower)))
  assert.deepEqual(path, [point(300, 400), point(300, 700)])
  const moved = { ...lower, y: 900, x: 230 }
  const changed = linePath(resolvedLine(link, makeDoc(shape, moved)))
  assert.equal(changed.at(-1)?.y, 900)
  assert.equal(changed.at(-1)?.x, 430)
  assert.ok(changed.every((p, k) => !k || dist(p, changed[k - 1]) > 0))
  assert.ok(changed.every((p, k) => !k || p.x === changed[k - 1].x || p.y === changed[k - 1].y))
})
test('an arrow remains visible and selectable in all directions', () => {
  const origin = point(50, 60)
  for (const [x, y] of [
    [120, 0],
    [-120, 0],
    [0, 120],
    [0, -120],
    [-95, -115],
    [55, 90],
  ]) {
    const target = point(origin.x + x, origin.y + y)
    for (const curve of ['straight', 'elbow', 'curve'] as const) {
      const base = { ...arrow, curve }
      const item = lineItem(base, origin, target, curve === 'curve' ? point(70, 80) : undefined)
      assert.ok(validEntry(item))
      const path = linePath(item)
      assert.deepEqual(path[0], origin)
      assert.deepEqual(path.at(-1), target)
      assert.ok(dist(path.at(-1)!, path.at(-2)!) > 0)
      for (const p of path) assert.ok(hit(item, p, 4), JSON.stringify({ curve, p, x, y }))
    }
  }
})
test('partial eraser splits a sparse stroke and preserves its ink settings', () => {
  const ink = inkItem(
    makeItem('pen', 'p1', 1, box, { color: '#cc103b', stroke: 4 }),
    [0, 0, 0.4, 400, 0, 0.6],
  )
  const pieces = cutStroke(ink, point(200, 0), 12)
  assert.equal(pieces.length, 2)
  assert.equal(pieces[0].id, ink.id)
  assert.notEqual(pieces[1].id, ink.id)
  for (const i of pieces) {
    assert.equal(i.color, ink.color)
    assert.equal(i.stroke, ink.stroke)
    assert.ok(validEntry(i))
    assert.ok(!hit(i, point(200, 0), 3))
  }
})
test('zoom is stable beneath a pen, including at the scale limits', () => {
  const p: Point = { x: 113, y: 810 },
    cam = { x: -100, y: 215, z: 0.47 }
  const a = world(p, cam, 1918, 910)
  for (const z of [0.01, 0.03, 1, 7.99, 13]) {
    const next = zoomAt(cam, 1918, 910, p, z)
    assert.ok(dist(p, screen(a, next, 1918, 910)) < 1e-8)
  }
})
test('clear and undo cover every page, keep new work and preserve a remote rename', () => {
  const id = uid()
  const page = { kind: 'page' as const, id, z: 2, name: 'Лист 2' }
  const frame = makeItem('frame', id, 1, box, { locked: true, name: 'lesson-region' })
  const doc = apply(
    makeDoc(shape),
    [
      [id, page],
      [frame.id, frame],
    ],
    true,
  )
  const all = Object.values(doc)
    .filter(isItem)
    .map((i) => i.id)
  const clear = diff(doc, [], all)
  const cleared = apply(doc, clear.forward, true)
  assert.equal(Object.keys(cleared).length, 3)
  const note = makeItem('note', id, 3, box, { text: 'После очистки', fill: defaultSettings.note })
  const next = apply(
    cleared,
    [
      [note.id, note],
      ['meta', { name: 'Алгебра' }],
    ],
    true,
  )
  const undo = inverse(next, clear)
  const restored = apply(next, undo.forward, true)
  assert.ok(validateDoc(restored))
  assert.deepEqual(restored[frame.id], frame)
  assert.deepEqual(restored[shape.id], shape)
  assert.deepEqual(restored[note.id], note)
  assert.equal(restored.meta.name, 'Алгебра')
  assert.deepEqual(apply(restored, inverse(restored, undo).forward, true), next)
})
test('all built-in templates can be inserted, copied to another page and edited', () => {
  assert.ok(templates.length >= 16)
  for (const template of templates) {
    const cloned = duplicate(template.items, 'p1', 38, 104, 4)
    const doc: Doc = makeDoc(...cloned)
    assert.ok(validateDoc(doc), template.name)
    for (const item of cloned) {
      for (const id of [item.parent, item.from, item.to]) if (id) assert.ok(doc[id], template.name)
      assert.ok(validEntry(resolvedLine(item, doc)))
      assert.ok(!template.items.some((i) => i.id === item.id))
    }
  }
})
