import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { apply, emptyDoc, makeItem, uid, diff, inverse, validEntry } from '../src/board/model.ts'
import type { Item } from '../src/board/model.ts'
const base = { x: 10, y: 15, w: 160, h: 160 }
const note = makeItem('note', 'p1', 1, base, { text: 'Идея', fill: '#fff89a' })
test('different edits on the same sticky survive both application orders and undo', () => {
  const doc = apply(emptyDoc(), [[note.id, note]], true)
  const move = diff(doc, [{ ...note, x: 200 }]),
    rename = diff(doc, [{ ...note, text: 'Новая идея' }])
  const a = apply(apply(doc, move.forward, true), rename.forward, true),
    b = apply(apply(doc, rename.forward, true), move.forward, true)
  assert.deepEqual(a, b)
  assert.deepEqual(a[note.id], { ...note, x: 200, text: 'Новая идея' })
  const result = apply(a, inverse(a, move).forward, true)
  assert.deepEqual(result[note.id], { ...note, text: 'Новая идея' })
  const remoteMove = apply(a, [[note.id, { x: 300 }]], true)
  assert.equal(inverse(remoteMove, move).forward.length, 0)
})
test('invalid board state never replaces a good snapshot', () => {
  const d = emptyDoc()
  assert.throws(() => apply(d, [['p1', null]], true))
  assert.throws(() => apply(d, [[note.id, { ...note, page: uid() }]], true))
  assert.throws(() => apply(d, [['meta', { name: 12 }]], true))
  assert.ok(d.p1)
  assert.equal(validEntry({ ...note, kind: 'embed', src: 'data:,1' }), false)
  assert.equal(validEntry({ ...note, kind: 'image', src: 'https://example.com/image.jpg' }), false)
  assert.equal(validEntry({ ...note, points: [1, 2] }), false)
  assert.equal(validEntry({ ...note, link: 'https://example.com/' }), true)
})
type Packet = { type: string; [k: string]: any }
async function connect(port: number, key: string, name: string) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/live')
  const inbox: Packet[] = []
  let receive: (() => void) | undefined
  ws.addEventListener('message', (e) => {
    inbox.push(JSON.parse(e.data))
    receive?.()
  })
  async function next(type: string) {
    const find = () => inbox.findIndex((v) => v.type === type)
    if (find() < 0)
      await new Promise<void>((ok, fail) => {
        const timer = setTimeout(
          () => fail(new Error('No ' + type + ' received for ' + name + '; got ' + inbox.map((i) => i.type))),
          3000,
        )
        receive = () => {
          if (find() >= 0) {
            clearTimeout(timer)
            receive = undefined
            ok()
          }
        }
      })
    return inbox.splice(find(), 1)[0]
  }
  const send = (obj: unknown) => ws.send(JSON.stringify(obj))
  await once(ws, 'open')
  send({ type: 'join', key, name, color: '#427def' })
  return { ws, send, next, first: await next('snapshot') }
}
test('real server sync, guest roles, deduplication, separate links, persistence and chat', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sht-board-test-'))
  const free = createServer().listen(0, '127.0.0.1')
  await once(free, 'listening')
  const port = (free.address() as { port: number }).port
  free.close()
  await once(free, 'close')
  const start = async () => {
    const proc = spawn(process.execPath, ['server/index.ts'], {
      env: { ...process.env, PORT: String(port), BOARD_DATA: dir },
      windowsHide: true,
    })
    proc.stderr.on('data', (s) => {
      if (!s.toString().includes('ExperimentalWarning')) process.stderr.write(s)
    })
    await once(proc.stdout, 'data', { signal: AbortSignal.timeout(7000) })
    return proc
  }
  let server = await start()
  const stop = async () => {
    if (server.exitCode !== null || server.signalCode) return
    const exit = once(server, 'exit')
    server.kill()
    await exit
  }
  try {
    const key = uid()
    const [a, b] = await Promise.all([connect(port, key, 'Саша'), connect(port, key, 'Миша')])
    assert.equal(a.first.viewer, b.first.viewer)
    const v = await connect(port, a.first.viewer, 'Зритель')
    assert.ok(!JSON.stringify(v.first).includes(key))
    assert.equal(v.first.peers.length, 2)
    const op = { type: 'change', id: uid(), changes: [[note.id, note]] }
    const line: Item = makeItem('line', 'p1', 2, base, { points: [0, 0, 160, 160] })
    a.send(op)
    b.send({ type: 'change', id: uid(), changes: [[line.id, line]] })
    const ids = [(await v.next('change')).changes[0][0], (await v.next('change')).changes[0][0]]
    assert.deepEqual(ids.sort(), [note.id, line.id].sort())
    a.send(op)
    assert.equal((await a.next('ack')).id, op.id)
    v.send({ type: 'change', id: uid(), changes: [['meta', { name: 'Недоступно' }]] })
    assert.match((await v.next('error')).message, /просмотр/)
    b.send({ type: 'chat', text: 'Привет' })
    assert.equal((await a.next('chat')).entry.text, 'Привет')
    a.send({ type: 'cursor', page: 'p1', x: 52, y: 18 })
    assert.equal((await v.next('peer')).peer.x, 52)
    const isolated = await connect(port, uid(), 'Другая доска')
    assert.equal(isolated.first.doc[note.id], undefined)
    assert.equal(isolated.first.messages.length, 0)
    for (const c of [v, a, b, isolated]) c.ws.close()
    await stop()
    server = await start()
    const after = await connect(port, a.first.viewer, 'Зритель')
    assert.equal(after.first.doc[note.id].text, 'Идея')
    assert.equal(after.first.doc.meta.name, 'Ваша первая доска')
    assert.equal(after.first.doc[line.id].kind, 'line')
    assert.equal(after.first.messages[0].name, 'Миша')
    after.ws.close()
  } finally {
    await stop()
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})
