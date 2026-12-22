// Combat data for the playable TCG (PLAYABLE-TCG-ROADMAP.md, Slice 0).
//
// The catalogue holds names, HP, types and rarity, but no attacks, Weakness,
// Resistance or Retreat. This service imports those from TCGdex into
// `card_combat`, one row per card, with the source URL and fetch date. A card
// with no row is not playable; the check names it instead of approximating it.
import { db, nowIso } from '../lib/db'
import { TCGDEX_SET_MAP } from './tcgdex-set-map'

export { TCGDEX_SET_MAP }

// Local rule errata for cards whose TCGdex text differs from the rule this
// build plays. The importer and the battle loader read the effective text from
// here so an import cannot put the old wording back into play.
export const CARD_RULE_OVERRIDES: Record<string, { effect: string; note: string }> = {
  'me55-128': {
    effect:
      'You can use this card only if you discard 2 other cards from your hand.\nSearch your deck for a Pokémon, reveal it, and put it into your hand. Then, shuffle your deck.',
    note: 'The source combat row has no effect text for this 30th Celebration Ultra Ball; the effect text is the same card as printed in the Mega Evolution Series (me1-131).',
  },
  'me3-87': {
    effect:
      'As long as this card is attached to a Pokémon, it provides {F} Energy.\nThe {F} Pokémon this card is attached to takes 30 less damage from attacks (after applying Weakness and Resistance).',
    note: 'Battle rule: the Fighting Pokémon this card is attached to takes 30 less attack damage. The printed card text does not match this build.',
  },
}

export function effectiveCardEffect(cardId: string, effect: string | null): string | null {
  return CARD_RULE_OVERRIDES[cardId]?.effect ?? effect
}

export function cardRulesNote(cardId: string): string | null {
  return CARD_RULE_OVERRIDES[cardId]?.note ?? null
}

const TCGDEX_BASE = 'https://api.tcgdex.net/v2/en'

type LocalCard = {
  id: string
  number: string
  name: string
  supertype: string | null
  subtypes: string | null
  types: string | null
  hp: number | null
}

type TcgdexSetCard = { id: string; localId?: string; name?: string }
type TcgdexSet = { cards?: TcgdexSetCard[] }

type TcgdexAttack = {
  name?: string
  cost?: string[]
  damage?: string | number | null
  effect?: string | null
}

type TcgdexWeakness = { type?: string; value?: string }

type TcgdexAbility = { type?: string; name?: string; effect?: string }

type TcgdexCard = {
  id: string
  name?: string
  category?: string
  stage?: string
  evolveFrom?: string
  hp?: number
  types?: string[]
  abilities?: TcgdexAbility[]
  attacks?: TcgdexAttack[]
  weaknesses?: TcgdexWeakness[]
  resistances?: TcgdexWeakness[]
  retreat?: number
  effect?: string
  legal?: { standard?: boolean; expanded?: boolean }
}

export type MissingCombatCard = {
  cardId: string
  name: string
  number: string
  supertype: string | null
  reasons: string[]
}

export type TcgFormat = 'standard' | 'expanded' | 'unlimited'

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
  stage: string | null
  evolvesFrom: string | null
  hp: number | null
  types: string | null
  weaknesses: string | null
  resistances: string | null
  retreat: number | null
  attacks: string | null
  abilities: string | null
  effect: string | null
  legalStandard: number | null
  legalExpanded: number | null
}

const COMBAT_CHECK_SELECT = `SELECT c.id AS cardId, c.name AS name, c.number AS number, c.supertype AS supertype,
       cc.card_id AS combatId, cc.source AS source, cc.source_id AS sourceId,
       cc.source_url AS sourceUrl, cc.fetched_at AS fetchedAt,
       cc.stage AS stage, cc.evolves_from AS evolvesFrom, cc.hp AS hp,
       cc.types AS types, cc.weaknesses AS weaknesses, cc.resistances AS resistances,
       cc.retreat AS retreat, cc.attacks AS attacks, cc.abilities AS abilities, cc.effect AS effect,
       cc.legal_standard AS legalStandard, cc.legal_expanded AS legalExpanded
FROM cards c
LEFT JOIN card_combat cc ON cc.card_id = c.id`

export type CombatImportResult = {
  setId: string
  tcgdexSetId: string
  localCards: number
  imported: number
  missingMapping: { cardId: string; number: string; name: string }[]
  failed: { cardId: string; tcgdexId: string; error: string }[]
  missing: MissingCombatCard[]
}

function numberKey(value: string): string {
  const text = value.trim().toLowerCase()
  const match = /^([a-z]*?)(\d+)([a-z]?)$/.exec(text)
  if (match) return `${match[1]}${Number(match[2])}${match[3]}`
  return text
}

function nameKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/♀/g, ' F ')
    .replace(/♂/g, ' M ')
    .replace(/[★☆]/g, ' Star ')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .replace(/^basic/, '')
    .replace(/lvx$/, '')
}

function namesCompatible(localName: string, tcgdexName: string): boolean {
  const a = nameKey(localName)
  const b = nameKey(tcgdexName)
  if (a === b) return true
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return true
  // One-letter spelling variation, e.g. Imposter/Impostor, at the same
  // collector number within the same set.
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
      continue
    }
    if (++edits > 1) return false
    if (a.length > b.length) i++
    else if (b.length > a.length) j++
    else {
      i++
      j++
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

function stageFromLocal(subtypes: string | null): string | null {
  const parsed = jsonArray(subtypes)
  if (!parsed) return null
  for (const subtype of parsed) {
    if (typeof subtype !== 'string') continue
    const compact = subtype.replace(/\s+/g, '')
    if (compact === 'Basic') return 'Basic'
    if (compact === 'Stage1') return 'Stage1'
    if (compact === 'Stage2') return 'Stage2'
  }
  return null
}

const BASIC_ENERGY_TYPES = [
  'Grass',
  'Fire',
  'Water',
  'Lightning',
  'Psychic',
  'Fighting',
  'Darkness',
  'Metal',
  'Fairy',
  'Dragon',
  'Colorless',
]

/** A basic Energy's printed name gives its type when TCGdex omits `types`. */
function energyTypeFromName(name: string): string[] {
  const match = /^(Basic )?([A-Za-z]+) Energy$/.exec(name.trim())
  if (!match) return []
  const type = BASIC_ENERGY_TYPES.find((candidate) => candidate.toLowerCase() === match[2].toLowerCase())
  return type ? [type] : []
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
    const effect = effectiveCardEffect(row.cardId, row.effect)
    if (!effect || !effect.trim()) reasons.push('missing effect')
  } else if (row.supertype === 'Energy') {
    const types = jsonArray(row.types)
    const effect = effectiveCardEffect(row.cardId, row.effect)
    if ((!types || types.length === 0) && (!effect || !effect.trim())) reasons.push('missing effect or types')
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
  if (reasons.length === 0 && format !== 'unlimited') {
    const legal = format === 'standard' ? row.legalStandard : row.legalExpanded
    if (legal !== 1) reasons.push(`not legal in ${format}`)
  }
  return { cardId, format, playable: reasons.length === 0, reasons }
}

/**
 * Import one local set from TCGdex. The local card number maps to TCGdex's
 * localId; a missing map or a failed fetch is reported, never guessed.
 */
export async function importTcgdexSet(setId = 'sv1'): Promise<CombatImportResult> {
  const tcgdexSetId = TCGDEX_SET_MAP[setId]
  if (!tcgdexSetId) throw new Error(`No TCGdex set map for ${setId}`)
  const localCards = db
    .prepare('SELECT id, number, name, supertype, subtypes, types, hp FROM cards WHERE set_id = ? ORDER BY position ASC, id ASC')
    .all(setId) as LocalCard[]
  if (localCards.length === 0) throw new Error(`No local cards for set ${setId}`)

  const set = await fetchTcgdexJson<TcgdexSet>(`${TCGDEX_BASE}/sets/${tcgdexSetId}`)
  const byNumber = new Map<string, TcgdexSetCard>()
  for (const card of set.cards ?? []) {
    if (card.localId) byNumber.set(numberKey(card.localId), card)
  }

  const missingMapping: CombatImportResult['missingMapping'] = []
  const failed: CombatImportResult['failed'] = []
  const targets: { local: LocalCard; tcgdexId: string }[] = []
  for (const local of localCards) {
    const hit = byNumber.get(numberKey(local.number))
    if (!hit) {
      missingMapping.push({ cardId: local.id, number: local.number, name: local.name })
      continue
    }
    if (hit.name && !namesCompatible(local.name, hit.name)) {
      failed.push({
        cardId: local.id,
        tcgdexId: hit.id,
        error: `name mismatch: local ${local.name}, TCGdex ${hit.name}`,
      })
      continue
    }
    targets.push({ local, tcgdexId: hit.id })
  }

  const details = new Map<string, TcgdexCard>()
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
  await Promise.all(Array.from({ length: 24 }, worker))

  const fetchedAt = nowIso()
  const upsert = db.prepare(
    `INSERT INTO card_combat (
       card_id, source, source_id, source_url, fetched_at, stage, evolves_from,
       hp, types, weaknesses, resistances, retreat, attacks, abilities, effect,
       legal_standard, legal_expanded
     ) VALUES (
       @cardId, 'tcgdex', @sourceId, @sourceUrl, @fetchedAt, @stage, @evolvesFrom,
       @hp, @types, @weaknesses, @resistances, @retreat, @attacks, @abilities, @effect,
       @legalStandard, @legalExpanded
     )
     ON CONFLICT(card_id) DO UPDATE SET
       source = excluded.source,
       source_id = excluded.source_id,
       source_url = excluded.source_url,
       fetched_at = excluded.fetched_at,
       stage = excluded.stage,
       evolves_from = excluded.evolves_from,
       hp = excluded.hp,
       types = excluded.types,
       weaknesses = excluded.weaknesses,
       resistances = excluded.resistances,
       retreat = excluded.retreat,
       attacks = excluded.attacks,
       abilities = excluded.abilities,
       effect = excluded.effect,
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
      const localTypes = jsonArray(target.local.types)?.filter((value): value is string => typeof value === 'string') ?? []
      const types =
        detail.types && detail.types.length > 0
          ? detail.types
          : localTypes.length > 0
            ? localTypes
            : detail.category === 'Energy'
              ? energyTypeFromName(detail.name ?? target.local.name)
              : []
      upsert.run({
        cardId: target.local.id,
        sourceId: detail.id,
        sourceUrl: `${TCGDEX_BASE}/cards/${detail.id}`,
        fetchedAt,
        stage: detail.stage ?? stageFromLocal(target.local.subtypes),
        evolvesFrom: detail.evolveFrom ?? null,
        hp: detail.hp ?? target.local.hp ?? null,
        types: JSON.stringify(types),
        weaknesses: JSON.stringify(detail.weaknesses ?? []),
        resistances: JSON.stringify(detail.resistances ?? []),
        retreat: detail.retreat ?? null,
        attacks: JSON.stringify(detail.attacks ?? []),
        abilities: JSON.stringify(
          (detail.abilities ?? []).map((ability) => ({
            type: ability.type ?? 'Ability',
            name: ability.name ?? '',
            effect: ability.effect ?? '',
          })),
        ),
        effect: effectiveCardEffect(target.local.id, detail.effect ?? null),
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
    imported,
    missingMapping,
    failed,
    missing: missingCombatCards(setId),
  }
}
