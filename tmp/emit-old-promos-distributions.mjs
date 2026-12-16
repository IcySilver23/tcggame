// Emits server/catalog/{svp,basep,np,dpp,hsp}-distributions.ts — the Scarlet &
// Violet, Wizards, Nintendo, DP and HGSS Black Star Promos' distributions, card by
// card, from each programme's own Bulbapedia page.
//
// Every one of those pages prints a "Promotion" column behind every row of its card
// list, like the BW, XY, SM and SWSH lists. This script reads the pages saved in
// tmp/ (a browser fetch of each page), takes each row's promotion cell, splits it
// on <br> — the page puts one promotion per line — and classifies each line into
// the closed route list in server/services/acquisitions.ts.
//
// Nothing here is typed by hand: a promotion the rules below cannot place stops the
// script instead of being routed by guess.
import fs from 'node:fs'
import Database from 'better-sqlite3'

export const PROGRAMS = [
  {
    setId: 'svp',
    saved: 'tmp/svp.html',
    number: /^\d+$/,
    norm: (s) => s.replace(/^0+(?=\d)/, ''),
    page: 'https://bulbapedia.bulbagarden.net/wiki/SVP_Black_Star_Promos_(TCG)',
    out: 'server/catalog/svp-distributions.ts',
    script: 'tmp/emit-old-promos-distributions.mjs',
    label: 'Scarlet & Violet Black Star Promos',
    constName: 'SVP_DISTRIBUTIONS',
    sourceName: 'SVP_DISTRIBUTION_SOURCE',
    typeName: 'SvpPromoDistribution',
    example: '151 cards came from a poster collection, a blister, an ETB and an ultra-premium collection',
  },
  {
    setId: 'basep',
    saved: 'tmp/wizp.html',
    number: /^\d+$/,
    norm: (s) => s,
    page: 'https://bulbapedia.bulbagarden.net/wiki/Wizards_Black_Star_Promos_(TCG)',
    out: 'server/catalog/basep-distributions.ts',
    script: 'tmp/emit-old-promos-distributions.mjs',
    label: 'Wizards Black Star Promos',
    constName: 'BASEP_DISTRIBUTIONS',
    sourceName: 'BASEP_DISTRIBUTION_SOURCE',
    typeName: 'BasepPromoDistribution',
    example: 'Mewtwo Strikes Back gave one card to a cinema audience, a home video release and Nintendo Power',
  },
  {
    setId: 'np',
    saved: 'tmp/np.html',
    number: /^\d+$/,
    norm: (s) => s.replace(/^0+(?=\d)/, ''),
    page: 'https://bulbapedia.bulbagarden.net/wiki/Nintendo_Black_Star_Promos_(TCG)',
    out: 'server/catalog/np-distributions.ts',
    script: 'tmp/emit-old-promos-distributions.mjs',
    label: 'Nintendo Black Star Promos',
    constName: 'NP_DISTRIBUTIONS',
    sourceName: 'NP_DISTRIBUTION_SOURCE',
    typeName: 'NpPromoDistribution',
    example: 'an EX Series card came from a tin, a value pack and a value box',
  },
  {
    setId: 'dpp',
    saved: 'tmp/dpp.html',
    number: /^DP\d+$/,
    norm: (s) => s,
    page: 'https://bulbapedia.bulbagarden.net/wiki/DP_Black_Star_Promos_(TCG)',
    out: 'server/catalog/dpp-distributions.ts',
    script: 'tmp/emit-old-promos-distributions.mjs',
    label: 'DP Black Star Promos',
    constName: 'DPP_DISTRIBUTIONS',
    sourceName: 'DPP_DISTRIBUTION_SOURCE',
    typeName: 'DppPromoDistribution',
    example: 'DP01 came from a Diamond & Pearl Three Pack Blister',
  },
  {
    setId: 'hsp',
    saved: 'tmp/hgssp.html',
    number: /^HGSS\d+$/,
    norm: (s) => s,
    page: 'https://bulbapedia.bulbagarden.net/wiki/HGSS_Black_Star_Promos_(TCG)',
    out: 'server/catalog/hsp-distributions.ts',
    script: 'tmp/emit-old-promos-distributions.mjs',
    label: 'HGSS Black Star Promos',
    constName: 'HSP_DISTRIBUTIONS',
    sourceName: 'HSP_DISTRIBUTION_SOURCE',
    typeName: 'HspPromoDistribution',
    example: 'HGSS01 came from a poster pack and a knock out collection',
  },
  {
    setId: 'mep',
    saved: 'tmp/mep.html',
    number: /^(\d{3}|Museum)$/,
    norm: (s) => s,
    page: 'https://bulbapedia.bulbagarden.net/wiki/MEP_Black_Star_Promos_(TCG)',
    out: 'server/catalog/mep-distributions.ts',
    script: 'tmp/emit-old-promos-distributions.mjs',
    label: 'MEP Black Star Promos',
    constName: 'MEP_DISTRIBUTIONS',
    sourceName: 'MEP_DISTRIBUTION_SOURCE',
    typeName: 'MepPromoDistribution',
    example: 'MEP 001 came from a Build & Battle Box and a prerelease staff promo',
    allowMissing: [],
  },
]

/**
 * A line the page prints that names no hand-out a player could act on. None of the
 * Wizards, Nintendo, DP or HGSS pages need one; the SVP page names a programme and
 * a kit sent to shops.
 */
const NO_ROUTE = [
  '"Professor Program" Stamped Professor Program Promos 2026',
  'Paradox Rift marketing kit',
]
/** Lines whose route comes from the cards' own pages, in another module. */
const HANDLED_ELSEWHERE = new Set(['Pokémon Trading Card Game Illustration Contest 2024'])

/** A printing the catalogue does not hold: these pages list it beside the English card. */
const OTHER_LANGUAGE = /\(Portuguese only\)|Portuguese-exclusive|Latin American Spanish only|French only/
const UNLISTED = ['Museum']

/**
 * What a player did to get the card, from the closed list. Order matters: a
 * prerelease staff print is a different copy of the prerelease route, a purchase
 * campaign or a cereal mini pack is a gift with purchase before any product word
 * inside it is read, a movie release is a movie before "Home video" could be read
 * as a box, and a magazine is a magazine before "Player's Guide" could be read as
 * a boxed product.
 */
export function routeFor(promotion) {
  if (/Prerelease staff promo/.test(promotion)) return { route: 'prerelease', condition: 'staff print' }
  if (/attendance reward/.test(promotion)) return { route: 'league', condition: null }
  if (/winner reward/.test(promotion)) return { route: 'tournament', condition: null }
  if (/Prerelease participation promo/.test(promotion)) return { route: 'prerelease', condition: 'participation print' }
  if (/Build & Battle Box/.test(promotion)) return { route: 'prerelease', condition: null }
  if (/World Championships|POP Tournaments|Ruby & Sapphire Challenge|Stadium Challenge|Regional Championships/.test(promotion))
    return { route: 'tournament', condition: null }
  if (/Asia Championship/.test(promotion)) return { route: 'tournament', condition: null }
  if (/[Gg]ift with purchase|gift with merchandise purchase|purchase campaign|Mini Packs/.test(promotion))
    return { route: 'gift-with-purchase', condition: null }
  if (/Pokémon League|e-League|attendance reward|Play! Pokémon|Championship Reward Scheme/.test(promotion))
    return { route: 'league', condition: null }
  if (/theatrical release|Home video release|DVD release|DVD Exclusive|DVD insert/.test(promotion))
    return { route: 'movie', condition: null }
  if (/Nintendo Power|Magazine|Player's Guide/.test(promotion)) return { route: 'magazine', condition: null }
  if (/Pokémon Center New York|Journey Across America|Target snack bar|Van Gogh|Launch Event|midnight launch|In-store|Game On!|Pokémon RUN|Pokemon Day/i.test(promotion))
    return { route: 'store-event', condition: null }
  if (/Blisters?\b/.test(promotion)) return { route: 'blister', condition: null }
  if (/Elite Trainer Box/.test(promotion)) return { route: 'etb', condition: null }
  if (
    /Tins?\b|Box|Collection|Collector Chest|Adventure Chest|Case File|Launch Kit|Launch Display|Deck|Trainer Kit|Toolkit|Battle Academy|First Partner Pack|Poster Pack|Value Pack|Value Box|Gift Set|Trainer's Challenge Set|Power Pack|Gift Pack|\bSet\b|Nintendo 64 Bundle|\(Game Boy\)|Soundtrack/i.test(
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
    .find((x) => /Promotion/.test(x))
  if (!table) {
    console.error(`${p.setId}: no promotion table in the saved page`)
    failed = true
    continue
  }

  const rows = []
  const refused = []
  const otherLanguage = []
  const unclassified = []
  const seen = new Set()
  for (const rowHtml of [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0])) {
    const cells = [...rowHtml.matchAll(/<td[\s\S]*?<\/td>/g)].map((m) => m[0])
    if (cells.length < 3) continue
    let raw = strip(cells[0])
    // The Museum card's number cell prints a dash; its row names it instead.
    if (p.setId === 'mep' && /Pikachu_at_the_Museum/.test(rowHtml)) raw = 'Museum'
    if (!raw || !p.number.test(raw)) continue
    const number = p.norm(raw)
    if (seen.has(number)) continue
    seen.add(number)
    const cell = cells[cells.length - 1]
    if (/<i[^>]*>\s*Unreleased\s*<\/i>/i.test(cell)) {
      refused.push({ number, promotion: 'Unreleased' })
      continue
    }
    const promotions = [...new Set(cell.split(/<br\s*\/?>/i).map(strip).filter(Boolean))]
    for (const promotion of promotions) {
      if (OTHER_LANGUAGE.test(promotion)) {
        otherLanguage.push(`${number} ${promotion}`)
        continue
      }
      if (HANDLED_ELSEWHERE.has(promotion)) continue
      if (NO_ROUTE.includes(promotion)) {
        refused.push({ number, promotion })
        continue
      }
      try {
        const finish = promotion.match(/^Pixel Cosmos Holo\s+(.*)$/)
        const promoText = finish ? finish[1] : promotion
        const { route, condition } = routeFor(promoText)
        rows.push({ number, promotion: promoText, route, condition, printing: finish ? 'Pixel Cosmos Holo' : 'plain' })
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
  // Cards the release line adds before boot (missing numbered promos) also resolve.
  const release = JSON.parse(fs.readFileSync('server/catalog/releases/en.json', 'utf8'))
  for (const c of release.cards) if (c.set_id === p.setId && !byNumber.has(c.number)) byNumber.set(c.number, c.id)
  const idFor = (number) => byNumber.get(number)
  const onPage = new Set([...rows.map((r) => r.number), ...refused.map((r) => r.number), ...seen])
  const allowMissing = p.allowMissing ?? UNLISTED
  const missing = [...byNumber.keys()].filter((n) => !onPage.has(n) && !allowMissing.includes(n))
  const unlisted = [...byNumber.keys()].filter((n) => !onPage.has(n) && allowMissing.includes(n))
  const offCatalogue = [...seen].filter((n) => !idFor(n))
  if (missing.length) {
    console.error(`${p.setId}: cards in the catalogue with no row on the page: ${missing.join(', ')}`)
    failed = true
    continue
  }

  const out = []
  for (const r of rows) {
    const cardId = idFor(r.number)
    if (!cardId) continue
    out.push({ cardId, promotion: r.promotion, route: r.route, condition: r.condition, printing: r.printing })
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
// That page prints a "Promotion" column for every row of its card list, like the BW,
// XY, SM and SWSH lists, so each row here is the page's statement rather than a
// reconstruction. The route is a classification of the page's words into the closed
// list in server/services/acquisitions.ts; \`promotion\` keeps the words themselves.
// What each route rests on:
//   boxed-set          the page names a tin, a box, a collection, a deck, a kit, a
//                      value pack, a poster pack or another product sold with the
//                      promo in it
//   blister            the page names a blister, single, two or three pack
//   prerelease         the page names a Build & Battle Box, or a prerelease
//                      participation or staff promo
//   etb                the page names an Elite Trainer Box
//   gift-with-purchase the page says "gift with purchase" or "purchase campaign",
//                      or names a cereal mini pack
//   league             a Pokémon League, e-League, Play! Pokémon or Gym attendance reward
//   tournament         a World Championships, POP tournament, Challenge or Asia
//                      Championship Series promo
//   movie              a theatrical, home video, DVD or Blu-Ray release
//   magazine           a magazine or book insert, e.g. Nintendo Power or a player's guide
//   store-event        a store's own promotion, a store opening or a tour event
//
// ${out.length} rows over ${cards} cards: ${order.map(([r, n]) => `${r} ${n}`).join(' · ')}.
// One card can carry more than one, and does: ${p.example}.
//
// ${refusedRows.length} row(s) over ${refusedCards} card(s) carry no route${refusedByLine.length ? `: ${refusedByLine.map((x) => `"${x}"`).join(', ')}` : ''}.
${otherLanguage.length ? `// ${otherLanguage.length} line(s) name another language's printing and are left out, because this catalogue holds the English cards.\n//\n` : ''}// The page also lists ${offCatalogue.length} number(s) this catalogue does not hold (${offCatalogue.join(', ')}); they are skipped.
${unlisted.length ? `// ${unlisted.length} catalogued card(s) are not on this page and make no claim: ${unlisted.join(', ')}.\n//\n` : ''}//
${p.setId === 'svp' ? `// Rows the page names only by a contest are routed by tmp/emit-illustration-contest.mjs\n// from the cards' own pages.\n//\n` : ''}// Source: ${p.page}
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
  /** The physical printing, where the page names a finish, else 'plain'. */
  printing?: string
}

export const ${p.constName}: readonly ${p.typeName}[] = [
${out
  .map(
    (r) =>
      `  { cardId: ${q(r.cardId)}, promotion: ${q(r.promotion)}, route: '${r.route}', condition: ${q(r.condition)}${r.printing && r.printing !== 'plain' ? `, printing: ${q(r.printing)}` : ''} },`,
  )
  .join('\n')}
]
`

  fs.writeFileSync(p.out, `${header}\n${body}`)
  console.log(`${p.out}: ${out.length} rows over ${cards} cards, ${refusedRows.length} refused rows`)
  for (const [r, n] of order) console.log(`  ${r.padEnd(18)} ${n}`)
  if (refusedRows.length) console.log(`  no route           ${refusedRows.length} (${refusedByLine.join(' · ')})`)
  if (otherLanguage.length) console.log(`  other language     ${otherLanguage.length}`)
  if (offCatalogue.length) console.log(`  not catalogued     ${offCatalogue.length} card(s): ${offCatalogue.join(', ')}`)
}

db.close()
if (failed) process.exit(1)
