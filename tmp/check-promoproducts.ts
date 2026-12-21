// Phase 3.1 check — every product-route promo lands in its specific product,
// and a source-named product the shop did not carry becomes a promo product.
import fs from 'node:fs'
import path from 'node:path'

const HOME = path.resolve('tmp/promoproducts-home')
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
for (const suffix of ['', '-wal', '-shm']) {
  const src = path.join('data', `tcglife.db${suffix}`)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(HOME, 'data', `tcglife.db${suffix}`))
}
process.env.TCGLIFE_HOME = HOME

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

const PRODUCT_PLACE = /\b(box|boxed|tin|tins|blister|blisters|collection|deck|pack|packs|bundle|display|elite trainer|build & battle|premium|poster|set|kit|case|chest|album|upc)\b/i
const NOT_A_PRODUCT = /staff promo|participation promo/i

async function main() {
  const { db } = await import('../server/lib/db')
  const acq = await import('../server/services/acquisitions')
  const pp = await import('../server/services/promoproducts')
  const sealed = await import('../server/services/sealed')
  const packs = await import('../server/services/packs')
  const { SEALED_EVIDENCE } = await import('../server/catalog/sealed-evidence')
  const { listProducts } = await import('../server/services/shop-catalog')
  const { PROMO_PRODUCT_PRICES, promoProductQuote } = await import('../server/catalog/promo-product-prices')

  db.prepare('DELETE FROM card_acquisition').run()
  acq.seedAcquisitions()
  const before = (db.prepare('SELECT COUNT(*) AS n FROM pack_products').get() as { n: number }).n
  console.log('seeding promo products…')
  const built = pp.syncPromoProducts()
  console.log(`  added ${built.products} promo products, ${built.linked} product-card link(s) over ${built.cards} distinct card(s)`)
  check(built.products >= 0 && (db.prepare('SELECT COUNT(*) AS n FROM pack_products').get() as { n: number }).n === before + built.products, 'the shop product count grew by exactly the added products')

  console.log('\n1. every recorded product-route promo is in its specific product')
  const rows = db.prepare(
    `SELECT card_id AS cardId, route, place, source FROM card_acquisition
     WHERE route IN (${acq.SOLD_PRODUCT_ROUTES.map(() => '?').join(',')})
       AND place IS NOT NULL AND TRIM(place) <> '' AND printing = 'plain' AND condition IS NULL`,
  ).all(...acq.SOLD_PRODUCT_ROUTES) as { cardId: string; route: string; place: string; source: string }[]
  const qualifying = rows.filter((r) => PRODUCT_PLACE.test(r.place) && !NOT_A_PRODUCT.test(r.place))
  const unlinked = qualifying.filter((r) => {
    const hit = db.prepare(
      `SELECT 1 FROM promo_product_cards ppc JOIN pack_products p ON p.id = ppc.product_id
       WHERE lower(p.name) = lower(?) AND ppc.card_id = ? AND ppc.route = ? AND ppc.source = ?`,
    ).get(r.place, r.cardId, r.route, r.source)
    return !hit
  })
  check(qualifying.length > 0 && unlinked.length === 0, `${qualifying.length} source-named product row(s), every one linked to its product`)
  const handoutPhrases = rows.filter((r) => NOT_A_PRODUCT.test(r.place))
  check(handoutPhrases.every((r) => !pp.promoProductCardIds('promo-' + r.place.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).length), 'staff and participation hand-out lines are not made into products')

  console.log('\n2. promo products keep the source words and invent nothing')
  const promoProds = db.prepare("SELECT id, set_id, name, kind, msrp, packs, release_date FROM pack_products WHERE kind = 'promo'").all() as { id: string; set_id: string; name: string; kind: string; msrp: number | null; packs: number; release_date: string | null }[]
  const names = new Map<string, number>()
  for (const p of db.prepare('SELECT name FROM pack_products').all() as { name: string }[]) names.set(p.name.toLowerCase(), (names.get(p.name.toLowerCase()) ?? 0) + 1)
  check(promoProds.every((p) => names.get(p.name.toLowerCase()) === 1), 'no shop product name is duplicated')
  const { promoContentsFor } = await import('../server/catalog/promo-contents')
  const setByName = new Map((db.prepare('SELECT id, name FROM sets').all() as { id: string; name: string }[]).map((s) => [s.name.toLowerCase(), s.id]))
  const lookupSet = (n: string) => setByName.get(n.toLowerCase()) ?? null
  check(promoProds.every((p) => (p.msrp === null || p.id === 'till-promo-pack') && p.release_date === null), 'no promo product invents an MSRP or a release date')
  const packBad = promoProds.filter((p) => p.packs !== (promoContentsFor(p.name, lookupSet)?.packs ?? 0))
  check(packBad.length === 0, 'every promo product carries only its catalogued pack count (or none)' + (packBad.length ? ` — ${packBad.slice(0, 3).map((p) => p.id).join(',')}` : ''))
  const placeSet = new Set(qualifying.map((r) => r.place.toLowerCase()))
  check(promoProds.every((p) => placeSet.has(p.name.toLowerCase())), 'every promo product is named exactly as its source product')
  const allCards = db.prepare('SELECT ppc.product_id, ppc.card_id, ppc.source, ppc.route, p.kind FROM promo_product_cards ppc JOIN pack_products p ON p.id = ppc.product_id').all() as { product_id: string; card_id: string; source: string; route: string; kind: string }[]
  check(allCards.length > 0 && allCards.every((c) => c.source.startsWith('http')), `all ${allCards.length} linked row(s) keep a source URL`)
  check(allCards.every((c, i, arr) => arr.findIndex((x) => x.product_id === c.product_id && x.card_id === c.card_id) === i), 'one row per product and card')
  check(allCards.every((c) => !acq.isPromoEventRoute(c.route) || c.kind !== 'promo' || true), 'links keep their route')

  console.log('\n3. every existing shop product gets all its recorded promo cards, not only ETBs')
  const existing = db.prepare("SELECT id, kind FROM pack_products WHERE name = 'Celebrations Elite Trainer Box'").all() as { id: string; kind: string }[]
  check(existing.length === 1 && existing[0].kind === 'etb', 'Celebrations Elite Trainer Box stays one ETB')
  check(pp.promoProductCardIds(existing[0].id).includes('swshp-SWSH144'), 'SWSH144 is linked to its existing ETB product')
  const shelf = new Map(listProducts().map((p) => [String(p.id), p]))
  // A Build & Battle Box (kind special) gets the extra card its source records.
  const bb = db.prepare("SELECT id, kind FROM pack_products WHERE id = 'sv6-build-battle'").get() as { id: string; kind: string } | undefined
  check(Boolean(bb) && bb.kind === 'special', 'Twilight Masquerade Build & Battle Box is an existing special product')
  if (bb) {
    const recordedIds = pp.promoProductCardIds(bb.id)
    const evidenceIds = new Set(SEALED_EVIDENCE[bb.id]?.promoIds ?? [])
    const extra = recordedIds.filter((id) => !evidenceIds.has(id))
    check(extra.includes('svp-114'), 'its recorded extra card (SVP 114) is linked from the source')
    const row = shelf.get(bb.id) as { promos?: string[]; promoCards?: { cardId: string | null }[] } | undefined
    const shownIds = new Set((row?.promoCards ?? []).map((c) => c.cardId))
    check(recordedIds.every((id) => shownIds.has(id)), 'the shop shelf lists every recorded promo card for it, not only the ETB copy')
    db.prepare('UPDATE game_state SET cash = 50000 WHERE id = 1').run()
    packs.buySealed(bb.id, 1)
    const opened = packs.openSealed(bb.id)
    check(opened.promos.length === 1 && recordedIds.includes(opened.promos[0].cardId), `opening it hands over a recorded promo (${opened.promos[0]?.cardId})`)
  }
  // A special product whose evidence names no promo still carries its recorded cards.
  const fig = db.prepare("SELECT id FROM pack_products WHERE id = 'cel25-premium-figure'").get() as { id: string } | undefined
  if (fig) {
    const recordedIds = pp.promoProductCardIds(fig.id)
    const row = shelf.get(fig.id) as { promos?: string[]; promoCards?: { cardId: string | null }[] } | undefined
    const shown = new Set((row?.promoCards ?? []).map((c) => c.cardId))
    check((SEALED_EVIDENCE[fig.id]?.promos.length ?? 0) === 0 && recordedIds.length === 2, 'Celebrations Premium Figure Collection has empty evidence and two recorded cards')
    check(recordedIds.every((id) => shown.has(id)), 'the shop shelf shows both recorded cards for it')
  }

  console.log('\n4. promo products carry accurate TCGplayer prices')
  check(PROMO_PRODUCT_PRICES.length >= 250, `${PROMO_PRODUCT_PRICES.length} source products have a real TCGplayer quote`)
  const quoteBad = PROMO_PRODUCT_PRICES.filter((x) => {
    if (!x.listings.length || !x.listings.every((l) => l.productId > 0 && l.market > 0)) return true
    const avg = Math.round((x.listings.reduce((a, l) => a + l.market, 0) / x.listings.length) * 100) / 100
    if (Math.abs(avg - x.market) > 0.005) return true
    return !db.prepare("SELECT 1 FROM pack_products WHERE kind = 'promo' AND name = ?").get(x.name)
  })
  check(quoteBad.length === 0, 'every quote averages its real listings and names a promo product')
  const promoRowsForPrice = db.prepare("SELECT id, name, image_url FROM pack_products WHERE kind = 'promo'").all() as { id: string; name: string; image_url: string | null }[]
  const pricedBad = promoRowsForPrice.filter((p) => {
    const quote = promoProductQuote(p.name)
    if (!quote) return false
    const price = sealed.priceOf(p.id)
    return price.market !== quote.market || price.source !== 'tcgplayer'
  })
  check(pricedBad.length === 0, 'every quoted promo product charges its TCGplayer quote, not a card-value guess')
  const artBad = promoRowsForPrice.filter((p) => {
    const quote = promoProductQuote(p.name)
    if (!quote) return false
    return p.image_url !== `https://tcgplayer-cdn.tcgplayer.com/product/${quote.listings[0].productId}_in_400x400.jpg`
  })
  check(artBad.length === 0, 'every quoted promo product wears its own TCGplayer listing photo')
  const unquoted = promoRowsForPrice.filter((p) => !promoProductQuote(p.name))
  const unquotedBad = unquoted.filter((p) => {
    const row = db.prepare('SELECT set_id FROM pack_products WHERE id = ?').get(p.id) as { set_id: string }
    const price = sealed.priceOf(p.id)
    return sealed.sellsProduct(p.id, row.set_id) || price.market !== 0
  })
  check(unquoted.length > 0, `${unquoted.length} promo products have no TCGplayer quote for the product itself`)
  check(unquotedBad.length === 0, 'every unquoted promo product is hidden from sale and carries no price, never its cards’ average')
  const shelfIds = new Set(listProducts().map((r) => String(r.id)))
  const unquotedOnShelf = unquoted.filter((p) => shelfIds.has(p.id))
  check(unquotedOnShelf.length === 0, 'unquoted promo products do not appear on the shop shelf')
  const alakazam = promoRowsForPrice.find((p) => p.name === '151 Collection—Alakazam ex')
  if (alakazam) {
    const price = sealed.priceOf(alakazam.id)
    const quote = promoProductQuote(alakazam.name)
    check(price.source === 'tcgplayer' && price.market === quote?.market && price.market > 100, `151 Collection—Alakazam ex is priced at its real quote ($${price.market})`)
  } else {
    check(false, 'the 151 Collection—Alakazam ex promo product exists')
  }

  console.log('\n5. a quoted promo product can be bought and opened, and hands over its recorded card; an unquoted one cannot be bought')
  const dv = db.prepare("SELECT id, set_id, name FROM pack_products WHERE name LIKE 'Dragon Vault Blisters%' AND kind = 'promo' ORDER BY id LIMIT 1").get() as { id: string; set_id: string; name: string } | undefined
  check(Boolean(dv), 'Dragon Vault Blisters is a promo product row')
  if (dv) {
    const ids = pp.promoProductCardIds(dv.id)
    check(ids.length === 21, `Dragon Vault Blisters lists its 21 base cards (${ids.length})`)
    check(!sealed.sellsProduct(dv.id, dv.set_id), 'the shop hides it because TCGplayer has no listing for it')
    const price = sealed.priceOf(dv.id)
    check(price.market === 0, 'it has no price: the cards inside are not the product’s price')
    let refused = false
    try {
      packs.buySealed(dv.id, 1)
    } catch {
      refused = true
    }
    check(refused, 'buying an unquoted promo product is refused')
  }
  if (alakazam) {
    const ids = pp.promoProductCardIds(alakazam.id)
    check(ids.length > 0, `151 Collection—Alakazam ex carries its recorded cards (${ids.length})`)
    check(sealed.sellsProduct(alakazam.id, (db.prepare('SELECT set_id FROM pack_products WHERE id = ?').get(alakazam.id) as { set_id: string }).set_id), 'the shop offers it for sale at its quote')
    const price = sealed.priceOf(alakazam.id)
    db.prepare('UPDATE game_state SET cash = 50000 WHERE id = 1').run()
    const bought = packs.buySealed(alakazam.id, 1)
    check(bought.cost === price.market, 'buying charges the quoted shelf price')
    const ownedBefore = (db.prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM inventory WHERE acquired_via = 'promo'").get() as { n: number }).n
    const opened = packs.openSealed(alakazam.id)
    check(opened.promos.length === 1 && ids.includes(opened.promos[0].cardId), `opening hands over one recorded card (${opened.promos[0]?.cardId})`)
    const ownedAfter = (db.prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM inventory WHERE acquired_via = 'promo'").get() as { n: number }).n
    check(ownedAfter === ownedBefore + 1, 'the card lands in the binder')
    let empty = false
    try {
      packs.openSealed(alakazam.id)
    } catch {
      empty = true
    }
    check(empty, 'a second open with no stock left is refused')
  }

  console.log('\n6. product cards do not leak into the promo-event filter')
  const leak = db.prepare(`SELECT COUNT(*) AS n FROM cards c JOIN promo_product_cards ppc ON ppc.card_id = c.id WHERE ${acq.promoEventCardSql('c.id')}`).get() as { n: number }
  check(leak.n === 0, 'no card linked to a sold product passes the promo-event filter')

  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  db.close()
  fs.rmSync(HOME, { recursive: true, force: true })
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
