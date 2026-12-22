import { db } from '../lib/db'

// ---------------------------------------------------------------------------
// Deck guard — a card in a saved TCG deck cannot be sold, listed for sale or
// put into shop stock. A deck is a list of card ids, not reserved copies, so
// the check is by card id: any copy of a card in a deck is held back until the
// player takes it out of the deck.
// ---------------------------------------------------------------------------

type DeckRow = { name: string; cards: string }

function parseCards(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** Every card id used by any saved deck. */
export function deckCardIds(): Set<string> {
  const rows = db.prepare('SELECT cards FROM tcg_decks').all() as { cards: string }[]
  const ids = new Set<string>()
  for (const row of rows) for (const id of parseCards(row.cards)) ids.add(id)
  return ids
}

function decksHoldingCard(cardId: string): string[] {
  const rows = db.prepare('SELECT name, cards FROM tcg_decks ORDER BY updated_at DESC, id DESC').all() as DeckRow[]
  return rows.filter((row) => parseCards(row.cards).includes(cardId)).map((row) => row.name)
}

function cardName(cardId: string): string {
  return (db.prepare('SELECT name FROM cards WHERE id = ?').get(cardId) as { name: string } | undefined)?.name ?? cardId
}

/** Refusal message if this card is in a saved deck, otherwise null. */
export function deckGuardCard(cardId: string): string | null {
  if (!cardId) return null
  const decks = decksHoldingCard(cardId)
  if (decks.length === 0) return null
  const name = cardName(cardId)
  if (decks.length === 1) return `${name} is in the deck "${decks[0]}" — remove it from the deck first.`
  return `${name} is in ${decks.length} decks (${decks.map((d) => `"${d}"`).join(', ')}) — remove it from the deck first.`
}

/** Refusal message if any card id is in a saved deck, otherwise null. */
export function deckGuardCards(cardIds: string[]): string | null {
  const unique = [...new Set(cardIds.filter(Boolean))]
  const hits: { cardId: string; decks: string[] }[] = []
  for (const cardId of unique) {
    const decks = decksHoldingCard(cardId)
    if (decks.length > 0) hits.push({ cardId, decks })
  }
  if (hits.length === 0) return null
  if (hits.length === 1) return deckGuardCard(hits[0].cardId)
  const names = hits.slice(0, 3).map((h) => cardName(h.cardId)).join(', ')
  const more = hits.length > 3 ? ` and ${hits.length - 3} more` : ''
  return `${names}${more} are in your decks — remove them from the deck first.`
}

/** Refusal message if any inventory row's card is in a saved deck, otherwise null. */
export function deckGuardInventoryIds(inventoryIds: number[]): string | null {
  const ids = [...new Set(inventoryIds.map(Number).filter(Number.isFinite))]
  if (ids.length === 0) return null
  const cardIds: string[] = []
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400)
    const rows = db
      .prepare(`SELECT card_id FROM inventory WHERE id IN (${chunk.map(() => '?').join(',')})`)
      .all(...chunk) as { card_id: string }[]
    cardIds.push(...rows.map((r) => r.card_id))
  }
  return deckGuardCards(cardIds)
}
