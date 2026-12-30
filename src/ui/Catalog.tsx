import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { account } from '../accounts/client.ts'
import { coverItems } from '../accounts/thumbnail.ts'
import { SignIn, AccountBadge, AccountBox, CloudStatus, Transfer } from './Accounts.tsx'
import {
  IconFeather,
  IconArchive,
  IconPin,
  IconPinnedOff,
  IconArrowBack,
  IconArrowsSort,
  IconRestore,
} from '@tabler/icons-react'
import * as I from './icons.ts'
import { Btn, Dialog, Color, Preview, Row, Tooltip } from './Common.tsx'
import { emptyDoc, itemsOf, pagesOf, peerColors, uid } from '../board/model.ts'
import type { Doc } from '../board/model.ts'
import {
  read,
  store,
  profile,
  guestProfile,
  recents,
  guestRecents,
  boardURL,
  queueNew,
  savedDocument,
  updateRecent,
} from '../board/sync.ts'
import type { Recent } from '../board/sync.ts'
import { fileInput, makeFileBoard } from '../board/files.ts'
import { findBoards, parseLabels, orderNames, pageCount, renameKnownBoard } from '../board/catalog.ts'
import sampleFile from '../../examples/math.sht?raw'
import './catalog.css'

const example: Doc = JSON.parse(sampleFile).doc
const exampleItems = itemsOf(example, pagesOf(example)[0].id)
type User = ReturnType<typeof profile>
type Section = 'boards' | 'files' | 'profile'
type Panel = 'about' | 'new' | 'example' | 'edit' | 'hide' | 'link'
type Active = { type: Panel; record?: Recent }
type Info = { notify: (s: string) => void }
const headings = { boards: 'Доски', files: 'Доска из файлов', profile: 'Профиль' }
const intros = {
  boards:
    'Здесь собраны доски из этого браузера. Войдите в аккаунт, чтобы перенести их и открывать свои занятия с любого устройства.',
  files:
    'Загрузите конспект или задания. Каждая страница PDF и каждое изображение станут отдельной страницей доски. Для восстановления редактируемой копии выберите файл .sht.',
  profile: 'Имя и цвет курсора видны другим участникам. Профиль хранится в этом браузере.',
}
const initials = (s: string) =>
  s
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => Array.from(p)[0])
    .join('')
    .toLocaleUpperCase()
const date = (n: number, time = false) =>
  new Date(n).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
function Person({ user }: { user: User }) {
  return (
    <span className="cb-person" style={{ backgroundColor: user.color }} aria-hidden>
      {initials(user.name)}
    </span>
  )
}
function BoardPicture({ record, onPages }: { record: Recent; onPages: (pages: number) => void }) {
  const area = useRef<HTMLSpanElement>(null)
  const [doc, setDoc] = useState<Doc>()
  const [image, setImage] = useState('')
  const owner = account.scope
  useEffect(() => {
    let live = true
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        if (owner)
          void account
            .picture(record.key, record.coverVersion)
            .then((src) => {
              if (live) setImage(src)
            })
            .catch(() => {})
        if (owner && record.coverVersion) {
          setDoc(undefined)
          return
        }
        savedDocument(record.key)
          .then((value) => {
            if (live) {
              setDoc(value)
              if (value) onPages(pagesOf(value).length)
            }
          })
          .catch(() => {})
      },
      { rootMargin: '220px' },
    )
    observer.observe(area.current!)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [record.key, record.time, record.updated, record.coverVersion, owner])
  const contents = useMemo(() => {
    if (!doc) return []
    const current = read('page:' + record.key, '')
    return coverItems(doc, current)
  }, [doc, record.key])
  return (
    <span aria-hidden className={'cb-art ' + (doc?.meta.grid === 'dark' ? 'cb-dark' : '')} ref={area}>
      {image ? (
        <img className="ac-picture" src={image} alt="" />
      ) : doc && contents.length ? (
        <Preview doc={doc} items={contents} aspect />
      ) : (
        <I.Layout />
      )}
    </span>
  )
}
function Tile({
  r,
  me,
  open,
  update,
  active,
  toggle,
}: {
  r: Recent
  me: User
  open: (action: Active) => void
  update: (key: string, changes: Partial<Recent>) => void
  active: boolean
  toggle: () => void
}) {
  const viewer = r.key.startsWith('v-')
  const [cachedPages, setPages] = useState<number>()
  const pages = r.pages || cachedPages
  const author = { name: r.author || me.name, color: r.color || me.color }
  return (
    <article className={'cb-card' + (active ? ' cb-show' : '')}>
      <a className="cb-go" href={'#' + r.key} aria-label={'Открыть доску «' + r.name + '»'}>
        <span className="cb-head">
          <span className="cb-symbol">{viewer ? <I.Eye /> : r.pinned ? <IconPin /> : <I.Layout />}</span>
          <span>
            <strong title={r.name}>{r.name}</strong>
            <small>{viewer ? 'Только просмотр' : 'Открыть как ' + me.name}</small>
          </span>
        </span>
        {r.description && <span className="cb-description">{r.description}</span>}
        <BoardPicture record={r} onPages={setPages} />
        <span className="cb-details">
          <Person user={author} />
          <span>
            <small>{r.updated ? 'Последнее изменение' : 'Открывали'}</small>
            <strong>{r.updated ? author.name : me.name}</strong>
          </span>
          <time>{date(r.updated || r.time, true)}</time>
        </span>
        <span className="cb-bottom">
          <span>
            {r.labels?.length ? r.labels.map((t) => '#' + t).join(' ') : 'Открытий · ' + (r.visits || 1)}
          </span>
          <span>{pages ? pageCount(pages) : viewer ? 'Просмотр' : 'Редактирование'}</span>
        </span>
      </a>
      <div className="cb-options" data-catalog-menu>
        <Btn
          label={'Действия с доской «' + r.name + '»'}
          icon={I.Dots}
          action={toggle}
          popup
          active={active}
        />
        {active && (
          <div className="cb-context">
            <Row
              label={viewer ? 'Описание и метки' : 'Переименовать и изменить'}
              icon={I.Pencil}
              action={() => open({ type: 'edit', record: r })}
            />
            <Row
              label={r.pinned ? 'Открепить' : 'Закрепить'}
              icon={r.pinned ? IconPinnedOff : IconPin}
              action={() => update(r.key, { pinned: !r.pinned })}
            />
            <Row label="Ссылка на доску" icon={I.Link} action={() => open({ type: 'link', record: r })} />
            <Row
              label={r.hidden ? 'Вернуть в список' : 'Убрать из списка'}
              icon={r.hidden ? IconRestore : IconArchive}
              action={() => (r.hidden ? update(r.key, { hidden: false }) : open({ type: 'hide', record: r }))}
            />
          </div>
        )}
      </div>
    </article>
  )
}
function Settings({ me, saved, notify }: { me: User; saved: (u: User) => void } & Info) {
  const [name, setName] = useState(me.name),
    [color, setColor] = useState(me.color)
  return (
    <form
      className="cb-form"
      onSubmit={async (ev) => {
        ev.preventDefault()
        if (!name.trim()) return
        const next = { name: name.trim(), color }
        if (account.scope) {
          try {
            await account.profile(next)
          } catch (error) {
            return notify((error as Error).message)
          }
        } else if (!store('profile', next)) return notify('Сохранение недоступно в этом браузере')
        if (!account.scope) saved(next)
        notify('Профиль сохранён')
      }}
    >
      <div className="cb-profile-preview">
        <I.Pointer2Filled style={{ color }} />
        <span style={{ backgroundColor: color }}>{name.trim() || 'Гость'}</span>
      </div>
      <label className="field">
        Как вас называть
        <input value={name} onChange={(ev) => setName(ev.target.value)} maxLength={40} required />
      </label>
      <div className="caption">Цвет курсора</div>
      <div className="bar profile-colors">
        {peerColors.map((c) => (
          <Color value={c} chosen={c === color} key={c} onClick={() => setColor(c)} />
        ))}
      </div>
      <button className="primary" disabled={!name.trim()}>
        Сохранить профиль
      </button>
    </form>
  )
}
function Files({ notify }: Info) {
  const [files, choose] = useState<File[]>([]),
    [title, name] = useState(''),
    [progress, report] = useState(''),
    [over, hover] = useState(false)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    [],
  )
  function add(next: File[]) {
    if (next.length) choose((prev) => [...prev, ...next])
  }
  async function create() {
    if (!files.length || progress) return
    try {
      report('Готовим доску…')
      const doc = await makeFileBoard(files, title, report)
      if (!mounted.current) return
      const key = await queueNew(doc)
      if (mounted.current) location.hash = key
    } catch (error) {
      notify((error as Error).message || 'Не удалось открыть файлы')
    } finally {
      report('')
    }
  }
  return (
    <div className="cb-form cb-create-files">
      <button
        type="button"
        className={'cb-drop' + (over ? ' over' : '')}
        disabled={!!progress}
        onClick={async () => add(await fileInput())}
        onDragOver={(ev) => {
          ev.preventDefault()
          hover(true)
        }}
        onDragLeave={() => hover(false)}
        onDrop={(ev) => {
          ev.preventDefault()
          hover(false)
          if (!progress) add([...ev.dataTransfer.files])
        }}
      >
        <I.CloudUpload />
        <strong>Выберите файлы или перетащите их сюда</strong>
        <small>PDF, изображения, .sht · до 40 МБ на файл</small>
      </button>
      {files.map((file, n) => (
        <div className="cb-file" key={n}>
          <I.File />
          <span>{file.name}</span>
          <Btn
            label={'Убрать ' + file.name}
            icon={I.X}
            disabled={!!progress}
            action={() => choose(files.filter((_, k) => n !== k))}
          />
        </div>
      ))}
      <label className="field">
        Название доски
        <input
          maxLength={120}
          value={title}
          onChange={(ev) => name(ev.target.value)}
          placeholder="Можно оставить название файла"
        />
      </label>
      <button className="primary" disabled={!files.length || !!progress} onClick={create}>
        {progress || 'Создать доску из файлов'}
      </button>
    </div>
  )
}
function Properties({
  panel,
  close,
  changed,
  count,
}: {
  panel: Active
  close: () => void
  changed: () => void
  count: number
}) {
  const { record: r, type } = panel
  const viewer = r?.key.startsWith('v-')
  const [name, set] = useState(
    type === 'example'
      ? example.meta.name
      : r?.name || (count ? 'Доска ' + (count + 1) : 'Ваша первая доска'),
  )
  const [desc, description] = useState(r?.description || ''),
    [tags, labels] = useState(r?.labels?.join(', ') || '')
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [copied, mark] = useState(false)
  const title =
    type === 'example'
      ? 'Пример занятия'
      : type === 'new'
        ? 'Создать доску'
        : type === 'edit'
          ? 'Сведения о доске'
          : type === 'link'
            ? 'Ссылка на доску'
            : type === 'hide'
              ? 'Убрать доску из списка?'
              : 'Как устроены доски'
  async function save() {
    const clean = name.trim()
    if (busy || !clean) return
    wait(true)
    fail('')
    try {
      if (type === 'example') {
        location.hash = await queueNew({ ...example, meta: { ...example.meta, name: clean } })
      } else if (type === 'new') {
        const key = clean === 'Ваша первая доска' ? uid() : await queueNew(emptyDoc(clean))
        location.hash = key
      } else if (r) {
        if (type === 'hide') {
          if (!updateRecent(r.key, { hidden: true })) throw Error('Не удалось изменить список досок')
        } else {
          if (!viewer && clean !== r.name) await renameKnownBoard(r.key, clean)
          if (!updateRecent(r.key, { description: desc.trim(), labels: parseLabels(tags) }))
            throw Error('Не удалось сохранить сведения о доске')
        }
        changed()
      }
      close()
    } catch (err) {
      fail((err as Error).message || 'Не удалось сохранить изменения')
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog
      title={title}
      close={() => {
        if (!busy) close()
      }}
    >
      {type === 'about' ? (
        <>
          <p>
            Нажмите «Создать доску» для чистого листа. Чтобы начать с конспекта, откройте «Доска из файлов».
          </p>
          <p>
            Приглашайте учеников кнопкой «Поделиться» на холсте. Выберите права на редактирование или
            просмотр. В режиме просмотра можно наблюдать за работой и читать чат.
          </p>
          <p>
            После входа список досок, метки и профиль доступны на других устройствах. Для старых досок нажмите
            «Перенести с устройства». Скачайте копию в формате .sht, чтобы сохранить задания отдельным файлом.
          </p>
          <div className="actions">
            <button className="primary" onClick={close}>
              Понятно
            </button>
          </div>
        </>
      ) : type === 'link' && r ? (
        <>
          <p>
            {viewer
              ? 'По ссылке доступен просмотр доски.'
              : 'По этой ссылке можно редактировать доску и удалять объекты. Ссылку для просмотра можно получить в меню «Поделиться» на самой доске.'}
          </p>
          <input
            className="share-link"
            data-first
            aria-label="Ссылка"
            value={boardURL(r.key)}
            readOnly
            onClick={(ev) => ev.currentTarget.select()}
          />
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <div className="actions">
            <button
              className="primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(boardURL(r.key))
                  mark(true)
                } catch {
                  fail('Скопируйте выделенную ссылку вручную')
                }
              }}
            >
              {copied ? 'Скопировано' : 'Скопировать ссылку'}
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(ev) => {
            ev.preventDefault()
            save()
          }}
        >
          {type === 'hide' ? (
            <p>
              «{r?.name}» переместится в раздел «Скрытые»{' '}
              {account.scope ? 'в вашем аккаунте' : 'в этом браузере'}. Доска и ссылки участников сохранятся.
            </p>
          ) : (
            <>
              {type === 'example' && (
                <>
                  <span className="cb-art cb-example-art">
                    <Preview items={exampleItems} doc={example} aspect />
                  </span>
                  <p>
                    Создайте свою копию с таблицей, документом, кубиками, колесом, карточкой и схемой. Можно
                    сразу рисовать и менять задания.
                  </p>
                </>
              )}
              <label className="field">
                Название доски
                <input
                  data-first={!viewer || undefined}
                  required
                  maxLength={120}
                  disabled={viewer || busy}
                  value={name}
                  onChange={(ev) => set(ev.target.value)}
                />
              </label>
              {type === 'edit' && (
                <>
                  <label className="field">
                    Описание
                    <textarea
                      rows={3}
                      maxLength={360}
                      value={desc}
                      onChange={(ev) => description(ev.target.value)}
                    />
                  </label>
                  <label className="field">
                    Метки через запятую
                    <input
                      value={tags}
                      maxLength={396}
                      placeholder="Математика, 8 класс"
                      onChange={(ev) => labels(ev.target.value)}
                    />
                  </label>
                  <p>
                    Название видно всем. Описание и метки{' '}
                    {account.scope ? 'доступны только вам в аккаунте.' : 'сохраняются в этом браузере.'}
                  </p>
                </>
              )}
            </>
          )}
          {error && (
            <p className="danger" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="button" className="secondary" disabled={busy} onClick={close}>
              Отмена
            </button>
            <button className="primary" type="submit" disabled={!name.trim() || busy}>
              {busy
                ? 'Сохраняем…'
                : type === 'hide'
                  ? 'Убрать из списка'
                  : type === 'example'
                    ? 'Создать копию'
                    : type === 'new'
                      ? 'Создать'
                      : 'Сохранить'}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

export function Catalog({ section }: { section: Section }) {
  useSyncExternalStore(account.subscribe, account.snapshot)
  const [localBoards, all] = useState(guestRecents),
    [guest, person] = useState(guestProfile)
  const [auth, showAuth] = useState<'login' | 'register' | 'transfer' | ''>('')
  const boards = account.scope ? recents() : localBoards
  const me = account.user || guest
  const [query, search] = useState(''),
    [order, sort] = useState(read('order', 0)),
    [label, filter] = useState('')
  const [hidden, showHidden] = useState(false),
    [panel, setPanel] = useState<Active>(),
    [menu, setMenu] = useState('')
  const [message, setMessage] = useState(''),
    [intro, toggleIntro] = useState(!read('catalogIntroHidden', false))
  const alertId = useRef(0)
  const refresh = () => all(guestRecents())
  const notify = (s: string) => {
    clearTimeout(alertId.current)
    setMessage(s)
    alertId.current = window.setTimeout(() => setMessage(''), 5800)
  }
  useEffect(() => {
    document.title = headings[section] + ' — Штрих'
    if (!account.scope && !read('profile', null)) store('profile', guest)
    if (account.scope) void account.refresh()
    const change = (e: StorageEvent) => {
      if (e.key === 'sht:recent' || e.key === 'sht:catalog-v2') refresh()
      if (e.key === 'sht:profile' && !account.scope) person(guestProfile())
    }
    const close = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('[data-catalog-menu]')) setMenu('')
    }
    const escape = (e: KeyboardEvent) => {
      if (e.code === 'Escape') setMenu('')
    }
    window.addEventListener('storage', change)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', escape)
    return () => {
      clearTimeout(alertId.current)
      window.removeEventListener('storage', change)
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', escape)
    }
  }, [section])
  useEffect(() => {
    setPanel(undefined)
    setMenu('')
    filter('')
    search('')
    showHidden(false)
    if (!account.scope) {
      person(guestProfile())
      refresh()
      if (auth === 'transfer') showAuth('')
    }
  }, [account.scope])
  const open = (action: Active) => {
    setMenu('')
    setPanel(action)
  }
  const update = (key: string, changes: Partial<Recent>) => {
    if (!updateRecent(key, changes)) notify('Не удалось сохранить изменения')
    setMenu('')
    refresh()
  }
  const list = findBoards(boards, query, label, order, hidden)
  const labels = useMemo(
    () => [...new Set(boards.filter((b) => !!b.hidden === hidden).flatMap((b) => b.labels || []))].sort(),
    [boards, hidden],
  )
  const hasHidden = boards.some((b) => b.hidden)
  const last = boards.find((b) => !b.hidden)
  const toggleHidden = () => {
    showHidden(!hidden)
    filter('')
    search('')
  }
  const reset = () => {
    search('')
    filter('')
  }
  const isHome = section === 'boards'
  return (
    <main className="catalog">
      <header className="cb-top">
        <div className="cb-wrap">
          <a className="cb-brand" href="#boards" aria-label="Штрих, доски">
            <IconFeather />
            <span>штрих</span>
          </a>
          <nav aria-label="Навигация">
            {(['boards', 'files', 'profile'] as Section[]).map((id) => (
              <a key={id} href={'#' + id} aria-current={section === id ? 'page' : undefined}>
                {id === 'profile' && <Person user={me} />}
                {id === 'profile' && account.user ? (
                  <span className="ac-name">{account.user.login}</span>
                ) : (
                  headings[id]
                )}
              </a>
            ))}
            <AccountBadge open={showAuth} />
          </nav>
        </div>
      </header>
      <section className={'cb-intro' + (!intro && isHome ? ' cb-minimal' : '')}>
        <div className="cb-wrap">
          <h1>
            {isHome && hidden ? 'Скрытые доски' : isHome && account.scope ? 'Мои доски' : headings[section]}
          </h1>
          {(!isHome || intro) && (
            <p>
              {hidden && isHome
                ? 'Доски, которые вы убрали из основного списка. Их можно открыть или вернуть через меню карточки.'
                : account.scope && isHome
                  ? 'Здесь собраны ваши доски со всех устройств. Ищите занятия по названию, описанию или меткам. Чтобы исключить слово из поиска, поставьте перед ним минус.'
                  : account.scope && section === 'profile'
                    ? 'Имя и цвет курсора видны участникам. Изменения сохраняются в вашем аккаунте.'
                    : intros[section]}
            </p>
          )}
        </div>
        <div className="cb-intro-controls">
          <Btn label="Справка" icon={I.Help} action={() => open({ type: 'about' })} />
          {isHome && (
            <Btn
              label={intro ? 'Скрыть подсказку' : 'Показать подсказку'}
              icon={intro ? I.X : I.ChevronDown}
              action={() => {
                toggleIntro(!intro)
                store('catalogIntroHidden', intro)
              }}
            />
          )}
        </div>
      </section>
      <section className="cb-wrap cb-body">
        {section !== 'files' && (
          <CloudStatus count={localBoards.length} transfer={() => showAuth('transfer')} />
        )}
        {section === 'files' ? (
          <Files notify={notify} />
        ) : section === 'profile' ? (
          <>
            <AccountBox open={showAuth} notify={notify} />
            {(!account.scope || account.user) && (
              <Settings
                key={account.scope + '-' + me.name + me.color}
                me={me}
                notify={notify}
                saved={person}
              />
            )}
          </>
        ) : (
          <>
            <div className="cb-controls">
              <div className="cb-query">
                <I.Search />
                <input
                  aria-label="Поиск досок"
                  placeholder="Поиск…"
                  value={query}
                  onChange={(ev) => search(ev.target.value)}
                />
                {query && <Btn label="Сбросить поиск" icon={I.X} action={() => search('')} />}
              </div>
              <label className="cb-order">
                <IconArrowsSort />
                <select
                  aria-label="Сортировка"
                  value={order}
                  onChange={(ev) => {
                    sort(+ev.target.value)
                    store('order', +ev.target.value)
                  }}
                >
                  {orderNames.map((name, n) => (
                    <option value={n} key={n}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="cb-filters">
              <label>
                <I.Tag />
                <select
                  value={label}
                  aria-label="Фильтр по меткам"
                  onChange={(ev) => filter(ev.target.value)}
                >
                  <option value="">Все метки</option>
                  {labels.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              {hasHidden || hidden ? (
                <button
                  aria-label={hidden ? 'Показать все доски' : 'Показать скрытые'}
                  onClick={toggleHidden}
                >
                  {hidden ? <IconArrowBack /> : <IconArchive />}
                  {hidden ? 'К доскам' : 'Скрытые'}
                </button>
              ) : null}
              <span className="spacer" />
              <span>
                Найдено <strong>{list.length}</strong>
              </span>
            </div>
            <div className="cb-grid">
              {!hidden && (
                <button className="cb-card cb-new" onClick={() => open({ type: 'new' })}>
                  <I.Plus />
                  <span>Создать доску</span>
                </button>
              )}
              {list.map((r) => (
                <Tile
                  key={account.scope + r.key}
                  r={r}
                  me={me}
                  open={open}
                  update={update}
                  active={menu === r.key}
                  toggle={() => setMenu(menu === r.key ? '' : r.key)}
                />
              ))}
              {!list.length && !!(query || label) && (
                <div className="cb-no-results">
                  Совпадений нет<button onClick={reset}>Сбросить поиск</button>
                </div>
              )}
              {hidden && !list.length && !query && !label && (
                <div className="cb-no-results">
                  Скрытых досок нет<button onClick={toggleHidden}>К доскам</button>
                </div>
              )}
              {!hidden &&
                !boards.some((b) => !b.hidden) &&
                !query &&
                !label &&
                (!account.scope || account.user) && (
                  <>
                    <a href="#files" className="cb-card cb-new">
                      <I.Upload />
                      <span>Доска из файлов</span>
                    </a>
                    <button className="cb-card cb-example" onClick={() => open({ type: 'example' })}>
                      <span className="cb-head">
                        <span className="cb-symbol">
                          <I.Bulb />
                        </span>
                        <span>
                          <strong>Пример занятия</strong>
                          <small>Математическая разминка</small>
                        </span>
                      </span>
                      <span className="cb-art" aria-hidden>
                        <Preview items={exampleItems} doc={example} aspect />
                      </span>
                      <span className="cb-example-action">
                        Создать по образцу <I.ArrowRight />
                      </span>
                    </button>
                  </>
                )}
            </div>
          </>
        )}
      </section>
      <footer className="cb-foot">
        <div className="cb-wrap">
          <div>
            <h2>Доска «Штрих»</h2>
            <p>Рисуйте вместе, обсуждайте задачи и работайте с материалами занятия прямо в браузере.</p>
          </div>
          <div>
            <h2>Быстрые ссылки</h2>
            <div className="cb-links">
              {last && <a href={'#' + last.key}>Последняя доска</a>}
              <a href="#files">Доска из файлов</a>
              <a href="#profile">Профиль</a>
              <button onClick={() => open({ type: 'example' })}>Пример занятия</button>
              <button onClick={() => open({ type: 'about' })}>Справка</button>
            </div>
          </div>
        </div>
      </footer>
      {panel && (
        <Properties panel={panel} close={() => setPanel(undefined)} changed={refresh} count={boards.length} />
      )}
      {(auth === 'login' || auth === 'register') && (
        <SignIn
          initial={auth}
          close={() => showAuth('')}
          finish={() => {
            refresh()
            showAuth('')
            location.hash = 'boards'
          }}
        />
      )}
      {auth === 'transfer' && (
        <Transfer
          close={() => {
            showAuth('')
            refresh()
          }}
          notify={notify}
        />
      )}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
      <Tooltip />
    </main>
  )
}
