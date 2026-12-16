import fs from 'node:fs'
const entry = {
  version: '0.98.1',
  date: '2026-12-16',
  title: 'Award-winning promos, routed',
  highlights: [
    'The Illustration Contest promos now show where copies came from: SWSH303–305 and SVP 213–215.',
    'SWSH303–305 record the Pokémon Center registration-code purchase; SVP 213–215 also add the 2025 retailer, Pokémon Center and Pokémon Day League routes.',
    'Each route keeps its source page, dates and regions; jumbo cards are left out.',
  ],
  features: [
    'The cards screen now has recorded routes for all six English Illustration Contest promos: SWSH303 Bulbasaur, SWSH304 Arcanine and SWSH305 Greninja (2022), plus SVP 213 Feraligatr, SVP 214 Pikachu and SVP 215 Toxtricity ex (2024).',
    'SWSH303–305 came in one sealed pack of three as a gift with purchase at Pokémon Center online stores in the United States, Canada (except Quebec) and the United Kingdom. Registration opened December 19, 2022 and closed January 12, 2023. A one-time code was redeemed with a purchase of at least $30 USD / $30 CAD / £30 GBP, and codes were valid until September 30, 2023. The date range shows the registration opening and the code expiry.',
    'SVP 213–215 carry three routes from the cards’ own Bulbapedia pages. They were a bonus for purchasing Pokémon cards at local retailers in the United States, Canada, the United Kingdom, Australia and New Zealand from February 21, 2025 (no end date is stated); a code gift with purchase at Pokémon Center online stores in the United States, Canada and the United Kingdom from February 21 to December 31, 2025; and a participation prize at Pokémon Leagues in the United States and Canada on February 27, 2025.',
    'The promo programme pages name only the contest, so these routes cite each card’s own Bulbapedia page rather than the programme page. The programme tables now list the contest cards as routed elsewhere instead of refused.',
    'Jumbo cards were left out on request. Cards with no stated handout still make no claim: the Paradox Rift marketing kit, unreleased staff prints, the never-issued BW cards and the French-only DP cards with no stated promotion.',
  ],
}
const shop = JSON.parse(fs.readFileSync('CHANGELOG.json', 'utf8'))
if (shop.entries[0].version === entry.version) throw new Error('already added')
for (const prev of shop.entries) {
  if (prev.version === '0.98.0' && prev.highlights.length > 1) {
    prev.features = [...prev.highlights.slice(1), ...prev.features]
    prev.highlights = [prev.highlights[0]]
  }
}
shop.entries.unshift(entry)
fs.writeFileSync('CHANGELOG.json', `${JSON.stringify(shop, null, 1)}\n`)
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
pkg.version = entry.version
fs.writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
for (const h of entry.highlights) console.log(h.length, h)
console.log('added', entry.version, 'entries', shop.entries.length)
