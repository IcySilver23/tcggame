// Battle-lite engine for the playable TCG (PLAYABLE-TCG-ROADMAP.md, Slice 1).
//
// Battle-lite has one Active Pokémon per side, real HP, real attack costs and
// printed damage, real Weakness, Resistance and Retreat cost, and one Energy
// attachment per turn. Trainers, evolution, status conditions, prizes and
// deck-out are outside this slice. Attack effects are kept on the card but are
// not applied yet: only an attack with a fixed printed damage number and no
// effect text is usable. Variable damage and effect attacks are reported as
// unsupported, never approximated.
//
// Retreat uses the printed Retreat Cost because battle-lite has no Bench:
// discard that many attached Energy, return the Active and its remaining
// attached Energy to hand, and make a Basic Pokémon from hand the new Active.
// This is stated in the log.
import { createHash } from 'node:crypto'
import { db, nowIso } from '../lib/db'
import { cardLegality, type TcgFormat } from './tcgcombat'

export const RULES_VERSION = 'tcg-battle-lite-1'
const DEFAULT_FORMAT: TcgFormat = 'expanded'

export type BattleSide = 'player' | 'opponent'
export type BattleModifier = { type: string; value: string }

export type BattleAttack = {
  index: number
  name: string
  cost: string[]
  baseDamage: number | null
  effect: string | null
  supported: boolean
}

export type BattleCard = {
  id: string
  name: string
  supertype: string | null
  stage: string | null
  hp: number | null
  types: string[]
  weaknesses: BattleModifier[]
  resistances: BattleModifier[]
  retreat: number | null
  attacks: BattleAttack[]
  effect: string | null
}

export type ActivePokemon = {
  cardId: string
  hp: number
  maxHp: number
  energy: string[]
}

export type BattlePlayerState = {
  side: BattleSide
  deck: string[]
  hand: string[]
  active: ActivePokemon | null
  discard: string[]
}

export type TurnFlags = {
  attached: boolean
  retreated: boolean
  attacked: boolean
}

export type BattleLogEntry = {
  turn: number
  side: BattleSide
  type: string
  [key: string]: unknown
}

export type BattleState = {
  rulesVersion: string
  cardDataVersion: string
  seed: string
  format: TcgFormat
  rngState: number
  turn: number
  current: BattleSide
  flags: TurnFlags
  players: Record<BattleSide, BattlePlayerState>
  decks: Record<BattleSide, string[]>
  cards: Record<string, BattleCard>
  log: BattleLogEntry[]
  winner: BattleSide | null
  finished: boolean
}

export type BattleAction =
  | { type: 'attach'; handIndex: number }
  | { type: 'attack'; attackIndex: number }
  | { type: 'retreat'; handIndex: number }
  | { type: 'pass' }

export type BattleOptions = {
  seed: string | number
  playerDeck: string[]
  opponentDeck: string[]
  format?: TcgFormat
}

export type BattleResult = {
  seed: string
  rulesVersion: string
  cardDataVersion: string
  format: TcgFormat
  winner: BattleSide
  turns: number
  playerDeck: string[]
  opponentDeck: string[]
  log: BattleLogEntry[]
}

export type BattleSaveMeta = {
  mode?: 'casual' | 'ranked' | 'tournament'
  opponentTier?: string | null
  opponentName?: string | null
  seasonKey?: string | null
  ratingBefore?: number | null
  ratingAfter?: number | null
  ratingDelta?: number | null
  tournamentId?: number | null
  tournamentRound?: number | null
}

export type AiView = {
  flags: TurnFlags
  self: {
    active: ActivePokemon | null
    hand: string[]
  }
  opponent: {
    active: ActivePokemon | null
  }
  cards: Record<string, BattleCard>
}

const SIDES: BattleSide[] = ['player', 'opponent']

function otherSide(side: BattleSide): BattleSide {
  return side === 'player' ? 'opponent' : 'player'
}

function parseJsonArray<T>(value: string | null | undefined): T[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function parseAttacks(value: string | null | undefined): BattleAttack[] {
  const raw = parseJsonArray<Record<string, unknown>>(value)
  return raw.map((attack, index) => {
    const name = typeof attack.name === 'string' ? attack.name : ''
    const cost = Array.isArray(attack.cost) ? attack.cost.filter((x): x is string => typeof x === 'string') : []
    const damageRaw = attack.damage
    const baseDamage =
      typeof damageRaw === 'number' && Number.isFinite(damageRaw)
        ? damageRaw
        : typeof damageRaw === 'string' && /^\d+$/.test(damageRaw.trim())
          ? Number(damageRaw.trim())
          : null
    const effect = typeof attack.effect === 'string' ? attack.effect : null
    const supported = baseDamage !== null && (!effect || !effect.trim())
    return { index, name, cost, baseDamage, effect, supported }
  })
}

/** Load one card and its combat data. Returns null when combat data is absent. */
export function loadBattleCard(cardId: string): BattleCard | null {
  const row = db
    .prepare(
      `SELECT c.id, c.name, c.supertype, cc.stage, cc.hp, cc.types, cc.weaknesses,
              cc.resistances, cc.retreat, cc.attacks, cc.effect
       FROM cards c
       JOIN card_combat cc ON cc.card_id = c.id
       WHERE c.id = ?`,
    )
    .get(cardId) as
    | {
        id: string
        name: string
        supertype: string | null
        stage: string | null
        hp: number | null
        types: string | null
        weaknesses: string | null
        resistances: string | null
        retreat: number | null
        attacks: string | null
        effect: string | null
      }
    | undefined
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    supertype: row.supertype,
    stage: row.stage,
    hp: row.hp,
    types: parseJsonArray<string>(row.types),
    weaknesses: parseJsonArray<BattleModifier>(row.weaknesses),
    resistances: parseJsonArray<BattleModifier>(row.resistances),
    retreat: row.retreat,
    attacks: parseAttacks(row.attacks),
    effect: row.effect,
  }
}

function isBasicPokemon(card: BattleCard): boolean {
  return card.supertype === 'Pokémon' && card.stage === 'Basic'
}

function isBasicEnergy(card: BattleCard): boolean {
  return card.supertype === 'Energy' && (!card.effect || !card.effect.trim()) && card.types.length === 1
}

/**
 * Slice 0 legality plus the battle-lite deck rules: only Basic Pokémon and
 * Basic Energy, and every card must be legal in the chosen format.
 */
export function validateBattleDeck(deck: string[], format: TcgFormat = DEFAULT_FORMAT): { ok: boolean; reasons: string[] } {
  const reasons = new Set<string>()
  if (!Array.isArray(deck) || deck.length === 0) return { ok: false, reasons: ['deck is empty'] }
  const cache = new Map<string, BattleCard | null>()
  let basics = 0
  let energies = 0
  for (const cardId of deck) {
    if (!cache.has(cardId)) cache.set(cardId, loadBattleCard(cardId))
    const card = cache.get(cardId) ?? null
    const legality = cardLegality(cardId, format)
    if (!legality.playable) {
      reasons.add(`${cardId}: ${legality.reasons.join(', ')}`)
      continue
    }
    if (!card) {
      reasons.add(`${cardId}: missing combat data`)
      continue
    }
    if (card.supertype === 'Pokémon') {
      if (!isBasicPokemon(card)) reasons.add(`${cardId}: ${card.name} is not a Basic Pokémon`)
      else if (card.hp == null || card.hp <= 0) reasons.add(`${cardId}: ${card.name} has no HP`)
      else basics++
    } else if (card.supertype === 'Energy') {
      if (!isBasicEnergy(card)) reasons.add(`${cardId}: ${card.name} is not a Basic Energy`)
      else energies++
    } else {
      reasons.add(`${cardId}: ${card.name} is a ${card.supertype ?? 'card'}; battle-lite allows only Pokémon and Basic Energy`)
    }
  }
  if (basics === 0) reasons.add('deck has no Basic Pokémon')
  if (energies === 0) reasons.add('deck has no Basic Energy')
  return { ok: reasons.size === 0, reasons: [...reasons] }
}

/** Version of the combat rows used by a battle. Changes when any card data changes. */
export function combatDataVersion(cardIds: string[]): string {
  const ids = [...new Set(cardIds)].sort()
  const rows = ids.map((id) =>
    db
      .prepare(
        `SELECT card_id, source, source_id, source_url, fetched_at, stage, evolves_from,
                hp, types, weaknesses, resistances, retreat, attacks, effect,
                legal_standard, legal_expanded
         FROM card_combat WHERE card_id = ?`,
      )
      .get(id) ?? null,
  )
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16)
}

export function canPayCost(
  energyCardIds: string[],
  cost: string[],
  cards: Record<string, BattleCard>,
): boolean {
  const available = new Map<string, number>()
  for (const id of energyCardIds) {
    const type = cards[id]?.types[0]
    if (type) available.set(type, (available.get(type) ?? 0) + 1)
  }
  let colorless = 0
  for (const need of cost) {
    if (need === 'Colorless') {
      colorless++
      continue
    }
    const count = available.get(need) ?? 0
    if (count <= 0) return false
    available.set(need, count - 1)
  }
  let leftover = 0
  for (const count of available.values()) leftover += count
  return leftover >= colorless
}

function applyWeakness(damage: number, value: string): number {
  const text = value.trim()
  const multiply = /^[×x](\d+(?:\.\d+)?)$/.exec(text)
  if (multiply) return Math.floor(damage * Number(multiply[1]))
  const add = /^\+(\d+)$/.exec(text)
  if (add) return damage + Number(add[1])
  throw new Error(`Unsupported Weakness value: ${value}`)
}

function applyResistance(damage: number, value: string): number {
  const subtract = /^-(\d+)$/.exec(value.trim())
  if (subtract) return Math.max(0, damage - Number(subtract[1]))
  throw new Error(`Unsupported Resistance value: ${value}`)
}

/** Apply the defender's real Weakness, then Resistance, to printed damage. */
export function calculateDamage(
  baseDamage: number,
  attackerType: string | null,
  defender: BattleCard,
): { damage: number; weakness: BattleModifier | null; resistance: BattleModifier | null } {
  let damage = baseDamage
  let weakness: BattleModifier | null = null
  let resistance: BattleModifier | null = null
  if (attackerType) {
    const weak = defender.weaknesses.find((entry) => entry.type === attackerType)
    if (weak) {
      weakness = weak
      damage = applyWeakness(damage, weak.value)
    }
    const resist = defender.resistances.find((entry) => entry.type === attackerType)
    if (resist) {
      resistance = resist
      damage = applyResistance(damage, resist.value)
    }
  }
  return { damage: Math.max(0, damage), weakness, resistance }
}

function seedToUint32(seed: string): number {
  return createHash('sha256').update(seed).digest().readUInt32LE(0) || 1
}

function nextRandom(state: BattleState): number {
  let x = state.rngState >>> 0
  if (x === 0) x = 0x9e3779b9
  x ^= (x << 13) >>> 0
  x ^= x >>> 17
  x ^= (x << 5) >>> 0
  state.rngState = x >>> 0
  return state.rngState
}

function shuffle(state: BattleState, items: string[]): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = nextRandom(state) % (i + 1)
    ;[items[i], items[j]] = [items[j], items[i]]
  }
}

function newPlayer(side: BattleSide, deck: string[]): BattlePlayerState {
  return { side, deck: [...deck], hand: [], active: null, discard: [] }
}

function log(state: BattleState, side: BattleSide, type: string, details: Record<string, unknown> = {}): void {
  state.log.push({ turn: state.turn, side, type, ...details })
}

function setupSide(state: BattleState, side: BattleSide): void {
  const player = state.players[side]
  let mulligans = 0
  while (true) {
    const hand = player.deck.splice(0, 7)
    player.hand = hand
    const basicIndexes = hand
      .map((id, index) => ({ index, card: state.cards[id] }))
      .filter((entry): entry is { index: number; card: BattleCard } => Boolean(entry.card && isBasicPokemon(entry.card)))
    if (basicIndexes.length > 0) {
      let pick = basicIndexes[0]
      for (const candidate of basicIndexes) {
        if ((candidate.card.hp ?? 0) > (pick.card.hp ?? 0)) pick = candidate
      }
      const activeId = hand.splice(pick.index, 1)[0]
      const card = state.cards[activeId]
      const hp = card.hp ?? 0
      player.active = { cardId: activeId, hp, maxHp: hp, energy: [] }
      log(state, side, 'setup', { active: activeId, hand: player.hand.slice(), mulligans })
      return
    }
    player.deck.push(...hand)
    player.hand = []
    shuffle(state, player.deck)
    mulligans++
    log(state, side, 'mulligan', { mulligans })
    if (mulligans > 100) throw new Error(`${side} could not draw a Basic Pokémon after 100 mulligans`)
  }
}

function startTurn(state: BattleState): void {
  state.flags = { attached: false, retreated: false, attacked: false }
  const side = state.current
  const player = state.players[side]
  if (!player.active) {
    state.finished = true
    state.winner = otherSide(side)
    return
  }
  if (player.deck.length > 0) {
    const cardId = player.deck.shift() as string
    player.hand.push(cardId)
    log(state, side, 'draw', { cardId })
  } else {
    log(state, side, 'draw-skip')
  }
}

function endTurn(state: BattleState): void {
  if (state.finished) return
  state.current = otherSide(state.current)
  state.turn++
  startTurn(state)
}

export function createBattle(options: BattleOptions): BattleState {
  const format = options.format ?? DEFAULT_FORMAT
  const playerCheck = validateBattleDeck(options.playerDeck, format)
  if (!playerCheck.ok) throw new Error(`player deck is not legal for battle-lite: ${playerCheck.reasons.join('; ')}`)
  const opponentCheck = validateBattleDeck(options.opponentDeck, format)
  if (!opponentCheck.ok) throw new Error(`opponent deck is not legal for battle-lite: ${opponentCheck.reasons.join('; ')}`)

  const cards: Record<string, BattleCard> = {}
  for (const cardId of new Set([...options.playerDeck, ...options.opponentDeck])) {
    const card = loadBattleCard(cardId)
    if (!card) throw new Error(`missing combat data for ${cardId}`)
    cards[cardId] = card
  }

  const seed = String(options.seed)
  const state: BattleState = {
    rulesVersion: RULES_VERSION,
    cardDataVersion: combatDataVersion(Object.keys(cards)),
    seed,
    format,
    rngState: seedToUint32(seed),
    turn: 1,
    current: 'player',
    flags: { attached: false, retreated: false, attacked: false },
    players: {
      player: newPlayer('player', options.playerDeck),
      opponent: newPlayer('opponent', options.opponentDeck),
    },
    decks: {
      player: [...options.playerDeck],
      opponent: [...options.opponentDeck],
    },
    cards,
    log: [],
    winner: null,
    finished: false,
  }

  for (const side of SIDES) shuffle(state, state.players[side].deck)
  for (const side of SIDES) setupSide(state, side)
  startTurn(state)
  return state
}

function requireActive(state: BattleState, side: BattleSide): ActivePokemon {
  const active = state.players[side].active
  if (!active) throw new Error(`${side} has no Active Pokémon`)
  return active
}

function attachEnergy(state: BattleState, handIndex: number): void {
  if (state.flags.attached) throw new Error('one Energy may be attached per turn')
  const side = state.current
  const player = state.players[side]
  const active = requireActive(state, side)
  const cardId = player.hand[handIndex]
  if (!cardId) throw new Error('no card in hand at that index')
  const card = state.cards[cardId]
  if (!card || !isBasicEnergy(card)) throw new Error('that card is not a Basic Energy')
  player.hand.splice(handIndex, 1)
  active.energy.push(cardId)
  state.flags.attached = true
  log(state, side, 'attach', { cardId, energyType: card.types[0], target: active.cardId })
}

function attack(state: BattleState, attackIndex: number): void {
  if (state.flags.attacked) throw new Error('already attacked this turn')
  const side = state.current
  const foeSide = otherSide(side)
  const active = requireActive(state, side)
  const foeActive = requireActive(state, foeSide)
  const attacker = state.cards[active.cardId]
  const defender = state.cards[foeActive.cardId]
  if (!attacker || !defender) throw new Error('missing card data for Active Pokémon')
  const chosen = attacker.attacks[attackIndex]
  if (!chosen) throw new Error('no attack at that index')
  if (!chosen.supported || chosen.baseDamage == null) {
    if (chosen.baseDamage == null) {
      throw new Error(`${chosen.name} has variable or missing damage; battle-lite uses fixed printed damage only`)
    }
    throw new Error(`${chosen.name} has an attack effect; battle-lite does not apply attack effects`)
  }
  if (!canPayCost(active.energy, chosen.cost, state.cards)) throw new Error('not enough Energy for that attack')

  const result = calculateDamage(chosen.baseDamage, attacker.types[0] ?? null, defender)
  foeActive.hp = Math.max(0, foeActive.hp - result.damage)
  state.flags.attacked = true
  log(state, side, 'attack', {
    attackerId: attacker.id,
    attacker: attacker.name,
    attackIndex,
    attack: chosen.name,
    baseDamage: chosen.baseDamage,
    attackerType: attacker.types[0] ?? null,
    weakness: result.weakness,
    resistance: result.resistance,
    damage: result.damage,
    defenderId: defender.id,
    defender: defender.name,
    defenderHp: foeActive.hp,
  })

  if (foeActive.hp <= 0) {
    const foePlayer = state.players[foeSide]
    foePlayer.discard.push(foeActive.cardId, ...foeActive.energy)
    foePlayer.active = null
    state.winner = side
    state.finished = true
    log(state, side, 'knockout', { knockout: foeActive.cardId, winner: side })
    return
  }
  endTurn(state)
}

function retreat(state: BattleState, handIndex: number): void {
  if (state.flags.retreated) throw new Error('already retreated this turn')
  const side = state.current
  const player = state.players[side]
  const active = requireActive(state, side)
  const oldCard = state.cards[active.cardId]
  if (!oldCard) throw new Error('missing card data for Active Pokémon')
  if (oldCard.retreat == null) throw new Error(`${oldCard.name} has no Retreat Cost`)
  const retreatCost = oldCard.retreat
  if (active.energy.length < retreatCost) throw new Error('not enough attached Energy to retreat')
  const nextId = player.hand[handIndex]
  if (!nextId) throw new Error('no card in hand at that index')
  const nextCard = state.cards[nextId]
  if (!nextCard || !isBasicPokemon(nextCard)) throw new Error('retreat needs a Basic Pokémon from hand')

  const discardCount = Math.max(0, Math.min(retreatCost, active.energy.length))
  const energyDiscarded = active.energy.slice(active.energy.length - discardCount)
  const energyReturned = active.energy.slice(0, active.energy.length - discardCount)
  player.hand.splice(handIndex, 1)
  player.discard.push(...energyDiscarded)
  player.hand.push(active.cardId, ...energyReturned)
  const hp = nextCard.hp ?? 0
  player.active = { cardId: nextId, hp, maxHp: hp, energy: [] }
  state.flags.retreated = true
  log(state, side, 'retreat', {
    fromCardId: oldCard.id,
    toCardId: nextId,
    retreatCost,
    energyDiscarded: energyDiscarded.length,
    energyReturned: energyReturned.length,
    note: 'battle-lite has no Bench; the old Active and its remaining attached Energy return to hand',
  })
}

export function applyAction(state: BattleState, action: BattleAction): BattleState {
  if (state.finished) throw new Error('battle is finished')
  switch (action.type) {
    case 'attach':
      attachEnergy(state, action.handIndex)
      break
    case 'attack':
      attack(state, action.attackIndex)
      break
    case 'retreat':
      retreat(state, action.handIndex)
      break
    case 'pass':
      log(state, state.current, 'pass')
      endTurn(state)
      break
    default: {
      const exhaustive: never = action
      throw new Error(`unknown action: ${JSON.stringify(exhaustive)}`)
    }
  }
  return state
}

export function battleResult(state: BattleState): BattleResult {
  if (!state.finished || !state.winner) throw new Error('battle is not finished')
  return {
    seed: state.seed,
    rulesVersion: state.rulesVersion,
    cardDataVersion: state.cardDataVersion,
    format: state.format,
    winner: state.winner,
    turns: state.turn,
    playerDeck: [...state.decks.player],
    opponentDeck: [...state.decks.opponent],
    log: state.log,
  }
}

/** Save one finished battle result with its seed, rules version and card data version. */
export function saveBattleResult(result: BattleResult, meta: BattleSaveMeta = {}): number {
  const info = db
    .prepare(
      `INSERT INTO tcg_battles (
         seed, rules_version, card_data_version, format, player_deck, opponent_deck,
         winner, turns, log, mode, opponent_tier, opponent_name, season_key, rating_before, rating_after,
         rating_delta, tournament_id, tournament_round, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      result.seed,
      result.rulesVersion,
      result.cardDataVersion,
      result.format,
      JSON.stringify(result.playerDeck),
      JSON.stringify(result.opponentDeck),
      result.winner,
      result.turns,
      JSON.stringify(result.log),
      meta.mode ?? 'casual',
      meta.opponentTier ?? null,
      meta.opponentName ?? null,
      meta.seasonKey ?? null,
      meta.ratingBefore ?? null,
      meta.ratingAfter ?? null,
      meta.ratingDelta ?? null,
      meta.tournamentId ?? null,
      meta.tournamentRound ?? null,
      nowIso(),
    )
  return Number(info.lastInsertRowid)
}

/**
 * The AI's view of the battle. It holds its own hand, both Active Pokémon and
 * the card data for those visible cards. It never sees the opponent's hand, any
 * deck order or count, discard piles, RNG state or full log.
 */
function copyActive(active: ActivePokemon | null): ActivePokemon | null {
  return active ? { ...active, energy: [...active.energy] } : null
}

export function aiView(state: BattleState, side: BattleSide): AiView {
  const self = state.players[side]
  const opponent = state.players[otherSide(side)]
  const visible = new Set<string>()
  const addActive = (active: ActivePokemon | null) => {
    if (!active) return
    visible.add(active.cardId)
    for (const energy of active.energy) visible.add(energy)
  }
  addActive(self.active)
  addActive(opponent.active)
  for (const id of self.hand) visible.add(id)
  const cards: Record<string, BattleCard> = {}
  for (const id of visible) {
    const card = state.cards[id]
    if (card) cards[id] = card
  }
  return {
    flags: { ...state.flags },
    self: { active: copyActive(self.active), hand: [...self.hand] },
    opponent: { active: copyActive(opponent.active) },
    cards,
  }
}

/** Deterministic AI that uses only the filtered view, never hidden information. */
export function chooseAiAction(view: AiView): BattleAction {
  const active = view.self.active
  if (!active) return { type: 'pass' }
  const selfCard = view.cards[active.cardId]

  if (!view.flags.attached) {
    let bestIndex = -1
    let bestScore = -1
    for (let index = 0; index < view.self.hand.length; index++) {
      const card = view.cards[view.self.hand[index]]
      if (!card || !isBasicEnergy(card)) continue
      let score = 0
      for (const attack of selfCard?.attacks ?? []) {
        if (attack.cost.includes(card.types[0])) score++
      }
      if (score > bestScore) {
        bestScore = score
        bestIndex = index
      }
    }
    if (bestIndex >= 0) return { type: 'attach', handIndex: bestIndex }
  }

  if (!view.flags.attacked && selfCard && view.opponent.active) {
    const opponentCard = view.cards[view.opponent.active.cardId]
    if (opponentCard) {
      let best: { attackIndex: number; damage: number } | null = null
      for (const attack of selfCard.attacks) {
        if (!attack.supported || attack.baseDamage == null) continue
        if (!canPayCost(active.energy, attack.cost, view.cards)) continue
        const damage = calculateDamage(attack.baseDamage, selfCard.types[0] ?? null, opponentCard).damage
        if (damage > 0 && (!best || damage > best.damage)) {
          best = { attackIndex: attack.index, damage }
        }
      }
      if (best) return { type: 'attack', attackIndex: best.attackIndex }
    }
  }

  return { type: 'pass' }
}

/** Play both sides with the AI until one Active Pokémon is knocked out. */
export function autoBattle(options: BattleOptions & { maxTurns?: number }): { state: BattleState; result: BattleResult } {
  const state = createBattle(options)
  const maxTurns = options.maxTurns ?? 300
  let steps = 0
  while (!state.finished) {
    if (state.turn > maxTurns) throw new Error(`battle did not finish within ${maxTurns} turns`)
    if (++steps > maxTurns * 20) throw new Error('battle did not finish within the step limit')
    const action = chooseAiAction(aiView(state, state.current))
    applyAction(state, action)
  }
  return { state, result: battleResult(state) }
}
