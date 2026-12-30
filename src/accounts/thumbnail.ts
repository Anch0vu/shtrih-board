import type { Doc } from '../board/model.ts'
import { itemsOf, isItem, pagesOf } from '../board/model.ts'
import { fit, resolvedLine, union } from '../board/geometry.ts'
import { cameraTransform, scene, setup, picture } from '../board/paint.ts'
export function coverItems(doc: Doc, current: string) {
  const page =
    doc[current]?.kind === 'page' ? current : Object.values(doc).find(isItem)?.page || pagesOf(doc)[0]?.id
  const content = (key: string) => itemsOf(doc, key).filter((i) => i.name !== 'lesson-region')
  const items = page ? content(page) : []
  if (items.length) return items
  const next = Object.values(doc).find((i) => isItem(i) && i.name !== 'lesson-region')
  return isItem(next) ? content(next.page) : []
}
export async function thumbnail(doc: Doc, page: string) {
  const items = coverItems(doc, page).map((i) => resolvedLine(i, doc))
  if (!items.length) return ''
  await Promise.allSettled(
    items
      .filter((i) => i.kind === 'image')
      .slice(0, 32)
      .map((i) => picture(i)?.decode()),
  )
  const el = document.createElement('canvas'),
    box = union(items)
  for (const w of [360, 262, 190, 126]) {
    const h = Math.round(w * 0.66)
    const c = setup(el, w, h, 1)
    c.fillStyle = doc.meta.grid === 'dark' ? '#22252c' : '#f9fafb'
    c.fillRect(0, 0, w, h)
    const cam = fit(box, w, h, 9, 1)
    cameraTransform(c, cam, w, h)
    scene(c, items, doc, cam.z)
    for (const quality of [0.84, 0.65, 0.45]) {
      const jpeg = el.toDataURL('image/jpeg', quality)
      if (jpeg.length <= 6950) return jpeg
    }
  }
  return undefined
}
