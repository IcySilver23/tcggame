// Promo cards whose pokemontcg.io art URL returns 404. The catalogue still
// holds the rows, so the app showed the fallback card back for every copy.
// McDonald's 2014, 2015, 2017 and 2018 (48 cards), plus Tropical Tidal Wave
// (HGSS18) and SVP 102. All 50 have art on Scrydex at the card id.
//
// Idempotent: only rows still pointing at pokemontcg.io are rewritten.
import { db } from '../lib/db'
import { markCatalogChanged } from '../lib/derived-cache'

const BROKEN_SETS = ['mcd14', 'mcd15', 'mcd17', 'mcd18']
const BROKEN_IDS = ['hsp-HGSS18', 'svp-102']
const OLD_PREFIX = 'https://images.pokemontcg.io/'

export function repairPromoImages(): { repaired: number } {
  const scrydex = 'https://images.scrydex.com/pokemon/'
  const update = db.prepare(
    `UPDATE cards SET image_small = ?, image_large = ?
     WHERE id = ? AND image_small LIKE ?`,
  )
  let repaired = 0
  const fix = (id: string) => {
    repaired += update.run(`${scrydex}${id}/small`, `${scrydex}${id}/large`, id, `${OLD_PREFIX}%`).changes
  }
  for (const id of BROKEN_IDS) fix(id)
  const ph = BROKEN_SETS.map(() => '?').join(',')
  const rows = db
    .prepare(`SELECT id FROM cards WHERE set_id IN (${ph}) AND image_small LIKE ?`)
    .all(...BROKEN_SETS, `${OLD_PREFIX}%`) as { id: string }[]
  for (const row of rows) fix(row.id)
  if (repaired > 0) {
    markCatalogChanged()
    console.log(`[catalog] restored art URLs for ${repaired} promo card(s)`)
  }
  return { repaired }
}
