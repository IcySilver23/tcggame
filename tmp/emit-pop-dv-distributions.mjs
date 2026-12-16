// Emits server/catalog/pop-distributions.ts and server/catalog/dv1-distributions.ts
// — where each POP Series and Dragon Vault card came from, card by card, from each
// set's own Bulbapedia page.
//
// These two pages differ from the Black Star promo lists in one way that matters:
// the card list has two tables. The main set list prints the card numbers, and an
// "Additional cards" table names the holographic versions sold through other
// products. The base cards are their own printing (POP's are non-holo, Dragon Vault
// is foil), so a route row keeps the printing apart from the route: the base rows
// carry printing 'plain' and the named holo rows carry the page's own finish words
// ('Cosmos Holo', 'Cracked Ice Reverse Holo', …). A finish is a different physical
// copy, not a different way to get the card, so it never changes the route.
//
// The base route is the page's own release sentence (POP: "released through Pokémon
// Organized Play events or affiliated products"; Dragon Vault: "only made available
// in the Dragon Vault Blisters"). Nothing here is typed by hand: a line the rules
// cannot place stops the script.
import fs from 'node:fs'
import Database from 'better-sqlite3'

const POP_SETS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
  setId: `pop${n}`,
  saved: `tmp/pop${n}.html`,
  page: `https://bulbapedia.bulbagarden.net/wiki/POP_Series_${n}_(TCG)`,
}))

const DV1 = {
  setId: 'dv1',
  saved: 'tmp/dv1.html',
  page: 'https://bulbapedia.bulbagarden.net/wiki/Dragon_Vault_(TCG)',
}

const POP_OUT = 'server/catalog/pop-distributions.ts'
const DV1_OUT = 'server/catalog/dv1-distributions.ts'

/** What a player did to get the card, from the closed list. Extended for these two pages. */
export function routeFor(promotion) {
  if (/World Championships|POP Tournaments|Ruby & Sapphire Challenge|Stadium Challenge|Regional Championships/.test(promotion))
    return { route: 'tournament', condition: null }
  if (/Pokémon League|e-League|attendance reward|Play! Pokémon|Pokémon Organized Play/.test(promotion))
    return { route: 'league', condition: null }
  if (/[Gg]ift with purchase|purchase campaign|Mini Packs/.test(promotion))
    return { route: 'gift-with-purchase', condition: null }
  if (/theatrical release|Home video release|DVD release|DVD Exclusive|DVD insert/.test(promotion))
    return { route: 'movie', condition: null }
  if (/Nintendo Power|Magazine|Player's Guide/.test(promotion)) return { route: 'magazine', condition: null }
  if (/Pokemon Day/.test(promotion)) return { route: 'store-event', condition: null }
  if (/Blisters?\b/.test(promotion)) return { route: 'blister', condition: null }
  if (/Elite Trainer Box/.test(promotion)) return { route: 'etb', condition: null }
  if (
    /Tins?\b|Box|Collection|Collector Chest|Adventure Chest|Case File|Launch Kit|Launch Display|Deck|Trainer Kit|Toolkit|Battle Academy|First Partner Pack|Poster Pack|Value Pack|Value Box|Power Pack|Gift Pack|\bSet\b|Nintendo 64 Bundle|\(Game Boy\)|Soundtrack/i.test(
      promotion,
    )
  )
    return { route: 'boxed-set', condition: null }
  throw new Error(`no route for: ${promotion}`)
}

/**
 * The finish words that open a variant row, and the label they are filed under.
 * condition marks a staff copy of the same finish. Order matters: Staff
 * Crosshatch before Crosshatch, and the long Cracked Ice name before the short one.
 */
const FINISHES = [
  [/^Staff Crosshatch Holo /, 'Staff Crosshatch Holo', 'staff print'],
  [/^Crosshatch Holo /, 'Crosshatch Holo', null],
  [/^Cracked Ice Reverse Holo\s*(?:-\s*)?/, 'Cracked Ice Reverse Holo', null],
  [/^Cracked Ice Holo /, 'Cracked Ice Holo', null],
  [/^Cosmos Holo /, 'Cosmos Holo', null],
  [/^Mirror Holo /, 'Mirror Holo', null],
  [/^'Dragon Vault' stamped Mirror Holo /, "'Dragon Vault' stamped Mirror Holo", null],
]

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

/** Parse one promotion-cell line into response rows. */
function variantRows(line) {
  // Pokemon Day stamped promos name the event itself and no product; the stamp is
  // the printing, and the line stays whole.
  if (/^Pokemon Day /.test(line)) {
    return [{ printing: 'Stamped', condition: null, product: line, route: routeFor(line).route }]
  }
  const finish = FINISHES.find(([re]) => re.test(line))
  if (!finish) throw new Error(`no finish label for: ${line}`)
  const [re, printing, condition] = finish
  const body = line.replace(re, '')
  return body.split(' / ').map((part) => {
    const product = part.trim()
    return { printing, condition, product, route: routeFor(product).route }
  })
}

const db = new Database('data/tcglife.db', { readonly: true })
let failed = false
const popRows = []
const dvRows = []
let totalBase = 0
let totalVariant = 0

function parsePage(p) {
  const html = fs.readFileSync(p.saved, 'utf8')
  const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/g)]
    .map((m) => m[0])
    .filter((t) => /Promotion/.test(t))
  const main = new Set()
  const variants = []
  for (const t of tables) {
    for (const rowHtml of [...t.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0])) {
      const cells = [...rowHtml.matchAll(/<td[\s\S]*?<\/td>/g)].map((m) => m[0])
      if (cells.length < 4) continue
      const raw = strip(cells[0])
      const m = raw.match(/^(\d+)\/\d+$/)
      if (!m) continue
      const number = m[1]
      const cell = cells[cells.length - 1]
      const text = strip(cell)
      if (text === 'Promotion') {
        main.add(number)
        continue
      }
      if (!text) continue
      variants.push({ number, cell })
    }
  }
  const plain = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#160;|&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  return { main, variants, plain }
}

for (const p of POP_SETS) {
  const { main, variants, plain } = parsePage(p)
  const byNumber = new Map(db.prepare('SELECT id, number FROM cards WHERE set_id = ?').all(p.setId).map((r) => [r.number, r.id]))
  const missing = [...byNumber.keys()].filter((n) => !main.has(n))
  if (missing.length) {
    console.error(`${p.setId}: cards in the catalogue with no row in the set list: ${missing.join(', ')}`)
    failed = true
    continue
  }
  const sentence = plain.match(/It was released through ([^.]*)\./)
  if (!sentence) {
    console.error(`${p.setId}: no release sentence on the page`)
    failed = true
    continue
  }
  const base = sentence[1].trim()
  const baseRoute = routeFor(base).route
  for (const [number, cardId] of byNumber) {
    popRows.push({
      cardId,
      setId: p.setId,
      promotion: base,
      printing: 'plain',
      route: baseRoute,
      condition: null,
      source: p.page,
    })
    totalBase++
  }
  for (const v of variants) {
    const cardId = byNumber.get(v.number)
    if (!cardId) {
      console.error(`${p.setId}: variant row for number ${v.number}, not in the catalogue`)
      failed = true
      continue
    }
    for (const line of new Set(v.cell.split(/<br\s*\/?>/i).map(strip).filter(Boolean))) {
      let rows
      try {
        rows = variantRows(line)
      } catch (e) {
        console.error(`${p.setId} ${v.number}: ${e.message}`)
        failed = true
        continue
      }
      for (const r of rows) {
        popRows.push({
          cardId,
          setId: p.setId,
          promotion: r.product,
          printing: r.printing,
          route: r.route,
          condition: r.condition,
          source: p.page,
        })
        totalVariant++
      }
    }
  }
}

{
  const p = DV1
  const { main, variants } = parsePage(p)
  const byNumber = new Map(db.prepare('SELECT id, number FROM cards WHERE set_id = ?').all(p.setId).map((r) => [r.number, r.id]))
  const missing = [...byNumber.keys()].filter((n) => !main.has(n))
  if (missing.length) {
    console.error(`${p.setId}: cards in the catalogue with no row in the set list: ${missing.join(', ')}`)
    failed = true
  }
  for (const [number, cardId] of byNumber) {
    dvRows.push({
      cardId,
      promotion: 'Dragon Vault Blisters',
      printing: 'plain',
      route: routeFor('Dragon Vault Blisters').route,
      condition: null,
      source: p.page,
    })
    totalBase++
  }
  for (const v of variants) {
    const cardId = byNumber.get(v.number)
    if (!cardId) {
      console.error(`dv1: variant row for number ${v.number}, not in the catalogue`)
      failed = true
      continue
    }
    for (const line of new Set(v.cell.split(/<br\s*\/?>/i).map(strip).filter(Boolean))) {
      let rows
      try {
        rows = variantRows(line)
      } catch (e) {
        console.error(`dv1 ${v.number}: ${e.message}`)
        failed = true
        continue
      }
      for (const r of rows) {
        dvRows.push({
          cardId,
          promotion: r.product,
          printing: r.printing,
          route: r.route,
          condition: r.condition,
          source: p.page,
        })
        totalVariant++
      }
    }
  }
}

db.close()
if (failed) process.exit(1)

const keyOf = (r) => `${r.cardId}|${r.printing}|${r.route}|${r.promotion}|${r.condition ?? ''}`
const dedupe = (rows) => {
  const seen = new Set()
  return rows.filter((r) => {
    const k = keyOf(r)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}
const popUnique = dedupe(popRows)
const dvUnique = dedupe(dvRows)
const routesOf = (rows) => [...new Set(rows.map((r) => r.route))].sort()

// ---- POP file -------------------------------------------------------------
const popRoutes = routesOf(popUnique)
const popBase = popUnique.filter((r) => r.printing === 'plain').length
const popVariants = popUnique.length - popBase
const popCards = new Set(popUnique.map((r) => r.cardId)).size
const popSources = POP_SETS.map((p) => p.page)

const popHeader = `// GENERATED by tmp/emit-pop-dv-distributions.mjs — rerun the script, never hand-edit.
//
// Where every POP Series card came from: the base card in a POP booster pack, and
// the named holographic versions in the products their own set page names.
//
// Each POP Series page (pop1–pop9) prints two tables: the set list with every card
// number, and an "Additional cards" table whose Promotion column names the
// holographic version and the product it came in. The base card is the non-holo
// card in the 2-card POP booster pack, and every one of the nine pages opens with
// the same release sentence: "It was released through Pokémon Organized Play events
// or affiliated products." That sentence is the base route's source — the route is
// league play, and the page's words are kept in the promotion field.
//
// A holographic version is a different physical printing, not a different way to
// get the card, so it is kept apart from the route in the printing field — the
// finish words the page uses ("Cosmos Holo", "Cracked Ice Reverse Holo", "Mirror
// Holo") — and promotion keeps the product words that follow. A "Staff Crosshatch
// Holo" line is the same Crosshatch finish with condition "staff print". A line
// that names two products with " / " becomes one row per product; a Pokemon Day
// stamped promo keeps the whole line and files the printing as "Stamped".
//
// ${popUnique.length} rows over ${popCards} cards: ${popBase} base rows (printing plain) and ${popVariants} named holographic printings.
// Routes: ${popRoutes.join(', ')}.
//
// Source pages:
${popSources.map((u) => `//   ${u}`).join('\n')}
`

const popBody = `/** Every source page, one per POP Series. */
export const POP_DISTRIBUTION_SOURCES = [
${popSources.map((u) => `  ${q(u)},`).join('\n')}
] as const

export type PopPromoDistribution = {
  /** The catalogue card the promotion handed out. */
  cardId: string
  /** The POP Series set id. */
  setId: string
  /** The page's own words for the card or product, without the finish prefix. */
  promotion: string
  /** The physical printing: 'plain' for the base card, else the page's finish words. */
  printing: string
  /** What a player did to get it, from the closed list in services/acquisitions.ts. */
  route: ${popRoutes.map((r) => `'${r}'`).join(' | ')}
  /** A different physical copy of the same route, e.g. the prerelease staff print. */
  condition: string | null
  /** The set page this row comes from. */
  source: string
}

export const POP_DISTRIBUTIONS: readonly PopPromoDistribution[] = [
${popUnique
  .map(
    (r) =>
      `  { cardId: ${q(r.cardId)}, setId: ${q(r.setId)}, promotion: ${q(r.promotion)}, printing: ${q(r.printing)}, route: '${r.route}', condition: ${q(r.condition)}, source: ${q(r.source)} },`,
  )
  .join('\n')}
]
`

fs.writeFileSync(POP_OUT, `${popHeader}\n${popBody}`)

// ---- Dragon Vault file -----------------------------------------------------
const dvRoutes = routesOf(dvUnique)
const dvBase = dvUnique.filter((r) => r.printing === 'plain').length
const dvVariants = dvUnique.length - dvBase
const dvCards = new Set(dvUnique.map((r) => r.cardId)).size

const dvHeader = `// GENERATED by tmp/emit-pop-dv-distributions.mjs — rerun the script, never hand-edit.
//
// Where every Dragon Vault card came from: the base foil card in the Dragon Vault
// Blisters, and the named variant printings their own set page lists.
//
// The set page says Dragon Vault booster packs "were only made available in the
// Dragon Vault Blisters released on October 5, 2012", so every base card's route is
// the blister and promotion keeps the page's words. The "Additional cards" table
// names separate printings — Cosmos Holo blister and Knock Out Collection cards,
// Crosshatch Holo Regional Championships promos (with a Staff copy), and the
// 'Dragon Vault' stamped Mirror Holo blister cards. A finish is a different
// physical printing, so it is kept in the printing field and never changes the
// route; the Regional Championships rows are tournament prizes.
//
// ${dvUnique.length} rows over ${dvCards} cards: ${dvBase} base rows (printing plain) and ${dvVariants} named variant printings.
// Routes: ${dvRoutes.join(', ')}.
//
// Source: ${DV1.page}
`

const dvBody = `/** Where every row here comes from. */
export const DV1_DISTRIBUTION_SOURCE = ${q(DV1.page)}

export type Dv1PromoDistribution = {
  /** The catalogue card the promotion handed out. */
  cardId: string
  /** The page's own words for the product, without the finish prefix. */
  promotion: string
  /** The physical printing: 'plain' for the base foil card, else the page's finish words. */
  printing: string
  /** What a player did to get it, from the closed list in services/acquisitions.ts. */
  route: ${dvRoutes.map((r) => `'${r}'`).join(' | ')}
  /** A different physical copy of the same route, e.g. the staff print. */
  condition: string | null
}

export const DV1_DISTRIBUTIONS: readonly Dv1PromoDistribution[] = [
${dvUnique
  .map(
    (r) =>
      `  { cardId: ${q(r.cardId)}, promotion: ${q(r.promotion)}, printing: ${q(r.printing)}, route: '${r.route}', condition: ${q(r.condition)} },`,
  )
  .join('\n')}
]
`

fs.writeFileSync(DV1_OUT, `${dvHeader}\n${dvBody}`)

console.log(`${POP_OUT}: ${popUnique.length} rows over ${popCards} cards (${popBase} base + ${popVariants} holo)`)
console.log(`  routes: ${popRoutes.join(', ')}`)
console.log(`${DV1_OUT}: ${dvUnique.length} rows over ${dvCards} cards (${dvBase} base + ${dvVariants} variants)`)
console.log(`  routes: ${dvRoutes.join(', ')}`)
