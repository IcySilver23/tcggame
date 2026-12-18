// Limitless TCG deck library check — real tournament deck lists map to the
// local catalogue, stay Standard legal, appear in the casual picker, and can be
// piloted by the AI. Gold+ ranked uses a rotating Limitless deck.
//
//   npm run check:tcg-limitless
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'

const HOME = path.resolve('tmp/tcg-limitless-home')
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
copySave('data/tcglife.db', path.join(HOME, 'data/tcglife.db'))
process.env.TCGLIFE_HOME = HOME

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

async function main() {
  const { db } = await import('../server/lib/db')
  const decks = await import('../server/services/tcgdecks')
  const hub = await import('../server/services/tcgbattlehub')
  const engine = await import('../server/services/tcgbattle')
  const ranked = await import('../server/services/tcgranked')
  const limitless = await import('../server/services/tcglimitless')

  const all = limitless.LIMITLESS_DECKS
  const seed = new Database(path.resolve('data/catalog-seed.db'), { readonly: true })
  const seedCombat = new Set(
    (seed.prepare('SELECT card_id FROM card_combat').all() as { card_id: string }[]).map((row) => row.card_id),
  )
  const seedCombatCols = seed.prepare('PRAGMA table_info(card_combat)').all() as { name: string }[]
  seed.close()
  const devCombat = (db.prepare('SELECT card_id FROM card_combat').all() as { card_id: string }[]).map((row) => row.card_id)
  const seedMissing = devCombat.filter((id) => !seedCombat.has(id))
  check(seedMissing.length === 0, `catalog seed carries every combat row (${seedCombat.size}/${devCombat.length})`)
  check(seedCombatCols.some((col) => col.name === 'abilities'), 'catalog seed keeps ability data')
  const limitlessMissing = [...new Set(all.flatMap((deck) => deck.deck))].filter((id) => !seedCombat.has(id))
  check(limitlessMissing.length === 0, `every Limitless deck card has combat data in the catalog seed (${limitlessMissing.length} missing)`)
  check(limitless.LIMITLESS_SOURCE_URL === 'https://limitlesstcg.com/decks', 'the library names the Limitless TCG deck source')
  check(!Number.isNaN(Date.parse(limitless.LIMITLESS_FETCHED_AT)), 'the library records a valid fetch date')
  check(all.length >= 20, `the library has at least 20 real Limitless decks (got ${all.length})`)
  check(all.every((d) => d.source === 'limitless' && d.sourceUrl.startsWith('https://limitlesstcg.com/decks/list/')), 'every deck links to its Limitless list URL')
  check(all.every((d) => d.archetype && d.player && d.event && d.placement && d.deckNote.includes(d.player)), 'every deck keeps its archetype, player, event and placement')
  check(all.every((d) => d.format === 'standard' && d.deck.length === 60), 'every deck is a 60-card Standard list')
  check(all.every((d) => new Set(d.cards.map((c) => c.id)).size === d.cards.length && d.cards.every((c) => c.count > 0)), 'every deck lists unique card counts')

  let legalCount = 0
  let copyRuleOk = true
  let cardsResolved = true
  for (const d of all) {
    const legal = engine.validateBattleDeck(d.deck, 'standard')
    if (legal.ok) legalCount++
    else console.log(`    ${d.archetype}: ${legal.reasons.join('; ')}`)
    for (const entry of d.cards) {
      const card = engine.loadBattleCard(entry.id)
      if (!card) cardsResolved = false
      if (entry.count > 4 && card?.supertype !== 'Energy') copyRuleOk = false
    }
  }
  check(legalCount === all.length, `all ${all.length} Limitless decks pass Standard validation`)
  check(copyRuleOk, 'no Limitless deck has more than four copies of a non-Energy card')
  check(cardsResolved, 'every Limitless card id resolves to local combat data')

  const subOk = all.every((d) =>
    d.substitutes.every((s) => {
      const count = d.cards.find((entry) => entry.id === s.to)?.count ?? 0
      return s.reason.length > 0 && count >= s.count && (s.to.startsWith('sve-') || s.to === 'zsv10pt5-84')
    }),
  )
  const subCount = all.reduce((sum, d) => sum + d.substitutes.length, 0)
  check(subOk && subCount > 0, `card-print substitutions are recorded and applied (${subCount} entries)`)
  const library = JSON.parse(fs.readFileSync(path.resolve('server/catalog/limitless-decks.json'), 'utf8')) as {
    skipped?: { archetype: string; reason: string }[]
  }
  check(Boolean(library.skipped?.some((s) => s.archetype === 'Mega Rayquaza')), 'the skipped Mega Rayquaza list keeps a recorded reason')

  // Casual picker metadata and battle start.
  const opponents = hub.casualOpponents()
  check(opponents.slice(0, 3).map((o) => o.id).join(',') === 'rival,veteran,champion', 'the three starter casual opponents stay first')
  const endless = opponents.filter((o) => o.source === 'limitless')
  check(endless.length === all.length, 'casual opponents include every Limitless deck')
  check(endless.every((o) => o.sourceUrl?.startsWith('https://limitlesstcg.com/decks/list/') && Boolean(o.deckNote)), 'public Limitless opponents keep source URL and deck note')
  check(opponents.every((o) => !('deck' in o)), 'the public casual opponent list hides the AI deck')
  check(hub.limitlessSourceUrl() === 'https://limitlesstcg.com/decks', 'the hub exposes the Limitless source link')

  const stamp = '2026-12-17T00:00:00.000Z'
  const insert = db.prepare(
    `INSERT INTO inventory (card_id, quantity, status, acquired_via, acquired_at)
     VALUES (?, ?, 'collection', 'pack', ?)`,
  )
  insert.run('me3-47', 4, stamp)
  insert.run('sv1-258', 56, stamp)
  const playerDeck = [...Array(4).fill('me3-47'), ...Array(56).fill('sv1-258')]
  const saved = decks.saveDeck('Limitless Test', playerDeck)
  check(saved.ok, 'saved a legal Standard player deck for the Limitless check')
  if (!saved.ok) return
  const inventoryBefore = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )

  const lastOpponent = opponents[opponents.length - 1]
  const lastLimitless = all.find((deck) => deck.id === lastOpponent.id) ?? all[all.length - 1]
  const originalRandom = Math.random
  try {
    Math.random = () => 0.999999
    const casualStart = hub.startBattle(saved.deck.id, 'casual')
    check(Boolean(casualStart.ok), 'a casual queue battle starts against a random Limitless deck')
    if (casualStart.ok) {
      const casualFirst = hub.act({ type: 'setup-first', yes: true })
      check(casualFirst.ok && casualStart.battle.opponentTier === lastOpponent.id && casualStart.battle.opponentName === lastOpponent.name, 'the casual battle records the random Limitless opponent')
      if (casualFirst.ok) {
        const visible = [casualFirst.battle.opponent.active, ...casualFirst.battle.opponent.bench].filter(Boolean).map((p) => p!.cardId)
        check(visible.length > 0 && visible.every((id) => lastLimitless.deck.includes(id)), 'the Limitless opponent uses its own deck list')
      }
      hub.clearActiveBattle()
    }
  } finally {
    Math.random = originalRandom
  }

  // Rookie ranked keeps the fixed onboarding deck.
  const initial = ranked.getRankedState()
  const rookieStart = hub.startBattle(saved.deck.id, 'ranked')
  check(rookieStart.ok && rookieStart.battle.opponentTier === 'rookie', 'Bronze ranked still meets Rookie AI')
  if (rookieStart.ok) {
    const rookieFirst = hub.act({ type: 'setup-first', yes: true })
    const rookie = rookieFirst.ok ? { battle: rookieFirst.battle } : null
    const rookieDeck = ranked.RANKED_AI_TIERS.find((tier) => tier.id === 'rookie')!.deck
    const visible = rookie ? [rookie.battle.opponent.active, ...rookie.battle.opponent.bench].filter(Boolean).map((p) => p!.cardId) : []
    check(visible.length > 0 && visible.every((id) => rookieDeck.includes(id)), 'Rookie ranked keeps its fixed deck')
    hub.clearActiveBattle()
  }

  // Gold+ ranked uses the deterministic rotating Limitless deck.
  db.prepare('UPDATE tcg_ranked_seasons SET rating = ?, peak_rating = ? WHERE season_key = ?').run(1400, 1400, initial.season.key)
  const goldMatch = ranked.currentRankedMatch()
  const goldDeck = limitless.limitlessDeckForRotation(`${goldMatch.season.key}:${goldMatch.tier.id}`)
  check(goldMatch.tier.id === 'veteran' && Boolean(goldDeck), 'Gold ranked selects a rotating Limitless deck')
  const goldStart = hub.startBattle(saved.deck.id, 'ranked')
  check(goldStart.ok && goldStart.battle.opponentTier === 'veteran', 'Gold ranked starts against the Veteran AI')
  if (goldStart.ok && goldDeck) {
    const goldFirst = hub.act({ type: 'setup-first', yes: true })
    const visible = goldFirst.ok ? [goldFirst.battle.opponent.active, ...goldFirst.battle.opponent.bench].filter(Boolean).map((p) => p!.cardId) : []
    check(visible.length > 0 && visible.every((id) => goldDeck.deck.includes(id)), 'the Gold ranked opponent uses the rotating Limitless deck')
    hub.clearActiveBattle()
  }

  // The generic AI pilots every Limitless deck to a clean finish.
  let battlesOk = 0
  let battlesTotal = 0
  for (let i = 0; i < all.length; i++) {
    const a = all[i]
    const b = all[(i + 1) % all.length]
    battlesTotal++
    try {
      const { state, result } = engine.autoBattle({
        seed: `limitless-check-${a.id}-${b.id}`,
        playerDeck: a.deck,
        opponentDeck: b.deck,
        format: 'standard',
        maxTurns: 300,
      })
      const badLog = state.log.some((entry) => entry.type === 'ai-skip' || entry.type === 'ai-error')
      if (state.finished && (result.winner === 'player' || result.winner === 'opponent') && !badLog) battlesOk++
      else console.log(`    battle ${a.archetype} vs ${b.archetype}: finished=${state.finished} winner=${result.winner} badLog=${badLog}`)
    } catch (error) {
      console.log(`    battle ${a.archetype} vs ${b.archetype} threw: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  check(battlesOk === battlesTotal, `the AI finishes all ${battlesTotal} Limitless mirror battles without errors`)

  const inventoryAfter = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )
  check(inventoryAfter === inventoryBefore, 'Limitless battles do not change card inventory quantities')

  hub.clearActiveBattle()
  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exit(1)
})
