import { useState, useRef } from 'react'
import { WidgetDialog } from './Widgets.tsx'
import type { ReactNode } from 'react'
import type { Editor, ExportType } from '../board/editor.ts'
import type { Page } from '../board/model.ts'
import { normalizeUrl, peerColors, isItem } from '../board/model.ts'
import { around } from '../board/geometry.ts'
import { store, read, boardURL } from '../board/sync.ts'
import { applyTemplate, templates, categories, personal, saveTemplate } from '../board/templates.ts'
import { Btn, Row, Color, Dialog, Preview } from './Common.tsx'
import * as I from './icons.ts'

function Share({ e }: { e: Editor }) {
  const [view, setView] = useState(e.viewer)
  const [done, setDone] = useState(false)
  const key = view ? e.room.viewer : e.room.key
  const ref = useRef<HTMLInputElement>(null)
  const copy = async () => {
    if (!key) return
    ref.current?.select()
    try {
      await navigator.clipboard.writeText(boardURL(key))
      setDone(true)
    } catch {
      e.notice('Скопируйте выделенную ссылку вручную')
    }
  }
  return (
    <Dialog e={e} title="Поделиться доской">
      <p className="subtitle">«{e.name}»</p>
      {!e.viewer && (
        <div className="segmented">
          <button
            className={!view ? 'selected' : ''}
            onClick={() => {
              setView(false)
              setDone(false)
            }}
          >
            <I.Pencil />
            Редактирование
          </button>
          <button
            className={view ? 'selected' : ''}
            onClick={() => {
              setView(true)
              setDone(false)
            }}
          >
            <I.Eye />
            Просмотр
          </button>
        </div>
      )}
      <p>
        {view
          ? 'По этой ссылке можно смотреть доску и чат. Рисовать и отправлять сообщения нельзя.'
          : 'Все, у кого есть эта ссылка, смогут менять доску, удалять объекты и участвовать в чате.'}
      </p>
      <input
        className="share-link"
        ref={ref}
        readOnly
        aria-label="Ссылка на доску"
        value={key ? boardURL(key) : 'Ожидаем подключения…'}
        onClick={(ev) => ev.currentTarget.select()}
      />
      <div className="actions">
        <button type="button" className="secondary" onClick={() => e.closeModal()}>
          Закрыть
        </button>
        <button type="button" className="primary" disabled={!key} onClick={copy}>
          {done ? <I.Check /> : <I.Copy />}
          {done ? 'Скопировано' : 'Скопировать ссылку'}
        </button>
      </div>
    </Dialog>
  )
}
function Export({ e }: { e: Editor }) {
  const [type, set] = useState<ExportType>('png')
  const [scope, setScope] = useState<'selection' | 'page' | 'all'>(
    e.modalTarget === 'selection' && e.active.length ? 'selection' : 'page',
  )
  const [grid, toggleGrid] = useState(false),
    [transparent, setTransparent] = useState(false),
    [scale, updateScale] = useState(2)
  return (
    <Dialog e={e} title="Скачать доску">
      <div className="segmented formats">
        {(['png', 'pdf', 'board'] as const).map((t, n) => {
          const Icon = [I.Photo, I.FileTypePdf, I.DeviceFloppy][n]
          return (
            <button
              key={t}
              className={type === t ? 'selected' : ''}
              onClick={() => {
                set(t)
                if (t === 'png' && scope === 'all') setScope('page')
                if (t === 'pdf' && e.pages.length > 1 && scope === 'page') setScope('all')
              }}
            >
              <Icon />
              {['PNG', 'PDF', 'Штрих'][n]}
            </button>
          )
        })}
      </div>
      {type === 'board' ? (
        <p>
          Файл .sht содержит все страницы и объекты без переписки. Загрузите его через панель инструментов,
          чтобы продолжить редактирование на новой доске.
        </p>
      ) : (
        <>
          <label className="field">
            Что сохранить
            <select value={scope} onChange={(ev) => setScope(ev.target.value as typeof scope)}>
              <option value="page">Текущая страница</option>
              {type === 'pdf' && <option value="all">Все страницы</option>}
              <option value="selection" disabled={!e.selection.length}>
                {e.focus?.kind === 'frame' ? 'Выбранный фрейм' : 'Выделенные объекты'}
              </option>
            </select>
          </label>
          <label className="field">
            Масштаб изображения
            <select value={scale} onChange={(ev) => updateScale(+ev.target.value)}>
              {[1, 2, 3, 4].map((v) => (
                <option key={v} value={v}>
                  {v}×
                </option>
              ))}
            </select>
          </label>
          <div className="checks">
            <label>
              <input
                type="checkbox"
                checked={grid}
                onChange={(ev) => {
                  toggleGrid(ev.target.checked)
                  if (ev.target.checked) setTransparent(false)
                }}
              />
              Включить сетку
            </label>
            {type === 'png' && (
              <label>
                <input
                  type="checkbox"
                  checked={transparent}
                  onChange={(ev) => {
                    setTransparent(ev.target.checked)
                    if (ev.target.checked) toggleGrid(false)
                  }}
                />
                Прозрачный фон
              </label>
            )}
          </div>
        </>
      )}
      <div className="actions">
        <button className="secondary" onClick={() => e.closeModal()}>
          Отмена
        </button>
        <button
          className="primary"
          disabled={!!e.loading}
          onClick={() => e.download(type, scope, grid, type === 'png' && transparent, scale)}
        >
          <I.Download />
          {e.loading || 'Скачать'}
        </button>
      </div>
    </Dialog>
  )
}
function Library({ e }: { e: Editor }) {
  const [tab, setTab] = useState(-1),
    [query, change] = useState('')
  const [favorites, fav] = useState(read<string[]>('favorites', [])),
    [own, setOwn] = useState(personal())
  const [remove, setRemove] = useState('')
  const list = [...own, ...templates].filter((t) => {
    if (
      (tab === -2 && !favorites.includes(t.id)) ||
      (tab === -3 && !t.custom) ||
      (tab >= 0 && (t.custom || t.category !== tab))
    )
      return false
    return [t.name, t.description, t.author, categories[t.category]].some((s) =>
      s.toLowerCase().includes(query.trim().toLowerCase()),
    )
  })
  const tabs = ['Все шаблоны', 'Избранные', 'Мои шаблоны', ...categories]
  const icons = [
    I.LayoutGrid,
    I.Star,
    I.User,
    I.Messages,
    I.History,
    I.Target,
    I.Bulb,
    I.LayoutKanban,
    I.ChartDots3,
  ]
  const choose = (n: number) => {
    setTab(n)
    change('')
  }
  const index = tab < 0 ? -tab - 1 : tab + 3
  return (
    <Dialog e={e} title="Шаблоны" wide>
      <div className="library">
        <nav>
          {tabs.map((name, n) => {
            const k = n < 3 ? -n - 1 : n - 3
            return (
              <div key={name}>
                {n === 3 && <div className="nav-section">По задаче</div>}
                <Row label={name} icon={icons[n]} active={k === tab} action={() => choose(k)} />
              </div>
            )
          })}
          <div className="nav-section">Библиотека</div>
          <Row
            icon={I.Plus}
            label="Сохранить шаблон"
            disabled={!e.items.length}
            action={() => e.showModal('saveTemplate')}
          />
        </nav>
        <section>
          <div className="searchbox">
            <I.Search />
            <input
              placeholder="Поиск по названию, описанию или автору"
              aria-label="Поиск шаблонов"
              value={query}
              onChange={(ev) => change(ev.target.value)}
            />
          </div>
          <select
            className="category-select"
            value={index}
            aria-label="Раздел шаблонов"
            onChange={(ev) => {
              const n = Number(ev.target.value)
              choose(n < 3 ? -n - 1 : n - 3)
            }}
          >
            {tabs.map((t, i) => (
              <option key={t} value={i}>
                {t}
              </option>
            ))}
          </select>
          <h2>{tabs[index]}</h2>
          <div className="gallery" key={tab}>
            {list.map((t) => (
              <article key={t.id} className="template-card">
                <button
                  type="button"
                  className="template-open"
                  onClick={() => applyTemplate(e, t)}
                  aria-label={'Добавить шаблон «' + t.name + '»'}
                >
                  <div className="tpl-preview">
                    <Preview items={t.items} aspect />
                  </div>
                  <strong>{t.name}</strong>
                  <span>
                    <I.Pencil />
                    {t.author}
                  </span>
                </button>
                <Btn
                  className="star"
                  label={favorites.includes(t.id) ? 'Убрать из избранного' : 'В избранное'}
                  active={favorites.includes(t.id)}
                  icon={favorites.includes(t.id) ? I.StarFilled : I.Star}
                  action={() => {
                    const next = favorites.includes(t.id)
                      ? favorites.filter((id) => id !== t.id)
                      : [...favorites, t.id]
                    fav(next)
                    store('favorites', next)
                  }}
                />
                {t.custom && (
                  <Btn
                    label={remove === t.id ? 'Подтвердить удаление' : 'Удалить шаблон'}
                    className="remove-template"
                    icon={remove === t.id ? I.Check : I.Trash}
                    action={() => {
                      if (remove !== t.id) {
                        setRemove(t.id)
                        return
                      }
                      const next = own.filter((i) => i.id !== t.id)
                      setOwn(next)
                      store('templates', next)
                      setRemove('')
                    }}
                  />
                )}
              </article>
            ))}
            {!list.length && (
              <div className="empty">
                <I.LayoutGrid />
                <strong>{query ? 'Ничего не найдено' : 'Здесь пока пусто'}</strong>
                <p>
                  {query
                    ? 'Попробуйте другое название.'
                    : tab === -2
                      ? 'Нажмите звезду на шаблоне, чтобы добавить его сюда.'
                      : 'Сохраните страницу или выделенные объекты как шаблон.'}
                </p>
                <button className="secondary" onClick={() => choose(-1)}>
                  Все шаблоны
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </Dialog>
  )
}
const keyboard = [
  ['Выделение', 'V'],
  ['Рука', 'H / Пробел'],
  ['Карандаш', 'P'],
  ['Маркер', 'M'],
  ['Ластик', 'E'],
  ['Текст', 'T'],
  ['Стикер', 'N'],
  ['Карточка', 'K'],
  ['Прямоугольник', 'R'],
  ['Эллипс', 'O'],
  ['Линия', 'L'],
  ['Стрелка', 'A'],
  ['Фрейм', 'F'],
  ['Интеллект-карта', 'D'],
  ['Дочерняя ветка', 'Tab'],
  ['Соседняя ветка', 'Enter'],
  ['Файл', 'I'],
  ['Лазерная указка', 'Q'],
  ['Отменить', 'Ctrl Z'],
  ['Повторить', 'Ctrl Shift Z'],
  ['Группировать', 'Ctrl G'],
  ['Дублировать', 'Ctrl D'],
  ['Чат', 'C'],
  ['Поделиться', 'S'],
  ['Найти', 'Ctrl F'],
  ['Скачать', 'Ctrl S'],
  ['Вернуть 100%', '0'],
  ['Показать всё', '1'],
  ['К выделению', '2'],
  ['Рамки экрана', 'G'],
  ['Очистить всю доску', 'Ctrl Backspace'],
  ['Скрыть панели', 'U'],
  ['Изменить текст или название доски', 'F2'],
  ['Завершить ввод', 'Ctrl Enter'],
  ['Сдвинуть объект или холст', '← ↑ → ↓'],
  ['Сдвинуть на 10 единиц', 'Shift + стрелки'],
  ['Отменить ввод или жест', 'Esc'],
  ['Помощь', '?'],
]
function Help({ e }: { e: Editor }) {
  return (
    <Dialog e={e} title="Как работать с доской">
      <p>
        Потяните мышью с зажатым пробелом или средней кнопкой, чтобы сдвинуть холст. Колесо меняет масштаб. На
        сенсорном экране перемещайте и масштабируйте доску двумя пальцами.
      </p>
      <p>
        Дважды нажмите на объект для ввода текста. Зажмите Shift, чтобы сохранить пропорции или выровнять
        угол. Для связи объектов протяните стрелку от одного к другому. Зажмите Alt, чтобы провести стрелку
        без привязки.
      </p>
      <p>
        Перетащите на холст картинку или PDF. Каждая страница PDF станет отдельным листом с закреплённым
        изображением.
      </p>
      <p>
        Дополнительные инструменты на небольших экранах открываются через «+». Дважды нажмите на ячейку, чтобы
        начать ввод. Tab и Shift + Tab переключают ячейки. Двойное нажатие по кубикам, колесу или
        флип-карточке показывает результат всем участникам.
      </p>
      <h3>Горячие клавиши</h3>
      <p>Клавиши работают и в русской раскладке. На Mac используйте ⌘ вместо Ctrl.</p>
      <div className="shortcuts">
        {keyboard.map(([label, keys]) => (
          <div key={keys}>
            <span>{label}</span>
            <kbd>{keys}</kbd>
          </div>
        ))}
      </div>
      <p>
        <a href="./licenses.txt" target="_blank" rel="noreferrer">
          Лицензии библиотек и шрифтов
        </a>
      </p>
    </Dialog>
  )
}
function Form({
  e,
  title,
  submit,
  children,
  button = 'Сохранить',
  danger = false,
}: {
  e: Editor
  title: string
  submit: () => void
  children: ReactNode
  button?: string
  danger?: boolean
}) {
  return (
    <Dialog e={e} title={title}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault()
          submit()
        }}
      >
        {children}
        <div className="actions">
          <button type="button" className="secondary" onClick={() => e.closeModal()}>
            Отмена
          </button>
          <button type="submit" className={'primary' + (danger ? ' danger-bg' : '')}>
            {button}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
export function Dialogs({ e }: { e: Editor }) {
  const page = e.doc[e.modalTarget] as Page | undefined
  const person = e.room.me
  const i = e.item(e.modalTarget)
  const id = e.modal
  const [name, update] = useState(
    id === 'profile'
      ? person.name
      : id === 'pageName'
        ? page?.name || ''
        : id === 'link'
          ? i?.link || ''
          : id === 'details'
            ? i?.tag || ''
            : id === 'embed'
              ? ''
              : e.name,
  )
  const [color, set] = useState(person.color),
    [owner, setOwner] = useState(i?.owner || '')
  const [error, setError] = useState('')
  const close = () => e.closeModal()
  switch (id) {
    case 'widget-wheel':
    case 'widget-diagram':
    case 'widget-flash':
    case 'widget-document':
      return <WidgetDialog e={e} />
    case 'share':
      return <Share e={e} />
    case 'export':
      return <Export e={e} />
    case 'templates':
      return <Library e={e} />
    case 'help':
      return <Help e={e} />
    case 'clearAll':
      return (
        <Form
          e={e}
          title="Очистить всю доску?"
          danger
          button="Очистить всю доску"
          submit={() => e.resetBoard()}
        >
          <p>
            С доски «{e.name}» исчезнут все рисунки, записи, изображения и рамки, включая закреплённые
            объекты. Изменения увидят все участники.
          </p>
          <p>
            <strong>
              Страниц — {e.pages.length}. Объектов — {Object.values(e.doc).filter(isItem).length}.
            </strong>
          </p>
          <p>
            Пустые страницы, их названия и чат сохранятся. Сразу после очистки можно вернуть объекты через
            Ctrl+Z.
          </p>
        </Form>
      )
    case 'clear':
    case 'removePage': {
      const remove = id === 'removePage'
      return (
        <Form
          e={e}
          title={remove ? 'Удалить страницу?' : 'Очистить страницу?'}
          danger
          button={remove ? 'Удалить' : 'Очистить'}
          submit={() => (remove && page ? e.removePage(page.id) : e.resetPage())}
        >
          <p>
            Все объекты на странице «{remove ? page?.name : (e.doc[e.page] as Page)?.name}» будут удалены для
            всех участников. Действие можно отменить сочетанием Ctrl Z.
          </p>
        </Form>
      )
    }
    case 'profile':
      return (
        <Form
          e={e}
          title="Ваш профиль"
          submit={() => {
            e.room.changeProfile(name, color)
            close()
          }}
        >
          <label className="field">
            Имя на доске
            <input
              data-first
              value={name}
              required
              maxLength={40}
              onChange={(ev) => update(ev.target.value)}
            />
          </label>
          <div className="caption">Цвет курсора</div>
          <div className="bar profile-colors">
            {peerColors.map((c) => (
              <Color value={c} key={c} chosen={color === c} onClick={() => set(c)} />
            ))}
          </div>
        </Form>
      )
    case 'rename':
    case 'pageName':
    case 'saveTemplate':
      return (
        <Form
          e={e}
          title={
            id === 'rename'
              ? 'Переименовать доску'
              : id === 'pageName'
                ? 'Название страницы'
                : 'Сохранить шаблон'
          }
          submit={() => {
            if (!name.trim()) return
            if (id === 'saveTemplate') {
              saveTemplate(e, name)
              return
            }
            if (id === 'rename') e.meta({ name: name.trim() })
            else e.renamePage(e.modalTarget, name)
            close()
          }}
        >
          <label className="field">
            Название
            <input
              data-first
              required
              value={name}
              maxLength={120}
              onChange={(ev) => update(ev.target.value)}
            />
          </label>
          {id === 'saveTemplate' && (
            <p>
              {e.active.length ? 'Выделенные объекты сохранятся' : 'Текущая страница сохранится'} в «Моих
              шаблонах» в этом браузере.
            </p>
          )}
        </Form>
      )
    case 'details':
      return (
        <Form
          e={e}
          title="Сведения о задаче"
          submit={() => {
            e.patch({ tag: name.trim(), owner: owner.trim() })
            close()
          }}
        >
          <label className="field">
            Метка
            <input
              data-first
              value={name}
              placeholder="Например, срочно"
              maxLength={32}
              onChange={(ev) => update(ev.target.value)}
            />
          </label>
          <label className="field">
            Исполнитель
            <input
              value={owner}
              placeholder="Имя"
              list="members"
              maxLength={40}
              onChange={(ev) => setOwner(ev.target.value)}
            />
          </label>
          <datalist id="members">
            {[person, ...e.room.peers.values()].map((p, n) => (
              <option key={n} value={p.name} />
            ))}
          </datalist>
        </Form>
      )
    case 'embed':
    case 'link': {
      const embed = id === 'embed'
      return (
        <Form
          e={e}
          title={embed ? 'Встроить iFrame' : 'Ссылка на объект'}
          button={embed ? 'Вставить' : 'Сохранить'}
          submit={() => {
            let raw = name.trim()
            if (embed && raw.startsWith('<iframe'))
              raw =
                new DOMParser()
                  .parseFromString(raw, 'text/html')
                  .querySelector('iframe')
                  ?.getAttribute('src') || ''
            if (raw && !/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = 'https://' + raw
            const url = normalizeUrl(raw, embed)
            if ((!url || url.length > 4096) && (embed || name.trim())) {
              setError('Проверьте адрес. Используйте ссылку https://')
              return
            }
            if (embed) {
              if (new URL(url).origin === location.origin) {
                setError('Выберите внешний сайт.')
                return
              }
              e.addItems([e.create('embed', around(e.insertPoint, 520 / e.z, 300 / e.z), { src: url })])
            } else if (i) e.patch({ link: url || undefined })
            close()
          }}
        >
          <label className="field">
            {embed ? 'Ссылка или код iframe' : 'Адрес ссылки'}
            <input
              data-first
              value={name}
              placeholder="https://"
              required={embed}
              maxLength={5000}
              onChange={(ev) => update(ev.target.value)}
            />
          </label>
          {error && (
            <p className="danger" role="alert">
              {error}
            </p>
          )}
          {embed ? (
            <p>
              Сайт загрузится после двойного нажатия. Если он запрещает встраивание, его можно открыть в
              отдельной вкладке.
            </p>
          ) : (
            i?.link && (
              <button
                type="button"
                className="text-button danger"
                onClick={() => {
                  e.patch({ link: undefined })
                  close()
                }}
              >
                Убрать ссылку
              </button>
            )
          )}
        </Form>
      )
    }
  }
  return null
}
