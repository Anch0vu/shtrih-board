import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { findBoards, parseLabels, pageCount, renameKnownBoard } from '../src/board/catalog.ts'
import { guestRecents, recents, removeGuestRecord, store, updateRecent } from '../src/board/sync.ts'
import type { Recent } from '../src/board/sync.ts'
import { uid, emptyDoc, validateDoc } from '../src/board/model.ts'
import { makeFileBoard } from '../src/board/files.ts'

const key = uid()
test('the example is a standalone editable lesson with no room link, chat, or external media', async () => {
  const file = JSON.parse(await readFile(new URL('../examples/math.sht', import.meta.url), 'utf8'))
  assert.equal(file.format, 'sht-1')
  assert.ok(validateDoc(file.doc))
  assert.deepEqual(Object.keys(file).sort(), ['doc', 'format'])
  const list = Object.values(file.doc) as { kind: string; link?: string; src?: string; name?: string }[]
  assert.equal(list.filter((o) => o.kind === 'page').length, 2)
  assert.ok(list.every((o) => !o.link && !o.src))
  for (const name of ['sht:document', 'sht:wheel', 'sht:dice', 'sht:cell', 'sht:flash', 'sht:emoji'])
    assert.ok(list.some((o) => o.name === name))
})
const testBoards: Recent[] = [
  { key, name: 'Урок 11', time: 4, labels: ['Физика'], description: 'Линзы и оптика' },
  {
    key: uid(),
    name: 'Урок 2',
    time: 2,
    author: 'Ирина',
    description: 'Движение',
    updated: 7,
    labels: ['Физика'],
  },
  { key: uid(), name: 'Математика', time: 1, pinned: true, created: 1, labels: ['Алгебра'] },
  { key: uid(), name: 'Скрытая доска', time: 3, hidden: true },
]
test('board catalog search handles Russian labels, exclusions, personal data and hidden cards', () => {
  assert.deepEqual(findBoards(testBoards, 'ФИЗИКА -линзы', '', 0), [testBoards[1]])
  assert.deepEqual(findBoards(testBoards, 'урок ИРИНА', 'Физика', 0), [testBoards[1]])
  assert.deepEqual(findBoards(testBoards, '', '', 0), [testBoards[2], testBoards[1], testBoards[0]])
  assert.deepEqual(findBoards(testBoards, '', '', 1), [testBoards[2], testBoards[0], testBoards[1]])
  assert.deepEqual(findBoards(testBoards, '', '', 3, true), [testBoards[3]])
  assert.deepEqual(findBoards(testBoards, '', 'Физика', 3), [testBoards[1], testBoards[0]])
  assert.deepEqual(parseLabels('Алгебра, #Геометрия ; Алгебра\n  ,'), ['Алгебра', 'Геометрия'])
  assert.deepEqual([1, 3, 6, 11, 12, 22, 101].map(pageCount), [
    '1 страница',
    '3 страницы',
    '6 страниц',
    '11 страниц',
    '12 страниц',
    '22 страницы',
    '101 страница',
  ])
})
test('metadata and previews outlive a pre-catalog tab rewriting its own recent history', () => {
  const storage = new Map<string, string>()
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    },
  })
  store('recent', [{ key, name: 'Пример', time: 123 }])
  assert.equal(recents()[0].name, 'Пример')
  assert.equal(
    updateRecent(key, {
      name: 'Задачи',
      labels: ['математика'],
      description: 'Примеры',
      hidden: true,
      pinned: true,
      pages: 4,
      updated: 230,
    }),
    true,
  )
  store('recent', [{ key, name: 'Пример', time: 227 }])
  assert.equal(recents()[0].name, 'Задачи')
  store('recent', [{ key, name: 'Задачи по алгебре', time: 232 }])
  assert.equal(recents()[0].name, 'Задачи по алгебре')
  assert.deepEqual(
    findBoards(recents(), 'математика -геометрия', '', 0, true).map((x) => [
      x.name,
      x.description,
      x.pinned,
      x.pages,
    ]),
    [['Задачи по алгебре', 'Примеры', true, 4]],
  )
  store('recent', [])
  assert.equal(recents().length, 1)
  assert.equal(updateRecent('invalid', { name: 'Не доска' }), false)
  assert.throws(() => renameKnownBoard('v-' + key, 'Другой заголовок'))
})
test('moving one guest board removes only that card from both browser histories', () => {
  const storage = new Map<string, string>()
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    },
  })
  const edit = { key: uid(), time: 1, name: 'Урок' }
  const view = { key: 'v-' + uid(), time: 2, name: 'Для просмотра', hidden: true }
  store('recent', [edit, view])
  store('catalog-v2', [view, edit])
  store('last', edit.key)
  store('profile', { name: 'Гость 123', color: '#427def' })
  removeGuestRecord(edit.key)
  assert.deepEqual(guestRecents(), [view])
  assert.equal(storage.has('sht:last'), false)
  assert.ok(storage.has('sht:profile'))
  for (const name of ['recent', 'catalog-v2'])
    assert.deepEqual(JSON.parse(storage.get('sht:' + name)!), [view])
  removeGuestRecord(edit.key)
  assert.deepEqual(guestRecents(), [view])
})
test('catalog opens .sht as a new board without losing pages and rejects unrelated data', async () => {
  const sample = emptyDoc('Материалы')
  const file = new File([JSON.stringify({ format: 'sht-1', doc: sample })], 'Урок.sht')
  const restored = await makeFileBoard([file], 'Копия', () => {})
  assert.ok(validateDoc(restored))
  assert.equal(restored.meta.name, 'Копия')
  assert.deepEqual(restored.p1, sample.p1)
  assert.equal((await makeFileBoard([file], '', () => {})).meta.name, 'Материалы')
  await assert.rejects(makeFileBoard([file, file], '', () => {}))
  await assert.rejects(makeFileBoard([new File(['{}'], 'не доска.sht')], '', () => {}))
  await assert.rejects(makeFileBoard([], '', () => {}))
})
