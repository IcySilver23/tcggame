// TCG battle check — full rules engine on real sv1 combat data.
//
//   npm run check:battle
//
// Runs on a scratch copy of data/tcglife.db so saving a battle result never
// touches the player's save.
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'
import type { BattleState, BattlePokemon, BattleStatus } from '../server/services/tcgbattle'
import { describeBattleLog } from '../src/tcg-log'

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

function emptyStatus(): BattleStatus {
  return { poisoned: false, poisonCounters: 1, burned: false, asleep: false, paralyzed: false, confused: false }
}

function pokemonFor(state: BattleState, engine: typeof import('../server/services/tcgbattle'), cardId: string, energy: string[] = []): BattlePokemon {
  if (!state.cards[cardId]) {
    const loaded = engine.loadBattleCard(cardId)
    if (loaded) state.cards[cardId] = loaded
  }
  const card = state.cards[cardId]
  if (!card) throw new Error(`missing card ${cardId}`)
  return {
    instanceId: `test-${cardId}`,
    cardId,
    hp: card.hp ?? 100,
    maxHp: card.hp ?? 100,
    energy: [...energy],
    tools: [],
    under: [],
    status: emptyStatus(),
    playedTurn: 0,
    evolvedTurn: null,
    reduceNext: 0,
    preventAllNext: false,
    preventBasicNext: false,
    retreatLockNext: false,
    attackFlinchNext: false,
    attackPenaltyNext: 0,
    noAttackTurn: null,
    lockedAttackName: null,
    lockedAttackTurn: null,
  }
}

function prepare(state: BattleState) {
  state.turn = 3
  state.current = 'player'
  state.finished = false
  state.winner = null
  state.pending = null
  state.flags = { attached: false, retreated: false, attacked: false, supporterUsed: false, stadiumPlayed: false, stadiumUsed: false, abilityUsed: [] }
  for (const side of ['player', 'opponent'] as const) {
    const p = state.players[side]
    p.turnsStarted = 2
    p.bench = []
    p.hand = []
    p.discard = []
    p.prizes = Array(6).fill('sv1-258')
    p.itemLockTurn = null
  }
}

async function main() {
  const { db } = await import('../server/lib/db')
  const engine = await import('../server/services/tcgbattle')
  const act = (
    state: BattleState,
    action: Parameters<typeof engine.applyAction>[1],
    choose?: (pending: NonNullable<BattleState['pending']>) => string,
  ) => {
    engine.applyAction(state, action)
    let guard = 0
    while (state.pending) {
      if (++guard > 80) throw new Error('choice chain did not finish')
      const pending = state.pending
      const optionId = choose
        ? choose(pending)
        : pending.options.find((option) => option.kind !== 'skip' && option.kind !== 'no')?.id ??
          pending.options[pending.options.length - 1]?.id
      if (!optionId) throw new Error('pending choice has no options')
      engine.applyAction(state, { type: 'choose', optionId })
    }
  }
  const loadCards = (state: BattleState, ids: string[]) => {
    for (const id of ids) {
      if (state.cards[id]) continue
      const card = engine.loadBattleCard(id)
      if (!card) throw new Error(`missing card ${id}`)
      state.cards[id] = card
    }
  }

  const playerDeck = deck([
    ['sv1-115', 4],
    ['sv1-116', 4],
    ['sv1-117', 2],
    ['sv1-125', 2],
    ['sv1-180', 4],
    ['sv1-196', 2],
    ['sv1-181', 2],
    ['sv1-191', 2],
    ['sv1-188', 2],
    ['sv1-194', 2],
    ['sv1-166', 2],
    ['sv1-258', 32],
  ])
  const opponentDeck = deck([
    ['sv1-119', 4],
    ['sv1-112', 4],
    ['sv1-115', 4],
    ['sv1-121', 4],
    ['sv1-125', 2],
    ['sv1-124', 2],
    ['sv1-258', 40],
  ])
  check(playerDeck.length === 60 && opponentDeck.length === 60, 'both test decks have 60 cards')
  check(engine.validateBattleDeck(playerDeck).ok, 'the Fighting evolution deck is legal')
  check(engine.validateBattleDeck(opponentDeck).ok, 'the opponent deck is legal')
  check(engine.validateBattleDeck([...playerDeck.slice(0, 59), 'sv1-191']).ok, 'a Trainer card is legal in a deck')
  check(engine.validateBattleDeck([...playerDeck.slice(0, 59), 'sv1-117']).ok, 'a Stage 2 Pokémon is legal in a deck')
  const fiveCopies = deck([['sv1-115', 5], ['sv1-258', 55]])
  const fiveCheck = engine.validateBattleDeck(fiveCopies)
  check(!fiveCheck.ok && fiveCheck.reasons.some((reason) => reason.includes('at most 4')), 'more than four copies with the same name is refused')
  const noBasic = deck([['sv1-116', 4], ['sv1-258', 56]])
  check(!engine.validateBattleDeck(noBasic).ok, 'a deck with no Basic Pokémon is refused')
  check(engine.validateBattleDeck(deck([['sv1-121', 4], ['sv1-258', 56]])).ok, 'Basic Energy is not limited to four copies')

  const damageState = engine.createBattle({ seed: 'full-damage', playerDeck, opponentDeck })
  damageState.cards['sv1-257'] = engine.loadBattleCard('sv1-257')!
  const magnemite = engine.loadBattleCard('sv1-63')
  const wattrel = engine.loadBattleCard('sv1-78')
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
  check(engine.canPayCost(['sv1-257', 'sv1-258'], ['Lightning', 'Colorless'], damageState.cards), 'Lightning plus Fighting pays Lightning plus Colorless')

  const mawile = engine.loadBattleCard('sv1-107')
  check(
    Boolean(mawile?.attacks[0]?.effect && mawile.attacks[0].supported),
    'attack effects are supported, not refused',
  )

  // Full deterministic battles across several seeds: Trainers, evolutions,
  // attacks, knockouts, prizes and bench promotion all occur.
  const allTypes = new Set<string>()
  let deterministic = true
  for (let i = 0; i < 6; i++) {
    const seed = `full-rules-${i}`
    const first = engine.autoBattle({ seed, playerDeck, opponentDeck, maxTurns: 160 })
    const second = engine.autoBattle({ seed, playerDeck, opponentDeck, maxTurns: 160 })
    if (JSON.stringify(first.result) !== JSON.stringify(second.result)) deterministic = false
    for (const entry of first.result.log) allTypes.add(entry.type)
  }
  check(deterministic, 'the same seed and decks produce the same result')
  check(allTypes.has('attack') && allTypes.has('knockout') && allTypes.has('prize'), 'full battles record attacks, knockouts and prizes')
  check(allTypes.has('trainer') && allTypes.has('evolve'), 'full battles record Trainer cards and evolutions')

  const baseBattle = engine.autoBattle({ seed: 'full-rules-base', playerDeck, opponentDeck, maxTurns: 160 })
  check(baseBattle.state.finished && baseBattle.result.winner !== null, 'the battle finishes with a winner')
  check(baseBattle.result.rulesVersion === engine.RULES_VERSION, 'the result records the rules version')
  check(/^[0-9a-f]{16}$/.test(baseBattle.result.cardDataVersion), 'the result records a card data version')
  const firstAttack = baseBattle.result.log.find((entry) => entry.type === 'attack')
  check(
    typeof firstAttack?.baseDamage === 'number' && typeof firstAttack?.damage === 'number',
    'attack log keeps printed base damage and applied damage',
  )
  check(!baseBattle.result.log.some((entry) => entry.type === 'ai-skip'), 'the AI turn runner completes without skipped actions')

  const battleId = engine.saveBattleResult(baseBattle.result)
  const row = db.prepare('SELECT * FROM tcg_battles WHERE id = ?').get(battleId) as
    | { seed: string; rules_version: string; card_data_version: string; winner: string; turns: number; log: string }
    | undefined
  check(
    Boolean(row) &&
      row?.seed === baseBattle.result.seed &&
      row?.rules_version === baseBattle.result.rulesVersion &&
      row?.card_data_version === baseBattle.result.cardDataVersion &&
      row?.winner === baseBattle.result.winner &&
      row?.turns === baseBattle.result.turns,
    'the battle result row stores seed, rules version, card data version and winner',
  )
  check(Boolean(row) && JSON.parse(row!.log).length === baseBattle.result.log.length, 'the battle result row keeps the full log')

  const hiddenState = engine.createBattle({ seed: 'full-hidden-info', playerDeck, opponentDeck })
  const view = engine.aiView(hiddenState, 'opponent')
  check(
    !('hand' in view.opponent) && !('deck' in view.opponent) && Array.isArray(view.opponent.bench),
    'AI view exposes the opponent board but not hand or deck order',
  )
  check(!('log' in view) && !('rngState' in view), 'AI view has no log or RNG state')
  const hiddenClone = structuredClone(hiddenState)
  hiddenClone.players.player.hand = hiddenClone.players.player.hand.map(() => 'sv1-115')
  hiddenClone.players.player.deck.reverse()
  const viewAfter = engine.aiView(hiddenClone, 'opponent')
  check(JSON.stringify(view) === JSON.stringify(viewAfter), 'AI view ignores the opponent hand and deck order')
  check(
    JSON.stringify(engine.chooseAiAction(view)) === JSON.stringify(engine.chooseAiAction(viewAfter)),
    'AI action does not change when hidden information changes',
  )

  // Rule spot-checks with controlled hands.
  const setupState = engine.createBattle({ seed: 'full-setup', playerDeck, opponentDeck })
  check(setupState.players.player.prizes.length === 6 && setupState.players.opponent.prizes.length === 6, 'both players start with six Prize cards')
  check(Boolean(setupState.players.player.active && setupState.players.opponent.active), 'both players start with an Active Pokémon')

  {
    let playerCoin: { seed: string; state: BattleState } | null = null
    let opponentCoin: { state: BattleState } | null = null
    for (let i = 0; i < 100 && (!playerCoin || !opponentCoin); i++) {
      const seed = `setup-coin-${i}`
      const state = engine.createBattle({ seed, playerDeck, opponentDeck, manualSetup: true })
      const coin = state.setup?.coin
      if (!coin) throw new Error('manual setup did not roll a coin')
      const expected = coin.call === coin.result ? coin.caller : coin.caller === 'player' ? 'opponent' : 'player'
      if (coin.winner !== expected) throw new Error('coin winner does not match call and result')
      if (coin.winner === 'player' && !playerCoin) playerCoin = { seed, state }
      if (coin.winner === 'opponent' && !opponentCoin) opponentCoin = { state }
    }
    check(Boolean(playerCoin && opponentCoin), 'the pre-battle coin flip can be won by either side')
    if (playerCoin) {
      const state = playerCoin.state
      check(state.setup?.phase === 'first' && state.players.player.hand.length === 0, 'the opening hand waits until the coin flip and first-player choice are done')
      const coinEntry = state.log.find((entry) => entry.type === 'setup-coin')
      const coinLine = coinEntry ? describeBattleLog(coinEntry, state.cards, 'Rival Trainer') : ''
      check(/chose (heads|tails)\. The coin landed (Heads|Tails)\. .+ won the flip\./.test(coinLine), 'the public log explains the coin call, result and winner')
      engine.applyAction(state, { type: 'setup-first', yes: false })
      check(state.setup?.startingSide === 'opponent' && state.setup?.phase === 'active', 'the flip winner can choose to go second')
      const stateYes = engine.createBattle({ seed: playerCoin.seed, playerDeck, opponentDeck, manualSetup: true })
      engine.applyAction(stateYes, { type: 'setup-first', yes: true })
      check(stateYes.setup?.startingSide === 'player' && stateYes.setup?.phase === 'active', 'the flip winner can choose to go first')
    }
    if (opponentCoin) {
      const state = opponentCoin.state
      engine.applyAction(state, { type: 'setup-first', yes: false })
      check(state.setup?.startingSide === 'player' && state.setup?.phase === 'active', 'when the AI wins the flip it chooses to go second')
      check(state.log.some((entry) => entry.type === 'setup-ai-first'), 'the AI flip choice is recorded in the log')
    }
  }

  {
    const state = engine.createBattle({ seed: 'rule-bench', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.hand = ['sv1-115', 'sv1-115']
    engine.applyAction(state, { type: 'play-basic', handIndex: 0 })
    engine.applyAction(state, { type: 'play-basic', handIndex: 0 })
    check(state.players.player.bench.length === 2, 'Basic Pokémon can be played onto the Bench')
    while (state.players.player.bench.length < 5) state.players.player.bench.push(pokemonFor(state, engine, 'sv1-115'))
    state.players.player.hand = ['sv1-115']
    let full = false
    try { engine.applyAction(state, { type: 'play-basic', handIndex: 0 }) } catch (error) { full = error instanceof Error && /Bench is full/.test(error.message) }
    check(full, 'a full Bench refuses another Basic Pokémon')
  }

  {
    const state = engine.createBattle({ seed: 'rule-evolve', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.hand = ['sv1-116']
    engine.applyAction(state, { type: 'evolve', handIndex: 0, target: { zone: 'active' } })
    const active = state.players.player.active!
    check(active.cardId === 'sv1-116' && active.under.includes('sv1-115'), 'a Stage 1 evolves the Basic Pokémon in play')
    state.players.player.hand = ['sv1-117']
    let twice = false
    try { engine.applyAction(state, { type: 'evolve', handIndex: 0, target: { zone: 'active' } }) } catch (error) { twice = error instanceof Error && /already evolved/.test(error.message) }
    check(twice, 'the same Pokémon cannot evolve twice in one turn')
  }

  {
    const state = engine.createBattle({ seed: 'rule-rare-candy', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.hand = ['sv1-191', 'sv1-117']
    act(state, { type: 'play-trainer', handIndex: 0, target: { zone: 'active' } })
    const active = state.players.player.active!
    const log = state.log.find((entry) => entry.type === 'evolve')
    check(active.cardId === 'sv1-117' && active.under.includes('sv1-115') && log?.rareCandy === true, 'Rare Candy jumps a Basic straight to Stage 2')
    check(state.players.player.discard.includes('sv1-191'), 'Rare Candy goes to the discard pile after use')
  }

  {
    const state = engine.createBattle({ seed: 'rule-rare-first', playerDeck, opponentDeck })
    prepare(state)
    state.turn = 1
    state.players.player.turnsStarted = 1
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.hand = ['sv1-191', 'sv1-117']
    let refused = false
    try { engine.applyAction(state, { type: 'play-trainer', handIndex: 0, target: { zone: 'active' } }) } catch (error) { refused = error instanceof Error && /first turn/.test(error.message) }
    check(refused, 'Rare Candy cannot be used on the first turn')
  }

  {
    const state = engine.createBattle({ seed: 'rule-nemona', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.deck = ['sv1-258', 'sv1-258', 'sv1-258', 'sv1-258', ...state.players.player.deck]
    state.players.player.hand = ['sv1-180', 'sv1-258', 'sv1-258', 'sv1-258']
    act(state, { type: 'play-trainer', handIndex: 0 })
    check(state.players.player.hand.length === 6 && state.flags.supporterUsed, 'Nemona draws three cards and uses the Supporter slot')
    state.players.player.hand.unshift('sv1-180')
    let second = false
    try { engine.applyAction(state, { type: 'play-trainer', handIndex: 0 }) } catch (error) { second = error instanceof Error && /one Supporter/.test(error.message) }
    check(second, 'only one Supporter can be played per turn')
  }

  {
    const state = engine.createBattle({ seed: 'rule-supporter-first', playerDeck, opponentDeck })
    prepare(state)
    state.turn = 1
    state.players.player.turnsStarted = 1
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.hand = ['sv1-180']
    let refused = false
    try { engine.applyAction(state, { type: 'play-trainer', handIndex: 0 }) } catch (error) { refused = error instanceof Error && /first turn/.test(error.message) }
    check(refused, 'a Supporter cannot be played on the first turn')
  }

  {
    const state = engine.createBattle({ seed: 'rule-ultra-ball', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.deck = ['sv1-115', ...state.players.player.deck]
    state.players.player.hand = ['sv1-196', 'sv1-258', 'sv1-258', 'sv1-258']
    engine.applyAction(state, { type: 'play-trainer', handIndex: 0 })
    check(state.pending != null, 'Ultra Ball opens a prompt instead of auto-picking')
    let blocked = false
    try { engine.applyAction(state, { type: 'pass' }) } catch (error) { blocked = error instanceof Error && /Choose first/.test(error.message) }
    check(blocked, 'other actions are blocked while a choice is waiting')
    const firstPrompt = state.pending
    check(Boolean(firstPrompt && firstPrompt.options.length === 3 && firstPrompt.options.every((option) => option.kind === 'card')), 'the prompt lists the cards in hand')
    act(state, { type: 'choose', optionId: state.pending!.options[0].id })
    check(
      state.players.player.discard.includes('sv1-196') &&
        state.players.player.discard.filter((id) => id === 'sv1-258').length === 2 &&
        state.players.player.hand.includes('sv1-115'),
      'Ultra Ball discards two cards and searches a Pokémon',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-choice-pick', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.bench = [pokemonFor(state, engine, 'sv1-112'), pokemonFor(state, engine, 'sv1-116')]
    state.players.player.hand = ['sv1-194']
    engine.applyAction(state, { type: 'play-trainer', handIndex: 0 })
    const switchPrompt = state.pending
    check(Boolean(switchPrompt && switchPrompt.options.length === 2 && switchPrompt.options[1].id === 'bench-1'), 'Switch prompts for the Benched Pokémon and offers each option')
    engine.applyAction(state, { type: 'choose', optionId: 'bench-1' })
    check(state.players.player.active?.cardId === 'sv1-116' && state.players.player.bench.some((p) => p.cardId === 'sv1-115'), 'the chosen option resolves the card effect')
  }

  {
    const state = engine.createBattle({ seed: 'rule-dino-cry', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-125')
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-119')
    state.players.player.discard = ['sv1-258', 'sv1-258']
    act(state, { type: 'use-ability', target: { zone: 'active' }, abilityIndex: 0 })
    check(
      state.players.player.active!.energy.length === 2 &&
        state.current === 'opponent' &&
        state.log.some((entry) => entry.type === 'turn-end-by-ability'),
      'Koraidon ex Dino Cry attaches two Fighting Energy and ends the turn',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-knockout', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-125', ['sv1-258', 'sv1-258', 'sv1-258'])
    state.players.player.hand = ['sv1-258']
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-119')
    state.players.opponent.active.hp = 10
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      state.players.player.prizes.length === 5 &&
        state.players.player.hand.length === 2 &&
        state.players.opponent.active?.cardId === 'sv1-112' &&
        state.players.opponent.discard.includes('sv1-119'),
      'a knockout takes a Prize card and promotes a Benched Pokémon',
    )
    check(
      state.log.some((entry) => entry.type === 'knockout') &&
        state.log.some((entry) => entry.type === 'prize') &&
        state.log.some((entry) => entry.type === 'promote'),
      'the battle log records knockout, prize and promotion',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-player-promotion', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.active.hp = 0
    state.players.player.bench = [pokemonFor(state, engine, 'sv1-112'), pokemonFor(state, engine, 'sv1-119')]
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-119')
    state.players.opponent.bench = []
    engine.applyAction(state, { type: 'pass' })
    const pending = state.pending
    check(
      pending?.source === 'Knock Out' && pending?.prompt === 'Choose your new Active Pokémon' && pending.options.length === 2,
      'a Knocked Out player Active offers a choice of Benched Pokémon',
    )
    const temporaryCard = state.players.player.active?.cardId ?? ''
    check(
      !state.log.some((entry) => entry.type === 'promote'),
      'the game does not log an automatic promotion before the player chooses',
    )
    const choice = pending?.options.find((option) => option.cardId !== temporaryCard) ?? pending?.options[0]
    const chosenName = choice?.cardId ? state.cards[choice.cardId]?.name : ''
    if (choice) engine.applyAction(state, { type: 'choose', optionId: choice.id })
    const promotion = state.log.filter((entry) => entry.type === 'promote').at(-1)
    check(
      state.pending === null && state.players.player.active?.cardId === choice?.cardId && state.players.player.bench.length === 1,
      'the chosen Benched Pokémon becomes Active and the other returns to the Bench',
    )
    check(promotion?.name === chosenName, 'the promotion log names the chosen Active Pokémon')
    check(state.current === 'opponent' && state.players.opponent.prizes.length === 5, 'turn flow and the Prize take continue after the promotion choice')
  }

  {
    const state = engine.createBattle({ seed: 'rule-player-promotion-order', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-115')
    state.players.player.active.hp = 0
    const first = pokemonFor(state, engine, 'sv1-112')
    const middle = pokemonFor(state, engine, 'sv1-119')
    const last = pokemonFor(state, engine, 'sv1-115')
    first.hp = 30
    middle.hp = 80
    last.hp = 60
    state.players.player.bench = [first, middle, last]
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-119')
    state.players.opponent.bench = []
    engine.applyAction(state, { type: 'pass' })
    const pending = state.pending
    check(
      pending?.options.map((option) => option.cardId).join(',') === [first.cardId, middle.cardId, last.cardId].join(','),
      'the promotion options keep the original Bench order',
    )
    engine.applyAction(state, { type: 'choose', optionId: `promote-${first.instanceId}` })
    check(
      state.players.player.active === first &&
        state.players.player.bench[0] === middle &&
        state.players.player.bench[1] === last,
      'choosing an earlier Benched Pokémon keeps the remaining Bench order',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-retreat', playerDeck, opponentDeck })
    prepare(state)
    const retreatCost = state.cards['sv1-115']?.retreat ?? 0
    state.players.player.active = pokemonFor(state, engine, 'sv1-115', Array(retreatCost).fill('sv1-258'))
    state.players.player.bench = [pokemonFor(state, engine, 'sv1-112')]
    engine.applyAction(state, { type: 'retreat', benchIndex: 0 })
    check(
      state.players.player.active?.cardId === 'sv1-112' &&
        state.players.player.bench[0]?.cardId === 'sv1-115' &&
        state.players.player.discard.filter((id) => id === 'sv1-258').length === retreatCost &&
        state.flags.retreated,
      'Retreat discards Energy equal to the Retreat Cost and swaps with the Bench',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-poison', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-140', ['sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-119')
    state.players.opponent.active.hp = 80
    act(state, { type: 'attack', attackIndex: 0 })
    const foe = state.players.opponent.active!
    check(foe.status.poisoned, 'Poison Gas applies Poisoned to the opponent Active')
    check(foe.hp === 70, 'Poison puts one damage counter on the Active at Pokémon Checkup')
  }

  {
    const state = engine.createBattle({ seed: 'rule-first-turn', playerDeck, opponentDeck })
    check(state.log.some((entry) => entry.type === 'first-turn-draw-skip'), 'the starting player skips their first-turn draw')
  }

  {
    const state = engine.createBattle({ seed: 'rule-prize-ex', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-125', ['sv1-258', 'sv1-258', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15')
    state.players.opponent.active.hp = 10
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(state.players.player.prizes.length === 4, 'knocking out a Pokémon ex takes 2 Prize cards')
  }

  {
    const state = engine.createBattle({ seed: 'rule-prize-mega', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-125', ['sv1-258', 'sv1-258', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me5-27')
    state.players.opponent.active.hp = 10
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(state.players.player.prizes.length === 3, 'knocking out a Mega Evolution ex takes 3 Prize cards')
  }

  {
    const state = engine.createBattle({ seed: 'rule-legacy', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-125', ['sv1-258', 'sv1-258', 'sv1-258'])
    state.cards['sv6-167'] = engine.loadBattleCard('sv6-167')!
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15', ['sv6-167'])
    state.players.opponent.active.hp = 10
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(state.players.player.prizes.length === 5 && state.players.opponent.legacyEnergyUsed, 'Legacy Energy reduces a knockout Prize by 1 once')
  }

  {
    const state = engine.createBattle({ seed: 'rule-burn', playerDeck, opponentDeck })
    prepare(state)
    state.cards['sve-2'] = engine.loadBattleCard('sve-2')!
    state.cards['me4-8'] = engine.loadBattleCard('me4-8')!
    state.players.player.active = pokemonFor(state, engine, 'me4-8', ['sve-2'])
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-125')
    state.players.opponent.active.hp = 230
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    const burned = state.players.opponent.active!
    const loss = burned.maxHp - burned.hp
    check(burned.status.burned && (loss === 0 || loss === 20), 'Burn stays after the checkup flip and deals 2 counters only on tails')
    check(!state.log.some((entry) => entry.type === 'condition-cure' && entry.condition === 'Burned'), 'a heads Burn flip does not cure Burn')
  }

  {
    const state = engine.createBattle({ seed: 'rule-condition-clear', playerDeck, opponentDeck })
    prepare(state)
    state.players.player.active = pokemonFor(state, engine, 'sv1-115', Array(state.cards['sv1-115']?.retreat ?? 1).fill('sv1-258'))
    state.players.player.active.status.poisoned = true
    state.players.player.active.status.burned = true
    state.players.player.bench = [pokemonFor(state, engine, 'sv1-112')]
    engine.applyAction(state, { type: 'retreat', benchIndex: 0 })
    const moved = state.players.player.bench[0]!
    check(!moved.status.poisoned && !moved.status.burned, 'retreating clears Special Conditions on the outgoing Active')
  }

  {
    const state = engine.createBattle({ seed: 'rule-special-energy', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv8-191', 'me3-86', 'me4-84', 'me2pt5-217', 'sv6-167', 'me2-124', 'sv9-159']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv1-125')
    state.players.player.bench = [pokemonFor(state, engine, 'me2-1'), pokemonFor(state, engine, 'me55-16')]
    state.players.player.hand = ['sv8-191']
    state.players.player.deck = Array(10).fill('sv1-258')
    const handBefore = state.players.player.hand.length
    act(state, { type: 'attach', handIndex: 0, target: { zone: 'active' } })
    check(state.players.player.active!.energy.includes('sv8-191') && state.players.player.hand.length === handBefore - 1 + 4, 'Special Energy can be attached and Enriching Energy draws 4')
    check(engine.canPayCost(['sv6-167'], ['Colorless'], state.cards), 'Legacy Energy pays one Colorless cost')
    check(!engine.canPayCost(['sv6-167'], ['Colorless', 'Colorless'], state.cards), 'Legacy Energy provides only 1 Energy at a time')
    check(engine.canPayCost(['me2pt5-217'], ['Darkness', 'Darkness'], state.cards), "Team Rocket's Energy provides two Darkness units")
    check(engine.canPayCost(['me2-124'], ['Colorless', 'Colorless', 'Colorless'], state.cards, engine.loadBattleCard('sv1-117')!), 'Ignition Energy provides 3 Colorless on an Evolution')
    check(!engine.canPayCost(['me2-124'], ['Colorless', 'Colorless'], state.cards, engine.loadBattleCard('sv1-115')!), 'Ignition Energy provides only 1 Colorless on a Basic')
    // Growing Grass Energy and Bubbly Water Energy attach effects.
    state.flags.attached = false
    state.players.player.hand = ['me3-86']
    const grassBefore = state.players.player.bench[0]!.maxHp
    act(state, { type: 'attach', handIndex: 0, target: { zone: 'bench', index: 0 } })
    check(state.players.player.bench[0]!.maxHp === grassBefore + 20, 'Growing Grass Energy gives a Grass Pokémon +20 HP')
    state.flags.attached = false
    state.players.player.bench[1]!.status.burned = true
    state.players.player.hand = ['me4-84']
    act(state, { type: 'attach', handIndex: 0, target: { zone: 'bench', index: 1 } })
    check(!state.players.player.bench[1]!.status.burned, 'Bubbly Water Energy cures Special Conditions on a Water Pokémon')
    state.flags.attached = false
    state.players.player.hand = ['me2pt5-217']
    let blocked = false
    try { engine.applyAction(state, { type: 'attach', handIndex: 0, target: { zone: 'active' } }) } catch { blocked = true }
    check(blocked, "Team Rocket's Energy is refused on a non-Team Rocket Pokémon")
  }

  {
    const state = engine.createBattle({ seed: 'rule-spiky', playerDeck, opponentDeck })
    prepare(state)
    state.cards['sv9-159'] = engine.loadBattleCard('sv9-159')!
    state.players.player.active = pokemonFor(state, engine, 'sv1-125', ['sv1-258', 'sv1-258', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-115', ['sv9-159'])
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    const attackerMax = state.players.player.active!.maxHp
    act(state, { type: 'attack', attackIndex: 0 })
    check(state.players.player.active!.hp === attackerMax - 20, 'Spiky Energy puts 2 damage counters on the attacker')
  }

  {
    const state = engine.createBattle({ seed: 'rule-rocky', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['me3-87', 'sve-2']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv1-125', ['sv1-258', 'sv1-258', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-115', ['me3-87'])
    state.players.opponent.active.maxHp = 300
    state.players.opponent.active.hp = 300
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(state.players.opponent.active!.hp === 110, 'Rocky Fighting Energy reduces attack damage by 30')

    const conditionState = engine.createBattle({ seed: 'rule-rocky-condition', playerDeck, opponentDeck })
    prepare(conditionState)
    conditionState.cards['me3-87'] = engine.loadBattleCard('me3-87')!
    conditionState.cards['sve-2'] = engine.loadBattleCard('sve-2')!
    conditionState.cards['me4-8'] = engine.loadBattleCard('me4-8')!
    conditionState.players.player.active = pokemonFor(conditionState, engine, 'me4-8', ['sve-2'])
    conditionState.players.opponent.active = pokemonFor(conditionState, engine, 'sv1-115', ['me3-87'])
    conditionState.players.opponent.bench = [pokemonFor(conditionState, engine, 'sv1-112')]
    act(conditionState, { type: 'attack', attackIndex: 0 })
    check(conditionState.players.opponent.active!.status.burned, 'Rocky Fighting Energy does not block Special Conditions')
  }

  {
    const state = engine.createBattle({ seed: 'rule-mist-status', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv5-161', 'sve-5', 'me55-75']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'me55-75', ['sve-5', 'sve-5'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15', ['sv5-161'])
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    const foe = state.players.opponent.active!
    check(foe.hp === 80 && !foe.status.burned && !foe.status.confused, 'Mist Energy prevents attack Special Conditions but not damage')
  }

  {
    const state = engine.createBattle({ seed: 'rule-mist-energy', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv5-161', 'sv6pt5-99', 'me5-61']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'me5-61', ['sv6pt5-99', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15', ['sv5-161'])
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    const foe = state.players.opponent.active!
    check(foe.hp === 160 && foe.energy.length === 1 && foe.energy[0] === 'sv5-161', 'Mist Energy prevents attack effects on its holder')
  }

  {
    const state = engine.createBattle({ seed: 'rule-mist-switch', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv5-161', 'me5-44']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'me5-44', ['sv1-258', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15', ['sv5-161'])
    state.players.opponent.active.maxHp = 300
    state.players.opponent.active.hp = 300
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(state.players.opponent.active!.cardId === 'me55-15' && state.players.opponent.active!.hp === 230, 'Mist Energy prevents an attack from switching out its holder')
  }

  {
    const rockyCard = engine.loadBattleCard('me3-87')!
    check(
      !!rockyCard.effect?.includes('30 less damage from attacks') && !rockyCard.effect?.includes('Prevent all effects') && !!rockyCard.rulesNote,
      'Rocky Fighting Energy displays the 30 damage reduction rule text',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-mist-forced-sleep', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv1-82', 'sv1-112', 'sv1-115', 'sv1-258', 'sve-5', 'sv5-161']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv1-82', ['sve-5'])
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-115')
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112', ['sv5-161'])]
    act(state, { type: 'attack', attackIndex: 0 })
    const newActive = state.players.opponent.active!
    check(
      newActive.cardId === 'sv1-112' && newActive.energy.includes('sv5-161') && !newActive.status.asleep,
      'Mist Energy prevents Asleep on the incoming Active Pokémon after a forced switch',
    )
    check(
      state.log.some((entry) => entry.type === 'attack-effect-prevented' && (entry as { target?: string }).target === 'sv1-112'),
      'Mist Energy logs prevention on the incoming Active Pokémon',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-mist-log', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv1-125', 'sv1-115', 'sv1-258', 'sv5-161']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv1-125', ['sv1-258', 'sv1-258', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-115', ['sv5-161'])
    state.players.opponent.active.maxHp = 300
    state.players.opponent.active.hp = 300
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      state.players.opponent.active!.hp === 80 && state.players.player.active!.noAttackTurn === 5,
      'Mist Energy does not prevent the attacker self-lock or attack damage',
    )
    check(
      !state.log.some((entry) => entry.type === 'attack-effect-prevented'),
      'Mist Energy does not log prevention when the attack only affects the attacker',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-mist-tools', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv1-96', 'sv1-192', 'sv1-258', 'me55-15', 'sv5-161']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv1-96', ['sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15', ['sv5-161'])
    state.players.opponent.active.tools = ['sv1-192']
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      state.players.opponent.active!.tools.includes('sv1-192') && state.players.opponent.active!.hp === 200,
      'Mist Energy prevents the pre-damage Tool discard but not the attack damage',
    )
    check(
      state.log.some((entry) => entry.type === 'attack-effect-prevented' && (entry as { target?: string }).target === 'me55-15'),
      'Mist Energy logs prevention of the pre-damage Tool discard',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-mist-ko', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv1-129', 'sv1-112', 'sv1-115', 'sve-7', 'sv5-161']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv1-129', ['sve-7', 'sve-7'])
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-115', ['sv5-161'])
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    state.rngState = 2
    act(state, { type: 'attack', attackIndex: 1 })
    check(
      state.players.opponent.active!.cardId === 'sv1-115' && state.players.opponent.active!.hp > 0 && state.players.player.prizes.length === 6,
      'Mist Energy prevents a two-heads Knocked Out attack effect',
    )
    check(
      state.log.some((entry) => entry.type === 'attack-effect-prevented' && (entry as { target?: string }).target === 'sv1-115'),
      'Mist Energy logs prevention of the Knocked Out effect',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-baseline-ko', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv1-129', 'sv1-112', 'sv1-115', 'sve-7']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv1-129', ['sve-7', 'sve-7'])
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-115')
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    state.rngState = 2
    act(state, { type: 'attack', attackIndex: 1 })
    check(
      state.players.player.prizes.length === 5,
      'Two-heads Knocked Out still works without Mist Energy',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-mimikyu-mist', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv2-97', 'sv5-161', 'me55-15', 'sve-5', 'sv1-258']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv2-97', ['sve-5', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15', ['sv5-161'])
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      state.players.opponent.active!.hp === 210,
      'Mist Energy prevents Mimikyu Ghost Eye damage counters on its holder',
    )
    check(
      state.log.some((entry) => entry.type === 'attack-effect-prevented' && (entry as { target?: string }).target === 'me55-15'),
      'Mist Energy logs prevention of Mimikyu Ghost Eye',
    )
    const preventedEntry = state.log.find((entry) => entry.type === 'attack-effect-prevented')
    const preventedLine = preventedEntry ? describeBattleLog(preventedEntry, state.cards, 'Rival Trainer') : ''
    check(
      Boolean(preventedEntry) &&
        preventedLine === `Mist Energy on ${state.cards['me55-15']?.name} prevented the effect of ${String(preventedEntry?.attack)}.`,
      'Mist prevention shows a clear player-facing log line',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-mimikyu-baseline', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv2-97', 'me55-15', 'sve-5', 'sv1-258']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv2-97', ['sve-5', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15')
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      state.players.opponent.active!.hp === 140 && state.log.some((entry) => entry.type === 'damage-counters' && entry.counters === 7),
      'Mimikyu Ghost Eye puts 7 damage counters on a holder without Mist Energy',
    )
    const counterEntry = state.log.find((entry) => entry.type === 'damage-counters')
    const counterLine = counterEntry ? describeBattleLog(counterEntry, state.cards, 'Rival Trainer') : ''
    check(
      Boolean(counterEntry) &&
        counterLine === `${state.cards['me55-15']?.name} took 7 damage counters from ${String(counterEntry?.source)}.`,
      'damage counters show who took them and how many',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-unfezant-mist', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv5-135', 'sv5-161', 'me55-15', 'sv1-258', 'sve-5']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv5-135', ['sv1-258', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15', ['sv5-161', 'sv1-258', 'sve-5'])
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    const foe = state.players.opponent.active!
    check(
      foe.hp === 140 && foe.energy.length === 3 && !state.log.some((entry) => entry.type === 'return-energy'),
      'Mist Energy prevents Unfezant Opposing Winds from returning 2 Energy',
    )
    check(
      state.log.some((entry) => entry.type === 'attack-effect-prevented' && (entry as { target?: string }).target === 'me55-15'),
      'Mist Energy logs prevention of Unfezant Opposing Winds',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-unfezant-baseline', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv5-135', 'me55-15', 'sv1-258', 'sve-5']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv5-135', ['sv1-258', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15', ['sv1-258', 'sve-5', 'sv1-258', 'sve-5'])
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    const foe = state.players.opponent.active!
    check(
      foe.hp === 140 && foe.energy.length === 2 && state.log.filter((entry) => entry.type === 'return-energy').length === 2,
      'Unfezant Opposing Winds returns 2 Energy when the holder has no Mist Energy',
    )
    const returnedEntry = state.log.find((entry) => entry.type === 'return-energy')
    const returnedLine = returnedEntry ? describeBattleLog(returnedEntry, state.cards, 'Rival Trainer') : ''
    const returnedEnergy = typeof returnedEntry?.energyId === 'string' ? state.cards[returnedEntry.energyId]?.name : null
    const returnedPokemon = typeof returnedEntry?.pokemon === 'string' ? state.cards[returnedEntry.pokemon]?.name : null
    check(
      Boolean(returnedEntry) &&
        returnedLine === `You returned ${returnedEnergy} from Rival Trainer's ${returnedPokemon} to Rival Trainer's hand.`,
      'returned Energy names the Energy, Pokémon and hand',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-gengar-chaotic-pain', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['me55-90', 'me55-15', 'sv1-112', 'sv5-161', 'sve-7']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'me55-90', ['sve-7', 'sve-7'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15')
    state.players.opponent.active.maxHp = 300
    state.players.opponent.active.hp = 300
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112', ['sv5-161'])]
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      state.players.opponent.active!.hp === 170 && state.players.opponent.bench[0].hp === 70,
      'Damage counter targets exclude a Mist Energy holder on the Bench',
    )
    check(
      state.log.some((entry) => entry.type === 'attack-effect-prevented' && (entry as { target?: string }).target === 'sv1-112'),
      'Mist Energy logs prevention when a damage counter target is excluded',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-dragapult-mist', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['me2pt5-160', 'me55-15', 'sv1-112', 'sv1-115', 'sv5-161', 'sve-2', 'sve-5']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'me2pt5-160', ['sve-2', 'sve-5'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15')
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-115', ['sv5-161']), pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 1 })
    check(
      state.players.opponent.active!.hp === 10 && state.players.opponent.bench[0].hp === 70 && state.players.opponent.bench[1].hp === 10,
      'Bench damage counter placement skips the Mist Energy holder and keeps attack damage',
    )
    check(
      state.log.some((entry) => entry.type === 'attack-effect-prevented' && (entry as { target?: string }).target === 'sv1-115'),
      'Mist Energy logs prevention when bench damage counters are placed',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-meowscarada-decline', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv1-15', 'me55-15', 'sv1-258', 'sve-5']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv1-15', ['sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15', ['sv1-258', 'sve-5'])
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    let sawPrompt = false
    act(state, { type: 'attack', attackIndex: 0 }, (pending) => {
      sawPrompt = pending.options.some((option) => option.id === 'yes') && pending.options.some((option) => option.id === 'no')
      return 'no'
    })
    const foe = state.players.opponent.active!
    check(
      sawPrompt && foe.hp === 170 && foe.energy.length === 2 && !state.log.some((entry) => entry.type === 'return-energy'),
      'Optional Energy return can be declined without returning Energy',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-omanyte-mandatory', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv3pt5-138', 'sv1-112', 'sv1-258', 'sve-3', 'sve-5']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv3pt5-138', ['sve-3', 'sve-3'])
    state.players.opponent.active = pokemonFor(state, engine, 'sv1-112', ['sv1-258', 'sve-5'])
    state.players.opponent.active.maxHp = 300
    state.players.opponent.active.hp = 300
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-115')]
    let prompted = false
    act(state, { type: 'attack', attackIndex: 0 }, () => {
      prompted = true
      return 'yes'
    })
    const foe = state.players.opponent.active!
    check(
      !prompted && foe.hp === 250 && foe.energy.length === 1 && state.log.filter((entry) => entry.type === 'return-energy').length === 1,
      'Mandatory Energy return returns 1 Energy without asking',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-alakazam-scaling', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['me1-56', 'me55-15', 'sv1-112', 'sv1-258', 'sve-5']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'me1-56', ['sve-5'])
    state.players.player.hand = ['sv1-258', 'sv1-258', 'sv1-258']
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15')
    state.players.opponent.active.maxHp = 300
    state.players.opponent.active.hp = 300
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      state.players.opponent.active!.hp === 240 && state.log.some((entry) => entry.type === 'damage-counters' && entry.counters === 6),
      'Powerful Hand places 2 damage counters for each card in hand',
    )

    const mistState = engine.createBattle({ seed: 'rule-alakazam-mist', playerDeck, opponentDeck })
    prepare(mistState)
    for (const id of ['me1-56', 'me55-15', 'sv1-112', 'sv1-258', 'sve-5', 'sv5-161']) mistState.cards[id] = engine.loadBattleCard(id)!
    mistState.players.player.active = pokemonFor(mistState, engine, 'me1-56', ['sve-5'])
    mistState.players.player.hand = ['sv1-258', 'sv1-258', 'sv1-258']
    mistState.players.opponent.active = pokemonFor(mistState, engine, 'me55-15', ['sv5-161'])
    mistState.players.opponent.active.maxHp = 300
    mistState.players.opponent.active.hp = 300
    mistState.players.opponent.bench = [pokemonFor(mistState, engine, 'sv1-112')]
    act(mistState, { type: 'attack', attackIndex: 0 })
    check(
      mistState.players.opponent.active!.hp === 300 &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && (entry as { target?: string }).target === 'me55-15'),
      'Mist Energy prevents Powerful Hand scaling damage counters on its holder',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-drifblim-spread', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv1-90', 'me55-15', 'sv1-112', 'sve-5']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv1-90', ['sve-5', 'sve-5', 'sve-5'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15')
    state.players.opponent.active.maxHp = 300
    state.players.opponent.active.hp = 300
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    let choices = 0
    act(state, { type: 'attack', attackIndex: 1 }, (pending) => {
      const id = choices < 3 ? 'active' : 'bench-0'
      choices++
      return pending.options.some((option) => option.id === id) ? id : pending.options[0].id
    })
    const placed = state.log.filter((entry) => entry.type === 'damage-counters').reduce((total, entry) => total + Number(entry.counters ?? 0), 0)
    check(
      choices === 8 && placed === 8 && state.players.opponent.active!.hp === 270 && state.players.opponent.bench[0].hp === 20,
      'Curse Spreading spreads 8 damage counters between the Active and Bench',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-medicham-until-hp', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv7-80', 'me55-15', 'sv1-112', 'sv1-258']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv7-80', ['sv1-258', 'sv1-258'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15')
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      state.players.opponent.active!.hp === 50 && state.log.some((entry) => entry.type === 'damage-counters' && entry.counters === 16),
      'Chi-Atsu places damage counters until the Active has 50 HP left',
    )

    const mistState = engine.createBattle({ seed: 'rule-medicham-mist', playerDeck, opponentDeck })
    prepare(mistState)
    for (const id of ['sv7-80', 'me55-15', 'sv1-112', 'sv1-258', 'sv5-161']) mistState.cards[id] = engine.loadBattleCard(id)!
    mistState.players.player.active = pokemonFor(mistState, engine, 'sv7-80', ['sv1-258', 'sv1-258'])
    mistState.players.opponent.active = pokemonFor(mistState, engine, 'me55-15', ['sv5-161'])
    mistState.players.opponent.bench = [pokemonFor(mistState, engine, 'sv1-112')]
    act(mistState, { type: 'attack', attackIndex: 0 })
    check(
      mistState.players.opponent.active!.hp === 210 &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && (entry as { target?: string }).target === 'me55-15'),
      'Mist Energy prevents Chi-Atsu damage counters on its holder',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-tsareena-chosen-until-hp', playerDeck, opponentDeck })
    prepare(state)
    for (const id of ['sv4-46', 'me55-15', 'sv1-112', 'sve-1']) state.cards[id] = engine.loadBattleCard(id)!
    state.players.player.active = pokemonFor(state, engine, 'sv4-46', ['sve-1'])
    state.players.opponent.active = pokemonFor(state, engine, 'me55-15')
    state.players.opponent.bench = [pokemonFor(state, engine, 'sv1-112')]
    act(state, { type: 'attack', attackIndex: 0 }, () => 'bench-0')
    check(
      state.players.opponent.active!.hp === 210 && state.players.opponent.bench[0].hp === 30 &&
        state.log.some((entry) => entry.type === 'damage-counters' && entry.target === 'sv1-112' && entry.counters === 4),
      'Icicle Sole places damage counters on a chosen target until it has 30 HP left',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-delayed-counters', playerDeck, opponentDeck })
    prepare(state)
    loadCards(state, ['sv6-54', 'sv5-161', 'sve-3', 'sv1-112'])
    state.players.player.active = pokemonFor(state, engine, 'sv6-54', ['sve-3'])
    const foe = pokemonFor(state, engine, 'sv1-112')
    foe.maxHp = 400
    foe.hp = 400
    state.players.opponent.active = foe
    act(state, { type: 'attack', attackIndex: 0 })
    const scheduled = state.log.find((entry) => entry.type === 'delayed-counters')
    check(foe.hp === 370, 'Glaceon Permeating Chill deals its printed damage now')
    check(scheduled?.counters === 9, 'Glaceon Permeating Chill schedules 9 damage counters for the end of the opponent next turn')
    engine.applyAction(state, { type: 'pass' })
    check(
      foe.hp === 280 && state.log.some((entry) => entry.type === 'damage-counters' && entry.source === 'Permeating Chill' && entry.counters === 9),
      'Glaceon Permeating Chill puts 9 damage counters at the end of the opponent next turn',
    )
    const delayedLine = scheduled ? describeBattleLog(scheduled, state.cards, 'Rival Trainer') : ''
    check(
      delayedLine === `${state.cards['sv1-112']?.name} will take 9 damage counters from Permeating Chill at the end of Rival Trainer's next turn.`,
      'delayed counter text names the Pokémon, count, attack and turn',
    )

    const mistState = engine.createBattle({ seed: 'rule-delayed-counters-mist', playerDeck, opponentDeck })
    prepare(mistState)
    loadCards(mistState, ['sv6-54', 'sv5-161', 'sve-3', 'sv1-112'])
    mistState.players.player.active = pokemonFor(mistState, engine, 'sv6-54', ['sve-3'])
    const mistFoe = pokemonFor(mistState, engine, 'sv1-112', ['sv5-161'])
    mistFoe.maxHp = 400
    mistFoe.hp = 400
    mistState.players.opponent.active = mistFoe
    act(mistState, { type: 'attack', attackIndex: 0 })
    engine.applyAction(mistState, { type: 'pass' })
    check(
      mistFoe.hp === 370 &&
        !mistState.log.some((entry) => entry.type === 'delayed-counters' || entry.type === 'damage-counters') &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && entry.target === 'sv1-112'),
      'Mist Energy prevents delayed damage counters and logs the prevention',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-instead-base-active', playerDeck, opponentDeck })
    prepare(state)
    loadCards(state, ['dp7-59', 'sve-5', 'sv1-112'])
    state.players.player.active = pokemonFor(state, engine, 'dp7-59', ['sve-5'])
    const foe = pokemonFor(state, engine, 'sv1-112')
    foe.maxHp = 400
    foe.hp = 400
    state.players.opponent.active = foe
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      foe.hp === 390 && state.log.some((entry) => entry.type === 'damage-counters' && entry.counters === 1),
      'Duskull Silhouette places 1 damage counter when the target has none',
    )

    const damagedState = engine.createBattle({ seed: 'rule-instead-bonus-active', playerDeck, opponentDeck })
    prepare(damagedState)
    loadCards(damagedState, ['dp7-59', 'sve-5', 'sv1-112'])
    damagedState.players.player.active = pokemonFor(damagedState, engine, 'dp7-59', ['sve-5'])
    const damagedFoe = pokemonFor(damagedState, engine, 'sv1-112')
    damagedFoe.maxHp = 400
    damagedFoe.hp = 390
    damagedState.players.opponent.active = damagedFoe
    act(damagedState, { type: 'attack', attackIndex: 0 })
    check(
      damagedFoe.hp === 370 && damagedState.log.some((entry) => entry.type === 'damage-counters' && entry.counters === 2),
      'Duskull Silhouette uses the instead bonus when the target already has damage counters',
    )

    const mistState = engine.createBattle({ seed: 'rule-instead-active-mist', playerDeck, opponentDeck })
    prepare(mistState)
    loadCards(mistState, ['dp7-59', 'sve-5', 'sv1-112', 'sv5-161'])
    mistState.players.player.active = pokemonFor(mistState, engine, 'dp7-59', ['sve-5'])
    const mistFoe = pokemonFor(mistState, engine, 'sv1-112', ['sv5-161'])
    mistFoe.maxHp = 400
    mistFoe.hp = 390
    mistState.players.opponent.active = mistFoe
    act(mistState, { type: 'attack', attackIndex: 0 })
    check(
      mistFoe.hp === 390 &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && entry.target === 'sv1-112'),
      'Mist Energy prevents an instead replacement on the Active',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-instead-prizes', playerDeck, opponentDeck })
    prepare(state)
    loadCards(state, ['sm12-104', 'sve-5', 'sve-1', 'sv1-112'])
    state.players.player.active = pokemonFor(state, engine, 'sm12-104', ['sve-5', 'sve-1'])
    const foe = pokemonFor(state, engine, 'sv1-112')
    foe.maxHp = 400
    foe.hp = 400
    state.players.opponent.active = foe
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      foe.hp === 360 && state.log.some((entry) => entry.type === 'damage-counters' && entry.counters === 4),
      'Blacephalon Fireworks Bomb places 4 damage counters when the opponent has 6 Prizes',
    )

    const threePrizes = engine.createBattle({ seed: 'rule-instead-prizes-bonus', playerDeck, opponentDeck })
    prepare(threePrizes)
    loadCards(threePrizes, ['sm12-104', 'sve-5', 'sve-1', 'sv1-112'])
    threePrizes.players.player.active = pokemonFor(threePrizes, engine, 'sm12-104', ['sve-5', 'sve-1'])
    const bonusFoe = pokemonFor(threePrizes, engine, 'sv1-112')
    bonusFoe.maxHp = 400
    bonusFoe.hp = 400
    threePrizes.players.opponent.active = bonusFoe
    threePrizes.players.opponent.prizes = Array(3).fill('sv1-258')
    act(threePrizes, { type: 'attack', attackIndex: 0 })
    check(
      bonusFoe.hp === 280 && threePrizes.log.some((entry) => entry.type === 'damage-counters' && entry.counters === 12),
      'Blacephalon Fireworks Bomb uses the instead bonus with exactly 3 Prizes left',
    )

    const mistState = engine.createBattle({ seed: 'rule-instead-prizes-mist', playerDeck, opponentDeck })
    prepare(mistState)
    loadCards(mistState, ['sm12-104', 'sve-5', 'sve-1', 'sv1-112', 'sv5-161'])
    mistState.players.player.active = pokemonFor(mistState, engine, 'sm12-104', ['sve-5', 'sve-1'])
    const mistFoe = pokemonFor(mistState, engine, 'sv1-112', ['sv5-161'])
    mistFoe.maxHp = 400
    mistFoe.hp = 400
    mistState.players.opponent.active = mistFoe
    mistState.players.opponent.prizes = Array(3).fill('sv1-258')
    act(mistState, { type: 'attack', attackIndex: 0 })
    check(
      mistFoe.hp === 400 &&
        !mistState.log.some((entry) => entry.type === 'damage-counters') &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && entry.target === 'sv1-112'),
      'Mist Energy prevents an instead spread bonus',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-mismagius-condition', playerDeck, opponentDeck })
    prepare(state)
    loadCards(state, ['me2pt5-86', 'sve-5', 'sve-1', 'sv1-112', 'sv1-119'])
    state.players.player.active = pokemonFor(state, engine, 'me2pt5-86', ['sve-5', 'sve-1'])
    const foe = pokemonFor(state, engine, 'sv1-112')
    foe.maxHp = 400
    foe.hp = 400
    foe.status.poisoned = true
    state.players.opponent.active = foe
    const benchFoe = pokemonFor(state, engine, 'sv1-119')
    benchFoe.hp = 80
    state.players.opponent.bench = [benchFoe]
    act(state, { type: 'attack', attackIndex: 0 }, () => 'bench-0')
    check(
      benchFoe.hp === 20 && state.log.some((entry) => entry.type === 'damage-counters' && entry.target === 'sv1-119' && entry.counters === 6),
      "Mismagius Assassin's Magic places 6 damage counters on the Bench when the Active has a Special Condition",
    )

    const noCondition = engine.createBattle({ seed: 'rule-mismagius-no-condition', playerDeck, opponentDeck })
    prepare(noCondition)
    loadCards(noCondition, ['me2pt5-86', 'sve-5', 'sve-1', 'sv1-112', 'sv1-119'])
    noCondition.players.player.active = pokemonFor(noCondition, engine, 'me2pt5-86', ['sve-5', 'sve-1'])
    const calmFoe = pokemonFor(noCondition, engine, 'sv1-112')
    calmFoe.maxHp = 400
    calmFoe.hp = 400
    noCondition.players.opponent.active = calmFoe
    const safeBench = pokemonFor(noCondition, engine, 'sv1-119')
    safeBench.hp = 80
    noCondition.players.opponent.bench = [safeBench]
    act(noCondition, { type: 'attack', attackIndex: 0 }, () => 'bench-0')
    check(
      safeBench.hp === 80 && !noCondition.log.some((entry) => entry.type === 'damage-counters'),
      "Mismagius Assassin's Magic does nothing when the Active has no Special Condition",
    )

    const mistState = engine.createBattle({ seed: 'rule-mismagius-mist', playerDeck, opponentDeck })
    prepare(mistState)
    loadCards(mistState, ['me2pt5-86', 'sve-5', 'sve-1', 'sv1-112', 'sv1-119', 'sv5-161'])
    mistState.players.player.active = pokemonFor(mistState, engine, 'me2pt5-86', ['sve-5', 'sve-1'])
    const activeFoe = pokemonFor(mistState, engine, 'sv1-112')
    activeFoe.maxHp = 400
    activeFoe.hp = 400
    activeFoe.status.poisoned = true
    mistState.players.opponent.active = activeFoe
    const mistBench = pokemonFor(mistState, engine, 'sv1-119', ['sv5-161'])
    mistBench.hp = 80
    mistState.players.opponent.bench = [mistBench]
    act(mistState, { type: 'attack', attackIndex: 0 })
    check(
      mistBench.hp === 80 &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && entry.target === 'sv1-119'),
      "Mist Energy prevents Mismagius Assassin's Magic on its Bench holder",
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-matcha-spin', playerDeck, opponentDeck })
    prepare(state)
    loadCards(state, ['me5-6', 'me5-5', 'sve-1', 'sv1-112', 'sv1-119'])
    state.players.player.active = pokemonFor(state, engine, 'me5-6', ['sve-1'])
    const foe = pokemonFor(state, engine, 'sv1-112')
    foe.maxHp = 100
    foe.hp = 100
    state.players.opponent.active = foe
    const benchFoe = pokemonFor(state, engine, 'sv1-119')
    benchFoe.maxHp = 80
    benchFoe.hp = 80
    state.players.opponent.bench = [benchFoe]
    state.players.player.discard = Array(6).fill('me5-5')
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      foe.hp === 60 && benchFoe.hp === 40 && state.log.filter((entry) => entry.type === 'damage-counters' && entry.counters === 4).length === 2,
      "Sinistcha Matcha Spin places 4 damage counters on each opponent Pokémon with 6 Hide 'n' Sneak in the discard pile",
    )

    const tooFew = engine.createBattle({ seed: 'rule-matcha-spin-short', playerDeck, opponentDeck })
    prepare(tooFew)
    loadCards(tooFew, ['me5-6', 'me5-5', 'sve-1', 'sv1-112', 'sv1-119'])
    tooFew.players.player.active = pokemonFor(tooFew, engine, 'me5-6', ['sve-1'])
    tooFew.players.opponent.active = pokemonFor(tooFew, engine, 'sv1-112')
    tooFew.players.opponent.bench = [pokemonFor(tooFew, engine, 'sv1-119')]
    tooFew.players.player.discard = Array(5).fill('me5-5')
    act(tooFew, { type: 'attack', attackIndex: 0 })
    check(
      !tooFew.log.some((entry) => entry.type === 'damage-counters'),
      "Sinistcha Matcha Spin does nothing with only 5 Hide 'n' Sneak Pokémon in the discard pile",
    )

    const mistState = engine.createBattle({ seed: 'rule-matcha-spin-mist', playerDeck, opponentDeck })
    prepare(mistState)
    loadCards(mistState, ['me5-6', 'me5-5', 'sve-1', 'sv1-112', 'sv1-119', 'sv5-161'])
    mistState.players.player.active = pokemonFor(mistState, engine, 'me5-6', ['sve-1'])
    const activeFoe = pokemonFor(mistState, engine, 'sv1-112')
    activeFoe.maxHp = 100
    activeFoe.hp = 100
    mistState.players.opponent.active = activeFoe
    const mistBench = pokemonFor(mistState, engine, 'sv1-119', ['sv5-161'])
    mistBench.maxHp = 80
    mistBench.hp = 80
    mistState.players.opponent.bench = [mistBench]
    mistState.players.player.discard = Array(6).fill('me5-5')
    act(mistState, { type: 'attack', attackIndex: 0 })
    check(
      activeFoe.hp === 60 && mistBench.hp === 80 &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && entry.target === 'sv1-119'),
      "Mist Energy prevents Matcha Spin counters on its holder but not on other Pokémon",
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-re-brew', playerDeck, opponentDeck })
    prepare(state)
    loadCards(state, ['sv6-23', 'sve-1', 'sve-2', 'sv1-112', 'sv1-119'])
    state.players.player.active = pokemonFor(state, engine, 'sv6-23', ['sve-1'])
    const foe = pokemonFor(state, engine, 'sv1-112')
    foe.maxHp = 400
    foe.hp = 400
    state.players.opponent.active = foe
    const benchFoe = pokemonFor(state, engine, 'sv1-119')
    benchFoe.hp = 80
    state.players.opponent.bench = [benchFoe]
    state.players.player.discard = ['sve-1', 'sve-1', 'sve-1', 'sve-2']
    const grassBefore = state.players.player.deck.filter((id) => id === 'sve-1').length
    act(state, { type: 'attack', attackIndex: 0 }, () => 'bench-0')
    check(
      benchFoe.hp === 20 && state.log.some((entry) => entry.type === 'damage-counters' && entry.target === 'sv1-119' && entry.counters === 6),
      'Sinistcha ex Re-Brew places 2 damage counters for each Basic Grass Energy in the discard pile',
    )
    check(
      state.players.player.discard.length === 1 && state.players.player.discard[0] === 'sve-2' &&
        state.players.player.deck.filter((id) => id === 'sve-1').length === grassBefore + 3 &&
        state.log.some((entry) => entry.type === 'shuffle-energy' && entry.count === 3),
      'Sinistcha ex Re-Brew shuffles those Basic Grass Energy cards back into the deck',
    )

    const mistState = engine.createBattle({ seed: 'rule-re-brew-mist', playerDeck, opponentDeck })
    prepare(mistState)
    loadCards(mistState, ['sv6-23', 'sve-1', 'sv1-112', 'sv1-119', 'sv5-161'])
    mistState.players.player.active = pokemonFor(mistState, engine, 'sv6-23', ['sve-1'])
    const activeFoe = pokemonFor(mistState, engine, 'sv1-112')
    activeFoe.maxHp = 400
    activeFoe.hp = 400
    mistState.players.opponent.active = activeFoe
    const mistBench = pokemonFor(mistState, engine, 'sv1-119', ['sv5-161'])
    mistBench.hp = 80
    mistState.players.opponent.bench = [mistBench]
    mistState.players.player.discard = ['sve-1', 'sve-1', 'sve-1']
    act(mistState, { type: 'attack', attackIndex: 0 })
    check(
      activeFoe.hp === 340 && mistBench.hp === 80 &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && entry.target === 'sv1-119') &&
        mistState.players.player.discard.length === 0,
      'Mist Energy excludes its Re-Brew holder from targets but the Grass Energy is still shuffled',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-kaboom-doll', playerDeck, opponentDeck })
    prepare(state)
    loadCards(state, ['sv3-95', 'sve-5', 'sv1-112'])
    const attacker = pokemonFor(state, engine, 'sv3-95', ['sve-5'])
    attacker.maxHp = 300
    attacker.hp = 300
    state.players.player.active = attacker
    const foe = pokemonFor(state, engine, 'sv1-112')
    foe.maxHp = 400
    foe.hp = 130
    state.players.opponent.active = foe
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      foe.hp === 10 && attacker.hp === 180 && state.log.some((entry) => entry.type === 'self-damage' && entry.damage === 120),
      'Claydol Kaboom Doll places counters until 10 HP and then does 120 damage to itself',
    )

    const mistState = engine.createBattle({ seed: 'rule-kaboom-doll-mist', playerDeck, opponentDeck })
    prepare(mistState)
    loadCards(mistState, ['sv3-95', 'sve-5', 'sv1-112', 'sv5-161'])
    const mistAttacker = pokemonFor(mistState, engine, 'sv3-95', ['sve-5'])
    mistAttacker.maxHp = 300
    mistAttacker.hp = 300
    mistState.players.player.active = mistAttacker
    const mistFoe = pokemonFor(mistState, engine, 'sv1-112', ['sv5-161'])
    mistFoe.maxHp = 400
    mistFoe.hp = 130
    mistState.players.opponent.active = mistFoe
    act(mistState, { type: 'attack', attackIndex: 0 })
    check(
      mistFoe.hp === 130 && mistAttacker.hp === 300 &&
        !mistState.log.some((entry) => entry.type === 'self-damage') &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && entry.target === 'sv1-112'),
      'Mist Energy prevents Kaboom Doll counters and its extra self damage',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-mega-dragalge-poison', playerDeck, opponentDeck })
    prepare(state)
    loadCards(state, ['me4-65', 'sve-3', 'sve-7', 'sv1-112'])
    state.players.player.active = pokemonFor(state, engine, 'me4-65', ['sve-3', 'sve-7'])
    const foe = pokemonFor(state, engine, 'sv1-112')
    foe.maxHp = 400
    foe.hp = 400
    state.players.opponent.active = foe
    act(state, { type: 'attack', attackIndex: 1 })
    check(
      foe.status.poisoned && foe.status.poisonCounters === 16 && foe.hp === 240 &&
        state.log.some((entry) => entry.type === 'damage-counters' && entry.source === 'poison' && entry.counters === 16),
      'Mega Dragalge Pernicious Poison places 16 damage counters at Pokémon Checkup instead of 1',
    )

    const mistState = engine.createBattle({ seed: 'rule-mega-dragalge-poison-mist', playerDeck, opponentDeck })
    prepare(mistState)
    loadCards(mistState, ['me4-65', 'sve-3', 'sve-7', 'sv1-112', 'sv5-161'])
    mistState.players.player.active = pokemonFor(mistState, engine, 'me4-65', ['sve-3', 'sve-7'])
    const mistFoe = pokemonFor(mistState, engine, 'sv1-112', ['sv5-161'])
    mistFoe.maxHp = 400
    mistFoe.hp = 400
    mistState.players.opponent.active = mistFoe
    act(mistState, { type: 'attack', attackIndex: 1 })
    check(
      !mistFoe.status.poisoned && mistFoe.hp === 400 &&
        !mistState.log.some((entry) => entry.type === 'damage-counters') &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && entry.target === 'sv1-112'),
      'Mist Energy prevents Pernicious Poison and its 16 Checkup counters',
    )
  }

  {
    const state = engine.createBattle({ seed: 'rule-swoobat-confusion', playerDeck, opponentDeck })
    prepare(state)
    loadCards(state, ['sv4pt5-33', 'sve-5', 'me55-15'])
    state.players.player.active = pokemonFor(state, engine, 'sv4pt5-33', ['sve-5'])
    const foe = pokemonFor(state, engine, 'me55-15')
    foe.maxHp = 400
    foe.hp = 400
    state.players.opponent.active = foe
    act(state, { type: 'attack', attackIndex: 0 })
    check(
      foe.status.confused && foe.status.confusionCounters === 6 && foe.hp === 370,
      'Swoobat Attraction Wave sets 6 Confusion counters instead of 3',
    )

    const mistState = engine.createBattle({ seed: 'rule-swoobat-confusion-mist', playerDeck, opponentDeck })
    prepare(mistState)
    loadCards(mistState, ['sv4pt5-33', 'sve-5', 'me55-15', 'sv5-161'])
    mistState.players.player.active = pokemonFor(mistState, engine, 'sv4pt5-33', ['sve-5'])
    const mistFoe = pokemonFor(mistState, engine, 'me55-15', ['sv5-161'])
    mistFoe.maxHp = 400
    mistFoe.hp = 400
    mistState.players.opponent.active = mistFoe
    act(mistState, { type: 'attack', attackIndex: 0 })
    check(
      !mistFoe.status.confused && mistFoe.hp === 370 &&
        mistState.log.some((entry) => entry.type === 'attack-effect-prevented' && entry.target === 'me55-15'),
      'Mist Energy prevents Attraction Wave Confusion and its boosted counters',
    )
  }

  {
    const cards = {
      p1: { name: 'Dreepy' },
      e1: { name: 'Fire Energy' },
    }
    const opponentReturn = describeBattleLog(
      { turn: 1, side: 'opponent', type: 'return-energy', pokemon: 'p1', energyId: 'e1' },
      cards,
      'Rival Trainer',
    )
    check(
      opponentReturn === 'Rival Trainer returned Fire Energy from your Dreepy to your hand.',
      'opponent returned Energy names your Pokémon and your hand',
    )
    const deckReturn = describeBattleLog(
      { turn: 1, side: 'player', type: 'return-energy', pokemon: 'p1', energyId: 'e1', deck: true },
      cards,
      'Rival Trainer',
    )
    check(
      deckReturn === "You put Fire Energy from Rival Trainer's Dreepy on top of Rival Trainer's deck.",
      'Energy put on top of the deck names the deck destination',
    )
    const missingEnergy = describeBattleLog(
      { turn: 1, side: 'player', type: 'return-energy', pokemon: 'p1', energyId: null },
      cards,
      'Rival Trainer',
    )
    check(
      missingEnergy === "You returned an Energy from Rival Trainer's Dreepy to Rival Trainer's hand.",
      'returned Energy with no card id still reads cleanly',
    )
    const poison = describeBattleLog(
      { turn: 1, side: 'player', type: 'damage-counters', source: 'poison', target: 'p1', counters: 1 },
      cards,
      'Rival Trainer',
    )
    check(poison === 'Dreepy took 1 damage counter from poison.', 'singular damage counter text reads cleanly')
    const prevented = describeBattleLog(
      { turn: 1, side: 'opponent', type: 'attack-effect-prevented', source: 'Mist Energy', target: 'p1', attack: 'Ghost Eye' },
      cards,
      'Rival Trainer',
    )
    check(
      prevented === 'Mist Energy on Dreepy prevented the effect of Ghost Eye.',
      'Mist prevention text names the protected Pokémon and attack',
    )
  }

  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exit(1)
})
