// Import combat data for one modern set from TCGdex.
//
//   npm run import:tcgdex-combat -- --set sv1
//
// Writes `card_combat` in the current save (TCGLIFE_HOME or data/tcglife.db).
// A card that cannot be mapped or fetched is reported and left missing; the
// importer exits non-zero so a partial import is never mistaken for complete.
import { importTcgdexSet, TCGDEX_SET_MAP } from '../server/services/tcgcombat'

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

async function main() {
  const setId = argValue('--set') ?? 'sv1'
  if (!TCGDEX_SET_MAP[setId]) {
    console.error(`No TCGdex set map for ${setId}. Known: ${Object.keys(TCGDEX_SET_MAP).join(', ')}`)
    process.exit(1)
  }
  const result = await importTcgdexSet(setId)
  console.log(
    `TCGdex combat import for ${setId} (${result.tcgdexSetId}): ${result.imported}/${result.localCards} cards stored`,
  )
  if (result.missingMapping.length > 0) {
    console.log(`missing TCGdex map for ${result.missingMapping.length} card(s):`)
    for (const m of result.missingMapping) console.log(`  ${m.cardId} ${m.name} (#${m.number})`)
  }
  if (result.failed.length > 0) {
    console.log(`failed to import ${result.failed.length} card(s):`)
    for (const f of result.failed) console.log(`  ${f.cardId} (${f.tcgdexId}): ${f.error}`)
  }
  if (result.missing.length > 0) {
    console.log(`missing combat data for ${result.missing.length} card(s):`)
    for (const m of result.missing) console.log(`  ${m.cardId} ${m.name} (#${m.number}) — ${m.reasons.join(', ')}`)
    process.exit(1)
  }
  console.log('PASS 0 missing')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
