// Phase 3.7 check — every 10 products bought at once hands over one sealed
// Promos Pack, a custom five-card pack dealt from the Promos setlist's
// gift-with-purchase pool with no exclusive event or product promos.
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'

const HOME = path.resolve('tmp/tillgift-home')
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
copySave('data/tcglife.db', path.join(HOME, 'data/tcglife.db'))
process.env.TCGLIFE_HOME = HOME

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

async function main() {
  const { db } = await import('../server/lib/db')

  // Build the old one-per-day table before any service imports tillgift, so
  // the migration path is what this check actually exercises.
  db.exec('DROP TABLE IF EXISTS till_gift_claims')
  db.exec(`
    CREATE TABLE till_gift_claims (
      day_key TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      route TEXT NOT NULL,
      place TEXT,
      source TEXT NOT NULL,
      claimed_at TEXT NOT NULL
    )
  `)
  db.prepare(
    `INSERT INTO till_gift_claims (day_key, card_id, route, place, source, claimed_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('2026-12-16-00', 'mcd11-1', 'gift-with-purchase', 'old place', 'https://example.test/old', '2026-12-16T00:00:00.000Z')

  const localcatalog = await import('../server/services/localcatalog')
  const promoSeed = await import('../server/catalog/promo-cards')
  const acq = await import('../server/services/acquisitions')
  const pp = await import('../server/services/promoproducts')
  const sealed = await import('../server/services/sealed')
  const gmpacks = await import('../server/services/gmpacks')
  const pe = await import('../server/services/promoevents')
  const dailydeals = await import('../server/services/dailydeals')
  const { PROMO_SET_IDS, PROMO_SETLIST_ID } = await import('../server/catalog/promo-sets')

  sealed.ensureFullCatalog()
  localcatalog.applyReleaseLines()
  promoSeed.applyPromoCards()
  localcatalog.backfillSetRegions()
  gmpacks.ensureMiniPacks()
  db.prepare('DELETE FROM card_acquisition').run()
  acq.seedAcquisitions()
  pp.syncPromoProducts()

  console.log('\n1. the old one-per-day table migrates to the claim ledger')
  const tillgift = await import('../server/services/tillgift')
  const packs = await import('../server/services/packs')
  const cols = db.prepare('PRAGMA table_info(till_gift_claims)').all() as { name: string }[]
  check(cols.some((c) => c.name === 'id'), 'the table gains an id column')
  check((db.prepare('SELECT COUNT(*) AS n FROM till_gift_claims').get() as { n: number }).n === 1, 'the old claim row survives migration')
  db.prepare('DELETE FROM till_gift_claims').run()

  console.log('\n2. the Promos setlist and custom pack exist')
  check(!db.prepare('SELECT 1 FROM sets WHERE id = ?').get(PROMO_SETLIST_ID), 'the Promos setlist is virtual and adds no real set row')
  const packRow = db.prepare('SELECT id, set_id, kind, cards_per_pack FROM pack_products WHERE id = ?').get(tillgift.TILL_PACK_PRODUCT) as
    | { id: string; set_id: string; kind: string; cards_per_pack: number }
    | undefined
  check(Boolean(packRow) && packRow?.kind === 'promo', 'the custom pack is a hidden promo product')
  check(packRow?.cards_per_pack === tillgift.TILL_PACK_CARDS, 'the custom pack holds the declared card count')
  check(tillgift.TILL_PACK_CARDS === 5, 'one custom till pack deals 5 cards')
  check(!sealed.sellsProduct(tillgift.TILL_PACK_PRODUCT, packRow?.set_id ?? ''), 'the custom pack is not sold on the shelf')

  console.log('\n3. the till pack pool is recorded, plain, sourced and not given by a stocked product')
  const list = tillgift.candidates()
  const given = tillgift.stockedProductCardIds()
  const eventIds = new Set<string>()
  for (const kind of ['league', 'store-event', 'movie', 'magazine', 'tournament', 'prerelease'] as const) {
    for (const c of pe.candidates(kind)) eventIds.add(c.cardId)
  }
  const unreachable = list.filter((c) => !eventIds.has(c.cardId))
  check(list.length === 182, `pool has 182 cards (got ${list.length})`)
  check(unreachable.length === 179, `179 previously unreachable gift-with-purchase cards are in the pool (got ${unreachable.length})`)
  check(list.length - unreachable.length === 3, 'the other 3 are also League Night candidates')
  check(new Set(PROMO_SET_IDS).size >= 35, 'the Promos setlist names every promo-only set')
  const setOf = db.prepare('SELECT set_id FROM cards WHERE id = ?')
  check(list.every((c) => (PROMO_SET_IDS as readonly string[]).includes((setOf.get(c.cardId) as { set_id: string }).set_id)), 'every candidate belongs to the Promos setlist')
  check(list.every((c) => c.route === 'gift-with-purchase' && c.routeLabel === 'Gift with purchase'), 'every candidate is on the gift-with-purchase route')
  check(list.every((c) => !given.has(c.cardId)), 'no candidate is given by a stocked product')
  const mcd2021to2024 = list.filter((c) => /^mcd2[1-4]-/.test(c.cardId))
  check(mcd2021to2024.length === 70, `all 70 2021–2024 McDonald\'s cards are in the pool (got ${mcd2021to2024.length})`)
  check(!given.has('mcd21-1') && given.has('swshp-SWSH039'), 'stocked-product set leaves out McDonald\'s 2021 and includes General Mills Pikachu')
  check(list.some((c) => c.cardId.startsWith('mcd11-')) && list.some((c) => c.cardId.startsWith('mcd19-')), 'old McDonald\'s collections are in the pool')
  check(list.some((c) => /Natural History Museum/.test(c.place ?? '')), 'the Natural History Museum gift is in the pool')
  check(list.some((c) => /Bidoof Day/.test(c.place ?? '')), 'the Bidoof Day gift is in the pool')
  check(list.some((c) => /I Choose You/.test(c.place ?? '')), 'the I Choose You! gifts are in the pool')
  const badRows = list.filter((c) => {
    const row = db
      .prepare(
        `SELECT 1 FROM card_acquisition
         WHERE card_id = ? AND route = 'gift-with-purchase' AND printing = 'plain'
           AND condition IS NULL AND TRIM(source) <> '' AND place IS NOT NULL AND TRIM(place) <> ''
           AND place = ? AND source = ?`,
      )
      .get(c.cardId, c.place, c.source)
    const noSold = db.prepare(`SELECT 1 FROM cards c WHERE c.id = ? AND ${acq.promoEventCardSql('c.id')}`).get(c.cardId)
    return !row || !noSold || !/^https?:\/\//.test(c.source) || !c.place || !c.place.trim()
  })
  check(badRows.length === 0, 'every candidate quotes a plain, unconditional, sourced row with no sold-product route')
  const firstEvent = pe.candidates('league')[0]?.cardId
  check(Boolean(firstEvent) && !list.some((c) => c.cardId === firstEvent), 'an event-only league promo is not in the till pack pool')

  console.log('\n4. the counter shows the pack and the next cards')
  const before = tillgift.status()
  check(before.packName === tillgift.TILL_PACK_NAME && before.packSize === 5, 'status names the Promos Pack and its size')
  check(before.openedCards === 0, 'no cards opened yet')
  check(before.packsGranted === 0 && before.unopenedPacks === 0, 'no packs granted or waiting yet')
  check(before.perPurchase === 10, 'the counter says one pack per 10 products')
  check(before.poolSize === 182, 'status reports the pool size')
  const poolIds = new Set(list.map((c) => c.cardId))
  check(before.nextCards.length === 5 && new Set(before.nextCards.map((c) => c.cardId)).size === 5, 'the counter shows five different random cards')
  check(before.nextCards.every((c) => poolIds.has(c.cardId)), 'the next pack cards all come from the Promos pool')
  check(before.nextCards.every((c) => Boolean(c.place && c.source)), 'the next pack cards carry their recorded promotion and source')
  const sampleIds = new Set<string>()
  for (let i = 0; i < 20; i++) sampleIds.add(tillgift.nextPackCards().map((c) => c.cardId).join(','))
  check(sampleIds.size > 1, 'each draw picks a fresh random five-card sample')
  check(before.lastPull === null, 'there is no last pull yet')

  console.log('\n5. one pack for every 10 products bought at once')
  db.prepare('UPDATE game_state SET cash = 100000 WHERE id = 1').run()
  const products = db.prepare("SELECT id, set_id, name FROM pack_products WHERE kind = 'booster'").all() as { id: string; set_id: string; name: string }[]
  const product = products
    .filter((p) => sealed.sellsProduct(p.id, p.set_id) && sealed.priceOf(p.id).market > 0 && !dailydeals.dealForToday(p.id))
    .sort((a, b) => sealed.priceOf(a.id).market - sealed.priceOf(b.id).market)[0]
  check(Boolean(product), 'found a sold booster with a price and no daily deal')
  if (!product) throw new Error('No test product')
  const countCard = (id: string) =>
    (db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM inventory WHERE card_id = ?').get(id) as { n: number }).n
  const claimCount = () => (db.prepare('SELECT COUNT(*) AS n FROM till_gift_claims').get() as { n: number }).n
  const packStock = () => (db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = ?').get(tillgift.TILL_PACK_PRODUCT) as { n: number }).n

  const r9 = packs.buySealed(product.id, 9)
  check(r9.tillPacks.count === 0, '9 products at once gives no till pack')
  check(packStock() === 0 && claimCount() === 0, 'no pack stock and no claim row for 9 products')

  const r10 = packs.buySealed(product.id, 10)
  check(r10.tillPacks.count === 1 && r10.tillPacks.name === tillgift.TILL_PACK_NAME && r10.tillPacks.cards === 5, '10 products at once gives one Promos Pack')
  check(packStock() === 1, 'one sealed Promos Pack lands in sealed stock')
  const after10 = tillgift.status()
  check(after10.packsGranted === 1 && after10.unopenedPacks === 1 && after10.openedCards === 0, 'status shows one granted and one unopened pack')
  check(claimCount() === 0, 'no card is claimed until the pack is opened')

  const firstOpen = packs.beginBox(tillgift.TILL_PACK_PRODUCT)
  check(firstOpen.cards.length === 5, 'opening the pack deals 5 cards')
  check(firstOpen.cards.every((c) => poolIds.has(c.cardId)), 'every dealt card comes from the Promos pool')
  check(new Set(firstOpen.cards.map((c) => c.cardId)).size === 5, 'the pack deals five different cards')
  check(firstOpen.cards.every((c) => c.setName === 'Promos'), 'the pack ceremony names the Promos setlist')
  check(firstOpen.cards.every((c) => countCard(c.cardId) >= 1), 'all five cards land in the binder')
  const pulls = db
    .prepare('SELECT card_id, pack_product_id, owner FROM pull_history WHERE session_id = ? ORDER BY id')
    .all(firstOpen.sessionId) as { card_id: string; pack_product_id: string; owner: string }[]
  check(
    pulls.length === 5 && pulls.every((p, i) => p.card_id === firstOpen.cards[i].cardId && p.pack_product_id === tillgift.TILL_PACK_PRODUCT && p.owner === 'player'),
    'the pack writes its five pulls to pull history',
  )
  const inv = db
    .prepare("SELECT acquired_via, acquired_ref, status, condition, variant FROM inventory WHERE card_id = ? AND acquired_via = 'till-gift' ORDER BY id DESC LIMIT 1")
    .get(firstOpen.cards[0].cardId) as { acquired_via: string; acquired_ref: string; status: string; condition: string; variant: string } | undefined
  check(inv?.acquired_ref === 'till-pack' && inv?.status === 'collection' && inv?.condition === 'NM' && inv?.variant === 'normal', 'the binder copy is marked as a till pack pull')
  check(claimCount() === 5, 'five card rows are recorded in the claim ledger')
  const afterOpen = tillgift.status()
  check(afterOpen.openedCards === 5 && afterOpen.unopenedPacks === 0 && afterOpen.lastPull?.cardId === firstOpen.cards[4].cardId, 'status records the opened pack and last pull')
  check(afterOpen.nextCards.length === 5 && afterOpen.nextCards.every((c) => poolIds.has(c.cardId)), 'status offers another five cards from the pool')

  const r20 = packs.buySealed(product.id, 20)
  check(r20.tillPacks.count === 2, '20 products at once gives two Promos Packs')
  check(packStock() === 2, 'two sealed Promos Packs land in sealed stock')
  const two = packs.openSealedMany(tillgift.TILL_PACK_PRODUCT, 2)
  check(two.cards.length === 10 && two.perPack.length === 2, 'opening both packs deals 10 cards in two packs')
  check(two.perPack.every((p) => p.cards.length === 5 && new Set(p.cards.map((c) => c.cardId)).size === 5), 'each pack deals five different cards')
  check(two.cards.every((c) => poolIds.has(c.cardId)), 'the two packs deal only cards from the Promos pool')
  check(claimCount() === 15, 'the claim ledger has 15 card rows')
  check(
    (db.prepare('SELECT COUNT(*) AS n FROM pull_history WHERE pack_product_id = ?').get(tillgift.TILL_PACK_PRODUCT) as { n: number }).n === 15,
    'pull history records every card from both packs',
  )
  const afterTwo = tillgift.status()
  check(afterTwo.nextCards.length === 5 && afterTwo.nextCards.every((c) => poolIds.has(c.cardId)), 'status offers five cards from the pool after both packs')
  check(afterTwo.packsGranted === 3 && afterTwo.unopenedPacks === 0, 'status counts three packs granted and none left')

  const r10b = packs.buySealed(product.id, 10)
  check(r10b.tillPacks.count === 1, 'another 10-product purchase the same day gives another pack')
  check(packStock() === 1, 'the new pack is in sealed stock')
  const afterAll = tillgift.status()
  check(afterAll.packsGranted === 4 && afterAll.unopenedPacks === 1, 'the counter has no daily limit')

  db.close()
  fs.rmSync(HOME, { recursive: true, force: true })
  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
