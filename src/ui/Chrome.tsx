import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Editor } from '../board/editor.ts'
import { recents, store } from '../board/sync.ts'
import { account } from '../accounts/client.ts'
import { itemsOf, isItem, clamp } from '../board/model.ts'
import type { Grid, Page } from '../board/model.ts'
import { Btn, Row, Sep, Popup, Preview } from './Common.tsx'
import { Operations } from './Selection.tsx'
import * as I from './icons.ts'

export function ClockFace({ e, small = false }: { e: Editor; small?: boolean }) {
  const [now, setNow] = useState(e.room.now)
  const m = e.doc.meta
  const ends = m.end || 0
  useEffect(() => {
    if (!ends) return
    const handle = setInterval(() => setNow(e.room.now), 300)
    return () => clearInterval(handle)
  }, [ends])
  const s = Math.max(0, Math.ceil((ends ? ends - now : (m.left ?? m.duration ?? 300000)) / 1000))
  const digits = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0')
  return <span className={(small ? 'ticker' : 'clock') + (s === 0 ? ' finished' : '')}>{digits}</span>
}
function Timer({ e }: { e: Editor }) {
  const m = e.doc.meta
  const [mins, setMins] = useState(String(Math.round((m.duration || 300000) / 60000)))
  const now = e.room.now,
    running = !!m.end && m.end > now
  const active = !!m.end || !!m.left
  const duration = Math.round(clamp(Number(mins) || 5, 1, 180) * 60000)
  const [, refresh] = useState(0)
  useEffect(() => {
    const t = setInterval(() => refresh((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <Popup x={e.width - 142} y={66} align="end" label="Таймер" width={252} className="timer">
      <strong>Общий таймер</strong>
      {active || e.viewer ? (
        <ClockFace e={e} />
      ) : (
        <label className="field">
          Минуты
          <input type="number" value={mins} min={1} max={180} onChange={(ev) => setMins(ev.target.value)} />
        </label>
      )}
      {!e.viewer && (
        <>
          {!active && (
            <div className="bar grouped">
              {[1, 3, 5, 10, 15].map((n) => (
                <button key={n} className={+mins === n ? 'active' : ''} onClick={() => setMins(String(n))}>
                  {n}
                </button>
              ))}
            </div>
          )}
          <div className="bar">
            <button
              className="primary grow"
              onClick={() => {
                if (running) e.meta({ end: 0, left: Math.max(1, m.end! - e.room.now) }, false)
                else e.meta({ end: e.room.now + (m.left || duration), left: 0, duration }, false)
              }}
            >
              {running ? <I.PlayerPause /> : <I.PlayerPlay />}
              {running ? 'Пауза' : m.left ? 'Продолжить' : 'Запустить'}
            </button>
            {active && (
              <Btn
                label="Сбросить"
                icon={I.Refresh}
                action={() => e.meta({ end: 0, left: 0, duration }, false)}
              />
            )}
          </div>
        </>
      )}
    </Popup>
  )
}
function ScreenMenu({ e }: { e: Editor }) {
  const lesson = e.lesson
  const otherPages = new Set(
    Object.values(e.doc)
      .filter(isItem)
      .filter((i) => i.kind === 'frame' && i.name === 'lesson-region' && i.page !== e.page)
      .map((i) => i.page),
  )
  return (
    <Popup
      x={e.width - 8}
      y={e.height - (e.isSmall ? 122 : 66)}
      align="end"
      above
      width={294}
      label="Рамки экрана"
    >
      <Row
        icon={I.FocusCentered}
        label="Граница моего экрана"
        active={e.screenBorder}
        action={() => e.toggleScreenBorder()}
      >
        {e.screenBorder && <I.Check />}
      </Row>
      <div className="hint">Эта линия видна только вам. Она остаётся на месте при перемещении холста.</div>
      <Sep />
      <div className="menu-heading">
        <strong>Область занятия</strong>
        <span>{lesson ? lesson.text : 'Общая рамка на этой странице'}</span>
      </div>
      {lesson && (
        <Row icon={I.ArrowAutofitContent} label="Показать область занятия" action={() => e.showLesson()} />
      )}
      {!e.viewer && (
        <>
          <Row
            icon={I.Frame}
            label={lesson ? 'Перенести рамку сюда' : 'Обвести текущую область'}
            action={() => e.setScreen()}
          />
          {lesson && (
            <Row
              icon={I.X}
              label="Убрать общую рамку"
              action={() => {
                e.room.commit([], [lesson.id])
                e.hideMenus()
              }}
            />
          )}
          <div className="hint">Участники смогут перейти к выделенной части доски из этого меню.</div>
        </>
      )}
      {e.viewer && !lesson && <div className="hint">На этом листе общей рамки пока нет.</div>}
      {otherPages.size > 0 && (
        <>
          <Sep />
          <div className="hint">Области занятия на других страницах</div>
          {e.pages
            .filter((p) => otherPages.has(p.id))
            .map((p) => (
              <Row key={p.id} icon={I.Focus2} label={p.name} action={() => e.showLesson(p.id)} />
            ))}
        </>
      )}
    </Popup>
  )
}
function MainMenu({ e }: { e: Editor }) {
  const compact = e.width <= 960 || e.isSmall
  return (
    <Popup x={8} y={66} width={280} label="Главное меню" className="menu">
      <div className="menu-heading">
        <strong>{e.name}</strong>
        <span>{e.viewer ? 'Только просмотр' : e.status}</span>
      </div>
      <Sep />
      <Row icon={I.UserEdit} label="Изменить моё имя" action={() => e.showModal('profile')} />
      <Row icon={I.FilePlus} label="Новая доска" action={() => e.openBoard()} />
      <Row icon={I.FolderOpen} label="Мои доски" action={() => e.openBoard('boards')} />
      <Row icon={I.History} label="Недавние доски" action={() => e.toggle('recent')}>
        <I.ChevronRight />
      </Row>
      {!e.viewer && <Row icon={I.Pencil} label="Переименовать" action={() => e.showModal('rename')} />}
      <Row icon={I.CopyPlus} label="Сделать копию" action={() => e.copyBoard()} />
      <Row icon={I.Share} label="Поделиться" keys="S" action={() => e.showModal('share')} />
      <Sep />
      <Row icon={I.Download} label="Скачать доску" keys="Ctrl S" action={() => e.showModal('export')} />
      {!e.viewer && <Row icon={I.Upload} label="Открыть файл" keys="I" action={() => e.upload()} />}
      {compact && (
        <>
          <Row icon={I.Search} label="Найти на доске" keys="Ctrl F" action={() => e.toggle('search')} />
          <Row icon={I.Alarm} label="Таймер" action={() => e.toggle('timer')} />
          <Row icon={I.ListCheck} label="Задачи" action={() => e.showDock('tasks')} />
          <Row icon={I.User} label="Профиль" action={() => e.toggle('profile')} />
        </>
      )}
      <Sep />
      {!e.viewer && (
        <Row icon={I.Palette} label="Фон и сетка" action={() => e.toggle('grid')}>
          <I.ChevronRight />
        </Row>
      )}
      <Row
        icon={e.full ? I.Minimize : I.Maximize}
        label={e.full ? 'Выйти из полного экрана' : 'На весь экран'}
        action={() => e.toggleFullscreen()}
      />
      <Row icon={I.FocusCentered} label="Рамки экрана" keys="G" action={() => e.toggle('screen')} />
      <Row icon={I.Keyboard} label="Горячие клавиши" keys="?" action={() => e.showModal('help')} />
      {!e.viewer && (
        <>
          <Sep />
          <Row
            icon={I.Eraser}
            label="Очистить страницу"
            disabled={!e.items.length}
            action={() => e.showModal('clear')}
          />
          <Row
            icon={I.Trash}
            label="Очистить всю доску"
            className="danger"
            disabled={!Object.values(e.doc).some(isItem)}
            action={() => e.showModal('clearAll')}
          />
        </>
      )}
    </Popup>
  )
}
function RecentBoards({ e }: { e: Editor }) {
  useSyncExternalStore(account.subscribe, account.snapshot)
  return (
    <Popup x={8} y={66} width={302}>
      <Row icon={I.ChevronLeft} label="Мои доски" className="section-title" action={() => e.toggle('menu')} />
      <div className="hint">
        {account.scope ? 'Недавние доски в аккаунте' : 'Недавние доски в этом браузере'}
      </div>
      <Sep />
      {recents()
        .filter((v) => !v.hidden)
        .slice(0, 12)
        .map((v) => (
          <Row
            key={v.key}
            label={v.name}
            active={v.key === e.room.key}
            icon={v.key.startsWith('v-') ? I.Eye : I.Layout}
            action={() => e.openBoard(v.key)}
          >
            {v.key === e.room.key ? (
              <I.Check />
            ) : (
              <small>{new Date(v.time).toLocaleDateString('ru', { month: '2-digit', day: '2-digit' })}</small>
            )}
          </Row>
        ))}
      <Sep />
      <Row label="Новая доска" icon={I.Plus} action={() => e.openBoard()} />
    </Popup>
  )
}
function GridMenu({ e }: { e: Editor }) {
  const options: [Grid, string, I.TablerIcon][] = [
    ['grid', 'Клетка', I.Grid4x4],
    ['dots', 'Точки', I.GridDots],
    ['ruled', 'Линейка', I.LineHeight],
    ['plain', 'Белый лист', I.Square],
    ['dark', 'Тёмная доска', I.Moon],
  ]
  return (
    <Popup x={8} y={66} width={255} label="Фон">
      <Row
        icon={I.ChevronLeft}
        label="Фон и сетка"
        action={() => e.toggle('menu')}
        className="section-title"
      />
      <Sep />
      {options.map(([id, label, icon]) => (
        <Row
          key={id}
          icon={icon}
          label={label}
          active={e.doc.meta.grid === id}
          action={() => e.changeGrid(id)}
        >
          {e.doc.meta.grid === id && <I.Check />}
        </Row>
      ))}
      <Sep />
      <Row
        icon={I.Magnet}
        label="Привязка к сетке"
        active={e.tools.snap}
        action={() => e.updateTools({ snap: !e.tools.snap })}
      >
        {e.tools.snap && <I.Check />}
      </Row>
    </Popup>
  )
}
function Search({ e }: { e: Editor }) {
  const [query, update] = useState('')
  const [n, setN] = useState(0)
  const matches = Object.values(e.doc)
    .filter(isItem)
    .filter((i) =>
      [i.text, i.tag, i.owner, i.name, i.link].some((v) =>
        v?.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    )
  function jump(id: number, keep = false) {
    if (!matches.length) return
    const index = (id + matches.length) % matches.length
    setN(index)
    e.focusItem(matches[index])
    if (keep) e.panel = 'search'
  }
  return (
    <Popup
      x={e.width < 720 ? 8 : Math.min(364, e.width - 342)}
      y={66}
      width={334}
      className="search"
      label="Поиск"
    >
      <div className="bar">
        <I.Search />
        <input
          autoFocus
          placeholder="Найти на доске"
          aria-label="Поиск"
          value={query}
          onChange={(ev) => {
            setN(0)
            update(ev.target.value)
          }}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter' || ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
              ev.preventDefault()
              jump(ev.key === 'ArrowDown' ? n + 1 : ev.key === 'ArrowUp' ? n - 1 : n, ev.key !== 'Enter')
            }
          }}
        />
        <Btn label="Закрыть" icon={I.X} action={() => e.hideMenus()} />
      </div>
      <Sep />
      {!matches.length ? (
        <p className="hint">{query ? 'Ничего не найдено' : 'На доске ещё нет текста'}</p>
      ) : (
        <>
          <div className="hint">Объектов · {matches.length}</div>
          {matches.slice(0, 75).map((i, k) => (
            <Row
              key={i.id}
              label={i.text || i.name || i.tag || i.link || 'Объект'}
              active={k === n}
              icon={i.kind === 'note' ? I.Note : I.LetterT}
              action={() => jump(k)}
            >
              <small>{e.pages.findIndex((p) => p.id === i.page) + 1}</small>
            </Row>
          ))}
        </>
      )}
    </Popup>
  )
}
function Profile({ e }: { e: Editor }) {
  useSyncExternalStore(account.subscribe, account.snapshot)
  const peers = [...e.room.peers.values()]
  return (
    <Popup x={e.width - 8} y={66} align="end" width={270} label="Участники">
      <div className="profile-label">
        <strong>{e.room.me.name}</strong>
        <Btn label="Изменить имя" icon={I.Pencil} action={() => e.showModal('profile')} />
      </div>
      <div className="hint">{e.status}</div>
      <Row
        icon={I.User}
        label={
          account.user
            ? 'Аккаунт · ' + account.user.login
            : account.scope
              ? 'Мой аккаунт'
              : 'Войти или зарегистрироваться'
        }
        action={() => e.openBoard('profile')}
      />
      {account.scope && (
        <div className="hint">
          {account.problem ||
            (account.pending
              ? 'Обновляем каталог…'
              : account.records.some((r) => r.key === e.room.key)
                ? 'Доска в вашем аккаунте'
                : 'Добавьте доску через «Перенести с устройства» в каталоге')}
        </div>
      )}
      <Sep />
      <div className="hint">На доске · {peers.length + 1}</div>
      {peers.map((p) => (
        <Row
          key={p.id}
          icon={I.Pointer2}
          style={{ color: p.color }}
          label={p.name}
          action={() => {
            if (e.doc[p.page]) e.setPage(p.page)
            if (p.x !== undefined && p.y !== undefined) e.setCamera({ x: p.x, y: p.y, z: e.z })
            e.hideMenus()
          }}
        >
          {p.view && <I.Eye />}
          {e.pages.length > 1 && (
            <small>стр. {e.pages.findIndex((page) => page.id === p.page) + 1 || '—'}</small>
          )}
        </Row>
      ))}
      <Row
        icon={e.hidePointers ? I.Eye : I.EyeOff}
        label={e.hidePointers ? 'Показывать курсоры' : 'Скрыть курсоры'}
        action={() => {
          e.hidePointers = !e.hidePointers
          store('hidePointers', e.hidePointers)
          e.notify()
        }}
      />
      <Row label="Пригласить по ссылке" icon={I.UserPlus} action={() => e.showModal('share')} />
    </Popup>
  )
}
function Title({ e }: { e: Editor }) {
  const [editing, set] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (editing) ref.current?.select()
  }, [editing])
  return (
    <div className="float titlebox">
      <button
        className="wordmark"
        aria-label="Мои доски"
        data-tip="Мои доски"
        onClick={() => e.openBoard('boards')}
      >
        штрих
      </button>
      {editing ? (
        <input
          ref={ref}
          autoFocus
          aria-label="Название доски"
          defaultValue={e.name}
          maxLength={120}
          onBlur={(ev) => {
            if (ev.target.value.trim() && ev.target.value.trim() !== e.name)
              e.meta({ name: ev.target.value.trim() })
            set(false)
          }}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') ev.currentTarget.blur()
            if (ev.key === 'Escape') {
              ev.stopPropagation()
              ev.currentTarget.value = e.name
              set(false)
            }
          }}
        />
      ) : (
        <button
          className="board-title"
          data-tip={e.viewer ? 'Название доски' : 'Переименовать доску'}
          disabled={e.viewer}
          onClick={() => {
            e.hideMenus()
            set(true)
          }}
        >
          <span>{e.name}</span>
        </button>
      )}
    </div>
  )
}
export function Header({ e }: { e: Editor }) {
  const peers = [...e.room.peers.values()]
  const initial = e.room.me.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toLocaleUpperCase()
  const t = e.doc.meta
  return (
    <>
      <div className="headleft">
        <div className="float">
          <Btn
            icon={I.Menu}
            label="Главное меню"
            popup
            active={['menu', 'recent', 'grid'].includes(e.panel)}
            action={() => e.toggle('menu')}
          />
        </div>
        <Title e={e} />
        <div className="float search-toggle">
          <Btn
            icon={I.Search}
            label="Поиск по доске"
            keys="Ctrl F"
            popup
            active={e.panel === 'search'}
            action={() => e.toggle('search')}
          />
        </div>
        {!e.viewer && (
          <div className="float history">
            <Btn
              icon={I.ArrowBackUp}
              label="Отменить"
              keys="Ctrl Z"
              disabled={!e.room.undoStack.length && !e.edit}
              action={() => e.undo()}
            />
            <Btn
              icon={I.ArrowForwardUp}
              label="Повторить"
              keys="Ctrl Shift Z"
              disabled={!e.room.redoStack.length}
              action={() => e.undo(true)}
            />
            <Btn
              className="clear-button"
              icon={I.Trash}
              label="Очистить всю доску"
              disabled={!Object.values(e.doc).some(isItem)}
              action={() => e.showModal('clearAll')}
            />
          </div>
        )}
        {e.viewer && (
          <div className="float view-label" data-tip="Доступ только для чтения">
            <I.Eye />
            <span>Просмотр</span>
          </div>
        )}
        {(!e.room.connected || !!e.room.pending.length) && (
          <span role="status" className={'saving' + (e.room.connected ? ' sync' : '')} data-tip={e.status}>
            {e.room.connected ? <I.CloudUpload /> : <I.CloudOff />}
          </span>
        )}
      </div>
      <div className="headright">
        {peers.length > 0 && (
          <div className="presence">
            {peers.slice(0, 3).map((p) => (
              <button
                key={p.id}
                aria-label={'Участник ' + p.name}
                data-tip={p.name}
                style={{ background: p.color }}
                onClick={() => e.toggle('profile')}
              >
                {[...p.name][0].toLocaleUpperCase()}
              </button>
            ))}
            {peers.length > 3 && <b>+{peers.length - 3}</b>}
          </div>
        )}
        <div className="float team">
          <Btn
            label="Чат"
            keys="C"
            icon={I.MessageCirclePlus}
            active={e.dock === 'chat'}
            action={() => e.showDock('chat')}
          >
            {e.unread > 0 && <b className="badge">{e.unread}</b>}
          </Btn>
          <Btn
            label="Таймер"
            className="timer-toggle"
            icon={I.Alarm}
            popup
            active={e.panel === 'timer'}
            action={() => e.toggle('timer')}
          >
            {(!!t.end || !!t.left) && <ClockFace e={e} small />}
          </Btn>
          <Btn
            label="Задачи"
            className="task-toggle"
            icon={I.SquareRoundedCheck}
            active={e.dock === 'tasks'}
            action={() => e.showDock('tasks')}
          />
        </div>
        <div className="float people">
          <Btn label="Поделиться" keys="S" icon={I.UserPlus} action={() => e.showModal('share')} />
          <Btn label="Изменить моё имя" className="my-name" action={() => e.showModal('profile')}>
            <span
              className="avatar"
              style={{ borderColor: e.room.me.color + '55', backgroundColor: e.room.me.color + '0a' }}
            >
              {initial}
            </span>
            <span className="nickname" dir="auto">
              {e.room.me.name}
            </span>
          </Btn>
          <Btn
            label="Профиль и участники"
            className="profile-toggle"
            popup
            active={e.panel === 'profile'}
            action={() => e.toggle('profile')}
          >
            <I.ChevronDown />
          </Btn>
        </div>
      </div>
      {e.panel === 'menu' && <MainMenu e={e} />}
      {e.panel === 'recent' && <RecentBoards e={e} />}
      {e.panel === 'grid' && <GridMenu e={e} />}
      {e.panel === 'search' && <Search e={e} />}
      {e.panel === 'timer' && <Timer e={e} />}
      {e.panel === 'profile' && <Profile e={e} />}
      {e.panel === 'context' && (
        <Popup x={e.contextPoint.x} y={e.contextPoint.y} width={250} label="Действия">
          <Operations e={e} />
        </Popup>
      )}
    </>
  )
}
function Pages({ e }: { e: Editor }) {
  const [detail, set] = useState('')
  return (
    <Popup
      x={8}
      y={e.isSmall ? e.height - 124 : e.height - 66}
      above
      width={306}
      className="pages-menu"
      label="Страницы"
    >
      <div className="bar section-title">
        <strong>Страницы</strong>
        <span className="spacer" />
        <Btn label="Закрыть" icon={I.X} action={() => e.hideMenus()} />
      </div>
      <div className="scroll-area">
        {e.pages.map((p, n) => {
          const list = itemsOf(e.doc, p.id)
          return (
            <div key={p.id} className={'page-entry' + (p.id === e.page ? ' here' : '')}>
              <div className="bar">
                <button type="button" className="page-link" onClick={() => e.setPage(p.id)}>
                  <div className="thumbnail">
                    <Preview doc={e.doc} items={list} />
                  </div>
                  <span>
                    <strong>{p.name}</strong>
                    <small>Объектов · {list.length}</small>
                  </span>
                </button>
                {!e.viewer && (
                  <Btn
                    label="Настроить страницу"
                    icon={I.Dots}
                    active={detail === p.id}
                    action={() => set(detail === p.id ? '' : p.id)}
                  />
                )}
              </div>
              {detail === p.id && (
                <div className="bar page-actions">
                  <Btn label="Переименовать" icon={I.Pencil} action={() => e.showModal('pageName', p.id)} />
                  <Btn
                    label="Создать копию"
                    icon={I.Copy}
                    action={() => {
                      e.setPage(p.id)
                      e.addPage(true)
                    }}
                  />
                  {[I.ArrowUp, I.ArrowDown].map((Icon, j) => {
                    const other = e.pages[n + (j ? 1 : -1)]
                    return (
                      <Btn
                        label={j ? 'Вниз' : 'Вверх'}
                        key={j}
                        icon={Icon}
                        disabled={!other}
                        action={() => {
                          if (other)
                            e.room.commit([
                              { ...p, z: other.z },
                              { ...other, z: p.z },
                            ])
                        }}
                      />
                    )
                  })}
                  <Btn
                    label="Удалить страницу"
                    icon={I.Trash}
                    disabled={e.pages.length < 2}
                    action={() => e.showModal('removePage', p.id)}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
      {!e.viewer && (
        <button className="secondary" onClick={() => e.addPage()}>
          <I.Plus />
          Новая страница
        </button>
      )}
    </Popup>
  )
}
function ZoomMenu({ e }: { e: Editor }) {
  const [value, setValue] = useState(String(Math.round(e.z * 100)))
  return (
    <Popup
      x={e.width - 54}
      y={e.height - (e.isSmall ? 124 : 66)}
      above
      align="end"
      width={235}
      label="Масштаб"
    >
      <form
        className="bar zoom-input"
        onSubmit={(ev) => {
          ev.preventDefault()
          e.zoom((Number(value) || 100) / 100)
          e.hideMenus()
        }}
      >
        <input
          type="number"
          aria-label="Масштаб в процентах"
          min={3}
          max={800}
          autoFocus
          onFocus={(ev) => ev.target.select()}
          value={value}
          onChange={(ev) => setValue(ev.target.value)}
        />
        <span>%</span>
        <button type="submit" className="primary" aria-label="Применить">
          <I.Check />
        </button>
      </form>
      <Sep />
      <Row
        icon={I.ZoomReset}
        label="Масштаб 100%"
        keys="0"
        action={() => {
          e.zoom(1)
          e.hideMenus()
        }}
      />
      <Row icon={I.ArrowAutofitWidth} label="Показать всё" keys="1" action={() => e.fit()} />
      <Row
        icon={I.Focus2}
        label="К выделению"
        keys="2"
        disabled={!e.selection.length}
        action={() => e.fit(e.active)}
      />
      <Row
        icon={I.Map}
        label="Мини-карта"
        active={e.showMap}
        action={() => {
          e.showMap = !e.showMap
          e.hideMenus()
        }}
      />
    </Popup>
  )
}
export function Footer({ e }: { e: Editor }) {
  const more = e.pages.length > 1
  const idx = e.pages.findIndex((p) => p.id === e.page)
  const b = e.screenArea
  return (
    <>
      {e.screenBorder && (
        <div aria-hidden className="screen-border" style={{ left: b.x, top: b.y, width: b.w, height: b.h }} />
      )}
      <div className="float pages">
        <Btn
          label="Страницы"
          icon={I.LayoutBottombar}
          active={e.panel === 'pages'}
          popup
          action={() => e.toggle('pages')}
        >
          {more && (
            <span className="counter">
              {idx + 1} / {e.pages.length}
            </span>
          )}
        </Btn>
        {more && !e.viewer && <Btn label="Новая страница" icon={I.Plus} action={() => e.addPage()} />}
      </div>
      <div className="float zoom">
        <Btn
          label="Рамки экрана"
          keys="G"
          icon={I.FocusCentered}
          className={e.lesson ? 'has-lesson' : ''}
          active={e.panel === 'screen'}
          popup
          action={() => e.toggle('screen')}
        />
        <Btn
          label="Мини-карта"
          icon={I.Map}
          className="map-btn"
          active={e.showMap}
          action={() => {
            e.showMap = !e.showMap
            e.notify()
          }}
        />
        <Btn label="Показать всё" keys="1" icon={I.ArrowAutofitWidth} action={() => e.fit()} />
        <Btn
          label="Уменьшить"
          keys="−"
          icon={I.Minus}
          disabled={e.z <= 0.03}
          action={() => e.zoomStep(false)}
        />
        <Btn
          label="Масштаб"
          className="percent"
          popup
          active={e.panel === 'zoom'}
          action={() => e.toggle('zoom')}
        >
          {Math.round(e.z * 100)}%
        </Btn>
        <Btn label="Увеличить" keys="+" icon={I.Plus} disabled={e.z >= 8} action={() => e.zoomStep(true)} />
        <Btn label="Помощь" icon={I.Help} className="help-btn" action={() => e.showModal('help')} />
      </div>
      {e.panel === 'pages' && <Pages e={e} />}
      {e.panel === 'screen' && <ScreenMenu e={e} />}
      {e.panel === 'zoom' && <ZoomMenu e={e} />}
      {e.showMap && (
        <div className="float map" aria-label="Мини-карта">
          <Preview items={e.items} view={e.view} doc={e.doc} go={(p) => e.setCamera({ ...p, z: e.z })} />
          <Btn
            label="Закрыть карту"
            icon={I.X}
            className="close"
            action={() => {
              e.showMap = false
              e.notify()
            }}
          />
        </div>
      )}
    </>
  )
}
function Chat({ e }: { e: Editor }) {
  const [text, change] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const messages = e.room.messages
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [messages.length, messages.at(-1)?.id])
  const send = () => {
    if (e.room.sendChat(text)) change('')
    else if (!e.room.online) e.notice('Сообщение можно отправить после восстановления связи')
  }
  return (
    <>
      <div ref={list} className="scroll-area messages">
        {!messages.length && (
          <div className="empty">
            <I.Messages />
            <strong>Обсуждение доски</strong>
            <p>Здесь появятся сообщения участников.</p>
            <button className="secondary" onClick={() => e.showModal('share')}>
              <I.UserPlus />
              Пригласить
            </button>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={'chat-line' + (m.author === e.room.client ? ' own' : '')}>
            <div>
              <strong style={{ color: m.color }}>{m.name}</strong>
              <time>{new Date(m.time).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}</time>
            </div>
            <p>{m.text}</p>
          </div>
        ))}
      </div>
      {e.viewer ? (
        <div className="hint">Доступ только для чтения</div>
      ) : (
        <div className="compose">
          <textarea
            autoFocus
            maxLength={2000}
            rows={2}
            placeholder="Сообщение…"
            aria-label="Сообщение"
            value={text}
            onChange={(ev) => change(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) {
                ev.preventDefault()
                send()
              }
            }}
          />
          <Btn label="Отправить" icon={I.Send2} disabled={!text.trim() || !e.room.online} action={send} />
        </div>
      )}
    </>
  )
}
function Tasks({ e }: { e: Editor }) {
  const tasks = Object.values(e.doc)
    .filter(isItem)
    .filter((i) => i.kind === 'card')
  const complete = tasks.filter((i) => i.done).length
  return (
    <>
      {tasks.length > 0 && (
        <div className="tasks-progress">
          Завершено {complete} из {tasks.length}
          <progress value={complete} max={tasks.length} />
        </div>
      )}
      <div className="scroll-area tasks">
        {!tasks.length && (
          <div className="empty">
            <I.CheckupList />
            <strong>Здесь пока нет задач</strong>
            <p>Создайте карточку на доске. Её можно будет отметить выполненной.</p>
          </div>
        )}
        {tasks.map((i) => (
          <div className="task" key={i.id}>
            <Btn
              icon={i.done ? I.SquareCheck : I.Square}
              label={i.done ? 'Возобновить' : 'Завершить'}
              disabled={i.locked || e.viewer}
              action={() => e.room.commit([{ ...i, done: !i.done }])}
            />
            <button className={i.done ? 'task-done' : ''} onClick={() => e.focusItem(i)}>
              <span>{i.text || 'Задача'}</span>
              <small>{[i.owner, (e.doc[i.page] as Page)?.name].filter(Boolean).join(' · ')}</small>
            </button>
          </div>
        ))}
      </div>
      {!e.viewer && (
        <button
          className="secondary"
          onClick={() => {
            if (e.isSmall) e.showDock('tasks')
            e.addAt('card', e.insertPoint)
          }}
        >
          <I.Plus />
          Новая карточка
        </button>
      )}
    </>
  )
}
export function Dock({ e }: { e: Editor }) {
  return (
    <aside className="float dock">
      <div className="bar">
        <h3>{e.dock === 'chat' ? 'Чат' : 'Задачи'}</h3>
        <span className="spacer" />
        <Btn icon={I.X} label="Закрыть" action={() => e.showDock(e.dock)} />
      </div>
      <Sep />
      {e.dock === 'chat' ? <Chat e={e} /> : <Tasks e={e} />}
    </aside>
  )
}
