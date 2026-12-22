import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type RefObject, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './icons'

// ---------------------------------------------------------------------------
// TCG Life 2.0 design-system primitives. New screens and shell pieces use
// these instead of one-off classes; legacy screens keep their existing CSS
// until their phase migrates them.
// ---------------------------------------------------------------------------

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconRight,
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  icon?: IconName
  iconRight?: IconName
  loading?: boolean
}) {
  return (
    <button
      type="button"
      className={`ui-btn ui-btn-${variant} ui-btn-${size}${className ? ` ${className}` : ''}`}
      disabled={rest.disabled || loading}
      {...rest}
    >
      {loading ? <span className="ui-spinner small" aria-hidden /> : icon ? <Icon name={icon} size={size === 'sm' ? 15 : 17} /> : null}
      {children != null && children !== false && <span>{children}</span>}
      {iconRight && <Icon name={iconRight} size={size === 'sm' ? 15 : 17} />}
    </button>
  )
}

export function IconButton({
  icon,
  label,
  variant = 'ghost',
  size = 'md',
  badge,
  active,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName
  label: string
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  badge?: number | string
  active?: boolean
}) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        className={`ui-btn ui-btn-${variant} ui-btn-${size} ui-icon-btn${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
        {...rest}
      >
        <Icon name={icon} size={size === 'sm' ? 16 : size === 'lg' ? 22 : 18} />
        {badge != null && badge !== 0 && badge !== '' && <span className="ui-btn-badge">{badge}</span>}
      </button>
    </Tooltip>
  )
}

export function Tooltip({ label, children, side = 'top' }: { label: string; children: ReactNode; side?: 'top' | 'bottom' | 'right' | 'left' }) {
  return (
    <span className={`ui-tip ui-tip-${side}`} data-tip={label}>
      {children}
    </span>
  )
}

export type TabItem<T extends string> = {
  id: T
  label: string
  icon?: IconName
  title?: string
  badge?: string | number
  locked?: boolean
  gate?: string
}

export type DensityMode = 'comfortable' | 'compact' | 'list'

export const DENSITIES: { id: DensityMode; icon: IconName; label: string }[] = [
  { id: 'comfortable', icon: 'grid', label: 'Comfortable grid' },
  { id: 'compact', icon: 'boxes', label: 'Compact grid' },
  { id: 'list', icon: 'menu', label: 'List' },
]

export function DensityControl({ value, onChange, label = 'Card density' }: {
  value: DensityMode
  onChange: (density: DensityMode) => void
  label?: string
}) {
  return (
    <div className="cg-seg" role="group" aria-label={label}>
      {DENSITIES.map((d) => (
        <button
          key={d.id}
          type="button"
          className={value === d.id ? 'is-on' : ''}
          aria-pressed={value === d.id}
          aria-label={d.label}
          title={d.label}
          onClick={() => onChange(d.id)}
        >
          <Icon name={d.icon} size={14} />
        </button>
      ))}
    </div>
  )
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
  size = 'md',
}: {
  items: TabItem<T>[]
  value: T
  onChange: (id: T) => void
  ariaLabel: string
  className?: string
  size?: 'sm' | 'md'
}) {
  return (
    <div className={`ui-tabs ui-tabs-${size}${className ? ` ${className}` : ''}`} role="tablist" aria-label={ariaLabel}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={item.id === value}
          className={`ui-tab${item.id === value ? ' is-active' : ''}${item.locked ? ' is-locked' : ''}`}
          title={item.title ?? item.label}
          onClick={() => onChange(item.id)}
        >
          {item.locked ? <Icon name="lock" size={13} /> : item.icon ? <Icon name={item.icon} size={15} /> : null}
          <span>{item.label}</span>
          {item.badge != null && item.badge !== '' && item.badge !== 0 && <span className="ui-tab-badge">{item.badge}</span>}
          {item.locked && item.gate && <span className="ui-tab-gate">{item.gate}</span>}
        </button>
      ))}
    </div>
  )
}

export function Input({
  label,
  hint,
  error,
  leading,
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string; error?: string; leading?: IconName }) {
  const id = useId()
  return (
    <label className={`ui-field${className ? ` ${className}` : ''}`} htmlFor={id}>
      {label && <span className="ui-field-label">{label}</span>}
      <span className={`ui-input-wrap${error ? ' has-error' : ''}`}>
        {leading && <Icon name={leading} size={16} />}
        <input id={id} className="ui-input" {...rest} aria-invalid={error ? true : undefined} />
      </span>
      {error ? <span className="ui-field-error">{error}</span> : hint ? <span className="ui-field-hint">{hint}</span> : null}
    </label>
  )
}

export function Select({ label, hint, className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label?: string; hint?: string }) {
  const id = useId()
  return (
    <label className={`ui-field${className ? ` ${className}` : ''}`} htmlFor={id}>
      {label && <span className="ui-field-label">{label}</span>}
      <span className="ui-select-wrap">
        <select id={id} className="ui-select" {...rest}>{children}</select>
        <Icon name="chevron-down" size={15} />
      </span>
      {hint && <span className="ui-field-hint">{hint}</span>}
    </label>
  )
}

export function Textarea({ label, hint, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: string }) {
  const id = useId()
  return (
    <label className={`ui-field${className ? ` ${className}` : ''}`} htmlFor={id}>
      {label && <span className="ui-field-label">{label}</span>}
      <textarea id={id} className="ui-input ui-textarea" {...rest} />
      {hint && <span className="ui-field-hint">{hint}</span>}
    </label>
  )
}

export function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])
}

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Locks the app's real scroll container (main.content) and the page behind a modal.
 *  Nested dialogs share one lock: the scroll styles are restored only when the
 *  last dialog holding the lock closes. */
let scrollLockCount = 0
let scrollLockState: { scroller: HTMLElement | null; bodyOverflow: string; scrollerOverflow: string } | null = null

export function lockPageScroll(): () => void {
  if (scrollLockCount === 0) {
    const scroller = document.querySelector<HTMLElement>('main.content')
    scrollLockState = {
      scroller,
      bodyOverflow: document.body.style.overflow,
      scrollerOverflow: scroller?.style.overflow ?? '',
    }
  }
  scrollLockCount += 1
  document.body.style.overflow = 'hidden'
  if (scrollLockState?.scroller) scrollLockState.scroller.style.overflow = 'hidden'
  let released = false
  return () => {
    if (released) return
    released = true
    scrollLockCount = Math.max(0, scrollLockCount - 1)
    if (scrollLockCount > 0 || !scrollLockState) return
    document.body.style.overflow = scrollLockState.bodyOverflow
    if (scrollLockState.scroller) scrollLockState.scroller.style.overflow = scrollLockState.scrollerOverflow
    scrollLockState = null
  }
}

/** Keeps Tab inside a modal surface and returns focus to its opener on close. */
export function useFocusTrap(
  open: boolean,
  rootRef: RefObject<HTMLElement | null>,
  fallbackFocus?: () => HTMLElement | null,
) {
  // The returned ref lets a caller hand focus to a new surface before this one closes.
  const openerRef = useRef<HTMLElement | null>(null)
  const fallbackRef = useRef(fallbackFocus)
  fallbackRef.current = fallbackFocus
  const wasOpen = useRef(false)
  // Capture before commit: autoFocus on a field inside the drawer moves focus
  // before useEffect runs, so the opener would otherwise be lost.
  if (open && !wasOpen.current) openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  wasOpen.current = open
  useEffect(() => {
    if (!open) return
    const unlock = lockPageScroll()
    const timer = window.setTimeout(() => {
      const root = rootRef.current
      if (!root || root.contains(document.activeElement)) return
      const target = root.querySelector<HTMLElement>('[data-autofocus]') ?? root.querySelector<HTMLElement>(FOCUSABLE) ?? root
      target.focus()
    }, 20)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const root = rootRef.current
      if (!root) return
      const els = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
      if (els.length === 0) return
      const first = els[0]
      const last = els[els.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === root)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('keydown', onKey)
      unlock()
      const opener = openerRef.current
      const canUseOpener = !!opener && opener !== document.body && opener !== document.documentElement && opener.isConnected && !opener.matches(':disabled')
      if (canUseOpener) {
        opener.focus({ preventScroll: true })
        if (document.activeElement === opener) return
      }
      const fallback = fallbackRef.current?.()
      if (fallback && fallback !== document.body && fallback.isConnected) fallback.focus({ preventScroll: true })
    }
  }, [open, rootRef])
  return openerRef
}

export function Dialog({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = 'md',
  className,
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  subtitle?: ReactNode
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  useEscape(open, onClose)
  useFocusTrap(open, panelRef)
  if (!open) return null
  return createPortal(
    <div className="ui-dialog-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={panelRef} tabIndex={-1} className={`ui-dialog ui-dialog-${size}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        {(title || subtitle) && (
          <div className="ui-dialog-head">
            <div>
              {title && <h2 className="ui-dialog-title">{title}</h2>}
              {subtitle && <div className="ui-dialog-sub">{subtitle}</div>}
            </div>
            <IconButton icon="x" label="Close" size="sm" onClick={onClose} />
          </div>
        )}
        <div className="ui-dialog-body">{children}</div>
        {footer && <div className="ui-dialog-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  side = 'right',
  width = 420,
  children,
  footer,
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  subtitle?: ReactNode
  side?: 'right' | 'left'
  width?: number
  children: ReactNode
  footer?: ReactNode
}) {
  const panelRef = useRef<HTMLElement | null>(null)
  useEscape(open, onClose)
  useFocusTrap(open, panelRef)
  if (!open) return null
  return createPortal(
    <div className="ui-drawer-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside ref={panelRef} tabIndex={-1} className={`ui-drawer ui-drawer-${side}`} style={{ width: `min(${width}px, 94vw)` }} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        {(title || subtitle) && (
          <div className="ui-dialog-head">
            <div>
              {title && <h2 className="ui-dialog-title">{title}</h2>}
              {subtitle && <div className="ui-dialog-sub">{subtitle}</div>}
            </div>
            <IconButton icon="x" label="Close" size="sm" onClick={onClose} />
          </div>
        )}
        <div className="ui-drawer-body">{children}</div>
        {footer && <div className="ui-dialog-foot">{footer}</div>}
      </aside>
    </div>,
    document.body,
  )
}

export function ProgressBar({ value, max = 100, tone = 'accent', label }: { value: number; max?: number; tone?: 'accent' | 'positive' | 'negative' | 'neutral'; label?: string }) {
  const pct = Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0))
  return (
    <div className={`ui-progress ui-progress-${tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value)} aria-label={label}>
      <span style={{ width: `${pct}%` }} />
    </div>
  )
}

export function Spinner({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  return <span className={`ui-spinner ui-spinner-${size}`} role="status" aria-label="Loading" />
}

export function LoadingState({ text = 'Loading…' }: { text?: string }) {
  return (
    <div className="ui-loading" role="status">
      <Spinner />
      <span>{text}</span>
    </div>
  )
}

export function EmptyState({ icon = 'sparkles', title, text, action }: { icon?: IconName; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="ui-empty">
      <span className="ui-empty-icon"><Icon name={icon} size={24} /></span>
      <b>{title}</b>
      {text && <p>{text}</p>}
      {action && <div className="ui-empty-action">{action}</div>}
    </div>
  )
}

export function Card({
  children,
  className,
  interactive,
  as: As = 'div',
  ...rest
}: {
  children: ReactNode
  className?: string
  interactive?: boolean
  as?: 'div' | 'button' | 'article'
} & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={`ui-card${interactive ? ' is-interactive' : ''}${className ? ` ${className}` : ''}`} {...rest}>
      {children}
    </As>
  )
}

export function StatTile({ label, value, note, icon, tone = 'default' }: { label: string; value: ReactNode; note?: ReactNode; icon?: IconName; tone?: 'default' | 'accent' | 'positive' | 'negative' }) {
  return (
    <div className={`ui-stat ui-stat-${tone}`}>
      {icon && <span className="ui-stat-icon"><Icon name={icon} size={17} /></span>}
      <span className="ui-stat-label">{label}</span>
      <b className="ui-stat-value">{value}</b>
      {note && <span className="ui-stat-note">{note}</span>}
    </div>
  )
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'positive' | 'negative' }) {
  return <span className={`ui-badge ui-badge-${tone}`}>{children}</span>
}

export type MenuItem = {
  id: string
  label: string
  icon?: IconName
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
  hint?: string
}

export function ContextMenu({
  trigger,
  items,
  align = 'right',
  label = 'More actions',
}: {
  trigger?: ReactNode
  items: MenuItem[]
  align?: 'left' | 'right'
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div className="ui-menu-wrap" ref={wrap}>
      <button type="button" className="ui-btn ui-btn-ghost ui-btn-md ui-icon-btn" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {trigger ?? <Icon name="more" size={18} />}
      </button>
      {open && (
        <div className={`ui-menu ui-menu-${align}`} role="menu">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={`ui-menu-item${item.danger ? ' is-danger' : ''}`}
              disabled={item.disabled}
              title={item.hint}
              onClick={() => { setOpen(false); item.onSelect() }}
            >
              {item.icon && <Icon name={item.icon} size={15} />}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
