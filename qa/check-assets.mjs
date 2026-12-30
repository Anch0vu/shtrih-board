// Compare the client actually served at a base URL to the local release manifest.
// This only reads public assets and the health endpoint. It never joins a board.
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'

const base = new URL(process.argv[2] || 'http://127.0.0.1:16483/')
assert.ok(
  ['https:', 'http:'].includes(base.protocol) && base.pathname.endsWith('/'),
  'Expected a base URL ending in /',
)
assert.ok(
  !base.hash && !base.search && !base.username && !base.password,
  'Use the catalog URL without a room or query',
)
const manifest = await readFile(new URL('../dist/manifest.sha256', import.meta.url), 'utf8')
const rows = manifest
  .trim()
  .split(/\r?\n/)
  .map((row) => {
    const match = row.match(/^([a-f0-9]{64})  client\/(index\.html|licenses\.txt|assets\/[\w.-]+)$/)
    assert.ok(match, 'Unrecognized release entry')
    return { path: match[2], expected: match[1] }
  })
const response = async (path) => {
  const result = await fetch(new URL(path, base), { redirect: 'error', signal: AbortSignal.timeout(20000) })
  assert.equal(result.status, 200, path + ' returned ' + result.status)
  return result
}
const health = await (await response('health')).json()
assert.equal(health.ok, true)
let cursor = 0
let total = 0
const checkNext = async () => {
  while (cursor < rows.length) {
    const { path, expected } = rows[cursor++]
    const resp = await response(path === 'index.html' ? './' : path)
    const bytes = Buffer.from(await resp.arrayBuffer())
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, 'Checksum mismatch for ' + path)
    total += bytes.length
  }
}
await Promise.all([checkNext(), checkNext(), checkNext()])
console.log(
  'PASS — health and SHA-256 verified for ' + rows.length + ' files (' + total + ' bytes) at ' + base.href,
)
