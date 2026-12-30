import nacl from 'tweetnacl'
import { uid, validKey } from '../board/model.ts'
import {
  seal,
  unseal,
  packet,
  joinChannel,
  presence,
  signable,
  encodeBytes,
  decodeBytes,
} from './protocol.ts'
import type { Request, Result, Answer, AccountConfig, Command } from './protocol.ts'

export type Device = { session: string; signer: CryptoKey }
export class AccountError extends Error {
  code: string
  constructor(message: string, code = 'offline') {
    super(message)
    this.code = code
  }
}
const unavailable = () =>
  new AccountError('Нет связи с аккаунтом. Проверьте подключение и повторите попытку.')
export async function makeDevice() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ])
  const pub = await crypto.subtle.exportKey('spki', pair.publicKey)
  return { signer: pair.privateKey, publicPart: encodeBytes(new Uint8Array(pub)) }
}
export class Link {
  private url: URL
  private config?: AccountConfig
  private ws?: WebSocket
  private sender = nacl.box.keyPair()
  private address = encodeBytes(this.sender.publicKey)
  private peer = ''
  private sequence = 0
  private generation = 0
  private lastSent = 0
  private pending?: { id: string; ok: (v: Result) => void; fail: (err: Error) => void }
  private idle?: ReturnType<typeof setTimeout>
  private chain = Promise.resolve()
  constructor(url: URL) {
    this.url = url
  }
  close() {
    this.generation++
    clearTimeout(this.idle)
    this.pending?.fail(unavailable())
    this.pending = undefined
    this.ws?.close()
    this.ws = undefined
    this.peer = ''
  }
  async request(body: Command, device?: Device) {
    const generation = this.generation
    const next = this.chain.then(() => {
      if (generation !== this.generation) throw unavailable()
      return this.call(body, device)
    })
    this.chain = next.then(
      () => {},
      () => {},
    )
    return next
  }
  private async connect() {
    if (this.ws?.readyState === WebSocket.OPEN && this.peer) return
    if (!this.config) {
      try {
        const res = await fetch(new URL('assets/accounts-v1.txt', this.url), {
          credentials: 'omit',
          cache: 'no-store',
          signal: AbortSignal.timeout(6000),
        })
        if (!res.ok) throw unavailable()
        const cfg: AccountConfig = await res.json()
        if (
          cfg.version !== 1 ||
          decodeBytes(cfg.publicKey).length !== 32 ||
          !Array.isArray(cfg.channels) ||
          !cfg.channels.length ||
          !cfg.channels.every(validKey)
        )
          throw unavailable()
        this.config = cfg
      } catch {
        throw unavailable()
      }
    }
    const server = decodeBytes(this.config.publicKey)
    const endpoint = new URL('live', this.url)
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:'
    const channels = this.config.channels
    const channel = channels[Math.floor(Math.random() * channels.length)]
    await new Promise<void>((ok, fail) => {
      const ws = (this.ws = new WebSocket(endpoint))
      const timer = setTimeout(() => {
        fail(unavailable())
        ws.close()
      }, 6500)
      ws.onopen = () => ws.send(joinChannel(channel))
      ws.onmessage = ({ data }) => {
        if (this.ws !== ws) return
        try {
          const m = JSON.parse(data)
          if (m.type === 'snapshot' && typeof m.me === 'string' && validKey(m.me)) {
            this.peer = m.me
            clearTimeout(timer)
            ok()
            return
          }
          const frame = packet(m)
          if (!frame || frame.target !== 'res:' + this.peer || !this.pending) return
          const ans = unseal(frame.data, server, this.sender.secretKey) as Answer | undefined
          if (ans?.to === this.peer && ans?.id === this.pending.id && ans.result) this.pending.ok(ans.result)
        } catch {
          /* A lane can have other clients. Only our service can answer a request. */
        }
      }
      ws.onerror = () => ws.close()
      ws.onclose = () => {
        clearTimeout(timer)
        fail(unavailable())
        if (this.ws !== ws) return
        this.ws = undefined
        this.peer = ''
        this.pending?.fail(unavailable())
      }
    })
  }
  private async call(body: Command, device?: Device): Promise<Result> {
    clearTimeout(this.idle)
    try {
      await this.connect()
      const ws = this.ws!
      const delay = this.lastSent + 48 - performance.now()
      if (delay > 0) await new Promise<void>((ok) => setTimeout(ok, delay))
      const req: Request = { sender: this.address, from: this.peer, seq: ++this.sequence, id: uid(), body }
      if (device) {
        req.session = device.session
        const signature = await crypto.subtle.sign(
          { name: 'ECDSA', hash: 'SHA-256' },
          device.signer,
          signable(req),
        )
        req.signature = encodeBytes(new Uint8Array(signature))
      }
      if (!this.peer || ws.readyState !== WebSocket.OPEN) throw unavailable()
      const cipher = seal(req, decodeBytes(this.config!.publicKey), this.sender.secretKey)
      const response = await new Promise<Result>((ok, fail) => {
        const timeout = setTimeout(() => {
          fail(unavailable())
          this.close()
        }, 10000)
        this.pending = {
          id: req.id,
          ok: (r) => {
            clearTimeout(timeout)
            ok(r)
          },
          fail: (err) => {
            clearTimeout(timeout)
            fail(err)
          },
        }
        this.lastSent = performance.now()
        ws.send(presence('req:' + this.address, cipher))
      })
      if (response.error) throw new AccountError(response.error, response.code || 'invalid')
      return response
    } catch (error) {
      if (!(error instanceof AccountError) || error.code === 'offline') {
        this.close()
        this.config = undefined
        throw unavailable()
      }
      throw error
    } finally {
      this.pending = undefined
      if (this.ws) this.idle = setTimeout(() => this.close(), 65000)
    }
  }
}
