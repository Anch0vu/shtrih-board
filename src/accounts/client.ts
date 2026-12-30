import { AccountError, Link, makeDevice } from './transport.ts'
import type { Identity, Profile, Command, Result } from './protocol.ts'
import { uid, validKey } from '../board/model.ts'
import type { Doc } from '../board/model.ts'
import type { Recent } from '../board/sync.ts'
import * as db from './persistence.ts'
import type { Entry, SavedDevice } from './persistence.ts'
import { thumbnail } from './thumbnail.ts'

const keyChanged = 'sht:account-event'
const offline = 'Нет связи с аккаунтом. Список обновится после подключения.'
const errText = (e: unknown) => (e instanceof AccountError ? e.message : 'Не удалось обновить аккаунт.')
const ignore = () => {}
class Account {
  ready = false
  user?: Identity
  records: Recent[] = []
  sessions = 1
  problem = ''
  message = ''
  syncing = false
  offline = false
  private device?: SavedDevice
  private counter = 0
  private listeners = new Set<() => void>()
  private started = false
  private revision = 0
  private link?: Link
  private pulling?: Promise<void>
  private sending?: Promise<void>
  private changes: Entry[] = []
  private uploads = new Map<string, number>()
  private pictures = new Map<string, { key: string; data: string; updated: number }>()
  private covers = new Map<string, { version: number; data: string }>()
  private generation = 0
  private isStored = false
  private boot = false
  private redownload = false
  private timer = 0
  private reconnectTimer = 0
  private get transport() {
    return (this.link ??= new Link(new URL('./', location.href)))
  }
  get scope() {
    return this.device?.user || ''
  }
  get pending() {
    return this.changes.length > 0
  }
  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  snapshot = () => this.counter
  private emit() {
    this.counter++
    this.listeners.forEach((cb) => cb())
  }
  private signal(event: 'session' | 'catalog') {
    try {
      localStorage.setItem(keyChanged, event + '-' + uid())
    } catch {}
  }
  async start() {
    if (this.started) return
    this.started = true
    window.addEventListener('storage', (e) => {
      if (e.key !== keyChanged) return
      if (e.newValue?.startsWith('session-')) void this.restore()
      else if (this.scope) {
        clearTimeout(this.timer)
        this.timer = window.setTimeout(() => void this.refresh(), 350)
      }
    })
    window.addEventListener('online', () => void this.refresh())
    window.addEventListener('focus', () => {
      if (!validKey(location.hash.slice(1))) void this.refresh()
    })
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.refresh()
    })
    let tick = 0
    window.setInterval(() => {
      tick++
      if (
        !document.hidden &&
        this.scope &&
        (!validKey(location.hash.slice(1)) || this.offline || this.pending || tick % 6 === 0)
      )
        void this.refresh(false, true)
    }, 10000)
    await this.restore()
  }
  private reset() {
    this.generation++
    this.link?.close()
    this.link = undefined
    this.user = undefined
    this.device = undefined
    this.records = []
    this.changes = []
    this.pictures.clear()
    this.covers.clear()
    this.revision = 0
    this.sessions = 1
    this.pulling = undefined
    this.sending = undefined
    this.problem = ''
    this.message = ''
    this.syncing = false
    this.offline = false
    this.isStored = false
    this.redownload = false
    clearTimeout(this.reconnectTimer)
    clearTimeout(this.timer)
    for (const timer of this.uploads.values()) clearTimeout(timer)
    this.uploads.clear()
  }
  private async restore() {
    if (this.boot) return
    this.boot = true
    try {
      const device = await db.session().catch(() => undefined)
      if (device?.session === this.device?.session && this.ready) return
      this.reset()
      this.device = device
      this.isStored = !!device
      if (device) {
        this.changes = (await db.waiting(device.user).catch(() => [])).sort((a, b) => a.time - b.time)
        await this.refresh()
      }
    } finally {
      this.ready = true
      this.boot = false
      this.emit()
    }
  }
  private async call(body: Command, device = this.device): Promise<Result> {
    if (!device) throw new AccountError('Войдите в аккаунт.', 'signedOut')
    try {
      const data = await this.transport.request(body, device)
      if (device !== this.device) throw new AccountError('Аккаунт сменился.', 'signedOut')
      this.problem = ''
      this.offline = false
      return data
    } catch (error) {
      if (device !== this.device) throw error
      if (error instanceof AccountError && error.code === 'signedOut') {
        await db.forget(device.session).catch(ignore)
        if (device === this.device) {
          this.reset()
          this.message = error.message
          this.signal('session')
          this.emit()
        }
      } else if (error instanceof AccountError && error.code === 'offline') {
        this.offline = true
        this.problem = offline
        clearTimeout(this.reconnectTimer)
        this.reconnectTimer = window.setTimeout(() => void this.refresh(), 12000)
        this.emit()
      }
      throw error
    }
  }
  async login(create: boolean, login: string, password: string, preferred?: Profile) {
    if (this.device) throw Error('Сначала выйдите из текущего аккаунта.')
    const { signer, publicPart } = await makeDevice()
    const result = await this.transport.request({
      action: create ? 'register' : 'login',
      data: { login, password, device: publicPart, ...preferred },
    })
    if (!result.account || !result.session) throw Error('Не удалось войти.')
    this.reset()
    const device = (this.device = { session: result.session, signer, user: result.account.id })
    this.user = result.account
    this.changes = (await db.waiting(device.user).catch(() => [])).sort((a, b) => a.time - b.time)
    try {
      await db.remember(device)
      this.isStored = true
      this.signal('session')
    } catch {
      this.message = 'Браузер не разрешил запомнить вход. Сеанс действует до закрытия страницы.'
    }
    await this.refresh()
    this.emit()
  }
  async logout() {
    const device = this.device
    if (!device) return
    await this.flush()
    if (this.pending) throw Error('Дождитесь сохранения изменений. Проверьте подключение.')
    let closed = true
    try {
      await this.call({ action: 'logout' })
    } catch {
      closed = false
    }
    if (this.isStored) await db.forget(device.session)
    if (device !== this.device) return
    this.reset()
    this.message = closed ? 'Вы вышли из аккаунта.' : 'Вход на устройстве сброшен. Сервер недоступен.'
    this.signal('session')
    this.emit()
  }
  async logoutOthers() {
    await this.call({ action: 'logoutOthers' })
    this.sessions = 1
    this.emit()
  }
  async password(password: string, next: string) {
    await this.call({ action: 'password', password, next })
    this.sessions = 1
    this.emit()
  }
  async profile(data: Profile) {
    const res = await this.call({ action: 'profile', data })
    this.user = res.account
    this.signal('catalog')
    this.emit()
  }
  private overlay(items: Recent[]) {
    const map = new Map(items.map((b) => [b.key, b]))
    for (const { key, patch } of this.changes) {
      const prev = map.get(key)
      if (prev || patch.name) map.set(key, { name: 'Доска', time: Date.now(), ...prev, ...patch, key })
    }
    return [...map.values()].sort((a, b) => b.time - a.time)
  }
  async refresh(force = false, background = false) {
    if (!this.device) return
    if (this.pulling) {
      if (force) this.redownload = true
      return this.pulling
    }
    const current = this.generation
    if (!background) {
      this.syncing = true
      this.emit()
    }
    this.pulling = this.pull(force)
      .catch((error) => {
        if (current === this.generation) this.problem = this.offline ? offline : errText(error)
      })
      .finally(() => {
        if (current !== this.generation) return
        this.syncing = false
        this.pulling = undefined
        this.emit()
        if (this.redownload) {
          this.redownload = false
          void this.refresh(true)
        } else if (!this.offline) void this.flush()
      })
    return this.pulling
  }
  private async pull(force: boolean) {
    let cursor = 0
    let rev = 0
    const changes = this.changes
    const boards: Recent[] = []
    do {
      const res = await this.call({
        action: 'list',
        cursor,
        ifRevision: force || cursor ? undefined : this.revision,
      })
      if (res.account?.id !== this.scope) throw Error('Несовпадение профиля')
      this.user = res.account
      this.sessions = res.sessions || 1
      if (res.unchanged) return
      if (rev && rev !== res.revision) this.redownload = true
      rev = res.revision || 0
      boards.push(...(res.records || []))
      cursor = res.next || 0
    } while (cursor && boards.length <= 2000)
    if (changes !== this.changes) this.redownload = true
    this.revision = rev
    this.records = this.overlay(boards)
  }
  update(key: string, patch: Partial<Recent>) {
    if (!this.scope || !validKey(key)) return false
    const old = this.records.find((r) => r.key === key)
    if (!old && !patch.name) return false
    const delta = Object.fromEntries(
      Object.entries(patch).filter(([k, v]) => v !== undefined && v !== old?.[k as keyof Recent]),
    )
    if (!Object.keys(delta).length) return true
    const ch = { id: uid(), key, patch: delta, time: Date.now(), user: this.scope }
    this.changes = [...this.changes, ch]
    this.records = this.overlay(this.records)
    this.emit()
    void db
      .insert(ch)
      .catch(() => {
        if (this.scope === ch.user) this.message = 'Оставьте вкладку открытой до сохранения.'
      })
      .finally(() => {
        if (this.scope === ch.user) void this.flush()
      })
    return true
  }
  private async drain() {
    while (this.device && this.changes.length) {
      const entry = this.changes[0]
      if (entry.user !== this.scope) return
      try {
        await this.call({ action: 'save', key: entry.key, patch: entry.patch })
        this.signal('catalog')
      } catch (error) {
        if (!this.device || this.offline || (error instanceof AccountError && error.code !== 'invalid'))
          throw error
        this.message = errText(error)
        this.revision = 0
      }
      if (this.changes[0] !== entry) return
      this.changes = this.changes.slice(1)
      await db.remove(entry.id).catch(ignore)
    }
    for (const [key, p] of this.pictures) {
      if (!this.device || this.pending) return
      let res: Result
      try {
        res = await this.call({ action: 'picture', ...p })
      } catch (error) {
        if (!(error instanceof AccountError) || error.code !== 'invalid') throw error
        if (this.pictures.get(key) === p) this.pictures.delete(key)
        continue
      }
      if (res.coverVersion) {
        const version = res.coverVersion
        this.covers.set(key, { data: p.data, version })
        this.records = this.records.map((r) => (r.key === key ? { ...r, coverVersion: version } : r))
      }
      if (this.pictures.get(key) === p) this.pictures.delete(key)
      this.signal('catalog')
    }
  }
  async flush() {
    if (!this.device || (!this.pending && !this.pictures.size)) return
    if (this.sending) return this.sending
    const current = this.generation
    this.sending = this.drain()
      .catch((error) => {
        if (current === this.generation) this.problem = this.offline ? offline : errText(error)
      })
      .finally(() => {
        if (current !== this.generation) return
        this.sending = undefined
        this.emit()
        const queued = this.pending || this.pictures.size > 0
        if (!this.problem && queued) void this.flush()
        else if (queued && !this.offline) {
          clearTimeout(this.reconnectTimer)
          this.reconnectTimer = window.setTimeout(() => void this.refresh(), 10000)
        }
      })
    return this.sending
  }
  async transfer(record: Recent) {
    if (!this.user) return false
    const { key, ...patch } = record
    if (!validKey(key)) return false
    // Even an existing card may only be present in the optimistic queue.
    // Wait for this account's server copy before removing the guest entry.
    await this.call({ action: 'save', key, patch, import: true })
    if (!this.records.some((r) => r.key === key)) {
      this.records = [record, ...this.records]
      this.signal('catalog')
      this.emit()
    }
    return true
  }
  async picture(key: string, version?: number) {
    if (!this.user || !validKey(key)) return ''
    const local = this.pictures.get(key)
    if (local) return local.data
    const cached = this.covers.get(key)
    if (cached && version === cached.version) return cached.data
    if (version === undefined) return ''
    const res = await this.call({ action: 'picture', key })
    if (res.coverVersion) this.covers.set(key, { data: res.picture || '', version: res.coverVersion })
    return res.picture || ''
  }
  scheduleThumbnail(key: string, doc: Doc, page: string, soon = false) {
    if (!this.scope) return
    const gen = this.generation
    clearTimeout(this.uploads.get(key))
    const record = this.records.find((r) => r.key === key)
    if (!record) return
    const updated = record.updated || 0
    const timer = window.setTimeout(
      async () => {
        try {
          const data = await thumbnail(doc, page)
          if (gen !== this.generation || this.uploads.get(key) !== timer || data === undefined) return
          this.pictures.set(key, { key, data, updated })
          await this.flush()
        } catch {
          /* Preview generation must never interfere with editing. */
        } finally {
          if (this.uploads.get(key) === timer) this.uploads.delete(key)
        }
      },
      soon ? 0 : 1000,
    )
    this.uploads.set(key, timer)
  }
}
export const account = new Account()
