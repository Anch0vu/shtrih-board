import { DatabaseSync } from 'node:sqlite'
import { randomBytes, scrypt, timingSafeEqual, createPublicKey, verify } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { validKey, uid, peerColors } from '../../src/board/model.ts'
import { bytesOf, signable } from '../../src/accounts/protocol.ts'
import type { Request, Result, Credentials, Identity, Profile, Command } from '../../src/accounts/protocol.ts'
import type { Recent } from '../../src/board/sync.ts'

const day = 86400000
function failure(error: string, code = 'invalid'): Result {
  return { error, code }
}
const ended = () => failure('Войдите в аккаунт ещё раз.', 'signedOut')
const busy = () => failure('Слишком много попыток. Попробуйте чуть позже.', 'busy')
const badCredentials = () => failure('Неверный логин или пароль.', 'denied')

const text = (s: unknown, n: number) => (typeof s === 'string' ? s.trim().slice(0, n) : '')
const stamp = (n: unknown) =>
  typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? Math.min(Date.now() + 300000, n) : undefined
const color = (s: unknown) => (typeof s === 'string' && peerColors.includes(s) ? s : undefined)
const passwordOK = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 256 && [...s].length >= 12 && [...s].length <= 128 && !!s.trim()
const passMessage = 'Нужен пароль от 12 до 128 символов.'
const isSpki = (s: unknown) => {
  if (typeof s !== 'string' || s.length > 200) return false
  try {
    const k = createPublicKey({ key: Buffer.from(s, 'base64'), format: 'der', type: 'spki' })
    return k.asymmetricKeyType === 'ec' && k.asymmetricKeyDetails?.namedCurve === 'prime256v1'
  } catch {
    return false
  }
}
function checkDevice(req: Request, spki: string) {
  try {
    if (typeof req.signature !== 'string' || req.signature.length > 140) return false
    const key = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' })
    return verify(
      'sha256',
      signable(req),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(req.signature, 'base64'),
    )
  } catch {
    return false
  }
}
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      Buffer.from(salt, 'hex'),
      64,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  )
}
type Member = Identity & { revision: number; normal: string; salt: string; hash: string }
type Session = { id: string; user: string; device: string; seen: number; expires: number }
const profile = (m: Member): Identity => ({ id: m.id, login: m.login, name: m.name, color: m.color })
const token = () => randomBytes(24).toString('base64url')
function cleanRecent(key: string, input: Partial<Recent>, prev?: Recent): Recent | undefined {
  const time = Date.now()
  if (!prev && !text(input.name, 120)) return
  const created = prev?.created || stamp(input.created) || stamp(input.time) || time
  const r = { ...prev, key, created, name: prev?.name || 'Доска', time: prev?.time || created }
  const incoming = stamp(input.updated)
  if (!prev?.updated || (incoming && incoming >= prev.updated) || (input.name && !incoming)) {
    if (incoming) r.updated = incoming
    const title = text(input.name, 120)
    if (title) r.name = title
    if (Number.isInteger(input.pages) && input.pages! > 0 && input.pages! <= 10000) r.pages = input.pages
    if (text(input.author, 40)) r.author = text(input.author, 40)
    if (color(input.color)) r.color = color(input.color)
  }
  if (stamp(input.time)) r.time = Math.max(r.time, stamp(input.time)!)
  if (Number.isSafeInteger(input.visits))
    r.visits = Math.min(1_000_000_000, Math.max(prev?.visits || 0, input.visits!, 1))
  if (typeof input.pinned === 'boolean') r.pinned = input.pinned
  if (typeof input.hidden === 'boolean') r.hidden = input.hidden
  if (typeof input.description === 'string') r.description = text(input.description, 360)
  if (Array.isArray(input.labels))
    r.labels = [...new Set(input.labels.map((t) => text(t, 32)).filter(Boolean))].slice(0, 12)
  return r
}

export class Accounts {
  db: DatabaseSync
  private failures = new Map<string, number[]>()
  private newUsers: number[] = []
  private cost = 0
  private dummySalt = randomBytes(16).toString('hex')
  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(dir, 'accounts.sqlite'))
    this.db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS member (
      id TEXT PRIMARY KEY, login TEXT NOT NULL, normal TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      color TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_session (
      id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES member(id) ON DELETE CASCADE,
      device TEXT NOT NULL, seen INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_user ON login_session(user);
    CREATE TABLE IF NOT EXISTS catalog (
      serial INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT NOT NULL REFERENCES member(id) ON DELETE CASCADE,
      board TEXT NOT NULL, record TEXT NOT NULL, picture TEXT, picture_time INTEGER NOT NULL DEFAULT 0,
      UNIQUE(user,board)
    );
    CREATE INDEX IF NOT EXISTS catalog_user ON catalog(user,serial);
    `)
    this.prune()
  }
  close() {
    this.db.close()
  }
  prune() {
    const now = Date.now()
    this.db.prepare('DELETE FROM login_session WHERE expires<=? OR seen<=?').run(now, now - 14 * day)
    for (const [key, tries] of this.failures)
      if (!tries.length || tries.at(-1)! < now - 900000) this.failures.delete(key)
  }
  private readUser(id: string): Member | undefined {
    return this.db.prepare('SELECT * FROM member WHERE id=?').get(id) as Member | undefined
  }
  private bump(id: string) {
    this.db.prepare('UPDATE member SET revision=revision+1 WHERE id=?').run(id)
  }
  private createSession(m: Member, device: string): Result {
    const id = token(),
      now = Date.now()
    this.db
      .prepare('INSERT INTO login_session (id,user,device,seen,expires) VALUES (?,?,?,?,?)')
      .run(id, m.id, device, now, now + 30 * day)
    this.db
      .prepare(
        'DELETE FROM login_session WHERE id IN (SELECT id FROM login_session WHERE user=? ORDER BY seen DESC,rowid DESC LIMIT -1 OFFSET 24)',
      )
      .run(m.id)
    return { account: profile(m), session: id }
  }
  private async auth(reg: boolean, data: Credentials): Promise<Result> {
    if (typeof data?.login !== 'string' || typeof data?.password !== 'string' || !isSpki(data.device))
      return failure('Проверьте данные для входа.')
    const login = data.login.trim().normalize('NFKC')
    const normal = login.toLocaleLowerCase('ru')
    if (!/^[a-zа-яё0-9][a-zа-яё0-9._-]{2,31}$/i.test(login))
      return failure('Логин от 3 до 32 символов. Используйте буквы, цифры, точку, дефис или подчёркивание.')
    if (!passwordOK(data.password)) return reg ? failure(passMessage) : badCredentials()
    if (this.cost >= 2) return busy()
    const attempts = (this.failures.get(normal) || []).filter((n) => n > Date.now() - 900000)
    if (attempts.length >= 8 || this.failures.size > 10000) return busy()
    this.newUsers = this.newUsers.filter((t) => t > Date.now() - 60000)
    if (reg && this.newUsers.length >= 25) return busy()
    attempts.push(Date.now())
    this.failures.set(normal, attempts)
    const m = this.db.prepare('SELECT * FROM member WHERE normal=?').get(normal) as Member | undefined
    const salt = reg ? randomBytes(16).toString('hex') : m?.salt || this.dummySalt
    this.cost++
    let hash: Buffer
    try {
      hash = await derive(data.password, salt)
    } finally {
      this.cost--
    }
    if (reg) {
      if (m) return failure('Этот логин занят. Выберите другой или войдите.')
      const id = uid()
      const result = this.db
        .prepare(
          'INSERT OR IGNORE INTO member (id,login,normal,name,color,salt,hash,created) VALUES (?,?,?,?,?,?,?,?)',
        )
        .run(
          id,
          login,
          normal,
          text(data.name, 40) || 'Участник',
          color(data.color) || peerColors[0],
          salt,
          hash.toString('hex'),
          Date.now(),
        )
      if (!result.changes) return failure('Этот логин занят. Выберите другой или войдите.')
      this.newUsers.push(Date.now())
      this.failures.delete(normal)
      return this.createSession(this.readUser(id)!, data.device)
    }
    if (!m || !timingSafeEqual(hash, Buffer.from(m.hash, 'hex')) || this.readUser(m.id)?.hash !== m.hash)
      return badCredentials()
    this.failures.delete(normal)
    return this.createSession(m, data.device)
  }
  private async changePassword(session: Session, m: Member, password: string, next: string) {
    if (!passwordOK(next)) return failure(passMessage)
    if (!passwordOK(password)) return badCredentials()
    if (next === password) return failure('Новый пароль должен отличаться от текущего.')
    const attempts = (this.failures.get(m.normal) || []).filter((n) => n > Date.now() - 900000)
    if (this.cost >= 2 || attempts.length >= 8) return busy()
    attempts.push(Date.now())
    this.failures.set(m.normal, attempts)
    this.cost++
    try {
      const current = await derive(password, m.salt)
      if (!timingSafeEqual(current, Buffer.from(m.hash, 'hex'))) return badCredentials()
      const salt = randomBytes(16).toString('hex')
      const hash = await derive(next, salt)
      if (!this.db.prepare('SELECT 1 FROM login_session WHERE id=?').get(session.id)) return ended()
      this.db.exec('BEGIN IMMEDIATE')
      try {
        const changed = this.db
          .prepare('UPDATE member SET salt=?,hash=? WHERE id=? AND hash=?')
          .run(salt, hash.toString('hex'), m.id, m.hash)
        if (!changed.changes) {
          this.db.exec('ROLLBACK')
          return ended()
        }
        this.db.prepare('DELETE FROM login_session WHERE user=? AND id<>?').run(m.id, session.id)
        this.db.exec('COMMIT')
      } catch (e) {
        this.db.exec('ROLLBACK')
        throw e
      }
      this.failures.delete(m.normal)
      return { ok: true, sessions: 1 }
    } finally {
      this.cost--
    }
  }
  private list(m: Member, cmd: Extract<Command, { action: 'list' }>): Result {
    const active = this.db.prepare('SELECT COUNT(*) AS n FROM login_session WHERE user=?').get(m.id)
    const res: Result = { revision: m.revision, account: profile(m), sessions: Number(active?.n) }
    if (!cmd.cursor && cmd.ifRevision === m.revision) return { ...res, unchanged: true }
    const cursor = Number.isSafeInteger(cmd.cursor) ? cmd.cursor! : 0
    const records: Recent[] = []
    let last = cursor,
      used = 0
    for (const row of this.db
      .prepare('SELECT serial,record FROM catalog WHERE user=? AND serial>? ORDER BY serial LIMIT 51')
      .iterate(m.id, cursor)) {
      const raw = String(row.record)
      if (records.length && ((used += bytesOf(raw) + 1) > 6500 || records.length >= 50)) {
        res.next = last
        break
      }
      if (!records.length) used = bytesOf(raw)
      records.push(JSON.parse(raw))
      last = Number(row.serial)
    }
    return { ...res, records }
  }
  private save(m: Member, cmd: Extract<Command, { action: 'save' }>): Result {
    const { key, patch } = cmd
    if (!validKey(key) || !patch || typeof patch !== 'object') return failure('Некорректная запись доски.')
    const prev = this.db.prepare('SELECT record FROM catalog WHERE user=? AND board=?').get(m.id, key)
    if (prev && cmd.import) return { ok: true }
    if (
      !prev &&
      Number(this.db.prepare('SELECT COUNT(*) AS n FROM catalog WHERE user=?').get(m.id)?.n) >= 2000
    )
      return failure('В каталоге уже 2000 досок.')
    const entry = cleanRecent(key, patch, prev ? JSON.parse(String(prev.record)) : undefined)
    if (!entry) return failure('Доска отсутствует в каталоге.')
    const record = JSON.stringify(entry)
    if (bytesOf(record) > 5500) return failure('Сократите описание или метки.')
    if (prev?.record === record) return { ok: true }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare(
          'INSERT INTO catalog (user,board,record) VALUES (?,?,?) ON CONFLICT(user,board) DO UPDATE SET record=excluded.record',
        )
        .run(m.id, key, record)
      this.bump(m.id)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    return { ok: true }
  }
  async handle(req: Request): Promise<Result> {
    const cmd = req.body
    if (!cmd || typeof cmd.action !== 'string') return failure('Неизвестная команда.')
    if (cmd.action === 'ping') return { ok: true }
    if (cmd.action === 'register' || cmd.action === 'login')
      return this.auth(cmd.action === 'register', cmd.data)
    if (typeof req.session !== 'string') return ended()
    const s = this.db.prepare('SELECT * FROM login_session WHERE id=?').get(req.session) as
      | Session
      | undefined
    const now = Date.now()
    if (!s || s.expires <= now || s.seen <= now - 14 * day || !checkDevice(req, s.device)) return ended()
    if (s.seen < now - 60000) this.db.prepare('UPDATE login_session SET seen=? WHERE id=?').run(now, s.id)
    const m = this.readUser(s.user)
    if (!m) return ended()
    switch (cmd.action) {
      case 'logout':
        this.db.prepare('DELETE FROM login_session WHERE id=?').run(s.id)
        return { ok: true }
      case 'logoutOthers':
        this.db.prepare('DELETE FROM login_session WHERE user=? AND id<>?').run(s.user, s.id)
        return { ok: true, sessions: 1 }
      case 'password':
        return this.changePassword(s, m, cmd.password, cmd.next)
      case 'profile': {
        const name = text(cmd.data?.name, 40),
          c = color(cmd.data?.color)
        if (!name || !c) return failure('Введите имя и выберите цвет.')
        const next: Profile = { name, color: c }
        this.db
          .prepare('UPDATE member SET name=?,color=?,revision=revision+1 WHERE id=?')
          .run(name, c, s.user)
        return { ok: true, account: { ...profile(m), ...next } }
      }
      case 'list':
        return this.list(m, cmd)
      case 'save':
        return this.save(m, cmd)
      case 'picture': {
        if (!validKey(cmd.key)) return failure('Некорректная ссылка.')
        const row = this.db
          .prepare('SELECT record,picture,picture_time FROM catalog WHERE user=? AND board=?')
          .get(m.id, cmd.key)
        if (!row) return failure('Доска отсутствует в каталоге.')
        const current: Recent = JSON.parse(String(row.record))
        if (cmd.data === undefined)
          return { picture: String(row.picture || ''), coverVersion: current.coverVersion }
        if (
          typeof cmd.data !== 'string' ||
          cmd.data.length > 7000 ||
          (cmd.data !== '' && !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(cmd.data))
        )
          return failure('Недопустимый формат превью.')
        const updated = stamp(cmd.updated) || 0
        if (updated < Number(row.picture_time)) return { ok: true }
        if (cmd.data !== row.picture || !current.coverVersion) {
          current.coverVersion = (current.coverVersion || 0) + 1
          this.db.exec('BEGIN IMMEDIATE')
          try {
            this.db
              .prepare('UPDATE catalog SET picture=?,picture_time=?,record=? WHERE user=? AND board=?')
              .run(cmd.data, updated, JSON.stringify(current), m.id, cmd.key)
            this.bump(m.id)
            this.db.exec('COMMIT')
          } catch (error) {
            this.db.exec('ROLLBACK')
            throw error
          }
        } else if (updated > Number(row.picture_time)) {
          this.db
            .prepare('UPDATE catalog SET picture_time=? WHERE user=? AND board=?')
            .run(updated, m.id, cmd.key)
        }
        return { ok: true, coverVersion: current.coverVersion }
      }
    }
    return failure('Неизвестная команда.')
  }
}
