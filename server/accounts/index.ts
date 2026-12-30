// Runs as a separate user with its own database. No board files, chat messages,
// cookies or credentials from the host application are read here.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { WebSocket } from 'ws'
import nacl from 'tweetnacl'
import { uid, validKey } from '../../src/board/model.ts'
import {
  decodeBytes,
  encodeBytes,
  seal,
  unseal,
  packet,
  presence,
  joinChannel,
} from '../../src/accounts/protocol.ts'
import type { Request, Result, AccountConfig } from '../../src/accounts/protocol.ts'
import { Accounts } from './store.ts'

const dir = resolve(process.env.ACCOUNT_DATA || 'data/accounts')
const origin = process.env.BOARD_HOST
  ? 'https://' + process.env.BOARD_HOST
  : 'http://127.0.0.1:' + (process.env.PORT || 16483)
const endpoint = 'ws://127.0.0.1:' + (process.env.PORT || 16483) + '/live'
mkdirSync(dir, { recursive: true, mode: 0o700 })
const keyfile = join(dir, 'device.key')
if (!existsSync(keyfile)) {
  writeFileSync(
    keyfile,
    JSON.stringify({
      channels: Array.from({ length: 4 }, uid),
      secret: encodeBytes(nacl.box.keyPair().secretKey),
    }),
    { flag: 'wx', mode: 0o600 },
  )
}
const settings = JSON.parse(readFileSync(keyfile, 'utf8'))
const identity = nacl.box.keyPair.fromSecretKey(decodeBytes(settings.secret))
const config: AccountConfig = {
  version: 1,
  channels: settings.channels,
  publicKey: encodeBytes(identity.publicKey),
}
if (!Array.isArray(config.channels) || !config.channels.every((v: string) => validKey(v) && v.length === 32))
  throw Error('Invalid public configuration')
const published = resolve(process.env.ACCOUNT_CONFIG || 'dist/client/assets/accounts-v1.txt')
mkdirSync(dirname(published), { recursive: true })
const temp = published + '.' + process.pid + '.tmp'
writeFileSync(temp, JSON.stringify(config) + '\n', { mode: 0o644 })
renameSync(temp, published)
const store = new Accounts(dir)
const active = new Set<WebSocket>()
let stopping = false,
  connected = 0
const minute = setInterval(() => store.prune(), 60000)
function listen(channel: string) {
  if (stopping) return
  const ws = new WebSocket(endpoint, {
    origin,
    perMessageDeflate: false,
    handshakeTimeout: 8000,
    maxPayload: 36 * 1024 * 1024,
  })
  active.add(ws)
  let joined = false,
    alive = true,
    waiting = 0
  const last = new Map<string, number>(),
    seen = new Map<string, number[]>()
  const queue: string[] = []
  const liveness = setInterval(() => {
    if (!alive) ws.terminate()
    alive = false
  }, 55000)
  ws.on('ping', () => {
    alive = true
  })
  ws.on('open', () => ws.send(joinChannel(channel)))
  ws.on('error', () => ws.terminate())
  // A single lane serializes replies at the same cadence as normal cursor frames.
  let timer: ReturnType<typeof setTimeout> | undefined
  function sendNext() {
    timer = undefined
    if (!queue.length || ws.readyState !== WebSocket.OPEN) return
    ws.send(queue.shift()!)
    timer = setTimeout(sendNext, 36)
  }
  ws.on('message', async (data) => {
    try {
      const message = JSON.parse(data.toString())
      if (message.type === 'snapshot') {
        if (!joined) connected++
        joined = true
        if (connected === config.channels.length) console.log('Account service ready')
        return
      }
      if (message.type === 'leave') {
        last.delete(message.id)
        seen.delete(message.id)
        return
      }
      if (!joined || waiting >= 36 || queue.length >= 64) return
      const msg = packet(message)
      if (!msg || !msg.target.startsWith('req:') || msg.target.length !== 48) return
      const sender = msg.target.slice(4)
      const pk = decodeBytes(sender)
      if (pk.length !== 32 || encodeBytes(pk) !== sender) return
      const request = unseal(msg.data, pk, identity.secretKey) as Request | undefined
      if (
        !request ||
        request.from !== msg.peer ||
        request.sender !== sender ||
        !validKey(request.id) ||
        !Number.isSafeInteger(request.seq) ||
        request.seq <= (last.get(msg.peer) || 0)
      )
        return
      last.set(msg.peer, request.seq)
      const ts = Date.now(),
        recent = (seen.get(msg.peer) || []).filter((n) => n > ts - 10000)
      recent.push(ts)
      seen.set(msg.peer, recent)
      if (recent.length > 220) return
      let result: Result
      waiting++
      try {
        result = await store.handle(request)
      } catch {
        result = { error: 'Не удалось сохранить данные аккаунта. Попробуйте ещё раз.', code: 'unavailable' }
      } finally {
        waiting--
      }
      if (!last.has(msg.peer) || ws.readyState !== WebSocket.OPEN) return
      const response = seal({ id: request.id, to: msg.peer, result }, pk, identity.secretKey)
      queue.push(presence('res:' + msg.peer, response))
      if (!timer) sendNext()
    } catch {
      /* Ignore invalid envelopes without ever logging their content. */
    }
  })
  ws.on('close', () => {
    if (joined) connected--
    if (timer) clearTimeout(timer)
    clearInterval(liveness)
    active.delete(ws)
    if (!stopping) setTimeout(() => listen(channel), 1200 + Math.random() * 800)
  })
}
for (const channel of config.channels) listen(channel)
function close() {
  if (stopping) return
  stopping = true
  clearInterval(minute)
  for (const ws of active) ws.close()
  store.close()
  setTimeout(() => process.exit(0), 100).unref()
}
process.on('SIGINT', close)
process.on('SIGTERM', close)
