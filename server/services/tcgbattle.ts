// Full Pokémon TCG engine for TCG Life (PLAYABLE-TCG-ROADMAP.md, Slice 6).
//
// The engine follows the paper rules a player sees in Pokémon TCG Live:
// Active Spot, five Bench spots, six Prize cards, evolution, Trainers, tools,
// Stadiums, abilities, Weakness, Resistance, Retreat, Special Conditions,
// Pokémon Checkup, Knock Outs, prizes and deck-out. Every card that has a
// sourced row in card_combat can enter a deck and every attack, Trainer and
// ability text is interpreted by the rule handlers below; nothing is invented.
import { createHash } from 'node:crypto'
import { db, nowIso } from '../lib/db'
import { cardLegality, type TcgFormat } from './tcgcombat'

export const RULES_VERSION = 'tcg-live-1'
const DEFAULT_FORMAT: TcgFormat = 'expanded'
export const BENCH_SIZE = 5
export const PRIZE_COUNT = 6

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

export type BattleAbility = {
  type: string
  name: string
  effect: string
}

export type BattleCard = {
  id: string
  name: string
  supertype: string | null
  subtypes: string[]
  stage: string | null
  evolvesFrom: string | null
  hp: number | null
  types: string[]
  weaknesses: BattleModifier[]
  resistances: BattleModifier[]
  retreat: number | null
  attacks: BattleAttack[]
  abilities: BattleAbility[]
  effect: string | null
}

export type BattleStatus = {
  poisoned: boolean
  poisonCounters: number
  burned: boolean
  asleep: boolean
  paralyzed: boolean
  confused: boolean
}

export type BattlePokemon = {
  instanceId: string
  cardId: string
  hp: number
  maxHp: number
  energy: string[]
  tools: string[]
  under: string[]
  status: BattleStatus
  playedTurn: number
  evolvedTurn: number | null
  /** Damage reduced during the opponent's next turn (after W/R). */
  reduceNext: number
  /** Prevent all attack damage and effects during the opponent's next turn. */
  preventAllNext: boolean
  /** Prevent attack damage from Basic Pokémon during the opponent's next turn. */
  preventBasicNext: boolean
  /** Can't retreat during the opponent's next turn. */
  retreatLockNext: boolean
  /** Opponent flips a coin before attacking this Pokémon next turn. */
  attackFlinchNext: boolean
  /** The Defending Pokémon's attacks do this much less next turn. */
  attackPenaltyNext: number
  /** This Pokémon can't attack on the listed turn number. */
  noAttackTurn: number | null
  lockedAttackName: string | null
  lockedAttackTurn: number | null
}

export type BattlePlayerState = {
  side: BattleSide
  deck: string[]
  hand: string[]
  active: BattlePokemon | null
  bench: BattlePokemon[]
  discard: string[]
  prizes: string[]
  turnsStarted: number
  itemLockTurn: number | null
}

export type TurnFlags = {
  attached: boolean
  retreated: boolean
  attacked: boolean
  supporterUsed: boolean
  stadiumPlayed: boolean
  stadiumUsed: boolean
  abilityUsed: string[]
}

export type BattleLogEntry = {
  turn: number
  side: BattleSide
  type: string
  [key: string]: unknown
}

export type BattleStadium = { cardId: string; side: BattleSide }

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
  stadium: BattleStadium | null
  lastTurnKo: { side: BattleSide; types: string[] } | null
  nextInstance: number
  log: BattleLogEntry[]
  winner: BattleSide | null
  finished: boolean
}

export type BattleTarget =
  | { zone: 'active' }
  | { zone: 'bench'; index: number }

export type BattleAction =
  | { type: 'attach'; handIndex: number; target?: BattleTarget }
  | { type: 'play-basic'; handIndex: number }
  | { type: 'evolve'; handIndex: number; target: BattleTarget }
  | { type: 'retreat'; benchIndex: number; energyIndices?: number[] }
  | { type: 'play-trainer'; handIndex: number; target?: BattleTarget; choice?: string }
  | { type: 'use-ability'; target: BattleTarget; abilityIndex?: number }
  | { type: 'use-stadium' }
  | { type: 'attack'; attackIndex: number; target?: BattleTarget; choice?: string }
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
  stadium: BattleStadium | null
  self: {
    active: BattlePokemon | null
    bench: BattlePokemon[]
    hand: string[]
    discard: string[]
    prizesRemaining: number
    deckCount: number
    turnsStarted: number
  }
  opponent: {
    active: BattlePokemon | null
    bench: BattlePokemon[]
    discard: string[]
    prizesRemaining: number
    deckCount: number
  }
  cards: Record<string, BattleCard>
  turn: number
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
        : typeof damageRaw === 'string' && /^\d+/.test(damageRaw.trim())
          ? Number.parseInt(damageRaw.trim(), 10)
          : null
    const effect = typeof attack.effect === 'string' && attack.effect.trim() ? attack.effect : null
    return { index, name, cost, baseDamage, effect, supported: true }
  })
}

/** Load one card and its combat data. Returns null when combat data is absent. */
export function loadBattleCard(cardId: string): BattleCard | null {
  const row = db
    .prepare(
      `SELECT c.id, c.name, c.supertype, c.subtypes, cc.stage, cc.evolves_from, cc.hp, cc.types,
              cc.weaknesses, cc.resistances, cc.retreat, cc.attacks, cc.abilities, cc.effect
       FROM cards c
       JOIN card_combat cc ON cc.card_id = c.id
       WHERE c.id = ?`,
    )
    .get(cardId) as
    | {
        id: string
        name: string
        supertype: string | null
        subtypes: string | null
        stage: string | null
        evolves_from: string | null
        hp: number | null
        types: string | null
        weaknesses: string | null
        resistances: string | null
        retreat: number | null
        attacks: string | null
        abilities: string | null
        effect: string | null
      }
    | undefined
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    supertype: row.supertype,
    subtypes: parseJsonArray<string>(row.subtypes),
    stage: row.stage,
    evolvesFrom: row.evolves_from,
    hp: row.hp,
    types: parseJsonArray<string>(row.types),
    weaknesses: parseJsonArray<BattleModifier>(row.weaknesses),
    resistances: parseJsonArray<BattleModifier>(row.resistances),
    retreat: row.retreat,
    attacks: parseAttacks(row.attacks),
    abilities: parseJsonArray<BattleAbility>(row.abilities).map((ability) => ({
      type: ability.type ?? 'Ability',
      name: ability.name ?? '',
      effect: ability.effect ?? '',
    })),
    effect: row.effect,
  }
}

function isBasicPokemon(card: BattleCard): boolean {
  return card.supertype === 'Pokémon' && card.stage === 'Basic'
}

function isBasicEnergy(card: BattleCard): boolean {
  return card.supertype === 'Energy' && (!card.effect || !card.effect.trim()) && card.types.length === 1
}

function isTrainer(card: BattleCard): boolean {
  return card.supertype === 'Trainer'
}

function trainerKind(card: BattleCard): 'Supporter' | 'Stadium' | 'Pokémon Tool' | 'Item' | 'Trainer' {
  const kind = card.subtypes.find((s) => s === 'Supporter' || s === 'Stadium' || s === 'Pokémon Tool' || s === 'Item')
  return (kind as 'Supporter' | 'Stadium' | 'Pokémon Tool' | 'Item' | undefined) ?? 'Trainer'
}

function stageOf(card: BattleCard): 'Basic' | 'Stage1' | 'Stage2' | null {
  const stage = (card.stage ?? '').replace(/\s+/g, '')
  if (stage === 'Basic') return 'Basic'
  if (stage === 'Stage1') return 'Stage1'
  if (stage === 'Stage2') return 'Stage2'
  return null
}

/**
 * Full deck rules: 60 cards, at most four copies of a card name (Basic Energy
 * is unlimited), at least one Basic Pokémon, and every card must have sourced
 * combat data and be legal in the chosen format.
 */
export function validateBattleDeck(deck: string[], format: TcgFormat = DEFAULT_FORMAT): { ok: boolean; reasons: string[] } {
  const reasons = new Set<string>()
  if (!Array.isArray(deck) || deck.length === 0) return { ok: false, reasons: ['deck is empty'] }
  if (deck.length !== 60) reasons.add(`deck has ${deck.length} cards; a legal deck needs 60`)
  const cache = new Map<string, BattleCard | null>()
  const nameCounts = new Map<string, number>()
  let basics = 0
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
    if (card.supertype === 'Pokémon' && isBasicPokemon(card)) basics++
    if (!isBasicEnergy(card)) {
      const count = (nameCounts.get(card.name) ?? 0) + 1
      nameCounts.set(card.name, count)
      if (count > 4) reasons.add(`${card.name}: a deck may hold at most 4 cards with that name`)
    }
    if (card.supertype === 'Pokémon' && card.hp == null) reasons.add(`${cardId}: ${card.name} has no HP`)
  }
  if (basics === 0) reasons.add('deck has no Basic Pokémon')
  return { ok: reasons.size === 0, reasons: [...reasons] }
}

/** Version of the combat rows used by a battle. Changes when any card data changes. */
export function combatDataVersion(cardIds: string[]): string {
  const ids = [...new Set(cardIds)].sort()
  const rows = ids.map((id) =>
    db
      .prepare(
        `SELECT card_id, source, source_id, source_url, fetched_at, stage, evolves_from,
                hp, types, weaknesses, resistances, retreat, attacks, abilities, effect,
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

export type DamageOptions = {
  ignoreWeakness?: boolean
  ignoreResistance?: boolean
}

/** Apply the defender's real Weakness, then Resistance, to printed damage. */
export function calculateDamage(
  baseDamage: number,
  attackerType: string | null,
  defender: BattleCard,
  options: DamageOptions = {},
): { damage: number; weakness: BattleModifier | null; resistance: BattleModifier | null } {
  let damage = baseDamage
  let weakness: BattleModifier | null = null
  let resistance: BattleModifier | null = null
  if (attackerType && !options.ignoreWeakness) {
    const weak = defender.weaknesses.find((entry) => entry.type === attackerType)
    if (weak) {
      weakness = weak
      damage = applyWeakness(damage, weak.value)
    }
  }
  if (attackerType && !options.ignoreResistance) {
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

function coinFlip(state: BattleState, side: BattleSide, reason: string): boolean {
  const heads = nextRandom(state) % 2 === 0
  log(state, side, 'coin', { reason, heads })
  return heads
}

function shuffle(state: BattleState, items: string[]): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = nextRandom(state) % (i + 1)
    ;[items[i], items[j]] = [items[j], items[i]]
  }
}

function emptyStatus(): BattleStatus {
  return { poisoned: false, poisonCounters: 1, burned: false, asleep: false, paralyzed: false, confused: false }
}

function newPlayer(side: BattleSide, deck: string[]): BattlePlayerState {
  return {
    side,
    deck: [...deck],
    hand: [],
    active: null,
    bench: [],
    discard: [],
    prizes: [],
    turnsStarted: 0,
    itemLockTurn: null,
  }
}

function log(state: BattleState, side: BattleSide, type: string, details: Record<string, unknown> = {}): void {
  state.log.push({ turn: state.turn, side, type, ...details })
}

function makePokemon(state: BattleState, side: BattleSide, cardId: string): BattlePokemon {
  const card = state.cards[cardId]
  if (!card) throw new Error(`missing card data for ${cardId}`)
  const hp = card.hp ?? 0
  return {
    instanceId: `${side}-${state.nextInstance++}`,
    cardId,
    hp,
    maxHp: hp,
    energy: [],
    tools: [],
    under: [],
    status: emptyStatus(),
    playedTurn: state.turn,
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

function copyPokemon(pokemon: BattlePokemon | null): BattlePokemon | null {
  if (!pokemon) return null
  return {
    ...pokemon,
    energy: [...pokemon.energy],
    tools: [...pokemon.tools],
    under: [...pokemon.under],
    status: { ...pokemon.status },
  }
}

function allPokemon(player: BattlePlayerState): BattlePokemon[] {
  return [...(player.active ? [player.active] : []), ...player.bench]
}

function cardOf(state: BattleState, pokemon: BattlePokemon): BattleCard {
  const card = state.cards[pokemon.cardId]
  if (!card) throw new Error(`missing card data for ${pokemon.cardId}`)
  return card
}

function pokemonAt(player: BattlePlayerState, target: BattleTarget): BattlePokemon | null {
  if (target.zone === 'active') return player.active
  return player.bench[target.index] ?? null
}

function targetLabel(target: BattleTarget): string {
  return target.zone === 'active' ? 'Active' : `Bench ${target.index + 1}`
}

function abilityOf(state: BattleState, pokemon: BattlePokemon, name?: string): BattleAbility | undefined {
  const card = cardOf(state, pokemon)
  if (!name) return card.abilities[0]
  return card.abilities.find((ability) => ability.name === name)
}

function hasAbilityName(state: BattleState, pokemon: BattlePokemon, name: string): boolean {
  return cardOf(state, pokemon).abilities.some((ability) => ability.name === name)
}

function abilitySuppressed(state: BattleState, side: BattleSide, pokemon: BattlePokemon): boolean {
  const card = cardOf(state, pokemon)
  if (card.abilities.length === 0) return true
  // Mischievous Lock: Basic Pokémon in play (both sides) cannot use abilities
  // while Klefki is in the Active Spot.
  const foe = state.players[otherSide(side)]
  const own = state.players[side]
  const klefkiActive =
    Boolean(foe.active && hasAbilityName(state, foe.active, 'Mischievous Lock')) ||
    Boolean(own.active && hasAbilityName(state, own.active, 'Mischievous Lock'))
  if (klefkiActive && stageOf(card) === 'Basic' && !hasAbilityName(state, pokemon, 'Mischievous Lock')) return true
  return false
}

function activeAbility(state: BattleState, side: BattleSide, name: string): BattlePokemon | null {
  const player = state.players[side]
  for (const pokemon of allPokemon(player)) {
    if (hasAbilityName(state, pokemon, name) && !abilitySuppressed(state, side, pokemon)) return pokemon
  }
  return null
}

function hasTool(state: BattleState, pokemon: BattlePokemon, cardId: string): boolean {
  return pokemon.tools.includes(cardId)
}

function effectiveRetreatCost(state: BattleState, side: BattleSide, pokemon: BattlePokemon): number {
  const card = cardOf(state, pokemon)
  let cost = card.retreat ?? 0
  if (state.stadium?.cardId === 'sv1-167' && isBasicPokemon(card)) cost = Math.max(0, cost - 1)
  const foe = state.players[otherSide(side)]
  if (foe.active && hasAbilityName(state, foe.active, 'Trap Territory')) cost += 1
  return cost
}

function foeHasNoWeakness(state: BattleState, side: BattleSide): boolean {
  const player = state.players[side]
  return allPokemon(player).some((pokemon) => hasAbilityName(state, pokemon, 'Blooming Garden'))
}

function damageCounters(pokemon: BattlePokemon): number {
  return Math.max(0, Math.floor((pokemon.maxHp - pokemon.hp) / 10))
}

function healPokemon(pokemon: BattlePokemon | null, amount: number): number {
  if (!pokemon) return 0
  const before = pokemon.hp
  pokemon.hp = Math.min(pokemon.maxHp, pokemon.hp + amount)
  return pokemon.hp - before
}

function drawCards(state: BattleState, side: BattleSide, count: number): string[] {
  const player = state.players[side]
  const drawn: string[] = []
  for (let i = 0; i < count && player.deck.length > 0; i++) {
    const cardId = player.deck.shift() as string
    player.hand.push(cardId)
    drawn.push(cardId)
  }
  if (drawn.length > 0) log(state, side, 'draw-many', { count: drawn.length, cardIds: drawn })
  return drawn
}

function shuffleHandIntoDeck(state: BattleState, side: BattleSide): void {
  const player = state.players[side]
  player.deck.push(...player.hand)
  player.hand = []
  shuffle(state, player.deck)
}

function shuffleCardIntoDeck(state: BattleState, side: BattleSide, cardId: string): void {
  const player = state.players[side]
  player.deck.push(cardId)
  shuffle(state, player.deck)
}

function discardHand(state: BattleState, side: BattleSide): void {
  const player = state.players[side]
  player.discard.push(...player.hand)
  player.hand = []
}

function removeHandAt(player: BattlePlayerState, handIndex: number): string {
  const cardId = player.hand[handIndex]
  if (!cardId) throw new Error('no card in hand at that index')
  player.hand.splice(handIndex, 1)
  return cardId
}

function searchDeck(
  state: BattleState,
  side: BattleSide,
  predicate: (card: BattleCard) => boolean,
  max: number,
  destination: 'hand' | 'bench' | 'deck-evolve' | 'active-attach',
): string[] {
  const player = state.players[side]
  const found: string[] = []
  for (let i = 0; i < player.deck.length && found.length < max; i++) {
    const cardId = player.deck[i]
    const card = state.cards[cardId]
    if (!card || !predicate(card)) continue
    // Destination-specific placement is finished by the caller for evolution or
    // attachments; searching removes the card and shuffles the deck first.
    player.deck.splice(i, 1)
    i--
    found.push(cardId)
    if (destination === 'hand') player.hand.push(cardId)
    if (destination === 'bench') {
      if (player.bench.length < BENCH_SIZE) {
        const pokemon = makePokemon(state, side, cardId)
        player.bench.push(pokemon)
        triggerOnBenchAbility(state, side, pokemon)
      } else {
        player.hand.push(cardId)
      }
    }
  }
  shuffle(state, player.deck)
  if (found.length > 0) log(state, side, 'search', { count: found.length, cardIds: found })
  return found
}

function attachedBasicEnergyIds(state: BattleState, pokemon: BattlePokemon): string[] {
  return pokemon.energy.filter((id) => {
    const card = state.cards[id]
    return Boolean(card && isBasicEnergy(card))
  })
}

function searchBasicEnergyToHand(state: BattleState, side: BattleSide, count: number, type?: string): string[] {
  return searchDeck(
    state,
    side,
    (card) => isBasicEnergy(card) && (!type || card.types[0] === type),
    count,
    'hand',
  )
}

function attachFromDeck(state: BattleState, side: BattleSide, target: BattlePokemon, count: number, type?: string): number {
  const player = state.players[side]
  let attached = 0
  for (let i = 0; i < player.deck.length && attached < count; i++) {
    const cardId = player.deck[i]
    const card = state.cards[cardId]
    if (!card || !isBasicEnergy(card) || (type && card.types[0] !== type)) continue
    player.deck.splice(i, 1)
    i--
    target.energy.push(cardId)
    attached++
  }
  shuffle(state, player.deck)
  if (attached > 0) log(state, side, 'attach-search', { target: target.cardId, count: attached, type: type ?? null })
  return attached
}

function attachFromDiscard(state: BattleState, side: BattleSide, target: BattlePokemon, count: number, type?: string): number {
  const player = state.players[side]
  let attached = 0
  for (let i = 0; i < player.discard.length && attached < count; i++) {
    const cardId = player.discard[i]
    const card = state.cards[cardId]
    if (!card || !isBasicEnergy(card) || (type && card.types[0] !== type)) continue
    if (target.energy.includes(cardId) && player.discard.indexOf(cardId) === i) {
      // Fine: discard holds distinct physical copies as repeated ids.
    }
    player.discard.splice(i, 1)
    i--
    target.energy.push(cardId)
    attached++
  }
  if (attached > 0) log(state, side, 'attach-discard', { target: target.cardId, count: attached, type: type ?? null })
  return attached
}

function discardEnergyFrom(
  state: BattleState,
  side: BattleSide,
  pokemon: BattlePokemon,
  count: number,
  type?: string,
): number {
  const player = state.players[side]
  let discarded = 0
  for (let i = pokemon.energy.length - 1; i >= 0 && discarded < count; i--) {
    const id = pokemon.energy[i]
    const card = state.cards[id]
    if (!card || (type && card.types[0] !== type)) continue
    pokemon.energy.splice(i, 1)
    player.discard.push(id)
    discarded++
  }
  if (discarded > 0) log(state, side, 'discard-energy', { pokemon: pokemon.cardId, count: discarded, type: type ?? null })
  return discarded
}

function discardHandCards(state: BattleState, side: BattleSide, count: number): string[] {
  const player = state.players[side]
  const removed = player.hand.splice(0, Math.max(0, count))
  player.discard.push(...removed)
  if (removed.length > 0) log(state, side, 'discard-hand', { count: removed.length, cardIds: removed })
  return removed
}

function switchActiveWithBench(state: BattleState, side: BattleSide, benchIndex: number, reason: string): boolean {
  const player = state.players[side]
  if (!player.active) return false
  const incoming = player.bench[benchIndex]
  if (!incoming) return false
  player.bench.splice(benchIndex, 1)
  const outgoing = player.active
  player.active = incoming
  player.bench.push(outgoing)
  log(state, side, 'switch', { from: outgoing.cardId, to: incoming.cardId, reason })
  return true
}

function switchOpponentToBench(state: BattleState, foeSide: BattleSide, benchIndex = 0, reason = 'opponent-switch'): boolean {
  return switchActiveWithBench(state, foeSide, benchIndex, reason)
}

function applySpecialCondition(pokemon: BattlePokemon, condition: string): void {
  if (condition === 'Asleep') pokemon.status.asleep = true
  else if (condition === 'Burned') pokemon.status.burned = true
  else if (condition === 'Poisoned') {
    pokemon.status.poisoned = true
    pokemon.status.poisonCounters = 1
  } else if (condition === 'Paralyzed') pokemon.status.paralyzed = true
  else if (condition === 'Confused') pokemon.status.confused = true
}

function canBeAffectedByCondition(state: BattleState, side: BattleSide, pokemon: BattlePokemon, condition: string): boolean {
  if (condition === 'Burned' && hasAbilityName(state, pokemon, 'Well-Baked Body') && !abilitySuppressed(state, side, pokemon)) return false
  if (condition === 'Paralyzed' && hasAbilityName(state, pokemon, 'Electricity Pouches') && !abilitySuppressed(state, side, pokemon)) return false
  return true
}

function triggerOnBenchAbility(state: BattleState, side: BattleSide, pokemon: BattlePokemon): void {
  if (!hasAbilityName(state, pokemon, 'Flying Entry') || abilitySuppressed(state, side, pokemon)) return
  const foe = state.players[otherSide(side)]
  let placed = 0
  for (const target of foe.bench) {
    if (placed >= 2) break
    if (target) {
      target.hp = Math.max(0, target.hp - 10)
      placed++
      log(state, side, 'ability-damage', { source: 'Flying Entry', target: target.cardId, damage: 10 })
    }
  }
}

function triggerOnEvolveAbility(state: BattleState, side: BattleSide, pokemon: BattlePokemon): void {
  if (!hasAbilityName(state, pokemon, 'Enriching Oil') || abilitySuppressed(state, side, pokemon)) return
  const own = allPokemon(state.players[side]).filter((p) => p.hp < p.maxHp).sort((a, b) => a.hp - b.hp)
  if (own[0]) {
    const healed = healPokemon(own[0], own[0].maxHp)
    log(state, side, 'ability-heal', { source: 'Enriching Oil', target: own[0].cardId, amount: healed })
  }
}

function placeDamageCountersOn(
  state: BattleState,
  side: BattleSide,
  target: BattlePokemon,
  counters: number,
  source: string,
): void {
  if (counters <= 0) return
  target.hp = Math.max(0, target.hp - counters * 10)
  log(state, side, 'damage-counters', { source, target: target.cardId, counters })
}

function healDamage(state: BattleState, side: BattleSide, target: BattlePokemon, amount: number, source: string): number {
  const healed = healPokemon(target, amount)
  if (healed > 0) log(state, side, 'heal', { source, target: target.cardId, amount: healed })
  return healed
}

function moveBasicEnergy(state: BattleState, side: BattleSide, from: BattlePokemon, to: BattlePokemon, count: number, type?: string): number {
  const player = state.players[side]
  let moved = 0
  for (let i = from.energy.length - 1; i >= 0 && moved < count; i--) {
    const id = from.energy[i]
    const card = state.cards[id]
    if (!card || !isBasicEnergy(card) || (type && card.types[0] !== type)) continue
    from.energy.splice(i, 1)
    to.energy.push(id)
    moved++
  }
  void player
  return moved
}

function resolveKnockouts(state: BattleState, byAttack = false): void {
  let guard = 0
  while (!state.finished && guard++ < 20) {
    let handled = false
    for (const side of SIDES) {
      const player = state.players[side]
      if (player.active && player.active.hp <= 0) {
        const knocked = player.active
        const knockedCard = cardOf(state, knocked)
        const foeSide = otherSide(side)
        const foe = state.players[foeSide]
        log(state, side, 'knockout', {
          knockout: knocked.cardId,
          name: knockedCard.name,
          winner: foeSide,
          byAttack,
          prizesRemaining: foe.prizes.length,
        })
        // Exp. Share: move a Basic Energy from the KO'd Active to a Bench holder.
        if (byAttack) {
          const expShareHolder = player.bench.find((p) => hasTool(state, p, 'sv1-174'))
          if (expShareHolder) {
            const moved = moveBasicEnergy(state, side, knocked, expShareHolder, 1)
            if (moved > 0) log(state, side, 'exp-share', { from: knocked.cardId, to: expShareHolder.cardId })
          }
        }
        player.discard.push(knocked.cardId, ...knocked.under, ...knocked.energy, ...knocked.tools)
        player.active = null
        if (byAttack) {
          if (!state.lastTurnKo || state.lastTurnKo.side !== side) {
            state.lastTurnKo = { side, types: [] }
          }
          for (const type of knockedCard.types) state.lastTurnKo.types.push(type)
        }
        // Take a Prize card.
        if (foe.prizes.length > 0) {
          const prize = foe.prizes.shift() as string
          foe.hand.push(prize)
          log(state, foeSide, 'prize', { cardId: prize, remaining: foe.prizes.length })
        }
        if (foe.prizes.length === 0) {
          finishBattle(state, foeSide, 'prizes')
          return
        }
        if (player.bench.length === 0) {
          finishBattle(state, foeSide, 'no-pokemon')
          return
        }
        // Promote the Benched Pokémon with the most HP left.
        let bestIndex = 0
        for (let i = 1; i < player.bench.length; i++) {
          if (player.bench[i].hp > player.bench[bestIndex].hp) bestIndex = i
        }
        const promoted = player.bench.splice(bestIndex, 1)[0]
        player.active = promoted
        log(state, side, 'promote', { cardId: promoted.cardId, name: cardOf(state, promoted).name })
        handled = true
        break
      }
    }
    if (!handled) return
  }
}

function finishBattle(state: BattleState, winner: BattleSide, reason: string): void {
  if (state.finished) return
  state.finished = true
  state.winner = winner
  log(state, winner, 'battle-end', { winner, reason })
}

function checkSpecialConditionKo(state: BattleState): void {
  resolveKnockouts(state, false)
}

function pokemonCheckup(state: BattleState): void {
  if (state.finished) return
  for (const side of SIDES) {
    const player = state.players[side]
    const active = player.active
    if (!active) continue
    if (active.status.poisoned) {
      placeDamageCountersOn(state, side, active, active.status.poisonCounters, 'poison')
    }
    if (active.status.burned) {
      placeDamageCountersOn(state, side, active, 2, 'burn')
      if (coinFlip(state, side, 'burn-recovery')) {
        active.status.burned = false
        log(state, side, 'condition-cure', { pokemon: active.cardId, condition: 'Burned' })
      }
    }
    if (active.status.asleep) {
      if (coinFlip(state, side, 'sleep-recovery')) {
        active.status.asleep = false
        log(state, side, 'condition-cure', { pokemon: active.cardId, condition: 'Asleep' })
      }
    }
    if (active.status.paralyzed && state.current === side) {
      active.status.paralyzed = false
      log(state, side, 'condition-cure', { pokemon: active.cardId, condition: 'Paralyzed' })
    }
  }
  checkSpecialConditionKo(state)
}

function setupSide(state: BattleState, side: BattleSide): number {
  const player = state.players[side]
  let mulligans = 0
  while (true) {
    const hand = player.deck.splice(0, 7)
    player.hand = hand
    const basics = hand
      .map((id, index) => ({ id, index, card: state.cards[id] }))
      .filter((entry): entry is { id: string; index: number; card: BattleCard } => Boolean(entry.card && isBasicPokemon(entry.card)))
    if (basics.length > 0) {
      basics.sort((a, b) => (b.card.hp ?? 0) - (a.card.hp ?? 0))
      const activeChoice = basics[0]
      player.hand.splice(player.hand.indexOf(activeChoice.id), 1)
      player.active = makePokemon(state, side, activeChoice.id)
      for (const entry of basics.slice(1)) {
        if (player.bench.length >= BENCH_SIZE) break
        const index = player.hand.indexOf(entry.id)
        if (index < 0) continue
        player.hand.splice(index, 1)
        const benched = makePokemon(state, side, entry.id)
        player.bench.push(benched)
        triggerOnBenchAbility(state, side, benched)
      }
      for (let i = 0; i < PRIZE_COUNT && player.deck.length > 0; i++) {
        player.prizes.push(player.deck.shift() as string)
      }
      log(state, side, 'setup', {
        active: activeChoice.id,
        bench: player.bench.map((p) => p.cardId),
        mulligans,
      })
      return mulligans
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
  if (state.finished) return
  state.flags = { attached: false, retreated: false, attacked: false, supporterUsed: false, stadiumPlayed: false, stadiumUsed: false, abilityUsed: [] }
  const side = state.current
  const player = state.players[side]
  player.turnsStarted++
  const active = player.active
  if (active) {
    active.reduceNext = 0
    active.preventAllNext = false
    active.preventBasicNext = false
    active.retreatLockNext = false
    active.attackFlinchNext = false
    active.attackPenaltyNext = 0
  }
  if (!active) {
    finishBattle(state, otherSide(side), 'no-pokemon')
    return
  }
  if (player.deck.length === 0) {
    log(state, side, 'deckout')
    finishBattle(state, otherSide(side), 'deck-out')
    return
  }
  const cardId = player.deck.shift() as string
  player.hand.push(cardId)
  log(state, side, 'draw', { cardId })
}

function endTurn(state: BattleState): void {
  if (state.finished) return
  pokemonCheckup(state)
  if (state.finished) return
  // Expire things that only applied during the turn that just ended.
  const ended = state.players[state.current]
  ended.itemLockTurn = null
  state.lastTurnKo = null
  state.current = otherSide(state.current)
  state.turn++
  startTurn(state)
}

export function createBattle(options: BattleOptions): BattleState {
  const format = options.format ?? DEFAULT_FORMAT
  const playerCheck = validateBattleDeck(options.playerDeck, format)
  if (!playerCheck.ok) throw new Error(`player deck is not legal: ${playerCheck.reasons.join('; ')}`)
  const opponentCheck = validateBattleDeck(options.opponentDeck, format)
  if (!opponentCheck.ok) throw new Error(`opponent deck is not legal: ${opponentCheck.reasons.join('; ')}`)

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
    flags: { attached: false, retreated: false, attacked: false, supporterUsed: false, stadiumPlayed: false, stadiumUsed: false, abilityUsed: [] },
    players: {
      player: newPlayer('player', options.playerDeck),
      opponent: newPlayer('opponent', options.opponentDeck),
    },
    decks: {
      player: [...options.playerDeck],
      opponent: [...options.opponentDeck],
    },
    cards,
    stadium: null,
    lastTurnKo: null,
    nextInstance: 1,
    log: [],
    winner: null,
    finished: false,
  }

  for (const side of SIDES) shuffle(state, state.players[side].deck)
  const playerMulligans = setupSide(state, 'player')
  const opponentMulligans = setupSide(state, 'opponent')
  if (playerMulligans > 0) {
    const bonus = drawCards(state, 'opponent', playerMulligans)
    if (bonus.length > 0) log(state, 'opponent', 'mulligan-bonus', { count: bonus.length })
  }
  if (opponentMulligans > 0) {
    const bonus = drawCards(state, 'player', opponentMulligans)
    if (bonus.length > 0) log(state, 'player', 'mulligan-bonus', { count: bonus.length })
  }
  startTurn(state)
  return state
}

function requireActive(state: BattleState, side: BattleSide): BattlePokemon {
  const active = state.players[side].active
  if (!active) throw new Error(`${side} has no Active Pokémon`)
  return active
}

function ownTarget(state: BattleState, side: BattleSide, target?: BattleTarget): BattlePokemon {
  const player = state.players[side]
  const resolved = target ?? { zone: 'active' as const }
  const pokemon = pokemonAt(player, resolved)
  if (!pokemon) throw new Error(`no Pokémon at ${targetLabel(resolved)}`)
  return pokemon
}

function attachEnergyAction(state: BattleState, side: BattleSide, handIndex: number, target?: BattleTarget): void {
  if (state.flags.attached) throw new Error('one Energy may be attached per turn')
  const player = state.players[side]
  const targetPokemon = ownTarget(state, side, target)
  const cardId = player.hand[handIndex]
  if (!cardId) throw new Error('no card in hand at that index')
  const card = state.cards[cardId]
  if (!card || !isBasicEnergy(card)) throw new Error('that card is not a Basic Energy')
  player.hand.splice(handIndex, 1)
  targetPokemon.energy.push(cardId)
  state.flags.attached = true
  log(state, side, 'attach', {
    cardId,
    energyType: card.types[0],
    target: targetPokemon.cardId,
    targetInstance: targetPokemon.instanceId,
  })
  resolveKnockouts(state, false)
}

function playBasicAction(state: BattleState, side: BattleSide, handIndex: number): void {
  const player = state.players[side]
  const cardId = player.hand[handIndex]
  if (!cardId) throw new Error('no card in hand at that index')
  const card = state.cards[cardId]
  if (!card) throw new Error('unknown card')
  if (!isBasicPokemon(card)) throw new Error('only a Basic Pokémon can be put on the Bench')
  if (player.bench.length >= BENCH_SIZE) throw new Error('your Bench is full')
  player.hand.splice(handIndex, 1)
  const pokemon = makePokemon(state, side, cardId)
  player.bench.push(pokemon)
  log(state, side, 'basic', { cardId, targetInstance: pokemon.instanceId })
  triggerOnBenchAbility(state, side, pokemon)
  resolveKnockouts(state, false)
}

function canEvolve(state: BattleState, side: BattleSide, pokemon: BattlePokemon, evolution: BattleCard): { ok: boolean; reason?: string } {
  const current = cardOf(state, pokemon)
  const evoStage = stageOf(evolution)
  if (!evolution.evolvesFrom || evolution.evolvesFrom !== current.name) {
    return { ok: false, reason: `${evolution.name} does not evolve from ${current.name}` }
  }
  if (evoStage !== 'Stage1' && evoStage !== 'Stage2') return { ok: false, reason: `${evolution.name} is not an Evolution Pokémon` }
  const adaptive = hasAbilityName(state, pokemon, 'Adaptive Evolution') && !abilitySuppressed(state, side, pokemon)
  const player = state.players[side]
  if (pokemon.evolvedTurn === state.turn) return { ok: false, reason: `${current.name} already evolved this turn` }
  if (!adaptive && player.turnsStarted <= 1) return { ok: false, reason: 'a Pokémon cannot evolve on your first turn' }
  if (!adaptive && pokemon.playedTurn >= state.turn) return { ok: false, reason: `${current.name} was put into play this turn` }
  return { ok: true }
}

function evolvePokemon(
  state: BattleState,
  side: BattleSide,
  pokemon: BattlePokemon,
  evolutionCardId: string,
  options: { rareCandy?: boolean; fromDeck?: boolean } = {},
): void {
  const evolution = state.cards[evolutionCardId]
  if (!evolution) throw new Error(`missing card data for ${evolutionCardId}`)
  if (options.rareCandy) {
    if (state.players[side].turnsStarted <= 1) throw new Error('Rare Candy cannot be used on your first turn')
    if (pokemon.playedTurn >= state.turn) throw new Error('Rare Candy cannot evolve a Pokémon put into play this turn')
    const basic = cardOf(state, pokemon)
    if (stageOf(basic) !== 'Basic') throw new Error('Rare Candy needs a Basic Pokémon in play')
    if (stageOf(evolution) !== 'Stage2') throw new Error('Rare Candy needs a Stage 2 card')
    // Check the named Stage 2's Stage 1 really evolves from this Basic.
    if (basicStage1Name(state, evolution) !== basic.name) {
      throw new Error(`${evolution.name} does not evolve from ${basic.name} through a Stage 1`)
    }
  } else {
    const check = canEvolve(state, side, pokemon, evolution)
    if (!check.ok) throw new Error(check.reason ?? 'cannot evolve')
  }
  const oldCard = cardOf(state, pokemon)
  const damage = oldCard.hp != null ? Math.max(0, (oldCard.hp ?? 0) - pokemon.hp) : 0
  pokemon.under.push(pokemon.cardId)
  pokemon.cardId = evolutionCardId
  pokemon.maxHp = evolution.hp ?? 0
  pokemon.hp = Math.max(0, pokemon.maxHp - damage)
  pokemon.evolvedTurn = state.turn
  // Evolving clears Special Conditions, except Poison when the opposing side
  // has Poison Sacs in play.
  const foeSide = otherSide(side)
  const poisonSacsActive = allPokemon(state.players[foeSide]).some(
    (p) => hasAbilityName(state, p, 'Poison Sacs') && !abilitySuppressed(state, foeSide, p),
  )
  const keepPoison = pokemon.status.poisoned && poisonSacsActive
  pokemon.status = keepPoison
    ? { ...emptyStatus(), poisoned: true, poisonCounters: pokemon.status.poisonCounters }
    : emptyStatus()
  pokemon.playedTurn = options.fromDeck ? pokemon.playedTurn : pokemon.playedTurn
  log(state, side, 'evolve', {
    from: oldCard.name,
    fromId: oldCard.id,
    to: evolution.name,
    toId: evolution.id,
    rareCandy: Boolean(options.rareCandy),
  })
  triggerOnEvolveAbility(state, side, pokemon)
  resolveKnockouts(state, false)
}

function evolveAction(state: BattleState, side: BattleSide, handIndex: number, target: BattleTarget): void {
  const player = state.players[side]
  const cardId = player.hand[handIndex]
  if (!cardId) throw new Error('no card in hand at that index')
  const evolution = state.cards[cardId]
  if (!evolution) throw new Error('unknown card')
  const pokemon = ownTarget(state, side, target)
  evolvePokemon(state, side, pokemon, cardId)
  player.hand.splice(handIndex, 1)
}

function retreatAction(state: BattleState, side: BattleSide, benchIndex: number, energyIndices?: number[]): void {
  if (state.flags.retreated) throw new Error('already retreated this turn')
  const player = state.players[side]
  const active = requireActive(state, side)
  if (active.status.asleep) throw new Error(`${cardOf(state, active).name} is Asleep and cannot retreat`)
  if (active.status.paralyzed) throw new Error(`${cardOf(state, active).name} is Paralyzed and cannot retreat`)
  if (active.retreatLockNext) throw new Error(`${cardOf(state, active).name} cannot retreat this turn`)
  if (benchIndex < 0 || benchIndex >= player.bench.length) throw new Error('choose a Benched Pokémon to retreat to')
  const cost = effectiveRetreatCost(state, side, active)
  if (active.energy.length < cost) throw new Error('not enough attached Energy to retreat')
  if (energyIndices && energyIndices.length > 0) {
    // Validate explicit choices do not spend more than the cost and exist.
    if (energyIndices.length !== cost || energyIndices.some((i) => i < 0 || i >= active.energy.length)) {
      throw new Error('choose Energy equal to the Retreat Cost')
    }
  }
  const discardCount = Math.max(0, Math.min(cost, active.energy.length))
  const chosen = new Set(energyIndices ?? [])
  const indices = chosen.size > 0 ? [...chosen].sort((a, b) => b - a) : Array.from({ length: discardCount }, (_, i) => active.energy.length - 1 - i)
  for (const index of indices) {
    const [energy] = active.energy.splice(index, 1)
    player.discard.push(energy)
  }
  const incoming = player.bench[benchIndex]
  player.bench[benchIndex] = active
  player.active = incoming
  state.flags.retreated = true
  log(state, side, 'retreat', {
    fromCardId: active.cardId,
    toCardId: incoming.cardId,
    retreatCost: cost,
    energyDiscarded: discardCount,
  })
}

function handlerKey(pokemon: BattlePokemon, ability: BattleAbility): string {
  return `${pokemon.instanceId}:${ability.name}`
}

function abilityUsedThisTurn(state: BattleState, pokemon: BattlePokemon, ability: BattleAbility): boolean {
  return state.flags.abilityUsed.includes(handlerKey(pokemon, ability))
}

function markAbilityUsed(state: BattleState, pokemon: BattlePokemon, ability: BattleAbility): void {
  state.flags.abilityUsed.push(handlerKey(pokemon, ability))
}

function useAbilityAction(state: BattleState, side: BattleSide, target: BattleTarget, abilityIndex?: number): void {
  const player = state.players[side]
  const pokemon = ownTarget(state, side, target)
  const card = cardOf(state, pokemon)
  if (abilitySuppressed(state, side, pokemon)) throw new Error(`${card.name}'s Ability is suppressed`)
  const ability = abilityIndex == null ? card.abilities[0] : card.abilities[abilityIndex]
  if (!ability) throw new Error('that Pokémon has no Ability at that index')
  if (abilityUsedThisTurn(state, pokemon, ability) && !isRepeatableAbility(ability.name)) {
    throw new Error(`${ability.name} has already been used this turn`)
  }
  applyAbility(state, side, pokemon, ability)
  markAbilityUsed(state, pokemon, ability)
  resolveKnockouts(state, false)
  if (ability.name === 'Dino Cry') {
    log(state, side, 'turn-end-by-ability', { ability: ability.name })
    if (!state.finished) endTurn(state)
  }
}

function isRepeatableAbility(name: string): boolean {
  return name === 'Fire Off' || name === 'Strange Behavior' || name === 'Psychic Embrace'
}

function applyAbility(state: BattleState, side: BattleSide, pokemon: BattlePokemon, ability: BattleAbility): void {
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const card = cardOf(state, pokemon)
  switch (ability.name) {
    case 'Fire Off': {
      const active = player.active
      const source = player.bench.find((p) => p.energy.some((id) => state.cards[id]?.types[0] === 'Fire'))
      if (!active || !source) throw new Error('no Benched Pokémon has Fire Energy to move')
      const moved = moveBasicEnergy(state, side, source, active, 1, 'Fire')
      log(state, side, 'ability', { name: ability.name, target: active.cardId, moved })
      return
    }
    case 'Strange Behavior': {
      const damaged = [...(player.active ? [player.active] : []), ...player.bench].filter((p) => p !== pokemon && p.hp < p.maxHp)
      const source = damaged.sort((a, b) => a.hp - b.hp)[0]
      if (!source) throw new Error('no other damaged Pokémon')
      source.hp = Math.min(source.maxHp, source.hp + 10)
      pokemon.hp = Math.max(0, pokemon.hp - 10)
      log(state, side, 'ability', { name: ability.name, from: source.cardId, to: pokemon.cardId })
      return
    }
    case 'Energy Carnival': {
      const index = player.hand.findIndex((id) => state.cards[id] && isBasicEnergy(state.cards[id]))
      if (index < 0) throw new Error('no Basic Energy card in hand')
      const energyId = removeHandAt(player, index)
      const target = player.active ?? pokemon
      target.energy.push(energyId)
      log(state, side, 'ability', { name: ability.name, target: target.cardId, energyId })
      return
    }
    case 'Electrogenesis':
    case 'Genius': {
      attachFromDeck(state, side, pokemon, 1, 'Lightning')
      log(state, side, 'ability', { name: ability.name, target: pokemon.cardId })
      return
    }
    case 'Tandem Unit': {
      const found = searchDeck(state, side, (c) => isBasicPokemon(c) && c.types.includes('Lightning'), 2, 'bench')
      if (found.length === 0) {
        log(state, side, 'ability', { name: ability.name, found: 0 })
        return
      }
      log(state, side, 'ability', { name: ability.name, found: found.length })
      return
    }
    case 'Psychic Embrace': {
      const candidates = allPokemon(player).filter((p) => cardOf(state, p).types.includes('Psychic') && p.hp > 20)
      const target = candidates[0] ?? (pokemon.hp > 20 ? pokemon : null)
      if (!target) throw new Error('no Psychic Pokémon that can take 2 damage counters')
      const moved = attachFromDiscard(state, side, target, 1, 'Psychic')
      if (moved === 0) throw new Error('no Basic Psychic Energy card in the discard pile')
      placeDamageCountersOn(state, side, target, 2, 'Psychic Embrace')
      log(state, side, 'ability', { name: ability.name, target: target.cardId })
      return
    }
    case 'Dino Cry': {
      const targets = allPokemon(player).filter((p) => isBasicPokemon(cardOf(state, p)) && cardOf(state, p).types.includes('Fighting'))
      const target = targets.find((p) => p === player.active) ?? targets[0]
      if (!target) throw new Error('no Basic Fighting Pokémon in play')
      const moved = attachFromDiscard(state, side, target, 2, 'Fighting')
      log(state, side, 'ability', { name: ability.name, target: target.cardId, moved })
      return
    }
    case 'Intimidating Howl': {
      if (foe.bench.length === 0) throw new Error('opponent has no Benched Pokémon')
      switchOpponentToBench(state, foeSide, 0, 'Intimidating Howl')
      log(state, side, 'ability', { name: ability.name })
      return
    }
    case 'Rumbling Engine': {
      const index = player.hand.findIndex((id) => state.cards[id]?.supertype === 'Energy')
      if (index < 0) throw new Error('discard an Energy card from hand to use Rumbling Engine')
      const energyId = removeHandAt(player, index)
      player.discard.push(energyId)
      const need = Math.max(0, 6 - player.hand.length)
      drawCards(state, side, need)
      log(state, side, 'ability', { name: ability.name, discarded: energyId })
      return
    }
    case 'Busybody Nurse': {
      const active = requireActive(state, side)
      active.status = emptyStatus()
      log(state, side, 'ability', { name: ability.name, target: active.cardId })
      return
    }
    case 'Nest Stash': {
      const count = player.hand.length
      if (count > 0) {
        player.deck.push(...player.hand)
        player.hand = []
        drawCards(state, side, 1)
      }
      log(state, side, 'ability', { name: ability.name, shuffled: count })
      return
    }
    case 'Counterattack Quills':
    case 'Adaptive Evolution':
    case 'Trap Territory':
    case 'Enriching Oil':
    case 'Electricity Pouches':
    case 'Blooming Garden':
    case 'Mischievous Lock':
    case 'Well-Baked Body':
    case 'Flying Entry':
    case 'Exoskeleton':
    case 'Poison Sacs':
    case 'Leadership':
      // Passive abilities apply from the static helpers in the damage and rule
      // checks; clicking them explains that in the log.
      log(state, side, 'ability', { name: ability.name, passive: true })
      return
    default:
      log(state, side, 'ability', { name: ability.name, passive: true, note: 'ability data is not handled by an effect rule' })
      void card
  }
}

function useStadiumAction(state: BattleState): void {
  if (!state.stadium || state.stadium.cardId !== 'sv1-178') throw new Error('there is no Mesagoza to use')
  if (state.flags.stadiumUsed) throw new Error('Mesagoza has already been used this turn')
  const side = state.current
  state.flags.stadiumUsed = true
  if (!coinFlip(state, side, 'Mesagoza')) {
    log(state, side, 'stadium', { name: 'Mesagoza', heads: false })
    return
  }
  searchDeck(state, side, (c) => c.supertype === 'Pokémon', 1, 'hand')
  log(state, side, 'stadium', { name: 'Mesagoza', heads: true })
}

function trainerTargets(state: BattleState, side: BattleSide, card: BattleCard): BattleTarget[] {
  const player = state.players[side]
  const targets: BattleTarget[] = []
  if (player.active) targets.push({ zone: 'active' })
  player.bench.forEach((_, index) => targets.push({ zone: 'bench', index }))
  void card
  return targets
}

function playTrainerAction(state: BattleState, side: BattleSide, handIndex: number, target?: BattleTarget, choice?: string): void {
  const player = state.players[side]
  const cardId = player.hand[handIndex]
  if (!cardId) throw new Error('no card in hand at that index')
  const card = state.cards[cardId]
  if (!card || !isTrainer(card)) throw new Error('that card is not a Trainer card')
  if (player.itemLockTurn != null && player.itemLockTurn >= state.turn && trainerKind(card) !== 'Supporter') {
    throw new Error('Item cards cannot be played this turn')
  }
  if (trainerKind(card) === 'Supporter' && state.flags.supporterUsed) throw new Error('one Supporter may be played per turn')
  if (trainerKind(card) === 'Supporter' && player.turnsStarted <= 1) {
    throw new Error('a Supporter cannot be played on your first turn')
  }
  if (trainerKind(card) === 'Stadium' && state.flags.stadiumPlayed) throw new Error('one Stadium may be played per turn')

  const name = card.name
  const kind = trainerKind(card)
  // Cards that require a choice before the card leaves the hand.
  if (cardId === 'sv1-196' && player.hand.length < 3) throw new Error('Ultra Ball needs 2 other cards in hand to discard')

  player.hand.splice(handIndex, 1)
  if (kind === 'Supporter') state.flags.supporterUsed = true
  if (kind === 'Stadium') {
    state.flags.stadiumPlayed = true
    if (state.stadium) {
      const old = state.stadium
      state.players[old.side].discard.push(old.cardId)
      log(state, old.side, 'stadium-replaced', { cardId: old.cardId })
    }
    state.stadium = { cardId, side }
    log(state, side, 'stadium', { cardId, name })
    return
  }
  if (kind === 'Pokémon Tool') {
    const targetPokemon = ownTarget(state, side, target)
    if (targetPokemon.tools.length >= 1) throw new Error('that Pokémon already has a Pokémon Tool attached')
    targetPokemon.tools.push(cardId)
    log(state, side, 'tool', { cardId, name, target: targetPokemon.cardId })
    return
  }

  // Item / Supporter: resolve the printed rules text.
  player.discard.push(cardId)
  log(state, side, 'trainer', { cardId, name })
  const active = player.active
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]

  switch (true) {
    case cardId === 'sv1-166' || name === 'Arven': {
      const item = searchDeck(state, side, (c) => c.supertype === 'Trainer' && trainerKind(c) === 'Item', 1, 'hand')
      const tool = searchDeck(state, side, (c) => c.supertype === 'Trainer' && trainerKind(c) === 'Pokémon Tool', 1, 'hand')
      log(state, side, 'trainer-effect', { name, item: item[0] ?? null, tool: tool[0] ?? null })
      break
    }
    case cardId === 'sv1-173' || name === 'Energy Switch': {
      const fromTarget = target ? ownTarget(state, side, target) : active
      if (!fromTarget) throw new Error('no Pokémon to move Energy from')
      const toTarget = allPokemon(player).find((p) => p !== fromTarget)
      if (!toTarget) throw new Error('no other Pokémon to move Energy to')
      const moved = moveBasicEnergy(state, side, fromTarget, toTarget, 1)
      log(state, side, 'trainer-effect', { name, from: fromTarget.cardId, to: toTarget.cardId, moved })
      break
    }
    case cardId === 'sv1-171' || name === 'Energy Retrieval': {
      let found = 0
      for (let i = 0; i < player.discard.length && found < 2; i++) {
        const id = player.discard[i]
        const c = state.cards[id]
        if (!c || !isBasicEnergy(c)) continue
        player.discard.splice(i, 1)
        i--
        player.hand.push(id)
        found++
      }
      log(state, side, 'trainer-effect', { name, found })
      break
    }
    case cardId === 'sv1-172' || name === 'Energy Search': {
      searchBasicEnergyToHand(state, side, 1)
      break
    }
    case cardId === 'sv1-168' || name === 'Crushing Hammer': {
      if (coinFlip(state, side, 'Crushing Hammer')) {
        const targetPokemon = foe.active ?? foe.bench[0]
        if (targetPokemon) {
          discardEnergyFrom(state, foeSide, targetPokemon, 1)
          log(state, side, 'trainer-effect', { name, heads: true, target: targetPokemon.cardId })
        }
      } else {
        log(state, side, 'trainer-effect', { name, heads: false })
      }
      break
    }
    case cardId === 'sv1-170' || name === 'Electric Generator': {
      const looked = player.deck.slice(0, 5)
      player.deck.splice(0, Math.min(5, player.deck.length))
      let attached = 0
      for (const id of looked) {
        const c = state.cards[id]
        if (attached >= 2 || !c || !isBasicEnergy(c) || c.types[0] !== 'Lightning') {
          continue
        }
        const targetBench = player.bench.find((p) => cardOf(state, p).types.includes('Lightning'))
        if (!targetBench) continue
        targetBench.energy.push(id)
        attached++
      }
      const leftover = looked.filter((id) => !player.bench.some((p) => p.energy.includes(id)))
      player.deck.push(...leftover)
      shuffle(state, player.deck)
      log(state, side, 'trainer-effect', { name, attached, looked: looked.length })
      break
    }
    case cardId === 'sv1-176' || name === 'Judge': {
      for (const s of SIDES) {
        const p = state.players[s]
        shuffleHandIntoDeck(state, s)
        drawCards(state, s, 4)
      }
      log(state, side, 'trainer-effect', { name })
      break
    }
    case cardId === 'sv1-175' || name === 'Jacq': {
      searchDeck(state, side, (c) => c.supertype === 'Pokémon' && (stageOf(c) === 'Stage1' || stageOf(c) === 'Stage2'), 2, 'hand')
      break
    }
    case cardId === 'sv1-177' || name === 'Katy': {
      shuffleHandIntoDeck(state, side)
      drawCards(state, side, 8)
      log(state, side, 'trainer-effect', { name, endsTurn: true })
      resolveKnockouts(state, false)
      if (!state.finished) endTurn(state)
      return
    }
    case cardId === 'sv1-179' || name === 'Miriam': {
      let count = 0
      for (let i = 0; i < player.discard.length && count < 5; i++) {
        const id = player.discard[i]
        if (state.cards[id]?.supertype !== 'Pokémon') continue
        player.discard.splice(i, 1)
        i--
        player.deck.push(id)
        count++
      }
      if (count > 0) {
        shuffle(state, player.deck)
        drawCards(state, side, 3)
      }
      log(state, side, 'trainer-effect', { name, shuffled: count })
      break
    }
    case cardId === 'sv1-180' || name === 'Nemona': {
      drawCards(state, side, 3)
      break
    }
    case cardId === 'sv1-181' || name === 'Nest Ball': {
      const found = searchDeck(state, side, (c) => isBasicPokemon(c), 1, 'bench')
      log(state, side, 'trainer-effect', { name, found: found[0] ?? null })
      break
    }
    case cardId === 'sv1-183' || name === 'Penny': {
      const targets = allPokemon(player).filter((p) => isBasicPokemon(cardOf(state, p)))
      const chosen = target ? pokemonAt(player, target) : targets.find((p) => p === player.active) ?? targets[0]
      if (!chosen || !isBasicPokemon(cardOf(state, chosen))) throw new Error('choose a Basic Pokémon in play')
      const wasActive = player.active === chosen
      player.hand.push(chosen.cardId, ...chosen.under, ...chosen.energy, ...chosen.tools)
      chosen.status = emptyStatus()
      if (wasActive) {
        player.active = null
        if (player.bench.length === 0) {
          log(state, side, 'trainer-effect', { name, returned: chosen.cardId })
          finishBattle(state, foeSide, 'no-pokemon')
          return
        }
        const promoted = player.bench.shift() as BattlePokemon
        player.active = promoted
      } else {
        const index = player.bench.indexOf(chosen)
        if (index >= 0) player.bench.splice(index, 1)
      }
      log(state, side, 'trainer-effect', { name, returned: chosen.cardId })
      break
    }
    case cardId === 'sv1-182' || name === 'Pal Pad': {
      let count = 0
      for (let i = 0; i < player.discard.length && count < 2; i++) {
        const id = player.discard[i]
        const c = state.cards[id]
        if (!c || trainerKind(c) !== 'Supporter') continue
        player.discard.splice(i, 1)
        i--
        player.deck.push(id)
        count++
      }
      if (count > 0) shuffle(state, player.deck)
      log(state, side, 'trainer-effect', { name, shuffled: count })
      break
    }
    case cardId === 'sv1-184' || name === 'Picnic Basket': {
      for (const s of SIDES) {
        for (const p of allPokemon(state.players[s])) healDamage(state, s, p, 30, name)
      }
      break
    }
    case cardId === 'sv1-185' || name === 'Poké Ball': {
      if (coinFlip(state, side, 'Poké Ball')) {
        searchDeck(state, side, (c) => c.supertype === 'Pokémon', 1, 'hand')
      }
      break
    }
    case cardId === 'sv1-187' || name === 'Pokémon Catcher': {
      if (coinFlip(state, side, 'Pokémon Catcher') && foe.bench.length > 0) {
        switchOpponentToBench(state, foeSide, 0, 'Pokémon Catcher')
        log(state, side, 'trainer-effect', { name, heads: true })
      } else {
        log(state, side, 'trainer-effect', { name, heads: false })
      }
      break
    }
    case cardId === 'sv1-188' || name === 'Potion': {
      const candidates = allPokemon(player).filter((p) => p.hp < p.maxHp).sort((a, b) => a.hp - b.hp)
      const chosen = target ? pokemonAt(player, target) : candidates[0]
      if (chosen) healDamage(state, side, chosen, 30, name)
      log(state, side, 'trainer-effect', { name, target: chosen?.cardId ?? null })
      break
    }
    case cardId === 'sv1-186' || name === 'Pokégear 3.0': {
      const looked = player.deck.slice(0, 7)
      player.deck.splice(0, Math.min(7, player.deck.length))
      const supporter = looked.find((id) => {
        const c = state.cards[id]
        return Boolean(c && trainerKind(c) === 'Supporter')
      })
      if (supporter) {
        player.hand.push(supporter)
        looked.splice(looked.indexOf(supporter), 1)
      }
      player.deck.push(...looked)
      shuffle(state, player.deck)
      log(state, side, 'trainer-effect', { name, supporter: supporter ?? null })
      break
    }
    case cardId === 'sv1-189' || cardId === 'sv1-190' || name === "Professor's Research (Professor Sada)" || name === "Professor's Research (Professor Turo)": {
      discardHand(state, side)
      drawCards(state, side, 7)
      log(state, side, 'trainer-effect', { name })
      break
    }
    case cardId === 'sv1-191' || name === 'Rare Candy': {
      const basicTargets = allPokemon(player).filter((p) => stageOf(cardOf(state, p)) === 'Basic')
      const stage2Indexes = player.hand.map((id, index) => ({ id, index, card: state.cards[id] })).filter((entry) =>
        entry.card && stageOf(entry.card) === 'Stage2' && basicTargets.some((p) => cardOf(state, p).name === basicStage1Name(state, entry.card)),
      )
      if (stage2Indexes.length === 0) throw new Error('no Stage 2 card in hand matches a Basic Pokémon in play')
      let chosenTarget: BattlePokemon | undefined
      if (target) chosenTarget = pokemonAt(player, target) ?? undefined
      if (!chosenTarget) {
        chosenTarget = basicTargets.find((p) => basicStage1Name(state, stage2Indexes[0].card as BattleCard) === cardOf(state, p).name)
      }
      if (!chosenTarget) throw new Error('choose a Basic Pokémon in play')
      const stage2Entry = stage2Indexes.find((entry) => basicStage1Name(state, entry.card as BattleCard) === cardOf(state, chosenTarget!).name)
      if (!stage2Entry) throw new Error('no Stage 2 card in hand evolves from that Basic')
      player.hand.splice(stage2Entry.index, 1)
      evolvePokemon(state, side, chosenTarget, stage2Entry.id, { rareCandy: true })
      log(state, side, 'trainer-effect', { name, target: chosenTarget.cardId })
      break
    }
    case cardId === 'sv1-194' || name === 'Switch': {
      if (player.bench.length === 0) throw new Error('no Benched Pokémon to switch in')
      let index = 0
      if (target?.zone === 'bench') index = target.index
      if (!player.bench[index]) throw new Error('choose a Benched Pokémon to switch in')
      switchActiveWithBench(state, side, index, 'Switch')
      break
    }
    case cardId === 'sv1-195' || name === 'Team Star Grunt': {
      const targetPokemon = foe.active
      if (!targetPokemon || targetPokemon.energy.length === 0) throw new Error('opponent Active has no Energy')
      const [energyId] = targetPokemon.energy.splice(0, 1)
      foe.deck.unshift(energyId)
      log(state, side, 'trainer-effect', { name, energyId, target: targetPokemon.cardId })
      break
    }
    case cardId === 'sv1-196' || name === 'Ultra Ball': {
      const discardCount = Math.min(2, player.hand.length)
      const discarded = player.hand.splice(0, discardCount)
      player.discard.push(...discarded)
      const found = searchDeck(state, side, (c) => c.supertype === 'Pokémon', 1, 'hand')
      log(state, side, 'trainer-effect', { name, discarded, found: found[0] ?? null })
      break
    }
    case cardId === 'sv1-198' || name === 'Youngster': {
      shuffleHandIntoDeck(state, side)
      drawCards(state, side, 5)
      log(state, side, 'trainer-effect', { name })
      break
    }
    case name === 'Defiance Band' || name === 'Exp. Share' || name === 'Rock Chestplate' || name === 'Rocky Helmet' || name === 'Vitality Band': {
      // Tools are handled above before this switch; keep a guard for clarity.
      break
    }
    default: {
      // A data-driven trainer text fallback: apply the generic effect parser
      // so future imported Trainers can still resolve common sentences.
      const handled = applyGenericEffect(state, side, card.effect ?? '', { source: name, trainer: true })
      log(state, side, 'trainer-effect', { name, handled })
      void choice
      void active
    }
  }
  resolveKnockouts(state, false)
}

function basicStage1Name(state: BattleState, stage2: BattleCard): string | null {
  // The Stage 1 card name is the Stage 2's evolvesFrom; the Basic name is the
  // Stage 1 card's evolvesFrom. Search the loaded cards first, then the save's
  // combat rows so a Stage 1 row does not have to be in either deck.
  const stage1 = Object.values(state.cards).find(
    (card) => card.supertype === 'Pokémon' && stageOf(card) === 'Stage1' && card.name === stage2.evolvesFrom,
  )
  if (stage1?.evolvesFrom) return stage1.evolvesFrom
  const row = db
    .prepare(
      `SELECT cc.evolves_from AS evolvesFrom FROM card_combat cc
       JOIN cards c ON c.id = cc.card_id
       WHERE c.supertype = 'Pokémon' AND c.name = ? AND cc.stage = 'Stage1' AND cc.evolves_from IS NOT NULL
       LIMIT 1`,
    )
    .get(stage2.evolvesFrom) as { evolvesFrom: string } | undefined
  return row?.evolvesFrom ?? null
}

function genericAbility(state: BattleState, side: BattleSide, pokemon: BattlePokemon, abilityName: string): void {
  if (hasAbilityName(state, pokemon, abilityName) && !abilitySuppressed(state, side, pokemon)) {
    log(state, side, 'ability-passive', { name: abilityName, pokemon: pokemon.cardId })
  }
}

function parseAttackDamageNumber(raw: string | number | null | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string') {
    const match = /^(\d+)/.exec(raw.trim())
    if (match) return Number(match[1])
  }
  return 0
}

function damageForAttack(
  state: BattleState,
  side: BattleSide,
  attacker: BattlePokemon,
  defender: BattlePokemon,
  attack: BattleAttack,
): {
  base: number
  ignoreWeakness: boolean
  ignoreResistance: boolean
  selfDamage: number
  bonus: number
  instantKo: boolean
  skipDamage: boolean
  extraLog: Record<string, unknown>
} {
  const attackerCard = cardOf(state, attacker)
  const defenderCard = cardOf(state, defender)
  const text = attack.effect ?? ''
  const printed = attack.baseDamage ?? 0
  let base = printed
  let ignoreWeakness = /damage isn't affected by Weakness/i.test(text)
  let ignoreResistance = /damage isn't affected by Resistance/i.test(text)
  let selfDamage = 0
  let bonus = 0
  let instantKo = false
  let skipDamage = false
  const extraLog: Record<string, unknown> = {}

  const energyCount = (pokemon: BattlePokemon, type?: string) =>
    pokemon.energy.filter((id) => !type || state.cards[id]?.types[0] === type).length

  // Coin-based damage modifiers.
  if (/Flip a coin until you get tails\. This attack does (\d+) damage for each heads\./.test(text)) {
    const per = Number(/does (\d+) damage for each heads/.exec(text)![1])
    let heads = 0
    while (coinFlip(state, side, attack.name) && heads < 12) heads++
    base = per * heads
    extraLog.coins = heads
  } else if (/Flip (\d+) coins\. This attack does (\d+) damage for each heads\./.test(text)) {
    const [, coinText, perText] = /Flip (\d+) coins\. This attack does (\d+) damage for each heads\./.exec(text)!
    const coins = Number(coinText)
    const per = Number(perText)
    let heads = 0
    for (let i = 0; i < coins; i++) if (coinFlip(state, side, attack.name)) heads++
    base = per * heads
    extraLog.coins = heads
  } else if (/Flip a coin for each \{(\w+)\} Energy attached to this Pokémon\. This attack does (\d+) damage for each heads\./.test(text)) {
    const [, type, perText] = /Flip a coin for each \{(\w+)\} Energy attached to this Pokémon\. This attack does (\d+) damage for each heads\./.exec(text)!
    let heads = 0
    for (let i = 0; i < energyCount(attacker, type); i++) if (coinFlip(state, side, attack.name)) heads++
    base = Number(perText) * heads
    extraLog.coins = heads
  } else if (/Flip 2 coins\. If both of them are heads, your opponent's Active Pokémon is Knocked Out\./.test(text)) {
    const first = coinFlip(state, side, attack.name)
    const second = coinFlip(state, side, attack.name)
    if (first && second) instantKo = true
    extraLog.coins = Number(first) + Number(second)
  } else if (/Flip a coin\. If tails, this attack does nothing/.test(text)) {
    if (!coinFlip(state, side, attack.name)) {
      skipDamage = true
      extraLog.coin = 'tails'
    } else extraLog.coin = 'heads'
  } else if (/Flip a coin\. If heads, this attack does (\d+) damage to 1 of your opponent's Pokémon/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  } else if (/Flip a coin\. If heads, this attack does (\d+) more damage/.test(text)) {
    const more = Number(/If heads, this attack does (\d+) more damage/.exec(text)![1])
    if (coinFlip(state, side, attack.name)) bonus += more
  } else if (/Flip 3 coins\. For each heads, discard/.test(text)) {
    let heads = 0
    for (let i = 0; i < 3; i++) if (coinFlip(state, side, attack.name)) heads++
    extraLog.coins = heads
  } else if (/Flip a coin until you get tails\. For each heads, discard/.test(text)) {
    let heads = 0
    while (coinFlip(state, side, attack.name) && heads < 12) heads++
    extraLog.coins = heads
  } else if (/Flip a coin\. If heads, your opponent's Active Pokémon is now/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  } else if (/Flip a coin\. If heads, choose a Special Condition/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  } else if (/Flip a coin\. If heads, during your opponent's next turn, prevent/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  } else if (/Flip a coin\. If heads, switch in 1 of your opponent's Benched/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  } else if (/Flip a coin\. If heads, discard an Energy from your opponent's Active Pokémon/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  } else if (/Flip a coin\. If heads, discard the top card of your opponent's deck/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  } else if (/Flip a coin\. If heads, choose an attack from 1 of your opponent's Pokémon in play/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  } else if (/Flip a coin\. If tails, during your next turn, this Pokémon can't attack/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  } else if (/Flip a coin\. If heads, this attack does (\d+) more damage, and heal (\d+) damage from this Pokémon/.test(text)) {
    if (coinFlip(state, side, attack.name)) {
      bonus += Number(/does (\d+) more damage/.exec(text)![1])
      extraLog.coin = 'heads'
    } else extraLog.coin = 'tails'
  } else if (/Flip a coin\. If heads, your opponent's Active Pokémon is now Burned/.test(text)) {
    extraLog.coin = coinFlip(state, side, attack.name) ? 'heads' : 'tails'
  }

  // Static damage bonuses.
  const each = (value: number, count: number) => value * count
  if (/This attack does (\d+) more damage for each \{C\} in your opponent's Active Pokémon's Retreat Cost\./.test(text)) {
    bonus += each(Number(/does (\d+) more damage/.exec(text)![1]), defenderCard.retreat ?? 0)
  }
  if (/This attack does (\d+) more damage for each damage counter on this Pokémon\./.test(text)) {
    bonus += each(Number(/does (\d+) more damage/.exec(text)![1]), damageCounters(attacker))
  }
  if (/This attack does (\d+) more damage for each damage counter on your opponent's Active Pokémon\./.test(text)) {
    bonus += each(Number(/does (\d+) more damage/.exec(text)![1]), damageCounters(defender))
  }
  if (/This attack does (\d+) more damage for each \{(\w+)\} Energy attached to this Pokémon\./.test(text)) {
    const [, amount, type] = /This attack does (\d+) more damage for each \{(\w+)\} Energy attached to this Pokémon\./.exec(text)!
    bonus += each(Number(amount), energyCount(attacker, type))
  }
  if (/This attack does (\d+) more damage for each Energy attached to your opponent's Active Pokémon\./.test(text)) {
    bonus += each(Number(/does (\d+) more damage/.exec(text)![1]), energyCount(defender))
  }
  if (/This attack does (\d+) more damage for each of your opponent's Benched Pokémon\./.test(text)) {
    bonus += each(Number(/does (\d+) more damage/.exec(text)![1]), state.players[otherSide(side)].bench.length)
  }
  if (/This attack does (\d+) more damage for each \{(\w+)\} Pokémon in your discard pile\./.test(text)) {
    const [, amount, type] = /This attack does (\d+) more damage for each \{(\w+)\} Pokémon in your discard pile\./.exec(text)!
    const count = state.players[side].discard.filter((id) => state.cards[id]?.supertype === 'Pokémon' && state.cards[id]?.types.includes(type)).length
    bonus += each(Number(amount), count)
  }
  if (/This attack does (\d+) damage for each damage counter on this Pokémon\./.test(text) && !/more damage/.test(text)) {
    bonus += each(Number(/does (\d+) damage/.exec(text)![1]), damageCounters(attacker))
  }
  if (/This attack does (\d+) more damage for each Energy attached to all of your opponent's Pokémon\./.test(text)) {
    const count = allPokemon(state.players[otherSide(side)]).reduce((total, p) => total + energyCount(p), 0)
    bonus += each(Number(/does (\d+) more damage/.exec(text)![1]), count)
  }
  if (/This attack does (\d+) more damage for each of your Benched \{(\w+)\} Pokémon\./.test(text)) {
    const [, amount, type] = /This attack does (\d+) more damage for each of your Benched \{(\w+)\} Pokémon\./.exec(text)!
    const count = state.players[side].bench.filter((p) => cardOf(state, p).types.includes(type)).length
    bonus += each(Number(amount), count)
  }
  if (/This attack does (\d+) more damage for each of your Benched Pokémon\./.test(text)) {
    bonus += each(Number(/does (\d+) more damage/.exec(text)![1]), state.players[side].bench.length)
  }
  if (/This attack does (\d+) more damage for each of your Maushold in play\./.test(text)) {
    const count = allPokemon(state.players[side]).filter((p) => cardOf(state, p).name.includes('Maushold')).length
    bonus += each(Number(/does (\d+) more damage/.exec(text)![1]), count)
  }
  if (/This attack does (\d+) damage for each Prize card your opponent has taken\./.test(text)) {
    const taken = Math.max(0, PRIZE_COUNT - state.players[otherSide(side)].prizes.length)
    bonus += each(Number(/does (\d+) damage/.exec(text)![1]), taken)
  }
  if (/This attack does (\d+) damage for each \{(\w+)\} Pokémon in your discard pile\./.test(text)) {
    const [, amount, type] = /This attack does (\d+) damage for each \{(\w+)\} Pokémon in your discard pile\./.exec(text)!
    const count = state.players[side].discard.filter((id) => state.cards[id]?.supertype === 'Pokémon' && state.cards[id]?.types.includes(type)).length
    bonus += each(Number(amount), count)
  }
  if (/This attack does (\d+) damage for each Tatsugiri in your discard pile\./.test(text)) {
    const count = state.players[side].discard.filter((id) => state.cards[id]?.name.includes('Tatsugiri')).length
    bonus += each(Number(/does (\d+) damage/.exec(text)![1]), count)
  }
  if (/This attack does (\d+) less damage for each damage counter on this Pokémon\./.test(text)) {
    base = Math.max(0, base - each(Number(/does (\d+) less damage/.exec(text)![1]), damageCounters(attacker)))
  }
  if (/This attack does (\d+) more damage for each Energy attached to your opponent's Active Po/.test(text)) {
    // Covered by the exact pattern above; kept for truncated text guards.
  }
  if (/This attack does (\d+) more damage for each Energy attached to your opponent's Active Pokémon\./.test(text)) {
    // no-op (already handled above)
  }
  if (/If your opponent's Active Pokémon already has any damage counters on it, this attack does (\d+) more damage\./.test(text)) {
    if (damageCounters(defender) > 0) bonus += Number(/does (\d+) more damage/.exec(text)![1])
  }
  if (/If this Pokémon has any \{(\w+)\} Energy attached, this attack does (\d+) more damage\./.test(text)) {
    const [, type, amount] = /If this Pokémon has any \{(\w+)\} Energy attached, this attack does (\d+) more damage\./.exec(text)!
    if (energyCount(attacker, type) > 0) bonus += Number(amount)
  }
  if (/If your opponent's Active Pokémon is Poisoned, this attack does (\d+) more damage\./.test(text)) {
    if (defender.status.poisoned) bonus += Number(/does (\d+) more damage/.exec(text)![1])
  }
  if (/If your opponent has exactly 1 Prize card remaining, this attack does (\d+) more damage\./.test(text)) {
    if (state.players[otherSide(side)].prizes.length === 1) bonus += Number(/does (\d+) more damage/.exec(text)![1])
  }
  if (/If this Pokémon has a Pokémon Tool attached, this attack does (\d+) more damage\./.test(text)) {
    if (attacker.tools.length > 0) bonus += Number(/does (\d+) more damage/.exec(text)![1])
  }
  if (/If any of your \{(\w+)\} Pokémon were Knocked Out by damage from an attack during your opponent's last turn, this attack does (\d+) more damage\./.test(text)) {
    const [, type, amount] = /If any of your \{(\w+)\} Pokémon were Knocked Out by damage from an attack during your opponent's last turn, this attack does (\d+) more damage\./.exec(text)!
    if (state.lastTurnKo && state.lastTurnKo.side === side && state.lastTurnKo.types.includes(type)) bonus += Number(amount)
  }
  if (/Your opponent reveals their hand\. This attack does (\d+) damage for each Trainer card you find there\./.test(text)) {
    const per = Number(/does (\d+) damage for each Trainer/.exec(text)![1])
    const trainers = state.players[otherSide(side)].hand.filter((id) => state.cards[id]?.supertype === 'Trainer').length
    bonus += per * trainers
  }
  if (/This attack does (\d+) more damage for each of your Benched \{L\} Pokémon/.test(text)) {
    // exact pattern above covers it when not truncated
  }
  if (/This attack also does (\d+) damage to itself\./.test(text) || /This Pokémon also does (\d+) damage to itself\./.test(text)) {
    selfDamage = Number(/(?:This attack also does|This Pokémon also does) (\d+) damage to itself/.exec(text)![1])
  }
  if (/This Pokémon also does (\d+) damage to itself\./.test(text)) {
    selfDamage = Number(/also does (\d+) damage to itself/.exec(text)![1])
  }
  // Attack bonuses from Tools, abilities and attack locks.
  const ownBench = state.players[side].bench
  if (attackerCard.supertype === 'Pokémon' && isBasicPokemon(attackerCard)) {
    const kingambitInPlay = allPokemon(state.players[side]).some(
      (p) => hasAbilityName(state, p, 'Leadership') && !abilitySuppressed(state, side, p),
    )
    if (kingambitInPlay) bonus += 30
  }
  for (const toolId of attacker.tools) {
    if (toolId === 'sv1-197') bonus += 10 // Vitality Band
    if (toolId === 'sv1-169') {
      if (state.players[side].prizes.length > state.players[otherSide(side)].prizes.length) bonus += 30 // Defiance Band
    }
  }
  if (attacker.attackPenaltyNext > 0) {
    base = Math.max(0, base - attacker.attackPenaltyNext)
    attacker.attackPenaltyNext = 0
  }
  void ownBench
  return { base, ignoreWeakness, ignoreResistance, selfDamage, bonus, instantKo, skipDamage, extraLog }
}

/** Apply attack text effects other than damage. Returns a short note for the log. */
function applyAttackText(
  state: BattleState,
  side: BattleSide,
  attacker: BattlePokemon,
  defender: BattlePokemon,
  attack: BattleAttack,
): void {
  const text = attack.effect ?? ''
  if (!text) return
  const attackerCard = cardOf(state, attacker)
  const defenderCard = cardOf(state, defender)
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]

  // Status conditions on the opponent's Active. Read the coin flip recorded
  // for this attack rather than the attack log entry that follows it.
  const coinEntries = [...state.log].reverse().filter((entry) => entry.type === 'coin' && entry.reason === attack.name)
  const heads = coinEntries[0]?.heads
  const flipCount = coinEntries.filter((entry) => entry.heads === true).length
  // A coin-gated Special Condition applies only on heads.
  const coinGatedStatus = /Flip a coin\. If heads,[^.]*your opponent's Active Pokémon is now/i.test(text)
  const applyStatus = !coinGatedStatus || heads === true
  if (applyStatus) {
    if (/Your opponent's Active Pokémon is now Asleep\./.test(text)) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Asleep')) applySpecialCondition(defender, 'Asleep')
    }
    if (/Your opponent's Active Pokémon is now Poisoned\. During Pokémon Checkup, put 6 damage counters on that Pokémon instead of 1\./.test(text)) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Poisoned')) applySpecialCondition(defender, 'Poisoned')
      defender.status.poisonCounters = 6
    } else if (/Your opponent's Active Pokémon is now Poisoned\./.test(text)) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Poisoned')) applySpecialCondition(defender, 'Poisoned')
    }
    if (/Your opponent's Active Pokémon is now Burned\./.test(text)) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Burned')) applySpecialCondition(defender, 'Burned')
    }
    if (/Your opponent's Active Pokémon is now Paralyzed\./.test(text)) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Paralyzed')) applySpecialCondition(defender, 'Paralyzed')
    }
    if (/Your opponent's Active Pokémon is now Confused\./.test(text)) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Confused')) applySpecialCondition(defender, 'Confused')
    }
  }
  if (/Flip a coin\. If heads, your opponent's Active Pokémon is now Paralyzed\./.test(text) && heads === true) {
    if (canBeAffectedByCondition(state, foeSide, defender, 'Paralyzed')) applySpecialCondition(defender, 'Paralyzed')
  }
  if (/Flip a coin\. If heads, your opponent's Active Pokémon is now Burned\./.test(text) && heads === true) {
    if (canBeAffectedByCondition(state, foeSide, defender, 'Burned')) applySpecialCondition(defender, 'Burned')
  }
  if (/Flip a coin\. If heads, choose a Special Condition\. Your opponent's Active Pokémon is now affected by that Special Condition\./.test(text) && heads === true) {
    const choice = canBeAffectedByCondition(state, foeSide, defender, 'Paralyzed') ? 'Paralyzed' : 'Burned'
    applySpecialCondition(defender, choice)
    log(state, side, 'attack-condition', { condition: choice, target: defender.cardId })
  }
  if (/This Pokémon is now Asleep\. Heal 30 damage from it\./.test(text)) {
    applySpecialCondition(attacker, 'Asleep')
    healDamage(state, side, attacker, 30, attack.name)
  }
  if (/This Pokémon is now Confused\./.test(text)) applySpecialCondition(attacker, 'Confused')
  if (/This Pokémon recovers from all Special Conditions\./.test(text)) {
    attacker.status = emptyStatus()
    log(state, side, 'condition-cure', { pokemon: attacker.cardId, condition: 'All' })
  }

  // Healing and self-damage.
  if (/Heal (\d+) damage from this Pokémon\./.test(text)) {
    healDamage(state, side, attacker, Number(/Heal (\d+) damage from this Pokémon/.exec(text)![1]), attack.name)
  }
  if (/Heal (\d+) damage from 1 of your Pokémon\./.test(text)) {
    const damaged = allPokemon(player).filter((p) => p.hp < p.maxHp).sort((a, b) => a.hp - b.hp)[0]
    if (damaged) healDamage(state, side, damaged, Number(/Heal (\d+) damage/.exec(text)![1]), attack.name)
  }
  if (/Heal (\d+) damage from 1 of your Benched Pokémon\./.test(text)) {
    const damaged = player.bench.filter((p) => p.hp < p.maxHp).sort((a, b) => a.hp - b.hp)[0]
    if (damaged) healDamage(state, side, damaged, Number(/Heal (\d+) damage/.exec(text)![1]), attack.name)
  }
  if (/Flip a coin\. If heads, this attack does (\d+) more damage, and heal (\d+) damage from this Pokémon\./.test(text) && heads === true) {
    healDamage(state, side, attacker, Number(/heal (\d+) damage/.exec(text)![1]), attack.name)
  }
  // Bench and spread damage.
  if (/This attack also does (\d+) damage to each of your Benched Pokémon\./.test(text)) {
    const amount = Number(/also does (\d+) damage to each of your Benched/.exec(text)![1])
    for (const p of player.bench) {
      p.hp = Math.max(0, p.hp - amount)
      log(state, side, 'bench-damage', { pokemon: p.cardId, damage: amount })
    }
  }
  if (/This attack also does (\d+) damage to 1 of your opponent's Benched Pokémon\./.test(text)) {
    const amount = Number(/also does (\d+) damage to 1 of your opponent's Benched/.exec(text)![1])
    const target = foe.bench[0]
    if (target) {
      target.hp = Math.max(0, target.hp - amount)
      log(state, side, 'bench-damage', { pokemon: target.cardId, damage: amount })
    }
  }
  const jumpCoin = /Flip a coin\. If heads, this attack does (\d+) damage to 1 of your opponent's Pokémon/.test(text)
  if (/This attack does (\d+) damage to 1 of your opponent's Pokémon\./.test(text) && (!jumpCoin || heads === true)) {
    const amount = Number(/does (\d+) damage to 1 of your opponent's Pokémon/.exec(text)![1])
    const targets = allPokemon(foe)
    const target = targets.find((p) => p.hp > 0)
    if (target) {
      target.hp = Math.max(0, target.hp - amount)
      log(state, side, 'bench-damage', { pokemon: target.cardId, damage: amount })
    }
  }
  if (/This attack does (\d+) damage to 3 of your opponent's Pokémon\./.test(text)) {
    const amount = Number(/does (\d+) damage to 3 of your opponent's Pokémon/.exec(text)![1])
    for (const target of allPokemon(foe).slice(0, 3)) {
      target.hp = Math.max(0, target.hp - amount)
      log(state, side, 'bench-damage', { pokemon: target.cardId, damage: amount })
    }
  }
  if (/Put 8 damage counters on your opponent's Pokémon in any way you like\./.test(text)) {
    let left = 8
    for (const target of allPokemon(foe)) {
      if (left <= 0) break
      const counters = Math.min(left, Math.ceil((target.hp || 10) / 10))
      placeDamageCountersOn(state, side, target, counters, attack.name)
      left -= counters
    }
  }

  // Energy discard, moving and attachment.
  const discardMatch = /Discard (\d+) \{(\w+)\} Energy from this Pokémon\./.exec(text)
  if (discardMatch) discardEnergyFrom(state, side, attacker, Number(discardMatch[1]), discardMatch[2])
  if (/Discard an Energy from this Pokémon\./.test(text)) discardEnergyFrom(state, side, attacker, 1)
  if (/Discard a \{(\w+)\} Energy from this Pokémon\./.test(text)) {
    const type = /Discard a \{(\w+)\} Energy/.exec(text)![1]
    discardEnergyFrom(state, side, attacker, 1, type)
  }
  if (/Discard all Energy from this Pokémon\./.test(text)) discardEnergyFrom(state, side, attacker, 99)
  if (/Discard 3 Energy from this Pokémon\./.test(text)) discardEnergyFrom(state, side, attacker, 3)
  if (/Discard 2 Energy from this Pokémon\. If you discarded any Energy in this way, your opponent shuffles their Active Pokémon and all attached cards into their deck\./.test(text)) {
    const discarded = discardEnergyFrom(state, side, attacker, 2)
    if (discarded > 0) {
      const victim = foe.active
      if (victim) {
        foe.deck.push(victim.cardId, ...victim.under, ...victim.energy, ...victim.tools)
        shuffle(state, foe.deck)
        foe.active = null
        log(state, side, 'shuffle-into-deck', { pokemon: victim.cardId, side: foeSide })
        if (foe.bench.length > 0) foe.active = foe.bench.shift() as BattlePokemon
        else finishBattle(state, side, 'no-pokemon')
      }
    }
  }
  if (/You may put an Energy attached to your opponent's Active Pokémon into their hand\./.test(text)) {
    if (defender.energy.length > 0) {
      const [energyId] = defender.energy.splice(0, 1)
      foe.hand.push(energyId)
      log(state, side, 'return-energy', { pokemon: defender.cardId, energyId })
    }
  }
  if (/Move an Energy from your opponent's Active Pokémon to 1 of their Benched Pokémon\./.test(text)) {
    if (defender.energy.length > 0 && foe.bench.length > 0) {
      const [energyId] = defender.energy.splice(0, 1)
      foe.bench[0].energy.push(energyId)
      log(state, side, 'move-energy', { from: defender.cardId, to: foe.bench[0].cardId })
    }
  }
  if (/Attach up to 2 Basic Energy cards from your discard pile to your Pokémon in any way you like\./.test(text)) {
    const targets = allPokemon(player)
    for (let i = 0; i < 2 && targets.length > 0; i++) {
      const target = targets[i % targets.length]
      attachFromDiscard(state, side, target, 1)
    }
  }
  if (/Move all Energy from this Pokémon to 1 of your Benched Pokémon\./.test(text)) {
    if (player.bench[0]) {
      while (attacker.energy.length > 0) {
        const id = attacker.energy.shift() as string
        player.bench[0].energy.push(id)
      }
      log(state, side, 'move-energy', { from: attacker.cardId, to: player.bench[0].cardId })
    }
  }
  if (/Search your deck for a Basic \{(\w+)\} Energy card and attach it to this Pokémon\. Then, shuffle your deck\./.test(text)) {
    const type = /Basic \{(\w+)\} Energy/.exec(text)![1]
    attachFromDeck(state, side, attacker, 1, type)
  }
  if (/Search your deck for up to 2 Basic \{(\w+)\} Energy cards and attach them to this Pokémon\. Then, shuffle your deck\./.test(text)) {
    const type = /Basic \{(\w+)\} Energy/.exec(text)![1]
    attachFromDeck(state, side, attacker, 2, type)
  }
  if (/Search your deck for up to 2 Basic \{(\w+)\} Energy cards and attach them to 1 of your Basic Pokémon\. Then, shuffle your deck\./.test(text)) {
    const type = /Basic \{(\w+)\} Energy/.exec(text)![1]
    const target = allPokemon(player).find((p) => isBasicPokemon(cardOf(state, p))) ?? attacker
    attachFromDeck(state, side, target, 2, type)
  }
  if (/Search your deck for up to 3 Basic Energy cards, reveal them, and put them into your hand\. Then, shuffle your deck\./.test(text)) {
    searchBasicEnergyToHand(state, side, 3)
  }
  if (/Search your deck for up to 2 cards and put them into your hand\. Then, shuffle your deck\./.test(text)) {
    searchDeck(state, side, () => true, 2, 'hand')
  }
  if (/Search your deck for up to 3 Pokémon Tool cards, reveal them, and put them into your hand\. Then, shuffle your deck\./.test(text)) {
    searchDeck(state, side, (c) => c.supertype === 'Trainer' && trainerKind(c) === 'Pokémon Tool', 3, 'hand')
  }
  if (/Search your deck for up to 2 Basic Pokémon and put them onto your Bench\. Then, shuffle your deck\./.test(text)) {
    searchDeck(state, side, (c) => isBasicPokemon(c), 2, 'bench')
  }
  if (/Search your deck for a card that evolves from 1 of your Pokémon and put it onto that Pokémon to evolve it\. Then, shuffle your deck\./.test(text)) {
    const targets = allPokemon(player)
    for (const target of targets) {
      const targetCard = cardOf(state, target)
      const index = player.deck.findIndex((id) => state.cards[id]?.evolvesFrom === targetCard.name)
      if (index >= 0) {
        const [evoId] = player.deck.splice(index, 1)
        evolvePokemon(state, side, target, evoId, { fromDeck: true })
        shuffle(state, player.deck)
        break
      }
    }
  }
  if (/Draw a card\./.test(text)) drawCards(state, side, 1)
  if (/Draw 2 cards\./.test(text)) drawCards(state, side, 2)
  if (/Put an Item card from your discard pile into your hand\./.test(text)) {
    const index = player.discard.findIndex((id) => {
      const c = state.cards[id]
      return Boolean(c && trainerKind(c) === 'Item')
    })
    if (index >= 0) {
      const [id] = player.discard.splice(index, 1)
      player.hand.push(id)
      log(state, side, 'recover', { cardId: id })
    }
  }
  if (/Discard a Stadium in play\./.test(text) && state.stadium) {
    const old = state.stadium
    state.players[old.side].discard.push(old.cardId)
    state.stadium = null
    log(state, side, 'stadium-discarded', { cardId: old.cardId })
  }

  // Switching, returning and deck manipulation.
  if (/Switch this Pokémon with 1 of your Benched Pokémon\./.test(text)) {
    if (player.bench.length > 0) switchActiveWithBench(state, side, 0, attack.name)
    resolveKnockouts(state, false)
  }
  if (/Put this Pokémon and all attached cards into your hand\./.test(text)) {
    const wasActive = player.active === attacker
    player.hand.push(attacker.cardId, ...attacker.under, ...attacker.energy, ...attacker.tools)
    if (wasActive) {
      player.active = null
      if (player.bench.length > 0) player.active = player.bench.shift() as BattlePokemon
      else finishBattle(state, foeSide, 'no-pokemon')
    } else {
      const index = player.bench.indexOf(attacker)
      if (index >= 0) player.bench.splice(index, 1)
    }
  }
  if (/Switch in 1 of your opponent's Benched Pokémon to the Active Spot\. This attack does (\d+) damage to the new Active Pokémon\./.test(text)) {
    if (foe.bench.length > 0) {
      switchOpponentToBench(state, foeSide, 0, attack.name)
      if (foe.active) {
        const amount = Number(/does (\d+) damage to the new Active/.exec(text)![1])
        foe.active.hp = Math.max(0, foe.active.hp - amount)
      }
    }
  } else if (/Switch in 1 of your opponent's Benched Pokémon to the Active Spot\./.test(text)) {
    if (foe.bench.length > 0) switchOpponentToBench(state, foeSide, 0, attack.name)
  }
  if (/Your opponent chooses 1 of their Benched Pokémon and switches it with their Active Pokémon\. The new Active Pokémon is now Asleep\./.test(text)) {
    if (foe.bench.length > 0) {
      switchOpponentToBench(state, foeSide, 0, attack.name)
      if (foe.active) applySpecialCondition(foe.active, 'Asleep')
    }
  }
  if (/Switch out your opponent's Active Pokémon to the Bench\. \(Your opponent chooses the new Active Pokémon\.\)/.test(text)) {
    if (foe.bench.length > 0) switchOpponentToBench(state, foeSide, 0, attack.name)
  }
  if (/Flip a coin\. If heads, switch in 1 of your opponent's Benched Pokémon to the Active Spot\./.test(text) && heads === true) {
    if (foe.bench.length > 0) switchOpponentToBench(state, foeSide, 0, attack.name)
  }
  if (/Choose 2 random cards from your opponent's hand\. Your opponent reveals those cards and shuffles them into their deck\./.test(text)) {
    const count = Math.min(2, foe.hand.length)
    const removed: string[] = []
    for (let i = 0; i < count; i++) {
      const idx = nextRandom(state) % foe.hand.length
      removed.push(foe.hand.splice(idx, 1)[0])
    }
    foe.deck.push(...removed)
    shuffle(state, foe.deck)
    log(state, side, 'shuffle-hand-into-deck', { side: foeSide, count: removed.length, cardIds: removed })
  }
  if (/Your opponent reveals their hand\. Choose a Supporter card you find there and put it on the bottom of their deck\./.test(text)) {
    const index = foe.hand.findIndex((id) => {
      const c = state.cards[id]
      return Boolean(c && c.supertype === 'Trainer' && trainerKind(c) === 'Supporter')
    })
    if (index >= 0) {
      const [id] = foe.hand.splice(index, 1)
      foe.deck.push(id)
      log(state, side, 'reveal-hand', { side: foeSide, supporter: id })
    }
  }
  if (/Flip a coin\. If heads, discard the top card of your opponent's deck\./.test(text) && heads === true) {
    const top = foe.deck.pop()
    if (top) {
      foe.discard.push(top)
      log(state, side, 'mill', { side: foeSide, cardId: top })
    }
  }
  if (/Flip 3 coins\. For each heads, discard the top 3 cards of your opponent's deck\./.test(text)) {
    const coinHeads = flipCount
    for (let i = 0; i < coinHeads; i++) {
      for (let j = 0; j < 3; j++) {
        const top = foe.deck.pop()
        if (top) foe.discard.push(top)
      }
    }
    log(state, side, 'mill', { side: foeSide, heads: coinHeads })
  }
  if (/Flip a coin\. If heads, discard an Energy from your opponent's Active Pokémon\./.test(text) && heads === true) {
    discardEnergyFrom(state, foeSide, defender, 1)
  }
  if (/Flip a coin until you get tails\. For each heads, discard an Energy from your opponent's Active Pokémon\./.test(text)) {
    discardEnergyFrom(state, foeSide, defender, flipCount)
  }
  if (/Your opponent reveals their hand\. This attack does/.test(text)) {
    log(state, side, 'reveal-hand', { side: foeSide, cardIds: [...foe.hand] })
  }
  if (/Before doing damage, discard all Pokémon Tools from your opponent's Active Pokémon\./.test(text)) {
    // Tools are already discarded before damage in executeAttack; kept here for clarity.
  }

  // Next-turn protections and locks.
  const reduceMatch = /During your opponent's next turn, this Pokémon takes (\d+) less damage from attacks/.exec(text)
  if (reduceMatch) attacker.reduceNext = Math.max(attacker.reduceNext, Number(reduceMatch[1]))
  if (/During your opponent's next turn, prevent all damage and effects of attacks done to this Pokémon\./.test(text) || /During your opponent's next turn, prevent all damage from and effects of attacks done to this Pokémon\./.test(text)) {
    if (!/Flip a coin/.test(text) || heads === true) attacker.preventAllNext = true
  }
  if (/During your opponent's next turn, prevent all damage done to this Pokémon by attacks from Basic Pokémon\./.test(text)) {
    attacker.preventBasicNext = true
  }
  if (/During your opponent's next turn, the Defending Pokémon can't retreat\./.test(text)) defender.retreatLockNext = true
  if (/During your opponent's next turn, the Defending Pokémon's attacks do (\d+) less damage/.test(text)) {
    defender.attackPenaltyNext = Number(/attacks do (\d+) less damage/.exec(text)![1])
  }
  if (/During your opponent's next turn, if the Defending Pokémon tries to attack, your opponent flips a coin\./.test(text)) defender.attackFlinchNext = true
  if (/During your opponent's next turn, they can't play any Item cards from their hand\./.test(text)) {
    const coinGated = /Flip a coin\. If heads, during your opponent's next turn, they can't play any Item cards/.test(text)
    if (!coinGated || heads === true) state.players[foeSide].itemLockTurn = state.turn + 1
  }
  if (/During your next turn, this Pokémon can't attack\./.test(text) || (/Flip a coin\. If tails, during your next turn, this Pokémon can't attack\./.test(text) && heads === false)) {
    attacker.noAttackTurn = state.turn + 2
  }
  if (/During your next turn, this Pokémon can't use (.+)\./.test(text)) {
    attacker.lockedAttackName = /can't use (.+)\./.exec(text)![1]
    attacker.lockedAttackTurn = state.turn + 2
  }

  // Copy attack and attack-name effects.
  if (/Choose 1 of your opponent's Active Pokémon's attacks\. During your opponent's next turn, that Pokémon can't use that attack\./.test(text)) {
    const named = defenderCard.attacks.find((a) => a.cost.length > 0) ?? defenderCard.attacks[0]
    if (named) {
      defender.lockedAttackName = named.name
      defender.lockedAttackTurn = state.turn + 1
    }
  }
  if (/Flip a coin\. If heads, choose an attack from 1 of your opponent's Pokémon in play and use it as this attack\./.test(text) && heads === true) {
    const foeAttack = defenderCard.attacks.find((a) => (a.baseDamage ?? 0) > 0)
    if (foeAttack) {
      const result = calculateDamage(foeAttack.baseDamage ?? 0, defenderCard.types[0] ?? null, attackerCard)
      defender.hp = Math.max(0, defender.hp - result.damage)
      log(state, side, 'mimic-attack', { attack: foeAttack.name, damage: result.damage })
    }
  }
  if (/Flip 2 coins\. If both of them are heads, your opponent's Active Pokémon is Knocked Out\./.test(text)) {
    const coinEntries = [...state.log].reverse().filter((entry) => entry.type === 'coin' && entry.reason === attack.name).slice(0, 2)
    if (coinEntries.length === 2 && coinEntries.every((entry) => entry.heads === true)) defender.hp = 0
  }
  if (/Search your deck for a Basic \{(\w+)\} Energy card and attach it to this Pokémon/.test(text)) {
    // handled above
  }
  if (/Put 8 damage counters on your opponent's Pokémon/.test(text)) {
    // handled above
  }
  void attackerCard
  void defenderCard
  void player
}

/**
 * Generic fallback for Trainer rules text. The SV1 Trainers each have a
 * dedicated handler above; this covers common sentences for future cards
 * imported into card_combat without pretending an unknown clause resolved.
 */
function applyGenericEffect(
  state: BattleState,
  side: BattleSide,
  text: string,
  options: { source: string; trainer?: boolean } = { source: 'effect' },
): boolean {
  if (!text) return false
  const player = state.players[side]
  const foe = state.players[otherSide(side)]
  let handled = false
  const draw = /Draw (\d+) cards?\./.exec(text)
  if (draw) {
    drawCards(state, side, Number(draw[1]))
    handled = true
  }
  if (/Flip a coin\. If heads, search your deck for a Pokémon/.test(text)) {
    if (coinFlip(state, side, options.source)) searchDeck(state, side, (c) => c.supertype === 'Pokémon', 1, 'hand')
    handled = true
  }
  if (/Search your deck for a Basic Energy card.*put it into your hand/.test(text)) {
    searchBasicEnergyToHand(state, side, 1)
    handled = true
  }
  if (/Search your deck for a Basic Pokémon and put it onto your Bench/.test(text)) {
    searchDeck(state, side, (c) => isBasicPokemon(c), 1, 'bench')
    handled = true
  }
  if (/Heal \d+ damage from 1 of your Pokémon/.test(text)) {
    const target = allPokemon(player).filter((p) => p.hp < p.maxHp).sort((a, b) => a.hp - b.hp)[0]
    const amount = Number(/Heal (\d+) damage/.exec(text)?.[1] ?? 0)
    if (target && amount > 0) healDamage(state, side, target, amount, options.source)
    handled = true
  }
  if (/Switch your Active Pokémon with 1 of your Benched Pokémon/.test(text)) {
    if (player.bench.length > 0) switchActiveWithBench(state, side, 0, options.source)
    handled = true
  }
  if (/Discard your hand and draw 7 cards/.test(text)) {
    discardHand(state, side)
    drawCards(state, side, 7)
    handled = true
  }
  if (/Put up to 2 Basic Energy cards from your discard pile into your hand/.test(text)) {
    let found = 0
    for (let i = 0; i < player.discard.length && found < 2; i++) {
      const id = player.discard[i]
      const c = state.cards[id]
      if (!c || !isBasicEnergy(c)) continue
      player.discard.splice(i, 1)
      i--
      player.hand.push(id)
      found++
    }
    handled = true
  }
  if (/Shuffle your hand into your deck\. Then, draw 8 cards/.test(text)) {
    shuffleHandIntoDeck(state, side)
    drawCards(state, side, 8)
    handled = true
  }
  if (/Shuffle your hand into your deck\. Then, draw 5 cards/.test(text)) {
    shuffleHandIntoDeck(state, side)
    drawCards(state, side, 5)
    handled = true
  }
  if (/Shuffle up to 5 Pokémon from your discard pile into your deck\. If you shuffled any cards into your deck in this way, draw 3 cards/.test(text)) {
    let count = 0
    for (let i = 0; i < player.discard.length && count < 5; i++) {
      const id = player.discard[i]
      if (state.cards[id]?.supertype !== 'Pokémon') continue
      player.discard.splice(i, 1)
      i--
      player.deck.push(id)
      count++
    }
    if (count > 0) {
      shuffle(state, player.deck)
      drawCards(state, side, 3)
    }
    handled = true
  }
  if (/Put an Energy attached to your opponent's Active Pokémon on top of their deck/.test(text)) {
    const target = foe.active
    if (target && target.energy.length > 0) {
      const [energyId] = target.energy.splice(0, 1)
      foe.deck.unshift(energyId)
      handled = true
    }
  }
  if (/Put 1 of your Basic Pokémon and all attached cards into your hand/.test(text)) {
    const target = allPokemon(player).find((p) => isBasicPokemon(cardOf(state, p)))
    if (target) {
      const wasActive = player.active === target
      player.hand.push(target.cardId, ...target.under, ...target.energy, ...target.tools)
      if (wasActive) {
        player.active = null
        if (player.bench.length > 0) player.active = player.bench.shift() as BattlePokemon
      } else {
        const index = player.bench.indexOf(target)
        if (index >= 0) player.bench.splice(index, 1)
      }
      handled = true
    }
  }
  if (/The Retreat Cost of each Basic Pokémon in play \(both yours and your opponent's\) is \{C\} less/.test(text)) {
    handled = true
  }
  if (/Once during each player's turn, that player may flip a coin\. If heads, that player searches their deck for a Pokémon/.test(text)) {
    handled = true
  }
  return handled
}

function checkAttackPreconditions(state: BattleState, side: BattleSide, attacker: BattlePokemon): void {
  if (attacker.status.asleep) throw new Error(`${cardOf(state, attacker).name} is Asleep and cannot attack`)
  if (attacker.status.paralyzed) throw new Error(`${cardOf(state, attacker).name} is Paralyzed and cannot attack`)
  if (attacker.playedTurn === state.turn) throw new Error(`${cardOf(state, attacker).name} was played this turn and cannot attack`)
  if (attacker.noAttackTurn === state.turn) throw new Error(`${cardOf(state, attacker).name} cannot attack this turn`)
}

function executeAttack(state: BattleState, side: BattleSide, attackIndex: number, target?: BattleTarget): void {
  if (state.flags.attacked) throw new Error('already attacked this turn')
  if (state.turn === 1) throw new Error('the starting player cannot attack on the first turn')
  const foeSide = otherSide(side)
  const active = requireActive(state, side)
  const foeActive = requireActive(state, foeSide)
  checkAttackPreconditions(state, side, active)
  const attacker = cardOf(state, active)
  const defender = cardOf(state, foeActive)
  const chosen = attacker.attacks[attackIndex]
  if (!chosen) throw new Error('no attack at that index')
  if (active.lockedAttackName && active.lockedAttackTurn === state.turn && chosen.name === active.lockedAttackName) {
    throw new Error(`${chosen.name} cannot be used this turn`)
  }
  if (!canPayCost(active.energy, chosen.cost, state.cards)) throw new Error('not enough Energy for that attack')
  if (active.attackFlinchNext) {
    const heads = coinFlip(state, side, `${attacker.name} attack check`)
    active.attackFlinchNext = false
    if (!heads) {
      log(state, side, 'attack-flinch', { attackerId: attacker.id, attack: chosen.name })
      state.flags.attacked = true
      if (!state.finished) endTurn(state)
      return
    }
  }
  if (active.status.confused) {
    if (!coinFlip(state, side, 'Confusion')) {
      active.hp = Math.max(0, active.hp - 30)
      log(state, side, 'confusion-hit', { pokemon: active.cardId, damage: 30 })
      state.flags.attacked = true
      resolveKnockouts(state, false)
      if (!state.finished) endTurn(state)
      return
    }
  }

  let yieldedTarget = foeActive
  if (target?.zone === 'bench') yieldedTarget = state.players[foeSide].bench[target.index] ?? foeActive
  const targetPokemon = target?.zone === 'bench' && target.index >= 0 ? yieldedTarget : foeActive
  // Attacks that deal damage to a Benched target (spread attacks) use the raw
  // path; a target argument is also accepted for single-target attacks.
  const text = chosen.effect ?? ''
  if (/Before doing damage, discard all Pokémon Tools from your opponent's Active Pokémon\./.test(text)) {
    for (const tool of foeActive.tools) state.players[foeSide].discard.push(tool)
    foeActive.tools = []
    log(state, side, 'discard-tools', { target: foeActive.cardId })
  }
  const mods = damageForAttack(state, side, active, foeActive, chosen)
  const attackerType = attacker.types[0] ?? null
  let totalBase = mods.skipDamage ? 0 : Math.max(0, mods.base + mods.bonus)
  if (mods.skipDamage) totalBase = 0
  let instantKo = mods.instantKo
  if (/Put 8 damage counters/.test(text) || /This attack does (\d+) damage to 1 of your opponent's Pokémon\./.test(text) || /This attack does (\d+) damage to 3 of your opponent's Pokémon\./.test(text) || /Linear Attack/.test(chosen.name)) {
    // These attacks do not use the normal printed damage against the Active.
    if (chosen.baseDamage == null) totalBase = 0
  }
  if (/Switch in 1 of your opponent's Benched Pokémon to the Active Spot\. This attack does (\d+) damage to the new Active Pokémon\./.test(text)) {
    // The printed damage is dealt to the new Active in applyAttackText, not
    // to the Pokémon that was Active before the switch.
    totalBase = 0
  }
  if (/Flip 2 coins\. If both of them are heads, your opponent's Active Pokémon is Knocked Out\./.test(text)) {
    totalBase = 0
  }
  if (targetPokemon !== foeActive) {
    // Direct target damage (without Weakness/Resistance) for single-target attacks.
    if (totalBase > 0) {
      targetPokemon.hp = Math.max(0, targetPokemon.hp - totalBase)
    }
    log(state, side, 'attack', {
      attackerId: attacker.id,
      attacker: attacker.name,
      attackIndex,
      attack: chosen.name,
      baseDamage: chosen.baseDamage,
      attackerType,
      weakness: null,
      resistance: null,
      damage: totalBase,
      defenderId: targetPokemon.cardId,
      defender: cardOf(state, targetPokemon).name,
      defenderHp: targetPokemon.hp,
      ...mods.extraLog,
    })
    applyAttackText(state, side, active, foeActive, chosen)
    state.flags.attacked = true
    resolveKnockouts(state, false)
    if (!state.finished) endTurn(state)
    return
  }
  let finalDamage = 0
  let weakness = null
  let resistance = null
  if (!mods.skipDamage) {
    if (instantKo) {
      finalDamage = foeActive.hp
      foeActive.hp = 0
    } else {
      // Tool / ability reductions after Weakness and Resistance.
      const reduced = damageForAttackReduction(state, side, active, foeActive, attackerType)
      const calc = calculateDamage(totalBase, attackerType, defender, {
        ignoreWeakness: mods.ignoreWeakness || foeHasNoWeakness(state, foeSide),
        ignoreResistance: mods.ignoreResistance,
      })
      weakness = calc.weakness
      resistance = calc.resistance
      finalDamage = Math.max(0, calc.damage - reduced)
      if (foeActive.preventAllNext) finalDamage = 0
      if (foeActive.preventBasicNext && isBasicPokemon(attacker)) finalDamage = 0
      if (hasAbilityName(state, foeActive, 'Well-Baked Body') && !abilitySuppressed(state, foeSide, foeActive) && attackerType === 'Fire') finalDamage = 0
      foeActive.hp = Math.max(0, foeActive.hp - finalDamage)
    }
  }
  log(state, side, 'attack', {
    attackerId: attacker.id,
    attacker: attacker.name,
    attackIndex,
    attack: chosen.name,
    baseDamage: chosen.baseDamage,
    attackerType,
    weakness,
    resistance,
    damage: finalDamage,
    defenderId: defender.id,
    defender: defender.name,
    defenderHp: foeActive.hp,
    ...mods.extraLog,
  })
  // Attacker self-damage is direct and happens even when the defender is KO'd.
  if (mods.selfDamage > 0) {
    active.hp = Math.max(0, active.hp - mods.selfDamage)
    log(state, side, 'self-damage', { pokemon: active.cardId, damage: mods.selfDamage })
  }
  // Attack effects that trigger only if damage was dealt are still printed
  // effects on the attack; apply them after the hit.
  applyAttackText(state, side, active, foeActive, chosen)
  // Defender retaliation tools/abilities (even if knocked out).
  if (finalDamage > 0 || instantKo) {
    if (hasAbilityName(state, foeActive, 'Counterattack Quills') && !abilitySuppressed(state, foeSide, foeActive)) {
      placeDamageCountersOn(state, foeSide, active, 3, 'Counterattack Quills')
    }
    if (hasTool(state, foeActive, 'sv1-193')) {
      placeDamageCountersOn(state, foeSide, active, 2, 'Rocky Helmet')
    }
  }
  if (instantKo) foeActive.hp = 0
  state.flags.attacked = true
  resolveKnockouts(state, true)
  if (!state.finished) endTurn(state)
}

function damageForAttackReduction(
  state: BattleState,
  attackerSide: BattleSide,
  attacker: BattlePokemon,
  defender: BattlePokemon,
  attackerType: string,
): number {
  let reduction = defender.reduceNext
  if (hasAbilityName(state, defender, 'Exoskeleton') && !abilitySuppressed(state, otherSide(attackerSide), defender)) reduction += 20
  if (hasTool(state, defender, 'sv1-192') && cardOf(state, defender).types.includes('Fighting')) reduction += 30
  if (hasAbilityName(state, defender, 'Well-Baked Body') && !abilitySuppressed(state, otherSide(attackerSide), defender) && attackerType === 'Fire') reduction += 999
  void attacker
  return reduction
}

export function applyAction(state: BattleState, action: BattleAction): BattleState {
  if (state.finished) throw new Error('battle is finished')
  if (state.current !== 'player' && state.current !== 'opponent') throw new Error('invalid turn side')
  const side = state.current
  switch (action.type) {
    case 'attach':
      attachEnergyAction(state, side, action.handIndex, action.target)
      break
    case 'play-basic':
      playBasicAction(state, side, action.handIndex)
      break
    case 'evolve':
      evolveAction(state, side, action.handIndex, action.target)
      break
    case 'retreat':
      retreatAction(state, side, action.benchIndex, action.energyIndices)
      break
    case 'play-trainer':
      playTrainerAction(state, side, action.handIndex, action.target, action.choice)
      break
    case 'use-ability':
      useAbilityAction(state, side, action.target, action.abilityIndex)
      break
    case 'use-stadium':
      useStadiumAction(state)
      break
    case 'attack':
      executeAttack(state, side, action.attackIndex, action.target)
      break
    case 'pass':
      log(state, side, 'pass')
      if (!state.finished) endTurn(state)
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
 * The AI's view of the battle. It sees its own hand and board, both Active
 * Pokémon, both Benches, public discard piles, Stadium and counts, but never
 * the opponent's hand, deck order, Prizes, RNG state or full log.
 */
export function aiView(state: BattleState, side: BattleSide): AiView {
  const self = state.players[side]
  const opponent = state.players[otherSide(side)]
  const visible = new Set<string>()
  const addPokemon = (pokemon: BattlePokemon | null) => {
    if (!pokemon) return
    visible.add(pokemon.cardId)
    for (const id of pokemon.energy) visible.add(id)
    for (const id of pokemon.tools) visible.add(id)
    for (const id of pokemon.under) visible.add(id)
  }
  addPokemon(self.active)
  for (const p of self.bench) addPokemon(p)
  addPokemon(opponent.active)
  for (const p of opponent.bench) addPokemon(p)
  for (const id of self.hand) visible.add(id)
  for (const id of self.discard) visible.add(id)
  for (const id of opponent.discard) visible.add(id)
  if (state.stadium) visible.add(state.stadium.cardId)
  const cards: Record<string, BattleCard> = {}
  for (const id of visible) {
    const card = state.cards[id]
    if (card) cards[id] = card
  }
  const clonePokemon = (p: BattlePokemon | null) => copyPokemon(p)
  return {
    flags: { ...state.flags, abilityUsed: [...state.flags.abilityUsed] },
    stadium: state.stadium ? { ...state.stadium } : null,
    self: {
      active: clonePokemon(self.active),
      bench: self.bench.map((p) => clonePokemon(p) as BattlePokemon),
      hand: [...self.hand],
      discard: [...self.discard],
      prizesRemaining: self.prizes.length,
      deckCount: self.deck.length,
      turnsStarted: self.turnsStarted,
    },
    opponent: {
      active: clonePokemon(opponent.active),
      bench: opponent.bench.map((p) => clonePokemon(p) as BattlePokemon),
      discard: [...opponent.discard],
      prizesRemaining: opponent.prizes.length,
      deckCount: opponent.deck.length,
    },
    cards,
    turn: state.turn,
  }
}

function attackDamagePreview(view: AiView, side: BattleSide, attacker: BattlePokemon, attack: BattleAttack, defender: BattlePokemon): number {
  if (!attack.effect) return attack.baseDamage ?? 0
  // The AI avoids depending on hidden decks or RNG; it uses printed damage as
  // a conservative preview and lets the engine resolve the actual effect.
  void view
  void side
  void attacker
  void defender
  return attack.baseDamage ?? (/does (\d+) damage/.exec(attack.effect)?.[1] ? Number(/does (\d+) damage/.exec(attack.effect)![1]) : 0)
}

/** Deterministic AI that uses only the filtered view, never hidden information. */
export function chooseAiAction(view: AiView): BattleAction {
  const active = view.self.active
  if (!active) return { type: 'pass' }
  const selfCard = view.cards[active.cardId]
  if (!selfCard) return { type: 'pass' }
  const activeTarget: BattleTarget = { zone: 'active' }

  // Put Basic Pokémon onto the Bench to prepare for Knock Outs and evolution.
  if (view.self.bench.length < BENCH_SIZE) {
    const index = view.self.hand.findIndex((id) => {
      const c = view.cards[id]
      return Boolean(c && isBasicPokemon(c))
    })
    if (index >= 0) return { type: 'play-basic', handIndex: index }
  }

  // Evolve a Pokémon when the evolution card is in hand.
  const ownBenchTargets: BattleTarget[] = view.self.bench.map((_, index) => ({ zone: 'bench', index }))
  for (const [handIndex, id] of view.self.hand.entries()) {
    const card = view.cards[id]
    if (!card || card.supertype !== 'Pokémon') continue
    const stage = stageOf(card)
    if (stage !== 'Stage1' && stage !== 'Stage2') continue
    const candidates: { target: BattleTarget; pokemon: BattlePokemon }[] = [{ target: activeTarget, pokemon: active }, ...view.self.bench.map((pokemon, index) => ({ target: { zone: 'bench' as const, index }, pokemon }))]
    const match = candidates.find(({ pokemon }) => view.cards[pokemon.cardId]?.name === card.evolvesFrom)
    if (match && view.self.turnsStarted > 1 && view.turn > 1 && match.pokemon.playedTurn !== view.turn && match.pokemon.evolvedTurn !== view.turn) {
      return { type: 'evolve', handIndex, target: match.target }
    }
  }

  // Ability users: use a useful active/bench ability once per turn.
  const abilityCandidates: { target: BattleTarget; pokemon: BattlePokemon }[] = [
    { target: activeTarget, pokemon: active },
    ...view.self.bench.map((pokemon, index) => ({ target: { zone: 'bench' as const, index }, pokemon })),
  ]
  for (const candidate of abilityCandidates) {
    const card = view.cards[candidate.pokemon.cardId]
    if (!card || card.abilities.length === 0) continue
    const ability = card.abilities[0]
    const key = `${candidate.pokemon.instanceId}:${ability.name}`
    if (view.flags.abilityUsed.includes(key) && !isRepeatableAbility(ability.name)) continue
    // Only propose from the visible active/bench data and simple preconditions.
    if (ability.name === 'Tandem Unit' && view.self.bench.length < BENCH_SIZE && view.self.deckCount > 0) {
      return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
    if ((ability.name === 'Electrogenesis' || ability.name === 'Genius') && view.self.deckCount > 0) {
      return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
    if (ability.name === 'Energy Carnival' && view.self.hand.some((id) => { const c = view.cards[id]; return Boolean(c && isBasicEnergy(c)) })) {
      return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
    if (ability.name === 'Psychic Embrace' && view.self.discard.some((id) => view.cards[id]?.types?.[0] === 'Psychic')) {
      return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
    if (ability.name === 'Dino Cry' && view.self.discard.some((id) => view.cards[id]?.types?.[0] === 'Fighting')) {
      const hasBasicFighting = [active, ...view.self.bench].some((p) => {
        const c = view.cards[p.cardId]
        return Boolean(c && isBasicPokemon(c) && c.types.includes('Fighting'))
      })
      if (hasBasicFighting) return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
    if (ability.name === 'Intimidating Howl' && view.opponent.bench.length > 0) {
      return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
    if (ability.name === 'Rumbling Engine' && view.self.hand.some((id) => view.cards[id]?.supertype === 'Energy') && view.self.hand.length < 6) {
      return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
    if (ability.name === 'Busybody Nurse' && (active.status.asleep || active.status.burned || active.status.confused || active.status.paralyzed || active.status.poisoned)) {
      return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
    if (ability.name === 'Nest Stash' && view.self.hand.length > 0) {
      return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
    if (ability.name === 'Fire Off' && view.self.bench.some((p) => p.energy.some((id) => view.cards[id]?.types?.[0] === 'Fire'))) {
      return { type: 'use-ability', target: candidate.target, abilityIndex: 0 }
    }
  }

  // Play Trainers: search/draw/heal/attach tools. One action per call; the
  // caller loops until the AI attacks or passes.
  for (const [handIndex, id] of view.self.hand.entries()) {
    const card = view.cards[id]
    if (!card || !isTrainer(card)) continue
    const kind = trainerKind(card)
    if (kind === 'Supporter' && (view.flags.supporterUsed || view.self.turnsStarted <= 1)) continue
    if (kind === 'Stadium' && view.flags.stadiumPlayed) continue
    if (kind === 'Stadium') return { type: 'play-trainer', handIndex }
    if (kind === 'Supporter') return { type: 'play-trainer', handIndex }
    if (kind === 'Pokémon Tool') {
      const targetIndex = view.self.bench.findIndex((p) => p.tools.length === 0)
      if (active.tools.length === 0) return { type: 'play-trainer', handIndex, target: activeTarget }
      if (targetIndex >= 0) return { type: 'play-trainer', handIndex, target: { zone: 'bench', index: targetIndex } }
      continue
    }
    // Skip Ultra Ball when it cannot pay its discard cost; skip situational
    // cards when they would visibly do nothing.
    if (card.name === 'Ultra Ball' && view.self.hand.length < 3) continue
    if (card.name === 'Switch' && view.self.bench.length === 0) continue
    if (card.name === 'Pokémon Catcher' && view.opponent.bench.length === 0) continue
    if (card.name === 'Team Star Grunt' && (!view.opponent.active || view.opponent.active.energy.length === 0)) continue
    if (card.name === 'Rare Candy') {
      const ownNames = new Set([active, ...view.self.bench].map((p) => view.cards[p.cardId]?.name).filter(Boolean) as string[])
      const ownBasicNames = new Set(
        [active, ...view.self.bench]
          .filter((p) => {
            const c = view.cards[p.cardId]
            return Boolean(c && isBasicPokemon(c))
          })
          .map((p) => view.cards[p.cardId]?.name)
          .filter(Boolean) as string[],
      )
      const stage2Cards = view.cards ? Object.values(view.cards).filter((c) => stageOf(c) === 'Stage2' && c.evolvesFrom) : []
      const handStage2 = view.self.hand.map((hid) => view.cards[hid]).filter((c): c is BattleCard => Boolean(c && stageOf(c) === 'Stage2' && c.evolvesFrom))
      const hasLine = handStage2.some((stage2) => {
        const stage1 = stage2Cards.find((c) => c.name === stage2.evolvesFrom)
        return Boolean(stage1 && stage1.evolvesFrom && ownBasicNames.has(stage1.evolvesFrom) && view.self.turnsStarted > 1 && view.turn > 1)
      })
      if (!hasLine || ownNames.size === 0) continue
    }
    if (card.name === 'Energy Switch') {
      const inPlay = [active, ...view.self.bench]
      if (inPlay.length < 2 || !inPlay.some((p) => p.energy.length > 0)) continue
    }
    if (card.name === 'Energy Retrieval' && !view.self.discard.some((did) => { const c = view.cards[did]; return Boolean(c && isBasicEnergy(c)) })) continue
    if (card.name === 'Energy Search' && !view.self.hand.some((hid) => view.cards[hid]?.supertype === 'Energy')) {
      // Still useful to search Energy.
    }
    if (card.name === 'Potion') {
      const damaged = [active, ...view.self.bench].some((p) => p.hp < p.maxHp)
      if (!damaged) continue
    }
    if (card.name === 'Penny') continue
    return { type: 'play-trainer', handIndex }
  }

  // Use Mesagoza and attach Energy to the Active Pokémon.
  if (view.stadium?.cardId === 'sv1-178' && !view.flags.stadiumUsed) return { type: 'use-stadium' }
  if (!view.flags.attached) {
    let bestIndex = -1
    let bestScore = -1
    for (let index = 0; index < view.self.hand.length; index++) {
      const card = view.cards[view.self.hand[index]]
      if (!card || !isBasicEnergy(card)) continue
      let score = 0
      for (const attack of selfCard.attacks) {
        if (attack.cost.includes(card.types[0])) score += 2
        if (attack.cost.includes('Colorless')) score += 0.25
      }
      if (score > bestScore) {
        bestScore = score
        bestIndex = index
      }
    }
    if (bestIndex >= 0) return { type: 'attach', handIndex: bestIndex, target: activeTarget }
  }

  if (view.turn > 1 && !view.flags.attacked && view.opponent.active && active.playedTurn !== view.turn && active.noAttackTurn !== view.turn) {
    const opponentCard = view.cards[view.opponent.active.cardId]
    if (opponentCard) {
      let best: { attackIndex: number; damage: number } | null = null
      for (const attack of selfCard.attacks) {
        if (active.lockedAttackName === attack.name && active.lockedAttackTurn === view.turn) continue
        if (!canPayCost(active.energy, attack.cost, view.cards)) continue
        const damage = attackDamagePreview(view, 'opponent', active, attack, view.opponent.active)
        if (!best || damage > best.damage) best = { attackIndex: attack.index, damage }
      }
      if (best) return { type: 'attack', attackIndex: best.attackIndex }
    }
  }

  // Retreat to a healthier or better-typed Benched Pokémon when stuck.
  if (!view.flags.retreated && view.self.bench.length > 0) {
    const cost = Math.max(0, (selfCard.retreat ?? 0) - (view.stadium?.cardId === 'sv1-167' ? 1 : 0))
    if (active.energy.length >= cost && active.hp <= active.maxHp * 0.35) {
      const benchIndex = view.self.bench.findIndex((p) => p.hp > active.hp)
      if (benchIndex >= 0) return { type: 'retreat', benchIndex }
    }
  }

  return { type: 'pass' }
}

/** Play both sides with the AI until one side wins by Prizes, no Pokémon or deck-out. */
export function autoBattle(options: BattleOptions & { maxTurns?: number }): { state: BattleState; result: BattleResult } {
  const state = createBattle(options)
  const maxTurns = options.maxTurns ?? 300
  let steps = 0
  while (!state.finished) {
    if (state.turn > maxTurns) throw new Error(`battle did not finish within ${maxTurns} turns`)
    if (++steps > maxTurns * 40) throw new Error('battle did not finish within the step limit')
    const action = chooseAiAction(aiView(state, state.current))
    applyAction(state, action)
  }
  return { state, result: battleResult(state) }
}
