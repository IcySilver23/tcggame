import type { ComponentType } from 'react'
import { DEAL_VENUE_ICON, DEAL_VENUE_META, DEALS_GATE, dealVenueLabel, isDealVenue, type DealVenueId } from '../route-meta'
import { useStore } from '../store'
import { Icon } from '../ui/icons'
import { Button, EmptyState, ProgressBar, Select, Tabs, type TabItem } from '../ui/components'
import { useIsNarrow } from '../lib/use-is-narrow'
import { PawnShopView } from './PawnShop'
import { YardSalesView } from './YardSales'
import { FleaMarketView } from './FleaMarket'
import { EstateSalesView } from './EstateSales'
import { LocalDealsView } from './LocalDeals'
import { BidBayView } from './BidBay'
import { LiveShoppingView } from './LiveShopping'

/**
 * The DEALS hub (roadmap item 1.0).
 *
 * Seven venues used to be seven sidebar rows, seven gates and seven hint rows.
 * They're one door now — but nothing about the progression moved: every venue
 * keeps its own sales threshold, it just prints on a tab instead of the nav.
 *
 * Tab order is BY GATE and then fixed forever. It must never re-sort by live
 * progress: where BidBay lives in the row has to be the same on day 1 and day
 * 200, or muscle memory is worthless. Gate order happens to read as a ladder,
 * and the "next goal" line always points at the first locked rung.
 */
export type { DealVenueId }
export { DEALS_GATE, dealVenueLabel, isDealVenue }

export type DealVenue = {
  id: DealVenueId
  label: string
  /** Sales count required to open this venue — unchanged from the old nav rows. */
  gate: number
  hint: string
  /** What you come here to do. Hover-only: the tabs stay uncluttered. */
  verb: string
  Component: ComponentType
}

const DEAL_COMPONENTS: Record<DealVenueId, ComponentType> = {
  pawn: PawnShopView,
  yard: YardSalesView,
  local: LocalDealsView,
  flea: FleaMarketView,
  bidbay: BidBayView,
  estate: EstateSalesView,
  live: LiveShoppingView,
}

export const DEAL_VENUES: DealVenue[] = DEAL_VENUE_META.map((v) => ({ ...v, Component: DEAL_COMPONENTS[v.id] }))

const go = (id: DealVenueId) => {
  window.location.hash = `#/deals/${id}`
}

export function DealsView({ venue }: { venue?: string }) {
  const { state } = useStore()
  // Before state lands, App renders nothing as locked either — showing seven
  // lock tabs for half a second on a veteran save would read as a regression.
  const ready = !!state?.progress
  const sales = state?.progress?.salesCount ?? 0
  const isOpen = (v: DealVenue) => !ready || sales >= v.gate

  const narrow = useIsNarrow()
  const active =
    DEAL_VENUES.find((v) => v.id === venue) ??
    DEAL_VENUES.find((v) => isOpen(v)) ??
    DEAL_VENUES[0]
  const activeLocked = ready && sales < active.gate
  const next = ready ? DEAL_VENUES.find((v) => sales < v.gate) : undefined
  const nearestOpen = DEAL_VENUES.find((v) => isOpen(v))
  const openCount = DEAL_VENUES.filter(isOpen).length
  const Body = active.Component

  const tabItems: TabItem<DealVenueId>[] = DEAL_VENUES.map((v) => {
    const open = isOpen(v)
    return {
      id: v.id,
      label: v.label,
      icon: DEAL_VENUE_ICON[v.id],
      title: `${v.label} — ${v.verb}${open ? '' : ` (${v.hint} — ${sales}/${v.gate})`}`,
      locked: !open,
      gate: open ? undefined : `${sales}/${v.gate}`,
    }
  })

  return (
    <div className="dh">
      <div className="dh-bar">
        <div className="dh-bar-intro">
          <span className="dh-kicker"><Icon name="handshake" size={13} /> Deals</span>
          <span className="dh-summary">{ready ? `${openCount} of ${DEAL_VENUES.length} venues open` : `${DEAL_VENUES.length} venues`}</span>
        </div>

        {narrow ? (
          <Select
            aria-label="Deal venue"
            className="dh-venue-select"
            value={active.id}
            onChange={(e) => go(e.target.value as DealVenueId)}
          >
            {DEAL_VENUES.map((v) => {
              const open = isOpen(v)
              return (
                <option key={v.id} value={v.id}>
                  {v.label}{open ? '' : ` — ${sales}/${v.gate} sales`}
                </option>
              )
            })}
          </Select>
        ) : (
          <Tabs
            items={tabItems}
            value={active.id}
            onChange={go}
            ariaLabel="Deal venues"
            className="dh-tabs"
          />
        )}

        {next && (
          <div className="dh-next" title={`${next.label} — ${next.hint}`}>
            <span className="dh-next-ico"><Icon name="lock" size={14} /></span>
            <span className="dh-next-text">Next: <b>{next.label}</b> · {next.hint}</span>
            <ProgressBar value={sales} max={next.gate} label={`Progress to ${next.label}`} />
            <span className="dh-next-count">{sales}/{next.gate}</span>
          </div>
        )}
      </div>

      {activeLocked ? (
        <div className="dh-locked">
          <h1 className="sr-only">{active.label}</h1>
          <EmptyState
            icon="lock"
            title={`${active.label} opens at ${active.gate} sales`}
            text={`You've made ${sales}. ${active.gate - sales} more ${
              active.gate - sales === 1 ? 'sale' : 'sales'
            } unlocks it — every path counts: the Market, the Buylist, the Trading Post, your shop cases.`}
            action={
              nearestOpen && nearestOpen.id !== active.id ? (
                <Button variant="primary" iconRight="arrow-right" onClick={() => go(nearestOpen.id)}>
                  Head to {nearestOpen.label}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="dh-body">
          <Body />
        </div>
      )}
    </div>
  )
}
