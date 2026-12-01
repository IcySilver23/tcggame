// Solve an imported set's card prices against the shop's OWN rip estimate.
//
//   npx tsx tmp/reprice-release.ts csv1
//   npx tsx tmp/reprice-release.ts csv1 1.41 0.80   (sticker override, target override)
//
// Why this exists. `market.valueOf()` does not return the number stored in
// `price_records`: it multiplies it by `regimes.factor(cardId)` — the market weather
// (phase drift × a ±6% stable per-card wobble × seasonal calendar × the set's
// demographic scene). On this save CSV1's 167 cards swing from ×1.24 to ×1.57, mean
// ×1.37. Sealed products are priced from `msrp`, which does not ride that weather, so
// the ratio between a pack's rip value and its sticker moves with the market: a bull
// phase lifts every pack's rip above its price, a bear phase sinks it. That is the
// whole of the "1.26x gap" — no estimator bug, and no constant that stays true.
//
// So the emitter scales card prices against their researched anchor (85% of the
// sticker on the stored numbers), and this script closes the last loop: it applies the
// release to a scratch copy, asks `estimatePackValue` what the pack reads in-game at
// today's weather, and multiplies the stored prices by target/estimate so the shop
// shows 85% of the sticker. The release note states the weather it was solved at,
// because the number is only true for that weather — the game is meant to breathe.
import fs from 'node:fs'
import path from 'node:path'
import { CN_SETS } from './cn-sets.mjs'
import { copySave } from './save-copy.mjs'

const [setId, packUsdArg, targetArg] = process.argv.slice(2)
if (!setId) throw new Error('usage: tsx tmp/reprice-release.ts <setId> [packUsd] [target=0.85]')
const cfg = CN_SETS[setId]
// The sticker lives in the import config, so it cannot be typed wrong on a reprice. The
// six Sword & Shield sets and CS2 are priced the same way but are not in that config, so
// they pass their sticker on the command line instead of growing a second copy of it.
const packUsd = Number(packUsdArg ?? cfg?.stickerUsd)
if (!(packUsd > 0)) {
  throw new Error(`unknown set ${setId}: pass its sticker, e.g. tsx tmp/reprice-release.ts ${setId} 1.41`)
}
const target = Number(targetArg ?? 0.85)

const HOME = path.resolve(`tmp/reprice-${setId}`)
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
// One consistent snapshot, not a main file plus whatever the WAL held a moment later:
// the dev server may be writing while a solve runs, and a mixed copy would price this
// set against a market that never existed.
copySave(path.join('data', 'tcglife.db'), path.join(HOME, 'data', 'tcglife.db'))
process.env.TCGLIFE_HOME = HOME

const { db } = await import('../server/lib/db')
const packs = await import('../server/services/packs')
const regimes = await import('../server/services/regimes')
const localcatalog = await import('../server/services/localcatalog')
const { writeRelease } = await import('./release-file.mjs')

// Apply the release as it stands, into the scratch save.
db.pragma('foreign_keys = OFF')
db.prepare(`DELETE FROM pack_product_cards WHERE pack_product_id IN (SELECT id FROM pack_products WHERE set_id = ?)`).run(setId)
db.prepare(`DELETE FROM price_records WHERE card_id LIKE ?`).run(`${setId}-%`)
db.prepare(`DELETE FROM cards WHERE set_id = ?`).run(setId)
db.prepare(`DELETE FROM pack_products WHERE set_id = ?`).run(setId)
db.prepare(`DELETE FROM sets WHERE id = ?`).run(setId)
db.prepare(`DELETE FROM meta WHERE key IN ('catalog:regionalReleases', 'catalog:release:zh-CN')`).run()
db.pragma('foreign_keys = ON')
localcatalog.applyReleaseLine('zh-CN')

const est = packs.estimatePackValue(setId)
const want = target * packUsd
const k = want / est.avg
const ids = (db.prepare('SELECT id FROM cards WHERE set_id = ?').all(setId) as { id: string }[]).map((r) => r.id)
const weather = ids.map((id) => regimes.factor(id))

const file = 'server/catalog/releases/zh-cn.json'
const out = JSON.parse(fs.readFileSync(file, 'utf8'))
let touched = 0
for (const card of out.cards) {
  if (card.set_id !== setId || !card.price) continue
  // Four decimals, not cents: most of a Chinese set's body cards are worth two cents,
  // so rounding the solved price to the cent lost a third of the pack on Stellar
  // Crystal (k 0.49 turned $0.02 cards into the $0.01 floor) and the pack read $0.75
  // against a $1.20 target. The floor stays at the smallest amount a card can cost.
  card.price = { ...card.price, market: Math.max(0.01, Math.round(card.price.market * k * 1e4) / 1e4) }
  touched++
}
writeRelease(file, out)

// The save seeds a set's prices once (the loader refuses to overwrite a real market
// sync), so a dev server that booted the release before this solve keeps the earlier
// tier and the pack reads above its sticker. Land the solved numbers in the save too —
// the file is the only price authority Chinese cards have.
const { syncSetPrices, describeSync } = await import('./set-prices')
console.log(describeSync(setId, syncSetPrices(setId), 'the save'))
console.log(
  `${setId}: rip $${est.avg.toFixed(3)} on $${packUsd.toFixed(2)} → k ${k.toFixed(4)} applied to ${touched}/${ids.length} card prices`,
)
console.log(
  `market weather over the set: mean ×${(weather.reduce((a, b) => a + b, 0) / weather.length).toFixed(3)} · ` +
    `×${Math.min(...weather).toFixed(2)}–×${Math.max(...weather).toFixed(2)}`,
)
console.log(`target rip $${want.toFixed(2)} · re-run: npx tsx tmp/check-cn-set.ts ${setId}`)
