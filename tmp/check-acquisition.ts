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
  const { MCD_DISTRIBUTIONS } = await import('../server/catalog/mcd-distributions')
  const { BWP_DISTRIBUTIONS } = await import('../server/catalog/bwp-distributions')
  const { SWSHP_DISTRIBUTIONS } = await import('../server/catalog/swshp-distributions')
  const { XYP_DISTRIBUTIONS } = await import('../server/catalog/xyp-distributions')
  const { SMP_DISTRIBUTIONS } = await import('../server/catalog/smp-distributions')
  const { SVP_DISTRIBUTIONS } = await import('../server/catalog/svp-distributions')
  const { BASEP_DISTRIBUTIONS } = await import('../server/catalog/basep-distributions')
  const { NP_DISTRIBUTIONS } = await import('../server/catalog/np-distributions')
  const { DPP_DISTRIBUTIONS } = await import('../server/catalog/dpp-distributions')
  const { HSP_DISTRIBUTIONS } = await import('../server/catalog/hsp-distributions')
  const { MEP_DISTRIBUTIONS } = await import('../server/catalog/mep-distributions')
  const { POP_DISTRIBUTIONS } = await import('../server/catalog/pop-distributions')
  const { DV1_DISTRIBUTIONS } = await import('../server/catalog/dv1-distributions')
  const { BUCKET_DISTRIBUTIONS } = await import('../server/catalog/bucket-distributions')
  const { ILLUSTRATION_CONTEST_DISTRIBUTIONS } = await import('../server/catalog/illustration-contest-distributions')
  const localcatalog = await import('../server/services/localcatalog')
  localcatalog.applyReleaseLines()

  // What the seeds should produce, derived from the sources rather than restated:
  // every ETB promo sealed-evidence names whose card this catalogue holds, plus
  // every Sequin printing whose card it holds.
  const cardExists = (id: string) => Boolean(db.prepare('SELECT 1 FROM cards WHERE id = ?').get(id))
  const etbExpected = Object.entries(ETB_PROMO_IDS).flatMap(([, ids]) => ids.filter(cardExists))
  const sequinExpected = SEQUIN_PRINTINGS.map((p) => p.cardId).filter(cardExists)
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
  // The XY and Sun & Moon programmes are one row per (card, promotion) too.
  const xypExpected = XYP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const xypRows = new Set(
    xypExpected.map((d) => `${d.cardId}|${d.route}|${d.promotion}|${d.condition ?? ''}`),
  ).size
  const smpExpected = SMP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const smpRows = new Set(
    smpExpected.map((d) => `${d.cardId}|${d.route}|${d.promotion}|${d.condition ?? ''}`),
  ).size
  // The five older English programmes, one row per (card, promotion) as well.
  const svpExpected = SVP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const svpRows = new Set(svpExpected.map((d) => `${d.cardId}|plain|${d.route}|${d.promotion}`)).size
  const basepExpected = BASEP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const npExpected = NP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const dppExpected = DPP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const hspExpected = HSP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const mepExpected = MEP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const popExpected = POP_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const dvExpected = DV1_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  const illustrationExpected = ILLUSTRATION_CONTEST_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  // The table's unique key is card, printing, route and place. One programme's page
  // and the ETB seed can name the same row (the SVP page lists the retail box the ETB
  // seed already claimed), so the expectation is a set of keys, not a sum of lists.
  const expectedKeys = new Set<string>()
  for (const [setId, ids] of Object.entries(ETB_PROMO_IDS)) {
    const set = db.prepare('SELECT name FROM sets WHERE id = ?').get(setId) as { name: string } | undefined
    if (!set) continue
    for (const cardId of ids.filter(cardExists)) expectedKeys.add(`${cardId}|plain|etb|${set.name} Elite Trainer Box`)
  }
  for (const p of SEQUIN_PRINTINGS) {
    if (cardExists(p.cardId)) expectedKeys.add(`${p.cardId}|sequin|gift-with-purchase|${p.product}`)
  }
  const oldProgrammes = [MCD_DISTRIBUTIONS, BWP_DISTRIBUTIONS, SWSHP_DISTRIBUTIONS, XYP_DISTRIBUTIONS, SMP_DISTRIBUTIONS, SVP_DISTRIBUTIONS, BASEP_DISTRIBUTIONS, NP_DISTRIBUTIONS, DPP_DISTRIBUTIONS, HSP_DISTRIBUTIONS, MEP_DISTRIBUTIONS]
  for (const rows of oldProgrammes) {
    for (const d of rows) {
      if (cardExists(d.cardId)) expectedKeys.add(`${d.cardId}|${(d as { printing?: string }).printing ?? 'plain'}|${d.route}|${d.promotion}`)
    }
  }
  const bucketExpected = BUCKET_DISTRIBUTIONS.filter((d) => cardExists(d.cardId))
  for (const d of bucketExpected) expectedKeys.add(`${d.cardId}|${d.printing}|${d.route}|${d.promotion}`)
  for (const d of illustrationExpected) expectedKeys.add(`${d.cardId}|plain|${d.route}|${d.promotion}`)
  // POP and Dragon Vault keep the printing in the key: a holo version is a separate row.
  for (const d of [...POP_DISTRIBUTIONS, ...DV1_DISTRIBUTIONS]) {
    if (cardExists(d.cardId)) expectedKeys.add(`${d.cardId}|${d.printing}|${d.route}|${d.promotion}`)
  }
  const expectedRows = expectedKeys.size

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
    `${total} row(s) from ${etbExpected.length} ETB promos + ${sequinHere} cereal-box prints + ${mcdExpected.length} McDonald's cards + ${bwpRows} BW + ${swshRows} Sword & Shield + ${xypRows} XY + ${smpRows} Sun & Moon + ${svpRows} Scarlet & Violet + ${basepExpected.length} Wizards + ${npExpected.length} Nintendo + ${dppExpected.length} DP + ${hspExpected.length} HGSS + ${mepExpected.length} MEP + ${popExpected.length} POP + ${dvExpected.length} Dragon Vault + ${illustrationExpected.length} Illustration Contest promotion rows, minus rows two sources share`,
  )
  check(
    (db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE source IS NULL OR TRIM(source) = ''`).get() as { n: number }).n === 0,
    'no row is without a source',
  )

  console.log('\n3. the two SVP promos say how a copy arrived')
  const thundurus = acq.acquisitionsFor('svp-209')
  const tornadus = acq.acquisitionsFor('svp-210')
  check(
    thundurus.length === 2 && tornadus.length === 2,
    'the retail box and the Pokémon Center box are two ETB routes each',
  )
  check(thundurus[0]?.route === 'etb' && thundurus[0]?.place === 'Black Bolt Elite Trainer Box', `Thundurus: ${thundurus[0]?.route} / ${thundurus[0]?.place}`)
  check(tornadus[0]?.route === 'etb' && tornadus[0]?.place === 'White Flare Elite Trainer Box', `Tornadus: ${tornadus[0]?.route} / ${tornadus[0]?.place}`)
  check(thundurus[0]?.printing === 'plain', 'the plain printing, not the Pokémon Center stamped one')
  check(/bulbapedia/.test(thundurus[0]?.source ?? ''), 'the source is citable')
  check(acq.routeLabel(thundurus[0].route) === 'Elite Trainer Box', 'the label the card sheet shows')

  console.log('\n3b. every other box sealed-evidence names is described too')
  check(etbExpected.length === 19, `${etbExpected.length} ETB promos in the table`)
  check(acq.acquisitionsFor('svp-14')[0]?.place === 'Scarlet & Violet Elite Trainer Box', `SVP 014: ${acq.acquisitionsFor('svp-14')[0]?.place}`)
  check(acq.acquisitionsFor('svp-51')[0]?.place === '151 Elite Trainer Box', `SVP 051: ${acq.acquisitionsFor('svp-51')[0]?.place}`)
  const svpEtbPlaces = new Set<string>()
  for (const [setId, ids] of Object.entries(ETB_PROMO_IDS)) {
    const set = db.prepare('SELECT name FROM sets WHERE id = ?').get(setId) as { name: string } | undefined
    if (!set) continue
    for (const cardId of ids) if (cardId.startsWith('svp-') && cardExists(cardId)) svpEtbPlaces.add(`${set.name} Elite Trainer Box`)
  }
  for (const d of SVP_DISTRIBUTIONS) if (cardExists(d.cardId) && d.route === 'etb') svpEtbPlaces.add(d.promotion)
  check(
    (db.prepare(`SELECT COUNT(DISTINCT place) n FROM card_acquisition WHERE route = 'etb' AND card_id LIKE 'svp-%'`).get() as { n: number }).n === svpEtbPlaces.size,
    `the SVP ETB rows name ${svpEtbPlaces.size} distinct boxes, from both the ETB table and the SVP page`,
  )
  check(
    (db.prepare(`SELECT COUNT(DISTINCT place) n FROM card_acquisition WHERE route = 'etb' AND card_id LIKE 'swshp-%'`).get() as { n: number }).n === 7,
    'and the Sword & Shield page names 7 more, its own ETBs',
  )

  console.log('\n4. a cereal-box print is a different route, not a booster')
  const sequin = acq.acquisitionsFor(SEQUIN_PRINTINGS[0].cardId)
  check(sequin.some((a) => a.route === 'gift-with-purchase'), `${SEQUIN_PRINTINGS[0].cardId}: gift-with-purchase`)
  check(
    sequin.some((a) => a.printing === 'sequin' && a.route === 'gift-with-purchase'),
    'the sequin copy carries its printing, beside any plain-print rows the set page adds',
  )

  console.log('\n4c. an English promo line records where its cards came from')
  const mcd21 = acq.acquisitionsFor('mcd21-1')
  check(mcd21.length === 1 && mcd21[0].route === 'gift-with-purchase', `mcd21-1: ${mcd21[0]?.route}`)
  check(mcd21[0]?.windowStart === '2021-02-09' && mcd21[0]?.windowEnd === null, '2021: the stated start, and no end the page never states')
  const mcd11 = acq.acquisitionsFor('mcd11-1')
  check(mcd11.length === 1 && mcd11[0].windowStart === '2011-06-17' && mcd11[0].windowEnd === '2011-07-07', '2011: the whole window the page prints')
  check(/Happy Meal/.test(mcd11[0]?.place ?? ''), `the place says what the handout was: ${mcd11[0]?.place}`)
  check(/bulbapedia/.test(mcd11[0]?.source ?? ''), 'the source is the collection’s own page')
  check(mcdExpected.length === 166, `${mcdExpected.length} McDonald's cards carry a route`)
  check(new Set(mcdExpected.map((d) => d.cardId.split('-')[0])).size === 12, 'all twelve English collections are covered')
  check(acq.acquisitionsFor('mcd23-1')[0]?.route === 'gift-with-purchase' && acq.acquisitionsFor('mcd24-15')[0]?.route === 'gift-with-purchase', 'the 2023 and 2024 collections are Happy Meal gifts with purchase')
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
  const contestSwsh303 = acq.acquisitionsFor('swshp-SWSH303')
  check(
    contestSwsh303.length === 1 &&
      contestSwsh303[0].route === 'gift-with-purchase' &&
      /Pokémon Center/.test(contestSwsh303[0].place ?? '') &&
      contestSwsh303[0].windowStart === '2022-12-19' &&
      contestSwsh303[0].windowEnd === '2023-09-30',
    'SWSH303 records the Pokémon Center purchase with a registration code',
  )
  check(
    ['swshp-SWSH304', 'swshp-SWSH305'].every(
      (id) => acq.acquisitionsFor(id).length === 1 && acq.acquisitionsFor(id)[0].route === 'gift-with-purchase',
    ) && acq.acquisitionsFor('swshp-SWSH304')[0].windowEnd === '2023-09-30',
    'SWSH304 and SWSH305 carry the same route and code expiry',
  )
  check(illustrationExpected.length === 12, `${illustrationExpected.length} Illustration Contest rows over 6 cards`)
  check(swshExpected.length === 389, `${swshExpected.length} Sword & Shield promotion rows`)
  check(new Set(swshExpected.map((d) => d.cardId)).size === 292, '292 of the 307 Sword & Shield cards carry one')
  check(acq.acquisitionsFor('swshp-SWSH299')[0]?.route === 'boxed-set' && acq.acquisitionsFor('swshp-SWSH300')[0]?.route === 'boxed-set', 'the Jirachi V Box and Crown Zenith collection promos are boxed sets')
  check(
    (db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE card_id LIKE 'swshp-%' AND source NOT LIKE '%bulbapedia%'`).get() as { n: number }).n === 0,
    'every Sword & Shield row cites the programme page',
  )
  check(acq.routeLabel('store-event') === 'Store event', 'the label the card sheet shows for a store handout')

  console.log('\n4f. the XY and Sun & Moon promoters say what handed each card over')
  const xy14 = acq.acquisitionsFor('xyp-XY14')
  check(
    xy14.some((a) => a.route === 'blister') && xy14.some((a) => a.route === 'boxed-set'),
    `XY14: ${xy14.map((a) => a.route).sort().join(' + ')}`,
  )
  check(acq.acquisitionsFor('xyp-XY148')[0]?.route === 'etb', 'Generations Elite Trainer Box is an ETB')
  check(acq.acquisitionsFor('xyp-XY202')[0]?.route === 'league', 'an XY League season promo is league play')
  check(acq.acquisitionsFor('xyp-XY27')[0]?.route === 'tournament', 'a World Championships promo is a tournament card')
  const xyPrerelease = acq.acquisitionsFor('xyp-XY13')
  check(
    xyPrerelease.length === 2 && xyPrerelease.every((a) => a.route === 'prerelease'),
    `XY13: ${xyPrerelease.map((a) => a.condition).join(' + ')}`,
  )
  check(xypExpected.length === 259, `${xypExpected.length} XY promotion rows over 216 cards`)
  check(new Set(xypExpected.map((d) => d.cardId)).size === 216, 'every English XY promo card carries a route')
  const sm04 = acq.acquisitionsFor('smp-SM04')
  check(
    sm04.filter((a) => a.route === 'store-event').length === 2 && sm04.some((a) => a.route === 'gift-with-purchase'),
    `SM04: ${sm04.map((a) => a.route).sort().join(' + ')}`,
  )
  check(acq.acquisitionsFor('smp-SM108')[0]?.route === 'movie', 'the I Choose You! theatrical promo is a movie card')
  check(
    acq.acquisitionsFor('smp-SM109')[0]?.route === 'gift-with-purchase',
    'the I Choose You! purchase campaign is a gift with purchase',
  )
  check(
    acq.acquisitionsFor('smp-SM86').some((a) => a.place === 'Build-A-Bear Workshop' && a.route === 'gift-with-purchase'),
    'the Build-A-Bear Workshop promo came with the plush',
  )
  check(acq.acquisitionsFor('smp-SM231')[0]?.route === 'tournament', 'the 2019 World Championships promo is a tournament card')
  check(smpExpected.length === 345, `${smpExpected.length} Sun & Moon promotion rows over 251 cards`)
  check(new Set(smpExpected.map((d) => d.cardId)).size === 251, 'every English Sun & Moon promo card carries a route')
  check(
    (db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE (card_id LIKE 'xyp-%' OR card_id LIKE 'smp-%') AND source NOT LIKE '%bulbapedia%'`).get() as { n: number }).n === 0,
    'every XY and Sun & Moon row cites the programme page',
  )

  console.log('\n4g. the older English promoters say what handed each card over')
  check(acq.acquisitionsFor('svp-85')[0]?.route === 'store-event', 'the Pokémon x Van Gogh collaboration is a store event')
  check(acq.acquisitionsFor('svp-101').some((a) => a.route === 'league'), 'a Play! Pokémon attendance reward is league play')
  check(
    acq.acquisitionsFor('svp-102').length === 0,
    'a Paradox Rift marketing kit names a kit sent to shops, so no route is claimed',
  )
  check(
    svpExpected.length === 293 && new Set(svpExpected.map((d) => d.cardId)).size === 221,
    '293 Scarlet & Violet rows over 221 of the 225 cards',
  )
  const contestSvp = ['svp-213', 'svp-214', 'svp-215'].map((id) => acq.acquisitionsFor(id))
  check(
    contestSvp.every(
      (rows) =>
        rows.length === 3 &&
        rows.filter((a) => a.route === 'gift-with-purchase').length === 2 &&
        rows.some((a) => a.route === 'league' && a.windowStart === '2025-02-27' && a.windowEnd === '2025-02-27'),
    ),
    'SVP 213-215 record the local retailer, Pokémon Center code and Pokémon Day League routes',
  )
  check(
    contestSvp.every((rows) => rows.some((a) => a.route === 'gift-with-purchase' && a.windowEnd === '2025-12-31')) &&
      contestSvp.every((rows) => rows.some((a) => a.route === 'gift-with-purchase' && a.windowEnd === null)),
    'the Pokémon Center window ends December 31, 2025 and the retailer window has no stated end',
  )
  check(acq.acquisitionsFor('svp-175')[0]?.route === 'boxed-set' && acq.acquisitionsFor('svp-205')[0]?.route === 'boxed-set', 'the 2024-2025 SVP collection promos are boxed sets')
  check(acq.acquisitionsFor('svp-224')[0]?.route === 'tournament' && acq.acquisitionsFor('svp-225').some((a) => a.route === 'tournament') && acq.acquisitionsFor('svp-225').some((a) => a.route === 'league'), 'the 2025 Worlds promos carry their tournament and League routes')
  check(
    acq.acquisitionsFor('basep-2')[0]?.route === 'movie' && /Mewtwo Strikes Back/.test(acq.acquisitionsFor('basep-2')[0].place),
    'a theatrical release is a movie card',
  )
  check(acq.acquisitionsFor('basep-12')[0]?.route === 'magazine', 'Nintendo Power Magazine is a magazine insert')
  check(acq.acquisitionsFor('basep-40')[0]?.route === 'store-event', 'the Pokémon Center New York opening is a store event')
  check(acq.acquisitionsFor('basep-1')[0]?.route === 'league', 'a Pokémon League handout is league play')
  check(acq.acquisitionsFor('basep-15')[0]?.route === 'boxed-set', 'a game bundle sold with the promo is a boxed set')
  check(
    basepExpected.length === 55 && new Set(basepExpected.map((d) => d.cardId)).size === 53,
    '55 Wizards rows over 53 cards',
  )
  check(acq.acquisitionsFor('np-21')[0]?.route === 'movie', 'a DVD release is a movie card')
  check(acq.acquisitionsFor('np-3')[0]?.route === 'league', 'an e-League promo is league play')
  check(acq.acquisitionsFor('np-30')[0]?.route === 'boxed-set', 'a Deluxe Gift Set is a boxed set')
  check(npExpected.length === 55, '55 Nintendo rows over 40 cards')
  check(acq.acquisitionsFor('dpp-DP01')[0]?.route === 'blister', 'DP01 came from a three pack blister')
  check(acq.acquisitionsFor('dpp-DP40')[0]?.route === 'movie', 'a Dutch DVD exclusive is a movie card')
  check(acq.acquisitionsFor('dpp-DP50')[0]?.route === 'boxed-set', 'a poster pack is a boxed set')
  check(dppExpected.length === 60, '60 DP rows over 54 cards')
  check(
    acq.acquisitionsFor('hsp-HGSS01').length === 2 && acq.acquisitionsFor('hsp-HGSS01').every((a) => a.route === 'boxed-set'),
    'HGSS01: a poster pack and a knock out collection',
  )
  check(acq.acquisitionsFor('hsp-HGSS03')[0]?.route === 'blister', 'HGSS03 came from HeartGold & SoulSilver Blisters')
  check(hspExpected.length === 30, '30 HGSS rows over 25 cards')
  check(
    (db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE card_id LIKE 'svp-%' AND source NOT LIKE '%bulbapedia%'`).get() as { n: number }).n === 0,
    'every Scarlet & Violet row cites the programme page',
  )

  console.log('\n4h. POP Series, Dragon Vault and MEP say what handed each card over')
  const pop1Base = acq.acquisitionsFor('pop1-1')
  check(
    pop1Base.filter((a) => a.printing === 'plain').length === 1 &&
      pop1Base.some(
        (a) =>
          a.route === 'league' &&
          a.place === 'Pokémon Organized Play events or affiliated products' &&
          a.printing === 'plain',
      ),
    'a POP base card is the pack card, league play',
  )
  check(
    pop1Base.some(
      (a) =>
        a.printing === 'Cosmos Holo' && a.route === 'blister' && a.place === 'EX Legend Maker Blisters (March 2006)',
    ),
    'the Cosmos Holo copy is its own printing, in a blister',
  )
  check(
    acq.acquisitionsFor('pop1-16').some(
      (a) => a.printing === 'Cosmos Holo' && a.route === 'boxed-set' && /2007 Spring Collector/.test(a.place ?? ''),
    ),
    'POP 16 has its named Cosmos Holo version in the Collector Tins',
  )
  check(
    acq.acquisitionsFor('pop2-5').some((a) => a.printing === 'Cosmos Holo' && a.route === 'boxed-set') &&
      acq.acquisitionsFor('pop2-5').some((a) => a.printing === 'Cosmos Holo' && a.route === 'blister'),
    'POP 5 splits a two-product line into a blister row and a value-pack row',
  )
  check(
    acq.acquisitionsFor('pop8-7').some((a) => a.printing === 'Cracked Ice Reverse Holo' && a.route === 'boxed-set'),
    'POP 8 Cracked Ice Reverse Holo copy keeps its finish',
  )
  check(
    acq.acquisitionsFor('pop9-5').some((a) => a.printing === 'Cracked Ice Holo' && a.route === 'blister'),
    'POP 9 Rotom Cracked Ice Holo came from Rising Rivals Blisters',
  )
  check(
    acq.acquisitionsFor('pop6-9').some((a) => a.printing === 'Stamped' && a.route === 'store-event'),
    'the Pokemon Day stamp promo is a store-event stamp',
  )
  check(popExpected.length === 234, `${popExpected.length} POP rows over 153 cards`)
  check(new Set(popExpected.map((d) => d.cardId)).size === 153, 'every POP Series card carries a base route')
  check(
    (db.prepare(`SELECT COUNT(*) n FROM card_acquisition WHERE card_id LIKE 'pop%' AND source NOT LIKE '%POP_Series_%'`).get() as { n: number }).n === 0,
    'every POP row cites its own set page',
  )
  check(
    acq.acquisitionsFor('dv1-1').length === 1 &&
      acq.acquisitionsFor('dv1-1')[0].route === 'blister' &&
      acq.acquisitionsFor('dv1-1')[0].place === 'Dragon Vault Blisters',
    'a Dragon Vault base card came from the Dragon Vault Blisters',
  )
  const dv6 = acq.acquisitionsFor('dv1-6')
  check(
    dv6.some((a) => a.printing === 'Crosshatch Holo' && a.route === 'tournament' && a.condition === null) &&
      dv6.some((a) => a.printing === 'Staff Crosshatch Holo' && a.condition === 'staff print'),
    'Dragon Vault Bagon has the Crosshatch Regional Championship card and its Staff copy',
  )
  check(
    acq.acquisitionsFor('dv1-9').some((a) => a.printing === "'Dragon Vault' stamped Mirror Holo" && a.route === 'blister'),
    'the Dragon Vault stamped Mirror Holo copy keeps its printing',
  )
  check(dvExpected.length === 34, `${dvExpected.length} Dragon Vault rows over 21 cards`)
  const mep1 = acq.acquisitionsFor('mep-001')
  check(mep1.length === 2 && mep1.every((a) => a.route === 'prerelease'), `MEP 001: ${mep1.map((a) => a.condition ?? 'kit').join(' + ')}`)
  check(acq.acquisitionsFor('mep-092')[0]?.route === 'tournament', 'the 2026 World Championships promo is a tournament card')
  check(acq.acquisitionsFor('mep-031')[0]?.route === 'etb', 'an Ascended Heroes ETB promo is an ETB card')
  check(
    acq.acquisitionsFor('mep-120').some((a) => a.route === 'league') &&
      acq.acquisitionsFor('mep-120').some((a) => a.route === 'store-event'),
    'MEP 120 carries the Championship Reward Scheme route and the Game On! event route',
  )
  const museum = acq.acquisitionsFor('mep-Museum')
  check(museum.length === 1 && museum[0].route === 'gift-with-purchase', 'Pikachu at the Museum is a gift with merchandise purchase')
  const mep115 = acq.acquisitionsFor('mep-115')
  check(mep115.length === 1 && mep115[0].route === 'blister' && mep115[0].printing === 'Pixel Cosmos Holo', 'MEP 115 Spritzee is the Pixel Cosmos Holo Delta Reign Single Pack Blister exclusive')
  check(acq.acquisitionsFor('mep-116')[0]?.printing === 'Pixel Cosmos Holo' && acq.acquisitionsFor('mep-116')[0]?.route === 'blister', 'MEP 116 Seel is the Pixel Cosmos Holo Three Pack Blister exclusive')
  check(mepExpected.length === 157, `${mepExpected.length} MEP rows over 119 cards`)
  check(new Set(mepExpected.map((d) => d.cardId)).size === 119, 'all 119 MEP cards carry a route')

  console.log('\n4i. the promo-event filter shows only hand-outs, not cards sold in a product')
  // Expected from the source rows, not from the table: a card with at least
  // one expected route and no expected sold-product route.
  const expectedPromoEvents = new Set<string>()
  {
    const routesByCard = new Map<string, Set<string>>()
    for (const key of expectedKeys) {
      const [cardId, , route] = key.split('|')
      const set = routesByCard.get(cardId) ?? new Set<string>()
      set.add(route)
      routesByCard.set(cardId, set)
    }
    for (const [cardId, routes] of routesByCard) {
      if ([...routes].every((route) => acq.isPromoEventRoute(route))) expectedPromoEvents.add(cardId)
    }
  }
  check(
    acq.PROMO_EVENT_ROUTES.length === 9 &&
      acq.PROMO_EVENT_ROUTES.includes('league') &&
      acq.PROMO_EVENT_ROUTES.includes('tournament') &&
      acq.PROMO_EVENT_ROUTES.includes('store-event') &&
      acq.PROMO_EVENT_ROUTES.includes('movie') &&
      acq.PROMO_EVENT_ROUTES.includes('magazine') &&
      !acq.PROMO_EVENT_ROUTES.includes('boxed-set') &&
      !acq.PROMO_EVENT_ROUTES.includes('blister') &&
      !acq.PROMO_EVENT_ROUTES.includes('etb') &&
      !acq.PROMO_EVENT_ROUTES.includes('prerelease'),
    'the nine hand-out routes are events; boxes, blisters, ETBs and prerelease kits are sold products',
  )
  const promoEventIds = (
    db.prepare(`SELECT c.id FROM cards c WHERE ${acq.promoEventCardSql('c.id')}`).all() as { id: string }[]
  ).map((r) => r.id)
  const promoEventSet = new Set(promoEventIds)
  check(
    promoEventIds.length === expectedPromoEvents.size &&
      promoEventIds.every((id) => expectedPromoEvents.has(id)) &&
      expectedPromoEvents.size === 400,
    `the filter finds the ${expectedPromoEvents.size} promo-event cards counted from the sources`,
  )
  check(promoEventSet.has('basep-1') && promoEventSet.has('basep-3') && promoEventSet.has('np-1'), 'a league card, a movie card and a tournament/magazine card are included')
  check(promoEventSet.has('mep-092') && promoEventSet.has('mep-120'), 'the World Championships promo and the MEP Game On! promos are included')
  check(!promoEventSet.has('mep-001') && !promoEventSet.has('svp-209'), 'a Build & Battle Box card and an ETB card are not promo events')
  check(!promoEventSet.has('dv1-6') && !promoEventSet.has('pop1-1') && !promoEventSet.has('pop6-9'), 'a card with a tournament, League or store stamp that was also sold in a blister or box is excluded')
  check(promoEventSet.has('mep-Museum') && promoEventSet.has('bp-1') && promoEventSet.has('miscp-001'), 'the Museum gift, Best of Game tournament cards and Ancient Mew pass the promo-event filter')
  check(promoEventSet.has('svp-213') && promoEventSet.has('swshp-SWSH303'), 'the Illustration Contest cards carry hand-out routes, so the filter includes them')
  check(!promoEventSet.has('svp-102'), 'a card with no recorded route makes no claim and is excluded')
  check(
    (db.prepare(`SELECT COUNT(DISTINCT c.id) n FROM cards c WHERE ${acq.promoEventCardSql('c.id')} AND EXISTS (SELECT 1 FROM card_acquisition s WHERE s.card_id = c.id AND s.route IN (${acq.SOLD_PRODUCT_ROUTES.map((r) => `'${r}'`).join(',')}))`).get() as { n: number }).n === 0,
    'no card with a sold-product route passes the filter',
  )
  check(
    (db.prepare(`SELECT COUNT(DISTINCT card_id) n FROM card_acquisition WHERE route IN (${acq.SOLD_PRODUCT_ROUTES.map((r) => `'${r}'`).join(',')})`).get() as { n: number }).n >= expectedPromoEvents.size,
    'sold-product cards are recorded too, so the filter is a choice and not the whole table',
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
  check(both.length === 3, 'three routes now, the plain ETB rows untouched')
  check(both.some((a) => a.printing === 'plain' && a.route === 'etb') && both.some((a) => a.printing === 'stamped' && a.route === 'store-stamp'), 'both readable')
  check(acq.registerAcquisition({ cardId: 'svp-209', printing: 'stamped', route: 'store-stamp', place: 'Pokémon Center', country: 'US', windowStart: '2025-06-06', windowEnd: null, condition: null, source: 'https://bulbapedia.bulbagarden.net/wiki/Scarlet_%26_Violet_Black_Star_Promos' }) === false, 'the same route twice is ignored')

  console.log('\n8. coverage is counted, not assumed')
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n
  const distinctCards = new Set([
    ...etbExpected,
    ...sequinExpected,
    ...mcdExpected.map((d) => d.cardId),
    ...bwpExpected.map((d) => d.cardId),
    ...swshExpected.map((d) => d.cardId),
    ...xypExpected.map((d) => d.cardId),
    ...smpExpected.map((d) => d.cardId),
    ...svpExpected.map((d) => d.cardId),
    ...basepExpected.map((d) => d.cardId),
    ...npExpected.map((d) => d.cardId),
    ...dppExpected.map((d) => d.cardId),
    ...hspExpected.map((d) => d.cardId),
    ...mepExpected.map((d) => d.cardId),
    ...popExpected.map((d) => d.cardId),
    ...dvExpected.map((d) => d.cardId),
    ...bucketExpected.map((d) => d.cardId),
    ...illustrationExpected.map((d) => d.cardId),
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
