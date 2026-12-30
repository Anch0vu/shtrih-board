import { useState, useEffect, useRef, useSyncExternalStore } from 'react'
import {
  IconCloudCheck,
  IconLogin2,
  IconLogout2,
  IconDevices,
  IconUserShield,
  IconKey,
  IconDeviceLaptop,
} from '@tabler/icons-react'
import * as I from './icons.ts'
import { Btn, Dialog } from './Common.tsx'
import { account } from '../accounts/client.ts'
import { guestRecents, profile, read, removeGuestRecord, savedDocument } from '../board/sync.ts'
import type { Recent } from '../board/sync.ts'
import './accounts.css'

type Notify = (message: string) => void
type Close = () => void
type AuthMode = 'login' | 'register'
const formatError = (err: unknown) => (err instanceof Error ? err.message : 'Не удалось сохранить данные.')
function Secret({
  label,
  value,
  set,
  create = false,
  autoFocus = false,
}: {
  label: string
  value: string
  set: (v: string) => void
  create?: boolean
  autoFocus?: boolean
}) {
  const [visible, toggle] = useState(false)
  return (
    <div className="field">
      <label htmlFor={'pw-' + label.replaceAll(' ', '-')}>{label}</label>
      <div className="ac-secret">
        <input
          id={'pw-' + label.replaceAll(' ', '-')}
          data-first={autoFocus || undefined}
          required
          minLength={create ? 12 : 1}
          maxLength={256}
          value={value}
          onChange={(ev) => set(ev.target.value)}
          type={visible ? 'text' : 'password'}
          autoComplete={create ? 'new-password' : 'current-password'}
          placeholder={create ? 'От 12 символов' : 'Введите пароль'}
        />
        <Btn
          label={visible ? 'Скрыть пароль' : 'Показать пароль'}
          icon={visible ? I.EyeOff : I.Eye}
          action={() => toggle(!visible)}
        />
      </div>
    </div>
  )
}
export function SignIn({ initial, close, finish }: { initial: AuthMode; close: Close; finish: Close }) {
  const [login, setLogin] = useState(''),
    [password, pass] = useState(''),
    [again, repeat] = useState('')
  const [mode, choose] = useState(initial),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const create = mode === 'register'
  const [guest] = useState(profile)
  const [display, setDisplay] = useState(/^Гость \d+$/.test(guest.name) ? '' : guest.name)
  const box = useRef<HTMLInputElement>(null)
  async function submit() {
    if (!login.trim() || !password || busy) return
    if (create && password !== again) return fail('Пароли не совпадают.')
    fail('')
    wait(true)
    try {
      const pref = create ? { name: display.trim() || guest.name, color: guest.color } : undefined
      await account.login(create, login.trim(), password, pref)
      finish()
    } catch (error) {
      fail(formatError(error))
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog
      title={create ? 'Создать аккаунт' : 'Войти в «Штрих»'}
      close={() => {
        if (!busy) close()
      }}
    >
      <p className="subtitle">
        {create
          ? 'Сохраните логин и пароль. Восстановить пароль по почте пока нельзя.'
          : 'Откройте свои доски на любом устройстве.'}
      </p>
      <form
        className="ac-form"
        onSubmit={(ev) => {
          ev.preventDefault()
          void submit()
        }}
      >
        <label className="field">
          Логин
          <input
            ref={box}
            required
            data-first
            name="username"
            value={login}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={create ? 'Придумайте логин' : 'Ваш логин'}
            minLength={3}
            maxLength={32}
            onChange={(ev) => setLogin(ev.target.value)}
          />
        </label>
        {create && (
          <label className="field">
            Имя на доске
            <input
              value={display}
              maxLength={40}
              autoComplete="nickname"
              placeholder={guest.name}
              onChange={(ev) => setDisplay(ev.target.value)}
            />
          </label>
        )}
        <Secret label="Пароль" create={create} value={password} set={pass} />
        {create && <Secret label="Повторите пароль" create value={again} set={repeat} />}
        {error && (
          <p className="danger" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? (create ? 'Создаём аккаунт…' : 'Входим…') : create ? 'Создать аккаунт' : 'Войти'}
        </button>
        <div className="ac-switch">
          {create ? 'Уже есть аккаунт?' : 'Впервые здесь?'}
          <button
            type="button"
            className="ac-link"
            disabled={busy}
            onClick={() => {
              choose(create ? 'login' : 'register')
              fail('')
              pass('')
              repeat('')
              box.current?.focus()
            }}
          >
            {create ? 'Войти' : 'Создать аккаунт'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
function ChangePassword({ close, notify }: { close: Close; notify: Notify }) {
  const [old, prev] = useState(''),
    [next, change] = useState(''),
    [again, repeat] = useState('')
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  return (
    <Dialog
      title="Сменить пароль"
      close={() => {
        if (!busy) close()
      }}
    >
      <p className="subtitle">На остальных устройствах потребуется войти заново.</p>
      <form
        className="ac-form"
        onSubmit={async (ev) => {
          ev.preventDefault()
          if (busy) return
          if (next !== again) return fail('Новые пароли не совпадают.')
          wait(true)
          fail('')
          try {
            await account.password(old, next)
            close()
            notify('Пароль изменён')
          } catch (e) {
            fail(formatError(e))
          } finally {
            wait(false)
          }
        }}
      >
        <input
          type="text"
          readOnly
          name="username"
          autoComplete="username"
          value={account.user?.login || ''}
          hidden
        />
        <Secret label="Текущий пароль" value={old} set={prev} autoFocus />
        <Secret label="Новый пароль" value={next} set={change} create />
        <Secret label="Повторите пароль" value={again} set={repeat} create />
        {error && (
          <p className="danger" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? 'Сохраняем…' : 'Сохранить пароль'}
        </button>
      </form>
    </Dialog>
  )
}

export function Transfer({ close, notify }: { close: Close; notify: Notify }) {
  const [rows, setRows] = useState(guestRecents)
  const [picked, select] = useState<string[]>([]),
    [busy, wait] = useState(false)
  const [progress, step] = useState(0),
    [error, fail] = useState('')
  const owner = useRef(account.scope)
  const mark = (key: string) =>
    select((old) => (old.includes(key) ? old.filter((k) => k !== key) : [...old, key]))
  async function move() {
    if (busy || !picked.length) return
    wait(true)
    fail('')
    step(0)
    const list = rows.filter((r) => picked.includes(r.key))
    const complete = new Set<string>()
    try {
      for (const row of list) {
        if (!account.scope || owner.current !== account.scope)
          throw Error('Аккаунт изменился. Откройте список заново.')
        const existing = account.records.some((r) => r.key === row.key)
        if (!(await account.transfer(row))) throw Error('Не удалось перенести карточку.')
        if (!existing) {
          const doc = await savedDocument(row.key).catch(() => undefined)
          if (doc && account.scope === owner.current)
            account.scheduleThumbnail(row.key, doc, read('page:' + row.key, ''), true)
        }
        if (owner.current !== account.scope) throw Error('Аккаунт изменился.')
        removeGuestRecord(row.key)
        complete.add(row.key)
        step(complete.size)
      }
      await account.refresh(true)
      close()
      notify('Доски в аккаунте · ' + complete.size)
    } catch (e) {
      setRows(guestRecents())
      select(picked.filter((k) => !complete.has(k)))
      fail(formatError(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog
      title="Перенести доски"
      close={() => {
        if (!busy) close()
      }}
    >
      <p className="subtitle">
        Выберите свои доски из этого браузера. Они появятся в аккаунте <strong>{account.user?.login}</strong>{' '}
        и исчезнут из гостевого списка. Ссылки и рисунки сохранятся.
      </p>
      <button
        className="ac-link ac-all"
        disabled={busy}
        onClick={() => select(picked.length === rows.length ? [] : rows.map((r) => r.key))}
      >
        {picked.length === rows.length ? 'Снять выделение' : 'Выбрать все'}
      </button>
      <div className="ac-transfer">
        {rows.map((r: Recent) => (
          <label key={r.key}>
            <input
              type="checkbox"
              checked={picked.includes(r.key)}
              disabled={busy}
              onChange={() => mark(r.key)}
            />
            <span>
              <strong>{r.name}</strong>
              <small>
                {r.key.startsWith('v-') ? 'Просмотр' : 'Редактирование'} ·{' '}
                {new Date(r.time).toLocaleDateString('ru')}
                {r.hidden ? ' · Скрыта' : ''}
              </small>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p className="danger" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button className="secondary" disabled={busy} onClick={close}>
          Позже
        </button>
        <button className="primary" disabled={busy || !picked.length} onClick={move}>
          {busy
            ? 'Переносим ' + progress + ' из ' + picked.length
            : 'Перенести' + (picked.length ? ' · ' + picked.length : '')}
        </button>
      </div>
    </Dialog>
  )
}
export function AccountBadge({ open }: { open: (mode: AuthMode) => void }) {
  if (!account.scope)
    return (
      <button className="ac-enter" onClick={() => open('login')}>
        <IconLogin2 />
        Войти
      </button>
    )
  return null
}
export function CloudStatus({ transfer, count }: { transfer: Close; count: number }) {
  useSyncExternalStore(account.subscribe, account.snapshot)
  if (!account.scope)
    return account.message ? (
      <div className="ac-message" role="status">
        {account.message}
      </div>
    ) : null
  return (
    <div className="ac-status">
      <span className={account.problem ? 'ac-alert' : ''} role="status">
        {account.problem ? <I.CloudOff /> : <IconCloudCheck />}
        {account.problem ||
          account.message ||
          (account.pending
            ? 'Сохраняем в аккаунте…'
            : account.syncing
              ? 'Обновляем список…'
              : 'Сохранено в аккаунте')}
      </span>
      <Btn
        label="Обновить список досок"
        icon={I.Refresh}
        disabled={account.syncing}
        action={() => void account.refresh(true)}
      />
      {count > 0 && account.user && (
        <button className="ac-link" onClick={transfer}>
          <I.CloudUpload />
          Перенести с устройства · {count}
        </button>
      )}
    </div>
  )
}
export function AccountBox({ open, notify }: { open: (mode: AuthMode) => void; notify: Notify }) {
  useSyncExternalStore(account.subscribe, account.snapshot)
  const [busy, wait] = useState(false),
    [dialog, setDialog] = useState<'password' | 'others' | ''>('')
  useEffect(() => {
    if (!account.user) setDialog('')
  }, [account.user])
  const perform = async (action: () => Promise<void>) => {
    if (busy) return
    wait(true)
    try {
      await action()
    } catch (error) {
      notify(formatError(error))
    } finally {
      wait(false)
    }
  }
  return (
    <section className="cb-form ac-box">
      {account.scope ? (
        <>
          <div className="ac-id">
            <span>
              <IconUserShield />
            </span>
            <div>
              <strong>{account.user?.login || 'Мой аккаунт'}</strong>
              <small>
                <IconDevices />
                Активные сеансы · {account.sessions}
              </small>
            </div>
            <button
              disabled={busy}
              className="ac-link"
              onClick={() =>
                perform(async () => {
                  await account.logout()
                  location.hash = 'boards'
                })
              }
            >
              <IconLogout2 />
              Выйти
            </button>
          </div>
          {account.user && (
            <div className="ac-options">
              <button className="ac-link" onClick={() => setDialog('password')}>
                <IconKey />
                Сменить пароль
              </button>
              {account.sessions > 1 && (
                <button className="ac-link" onClick={() => setDialog('others')}>
                  Выйти на других устройствах
                </button>
              )}
            </div>
          )}
          {dialog === 'password' && <ChangePassword close={() => setDialog('')} notify={notify} />}
          {dialog === 'others' && (
            <Dialog title="Завершить другие сеансы?" close={() => setDialog('')}>
              <p>
                На этом устройстве вход сохранится. Для доступа к каталогу с других устройств понадобится
                пароль. Общие ссылки на доски останутся действительными.
              </p>
              <div className="actions">
                <button className="secondary" disabled={busy} onClick={() => setDialog('')}>
                  Отмена
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    perform(async () => {
                      await account.logoutOthers()
                      setDialog('')
                      notify('Остальные сеансы завершены')
                    })
                  }
                >
                  Завершить сеансы
                </button>
              </div>
            </Dialog>
          )}
        </>
      ) : (
        <>
          <div className="ac-id">
            <span>
              <IconDeviceLaptop />
            </span>
            <div>
              <strong>Гостевой режим</strong>
              <small>Список досок доступен в этом браузере</small>
            </div>
          </div>
          <div className="ac-options">
            <button className="ac-link" onClick={() => open('login')}>
              <IconLogin2 />
              Войти в аккаунт
            </button>
            <button className="ac-link" onClick={() => open('register')}>
              Создать аккаунт
            </button>
          </div>
        </>
      )}
    </section>
  )
}
