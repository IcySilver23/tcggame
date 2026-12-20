import { Icon, type IconName } from './icons'

// Reusable notification list — the header bell and future notification
// surfaces render the same rows and states.

export type NotificationRow = {
  id: number
  kind: string
  title: string
  body: string | null
  href: string | null
  read_at: string | null
  created_at: string
}

const ICON: Record<string, IconName> = { delivery: 'package', trade: 'handshake', sale: 'banknote', system: 'bell' }

function ago(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const h = Math.round(mins / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

export function NotificationList({
  rows,
  status,
  onOpen,
  onMarkAll,
  onRetry,
  title = 'Notifications',
}: {
  rows: NotificationRow[]
  status: 'loading' | 'ready' | 'error'
  onOpen: (row: NotificationRow) => void
  onMarkAll: () => void
  onRetry: () => void
  title?: string
}) {
  const unread = rows.filter((r) => !r.read_at).length
  return (
    <>
      <div className="notif-head">
        <b>{title}</b>
        {unread > 0 && (
          <button
            type="button"
            className="notif-all notif-markall"
            onClick={onMarkAll}
            aria-label={`Mark all ${unread} unread notification${unread === 1 ? '' : 's'} as read`}
          >
            Mark all read ({unread})
          </button>
        )}
      </div>
      {status === 'error' && rows.length === 0 ? (
        <div className="notif-empty">
          Couldn't load notifications — the server did not answer. Nothing was changed.{' '}
          <button type="button" className="notif-all" onClick={onRetry}>Try again</button>
        </div>
      ) : status === 'loading' && rows.length === 0 ? (
        <div className="notif-empty">Checking for new notifications…</div>
      ) : rows.length === 0 ? (
        <div className="notif-empty">Nothing yet — deliveries, trade offers and sales land here.</div>
      ) : (
        <div className="notif-list">
          {rows.map((n) => (
            <button key={n.id} type="button" className={`notif-row ${n.read_at ? 'read' : ''}`} onClick={() => onOpen(n)}>
              <span className="notif-ico" aria-hidden><Icon name={ICON[n.kind] ?? 'bell'} size={16} /></span>
              <span className="notif-txt">
                <b>{n.title}</b>
                {n.body && <em>{n.body}</em>}
                <i>{ago(n.created_at)}</i>
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}
