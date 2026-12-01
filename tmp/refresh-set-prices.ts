// Pull a set's solved prices from server/catalog/releases/zh-cn.json into the dev save.
//
//   npx tsx tmp/refresh-set-prices.ts csv9
//   npx tsx tmp/refresh-set-prices.ts csv1 csv2 csv3 --dry
//
// The release loader seeds prices once and never overwrites them, so a save that booted
// the line before tmp/reprice-release.ts solved it holds the earlier tier. Chinese sets
// have no external price feed, so the file is the authority: this copies its numbers in
// (absolute, never a scale factor, so stale rounding does not compound).
//
// `--dry` writes nothing and says what a real run would do: the rows it would change and
// the rows it would INSERT. An insert is not a gap — it is a card the save carries with
// no price row for that variant yet, which is exactly what the release loader would seed.
// Only a card the save does not hold at all is reported as missing (and fails the run).
import { describeSync, syncSetPrices } from './set-prices'

const args = process.argv.slice(2)
const dry = args.includes('--dry')
const ids = args.filter((a) => !a.startsWith('--'))
if (!ids.length) {
  console.error('usage: npx tsx tmp/refresh-set-prices.ts <setId...> [--dry]')
  process.exit(2)
}

let failed = 0
for (const id of ids) {
  const result = syncSetPrices(id, { dry })
  console.log(describeSync(id, result, 'the save', dry))
  if (result.missing) failed++
  if (result.rows && result.cards !== result.rows + result.inserted + result.wouldInsert) {
    console.log(`  note: the save carries ${result.rows} row(s) for ${result.cards} priced card(s)`)
  }
}
process.exit(failed ? 1 : 0)
