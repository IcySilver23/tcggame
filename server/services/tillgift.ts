// The Pack Shop till gift (roadmap 2.0, phase 3.7).
//
// A recorded gift-with-purchase card that no stocked product already gives is
// handed over once per game day with the first Pack Shop purchase. The pool is
// built from the acquisition table: plain, unconditional, sourced rows on the
// gift-with-purchase route, with no recorded sold-product route, and with the
// card absent from every stocked product's contents (pack tables, promo product
// rows and General Mills mini-pack pools). That keeps the old McDonald's
// collections and store-campaign gifts reachable without inventing a pack count
// or duplicating a card a stocked product already hands over.
import { db, nowIso, logActivity } from '../lib/db'
import { gameDayKey, gameDayEnd } from '../lib/gameday'
import * as acq from './acquisitions'
import * as sealed from './sealed'
import * as gmpacks from './gmpacks'

export type TillGiftCard = {
  cardId: string
  name: string
  image: string | null
  route: acq.AcquisitionRoute
  routeLabel: string
  place: string | null
  source: string
}

export type TillGiftClaim = TillGiftCard & {
  dayKey: string
  claimedAt: string
}

export type TillGiftStatus = {
  dayKey: string
  endsAt: string
  claimed: boolean
  claim: TillGiftClaim | null
  today: TillGiftCard | null
  poolSize: number
}

db.exec(`
  CREATE TABLE IF NOT EXISTS till_gift_claims (
    day_key TEXT PRIMARY KEY,
    card_id TEXT NOT NULL REFERENCES cards(id),
    route TEXT NOT NULL,
    place TEXT,
    source TEXT NOT NULL,
    claimed_at TEXT NOT NULL
  )
`)

const hashStr = (s: string): number => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

/**
 * Every card a stocked product already hands over: the pack tables of sold
 * products, the promo rows linked to sold products, and the General Mills
 * mini-pack pools. A card in this set must never be a till gift.
 */
export function stockedProductCardIds(): Set<string> {
  const products = db.prepare('SELECT id, set_id FROM pack_products').all() as { id: string; set_id: string }[]
  const sold = products.filter((p) => sealed.sellsProduct(p.id, p.set_id))
  const soldIds = sold.map((p) => p.id)
  const out = new Set<string>()
  const CHUNK = 500
  for (let i = 0; i < soldIds.length; i += CHUNK) {
    const ids = soldIds.slice(i, i + CHUNK)
    const ph = ids.map(() => '?').join(',')
    for (const r of db
      .prepare(`SELECT DISTINCT card_id FROM pack_product_cards WHERE pack_product_id IN (${ph})`)
      .all(...ids) as { card_id: string }[]) out.add(r.card_id)
    for (const r of db
      .prepare(`SELECT DISTINCT card_id FROM promo_product_cards WHERE product_id IN (${ph})`)
      .all(...ids) as { card_id: string }[]) out.add(r.card_id)
  }
  for (const p of sold) {
    const mini = gmpacks.miniPackFor(p.id)
    if (!mini) continue
    for (const slot of mini.slots) for (const e of slot.entries) out.add(e.cardId)
  }
  return out
}

/**
 * The cards the till can hand over, in a fixed order. Every candidate has a
 * plain, unconditional, sourced gift-with-purchase row with a place, no
 * recorded sold-product route, and no stocked product that already gives it.
 */
export function candidates(): TillGiftCard[] {
  const given = stockedProductCardIds()
  const rows = db
    .prepare(
      `SELECT c.id AS cardId, c.name AS name, c.image_small AS image, ca.route AS route,
              ca.place AS place, ca.source AS source
       FROM card_acquisition ca
       JOIN cards c ON c.id = ca.card_id
       WHERE ca.route = 'gift-with-purchase'
         AND ca.printing = 'plain'
         AND ca.condition IS NULL
         AND TRIM(ca.source) <> ''
         AND ca.place IS NOT NULL AND TRIM(ca.place) <> ''
         AND ${acq.promoEventCardSql('ca.card_id')}
       ORDER BY c.id, COALESCE(ca.window_start, '9999') ASC, ca.place ASC, ca.source ASC`,
    )
    .all() as { cardId: string; name: string; image: string | null; route: string; place: string | null; source: string }[]
  const seen = new Set<string>()
  const out: TillGiftCard[] = []
  for (const r of rows) {
    if (given.has(r.cardId) || seen.has(r.cardId)) continue
    seen.add(r.cardId)
    out.push({
      cardId: r.cardId,
      name: r.name,
      image: r.image,
      route: r.route as acq.AcquisitionRoute,
      routeLabel: acq.routeLabel(r.route),
      place: r.place,
      source: r.source,
    })
  }
  return out
}

/** The card today's counter hands over: deterministic per game-day key. */
export function tillGiftForDay(dayKey: string = gameDayKey()): TillGiftCard | null {
  const list = candidates()
  if (list.length === 0) return null
  return list[hashStr(dayKey) % list.length]
}

function claimForDay(dayKey: string): TillGiftClaim | null {
  const row = db
    .prepare(
      `SELECT t.day_key AS dayKey, t.card_id AS cardId, c.name AS name, c.image_small AS image,
              t.route AS route, t.place AS place, t.source AS source, t.claimed_at AS claimedAt
       FROM till_gift_claims t JOIN cards c ON c.id = t.card_id
       WHERE t.day_key = ?`,
    )
    .get(dayKey) as
    | { dayKey: string; cardId: string; name: string; image: string | null; route: string; place: string | null; source: string; claimedAt: string }
    | undefined
  if (!row) return null
  return {
    ...row,
    route: row.route as acq.AcquisitionRoute,
    routeLabel: acq.routeLabel(row.route),
  }
}

/** What the Pack Shop counter shows: today's card, its claim and the pool size. */
export function status(): TillGiftStatus {
  const dayKey = gameDayKey()
  const list = candidates()
  const claim = claimForDay(dayKey)
  const today = claim ?? (list.length > 0 ? list[hashStr(dayKey) % list.length] : null)
  return {
    dayKey,
    endsAt: gameDayEnd().toISOString(),
    claimed: Boolean(claim),
    claim,
    today,
    poolSize: list.length,
  }
}

/**
 * Hand the day's till gift on a Pack Shop purchase. Call inside the purchase
 * transaction: the claim and the card land together, and a second purchase in
 * the same game day returns null. No candidate means no gift, not a failed sale.
 */
export function claimForPurchase(): TillGiftClaim | null {
  const dayKey = gameDayKey()
  if (claimForDay(dayKey)) return null
  const gift = tillGiftForDay(dayKey)
  if (!gift) return null
  const claimedAt = nowIso()
  db.prepare(
    `INSERT INTO till_gift_claims (day_key, card_id, route, place, source, claimed_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(dayKey, gift.cardId, gift.route, gift.place, gift.source, claimedAt)
  db.prepare(
    `INSERT INTO inventory (card_id, variant, condition, quantity, status, acquired_via, acquired_ref, cost_basis, acquired_at)
     VALUES (?, 'normal', 'NM', 1, 'collection', 'till-gift', ?, 0, ?)`,
  ).run(gift.cardId, dayKey, claimedAt)
  logActivity('event', `Pack Shop till gift: ${gift.name} handed over (${gift.routeLabel})`, 0)
  return { ...gift, dayKey, claimedAt }
}
