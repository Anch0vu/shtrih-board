// The existing collaboration endpoint forwards transient presence frames. Account data
// is always inside authenticated boxes, and only the account service stores a catalog.
import nacl from 'tweetnacl'
import type { Recent } from '../board/sync.ts'
import { uid } from '../board/model.ts'

export type Identity = { id: string; login: string; name: string; color: string }
export type Profile = Pick<Identity, 'name' | 'color'>
export type AccountConfig = { version: 1; publicKey: string; channels: string[] }
export type Credentials = { login: string; password: string; device: string; name?: string; color?: string }
export type Command =
  | { action: 'ping' }
  | { action: 'register' | 'login'; data: Credentials }
  | { action: 'list'; cursor?: number; ifRevision?: number }
  | { action: 'save'; key: string; patch: Partial<Recent>; import?: boolean }
  | { action: 'picture'; key: string; data?: string; updated?: number }
  | { action: 'profile'; data: Profile }
  | { action: 'password'; password: string; next: string }
  | { action: 'logout' | 'logoutOthers' }
export type Result = {
  ok?: boolean
  session?: string
  account?: Identity
  next?: number
  records?: Recent[]
  revision?: number
  unchanged?: boolean
  picture?: string
  coverVersion?: number
  sessions?: number
  error?: string
  code?: string
}
export type Request = {
  from: string
  sender: string
  id: string
  seq: number
  body: Command
  session?: string
  signature?: string
}
export type Answer = { to: string; id: string; result: Result }
export const encoder = new TextEncoder()
export const mediaType = 'shtrih/account/1'
export function encodeBytes(a: Uint8Array) {
  return btoa(String.fromCharCode(...a))
}
export function decodeBytes(s: string) {
  return Uint8Array.from(atob(s), (x) => x.charCodeAt(0))
}
export function bytesOf(s: string) {
  return encoder.encode(s).length
}
export function signable(req: Request) {
  return encoder.encode(
    JSON.stringify([mediaType, req.session, req.from, req.sender, req.id, req.seq, req.body]),
  )
}
export function seal(data: Request | Answer, other: Uint8Array, privateKey: Uint8Array) {
  const nonce = nacl.randomBytes(nacl.box.nonceLength)
  const payload = encoder.encode(JSON.stringify(data))
  if (payload.length > 8450) throw Error('Слишком много данных для одной операции')
  const box = nacl.box(payload, nonce, other, privateKey)
  return encodeBytes(nonce) + '.' + encodeBytes(box)
}
export function unseal(data: string, other: Uint8Array, privateKey: Uint8Array) {
  try {
    if (!data || data.length > 11400) return
    const [nonce, box] = data.split('.')
    const payload = nacl.box.open(decodeBytes(box), decodeBytes(nonce), other, privateKey)
    if (payload) return JSON.parse(new TextDecoder().decode(payload))
  } catch {
    /* malformed or addressed to another participant */
  }
}
export function presence(target: string, cipher: string) {
  return JSON.stringify({
    type: 'cursor',
    page: 'p1',
    preview: {
      kind: 'text',
      name: mediaType,
      page: 'p1',
      id: uid(),
      z: 0,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      tag: target,
      text: cipher,
    },
  })
}
export function packet(m: any) {
  const p = m?.peer?.preview
  if (m.type === 'peer' && p?.name === mediaType && typeof p.tag === 'string' && typeof p.text === 'string')
    return { peer: String(m.peer.id), target: p.tag as string, data: p.text as string }
}
export const joinChannel = (key: string) =>
  JSON.stringify({ type: 'join', key, page: 'p1', name: 'Штрих', color: '#427def' })
