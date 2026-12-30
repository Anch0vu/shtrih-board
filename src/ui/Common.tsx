import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode, PointerEvent as ReactPointerEvent } from 'react'
import type { Editor } from '../board/editor.ts'
import type { Item, Doc, Point, Camera, Box } from '../board/model.ts'
import { colors } from '../board/model.ts'
import { readable as _readable } from '../board/text.ts'
import { clamp } from '../board/model.ts'
import { fit, union, world, resolvedLine } from '../board/geometry.ts'
import { cameraTransform, scene, setup } from '../board/paint.ts'
import { store } from '../board/sync.ts'
import * as I from './icons.ts'

export type ButtonProps = {
  icon?: I.TablerIcon
  label: string
  keys?: string
  action: (element: HTMLButtonElement) => void
  active?: boolean
  disabled?: boolean
  children?: ReactNode
  className?: string
  style?: CSSProperties
  popup?: boolean
  expanded?: boolean
}
export function Btn({
  icon: Icon,
  label,
  keys,
  action,
  active,
  disabled,
  children,
  className = '',
  style,
  popup,
  expanded,
}: ButtonProps) {
  return (
    <button
      type="button"
      className={'icon ' + className + (active ? ' active' : '')}
      aria-label={label}
      aria-pressed={popup ? undefined : active}
      aria-expanded={popup ? (expanded ?? !!active) : undefined}
      data-tip={label + (keys ? ' (' + keys + ')' : '')}
      style={style}
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse') e.preventDefault()
      }}
      onClick={(e) => action(e.currentTarget)}
    >
      {Icon && <Icon aria-hidden />}
      {children}
    </button>
  )
}
export function Row({
  icon: Icon,
  label,
  keys,
  action,
  active,
  disabled,
  className = '',
  children,
  style,
}: ButtonProps) {
  return (
    <button
      type="button"
      className={'row ' + className + (active ? ' active' : '')}
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse') e.preventDefault()
      }}
      style={style}
      onClick={(e) => action(e.currentTarget)}
    >
      {Icon && <Icon aria-hidden />}
      <span>{label}</span>
      {children || (keys && <kbd>{keys}</kbd>)}
    </button>
  )
}
export function Sep({ vertical = false }: { vertical?: boolean }) {
  return <div className={vertical ? 'vsep' : 'sep'} role="separator" />
}
export function Tooltip() {
  const [tip, setTip] = useState<{ target: HTMLElement; text: string }>()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let timer = 0,
      elem: HTMLElement | null = null
    const hide = () => {
      clearTimeout(timer)
      elem = null
      setTip(undefined)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return
      const t = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tip]') : null
      if (t === elem) return
      hide()
      if (t && !t.matches(':disabled')) {
        elem = t
        timer = window.setTimeout(() => {
          if (t.isConnected && t.matches(':hover')) setTip({ target: t, text: t.dataset.tip || '' })
        }, 510)
      }
    }
    window.addEventListener('pointerover', move)
    window.addEventListener('pointerdown', hide, true)
    window.addEventListener('wheel', hide, { passive: true })
    window.addEventListener('blur', hide)
    window.addEventListener('keydown', hide)
    return () => {
      hide()
      window.removeEventListener('pointerover', move)
      window.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('wheel', hide)
      window.removeEventListener('blur', hide)
      window.removeEventListener('keydown', hide)
    }
  }, [])
  useLayoutEffect(() => {
    if (!tip || !ref.current) return
    const r = tip.target.getBoundingClientRect(),
      box = ref.current
    const left = !!tip.target.closest('.tools') && r.left < 80
    const x = left ? r.right + 11 : r.left + r.width / 2 - box.offsetWidth / 2
    const y = left
      ? r.top + r.height / 2 - box.offsetHeight / 2
      : r.bottom + box.offsetHeight + 12 < innerHeight
        ? r.bottom + 9
        : r.top - box.offsetHeight - 9
    box.style.left = clamp(x, 6, innerWidth - box.offsetWidth - 6) + 'px'
    box.style.top = clamp(y, 6, innerHeight - box.offsetHeight - 6) + 'px'
    box.dataset.side = left ? 'right' : y > r.top ? 'bottom' : 'top'
  }, [tip])
  return tip ? (
    <div role="tooltip" className="tooltip" ref={ref}>
      {tip.text}
    </div>
  ) : null
}
export function Popup({
  children,
  x,
  y,
  align = 'start',
  above = false,
  className = '',
  width = 230,
  label = 'Параметры',
  keep = false,
}: {
  children: ReactNode
  x: number
  y: number
  align?: 'start' | 'center' | 'end'
  above?: boolean
  className?: string
  width?: number
  label?: string
  keep?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const place = () => {
      const left = x - (align === 'end' ? el.offsetWidth : align === 'center' ? el.offsetWidth / 2 : 0)
      let top = above ? y - el.offsetHeight : y
      if (keep && !above && top + el.offsetHeight > innerHeight - 8 && y - el.offsetHeight - 64 > 8)
        top = y - el.offsetHeight - 64
      el.style.left = clamp(Math.round(left), 8, Math.max(8, innerWidth - el.offsetWidth - 8)) + 'px'
      el.style.top = clamp(Math.round(top), 8, Math.max(8, innerHeight - el.offsetHeight - 8)) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [x, y, align, above, keep])
  return (
    <div
      ref={ref}
      className={'float pop ' + className}
      style={{ width }}
      data-popup="true"
      role="group"
      aria-label={label}
    >
      {children}
    </div>
  )
}
export function Dialog({
  e,
  title,
  children,
  wide = false,
  close,
}: {
  e?: Editor
  title: string
  children: ReactNode
  wide?: boolean
  close?: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const cancel = close || (() => e?.closeModal())
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    const el = d.querySelector<HTMLElement>('[data-first]')
    el?.focus()
    if (el instanceof HTMLInputElement) el.select()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'dialog wide' : 'dialog'}
      onCancel={(ev) => {
        ev.preventDefault()
        cancel()
      }}
      onPointerDown={(ev) => {
        if (ev.target === ref.current) {
          const r = ref.current!.getBoundingClientRect()
          if (ev.clientX < r.left || ev.clientY < r.top || ev.clientX > r.right || ev.clientY > r.bottom)
            cancel()
        }
      }}
    >
      <Btn label="Закрыть" icon={I.X} action={cancel} className="close" />
      {!wide && <h2>{title}</h2>}
      {children}
    </dialog>
  )
}
export function Color({
  value,
  chosen,
  onClick,
  name,
}: {
  value: string
  chosen?: boolean
  onClick: () => void
  name?: string
}) {
  const transparent = value === 'transparent'
  return (
    <button
      type="button"
      className={'color' + (transparent ? ' clear-color' : '')}
      aria-label={name || (transparent ? 'Без заливки' : value)}
      data-tip={name || (transparent ? 'Без заливки' : value)}
      aria-pressed={chosen}
      style={{ backgroundColor: value, color: transparent ? '#737f93' : _readable(value) }}
      onPointerDown={(ev) => ev.preventDefault()}
      onClick={onClick}
    >
      {chosen ? <I.Check aria-hidden /> : transparent ? <I.Slash aria-hidden /> : null}
    </button>
  )
}
export function Palette({
  e,
  value,
  action,
  palette = colors,
  clear = false,
  columns = 6,
  showCustom = true,
}: {
  e: Editor
  value?: string
  action: (color: string) => void
  palette?: string[]
  clear?: boolean
  columns?: number
  showCustom?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  const style = { gridTemplateColumns: 'repeat(' + columns + ',22px)' }
  const all = clear ? ['transparent', ...palette] : palette
  function custom(v: string) {
    e.customColors = [v, ...e.customColors.filter((c) => c !== v)].slice(0, 16)
    store('colors', e.customColors)
    action(v)
    e.notify()
  }
  return (
    <div className="palette">
      <div className="swatches" style={style}>
        {all.map((c) => (
          <Color value={c} key={c} chosen={value === c} onClick={() => action(c)} />
        ))}
      </div>
      {showCustom && (
        <>
          <div className="caption">Мои цвета</div>
          <div className="swatches" style={style}>
            {e.customColors
              .filter((c) => !all.includes(c))
              .map((c) => (
                <Color value={c} key={c} chosen={c === value} onClick={() => action(c)} />
              ))}
            <button
              type="button"
              className="color custom"
              aria-label="Добавить свой цвет"
              data-tip="Добавить свой цвет"
              onPointerDown={(ev) => ev.preventDefault()}
              onClick={() => ref.current?.click()}
            >
              <I.Plus />
            </button>
          </div>
          <input
            type="color"
            ref={ref}
            aria-label="Свой цвет"
            className="native-color"
            defaultValue={value && value !== 'transparent' ? value : '#377bff'}
            onChange={(ev) => custom(ev.target.value)}
          />
        </>
      )}
    </div>
  )
}
export function Range({
  value,
  max = 60,
  min = 1,
  step = 1,
  color,
  change,
  label = 'Толщина',
  suffix = '',
}: {
  value: number
  max?: number
  min?: number
  step?: number
  color?: string
  change: (n: number) => void
  label?: string
  suffix?: string
}) {
  return (
    <label
      className="range"
      style={{ '--range': color === '#ffffff' ? '#d7dbe0' : color || '#20252e' } as CSSProperties}
    >
      <input
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(ev) => change(+ev.target.value)}
      />
      <span>
        {label}
        <output>
          {value}
          {suffix}
        </output>
      </span>
    </label>
  )
}
export function Preview({
  items,
  view,
  doc,
  go,
  aspect = false,
}: {
  items: Item[]
  view?: Box
  doc?: Doc
  go?: (p: Point) => void
  aspect?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null),
    cam = useRef<Camera>({ x: 0, y: 0, z: 1 })
  useEffect(() => {
    const el = ref.current!
    let alive = true
    const paint = () => {
      const w = el.clientWidth,
        h = el.clientHeight
      if (!alive || !w || !h) return
      const c = setup(el, w, h, Math.min(2, devicePixelRatio || 1))
      const local = doc || (Object.fromEntries(items.map((i) => [i.id, i])) as Doc)
      const all = items.map((i) => resolvedLine(i, local))
      const b = union(view ? [...all, view] : all)
      const camera = (cam.current = fit(b, w, h, aspect ? 12 : 8, 1))
      cameraTransform(c, camera, w, h)
      scene(c, all, local, camera.z, undefined, undefined, () => requestAnimationFrame(paint))
      if (view) {
        c.lineWidth = 1.5 / camera.z
        c.strokeStyle = '#4d87ff'
        c.fillStyle = '#4d87ff12'
        c.fillRect(view.x, view.y, view.w, view.h)
        c.strokeRect(view.x, view.y, view.w, view.h)
      }
    }
    const observer = new ResizeObserver(paint)
    observer.observe(el)
    paint()
    document.fonts.ready.then(paint)
    return () => {
      alive = false
      observer.disconnect()
    }
  }, [items, view, doc])
  const navigate = (ev: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = ev.currentTarget.getBoundingClientRect()
    go?.(world({ x: ev.clientX - r.left, y: ev.clientY - r.top }, cam.current, r.width, r.height))
  }
  return (
    <canvas
      className="preview"
      ref={ref}
      onPointerDown={(ev) => {
        if (go) {
          ev.currentTarget.setPointerCapture(ev.pointerId)
          navigate(ev)
        }
      }}
      onPointerMove={(ev) => {
        if (ev.buttons === 1 && go) navigate(ev)
      }}
    />
  )
}
