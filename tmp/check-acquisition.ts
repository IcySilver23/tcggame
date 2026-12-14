// Phase 0.4 — card_acquisition. Proves the table lands on an older save, the
// seeds write only sourced rows, the reader returns them, and a write that cannot
// be trusted is refused rather than stored.
import fs from 'node:fs'
import path from 'node:path'

const HOME = path.resolve('tmp/acquisition-home')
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

async function main() {
  const { db } = await import('../server/lib/db')
  const acq = await import('../server/services/acquisitions')
  const { SEQUIN_PRINTINGS } = await import('../src/foil/printing-db')
  const { ETB_PROMO_IDS } = await import('../server/catalog/sealed-evidence')
  const { SP_DISTRIBUTIONS } = await import('../server/catalog/sp-distributions')
  const { MCD_DISTRIBUTIONS } = await import('../server/catalog/mcd-distributions')
  const { BWP_DISTRIBUTIONS } = await import('../server/catalog/bwp-distributions')
  const { SWSHP_DISTRIBUTIONS } = await import('../server/catalog/swshp-distributions')

  // What the seeds should produce, derived from the sources rather than restated:
  // every ETB promo sealed-evidence names whose card this catalogue holds, plus
  // every Sequin printing whose card it holds.
  const cardExists = (id: string) => Boolean(db.prepare('SELECT 1 FROM cards WHERE id = ?').get(id))
  const etbExpected = Object.entries(ETB_PROMO_IDS).flatMap(([, ids]) => ids.filter(cardExists))
  const sequinExpected = SEQUIN_PRINTINGS.map((p) => p.cardId).filter(cardExists)
  // The S-P programme is one row per (card, promotion), which is the grain the table's
  // unique index enforces; a card the list puts in two promotions gets two rows.
  const spExpected = SP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const spRows = new Set(spExpected.map((d) => `${d.cardId}|${d.route}|${d.promotion}`)).size
  // The McDonald's Collections are one row per card, all of them through a Happy Meal.
  const mcdExpected = MCD_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  // The BW programme is one row per (card, promotion), the grain the page prints.
  const bwpExpected = BWP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const bwpRows = new Set(bwpExpected.map((d) => `${d.cardId}|${d.route}|${d.promotion}|${d.condition ?? ''}`)).size
  // The Sword & Shield programme is one row per (card, promotion) as well: SWSH011 came
  // from a blister and a cereal mini pack, and each of those is its own row.
  const swshExpected = SWSHP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const swshRows = new Set(
    swshExpected.map((d) => `${d.cardId}|${d.route}|${d.promotion}|${d.condition ?? ''}`),
  ).size
  const expectedRows =
    etbExpected.length + sequinExpected.length + spRows + mcdExpected.length + bwpRows + swshRows

  console.log('\n1. the table exists on a save that predates it')
  const cols = (db.prepare('PRAGMA table_info(card_acquisition)').all() as { name: string }[]).map((c) => c.name)
  for (const c of ['card_id', 'printing', 'route', 'place', 'country', 'window_start', 'window_end', 'source']) {
    check(cols.includes(c), `column ${c}`)
  }
  // Simulate a save that predates phase 0.4: the real save may already carry the
  // seeds, because the running build booted and ran them.
  db.prepare('DELETE FROM card_acquisition').run()
  check((db.prepare('SELECT COUNT(*) n FROM card_acquisition').get() as { n: number }).n === 0, 'starts empty')

  console.log('\n2. the seeds write what the sources state')
  const first = acq.seedAcquisitions()
  const total = (db.prepare('SELECT COUNT(*) n FROM card_acquisition').get() as { n: number }).n
  const sequinHere = sequinExpected.length
  console.log(`     written=${first.written} alreadyThere=${first.alreadyThere}`)
  check(
    total === expectedRows,
    `${total} row(s) = ${etbExpected.length} ETB promos + ${sequinHere} cereal-box prints + ${spRows} S-P promotion rows + ${mcdExpected.length} McDonald's cards + ${bwpRows} BW promotion rows + ${swshRows} Sword & Shield promotion rows`,
  )
  check(
    (db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE source IS NULL OR TRIM(source) = ''`).get() as { n: number }).n === 0,
    'no row is without a source',
  )

  console.log('\n3. the two SVP promos say how a copy arrived')
  const thundurus = acq.acquisitionsFor('svp-209')
  const tornadus = acq.acquisitionsFor('svp-210')
  check(thundurus.length === 1 && tornadus.length === 1, 'one route each')
  check(thundurus[0]?.route === 'etb' && thundurus[0]?.place === 'Black Bolt Elite Trainer Box', `Thundurus: ${thundurus[0]?.route} / ${thundurus[0]?.place}`)
  check(tornadus[0]?.route === 'etb' && tornadus[0]?.place === 'White Flare Elite Trainer Box', `Tornadus: ${tornadus[0]?.route} / ${tornadus[0]?.place}`)
  check(thundurus[0]?.printing === 'plain', 'the plain printing, not the Pokémon Center stamped one')
  check(/bulbapedia/.test(thundurus[0]?.source ?? ''), 'the source is citable')
  check(acq.routeLabel(thundurus[0].route) === 'Elite Trainer Box', 'the label the card sheet shows')

  console.log('\n3b. every other box sealed-evidence names is described too')
  check(etbExpected.length === 19, `${etbExpected.length} ETB promos in the table`)
  check(acq.acquisitionsFor('svp-14')[0]?.place === 'Scarlet & Violet Elite Trainer Box', `SVP 014: ${acq.acquisitionsFor('svp-14')[0]?.place}`)
  check(acq.acquisitionsFor('svp-51')[0]?.place === '151 Elite Trainer Box', `SVP 051: ${acq.acquisitionsFor('svp-51')[0]?.place}`)
  check(
    (db.prepare(`SELECT COUNT(DISTINCT place) n FROM card_acquisition WHERE route = 'etb' AND card_id LIKE 'svp-%'`).get() as { n: number }).n === 16,
    'the SVP ETB rows name 16 distinct boxes',
  )
  check(
    (db.prepare(`SELECT COUNT(DISTINCT place) n FROM card_acquisition WHERE route = 'etb' AND card_id LIKE 'swshp-%'`).get() as { n: number }).n === 7,
    'and the Sword & Shield page names 7 more, its own ETBs',
  )

  console.log('\n4. a cereal-box print is a different route, not a booster')
  const sequin = acq.acquisitionsFor(SEQUIN_PRINTINGS[0].cardId)
  check(sequin.some((a) => a.route === 'gift-with-purchase'), `${SEQUIN_PRINTINGS[0].cardId}: gift-with-purchase`)
  check(sequin.every((a) => a.printing !== 'plain' || a.route !== 'gift-with-purchase'), 'sequin rows carry their printing')

  console.log('\n4b. a mainland promo says which promotion handed it out')
  const gym = acq.acquisitionsFor('spcn-001')
  check(gym.length === 1 && gym[0].route === 'league', `spcn-001: ${gym[0]?.route}`)
  check(gym[0]?.place === 'Pokémon TCG Gym Event Promo Pack Vol. 1', 'the place keeps Bulbapedia’s own sentence')
  check(gym[0]?.country === 'CN' && gym[0]?.windowStart === null, 'the programme’s country, and no window the list never states')
  const unite = acq.acquisitionsFor('spcn-218')
  check(unite[0]?.windowStart === '2024-11-16' && unite[0]?.windowEnd === '2024-12-15', 'a dated event reads back with its window')
  check(acq.routeLabel(gym[0].route) === 'League reward', 'the label the card sheet shows for an organised-play pack')
  // 028 was printed in a box and handed at a brand's store event, so it reads back twice,
  // with different routes: the box is a box, the pack was a store handout, and neither
  // claims a purchase.
  const vw = acq.acquisitionsFor('spcn-028')
  check(
    vw.some((a) => a.route === 'gift-box') && vw.some((a) => a.route === 'store-event'),
    `spcn-028: ${vw.map((a) => a.route).sort().join(' + ')}`,
  )
  check(vw.every((a) => a.route !== 'gift-with-purchase'), 'and neither route claims a purchase')
  check(acq.routeLabel('gift-box') === 'Gift box' && acq.routeLabel('store-event') === 'Store event', 'both new labels reach the card sheet')

  console.log('\n4c. an English promo line records where its cards came from')
  const mcd21 = acq.acquisitionsFor('mcd21-1')
  check(mcd21.length === 1 && mcd21[0].route === 'gift-with-purchase', `mcd21-1: ${mcd21[0]?.route}`)
  check(mcd21[0]?.windowStart === '2021-02-09' && mcd21[0]?.windowEnd === null, '2021: the stated start, and no end the page never states')
  const mcd11 = acq.acquisitionsFor('mcd11-1')
  check(mcd11.length === 1 && mcd11[0].windowStart === '2011-06-17' && mcd11[0].windowEnd === '2011-07-07', '2011: the whole window the page prints')
  check(/Happy Meal/.test(mcd11[0]?.place ?? ''), `the place says what the handout was: ${mcd11[0]?.place}`)
  check(/bulbapedia/.test(mcd11[0]?.source ?? ''), 'the source is the collection’s own page')
  check(mcdExpected.length === 136, `${mcdExpected.length} McDonald's cards carry a route`)
  check(new Set(mcdExpected.map((d) => d.cardId.split('-')[0])).size === 10, 'all ten English collections are covered')
  check(
    (db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE route = 'gift-with-purchase' AND card_id LIKE 'mcd%' AND source NOT LIKE '%bulbapedia%'`).get() as { n: number }).n === 0,
    "every McDonald's row cites a page",
  )

  console.log('\n4d. the BW promoters say what handed each card over')
  const dvd = acq.acquisitionsFor('bwp-BW101')
  check(dvd.length === 1 && dvd[0].route === 'movie', `BW101: ${dvd[0]?.route}`)
  check(dvd[0]?.place === 'Genesect and the Legend Awakened DVD release', 'the place keeps the page’s own words')
  const prerelease = acq.acquisitionsFor('bwp-BW40')
  check(prerelease.length === 2 && prerelease.every((a) => a.route === 'prerelease'), `BW40: ${prerelease.map((a) => a.route).join(' + ')}`)
  check(prerelease.some((a) => a.condition === 'staff print'), 'the staff copy is a different copy, not a different route')
  const battleRoad = acq.acquisitionsFor('bwp-BW29')
  check(battleRoad.length === 4 && battleRoad.every((a) => a.route === 'tournament'), `BW29: ${battleRoad.length} Battle Road placements`)
  check(acq.acquisitionsFor('bwp-BW28')[0]?.route === 'tournament', 'a World Championships promo is a tournament card')
  check(acq.acquisitionsFor('bwp-BW100').some((a) => a.route === 'league'), 'the League season promo is league play')
  check(acq.acquisitionsFor('bwp-BW06')[0]?.route === 'blister', 'a blister line is a blister')
  check(acq.acquisitionsFor('bwp-BW36')[0]?.route === 'boxed-set', 'a tin is a boxed set')
  check(acq.routeLabel('boxed-set') === 'Boxed set', 'the label the card sheet shows')
  check(acq.acquisitionsFor('bwp-BW77').length === 0 && acq.acquisitionsFor('bwp-BW78').length === 0, 'the two never-issued cards make no claim')
  check(bwpExpected.length === 126, `${bwpExpected.length} BW promotion rows`)
  check(new Set(bwpExpected.map((d) => d.cardId)).size === 99, '99 of the 101 BW cards carry one')

  console.log('\n4e. the Sword & Shield promoters say what handed each card over')
  const swsh001 = acq.acquisitionsFor('swshp-SWSH001')
  check(swsh001.length === 2 && swsh001.every((a) => a.route === 'boxed-set'), `SWSH001: ${swsh001.map((a) => a.place).join(' + ')}`)
  const swsh011 = acq.acquisitionsFor('swshp-SWSH011')
  check(
    swsh011.some((a) => a.route === 'blister') && swsh011.some((a) => a.route === 'gift-with-purchase'),
    `SWSH011: ${swsh011.map((a) => a.route).sort().join(' + ')}`,
  )
  const swsh066 = acq.acquisitionsFor('swshp-SWSH066')
  check(swsh066.length === 2 && swsh066.every((a) => a.route === 'prerelease'), `SWSH066: ${swsh066.map((a) => a.route).join(' + ')}`)
  check(swsh066.some((a) => a.condition === 'staff print'), 'the staff copy is a different copy, not a different route')
  const swsh122 = acq.acquisitionsFor('swshp-SWSH122')
  check(
    swsh122.some((a) => a.route === 'prerelease') && swsh122.some((a) => a.route === 'league'),
    `SWSH122: ${swsh122.map((a) => a.route).sort().join(' + ')}`,
  )
  check(acq.acquisitionsFor('swshp-SWSH087')[0]?.route === 'etb', 'an Elite Trainer Box is an ETB, not a plain box')
  check(
    acq.acquisitionsFor('swshp-SWSH193').some((a) => a.route === 'store-event'),
    'a Tutorial Deck handed out at stores and events is a store event',
  )
  check(acq.acquisitionsFor('swshp-SWSH296')[0]?.route === 'tournament', 'a World Championships promo is a tournament card')
  check(acq.acquisitionsFor('swshp-SWSH088').length === 0, 'a staff print the page marks Unreleased makes no claim')
  check(acq.acquisitionsFor('swshp-SWSH303').length === 0, 'an Illustration Contest card makes no claim either: the page names a contest, not a hand-out')
  check(swshExpected.length === 386, `${swshExpected.length} Sword & Shield promotion rows`)
  check(new Set(swshExpected.map((d) => d.cardId)).size === 289, '289 of the 304 Sword & Shield cards carry one')
  check(
    (db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE card_id LIKE 'swshp-%' AND source NOT LIKE '%bulbapedia%'`).get() as { n: number }).n === 0,
    'every Sword & Shield row cites the programme page',
  )

  console.log('\n5. running it again does no work')
  // The seed is memoised per process, so the second call answers without looking:
  // what matters is that it adds nothing.
  const second = acq.seedAcquisitions()
  check(second.written === 0, 'second seed writes nothing')
  check((db.prepare('SELECT COUNT(*) n FROM card_acquisition').get() as { n: number }).n === total, 'row count unchanged')

  console.log('\n6. a claim that cannot be trusted is refused')
  let threw = false
  try {
    acq.registerAcquisition({ cardId: 'svp-209', printing: 'plain', route: 'pulled-out-of-a-hat', place: null, country: null, windowStart: null, windowEnd: null, condition: null, source: 'someone said so' })
  } catch {
    threw = true
  }
  check(threw, 'an unknown route throws instead of inventing a route')
  check((db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE route = 'pulled-out-of-a-hat'`).get() as { n: number }).n === 0, 'nothing was written')

  threw = false
  try {
    acq.registerAcquisition({ cardId: 'svp-209', printing: 'plain', route: 'booster', place: null, country: null, windowStart: null, windowEnd: null, condition: null, source: '  ' })
  } catch {
    threw = true
  }
  check(threw, 'an unsourced row is refused')

  const ghost = acq.registerAcquisition({ cardId: 'not-a-real-card', printing: 'plain', route: 'booster', place: null, country: null, windowStart: null, windowEnd: null, condition: null, source: 'test' })
  check(ghost === false, 'a card that is not in the catalogue gets no row')
  check((db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE card_id = 'not-a-real-card'`).get() as { n: number }).n === 0, 'and nothing was written for it')

  console.log('\n7. a real route can still be added by a later phase')
  const added = acq.registerAcquisition({ cardId: 'svp-209', printing: 'stamped', route: 'store-stamp', place: 'Pokémon Center', country: 'US', windowStart: '2025-06-06', windowEnd: null, condition: null, source: 'https://bulbapedia.bulbagarden.net/wiki/Scarlet_%26_Violet_Black_Star_Promos' })
  check(added === true, 'store-stamped copy recorded alongside the plain one')
  const both = acq.acquisitionsFor('svp-209')
  check(both.length === 2, 'two routes now, the plain ETB row untouched')
  check(both.some((a) => a.printing === 'plain' && a.route === 'etb') && both.some((a) => a.printing === 'stamped' && a.route === 'store-stamp'), 'both readable')
  check(acq.registerAcquisition({ cardId: 'svp-209', printing: 'stamped', route: 'store-stamp', place: 'Pokémon Center', country: 'US', windowStart: '2025-06-06', windowEnd: null, condition: null, source: 'https://bulbapedia.bulbagarden.net/wiki/Scarlet_%26_Violet_Black_Star_Promos' }) === false, 'the same route twice is ignored')

  console.log('\n8. coverage is counted, not assumed')
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n
  const distinctCards = new Set([
    ...etbExpected,
    ...sequinExpected,
    ...spExpected.map((d) => d.cardId),
    ...mcdExpected.map((d) => d.cardId),
    ...bwpExpected.map((d) => d.cardId),
    ...swshExpected.map((d) => d.cardId),
  ]).size
  check(n('SELECT COUNT(*) n FROM card_acquisition') === total + 1, `${total + 1} row(s) after the later-phase route`)
  check(n('SELECT COUNT(DISTINCT card_id) n FROM card_acquisition') === distinctCards, `${distinctCards} distinct card(s), as counted from the sources`)
  check(distinctCards < n('SELECT COUNT(*) n FROM cards'), 'most cards still have no recorded route, which is the honest state')

  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  db.close()
  fs.rmSync(HOME, { recursive: true, force: true })
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
