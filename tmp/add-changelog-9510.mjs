import fs from 'node:fs'
const entry = {
  version: '0.95.1',
  date: '2026-12-16',
  title: 'What handed the older English promos over',
  highlights: [
    'Every XY, Sun & Moon, Scarlet & Violet, Wizards, Nintendo, DP and HGSS Black Star promo now records what handed it over.',
    'A card names its tin, blister, prerelease, ETB, League or tournament, or the film, magazine and store that gave it away.',
    'A contest, a Professor Program stamp and a marketing kit sent to shops name no hand-out, so they keep no route.',
  ],
  features: [
    'Seven more English promo programmes print a Promotion column behind every card, as the BW and Sword & Shield lists do, so each one now carries a route row per handout. The card sheet shows the page’s own words and the route beside them.',
    'XY: 259 rows over 216 cards — 178 boxed set, 36 blister, 32 prerelease, 9 League, 3 tournament and 1 Elite Trainer Box. Furious Fists Launch Kit and Launch Display are boxed products sold to card shops, so they read as boxed sets.',
    'Sun & Moon: 345 rows over 251 cards — 179 boxed set, 96 prerelease, 41 blister, 15 gift with purchase, 5 store event, 3 Elite Trainer Box, 3 tournament and 3 movie. The movie rows keep their own words: the I Choose You! theatrical release, the Detective Pikachu theatrical release and its Blu-Ray & DVD release. Store events name the Target launch event, the GAME midnight launch and the in-store Detective Pikachu events.',
    'Scarlet & Violet: 269 rows over 201 of the 202 catalogued cards. The one card without a route is SVP 102 Oddish, whose only line is the Paradox Rift marketing kit — a kit sent to shops, not something a player did. 17 lines name a Portuguese, Latin American Spanish or French printing and are left out, and the page lists 23 numbers this catalogue does not hold.',
    'Wizards: 55 rows over all 53 cards — League handouts, theatrical and home video releases, Nintendo Power and player’s guides, the Pokémon Center New York opening, and the Stadium bundle, Game Boy game and soundtrack. Nintendo: 55 rows over all 40 cards — tins, value packs, tournaments, the e-League, magazines, DVD releases and Target snack bar promotions; two Portuguese-exclusive lines are left out.',
    'DP: 60 rows over 54 of the 56 cards — blisters, tins, poster packs, premium boxes, the Value Pack, a Dutch DVD and a player’s guide; two French-only or unknown lines are left out. HGSS: 30 rows over all 25 cards — blisters, tins, poster packs and knock out collections, and one World Championships promo.',
    'The Scarlet & Violet page meets the Elite Trainer Box table already in the build on the retail box: the unique index keeps that row once, and the Pokémon Center box the page names becomes a second ETB route. Every other programme’s rows were new.',
    'Each page was fetched with a browser user agent and saved in tmp/; the parser takes each row’s promotion cell, splits it on the line breaks the page prints, and stops if a line cannot be placed in the closed route list — no route here was typed by hand. No dates were added: a page that dates a line keeps the date in the promotion words, and every window stays empty.',
    'Still without a per-card route: the nine POP Series sets, the Dragon Vault promo printings and the MEP Black Star Promos.',
  ],
}
const shop = JSON.parse(fs.readFileSync('CHANGELOG.json', 'utf8'))
if (shop.entries[0].version === entry.version) throw new Error('already added')
const prev = shop.entries[0]
if (prev.version === '0.95.0' && prev.highlights.length > 1) {
  prev.features = [...prev.highlights.slice(1), ...prev.features]
  prev.highlights = [prev.highlights[0]]
}
shop.entries.unshift(entry)
fs.writeFileSync('CHANGELOG.json', `${JSON.stringify(shop, null, 1)}\n`)
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
pkg.version = entry.version
fs.writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
console.log('added', entry.version, 'entries', shop.entries.length)
