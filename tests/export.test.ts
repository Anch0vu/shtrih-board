import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, Path2D, Image, loadImage } from '@napi-rs/canvas'
import { PDFDocument } from 'pdf-lib'
import { addFiles, exportFile } from '../src/board/files.ts'
import { adjustText, textLayout } from '../src/board/text.ts'
import { apply, emptyDoc, makeItem, pagesOf, validateDoc, uid, shapes } from '../src/board/model.ts'
import { inkItem, lineItem, shapePath } from '../src/board/geometry.ts'
import type { Doc } from '../src/board/model.ts'
import type { Editor } from '../src/board/editor.ts'

// Same canvas rendering routines as the browser. The Node test runner isolates globals per test file.
Object.assign(globalThis, {
  Path2D,
  Image,
  document: {
    fonts: { ready: Promise.resolve() },
    createElement(tag: string) {
      assert.equal(tag, 'canvas')
      return createCanvas(1, 1)
    },
  },
})
const area = { x: 100, y: 50, w: 160, h: 160 }
const note = makeItem('note', 'p1', 2, area, { text: 'Теорема', fill: '#fff89a' })
const card = makeItem('card', 'p1', 3, { ...area, w: 252, h: 116 }, { size: 17, text: 'А' })
const pen = inkItem(
  makeItem('pen', 'p1', 4, area, { stroke: 4, color: '#cc103b' }),
  [140, 75, 0.5, 222, 138, 0.5, 224, 154, 0.5],
)
const frame = makeItem(
  'frame',
  'p1',
  1,
  { x: 20, y: 14, w: 360, h: 300 },
  { text: 'Фрагмент', fill: '#ffffff' },
)
const id = uid()
const arrow = lineItem(
  makeItem('line', id, 1, area, { end: 'arrow', color: '#4392ff', text: 'Подпись' }),
  { x: 20, y: 20 },
  { x: 240, y: 180 },
)
const page = { kind: 'page' as const, id, z: 2, name: 'Пример' }
const doc = apply(
  emptyDoc('Урок / 1'),
  [
    [frame.id, frame],
    [note.id, note],
    [pen.id, pen],
    [id, page],
    [arrow.id, arrow],
  ],
  true,
)
const editor = {
  doc,
  active: [frame],
  pages: pagesOf(doc),
  page: 'p1',
  view: area,
  notify() {},
} as unknown as Editor

test('auto notes preserve a complete word and cards keep their width while typing', () => {
  assert.deepEqual(textLayout(note).rows, ['Теорема'])
  assert.deepEqual(adjustText(card, true), card)
  const long = adjustText({ ...card, text: 'Длинное задание. '.repeat(16) }, true)
  assert.equal(long.w, card.w)
  assert.ok(long.h > card.h)
  for (const name of shapes) assert.ok(shapePath(area, name))
})
test('PNG export clips to a frame and includes its contents', async () => {
  const { filename, data } = await exportFile(editor, 'png', 'selection', false, false, 2)
  assert.equal(filename, 'Урок - 1.png')
  assert.equal(data.type, 'image/png')
  const img = await loadImage(Buffer.from(await data.arrayBuffer()))
  assert.equal(img.width, 720)
  assert.equal(img.height, 600)
  const c = createCanvas(img.width, img.height).getContext('2d')
  c.drawImage(img, 0, 0)
  assert.deepEqual([...c.getImageData(170, 93, 1, 1).data], [255, 248, 154, 255])
})
test('portable PDF opens again and contains both pages', async () => {
  const exported = await exportFile(editor, 'pdf', 'all', true, false, 1)
  assert.equal(exported.data.type, 'application/pdf')
  const pdf = await PDFDocument.load(await exported.data.arrayBuffer())
  assert.equal(pdf.getPageCount(), 2)
  assert.equal(pdf.getTitle(), 'Урок - 1')
  for (const page of pdf.getPages()) assert.ok(page.getWidth() > 1 && page.getHeight() > 1)
})
test('editable file round-trip creates a new board without losing data', async () => {
  const { filename, data } = await exportFile(editor, 'board', 'all', false, false, 1)
  let restored: Doc | undefined
  const destination = {
    ...editor,
    openBoard(key: unknown, d: Doc) {
      assert.equal(key, undefined)
      restored = d
    },
  } as unknown as Editor
  const file = new File([data], filename, { type: data.type })
  await addFiles(destination, [file])
  assert.ok(restored && validateDoc(restored))
  assert.deepEqual(restored, doc)
  const invalid = new File(['{}'], 'broken.sht')
  await assert.rejects(addFiles(destination, [invalid]), /Не удалось открыть/)
})
