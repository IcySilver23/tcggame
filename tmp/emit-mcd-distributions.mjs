// Emits server/catalog/mcd-distributions.ts — the McDonald's Collections'
// distributions, card by card, from each collection's own Bulbapedia page.
//
// One row per catalogue card: the English McDonald's sets are small, and every
// card in a year's set was handed out by the same promotion, so the grain is the
// set (the S-P programme needed one row per card because its list names a
// different promotion behind each one).
//
// Card ids come from the save so the file cannot name a card the catalogue does
// not hold; the page facts below are the sources, not the save.
import fs from 'node:fs'
import Database from 'better-sqlite3'

const BB = 'https://bulbapedia.bulbagarden.net/wiki/'

/**
 * One entry per collection. `promotion` is what the page says the handout was,
 * `note` records where the dates come from so the generated header can carry it.
 * A null window is a page that never states one end of it, never a guess.
 */
const PROMOTIONS = [
  {
    setId: 'mcd11',
    page: `${BB}McDonald%27s_Collection_(TCG)`,
    promotion: "McDonald's Happy Meal, with one of eight toys",
    country: 'US',
    windowStart: '2011-06-17',
    windowEnd: '2011-07-07',
    note: 'North American Happy Meals "from 17 June to 7 July, 2011"; each card came with one of eight toys.',
  },
  {
    setId: 'mcd12',
    page: `${BB}McDonald%27s_Collection_2012_(TCG)`,
    promotion: "McDonald's Happy Meal, with one of six toys",
    country: 'US',
    windowStart: '2012-06-15',
    windowEnd: '2012-07-05',
    note: 'North American Happy Meals "from June 15 to July 5"; six toys came with one card each.',
  },
  {
    setId: 'mcd14',
    page: `${BB}McDonald%27s_Collection_2014_(TCG)`,
    promotion: "McDonald's Happy Meal, with one of twelve toys",
    country: 'US',
    windowStart: '2014-05-23',
    windowEnd: '2014-06-12',
    note: 'The United States window, May 23 to June 12; the page also dates Canada and Australia later in 2014 and a French promotion from April 2.',
  },
  {
    setId: 'mcd15',
    page: `${BB}McDonald%27s_Collection_2015_(TCG)`,
    promotion: "McDonald's Happy Meal, with one of eight toys",
    country: 'US',
    windowStart: '2015-11-27',
    windowEnd: '2015-12-23',
    note: 'The United States window, November 27 to December 23; France started October 14, 2015.',
  },
  {
    setId: 'mcd16',
    page: `${BB}McDonald%27s_Collection_2016_(TCG)`,
    promotion: "McDonald's Happy Meal, with one of sixteen toys",
    country: null,
    windowStart: '2016-08-19',
    windowEnd: null,
    note: 'European Happy Meals "at different times in different countries from August to December, 2016", starting August 19 — so the start is dated and the end is not.',
  },
  {
    setId: 'mcd17',
    page: `${BB}McDonald%27s_Collection_2017_(TCG)`,
    promotion: "McDonald's Happy Meal",
    country: 'US',
    windowStart: '2017-11-07',
    windowEnd: '2017-12-04',
    note: 'The United States window, November 7 to December 4; Australia, Europe and the UK ran their own windows. The page states no pack composition, so the row claims none.',
  },
  {
    setId: 'mcd18',
    page: `${BB}McDonald%27s_Collection_2018_(TCG)`,
    promotion: "McDonald's Happy Meal, with one of eight toys and one Confetti Holofoil card",
    country: 'US',
    windowStart: '2018-10-16',
    windowEnd: '2018-11-12',
    note: 'The United States window, October 16 to November 12. France had a separate 40-card collection; only the 12 English cards are catalogued here.',
  },
  {
    setId: 'mcd19',
    page: `${BB}McDonald%27s_Collection_2019_(TCG)`,
    promotion: "McDonald's Happy Meal, a random card and a toy",
    country: 'US',
    windowStart: '2019-10-15',
    windowEnd: '2019-11-11',
    note: 'The United States window, October 15 to November 11. France again had a separate 40-card collection, not these rows.',
  },
  {
    setId: 'mcd21',
    page: `${BB}McDonald%27s_Collection_2021_(TCG)`,
    promotion: "McDonald's Happy Meal, a four-card pack with one Confetti Holofoil card",
    country: 'US',
    windowStart: '2021-02-09',
    windowEnd: null,
    note: 'The promotion started February 9, 2021 in the United States, with other countries following on their own dates, so the end is not stated.',
  },
  {
    setId: 'mcd22',
    page: `${BB}McDonald%27s_Collection_2022_(TCG)`,
    promotion: "McDonald's Happy Meal, a four-card pack with one Confetti Holofoil card",
    country: 'US',
    windowStart: '2022-08-16',
    windowEnd: null,
    note: 'The United States start, August 16, 2022; the UK started August 3 and Germany August 18, and the page states no end.',
  },
  {
    setId: 'mcd23',
    page: `${BB}McDonald%27s_Collection_2023_(TCG)`,
    promotion: "McDonald's Happy Meal, a four-card pack with one Confetti Holofoil card and a toy",
    country: null,
    windowStart: '2023-07-27',
    windowEnd: null,
    note: 'Germany and Austria started July 27, 2023, the UK August 23, the United States September 12 and Poland October 7; the page states no end. Each pack held four cards: one Confetti Holofoil and three Non Holofoil.',
  },
  {
    setId: 'mcd24',
    page: `${BB}McDonald%27s_Collection_2024_(TCG)`,
    promotion: "McDonald's Happy Meal, a four-card pack with a sticker activity sheet",
    country: null,
    windowStart: '2024-12-04',
    windowEnd: null,
    note: 'France started December 4, 2024, the United States January 21, 2025, Australia January 23, Poland April 23 and the UK May 14 to June 17; the page states no end for the others.',
  },
]

const db = new Database('data/tcglife.db', { readonly: true })
const release = JSON.parse(fs.readFileSync('server/catalog/releases/en.json', 'utf8'))
const bySet = new Map()
for (const p of PROMOTIONS) {
  const rows = db.prepare('SELECT id FROM cards WHERE set_id = ? ORDER BY CAST(number AS INTEGER), number').all(p.setId)
  const ids = rows.map((r) => r.id)
  for (const c of release.cards) if (c.set_id === p.setId && !ids.includes(c.id)) ids.push(c.id)
  ids.sort((a, b) => Number(a.split('-').pop()) - Number(b.split('-').pop()))
  bySet.set(p.setId, ids)
  if (ids.length === 0) throw new Error(`${p.setId}: no cards in the save`)
}
db.close()

const rows = []
for (const p of PROMOTIONS) {
  for (const cardId of bySet.get(p.setId)) {
    rows.push({
      cardId,
      promotion: p.promotion,
      route: 'gift-with-purchase',
      country: p.country,
      windowStart: p.windowStart,
      windowEnd: p.windowEnd,
      source: p.page,
    })
  }
}

const q = (v) => (v === null ? 'null' : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)

const header = `// GENERATED by tmp/emit-mcd-distributions.mjs — rerun the script, never hand-edit.
//
// The McDonald's Collections' distributions, card by card (roadmap 2.0, phases 3.1-3.2).
//
// Ten English collections are catalogued and had no recorded route at all. Their own
// Bulbapedia pages say what each one was: a card or a small pack inside a McDonald's
// Happy Meal, handed out "for a limited time" in a stated window. That is a purchase
// with a card attached, so the route is gift-with-purchase — the closed list in
// server/services/acquisitions.ts has no better word, and nothing here claims a card
// was sold on its own.
//
// One row per card, because a year's set went out through the one promotion its page
// describes. The window is the set's first one as printed, which is the United
// States'/Europe's opening (the pages date other countries separately); a start the page
// states is kept, and an end it never states stays null rather than being rounded to
// the year. 2016 and 2021-2022 open without an end for that reason.
//
// What the pages say, set by set:
${PROMOTIONS.map((p) => `//  ${p.setId}  ${p.note}`).join('\n')}
//
// Build & Battle kits and the League/Play! programmes are not here: no page read for
// this file names their distributions card by card, and a guess is not a route.
`

const body = `/** Where every row here comes from, one page per collection. */
export const MCD_DISTRIBUTION_SOURCES: readonly string[] = [
${[...new Set(PROMOTIONS.map((p) => p.page))].map((s) => `  ${q(s)},`).join('\n')}
]

export type McdPromoDistribution = {
  /** The catalogue card the promotion handed out. */
  cardId: string
  /** What the handout was, from the collection's own page. */
  promotion: string
  /** What a player did to get it, from the closed list in services/acquisitions.ts. */
  route: 'gift-with-purchase'
  /** Where the promotion ran, when the page names one country. */
  country: string | null
  /** The set's first stated window, YYYY-MM-DD, or null when the page states none. */
  windowStart: string | null
  windowEnd: string | null
  /** The collection's page. */
  source: string
}

export const MCD_DISTRIBUTIONS: readonly McdPromoDistribution[] = [
${rows
  .map(
    (r) =>
      `  { cardId: ${q(r.cardId)}, promotion: ${q(r.promotion)}, route: 'gift-with-purchase', country: ${q(r.country)}, windowStart: ${q(r.windowStart)}, windowEnd: ${q(r.windowEnd)}, source: ${q(r.source)} },`,
  )
  .join('\n')}
]
`

fs.writeFileSync('server/catalog/mcd-distributions.ts', `${header}\n${body}`)
const sets = new Set(rows.map((r) => r.cardId.split('-')[0]))
console.log(`${rows.length} rows across ${sets.size} collections, ${new Set(rows.map((r) => r.promotion)).size} promotions`)
for (const p of PROMOTIONS) console.log(`  ${p.setId.padEnd(6)} ${String(bySet.get(p.setId).length).padStart(2)} cards  ${p.windowStart}${p.windowEnd ? ` → ${p.windowEnd}` : ' → (no end stated)'}`)
