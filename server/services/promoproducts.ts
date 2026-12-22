// Promo cards put into the products that carried them (roadmap 2.0, phase 3.1).
//
// The acquisition table already records, card by card, which product handed a
// promo over (boxed-set, blister, etb, prerelease). This service turns those
// sourced rows into shop products:
//
//   * a place that names an existing shop product adds its card to that product;
//   * a place that names a product the shop does not carry yet becomes a
//     "promo product" (kind 'promo') with the source's own name.
//
// A promo product holds no invented packs and no invented release date: its
// contents are exactly the cards the sources place in it, and its shelf price
// is the average TCGplayer market value of those cards (one of them is handed
// over, which is how the sources list tins and blisters). Rows with a non-plain
// printing or a condition are left out: the shop gives the plain card, and a
// named holographic version or a staff copy is not a different product.
// Hand-out phrases ("... Prerelease staff promo") are not products and are
// skipped. Nothing is guessed: every row keeps its route, place and source.
import { db } from '../lib/db'
import { promoProductQuote } from '../catalog/promo-product-prices'
import { promoContentsFor } from '../catalog/promo-contents'
import { preconProductFor } from '../catalog/precon-decks'
import { SOLD_PRODUCT_ROUTES } from './acquisitions'

const PRODUCT_PLACE = /\b(box|boxed|tin|tins|blister|blisters|collection|deck|pack|packs|bundle|display|elite trainer|build & battle|premium|poster|set|kit|case|chest|album|upc)\b/i
const NOT_A_PRODUCT = /staff promo|participation promo/i

export type PromoProductCard = {
  cardId: string
  name: string
  image: string | null
  printing: string
  route: string
  place: string | null
  source: string
}

type PromoRow = {
  cardId: string
  route: string
  place: string
  source: string
  printing: string
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'product'

db.exec(`
  CREATE TABLE IF NOT EXISTS promo_product_cards (
    product_id TEXT NOT NULL REFERENCES pack_products(id),
    card_id TEXT NOT NULL REFERENCES cards(id),
    printing TEXT NOT NULL DEFAULT 'plain',
    route TEXT NOT NULL,
    place TEXT,
    source TEXT NOT NULL,
    PRIMARY KEY (product_id, card_id)
  )
`)

export function isPromoProduct(productId: string): boolean {
  const row = db.prepare('SELECT kind FROM pack_products WHERE id = ?').get(productId) as { kind: string } | undefined
  return row?.kind === 'promo'
}

export function promoProductCardIds(productId: string): string[] {
  const rows = db
    .prepare('SELECT DISTINCT card_id FROM promo_product_cards WHERE product_id = ? ORDER BY card_id')
    .all(productId) as { card_id: string }[]
  return rows.map((r) => r.card_id)
}

export function promoProductRows(productId: string): PromoProductCard[] {
  return db
    .prepare(
      `SELECT ppc.card_id AS cardId, c.name AS name, c.image_small AS image, ppc.printing AS printing,
              ppc.route AS route, ppc.place AS place, ppc.source AS source
       FROM promo_product_cards ppc JOIN cards c ON c.id = ppc.card_id
       WHERE ppc.product_id = ?
       ORDER BY ppc.card_id`,
    )
    .all(productId) as PromoProductCard[]
}

/**
 * Turn the recorded product routes into shop products and their promo rows.
 * Idempotent: called once at boot after seedAcquisitions(). Existing promo
 * product rows are updated in place; their contents are rebuilt from the
 * acquisition table so a re-emitted source stays in sync.
 */
export function syncPromoProducts(): { products: number; cards: number; linked: number } {
  db.exec(`
    CREATE TABLE IF NOT EXISTS promo_product_cards (
      product_id TEXT NOT NULL REFERENCES pack_products(id),
      card_id TEXT NOT NULL REFERENCES cards(id),
      printing TEXT NOT NULL DEFAULT 'plain',
      route TEXT NOT NULL,
      place TEXT,
      source TEXT NOT NULL,
      PRIMARY KEY (product_id, card_id)
    )
  `)
  const rows = db
    .prepare(
      `SELECT card_id AS cardId, route, place, source, printing
       FROM card_acquisition
       WHERE route IN (${SOLD_PRODUCT_ROUTES.map(() => '?').join(',')})
         AND place IS NOT NULL AND TRIM(place) <> ''
         AND printing = 'plain' AND condition IS NULL`,
    )
    .all(...SOLD_PRODUCT_ROUTES) as PromoRow[]

  const byName = db.prepare('SELECT id, kind FROM pack_products WHERE lower(name) = lower(?) ORDER BY id LIMIT 1')
  const cardSet = db.prepare('SELECT set_id FROM cards WHERE id = ?')
  const setByName = db.prepare('SELECT id FROM sets WHERE lower(name) = lower(?) ORDER BY id LIMIT 1')
  const lookupSetId = (setName: string): string | null =>
    (setByName.get(setName.trim()) as { id: string } | undefined)?.id ?? null
  // A quoted promo product wears one of the real TCGplayer listing photos that
  // its quote was matched from. Unquoted rows are hidden from the shelf and
  // keep no photo; an existing photo is never overwritten by a later pass.
  const insertProduct = db.prepare(
    `INSERT INTO pack_products (id, set_id, name, kind, msrp, market_price, packs, cards_per_pack, release_date, description, image_url)
     VALUES (?, ?, ?, 'promo', NULL, NULL, ?, ?, NULL, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
       image_url = COALESCE(NULLIF(pack_products.image_url, ''), excluded.image_url)`,
  )
  // Existing promo rows pick up the curated contents on the next boot; linked
  // shop products of other kinds keep their own shelf facts untouched.
  const updatePromoProduct = db.prepare(
    `UPDATE pack_products SET name = ?, set_id = ?, packs = ?, cards_per_pack = ?, description = ?
     WHERE id = ? AND kind = 'promo'`,
  )

  // Group by place so one promo product is made per source product name.
  const groups = new Map<string, { route: string; rows: PromoRow[] }>()
  for (const r of rows) {
    const place = r.place.trim()
    if (!PRODUCT_PLACE.test(place) || NOT_A_PRODUCT.test(place)) continue
    const key = place.toLowerCase()
    const g = groups.get(key) ?? { route: r.route, rows: [] }
    g.rows.push({ ...r, place })
    groups.set(key, g)
  }

  const usedIds = new Map<string, string>()
  db.prepare('DELETE FROM promo_product_cards').run()
  const insertCard = db.prepare(
    `INSERT OR IGNORE INTO promo_product_cards (product_id, card_id, printing, route, place, source)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  let products = 0
  let linked = 0

  const tx = db.transaction(() => {
    for (const [key, g] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const place = g.rows[0].place.trim()
      const existing = byName.get(place) as { id: string; kind: string } | undefined
      const firstCard = [...g.rows].sort((a, b) => a.cardId.localeCompare(b.cardId))[0]
      const promoSet = (cardSet.get(firstCard.cardId) as { set_id: string } | undefined)?.set_id
      const contents = promoContentsFor(place, lookupSetId)
      const packSet = contents.packSetId ?? promoSet
      if (!packSet) continue
      const description = preconProductFor(place)?.description ?? contents.description ?? (
        contents.packs > 0
          ? `Sealed product with ${contents.packs} booster pack${contents.packs === 1 ? '' : 's'} and the recorded promo cards. ${contents.promoPolicy === 'all' ? 'All recorded promos are handed over.' : contents.promoPolicy === 'draw' ? `${contents.drawPromos ?? 1} recorded promos are handed over at random per box.` : 'One of the recorded promos is handed over.'}`
          : `Promo product recorded from a source (${g.route}). It hands over one of the listed promo cards; no pack count or date is invented.`
      )
      let productId: string
      if (existing) {
        productId = existing.id
        linked++
        updatePromoProduct.run(place, packSet, contents.packs, contents.cardsPerPack, description, productId)
      } else {
        let id = `promo-${slug(place)}`
        if (usedIds.has(id) && usedIds.get(id) !== key) id = `${id}-${Math.abs(place.length * 31 + place.charCodeAt(place.length - 1)) % 997}`
        usedIds.set(id, key)
        productId = id
        const listingId = promoProductQuote(place)?.listings[0]?.productId
        insertProduct.run(
          id,
          packSet,
          place,
          contents.packs,
          contents.cardsPerPack,
          description,
          listingId ? `https://tcgplayer-cdn.tcgplayer.com/product/${listingId}_in_400x400.jpg` : null,
        )
        products++
      }
      for (const r of g.rows) {
        insertCard.run(productId, r.cardId, r.printing, r.route, r.place, r.source)
        linked++
      }
    }
  })
  tx()
  return { products, cards: new Set([...groups.values()].flatMap((g) => g.rows.map((r) => r.cardId))).size, linked }
}
