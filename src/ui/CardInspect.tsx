import { useCallback, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { CardImg, RarityBadge, SlabCard, fmtUsd } from '../components'
import type { CardRow } from '../types'
import { Badge, Button, useFocusTrap } from './components'
import { Icon } from './icons'

// ---------------------------------------------------------------------------
// CardInspect — full-screen card viewer shared by the Collection gallery and
// Binder pockets. Big art leads; value, printing facts and actions sit beside
// it. Arrow keys move through the list, Esc closes, and focus returns to the
// tile that opened it. The card still renders through CardImg/SlabCard, so the
// fallback art chain, foil and slab frame stay exactly the same.
// ---------------------------------------------------------------------------

export type InspectItem = {
  cardId: string
  name: string
  setName?: string | null
  number?: string | null
  rarity?: string | null
  imageSmall?: string | null
  imageLarge?: string | null
  priceUsd?: number | null
  valueUsd?: number | null
  valueLabel?: string
  ownedQty?: number | null
  variant?: string | null
  variantLabel?: string | null
  condition?: string | null
  grade?: string | null
  note?: string | null
}

/** Turn a catalogue card row into an inspector item (market price and artist note). */
export function cardRowInspectItem(c: CardRow): InspectItem {
  return {
    cardId: c.id,
    name: c.name,
    setName: c.set_name ?? null,
    number: c.number ?? null,
    rarity: c.rarity,
    imageSmall: c.image_small,
    imageLarge: c.image_large,
    priceUsd: c.price?.usd ?? null,
    valueLabel: 'Market price',
    ownedQty: c.ownedQty ?? null,
    note: c.artist ? `Illustrated by ${c.artist}` : null,
  }
}

export function CardInspect({ items, index, onIndexChange, onClose, onOpenDetails }: {
  items: InspectItem[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  onOpenDetails: (cardId: string) => void
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const openerRef = useFocusTrap(true, dialogRef)
  const item = items[index]
  const count = items.length

  const go = useCallback((delta: number) => {
    if (count <= 1) return
    onIndexChange((index + delta + count) % count)
  }, [count, index, onIndexChange])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); return }
      if (e.key === 'ArrowRight') { e.preventDefault(); go(1); return }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, onClose])

  if (!item) return null

  const src = item.imageLarge ?? item.imageSmall ?? null
  const price = item.priceUsd ?? item.valueUsd ?? null
  const meta = [item.setName, item.number ? `#${item.number}` : null].filter(Boolean).join(' · ')
  const hasBadges = !!(item.rarity || item.condition || item.variantLabel || item.grade || item.ownedQty)

  return createPortal(
    <div className="ci-backdrop">
      <div
        className="ci-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Card inspection: ${item.name}`}
        tabIndex={-1}
        ref={dialogRef}
      >
        <header className="ci-top">
          <div className="ci-top-title">
            <Icon name="maximize" size={14} />
            <span>Card inspection</span>
            <b>{item.name}</b>
          </div>
          <div className="ci-top-actions">
            {count > 1 && <span className="ci-top-count">{index + 1} / {count}</span>}
            <button
              type="button"
              className="ci-close"
              aria-label="Close card inspection"
              title="Close (Esc)"
              onClick={onClose}
              data-autofocus
            >
              <Icon name="x" size={18} />
            </button>
          </div>
        </header>

        <div className="ci-main">
          <div className="ci-stage">
            <div className="ci-card-glow" aria-hidden />
            <div className="ci-card">
              {item.grade
                ? <SlabCard src={src} alt={item.name} grade={item.grade} setName={item.setName} cardNo={item.number} cardId={item.cardId} variant={item.variant} rarity={item.rarity} />
                : <CardImg src={src} alt={item.name} cardId={item.cardId} variant={item.variant} rarity={item.rarity} noZoom />}
            </div>
          </div>

          <aside className="ci-info">
            <div className="ci-kicker"><Icon name="sparkles" size={13} /> Inspect</div>
            <h2>{item.name}</h2>
            {meta && <div className="ci-sub">{meta}</div>}
            {hasBadges && (
              <div className="ci-badges">
                {item.rarity && <RarityBadge rarity={item.rarity} />}
                {item.grade && <Badge tone="accent">{item.grade}</Badge>}
                {item.condition && <Badge>{item.condition}</Badge>}
                {item.variantLabel && <Badge>{item.variantLabel}</Badge>}
                {item.ownedQty && item.ownedQty > 1
                  ? <Badge tone="positive">Owned ×{item.ownedQty}</Badge>
                  : item.ownedQty ? <Badge tone="positive">Owned</Badge> : null}
              </div>
            )}
            {price != null && (
              <div className="ci-price-box">
                <span>{item.valueLabel ?? 'Market value'}</span>
                <b>{fmtUsd(price)}</b>
              </div>
            )}
            {item.note && <p className="ci-info-note">{item.note}</p>}
            <div className="ci-actions">
              <Button
                variant="primary"
                icon="library"
                onClick={() => {
                  // Hand focus back to the tile/row before the sheet opens, so the
                  // sheet's focus trap can return there when it closes.
                  if (openerRef.current?.isConnected) openerRef.current.focus()
                  onOpenDetails(item.cardId)
                }}
              >Full card details</Button>
              <Button variant="secondary" onClick={onClose}>Close</Button>
            </div>
            <div className="ci-nav">
              <Button variant="secondary" size="sm" icon="chevron-left" disabled={count <= 1} onClick={() => go(-1)} aria-label="Previous card">Prev</Button>
              <span className="ci-nav-count">{count > 1 ? `${index + 1} of ${count}` : 'Single card'}</span>
              <Button variant="secondary" size="sm" iconRight="chevron-right" disabled={count <= 1} onClick={() => go(1)} aria-label="Next card">Next</Button>
            </div>
            <div className="ci-hint"><kbd>←</kbd><kbd>→</kbd> browse <span>·</span> <kbd>Esc</kbd> close</div>
          </aside>
          <span className="ci-live" aria-live="polite">{`${item.name}, ${index + 1} of ${count}`}</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
