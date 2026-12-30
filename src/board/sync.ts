import { apply, diff, emptyDoc, inverse, peerColors, uid, validKey } from './model.ts'
import { account } from '../accounts/client.ts'
import type { Doc, Entry, HistoryEntry, Chat, Peer, Item, Transaction, Point } from './model.ts'
export function read<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('sht:' + name) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function store(name: string, value: unknown) {
  try {
    localStorage.setItem('sht:' + name, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
export function boardURL(key: string) {
  return location.origin + location.pathname + '#' + key
}
export type Recent = {
  key: string
  name: string
  time: number
  visits?: number
  created?: number
  updated?: number
  pages?: number
  coverVersion?: number
  author?: string
  color?: string
  description?: string
  labels?: string[]
  pinned?: boolean
  hidden?: boolean
}
export function recents() {
  return account.scope ? account.records : guestRecents()
}
export function guestRecents() {
  // Tabs opened before the catalog only write {key,name,time} to "recent".
  // Import their visits without allowing an old tab to discard tags or hidden entries.
  const map = new Map<string, Recent>()
  for (const storageKey of ['catalog-v2', 'recent']) {
    const records = read<Recent[]>(storageKey, [])
    if (!Array.isArray(records)) continue
    for (const next of records) {
      if (!validKey(next?.key) || typeof next.name !== 'string' || !Number.isFinite(next.time)) continue
      const old = map.get(next.key)
      if (!old) map.set(next.key, next)
      else if (next.time > old.time) {
        const name = next.time > (old.updated || 0) ? next.name : old.name
        map.set(next.key, { ...old, time: next.time, name })
      }
    }
  }
  return [...map.values()].sort((a, b) => b.time - a.time).slice(0, 200)
}
export function removeGuestRecord(key: string) {
  if (!validKey(key)) return
  for (const name of ['recent', 'catalog-v2']) {
    const records = read<Recent[]>(name, [])
    if (Array.isArray(records) && records.some((r) => r?.key === key)) {
      if (
        !store(
          name,
          records.filter((r) => r?.key !== key),
        )
      )
        throw Error('Карточка добавлена в аккаунт. Не удалось убрать местную копию.')
    }
  }
  try {
    if (read('last', '') === key) localStorage.removeItem('sht:last')
  } catch {}
}
export function updateRecent(key: string, changes: Partial<Recent>) {
  if (!validKey(key)) return false
  if (account.scope) return account.update(key, changes)
  const all = recents(),
    old = all.find((r) => r.key === key)
  if (!old && !changes.name) return false
  const entry: Recent = { name: 'Доска', time: Date.now(), ...old, ...changes, key }
  return store(
    'catalog-v2',
    [entry, ...all.filter((r) => r.key !== key)].sort((a, b) => b.time - a.time).slice(0, 200),
  )
}
export function profile() {
  if (account.user) return { name: account.user.name, color: account.user.color }
  return guestProfile()
}
export function guestProfile() {
  return read('profile', {
    name: 'Гость ' + Math.floor(100 + Math.random() * 900),
    color: peerColors[Math.floor(Math.random() * peerColors.length)],
  })
}
type Pending = Transaction & { key: string; time: number }
let db: Promise<IDBDatabase> | undefined
function local() {
  return (db ??= new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open('sht-offline', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('docs')
      req.result.createObjectStore('pending', { keyPath: 'id' }).createIndex('board', 'key')
    }
    req.onsuccess = () => ok(req.result)
    req.onerror = () => fail(req.error)
  }))
}
async function request<T>(
  table: string,
  access: 'readonly' | 'readwrite',
  f: (s: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await local()
  return new Promise<T>((ok, fail) => {
    const txn = db.transaction(table, access)
    const req = f(txn.objectStore(table))
    txn.oncomplete = () => ok(req.result)
    txn.onabort = () => fail(txn.error)
    txn.onerror = () => fail(txn.error)
  })
}
export async function cacheDoc(key: string, doc: Doc) {
  await request('docs', 'readwrite', (s) => s.put(doc, key))
}
export async function savedDocument(key: string) {
  if (!validKey(key)) return
  const [base, pending] = await Promise.all([
    request<Doc | undefined>('docs', 'readonly', (s) => s.get(key)),
    request<Pending[]>('pending', 'readonly', (s) => s.index('board').getAll(key)),
  ])
  if (!base && !pending.length) return
  return pending.sort((a, b) => a.time - b.time).reduce((doc, p) => apply(doc, p.changes), base || emptyDoc())
}
export async function queueNew(doc: Doc) {
  const key = uid()
  const docEntries = Object.values(doc)
  const tx = diff(emptyDoc(), docEntries, doc.p1 ? [] : ['p1'])
  if (tx.forward.length) {
    const packet: Pending = { key, id: uid(), time: Date.now(), changes: tx.forward }
    await request('pending', 'readwrite', (s) => s.put(packet))
  }
  return key
}
type Packet = { type: string; [key: string]: any }
export class Room {
  key: string
  me = profile()
  client = ''
  viewer = ''
  base = emptyDoc()
  doc = this.base
  messages: Chat[] = []
  peers = new Map<string, Peer>()
  pending: Pending[] = []
  undoStack: HistoryEntry[] = []
  redoStack: HistoryEntry[] = []
  connected = false
  loaded = false
  fatal = ''
  cacheFailure = false
  offset = 0
  private ws?: WebSocket
  private disposed = false
  private attempt = 0
  private inFlight = ''
  private timer = 0
  private saveTimer = 0
  private lastCursor = 0
  private cursorTimer = 0
  private historyTimer = 0
  onChange: (event: string) => void = () => {}
  onNotice: (message: string) => void = () => {}
  private visited = false
  private ownerAtOpen = account.scope
  private unsubscribeAccount?: () => void
  private accountName = account.user?.name
  private accountColor = account.user?.color
  private lastEdit?: { updated: number; author?: string; color?: string }
  private background = false
  constructor(key: string, background = false) {
    this.key = key
    this.background = background
  }
  private remember(visit = false) {
    if (this.ownerAtOpen !== account.scope) return
    const changes: Partial<Recent> = {
      name: this.doc.meta.name,
      pages: Object.values(this.doc).filter((i) => i.kind === 'page').length,
      ...this.lastEdit,
    }
    if (visit && !this.background && !this.visited) {
      const current = recents().find((r) => r.key === this.key)
      changes.created = current?.created || current?.time || Date.now()
      changes.time = Date.now()
      changes.visits = (current?.visits || 0) + 1
      changes.hidden = false
      if (!this.ownerAtOpen) store('last', this.key)
      this.visited = true
    }
    updateRecent(this.key, changes)
    this.lastEdit = undefined
  }
  private cover(soon = false) {
    if (
      !this.background &&
      this.ownerAtOpen &&
      this.ownerAtOpen === account.scope &&
      this.connected &&
      !this.pending.length
    )
      account.scheduleThumbnail(this.key, this.base, read('page:' + this.key, ''), soon)
  }
  get viewerOnly() {
    return this.key.startsWith('v-')
  }
  get online() {
    return this.connected && this.ws?.readyState === WebSocket.OPEN
  }
  get now() {
    return Date.now() + this.offset
  }
  get status() {
    if (this.fatal) return this.fatal
    if (!this.loaded) return 'Открываем доску…'
    if (!this.online)
      return this.cacheFailure
        ? 'Нет соединения. Не закрывайте вкладку'
        : 'Нет связи. Изменения хранятся на устройстве'
    if (this.pending.length) return 'Сохраняем изменения…'
    return 'Все изменения сохранены'
  }
  private localFail = () => {
    if (!this.online && !this.cacheFailure)
      this.onNotice('Локальное сохранение недоступно. Не закрывайте вкладку до подключения.')
    this.cacheFailure = true
  }
  async start() {
    if (!this.ownerAtOpen) store('profile', this.me)
    if (this.ownerAtOpen && !this.background) {
      this.unsubscribeAccount = account.subscribe(() => {
        const owner = account.scope === this.ownerAtOpen ? account.user : undefined
        if (this.accountName === owner?.name && this.accountColor === owner?.color) return
        this.accountName = owner?.name
        this.accountColor = owner?.color
        const next = owner ? { name: owner.name, color: owner.color } : guestProfile()
        if (this.me.name === next.name && this.me.color === next.color) return
        this.me = next
        this.transmit({ type: 'profile', ...next })
        this.onChange('profile')
      })
    }
    if (!this.viewerOnly) {
      try {
        const data = JSON.parse(sessionStorage.getItem('sht:undo:' + this.key) || '{}')
        if (Array.isArray(data.undo) && Array.isArray(data.redo)) {
          this.undoStack = data.undo
          this.redoStack = data.redo
        }
      } catch {}
    }
    window.addEventListener('pagehide', this.persistHistory)
    const known = recents().some((r) => r.key === this.key)
    try {
      const [cache, waiting] = await Promise.all([
        request<Doc | undefined>('docs', 'readonly', (s) => s.get(this.key)),
        request<Pending[]>('pending', 'readonly', (s) => s.index('board').getAll(this.key)),
      ])
      if (this.disposed) return
      if (cache) this.base = cache
      if (!this.viewerOnly) this.pending = waiting.sort((a, b) => a.time - b.time)
      this.loaded = !!(cache || waiting.length || (!known && !this.viewerOnly))
      this.rebuild()
    } catch {
      this.localFail()
      this.loaded = !this.viewerOnly && !known
    }
    if (this.disposed) return
    window.addEventListener('online', this.reconnect)
    window.addEventListener('offline', this.offline)
    window.addEventListener('beforeunload', this.warn)
    document.addEventListener('visibilitychange', this.wake)
    if (this.loaded && !this.background && !this.viewerOnly) this.remember(true)
    this.onChange('opening')
    this.connect()
  }
  private scheduleHistory() {
    clearTimeout(this.historyTimer)
    this.historyTimer = window.setTimeout(this.persistHistory, 350)
  }
  private persistHistory = () => {
    if (this.viewerOnly) return
    try {
      const compact = (stack: HistoryEntry[]) => {
        const out: HistoryEntry[] = []
        let used = 0
        for (let i = stack.length - 1; i >= 0; i--) {
          const h = stack[i]
          used += JSON.stringify(h).length
          if (used > 540000) break
          out.unshift(h)
        }
        return out
      }
      const key = 'sht:undo:' + this.key
      sessionStorage.removeItem(key)
      sessionStorage.setItem(
        key,
        JSON.stringify({ undo: compact(this.undoStack), redo: compact(this.redoStack) }),
      )
    } catch {}
  }
  private warn = (e: BeforeUnloadEvent) => {
    if (this.pending.length && this.cacheFailure) {
      e.preventDefault()
      e.returnValue = ''
    }
  }
  private wake = () => {
    if (!document.hidden && !this.online && this.ws?.readyState !== WebSocket.CONNECTING) this.reconnect()
  }
  private offline = () => this.ws?.close()
  private reconnect = () => {
    if (this.disposed || this.fatal || this.online) return
    clearTimeout(this.timer)
    this.connect()
  }
  stop() {
    this.unsubscribeAccount?.()
    if (this.loaded && !this.fatal) {
      this.persistHistory()
      if (this.lastEdit) this.remember()
      this.cover(true)
    }
    this.disposed = true
    this.ws?.close()
    clearTimeout(this.timer)
    clearTimeout(this.saveTimer)
    clearTimeout(this.historyTimer)
    clearTimeout(this.cursorTimer)
    window.removeEventListener('pagehide', this.persistHistory)
    if (this.loaded && !this.fatal) void cacheDoc(this.key, this.base).catch(() => {})
    window.removeEventListener('online', this.reconnect)
    window.removeEventListener('offline', this.offline)
    window.removeEventListener('beforeunload', this.warn)
    document.removeEventListener('visibilitychange', this.wake)
  }
  private connect() {
    if (this.disposed || this.fatal) return
    this.ws?.close()
    const url = new URL('./live', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = (this.ws = new WebSocket(url))
    const timeout = setTimeout(() => {
      if (!this.connected) ws.close()
    }, 15000)
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          type: 'join',
          key: this.key,
          page: read('page:' + this.key, 'p1'),
          ...this.me,
          pending: this.pending.map((p) => p.id),
        }),
      )
    ws.onmessage = (e) => {
      if (this.ws !== ws || this.disposed) return
      this.incoming(JSON.parse(e.data))
    }
    ws.onclose = () => {
      clearTimeout(timeout)
      if (this.ws !== ws || this.disposed) return
      this.connected = false
      this.peers.clear()
      this.inFlight = ''
      this.onChange('offline')
      if (!this.fatal)
        this.timer = window.setTimeout(
          this.reconnect,
          Math.min(15000, 600 * 2 ** this.attempt++) + Math.random() * 350,
        )
    }
  }
  private transmit(msg: unknown) {
    if (this.online) this.ws?.send(JSON.stringify(msg))
  }
  private flush() {
    if (!this.online || this.inFlight || !this.pending.length) return
    const { id, changes } = this.pending[0]
    this.inFlight = id
    this.transmit({ type: 'change', id, changes })
  }
  private acknowledge(id: string) {
    this.pending = this.pending.filter((p) => p.id !== id)
    if (this.inFlight === id) this.inFlight = ''
    void request('pending', 'readwrite', (s) => s.delete(id)).catch(this.localFail)
  }
  private rebuild() {
    this.doc = this.pending.reduce((d, p) => apply(d, p.changes), this.base)
  }
  private scheduleSave() {
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => {
      void cacheDoc(this.key, this.base)
        .catch(this.localFail)
        .then(() => {
          if (!this.disposed) {
            if (this.lastEdit) this.remember()
            this.cover()
          }
        })
    }, 500)
  }
  private incoming(m: Packet) {
    switch (m.type) {
      case 'snapshot':
        this.base = m.doc
        this.client = m.me
        this.viewer = m.viewer
        this.connected = true
        this.loaded = true
        this.attempt = 0
        this.offset = m.serverTime - Date.now()
        this.messages = m.messages
        this.peers = new Map(m.peers.map((p: Peer) => [p.id, p]))
        for (const id of m.confirmed) this.acknowledge(id)
        this.rebuild()
        this.remember(true)
        this.scheduleSave()
        this.flush()
        break
      case 'change':
      case 'ack':
      case 'reject': {
        const prevName = this.doc.meta.name
        if (m.type === 'change') {
          this.base = apply(this.base, m.changes)
          const peer = this.peers.get(m.author)
          if (peer) peer.preview = null
          const author = m.author === this.client ? this.me : peer
          this.lastEdit = { updated: this.now, author: author?.name, color: author?.color }
        }
        if (this.pending.some((p) => p.id === m.id)) this.acknowledge(m.id)
        if (m.type === 'reject') {
          this.undoStack = []
          this.redoStack = []
          this.onNotice(m.message)
        }
        this.rebuild()
        if (
          prevName !== this.doc.meta.name ||
          (m.type === 'change' && m.changes?.some(([id]: [string]) => id === 'meta'))
        )
          this.remember()
        this.scheduleSave()
        this.flush()
        break
      }
      case 'peer': {
        const prev = this.peers.get(m.peer.id)
        this.peers.set(m.peer.id, m.peer)
        if (prev && prev.name === m.peer.name && prev.color === m.peer.color && prev.page === m.peer.page) {
          this.onChange('cursor')
          return
        }
        break
      }
      case 'leave':
        this.peers.delete(m.id)
        break
      case 'chat':
        this.messages = [...this.messages.slice(-119), m.entry]
        break
      case 'error':
        if (m.fatal) this.fatal = m.message
        this.onNotice(m.message)
        break
    }
    this.onChange(m.type)
  }
  private applyHistory(h: HistoryEntry) {
    if (this.viewerOnly || this.fatal || !this.loaded || !h.forward.length) return false
    const p: Pending = { id: uid(), time: Date.now(), key: this.key, changes: h.forward }
    try {
      this.doc = apply(this.doc, h.forward, true)
    } catch (err) {
      this.onNotice((err as Error).message)
      return false
    }
    this.pending.push(p)
    void request('pending', 'readwrite', (s) => s.put(p)).catch(this.localFail)
    this.flush()
    return true
  }
  commit(entries: Entry[], deletes: string[] = [], history = true) {
    const h = diff(this.doc, entries, deletes)
    if (!this.applyHistory(h)) return false
    if (history) {
      this.undoStack.push(h)
      this.redoStack = []
      if (this.undoStack.length > 120) this.undoStack.shift()
    }
    this.scheduleHistory()
    this.onChange('local')
    return true
  }
  undo(redo = false) {
    const sources = redo ? this.redoStack : this.undoStack,
      targets = redo ? this.undoStack : this.redoStack
    while (sources.length) {
      const h = inverse(this.doc, sources.pop()!)
      if (this.applyHistory(h)) {
        targets.push(h)
        this.scheduleHistory()
        this.onChange('local')
        return
      }
    }
    this.scheduleHistory()
    this.onChange('history')
  }
  cursor(page: string, p?: Point, preview?: Item | null, now = false) {
    clearTimeout(this.cursorTimer)
    if (!this.online || (!this.peers.size && !now)) return
    const elapsed = performance.now() - this.lastCursor
    // Keep the latest pointer sample even if the user rests mid-stroke.
    if (!now && elapsed < 34) {
      this.cursorTimer = window.setTimeout(() => this.cursor(page, p, preview, true), Math.ceil(34 - elapsed))
      return
    }
    this.lastCursor = performance.now()
    this.transmit({ type: 'cursor', page, x: p?.x, y: p?.y, preview })
  }
  changeProfile(name: string, color: string) {
    this.me = { name: name.trim().slice(0, 40) || 'Гость', color }
    if (this.ownerAtOpen === account.scope) {
      if (!this.ownerAtOpen) store('profile', this.me)
      else void account.profile(this.me).catch((error) => this.onNotice(error.message))
    }
    this.transmit({ type: 'profile', ...this.me })
    this.onChange('profile')
  }
  sendChat(text: string) {
    if (!this.online || this.viewerOnly || !text.trim()) return false
    this.transmit({ type: 'chat', text: text.trim().slice(0, 2000) })
    return true
  }
}
