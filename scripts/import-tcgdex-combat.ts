// Import combat data for one set, a list, or every verified set from TCGdex.
//
//   npm run import:tcgdex-combat -- --set sv1
//   npm run import:tcgdex-combat -- --all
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
  const all = process.argv.includes('--all')
  const requested = argValue('--set') ?? 'sv1'
  const sets = all ? Object.keys(TCGDEX_SET_MAP) : requested.split(',').filter(Boolean)
  for (const setId of sets) {
    if (!TCGDEX_SET_MAP[setId]) {
      console.error(`No TCGdex set map for ${setId}. Known: ${Object.keys(TCGDEX_SET_MAP).join(', ')}`)
      process.exit(1)
    }
  }

  let totalLocal = 0
  let totalImported = 0
  let totalMissing = 0
  let failedSets = 0
  for (const setId of sets) {
    const result = await importTcgdexSet(setId)
    totalLocal += result.localCards
    totalImported += result.imported
    totalMissing += result.missing.length
    const complete = result.missing.length === 0 && result.failed.length === 0
    console.log(
      `TCGdex combat import for ${setId} (${result.tcgdexSetId}): ${result.imported}/${result.localCards} cards stored${complete ? '' : `, ${result.missing.length} missing`}`,
    )
    if (result.missingMapping.length > 0) {
      failedSets++
      console.log(`  missing TCGdex map for ${result.missingMapping.length} card(s):`)
      for (const m of result.missingMapping.slice(0, all ? 5 : result.missingMapping.length)) {
        console.log(`    ${m.cardId} ${m.name} (#${m.number})`)
      }
      if (all && result.missingMapping.length > 5) console.log(`    … ${result.missingMapping.length - 5} more`)
    }
    if (result.failed.length > 0) {
      failedSets++
      console.log(`  failed to import ${result.failed.length} card(s):`)
      for (const f of result.failed.slice(0, all ? 5 : result.failed.length)) {
        console.log(`    ${f.cardId} (${f.tcgdexId}): ${f.error}`)
      }
      if (all && result.failed.length > 5) console.log(`    … ${result.failed.length - 5} more`)
    }
    if (result.missing.length > 0) {
      failedSets++
      if (!all) {
        console.log(`missing combat data for ${result.missing.length} card(s):`)
        for (const m of result.missing) console.log(`  ${m.cardId} ${m.name} (#${m.number}) — ${m.reasons.join(', ')}`)
      }
    }
  }
  console.log(`TCGdex combat import total: ${totalImported}/${totalLocal} cards stored, ${totalMissing} missing`)
  if (failedSets > 0) process.exit(1)
  console.log('PASS 0 missing')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
