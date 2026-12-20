import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, type ReleaseGiftState } from '../api'
import { fmtUsd } from '../format'
import { useStore } from '../store'
import { useEscape, useFocusTrap } from '../ui/components'
import { Icon } from '../ui/icons'

// The 1.0 beta thank-you pop-up. It opens once per save after the game state
// loads, stays until the player claims the one-time gift, then confirms the
// reward and lets them into the game. The server owns the claim flag and the
// cash, so a reload or a second window can never pay the gift twice.

const CONFETTI_COLORS = ['#f4c95d', '#ff8f7a', '#84e3c8', '#9db7ff', '#ffb4e6', '#fff2b2']

export function ReleaseGift({
  onStatus,
}: {
  /** Reports whether the startup check is done and whether the pop-up is open. */
  onStatus?: (checked: boolean, open: boolean) => void
}) {
  const loaded = useStore((s) => s.state !== null)
  const refreshState = useStore((s) => s.refreshState)
  const toast = useStore((s) => s.toast)
  const [info, setInfo] = useState<ReleaseGiftState | null>(null)
  const [visible, setVisible] = useState(false)
  const [claimed, setClaimed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const claimRef = useRef<HTMLButtonElement | null>(null)
  const onStatusRef = useRef(onStatus)
  onStatusRef.current = onStatus

  useFocusTrap(visible, panelRef)

  const close = () => {
    setVisible(false)
    onStatusRef.current?.(true, false)
  }
  useEscape(visible && claimed, close)

  // The Claim button becomes Back to the game when the gift lands; keep focus
  // on it so keyboard players can close the confirmation with Enter.
  useEffect(() => {
    if (visible && claimed && !busy) claimRef.current?.focus()
  }, [visible, claimed, busy])

  useEffect(() => {
    if (!loaded) return
    let alive = true
    api
      .releaseGift()
      .then((s) => {
        if (!alive) return
        setInfo(s)
        setClaimed(s.claimed)
        setVisible(!s.claimed)
        onStatusRef.current?.(true, !s.claimed)
      })
      .catch(() => {
        if (alive) onStatusRef.current?.(true, false)
      })
    return () => {
      alive = false
    }
  }, [loaded])

  if (!visible || !info) return null

  const amount = fmtUsd(info.cash)
  const shortAmount = amount.replace(/\.00$/, '')

  const claim = async () => {
    if (busy || claimed) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.claimReleaseGift()
      setInfo(r.state)
      setClaimed(true)
      await refreshState()
      window.dispatchEvent(new Event('tcglife:release-gift-claimed'))
      toast(`Thank you! ${fmtUsd(r.cash)} added to your cash.`, 'good')
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not claim the gift.'
      if (/already claimed/i.test(msg)) {
        try {
          const latest = await api.releaseGift()
          setInfo(latest)
          setClaimed(true)
          await refreshState()
        } catch {
          setError(msg)
        }
      } else {
        setError(msg)
      }
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div
      className={`rg-backdrop${claimed ? ' is-claimed' : ''}`}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && claimed) close()
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="rg-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rg-title"
        aria-describedby="rg-desc"
      >
        {claimed && (
          <div className="rg-confetti" aria-hidden>
            {Array.from({ length: 22 }).map((_, i) => (
              <i
                key={i}
                style={{
                  left: `${(i * 37 + 4) % 96}%`,
                  background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                  animationDelay: `${(i % 7) * 0.07}s`,
                  animationDuration: `${1.15 + (i % 5) * 0.22}s`,
                }}
              />
            ))}
          </div>
        )}
        <div className="rg-kicker">
          <Icon name="sparkles" size={13} /> TCG Life 1.0 · Official release
        </div>
        <div className="rg-medal" aria-hidden>
          <Icon name={claimed ? 'check-circle' : 'gift'} size={38} />
        </div>
        <h2 id="rg-title">{claimed ? 'Your gift is claimed' : 'Thank you for playing the beta'}</h2>
        <div id="rg-desc" className="rg-copy">
          {claimed ? (
            <p>
              TCG Life is officially 1.0, and you helped get it here. Enjoy the celebration, and thank you for
              playing.
            </p>
          ) : (
            <p>
              TCG Life is officially out of beta. Thank you for playing, testing and sharing the game while it grew.
              Every pack, trade and bug report helped shape 1.0.
            </p>
          )}
        </div>
        <div className={`rg-reward${claimed ? ' is-claimed' : ''}`}>
          <div>
            <span className="rg-reward-label">
              {claimed ? 'Gift added to your cash' : 'Your 1.0 thank-you gift'}
            </span>
            <strong className="rg-reward-amount">{amount}</strong>
            <span className="rg-reward-note">
              {claimed ? 'One-time beta thank-you · saved' : 'One-time gift · added when you claim'}
            </span>
          </div>
          <span className="rg-reward-icon" aria-hidden>
            <Icon name={claimed ? 'check-circle' : 'crown'} size={26} />
          </span>
        </div>
        {claimed && (
          <div className="rg-success" role="status">
            <Icon name="check-circle" size={16} /> Added to your cash — check your balance above.
          </div>
        )}
        {error && (
          <div className="rg-error" role="alert">
            {error}
          </div>
        )}
        <button
          ref={claimRef}
          type="button"
          className="rg-claim"
          data-autofocus
          onClick={claimed ? close : claim}
          disabled={busy}
        >
          {busy ? (
            <>
              <span className="ui-spinner small" aria-hidden /> Claiming…
            </>
          ) : claimed ? (
            <>
              Back to the game <Icon name="arrow-right" size={17} />
            </>
          ) : (
            <>
              <Icon name="gift" size={18} /> Claim {shortAmount}
            </>
          )}
        </button>
        <p className="rg-foot">
          {claimed ? 'Thank you for being part of TCG Life.' : 'This gift can be claimed once on this save.'}
        </p>
      </div>
    </div>,
    document.body,
  )
}
