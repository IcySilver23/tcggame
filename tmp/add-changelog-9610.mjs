import fs from 'node:fs'
const entry = {
  version: '0.96.1',
  date: '2026-12-16',
  title: 'Every product hands over its own promos, at a real price',
  highlights: [
    'Every shop product now lists and hands over all the promo cards recorded for it, whatever its kind — tins, blisters, boxes and special collections included, not only Elite Trainer Boxes.',
    'Promo products now carry real TCGplayer market prices where the product is listed, instead of only the value of their cards.',
    'When a source names a product line with several variants, the price is the average of those TCGplayer listings; a product with no listing keeps the recorded cards’ value as a disclosed estimate.',
  ],
  features: [
    'Opening any product now uses every promo card a source records for it. Before, only Elite Trainer Boxes and special collections consulted the recorded cards, and a product whose published evidence named no promo skipped them entirely.',
    'The shop shelf now shows the full merged promo list for every product: the published product copy plus every recorded card, with duplicates removed. A Build & Battle Box gets its extra recorded card, and a collection with no published promo copy shows the cards its source records.',
    'Promo product prices come from the tcgcsv.com mirror of TCGplayer’s catalog, read on 16 December 2026. A source product is matched to the TCGplayer sealed listing(s) for that product: exact name, grouped product-line variants, or a set-prefixed name.',
    'A grouped product line is priced at the average of its listings, rounded to cents. Code cards, cases, art bundles, “set of N” bundles and international-version duplicates are left out of the average.',
    'A promo product with no TCGplayer listing keeps the average TCGplayer market value of the promo cards recorded inside it, labelled as an estimated price. Dragon Vault Blisters is one example: TCGplayer has no listing for it, so the card-value estimate stands.',
    'The check file now covers a special-kind product (Twilight Masquerade Build & Battle Box) handing over its recorded card, an evidence-empty collection showing its recorded cards, every quote’s arithmetic, and that each quoted promo product charges its quote with the TCGplayer source label.',
  ],
}
const shop = JSON.parse(fs.readFileSync('CHANGELOG.json', 'utf8'))
if (shop.entries[0].version === entry.version) throw new Error('already added')
const prev = shop.entries[0]
if (prev.version === '0.96.0' && prev.highlights.length > 1) {
  prev.features = [...prev.highlights.slice(1), ...prev.features]
  prev.highlights = [prev.highlights[0]]
}
shop.entries.unshift(entry)
fs.writeFileSync('CHANGELOG.json', `${JSON.stringify(shop, null, 1)}\n`)
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
pkg.version = entry.version
fs.writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
console.log('added', entry.version, 'entries', shop.entries.length)
