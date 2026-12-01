// Card list for one mainland Scarlet & Violet expansion, from its Bulbapedia page.
//
//   node tmp/crawl-cn-set.mjs csv3
//
// The table is the same one the Sword & Shield sets are read from, with the rarity as the
// printed ABBREVIATION (C, U, R, RR, AR, SR, SAR, UR) in the last cell's image alt. The
// counts this produces have to equal 52poke's own 种类 row, which tmp/cn-sets.mjs carries,
// so a column read wrongly shows up as a mismatch rather than as quiet bad data.
import { CN_SETS } from './cn-sets.mjs'
import fs from 'node:fs'
import path from 'node:path'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
const cfg = CN_SETS[process.argv[2]]
if (!cfg) throw new Error(`unknown set ${process.argv[2]}; try ${Object.keys(CN_SETS).join(', ')}`)
const FILE = cfg.crawlHtml
const URL = cfg.bulba
if (!fs.existsSync(FILE) || fs.statSync(FILE).size < 100000) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true })
  const { execFileSync } = await import('node:child_process')
  execFileSync('curl', ['-sSL', '-m', '90', '-A', UA, '-o', FILE, URL], { stdio: 'inherit' })
}

const decode = (s) =>
  s
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const stripTags = (s) => s.replace(/<[^>]*>/g, ' ')

const html = fs.readFileSync(FILE, 'utf8')
const start = html.indexOf('id="Card_list"')
const end = html.indexOf('id="Gallery"')
if (start < 0) throw new Error('no Card_list section')
const section = html.slice(start, end > start ? end : undefined)

// A card's link is disambiguated by its set: "Hoppip (Fearless Terastal 1)". The page
// writes the set name with underscores in the href, so that is what is matched.
const SET_SLUG = cfg.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '_')

const cells = (tr) =>
  [...tr.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => m[1])

const cards = []
const seen = new Set()
const fixed = []
for (const tr of section.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
  const cols = cells(tr[1])
  if (cols.length < 4) continue
  const number = decode(stripTags(cols[0]))
  if (!/^\d{3}\/\d{3}$/.test(number)) continue
  if (seen.has(number)) continue
  seen.add(number)

  // The name lives in the cell whose anchor title is "Name (Fearless Terastal, ...)".
  const nameCell = cols.find((c) => new RegExp(`/wiki/[^"]*\\(${SET_SLUG}`).test(c)) ?? cols[2] ?? ''
  const nameTitle = decode((nameCell.match(/title="([^"]+)"/) ?? [])[1] ?? '')
  const name = decode(stripTags(nameCell)).replace(/\s*\(.*$/, '') || nameTitle.replace(/\s*\(.*$/, '')

  // The rarity is an image whose alt is the printed abbreviation. It sits in the
  // fifth cell, and the table carries a trailing unused "Promotion" column, so the
  // row is searched rather than indexed — the alt is the only thing that says it.
  const rarityImg = [...cols.join('').matchAll(/<img[^>]*alt="([^"]*)"/g)].map((m) => decode(m[1]))
  // Energy cards print their grade as text instead of a badge image, so the row's cells
  // are read from the end for a bare abbreviation when no image carries one. Taking the
  // LAST match keeps the trailing "Promotion" column from standing in for a rarity.
  const rarityText = [...cols]
    .reverse()
    .map((c) => decode(stripTags(c)).trim())
    .find((t) => /^(C|U|R|RR|AR|ACE|SR|SAR|UR)$/.test(t))
  const printed = rarityImg.find((a) => /^(C|U|R|RR|AR|ACE|SR|SAR|UR)$/.test(a)) ?? rarityText ?? null
  // A card the set's list and its own card page disagree about — or one whose grade
  // the list leaves blank: the config carries the correction and its evidence, so a
  // second reading is visible rather than silent.
  const fix = cfg.rarityFixes?.[number.slice(0, 3)]
  if (!printed && !fix) throw new Error(`${number} ${name}: no printed rarity`)
  if (fix && printed && fix !== printed) fixed.push(`${number} ${name} ${printed} -> ${fix}`)
  const rarity = fix ?? printed

  const typeImg = [...(cols[3] ?? '').matchAll(/<img[^>]*alt="([^"]*)"/g)].map((m) => decode(m[1]))[0] ?? null

  cards.push({ number, num: number.slice(0, 3), name, rarity, type: typeImg })
}

const counts = {}
for (const c of cards) counts[c.rarity] = (counts[c.rarity] ?? 0) + 1

// 52poke's own "种类" row, printed for the 5- and 20-card packs alike. Its reverse-pattern
// columns are not a rarity, so the row is compared on the plain rarities only.
const SHORT = { Common: 'C', Uncommon: 'U', Rare: 'R', 'Double Rare': 'RR', 'Illustration Rare': 'AR', 'ACE SPEC Rare': 'ACE', 'Ultra Rare': 'SR', 'Special Illustration Rare': 'SAR', 'Hyper Rare': 'UR' }
const EXPECT = Object.fromEntries(Object.entries(cfg.histogram).map(([k, v]) => [SHORT[k], v]))
const mismatched = Object.entries(EXPECT).filter(([r, n]) => counts[r] !== n)

fs.mkdirSync(path.dirname(cfg.crawlFile), { recursive: true })
fs.writeFileSync(
  cfg.crawlFile,
  JSON.stringify(
    {
      set: cfg.name,
      id: cfg.id,
      source: `${cfg.name} (ATCG)`,
      printed: cfg.printedTotal,
      total: cards.length,
      cards: cards.sort((a, b) => Number(a.num) - Number(b.num)),
    },
    null,
    1,
  ) + '\n',
)

console.log(`${cfg.id}: ${cards.length} cards · ${JSON.stringify(counts)}`)
if (cards.length !== cfg.cardCount) console.log(`  !! ${cards.length} rows, expected ${cfg.cardCount}`)
if (fixed.length) console.log('  corrected from the card pages:', fixed.join('; '))
if (mismatched.length) console.log('  !! rarity counts differ from 52poke:', JSON.stringify(mismatched))
else console.log(`  rarity counts match 52poke (${Object.values(cfg.histogram).join('/')})`)
