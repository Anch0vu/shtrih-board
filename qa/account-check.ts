// Check the public configuration and authenticated round trip without creating a user or opening a drawing.
import { strict as assert } from 'node:assert'
import { WebSocket as Socket } from 'ws'
import { Link } from '../src/accounts/transport.ts'

const base = new URL(process.argv[2] || 'http://127.0.0.1:16483/')
assert.ok(['https:', 'http:'].includes(base.protocol) && base.pathname.endsWith('/'))
assert.ok(!base.hash && !base.search && !base.username && !base.password, 'Use a catalog URL')
class BrowserSocket extends Socket {
  constructor(url: URL) {
    super(url, { origin: base.origin, handshakeTimeout: 8000 })
  }
}
Object.defineProperty(globalThis, 'WebSocket', { value: BrowserSocket })
const link = new Link(base)
try {
  assert.deepEqual(await link.request({ action: 'ping' }), { ok: true })
  console.log('PASS — account service responded at ' + base.href)
} finally {
  link.close()
}
