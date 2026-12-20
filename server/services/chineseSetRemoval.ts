import { db } from '../lib/db'

// The catalogue is English-only. Older saves can still carry the Simplified
// Chinese sets (Gem Packs, Black Bolt, White Flare, Collection 151 and older
// imports), their cards, products and all the rows that point at them. This
// boot cleanup deletes that whole line once and is a no-op after that.

export function isLegacyChineseSetId(id: string): boolean {
  return /^(cbb|csv|cs\d)/i.test(id)
}

export function isLegacyChineseSeries(series: string | null | undefined): boolean {
  return /chinese/i.test(series ?? '')
}

const SET_WHERE = `(
  id GLOB 'cbb[0-9]*' OR id GLOB 'csv*' OR id GLOB 'cs[0-9]*'
  OR COALESCE(language, '') LIKE 'zh%'
  OR COALESCE(region, '') IN ('CN', 'TW', 'HK')
  OR LOWER(COALESCE(series, '')) LIKE '%chinese%'
  OR LOWER(COALESCE(name, '')) LIKE '%chinese%'
)`
const SET_SUB = `(SELECT id FROM sets WHERE ${SET_WHERE})`
const CARD_SUB = `(SELECT id FROM cards WHERE set_id IN ${SET_SUB})`
const PROD_WHERE = `(
  set_id IN ${SET_SUB}
  OR id GLOB 'cbb[0-9]*' OR id GLOB 'csv*' OR id GLOB 'cs[0-9]*'
  OR COALESCE(description, '') LIKE '%¥%'
)`
const PROD_SUB = `(SELECT id FROM pack_products WHERE ${PROD_WHERE})`
const INV_SUB = `(SELECT id FROM inventory WHERE card_id IN ${CARD_SUB})`

const CARD_COLS = new Set(['card_id', 'best_card_id', 'chase_card_id'])
const PROD_COLS = new Set(['product_id', 'pack_product_id'])
const SET_COLS = new Set(['set_id'])
const INV_COLS = new Set(['inventory_id'])
const PARENT_TABLES = new Set(['cards', 'pack_products', 'sets'])

function tableExists(name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
}

function tableColumns(name: string): string[] {
  return db.prepare(`PRAGMA table_info("${name}")`).all().map((c: any) => c.name as string)
}

function extraCondition(table: string, col: string): string | null {
  const q = `"${col}"`
  if (table === 'live_items' && col === 'show_id') {
    return `${q} IN (SELECT id FROM live_shows WHERE product_id IN ${PROD_SUB} OR best_card_id IN ${CARD_SUB})`
  }
  if (table === 'stream_break_pulls' && col === 'break_id') {
    return `${q} IN (SELECT id FROM stream_breaks WHERE product_id IN ${PROD_SUB} OR set_id IN ${SET_SUB})`
  }
  if (table === 'stream_breaks' && col === 'stream_id') {
    return `${q} IN (SELECT id FROM streams WHERE product_id IN ${PROD_SUB} OR set_id IN ${SET_SUB} OR best_card_id IN ${CARD_SUB})`
  }
  if (table === 'local_listings' && col === 'item_ref') {
    return `${q} IN ${PROD_SUB}`
  }
  return null
}

function chineseDoneIds(): string[] {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'sync:doneIds'").get() as { value: string } | undefined
  if (!row) return []
  try {
    const ids = JSON.parse(row.value)
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && isLegacyChineseSetId(id)) : []
  } catch {
    return []
  }
}

/**
 * Remove all legacy Chinese catalog rows from an older save. Safe to call on
 * every boot. Returns the number of Chinese sets that were removed.
 */
export function removeLegacyChineseSets(): number {
  const needsCleanup = db.prepare(`
    SELECT
      EXISTS(SELECT 1 FROM sets WHERE ${SET_WHERE}) OR
      EXISTS(SELECT 1 FROM cards WHERE set_id IN ${SET_SUB}) OR
      EXISTS(SELECT 1 FROM pack_products WHERE ${PROD_WHERE}) OR
      EXISTS(SELECT 1 FROM meta WHERE
        (key = 'catalog:regionalReleases' AND (value LIKE '%Chinese%' OR value LIKE '%Gem Pack%' OR value LIKE '%cbb%')) OR
        key LIKE 'catalog:release:zh%'
      ) OR
      EXISTS(SELECT 1 FROM activity_log WHERE
        message LIKE '%Chinese%' OR message LIKE '%Collection 151%' OR href LIKE '%cbb%' OR href LIKE '%csv%'
      )
    AS needed
  `).get() as { needed: number }
  if (!needsCleanup.needed && chineseDoneIds().length === 0) return 0

  const setsBefore = db.prepare(`SELECT COUNT(*) AS n FROM sets WHERE ${SET_WHERE}`).get() as { n: number }

  const run = db.transaction(() => {
    // Deleting child rows before their parents is enough for all current
    // tables, but defer the checks so table order cannot trip the cleanup on
    // an older save with a table we did not list first.
    db.pragma('defer_foreign_keys = ON')

    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    ).all().map((r: any) => r.name as string)

    for (const table of tables) {
      if (PARENT_TABLES.has(table)) continue
      const cols = tableColumns(table)
      const conditions: string[] = []
      for (const col of cols) {
        if (CARD_COLS.has(col)) conditions.push(`"${col}" IN ${CARD_SUB}`)
        else if (PROD_COLS.has(col)) conditions.push(`"${col}" IN ${PROD_SUB}`)
        else if (SET_COLS.has(col)) conditions.push(`"${col}" IN ${SET_SUB}`)
        else if (INV_COLS.has(col)) conditions.push(`"${col}" IN ${INV_SUB}`)
        const extra = extraCondition(table, col)
        if (extra) conditions.push(extra)
      }
      if (conditions.length) {
        db.prepare(`DELETE FROM "${table}" WHERE ${conditions.join(' OR ')}`).run()
      }
    }

    // A rival vendor may have been waiting to deal a Chinese product.
    if (tableExists('rival_memory') && tableColumns('rival_memory').includes('pending_product')) {
      db.prepare(`UPDATE rival_memory SET pending_product = NULL WHERE pending_product IN ${PROD_SUB}`).run()
    }

    db.prepare(`DELETE FROM cards WHERE set_id IN ${SET_SUB}`).run()
    db.prepare(`DELETE FROM pack_products WHERE ${PROD_WHERE}`).run()
    db.prepare(`DELETE FROM sets WHERE ${SET_WHERE}`).run()

    // Drop old activity feed lines and release markers that name the removed
    // sets, so nothing points at a set that is gone.
    db.prepare(
      "DELETE FROM activity_log WHERE message LIKE '%Chinese%' OR message LIKE '%Collection 151%' OR href LIKE '%cbb%' OR href LIKE '%csv%'"
    ).run()
    db.prepare(
      "DELETE FROM meta WHERE key = 'catalog:regionalReleases' AND (value LIKE '%Chinese%' OR value LIKE '%Gem Pack%' OR value LIKE '%cbb%')"
    ).run()
    db.prepare("DELETE FROM meta WHERE key LIKE 'catalog:release:zh%'").run()

    // Drop the removed set ids from the sync checkpoints too. The sync also
    // skips Chinese sets from upstream, so a later refresh cannot bring them
    // back.
    const doneRow = db.prepare("SELECT value FROM meta WHERE key = 'sync:doneIds'").get() as { value: string } | undefined
    if (doneRow) {
      try {
        const ids = JSON.parse(doneRow.value)
        if (Array.isArray(ids)) {
          const kept = ids.filter((id) => typeof id === 'string' && !isLegacyChineseSetId(id))
          if (kept.length !== ids.length) {
            db.prepare("UPDATE meta SET value = ? WHERE key = 'sync:doneIds'").run(JSON.stringify(kept))
          }
        }
      } catch { /* leave a malformed checkpoint alone */ }
    }
    const syncSet = db.prepare("SELECT value FROM meta WHERE key = 'sync:set'").get() as { value: string } | undefined
    if (syncSet && typeof syncSet.value === 'string' && isLegacyChineseSetId(syncSet.value)) {
      db.prepare("DELETE FROM meta WHERE key = 'sync:set'").run()
    }
  })

  run()
  return setsBefore.n
}
