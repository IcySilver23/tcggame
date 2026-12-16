import fs from 'node:fs'
const entry = {
  version: '0.95.3',
  date: '2026-12-16',
  title: 'A filter for promo events',
  highlights: [
    'A new Promo events chip in the Collection shows only promos you could not buy inside a product, such as league, tournament and store-event cards.',
    'Cards that came in a tin, box, blister, Elite Trainer Box or prerelease kit are left out, even when an event also handed one over.',
    'Cards with no recorded route stay out, so the filter never guesses.',
  ],
  features: [
    'The Collection view has a Promo events chip beside Owned only. It asks /api/cards/search for promoEvent=1 and works with the other filters and with paging.',
    'Nine routes count as hand-outs: league, tournament, store-event, movie, magazine, gift-with-purchase, redemption-code, mail-in and store-stamp. Eight routes put a copy inside a sold product: booster, etb, bundle, display, blister, prerelease, gift-box and boxed-set.',
    'A card passes the filter only when it has at least one recorded route and no recorded sold-product route. A Dragon Vault Bagon (blister and Regional Championships) or a POP card (League pack and blister) is excluded, because a copy was for sale inside a product. A 2026 World Championships promo or a movie promo passes.',
    'With the current seeds 350 of the 1,659 cards that carry a route pass the filter. The list is counted, not fixed: it changes as more routes are recorded.',
    'The check file tmp/check-acquisition.ts builds the expected set from the source tables and compares it with the SQL the server uses, and checks named cards on both sides.',
  ],
}
const shop = JSON.parse(fs.readFileSync('CHANGELOG.json', 'utf8'))
if (shop.entries[0].version === entry.version) throw new Error('already added')
const prev = shop.entries[0]
if (prev.version === '0.95.2' && prev.highlights.length > 1) {
  prev.features = [...prev.highlights.slice(1), ...prev.features]
  prev.highlights = [prev.highlights[0]]
}
shop.entries.unshift(entry)
fs.writeFileSync('CHANGELOG.json', `${JSON.stringify(shop, null, 1)}\n`)
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
pkg.version = entry.version
fs.writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`)
console.log('added', entry.version, 'entries', shop.entries.length)
