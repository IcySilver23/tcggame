// Phase 3.7 check — the Pack Shop till gift hands one recorded
// gift-with-purchase card for every 10 products bought at once, from a pool
// that no stocked product already gives.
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

  sealed.ensureFullCatalog()
  localcatalog.applyReleaseLines()
  promoSeed.applyPromoCards()
  localcatalog.backfillSetRegions()
  gmpacks.ensureMiniPacks()
  db.prepare('DELETE FROM card_acquisition').run()
  acq.seedAcquisitions()
  pp.syncPromoProducts()

  console.log('\n1. the old one-per-day table migrates to the multi-gift shape')
  const tillgift = await import('../server/services/tillgift')
  const packs = await import('../server/services/packs')
  const cols = db.prepare('PRAGMA table_info(till_gift_claims)').all() as { name: string }[]
  check(cols.some((c) => c.name === 'id'), 'the table gains an id column')
  check((db.prepare('SELECT COUNT(*) AS n FROM till_gift_claims').get() as { n: number }).n === 1, 'the old claim row survives migration')
  db.prepare('DELETE FROM till_gift_claims').run()

  console.log('\n2. the till gift pool is recorded, plain, sourced and not given by a stocked product')
  const list = tillgift.candidates()
  const given = tillgift.stockedProductCardIds()
  const eventIds = new Set<string>()
  for (const kind of ['league', 'store-event', 'movie', 'magazine', 'tournament', 'prerelease'] as const) {
    for (const c of pe.candidates(kind)) eventIds.add(c.cardId)
  }
  const unreachable = list.filter((c) => !eventIds.has(c.cardId))
  check(list.length === 112, `pool has 112 cards (got ${list.length})`)
  check(unreachable.length === 109, `109 previously unreachable gift-with-purchase cards are in the pool (got ${unreachable.length})`)
  check(list.length - unreachable.length === 3, 'the other 3 are also League Night candidates')
  check(list.every((c) => c.route === 'gift-with-purchase' && c.routeLabel === 'Gift with purchase'), 'every candidate is on the gift-with-purchase route')
  check(list.every((c) => !given.has(c.cardId)), 'no candidate is given by a stocked product')
  check(list.every((c) => !/^mcd2[1-4]-/.test(c.cardId)), 'no 2021–2024 McDonald\'s pack card is in the pool')
  check(given.has('mcd21-1') && given.has('swshp-SWSH039'), 'stocked-product set includes McDonald\'s 2021 and General Mills Pikachu')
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

  console.log('\n3. the counter shows the next gift, its promotion and source')
  const before = tillgift.status()
  check(before.claimedCount === 0, 'no gifts claimed yet')
  check(before.perPurchase === 10, 'the counter says one gift per 10 products')
  check(before.poolSize === 112, 'status reports the pool size')
  check(before.next?.cardId === list[0].cardId, 'the next gift is the first card in the pool')
  check(Boolean(before.next?.place && before.next?.source), 'the next gift carries its recorded promotion and source')
  check(before.lastClaim === null, 'there is no last claim yet')

  console.log('\n4. one gift for every 10 products bought at once')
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

  const r9 = packs.buySealed(product.id, 9)
  check(r9.tillGifts.length === 0, '9 products at once gives no till gift')
  check(claimCount() === 0, 'no claim row is stored for 9 products')

  const first = list[0]
  const firstBefore = countCard(first.cardId)
  const r10 = packs.buySealed(product.id, 10)
  check(r10.tillGifts.length === 1, '10 products at once gives one till gift')
  check(r10.tillGifts[0]?.cardId === first.cardId, 'the gift is the next card in the pool')
  check(r10.tillGifts[0]?.route === 'gift-with-purchase' && Boolean(r10.tillGifts[0]?.place && r10.tillGifts[0]?.source), 'the gift keeps its route, promotion and source')
  check(countCard(first.cardId) === firstBefore + 1, 'the gift card lands in the binder')
  const inv = db
    .prepare("SELECT acquired_via, acquired_ref, status, condition, variant FROM inventory WHERE card_id = ? AND acquired_via = 'till-gift' ORDER BY id DESC LIMIT 1")
    .get(first.cardId) as { acquired_via: string; acquired_ref: string; status: string; condition: string; variant: string } | undefined
  check(inv?.acquired_ref === r10.tillGifts[0]?.dayKey && inv?.status === 'collection' && inv?.condition === 'NM' && inv?.variant === 'normal', 'the binder copy is marked with the day and the till-gift route')
  check(claimCount() === 1, 'one claim row is stored')
  const after10 = tillgift.status()
  check(after10.claimedCount === 1 && after10.lastClaim?.cardId === first.cardId, 'status records the last claim')
  check(after10.next?.cardId === list[1].cardId, 'the next gift advances to the next card')

  const second = list[1]
  const third = list[2]
  const secondBefore = countCard(second.cardId)
  const thirdBefore = countCard(third.cardId)
  const r20 = packs.buySealed(product.id, 20)
  check(r20.tillGifts.length === 2, '20 products at once gives two till gifts')
  check(r20.tillGifts[0]?.cardId === second.cardId && r20.tillGifts[1]?.cardId === third.cardId, 'the two gifts are the next two cards')
  check(new Set(r20.tillGifts.map((g) => g.cardId)).size === 2, 'the two gifts are different cards')
  check(countCard(second.cardId) === secondBefore + 1 && countCard(third.cardId) === thirdBefore + 1, 'both gift cards land in the binder')
  check(claimCount() === 3, 'three claim rows are stored')

  const fourth = list[3]
  const r10b = packs.buySealed(product.id, 10)
  check(r10b.tillGifts.length === 1 && r10b.tillGifts[0]?.cardId === fourth.cardId, 'another 10-product purchase the same day gives another gift')
  check(claimCount() === 4, 'the counter has no daily limit')
  const afterAll = tillgift.status()
  check(afterAll.claimedCount === 4 && afterAll.lastClaim?.cardId === fourth.cardId, 'status records the latest claim')
  check(afterAll.next?.cardId === list[4].cardId, 'the next gift moves on again')

  db.close()
  fs.rmSync(HOME, { recursive: true, force: true })
  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
