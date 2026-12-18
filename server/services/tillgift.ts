// The Pack Shop till gift (roadmap 2.0, phase 3.7).
//
// Every 10 products bought in one Pack Shop purchase hands over one sealed
// Promos Pack, like the Premier Ball bonus in the main games: 9 products give
// none, 10 give one pack, 20 give two. The pack is a custom pack that deals 5
// random cards from the Promos setlist: plain, unconditional, sourced
// gift-with-purchase cards with no recorded sold-product route and no stocked
// product that already gives them. That keeps out promos exclusive to events,
// boxes, blisters, ETBs and other stocked products, and keeps in the old
// McDonald's collections and store-campaign gifts that no other thing gives.
import { db, nowIso, logActivity } from '../lib/db'
import { gameDayKey } from '../lib/gameday'
import * as acq from './acquisitions'
import * as sealed from './sealed'
import * as gmpacks from './gmpacks'
import { PROMO_SET_SQL } from '../catalog/promo-sets'

export const TILL_GIFT_PER_PURCHASE = 10
export const TILL_PACK_PRODUCT = 'till-promo-pack'
export const TILL_PACK_NAME = 'Promos Pack'
/** Cards dealt in one custom till pack. */
export const TILL_PACK_CARDS = 5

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

export type TillPackGrant = {
  name: string
  count: number
  cards: number
}

export type TillGiftStatus = {
  packName: string
  packSize: number
  poolSize: number
  openedCards: number
  packsGranted: number
  unopenedPacks: number
  nextCards: TillGiftCard[]
  lastPull: TillGiftClaim | null
  perPurchase: number
}

function ensureTable(): void {
  const cols = db.prepare('PRAGMA table_info(till_gift_claims)').all() as { name: string }[]
  // 0.100.0 shipped a one-per-game-day table keyed by day_key. Migrate it so a
  // save that already claimed a gift keeps the row.
  if (cols.length > 0 && !cols.some((c) => c.name === 'id')) {
    db.exec('ALTER TABLE till_gift_claims RENAME TO till_gift_claims_legacy')
    db.exec(`
      CREATE TABLE till_gift_claims (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        day_key TEXT NOT NULL,
        card_id TEXT NOT NULL REFERENCES cards(id),
        route TEXT NOT NULL,
        place TEXT,
        source TEXT NOT NULL,
        claimed_at TEXT NOT NULL,
        product_id TEXT,
        qty INTEGER
      )
    `)
    db.exec(`
      INSERT INTO till_gift_claims (day_key, card_id, route, place, source, claimed_at)
      SELECT day_key, card_id, route, place, source, claimed_at FROM till_gift_claims_legacy
    `)
    db.exec('DROP TABLE till_gift_claims_legacy')
  } else {
    db.exec(`
      CREATE TABLE IF NOT EXISTS till_gift_claims (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        day_key TEXT NOT NULL,
        card_id TEXT NOT NULL REFERENCES cards(id),
        route TEXT NOT NULL,
        place TEXT,
        source TEXT NOT NULL,
        claimed_at TEXT NOT NULL,
        product_id TEXT,
        qty INTEGER
      )
    `)
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS till_gift_packs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id TEXT NOT NULL,
      qty INTEGER NOT NULL,
      granted_at TEXT NOT NULL,
      source_product_id TEXT,
      source_qty INTEGER
    )
  `)
}

/**
 * The Promos setlist is a virtual grouping in the API, not a row in `sets`:
 * the promo cards keep their real set ids and the release-line audit still sees
 * the real set count. The custom pack product is a kind 'promo' row hosted on
 * a set whose booster table already exists so the foreign key holds and the
 * release-line audit never mistakes it for a set missing its pull table. It is
 * hidden from the shelf, kept by the prune, and opened by the till pack path
 * rather than the one-card promo product path.
 */
function ensurePackArtifacts(): boolean {
  const host = db.prepare(
    `SELECT s.id FROM sets s
     WHERE EXISTS (SELECT 1 FROM pack_products p WHERE p.id = s.id || '-booster')
       AND EXISTS (SELECT 1 FROM pack_product_cards pc WHERE pc.pack_product_id = s.id || '-booster')
     ORDER BY CASE WHEN s.id = 'sv1' THEN 0 ELSE 1 END, s.id LIMIT 1`,
  ).get() as { id: string } | undefined
  if (!host) return false
  db.prepare(
    `INSERT INTO pack_products (id, set_id, name, kind, msrp, market_price, packs, cards_per_pack, release_date, description, image_url)
     VALUES (?, ?, ?, 'promo', 0, 0, 0, ?, NULL, ?, NULL)
     ON CONFLICT(id) DO UPDATE SET set_id = excluded.set_id, name = excluded.name, cards_per_pack = excluded.cards_per_pack, description = excluded.description`,
  ).run(
    TILL_PACK_PRODUCT,
    host.id,
    TILL_PACK_NAME,
    TILL_PACK_CARDS,
    'The Pack Shop till gift: a custom pack that deals 5 random cards from the Promos setlist. It holds only gift-with-purchase promos that no stocked product, event or other exclusive route already gives.',
  )
  return true
}

ensureTable()
ensurePackArtifacts()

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
 * The cards the till pack can deal, in a fixed order. Every candidate is from
 * the Promos setlist, with a plain, unconditional, sourced gift-with-purchase
 * row that has a place, no recorded sold-product route, and no stocked product
 * that already gives it.
 */
export function candidates(): TillGiftCard[] {
  const given = stockedProductCardIds()
  const rows = db
    .prepare(
      `SELECT c.id AS cardId, c.name AS name, c.image_small AS image, ca.route AS route,
              ca.place AS place, ca.source AS source
       FROM card_acquisition ca
       JOIN cards c ON c.id = ca.card_id
       WHERE c.set_id IN ${PROMO_SET_SQL}
         AND ca.route = 'gift-with-purchase'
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

function lastClaim(): TillGiftClaim | null {
  const row = db
    .prepare(
      `SELECT t.day_key AS dayKey, t.card_id AS cardId, c.name AS name, c.image_small AS image,
              t.route AS route, t.place AS place, t.source AS source, t.claimed_at AS claimedAt
       FROM till_gift_claims t JOIN cards c ON c.id = t.card_id
       ORDER BY t.id DESC LIMIT 1`,
    )
    .get() as
    | { dayKey: string; cardId: string; name: string; image: string | null; route: string; place: string | null; source: string; claimedAt: string }
    | undefined
  if (!row) return null
  return {
    ...row,
    route: row.route as acq.AcquisitionRoute,
    routeLabel: acq.routeLabel(row.route),
  }
}

function openedCardCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM till_gift_claims').get() as { n: number }).n
}

function packsGrantedCount(): number {
  return (db.prepare('SELECT COALESCE(SUM(qty), 0) AS n FROM till_gift_packs').get() as { n: number }).n
}

function unopenedPackCount(): number {
  return (db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = ?').get(TILL_PACK_PRODUCT) as { n: number }).n
}

/** Deal TILL_PACK_CARDS different cards at random from the pool. */
function dealFrom(list: TillGiftCard[]): TillGiftCard[] {
  if (list.length === 0) return []
  const pool = [...list]
  const count = Math.min(TILL_PACK_CARDS, pool.length)
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i))
    const pick = pool[i]
    pool[i] = pool[j]
    pool[j] = pick
  }
  return pool.slice(0, count)
}

/** Five random cards the next unopened pack will deal. */
export function nextPackCards(): TillGiftCard[] {
  return dealFrom(candidates())
}

/** What the Pack Shop counter shows: the pack, the pool and what is waiting. */
export function status(): TillGiftStatus {
  const list = candidates()
  const opened = openedCardCount()
  return {
    packName: TILL_PACK_NAME,
    packSize: TILL_PACK_CARDS,
    poolSize: list.length,
    openedCards: opened,
    packsGranted: packsGrantedCount(),
    unopenedPacks: unopenedPackCount(),
    nextCards: dealFrom(list),
    lastPull: lastClaim(),
    perPurchase: TILL_GIFT_PER_PURCHASE,
  }
}

/**
 * Hand the till packs for one Pack Shop purchase. Call inside the purchase
 * transaction: one sealed Promos Pack for every 10 products bought at once (9
 * gives none, 20 gives two), and the stock and grant row land with the sale.
 */
export function claimForPurchase(qty: number, productId?: string): TillPackGrant {
  const count = Math.floor(qty / TILL_GIFT_PER_PURCHASE)
  if (count <= 0 || candidates().length === 0) return { name: TILL_PACK_NAME, count: 0, cards: TILL_PACK_CARDS }
  if (!ensurePackArtifacts()) return { name: TILL_PACK_NAME, count: 0, cards: TILL_PACK_CARDS }
  const now = nowIso()
  db.prepare(
    `INSERT INTO sealed_inventory (product_id, quantity, cost, condition, acquired_at)
     VALUES (?, ?, 0, 'fresh', ?)`,
  ).run(TILL_PACK_PRODUCT, count, now)
  db.prepare(
    `INSERT INTO till_gift_packs (product_id, qty, granted_at, source_product_id, source_qty)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(TILL_PACK_PRODUCT, count, now, productId ?? null, qty)
  logActivity('event', `Pack Shop till gift: ${count}× ${TILL_PACK_NAME} added to sealed stock`, 0)
  return { name: TILL_PACK_NAME, count, cards: TILL_PACK_CARDS }
}

/** Bank the cards dealt by one opened custom pack into the claim ledger. */
export function recordOpenedPack(cards: TillGiftCard[]): void {
  if (cards.length === 0) return
  const dayKey = gameDayKey()
  const claimedAt = nowIso()
  const ins = db.prepare(
    `INSERT INTO till_gift_claims (day_key, card_id, route, place, source, claimed_at, product_id, qty)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
  )
  for (const c of cards) {
    ins.run(dayKey, c.cardId, c.route, c.place, c.source, claimedAt, TILL_PACK_PRODUCT)
  }
}
