import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Editor } from './board/editor.ts'
import { account } from './accounts/client.ts'
import { validKey } from './board/model.ts'
import { Catalog } from './ui/Catalog.tsx'
import { Header, Footer, Dock } from './ui/Chrome.tsx'
import { Tools, ToolPopup } from './ui/Tools.tsx'
import { Selection, TextEditor } from './ui/Selection.tsx'
import { Dialogs } from './ui/Dialogs.tsx'
import { Tooltip, Btn } from './ui/Common.tsx'
import * as I from './ui/icons.ts'

function Peers({ e }: { e: Editor }) {
  useSyncExternalStore(e.subscribePointers, e.pointerSnapshot)
  if (e.hidePointers) return null
  return (
    <div className="pointers">
      {[...e.room.peers.values()].map((peer) => {
        if (peer.page !== e.page || peer.x === undefined || peer.y === undefined) return null
        const p = e.project({ x: peer.x, y: peer.y })
        return (
          <div key={peer.id} className="pointer" style={{ left: p.x, top: p.y, color: peer.color }}>
            <I.Pointer2Filled />
            <span style={{ backgroundColor: peer.color }}>{peer.name}</span>
          </div>
        )
      })}
    </div>
  )
}
function Embedded({ e }: { e: Editor }) {
  const i = e.item(e.activeEmbed)
  if (i?.kind !== 'embed' || !i.src || new URL(i.src).origin === location.origin) return null
  const p = e.project(i)
  return (
    <div className="embedded" style={{ left: p.x, top: p.y, width: i.w * e.z, height: i.h * e.z }}>
      <iframe
        title={new URL(i.src).hostname}
        src={i.src}
        sandbox="allow-scripts allow-forms allow-presentation"
        referrerPolicy="no-referrer"
        allow="fullscreen"
      />
      <div className="float">
        <Btn
          label="Открыть отдельно"
          icon={I.ExternalLink}
          action={() => window.open(i.src, '_blank', 'noreferrer,noopener')}
        />
        <Btn
          label="Закрыть сайт"
          icon={I.X}
          action={() => {
            e.activeEmbed = ''
            e.notify()
          }}
        />
      </div>
    </div>
  )
}
function TimerNotice({ e }: { e: Editor }) {
  const [shown, show] = useState(false)
  const until = e.doc.meta.end
  useEffect(() => {
    show(false)
    if (!until || until <= e.room.now) return
    let close = 0
    const id = setTimeout(
      () => {
        show(true)
        close = window.setTimeout(() => show(false), 7500)
      },
      Math.min(86400000, until - e.room.now),
    )
    return () => {
      clearTimeout(id)
      clearTimeout(close)
    }
  }, [until])
  return shown ? (
    <button className="float timer-end" onClick={() => show(false)}>
      <I.Bell />
      Время вышло
      <I.X />
    </button>
  ) : null
}
export function App() {
  const [route, go] = useState(() => location.hash.slice(1))
  const ready = useSyncExternalStore(account.subscribe, () => account.ready)
  useEffect(() => {
    void account.start()
    const change = () => go(location.hash.slice(1))
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  if (!ready)
    return (
      <div className="toast" role="status">
        Открываем доски…
      </div>
    )
  return validKey(route) ? (
    <Board key={route} />
  ) : (
    <Catalog key={route} section={route === 'files' || route === 'profile' ? route : 'boards'} />
  )
}
function Board() {
  const [e] = useState(() => new Editor())
  const canvas = useRef<HTMLCanvasElement>(null),
    overlay = useRef<HTMLCanvasElement>(null)
  useSyncExternalStore(e.subscribe, e.snapshot)
  useLayoutEffect(() => {
    e.start(canvas.current!, overlay.current!)
    return () => e.dispose()
  }, [e])
  useEffect(() => {
    const outside = (ev: PointerEvent) => {
      if (!(ev.target instanceof Element) || ev.target.closest('dialog,.pop,.text-editor,.selection,.branch'))
        return
      if (e.sub) {
        e.sub = ''
        e.notify()
      }
      if (e.panel && !ev.target.closest('[aria-expanded],.wordmark,.surface')) e.hideMenus()
      if (e.edit && !ev.target.closest('.surface,.history')) e.finishEdit()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [e])
  const session = e.room
  return (
    <main
      className={
        'editor' + (e.isSmall ? ' compact' : '') + (e.isDark ? ' night' : '') + (e.dock ? ' docked' : '')
      }
    >
      <canvas
        className="surface"
        id="board"
        aria-label="Холст для рисования"
        tabIndex={0}
        ref={canvas}
        style={{ cursor: e.interaction.cursor }}
      />
      <canvas className="surface upper" aria-hidden ref={overlay} />
      {e.edit && <TextEditor e={e} key={e.edit.item.id} />}
      {e.activeEmbed && <Embedded e={e} />}
      <Peers e={e} />
      {e.hideUI ? (
        <div className="float unhide">
          <Btn
            label="Показать панели"
            keys="U"
            icon={I.Eye}
            action={() => {
              e.hideUI = false
              e.notify()
            }}
          />
        </div>
      ) : (
        <>
          <Header e={e} />
          <Tools e={e} />
          <Footer e={e} />
          {e.dock && <Dock e={e} />}
          <Selection e={e} />
          <ToolPopup e={e} />
        </>
      )}
      {e.modal && <Dialogs e={e} key={e.modal} />}
      {session.fatal ? (
        <div className="connection-error">
          <div className="float">
            <I.CloudOff />
            <h3>{session.fatal}</h3>
            <button className="primary" onClick={() => e.openBoard()}>
              Новая доска
            </button>
          </div>
        </div>
      ) : (
        (!session.loaded || (e.loading && !e.modal)) && (
          <div className="toast" role="status">
            {e.loading || 'Открываем доску…'}
          </div>
        )
      )}
      {!session.online && session.loaded && !session.fatal && (
        <span className="offline">{session.status}</span>
      )}
      {e.toast && (
        <div role="status" className="toast">
          {e.toast}
        </div>
      )}
      {e.downloadReady && (
        <div className="float download-ready" role="status">
          <I.FileCheck />
          <span>Файл готов</span>
          <a href={e.downloadReady.url} download={e.downloadReady.filename} title={e.downloadReady.filename}>
            Скачать ещё раз
          </a>
          <Btn label="Закрыть уведомление" icon={I.X} action={e.dismissDownload} />
        </div>
      )}
      <TimerNotice e={e} />
      <Tooltip />
    </main>
  )
}
