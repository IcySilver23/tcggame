import { useEffect, useRef } from 'react'
import type { Toast } from '../store'
import { uiSound } from '../audio'
import { Icon, type IconName } from './icons'

const TOAST_ICON: Record<Toast['kind'], IconName> = {
  info: 'info',
  good: 'check-circle',
  bad: 'alert',
}

export function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  const seen = useRef<Set<number> | null>(null)
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(toasts.map((t) => t.id))
      return
    }
    const fresh = toasts.filter((t) => !seen.current!.has(t.id))
    for (const t of fresh) seen.current!.add(t.id)
    if (fresh.length > 0) uiSound(fresh[fresh.length - 1].kind)
  }, [toasts])
  return (
    <div className="toasts ui-toasts" aria-live="polite">
      {toasts.map((t) => (
        <button key={t.id} type="button" className={`toast ui-toast ui-toast-${t.kind}`} onClick={() => onDismiss(t.id)}>
          <Icon name={TOAST_ICON[t.kind]} size={17} />
          <span>{t.text}</span>
        </button>
      ))}
    </div>
  )
}
