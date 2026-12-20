import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../ui/icons'
import { NotificationList, type NotificationRow as Notify } from '../ui/Notifications'

// ---------------------------------------------------------------------------
// 🔔 Notifications — the header bell.
//
// Polls the server's short list (deliveries, trade offers, sales) and badges the
// unread count. Clicking a row marks it read and jumps to the screen that can
// act on it; "Mark all read" clears the badge without hunting each one.
// ---------------------------------------------------------------------------

export function NotificationBell() {
  const [rows, setRows] = useState<Notify[]>([])
  const [open, setOpen] = useState(false)
  // "Nothing yet" and "the server never answered" are different sentences, so
  // the panel says which one it means.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const wrap = useRef<HTMLDivElement | null>(null)
  const bell = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  // The panel is fixed to the viewport (a sidebar scroll container would clip
  // anything absolutely positioned inside it), so its corner is measured from
  // the bell and re-measured whenever the page or the sidebar scrolls. That is
  // what stops it hanging over the content while the list scrolls under it.
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  const load = useCallback(() => {
    fetch('/api/notifications')
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
      .then((r) => { setRows(r); setStatus('ready') })
      // A failed poll keeps the last list; only a failure with nothing to show
      // is an error — the 20s poll must not blank the bell.
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  }, [])

  useEffect(() => {
    load()
    const t = window.setInterval(load, 20_000)
    return () => window.clearInterval(t)
  }, [load])

  // Reading or clearing a notice in the Home Mailbox updates this bell too.
  useEffect(() => {
    const onChanged = () => load()
    window.addEventListener('tcglife:notifications-changed', onChanged)
    return () => window.removeEventListener('tcglife:notifications-changed', onChanged)
  }, [load])

  // Click-away and Escape close the panel; the bell itself is inside the wrapper.
  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node
      if (!wrap.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // Keep the panel under the bell: measure on open, then follow scrolls (the
  // event is captured because the sidebar is the thing that scrolls) and the
  // window's own resizes. Scrolling inside the panel itself is ignored.
  useEffect(() => {
    if (!open) { setPos(null); return }
    const place = () => {
      const el = bell.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const width = Math.min(360, window.innerWidth - 24)
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
      const top = Math.max(8, Math.min(r.bottom + 8, window.innerHeight - 180))
      setPos({ top: Math.round(top), left: Math.round(left) })
    }
    place()
    const onScroll = (e: Event) => {
      const t = e.target
      if (t instanceof Node && wrap.current?.contains(t)) return
      if (t instanceof Node && panelRef.current && panelRef.current.contains(t)) return
      place()
    }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', place)
    }
  }, [open])

  const unread = rows.filter((r) => !r.read_at).length

  const markAll = () => {
    fetch('/api/notifications/read-all', { method: 'POST' })
      .then(() => window.dispatchEvent(new Event('tcglife:notifications-changed')))
      .catch(() => {})
  }

  const openOne = (n: Notify) => {
    if (!n.read_at) {
      fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: n.id }),
      }).then(() => window.dispatchEvent(new Event('tcglife:notifications-changed'))).catch(() => {})
    }
    if (n.href) window.location.hash = n.href
    setOpen(false)
  }

  return (
    <div className="notif-wrap" ref={wrap}>
      <button
        ref={bell}
        className={`notif-bell ${unread > 0 ? 'live' : ''} ${open ? 'is-active' : ''}`}
        onClick={() => { setOpen((o) => !o); load() }}
        title={unread > 0 ? `${unread} unread notification${unread === 1 ? '' : 's'}` : 'Notifications'}
        aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}
      >
        <Icon name="bell" size={18} />
        {unread > 0 && <span className="notif-count">{unread > 9 ? '9+' : unread}</span>}
      </button>

      {open && createPortal(
        <div
          ref={panelRef}
          className="notif-panel"
          role="dialog"
          aria-label="Notifications"
          style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
        >
          <NotificationList rows={rows} status={status} onOpen={openOne} onMarkAll={markAll} onRetry={load} />
        </div>,
        document.body,
      )}
    </div>
  )
}
