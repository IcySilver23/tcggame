// Slice 0 check — every card in the modern set has sourced combat data.
//
//   npm run check:moves
//   npm run check:moves -- --set sv1
//
// Reads the current save (TCGLIFE_HOME or data/tcglife.db). Names every card
// that has no usable combat row and exits non-zero when any is missing.
import { db } from '../server/lib/db'
import { missingCombatCards } from '../server/services/tcgcombat'

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const setId = argValue('--set') ?? 'sv1'
const total = (db.prepare('SELECT COUNT(*) AS n FROM cards WHERE set_id = ?').get(setId) as { n: number }).n
if (total === 0) {
  console.error(`No cards found for set ${setId}`)
  process.exit(1)
}
const missing = missingCombatCards(setId)
console.log(`combat data for ${setId}: ${total - missing.length}/${total} cards complete`)
if (missing.length > 0) {
  console.log(`missing combat data for ${missing.length} card(s):`)
  for (const m of missing) {
    console.log(`  ${m.cardId}  ${m.name}  (#${m.number}) — ${m.reasons.join(', ')}`)
  }
  process.exit(1)
}
console.log('PASS 0 missing')
