// Combat data for the playable TCG (PLAYABLE-TCG-ROADMAP.md, Slice 0).
//
// The catalogue holds names, HP, types and rarity, but no attacks, Weakness,
// Resistance or Retreat. This service imports those from TCGdex into
// `card_combat`, one row per card, with the source URL and fetch date. A card
// with no row is not playable; the check names it instead of approximating it.
import { db, nowIso } from '../lib/db'

export const TCGDEX_BASE = 'https://api.tcgdex.net/v2/en'

/** Local set id -> TCGdex set id. One modern set first; add only verified maps. */
export const TCGDEX_SET_MAP: Record<string, string> = {
  sv1: 'sv01',
}

type LocalCard = { id: string; number: string; name: string; supertype: string | null }

type TcgdexSetCard = { id: string; localId?: string; name?: string }
type TcgdexSet = { id?: string; cards?: TcgdexSetCard[] }

type TcgdexAttack = {
  name?: string
  cost?: string[]
  damage?: string | number | null
  effect?: string | null
}

type TcgdexWeakness = { type?: string; value?: string }

type TcgdexCard = {
  id: string
  localId?: string
  name?: string
  category?: string
  stage?: string
  evolveFrom?: string
  hp?: number
  types?: string[]
  attacks?: TcgdexAttack[]
  weaknesses?: TcgdexWeakness[]
  resistances?: TcgdexWeakness[]
  retreat?: number
  effect?: string
  suffix?: string
  legal?: { standard?: boolean; expanded?: boolean }
}

export type MissingCombatCard = {
  cardId: string
  name: string
  number: string
  supertype: string | null
  reasons: string[]
}

export type TcgFormat = 'standard' | 'expanded'

export type CardLegality = {
  cardId: string
  format: TcgFormat
  playable: boolean
  reasons: string[]
}

type CombatCheckRow = {
  cardId: string
  name: string
  number: string
  supertype: string | null
  combatId: string | null
  source: string | null
  sourceId: string | null
  sourceUrl: string | null
  fetchedAt: string | null
  category: string | null
  stage: string | null
  evolvesFrom: string | null
  hp: number | null
  types: string | null
  weaknesses: string | null
  resistances: string | null
  retreat: number | null
  attacks: string | null
  effect: string | null
  legalStandard: number | null
  legalExpanded: number | null
}

const COMBAT_CHECK_SELECT = `SELECT c.id AS cardId, c.name AS name, c.number AS number, c.supertype AS supertype,
       cc.card_id AS combatId, cc.source AS source, cc.source_id AS sourceId,
       cc.source_url AS sourceUrl, cc.fetched_at AS fetchedAt, cc.category AS category,
       cc.stage AS stage, cc.evolves_from AS evolvesFrom, cc.hp AS hp,
       cc.types AS types, cc.weaknesses AS weaknesses, cc.resistances AS resistances,
       cc.retreat AS retreat, cc.attacks AS attacks, cc.effect AS effect,
       cc.legal_standard AS legalStandard, cc.legal_expanded AS legalExpanded
FROM cards c
LEFT JOIN card_combat cc ON cc.card_id = c.id`

export type CombatImportResult = {
  setId: string
  tcgdexSetId: string
  localCards: number
  matched: number
  imported: number
  missingMapping: { cardId: string; number: string; name: string }[]
  failed: { cardId: string; tcgdexId: string; error: string }[]
  missing: MissingCombatCard[]
}

function numberKey(value: string): string {
  const text = value.trim()
  return /^\d+$/.test(text) ? String(Number(text)) : text.toLowerCase()
}

function categoryForSupertype(supertype: string | null): string | null {
  if (supertype === 'Pokémon') return 'Pokemon'
  if (supertype === 'Trainer') return 'Trainer'
  if (supertype === 'Energy') return 'Energy'
  return null
}

function jsonArray(value: string | null | undefined): unknown[] | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

async function fetchTcgdexJson<T>(url: string, attempts = 4): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20000)
    try {
      const res = await fetch(url, { signal: controller.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
      return (await res.json()) as T
    } catch (error) {
      lastError = error
      if (attempt === attempts) break
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)))
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

function combatReasons(row: CombatCheckRow): string[] {
  const reasons: string[] = []
  if (!row.combatId) {
    reasons.push('no combat row')
    return reasons
  }
  if (!row.source || !row.sourceId || !row.sourceUrl || !row.fetchedAt) reasons.push('missing source')
  const expected = categoryForSupertype(row.supertype)
  if (expected && row.category && row.category !== expected) reasons.push('category mismatch')
  if (row.supertype === 'Pokémon') {
    if (row.hp == null) reasons.push('missing HP')
    const types = jsonArray(row.types)
    if (!types || types.length === 0) reasons.push('missing types')
    if (!row.stage) reasons.push('missing stage')
    const attacks = jsonArray(row.attacks)
    if (!attacks || attacks.length === 0) reasons.push('missing attacks')
    if (!jsonArray(row.weaknesses)) reasons.push('missing weaknesses')
    if (!jsonArray(row.resistances)) reasons.push('missing resistances')
    if (row.retreat == null) reasons.push('missing retreat')
    if (row.stage && row.stage !== 'Basic' && !row.evolvesFrom) reasons.push('missing evolves-from')
  } else if (row.supertype === 'Trainer') {
    if (!row.effect || !row.effect.trim()) reasons.push('missing effect')
  } else if (row.supertype === 'Energy') {
    const types = jsonArray(row.types)
    if ((!types || types.length === 0) && (!row.effect || !row.effect.trim())) reasons.push('missing effect or types')
  }
  return reasons
}

/** Every card in the set that has no usable combat row, with the reason. */
export function missingCombatCards(setId = 'sv1'): MissingCombatCard[] {
  const rows = db
    .prepare(`${COMBAT_CHECK_SELECT}\nWHERE c.set_id = ?\nORDER BY c.position ASC, c.id ASC`)
    .all(setId) as CombatCheckRow[]
  const missing: MissingCombatCard[] = []
  for (const row of rows) {
    const reasons = combatReasons(row)
    if (reasons.length > 0) {
      missing.push({ cardId: row.cardId, name: row.name, number: row.number, supertype: row.supertype, reasons })
    }
  }
  return missing
}

/**
 * Slice 0 legality helper: a card is playable only when its combat data is
 * present and its set is legal in the chosen format. The format flags come
 * from the imported source, not from a guessed rotation date.
 */
export function cardLegality(cardId: string, format: TcgFormat): CardLegality {
  const row = db.prepare(`${COMBAT_CHECK_SELECT}\nWHERE c.id = ?`).get(cardId) as CombatCheckRow | undefined
  if (!row) return { cardId, format, playable: false, reasons: ['card not found'] }
  const reasons = combatReasons(row)
  if (reasons.length === 0) {
    const legal = format === 'standard' ? row.legalStandard : row.legalExpanded
    if (legal !== 1) reasons.push(`not legal in ${format}`)
  }
  return { cardId, format, playable: reasons.length === 0, reasons }
}

export function isCardPlayable(cardId: string, format: TcgFormat): boolean {
  return cardLegality(cardId, format).playable
}

/**
 * Import one local set from TCGdex. The local card number maps to TCGdex's
 * localId; a missing map or a failed fetch is reported, never guessed.
 */
export async function importTcgdexSet(setId = 'sv1'): Promise<CombatImportResult> {
  const tcgdexSetId = TCGDEX_SET_MAP[setId]
  if (!tcgdexSetId) throw new Error(`No TCGdex set map for ${setId}`)
  const localCards = db
    .prepare('SELECT id, number, name, supertype FROM cards WHERE set_id = ? ORDER BY position ASC, id ASC')
    .all(setId) as LocalCard[]
  if (localCards.length === 0) throw new Error(`No local cards for set ${setId}`)

  const set = await fetchTcgdexJson<TcgdexSet>(`${TCGDEX_BASE}/sets/${tcgdexSetId}`)
  const byNumber = new Map<string, TcgdexSetCard>()
  for (const card of set.cards ?? []) {
    if (card.localId) byNumber.set(numberKey(card.localId), card)
  }

  const missingMapping: CombatImportResult['missingMapping'] = []
  const targets: { local: LocalCard; tcgdexId: string }[] = []
  for (const local of localCards) {
    const hit = byNumber.get(numberKey(local.number))
    if (!hit) {
      missingMapping.push({ cardId: local.id, number: local.number, name: local.name })
      continue
    }
    targets.push({ local, tcgdexId: hit.id })
  }

  const details = new Map<string, TcgdexCard>()
  const failed: CombatImportResult['failed'] = []
  let next = 0
  async function worker(): Promise<void> {
    while (next < targets.length) {
      const target = targets[next++]
      try {
        const detail = await fetchTcgdexJson<TcgdexCard>(`${TCGDEX_BASE}/cards/${target.tcgdexId}`)
        details.set(target.local.id, detail)
      } catch (error) {
        failed.push({
          cardId: target.local.id,
          tcgdexId: target.tcgdexId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))

  const fetchedAt = nowIso()
  const upsert = db.prepare(
    `INSERT INTO card_combat (
       card_id, source, source_id, source_url, fetched_at, category, stage, evolves_from,
       hp, types, weaknesses, resistances, retreat, attacks, effect, suffix,
       legal_standard, legal_expanded
     ) VALUES (
       @cardId, 'tcgdex', @sourceId, @sourceUrl, @fetchedAt, @category, @stage, @evolvesFrom,
       @hp, @types, @weaknesses, @resistances, @retreat, @attacks, @effect, @suffix,
       @legalStandard, @legalExpanded
     )
     ON CONFLICT(card_id) DO UPDATE SET
       source = excluded.source,
       source_id = excluded.source_id,
       source_url = excluded.source_url,
       fetched_at = excluded.fetched_at,
       category = excluded.category,
       stage = excluded.stage,
       evolves_from = excluded.evolves_from,
       hp = excluded.hp,
       types = excluded.types,
       weaknesses = excluded.weaknesses,
       resistances = excluded.resistances,
       retreat = excluded.retreat,
       attacks = excluded.attacks,
       effect = excluded.effect,
       suffix = excluded.suffix,
       legal_standard = excluded.legal_standard,
       legal_expanded = excluded.legal_expanded`,
  )

  let imported = 0
  db.transaction(() => {
    for (const target of targets) {
      const detail = details.get(target.local.id)
      if (!detail) continue
      const expected = categoryForSupertype(target.local.supertype)
      if (expected && detail.category && detail.category !== expected) {
        failed.push({
          cardId: target.local.id,
          tcgdexId: target.tcgdexId,
          error: `category mismatch: local ${target.local.supertype}, TCGdex ${detail.category}`,
        })
        continue
      }
      upsert.run({
        cardId: target.local.id,
        sourceId: detail.id,
        sourceUrl: `${TCGDEX_BASE}/cards/${detail.id}`,
        fetchedAt,
        category: detail.category ?? null,
        stage: detail.stage ?? null,
        evolvesFrom: detail.evolveFrom ?? null,
        hp: detail.hp ?? null,
        types: JSON.stringify(detail.types ?? []),
        weaknesses: JSON.stringify(detail.weaknesses ?? []),
        resistances: JSON.stringify(detail.resistances ?? []),
        retreat: detail.retreat ?? null,
        attacks: JSON.stringify(detail.attacks ?? []),
        effect: detail.effect ?? null,
        suffix: detail.suffix ?? null,
        legalStandard: detail.legal?.standard == null ? null : detail.legal.standard ? 1 : 0,
        legalExpanded: detail.legal?.expanded == null ? null : detail.legal.expanded ? 1 : 0,
      })
      imported++
    }
  })()

  return {
    setId,
    tcgdexSetId,
    localCards: localCards.length,
    matched: targets.length,
    imported,
    missingMapping,
    failed,
    missing: missingCombatCards(setId),
  }
}
