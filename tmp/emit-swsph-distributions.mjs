// Emits server/catalog/swshp-distributions.ts — the Sword & Shield Black Star
// Promos' distributions, card by card, from the programme's own Bulbapedia page.
//
// The page's card list prints a "Promotion" column for every row, the same way the
// BW list does. This script reads the saved copy of that page (tmp/SWSH Black Star
// Promos (TCG) - …html, saved in a browser because the site refuses scripted reads),
// takes each row's promotion cell, splits it on <br> — the page puts one promotion
// per line — and classifies each line into the closed route list.
//
// Nothing here is typed by hand: the 218 distinct promotions are on the page, and a
// promotion the rules below cannot place stops the script instead of being routed by
// guess. Two lines are deliberately left with no route; they are printed at the end.
// The Illustration Contest line is handled by tmp/emit-illustration-contest.mjs.
import fs from 'node:fs'
import Database from 'better-sqlite3'

export const PAGE = 'https://bulbapedia.bulbagarden.net/wiki/SWSH_Black_Star_Promos_(TCG)'
const SAVED = 'tmp/SWSH Black Star Promos (TCG) - Bulbapedia, the community-driven Pokémon encyclopedia.html'
const OUT = 'server/catalog/swshp-distributions.ts'

/**
 * A line the page prints that names no hand-out. `Unreleased` is the page's own mark
 * on a planned promo that never went out; the other two name a programme or an
 * anniversary, never what a player did to get the card, so no route is claimed.
 */
const NO_ROUTE = [
  'Professor Program promo',
  'Pokémon GO 5th anniversary and Pokémon TCG 25th anniversary',
]
/** Lines whose route comes from the cards' own pages, in another module. */
const HANDLED_ELSEWHERE = new Set(['Pokémon Trading Card Game Illustration Contest 2022'])

/**
 * What a player did to get the card, from the closed list. Order matters: a
 * Build & Battle Box is the prerelease kit, an ETB is an ETB before its word "Box"
 * is read as a plain box, and a purchase campaign or a cereal mini pack is a gift
 * with purchase before any product word inside it is read.
 */
export function routeFor(promotion) {
  if (/Prerelease staff promo/.test(promotion)) return { route: 'prerelease', condition: 'staff print' }
  if (/Prerelease participation promo/.test(promotion)) return { route: 'prerelease', condition: 'participation print' }
  if (/Build & Battle Box/.test(promotion)) return { route: 'prerelease', condition: null }
  if (/World Championships/.test(promotion)) return { route: 'tournament', condition: null }
  if (/Pokémon League/.test(promotion)) return { route: 'league', condition: null }
  if (/gift with purchase|purchase campaign|Mini Packs/.test(promotion))
    return { route: 'gift-with-purchase', condition: null }
  if (/Blisters?\b/.test(promotion)) return { route: 'blister', condition: null }
  if (/Elite Trainer Box/.test(promotion)) return { route: 'etb', condition: null }
  if (/Tutorial Deck at stores & events/.test(promotion)) return { route: 'store-event', condition: null }
  if (/Tins?\b|Box|Collection|Collector Chest|Calendar|Toolkit|V Battle Deck|Battle Academy|First Partner Pack/.test(promotion))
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

const html = fs.readFileSync(SAVED, 'utf8')
const table = [...html.matchAll(/<table[\s\S]*?<\/table>/g)]
  .map((m) => m[0])
  .find((x) => /Promotion/.test(x) && /SWSH\d{3}/.test(x))
if (!table) throw new Error('no promotion table in the saved page')

const rows = []
const refused = []
const handled = new Set()
const otherLanguage = []
const unclassified = []
for (const rowHtml of [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0])) {
  const match = rowHtml.match(/SWSH\d{3}/)
  if (!match) continue
  const number = match[0]
  const cells = [...rowHtml.matchAll(/<td[\s\S]*?<\/td>/g)].map((m) => m[0])
  const cell = cells[cells.length - 1]
  // The page marks a staff print that never shipped with an italic "Unreleased" in the
  // promotion cell. Then no line in that cell describes a hand-out, so the card makes
  // no claim at all — the same refusal as the BW list's [Never issued].
  if (/<i[^>]*>\s*Unreleased\s*<\/i>/i.test(cell)) {
    refused.push({ number, promotion: 'Unreleased' })
    continue
  }
  const promotions = [...new Set(cell.split(/<br\s*\/?>/i).map(strip).filter(Boolean))]
  for (const promotion of promotions) {
    if (/\(Portuguese only\)/.test(promotion)) {
      otherLanguage.push(`${number} ${promotion}`)
      continue
    }
    if (HANDLED_ELSEWHERE.has(promotion)) {
      handled.add(number)
      continue
    }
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

const db = new Database('data/tcglife.db', { readonly: true })
const byNumber = new Map(db.prepare("SELECT id, number FROM cards WHERE set_id = 'swshp'").all().map((r) => [r.number, r.id]))
const release = JSON.parse(fs.readFileSync('server/catalog/releases/en.json', 'utf8'))
for (const c of release.cards) if (c.set_id === 'swshp' && !byNumber.has(c.number)) byNumber.set(c.number, c.id)
const idFor = (number) => byNumber.get(number)
const catalogue = [...byNumber.keys()]
db.close()

if (unclassified.length) {
  console.error('unclassified:\n  ' + unclassified.join('\n  '))
  process.exit(1)
}

const onPage = new Set([...rows.map((r) => r.number), ...refused.map((r) => r.number), ...handled])
const missing = catalogue.filter((n) => !onPage.has(n))
const offCatalogue = [...new Set([...onPage].filter((n) => !idFor(n)))]
const out = []
for (const r of rows) {
  const cardId = idFor(r.number)
  if (!cardId) continue
  out.push({ cardId, promotion: r.promotion, route: r.route, condition: r.condition })
}
const refusedRows = refused.filter((r) => idFor(r.number))

if (missing.length) {
  console.error('cards in the catalogue with no row on the page:', missing.join(', '))
  process.exit(1)
}

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
const byRoute = out.reduce((m, r) => m.set(r.route, (m.get(r.route) ?? 0) + 1), new Map())
const order = [...byRoute.entries()].sort((a, b) => b[1] - a[1])
const routes = [...byRoute.keys()].sort()
const cards = new Set(out.map((r) => r.cardId)).size
const refusedCards = new Set(refusedRows.map((r) => r.number)).size
const refusedByLine = [...new Set(refusedRows.map((r) => r.promotion))]

const header = `// GENERATED by tmp/emit-swsph-distributions.mjs — rerun the script, never hand-edit.
//
// The Sword & Shield Black Star Promos' distributions, card by card (roadmap 2.0,
// phase 3.1-3.2), from the programme's own Bulbapedia page.
//
// That page prints a "Promotion" column for every row of its card list, like the BW
// list, so each row here is the page's statement rather than a reconstruction. The
// route is a classification of the page's words into the closed list in
// server/services/acquisitions.ts; \`promotion\` keeps the words themselves. What each
// route rests on:
//   boxed-set          the page names a tin, a box or a collection: the card was
//                      inside a product sold with the promo in it
//   blister            the page names a Single, Two or Three Pack Blister
//   prerelease         the page names a Build & Battle Box — the prerelease kit
//   etb                the page names an Elite Trainer Box
//   gift-with-purchase the page says "gift with purchase" or "purchase campaign", or
//                      names a cereal mini pack: the card came free with a purchase
//   league             a Pokémon League distribution
//   tournament         a World Championships promo
//   store-event        a Tutorial Deck given "at stores & events"
//
// ${out.length} rows over ${cards} cards: ${order.map(([r, n]) => `${r} ${n}`).join(' · ')}.
// One card can carry more than one, and does: SWSH011 came from a blister and a cereal
// mini pack, and the Build & Battle boxes handed cards on at League for a while.
//
// ${refusedRows.length} row(s) over ${refusedCards} card(s) carry no route, because the page
// names no hand-out for them: ${refusedByLine.map((p) => `"${p}"`).join(', ')}. The first is the
// page's own "Unreleased" mark — a planned promo that never went out — and the others
// name a programme or an anniversary without saying what a player did to get the card.
//
// A staff print the page marks "Unreleased" takes no route from any line of its row: the
// Build & Battle Box beside it never handed that copy over.
//
// The page's Portuguese-only printings are left out: this catalogue holds the English
// cards. It also lists ${offCatalogue.length} number(s) this catalogue does not hold
// (${offCatalogue.join(', ')}), which are skipped for the same reason.
//
// ${handled.size} card(s) are routed by tmp/emit-illustration-contest.mjs from their own
// card pages, because this page names only the contest.
//
// Source: ${PAGE}
`

const body = `/** Where every row here comes from. */
export const SWSHP_DISTRIBUTION_SOURCE = ${q(PAGE)}

export type SwshpPromoDistribution = {
  /** The catalogue card the promotion handed out. */
  cardId: string
  /** The promotion in Bulbapedia's own words. */
  promotion: string
  /** What a player did to get it, from the closed list in services/acquisitions.ts. */
  route: ${routes.map((r) => `'${r}'`).join(' | ')}
  /** A different physical copy of the same route, e.g. the prerelease staff print. */
  condition: string | null
}

export const SWSHP_DISTRIBUTIONS: readonly SwshpPromoDistribution[] = [
${out
  .map(
    (r) =>
      `  { cardId: ${q(r.cardId)}, promotion: ${q(r.promotion)}, route: '${r.route}', condition: ${q(r.condition)} },`,
  )
  .join('\n')}
]
`

fs.writeFileSync(OUT, `${header}\n${body}`)
console.log(`${out.length} rows over ${cards} cards, ${refusedRows.length} refused rows`)
for (const [r, n] of order) console.log(`  ${r.padEnd(18)} ${n}`)
console.log(`  no route           ${refusedRows.length} (${refusedByLine.join(' · ')})`)
if (handled.size) console.log(`  handled elsewhere  ${handled.size} card(s)`)
if (otherLanguage.length) console.log(`  Portuguese-only    ${otherLanguage.length}`)
if (offCatalogue.length) console.log(`  not catalogued     ${offCatalogue.length} card(s): ${offCatalogue.join(', ')}`)
