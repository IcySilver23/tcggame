import { db, getMeta, setMeta, logActivity } from '../lib/db'
import { getGameState, round2, valuesOfRows } from './market'
import { dealerMultiplier, instantSell } from './resale'
import { presentationFactor } from './supplies'
import { SHOPS, collectionOffer, sell as buylistSell } from './buylist'
import { deckCardIds } from './deckguard'

// ---------------------------------------------------------------------------
// INVENTORY AUTO-SELL — a standing rule that turns low-value spare raw cards
// into cash without a counter trip.
//
// The rule is a dollar limit: when on, any spare raw card worth less than the
// limit is sold through the best instant cash door (the instant dealer when
// the Resale Desk is open and pays more, otherwise the best buylist counter).
// The sweep runs when the rule is switched on or changed, whenever the
// inventory screen loads, and on the state poll after new cards arrive.
//
// Safety rails: favorites, sleeved / toploaded cards, graded slabs, confirmed
// fakes, listed or live-auction cards, deck cards, and cards parked in binders,
// bulk boxes, grab bags, shop cases or franchise shelves are never touched.
// ---------------------------------------------------------------------------

export type AutoSellConfig = { enabled: boolean; threshold: number }
export type AutoSellState = {
  enabled: boolean
  threshold: number
  eligible: number
  marketValue: number
  estimate: number
}
export type AutoSellResult =
  | ({ ok: true; sold: number; proceeds: number } & AutoSellState)
  | { ok: false; error: string }

const KEY = 'inventory:autoSell'
const SEEN_KEY = 'inventory:autoSellSeen'
const DEFAULT: AutoSellConfig = { enabled: false, threshold: 2 }
export const AUTO_SELL_MIN = 0.01
export const AUTO_SELL_MAX = 10000

function money(n: number): string {
  return `$${Math.abs(n).toFixed(2)}`
}

export function getAutoSell(): AutoSellConfig {
  const raw = getMeta(KEY)
  if (!raw) return { ...DEFAULT }
  try {
    const parsed = JSON.parse(raw) as Partial<AutoSellConfig>
    const threshold = Number(parsed.threshold)
    return {
      enabled: parsed.enabled === true,
      threshold: Number.isFinite(threshold) && threshold >= AUTO_SELL_MIN && threshold <= AUTO_SELL_MAX
        ? round2(threshold)
        : DEFAULT.threshold,
    }
  } catch {
    return { ...DEFAULT }
  }
}

type CandidateRow = {
  id: number
  card_id: string
  variant: string
  condition: string
  quantity: number
  graded_grade: string | null
  protection: string | null
  fake_revealed?: number
  is_fake?: number
  auth_status?: string | null
}

type Planned = {
  id: number
  market: number
  route: 'dealer' | 'buylist'
  payout: number
  shopId: number | null
}

function candidateRows(): CandidateRow[] {
  const rows = db.prepare(
    `SELECT i.id, i.card_id, i.variant, i.condition, i.quantity, i.graded_grade, i.protection,
            i.fake_revealed, i.is_fake, i.auth_status
     FROM inventory i
     WHERE i.status = 'collection' AND i.favorite = 0 AND i.quantity = 1
       AND i.graded_grade IS NULL AND i.protection IS NULL
       AND COALESCE(i.is_fake, 0) = 0 AND COALESCE(i.fake_revealed, 0) = 0
       AND NOT EXISTS (SELECT 1 FROM binder_slots b WHERE b.inventory_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM bulk_box_cards bb WHERE bb.inventory_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM grab_bag_cards g WHERE g.inventory_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM shop_case_cards sc WHERE sc.inventory_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM franchise_shelf_cards fs WHERE fs.inventory_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM ebay_auctions ea WHERE ea.inventory_id = i.id AND ea.status = 'live')`,
  ).all() as CandidateRow[]
  const inDeck = deckCardIds()
  return rows.filter((r) => !inDeck.has(r.card_id))
}

/** Build the sell plan for one limit without changing any rows. */
function buildPlan(threshold: number): Planned[] {
  const rows = candidateRows()
  if (rows.length === 0) return []
  const values = valuesOfRows(rows)
  const candidates = rows
    .map((row, i) => ({ row, market: round2(values[i] ?? 0) }))
    .filter((c) => c.market > 0 && c.market < threshold)
  if (candidates.length === 0) return []

  const ids = candidates.map((c) => c.row.id)
  const bestBuylist = new Map<number, { shopId: number; cash: number }>()
  for (const shop of SHOPS) {
    const sheet = collectionOffer(shop.id, ids)
    for (const offer of sheet.offers) {
      const prev = bestBuylist.get(offer.inventoryId)
      if (!prev || offer.payoutCash > prev.cash) {
        bestBuylist.set(offer.inventoryId, { shopId: shop.id, cash: offer.payoutCash })
      }
    }
  }

  // Same gate as the Sell routes panel: the instant dealer opens at $400 cash.
  const dealerOpen = getGameState().cash >= 400
  const planned: Planned[] = []
  for (const { row, market } of candidates) {
    const buylist = bestBuylist.get(row.id)
    const dealerNet = dealerOpen
      ? round2(market * dealerMultiplier(row.id) * presentationFactor(row.protection, false))
      : 0
    if (dealerOpen && dealerNet > 0 && dealerNet >= (buylist?.cash ?? 0)) {
      planned.push({ id: row.id, market, route: 'dealer', payout: dealerNet, shopId: null })
    } else if (buylist && buylist.cash > 0) {
      planned.push({ id: row.id, market, route: 'buylist', payout: buylist.cash, shopId: buylist.shopId })
    }
  }
  return planned
}

export function autoSellState(): AutoSellState {
  const cfg = getAutoSell()
  const plan = buildPlan(cfg.threshold)
  return {
    enabled: cfg.enabled,
    threshold: cfg.threshold,
    eligible: plan.length,
    marketValue: round2(plan.reduce((sum, p) => sum + p.market, 0)),
    estimate: round2(plan.reduce((sum, p) => sum + p.payout, 0)),
  }
}

function inventorySequence(): number {
  const row = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'inventory'").get() as { seq: number } | undefined
  if (row) return Number(row.seq) || 0
  return (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM inventory').get() as { n: number }).n
}

/**
 * Sell every spare raw card under the saved limit. `force` skips the
 * no-new-cards cache check; inventory loads use it so cards returned from a
 * binder or shop shelf are noticed too.
 */
export function sweep(opts: { force?: boolean } = {}): { sold: number; proceeds: number } {
  const cfg = getAutoSell()
  if (!cfg.enabled) return { sold: 0, proceeds: 0 }
  const stamp = `${inventorySequence()}:${cfg.threshold}`
  if (!opts.force && getMeta(SEEN_KEY) === stamp) return { sold: 0, proceeds: 0 }

  const plan = buildPlan(cfg.threshold)
  if (plan.length === 0) {
    setMeta(SEEN_KEY, stamp)
    return { sold: 0, proceeds: 0 }
  }

  let sold = 0
  let proceeds = 0
  const dealerIds: number[] = []
  const byShop = new Map<number, number[]>()
  for (const p of plan) {
    if (p.route === 'dealer') dealerIds.push(p.id)
    else if (p.shopId != null) {
      const list = byShop.get(p.shopId)
      if (list) list.push(p.id)
      else byShop.set(p.shopId, [p.id])
    }
  }

  for (const id of dealerIds) {
    const r = instantSell(id)
    if (r.ok) {
      sold += 1
      proceeds += r.proceeds
    }
  }
  for (const [shopId, ids] of byShop) {
    const r = buylistSell(shopId, ids, 0)
    if (r.ok) {
      sold += ids.length
      proceeds += r.cash
    }
  }

  const total = round2(proceeds)
  if (sold > 0) {
    logActivity(
      'sale',
      `Auto-sell: sold ${sold} spare card${sold === 1 ? '' : 's'} worth under ${money(cfg.threshold)} for ${money(total)} cash.`,
      total,
      '#/inventory',
    )
  }
  setMeta(SEEN_KEY, `${inventorySequence()}:${cfg.threshold}`)
  return { sold, proceeds: total }
}

export function setAutoSell(enabled: boolean, threshold: number): AutoSellResult {
  const value = Number(threshold)
  if (!Number.isFinite(value) || value < AUTO_SELL_MIN || value > AUTO_SELL_MAX) {
    return { ok: false, error: `Enter a dollar limit from ${money(AUTO_SELL_MIN)} to $${AUTO_SELL_MAX.toLocaleString('en-US')}.` }
  }
  const next: AutoSellConfig = { enabled: enabled === true, threshold: round2(value) }
  setMeta(KEY, JSON.stringify(next))
  setMeta(SEEN_KEY, '')
  logActivity(
    'inventory',
    next.enabled
      ? `Auto-sell on: spare raw cards worth under ${money(next.threshold)} sell automatically. Favorites, protected cards, slabs, deck cards and parked stock stay safe.`
      : 'Auto-sell off: new cards stay in your inventory.',
    0,
    '#/inventory',
  )
  const res = next.enabled ? sweep({ force: true }) : { sold: 0, proceeds: 0 }
  return { ok: true, sold: res.sold, proceeds: res.proceeds, ...autoSellState() }
}
