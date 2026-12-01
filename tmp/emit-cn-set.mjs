// Import a mainland Scarlet & Violet expansion through the release pipeline.
//
//   node tmp/crawl-cn-set.mjs csv1 && python tmp/cs-art-tcc.py && node tmp/emit-cn-set.mjs csv1
//   npx tsx tmp/reprice-release.ts csv1
//   npx tsx tmp/check-cn-set.ts csv1
//
// The per-set facts — list page, printed total, 52poke's rarity row, the note text and
// the TCG Collector id — live in tmp/cn-sets.mjs. This file holds the two decisions
// every one of these sets makes the same way:
//
// WRAPPER — five cards, one of them a foil, ¥10, fifteen to a box. The publisher states
// that wrapper and 52poke prints the box counts, so it is documented, not modelled. The
// twenty-card pack each set also ships is recorded in the note and not stocked: a set
// carries one pull ladder here and the two sizes publish different tables.
// ODDS — the printed production ratios, not this build's weights: 80.00% plain, 14.53%
// Poké Ball pattern, 4.74% R-band holo, 0.73% premium for the five-card pack, which is
// four plain cards and one foil — 80% of five and the remaining 20%. The two dealt bands
// are normalised to sum to 1 so the ladder carries per-pack probabilities, the convention
// the rest of the release file follows. The 14.53% Poké Ball band (and the Master Ball
// band inside it) is documented and not dealt: no Chinese reverse paper claim is made.
// ART — the set's own Simplified Chinese scans, one per printed number.
// PRICES — English twins, anchored and scaled to 85%% of the sticker, then solved against
// the shop's own estimate (tmp/reprice-release.ts) at the market weather it ships in.
import { CN_SETS, LINE_NOTE, LINE_ODDS } from './cn-sets.mjs'
import fs from 'node:fs'
import { RELEASE, anchorFor, marketOf, openCatalog, pick, scaleToWrapper, tidy } from './regional-shared.mjs'
import { replaceNoteBlock, writeRelease } from './release-file.mjs'

const db = openCatalog()
const cfg = CN_SETS[process.argv[2]]
if (!cfg) throw new Error(`unknown set ${process.argv[2]}; try ${Object.keys(CN_SETS).join(', ')}`)
const crawl = JSON.parse(fs.readFileSync(cfg.crawlFile, 'utf8'))
const file = 'server/catalog/releases/zh-cn.json'
const out = JSON.parse(fs.readFileSync(file, 'utf8'))

const SET = { id: cfg.id, name: cfg.name, code: cfg.code, released: cfg.released }

// The printed scale, as these same cards are filed in English.
const RARITY = {
  C: 'Common',
  U: 'Uncommon',
  R: 'Rare',
  RR: 'Double Rare',
  AR: 'Illustration Rare',
  ACE: 'ACE SPEC Rare',
  SR: 'Ultra Rare',
  SAR: 'Special Illustration Rare',
  UR: 'Hyper Rare',
}

// The publisher's production ratios for the 5-card pack (52poke's 生产配比 row). Each
// set prints its own, so the config carries the row it published: every set through
// Arcane Truth prints 80.00 / 14.53 / 4.74 / 0.73 and Blade Awakening prints
// 80.00 / 13.82 / 5.45 / 0.73. The plain band is the four body cards; the two foil
// bands are the one foil card, and the ladder normalises them against each other
// inside that slot.
const BANDS = cfg.odds ?? LINE_ODDS
const PLAIN_BAND = BANDS.plain
const R_BAND = BANDS.rband
const PREMIUM_BAND = BANDS.premium
const POKE_BALL_BAND = BANDS.ball

// The wrapper. Nine of the line's sets are the publisher's five-card ¥10 pack with one
// foil; Terastal Gathering is its own ten-card ¥30 pack with three, and prints no box
// count. Every product below reads the wrapper from here, so a set states its own
// without a second code path.
const PACK = cfg.pack ?? { cards: 5, plain: 4, foil: 1, rmb: 10, usd: 1.41, boxPacks: 15 }
const PACK_RMB = PACK.rmb
const PACK_USD = PACK.usd
const BOX_PACKS = PACK.boxPacks

// The Chinese list abbreviates what the catalogue spells out. The two Professor's
// Research prints carry their art's owner in brackets; both are the same card.
function cleanName(name) {
  return tidy(name.replace(/\s*\[[^\]]*\]\s*$/, '')).replace(/\s*\[.*$/, '')
}

// The list drops "ex" from the name; the catalogue keeps it. Look for the suffix
// first on the grades that carry one, then the bare name, at the same rarity before
// any rarity.
function catalogRow(name, rarity) {
  const wantsEx = /^(Double Rare|Ultra Rare|Special Illustration Rare|Hyper Rare)$/.test(rarity)
  const names = [...new Set([...(wantsEx ? [`${name} ex`] : []), name])]
  for (const n of names) {
    const row = pick(db, 'SELECT * FROM cards WHERE name = ? AND rarity = ? LIMIT 1', n, rarity)
    if (row) return row
  }
  for (const n of names) {
    const row = pick(db, 'SELECT * FROM cards WHERE name = ? LIMIT 1', n)
    if (row) return row
  }
  return null
}

// The scans this build carries, by card id.
const scanDir = `public/catalog-art/cs/${SET.id}`
const scans = {}
for (const f of fs.readdirSync(scanDir)) if (f.endsWith('.webp')) scans[f.slice(0, -5)] = `/catalog-art/cs/${SET.id}/${f}`

const cards = []
const missingAnchor = []
const unpriced = []

for (const c of crawl.cards) {
  const name = cleanName(c.name)
  const rarity = RARITY[c.rarity] ?? null
  if (!rarity) throw new Error(`${c.number}: unknown printed rarity ${c.rarity}`)
  // Three rows' English spelling in the Chinese list differs from the catalogue's by one
  // letter (Flaffy / Houndoor / Flamingo); TCG Collector's own card URLs spell them
  // Flaaffy / Houndour / Flamigo, which is the name the row anchors to.
  // `anchorIds` pins a card to a named English row where the tier-based lookup cannot reach
  // it: a China-only collector print whose English set has no print at that rarity would
  // otherwise anchor to the CHEAPEST print of the same name, which is its plain uncommon.
  const row = cfg.anchorIds?.[c.num]
    ? pick(db, 'SELECT * FROM cards WHERE id = ?', cfg.anchorIds[c.num]) ?? catalogRow(cfg.nameFixes?.[c.num] ?? name, rarity)
    : catalogRow(cfg.nameFixes?.[c.num] ?? name, rarity)
  const listed = row?.name ?? name
  const anchor = anchorFor(db, { english: row, name: listed, rarity })
  if (!anchor) missingAnchor.push(`${c.number} ${listed}`)
  const raw = marketOf(db, anchor?.id)
  if (!(raw > 0)) unpriced.push(`${c.number} ${listed}`)
  cards.push({
    id: `${SET.id}-${c.num}`,
    set_id: SET.id,
    name: listed,
    supertype: anchor?.supertype ?? (/Energy/.test(listed) ? 'Energy' : null),
    subtypes: anchor?.subtypes ? JSON.parse(anchor.subtypes) : null,
    number: c.number,
    position: Number(c.num),
    rarity,
    types: anchor?.types ? JSON.parse(anchor.types) : c.type ? JSON.stringify([c.type]) : null,
    hp: anchor?.hp ?? null,
    artist: anchor?.artist ?? null,
    dex_numbers: anchor?.dex_numbers ? JSON.parse(anchor.dex_numbers) : null,
    image_small: null,
    image_large: null,
    regulation_mark: anchor?.regulation_mark ?? 'G',
    _raw: raw,
  })
}

const present = [...new Set(cards.map((c) => c.rarity))]
// The printed table names bands, not single rarities. Inside the foil slot the loader
// draws uniformly among a band's cards, so a band's share splits across its rarities in
// proportion to how many cards each has — written out here, per rarity, because the
// hit-odds audit prices each rarity's row against the table and a band-level share would
// read as a stale weight. Same dealing, stated at the resolution the table is checked at.
const splitBand = (slot, share, rarities) => {
  const counts = rarities.map((r) => [r, cards.filter((c) => c.rarity === r).length]).filter(([, n]) => n > 0)
  const total = counts.reduce((a, [, n]) => a + n, 0)
  if (total === 0) return []
  return counts.map(([rarity, n]) => ({ slot, share: (share * n) / total, rarities: [rarity] }))
}
// A ladder share in this release file is a per-pack probability, so the two dealt foil
// bands are normalised against each other: the Poké Ball band is not dealt, and leaving
// the printed percentages in place would make the pool's weights sum to 5.47 — a shape
// the pull table normalises when it deals but the odds audit reads literally.
const DEALT_FOIL = R_BAND + PREMIUM_BAND
// A set with its own wrapper states its own ladder: the plain slot is its body rarities,
// and the foil slot is its printed bands, normalised to a probability of 1 over that slot
// (the same convention the five-card rows above use). A band marked `reuse` also holds
// cards the body slot already lists — the ball-pattern band is those same cards on this
// line, one row per printed number — and the loader lets it, because the alternative
// would be a pack that deals three double rares where the print run deals none.
const PACK_BANDS = PACK.bands ?? []
const BAND_TOTAL = PACK_BANDS.reduce((a, b) => a + b.share, 0) || 1
const ladder = cfg.pack
  ? [
      ...splitBand('common', 1, PACK.bodyRarities),
      // Split per rarity, as the five-card bands above are: the hit-odds audit reads one
      // rarity per group and would hand the whole band's share to every rarity in it.
      ...PACK_BANDS.flatMap((b) =>
        splitBand('hit', b.share / BAND_TOTAL, b.rarities).map((g) => ({ ...g, ...(b.reuse ? { reuse: true } : {}) })),
      ),
    ]
  : [
      ...splitBand('common', PLAIN_BAND, ['Common', 'Uncommon']),
      ...splitBand('hit', R_BAND / DEALT_FOIL, ['Rare', 'Double Rare', 'Illustration Rare', 'ACE SPEC Rare']),
      ...splitBand('hit', PREMIUM_BAND / DEALT_FOIL, ['Ultra Rare', 'Special Illustration Rare', 'Hyper Rare']),
    ]

// The scale is against the researched anchor and nothing else. What the SHOP reads is
// that anchor multiplied by `regimes.factor()` — the market weather — and sealed
// products are priced from `msrp`, which does not ride it. That is why an import can
// show a pack whose rip reads above its sticker in a bull phase; the last loop is
// closed by tmp/reprice-release.ts, which asks the game's own estimate and solves the
// stored prices against it, so no weather constant is ever baked in here.
const scaled = scaleToWrapper({
  cards,
  ladder,
  plan: [
    { slot: 'common', count: PACK.plain },
    { slot: 'hit', count: PACK.foil },
  ],
  packUsd: PACK_USD,
  target: 0.85,
})
for (const card of cards) {
  const scan = scans[card.id]
  if (!scan) throw new Error(`${card.id}: no scan`)
  card.image_small = scan
  card.image_large = scan
  delete card._raw
}

const set = {
  id: SET.id,
  name: SET.name,
  series: 'Scarlet & Violet (Simplified Chinese)',
  printed_total: cfg.printedTotal,
  total: cards.length,
  ptcgo_code: SET.code,
  release_date: SET.released,
  symbol_url: null,
  logo_url: null,
}

const products = [
  {
    id: `${SET.id}-booster`,
    set_id: SET.id,
    name: cfg.pack ? `${SET.name} Booster Pack (${PACK.cards} cards)` : `${SET.name} Booster Pack`,
    kind: 'booster',
    msrp: PACK_USD,
    packs: 1,
    cards_per_pack: PACK.cards,
    release_date: SET.released,
    description: cfg.pack
      ? `${SET.name} booster pack — ten cards, seven plain and three foil. ¥${PACK_RMB}. Simplified Chinese print; ${cfg.ordinal}.`
      : `${SET.name} booster pack — five cards, one of them a foil. ¥${PACK_RMB}. Simplified Chinese print; ${cfg.ordinal}.`,
  },
  ...(BOX_PACKS
    ? [
        {
          id: `${SET.id}-box`,
          set_id: SET.id,
          name: `${SET.name} Booster Box`,
          kind: 'display',
          msrp: Math.round(PACK_USD * BOX_PACKS * 100) / 100,
          packs: BOX_PACKS,
          cards_per_pack: PACK.cards,
          release_date: SET.released,
          description: `${SET.name} booster box — fifteen five-card ¥${PACK_RMB} packs, the box count the set's own spec sheet prints. No box sticker is published, so the shelf price is the pack's × 15.`,
        },
      ]
    : []),
]

out.sets = [...out.sets.filter((s) => s.id !== SET.id), set]
out.cards = [...out.cards.filter((c) => c.set_id !== SET.id), ...cards]
out.products = [...out.products.filter((p) => p.set_id !== SET.id), ...products]
out.release = RELEASE
out.ladderPacks = { ...(out.ladderPacks ?? {}), [SET.id]: ladder }

const NOTE = cfg.note.join('\n\n')
// The line-wide paragraphs go in once, ahead of the first set's own block. The
// guard keys on the block's opening, not on the whole paragraph: rewording a line
// paragraph once made an exact-match test miss and put a second copy beside the
// first. Any paragraph that opens the block is removed wherever it sits, whatever
// it now says, and one fresh block goes back in at the first set's position.
const LINE_OPEN = LINE_NOTE[0].slice(0, 40)
{
  const paragraphs = out.note.split('\n\n').filter((p) => p.trim() !== '')
  // The block is rewritten on every emit, not only when one of its paragraphs is missing:
  // a line paragraph that gains a sentence would otherwise sit beside its own older copy,
  // which is how a reworded paragraph once told Vivid Portrayals its story twice.
  const cleaned = paragraphs.filter((p) => !(LINE_NOTE.includes(p) || p.startsWith(LINE_OPEN)))
  const at = cleaned.findIndex((p) => p.startsWith(Object.values(CN_SETS)[0].name))
  cleaned.splice(at === -1 ? cleaned.length : at, 0, ...LINE_NOTE)
  out.note = cleaned.join('\n\n')
}
out.note = replaceNoteBlock(out.note, NOTE.split('\n\n'), cfg.name)

writeRelease(file, out)
console.log(
  `${SET.id}: ${cards.length} cards · every card its own scan · pack $${scaled.packEv.toFixed(2)} on $${PACK_USD} (×${scaled.k.toFixed(3)}) · ` +
    (cfg.pack
      ? `wrapper ¥${PACK_RMB} for ${PACK.cards} (${PACK.plain} plain + ${PACK.foil} foil) · odds ${PACK_BANDS.map((b) => `${b.share}%`).join(' / ')}`
      : `odds ${PLAIN_BAND}/${POKE_BALL_BAND}/${R_BAND}/${PREMIUM_BAND} (dealt ${((R_BAND / DEALT_FOIL) * 100).toFixed(2)}/${((PREMIUM_BAND / DEALT_FOIL) * 100).toFixed(2)}, normalised)`),
)
if (missingAnchor.length) console.log('no catalog anchor:', missingAnchor.length, missingAnchor.slice(0, 8))
if (unpriced.length) console.log('unpriced:', unpriced.length, unpriced.slice(0, 8))
console.log(`sets ${out.sets.length} · cards ${out.cards.length} · products ${out.products.length}`)
