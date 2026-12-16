import fs from 'node:fs'
const entry = {
  version: '0.98.0',
  date: '2026-12-16',
  title: 'The missing promos are in',
  highlights: [
    'The missing promos are in: SWSH299–301, the 23 absent Scarlet & Violet promos, MEP 115–116, Ancient Mew and the 2023 and 2024 McDonald’s Collections.',
    'Southern Islands, Pokémon Rumble, Best of Game and Ancient Mew now record where each card came from.',
    'MEP 115–116 keep their Pixel Cosmos Holo blister printing, and Pikachu at the Museum records its gift with purchase.',
    'Cards with no published handout stay unrecorded: no route, date or card is guessed.',
  ],
  features: [
    'Added the three Sword & Shield promos the upstream catalog lacks: SWSH299 Jirachi V, SWSH300 Unown V and SWSH301 Lugia V. SWSH299 and SWSH300 record the Jirachi V Box and the Crown Zenith Special Collection; their prices come from TCGdex’s TCGplayer USD market fields.',
    'Added the 23 missing numbered Scarlet & Violet promos: Espeon ex 175, Umbreon ex 176, Pikachu 190, Sprigatito 191, Fuecoco 192, Cynthia’s Garchomp ex 204, Team Rocket’s Mewtwo ex 205, Victini 208, and 211–225. Their routes come from Bulbapedia’s SVP promotion column: collections and tins and toolkits, gift-with-purchase lines, the 2025 World Championships and the World Celebration rewards.',
    'Added MEP 115 Spritzee and MEP 116 Seel from TCGdex, with their Delta Reign blister routes and Pixel Cosmos Holo printing. MEP 118 (Mega Rayquaza ex) and MEP 119 have no published card row on TCGdex and stay out rather than being guessed.',
    'Added Ancient Mew in its own Miscellaneous Promos set, with its 2000 The Power of One movie-ticket route. No source here has its scan, so its image stays empty rather than borrowing another print.',
    'Added the McDonald’s Collections 2023 and 2024 (15 cards each) from TCGdex, with their Happy Meal gift-with-purchase routes and dates from each collection’s Bulbapedia page.',
    'Recorded the routes for the three early buckets that never had a Promotion column: Southern Islands (the decorated Collection folder, boxed-set), Pokémon Rumble (the Rumble Game card collection, boxed-set) and Best of Game (BattleZone tournaments and Gencon 2003, tournament). Pikachu at the Museum now records its Pokémon x Natural History Museum gift with purchase.',
    'SVP 500 Terapagos & Friends is an unnumbered jumbo card that TCGdex lists but Bulbapedia’s SVP promo table does not, so it is still out. Unreleased staff prints, the Paradox Rift marketing kit, the Illustration Contest cards, the two never-issued BW cards and the French-only DP cards with no stated promotion still make no route claim.',
    'Promo products built from these routes follow the existing rule: sold only at a real TCGplayer quote for the product itself, otherwise hidden and unpriced.',
  ],
}
const shop = JSON.parse(fs.readFileSync('CHANGELOG.json', 'utf8'))
if (shop.entries[0].version === entry.version) throw new Error('already added')
for (const prev of shop.entries) {
  if (prev.version === '0.97.0' && prev.highlights.length > 1) {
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
