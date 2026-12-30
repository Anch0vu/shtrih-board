import { useState } from 'react'
import type { Editor } from '../board/editor.ts'
import type { Item, Shape } from '../board/model.ts'
import {
  defaultGraph,
  diceValues,
  ensureVisible,
  entries,
  faces,
  insertion,
  insertDiagram,
  insertPaper,
  insertSticker,
  insertTable,
  play,
  putWidget,
  rollValues,
  tableEdit,
} from '../board/widgets.ts'
import { Btn, Row, Popup, Dialog, Sep } from './Common.tsx'
import * as I from './icons.ts'
import './widgets.css'

type Props = { e: Editor }
export function ExtraTools({ e, menu = false }: Props & { menu?: boolean }) {
  const Button = menu ? Row : Btn
  const panel = (name: string) => (element: HTMLButtonElement) => {
    if (menu) {
      e.panel = name
      e.notify()
    } else e.toggle(name, element)
  }
  return (
    <>
      <Button icon={I.Table} label="Таблица" active={e.panel === 'table'} action={panel('table')} popup />
      <Button icon={I.FileText} label="Документ" action={() => insertPaper(e)} />
      <Button
        icon={I.Sticker}
        label="Стикеры и эмодзи"
        active={e.panel === 'emoji'}
        action={panel('emoji')}
        popup
      />
      <Button icon={I.Schema} label="Редактор диаграмм" action={() => e.showModal('widget-diagram')} />
      <Button icon={I.Dice} label="Кубики" action={() => putWidget(e, 'dice', rollValues(2))} />
      <Button icon={I.Wheel} label="Колесо фортуны" action={() => e.showModal('widget-wheel')} />
      <Button icon={I.Cards} label="Флип-карточка" action={() => e.showModal('widget-flash')} />
    </>
  )
}
function TablePicker({ e }: Props) {
  const [[cols, rows], set] = useState([3, 3])
  return (
    <>
      <div className="widget-heading">
        <span>Таблица</span>
        <strong aria-live="polite">
          {cols} × {rows}
        </strong>
      </div>
      <div className="table-picker">
        {Array.from({ length: 64 }, (_, k) => {
          const col = (k % 8) + 1,
            row = Math.floor(k / 8) + 1
          const choose = () => set([col, row])
          return (
            <button
              type="button"
              aria-label={'Таблица ' + col + ' × ' + row}
              key={k}
              className={col <= cols && row <= rows ? 'on' : ''}
              onPointerEnter={choose}
              onFocus={choose}
              onClick={() => insertTable(e, col, row)}
            />
          )
        })}
      </div>
      <button className="secondary" onClick={() => insertTable(e, cols, rows)}>
        Вставить таблицу
      </button>
    </>
  )
}
const symbols = [
  '👍',
  '👏',
  '🙌',
  '✌️',
  '👋',
  '🤝',
  '🙂',
  '😄',
  '😍',
  '🥳',
  '😎',
  '🤔',
  '😮',
  '😅',
  '😢',
  '😴',
  '🤩',
  '😇',
  '❤️',
  '🧡',
  '💛',
  '💚',
  '💙',
  '💜',
  '🎉',
  '💡',
  '🔥',
  '🏆',
  '🎯',
  '🚀',
  '✅',
  '❌',
  '❓',
  '⚠️',
  '📌',
  '⭐',
  '📚',
  '✏️',
  '⏰',
  '🍎',
  '🌈',
  '☀️',
]
const pictures: [Shape, string, I.TablerIcon, string][] = [
  ['heart', 'Сердце', I.Heart, '#f96184'],
  ['star', 'Звезда', I.Star, '#ffb632'],
  ['cloud', 'Облако', I.Cloud, '#89c2fe'],
  ['blockArrow', 'Стрелка', I.ArrowBigRight, '#36c290'],
  ['bubble', 'Реплика', I.Message, '#c7a8fc'],
  ['hexagon', 'Шестиугольник', I.Hexagon, '#f58c54'],
]
function StickerPicker({ e }: Props) {
  function sticker(shape: Shape, fill: string) {
    e.choose('select')
    const d = 110 / Math.max(0.1, e.z)
    const item = e.create('shape', insertion(e, d, d), {
      name: 'sht:sticker',
      shape,
      fill,
      color: '#ffffff',
      ink: '#28283b',
      stroke: 4 / Math.max(0.1, e.z),
    })
    e.addItems([item])
    ensureVisible(e, [item])
  }
  return (
    <>
      <div className="widget-heading">Графические стикеры</div>
      <div className="sticker-picker">
        {pictures.map(([shape, name, Icon, fill]) => (
          <button
            type="button"
            aria-label={name}
            data-tip={name}
            key={shape}
            onClick={() => sticker(shape, fill)}
          >
            <Icon style={{ fill, color: fill }} />
          </button>
        ))}
      </div>
      <Sep />
      <div className="widget-heading">Эмодзи</div>
      <div className="sticker-picker">
        {symbols.map((s) => (
          <button type="button" key={s} onClick={() => insertSticker(e, s)}>
            {s}
          </button>
        ))}
      </div>
    </>
  )
}
export function ExtraPopup({ e }: Props) {
  if (e.panel !== 'table' && e.panel !== 'emoji') return null
  const table = e.panel === 'table'
  const loc = e.isSmall
    ? { x: e.width / 2, y: e.height - 74, align: 'center' as const, above: true }
    : e.popupAnchor
  return (
    <Popup
      {...loc}
      width={table ? 246 : 268}
      label={table ? 'Таблица' : 'Стикеры и эмодзи'}
      className="extra-pop"
    >
      {table ? <TablePicker e={e} /> : <StickerPicker e={e} />}
    </Popup>
  )
}
export function TableControls({ e }: Props) {
  return (
    <>
      <Btn icon={I.RowInsertBottom} label="Добавить строку" action={() => tableEdit(e, 'row')} />
      <Btn icon={I.ColumnInsertRight} label="Добавить столбец" action={() => tableEdit(e, 'column')} />
      <Btn icon={I.RowRemove} label="Убрать последнюю строку" action={() => tableEdit(e, 'row', true)} />
      <Btn
        icon={I.ColumnRemove}
        label="Убрать последний столбец"
        action={() => tableEdit(e, 'column', true)}
      />
      <Sep vertical />
    </>
  )
}
export function WidgetControls({ e, item }: Props & { item: Item }) {
  const isDice = item.name === 'sht:dice',
    wheel = item.name === 'sht:wheel'
  const action = isDice ? 'Бросить кубики' : wheel ? 'Крутить колесо' : 'Перевернуть карточку'
  return (
    <>
      <Btn
        icon={isDice ? I.Dice : wheel ? I.Wheel : I.FlipHorizontal}
        label={action}
        className="widget-cta"
        action={() => play(e, item)}
      >
        {isDice ? 'Бросить' : wheel ? 'Крутить' : 'Перевернуть'}
      </Btn>
      {isDice ? (
        <select
          className="dice-count"
          aria-label="Количество кубиков"
          value={diceValues(item).length}
          onChange={(ev) => play(e, item, Number(ev.target.value))}
        >
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      ) : (
        <Btn
          icon={I.Pencil}
          label={wheel ? 'Изменить варианты' : 'Изменить карточку'}
          action={() => e.showModal(wheel ? 'widget-wheel' : 'widget-flash', item.id)}
        />
      )}
      <Sep vertical />
      <Btn icon={I.CopyPlus} label="Дублировать" action={() => e.replicate()} />
      <Btn icon={I.Trash} label="Удалить" action={() => e.removeSelected()} />
    </>
  )
}
export function WidgetDialog({ e }: Props) {
  const item = e.item(e.modalTarget)
  const wheel = e.modal === 'widget-wheel',
    graph = e.modal === 'widget-diagram',
    paper = e.modal === 'widget-document'
  const [first, second] = item ? faces(item) : []
  const [value, setValue] = useState(
    paper
      ? item?.tag || 'Документ'
      : graph
        ? defaultGraph
        : wheel
          ? item?.text || '1\n2\n3\n4\n5\n6'
          : first || '',
  )
  const [answer, setAnswer] = useState(second || '')
  const [error, setError] = useState('')
  const people = [e.room.me, ...e.room.peers.values()].map((p) => p.name)
  const title = paper
    ? 'Название документа'
    : graph
      ? 'Редактор диаграмм'
      : wheel
        ? 'Колесо фортуны'
        : 'Флип-карточка'
  const save = () => {
    if (!e.canEdit || (e.modalTarget && (!item || item.locked))) {
      setError('Этот объект больше нельзя изменить.')
      return
    }
    if (!value.trim()) {
      setError('Заполните поле.')
      return
    }
    if (paper && item) {
      e.room.commit([{ ...item, tag: value.trim() }])
    } else if (graph) {
      try {
        insertDiagram(e, value)
      } catch (err) {
        setError((err as Error).message)
        return
      }
    } else if (wheel) {
      const options = entries(value)
      if (options.length < 2 || options.length > 24 || options.some((v) => v.length > 48)) {
        setError('Нужно от 2 до 24 вариантов, до 48 знаков в каждом.')
        return
      }
      putWidget(e, 'wheel', options.join('\n'), item)
    } else {
      if (!answer.trim()) {
        setError('Добавьте ответ на обратной стороне.')
        return
      }
      const clean = (s: string) => s.replaceAll('\f', ' ').trim()
      putWidget(e, 'flash', clean(value) + '\f' + clean(answer), item)
    }
    e.closeModal()
  }
  return (
    <Dialog e={e} title={title}>
      <form
        className="widget-form"
        onSubmit={(ev) => {
          ev.preventDefault()
          save()
        }}
      >
        {graph ? (
          <p className="subtitle">
            Каждая строка задаёт связь. Разделите названия блоков стрелкой → или набирайте -&gt;. Блоки можно
            двигать и редактировать на доске.
          </p>
        ) : wheel ? (
          <p className="subtitle">Каждый вариант с новой строки. Результат вращения увидят все участники.</p>
        ) : !paper ? (
          <p className="subtitle">Дважды нажмите на карточку, чтобы показать ответ всей группе.</p>
        ) : null}
        <label className="field">
          {paper ? 'Название' : graph ? 'Блоки и связи' : wheel ? 'Варианты' : 'Вопрос'}
          {paper ? (
            <input
              value={value}
              data-first
              maxLength={90}
              required
              onChange={(ev) => setValue(ev.target.value)}
            />
          ) : (
            <textarea
              data-first
              value={value}
              rows={graph ? 6 : wheel ? 7 : 3}
              maxLength={graph ? 4200 : wheel ? 1400 : 450}
              placeholder={
                graph ? 'Начало → Конец' : wheel ? 'Участники или задания' : 'Что нужно вспомнить?'
              }
              required
              onChange={(ev) => {
                setError('')
                setValue(ev.target.value)
              }}
            />
          )}
        </label>
        {wheel && (
          <button
            type="button"
            className="secondary"
            disabled={people.length < 2 || people.length > 24}
            onClick={() => {
              setValue(people.join('\n'))
              setError('')
            }}
          >
            <I.UserPlus />
            Подставить участников ({people.length})
          </button>
        )}
        {!wheel && !graph && !paper && (
          <label className="field">
            Ответ
            <textarea
              value={answer}
              rows={3}
              maxLength={450}
              required
              placeholder="Обратная сторона"
              onChange={(ev) => {
                setError('')
                setAnswer(ev.target.value)
              }}
            />
          </label>
        )}
        {error && (
          <p role="alert" className="danger">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="button" className="secondary" onClick={() => e.closeModal()}>
            Отмена
          </button>
          <button type="submit" className="primary">
            {item ? 'Сохранить' : graph ? 'Создать схему' : 'Добавить на доску'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
