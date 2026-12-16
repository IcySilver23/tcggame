// One-off: fetch the promo cards the upstream API lacks from TCGdex.
//
// Sources (read 2026-12-16):
//   swshp SWSH299-301, svp 175-225 gaps, miscp-001, McDonald's 2023 (/en/sets/2023sv)
//   and 2024 (/en/sets/2024sv). Prices are TCGdex's TCGplayer USD market fields.
// Output: tmp/promo-gaps/cards.json — card shape localcatalog expects.
import { mkdirSync, writeFileSync } from 'node:fs'

const BASE = 'https://api.tcgdex.net/v2/en'
const OUT = 'tmp/promo-gaps/cards.json'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(url, tries = 5) {
  let last
  for (let a = 0; a < tries; a++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'tcg-life catalog import' } })
      if (res.ok) return await res.json()
      last = new Error(`HTTP ${res.status} ${url}`)
      if (res.status === 404) break
    } catch (e) {
      last = e
    }
    await sleep(300 * (a + 1))
  }
  throw last ?? new Error(`failed ${url}`)
}

function usdMarket(card) {
  const rows = []
  for (const variant of card.variants_detailed ?? []) {
    for (const [key, price] of Object.entries(variant.pricing?.tcgplayer ?? {})) {
      const market = Number(price?.marketPrice)
      if (Number.isFinite(market) && market > 0) rows.push({ variant: key, market })
    }
  }
  rows.sort((a, b) => b.market - a.market)
  return rows[0] ?? null
}

function mapCard(card, setId, catalogId, number) {
  const priced = usdMarket(card)
  const imageSmall = setId === 'miscp'
    ? null
    : `https://images.scrydex.com/pokemon/${catalogId}/small`
  const imageLarge = setId === 'miscp'
    ? null
    : `https://images.scrydex.com/pokemon/${catalogId}/large`
  const rarity = !card.rarity || card.rarity === 'None' ? null : card.rarity
  return {
    id: catalogId,
    set_id: setId,
    name: card.name,
    supertype: card.category === 'Pokemon' ? 'Pokémon' : card.category,
    subtypes: null,
    number,
    position: String(number).match(/^\d+$/) ? Number(number) : 9999,
    rarity,
    types: card.types ?? null,
    hp: typeof card.hp === 'number' ? card.hp : null,
    artist: card.illustrator ?? null,
    dex_numbers: card.dexId ?? null,
    image_small: imageSmall,
    image_large: imageLarge,
    regulation_mark: null,
    price: priced ? { market: Math.round(priced.market * 100) / 100, variant: priced.variant } : null,
  }
}

const wants = [
  ...['SWSH299', 'SWSH300', 'SWSH301'].map((n) => ({ setId: 'swshp', tcgdexId: `swshp-${n}`, catalogId: `swshp-${n}`, number: n })),
  ...[175, 176, 190, 191, 192, 204, 205, 208, ...[...Array(15)].map((_, i) => 211 + i)].map((n) => ({
    setId: 'svp', tcgdexId: `svp-${n}`, catalogId: `svp-${n}`, number: String(n),
  })),
  { setId: 'miscp', tcgdexId: 'miscp-001', catalogId: 'miscp-001', number: '001' },
  ...[...Array(15)].map((_, i) => ({
    setId: 'mcd23', tcgdexId: `2023sv-${i + 1}`, catalogId: `mcd23-${i + 1}`, number: String(i + 1),
  })),
  ...[...Array(15)].map((_, i) => ({
    setId: 'mcd24', tcgdexId: `2024sv-${i + 1}`, catalogId: `mcd24-${i + 1}`, number: String(i + 1),
  })),
]

const cards = []
for (let i = 0; i < wants.length; i += 6) {
  const batch = wants.slice(i, i + 6)
  const got = await Promise.all(batch.map(async (w) => ({ w, card: await get(`${BASE}/cards/${w.tcgdexId}`) })))
  for (const { w, card } of got) cards.push(mapCard(card, w.setId, w.catalogId, w.number))
  process.stdout.write(`\rfetched ${cards.length}/${wants.length}`)
}
process.stdout.write('\n')

const sets = [
  { id: 'miscp', name: 'Miscellaneous Promos', series: 'Other', printed_total: 1, total: 1, ptcgo_code: null, release_date: '2000/07/21', symbol_url: null, logo_url: null },
  { id: 'mcd23', name: "McDonald's Collection 2023", series: 'Other', printed_total: 15, total: 15, ptcgo_code: null, release_date: '2023/07/27', symbol_url: null, logo_url: null },
  { id: 'mcd24', name: "McDonald's Collection 2024", series: 'Other', printed_total: 15, total: 15, ptcgo_code: null, release_date: '2024/12/04', symbol_url: null, logo_url: null },
]

mkdirSync('tmp/promo-gaps', { recursive: true })
writeFileSync(OUT, `${JSON.stringify({ fetched: '2026-12-16', sets, cards }, null, 1)}\n`)
console.log(`wrote ${OUT}: ${cards.length} cards, ${cards.filter((c) => c.price).length} priced`)
for (const c of cards) if (c.price) console.log(`  ${c.id} ${c.name} $${c.price.market}`)
