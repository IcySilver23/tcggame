// Roadmap 2.0, phase 1.1 — the mainland line's perimeter, audited.
//
// `server/catalog/mainland-index.json` is written by `tmp/add-mainland-index.mjs`
// from a crawl of the published tables and one page per set. This asks whether the
// file still says what that crawl found, and whether the line it describes is the
// one the catalogue actually holds:
//
//  1. the document is well formed and every claim in it is a claim — an id, a
//     kind, a date, a sentence, and a url for the kinds that are a page;
//  2. every row cites something, and every citation resolves to a claim either
//     here or in the release file (the release file owns the claims for the sets
//     it already builds, so a page is stated once in the repo, not twice);
//  3. every status says the thing its bucket requires: a catalogued row names
//     real catalogue sets and its count is theirs (or the row explains the
//     difference); a refused row says why the product is not a set; an unbuilt
//     row says what an import still needs;
//  4. the coverage runs both ways — every catalogue set is in the index, and the
//     index's catalogue counts are the catalogue's own card count;
//  5. the perimeter has not quietly moved: the crawl's totals are pinned, so a
//     set cannot enter or leave the line without this failing.
//
// It reads JSON only, so it is fast enough to be a gate step.
//
//   npm run check:mainland
import indexJson from '../server/catalog/mainland-index.json'
import zhJson from '../server/catalog/releases/zh-cn.json'
import type { ReleaseSource } from '../server/catalog/releases/types'

type Row = {
  id: string
  marker: string | null
  markers: string[]
  name: string
  nameZh: string | null
  series: string
  product: string
  released: string
  cards: number | null
  countNote?: string
  countGap?: string
  status: 'catalogued' | 'refused' | 'open'
  catalogueSets?: string[]
  reason?: string
  why?: string
  next?: string
  sources: string[]
}

type Doc = {
  line: string
  label: string
  region: string
  asOf: string
  note: string
  sources: ReleaseSource[]
  sets: Row[]
}

type ReleaseSet = { id: string; total: number; release_date: string; name: string }

const index = indexJson as unknown as Doc
const zh = zhJson as unknown as { line: string; sets: ReleaseSet[]; cards: unknown[]; sources?: ReleaseSource[] }

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}
const info = (label: string) => console.log(`  .. ${label}`)

const KINDS = new Set(['page', 'list', 'scan', 'spec-sheet', 'market', 'image', 'internal'])
const LINKED_KINDS = new Set(['page', 'list', 'scan', 'image'])
const UNLINKED_OK = new Set(['spec-sheet', 'market', 'internal'])
const ISO = /^\d{4}-\d{2}-\d{2}$/
const PRODUCTS = new Set(['main', 'booster-deck', 'starter-deck', 'gem-pack', 'theme-pack', 'happy-set', 'sub-series'])
const SERIES = new Set(['Sun & Moon', 'Sword & Shield', 'Scarlet & Violet'])
const STATUSES = new Set(['catalogued', 'refused', 'open'])
const REASONS = new Set(['randomised-deck', 'deck-kit', 'no-printed-rarity'])

const rows = index.sets
const byId = new Map<string, ReleaseSource>()
for (const s of [...(index.sources ?? []), ...(zh.sources ?? [])]) byId.set(s.id, s)
const catalogue = new Map(zh.sets.map((s) => [s.id, s]))
const normalDate = (d: string) => d.replace(/\//g, '-')

console.log(`\n[${index.line}] the mainland index: ${rows.length} row(s), ${(index.sources ?? []).length} claim(s) of its own`)

// 1. the document and its claims
console.log('\n1. the document is well formed')
check(index.line === 'zh-CN', 'the index is the Chinese line')
check(index.region === 'CN', 'the index states its region (CN)')
check(ISO.test(index.asOf), `the index states the date it was read (${index.asOf})`)
check((index.note ?? '').length > 400, 'the index explains its scope, its counts and its three statuses')
const sources = index.sources ?? []
check(sources.length > 0, `${sources.length} claim(s) of its own, beside the release file's`)
const dupes = sources.map((s) => s.id).filter((id, i, all) => all.indexOf(id) !== i)
check(dupes.length === 0, `claim ids unique${dupes.length ? ` (${dupes.join(', ')})` : ''}`)
const shadowed = sources.filter((s) => (zh.sources ?? []).some((z) => z.id === s.id)).map((s) => s.id)
check(shadowed.length === 0, `no claim duplicates a release-file id${shadowed.length ? ` (${shadowed.join(', ')})` : ''}`)
check(sources.every((s) => KINDS.has(s.kind)), 'every claim has a known kind')
check(sources.every((s) => ISO.test(s.fetched)), 'every claim states the date it was read')
check(sources.every((s) => typeof s.proves === 'string' && s.proves.length >= 40), 'every claim says what it proves')
const unlinked = sources.filter((s) => s.url === null && !UNLINKED_OK.has(s.kind)).map((s) => s.id)
check(unlinked.length === 0, `no page or list is a claim with no link${unlinked.length ? ` (${unlinked.join(', ')})` : ''}`)
const badUrl = sources.filter((s) => s.url !== null && !/^https:\/\/\S+$/.test(s.url)).map((s) => s.id)
check(badUrl.length === 0, 'every url is https')

// The promo programmes are rows too: they cite the page that lists them.
type PromoRow = {
  id: string
  name: string
  mark: string
  cards: number
  first: string
  last: string
  missing: string[]
  programmes: number
  unstated: number
  sources: string[]
}
const promos = (index as unknown as { promos?: PromoRow[] }).promos ?? []

// 2. every row cites, and every citation resolves
console.log('\n2. every row rests on a claim')
const badRows: string[] = []
const unknown: string[] = []
const cited = new Set<string>()
for (const r of [...rows, ...promos]) {
  if (!r.sources || r.sources.length === 0) badRows.push(r.id)
  for (const id of r.sources ?? []) {
    cited.add(id)
    if (!byId.has(id)) unknown.push(`${r.id}->${id}`)
  }
}
check(badRows.length === 0, `every row cites a claim${badRows.length ? ` (${badRows.join(', ')})` : ''}`)
check(unknown.length === 0, `every citation resolves here or in the release file${unknown.length ? ` (${unknown.join(', ')})` : ''}`)
const dead = [...(index.sources ?? []).map((s) => s.id)].filter((id) => !cited.has(id))
check(dead.length === 0, `every claim is cited by a row${dead.length ? ` (${dead.join(', ')})` : ''}`)

// 3. the rows themselves, and what each status has to say
console.log('\n3. the rows, and what each status owes')
const ids = rows.map((r) => r.id)
const dupIds = ids.filter((id, i, all) => all.indexOf(id) !== i)
check(dupIds.length === 0, `row ids unique${dupIds.length ? ` (${dupIds.join(', ')})` : ''}`)
const markers = rows.flatMap((r) => (r.marker ? [r.marker, ...r.markers] : r.markers))
const dupMarks = markers.filter((m, i, all) => all.indexOf(m) !== i)
check(dupMarks.length === 0, `printed marks unique across rows${dupMarks.length ? ` (${dupMarks.join(', ')})` : ''}`)
const badShape = rows
  .filter(
    (r) =>
      !r.name ||
      (r.nameZh !== null && typeof r.nameZh !== 'string') ||
      !SERIES.has(r.series) ||
      !PRODUCTS.has(r.product) ||
      !ISO.test(r.released) ||
      !STATUSES.has(r.status) ||
      (r.cards !== null && !(Number.isInteger(r.cards) && r.cards > 0)),
  )
  .map((r) => r.id)
check(badShape.length === 0, `every row is a named set with a series, product, date and count${badShape.length ? ` (${badShape.join(', ')})` : ''}`)

const catalogued = rows.filter((r) => r.status === 'catalogued')
const refused = rows.filter((r) => r.status === 'refused')
const open = rows.filter((r) => r.status === 'open')

const badSets: string[] = []
const badCount: string[] = []
const gaps: string[] = []
for (const r of catalogued) {
  const sets = (r.catalogueSets ?? []).map((id) => catalogue.get(id))
  if (sets.length === 0 || sets.some((s) => !s)) {
    badSets.push(r.id)
    continue
  }
  const sum = sets.reduce((n, s) => n + (s as ReleaseSet).total, 0)
  if (r.countGap) {
    gaps.push(`${r.id}: index ${r.cards}, catalogue ${sum}`)
    if (r.countGap.length < 40) badCount.push(`${r.id} (gap unstated)`)
  } else if (r.cards !== sum) {
    badCount.push(`${r.id} (index ${r.cards}, catalogue ${sum})`)
  }
}
check(badSets.length === 0, `every catalogued row names real catalogue sets${badSets.length ? ` (${badSets.join(', ')})` : ''}`)
check(
  badCount.length === 0,
  `every catalogued row's count is its catalogue's${badCount.length ? ` (${badCount.join(', ')})` : ''}`,
)
for (const g of gaps) info(`stated gap — ${g}`)

const badRefusals = refused.filter((r) => !r.reason || !REASONS.has(r.reason) || (r.why ?? '').length < 40).map((r) => r.id)
check(badRefusals.length === 0, `every refused row says which bar refused it, in a sentence${badRefusals.length ? ` (${badRefusals.join(', ')})` : ''}`)
const badOpen = open.filter((r) => (r.next ?? '').length < 40).map((r) => r.id)
check(badOpen.length === 0, `every unbuilt row says what an import still needs${badOpen.length ? ` (${badOpen.join(', ')})` : ''}`)
const mislabelled = open.filter((r) => !PRODUCTS.has(r.product) || r.product === 'sub-series').map((r) => r.id)
check(mislabelled.length === 0, `no sub-series or unknown product is left unbuilt${mislabelled.length ? ` (${mislabelled.join(', ')})` : ''}`)

// A catalogued row's date is the published one; where the catalogue records a
// different day, say so rather than pick a side inside an audit.
for (const r of catalogued) {
  for (const id of r.catalogueSets ?? []) {
    const s = catalogue.get(id)
    if (!s) continue
    if (normalDate(s.release_date) !== r.released) {
      info(`date — ${r.id}: index ${r.released}, catalogue ${normalDate(s.release_date)} (${id})`)
    }
  }
}

// 4. coverage runs both ways
console.log('\n4. the index and the catalogue describe the same line')
const placed = new Map<string, string>()
for (const r of catalogued) for (const id of r.catalogueSets ?? []) placed.set(id, r.id)
const orphans = [...catalogue.keys()].filter((id) => !placed.has(id))
check(orphans.length === 0, `every one of the catalogue's ${catalogue.size} set(s) is in the index${orphans.length ? ` (${orphans.join(', ')})` : ''}`)
const doubled = [...placed.entries()].filter(([id], i, all) => all.filter(([other]) => other === id).length > 1)
check(doubled.length === 0, 'no catalogue set is claimed by two rows')
const cataloguedCards = catalogued.reduce((n, r) => n + (r.catalogueSets ?? []).reduce((m, id) => m + (catalogue.get(id)?.total ?? 0), 0), 0)
check(
  cataloguedCards === zh.cards.length,
  `the catalogued rows count the release file's cards (${cataloguedCards} = ${zh.cards.length})`,
)

// 5. the perimeter, pinned
console.log('\n5. the perimeter the crawl measured')
const counted = rows.filter((r) => r.cards !== null)
const published = counted.reduce((n, r) => n + (r.cards ?? 0), 0)
check(rows.length === 50, `${rows.length} published set(s) and product(s) on the line (50)`)
check(catalogued.length === 26, `${catalogued.length} in the catalogue (26)`)
check(refused.length === 13, `${refused.length} refused as not-a-set (13)`)
check(open.length === 11, `${open.length} unbuilt (11)`)
check(counted.length === 40, `${counted.length} row(s) with a published count (40)`)
check(published === 8510, `${published} published card(s) across those rows (8510)`)
check(
  published > cataloguedCards,
  `the line is unfinished: ${cataloguedCards} cards in, ${published - cataloguedCards} published but not built`,
)
const pct = ((cataloguedCards / published) * 100).toFixed(1)
console.log(`\n       ${cataloguedCards} / ${published} published cards are in the catalogue (${pct}%)`)
const byReason = [...REASONS].map((r) => `${r}: ${refused.filter((x) => x.reason === r).length}`)
console.log(`       refused by ${byReason.join(', ')}`)
const noCount = rows.filter((r) => r.cards === null).map((r) => r.id)
console.log(`       ${noCount.length} row(s) print no count: ${noCount.join(', ')}`)

// 6. the promo programmes — measured, not seeded
console.log('\n6. the promo programmes, measured and not seeded')
check(promos.length === 2, `${promos.length} promo programme(s) on the line (2)`)
const PROMO_EXPECT = [
  { id: 'svp-sctcg', cards: 495, first: '001/SV-P', last: '496/SV-P', missing: 1, programmes: 85, unstated: 10 },
  { id: 'sp-sctcg', cards: 220, first: '001/S-P', last: '220/S-P', missing: 0, programmes: 45, unstated: 33 },
]
for (const e of PROMO_EXPECT) {
  const p = promos.find((x) => x.id === e.id)
  check(
    !!p &&
      p.cards === e.cards &&
      p.first === e.first &&
      p.last === e.last &&
      (p.missing ?? []).length === e.missing &&
      p.programmes === e.programmes &&
      p.unstated === e.unstated,
    `${e.id}: ${e.cards} cards, ${e.first}..${e.last}, ${e.programmes} named promotion(s), ${e.unstated} naming none`,
  )
}
const promoTotal = promos.reduce((n, p) => n + p.cards, 0)
check(promoTotal === 715, `${promoTotal} promo card(s) measured (715)`)
check(promos.every((p) => !catalogue.has(p.id)), 'no promo programme is a catalogue set')
const promoClaims = promos.flatMap((p) => p.sources ?? [])
check(
  promoClaims.length === promos.length &&
    promoClaims.every((id) => byId.get(id)?.kind === 'page' && /^https:\/\/\S+$/.test(byId.get(id)?.url ?? '')),
  'every promo programme cites the page that lists it, one claim each',
)
check(/promos\b/.test(index.note ?? ''), 'the index says what the promo rows are — and are not')

console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
