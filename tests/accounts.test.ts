import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { Link, makeDevice } from '../src/accounts/transport.ts'
import type { Device } from '../src/accounts/transport.ts'
import { uid } from '../src/board/model.ts'
import { signable, encodeBytes } from '../src/accounts/protocol.ts'
import type { Request, Command } from '../src/accounts/protocol.ts'
import { Accounts } from '../server/accounts/store.ts'

const password = () => uid().slice(0, 20)
const login = () => 'Тест_' + uid().slice(0, 10)
test('account credentials, scoped catalogs, migration, correct session expiry and restoration', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sht-store-'))
  let db = new Accounts(dir)
  const key = uid(),
    second = 'v-' + uid()
  const a = await makeDevice(),
    b = await makeDevice(),
    c = await makeDevice()
  assert.equal(a.signer.extractable, false)
  let seq = 0
  async function call(body: Command, device?: Device) {
    const req: Request = { body, seq: ++seq, sender: uid(), id: uid(), from: uid(), session: device?.session }
    if (device)
      req.signature = encodeBytes(
        new Uint8Array(
          await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, device.signer, signable(req)),
        ),
      )
    return db.handle(req)
  }
  const name = login(),
    pwd = password()
  try {
    const first = await call({
      action: 'register',
      data: { login: name, password: pwd, device: a.publicPart },
    })
    assert.ok(first.session && first.account)
    assert.notEqual(first.account.name, first.account.login)
    const A = { session: first.session, signer: a.signer }
    assert.equal(
      (
        await call({
          action: 'register',
          data: { login: name.toUpperCase(), password: pwd, device: a.publicPart },
        })
      ).code,
      'invalid',
    )
    assert.equal(
      (await call({ action: 'register', data: { login: login(), password: 'short', device: a.publicPart } }))
        .code,
      'invalid',
    )
    assert.ok(
      (
        await call(
          { action: 'save', key, patch: { name: 'Общая доска', pinned: true, labels: ['Урок'], visits: 2 } },
          A,
        )
      ).ok,
    )
    assert.ok((await call({ action: 'save', key: second, patch: { name: 'По ссылке', hidden: true } }, A)).ok)
    assert.ok(
      (await call({ action: 'save', key, patch: { name: 'Прежний текст', pinned: false }, import: true }, A))
        .ok,
    )
    assert.equal((await call({ action: 'list' })).code, 'signedOut')
    assert.equal((await call({ action: 'list' }, { session: A.session, signer: b.signer })).code, 'signedOut')
    assert.ok((await call({ action: 'profile', data: { name: 'Преподаватель', color: '#427def' } }, A)).ok)
    const sessionB = await call({
      action: 'login',
      data: { login: name.toLowerCase(), password: pwd, device: b.publicPart },
    })
    assert.ok(sessionB.session)
    const B = { session: sessionB.session, signer: b.signer }
    const fromB = await call({ action: 'list' }, B)
    assert.equal(fromB.sessions, 2)
    assert.equal(fromB.account?.name, 'Преподаватель')
    assert.equal(fromB.records?.length, 2)
    assert.equal(fromB.records?.find((r) => r.key === key)?.name, 'Общая доска')
    assert.ok(fromB.records?.find((r) => r.key === key)?.pinned)
    assert.ok(fromB.records?.find((r) => r.key === second)?.hidden)
    assert.ok((await call({ action: 'list', ifRevision: fromB.revision }, B)).unchanged)
    assert.equal((await call({ action: 'picture', key, data: 'invalid' }, A)).code, 'invalid')
    const picture = 'data:image/jpeg;base64,/9j/AAAA'
    const now = Date.now()
    assert.equal((await call({ action: 'picture', key, data: picture, updated: now }, A)).coverVersion, 1)
    const withCover = await call({ action: 'list', ifRevision: fromB.revision }, B)
    assert.equal(withCover.records?.find((r) => r.key === key)?.coverVersion, 1)
    assert.equal((await call({ action: 'picture', key, data: picture, updated: now + 2 }, A)).coverVersion, 1)
    assert.ok((await call({ action: 'list', ifRevision: withCover.revision }, B)).unchanged)
    await call({ action: 'picture', key, data: '', updated: now + 1 }, A)
    assert.equal((await call({ action: 'picture', key }, B)).picture, picture)
    assert.equal((await call({ action: 'picture', key, data: '', updated: now + 3 }, B)).coverVersion, 2)
    assert.equal((await call({ action: 'picture', key }, A)).picture, '')
    const third = await call({
      action: 'register',
      data: { login: login(), password: password(), device: c.publicPart },
    })
    assert.ok(third.session)
    const C = { session: third.session, signer: c.signer }
    assert.deepEqual((await call({ action: 'list' }, C)).records, [])
    assert.ok((await call({ action: 'picture', key }, C)).error)
    for (let n = 0; n < 28; n++)
      assert.ok(
        (
          await call(
            { action: 'save', key: uid(), patch: { name: 'Урок ' + n, description: 'Я'.repeat(360) } },
            A,
          )
        ).ok,
      )
    let count = 0,
      cursor = 0
    do {
      const data = await call({ action: 'list', cursor }, B)
      assert.ok(Buffer.byteLength(JSON.stringify(data)) < 8000)
      count += data.records!.length
      cursor = data.next || 0
    } while (cursor)
    assert.equal(count, 30)
    assert.equal((await call({ action: 'save', key: uid(), patch: { hidden: true } }, C)).code, 'invalid')
    assert.ok((await call({ action: 'logoutOthers' }, A)).ok)
    assert.equal((await call({ action: 'list' }, B)).code, 'signedOut')
    assert.equal((await call({ action: 'list' }, A)).sessions, 1)
    db.close()
    db = new Accounts(dir)
    assert.equal((await call({ action: 'list' }, A)).account?.name, 'Преподаватель')
    assert.equal(
      (await call({ action: 'login', data: { login: name, password: password(), device: b.publicPart } }))
        .code,
      'denied',
    )
    const next = password()
    assert.ok((await call({ action: 'password', password: pwd, next }, A)).ok)
    assert.equal(
      (await call({ action: 'login', data: { login: name, password: pwd, device: b.publicPart } })).code,
      'denied',
    )
    assert.ok(
      (await call({ action: 'login', data: { login: name, password: next, device: b.publicPart } })).session,
    )
    assert.ok((await call({ action: 'logout' }, A)).ok)
    assert.equal((await call({ action: 'list' }, A)).code, 'signedOut')
    db.db.prepare('UPDATE login_session SET expires=0 WHERE id=?').run(C.session)
    assert.equal((await call({ action: 'list' }, C)).code, 'signedOut')
    db.prune()
    assert.equal(db.db.prepare('SELECT id FROM login_session WHERE id=?').get(C.session), undefined)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})

test(
  'two independent clients share account boards over the unchanged realtime endpoint',
  { timeout: 30000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sht-accounts-'))
    const free = createServer().listen(0, '127.0.0.1')
    await once(free, 'listening')
    const port = (free.address() as { port: number }).port
    free.close()
    await once(free, 'close')
    const web = join(dir, 'web')
    mkdirSync(join(web, 'assets'), { recursive: true })
    const env = {
      ...process.env,
      PORT: String(port),
      BOARD_DATA: dir,
      BOARD_WEB: web,
      BOARD_HOST: '',
      ACCOUNT_DATA: join(dir, 'private'),
      ACCOUNT_CONFIG: join(web, 'assets', 'accounts-v1.txt'),
    }
    const run = (entry: string) =>
      spawn(process.execPath, [entry], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] })
    const board = run('server/index.ts')
    const socketBase = new URL('http://127.0.0.1:' + port + '/')
    const a = new Link(socketBase),
      b = new Link(socketBase)
    const sidecar = run('server/accounts/index.ts')
    const pwd = password(),
      name = login(),
      id = uid()
    try {
      await once(sidecar.stdout, 'data', { signal: AbortSignal.timeout(8500) })
      assert.deepEqual(await a.request({ action: 'ping' }), { ok: true })
      const one = await makeDevice(),
        two = await makeDevice()
      const first = await a.request({
        action: 'register',
        data: { login: name, password: pwd, device: one.publicPart },
      })
      const A = { session: first.session!, signer: one.signer }
      await a.request({ action: 'save', key: id, patch: { name: 'Геометрия', labels: ['Класс'] } }, A)
      const p = 'data:image/jpeg;base64,/9j/' + 'A'.repeat(6800)
      await a.request({ action: 'picture', key: id, data: p, updated: Date.now() }, A)
      const second = await b.request({
        action: 'login',
        data: { login: name, password: pwd, device: two.publicPart },
      })
      const B = { session: second.session!, signer: two.signer }
      assert.equal((await b.request({ action: 'list' }, B)).records?.[0].name, 'Геометрия')
      assert.equal((await b.request({ action: 'picture', key: id }, B)).picture, p)
      a.close()
      await b.request({ action: 'save', key: id, patch: { pinned: true, hidden: true } }, B)
      assert.equal((await a.request({ action: 'list' }, A)).records?.[0].pinned, true)
      assert.ok((await a.request({ action: 'logoutOthers' }, A)).ok)
      await assert.rejects(b.request({ action: 'list' }, B), /Войдите/)
      const db = new DatabaseSync(join(dir, 'boards.sqlite'), { readOnly: true })
      try {
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chat').get()?.n, 0)
        assert.equal(
          db.prepare("SELECT COUNT(*) AS n FROM objects WHERE id NOT IN ('meta','p1')").get()?.n,
          0,
        )
        for (const row of db.prepare('SELECT value FROM objects').all())
          assert.doesNotMatch(String(row.value), new RegExp(pwd + '|' + id + '|' + name + '|Геометрия'))
      } finally {
        db.close()
      }
      assert.doesNotMatch(readFileSync(env.ACCOUNT_CONFIG, 'utf8'), /secret|password|device\.key/)
      assert.equal(board.exitCode, null)
    } finally {
      a.close()
      b.close()
      for (const proc of [sidecar, board]) {
        if (proc.exitCode === null && proc.signalCode === null) {
          const done = once(proc, 'exit')
          proc.kill()
          await done
        }
      }
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  },
)
