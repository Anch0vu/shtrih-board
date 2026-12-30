import type { Item } from './model.ts'
import { diceValues, faces, wheelOptions } from './widgets.ts'
import { fontFamily, renderText } from './text.ts'

type Context = CanvasRenderingContext2D
const tau = Math.PI * 2
function disk(c: Context, x: number, y: number, r: number, fill: string) {
  c.beginPath()
  c.arc(x, y, r, 0, tau)
  c.fillStyle = fill
  c.fill()
}
function rect(c: Context, w: number, h: number, r: number, fill: string, stroke = '#e1e6f0') {
  c.beginPath()
  c.roundRect(0, 0, w, h, r)
  c.fillStyle = fill
  c.fill()
  c.lineWidth = 1.4
  c.strokeStyle = stroke
  c.stroke()
}
function caption(
  c: Context,
  text: string,
  x: number,
  y: number,
  size: number,
  width: number,
  color = '#242a3b',
  weight = 600,
) {
  c.fillStyle = color
  c.font = weight + ' ' + size + 'px ' + fontFamily('Montserrat')
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillText(text, x, y, width)
}
function progress(start: number, duration: number, refresh?: () => void) {
  const time = Date.now() - start
  if (
    !refresh ||
    !Number.isFinite(time) ||
    time < 0 ||
    time >= duration ||
    globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
    return 1
  refresh()
  return time / duration
}
const swatches = ['#bbdcff', '#ffdbb0', '#a4e7d0', '#d3c3ff', '#ffb9cf', '#ffe999', '#9be2ed', '#c1eb94']
function wheel(c: Context, i: Item, refresh?: () => void) {
  rect(c, 365, 412, 18, '#ffffff')
  const options = wheelOptions(i)
  const [pick, time] = (i.tag || '').split('|').map(Number)
  const chosen = Number.isInteger(pick) && pick >= 0 && pick < options.length && !!time
  const k = chosen ? progress(time, 1900, refresh) : 1
  const step = tau / options.length
  const angle = -Math.PI / 2 - (chosen ? pick : 0) * step - tau * 3 * (1 - k) ** 3
  const radius = 160
  c.save()
  c.translate(182.5, 179)
  for (let n = 0; n < options.length; n++) {
    const a = angle + n * step
    c.beginPath()
    c.moveTo(0, 0)
    c.arc(0, 0, radius, a - step / 2, a + step / 2)
    c.closePath()
    c.fillStyle = swatches[n % swatches.length]
    c.fill()
    c.strokeStyle = '#ffffff'
    c.lineWidth = 2
    c.stroke()
    c.save()
    c.rotate(a)
    c.translate(89, 0)
    if (Math.cos(a) < 0) c.rotate(Math.PI)
    const label = Array.from(options[n])
    caption(
      c,
      label.length > 15 ? label.slice(0, 14).join('') + '…' : options[n],
      0,
      0,
      Math.max(11, Math.min(17, 250 / options.length)),
      95,
    )
    c.restore()
  }
  disk(c, 0, 0, 29, '#ffffff')
  disk(c, 0, 0, 21, '#293350')
  c.beginPath()
  c.moveTo(-5, -9)
  c.lineTo(9, 0)
  c.lineTo(-5, 9)
  c.closePath()
  c.fillStyle = '#ffffff'
  c.fill()
  c.beginPath()
  c.moveTo(-13, -171)
  c.lineTo(13, -171)
  c.lineTo(0, -147)
  c.closePath()
  c.fillStyle = '#293350'
  c.fill()
  c.restore()
  caption(c, chosen ? (k < 1 ? 'Выбираем…' : options[pick]) : 'Колесо фортуны', 182.5, 375, 21, 323)
}
const dots = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]]
function dice(c: Context, i: Item, refresh?: () => void) {
  rect(c, 248, 164, 18, '#f5f8ff')
  const values = diceValues(i)
  const cols = values.length < 4 ? values.length : Math.ceil(values.length / 2)
  const rows = values.length > 3 ? 2 : 1
  const size = Math.min(100 / rows, (226 - 11 * (cols - 1)) / cols)
  const k = progress(Number(i.tag), 450, refresh)
  values.forEach((face, n) => {
    const x = 124 + ((n % cols) - (cols - 1) / 2) * (size + 10)
    const y = 65 + (Math.floor(n / cols) - (rows - 1) / 2) * (size + 8)
    c.save()
    c.translate(x, y)
    c.rotate(tau * (1 - k) ** 2 * (n % 2 ? 1 : -1))
    c.scale(size / 100, size / 100)
    c.translate(-50, -50)
    rect(c, 100, 100, 21, '#ffffff', '#c3d1ea')
    const show = k < 1 ? 1 + ((face + Math.floor(k * 12)) % 6) : face
    for (const bit of dots[show])
      disk(c, 23 + 27 * (bit % 3), 23 + 27 * Math.floor(bit / 3), 8, show === 1 ? '#de5367' : '#43588a')
    c.restore()
  })
  const sum = values.reduce((a, b) => a + b, 0)
  caption(c, k < 1 ? 'Бросаем…' : values.length === 1 ? 'Выпало ' + sum : 'Сумма ' + sum, 124, 141, 16, 215)
}
function flash(c: Context, i: Item) {
  const text = faces(i)[i.done ? 1 : 0] || ''
  const bg = i.done ? '#e1f8ed' : '#fff3d4'
  rect(c, 310, 198, 16, bg, i.done ? '#b4e5cf' : '#f1dca6')
  const tone = i.done ? '#227d58' : '#95651a'
  caption(c, i.done ? 'Ответ' : 'Вопрос', 155, 24, 14, 230, tone, 650)
  renderText(c, {
    ...i,
    x: 10,
    y: 39,
    w: 290,
    h: 136,
    kind: 'note',
    size: 0,
    font: 'Montserrat',
    align: 'center',
    ink: '#222a3b',
    done: false,
    link: undefined,
    text,
  })
  // A folded lower corner is also visible in page thumbnails.
  c.beginPath()
  c.moveTo(275, 197)
  c.quadraticCurveTo(286, 193, 286, 183)
  c.lineTo(286, 174)
  c.lineTo(295, 174)
  c.quadraticCurveTo(305, 174, 309, 163)
  c.quadraticCurveTo(297, 186, 275, 197)
  c.fillStyle = tone
  c.globalAlpha *= 0.36
  c.fill()
}
export function paintInteractive(c: Context, i: Item, refresh?: () => void) {
  if (!i.w || !i.h) return
  c.save()
  c.translate(i.x, i.y)
  const [w, h] = i.name === 'sht:wheel' ? [365, 412] : i.name === 'sht:dice' ? [248, 164] : [310, 198]
  // Letterbox wheels and dice on non-proportional resize.
  if (i.name === 'sht:flash') c.scale(i.w / w, i.h / h)
  else {
    const s = Math.min(i.w / w, i.h / h)
    c.translate((i.w - w * s) / 2, (i.h - h * s) / 2)
    c.scale(s, s)
  }
  if (i.name === 'sht:wheel') wheel(c, i, refresh)
  else if (i.name === 'sht:dice') dice(c, i, refresh)
  else flash(c, i)
  c.restore()
}
