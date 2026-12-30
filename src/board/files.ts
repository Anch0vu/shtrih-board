import type { Editor, ExportType } from './editor.ts'
import type { Doc, Item, Page, Point, Box, Camera } from './model.ts'
import { bounds, emptyDoc, itemsOf, makeItem, uid, validateDoc } from './model.ts'
import { around, padding, center, union, resolvedLine, overlap } from './geometry.ts'
import { textLayout } from './text.ts'
import { setup, cameraTransform, scene, picture, grid } from './paint.ts'

export function fileInput() {
  return new Promise<File[]>((resolve) => {
    const f = document.createElement('input')
    f.type = 'file'
    f.accept = 'image/png,image/webp,image/jpeg,image/gif,image/avif,application/pdf,.sht,.json'
    f.multiple = true
    f.onchange = () => resolve([...(f.files ?? [])])
    f.oncancel = () => resolve([])
    f.click()
  })
}
function imageString(canvas: HTMLCanvasElement, pdf = false) {
  if (!pdf && canvas.width * canvas.height < 1e6) {
    const original = canvas.toDataURL('image/png')
    if (original.length < 500000) return original
  }
  for (const q of [0.95, 0.86, 0.75, 0.6, 0.48]) {
    const src = canvas.toDataURL(pdf ? 'image/jpeg' : 'image/webp', q)
    if (src.length < bounds.maxImage && src.startsWith('data:image/')) return src
  }
  throw Error('Изображение слишком большое. Попробуйте уменьшить разрешение.')
}
async function raster(file: File) {
  const img = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  const k = Math.min(1, 2400 / Math.max(img.width, img.height))
  canvas.width = Math.max(1, Math.round(img.width * k))
  canvas.height = Math.max(1, Math.round(img.height * k))
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close()
  return canvas
}
function checkSize(doc: Doc, items: Item[]) {
  const size = new Blob([JSON.stringify(doc), JSON.stringify(items)]).size
  if (size >= bounds.maxBytes - 8192)
    throw Error('На доске недостаточно места. Загрузите файл на новую доску или уменьшите его.')
}
async function pdfPages(board: Doc, file: File, z: number, progress: (s: string) => void) {
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdf.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdf.getDocument({
    data: await file.arrayBuffer(),
    useSystemFonts: true,
    useWorkerFetch: false,
    useWasm: false,
  })
  try {
    const doc = await task.promise
    if (doc.numPages > 40) throw Error('Можно добавить PDF до 40 страниц за один раз.')
    const newPages: Page[] = [],
      images: Item[] = []
    const name = file.name.replace(/\.pdf$/i, '').slice(0, 94)
    for (let n = 1; n <= doc.numPages; n++) {
      progress('Открываем PDF · ' + n + ' из ' + doc.numPages)
      const page = await doc.getPage(n)
      const normal = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(3, 1920 / Math.max(normal.width, normal.height)) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.ceil(viewport.width))
      canvas.height = Math.max(1, Math.ceil(viewport.height))
      await page.render({ canvas, viewport }).promise
      const slide: Page = { kind: 'page', id: uid(), z: z + n, name: name + ' · ' + n }
      const scale = 940 / Math.max(viewport.width, viewport.height)
      const box = around({ x: 0, y: 0 }, viewport.width * scale, viewport.height * scale)
      images.push(
        makeItem('image', slide.id, 1, box, {
          name: slide.name,
          src: imageString(canvas, true),
          locked: true,
        }),
      )
      newPages.push(slide)
      page.cleanup()
      checkSize(board, images)
    }
    return { newPages, images }
  } finally {
    await task.destroy()
  }
}
function validateFiles(files: File[]) {
  if (!files.length) throw Error('Выберите файл.')
  if (files.length > 24) throw Error('Выберите до 24 файлов за один раз.')
  if (files.some((f) => f.size > 40 * 1024 * 1024)) throw Error('Выберите файл меньше 40 МБ.')
  if (files.length > 1 && files.some((f) => /\.(sht|json)$/i.test(f.name)))
    throw Error('Открывайте файл доски отдельно.')
}
async function loadBoardFile(file: File): Promise<Doc> {
  try {
    const data = JSON.parse(await file.text())
    if (data.format !== 'sht-1' || !validateDoc(data.doc) || file.size >= bounds.maxBytes) throw Error()
    return data.doc
  } catch {
    throw Error('Не удалось открыть этот файл доски. Нужен файл .sht, сохранённый из «Штриха».')
  }
}
export async function makeFileBoard(files: File[], title: string, progress: (s: string) => void) {
  validateFiles(files)
  const first = files[0]
  if (/\.(sht|json)$/i.test(first.name)) {
    const doc = await loadBoardFile(first)
    if (title.trim()) doc.meta.name = title.trim().slice(0, 120)
    return doc
  }
  const doc = emptyDoc((title.trim() || first.name.replace(/\.[^.]+$/, '') || 'Материалы').slice(0, 120))
  delete doc.p1
  let z = 0
  for (const file of files) {
    progress('Загружаем ' + file.name)
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const { newPages, images } = await pdfPages(doc, file, z, progress)
      for (const entry of [...newPages, ...images]) doc[entry.id] = entry
      z += newPages.length
    } else {
      if (!/^image\/(jpeg|png|gif|webp|avif|bmp)$/i.test(file.type))
        throw Error('Выберите изображение, PDF или файл .sht')
      const c = await raster(file),
        k = Math.min(1, 1280 / Math.max(c.width, c.height))
      const page: Page = {
        kind: 'page',
        id: uid(),
        z: ++z,
        name: file.name.replace(/\.[^.]+$/, '').slice(0, 120),
      }
      const image = makeItem('image', page.id, 1, around({ x: 0, y: 0 }, k * c.width, k * c.height), {
        name: page.name,
        src: imageString(c),
        locked: true,
      })
      checkSize(doc, [image])
      doc[page.id] = page
      doc[image.id] = image
    }
  }
  if (!z) throw Error('Не удалось прочитать страницы файла.')
  return doc
}
export async function addFiles(e: Editor, files: File[], pos?: Point) {
  validateFiles(files)
  const list: Item[] = []
  const page = e.page,
    cam = e.camera,
    at = pos || e.insertPoint
  for (const [index, file] of files.entries()) {
    e.loading = 'Загружаем ' + file.name
    e.notify()
    if (/\.(sht|json)$/i.test(file.name)) {
      return e.openBoard(undefined, await loadBoardFile(file))
    }
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const { newPages, images } = await pdfPages(e.doc, file, e.pages.at(-1)?.z || 1, (s) => {
        e.loading = s
        e.notify()
      })
      if (newPages.length && e.room.commit([...newPages, ...images])) {
        e.setPage(newPages[0].id)
        e.fit()
        e.notice('PDF добавлен по страницам. Можно рисовать поверх.')
      }
      continue
    }
    if (!/^image\/(jpeg|png|gif|webp|avif|bmp)$/i.test(file.type))
      throw Error('Поддерживаются изображения, PDF и файлы доски .sht')
    const canvas = await raster(file)
    const k = Math.min(1, (e.width * 0.66) / canvas.width, (e.height * 0.65) / canvas.height) / cam.z
    const box = around(
      { x: at.x + (index * 32) / cam.z, y: at.y + (index * 32) / cam.z },
      canvas.width * k,
      canvas.height * k,
    )
    list.push(
      makeItem('image', page, e.nextZ + index, box, {
        name: file.name.slice(0, 200),
        src: imageString(canvas),
      }),
    )
    checkSize(e.doc, list)
  }
  if (list.length) {
    if (e.page !== page) e.setPage(page)
    e.addItems(list)
  }
}
function canvasBlob(canvas: HTMLCanvasElement, format = 'image/png') {
  return new Promise<Blob>((ok, no) =>
    canvas.toBlob((b) => (b ? ok(b) : no(Error('Не удалось сохранить изображение'))), format, 0.94),
  )
}
export function contentBox(items: Item[], fallback: Box): Box {
  if (!items.length) return fallback
  const boxes = items.map((i) => {
    const pad = Math.max(3, (i.stroke || 0) * 2)
    const b = padding(i, pad)
    if (i.kind === 'frame') return { ...b, y: b.y - 26, h: b.h + 26 }
    if (i.kind === 'line' && i.text) return union([b, textLayout(i).box])
    return b
  })
  return padding(union(boxes), 28)
}
async function render(
  doc: Doc,
  items: Item[],
  region: Box,
  withGrid: boolean,
  transparent: boolean,
  scale: number,
) {
  const w = Math.max(1, region.w),
    h = Math.max(1, region.h)
  const z = Math.min(scale, 8192 / w, 8192 / h, Math.sqrt(24000000 / (w * h)))
  const pw = Math.max(1, Math.ceil(w * z)),
    ph = Math.max(1, Math.ceil(h * z))
  const canvas = document.createElement('canvas')
  const c = setup(canvas, pw, ph, 1)
  const cam: Camera = { ...center(region), z }
  await Promise.all(items.filter((i) => i.kind === 'image').map((i) => picture(i)?.decode()))
  if (!transparent) {
    if (withGrid) grid(c, cam, pw, ph, doc.meta.grid)
    else {
      c.fillStyle = doc.meta.grid === 'dark' ? '#22252c' : '#fff'
      c.fillRect(0, 0, pw, ph)
    }
  }
  cameraTransform(c, cam, pw, ph)
  scene(c, items, doc, z, region)
  return canvas
}
export type BoardFile = { data: Blob; filename: string }
export async function exportFile(
  e: Editor,
  format: ExportType,
  scope: 'page' | 'selection' | 'all',
  withGrid: boolean,
  transparent: boolean,
  scale: number,
): Promise<BoardFile> {
  const doc = e.doc
  const name = doc.meta.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-') || 'Доска'
  if (format === 'board') {
    return {
      data: new Blob([JSON.stringify({ format: 'sht-1', doc })], { type: 'application/json' }),
      filename: name + '.sht',
    }
  }
  await document.fonts.ready
  const pages = scope === 'all' && format === 'pdf' ? e.pages.map((p) => p.id) : [e.page]
  const pdf = format === 'pdf' ? await (await import('pdf-lib')).PDFDocument.create() : null
  for (const [idx, page] of pages.entries()) {
    let items = itemsOf(doc, page).map((i) => resolvedLine(i, doc))
    let clip: Box | undefined
    if (scope === 'selection') {
      const sel = e.active
      if (!sel.length) throw Error('Сначала выделите объекты')
      if (sel.length === 1 && sel[0].kind === 'frame') {
        const f = sel[0]
        clip = f
        items = items.filter((i) => overlap(i, f))
      } else items = sel
    }
    const box = clip || contentBox(items, e.view)
    if (pdf) {
      e.loading = 'Экспорт PDF · ' + (idx + 1) + ' из ' + pages.length
      e.notify()
    }
    const canvas = await render(doc, items, box, withGrid, !pdf && transparent, scale)
    if (!pdf) {
      return { data: await canvasBlob(canvas), filename: name + '.png' }
    }
    const jpeg = await canvasBlob(canvas, 'image/jpeg')
    const pic = await pdf.embedJpg(await jpeg.arrayBuffer())
    const multiplier = 842 / Math.max(pic.width, pic.height)
    const width = Math.max(1, pic.width * multiplier),
      height = Math.max(1, pic.height * multiplier)
    const sheet = pdf.addPage([width, height])
    sheet.drawImage(pic, { x: 0, y: 0, width, height })
    canvas.width = 1
    canvas.height = 1
  }
  if (pdf) {
    pdf.setTitle(name)
    const bytes = await pdf.save()
    return { data: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), filename: name + '.pdf' }
  }
  throw Error('Нет страниц для экспорта')
}
