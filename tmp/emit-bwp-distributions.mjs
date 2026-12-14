// Emits server/catalog/bwp-distributions.ts — the BW Black Star Promos'
// distributions, card by card, from the programme's own Bulbapedia page.
//
// The page's card list has a "Promotion" column for every row, which is the whole
// reason this programme can be recorded per card: it says which tin, blister, box,
// prerelease or tournament handed each promo over. Text below is the page's own
// words; the route is a classification of them into the closed list in
// server/services/acquisitions.ts.
//
// Two rows are deliberately written with no route: BW77 Pikachu and BW78 Raichu are
// marked [Never issued] on that page, so the planned blister never handed them out
// and a route would be a claim the source refuses.
import fs from 'node:fs'
import Database from 'better-sqlite3'

export const PAGE = 'https://bulbapedia.bulbagarden.net/wiki/BW_Black_Star_Promos_(TCG)'

/** number<TAB>promotion1 | promotion2 … — copied from the page, one line per card. */
const TABLE = `
BW01	Sneak-Peek Tins | Unova First Partner Pack
BW02	Sneak-Peek Tins | Unova First Partner Pack
BW03	Sneak-Peek Tins | Unova First Partner Pack
BW004	New Legends Tins
BW005	New Legends Tins
BW06	Black & White Blisters
BW07	Black & White Blisters
BW08	Black & White Blisters
BW09	Victini Box
BW10	Black & White Collector's Album Box
BW11	Emerging Powers Three Pack Blisters
BW12	Emerging Powers Three Pack Blisters
BW13	Emerging Powers Two Pack Blisters
BW14	Black & White booster two-packs
BW15	Black & White booster two-packs
BW16	Black & White booster two-packs
BW17	Black & White Two Pack Blisters
BW18	Emerging Powers Collector's Album Box
BW19	Zoroark-Illusions Collection
BW20	Evolved Battle Action Tins
BW21	Evolved Battle Action Tins
BW22	Evolved Battle Action Tins
BW23	Reshiram Box
BW24	Zekrom Box
BW25	Noble Victories Two Pack Blisters
BW26	Noble Victories Three Pack Blisters
BW27	Noble Victories Three Pack Blisters
BW28	2011 World Championships
BW29	Battle Road Autumn 2011 third place prize | Battle Road Spring 2012 third place prize | Battle Road Autumn 2012 third place prize | Battle Road Spring 2013 third place prize
BW30	Battle Road Autumn 2011 second place prize | Battle Road Spring 2012 second place prize | Battle Road Autumn 2012 second place prize | Battle Road Spring 2013 second place prize
BW31	Battle Road Autumn 2011 first place prize | Battle Road Spring 2012 first place prize | Battle Road Autumn 2012 first place prize | Battle Road Spring 2013 first place prize
BW32	V for Victini Tin
BW33	Next Destinies Three Pack Blisters | Dark Explorers Stage 1 Blisters
BW34	Next Destinies Three Pack Blisters | Dark Explorers Stage 2 Blisters
BW35	Dark Explorers Stage 1 Blisters
BW36	EX Tins
BW37	EX Tins
BW38	EX Tins
BW39	Mewtwo Collection Box
BW40	Dark Explorers Prerelease participation promo | Dark Explorers Prerelease staff promo
BW41	Forces of Nature Collection
BW42	Forces of Nature Collection
BW43	Forces of Nature Collection
BW44	Kyurem Box
BW45	Legendary EX Tins
BW46	Legendary EX Tins
BW47	Legendary EX Tins
BW48	Dragons Exalted Prerelease participation promo | Dragons Exalted Prerelease staff promo
BW49	Dragons Exalted Stage 1 Blisters
BW50	2012 World Championships
BW51	Plasma Storm Prerelease participation promo | Plasma Storm Prerelease staff promo
BW52	Emerging Challenges Box
BW53	Boundaries Crossed Prerelease participation promo | Boundaries Crossed Prerelease staff promo
BW54	Boundaries Crossed Stage 1 Blisters
BW55	Boundaries Crossed Stage 1 Blisters
BW56	Boundaries Crossed Three Pack Blisters
BW57	Boundaries Crossed Three Pack Blisters
BW58	Black Kyurem Box
BW59	White Kyurem Box
BW60	Keldeo Box | Kyurem VS. The Sword of Justice DVD release
BW61	EX Power Tins
BW62	EX Power Tins
BW63	EX Power Tins
BW64	Plasma Storm Stage 1 Blisters | Plasma Storm Rerelease Blisters
BW65	Plasma Storm Stage 1 Blisters
BW66	Plasma Storm Three Pack Blisters | Plasma Storm Rerelease Blisters
BW67	Plasma Storm Three Pack Blisters | Plasma Storm Rerelease Blisters
BW68	EX Power Tins
BW69	EX Power Tins
BW70	Legends of Justice Box
BW71	Legends of Justice Box
BW72	Legends of Justice Box
BW73	Team Plasma Box
BW74	Team Plasma Box
BW75	Plasma Freeze Prerelease participation promo | Plasma Freeze Prerelease staff promo
BW76	Plasma Freeze Single Pack Blisters
BW77	Plasma Freeze Three Pack Blisters
BW78	Plasma Freeze Three Pack Blisters
BW79	Plasma Freeze Three Pack Blisters
BW80	Plasma Freeze Three Pack Blisters | Deoxys Box
BW81	Team Plasma Tins
BW82	Team Plasma Tins
BW83	Team Plasma Tins
BW84	Plasma Blast Prerelease participation promo | Plasma Blast Prerelease staff promo
BW85	Plasma Blast Three Pack Blisters
BW86	Plasma Blast Three Pack Blisters
BW87	Sylveon Collection
BW88	Sylveon Collection
BW89	Sylveon Collection
BW90	Sylveon Collection
BW91	Sylveon Collection
BW92	Sylveon Collection
BW93	Sylveon Collection
BW94	Sylveon Collection
BW95	2013 World Championships
BW96	Legendary Treasures Prerelease participation promo | Legendary Treasures Prerelease staff promo
BW97	Legendary Treasures Three Pack Blisters
BW98	Legendary Treasures Three Pack Blisters
BW99	Red Genesect Collection
BW100	Pokémon League (Fennekin Season; 2013-2014 Cycle) | Battle Arena Decks: Rayquaza vs. Keldeo
BW101	Genesect and the Legend Awakened DVD release
`.trim()

/** The page marks these two [Never issued]: a route would invent a handout. */
export const NEVER_ISSUED = new Set(['BW77', 'BW78'])

/**
 * What a player did to get the card, from the closed list. The order matters:
 * "Three Pack Blisters" must read as a blister before any tin or box word, and a
 * prerelease staff print is still a prerelease, only a different copy of it.
 */
export function routeFor(promotion) {
  if (/Prerelease staff/.test(promotion)) return { route: 'prerelease', condition: 'staff print' }
  if (/Prerelease participation/.test(promotion)) return { route: 'prerelease', condition: null }
  if (/Battle Road|World Championships/.test(promotion)) return { route: 'tournament', condition: null }
  if (/Pokémon League/.test(promotion)) return { route: 'league', condition: null }
  if (/Blisters|booster two-packs/.test(promotion)) return { route: 'blister', condition: null }
  if (/DVD release/.test(promotion)) return { route: 'movie', condition: null }
  if (/Tins?\b|Box|Collection|Battle Arena Decks|First Partner Pack/.test(promotion))
    return { route: 'boxed-set', condition: null }
  throw new Error(`no route for: ${promotion}`)
}

const db = new Database('data/tcglife.db', { readonly: true })
const rows = []
const seen = new Set()
const unclassified = []
for (const line of TABLE.split('\n')) {
  const [number, rest] = line.split('\t')
  if (!number || !rest) throw new Error(`bad row: ${line}`)
  seen.add(number)
  const card = db.prepare("SELECT id FROM cards WHERE set_id = 'bwp' AND number = ?").get(number)
  if (!card) throw new Error(`${number}: no bwp card with that number`)
  for (const promotion of rest.split(' | ').map((p) => p.trim()).filter(Boolean)) {
    if (NEVER_ISSUED.has(number)) continue
    try {
      const { route, condition } = routeFor(promotion)
      rows.push({ cardId: card.id, promotion, route, condition })
    } catch {
      unclassified.push(`${number} ${promotion}`)
    }
  }
}
const catalogue = db.prepare("SELECT number FROM cards WHERE set_id = 'bwp'").all().map((r) => r.number)
db.close()
if (unclassified.length) {
  console.error('unclassified:\n  ' + unclassified.join('\n  '))
  process.exit(1)
}
const missing = catalogue.filter((n) => !seen.has(n))
if (missing.length) {
  console.error('cards with no row in the table:', missing.join(', '))
  process.exit(1)
}
if (seen.size !== catalogue.length) throw new Error(`${seen.size} numbers against ${catalogue.length} cards`)

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
const byRoute = rows.reduce((m, r) => m.set(r.route, (m.get(r.route) ?? 0) + 1), new Map())
const order = [...byRoute.entries()].sort((a, b) => b[1] - a[1])

const header = `// GENERATED by tmp/emit-bwp-distributions.mjs — rerun the script, never hand-edit.
//
// The BW Black Star Promos' distributions, card by card (roadmap 2.0, phase 3.1-3.2).
//
// Bulbapedia's BW promo list prints a "Promotion" column for every row: the tin, the
// blister, the box, the prerelease or the tournament that handed the card over. This
// is the first English programme with a per-card record, so it is the first one to
// carry routes rather than a set-level guess.
//
// The route is a classification of the page's words into the closed list in
// server/services/acquisitions.ts; \`promotion\` keeps the words themselves, so a
// player reads "Plasma Freeze Three Pack Blisters" and the shop knows that is a
// blister. What each route rests on:
//   blister      the page names a blister product (a wrapper line sold sealed)
//   boxed-set    the page names a tin, a box or a collection — a boxed product the
//                line sells, with the promo inside it
//   prerelease   the page says "Prerelease participation promo"; a staff print is the
//                same route with \`condition\` naming the different copy (phase 3.3)
//   tournament   Battle Road placement prizes and World Championships promos: a
//                player placed, or competed, to get one
//   league        the Pokémon League season promo
//   movie         a DVD release of the film the promo ties to
//
// ${rows.length} rows over ${seen.size} cards: ${order.map(([r, n]) => `${r} ${n}`).join(' · ')}.
// One card can carry more than one, and does: BW29-31 were handed out at four Battle
// Roads each, and BW100 came from a League season and a Battle Arena deck.
//
// Two cards make no claim: BW77 Pikachu and BW78 Raichu are marked [Never issued] on
// the same page, so the planned blister never handed them over — the tournament and
// prerelease rows here are what a player actually did, never what was planned.
//
// Source: ${PAGE}
`

const body = `/** Where every row here comes from. */
export const BWP_DISTRIBUTION_SOURCE = ${q(PAGE)}

export type BwpPromoDistribution = {
  /** The catalogue card the promotion handed out. */
  cardId: string
  /** The promotion in Bulbapedia's own words. */
  promotion: string
  /** What a player did to get it, from the closed list in services/acquisitions.ts. */
  route: 'blister' | 'boxed-set' | 'prerelease' | 'tournament' | 'league' | 'movie'
  /** A different physical copy of the same route, e.g. the prerelease staff print. */
  condition: string | null
}

export const BWP_DISTRIBUTIONS: readonly BwpPromoDistribution[] = [
${rows
  .map(
    (r) =>
      `  { cardId: ${q(r.cardId)}, promotion: ${q(r.promotion)}, route: '${r.route}', condition: ${q(r.condition)} },`,
  )
  .join('\n')}
]
`

fs.writeFileSync('server/catalog/bwp-distributions.ts', `${header}\n${body}`)
console.log(`${rows.length} rows over ${seen.size} cards`)
for (const [r, n] of order) console.log(`  ${r.padEnd(12)} ${n}`)
console.log(`  no route      ${NEVER_ISSUED.size} (${[...NEVER_ISSUED].join(', ')})`)
