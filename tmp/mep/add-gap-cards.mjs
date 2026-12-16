// Adds MEP 115 (Spritzee) and 116 (Seel), which TCGdex now publishes, to the
// cached MEP fragment tmp/mep/cards.json. Run before tmp/mep/merge.mjs.
import fs from 'node:fs'

const BASE = 'https://api.tcgdex.net/v2/en'
const OUT = 'tmp/mep/cards.json'
const fragment = JSON.parse(fs.readFileSync(OUT, 'utf8'))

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

for (const number of ['115', '116']) {
  if (fragment.cards.some((c) => c.id === `mep-${number}`)) continue
  const res = await fetch(`${BASE}/cards/mep-${number}`, { headers: { 'user-agent': 'tcg-life catalog import' } })
  if (!res.ok) throw new Error(`MEP ${number}: HTTP ${res.status}`)
  const c = await res.json()
  const priced = usdMarket(c)
  fragment.cards.push({
    id: c.id,
    set_id: 'mep',
    name: c.name,
    supertype: c.category === 'Pokemon' ? 'Pokémon' : c.category,
    subtypes: null,
    number,
    position: Number(number),
    rarity: c.rarity ?? 'Promo',
    types: c.types ?? null,
    hp: typeof c.hp === 'number' ? c.hp : null,
    artist: c.illustrator ?? null,
    dex_numbers: c.dexId ?? null,
    image_small: `https://images.scrydex.com/pokemon/${c.id}/small`,
    image_large: `https://images.scrydex.com/pokemon/${c.id}/large`,
    regulation_mark: null,
    price: priced ? { market: Math.round(priced.market * 100) / 100, variant: priced.variant } : null,
  })
}

fragment.cards.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
fragment.set.total = fragment.cards.length
fragment.source.retrieved = '2026-12-16'
fs.writeFileSync(OUT, `${JSON.stringify(fragment, null, 1)}\n`)
console.log(`mep cached cards: ${fragment.cards.length} (${fragment.cards.filter((c) => c.number === '115' || c.number === '116').map((c) => c.id).join(', ')})`)
