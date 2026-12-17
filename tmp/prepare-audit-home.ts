// Bring a copy of the save to the state a boot would leave it in.
//
// The sealed audit runs on an isolated copy of data/tcglife.db, and until now it read
// that copy exactly as it was on disk. A save whose release marker predates the shipped
// release files, or one that holds a set's cards without its pull table, therefore failed
// the audit for a reason no player could ever hit: the app heals both at boot. This does
// the same two things on the copy — apply the release lines whose marker is stale, then
// build the pull table for any set that has cards and products but no table — so the gate
// measures what the shop would actually serve.
//
// It is idempotent: a copy that has already booted applies nothing and builds nothing.
import { db } from '../server/lib/db'
import { applyReleaseLines } from '../server/services/localcatalog'
import { buildPullTable } from '../server/services/packs'

const applied = applyReleaseLines()
for (const { line, result } of applied) {
  console.log(`release ${line}: ${result.rebuilt.length} table(s) rebuilt`)
}
if (applied.length === 0) console.log('release lines: every marker current, nothing applied')

const missing = db
  .prepare(
    `SELECT DISTINCT pp.set_id AS setId FROM pack_products pp
     WHERE EXISTS (SELECT 1 FROM cards c WHERE c.set_id = pp.set_id)
       AND EXISTS (SELECT 1 FROM pack_products b WHERE b.id = pp.set_id || '-booster')
       AND NOT EXISTS (SELECT 1 FROM pack_product_cards pc WHERE pc.pack_product_id = pp.set_id || '-booster')`,
  )
  .all() as { setId: string }[]

for (const { setId } of missing) {
  buildPullTable(setId)
  console.log(`pull table: built the missing table for ${setId}`)
}
console.log(`prepared: ${applied.length} release line(s) applied, ${missing.length} pull table(s) built`)
