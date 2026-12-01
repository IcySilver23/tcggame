// Prove one imported mainland Scarlet & Violet set really is the wrapper its publisher
// describes, that every card wears its own scan, and that the shop's number is made of
// the two things it is supposed to be made of.
//
//   npx tsx tmp/check-cn-set.ts csv1
//
// Runs against a COPY of the save, because applying the regional release writes sets,
// cards, products and pull tables and rolling packs records pulls. The expectations come
// from tmp/cn-sets.mjs, the release file and the mutation tables — not from constants
// repeated here. One section deliberately reads the real save: the stored prices must be
// the file's, or the shop is pricing a set from a solve that has since moved.
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { CN_SETS, LINE_NOTE, LINE_ODDS } from './cn-sets.mjs'
import { copySave } from './save-copy.mjs'

const setId = process.argv[2]
const cfg = CN_SETS[setId]
if (!cfg) throw new Error(`unknown set ${setId}; try ${Object.keys(CN_SETS).join(', ')}`)

const HOME = path.resolve(`tmp/${setId}-home`)
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
// SQLite takes the copy (tmp/save-copy.mjs): one consistent snapshot with the WAL
// folded in, so a dev server writing while the gate runs cannot leave this home with a
// main file from one moment and a WAL from another.
if (fs.existsSync(path.join('data', 'tcglife.db'))) copySave(path.join('data', 'tcglife.db'), path.join(HOME, 'data', 'tcglife.db'))
process.env.TCGLIFE_HOME = HOME

const { db } = await import('../server/lib/db')
const odds = await import('../server/services/packodds')
const packs = await import('../server/services/packs')
const sealed = await import('../server/services/sealed')
const localcatalog = await import('../server/services/localcatalog')
const regimes = await import('../server/services/regimes')

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  ok ? pass++ : fail++
}

// The save may already carry the set: the game applies the regional release at boot, and a
// second apply keeps the prices already on record rather than rewriting them. Clear it in
// this copy so the check measures the release file as it stands now.
db.pragma('foreign_keys = OFF')
db.prepare(`DELETE FROM pack_product_cards WHERE pack_product_id IN (SELECT id FROM pack_products WHERE set_id = ?)`).run(setId)
db.prepare(`DELETE FROM price_records WHERE card_id LIKE ?`).run(`${setId}-%`)
db.prepare(`DELETE FROM cards WHERE set_id = ?`).run(setId)
db.prepare(`DELETE FROM pack_products WHERE set_id = ?`).run(setId)
db.prepare(`DELETE FROM sets WHERE id = ?`).run(setId)
db.prepare(`DELETE FROM meta WHERE key IN ('catalog:regionalReleases', 'catalog:release:zh-CN')`).run()
db.pragma('foreign_keys = ON')

const releaseNote = JSON.parse(fs.readFileSync('server/catalog/releases/zh-cn.json', 'utf8')) as {
  note?: string
  cards?: { id: string; set_id: string; price?: { market: number; variant: string } }[]
}
const release = localcatalog.applyReleaseLine('zh-CN')!
console.log(`applied: ${release.applied} (${release.sets} sets, ${release.cards} cards) — ${release.reason ?? 'loaded'}`)
sealed.ensureFullCatalog()

console.log('\n1. the set is in the catalogue as printed')
const set = db.prepare('SELECT name, printed_total, total, release_date FROM sets WHERE id = ?').get(setId) as
  | { name: string; printed_total: number; total: number; release_date: string }
  | undefined
const cards = (db.prepare('SELECT COUNT(*) AS n FROM cards WHERE set_id = ?').get(setId) as { n: number }).n
check(
  `${cfg.cardCount} cards over a printed ${cfg.printedTotal}`,
  cards === cfg.cardCount && set?.printed_total === cfg.printedTotal && set?.total === cfg.cardCount,
  `${cards} cards, printed ${set?.printed_total}`,
)
check('the set carries its release date', set?.release_date === cfg.released, set?.release_date ?? 'missing')
const byRarity = db.prepare('SELECT rarity, COUNT(*) n FROM cards WHERE set_id = ? GROUP BY rarity').all(setId) as { rarity: string; n: number }[]
const counts = Object.fromEntries(byRarity.map((r) => [r.rarity, r.n]))
check(
  `the printed rarity counts survive the import (${Object.values(cfg.histogram).join('/')})`,
  Object.entries(cfg.histogram).every(([rarity, n]) => counts[rarity] === n),
  JSON.stringify(counts),
)

console.log('\n1b. the shared note carries this set once')
// The note is one prose block for the whole line, and an emitter that rewords a paragraph
// it cannot recognise appends a second copy rather than replacing it — which is how Vivid
// Portrayals ended up told twice. Each paragraph of this set's block, exactly once.
const noteParagraphs = (releaseNote.note ?? '').split('\n\n')
const noteDupes = cfg.note.filter((p: string) => noteParagraphs.filter((q: string) => q === p).length !== 1)
check(
  `all ${cfg.note.length} of its paragraphs appear once in the shared note`,
  noteDupes.length === 0,
  noteDupes.length ? `${noteDupes.length} missing or repeated` : `${noteParagraphs.length} paragraphs`,
)
// The line-wide block is inserted by the emitter on a text match, so a reworded
// paragraph is the one way it can be appended a second time. It is stated once: every
// one of its paragraphs, exactly once, in every set's check.
const lineDupes = LINE_NOTE.filter((p: string) => noteParagraphs.filter((q: string) => q === p).length !== 1)
check(
  `the line's ${LINE_NOTE.length} shared paragraphs appear once, not per set`,
  lineDupes.length === 0,
  lineDupes.length ? `${lineDupes.length} missing or repeated` : 'stated once',
)

console.log("\n1c. the save stores the release file's prices, in every set it prices")
// The release loader seeds a price once and never overwrites it, so a save that booted the
// line before the reprice solved it keeps the earlier tier — which is how 0.94.55 shipped
// a pack reading above its sticker while this file said $1.20. Chinese sets have no
// external price feed, so the file is the price authority and any gap is a stale save.
//
// The comparison is over EVERY set the file prices, not just the one under test: the same
// loader owns all of them, so a run of this check for one set is also the gate's proof
// that no other Chinese set in the save was left on a previous emit's numbers. Read the
// real save, not this copy: the copy had its prices deleted a moment ago.
type SetDrift = { setId: string; cards: number; rows: number; stale: number; missing: number; worst: string; worstDelta: number }
const drift: SetDrift[] = []
const pricedBySet = new Map<string, Map<string, number>>()
for (const c of (releaseNote.cards ?? []).filter((c) => c.price)) {
  const key = `${c.id}|${c.price!.variant}`
  if (!pricedBySet.has(c.set_id)) pricedBySet.set(c.set_id, new Map())
  pricedBySet.get(c.set_id)!.set(key, c.price!.market)
}
if (fs.existsSync(path.join('data', 'tcglife.db'))) {
  const save = new Database(path.join('data', 'tcglife.db'), { readonly: true })
  const rows = save
    .prepare(`SELECT card_id, variant, market FROM price_records WHERE kind = 'tcgplayer'`)
    .all() as { card_id: string; variant: string; market: number }[]
  // A prefix is only a set once the file prices it, so this cannot mistake a card id that
  // happens to start with a set's name for a row of that set.
  const bySetRows = new Map<string, { card_id: string; variant: string; market: number }[]>()
  for (const row of rows) {
    for (const set of pricedBySet.keys()) {
      if (!row.card_id.startsWith(`${set}-`)) continue
      if (!bySetRows.has(set)) bySetRows.set(set, [])
      bySetRows.get(set)!.push(row)
      break
    }
  }
  const carried = new Map(
    (save.prepare('SELECT set_id, COUNT(*) AS n FROM cards GROUP BY set_id').all() as { set_id: string; n: number }[]).map(
      (r) => [r.set_id, r.n],
    ),
  )
  save.close()
  for (const [set, wanted] of pricedBySet) {
    const setRows = bySetRows.get(set) ?? []
    const seen = new Set<string>()
    const d: SetDrift = { setId: set, cards: wanted.size, rows: setRows.length, stale: 0, missing: 0, worst: '', worstDelta: 0 }
    for (const row of setRows) {
      const key = `${row.card_id}|${row.variant}`
      seen.add(key)
      const market = wanted.get(key)
      if (market === undefined || Math.abs(market - row.market) < 1e-6) continue
      d.stale++
      if (Math.abs(market - row.market) > d.worstDelta) {
        d.worstDelta = Math.abs(market - row.market)
        d.worst = `${row.card_id} reads $${row.market}, the file says $${market}`
      }
    }
    // Only a card the save carries can be missing a row the refresh would insert.
    if (carried.get(set)) for (const key of wanted.keys()) if (!seen.has(key)) d.missing++
    drift.push(d)
  }
}
const drifted = drift.filter((d) => d.stale || d.missing)
const totalCards = drift.reduce((a, d) => a + d.cards, 0)
const unseeded = drift.filter((d) => !d.rows)
check(
  "the save stores the release file's prices, in all " + pricedBySet.size + " set(s) it prices",
  drifted.length === 0,
  drifted.length
    ? `${drifted.length}/${pricedBySet.size} set(s) drift: ${drifted
        .slice(0, 6)
        .map((d) => `${d.setId} ${d.rows - d.stale}/${d.rows}${d.missing ? ` +${d.missing} missing` : ''}`)
        .join(', ')}${drifted.length > 6 ? ', …' : ''}`
    : `${totalCards} priced card(s) on the file's numbers, ${setId} included` +
        `${unseeded.length ? ` (${unseeded.length} set(s) not seeded yet)` : ''}`,
)
for (const d of drifted) {
  console.log(
    `       ${d.setId}${d.setId === setId ? ' (this set)' : ''}: ${d.cards} priced card(s), ${d.rows} row(s)` +
      ` · ${d.stale} differ${d.missing ? `, ${d.missing} missing` : ''}${d.worst ? ` — ${d.worst}` : ''}` +
      `\n       repair: npx tsx tmp/refresh-set-prices.ts ${d.setId}${d.missing ? '' : ' --dry'}`,
  )
}

console.log('\n2. every card wears its own Chinese scan')
const art = db.prepare('SELECT id, image_small FROM cards WHERE set_id = ?').all(setId) as { id: string; image_small: string | null }[]
const missing = art.filter((c) => !c.image_small?.startsWith(`/catalog-art/cs/${setId}/`) || !fs.existsSync(path.join('public', c.image_small.replace(/^\//, ''))))
check(`all ${cfg.cardCount} own a shipped scan under the set folder`, missing.length === 0, missing.map((c) => c.id).join(', ') || `${art.length}/${cfg.cardCount}`)

console.log('\n3. the wrapper is the published one')
// The wrapper is the set's own where it states one — Terastal Gathering is ten cards at
// ¥30 with three foil, and no box — and the line's five-card ¥10 pack with one foil
// everywhere else. Everything below reads the wrapper from here rather than a constant.
type PackSpec = {
  cards: number
  plain: number
  foil: number
  bodyRarities: string[]
  boxPacks: number | null
  bands?: { share: number; rarities: string[]; reuse?: boolean }[]
}
const PACK: PackSpec =
  (cfg as { pack?: PackSpec }).pack ??
  { cards: 5, plain: 4, foil: 1, bodyRarities: ['Common', 'Uncommon'], boxPacks: 15 }
// A wrapper whose foil band is a second finish of the body cards deals those rows in both
// slots — the ball-pattern prints are the C/U/R cards on this line — so the foil pool is
// the whole set rather than "every card the body is not".
const REUSED = PACK.bands?.some((b) => b.reuse) ?? false
const plan = odds.planFor(setId, PACK.cards)
check(`the booster deals ${PACK.cards} cards`, plan.reduce((a, p) => a + p.count, 0) === PACK.cards, JSON.stringify(plan))
const rows = db.prepare("SELECT slot, COUNT(*) n FROM pack_product_cards WHERE pack_product_id = ? GROUP BY slot").all(`${setId}-booster`) as { slot: string; n: number }[]
const bySlot = Object.fromEntries(rows.map((r) => [r.slot, r.n]))
// The body slot is the set's own plain body; the foil slot is every other card.
const body = PACK.bodyRarities.reduce((n, r) => n + (counts[r] ?? 0), 0)
const foilPool = REUSED ? cfg.cardCount : cfg.cardCount - body
check(
  `pull table splits ${body} body / ${foilPool} foil${REUSED ? ' (one row per card, drawn in either slot)' : ''}`,
  bySlot.common === body && bySlot.hit === foilPool,
  JSON.stringify(bySlot),
)
const hitWeights = db.prepare("SELECT SUM(weight) w FROM pack_product_cards WHERE pack_product_id = ? AND slot = 'hit'").get(`${setId}-booster`) as { w: number }
check('the foil pool is a probability table, summing to 1', Math.abs(hitWeights.w - 1) < 0.001, hitWeights.w.toFixed(4))

// 1,200 packs, not 300: the premium share is a proportion sampled at about 13%, so 300
// rolls leave a 1.9-point standard error against a 6-point tolerance — a check that can
// fail on its own dice. Four times the sample puts the tolerance past six sigma.
const N = 1200
console.log(`\n4. ${N} rolled packs: ${PACK.plain} plain, ${PACK.foil} foil`)
const pool = (slot: string) =>
  new Set((db.prepare('SELECT card_id FROM pack_product_cards WHERE pack_product_id = ? AND slot = ?').all(`${setId}-booster`, slot) as { card_id: string }[]).map((r) => r.card_id))
const bodyIds = pool('common')
const foilIds = pool('hit')
const rarityOf = new Map((db.prepare('SELECT id, rarity FROM cards WHERE set_id = ?').all(setId) as { id: string; rarity: string }[]).map((r) => [r.id, r.rarity]))
const bad: string[] = []
// ``other`` is the least rare band that is not the body: a R inside the foil slot on the
// five-card line. The wide-band wrapper below has no such tier, so it leaves it at zero.
const band = { r: 0, premium: 0, other: 0 }
let cardsRolled = 0
for (let i = 0; i < N; i++) {
  const pack = packs.rollPack(setId, `check-${setId}-${i}`, 'booster', PACK.cards) as { cardId: string }[] | null
  if (!pack) {
    bad.push('no pack')
    continue
  }
  const ids = pack.map((c) => c.cardId)
  cardsRolled += pack.length
  if (pack.length !== PACK.cards) bad.push(`${pack.length}c`)
  // A card outside both pools is the one thing the table must never deal. Which slot a
  // card came from cannot be read off a reused row (a C/U/R card is in both), so the
  // band mix below is measured on the rarities only the foil slot holds.
  const outside = ids.filter((id) => !bodyIds.has(id) && !foilIds.has(id))
  if (outside.length) bad.push(`${outside.length} outside`)
  for (const id of ids) {
    const r = rarityOf.get(id)
    if (r === 'Double Rare' || r === 'ACE SPEC Rare') band.r++
    else if (r === 'Ultra Rare' || r === 'Special Illustration Rare' || r === 'Hyper Rare') band.premium++
    else if (r === 'Rare') band.other++
  }
}
check(`every pack is ${PACK.cards} cards, all of them from the table`, bad.length === 0, bad.slice(0, 3).join(' | ') || `${N}/${N} (${cardsRolled} cards)`)
// The row this set publishes, not a constant from the first six: the check exists to say
// the roller follows the printed R-band : premium split, so it reads that split from the
// same place the emitter does and cannot go stale on a set that prints a different one.
const premiumShare = band.premium / (band.r + band.premium)
if (PACK.bands) {
  // The set's own row, read from the same bands the emitter dealt: the last band over the
  // two bands that are not the reused one, and the reused band's printed share.
  const printed = PACK.bands
  const total = printed.reduce((a, b) => a + b.share, 0)
  const premiumPrinted = printed[printed.length - 1].share / (printed[printed.length - 2].share + printed[printed.length - 1].share)
  check(
    `the foil pool is drawn at the printed ${printed[printed.length - 2].share} : ${printed[printed.length - 1].share} between the two rare bands`,
    Math.abs(premiumShare - premiumPrinted) < 0.06,
    `${(premiumShare * 100).toFixed(1)}% premium over ${band.r + band.premium} rare-or-better foils (printed ${(premiumPrinted * 100).toFixed(2)}%)`,
  )
  // The reused band is the bulk of a foil slot, and it is what separates this wrapper from
  // the five-card line: a pack that dealt three double rares would show it here.
  const reusedShare = printed.filter((b) => b.reuse).reduce((a, b) => a + b.share, 0) / total
  const rarePerPack = (band.r + band.premium) / N
  check(
    `a pack holds ${(PACK.foil * (1 - reusedShare)).toFixed(2)} rare-or-better foil(s) on the printed row`,
    Math.abs(rarePerPack - PACK.foil * (1 - reusedShare)) < 0.12,
    `${rarePerPack.toFixed(2)} per pack over ${N} packs (printed ${(PACK.foil * (1 - reusedShare)).toFixed(2)})`,
  )
} else {
  const printed = cfg.odds ?? LINE_ODDS
  const printedPremium = printed.premium / (printed.rband + printed.premium)
  const plainFoilShare = band.premium / (band.r + band.other + band.premium)
  check(
    `the foil is drawn at the printed ${printed.rband} : ${printed.premium} between the two dealt bands`,
    Math.abs(plainFoilShare - printedPremium) < 0.06,
    `${(plainFoilShare * 100).toFixed(1)}% premium over ${band.r + band.other + band.premium} foils (printed ${(printedPremium * 100).toFixed(2)}%)`,
  )
  check('the foil slot never holds a plain card', [...foilIds].every((id) => !['Common', 'Uncommon'].includes(rarityOf.get(id) ?? '')))
}

console.log('\n5. the shelf prices it')
const detail = sealed.priceDetail(`${setId}-booster`)
const est = packs.estimatePackValue(setId)
check('the booster sits at its published sticker', Math.abs(detail.market - cfg.stickerUsd) < 0.02, `$${detail.market.toFixed(2)} (${detail.source})`)
if (PACK.boxPacks) {
  const box = sealed.priceDetail(`${setId}-box`)
  check(`the box is ${PACK.boxPacks} packs`, Math.abs(box.market - detail.market * PACK.boxPacks) < 0.5, `$${box.market.toFixed(2)}`)
} else {
  // No count is published for this set's box, so none is stocked rather than inventing the
  // line's fifteen. A box row appearing here is the failure.
  const boxRow = db.prepare('SELECT id FROM pack_products WHERE set_id = ? AND id = ?').get(setId, `${setId}-box`)
  check('no box is stocked, because no box count is published', !boxRow, boxRow ? `${setId}-box exists` : 'none')
}

// The pack's cards, weighted by the pull table itself.
const perSlot = db
  .prepare(
    `SELECT p.slot, SUM(p.weight * pr.market) / SUM(p.weight) AS avg, COUNT(*) AS n
       FROM pack_product_cards p JOIN price_records pr ON pr.card_id = p.card_id AND pr.variant = 'normal'
      WHERE p.pack_product_id = ? GROUP BY p.slot`,
  )
  .all(`${setId}-booster`) as { slot: string; avg: number; n: number }[]
const weighted = perSlot.reduce((a, r) => a + (r.slot === 'common' ? PACK.plain : PACK.foil) * r.avg, 0)
// The stored numbers are what the shop multiplies by the weather, so all that must hold
// of them is that the pack's cards are worth less than the pack; the weathered estimate
// is checked below, and that is the number the shelf shows. This used to also demand
// they sit under 85% of the sticker "because the weather lifts them", which is a claim
// about the market phase on the cards this pack draws, not about the catalogue: after
// the 2026-11-30 phase roll a set whose drawn cards carried a sub-1 weather had stored
// prices legitimately above 85% while its estimate sat exactly at 85%.
check(
  "the pack's cards are worth less than the pack, at the stored prices",
  weighted > 0 && weighted < cfg.stickerUsd,
  `$${weighted.toFixed(2)} stored over ${perSlot.map((r) => `${r.slot} ${r.n}`).join(' + ')}`,
)

// The shop reads every price through the market weather and now prices the whole foil
// slot, so the estimate is that weather on every stored price and nothing else.
const ids = (db.prepare('SELECT id FROM cards WHERE set_id = ?').all(setId) as { id: string }[]).map((r) => r.id)
const weatherOf = new Map(ids.map((id) => [id, regimes.factor(id)]))
const pullRows = db
  .prepare(
    `SELECT p.slot, p.weight, p.card_id, pr.market FROM pack_product_cards p
       JOIN price_records pr ON pr.card_id = p.card_id AND pr.variant = 'normal'
      WHERE p.pack_product_id = ?`,
  )
  .all(`${setId}-booster`) as { slot: string; weight: number; card_id: string; market: number }[]
const shopAvg = (slot: string) => {
  const rows = pullRows.filter((r) => r.slot === slot)
  const w = rows.reduce((a, r) => a + r.weight, 0)
  return rows.reduce((a, r) => a + r.weight * r.market * (weatherOf.get(r.card_id) ?? 1), 0) / w
}
const predicted = PACK.plain * shopAvg('common') + PACK.foil * shopAvg('hit')
const meanWeather = [...weatherOf.values()].reduce((a, b) => a + b, 0) / weatherOf.size
check(
  'the estimate is the stored value x the weather, with nothing left out',
  Math.abs(est.avg - predicted) < 0.06,
  `estimate $${est.avg.toFixed(2)} vs predicted $${predicted.toFixed(2)}: body $${shopAvg('common').toFixed(3)}/card, foil $${shopAvg('hit').toFixed(2)}`,
)
// The weather is printed, not asserted. It belongs to the game's market phase — which
// rolls on its own clock (bull turned to chop on 2026-11-30) — and this line is solved
// against whatever weather is current, so a check here would go red the day the phase
// moved while the catalogue was exactly right. That is what happened: the line was
// re-solved at chop and every number below was correct, but "the weather lifts them"
// could only hold on the phase it was written under. The two checks that follow are the
// real invariants — the estimate is stored x weather, and it lands in the 80–90% band at
// today's weather — and they cannot be satisfied by a stale solve at another one.
console.log(
  `  ·· market weather over the set: mean x${meanWeather.toFixed(2)}, ` +
    `x${Math.min(...weatherOf.values()).toFixed(2)}-x${Math.max(...weatherOf.values()).toFixed(2)}`,
)
check('the rip estimate sits at 85% of the sticker', est.avg > detail.market * 0.8 && est.avg < detail.market * 0.9, `$${est.avg.toFixed(2)} on $${detail.market.toFixed(2)}`)
check('no pack is rip-positive: the cards never out-value the sticker', est.avg < detail.market, `$${est.avg.toFixed(2)} < $${detail.market.toFixed(2)}`)

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'} ${pass + fail} checks (${pass} ok, ${fail} failed)`)
process.exit(fail === 0 ? 0 : 1)
