import type { Device } from './transport.ts'
import type { Recent } from '../board/sync.ts'

export type Entry = { id: string; user: string; time: number; key: string; patch: Partial<Recent> }
export type SavedDevice = Device & { user: string }
let database: Promise<IDBDatabase> | undefined
function local() {
  return (database ??= new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open('shtrih-access', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('session')
      req.result.createObjectStore('queue', { keyPath: 'id' }).createIndex('user', 'user')
    }
    req.onsuccess = () => ok(req.result)
    req.onerror = () => fail(req.error)
    req.onblocked = () => fail(Error('Хранилище недоступно'))
  }))
}
async function run<T>(name: string, mode: IDBTransactionMode, read: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await local()
  return new Promise<T>((ok, fail) => {
    const txn = db.transaction(name, mode)
    const request = read(txn.objectStore(name))
    txn.oncomplete = () => ok(request.result)
    txn.onabort = () => fail(txn.error)
    txn.onerror = () => fail(txn.error)
  })
}
// The browser persists a non-exportable signing key. It never saves the password.
// Each queued change is scoped to an account and removed after acknowledgment.
export const session = () => run<SavedDevice | undefined>('session', 'readonly', (s) => s.get('current'))
export const remember = (device: SavedDevice) => run('session', 'readwrite', (s) => s.put(device, 'current'))
export async function forget(id: string) {
  const db = await local()
  return new Promise<void>((ok, fail) => {
    const txn = db.transaction('session', 'readwrite'),
      s = txn.objectStore('session')
    const get = s.get('current')
    get.onsuccess = () => {
      if (get.result?.session === id) s.delete('current')
    }
    txn.oncomplete = () => ok()
    txn.onabort = () => fail(txn.error)
  })
}
export const insert = (entry: Entry) => run('queue', 'readwrite', (s) => s.put(entry))
export const remove = (id: string) => run('queue', 'readwrite', (s) => s.delete(id))
export const waiting = (user: string) =>
  run<Entry[]>('queue', 'readonly', (s) => s.index('user').getAll(user))
