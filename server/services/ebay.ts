import { db, nowIso, logActivity, getMeta, setMeta } from '../lib/db'
import * as shipsvc from './shipping'
import * as deliveries from './deliveries'
import { valueOf, resolvePrice, liquidityFactor, round2, CONDITION_MULT, type Condition } from './market'
import { cleanupSlotsForInventory } from './binders'
import { append as pnlAppend } from './pnl'
import { deckGuardCard } from './deckguard'

// ---------------------------------------------------------------------------
// 📦 BidBay (Phase 5) — the online storefront. List anything from the binder
// at any price; NPC bargain hunters browse a live feed and snipe underpriced
// listings. ~13% seller fees, a shipping cost per order, and a feedback
// rating that feeds sales speed. Listings price off the same real-market
// ladder as the rest of the game, and your walk-in shop competes for the
// same eyeballs: every live BidBay listing quietly siphons shop traffic
// (channel conflict, faithfully simulated).
// ---------------------------------------------------------------------------

const FEE_RATE = 0.13
const MIN_DISCOUNT = 0.06 // snipers only pounce at 6%+ under market
const EPS = 1e-9 // FP guard: an ask at exactly the 6% line must still sell (1 - 9.4/10 = 0.05999999…)
const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]
const U = (a: number, b: number): number => a + Math.random() * (b - a)
function cardName(cardId: string): string {
  return (db.prepare('SELECT name FROM cards WHERE id = ?').get(cardId) as { name: string } | undefined)?.name ?? cardId
}
const BUYER_NAMES = ['Kyle', 'Amara', 'Theo', 'Sofia', 'Dev', 'Nina', 'Marcus', 'Ellie', 'Raj', 'June', 'Wes', 'Cora', 'Priya', 'Omar', 'Lena', 'Tash']
const HAPPY = [
  'Exactly as described. A+',
  'Fast shipper, card was mint.',
  'Great price, would buy again!',
  'Packed well, arrived safe.',
  'Smooth transaction, thanks!',
]
const NEUTRAL = ['Card as listed.', 'OK deal.', 'Shipping took a bit.', 'As expected.']
const UNHAPPY = ['Overpaid, saw it cheaper later.', 'Shipping was slow.', 'Seller priced this way over market.', 'Meh.']

export type EbayListingRow = {
  id: number
  inventory_id: number
  card_id: string
  variant: string
  condition: string
  quantity: number
  ask: number
  market_at_list: number
  status: string
  views: number
  watchers: number
  buyer: string | null
  sold_price: number | null
  fee: number | null
  shipping: number | null
  net: number | null
  paid: number
  promoted_ticks: number
  listed_at: string
  sold_at: string | null
  ships_at: string | null
  name?: string
  image_small?: string | null
  set_name?: string | null
}

type ListingRow = EbayListingRow

/** Seller feedback average — 5.0 until the first sale, 0 stars cost you dearly. */
export function feedback(): { avg: number; count: number } {
  const row = db.prepare(`SELECT AVG(stars) AS avg, COUNT(*) AS count FROM ebay_feedback`).get() as { avg: number | null; count: number }
  return { avg: row.avg != null ? Math.round(row.avg * 10) / 10 : 5.0, count: row.count }
}

/** Traffic multiplier from feedback: 0.55 at 3.0★, 1.0 at 4.5★, up to 1.25 at a perfect 5.0★. */
function feedbackMult(avg: number): number {
  return Math.max(0.55, Math.min(1.25, 0.55 + ((avg - 3) / 2) * 0.7))
}

export function status() {
  const live = db
    .prepare(
      `SELECT e.*, c.name, c.image_small, s.name AS set_name
       FROM ebay_listings e JOIN cards c ON c.id = e.card_id LEFT JOIN sets s ON s.id = c.set_id
       WHERE e.status = 'live' ORDER BY e.listed_at DESC`,
    )
    .all() as ListingRow[]
  const sold = db
    .prepare(
      `SELECT e.*, c.name, c.image_small, s.name AS set_name
       FROM ebay_listings e JOIN cards c ON c.id = e.card_id LEFT JOIN sets s ON s.id = c.set_id
       WHERE e.status = 'sold' ORDER BY e.sold_at DESC LIMIT 30`,
    )
    .all() as ListingRow[]
  const fees = db.prepare(`SELECT COALESCE(SUM(fee),0) AS n FROM ebay_listings WHERE paid = 1`).get() as { n: number }
  const ship = db.prepare(`SELECT COALESCE(SUM(shipping),0) AS n FROM ebay_listings WHERE paid = 1`).get() as { n: number }
  return { live, sold, feedback: feedback(), feesPaid: round2(fees.n), shippingPaid: round2(ship.n), feeRate: FEE_RATE, promoRate: { flat: 2, pct: 0.02, ticks: PROMOTE_TICKS }, watches: watches() }
}

/** Live listings feed, cheapest per unit first — what the snipers see. */
function sniperFeed() {
  return db
    .prepare(
      `SELECT e.*, (SELECT market FROM price_records pr WHERE pr.card_id = e.card_id AND pr.kind = 'tcgplayer' AND pr.market IS NOT NULL ORDER BY pr.retrieved_at DESC LIMIT 1) AS m
       FROM ebay_listings e WHERE e.status = 'live'`,
    )
    .all() as (ListingRow & { m: number | null })[]
}

/** List N copies from the binder at a per-unit ask. The binder row stays one
 *  row (quantity is decremented on sale) — matching shop-case semantics. */
export function list(inventoryId: number, ask: number): { ok: boolean; error?: string } {
  markTaught()
  const row = db.prepare(`SELECT * FROM inventory WHERE id = ? AND status = 'collection'`).get(inventoryId) as
    | { id: number; card_id: string; variant: string; condition: string; quantity: number; graded_grade: string | null }
    | undefined
  if (!row) return { ok: false, error: 'Card is not in your collection' }
  const deckErr = deckGuardCard(row.card_id)
  if (deckErr) return { ok: false, error: deckErr }
  if (row.graded_grade) return { ok: false, error: 'Graded slabs sell at the auction house — BidBay is for raw cardboard' }
  // AUTH META: known fakes trade nowhere but the training wall.
  const fakeRow = db.prepare('SELECT fake_revealed, is_fake FROM inventory WHERE id = ?').get(inventoryId) as { fake_revealed: number; is_fake: number } | undefined
  const fakeErr = fakeRow && (fakeRow.fake_revealed || fakeRow.is_fake)
    ? 'Known counterfeit — buylist shops pay $1 flat for it (Inventory → Authentication)'
    : null
  if (fakeErr) return { ok: false, error: fakeErr }
  if (!ask || ask <= 0) return { ok: false, error: 'Set a per-unit price first' }
  const price = resolvePrice(row.card_id, row.variant || 'normal', (row.condition as Condition) || 'NM')
  if (price.usd == null) return { ok: false, error: 'No market data for that card yet — buyers can\'t judge it' }
  const existing = db.prepare(`SELECT COUNT(*) AS n FROM ebay_listings WHERE inventory_id = ? AND status = 'live'`).get(inventoryId) as { n: number }
  if (existing.n > 0) return { ok: false, error: 'That card already has a live listing' }
  const onBlock = db.prepare(`SELECT COUNT(*) AS n FROM ebay_auctions WHERE inventory_id = ? AND status = 'live'`).get(inventoryId) as { n: number }
  if (onBlock.n > 0) return { ok: false, error: 'That card is on the auction block — pull the lot or wait for the hammer' }
  db.prepare(
    `INSERT INTO ebay_listings (inventory_id, card_id, variant, condition, quantity, ask, market_at_list, listed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(row.id, row.card_id, row.variant || 'normal', row.condition, row.quantity, round2(ask), price.usd, nowIso())
  cleanupSlotsForInventory([row.id]) // listed online frees its binder pocket
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(row.card_id) as { name: string }).name
  logActivity('ebay', `Listed ${row.quantity > 1 ? `${row.quantity}× ` : ''}${name} on BidBay at $${round2(ask).toFixed(2)}/ea`)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Promoted listings — pay upfront, buy the feed's eyes for a window of ticks.
// ---------------------------------------------------------------------------

/** Upfront cost of one promotion window: $2 flat + 2% of the per-unit ask
 *  (promoting a grail costs more than promoting a common, like real ad spend). */
export function promoteCost(ask: number): number {
  return round2(2 + ask * 0.02)
}

const PROMOTE_TICKS = 20

/** Buy a promotion window for a live listing. The fee is sunk immediately —
 *  like real ad spend, there's no refund if the card doesn't sell. */
export function promote(id: number): { ok: boolean; error?: string } {
  const l = db.prepare(`SELECT * FROM ebay_listings WHERE id = ? AND status = 'live'`).get(id) as ListingRow | undefined
  if (!l) return { ok: false, error: 'Listing is not live' }
  if (l.promoted_ticks > 0) return { ok: false, error: 'That listing is already promoted' }
  const cost = promoteCost(l.ask)
  const cash = (db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number }).cash
  if (cash < cost) return { ok: false, error: `Not enough cash — promotion costs $${cost.toFixed(2)}` }
  db.prepare(`UPDATE game_state SET cash = cash - ? WHERE id = 1`).run(cost)
  db.prepare(`UPDATE ebay_listings SET promoted_ticks = ? WHERE id = ?`).run(PROMOTE_TICKS, id)
  pnlAppend('overhead', -cost, 'BidBay promotion')
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(l.card_id) as { name: string }).name
  logActivity('ebay', `Promoted ${name} on BidBay for ${PROMOTE_TICKS} ticks — $${cost.toFixed(2)} ad spend.`)
  return { ok: true }
}

export function cancel(id: number): { ok: boolean; error?: string } {
  const row = db.prepare(`SELECT * FROM ebay_listings WHERE id = ? AND status = 'live'`).get(id) as ListingRow | undefined
  if (!row) return { ok: false, error: 'Listing is not live' }
  db.prepare(`UPDATE ebay_listings SET status = 'cancelled' WHERE id = ?`).run(id)
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(row.card_id) as { name: string }).name
  logActivity('ebay', `Cancelled the BidBay listing for ${name}.`)
  return { ok: true }
}

/** The market tick: sniper purchases, escrow payouts, views/watchers. */
// ---------------------------------------------------------------------------
// NPC sellers — the hunt. Rotating NPC stock on the same feed, so the player
// can be the sniper. Rival bot buyers ("resellers") compete for the deals.
// ---------------------------------------------------------------------------

const SELLERS = ['bulk_cards_88', 'PokéMom_Closet', 'BinderBarn', 'midwest_pulls', 'CardKraken', 'tagteam_tcg', 'AtticFindz', 'packfresh_pro', 'HobbyHollow', 'dragonvault']
const MARKET_SIZE = 10
const MARKET_TTL_MS = 8 * 3600_000 // listings rotate out after ~a play session or two

/** Current public feed of NPC stock, most desirable first. Legacy rows
 *  (spawned before condition-aware pricing, when market_at_list was the NM
 *  price for every condition) are re-anchored to the card's CURRENT real
 *  market at this condition on the way out — the displayed delta is then
 *  honest no matter when the row was born. */
export function marketFeed() {
  db.prepare(`DELETE FROM ebay_market WHERE expires_at <= ?`).run(nowIso())
  const rows = db
    .prepare(
      `SELECT em.*, c.name, c.image_small, s.name AS set_name
       FROM ebay_market em JOIN cards c ON c.id = em.card_id LEFT JOIN sets s ON s.id = c.set_id
       ORDER BY em.ask / MAX(em.market_at_list, 0.01) ASC, em.listed_at DESC`,
    )
    .all() as MarketRow[]
  for (const r of rows) {
    const cond = ((r.condition as Condition) || 'NM')
    const condMult = CONDITION_MULT[cond] ?? 1
    const anchor = resolvePrice(r.card_id, 'normal', cond).usd
    if (anchor != null && anchor > 0) r.market_at_list = round2(anchor)
  }
  return rows
}

type MarketRow = {
  id: number
  card_id: string
  variant: string
  condition: string
  quantity: number
  ask: number
  market_at_list: number
  seller: string
  listed_at: string
  expires_at: string
  name?: string
  image_small?: string | null
  set_name?: string | null
}

/** Rival bots: two scans per tick, each goes for the single best deal on the
 *  feed (a rival sniped the deal you slept on). Feedback scales their speed —
 *  it's the same buyChance kernel as the snipers that hunt YOU. */
function rivalTick() {
  const feed = db.prepare(`SELECT * FROM ebay_market WHERE expires_at > ?`).all(nowIso()) as MarketRow[]
  if (feed.length === 0) return
  const fb = feedback()
  const scanMult = feedbackMult(fb.avg)
  for (let scan = 0; scan < 2; scan++) {
    const current = db.prepare(`SELECT * FROM ebay_market WHERE expires_at > ?`).all(nowIso()) as MarketRow[]
    if (current.length === 0) break
    const best = current.slice().sort((a, b) => a.ask / Math.max(a.market_at_list, 0.01) - b.ask / Math.max(b.market_at_list, 0.01))[0]
    if (!best) break
    const discount = best.market_at_list > 0 ? 1 - best.ask / best.market_at_list : 0
    if (discount + EPS < MIN_DISCOUNT) continue // bots ignore fairly-priced stock too
    const liq = 1 / liquidityFactor(best.market_at_list)
    if (Math.random() >= Math.min(0.75, discount * 1.9 * liq * scanMult)) continue
    db.prepare(`DELETE FROM ebay_market WHERE id = ?`).run(best.id)
    logActivity('ebay', `A rival buyer grabbed ${best.quantity > 1 ? `${best.quantity}× ` : ''}${(db.prepare('SELECT name FROM cards WHERE id = ?').get(best.card_id) as { name: string }).name} from ${best.seller} at $${best.ask.toFixed(2)}/ea.`)
  }
}

/** Seed the NPC feed up to size, drawn from real-priced cards (junk-biased
 *  like real marketplace tables, with occasional mid-range collections). */
function seedMarket() {
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM ebay_market WHERE expires_at > ?`).get(nowIso()) as { n: number }).n
  if (n >= MARKET_SIZE) return
  for (let i = n; i < MARKET_SIZE; i++) {
    const roll = Math.random()
    const ceiling = roll < 0.85 ? 2 : 20 // mostly junk drawers, sometimes a nicer binder
    const rows = db
      .prepare(
        `SELECT c.id, pr.market FROM cards c
         JOIN price_records pr ON pr.card_id = c.id AND pr.kind = 'tcgplayer' AND pr.market IS NOT NULL
         WHERE pr.market BETWEEN 0.03 AND ?
         ORDER BY RANDOM() LIMIT 1`,
      )
      .all(ceiling) as { id: string; market: number }[]
    if (rows.length === 0) return
    const pickRow = rows[0]
    const m = pickRow.market
    const rollAsk = Math.random()
    const factor = rollAsk < 0.25 ? 0.5 + Math.random() * 0.35 // a genuine deal
      : rollAsk < 0.75 ? 0.9 + Math.random() * 0.3 // fair-ish
      : 1.3 + Math.random() * 0.9 // hopeful pricing
    const qty = Math.random() < 0.12 ? 2 + Math.floor(Math.random() * 4) : 1
    const condition = pick<Condition>(['NM', 'NM', 'NM', 'LP', 'LP', 'MP'])
    // Condition-aware pricing: the factor rolls against THIS condition's
    // market (LP 0.8×, MP 0.65× of NM), and market_at_list stores the same
    // anchor. Anchoring LP/MP stock to the NM price manufactured fake DEALs
    // (a fair MP ask read as "-35% DEAL") and fake MARKETs on overpriced LPs.
    const condMult = CONDITION_MULT[condition] ?? 1
    const marketAtCondition = m * condMult
    const seller = pick(SELLERS)
    const ask = round2(Math.max(0.03, marketAtCondition * factor))
    db.prepare(
      `INSERT INTO ebay_market (card_id, variant, condition, quantity, ask, market_at_list, seller, listed_at, expires_at)
       VALUES (?, 'normal', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(pickRow.id, condition, qty, ask, round2(marketAtCondition), seller, nowIso(), new Date(Date.now() + MARKET_TTL_MS).toISOString())
  }
}

/** Buy from an NPC seller. Priced at the real ask; condition and cost basis
 *  are exactly what the listing claims. The parcel rides the auction-house
 *  shipping network for 1–2 game-days before it lands in the vault. */
export function buyMarket(id: number): { ok: boolean; error?: string } {
  const l = db.prepare(`SELECT * FROM ebay_market WHERE id = ?`).get(id) as MarketRow | undefined
  if (!l) return { ok: false, error: 'That listing is gone' }
  const gross = round2(l.ask * l.quantity)
  const cash = (db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number }).cash
  if (cash < gross) return { ok: false, error: `Not enough cash — ${l.quantity > 1 ? `${l.quantity}× ` : ''}the lot costs $${gross.toFixed(2)}` }
  db.prepare(`UPDATE game_state SET cash = cash - ? WHERE id = 1`).run(gross)
  const etaDays = 1 + (Math.random() < 0.4 ? 1 : 0)
  deliveries.schedule({ cardId: l.card_id, variant: l.variant, condition: l.condition, quantity: l.quantity, costBasis: gross, via: 'ebay', seller: l.seller, etaDays, prebuyKey: `ebay:${l.id}` })
  db.prepare(`DELETE FROM ebay_market WHERE id = ?`).run(l.id)
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(l.card_id) as { name: string }).name
  logActivity('ebay', `You sniped ${l.quantity > 1 ? `${l.quantity}× ` : ''}${name} from ${l.seller} at $${l.ask.toFixed(2)}/ea ($${gross.toFixed(2)}) — lands in ~${etaDays} game-day${etaDays === 1 ? '' : 's'}.`, -gross)
  return { ok: true }
}

/** Pre-buy hand inspection for a BidBay NPC market listing. */
export async function prebuyInspectMarket(id: number) {
  const l = db.prepare(`SELECT * FROM ebay_market WHERE id = ? AND expires_at > ?`).get(id, nowIso()) as MarketRow | undefined
  if (!l) return { ok: false as const, error: 'That listing is gone.' }
  if (l.quantity !== 1) return { ok: false as const, error: 'Hand inspection works on single copies — this listing is a multi-card lot.' }
  const auth = await import('./auth')
  return auth.prebuyInspectStart(`ebay:${l.id}`, { cardId: l.card_id, variant: l.variant, condition: l.condition, via: 'ebay' })
}

/** Pre-buy hand inspection for a live BidBay NPC auction lot. */
export async function prebuyInspectNpcAuction(id: number) {
  const a = db.prepare(`SELECT * FROM ebay_npc_auctions WHERE id = ? AND status = 'live'`).get(id) as NpcAuctionRow | undefined
  if (!a) return { ok: false as const, error: 'That lot is gone.' }
  if (a.quantity !== 1) return { ok: false as const, error: 'Hand inspection works on single copies — this lot has multiple cards.' }
  const auth = await import('./auth')
  return auth.prebuyInspectStart(`ebaynpcauc:${a.id}`, { cardId: a.card_id, variant: 'normal', condition: a.condition, via: 'ebay' })
}

export function ebayTick() {
  payOutShipped()
  payOutAuctionShipped()
  shipsvc.shipmentTick()
  seedMarket()
  rivalTick()
  ebayAuctionTick()
  seedNpcAuctions()
  npcAuctionTick()
  watchTick()
  const live = sniperFeed()
  if (live.length === 0) return
  // Browsers: every listing collects eyes each tick; watchers skew toward
  // deals (under-market asks attract watchers, over-market ones repel them).
  // Promoted listings buy the top of the feed: 3× the eyeballs while active.
  for (const l of live) {
    const ratio = l.m && l.m > 0 ? l.ask / l.m : 1
    const v = Math.floor(Math.random() * 4) * (l.promoted_ticks > 0 ? 3 : 1)
    const w = Math.random() < Math.max(0, 0.4 - ratio * 0.25) ? 1 : 0
    db.prepare(`UPDATE ebay_listings SET views = views + ?, watchers = MAX(0, watchers + ?) WHERE id = ?`).run(v, w, l.id)
    if (l.promoted_ticks > 0) db.prepare(`UPDATE ebay_listings SET promoted_ticks = promoted_ticks - 1 WHERE id = ?`).run(l.id)
  }
  // Snipers: ~2 scans per tick, each picks the single most underpriced live
  // listing they can see and rolls to buy it. Sniping is about PRICE, not
  // value — a $4,000 grail at 20% off draws the same crowd as a $2 common,
  // but at a slower rate (huge tickets move like grails, not commons).
  const fb = feedback()
  const scanMult = feedbackMult(fb.avg)
  for (let scan = 0; scan < 2; scan++) {
    // Promoted listings get a dedicated featured scan before the organic one:
    // the best-discounted ACTIVE promotion is examined first, every tick.
    const current = sniperFeed()
    if (current.length === 0) break
    const scored = current
      .map((l) => {
        const market = l.m && l.m > 0 ? l.m : l.market_at_list
        return { l, discount: market > 0 ? 1 - l.ask / market : 0 }
      })
      .sort((a, b) => b.discount - a.discount)
    if (scan === 0) {
      const featured = scored.find((s) => s.l.promoted_ticks > 0)
      if (featured && featured.discount + EPS >= MIN_DISCOUNT) {
        const perUnit = featured.l.m ?? featured.l.market_at_list
        const liq = 1 / liquidityFactor(perUnit)
        const buyChance = Math.min(0.75, featured.discount * 1.9 * liq * scanMult)
        if (Math.random() < buyChance) {
          buyOut(featured.l)
          continue
        }
      }
    }
    const best = scored[0]
    if (!best || best.discount + EPS < MIN_DISCOUNT) continue // nothing underpriced enough to bother
    // Liquidity gates how fast pricey cards move, exactly like market listings.
    const perUnit = best.l.m ?? best.l.market_at_list
    const liq = 1 / liquidityFactor(perUnit)
    const buyChance = Math.min(0.75, best.discount * 1.9 * liq * scanMult)
    if (Math.random() >= buyChance) continue
    buyOut(best.l)
  }
}

function buyOut(l: ListingRow) {
  const inv = db.prepare(`SELECT * FROM inventory WHERE id = ? AND status = 'collection'`).get(l.inventory_id) as
    | { id: number; quantity: number }
    | undefined
  if (!inv) {
    // The binder row moved on (sold/graded elsewhere) — the listing is stale.
    db.prepare(`UPDATE ebay_listings SET status = 'cancelled' WHERE id = ?`).run(l.id)
    return
  }
  const qty = Math.min(l.quantity, inv.quantity)
  const gross = round2(l.ask * qty)
  const fee = round2(gross * FEE_RATE)
  // Placeholder until the seller picks real postage at ship time (shipping.ts
  // overwrites the listing's shipping/net with the booked values).
  const shipping = shippingCost(gross)
  const net = round2(gross - fee - shipping)
  const buyer = pick(BUYER_NAMES)
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(l.card_id) as { name: string }).name
  db.prepare(
    `UPDATE ebay_listings SET status = 'sold', buyer = ?, sold_price = ?, fee = ?, shipping = ?, net = ?, sold_at = ?, quantity = ? WHERE id = ?`,
  ).run(buyer, l.ask, fee, shipping, net, nowIso(), qty, l.id)
  if (qty >= inv.quantity) {
    db.prepare(`UPDATE inventory SET status = 'sold', quantity = 0 WHERE id = ?`).run(inv.id)
  } else {
    db.prepare(`UPDATE inventory SET quantity = quantity - ? WHERE id = ?`).run(qty, inv.id)
  }
  // Feedback: the discount the buyer caught drives the stars — a deep cut is
  // a 5-star event, overpaying earns grumbles even when they chose to buy.
  const market = l.market_at_list
  const paidRatio = market > 0 ? l.ask / market : 1
  const stars = paidRatio <= 0.75 ? 5 : paidRatio <= 0.95 ? pick([4, 5]) : paidRatio <= 1.1 ? pick([3, 4]) : pick([1, 2, 3])
  const comment = stars >= 4 ? pick(HAPPY) : stars === 3 ? pick(NEUTRAL) : pick(UNHAPPY)
  db.prepare(`INSERT INTO ebay_feedback (listing_id, buyer, stars, comment, created_at) VALUES (?, ?, ?, ?, ?)`).run(l.id, buyer, stars, comment, nowIso())
  logActivity('ebay', `BidBay: ${qty > 1 ? `${qty}× ` : ''}${name} SNIPED by ${buyer} at $${gross.toFixed(2)} (fee $${fee.toFixed(2)}) — waiting on the seller to ship.`, gross)
  // The money waits in escrow until the seller packs and ships (see shipping.ts).
  shipsvc.ensureForSale({ kind: 'fixed', id: l.id }, l.card_id, qty, gross, fee, net, buyer)
}

/** Shipping: flat $1 base + 4% of the order (bigger orders cost more to move). */
function shippingCost(gross: number): number {
  return round2(1 + gross * 0.04)
}

function payOutShipped() {
  const rows = db.prepare(`SELECT * FROM ebay_listings WHERE status = 'sold' AND paid = 0 AND ships_at IS NOT NULL AND ships_at <= ?`).all(nowIso()) as ListingRow[]
  for (const l of rows) {
    db.prepare(`UPDATE ebay_listings SET paid = 1 WHERE id = ?`).run(l.id)
    db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(l.net ?? 0)
    pnlAppend('overhead', -(l.fee ?? 0), 'BidBay seller fees')
    pnlAppend('overhead', -(l.shipping ?? 0), 'BidBay shipping')
    const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(l.card_id) as { name: string }).name
    logActivity('ebay', `BidBay payout: ${(l.net ?? 0) < 0 ? '-' : ''}$${Math.abs(l.net ?? 0).toFixed(2)} for ${name} (after $${(l.fee ?? 0).toFixed(2)} fee + $${(l.shipping ?? 0).toFixed(2)} shipping)`, l.net ?? 0)
  }
}

// ---------------------------------------------------------------------------
// Channel conflict — BidBay listings siphon walk-in traffic from the shop.
// ---------------------------------------------------------------------------

/** Multiplier the shop tick applies to walk-in chances: ~0.55 with a wall of
 *  online listings, 1.0 with none. Deliberately blunt: every live listing
 *  competes for the same local collectors, whatever it's priced at. */
export function shopTrafficFactor(): number {
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM ebay_listings WHERE status = 'live'`).get() as { n: number }).n
  return Math.max(0.55, 1 - n * 0.03)
}

/** Tutorial gate: first real listing flips the /api/state flag. */
function markTaught() {
  if (getMeta('tut:ebay') !== '1') setMeta('tut:ebay', '1')
}

// ---------------------------------------------------------------------------
// Auction mode — put a card on the block and let the room fight over it.
// NPC bidders escalate on hot cards; every bid raises the "heat" and invites
// one more bidder. The snipe guard (house rules) applies here too.
// ---------------------------------------------------------------------------

type EbayRivalStyle = 'casual' | 'steady' | 'collector' | 'sniper' | 'desperate'
type EbayRivalRow = {
  id: number; auction_id: number; name: string; style: EbayRivalStyle
  max_bid: number; bids_made: number; created_at: string
}
const EBAY_RIVAL_NAMES: Record<EbayRivalStyle, string[]> = {
  casual: ['Marge', 'Gus', 'Winnie', 'Dee'],
  steady: ['Grady', 'Ollie', 'Silas', 'Nadia', 'Hank'],
  collector: ['Petra', 'Rufus', 'Lola'],
  sniper: ['Casper', 'Mabel'],
  desperate: ['TurboTom', 'NeedItNowNate'],
}
const BIDDER_NAMES = Object.values(EBAY_RIVAL_NAMES).flat()
const EBAY_STYLE_POOL: EbayRivalStyle[] = ['casual', 'casual', 'steady', 'steady', 'collector', 'sniper', 'desperate']
const EBAY_PREMIER_STYLE_POOL: EbayRivalStyle[] = ['steady', 'collector', 'collector', 'sniper', 'sniper', 'desperate', 'desperate']
const EA_AUCTION_MS = 240_000 // ~12 market ticks — enough room for a real war
const EA_FEE_RATE = 0.15 // auction houses take a bigger cut than fixed-price

function ebayNextBid(price: number) {
  return round2(Math.max(price + 0.25, price * 1.05))
}

function rollBidderCount(weights: number[]) {
  const roll = Math.random()
  let sum = 0
  for (let i = 0; i < weights.length; i++) {
    sum += weights[i]
    if (roll < sum) return i
  }
  return weights.length - 1
}

/** Give a BidBay lot its persistent rival roster. Zero rivals = the lot goes
 *  unnoticed. Hidden limits are anchored to real market, then skewed by style. */
function seedEbayAuctionRivals(auctionId: number, reference: number, table: 'ebay_auction_rivals' | 'ebay_npc_rivals', start: number, premier = false) {
  const weights = premier ? [0.05, 0.15, 0.3, 0.3, 0.2] : [0.18, 0.28, 0.28, 0.18, 0.08]
  const count = rollBidderCount(weights)
  const styles = premier ? EBAY_PREMIER_STYLE_POOL : EBAY_STYLE_POOL
  const used = new Set<string>()
  const ins = db.prepare(`INSERT INTO ${table} (auction_id, name, style, max_bid, created_at) VALUES (?, ?, ?, ?, ?)`)
  const setSeeded = table === 'ebay_auction_rivals'
    ? db.prepare(`UPDATE ebay_auctions SET rivals_seeded = 1 WHERE id = ?`)
    : db.prepare(`UPDATE ebay_npc_auctions SET rivals_seeded = 1 WHERE id = ?`)
  db.transaction(() => {
    for (let i = 0; i < count; i++) {
      const style = pick(styles)
      const names = EBAY_RIVAL_NAMES[style].filter((n) => !used.has(n))
      if (names.length === 0) continue
      const name = pick(names)
      used.add(name)
      const mult = {
        casual: U(0.45, 0.85),
        steady: U(0.75, 1.08),
        collector: U(0.95, 1.35),
        sniper: U(0.85, 1.28),
        desperate: U(1.05, 1.6),
      }[style]
      const max = round2(Math.max(start, reference * mult * U(0.92, 1.08)))
      ins.run(auctionId, name, style, max, nowIso())
    }
    setSeeded.run(auctionId)
  })()
}

export type EbayAuctionRow = {
  id: number
  inventory_id: number
  card_id: string
  condition: string
  quantity: number
  start: number
  market_at_list: number
  current_bid: number
  bid_count: number
  leader: string | null
  extended: number
  rivals_seeded: number
  status: string
  fee: number | null
  shipping: number | null
  net: number | null
  paid: number
  listed_at: string
  closes_at: string
  ships_at: string | null
  name?: string
  image_small?: string | null
  set_name?: string | null
}

/** Put a card (or a ×N stack) on the block. Opening bid: 25–45% of market —
 *  the gamble is the whole point. */
export function startAuction(inventoryId: number, startBid?: number): { ok: boolean; error?: string; start?: number } {
  markTaught()
  const row = db.prepare(`SELECT * FROM inventory WHERE id = ? AND status = 'collection'`).get(inventoryId) as
    | { id: number; card_id: string; variant: string; condition: string; quantity: number; graded_grade: string | null }
    | undefined
  if (!row) return { ok: false, error: 'Card is not in your collection' }
  const deckErr = deckGuardCard(row.card_id)
  if (deckErr) return { ok: false, error: deckErr }
  if (row.graded_grade) return { ok: false, error: 'Graded slabs belong at the auction house — BidBay is raw cardboard' }
  // AUTH META: known fakes trade nowhere but the training wall.
  const fakeRow = db.prepare('SELECT fake_revealed, is_fake FROM inventory WHERE id = ?').get(inventoryId) as { fake_revealed: number; is_fake: number } | undefined
  const fakeErr = fakeRow && (fakeRow.fake_revealed || fakeRow.is_fake)
    ? 'Known counterfeit — buylist shops pay $1 flat for it (Inventory → Authentication)'
    : null
  if (fakeErr) return { ok: false, error: fakeErr }
  const open = db.prepare(`SELECT COUNT(*) AS n FROM ebay_auctions WHERE inventory_id = ? AND status = 'live'`).get(inventoryId) as { n: number }
  if (open.n > 0) return { ok: false, error: 'That card is already on the block' }
  const fixed = db.prepare(`SELECT COUNT(*) AS n FROM ebay_listings WHERE inventory_id = ? AND status = 'live'`).get(inventoryId) as { n: number }
  if (fixed.n > 0) return { ok: false, error: `Cancel the fixed-price listing first — a card can't be in two sales at once` }
  const m = resolvePrice(row.card_id, row.variant || 'normal', (row.condition as Condition) || 'NM').usd
  if (m == null) return { ok: false, error: 'No market data for that card yet' }
  const market = round2(m)
  const auto = round2(market * (0.25 + Math.random() * 0.2))
  const start = startBid != null && startBid > 0 ? round2(startBid) : auto
  if (start >= market * 0.8) return { ok: false, error: `Opening bid too greedy — keep it under ~$${round2(market * 0.8).toFixed(2)} or just list it fixed-price` }
  const res = db.prepare(
    `INSERT INTO ebay_auctions (inventory_id, card_id, variant, condition, quantity, start, market_at_list, listed_at, closes_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(row.id, row.card_id, row.variant || 'normal', row.condition, row.quantity, start, market, nowIso(), new Date(Date.now() + EA_AUCTION_MS).toISOString())
  seedEbayAuctionRivals(Number(res.lastInsertRowid), round2(market * row.quantity), 'ebay_auction_rivals', start)
  cleanupSlotsForInventory([row.id])
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(row.card_id) as { name: string }).name
  logActivity('ebay', `🔨 ${row.quantity > 1 ? `${row.quantity}× ` : ''}${name} on the BidBay block — opening $${start.toFixed(2)} (market $${market.toFixed(2)}). The room is warming up…`, 0)
  return { ok: true, start }
}

/** Live auctions feed for the UI, soonest hammer first, plus recently settled lots. */
export function listEbayAuctions() {
  db.prepare(`UPDATE ebay_auctions SET status = 'expired' WHERE status = 'live' AND closes_at <= ? AND bid_count = 0`).run(nowIso())
  const live = db
    .prepare(
      `SELECT ea.*, c.name, c.image_small, s.name AS set_name
       FROM ebay_auctions ea JOIN cards c ON c.id = ea.card_id LEFT JOIN sets s ON s.id = c.set_id
       WHERE ea.status = 'live' ORDER BY ea.closes_at ASC`,
    )
    .all() as EbayAuctionRow[]
  const recent = db
    .prepare(
      `SELECT ea.*, c.name, c.image_small, s.name AS set_name
       FROM ebay_auctions ea JOIN cards c ON c.id = ea.card_id LEFT JOIN sets s ON s.id = c.set_id
       WHERE ea.status IN ('sold', 'expired') ORDER BY COALESCE(ea.sold_at, ea.closes_at) DESC LIMIT 8`,
    )
    .all() as EbayAuctionRow[]
  return { live, recent }
}

export function cancelEbayAuction(id: number): { ok: boolean; error?: string } {
  const a = db.prepare(`SELECT * FROM ebay_auctions WHERE id = ? AND status = 'live'`).get(id) as EbayAuctionRow | undefined
  if (!a) return { ok: false, error: 'Lot is not live' }
  if (a.bid_count > 0) return { ok: false, error: `${a.leader ?? 'A bidder'} is already in at $${a.current_bid.toFixed(2)} — no pulling the lot now` }
  db.prepare(`UPDATE ebay_auctions SET status = 'cancelled' WHERE id = ?`).run(id)
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(a.card_id) as { name: string }).name
  logActivity('ebay', `Pulled ${name} from the block before the first bid.`)
  return { ok: true }
}

/** One rival challenges the current leader using hidden proxy rules. */
function ebayRivalChallenge(a: EbayAuctionRow, rival: EbayRivalRow): boolean {
  if (a.status !== 'live' || a.leader === rival.name) return false
  const now = Date.now()
  const msLeft = new Date(a.closes_at).getTime() - now
  if (msLeft <= 0) return false
  const opening = a.bid_count === 0 || !a.leader
  const needed = opening ? a.start : ebayNextBid(a.current_bid)
  if (rival.max_bid < needed) return false
  let price: number
  let newLeader: string
  if (opening) {
    price = a.start
    newLeader = rival.name
  } else {
    const leader = db.prepare(`SELECT * FROM ebay_auction_rivals WHERE auction_id = ? AND name = ? LIMIT 1`).get(a.id, a.leader) as EbayRivalRow | undefined
    const leaderMax = leader?.max_bid ?? a.current_bid
    if (rival.max_bid > leaderMax) {
      price = round2(Math.max(a.current_bid, Math.min(rival.max_bid, ebayNextBid(leaderMax))))
      newLeader = rival.name
    } else {
      price = round2(Math.min(leaderMax, Math.max(a.current_bid, ebayNextBid(rival.max_bid))))
      newLeader = a.leader!
    }
    if (price <= a.current_bid && newLeader === a.leader) return false
  }
  let closes = a.closes_at
  let didExtend = false
  // House snipe guard: a late bid extends the lot once.
  if (msLeft < 30_000 && !a.extended) {
    closes = new Date(now + 30_000).toISOString()
    didExtend = true
  }
  db.prepare(
    `UPDATE ebay_auctions SET current_bid = ?, bid_count = bid_count + 1, leader = ?, closes_at = ?, extended = extended + ? WHERE id = ?`,
  ).run(price, newLeader, closes, didExtend ? 1 : 0, a.id)
  db.prepare(`UPDATE ebay_auction_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rival.id)
  const oldLeader = a.leader
  const from = opening ? null : newLeader === oldLeader ? rival.name : oldLeader
  bidChatter(a, from, newLeader, price, opening, didExtend)
  return true
}

/** The room: persistent rival bidders act by style. Casual bidders may notice
 *  early and bid once, steady ones raise in steps, desperate ones answer each
 *  tick, and snipers wait for the final seconds. Some lots draw nobody at all. */
function ebayAuctionTick() {
  const now = Date.now()
  const tickSlot = Math.floor(now / 20_000)
  const live = db.prepare(`SELECT * FROM ebay_auctions WHERE status = 'live' AND closes_at > ?`).all(nowIso()) as EbayAuctionRow[]
  for (let raw of live) {
    if (!raw.rivals_seeded) {
      seedEbayAuctionRivals(raw.id, round2(raw.market_at_list * raw.quantity), 'ebay_auction_rivals', raw.start)
      raw = db.prepare(`SELECT * FROM ebay_auctions WHERE id = ?`).get(raw.id) as EbayAuctionRow
    }
    const a = raw
    const msLeft = new Date(a.closes_at).getTime() - now
    const age = now - new Date(a.listed_at).getTime()
    const rivals = db.prepare(`SELECT * FROM ebay_auction_rivals WHERE auction_id = ? ORDER BY id`).all(a.id) as EbayRivalRow[]
    if (rivals.length === 0) continue
    const current = a.bid_count === 0 ? a.start : a.current_bid
    const needed = a.bid_count === 0 ? a.start : ebayNextBid(a.current_bid)
    const canAct = (r: EbayRivalRow) => {
      if (r.name === a.leader) return false
      if (r.max_bid < needed) return false
      switch (r.style) {
        case 'desperate':
          return age >= 20_000
        case 'sniper':
          return msLeft > 0 && msLeft <= 30_000
        case 'casual':
          return r.bids_made === 0 && age >= 20_000 && (tickSlot + r.id) % 3 === 0
        case 'steady':
          return age >= 40_000 && (tickSlot + r.id) % 2 === 0
        case 'collector':
          return age >= 30_000 && (tickSlot + r.id) % 2 === 0
      }
    }
    const order: EbayRivalStyle[] = msLeft <= 30_000
      ? ['sniper', 'desperate', 'collector', 'steady', 'casual']
      : ['desperate', 'collector', 'steady', 'casual', 'sniper']
    let challenger: EbayRivalRow | undefined
    for (const style of order) {
      const group = rivals.filter((r) => r.style === style && canAct(r))
      if (group.length > 0) {
        challenger = group[tickSlot % group.length]
        break
      }
    }
    if (!challenger) continue
    const latest = db.prepare(`SELECT * FROM ebay_auctions WHERE id = ?`).get(a.id) as EbayAuctionRow
    if (latest.status === 'live') ebayRivalChallenge(latest, challenger)
  }
  // Hammer: settle live lots whose clock ran out (bid or no bid).
  const done = db.prepare(`SELECT * FROM ebay_auctions WHERE status = 'live' AND closes_at <= ?`).all(nowIso()) as EbayAuctionRow[]
  for (const a of done) {
    if (a.bid_count === 0) {
      db.prepare(`UPDATE ebay_auctions SET status = 'expired' WHERE id = ?`).run(a.id)
      const nm = (db.prepare('SELECT name FROM cards WHERE id = ?').get(a.card_id) as { name: string }).name
      logActivity('ebay', `🔨 ${nm} expired unsold at $${a.start.toFixed(2)} — the room passed.`)
      continue
    }
    hammerFall(a)
  }
}

function bidChatter(a: EbayAuctionRow, from: string | null, to: string, amount: number, opening = false, extended = false) {
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(a.card_id) as { name: string }).name
  const verb = opening ? 'opens at' : 'raises to'
  const fromTxt = from ? ` over ${from}` : ''
  const ext = extended ? ' ⏱️ extended 30s!' : ''
  logActivity('ebay', `🔨 ${to} ${verb} $${amount.toFixed(2)}${fromTxt} on ${a.quantity > 1 ? `${a.quantity}× ` : ''}${name}.${ext}`, 0)
}

/** Hammer falls with a winner: fee (15%), shipping delay, payout — like every
 *  BidBay sale, but the price was decided by a room full of people. */
function hammerFall(a: EbayAuctionRow) {
  const gross = round2(a.current_bid)
  const fee = round2(gross * EA_FEE_RATE)
  const shipping = shippingCost(gross)
  const net = round2(gross - fee - shipping)
  const winner = a.leader ?? pick(BIDDER_NAMES)
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(a.card_id) as { name: string }).name
  db.prepare(`UPDATE ebay_auctions SET status = 'sold', fee = ?, shipping = ?, net = ?, paid = 0, sold_at = ?, leader = ? WHERE id = ?`).run(fee, shipping, net, nowIso(), winner, a.id)
  // The card leaves the binder at hammer time.
  const inv = db.prepare(`SELECT * FROM inventory WHERE id = ? AND status = 'collection'`).get(a.inventory_id) as { id: number; quantity: number } | undefined
  if (inv) {
    if (a.quantity >= inv.quantity) db.prepare(`UPDATE inventory SET status = 'sold', quantity = 0 WHERE id = ?`).run(inv.id)
    else db.prepare(`UPDATE inventory SET quantity = quantity - ? WHERE id = ?`).run(a.quantity, inv.id)
  }
  const vs = gross / Math.max(a.market_at_list * a.quantity, 0.01) - 1
  logActivity('ebay', `🔨 HAMMER: ${a.quantity > 1 ? `${a.quantity}× ` : ''}${name} to ${winner} at $${gross.toFixed(2)} (${vs >= 0 ? '+' : ''}${(vs * 100).toFixed(0)}% vs market) — fee $${fee.toFixed(2)}, waiting on the seller to ship.`, 0)
  // The money waits in escrow until the seller packs and ships (see shipping.ts).
  shipsvc.ensureForSale({ kind: 'auction', id: a.id }, a.card_id, a.quantity, gross, fee, net, winner)
}

/** Escrowed auction payouts land after the envelope "arrives." */
function payOutAuctionShipped() {
  const rows = db.prepare(`SELECT * FROM ebay_auctions WHERE status = 'sold' AND paid = 0 AND ships_at IS NOT NULL AND ships_at <= ?`).all(nowIso()) as EbayAuctionRow[]
  for (const a of rows) {
    db.prepare(`UPDATE ebay_auctions SET paid = 1 WHERE id = ?`).run(a.id)
    db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(a.net ?? 0)
    pnlAppend('overhead', -(a.fee ?? 0), 'BidBay auction fee')
    pnlAppend('overhead', -(a.shipping ?? 0), 'BidBay shipping')
    const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(a.card_id) as { name: string }).name
    logActivity('ebay', `BidBay auction payout: ${(a.net ?? 0) < 0 ? '-' : ''}$${Math.abs(a.net ?? 0).toFixed(2)} for ${name} (after $${(a.fee ?? 0).toFixed(2)} house fee + $${(a.shipping ?? 0).toFixed(2)} shipping)`, a.net ?? 0)
  }
}

// ---------------------------------------------------------------------------
// NPC-run auctions on the hunt — you bid against rival bots for hot cards.
// Proxy bidding: your max is escrowed and hidden; the price only rises one
// increment over the challenger. Outbid = instant refund. No buyer's premium.
// ---------------------------------------------------------------------------

const NPC_AUCTION_CAP = 3
const NPC_AUCTION_MS = 150_000

export type NpcAuctionRow = {
  id: number
  card_id: string
  condition: string
  quantity: number
  market_at_list: number
  current_bid: number
  min_next: number
  leader: string | null
  my_escrow: number
  my_max: number
  bid_count: number
  rivals_seeded: number
  status: string
  hammer: number | null
  winner: string | null
  listed_at: string
  closes_at: string
  name?: string
  image_small?: string | null
  set_name?: string | null
}

/** Seed up to cap live NPC lots: hot cards (market ≥ $3) at 40–60% of market. */
function seedNpcAuctions() {
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM ebay_npc_auctions WHERE status = 'live'`).get() as { n: number }).n
  if (n >= NPC_AUCTION_CAP) return
  if (Math.random() > 0.5) return
  const rows = db
    .prepare(
      `SELECT c.id, pr.market FROM cards c
       JOIN price_records pr ON pr.card_id = c.id AND pr.kind = 'tcgplayer' AND pr.market IS NOT NULL
       WHERE pr.market >= 3
       AND c.id NOT IN (SELECT card_id FROM ebay_npc_auctions WHERE status = 'live')
       ORDER BY RANDOM() LIMIT ?`,
    )
    .all(NPC_AUCTION_CAP - n) as { id: string; market: number }[]
  for (const r of rows) {
    const market = round2(r.market)
    const open = round2(market * (0.4 + Math.random() * 0.2))
    const res = db.prepare(
      `INSERT INTO ebay_npc_auctions (card_id, condition, quantity, market_at_list, current_bid, min_next, listed_at, closes_at)
       VALUES (?, 'NM', 1, ?, ?, ?, ?, ?)`,
    ).run(r.id, market, open, round2(open), nowIso(), new Date(Date.now() + NPC_AUCTION_MS).toISOString())
    seedEbayAuctionRivals(Number(res.lastInsertRowid), market, 'ebay_npc_rivals', open)
    const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(r.id) as { name: string }).name
    logActivity('ebay', `🔨 ${name} is on the block at $${open.toFixed(2)} (market $${market.toFixed(2)}) — bidding is open.`, 0)
  }
}

/** Live NPC lots for the UI, soonest hammer first. */
export function listNpcAuctions() {
  const rows = db
    .prepare(
      `SELECT na.*, c.name, c.image_small, s.name AS set_name
       FROM ebay_npc_auctions na JOIN cards c ON c.id = na.card_id LEFT JOIN sets s ON s.id = c.set_id
       WHERE na.status = 'live' ORDER BY na.closes_at ASC`,
    )
    .all() as NpcAuctionRow[]
  for (const a of rows) {
    if (!a.rivals_seeded) {
      seedEbayAuctionRivals(a.id, a.market_at_list * a.quantity, 'ebay_npc_rivals', a.current_bid)
    }
  }
  return rows
}

/** One rival challenges the current leader of an NPC lot. Player proxy
 *  escrow holds the lead up to the hidden max, or refunds on an outbid. */
function npcRivalChallenge(a: NpcAuctionRow, rival: EbayRivalRow) {
  if (a.status !== 'live' || a.leader === rival.name) return null
  const now = Date.now()
  const msLeft = new Date(a.closes_at).getTime() - now
  if (msLeft <= 0) return null
  const opening = a.bid_count === 0 || !a.leader
  const needed = opening ? a.current_bid : ebayNextBid(a.current_bid)
  if (rival.max_bid < needed) return null
  let price: number
  let newLeader: string
  let outbidPlayer = false
  if (a.leader === 'you') {
    // The max is backed only while the wallet can cover the top-up. If the
    // player spent cash elsewhere, the affordable max becomes the real wall.
    const cash = (db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number }).cash
    const playerMax = Math.min(
      a.my_max > 0 ? a.my_max : a.current_bid,
      round2(a.my_escrow + Math.max(0, cash)),
    )
    if (rival.max_bid > playerMax) {
      price = round2(Math.max(needed, Math.min(rival.max_bid, ebayNextBid(playerMax))))
      newLeader = rival.name
      outbidPlayer = true
    } else {
      price = round2(Math.max(a.current_bid, Math.min(playerMax, ebayNextBid(rival.max_bid))))
      newLeader = 'you'
      if (price <= a.current_bid) return null
    }
  } else if (opening) {
    price = a.current_bid
    newLeader = rival.name
  } else {
    const leader = db.prepare(`SELECT * FROM ebay_npc_rivals WHERE auction_id = ? AND name = ? LIMIT 1`).get(a.id, a.leader) as EbayRivalRow | undefined
    const leaderMax = leader?.max_bid ?? a.current_bid
    if (rival.max_bid > leaderMax) {
      price = round2(Math.max(a.current_bid, Math.min(rival.max_bid, ebayNextBid(leaderMax))))
      newLeader = rival.name
    } else {
      price = round2(Math.min(leaderMax, Math.max(a.current_bid, ebayNextBid(rival.max_bid))))
      newLeader = a.leader!
    }
    if (price <= a.current_bid && newLeader === a.leader) return null
  }
  let closes = a.closes_at
  let didExtend = false
  if (msLeft < 30_000 && getMeta(`npcSnipe:${a.id}`) !== '1') {
    setMeta(`npcSnipe:${a.id}`, '1')
    closes = new Date(now + 30_000).toISOString()
    didExtend = true
  }
  const name = cardName(a.card_id)
  if (outbidPlayer) {
    const refund = a.my_escrow
    if (refund > 0) db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(refund)
    db.prepare(
      `UPDATE ebay_npc_auctions SET current_bid = ?, min_next = ?, leader = ?, my_escrow = 0, my_max = 0,
       bid_count = bid_count + 1, closes_at = ? WHERE id = ?`,
    ).run(price, ebayNextBid(price), newLeader, closes, a.id)
    db.prepare(`UPDATE ebay_npc_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rival.id)
    logActivity('ebay', `Outbid on ${name} — ${rival.name}'s max beat yours at $${price.toFixed(2)}. $${refund.toFixed(2)} escrow refunded.${didExtend ? ' Extended 30s!' : ''}`, 0)
    return { outbid: true, price, didExtend, leader: newLeader }
  }
  if (a.leader === 'you' && newLeader === 'you') {
    const topUp = round2(Math.max(0, price - a.my_escrow))
    if (topUp > 0) db.prepare(`UPDATE game_state SET cash = cash - ? WHERE id = 1`).run(topUp)
    db.prepare(
      `UPDATE ebay_npc_auctions SET current_bid = ?, min_next = ?, my_escrow = ?, bid_count = bid_count + 1, closes_at = ? WHERE id = ?`,
    ).run(price, ebayNextBid(price), price, closes, a.id)
    db.prepare(`UPDATE ebay_npc_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rival.id)
    logActivity('ebay', `${rival.name} challenged ${name} — your proxy held at $${price.toFixed(2)} (escrow topped up $${topUp.toFixed(2)}).${didExtend ? ' Extended 30s!' : ''}`, 0)
    return { outbid: false, price, didExtend, leader: 'you' }
  }
  db.prepare(
    `UPDATE ebay_npc_auctions SET current_bid = ?, min_next = ?, leader = ?, bid_count = bid_count + 1, closes_at = ? WHERE id = ?`,
  ).run(price, ebayNextBid(price), newLeader, closes, a.id)
  db.prepare(`UPDATE ebay_npc_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rival.id)
  return { outbid: false, price, didExtend, leader: newLeader }
}

/** Your proxy bid: escrow the current lead, pay only one step over the rival.
 *  Outbid = instant refund. Rivals are persistent people with hidden limits. */
export function bidNpcAuction(id: number, maxBid: number): { ok: boolean; error?: string; message?: string; outbid?: boolean } {
  let a = db.prepare(`SELECT * FROM ebay_npc_auctions WHERE id = ? AND status = 'live'`).get(id) as NpcAuctionRow | undefined
  if (!a) return { ok: false, error: 'That lot is gone' }
  const msLeft = new Date(a.closes_at).getTime() - Date.now()
  if (msLeft <= 0) return { ok: false, error: 'The hammer already fell' }
  if (!a.rivals_seeded) {
    seedEbayAuctionRivals(a.id, a.market_at_list * a.quantity, 'ebay_npc_rivals', a.current_bid)
    a = db.prepare(`SELECT * FROM ebay_npc_auctions WHERE id = ? AND status = 'live'`).get(id) as NpcAuctionRow
  }
  const max = round2(maxBid)
  if (!(max > 0) || !Number.isFinite(max)) return { ok: false, error: 'Enter a bid first' }
  if (max < a.min_next) return { ok: false, error: `Bid at least $${a.min_next.toFixed(2)}` }
  const state = db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number }
  const available = state.cash + a.my_escrow
  if (max > available) return { ok: false, error: `Escrow needs $${max.toFixed(2)} — you have $${available.toFixed(2)} free` }
  const name = cardName(a.card_id)

  if (a.leader === 'you') {
    // Raising your hidden max changes no cash: the held escrow stays at the
    // current hammer price until a rival pushes it higher.
    const heldMax = a.my_max > 0 ? a.my_max : a.current_bid
    if (max <= heldMax) return { ok: false, error: `You already hold the lead at a $${heldMax.toFixed(2)} max` }
    db.prepare(`UPDATE ebay_npc_auctions SET my_max = ? WHERE id = ?`).run(max, a.id)
    return { ok: true, message: `Max raised to $${max.toFixed(2)} — escrow stays at $${a.my_escrow.toFixed(2)}.` }
  }

  const rivalLeader = a.leader
    ? db.prepare(`SELECT * FROM ebay_npc_rivals WHERE auction_id = ? AND name = ? LIMIT 1`).get(a.id, a.leader) as EbayRivalRow | undefined
    : undefined
  if (rivalLeader && max <= rivalLeader.max_bid) {
    // The leader's hidden max covers your bid: outbid at once.
    const price = round2(Math.max(a.current_bid, max))
    db.prepare(
      `UPDATE ebay_npc_auctions SET current_bid = ?, min_next = ?, bid_count = bid_count + 1 WHERE id = ?`,
    ).run(price, ebayNextBid(price), a.id)
    db.prepare(`UPDATE ebay_npc_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rivalLeader.id)
    logActivity('ebay', `Outbid immediately on ${name} — ${rivalLeader.name}'s hidden max beat your $${max.toFixed(2)}. Still leading at $${price.toFixed(2)}.`, 0)
    return {
      ok: true, outbid: true,
      message: `Outbid immediately — ${rivalLeader.name}'s max beat your $${max.toFixed(2)}. Still at $${price.toFixed(2)}. No escrow held.`,
    }
  }

  // Player takes the lead. Refund any old escrow first, then lock the new lead.
  if (a.my_escrow > 0) {
    db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(a.my_escrow)
    db.prepare(`UPDATE ebay_npc_auctions SET my_escrow = 0 WHERE id = ?`).run(a.id)
  }
  const lead = rivalLeader
    ? round2(Math.max(a.min_next, Math.min(max, ebayNextBid(rivalLeader.max_bid))))
    : (a.bid_count === 0 ? a.current_bid : a.min_next)
  db.prepare(`UPDATE game_state SET cash = cash - ? WHERE id = 1`).run(lead)
  let closes = a.closes_at
  let didExtend = false
  if (msLeft < 30_000 && getMeta(`npcSnipe:${a.id}`) !== '1') {
    setMeta(`npcSnipe:${a.id}`, '1')
    closes = new Date(Date.now() + 30_000).toISOString()
    didExtend = true
  }
  db.prepare(
    `UPDATE ebay_npc_auctions SET current_bid = ?, min_next = ?, leader = 'you', my_escrow = ?, my_max = ?,
     bid_count = bid_count + 1, closes_at = ? WHERE id = ?`,
  ).run(lead, ebayNextBid(lead), lead, max, closes, a.id)
  if (rivalLeader) db.prepare(`UPDATE ebay_npc_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rivalLeader.id)
  logActivity('ebay', `You lead ${name} at $${lead.toFixed(2)} — max $${max.toFixed(2)} hidden, $${lead.toFixed(2)} escrowed.${didExtend ? ' Extended 30s!' : ''}`, 0)

  // Desperate rivals answer immediately instead of waiting for the next tick.
  let fresh = db.prepare(`SELECT * FROM ebay_npc_auctions WHERE id = ?`).get(a.id) as NpcAuctionRow
  const desperate = db
    .prepare(`SELECT * FROM ebay_npc_rivals WHERE auction_id = ? AND style = 'desperate' ORDER BY max_bid DESC`)
    .all(a.id) as EbayRivalRow[]
  let outbidNow: string | null = null
  for (const d of desperate) {
    fresh = db.prepare(`SELECT * FROM ebay_npc_auctions WHERE id = ?`).get(a.id) as NpcAuctionRow
    if (fresh.leader !== 'you') break
    if (d.max_bid < ebayNextBid(fresh.current_bid)) continue
    const res = npcRivalChallenge(fresh, d)
    if (res?.outbid) outbidNow = d.name
  }
  fresh = db.prepare(`SELECT * FROM ebay_npc_auctions WHERE id = ?`).get(a.id) as NpcAuctionRow
  if (fresh.leader !== 'you') {
    return {
      ok: true, outbid: true,
      message: `Outbid immediately by ${fresh.leader ?? outbidNow} at $${fresh.current_bid.toFixed(2)} — your $${lead.toFixed(2)} escrow was returned.`,
    }
  }
  return {
    ok: true, outbid: false,
    message: `You lead at $${fresh.current_bid.toFixed(2)} — escrowed. Rivals can still counter.${didExtend ? ' Extended 30s!' : ''}`,
  }
}

/** NPC auction ticks: persistent rival styles act, then the hammer falls on time. */
function npcAuctionTick() {
  const now = Date.now()
  const tickSlot = Math.floor(now / 20_000)
  const live = db.prepare(`SELECT * FROM ebay_npc_auctions WHERE status = 'live'`).all() as NpcAuctionRow[]
  for (let raw of live) {
    const msLeft = new Date(raw.closes_at).getTime() - now
    if (msLeft <= 0) {
      settleNpcAuction(raw)
      continue
    }
    if (!raw.rivals_seeded) {
      seedEbayAuctionRivals(raw.id, raw.market_at_list * raw.quantity, 'ebay_npc_rivals', raw.current_bid)
      raw = db.prepare(`SELECT * FROM ebay_npc_auctions WHERE id = ?`).get(raw.id) as NpcAuctionRow
    }
    const a = raw
    const rivals = db.prepare(`SELECT * FROM ebay_npc_rivals WHERE auction_id = ? ORDER BY id`).all(a.id) as EbayRivalRow[]
    if (rivals.length === 0) continue
    const opening = a.bid_count === 0 || !a.leader
    const needed = opening ? a.current_bid : ebayNextBid(a.current_bid)
    const age = now - new Date(a.listed_at).getTime()
    const canAct = (r: EbayRivalRow) => {
      if (r.name === a.leader) return false
      if (r.max_bid < needed) return false
      switch (r.style) {
        case 'desperate':
          return age >= 20_000
        case 'sniper':
          return msLeft > 0 && msLeft <= 30_000
        case 'casual':
          return r.bids_made === 0 && age >= 20_000 && (tickSlot + r.id) % 3 === 0
        case 'steady':
          return age >= 40_000 && (tickSlot + r.id) % 2 === 0
        case 'collector':
          return age >= 30_000 && (tickSlot + r.id) % 2 === 0
      }
    }
    const order: EbayRivalStyle[] = msLeft <= 30_000
      ? ['sniper', 'desperate', 'collector', 'steady', 'casual']
      : ['desperate', 'collector', 'steady', 'casual', 'sniper']
    let challenger: EbayRivalRow | undefined
    for (const style of order) {
      const group = rivals.filter((r) => r.style === style && canAct(r))
      if (group.length > 0) {
        challenger = group[tickSlot % group.length]
        break
      }
    }
    if (!challenger) continue
    const latest = db.prepare(`SELECT * FROM ebay_npc_auctions WHERE id = ?`).get(a.id) as NpcAuctionRow
    npcRivalChallenge(latest, challenger)
  }
}

/** Hammer: winner gets the card in the binder (cost basis = hammer price);
 *  if that's you, the escrow becomes the payment. Losers were refunded at
 *  outbid time — nothing left to settle. */
function settleNpcAuction(a: NpcAuctionRow) {
  if (a.bid_count === 0) {
    db.prepare(`UPDATE ebay_npc_auctions SET status = 'passed', settled_at = ? WHERE id = ?`).run(nowIso(), a.id)
    return
  }
  const winner = a.leader ?? 'a rival'
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(a.card_id) as { name: string }).name
  if (winner === 'you') {
    const ins = db.prepare(`INSERT INTO inventory (card_id, variant, condition, quantity, status, acquired_via, cost_basis, acquired_at)
                VALUES (?, 'normal', ?, 1, 'collection', 'market', ?, ?)`).run(a.card_id, a.condition, a.current_bid, nowIso())
    // BidBay lots come from other collectors — the dice can land a counterfeit.
    import('./auth').then((au) => au.stampRisk(Number(ins.lastInsertRowid), a.card_id, 'normal', a.condition, 'ebay', `ebaynpcauc:${a.id}`)).catch(() => {})
    // The hammer is what you pay — refund whatever escrow headroom your max
    // didn't need (proxy bidding pays the runner-up's price, never your max).
    const overage = round2(a.my_escrow - a.current_bid)
    if (overage > 0) db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(overage)
    logActivity('ebay', `🔨 YOU WON ${name} at $${a.current_bid.toFixed(2)} — escrow applied${overage > 0 ? `, $${overage.toFixed(2)} overage refunded` : ''}, card in the binder.`, 0)
  } else {
    logActivity('ebay', `🔨 ${name} hammered to ${winner} at $${a.current_bid.toFixed(2)} — you weren't the highest max.`, 0)
  }
  db.prepare(`UPDATE ebay_npc_auctions SET status = 'sold', hammer = ?, winner = ?, settled_at = ? WHERE id = ?`).run(a.current_bid, winner, nowIso(), a.id)
}

// ---------------------------------------------------------------------------
// Watch-list — "tell me when X shows up on BidBay." Cursor-based: each watch
// stores the highest market/auction row id it has already considered, so a new
// listing is exactly "an id above the cursor." Fires at most once per listing
// per watch (the cursor advances), and the hunt's 8h rotation means stock
// genuinely turns over. NPC auction watches fire once per NEW lot of that
// card (the old lot is settled/dead by then — capped at 3 live at a time).
// ---------------------------------------------------------------------------

type WatchRow = { id: number; card_id: string; max_price: number | null; last_market_id: number; last_auction_id: number }

export function watch(cardId: string, maxPrice: number | null): { ok: boolean; error?: string } {
  const card = db.prepare(`SELECT name FROM cards WHERE id = ?`).get(cardId) as { name: string } | undefined
  if (!card) return { ok: false, error: 'Unknown card' }
  const capped = maxPrice != null && maxPrice > 0 ? round2(maxPrice) : null
  db.prepare(
    `INSERT INTO ebay_watches (card_id, max_price, last_market_id, last_auction_id, created_at)
     VALUES (?, ?, (SELECT COALESCE(MAX(id),0) FROM ebay_market), (SELECT COALESCE(MAX(id),0) FROM ebay_npc_auctions), ?)
     ON CONFLICT(card_id) DO UPDATE SET max_price = excluded.max_price`,
  ).run(cardId, capped, nowIso())
  return { ok: true }
}

export function unwatch(cardId: string): { ok: boolean } {
  db.prepare(`DELETE FROM ebay_watches WHERE card_id = ?`).run(cardId)
  return { ok: true }
}

export function watches() {
  return db
    .prepare(
      `SELECT w.*, c.name, c.image_small, s.name AS set_name
       FROM ebay_watches w JOIN cards c ON c.id = w.card_id LEFT JOIN sets s ON s.id = c.set_id
       ORDER BY w.created_at DESC`,
    )
    .all() as (WatchRow & { name: string; image_small: string | null; set_name: string | null })[]
}

/** Runs right after seeding in ebayTick — sees everything the seed step just
 *  inserted, before rival bots have a chance to buy it. */
export function watchTick() {
  const fire = (cardId: string, msg: string) => {
    const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(cardId) as { name: string }).name
    logActivity('ebay', msg.replace('%CARD%', name), 0)
  }
  for (const w of db.prepare(`SELECT * FROM ebay_watches`).all() as WatchRow[]) {
    // Hunt feed: every new row above the cursor, price-gated by the max.
    const hunts = db
      .prepare(`SELECT * FROM ebay_market WHERE id > ? AND card_id = ? ORDER BY id`)
      .all(w.last_market_id, w.card_id) as MarketRow[]
    for (const l of hunts) {
      const per = round2(l.ask)
      if (w.max_price == null || per <= w.max_price) {
        fire(w.card_id, `🔔 %CARD% just hit BidBay — ${l.seller} at $${per.toFixed(2)}/ea${l.quantity > 1 ? ` (${l.quantity}× lot, $${round2(l.ask * l.quantity).toFixed(2)})` : ''}${w.max_price != null ? ` — under your $${w.max_price.toFixed(2)} cap` : ''}.`)
      }
      db.prepare(`UPDATE ebay_watches SET last_market_id = ? WHERE id = ?`).run(l.id, w.id)
    }
    // NPC auctions: a NEW live lot of this card above the cursor.
    const lots = db
      .prepare(`SELECT * FROM ebay_npc_auctions WHERE id > ? AND card_id = ? AND status = 'live' ORDER BY id`)
      .all(w.last_auction_id, w.card_id) as NpcAuctionRow[]
    for (const a of lots) {
      const open = round2(a.current_bid)
      if (w.max_price == null || open <= w.max_price) {
        fire(w.card_id, `🔔 %CARD% is on the BidBay block — opening at $${open.toFixed(2)}${w.max_price != null ? ` (under your $${w.max_price.toFixed(2)} cap)` : ''} — bidding is live.`)
      }
      db.prepare(`UPDATE ebay_watches SET last_auction_id = ? WHERE id = ?`).run(a.id, w.id)
    }
  }
}
