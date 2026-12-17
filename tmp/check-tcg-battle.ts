// Slice 1 check — the battle-lite engine is deterministic and uses real combat
// data for attack costs, damage, Weakness, Resistance and Retreat.
//
//   npm run check:battle
//
// Runs on a scratch copy of data/tcglife.db so saving a battle result never
// touches the player's save.
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'
import type { BattleState } from '../server/services/tcgbattle'

const HOME = path.resolve('tmp/tcg-battle-home')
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
  check(playerDeck.length === 60 && opponentDeck.length === 60, 'both test decks have 60 cards')
  check(engine.validateBattleDeck(playerDeck).ok, 'Lightning deck is legal for battle-lite')
  check(engine.validateBattleDeck(opponentDeck).ok, 'Fighting deck is legal for battle-lite')
  const withTrainer = [...playerDeck.slice(0, 59), 'sv1-196']
  check(!engine.validateBattleDeck(withTrainer).ok, 'a Trainer card is refused in battle-lite')
  const withStage1 = [...playerDeck.slice(0, 59), 'sv1-4']
  check(!engine.validateBattleDeck(withStage1).ok, 'a Stage 1 Pokémon is refused in battle-lite')

  const damageState = engine.createBattle({ seed: 'slice1-damage', playerDeck, opponentDeck })
  const magnemite = damageState.cards['sv1-63']
  const wattrel = damageState.cards['sv1-78']
  check(Boolean(magnemite && wattrel), 'combat data loads for the damage checks')
  const weak = engine.calculateDamage(30, 'Fighting', magnemite!)
  check(
    weak.damage === 60 && weak.weakness?.type === 'Fighting' && weak.weakness.value === '×2',
    'Weakness doubles Fighting damage on Magnemite (30 -> 60)',
  )
  const resisted = engine.calculateDamage(30, 'Fighting', wattrel!)
  check(
    resisted.damage === 0 && resisted.resistance?.type === 'Fighting' && resisted.resistance.value === '-30',
    'Resistance subtracts 30 from Fighting damage on Wattrel (30 -> 0)',
  )
  const weakLightning = engine.calculateDamage(10, 'Lightning', wattrel!)
  check(weakLightning.damage === 20, 'Weakness doubles Lightning damage on Wattrel (10 -> 20)')

  check(!engine.canPayCost([], ['Lightning'], damageState.cards), 'an attack with no Energy cannot be paid')
  check(engine.canPayCost(['sv1-257'], ['Lightning'], damageState.cards), 'one Lightning Energy pays one Lightning cost')
  check(engine.canPayCost(['sv1-257'], ['Colorless'], damageState.cards), 'one Energy pays one Colorless cost')
  check(!engine.canPayCost(['sv1-257'], ['Fighting'], damageState.cards), 'Lightning Energy cannot pay a Fighting cost')
  check(
    !engine.canPayCost(['sv1-257'], ['Lightning', 'Colorless'], damageState.cards),
    'one Energy cannot pay a two-Energy attack',
  )
  check(
    engine.canPayCost(['sv1-257', 'sv1-258'], ['Lightning', 'Colorless'], damageState.cards),
    'Lightning plus Fighting pays Lightning plus Colorless',
  )

  const effectDeck = deck([
    ['sv1-107', 20],
    ['sv1-258', 40],
  ])
  const effectCard = engine.loadBattleCard('sv1-107')
  check(
    Boolean(effectCard?.attacks[0]?.effect && !effectCard.attacks[0].supported),
    'an attack with effect text is marked unsupported',
  )
  let effectState: BattleState | undefined
  let effectEnergyIndex = -1
  for (let attempt = 0; attempt < 50 && !effectState; attempt++) {
    const state = engine.createBattle({ seed: `slice1-effect-${attempt}`, playerDeck: effectDeck, opponentDeck: effectDeck })
    const index = state.players.player.hand.findIndex((id) => state.cards[id]?.supertype === 'Energy')
    if (index >= 0) {
      effectState = state
      effectEnergyIndex = index
    }
  }
  check(Boolean(effectState), 'found a battle state with an effect attack ready')
  if (effectState) {
    engine.applyAction(effectState, { type: 'attach', handIndex: effectEnergyIndex })
    let refused = false
    try {
      engine.applyAction(effectState, { type: 'attack', attackIndex: 0 })
    } catch (error) {
      refused = error instanceof Error && /attack effect/.test(error.message)
    }
    check(refused, 'the engine refuses to use an attack with effect text')
  }

  const replaySeed = 'slice1-replay-2026-12-17'
  const first = engine.autoBattle({ seed: replaySeed, playerDeck, opponentDeck })
  const second = engine.autoBattle({ seed: replaySeed, playerDeck, opponentDeck })
  check(JSON.stringify(first.result) === JSON.stringify(second.result), 'the same seed and decks produce the same result')
  check(first.state.finished && first.result.winner !== null, 'the battle finishes with a winner')
  check(first.result.log.some((entry) => entry.type === 'attack'), 'the battle log records real attacks')
  check(first.result.log.some((entry) => entry.type === 'knockout'), 'the battle finishes by a knockout, not deck-out')
  check(first.result.rulesVersion === engine.RULES_VERSION, 'the result records the rules version')
  check(/^[0-9a-f]{16}$/.test(first.result.cardDataVersion), 'the result records a card data version')
  const firstAttack = first.result.log.find((entry) => entry.type === 'attack')
  check(
    typeof firstAttack?.baseDamage === 'number' && typeof firstAttack?.damage === 'number',
    'attack log keeps printed base damage and applied damage',
  )

  const battleId = engine.saveBattleResult(first.result)
  const row = db.prepare('SELECT * FROM tcg_battles WHERE id = ?').get(battleId) as
    | {
        seed: string
        rules_version: string
        card_data_version: string
        winner: string
        turns: number
        log: string
      }
    | undefined
  check(
    Boolean(row) &&
      row?.seed === first.result.seed &&
      row?.rules_version === first.result.rulesVersion &&
      row?.card_data_version === first.result.cardDataVersion &&
      row?.winner === first.result.winner &&
      row?.turns === first.result.turns,
    'the battle result row stores seed, rules version, card data version and winner',
  )
  check(Boolean(row) && JSON.parse(row!.log).length === first.result.log.length, 'the battle result row keeps the full log')

  const hiddenState = engine.createBattle({ seed: 'slice1-hidden-info', playerDeck, opponentDeck })
  const view = engine.aiView(hiddenState, 'opponent')
  check(
    Object.keys(view.opponent).join(',') === 'active' && !('hand' in view.opponent) && !('deck' in view.opponent),
    'AI view has only the opponent Active Pokémon',
  )
  check(!('log' in view) && !('rngState' in view), 'AI view has no log or RNG state')
  const hiddenClone = structuredClone(hiddenState)
  hiddenClone.players.player.hand = hiddenClone.players.player.hand.map(() => 'sv1-63')
  hiddenClone.players.player.deck.reverse()
  const viewAfter = engine.aiView(hiddenClone, 'opponent')
  check(JSON.stringify(view) === JSON.stringify(viewAfter), 'AI view ignores the opponent hand and deck order')
  check(
    JSON.stringify(engine.chooseAiAction(view)) === JSON.stringify(engine.chooseAiAction(viewAfter)),
    'AI action does not change when hidden information changes',
  )

  const retreatDeck = deck([
    ['sv1-63', 5],
    ['sv1-66', 5],
    ['sv1-112', 5],
    ['sv1-78', 5],
    ['sv1-257', 20],
    ['sv1-258', 20],
  ])
  let retreatState: BattleState | undefined
  for (let attempt = 0; attempt < 200 && !retreatState; attempt++) {
    const state = engine.createBattle({ seed: `slice1-retreat-${attempt}`, playerDeck: retreatDeck, opponentDeck: retreatDeck })
    const player = state.players.player
    if (!player.active || player.active.energy.length > 0) continue
    const activeCard = state.cards[player.active.cardId]
    if (!activeCard || activeCard.retreat == null || activeCard.retreat > 1) continue
    const energyIndex = player.hand.findIndex((id) => state.cards[id]?.supertype === 'Energy')
    const basicIndex = player.hand.findIndex((id) => {
      const card = state.cards[id]
      return Boolean(card && card.supertype === 'Pokémon' && card.stage === 'Basic')
    })
    if (energyIndex >= 0 && basicIndex >= 0) retreatState = state
  }
  check(Boolean(retreatState), 'found a battle state ready to retreat')
  if (retreatState) {
    const player = retreatState.players.player
    const oldActive = player.active!.cardId
    const retreatCost = retreatState.cards[oldActive]!.retreat
    const energyIndex = player.hand.findIndex((id) => retreatState!.cards[id]?.supertype === 'Energy')
    const energyCard = player!.hand[energyIndex]
    engine.applyAction(retreatState, { type: 'attach', handIndex: energyIndex })
    const nextIndex = player!.hand.findIndex((id) => {
      const card = retreatState!.cards[id]
      return Boolean(card && card.supertype === 'Pokémon' && card.stage === 'Basic')
    })
    engine.applyAction(retreatState, { type: 'retreat', handIndex: nextIndex })
    const retreatLog = retreatState.log.find((entry) => entry.type === 'retreat')
    check(player!.active?.cardId !== oldActive, 'Retreat swaps in a Basic Pokémon from hand')
    check(player!.hand.includes(oldActive), 'Retreat returns the old Active to hand')
    check(player!.discard.includes(energyCard), 'Retreat discards Energy equal to the Retreat Cost')
    check(retreatLog?.retreatCost === retreatCost, 'Retreat log records the printed Retreat Cost')
    check(
      retreatLog?.energyDiscarded === retreatCost && retreatLog?.energyReturned === 0,
      'Retreat log records paid Energy and returned Energy',
    )
  }

  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exit(1)
})
