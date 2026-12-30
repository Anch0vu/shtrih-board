// An isolated room proves end-to-end forwarding and retains its connections during a release.
import WebSocket from 'ws'
import { once } from 'node:events'
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
const base = new URL(process.argv[2] || 'http://127.0.0.1:16484/')
const socket = new URL('live', base)
socket.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
const id = () => randomUUID().replaceAll('-', '')
const board = id()
async function join(name, key = board) {
  const ws = new WebSocket(socket, { origin: base.origin })
  const buffered = []
  const send = (o) => ws.send(JSON.stringify(o))
  ws.on('message', (raw) => buffered.push(JSON.parse(raw.toString())))
  const wait = async (type) => {
    const timeout = AbortSignal.timeout(5500)
    while (!buffered.some((p) => p.type === type)) await once(ws, 'message', { signal: timeout })
    return buffered.splice(
      buffered.findIndex((p) => p.type === type),
      1,
    )[0]
  }
  await once(ws, 'open', { signal: AbortSignal.timeout(7000) })
  send({ type: 'join', key, name, color: '#427def' })
  const doc = await wait('snapshot')
  return { ws, send, wait, doc }
}
const a = await join('Тест-А')
const b = await join('Тест-Б')
const ready = () => assert.ok([a, b].every((c) => c.ws.readyState === 1))
const timestamp = performance.now()
const heartbeat = () => {
  a.ws.ping()
  b.ws.ping()
}
const shape = {
  id: id(),
  kind: 'pen',
  page: 'p1',
  x: 10,
  y: 15,
  w: 25,
  h: 40,
  points: [0, 0, 0.4, 25, 40, 0.52],
  stroke: 4,
  color: '#cc103b',
  z: 1,
}
a.send({ type: 'cursor', page: 'p1', x: 35, y: 55, preview: shape })
const evt = await b.wait('peer')
assert.equal(evt.peer.name, 'Тест-А')
assert.deepEqual(evt.peer.preview, shape)
console.log(
  'Live preview and participant name received on a separate socket in ' +
    Math.round(performance.now() - timestamp) +
    ' ms',
)
if (process.argv.includes('--hold')) {
  const rl = createInterface({ input: process.stdin })
  console.log('READY for static release')
  const timer = setInterval(heartbeat, 3000)
  await once(rl, 'line', { signal: AbortSignal.timeout(6 * 60 * 1000) })
  clearInterval(timer)
  rl.close()
}
ready()
a.send({ type: 'change', id: id(), changes: [[shape.id, shape]] })
const ack = await b.wait('change')
assert.deepEqual(ack.changes[0][1].points, shape.points)
const after = await join('Тест-Просмотр', a.doc.viewer)
assert.deepEqual(after.doc.doc[shape.id].points, shape.points)
b.send({ type: 'change', id: id(), changes: [[shape.id, null]] })
await after.wait('change')
ready()
console.log('PASS — original sockets still connected, commit, view snapshot and cleanup confirmed.')
for (const connection of [a, b, after]) connection.ws.close()
