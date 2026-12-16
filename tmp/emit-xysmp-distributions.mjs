// Emits server/catalog/xyp-distributions.ts and server/catalog/smp-distributions.ts —
// the XY and Sun & Moon Black Star Promos' distributions, card by card, from each
// programme's own Bulbapedia page.
//
// Both pages print a "Promotion" column behind every row of their card list, the
// same way the BW and SWSH lists do. This script reads the pages saved in tmp/ (a
// browser fetch of each page), takes each row's promotion cell, splits it on <br> —
// the page puts one promotion per line — and classifies each line into the closed
// route list in server/services/acquisitions.ts.
//
// Nothing here is typed by hand: a promotion the rules below cannot place stops the
// script instead of being routed by guess.
import fs from 'node:fs'
import Database from 'better-sqlite3'

export const PROGRAMS = [
  {
    setId: 'xyp',
    saved: 'tmp/xyp.html',
    number: /^XY\d{2,3}[a-z]?$/,
    page: 'https://bulbapedia.bulbagarden.net/wiki/XY_Black_Star_Promos_(TCG)',
    out: 'server/catalog/xyp-distributions.ts',
    script: 'tmp/emit-xysmp-distributions.mjs',
    label: 'XY Black Star Promos',
    constName: 'XYP_DISTRIBUTIONS',
    sourceName: 'XYP_DISTRIBUTION_SOURCE',
    typeName: 'XypPromoDistribution',
    example: 'XY14 came from a blister and a launch kit',
  },
  {
    setId: 'smp',
    saved: 'tmp/sm-promos.html',
    number: /^SM\d{2,3}[a-z]?$/,
    page: 'https://bulbapedia.bulbagarden.net/wiki/SM_Black_Star_Promos_(TCG)',
    out: 'server/catalog/smp-distributions.ts',
    script: 'tmp/emit-xysmp-distributions.mjs',
    label: 'SM Black Star Promos',
    constName: 'SMP_DISTRIBUTIONS',
    sourceName: 'SMP_DISTRIBUTION_SOURCE',
    typeName: 'SmpPromoDistribution',
    example: 'SM04 came from two store launch events and a cereal mini pack',
  },
]

/**
 * A line the page prints that names no hand-out. None of the XY or SM pages need
 * one today; a line that names no route stops the script rather than being filed
 * under a guess.
 */
const NO_ROUTE = []

/**
 * What a player did to get the card, from the closed list. Order matters: a
 * prerelease staff print is a different copy of the prerelease route, a purchase
 * campaign or a cereal mini pack is a gift with purchase before any product word
 * inside it is read, and a store launch event is a store event before "Launch
 * Display" could be read as a boxed product.
 */
export function routeFor(promotion) {
  if (/Prerelease staff promo/.test(promotion)) return { route: 'prerelease', condition: 'staff print' }
  if (/Prerelease participation promo/.test(promotion)) return { route: 'prerelease', condition: 'participation print' }
  if (/Build & Battle Box/.test(promotion)) return { route: 'prerelease', condition: null }
  if (/World Championships/.test(promotion)) return { route: 'tournament', condition: null }
  if (/Pokémon League/.test(promotion)) return { route: 'league', condition: null }
  if (/gift with purchase|purchase campaign|Mini Packs/.test(promotion))
    return { route: 'gift-with-purchase', condition: null }
  if (/Build-A-Bear Workshop/.test(promotion)) return { route: 'gift-with-purchase', condition: null }
  if (/theatrical release|Blu-Ray & DVD release/.test(promotion)) return { route: 'movie', condition: null }
  if (/midnight launch|Launch Event|In-store/i.test(promotion)) return { route: 'store-event', condition: null }
  if (/Blisters?\b/.test(promotion)) return { route: 'blister', condition: null }
  if (/Elite Trainer Box/.test(promotion)) return { route: 'etb', condition: null }
  if (
    /Tins?\b|Box|Collection|Collector Chest|Case File|Launch Kit|Launch Display|Deck|Trainer Kit|Toolkit|Battle Academy|First Partner Pack/.test(
      promotion,
    )
  )
    return { route: 'boxed-set', condition: null }
  throw new Error(`no route for: ${promotion}`)
}

const strip = (s) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)

const db = new Database('data/tcglife.db', { readonly: true })
let failed = false

for (const p of PROGRAMS) {
  const html = fs.readFileSync(p.saved, 'utf8')
  const table = [...html.matchAll(/<table[\s\S]*?<\/table>/g)]
    .map((m) => m[0])
    .find((x) => /Promotion/.test(x) && p.number.test(strip(x.match(/<td[\s\S]*?<\/td>/)?.[0] ?? '')))
  if (!table) {
    console.error(`${p.setId}: no promotion table in the saved page`)
    failed = true
    continue
  }

  const rows = []
  const refused = []
  const unclassified = []
  for (const rowHtml of [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0])) {
    const cells = [...rowHtml.matchAll(/<td[\s\S]*?<\/td>/g)].map((m) => m[0])
    if (cells.length < 4) continue
    const number = strip(cells[0])
    if (!p.number.test(number)) continue
    const cell = cells[cells.length - 1]
    if (/<i[^>]*>\s*Unreleased\s*<\/i>/i.test(cell)) {
      refused.push({ number, promotion: 'Unreleased' })
      continue
    }
    const promotions = [...new Set(cell.split(/<br\s*\/?>/i).map(strip).filter(Boolean))]
    for (const promotion of promotions) {
      if (NO_ROUTE.includes(promotion)) {
        refused.push({ number, promotion })
        continue
      }
      try {
        const { route, condition } = routeFor(promotion)
        rows.push({ number, promotion, route, condition })
      } catch {
        unclassified.push(`${number} ${promotion}`)
      }
    }
  }

  if (unclassified.length) {
    console.error(`${p.setId}: unclassified:\n  ${unclassified.join('\n  ')}`)
    failed = true
    continue
  }

  const byNumber = new Map(
    db.prepare('SELECT id, number FROM cards WHERE set_id = ?').all(p.setId).map((r) => [r.number, r.id]),
  )
  const idFor = (number) => byNumber.get(number)
  const onPage = new Set([...rows.map((r) => r.number), ...refused.map((r) => r.number)])
  const missing = [...byNumber.keys()].filter((n) => !onPage.has(n))
  const offCatalogue = [...onPage].filter((n) => !idFor(n))
  if (missing.length) {
    console.error(`${p.setId}: cards in the catalogue with no row on the page: ${missing.join(', ')}`)
    failed = true
    continue
  }

  const out = []
  for (const r of rows) {
    const cardId = idFor(r.number)
    if (!cardId) continue
    out.push({ cardId, promotion: r.promotion, route: r.route, condition: r.condition })
  }
  const refusedRows = refused.filter((r) => idFor(r.number))
  const byRoute = out.reduce((m, r) => m.set(r.route, (m.get(r.route) ?? 0) + 1), new Map())
  const order = [...byRoute.entries()].sort((a, b) => b[1] - a[1])
  const routes = [...byRoute.keys()].sort()
  const cards = new Set(out.map((r) => r.cardId)).size
  const refusedCards = new Set(refusedRows.map((r) => r.number)).size
  const refusedByLine = [...new Set(refusedRows.map((r) => r.promotion))]

  const header = `// GENERATED by ${p.script} — rerun the script, never hand-edit.
//
// The ${p.label}' distributions, card by card (roadmap 2.0, phase 3.1-3.2),
// from the programme's own Bulbapedia page.
//
// That page prints a "Promotion" column for every row of its card list, like the BW
// and SWSH lists, so each row here is the page's statement rather than a
// reconstruction. The route is a classification of the page's words into the closed
// list in server/services/acquisitions.ts; \`promotion\` keeps the words themselves.
// What each route rests on:
//   boxed-set          the page names a tin, a box, a collection, a deck, a launch
//                      kit or display, or a case file: the card was inside a product
//                      sold with the promo in it
//   blister            the page names a blister, single, three or two pack
//   prerelease         the page names a prerelease participation or staff promo —
//                      the copy a player got at a prerelease event
//   etb                the page names an Elite Trainer Box
//   gift-with-purchase the page says "gift with purchase" or "purchase campaign",
//                      names a cereal mini pack or a Build-A-Bear Workshop: the card
//                      came with a purchase
//   league             a Pokémon League distribution
//   tournament         a World Championships promo
//   movie              a theatrical, Blu-Ray or DVD release
//   store-event        a store launch event or an in-store event
//
// ${out.length} rows over ${cards} cards: ${order.map(([r, n]) => `${r} ${n}`).join(' · ')}.
// One card can carry more than one, and does: ${p.example}.
//
// ${refusedRows.length} row(s) over ${refusedCards} card(s) carry no route${refusedByLine.length ? `: ${refusedByLine.map((x) => `"${x}"`).join(', ')}` : ''}.
//
// It also lists ${offCatalogue.length} number(s) this catalogue does not hold${offCatalogue.length ? ` (${offCatalogue.join(', ')})` : ''}.
//
// Source: ${p.page}
`

  const body = `/** Where every row here comes from. */
export const ${p.sourceName} = ${q(p.page)}

export type ${p.typeName} = {
  /** The catalogue card the promotion handed out. */
  cardId: string
  /** The promotion in Bulbapedia's own words. */
  promotion: string
  /** What a player did to get it, from the closed list in services/acquisitions.ts. */
  route: ${routes.map((r) => `'${r}'`).join(' | ')}
  /** A different physical copy of the same route, e.g. the prerelease staff print. */
  condition: string | null
}

export const ${p.constName}: readonly ${p.typeName}[] = [
${out
  .map(
    (r) =>
      `  { cardId: ${q(r.cardId)}, promotion: ${q(r.promotion)}, route: '${r.route}', condition: ${q(r.condition)} },`,
  )
  .join('\n')}
]
`

  fs.writeFileSync(p.out, `${header}\n${body}`)
  console.log(`${p.out}: ${out.length} rows over ${cards} cards, ${refusedRows.length} refused rows`)
  for (const [r, n] of order) console.log(`  ${r.padEnd(18)} ${n}`)
  if (refusedRows.length) console.log(`  no route           ${refusedRows.length} (${refusedByLine.join(' · ')})`)
  if (offCatalogue.length) console.log(`  not catalogued     ${offCatalogue.length} card(s): ${offCatalogue.join(', ')}`)
}

db.close()
if (failed) process.exit(1)
