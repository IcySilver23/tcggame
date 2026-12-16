import fs from 'node:fs'
const entry = {
  version: '0.96.0',
  date: '2026-12-16',
  title: 'Promos you can earn and promos in their boxes',
  highlights: [
    'The calendar now has a weekly League Night and a Local Store Promo Day. Attend while the event is live and one recorded promo card goes into your binder.',
    'Every promo a source places inside a product now belongs to that product in the shop, and opening the product hands it over.',
    'A named product the shop did not carry is added as a promo product, priced at the market value of the promo cards it hands over.',
    'No pack count, release date, price or card is invented: every hand-out quotes its recorded route and source.',
  ],
  features: [
    'League Night runs every Tuesday evening (UTC) and Local Store Promo Day every Thursday afternoon. Both appear on the Calendar with the card they hand over, its route, its place and its source. The Attend button shows while the event is live and turns into an already collected note after one attend.',
    'The card an event hands over comes from the promo-event list: it has a recorded league or store-event route, is the plain card with no condition, has a source, and has no recorded sold-product route. Staff copies, named holo printings and cards that also came inside a product are never handed out at events.',
    'Each occurrence hands over the same card every time, chosen from its recorded candidates, and can be attended once. The copy lands in the binder as a plain collected card marked with the event, and the attendance row keeps the card, route, place and source.',
    'Promos from products are now in their specific products. Every recorded product-route promo (boxed set, tin, blister, Elite Trainer Box, prerelease box) is linked to the product its source names: an existing shop product takes the card, and a source-named product the shop did not carry is added as a promo product.',
    'A promo product carries the source’s own name. It has no invented pack count, release date or MSRP: it holds no packs and hands over one recorded promo card when opened. Its shelf price is the average TCGplayer market value of the cards recorded in it, disclosed as an estimated price. Buying and opening it works through the same sealed flow as any other product.',
    'Only plain copies are placed in products. Named holographic variants and staff copies stay out of shop contents because the shop hands over the plain card. Staff and participation hand-out lines are not products, so they are not added to the shop.',
    'Promo products do not leak into the promo-event filter: a card linked to a sold product has a recorded sold-product route, so it is never shown as a promo-event card.',
  ],
}
const shop = JSON.parse(fs.readFileSync('CHANGELOG.json', 'utf8'))
if (shop.entries[0].version === entry.version) throw new Error('already added')
const prev = shop.entries[0]
if (prev.version === '0.95.3' && prev.highlights.length > 1) {
  prev.features = [...prev.highlights.slice(1), ...prev.features]
  prev.highlights = [prev.highlights[0]]
}
shop.entries.unshift(entry)
fs.writeFileSync('CHANGELOG.json', `${JSON.stringify(shop, null, 1)}\n`)
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
pkg.version = entry.version
fs.writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
console.log('added', entry.version, 'entries', shop.entries.length)
