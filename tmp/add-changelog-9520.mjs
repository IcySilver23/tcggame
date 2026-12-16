import fs from 'node:fs'
const entry = {
  version: '0.95.2',
  date: '2026-12-16',
  title: 'What handed the last English promos over',
  highlights: [
    'Every POP Series, Dragon Vault and MEP Black Star promo now records what handed it over, and keeps each holo version apart from its base card.',
    'A POP card names its league pack or the holo product; a Dragon Vault card names its blister, tin or Regional Championships.',
    'The MEP page covers its own list, and the Museum card is not on it, so that card claims no route.',
  ],
  features: [
    'POP Series: all 153 cards across pop1–pop9 carry their base route. Each page says the set "was released through Pokémon Organized Play events or affiliated products", and the 2-card POP booster pack is the non-holo base card, so the route is league play and the page’s own sentence is kept as the place.',
    'POP holographic versions keep the finish apart from the route. 81 named printings come from the "Additional cards" table on each set page and are filed with the page’s own finish words — Cosmos Holo, Cracked Ice Holo, Cracked Ice Reverse Holo, Mirror Holo, or Stamped for a Pokemon Day promo — while the route comes from the product that sold it (a blister, a tin, a box, a value pack or a poster box).',
    'A POP line that names two products with " / " becomes one row per product, so POP 5’s EX Crystal Guardians Blisters / Tauros Value Pack is a blister row and a boxed-set row, not one guessed route. A Pokemon Day stamped promo keeps its whole line and is a store-event stamp.',
    'Dragon Vault: all 21 base cards came from the Dragon Vault Blisters — the page says the booster packs "were only made available in the Dragon Vault Blisters released on October 5, 2012" — so their route is blister. 13 named variant printings are recorded: Cosmos Holo blister and Knock Out Collection cards, Crosshatch Holo Regional Championships promos with their Staff copies (tournament rows, the Staff copy marked as a staff print), and the \'Dragon Vault\' stamped Mirror Holo blister cards.',
    'MEP Black Star Promos: Bulbapedia’s MEP page now prints a Promotion column behind every row. 154 rows cover 116 of the 117 catalogued cards: 70 boxed set, 44 prerelease, 18 Elite Trainer Box, 14 blister, 4 league, 2 tournament and 2 store event. They name tins, boxes, collections, decks, blisters, Elite Trainer Boxes and Build & Battle Boxes, the Play! Pokémon attendance and winner rewards, the Championship Reward Scheme, the Game On! events and the 2026 World Championships.',
    'The MEP page is ongoing and lists 15 numbers this catalogue does not hold (115, 116, 118, 119 and 121–131), which are skipped. The Museum card is catalogued here but is not on that page, so it makes no claim. No dates were added: a page that dates a line keeps the date in its own words and every window stays empty.',
    'Each page was fetched with a browser user agent and saved in tmp/. The parser stops if a line cannot be placed in the closed route list; the new rows are checked by tmp/check-acquisition.ts.',
  ],
}
const shop = JSON.parse(fs.readFileSync('CHANGELOG.json', 'utf8'))
if (shop.entries[0].version === entry.version) throw new Error('already added')
const prev = shop.entries[0]
if (prev.version === '0.95.1' && prev.highlights.length > 1) {
  prev.features = [...prev.highlights.slice(1), ...prev.features]
  prev.highlights = [prev.highlights[0]]
}
shop.entries.unshift(entry)
fs.writeFileSync('CHANGELOG.json', `${JSON.stringify(shop, null, 1)}\n`)
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
pkg.version = entry.version
fs.writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
console.log('added', entry.version, 'entries', shop.entries.length)
