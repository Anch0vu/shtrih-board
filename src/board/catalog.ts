import type { Recent } from './sync.ts'
import { Room, updateRecent } from './sync.ts'
import { validKey } from './model.ts'

export const orderNames = ['Последние изменения', 'Недавно открытые', 'Сначала новые', 'По названию']
export function parseLabels(labels: string) {
  return [
    ...new Set(
      labels
        .split(/[,;\n]/)
        .map((s) => s.trim().replace(/^#/, '').slice(0, 32))
        .filter(Boolean),
    ),
  ].slice(0, 12)
}
export function findBoards(all: Recent[], query: string, label: string, order: number, hidden = false) {
  const words = query.trim().toLocaleLowerCase('ru').split(/\s+/).filter(Boolean)
  const filtered = all.filter((board) => {
    if (Boolean(board.hidden) !== hidden || (label && !board.labels?.includes(label))) return false
    const text = [board.name, board.description, board.author, ...(board.labels || [])]
      .join(' ')
      .toLocaleLowerCase('ru')
    return words.every((w) =>
      w.startsWith('-') && w.length > 1 ? !text.includes(w.slice(1)) : text.includes(w),
    )
  })
  const stamp = (r: Recent) =>
    order === 1 ? r.time : order === 2 ? r.created || r.time : r.updated || r.created || r.time
  return filtered.sort(
    (a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) ||
      (order === 3 ? a.name.localeCompare(b.name, 'ru', { numeric: true }) : stamp(b) - stamp(a)),
  )
}
export function pageCount(n: number) {
  const last = n % 10
  return (
    n +
    ' ' +
    (n % 100 >= 11 && n % 100 <= 14
      ? 'страниц'
      : last === 1
        ? 'страница'
        : last >= 2 && last <= 4
          ? 'страницы'
          : 'страниц')
  )
}
// Only an explicit rename connects to that room. Listing the catalog never joins other sessions.
export function renameKnownBoard(key: string, name: string) {
  if (!validKey(key) || key.startsWith('v-') || !name.trim())
    throw Error('Нельзя изменить название этой доски')
  return new Promise<void>((ok, fail) => {
    const room = new Room(key, true)
    let submitted = false,
      closed = false
    const finish = (reason?: string) => {
      if (closed) return
      closed = true
      clearTimeout(timer)
      room.stop()
      if (reason) fail(Error(reason))
      else {
        updateRecent(key, { name })
        ok()
      }
    }
    const timer = setTimeout(
      () => finish('Нет ответа от сервера. Проверьте подключение и название доски.'),
      12000,
    )
    room.onNotice = (message) => {
      if (room.fatal) finish(message)
    }
    room.onChange = (event) => {
      if (closed) return
      if (event === 'reject') return finish('Изменение не сохранено. Откройте доску и попробуйте ещё раз.')
      if (event === 'snapshot' && !submitted) {
        if (room.doc.meta.name === name) return finish()
        submitted = true
        if (!room.commit([{ ...room.doc.meta, name }])) finish('Не удалось изменить название')
      }
      if (submitted && room.online && !room.pending.length) {
        finish(room.base.meta.name === name ? undefined : 'Название успел изменить другой участник.')
      }
    }
    room.start().catch(() => finish('Не удалось открыть доску'))
  })
}
