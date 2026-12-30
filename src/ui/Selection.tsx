import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import { editable, fonts, clamp, isInk, colors, papers, shapes, shapeNames } from '../board/model.ts'
import type { Item } from '../board/model.ts'
import { textLayout, textColor, fontFamily, readable } from '../board/text.ts'
import type { Editor } from '../board/editor.ts'
import { union, offset } from '../board/geometry.ts'
import { Btn, Row, Sep, Popup, Palette, Range } from './Common.tsx'
import { Tips, CurveOptions, StrokeOptions, shapeIcons, tipIcons } from './Tools.tsx'
import * as I from './icons.ts'
import { isCell, isPaper, interactive, singleTable, tableNeighbor } from '../board/widgets.ts'
import { WidgetControls, TableControls } from './Widgets.tsx'

export function TextEditor({ e }: { e: Editor }) {
  const edit = e.edit!,
    i = edit.item,
    z = e.z,
    input = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const target = input.current
    if (!target) return
    target.focus({ preventScroll: true })
    if (edit.selectText) target.select()
    else target.setSelectionRange(target.value.length, target.value.length)
  }, [i.id])
  const { box, size, line, align, y } = textLayout(i)
  const p = e.project({ x: box.x, y })
  function key(ev: KeyboardEvent<HTMLTextAreaElement>) {
    if (ev.nativeEvent.isComposing) return
    if (ev.key === 'Escape') {
      ev.preventDefault()
      ev.stopPropagation()
      e.finishEdit(true)
      return
    }
    const cmd = ev.ctrlKey || ev.metaKey
    if (isCell(i) && i.group && (ev.key === 'Tab' || (ev.key === 'Enter' && !ev.shiftKey && !cmd))) {
      ev.preventDefault()
      ev.stopPropagation()
      tableNeighbor(e, i, ev.shiftKey)
      return
    }
    if (cmd && ['KeyB', 'KeyI'].includes(ev.code)) {
      ev.preventDefault()
      e.patch(ev.code === 'KeyB' ? { bold: !i.bold } : { italic: !i.italic })
      return
    }
    if (i.kind === 'mind' && (ev.key === 'Tab' || (ev.key === 'Enter' && !ev.shiftKey && !cmd))) {
      ev.preventDefault()
      ev.stopPropagation()
      e.finishEdit()
      const current = e.item(i.id)
      if (current) e.mindChild(current, ev.key === 'Enter')
      return
    }
    if (
      ev.key === 'Tab' ||
      (ev.key === 'Enter' && (cmd || (!ev.shiftKey && ['column', 'frame', 'line'].includes(i.kind))))
    ) {
      ev.preventDefault()
      ev.stopPropagation()
      e.finishEdit()
    }
  }
  const style: CSSProperties = {
    transform: 'translate(' + p.x + 'px,' + p.y + 'px) scale(' + z + ')',
    fontFamily: fontFamily(i.font),
    fontSize: size,
    lineHeight: line + 'px',
    width: Math.max(i.kind === 'text' ? 16 : 6, box.w + 1),
    height: Math.max(line + 2, box.y + box.h - y + 2),
    color: textColor(i),
    fontWeight: i.bold ? 700 : 400,
    fontStyle: i.italic ? 'italic' : 'normal',
    textAlign: align,
    caretColor: textColor(i),
    textDecoration: i.link ? 'underline' : i.done ? 'line-through' : undefined,
  }
  return (
    <textarea
      className="text-editor"
      ref={input}
      value={i.text || ''}
      aria-label="Текст на доске"
      spellCheck={false}
      style={style}
      maxLength={12000}
      onChange={(ev) => e.changeText(ev.target.value)}
      onKeyDown={key}
    />
  )
}
function Size({ e, i }: { e: Editor; i: Item }) {
  const current = i.size || 0
  const [value, setValue] = useState(String(current || 'авто'))
  useEffect(() => setValue(String(current || 'авто')), [current, i.id])
  const apply = (s: string) => {
    const v = s.trim().toLowerCase()
    const n =
      i.kind === 'note' && ['', 'auto', 'авто', '0'].includes(v)
        ? 0
        : clamp(parseInt(s, 10) || current || 18, 6, 512)
    setValue(String(n || 'авто'))
    e.patch({ size: n })
    if (i.kind === 'text') e.updateTools({ fontSize: n })
  }
  const n = current || textLayout(i).size
  return (
    <div className="font-size">
      <input
        aria-label="Размер шрифта"
        value={value}
        inputMode="numeric"
        onFocus={(ev) => ev.target.select()}
        onChange={(ev) => setValue(ev.target.value)}
        onBlur={() => apply(value)}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter') ev.currentTarget.blur()
          if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
            ev.preventDefault()
            apply(String(n + (ev.key === 'ArrowDown' ? -1 : 1)))
          }
        }}
      />
      <div>
        <Btn label="Увеличить шрифт" icon={I.ChevronUp} action={() => apply(String(n + 1))} />
        <Btn label="Уменьшить шрифт" icon={I.ChevronDown} action={() => apply(String(n - 1))} />
      </div>
    </div>
  )
}
function ColorButton({
  e,
  i,
  field,
  label,
}: {
  e: Editor
  i: Item
  field: 'ink' | 'fill' | 'color'
  label: string
}) {
  const value = i[field] || (field === 'ink' ? '#18191f' : 'transparent')
  return (
    <Btn label={label} action={(target) => e.dropdown(field, target)} active={e.sub === field} popup>
      {field === 'ink' ? (
        <span className="under-color" style={{ borderColor: value }}>
          <I.LetterA />
        </span>
      ) : (
        <span
          className={'swatch-display' + (value === 'transparent' ? ' no-color' : '')}
          style={{ backgroundColor: value }}
        >
          {value === 'transparent' && <I.Slash />}
        </span>
      )}
    </Btn>
  )
}
export function Operations({ e }: { e: Editor }) {
  const i = e.focus,
    a = e.active,
    has = !!a.length
  const locked = a.some((item) => item.locked)
  const close = (action: () => void) => () => {
    e.hideMenus()
    action()
  }
  const grouped = a[0]?.group && a.every((item) => item.group === a[0].group)
  if (!has)
    return (
      <>
        <Row
          icon={I.ArrowBackUp}
          label="Отменить"
          keys="Ctrl Z"
          action={close(() => e.undo())}
          disabled={!e.room.undoStack.length}
        />
        <Row
          icon={I.ArrowForwardUp}
          label="Повторить"
          keys="Ctrl Y"
          action={close(() => e.undo(true))}
          disabled={!e.room.redoStack.length}
        />
        <Sep />
        <Row icon={I.Select} label="Выделить всё" keys="Ctrl A" action={close(() => e.select(e.items))} />
        {!e.viewer && (
          <>
            <Row
              icon={I.Clipboard}
              label="Вставить"
              keys="Ctrl V"
              action={close(() => e.pasteCopy(undefined, e.unproject(e.contextPoint)))}
            />
            <Row
              icon={I.Note}
              label="Добавить стикер"
              action={close(() => e.addAt('note', e.unproject(e.contextPoint)))}
            />
            <Row
              icon={I.LetterT}
              label="Добавить текст"
              action={close(() => e.addAt('text', e.unproject(e.contextPoint)))}
            />
            <Row
              icon={I.Palette}
              label="Фон и сетка"
              action={() => {
                e.panel = 'grid'
                e.notify()
              }}
            />
          </>
        )}
        <Row icon={I.ArrowAutofitWidth} label="Показать всё" keys="1" action={close(() => e.fit())} />
      </>
    )
  return (
    <>
      {i?.link && (
        <Row
          label="Открыть ссылку"
          icon={I.ExternalLink}
          action={close(() => window.open(i.link, '_blank', 'noopener,noreferrer'))}
        />
      )}
      {i && editable(i) && !locked && !e.viewer && (
        <Row icon={I.Pencil} label="Изменить текст" keys="F2" action={close(() => e.beginEdit(i))} />
      )}
      <Row icon={I.Copy} label="Копировать" keys="Ctrl C" action={close(() => e.copy())} />
      {!e.viewer && (
        <>
          {!locked && <Row icon={I.Cut} label="Вырезать" keys="Ctrl X" action={close(() => e.copy(true))} />}
          <Row icon={I.CopyPlus} label="Дублировать" keys="Ctrl D" action={close(() => e.replicate())} />
          <Sep />
          {a.length > 1 && !a.some(isCell) && (
            <Row
              icon={I.LayersUnion}
              label={grouped ? 'Разгруппировать' : 'Сгруппировать'}
              keys="Ctrl G"
              disabled={locked}
              action={() => e.group()}
            />
          )}
          {!locked && (
            <>
              <Row icon={I.StackForward} label="На передний план" action={() => e.order(true)} />
              <Row icon={I.StackBackward} label="На задний план" action={() => e.order(false)} />
            </>
          )}
          <Row
            icon={locked ? I.LockOpen : I.Lock}
            label={locked ? 'Разблокировать' : 'Заблокировать'}
            action={close(() => e.patch({ locked: !locked }, true))}
          />
          {i && !locked && (
            <Row
              icon={I.Link}
              label={i.link ? 'Изменить ссылку' : 'Добавить ссылку'}
              action={() => e.showModal('link', i.id)}
            />
          )}
          {i?.kind === 'note' && (
            <Row icon={I.TextSize} label="Авторазмер текста" action={close(() => e.patch({ size: 0 }))} />
          )}
          <Row
            icon={I.LayoutBoardSplit}
            label="Сохранить как шаблон"
            action={() => e.showModal('saveTemplate')}
          />
        </>
      )}
      <Row icon={I.Download} label="Скачать выделение" action={() => e.showModal('export', 'selection')} />
      {!e.viewer && !locked && (
        <>
          <Sep />
          <Row
            icon={I.Trash}
            label="Удалить"
            keys="Del"
            className="danger"
            action={close(() => e.removeSelected())}
          />
        </>
      )}
    </>
  )
}
function Options({ e, i }: { e: Editor; i?: Item }) {
  const name = e.sub
  if (!name) return null
  let body = null,
    width = 208
  if (name === 'operations') {
    body = <Operations e={e} />
    width = 251
  } else if (i)
    switch (name) {
      case 'style':
        body = <StrokeOptions e={e} item={i} />
        break
      case 'font':
        body = fonts.map((f) => (
          <Row
            key={f}
            label={f}
            style={{ fontFamily: fontFamily(f), fontSize: f === 'Caveat' ? 20 : 15 }}
            active={(i.font || 'Open Sans') === f}
            action={() => {
              e.patch({ font: f })
              e.updateTools({ font: f })
              e.hideMenus()
            }}
          />
        ))
        break
      case 'ink':
      case 'color':
      case 'fill': {
        const paper = name === 'fill' && i.kind === 'note'
        body = (
          <Palette
            e={e}
            value={i[name]}
            clear={name === 'fill' && !paper}
            palette={paper ? papers : colors}
            action={(v) => {
              const update: Partial<Item> = {
                [name]: v === 'transparent' && i.kind === 'text' ? undefined : v,
              }
              if (name === 'fill' && ['shape', 'note', 'mind'].includes(i.kind)) update.ink = readable(v)
              e.patch(update)
              e.hideMenus()
            }}
          />
        )
        break
      }
      case 'align':
        body = (
          <div className="bar grouped">
            {[I.AlignLeft, I.AlignCenter, I.AlignRight].map((Icon, n) => {
              const v = (['left', 'center', 'right'] as const)[n]
              return (
                <Btn
                  key={v}
                  label={['По левому краю', 'По центру', 'По правому краю'][n]}
                  icon={Icon}
                  active={textLayout(i).align === v}
                  action={() => {
                    e.patch({ align: v })
                    e.hideMenus()
                  }}
                />
              )
            })}
          </div>
        )
        width = 158
        break
      case 'opacity':
        body = (
          <Range
            label="Непрозрачность"
            min={5}
            value={Math.round(100 * (i.opacity ?? 1))}
            suffix="%"
            max={100}
            change={(v) => e.patch({ opacity: v / 100 })}
          />
        )
        break
      case 'start':
      case 'end':
        body = <Tips e={e} side={name} item={i} />
        break
      case 'curve':
        body = <CurveOptions e={e} item={i} />
        width = 158
        break
      case 'shape':
        width = 241
        body = (
          <div className="shape-grid" style={{ gridTemplateColumns: 'repeat(5,40px)' }}>
            {shapes.map((s, n) => (
              <Btn
                key={s}
                icon={shapeIcons[n]}
                label={shapeNames[n]}
                active={s === i.shape}
                action={() => {
                  e.patch({ shape: s })
                  e.hideMenus()
                }}
              />
            ))}
          </div>
        )
        break
    }
  return body ? (
    <Popup
      x={e.pickerAnchor.x}
      y={e.pickerAnchor.y}
      label="Параметры выделения"
      className="options"
      align="center"
      keep
      width={width}
    >
      {body}
    </Popup>
  ) : null
}
export function Selection({ e }: { e: Editor }) {
  const ref = useRef<HTMLDivElement>(null)
  const active = e.active,
    i = e.focus
  const box = union(active),
    top = e.project(box),
    right = e.project(offset(box, box.w, box.h))
  const visible = right.x >= 0 && right.y >= 0 && top.x <= e.width && top.y <= e.height
  const side = e.dock && !e.isSmall ? 330 : 0
  const upper = e.isSmall ? 66 : 8
  const allowed = Math.max(150, e.width - side - (e.isSmall ? 16 : 72))
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const action = () => {
      const x = clamp(
        (top.x + right.x) / 2 - el.offsetWidth / 2,
        e.isSmall ? 8 : 65,
        e.width - side - el.offsetWidth - 8,
      )
      const minY = e.isSmall || x < 520 || x + el.offsetWidth > e.width - 310 ? 68 : upper
      const ay = top.y - 70
      let y = ay >= minY ? ay : right.y + 20
      if (y + 50 > e.height - (e.isSmall ? 76 : 12)) y = minY
      el.style.left = Math.round(x) + 'px'
      el.style.top = Math.round(y) + 'px'
    }
    action()
    const o = new ResizeObserver(action)
    o.observe(el)
    return () => o.disconnect()
  })
  if (
    !active.length ||
    !visible ||
    e.interaction.moving ||
    e.panel === 'context' ||
    e.activeEmbed ||
    e.tool !== 'select' ||
    (e.dock && e.isSmall)
  )
    return null
  const locked = active.some((v) => v.locked)
  const format = i && editable(i) && i.kind !== 'line'
  const sub = (id: string) => (el: HTMLElement) => e.dropdown(id, el)
  const editText = () => {
    if (i) e.beginEdit(i)
  }
  const align = i ? textLayout(i).align : 'left'
  const controls =
    i && interactive(i) ? (
      <WidgetControls e={e} item={i} />
    ) : (
      <>
        {singleTable(active) && !e.edit && <TableControls e={e} />}
        {i && isPaper(i) && (
          <Btn
            label="Название документа"
            icon={I.FileText}
            action={() => e.showModal('widget-document', i.id)}
          />
        )}
        {i && i.kind === 'shape' && !isCell(i) && !isPaper(i) && (
          <Btn label="Заменить фигуру" icon={shapeIcons[shapes.indexOf(i.shape!)]} action={sub('shape')} />
        )}
        {i?.kind === 'note' && <Btn label="Изменить текст стикера" icon={I.Note} action={editText} />}
        {i &&
          ['shape', 'text', 'note', 'mind', 'card', 'frame', 'column'].includes(i.kind) &&
          i.kind !== 'text' &&
          !isPaper(i) && <ColorButton e={e} i={i} field="fill" label="Цвет заливки" />}
        {i && !isPaper(i) && ['shape', 'pen', 'marker', 'mind', 'card', 'column'].includes(i.kind) && (
          <ColorButton e={e} i={i} field="color" label={isInk(i) ? 'Цвет штриха' : 'Цвет контура'} />
        )}
        {i && !isPaper(i) && ['shape', 'pen', 'marker'].includes(i.kind) && (
          <Btn icon={I.LineHeight} label="Толщина и стиль" action={sub('style')} />
        )}
        {i?.kind === 'line' && (
          <>
            <Btn
              label="Начало линии"
              icon={tipIcons[i.start || 'none']}
              className="flip"
              action={sub('start')}
            />
            <Btn
              label="Развернуть линию"
              icon={I.Refresh}
              action={() => e.patch({ start: i.end || 'none', end: i.start || 'none' })}
            />
            <Btn label="Конец линии" icon={tipIcons[i.end || 'none']} action={sub('end')} />
            <ColorButton e={e} i={i} field="color" label="Цвет линии" />
            <Btn label="Толщина и стиль" icon={I.LineHeight} action={sub('style')} />
            <Btn
              label="Изгиб линии"
              icon={i.curve === 'curve' ? I.VectorBezier : i.curve === 'elbow' ? I.ArrowElbowRight : I.Line}
              action={sub('curve')}
            />
            <Btn label="Подпись линии" icon={I.TextPlus} action={editText} />
          </>
        )}
        {i?.kind === 'card' && (
          <>
            <Btn
              label={i.done ? 'Вернуть в работу' : 'Отметить выполненной'}
              icon={I.SquareCheck}
              active={!!i.done}
              action={() => e.patch({ done: !i.done })}
            />
            <Btn label="Метка и исполнитель" icon={I.Tag} action={() => e.showModal('details', i.id)} />
          </>
        )}
        {i?.kind === 'mind' && (
          <Btn label="Добавить ветку" icon={I.CirclePlus} keys="Tab" action={() => e.mindChild(i)} />
        )}
        {i?.kind === 'column' && (
          <Btn
            label="Новая карточка"
            icon={I.Plus}
            action={() => {
              const last = e.items
                .filter(
                  (c) => c.kind === 'card' && c.x >= i.x && c.x < i.x + i.w && c.y >= i.y && c.y < i.y + i.h,
                )
                .map((c) => c.y + c.h + 14)
              const y = Math.max(i.y + 64, ...last)
              if (y + 135 > i.y + i.h) e.patch({ h: y - i.y + 145 })
              e.beginEdit(e.create('card', { x: i.x + 12, y, w: Math.max(120, i.w - 24), h: 116 }), true)
            }}
          />
        )}
        {i && format && (
          <>
            {(['text', 'note', 'frame', 'mind'].includes(i.kind) || isPaper(i) || isCell(i)) && (
              <Btn label="Шрифт" className={i.kind === 'text' ? 'font-name' : ''} action={sub('font')}>
                {i.kind === 'text' ? (
                  <>
                    {i.font || 'Open Sans'}
                    <I.ChevronDown />
                  </>
                ) : (
                  <I.Typography />
                )}
              </Btn>
            )}
            <Size e={e} i={i} />
            <Btn
              label="Полужирный"
              icon={I.Bold}
              active={!!i.bold}
              action={() => e.patch({ bold: !i.bold })}
            />
            <Btn
              label="Курсив"
              icon={I.Italic}
              active={!!i.italic}
              action={() => e.patch({ italic: !i.italic })}
            />
            <Btn
              label="Выравнивание"
              icon={align === 'left' ? I.AlignLeft : align === 'right' ? I.AlignRight : I.AlignCenter}
              action={sub('align')}
            />
            {(['text', 'note', 'card'].includes(i.kind) || isPaper(i)) && (
              <Btn
                label="Список"
                icon={I.List}
                active={!!i.bullet}
                action={() => e.patch({ bullet: !i.bullet })}
              />
            )}
            <ColorButton e={e} i={i} field="ink" label="Цвет текста" />
            {i.kind === 'text' && <ColorButton e={e} i={i} field="fill" label="Фон текста" />}
          </>
        )}
        {i?.kind === 'embed' && (
          <Btn
            label="Открыть на доске"
            icon={I.Browser}
            action={() => {
              e.activeEmbed = i.id
              e.notify()
            }}
          />
        )}
        {i && i.kind !== 'line' && (
          <>
            <Btn label="Непрозрачность" icon={I.DropletHalf2} action={sub('opacity')} />
            <Btn label="Ссылка" icon={I.Link} active={!!i.link} action={() => e.showModal('link', i.id)} />
          </>
        )}
        {!i && (
          <>
            {!active.some(isCell) && (
              <Btn
                label={active[0]?.group ? 'Разгруппировать' : 'Сгруппировать'}
                icon={I.LayersUnion}
                action={() => e.group()}
              />
            )}
            <Btn label="Дублировать" icon={I.CopyPlus} action={() => e.replicate()} />
            <Btn label="Удалить" icon={I.Trash} action={() => e.removeSelected()} />
          </>
        )}
      </>
    )
  return (
    <>
      <div
        className="float selection"
        ref={ref}
        style={{ maxWidth: allowed }}
        role="toolbar"
        aria-label="Редактирование"
        data-popup
      >
        <div className="format-scroll">
          {e.viewer ? (
            <Btn label="Скачать" icon={I.Download} action={() => e.showModal('export', 'selection')} />
          ) : locked ? (
            <Btn label="Разблокировать" icon={I.Lock} action={() => e.patch({ locked: false }, true)}>
              Разблокировать
            </Btn>
          ) : (
            controls
          )}
          {i?.link && (
            <Btn
              label="Перейти по ссылке"
              icon={I.ExternalLink}
              action={() => window.open(i.link, '_blank', 'noopener,noreferrer')}
            />
          )}
          {i?.kind === 'embed' && (
            <Btn
              label="Открыть отдельно"
              icon={I.ExternalLink}
              action={() => window.open(i.src, '_blank', 'noopener,noreferrer')}
            />
          )}
        </div>
        <Btn label="Ещё действия" icon={I.Dots} active={e.sub === 'operations'} action={sub('operations')} />
      </div>
      {i?.kind === 'mind' &&
        !e.viewer &&
        !locked &&
        !e.edit &&
        [1, -1].map((side) => {
          const p = e.project({ x: i.x + (side === 1 ? i.w : 0), y: i.y + i.h / 2 })
          return (
            <Btn
              className="branch"
              key={side}
              style={{ left: p.x + side * 22 - 12, top: p.y - 12 }}
              label={side > 0 ? 'Ветка справа' : 'Ветка слева'}
              icon={I.Plus}
              action={() => e.mindChild(i, false, side)}
            />
          )
        })}
      <Options e={e} i={i} />
    </>
  )
}
