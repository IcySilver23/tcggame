// Slice 2 check — the deck builder uses owned binder cards, enforces 60 cards,
// saves named decks, names every illegal reason, and never changes inventory.
//
//   npm run check:decks
//
// Runs on a scratch copy of data/tcglife.db and adds test inventory there.
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'

const HOME = path.resolve('tmp/tcg-decks-home')
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
copySave('data/tcglife.db', path.join(HOME, 'data/tcglife.db'))
process.env.TCGLIFE_HOME = HOME

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

function deck(entries: [string, number][]): string[] {
  const out: string[] = []
  for (const [id, count] of entries) for (let i = 0; i < count; i++) out.push(id)
  return out
}

async function main() {
  const { db } = await import('../server/lib/db')
  const decks = await import('../server/services/tcgdecks')
  const engine = await import('../server/services/tcgbattle')

  const playerDeck = deck([
    ['sv1-63', 4],
    ['sv1-66', 4],
    ['sv1-78', 4],
    ['sv1-257', 48],
  ])
  const opponentDeck = deck([
    ['sv1-119', 4],
    ['sv1-112', 4],
    ['sv1-115', 4],
    ['sv1-258', 48],
  ])
  const missingCard = db
    .prepare(
      `SELECT c.id, c.name FROM cards c
       LEFT JOIN card_combat cc ON cc.card_id = c.id
       WHERE cc.card_id IS NULL
       ORDER BY c.id ASC LIMIT 1`,
    )
    .get() as { id: string; name: string } | undefined
  check(Boolean(missingCard), 'found a card with no combat data for the missing-data check')

  const stamp = '2026-12-17T00:00:00.000Z'
  const insert = db.prepare(
    `INSERT INTO inventory (card_id, quantity, status, acquired_via, acquired_at)
     VALUES (?, ?, 'collection', 'pack', ?)`,
  )
  for (const [id, count] of [
    ['sv1-63', 4],
    ['sv1-66', 4],
    ['sv1-78', 4],
    ['sv1-257', 48],
    ['sv1-119', 4],
    ['sv1-112', 4],
    ['sv1-115', 4],
    ['sv1-258', 48],
  ] as [string, number][]) {
    insert.run(id, count, stamp)
  }
  if (missingCard) insert.run(missingCard.id, 1, stamp)

  const inventoryBefore = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )

  const owned = decks.ownedCards()
  const ownedMap = new Map(owned.map((card) => [card.cardId, card.owned]))
  check(ownedMap.get('sv1-63') === 4, 'ownedCards sums the collection copies')
  check(ownedMap.get('sv1-257') === 48, 'ownedCards reports the full Energy count')

  const valid = decks.validateDeck(playerDeck)
  check(valid.ok && valid.reasons.length === 0, 'a 60-card owned deck is legal')
  const short = decks.validateDeck(playerDeck.slice(0, 59))
  check(!short.ok && short.reasons.some((reason) => reason.includes('needs 60')), 'wrong count is named')
  const unowned = decks.validateDeck([...playerDeck.slice(0, 59), 'sv1-63'])
  check(
    !unowned.ok && unowned.reasons.some((reason) => reason.includes('you own 4')),
    'a copy the player does not own is named',
  )
  if (missingCard) {
    const missing = decks.validateDeck([...playerDeck.slice(0, 59), missingCard.id])
    check(
      !missing.ok && missing.reasons.some((reason) => reason.includes('no combat row')),
      'missing combat data is named',
    )
  }
  const standard = decks.validateDeck(playerDeck, 'standard')
  check(
    !standard.ok && standard.reasons.some((reason) => reason.includes('not legal in standard')),
    'a format ban is named',
  )

  const beforeSave = decks.listDecks().length
  const refused = decks.saveDeck('Bad Deck', playerDeck.slice(0, 59))
  check(!refused.ok && refused.reasons.some((reason) => reason.includes('needs 60')), 'saveDeck refuses an illegal deck')
  check(decks.listDecks().length === beforeSave, 'a refused deck is not saved')
  const refusedFormat = decks.saveDeck('Standard Deck', playerDeck, 'standard')
  check(!refusedFormat.ok && refusedFormat.reasons.some((reason) => reason.includes('not legal in standard')), 'saveDeck refuses a format-banned deck')

  const saved = decks.saveDeck('Lightning Test', playerDeck)
  check(saved.ok, 'saveDeck saves a legal named deck')
  if (saved.ok) {
    const listed = decks.listDecks()
    check(
      listed.some((entry) => entry.id === saved.deck.id && entry.name === 'Lightning Test' && entry.cards.length === 60),
      'the named deck is listed',
    )
    const loaded = decks.getDeck(saved.deck.id)
    check(Boolean(loaded) && loaded?.name === 'Lightning Test' && loaded.cards.length === 60, 'the saved deck can be loaded')
    const savedAgain = decks.saveDeck('Lightning Test', playerDeck)
    check(savedAgain.ok && savedAgain.deck.id === saved.deck.id, 'saving the same name updates the deck')

    const state = decks.createBattleFromDeck(saved.deck.id, opponentDeck, 'slice2-battle-seed')
    check(
      JSON.stringify(state.decks.player) === JSON.stringify(playerDeck),
      'the saved deck is picked for the battle',
    )
    let steps = 0
    while (!state.finished && steps++ < 1000) {
      if (state.pending) {
        const option = state.pending.options.find((entry) => entry.kind !== 'skip' && entry.kind !== 'no') ?? state.pending.options[state.pending.options.length - 1]
        engine.applyAction(state, { type: 'choose', optionId: option.id })
      } else {
        engine.applyAction(state, engine.chooseAiAction(engine.aiView(state, state.current)))
      }
    }
    check(state.finished, 'a battle with the saved deck finishes')
  }

  const inventoryAfter = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )
  check(inventoryAfter === inventoryBefore, 'deck building and battle do not change inventory quantities')

  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exit(1)
})
