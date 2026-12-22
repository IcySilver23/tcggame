import { db, nowIso } from '../lib/db'
import { valueOf, gradedPriceOf, round2, CONDITION_MULT, type Condition } from './market'
import { priceOf as sealedPriceOf, priceDetail as sealedPriceDetail } from './sealed'
import { conditionMultiplier as sealedConditionMult } from './sealedfutures'

// ---------------------------------------------------------------------------
// Net worth history — a weekly chart of cash + holdings on the Home dashboard.
// Live snapshots are recorded as the game runs; past weeks are reconstructed
// from the activity log, anchored to the nearest later live cash snapshot (or
// current cash when there is no later snapshot). Pack openings are stock
// leaving the shelf, not a cash outflow, so they never count as cash.
// ---------------------------------------------------------------------------

const WEEK_MS = 7 * 24 * 3600_000
const CASH_TOLERANCE = 0.011

export function weekStart(iso: string): string {
  const d = new Date(iso)
  const day = (d.getUTCDay() + 6) % 7 // Monday = 0
  const w = new Date(d)
  w.setUTCDate(d.getUTCDate() - day)
  return w.toISOString().slice(0, 10)
}

function weekCut(week: string): string {
  const d = new Date(week + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + 7)
  return d.toISOString()
}

type Totals = { cash: number; collection: number; listed: number; sealed: number; building: number; netWorth: number }

/** Live totals, mirroring /api/state's math. */
export function currentTotals(): Totals {
  const cash = (db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number }).cash

  const inv = db
    .prepare(
      `SELECT card_id, variant, condition, quantity, graded_grade, status, listing_price
       FROM inventory WHERE status != 'sold'`,
    )
    .all() as { card_id: string; variant: string; condition: string; quantity: number; graded_grade: string | null; status: string; listing_price: number | null }[]

  let collection = 0
  let listed = 0
  for (const r of inv) {
    const v = r.graded_grade
      ? gradedPriceOf(r.card_id, r.graded_grade).usd ?? 0
      : valueOf(r.card_id, r.variant || 'normal', (r.condition as Condition) || 'NM')
    const total = v * r.quantity
    // 'listed' asks are stack totals (per-unit × quantity), matching sale proceeds.
    if (r.status === 'listed') listed += (r.listing_price ?? v) * r.quantity
    else collection += total // includes rows at the grader (still raw value)
  }

  let sealed = 0
  const sealedRows = db.prepare(`SELECT product_id, quantity, cost, condition FROM sealed_inventory WHERE COALESCE(is_fake, 0) = 0
    UNION ALL SELECT product_id, quantity, cost, condition FROM shop_case_sealed`).all() as { product_id: string; quantity: number; cost: number; condition: string }[]
  for (const r of sealedRows) {
    const condMult = sealedConditionMult(sealedPriceDetail(r.product_id).oopMonths, r.condition === 'worn' ? 'worn' : 'fresh')
    sealed += r.quantity * (sealedPriceOf(r.product_id).market || r.cost) * condMult // market value at condition — sealed appreciates
  }

  const debt = (db.prepare(`SELECT COALESCE(SUM(balance),0) AS n FROM loans WHERE status = 'active'`).get() as { n: number }).n
  const sealedDebt = (db.prepare(`SELECT COALESCE(SUM(balance),0) AS n FROM sealed_loans WHERE status = 'active'`).get() as { n: number }).n
  // The building you own (v0.5.97): bought at deed price, mortgage already
  // counted in debt — so buying nets to ~zero and paying it off is pure gain.
  // MAX() over the table (not WHERE id=1): a save with no shop yet still needs
  // a row back, or .get() returns undefined.
  const building = (db.prepare(`SELECT COALESCE(MAX(deed_price),0) AS n FROM shop`).get() as { n: number }).n
  return { cash: round2(cash), collection: round2(collection), listed: round2(listed), sealed: round2(sealed), building: round2(building), netWorth: round2(cash + collection + listed + sealed - debt - sealedDebt + building) }
}

/** Upsert this week's snapshot with live values. */
export function recordSnapshot(): void {
  const t = currentTotals()
  const week = weekStart(nowIso())
  db.prepare(
    `INSERT INTO networth_history (week, cash, collection, listed, sealed, net_worth, snapshotted_at, backfilled)
     VALUES (@week, @cash, @collection, @listed, @sealed, @netWorth, @at, 0)
     ON CONFLICT(week) DO UPDATE SET
       cash = @cash, collection = @collection, listed = @listed, sealed = @sealed,
       net_worth = @netWorth, snapshotted_at = @at, backfilled = 0`,
  ).run({ week, cash: t.cash, collection: t.collection, listed: t.listed, sealed: t.sealed, netWorth: t.netWorth, at: nowIso() })
}

// ---------------------------------------------------------------------------
// Backfill — reconstruct past weeks from the honest records we keep.
// ---------------------------------------------------------------------------

type CashActivity = { amount: number; created_at: string }
type LiveAnchor = { cash: number; at: string }

function cashTrail(): CashActivity[] {
  // db.ts migrates legacy negative pack-opening rows to 0. Filter them here as
  // well so a missed migration can never count an opening as a cash outflow.
  return db
    .prepare(
      `SELECT amount, created_at FROM activity_log
       WHERE amount IS NOT NULL AND NOT (kind = 'pack' AND amount < 0)
       ORDER BY id ASC`,
    )
    .all() as CashActivity[]
}

function completedWeeks(trail: CashActivity[]): { week: string; cut: string }[] {
  if (trail.length === 0) return []
  const firstWeek = weekStart(trail[0].created_at)

  // Past completed-week boundaries. A boundary at Monday 00:00Z closes the
  // PREVIOUS week — its label is that earlier Monday, not the boundary date.
  const weeks: { week: string; cut: string }[] = []
  const first = new Date(firstWeek + 'T00:00:00Z').getTime()
  for (let t = first + WEEK_MS; t < Date.now(); t += WEEK_MS) {
    weeks.push({ week: new Date(t - WEEK_MS).toISOString().slice(0, 10), cut: new Date(t).toISOString() })
  }
  return weeks
}

function liveAnchors(): LiveAnchor[] {
  return db
    .prepare(`SELECT cash, snapshotted_at AS at FROM networth_history WHERE backfilled = 0 ORDER BY snapshotted_at ASC`)
    .all() as LiveAnchor[]
}

function liveCashNow(): number {
  const row = db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number } | undefined
  return Number(row?.cash ?? 1000)
}

function activityBetween(trail: CashActivity[], after: string, until: string): number {
  let sum = 0
  for (const r of trail) if (r.created_at > after && r.created_at <= until) sum += r.amount
  return round2(sum)
}

/**
 * Cash at a completed-week cut, anchored to the nearest later live cash
 * snapshot (or current live cash when no snapshot is later than the cut).
 * Walking backwards from real cash avoids drift from cash moves the activity
 * log never recorded.
 */
function cashAtCut(
  cut: string,
  trail: CashActivity[],
  anchors: LiveAnchor[],
  fallbackCash: number,
  fallbackAt: string,
): { cash: number; anchor: LiveAnchor } {
  const anchor = anchors.find((a) => a.at >= cut) ?? { cash: fallbackCash, at: fallbackAt }
  return { cash: round2(anchor.cash - activityBetween(trail, cut, anchor.at)), anchor }
}

function reconstructWeeks(): void {
  const rows = cashTrail()
  const weeks = completedWeeks(rows)
  if (weeks.length === 0) return

  const anchors = liveAnchors()
  const fallbackCash = liveCashNow()
  const stamp = nowIso()

  const holdings = db
    .prepare(
      `SELECT i.id, i.card_id, i.variant, i.condition, i.quantity, i.graded_grade, i.acquired_at, i.cost_basis,
              (SELECT sh.sold_at FROM sale_history sh WHERE sh.inventory_id = i.id AND sh.sold_at IS NOT NULL ORDER BY sh.id DESC LIMIT 1) AS sold_at
       FROM inventory i`,
    )
    .all() as { id: number; card_id: string; variant: string; condition: string; quantity: number; graded_grade: string | null; acquired_at: string; cost_basis: number; sold_at: string | null }[]
  const sealedRows = db
    .prepare(`SELECT quantity, cost, acquired_at FROM sealed_inventory WHERE COALESCE(is_fake, 0) = 0`)
    .all() as { quantity: number; cost: number; acquired_at: string }[]

  // Historical raw price of a card at a cut time, from stored price history.
  const priceAt = (cardId: string, cut: string): number | null => {
    const row = db
      .prepare(
        `SELECT market FROM price_records
         WHERE card_id = ? AND kind = 'tcgplayer' AND market IS NOT NULL AND retrieved_at <= ?
         ORDER BY retrieved_at DESC LIMIT 1`,
      )
      .get(cardId, cut) as { market: number } | undefined
    if (row) return row.market
    // Not priced yet at that time — fall back to the earliest known price so
    // early-week points aren't artificially zeroed by the sync gap.
    const firstKnown = db
      .prepare(
        `SELECT market FROM price_records
         WHERE card_id = ? AND kind = 'tcgplayer' AND market IS NOT NULL
         ORDER BY retrieved_at ASC LIMIT 1`,
      )
      .get(cardId) as { market: number } | undefined
    return firstKnown?.market ?? null
  }

  // New backfills and legacy backfilled rows are recomputed; live snapshots
  // (backfilled = 0) always win and are never overwritten by reconstruction.
  const upsert = db.prepare(
    `INSERT INTO networth_history (week, cash, collection, listed, sealed, net_worth, snapshotted_at, backfilled)
     VALUES (?, ?, ?, 0, ?, ?, ?, 1)
     ON CONFLICT(week) DO UPDATE SET
       cash = excluded.cash,
       collection = excluded.collection,
       listed = 0,
       sealed = excluded.sealed,
       net_worth = excluded.net_worth
     WHERE networth_history.backfilled = 1
       AND (
         ABS(networth_history.cash - excluded.cash) > 0.004 OR
         ABS(networth_history.collection - excluded.collection) > 0.004 OR
         ABS(networth_history.sealed - excluded.sealed) > 0.004 OR
         ABS(networth_history.net_worth - excluded.net_worth) > 0.004 OR
         networth_history.listed != 0
       )`,
  )

  for (const w of weeks) {
    const cash = cashAtCut(w.cut, rows, anchors, fallbackCash, stamp).cash

    let collection = 0
    for (const h of holdings) {
      if (h.acquired_at > w.cut) continue
      if (h.sold_at && h.sold_at <= w.cut) continue // already flipped by then
      if (h.graded_grade) {
        collection += (gradedPriceOf(h.card_id, h.graded_grade).usd ?? h.cost_basis) * h.quantity
        continue
      }
      const base = priceAt(h.card_id, w.cut)
      if (base == null) continue
      const mult = CONDITION_MULT[(h.condition as Condition) || 'NM'] ?? 1
      collection += base * mult * h.quantity
    }

    let sealed = 0
    for (const s of sealedRows) if (s.acquired_at <= w.cut) sealed += s.quantity * s.cost

    const c = round2(cash)
    const col = round2(collection)
    const sea = round2(sealed)
    upsert.run(w.week, c, col, sea, round2(c + col + sea), stamp)
  }
}

export type NetWorthBackfillGuard = {
  ok: boolean
  issues: string[]
  packCashRows: number
  latestWeek: string | null
  latestCut: string | null
  backfilledCash: number | null
  liveSnapshotCash: number | null
  liveSnapshotAt: string | null
  activityAfterCut: number | null
  reconciledLiveCash: number | null
  difference: number | null
}

/**
 * Guard for ECO-3: no pack opening carries cash, every backfilled week matches
 * its anchored reconstruction, and cash reconstructed at the latest completed
 * cut reconciles to the live cash snapshot after post-cut cash activity.
 */
export function netWorthBackfillGuard(): NetWorthBackfillGuard {
  const issues: string[] = []
  const packCashRows = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM activity_log WHERE kind = 'pack' AND amount IS NOT NULL AND amount < 0`)
      .get() as { n: number }
  ).n
  if (packCashRows > 0) issues.push(`${packCashRows} pack opening row(s) still carry negative cash`)

  const trail = cashTrail()
  const weeks = completedWeeks(trail)
  const anchors = liveAnchors()
  const fallbackCash = liveCashNow()
  const now = nowIso()

  const backfilled = db
    .prepare(`SELECT week, cash, collection, listed, sealed, net_worth FROM networth_history WHERE backfilled = 1 ORDER BY week ASC`)
    .all() as { week: string; cash: number; collection: number; listed: number; sealed: number; net_worth: number }[]
  for (const row of backfilled) {
    const expected = cashAtCut(weekCut(row.week), trail, anchors, fallbackCash, now).cash
    if (Math.abs(row.cash - expected) > CASH_TOLERANCE) {
      issues.push(`backfilled week ${row.week} cash $${row.cash.toFixed(2)} does not match reconstructed $${expected.toFixed(2)}`)
    }
    const sum = round2(row.cash + row.collection + row.listed + row.sealed)
    if (Math.abs(row.net_worth - sum) > CASH_TOLERANCE) {
      issues.push(`backfilled week ${row.week} net worth $${row.net_worth.toFixed(2)} does not equal its parts $${sum.toFixed(2)}`)
    }
  }

  const latest = weeks[weeks.length - 1] ?? null
  const latestRow = latest
    ? (db.prepare(`SELECT week, cash, backfilled FROM networth_history WHERE week = ?`).get(latest.week) as
        | { week: string; cash: number; backfilled: number }
        | undefined)
    : undefined
  if (latest && !latestRow) issues.push(`latest completed week ${latest.week} has no history row`)

  let backfilledCash: number | null = null
  let liveSnapshotCash: number | null = null
  let liveSnapshotAt: string | null = null
  let activityAfterCut: number | null = null
  let reconciledLiveCash: number | null = null
  let difference: number | null = null

  // Use the stored backfilled row as the left side of this check. Rebuilding
  // cash from the anchor and adding the same activity back would pass by
  // construction; the stored row catches stale or tampered data.
  if (latest && latestRow?.backfilled === 1) {
    const anchor = anchors.find((a) => a.at >= latest.cut) ?? { cash: fallbackCash, at: now }
    const activity = activityBetween(trail, latest.cut, anchor.at)
    backfilledCash = round2(latestRow.cash)
    liveSnapshotCash = round2(anchor.cash)
    liveSnapshotAt = anchor.at
    activityAfterCut = activity
    reconciledLiveCash = round2(backfilledCash + activity)
    difference = round2(reconciledLiveCash - liveSnapshotCash)
    if (Math.abs(difference) > CASH_TOLERANCE) {
      issues.push(
        `backfilled week ${latest.week} cash $${backfilledCash.toFixed(2)} + $${activity.toFixed(2)} after cut ` +
          `does not reconcile to live snapshot cash $${liveSnapshotCash.toFixed(2)} (difference $${difference.toFixed(2)})`,
      )
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    packCashRows,
    latestWeek: latest?.week ?? null,
    latestCut: latest?.cut ?? null,
    backfilledCash,
    liveSnapshotCash,
    liveSnapshotAt,
    activityAfterCut,
    reconciledLiveCash,
    difference,
  }
}

/** Idempotent: fill past weeks and repair legacy backfilled rows. Live snapshots win. */
export function backfillNetWorthHistory(): void {
  try {
    reconstructWeeks()
    const guard = netWorthBackfillGuard()
    if (!guard.ok) console.error('[networth] backfill guard failed:', guard.issues.join('; '))
  } catch (e) {
    console.error('[networth] backfill failed:', e)
  }
}

// ---------------------------------------------------------------------------
// Read model for the chart
// ---------------------------------------------------------------------------

export type NetWorthPoint = {
  week: string
  cash: number
  collection: number
  listed: number
  sealed: number
  netWorth: number
  snapshotted_at: string
}

export function netWorthSeries(): { points: NetWorthPoint[]; start: number | null; latest: number | null; change: number | null } {
  recordSnapshot() // keep the current week fresh on every dashboard load
  const raw = db
    .prepare(`SELECT * FROM networth_history ORDER BY week ASC LIMIT 26`)
    .all() as Record<string, number | string>[]
  const rows: NetWorthPoint[] = raw.map((r) => ({
    week: String(r.week),
    cash: Number(r.cash),
    collection: Number(r.collection),
    listed: Number(r.listed),
    sealed: Number(r.sealed),
    netWorth: Number(r.net_worth),
    snapshotted_at: String(r.snapshotted_at),
  }))
  const start = rows.length > 0 ? rows[0].netWorth : null
  const latest = rows.length > 0 ? rows[rows.length - 1].netWorth : null
  return {
    points: rows,
    start,
    latest,
    change: start != null && latest != null ? round2(latest - start) : null,
  }
}
