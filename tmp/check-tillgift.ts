// Phase 3.7 check — the Pack Shop till gift hands one recorded
// gift-with-purchase card per game day, from a pool that no stocked product
// already gives.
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
  const clock = await import('../server/lib/clock')
  const { gameDayMs } = await import('../server/lib/gameday')
  const localcatalog = await import('../server/services/localcatalog')
  const promoSeed = await import('../server/catalog/promo-cards')
  const acq = await import('../server/services/acquisitions')
  const pp = await import('../server/services/promoproducts')
  const sealed = await import('../server/services/sealed')
  const gmpacks = await import('../server/services/gmpacks')
  const pe = await import('../server/services/promoevents')
  const dailydeals = await import('../server/services/dailydeals')
  const packs = await import('../server/services/packs')
  const tillgift = await import('../server/services/tillgift')

  sealed.ensureFullCatalog()
  localcatalog.applyReleaseLines()
  promoSeed.applyPromoCards()
  localcatalog.backfillSetRegions()
  gmpacks.ensureMiniPacks()
  db.prepare('DELETE FROM card_acquisition').run()
  acq.seedAcquisitions()
  pp.syncPromoProducts()
  clock.installClock()

  console.log('\n1. the till gift pool is recorded, plain, sourced and not given by a stocked product')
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
  const dayKey = '2026-12-17-00'
  check(tillgift.tillGiftForDay(dayKey)?.cardId === tillgift.tillGiftForDay(dayKey)?.cardId, 'the daily pick is deterministic')

  console.log('\n2. the counter shows today\'s card, promotion and source')
  const before = tillgift.status()
  check(before.claimed === false, 'today starts unclaimed')
  check(before.poolSize === 112, 'status reports the pool size')
  check(before.today?.cardId === tillgift.tillGiftForDay(before.dayKey)?.cardId, 'status names today\'s card')
  check(Boolean(before.today?.place && before.today?.source), 'today\'s card carries its recorded promotion and source')
  check(Number.isFinite(Date.parse(before.endsAt)), 'status carries the game-day end')

  console.log('\n3. a Pack Shop purchase hands one gift, once per game day')
  db.prepare('UPDATE game_state SET cash = 100000 WHERE id = 1').run()
  const products = db.prepare("SELECT id, set_id, name FROM pack_products WHERE kind = 'booster'").all() as { id: string; set_id: string; name: string }[]
  const product = products.find((p) => sealed.sellsProduct(p.id, p.set_id) && sealed.priceOf(p.id).market > 0 && !dailydeals.dealForToday(p.id))
  check(Boolean(product), 'found a sold booster with a price and no daily deal')
  if (!product) throw new Error('No test product')
  const countCard = (id: string) =>
    (db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM inventory WHERE card_id = ?').get(id) as { n: number }).n
  const claimCount = () => (db.prepare('SELECT COUNT(*) AS n FROM till_gift_claims').get() as { n: number }).n
  const firstCard = before.today!.cardId
  const firstBefore = countCard(firstCard)
  const r1 = packs.buySealed(product.id, 1)
  check(Boolean(r1.tillGift), 'the first purchase of the game day hands a till gift')
  check(r1.tillGift?.cardId === firstCard, 'the gift is today\'s card')
  check(r1.tillGift?.route === 'gift-with-purchase' && Boolean(r1.tillGift?.place && r1.tillGift?.source), 'the gift keeps its route, promotion and source')
  check(countCard(firstCard) === firstBefore + 1, 'the gift card lands in the binder')
  const inv = db
    .prepare("SELECT acquired_via, acquired_ref, status, condition, variant FROM inventory WHERE card_id = ? AND acquired_via = 'till-gift' ORDER BY id DESC LIMIT 1")
    .get(firstCard) as { acquired_via: string; acquired_ref: string; status: string; condition: string; variant: string } | undefined
  check(inv?.acquired_ref === before.dayKey && inv?.status === 'collection' && inv?.condition === 'NM' && inv?.variant === 'normal', 'the binder copy is marked with the day and the till-gift route')
  const after = tillgift.status()
  check(after.claimed === true && after.claim?.cardId === firstCard, 'the counter now says claimed today')
  check(claimCount() === 1, 'one claim row is stored')

  const r2 = packs.buySealed(product.id, 1)
  check(r2.tillGift === null, 'a second purchase on the same game day gets no second gift')
  check(countCard(firstCard) === firstBefore + 1 && claimCount() === 1, 'the second purchase adds no gift card and no claim')

  console.log('\n4. the counter resets on the next game day')
  clock.advanceClock(gameDayMs())
  const next = tillgift.status()
  check(next.dayKey !== before.dayKey, 'the game-day key moved')
  check(next.claimed === false, 'the next game day starts unclaimed')
  const nextCard = next.today!.cardId
  const nextBefore = countCard(nextCard)
  const r3 = packs.buySealed(product.id, 1)
  check(r3.tillGift?.cardId === nextCard, 'the next game day hands its own card')
  check(countCard(nextCard) === nextBefore + 1 && claimCount() === 2, 'the next gift lands in the binder and stores a second claim')

  db.close()
  fs.rmSync(HOME, { recursive: true, force: true })
  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
