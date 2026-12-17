// Deck builder for the playable TCG (PLAYABLE-TCG-ROADMAP.md, Slice 2).
//
// A deck is 60 card ids the player owns in the collection. Building, saving
// and battling never change inventory quantities: the deck is a list, not a
// second copy of the cards. Every refusal names the reason so the builder can
// show why a deck is illegal.
import { db, nowIso } from '../lib/db'
import type { TcgFormat } from './tcgcombat'
import { createBattle, validateBattleDeck, type BattleState } from './tcgbattle'

export const DECK_SIZE = 60
const DEFAULT_FORMAT: TcgFormat = 'unlimited'

// Free loaner deck for new players. It uses real cards and never touches the
// collection, so a fresh account can start battling before opening packs.
export const STARTER_DECK_NAME = 'Starter Loaner Deck'
export const STARTER_DECK_CARDS: string[] = [
  ...Array(4).fill('sv1-119'),
  ...Array(4).fill('sv1-112'),
  ...Array(4).fill('sv1-115'),
  ...Array(48).fill('sv1-258'),
]

export type OwnedCard = {
  cardId: string
  name: string
  setId: string
  number: string
  supertype: string | null
  rarity: string | null
  imageSmall: string | null
  owned: number
  hasCombat: boolean
}

export type DeckValidation = {
  ok: boolean
  reasons: string[]
  count: number
  format: TcgFormat
}

export type SavedDeck = {
  id: number
  name: string
  format: TcgFormat
  cards: string[]
  createdAt: string
  updatedAt: string
}

export type SaveDeckResult =
  | { ok: true; deck: SavedDeck }
  | { ok: false; reasons: string[] }

type DeckRow = {
  id: number
  name: string
  format: string
  cards: string
  created_at: string
  updated_at: string
}

function parseCards(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function rowToDeck(row: DeckRow): SavedDeck {
  return {
    id: row.id,
    name: row.name,
    format: row.format === 'standard' ? 'standard' : row.format === 'unlimited' ? 'unlimited' : row.format === 'expanded' ? 'expanded' : DEFAULT_FORMAT,
    cards: parseCards(row.cards),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** Owned collection copies, summed across rows, for the deck builder. */
export function ownedCards(): OwnedCard[] {
  const rows = db
    .prepare(
      `SELECT i.card_id AS cardId, c.name AS name, c.set_id AS setId, c.number AS number,
              c.supertype AS supertype, c.rarity AS rarity, c.image_small AS imageSmall,
              SUM(i.quantity) AS owned,
              CASE WHEN cc.card_id IS NOT NULL THEN 1 ELSE 0 END AS hasCombat
       FROM inventory i
       JOIN cards c ON c.id = i.card_id
       LEFT JOIN card_combat cc ON cc.card_id = c.id
       WHERE i.status = 'collection' AND i.quantity > 0
       GROUP BY i.card_id
       ORDER BY c.name COLLATE NOCASE ASC, i.card_id ASC`,
    )
    .all() as (Omit<OwnedCard, 'hasCombat'> & { hasCombat: number })[]
  return rows.map((row) => ({ ...row, hasCombat: row.hasCombat === 1 }))
}

function ownedCountMap(): Map<string, number> {
  return new Map(ownedCards().map((card) => [card.cardId, card.owned]))
}

function cardLabel(cardId: string): string {
  const row = db.prepare('SELECT name FROM cards WHERE id = ?').get(cardId) as { name: string } | undefined
  return row ? `${cardId} (${row.name})` : cardId
}

/**
 * Validate a deck against the collection and battle-lite rules. Reasons cover
 * wrong count, unowned copies, missing combat data, format bans and the
 * battle-lite card rules.
 */
export function validateDeck(cards: string[], format: TcgFormat = DEFAULT_FORMAT): DeckValidation {
  const reasons = new Set<string>()
  if (format !== 'standard' && format !== 'expanded' && format !== 'unlimited') reasons.add(`unknown format: ${String(format)}`)
  if (cards.length !== DECK_SIZE) reasons.add(`deck has ${cards.length} cards; a legal deck needs ${DECK_SIZE}`)

  const owned = ownedCountMap()
  const counts = new Map<string, number>()
  for (const cardId of cards) counts.set(cardId, (counts.get(cardId) ?? 0) + 1)
  for (const [cardId, count] of counts) {
    const have = owned.get(cardId) ?? 0
    if (count > have) reasons.add(`${cardLabel(cardId)}: deck has ${count} copies; you own ${have}`)
  }

  for (const reason of validateBattleDeck(cards, format).reasons) reasons.add(reason)
  return { ok: reasons.size === 0, reasons: [...reasons], count: cards.length, format }
}

export function starterDeckInfo(): { name: string; format: TcgFormat; cards: string[]; description: string } {
  return {
    name: STARTER_DECK_NAME,
    format: 'unlimited',
    cards: [...STARTER_DECK_CARDS],
    description: 'Free loaner deck with real cards. It does not use or change your collection.',
  }
}

export function listDecks(): SavedDeck[] {
  const rows = db.prepare('SELECT * FROM tcg_decks ORDER BY updated_at DESC, id DESC').all() as DeckRow[]
  return rows.map(rowToDeck)
}

export function getDeck(id: number): SavedDeck | null {
  const row = db.prepare('SELECT * FROM tcg_decks WHERE id = ?').get(id) as DeckRow | undefined
  return row ? rowToDeck(row) : null
}

/** Save a named deck. An existing name is updated; an illegal deck is refused. */
export function saveDeck(
  name: string,
  cards: string[],
  format: TcgFormat = DEFAULT_FORMAT,
): SaveDeckResult {
  const cleanName = name.trim()
  const reasons = new Set<string>()
  if (!cleanName) reasons.add('deck name is required')
  for (const reason of validateDeck(cards, format).reasons) reasons.add(reason)
  if (reasons.size > 0) return { ok: false, reasons: [...reasons] }

  const stamp = nowIso()
  const existing = db.prepare('SELECT id FROM tcg_decks WHERE name = ? COLLATE NOCASE').get(cleanName) as
    | { id: number }
    | undefined
  let id: number
  if (existing) {
    db.prepare('UPDATE tcg_decks SET name = ?, format = ?, cards = ?, updated_at = ? WHERE id = ?').run(
      cleanName,
      format,
      JSON.stringify(cards),
      stamp,
      existing.id,
    )
    id = existing.id
  } else {
    const info = db
      .prepare('INSERT INTO tcg_decks (name, format, cards, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(cleanName, format, JSON.stringify(cards), stamp, stamp)
    id = Number(info.lastInsertRowid)
  }
  return { ok: true, deck: getDeck(id) as SavedDeck }
}

export function deleteDeck(id: number): boolean {
  return db.prepare('DELETE FROM tcg_decks WHERE id = ?').run(id).changes > 0
}

/** Load a saved deck and start a battle with it as the player's deck. */
export function createBattleFromDeck(
  deckId: number,
  opponentDeck: string[],
  seed: string | number,
): BattleState {
  const deck = getDeck(deckId)
  if (!deck) throw new Error(`deck ${deckId} not found`)
  const validation = validateDeck(deck.cards, deck.format)
  if (!validation.ok) throw new Error(`deck ${deck.name} is not legal: ${validation.reasons.join('; ')}`)
  return createBattle({ seed, playerDeck: deck.cards, opponentDeck, format: deck.format })
}
