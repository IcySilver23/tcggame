import fs from 'node:fs'
const entry = {
  version: '0.97.0',
  date: '2026-12-16',
  title: 'Promo products sell only at a real TCGplayer quote',
  highlights: [
    'Promo products with no TCGplayer listing for the product itself are no longer sold. They are hidden from the shop, not priced from the value of their promo cards.',
    'A promo product is sold only at a real TCGplayer quote for that product, matched by name to the tcgcsv.com mirror of the TCGplayer catalog.',
    'A product already owned that has no quote is kept but unpriced, and cannot be sold for $0.',
  ],
  features: [
    'Removed the card-average fallback for promo products. The average market value of the promo cards inside a product was not the price of the product, so it is no longer shown as an estimated price.',
    'A promo product without a matched TCGplayer quote stays as a hidden catalogue row so its recorded promo card links are kept. It is not shown on the shop shelf and cannot be bought.',
    'Dragon Vault Blisters is one such product: TCGplayer has no listing for it, so it is hidden and unpriced instead of being sold at its cards’ average value.',
    'Selling sealed stock whose product has no market price is refused with a clear error instead of paying $0.',
    'The check now covers that every unquoted promo product is hidden, absent from the shelf, unpriced and refused at purchase, and that a quoted promo product (151 Collection—Alakazam ex) can still be bought at its quote and opened for its recorded card.',
  ],
}
const shop = JSON.parse(fs.readFileSync('CHANGELOG.json', 'utf8'))
if (shop.entries[0].version === entry.version) throw new Error('already added')
for (const prev of shop.entries) {
  if (prev.version === '0.96.1' && prev.highlights.length > 1) {
    prev.features = [...prev.highlights.slice(1), ...prev.features]
    prev.highlights = [prev.highlights[0]]
  }
}
shop.entries.unshift(entry)
fs.writeFileSync('CHANGELOG.json', `${JSON.stringify(shop, null, 1)}\n`)
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
pkg.version = entry.version
fs.writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
console.log('added', entry.version, 'entries', shop.entries.length)
