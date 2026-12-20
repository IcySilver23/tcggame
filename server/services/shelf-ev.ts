// Automated shelf EV check (ECO-2).
//
// Every shelf product must sell for at least its expected average return:
// average return above shelf price is a repeatable money loop. Daily deals are
// the one explicit exception: they are temporary (end at the game-day
// boundary), visible on the shelf, and limited to one purchase per game day by
// dailydeals.claimDealToday() and buySealed(). Everything else fails the check.
//
// The check runs after derived-data changes (price syncs, simulated-market
// rolls, sealed refreshes, catalogue/pull-table rebuilds) through the debounced
// listener below, and on daily deals when the board is recorded. Tests call
// assertShelfEv() directly.
import { onDerivedDataChanged } from '../lib/derived-cache'
import { round2 } from './market'
import * as dailydeals from './dailydeals'
import * as shopCatalog from './shop-catalog'

const EPS = 1e-6
const CHECK_DEBOUNCE_MS = 250

export type ShelfEvViolation = {
  id: string
  name: string
  kind: string
  price: number
  avg: number
  ratio: number
  source: string
}

export type ShelfEvDealException = {
  id: string
  name: string
  kind: string
  shelfPrice: number
  dealPrice: number
  avg: number
  discountPct: number
  endsAt: string
  limit: 'one purchase per game day'
}

export type ShelfEvReport = {
  checked: number
  violations: ShelfEvViolation[]
  exceptions: ShelfEvDealException[]
}

export type ShelfEvOptions = {
  /** Test hook: override the shelf price read for one product. */
  priceFor?: (id: string, shelfPrice: number) => number | undefined
}

function packsIn(row: Record<string, unknown>): number {
  const n = Number(row.packs ?? 1)
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.floor(n)) : 1
}

/**
 * Measure every shelf product's expected average return against its shelf
 * price. Daily-deal discounts that push the till price under the average are
 * returned separately as explicit one-per-game-day exceptions; any base shelf
 * price under the average is a violation.
 */
export function checkShelfEv(options: ShelfEvOptions = {}): ShelfEvReport {
  const rows = shopCatalog.listProducts() as Record<string, unknown>[]
  const violations: ShelfEvViolation[] = []
  const exceptions: ShelfEvDealException[] = []
  let checked = 0

  for (const row of rows) {
    const id = String(row.id)
    const detail = shopCatalog.productDetail(id)
    if (!detail) continue
    checked++
    const shelfPrice = round2(detail.market)
    const price = round2(options.priceFor ? (options.priceFor(id, shelfPrice) ?? shelfPrice) : shelfPrice)
    const avg = round2(detail.est.avg * packsIn(row))
    if (avg > price + EPS) {
      violations.push({
        id,
        name: String(row.name ?? id),
        kind: String(row.kind ?? ''),
        price,
        avg,
        ratio: price > 0 ? avg / price : Infinity,
        source: detail.price_source,
      })
      continue
    }

    // A daily deal is allowed to dip under average return only while the base
    // shelf price is clean; the board itself is the explicit temporary limit.
    const deal = row.deal as { discountPct: number; surcharge?: number; endsAt: string } | undefined
    if (deal && price > 0) {
      const dealPrice = round2(dailydeals.discountedPrice(price, deal.discountPct) + (deal.surcharge ?? 0))
      if (avg > dealPrice + EPS) {
        exceptions.push({
          id,
          name: String(row.name ?? id),
          kind: String(row.kind ?? ''),
          shelfPrice: price,
          dealPrice,
          avg,
          discountPct: deal.discountPct,
          endsAt: deal.endsAt,
          limit: 'one purchase per game day',
        })
      }
    }
  }

  return { checked, violations, exceptions }
}

/** Throw when any shelf product's base price is under its average return. */
export function assertShelfEv(options: ShelfEvOptions = {}): ShelfEvReport {
  const report = checkShelfEv(options)
  if (report.violations.length > 0) {
    const lines = report.violations
      .slice(0, 8)
      .map((v) => `${v.id} ($${v.price.toFixed(2)} shelf vs $${v.avg.toFixed(2)} avg, ${v.ratio.toFixed(2)}x)`)
    const more = report.violations.length > 8 ? ` and ${report.violations.length - 8} more` : ''
    throw new Error(`shelf EV check failed: ${report.violations.length} product(s) sell under average return: ${lines.join(', ')}${more}`)
  }
  return report
}

let lastReport: (ShelfEvReport & { at: string; reason: string }) | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let pendingReason = 'price sync'

/** Run the check now and log the result; used by automatic hooks. */
export function autoCheckShelfEv(reason: string): ShelfEvReport {
  const report = checkShelfEv()
  lastReport = { ...report, at: new Date().toISOString(), reason }
  if (report.violations.length > 0) {
    console.error(`[shelf-ev] ${reason}: FAILED — ${report.violations.length} product(s) sell under average return`)
    for (const v of report.violations.slice(0, 20)) {
      console.error(`[shelf-ev]   ${v.id}: shelf $${v.price.toFixed(2)} < avg $${v.avg.toFixed(2)} (${v.ratio.toFixed(2)}x)`)
    }
  } else if (report.exceptions.length > 0) {
    console.log(
      `[shelf-ev] ${reason}: ${report.checked} products ok; ${report.exceptions.length} daily-deal exception(s) ` +
        report.exceptions.map((e) => `${e.id} $${e.dealPrice.toFixed(2)} vs $${e.avg.toFixed(2)} (one/day)`).join(', '),
    )
  }
  return report
}

/** Debounced automatic check after a price/catalogue change or deal board. */
export function scheduleShelfEvCheck(reason: string): void {
  pendingReason = reason
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    const why = pendingReason
    try {
      autoCheckShelfEv(why)
    } catch (err) {
      console.error('[shelf-ev] check failed to run:', err instanceof Error ? err.message : err)
    }
  }, CHECK_DEBOUNCE_MS)
  timer.unref?.()
}

/** Last automatic check result, for diagnostics and tests. */
export function lastShelfEvCheck(): (ShelfEvReport & { at: string; reason: string }) | null {
  return lastReport
}

onDerivedDataChanged((reason) => scheduleShelfEvCheck(reason === 'price' ? 'price sync' : 'catalogue change'))
