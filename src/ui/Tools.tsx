import type { Editor } from '../board/editor.ts'
import type { Item, Tip, Tool } from '../board/model.ts'
import { shapes, shapeNames, papers } from '../board/model.ts'
import { frameFormats } from '../board/editor.ts'
import { around, offset, center } from '../board/geometry.ts'
import { Btn, Row, Sep, Popup, Palette, Range } from './Common.tsx'
import * as I from './icons.ts'
import { linePoints, lineItem } from '../board/geometry.ts'
import { applyTemplate, templates } from '../board/templates.ts'
import { ExtraTools, ExtraPopup } from './Widgets.tsx'
export const shapeIcons = [
  I.Square,
  I.SquareRounded,
  I.Circle,
  I.Triangle,
  I.SquareRotated,
  I.Message,
  I.Rectangle,
  I.Star,
  I.ArrowBigRight,
  I.Hexagon,
  I.Pentagon,
  I.Polygon,
  I.Heart,
  I.Cloud,
  I.Database,
  I.Plus,
  I.Octagon,
  I.Triangle,
]
export const tipIcons = { none: I.Minus, arrow: I.ArrowRight, circle: I.Point, bar: I.SeparatorVertical }
const penIcons = { pen: I.Pencil, marker: I.Highlight, erase: I.Eraser }
const penLabels = { pen: 'Карандаш', marker: 'Маркер', erase: 'Ластик' }
function penTool(t: Tool) {
  return t === 'marker' || t === 'erase' ? t : 'pen'
}
export function Tools({ e }: { e: Editor }) {
  const t = e.tool,
    p = penTool(t),
    s = e.tools
  const on = (panel: string, tool: Tool) => (el: HTMLElement) => e.toggle(panel, el, tool)
  const isPen = ['pen', 'marker', 'erase'].includes(t)
  const isPanel = (name: string) => e.panel === name
  const split = <Sep />
  const strokeIcon =
    s.curve === 'curve'
      ? I.VectorBezier
      : s.curve === 'elbow'
        ? I.ArrowElbowRight
        : s.end === 'none'
          ? I.Line
          : I.ArrowUpRight
  return (
    <div
      className={'float tools' + (e.height >= 866 && !e.isSmall && !e.viewer ? ' extended' : '')}
      aria-label="Инструменты"
      role="toolbar"
    >
      <Btn
        label="Выделение"
        keys="V"
        icon={I.Pointer2}
        active={t === 'select'}
        action={() => e.choose('select')}
      />
      <Btn
        label="Рука"
        keys="H"
        icon={I.HandStop}
        active={t === 'pan' || e.interaction.space}
        action={() => e.choose('pan')}
      />
      {!e.viewer && (
        <>
          {split}
          <Btn
            label="Рисование"
            keys="P"
            icon={isPen ? penIcons[p] : I.Pencil}
            active={isPen}
            action={on('pen', p)}
            popup
            expanded={isPanel('pen')}
          >
            {isPen && p !== 'erase' && <span className="pen-color" style={{ background: s[p] }} />}
          </Btn>
          <Btn
            label="Шаблоны"
            icon={I.LayoutBoardSplit}
            active={e.modal === 'templates'}
            action={() => e.showModal('templates')}
          />
          <Btn
            label="Текст"
            keys="T"
            icon={I.LetterT}
            active={t === 'text'}
            action={() => e.choose('text')}
          />
          <Btn
            label="Стикер"
            keys="N"
            icon={I.Note}
            active={t === 'note'}
            action={on('note', 'note')}
            popup
            expanded={isPanel('note')}
          />
          <Btn
            label="Карточка"
            keys="K"
            icon={I.CreditCard}
            active={t === 'card'}
            action={() => e.choose('card')}
          />
          <Btn
            label="Канбан"
            icon={I.LayoutKanban}
            active={isPanel('kanban')}
            action={(el) => e.toggle('kanban', el)}
            popup
          />
          <Btn
            label="Фигуры"
            keys="R"
            icon={t === 'shape' ? shapeIcons[shapes.indexOf(s.shape)] : I.TriangleSquareCircle}
            active={t === 'shape'}
            action={on('shape', 'shape')}
            popup
            expanded={isPanel('shape') || isPanel('allShapes')}
          />
          <Btn
            label="Линия и стрелка"
            keys="L / A"
            icon={strokeIcon}
            active={t === 'line'}
            action={on('line', 'line')}
            popup
            expanded={isPanel('line')}
          />
          <Btn
            label="Фрейм"
            keys="F"
            icon={I.Frame}
            active={t === 'frame'}
            action={on('frame', 'frame')}
            popup
            expanded={isPanel('frame')}
          />
          <Btn label="Загрузить файл" keys="I" icon={I.Upload} action={() => e.upload()} />
          <Btn label="Встроить iFrame" icon={I.Code} action={() => e.showModal('embed')} />
          <Btn
            label="Интеллект-карта"
            keys="D"
            icon={I.TopologyStar3}
            active={t === 'mind'}
            action={() => e.choose('mind')}
          />
          {e.height >= 866 && !e.isSmall && <ExtraTools e={e} />}
          {split}
          <Btn
            label="Ещё инструменты"
            icon={I.Plus}
            active={isPanel('more') || t === 'laser'}
            action={(el) => e.toggle('more', el)}
            popup
          />
        </>
      )}
    </div>
  )
}
export function StrokeOptions({ e, item }: { e: Editor; item?: Item }) {
  const t = e.tools
  const line = (item?.kind || e.tool) === 'line'
  const color = item?.color || (line ? t.line : t.shapeLine),
    stroke = item?.stroke ?? (line ? t.lineSize : t.stroke)
  return (
    <>
      <Range
        value={stroke}
        max={item?.kind === 'marker' ? 100 : item?.kind === 'pen' ? 48 : 32}
        color={color}
        min={item && item.kind === 'shape' ? 0 : 1}
        change={(v) =>
          item ? e.patch({ stroke: v }) : e.updateTools(line ? { lineSize: v } : { stroke: v })
        }
      />
      {item && (
        <div className="bar grouped">
          {([I.Minus, I.LineDashed, I.LineDotted] as const).map((icon, i) => {
            const dash = (['solid', 'dash', 'dot'] as const)[i]
            return (
              <Btn
                key={dash}
                icon={icon}
                label={['Сплошная', 'Пунктирная', 'Точечная'][i]}
                active={(item.dash || 'solid') === dash}
                action={() => e.patch({ dash })}
              />
            )
          })}
        </div>
      )}
      <Palette
        e={e}
        value={color}
        action={(v) => (item ? e.patch({ color: v }) : e.updateTools(line ? { line: v } : { shapeLine: v }))}
      />
    </>
  )
}
export function Tips({ e, item, side }: { e: Editor; item?: Item; side: 'start' | 'end' }) {
  const value = item ? item[side] || 'none' : e.tools[side]
  return (
    <div className="bar grouped">
      {(Object.keys(tipIcons) as Tip[]).map((tip, k) => (
        <Btn
          key={tip}
          label={['Без наконечника', 'Стрелка', 'Круг', 'Черта'][k]}
          className={side === 'start' ? 'flip' : ''}
          icon={tipIcons[tip]}
          active={tip === value}
          action={() => {
            if (item) e.patch({ [side]: tip })
            else e.updateTools({ [side]: tip })
            e.sub = ''
            e.notify()
          }}
        />
      ))}
    </div>
  )
}
export function CurveOptions({ e, item }: { e: Editor; item?: Item }) {
  const v = item?.curve || (!item && e.tools.curve) || 'straight'
  return (
    <div className="bar grouped">
      {([I.Line, I.ArrowElbowRight, I.VectorBezier] as const).map((icon, k) => {
        const curve = (['straight', 'elbow', 'curve'] as const)[k]
        return (
          <Btn
            label={['Прямая', 'Ломаная', 'Кривая'][k]}
            key={curve}
            active={v === curve}
            icon={icon}
            action={() => {
              if (item) {
                const [a, b] = linePoints(item)
                const next = lineItem(
                  { ...item, curve },
                  a,
                  b,
                  curve === 'curve'
                    ? offset(center(item), (b.y - a.y) * 0.17, (a.x - b.x) * 0.17)
                    : undefined,
                )
                e.patch(next)
              } else e.updateTools({ curve })
              e.sub = ''
              e.notify()
            }}
          />
        )
      })}
    </div>
  )
}
export function ToolPopup({ e }: { e: Editor }) {
  const s = e.tools,
    p = penTool(e.tool)
  const anchor = e.popupAnchor
  const at = e.isSmall
    ? { x: e.width / 2, y: e.height - 74, align: 'center' as const, above: true }
    : { x: anchor.x, y: anchor.y }
  const loc = { ...at, className: 'toolpop' }
  if (e.panel === 'pen') {
    const color = p === 'marker' ? s.marker : s.pen
    const width = p === 'marker' ? s.markerSize : p === 'erase' ? s.eraserSize : s.penSize
    return (
      <Popup {...loc} width={208} label="Рисование">
        <div className="bar pentabs">
          {(['pen', 'marker', 'erase'] as const).map((name, k) => (
            <Btn
              key={name}
              icon={penIcons[name]}
              label={penLabels[name]}
              keys={['P', 'M', 'E'][k]}
              active={p === name}
              action={() => {
                e.tool = name
                e.invalidate()
              }}
            />
          ))}
        </div>
        <Range
          label={p === 'erase' ? 'Размер' : 'Толщина'}
          min={p === 'erase' ? 6 : 1}
          value={width}
          max={p === 'pen' ? 48 : 100}
          color={p === 'erase' ? '#747f93' : color}
          change={(v) =>
            e.updateTools({ [p === 'marker' ? 'markerSize' : p === 'erase' ? 'eraserSize' : 'penSize']: v })
          }
        />
        {p === 'erase' ? (
          <>
            <Row
              label="Весь штрих"
              active={s.eraseMode === 'whole'}
              icon={I.Eraser}
              action={() => e.updateTools({ eraseMode: 'whole' })}
            />
            <Row
              label="Только часть"
              active={s.eraseMode === 'part'}
              icon={I.EraserOff}
              action={() => e.updateTools({ eraseMode: 'part' })}
            />
          </>
        ) : (
          <Palette e={e} value={color} action={(v) => e.updateTools({ [p]: v })} />
        )}
      </Popup>
    )
  }
  if (e.panel === 'note')
    return (
      <Popup {...loc} width={176} label="Стикеры">
        <Palette
          e={e}
          value={s.note}
          columns={5}
          palette={papers}
          action={(v) => e.updateTools({ note: v })}
        />
        <button
          className={'secondary stack' + (e.multiNote ? ' active' : '')}
          onClick={() => {
            e.multiNote = !e.multiNote
            e.notify()
          }}
          data-tip="Продолжать добавлять стикеры"
        >
          <I.Stack2 />
          Стопка{e.multiNote && <I.Check />}
        </button>
      </Popup>
    )
  if (e.panel === 'shape' || e.panel === 'allShapes') {
    const all = e.panel === 'allShapes'
    return (
      <Popup {...loc} width={all ? 236 : 138} className="shape-pop" label="Фигуры">
        <div className="shape-grid" style={{ gridTemplateColumns: 'repeat(' + (all ? 5 : 3) + ',40px)' }}>
          {shapes.slice(0, all ? shapes.length : 9).map((v, n) => (
            <Btn
              key={v}
              label={shapeNames[n]}
              icon={shapeIcons[n]}
              className={'shape-' + v}
              active={s.shape === v}
              action={() => {
                e.updateTools({ shape: v })
                e.hideMenus()
              }}
            />
          ))}
        </div>
        {all ? (
          <>
            <Sep />
            <div className="shape-style">
              <StrokeOptions e={e} />
            </div>
          </>
        ) : (
          <button
            className="secondary"
            onClick={() => {
              e.panel = 'allShapes'
              e.notify()
            }}
          >
            Все фигуры
          </button>
        )}
      </Popup>
    )
  }
  if (e.panel === 'line')
    return (
      <Popup {...loc} width={208} label="Линии">
        <CurveOptions e={e} />
        <Sep />
        <div className="caption">Начало</div>
        <Tips side="start" e={e} />
        <div className="caption">Конец</div>
        <Tips side="end" e={e} />
        <StrokeOptions e={e} />
      </Popup>
    )
  if (e.panel === 'frame')
    return (
      <Popup {...loc} width={160} label="Фрейм">
        <button
          className={'frame-guide' + (s.frame === 0 ? ' current' : '')}
          onClick={() => {
            e.updateTools({ frame: 0 })
            e.hideMenus()
          }}
        >
          Начертите фрейм или выберите нужный формат
        </button>
        {frameFormats.slice(1).map((f, n) => (
          <Row
            key={f.name}
            label={f.name}
            icon={[I.File, I.File, I.Rectangle, I.Rectangle, I.Square][n]}
            active={s.frame === n + 1}
            action={() => {
              e.updateTools({ frame: n + 1 })
              e.hideMenus()
              e.addAt('frame', e.insertPoint)
            }}
          />
        ))}
      </Popup>
    )
  if (e.panel === 'kanban')
    return (
      <Popup {...loc} width={236}>
        <Row
          icon={I.LayoutKanban}
          label="Доска с задачами"
          action={() => applyTemplate(e, templates.find((t) => t.id === 'kanban')!)}
        />
        <Row
          icon={I.Columns3}
          label="Пустые колонки"
          action={() => applyTemplate(e, templates.find((t) => t.id === 'blank')!)}
        />
        <Row
          icon={I.Plus}
          label="Добавить колонку"
          action={() => {
            e.hideMenus()
            e.beginEdit(e.create('column', around(e.insertPoint, 280, 470), { text: 'Новый раздел' }), true)
          }}
        />
      </Popup>
    )
  if (e.panel === 'more')
    return (
      <Popup {...loc} width={276} label="Ещё инструменты">
        {(e.height < 866 || e.isSmall) && (
          <>
            <ExtraTools e={e} menu />
            <Sep />
          </>
        )}
        <Row icon={I.PointerBolt} label="Лазерная указка" keys="Q" action={() => e.choose('laser')} />
        <Row icon={I.Eraser} label="Ластик" keys="E" action={() => e.choose('erase')} />
        <Row icon={I.Photo} label="Картинка или PDF" keys="I" action={() => e.upload()} />
        <Row icon={I.FileExport} label="Скачать доску" action={() => e.showModal('export')} />
        <Sep />
        <Row
          icon={I.Magnet}
          label="По узлам сетки"
          active={s.snap}
          action={() => e.updateTools({ snap: !s.snap })}
        >
          {s.snap && <I.Check />}
        </Row>
        <Row
          icon={I.HandFinger}
          label="Рисовать только пером"
          active={s.penOnly}
          action={() => e.updateTools({ penOnly: !s.penOnly })}
        >
          {s.penOnly && <I.Check />}
        </Row>
        <Row
          icon={I.Palette}
          label="Фон и сетка"
          action={() => {
            e.panel = 'grid'
            e.notify()
          }}
        />
        <Row icon={I.Keyboard} label="Горячие клавиши" action={() => e.showModal('help')} />
      </Popup>
    )
  return <ExtraPopup e={e} />
}
