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
import { cardLegality, cardRulesNote, effectiveCardEffect, type TcgFormat } from './tcgcombat'
import {
  abilityIsActiveText,
  abilityIsRepeatableText,
  energyTypeFromText,
  fallbackTrainerText,
  isBoilerplateClause,
  normalizeRuleText,
  numberFromText,
  parseChooseOptions,
  parseCoinFlip,
  splitClauses,
  stadiumActivatedText,
  stadiumHasActivatedEffect,
  stadiumOnPlayText,
  stripReminder,
  trainerTextSupported,
} from './tcgtext'

export const RULES_VERSION = 'tcg-live-5'
const DEFAULT_FORMAT: TcgFormat = 'unlimited'
export const BENCH_SIZE = 5
const AREA_ZERO_BENCH_SIZE = 8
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
  supported?: boolean
  /** Active Abilities can be clicked; passive and triggered ones run automatically. */
  active?: boolean
  repeatable?: boolean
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
  /** Shown when this build uses a rule override instead of the printed text. */
  rulesNote: string | null
  supported: boolean
}

export type BattleStatus = {
  poisoned: boolean
  poisonCounters: number
  burned: boolean
  asleep: boolean
  paralyzed: boolean
  confused: boolean
  /** Damage counters taken from Confusion when it hits tails (normally 3). */
  confusionCounters?: number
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
  /** Passive HP bonus last applied to maxHp, so refreshes preserve other bonuses. */
  passiveHp?: number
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
  legacyEnergyUsed: boolean
}

export type TurnFlags = {
  attached: boolean
  retreated: boolean
  attacked: boolean
  supporterUsed: boolean
  stadiumPlayed: boolean
  stadiumUsed: boolean
  abilityUsed: string[]
  /** Name of the Supporter played from hand this turn, if any. */
  playedSupporterName?: string | null
}

export type BattleLogEntry = {
  turn: number
  side: BattleSide
  type: string
  [key: string]: unknown
}

export type BattleStadium = { cardId: string; side: BattleSide }

/** Temporary Trainer, Stadium, Tool or Ability effect that lasts a set number of turns. */
export type BattleTurnEffect = {
  side: BattleSide
  kind:
    | 'damage-boost'
    | 'damage-reduce'
    | 'prevent-damage'
    | 'prevent-effects'
    | 'no-weakness'
    | 'no-resistance'
    | 'retreat-lock'
    | 'attack-lock'
    | 'trainer-lock'
    | 'item-lock'
    | 'supporter-lock'
    | 'end-turn-discard-hand'
    | 'end-turn-damage'
    | 'status-immune'
  amount?: number
  targetInstanceId?: string
  targetSide?: BattleSide
  text?: string
  source: string
  expiresTurn: number
}

export type BattleDelayedCounters = {
  /** Side that used the attack and owns the delayed effect. */
  side: BattleSide
  targetSide: BattleSide
  targetInstanceId: string
  targetCardId: string
  counters: number
  source: string
  /** End turn of the target side on this turn number. */
  triggerTurn: number
}

export type BattleSetupPhase = 'first' | 'active' | 'bench'

export type BattleSetupCoin = {
  /** Side that called the coin. */
  caller: BattleSide
  call: 'heads' | 'tails'
  result: 'heads' | 'tails'
  /** Side that won the flip and chooses who goes first. */
  winner: BattleSide
}

export type BattleSetup = {
  phase: BattleSetupPhase
  startingSide: BattleSide | null
  playerMulligans: number
  opponentMulligans: number
  coin: BattleSetupCoin | null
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
  stadium: BattleStadium | null
  lastTurnKo: { side: BattleSide; types: string[]; names: string[] } | null
  /** Temporary Trainer, Stadium, Tool and Ability modifiers. */
  turnEffects?: BattleTurnEffect[]
  /** Delayed attack effects that resolve at the end of a later turn. */
  delayedEffects?: BattleDelayedCounters[]
  nextInstance: number
  log: BattleLogEntry[]
  winner: BattleSide | null
  finished: boolean
  pending: BattlePending | null
  /** Present until the player finishes the pre-battle setup in manual setup battles. */
  setup?: BattleSetup | null
  /** Tests and AI-vs-AI battles resolve choices with the deterministic picker. */
  autoResolve: boolean
}

export type BattleTarget =
  | { zone: 'active' }
  | { zone: 'bench'; index: number }

export type BattleChoiceOption = {
  id: string
  label: string
  kind?: 'card' | 'target' | 'energy' | 'condition' | 'yes' | 'no' | 'skip' | 'confirm' | 'option'
  cardId?: string
  target?: BattleTarget
  detail?: string
}

export type BattlePendingChoice = {
  id: string
  side: BattleSide
  source: string
  prompt: string
  options: BattleChoiceOption[]
}

export type BattlePending = BattlePendingChoice & {
  resolve: (optionId: string) => void
}

export type BattleAction =
  | { type: 'setup-first'; yes: boolean }
  | { type: 'setup-active'; handIndex: number }
  | { type: 'setup-bench'; handIndex: number }
  | { type: 'setup-ready' }
  | { type: 'attach'; handIndex: number; target?: BattleTarget }
  | { type: 'play-basic'; handIndex: number }
  | { type: 'evolve'; handIndex: number; target: BattleTarget }
  | { type: 'retreat'; benchIndex: number; energyIndices?: number[] }
  | { type: 'play-trainer'; handIndex: number; target?: BattleTarget; choice?: string }
  | { type: 'use-ability'; target: BattleTarget; abilityIndex?: number }
  | { type: 'use-stadium' }
  | { type: 'attack'; attackIndex: number; target?: BattleTarget; choice?: string }
  | { type: 'choose'; optionId: string }
  | { type: 'pass' }

export type BattleOptions = {
  seed: string | number
  playerDeck: string[]
  opponentDeck: string[]
  format?: TcgFormat
  /** Start in the interactive pre-battle setup (coin toss question, Active, Bench, Done). */
  manualSetup?: boolean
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
  mode?: 'casual' | 'ranked' | 'tournament' | 'event'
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
  side: BattleSide
  flags: TurnFlags
  stadium: BattleStadium | null
  lastTurnKo: { side: BattleSide; types: string[]; names: string[] } | null
  self: {
    active: BattlePokemon | null
    bench: BattlePokemon[]
    hand: string[]
    discard: string[]
    prizesRemaining: number
    deckCount: number
    turnsStarted: number
    itemLocked: boolean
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
  const card: BattleCard = {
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
    abilities: parseJsonArray<BattleAbility>(row.abilities)
      .filter((ability) => Boolean((ability.name ?? '').trim() || (ability.effect ?? '').trim()))
      .map((ability) => ({
        type: ability.type ?? 'Ability',
        name: (ability.name ?? '').trim(),
        effect: ability.effect ?? '',
        supported: true,
        active: abilityIsActiveText(ability.effect ?? ''),
        repeatable: abilityIsRepeatableText(ability.effect ?? ''),
      })),
    effect: effectiveCardEffect(row.id, row.effect),
    rulesNote: cardRulesNote(row.id),
    supported: true,
  }
  if (card.supertype === 'Trainer' && !(card.effect ?? '').trim()) {
    card.effect = fallbackTrainerText(card) || null
  }
  if (isFossilCard(card)) {
    card.stage = 'Basic'
    if (card.types.length === 0) card.types = ['Colorless']
  }
  if (card.supertype === 'Energy') card.supported = isSupportedEnergyCard(card)
  else if (card.supertype === 'Trainer') card.supported = SUPPORTED_TRAINER_NAMES.has(card.name) || trainerTextSupported(card)
  return card
}

function isFossilCard(card: BattleCard): boolean {
  return card.supertype === 'Trainer' && /as if it were a (?:Colorless )?Basic Pok[eé]mon/i.test(card.effect ?? '')
}

function isBasicPokemon(card: BattleCard): boolean {
  return (card.supertype === 'Pokémon' || isFossilCard(card)) && stageOf(card) === 'Basic'
}

function hasRuleBox(card: BattleCard): boolean {
  if (card.supertype !== 'Pokémon') return false
  if (card.subtypes.some((s) => /^(ex|EX|V|VMAX|VSTAR|GX|Tag Team|Radiant|MEGA)$/i.test(s))) return true
  return /\s(ex|EX|V|VMAX|VSTAR|GX)$/.test(card.name)
}

function isPokemonEx(card: BattleCard): boolean {
  return card.supertype === 'Pokémon' && (card.subtypes.includes('ex') || card.subtypes.includes('EX') || /\s(ex|EX)$/.test(card.name))
}

function isMegaEvolutionEx(card: BattleCard): boolean {
  return isPokemonEx(card) && (card.subtypes.includes('MEGA') || /^Mega\s/.test(card.name))
}

function isTeraPokemon(card: BattleCard): boolean {
  return card.supertype === 'Pokémon' && card.subtypes.some((s) => /^Tera$/i.test(s))
}

function isAreaZeroUnderdepths(card: BattleCard | undefined): boolean {
  return card?.name === 'Area Zero Underdepths'
}

function hasTeraInPlay(state: BattleState, side: BattleSide): boolean {
  return allPokemon(state.players[side]).some((pokemon) => isTeraPokemon(cardOf(state, pokemon)))
}

function benchLimit(state: BattleState, side: BattleSide): number {
  let limit = BENCH_SIZE
  if (state.stadium && isAreaZeroUnderdepths(state.cards[state.stadium.cardId])) {
    limit = hasTeraInPlay(state, side) ? AREA_ZERO_BENCH_SIZE : BENCH_SIZE
  }
  if (state.stadium) {
    const stText = normalizeRuleText(state.cards[state.stadium.cardId]?.effect ?? '')
    const strictCap = /can't have more than (\d+) benched/i.exec(stText)
    if (strictCap) limit = Math.min(limit, Number(strictCap[1]))
  }
  for (const entry of passiveRuleTexts(state)) {
    if (entry.side !== side && !/each player|both players/.test(entry.text.toLowerCase())) continue
    const more = /(?:can have|has|have) (?:up to )?(\d+) (?:more )?pok[eé]mon on (?:their|your) bench|bench has (\d+) more spaces?/i.exec(entry.text)
    if (more) limit = Math.max(limit, BENCH_SIZE + Number(more[1] ?? more[2] ?? 0))
    const cap = /(?:can have|may have) up to (\d+) (?:pok[eé]mon )?on (?:their|your|the) bench/i.exec(entry.text)
    if (cap) limit = Math.min(limit, Number(cap[1]))
  }
  return limit
}

function isBasicEnergyType(card: BattleCard, type: string): boolean {
  return isBasicEnergy(card) && card.types[0] === type
}

function isBasicEnergy(card: BattleCard): boolean {
  return card.supertype === 'Energy' && (!card.effect || !card.effect.trim()) && card.types.length === 1
}

function isSpecialEnergy(card: BattleCard): boolean {
  return card.supertype === 'Energy' && !isBasicEnergy(card)
}

const ALL_ENERGY_TYPES = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal', 'Dragon', 'Fairy', 'Colorless']

const SUPPORTED_SPECIAL_ENERGY = new Set([
  'Telepathic Psychic Energy',
  'Boomerang Energy',
  'Growing Grass Energy',
  'Spiky Energy',
  'Mist Energy',
  'Legacy Energy',
  "Team Rocket's Energy",
  'Ignition Energy',
  'Enriching Energy',
  'Rocky Fighting Energy',
  'Neo Upper Energy',
  'Bubbly Water Energy',
])

export function isSupportedEnergyCard(card: BattleCard): boolean {
  return isBasicEnergy(card) || (isSpecialEnergy(card) && SUPPORTED_SPECIAL_ENERGY.has(card.name))
}

const SUPPORTED_ABILITY_NAMES = new Set([
  'Fire Off', 'Strange Behavior', 'Energy Carnival', 'Electrogenesis', 'Genius',
  'Tandem Unit', 'Psychic Embrace', 'Dino Cry', 'Intimidating Howl', 'Rumbling Engine',
  'Busybody Nurse', 'Nest Stash', 'Run Errand', 'Teal Dance', 'Flip the Script',
  'Adrena-Brain', 'Recon Directive', 'Last-Ditch Catch', 'Trade', 'Ripening Charge',
  'Solar Transfer', 'Charging Up', "Champion's Call", 'Bonded by the Journey',
  'Counterattack Quills', 'Adaptive Evolution', 'Trap Territory', 'Enriching Oil',
  'Electricity Pouches', 'Blooming Garden', 'Mischievous Lock', 'Well-Baked Body',
  'Flying Entry', 'Exoskeleton', 'Poison Sacs', 'Leadership', 'Skyliner',
  'Psychic Draw', 'Punk Up', 'Instruct',
])

const SUPPORTED_TRAINER_NAMES = new Set<string>([
  'Arven', 'Energy Switch', 'Energy Retrieval', 'Energy Search', 'Crushing Hammer',
  'Electric Generator', 'Gutsy Pickaxe', 'Judge', 'Jacq', 'Katy', 'Marnie', 'Miriam', 'Nemona', 'Nest Ball',
  'Penny', 'Pal Pad', 'Picnic Basket', 'Poké Ball', 'Pokémon Catcher', 'Potion',
  'Pokégear 3.0', 'Rare Candy', 'Switch', 'Team Star Grunt', 'Ultra Ball', 'Youngster',
  "Professor's Research", "Professor's Research (Professor Sada)", "Professor's Research (Professor Turo)",
  "Lillie's Determination", "Boss's Orders", 'Poké Pad', 'Buddy-Buddy Poffin',
  'Night Stretcher', 'Crispin', "Team Rocket's Petrel", 'Hilda', 'Special Red Card',
  "Team Rocket's Transceiver", 'Bug Catching Set', 'Cyrano', 'Dawn', 'Gwynn',
  'Fighting Gong', "Team Rocket's Ariana", "Team Rocket's Proton", "Team Rocket's Giovanni",
  'Unfair Stamp', "Team Rocket's Archer", "Ciphermaniac's Codebreaking", 'Secret Box',
  "Wally's Compassion", 'Jumbo Ice Cream', "N's PP Up", "Rosa's Encouragement", 'Glass Trumpet',
  "Explorer's Guidance", 'Prime Catcher',
  // Pokémon Tools with implemented effects
  'Exp. Share', 'Rocky Helmet', 'Rock Chestplate', 'Defiance Band', 'Vitality Band',
  'Air Balloon', 'Gravity Gemstone', 'Brave Bangle', 'Maximum Belt', 'Binding Mochi',
  "Hero's Cape", "Cynthia's Power Weight",
  // Stadiums with implemented effects
  'Mesagoza', 'Beach Court', 'Jamming Tower', 'Area Zero Underdepths',
])

export function isSupportedTrainerCard(card: BattleCard): boolean {
  return trainerTextSupported(card)
}

export function isSupportedAbilityName(_name: string): boolean {
  // Every Ability is either an active rule, a triggered rule or a passive rule.
  return true
}

function hasSpecialEnergy(state: BattleState, pokemon: BattlePokemon, name: string): boolean {
  return pokemon.energy.some((id) => state.cards[id]?.name === name)
}

function isEvolutionCard(card: BattleCard): boolean {
  const stage = stageOf(card)
  return stage === 'Stage1' || stage === 'Stage2'
}

/** Energy units provided by one attached Energy card. Each unit lists the types it can pay. */
function energyUnitsFor(card: BattleCard | undefined, holder?: BattleCard): string[][] {
  if (!card || card.supertype !== 'Energy') return []
  if (isBasicEnergy(card)) return [[card.types[0] ?? 'Colorless']]
  switch (card.name) {
    case 'Telepathic Psychic Energy':
      return [['Psychic']]
    case 'Boomerang Energy':
    case 'Spiky Energy':
    case 'Mist Energy':
    case 'Enriching Energy':
      return [['Colorless']]
    case 'Growing Grass Energy':
      return [['Grass']]
    case 'Legacy Energy':
      return [ALL_ENERGY_TYPES]
    case "Team Rocket's Energy":
      return [['Psychic', 'Darkness'], ['Psychic', 'Darkness']]
    case 'Ignition Energy':
      return holder && isEvolutionCard(holder)
        ? [ALL_ENERGY_TYPES, ALL_ENERGY_TYPES, ALL_ENERGY_TYPES]
        : [['Colorless']]
    case 'Rocky Fighting Energy':
      return [['Fighting']]
    case 'Neo Upper Energy':
      return holder && stageOf(holder) === 'Stage2' ? [ALL_ENERGY_TYPES, ALL_ENERGY_TYPES] : [['Colorless']]
    case 'Bubbly Water Energy':
      return [['Water']]
    default:
      return [[card.types[0] ?? 'Colorless']]
  }
}

function canPayWithUnits(units: string[][], cost: string[]): boolean {
  if (cost.length === 0) return true
  if (units.length < cost.length) return false
  const needs = [...cost].sort((a, b) => (a === 'Colorless' ? 1 : 0) - (b === 'Colorless' ? 1 : 0))
  const used = new Array(units.length).fill(false)
  const match = (needIndex: number): boolean => {
    if (needIndex >= needs.length) return true
    const need = needs[needIndex]
    for (let i = 0; i < units.length; i++) {
      if (used[i]) continue
      const unit = units[i]
      if (need !== 'Colorless' && !unit.includes('ANY') && !unit.includes(need)) continue
      used[i] = true
      if (match(needIndex + 1)) return true
      used[i] = false
    }
    return false
  }
  return match(0)
}

function templeOfSinnohActive(state: BattleState): boolean {
  if (!state.stadium) return false
  const stadium = state.cards[state.stadium.cardId]
  if (!stadium) return false
  return /all special energy attached to pok[eé]mon[^.]*provide colorless energy and have no other effect/i.test(normalizeRuleText(stadium.effect ?? ''))
}

function energyUnitsForPokemon(state: BattleState, pokemon: BattlePokemon): string[][] {
  const holder = cardOf(state, pokemon)
  const temple = templeOfSinnohActive(state)
  return pokemon.energy.flatMap((id) => {
    const card = state.cards[id]
    if (temple && card && isSpecialEnergy(card)) return [['Colorless']]
    return energyUnitsFor(card, holder)
  })
}

function isTrainer(card: BattleCard): boolean {
  return card.supertype === 'Trainer'
}

function trainerKind(card: BattleCard): 'Supporter' | 'Stadium' | 'Pokémon Tool' | 'Item' | 'Trainer' {
  if (card.subtypes.includes('Supporter')) return 'Supporter'
  if (card.subtypes.includes('Stadium')) return 'Stadium'
  if (card.subtypes.some((s) => /Pok[eé]mon Tool|Technical Machine/i.test(s))) return 'Pokémon Tool'
  if (card.subtypes.includes('Item')) return 'Item'
  // Trainer rows without subtitles still behave as Items unless their text is a Tool.
  const text = normalizeRuleText(card.effect ?? fallbackTrainerText(card))
  if (/attach this card to 1 of your pok[eé]mon|the pok[eé]mon this card is attached to/i.test(text)) return 'Pokémon Tool'
  return 'Trainer'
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
  holderCard?: BattleCard,
  state?: BattleState,
): boolean {
  const temple = Boolean(state && templeOfSinnohActive(state))
  const units = energyCardIds.flatMap((id) => {
    const card = cards[id]
    if (temple && card && isSpecialEnergy(card)) return [['Colorless']]
    return energyUnitsFor(card, holderCard)
  })
  return canPayWithUnits(units, cost)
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

function rollSetupCoin(state: BattleState): BattleSetupCoin {
  // Use a separate stream derived from the seed so the pre-battle coin does
  // not shift the shuffle or AI random sequence of the battle itself.
  let x = seedToUint32(`${state.seed}:coin`) || 1
  const next = (): number => {
    x ^= (x << 13) >>> 0
    x ^= x >>> 17
    x ^= (x << 5) >>> 0
    x >>>= 0
    return x
  }
  const caller: BattleSide = next() % 2 === 0 ? 'player' : 'opponent'
  const call: 'heads' | 'tails' = next() % 2 === 0 ? 'heads' : 'tails'
  const result: 'heads' | 'tails' = next() % 2 === 0 ? 'heads' : 'tails'
  return { caller, call, result, winner: call === result ? caller : otherSide(caller) }
}

function shuffle(state: BattleState, items: string[]): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = nextRandom(state) % (i + 1)
    ;[items[i], items[j]] = [items[j], items[i]]
  }
}

function emptyStatus(): BattleStatus {
  return { poisoned: false, poisonCounters: 1, burned: false, asleep: false, paralyzed: false, confused: false, confusionCounters: 3 }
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
    legacyEnergyUsed: false,
  }
}

function log(state: BattleState, side: BattleSide, type: string, details: Record<string, unknown> = {}): void {
  // Core fields always win: an effect detail named type or side must never
  // replace the event type or the acting side in the battle log.
  state.log.push({ ...details, turn: state.turn, side, type })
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
    passiveHp: 0,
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

let pendingSequence = 0

function autoCardScore(card: BattleCard): number {
  if (card.supertype === 'Energy') return isBasicEnergy(card) ? 1.2 : 3
  if (card.supertype === 'Pokémon') {
    const stageBonus = card.stage === 'Stage2' ? 4 : card.stage === 'Stage1' ? 2.5 : 0
    return 6 + stageBonus + (hasRuleBox(card) ? 3 : 0) + Math.min(3, (card.hp ?? 0) / 100) + (card.abilities.length > 0 ? 1 : 0)
  }
  if (card.supertype === 'Trainer') {
    const kind = trainerKind(card)
    if (kind === 'Supporter') return 6.2
    if (kind === 'Item') return 4.5
    if (kind === 'Pokémon Tool') return 3.5
    if (kind === 'Stadium') return 2.5
    return 4
  }
  return 1
}

function pickAutoOption(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  options: BattleChoiceOption[],
): BattleChoiceOption {
  const text = `${source} ${prompt}`.toLowerCase()
  const viable = options.filter((option) => option.kind !== 'skip' && option.kind !== 'no')
  const pool = viable.length > 0 ? viable : options
  if (pool.length <= 1) return pool[0]

  // Discard costs: give up the least valuable card in hand.
  if (text.includes('discard') && pool.some((option) => option.cardId)) {
    let best = pool[0]
    let bestScore = Infinity
    for (const option of pool) {
      if (!option.cardId) continue
      const card = state.cards[option.cardId]
      let score = card ? autoCardScore(card) : 0
      // Discarding Energy is often fatal for decks with only a few Energy
      // cards, so throw away a Trainer, Stadium or extra Pokémon first when
      // any other card is available.
      if (card && card.supertype === 'Energy') score += 100
      if (score < bestScore) {
        bestScore = score
        best = option
      }
    }
    return best
  }

  // Effects that switch in an opponent's Benched Pokémon: take the easiest
  // Prize (lower HP, then Rule Box Pokémon first).
  if (text.includes('opponent') && /bench|switch in/.test(text) && pool.some((option) => option.target?.zone === 'bench')) {
    const foe = state.players[otherSide(side)]
    let best = pool[0]
    let bestScore = Infinity
    for (const option of pool) {
      if (option.target?.zone !== 'bench') continue
      const pokemon = foe.bench[option.target.index]
      if (!pokemon) continue
      const card = state.cards[pokemon.cardId]
      const score = pokemon.hp - (card && hasRuleBox(card) ? 30 : 0)
      if (score < bestScore) {
        bestScore = score
        best = option
      }
    }
    return best
  }

  // Explorer's Guidance: prefer Energy when the Active Pokémon needs it.
  if (text.includes("explorer's guidance") && pool.some((option) => option.kind === 'card' && option.cardId)) {
    const own = state.players[side]
    const energyShort = !own.active || own.active.energy.length < 2
    let best = pool[0]
    let bestScore = -Infinity
    for (const option of pool) {
      if (!option.cardId) continue
      const card = state.cards[option.cardId]
      if (!card) continue
      let score = autoCardScore(card)
      if (card.supertype === 'Energy' && energyShort) score += 6
      if (card.supertype === 'Trainer' && trainerKind(card) === 'Supporter' && state.flags.supporterUsed) score -= 4
      if (card.name === "Explorer's Guidance") score -= 2
      if (score > bestScore) {
        bestScore = score
        best = option
      }
    }
    return best
  }

  // Deck/hand searches: take the strongest card offered, but prefer a Basic
  // Pokémon that completes an evolution line already in hand over a duplicate.
  if (pool.some((option) => option.kind === 'card' && option.cardId) && /deck|choose|put.*hand|search/.test(text)) {
    const own = state.players[side]
    let best = pool[0]
    let bestScore = -Infinity
    for (const option of pool) {
      if (!option.cardId) continue
      const card = state.cards[option.cardId]
      if (!card) continue
      let score = autoCardScore(card)
      if (own.hand.some((hid) => state.cards[hid]?.name === card.name)) score -= 4
      if (isBasicPokemon(card) && own.hand.some((hid) => {
        const evo = state.cards[hid]
        return Boolean(evo && evo.supertype === 'Pokémon' && evo.evolvesFrom === card.name)
      })) score += 8
      if (score > bestScore) {
        bestScore = score
        best = option
      }
    }
    return best
  }

  // Energy Switch destination: prefer the attacker that gains the most from
  // one more Energy.
  if (text.includes('energy switch') && pool.some((option) => option.target)) {
    let best = pool[0]
    let bestScore = -Infinity
    for (const option of pool) {
      if (!option.target) continue
      const target = option.target
      const owner = state.players[side]
      const pokemon = target.zone === 'active' ? owner.active : owner.bench[target.index]
      if (!pokemon) continue
      const card = state.cards[pokemon.cardId]
      if (!card) continue
      const damage = Math.max(0, ...card.attacks.map((attack) => attack.baseDamage ?? 0))
      const score = damage + (target.zone === 'active' ? 30 : 0) - pokemon.energy.length * 10
      if (score > bestScore) {
        bestScore = score
        best = option
      }
    }
    return best
  }

  return pool[0]
}

/**
 * Ask a player to choose. The AI and auto-resolved test battles pick at once;
 * a live player's battle waits in `state.pending` until a `choose` action.
 */
function askChoice(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  options: BattleChoiceOption[],
  onChoose: (optionId: string) => void,
): void {
  if (options.length === 0) return
  if (side === 'opponent' || state.autoResolve) {
    onChoose(pickAutoOption(state, side, source, prompt, options).id)
    return
  }
  state.pending = {
    id: `choice-${++pendingSequence}`,
    side,
    source,
    prompt,
    options,
    resolve: (optionId) => {
      if (!options.some((option) => option.id === optionId)) throw new Error('that choice is not available')
      onChoose(optionId)
    },
  }
}

function askYesNo(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  onYes: () => void,
  onNo: () => void = () => {},
): void {
  askChoice(
    state,
    side,
    source,
    prompt,
    [
      { id: 'yes', label: 'Yes', kind: 'yes' },
      { id: 'no', label: 'No', kind: 'no' },
    ],
    (optionId) => (optionId === 'yes' ? onYes() : onNo()),
  )
}

function pokemonChoiceLabel(state: BattleState, pokemon: BattlePokemon, zoneLabel: string): string {
  const card = cardOf(state, pokemon)
  return `${card.name} — ${zoneLabel} · ${pokemon.hp}/${pokemon.maxHp} HP`
}

function ownPokemonOptions(
  state: BattleState,
  side: BattleSide,
  predicate: (pokemon: BattlePokemon) => boolean = () => true,
): { option: BattleChoiceOption; pokemon: BattlePokemon }[] {
  const player = state.players[side]
  const entries: { option: BattleChoiceOption; pokemon: BattlePokemon }[] = []
  if (player.active && predicate(player.active)) {
    entries.push({
      pokemon: player.active,
      option: {
        id: 'active',
        label: pokemonChoiceLabel(state, player.active, 'Active'),
        kind: 'target',
        cardId: player.active.cardId,
        target: { zone: 'active' },
      },
    })
  }
  player.bench.forEach((pokemon, index) => {
    if (!predicate(pokemon)) return
    entries.push({
      pokemon,
      option: {
        id: `bench-${index}`,
        label: pokemonChoiceLabel(state, pokemon, `Bench ${index + 1}`),
        kind: 'target',
        cardId: pokemon.cardId,
        target: { zone: 'bench', index },
      },
    })
  })
  return entries
}

function opponentPokemonOptions(
  state: BattleState,
  side: BattleSide,
  predicate: (pokemon: BattlePokemon) => boolean = () => true,
): { option: BattleChoiceOption; pokemon: BattlePokemon; target: BattleTarget }[] {
  const player = state.players[otherSide(side)]
  const entries: { option: BattleChoiceOption; pokemon: BattlePokemon; target: BattleTarget }[] = []
  if (player.active && predicate(player.active)) {
    entries.push({
      pokemon: player.active,
      target: { zone: 'active' },
      option: {
        id: 'active',
        label: pokemonChoiceLabel(state, player.active, 'Active'),
        kind: 'target',
        cardId: player.active.cardId,
        target: { zone: 'active' },
      },
    })
  }
  player.bench.forEach((pokemon, index) => {
    if (!predicate(pokemon)) return
    entries.push({
      pokemon,
      target: { zone: 'bench', index },
      option: {
        id: `bench-${index}`,
        label: pokemonChoiceLabel(state, pokemon, `Bench ${index + 1}`),
        kind: 'target',
        cardId: pokemon.cardId,
        target: { zone: 'bench', index },
      },
    })
  })
  return entries
}

function targetFromOptionId(optionId: string): BattleTarget | null {
  if (optionId === 'active') return { zone: 'active' }
  const match = /^bench-(\d+)$/.exec(optionId)
  return match ? { zone: 'bench', index: Number(match[1]) } : null
}

function chooseOwnPokemon(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  predicate: (pokemon: BattlePokemon) => boolean,
  onChoose: (pokemon: BattlePokemon | null) => void,
): void {
  const entries = ownPokemonOptions(state, side, predicate)
  if (entries.length === 0) {
    onChoose(null)
    return
  }
  if (entries.length === 1) {
    onChoose(entries[0].pokemon)
    return
  }
  askChoice(state, side, source, prompt, entries.map((entry) => entry.option), (optionId) => {
    const hit = entries.find((entry) => entry.option.id === optionId)
    if (hit) onChoose(hit.pokemon)
  })
}

function chooseOpponentPokemon(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  predicate: (pokemon: BattlePokemon) => boolean,
  onChoose: (pokemon: BattlePokemon) => void,
): void {
  const entries = opponentPokemonOptions(state, side, predicate)
  if (entries.length === 0) return
  if (entries.length === 1) {
    onChoose(entries[0].pokemon)
    return
  }
  askChoice(state, side, source, prompt, entries.map((entry) => entry.option), (optionId) => {
    const hit = entries.find((entry) => entry.option.id === optionId)
    if (hit) onChoose(hit.pokemon)
  })
}

function chooseHandCard(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  predicate: (card: BattleCard) => boolean,
  allowSkip: boolean,
  onChoose: (handIndex: number | null) => void,
): void {
  const player = state.players[side]
  const entries = player.hand
    .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
    .filter((entry): entry is { cardId: string; index: number; card: BattleCard } => Boolean(entry.card && predicate(entry.card)))
  const options: BattleChoiceOption[] = entries.map((entry) => ({
    id: `hand-${entry.index}`,
    label: `${entry.card.name}`,
    kind: 'card',
    cardId: entry.cardId,
  }))
  if (allowSkip && entries.length > 0) options.push({ id: 'skip', label: 'Done', kind: 'skip' })
  if (options.length === 0) {
    onChoose(null)
    return
  }
  askChoice(state, side, source, prompt, options, (optionId) => {
    if (optionId === 'skip') {
      onChoose(null)
      return
    }
    const index = Number(optionId.replace(/^hand-/, ''))
    onChoose(Number.isInteger(index) && player.hand[index] ? index : null)
  })
}

function chooseDeckCard(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  predicate: (card: BattleCard) => boolean,
  allowSkip: boolean,
  onChoose: (cardId: string | null) => void,
): void {
  const player = state.players[side]
  const entries = player.deck
    .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
    .filter((entry): entry is { cardId: string; index: number; card: BattleCard } => Boolean(entry.card && predicate(entry.card)))
  const options: BattleChoiceOption[] = entries.map((entry) => ({
    id: `deck-${entry.index}`,
    label: entry.card.name,
    kind: 'card',
    cardId: entry.cardId,
  }))
  if (allowSkip && options.length > 0) options.push({ id: 'skip', label: 'Done', kind: 'skip' })
  if (options.length === 0) {
    onChoose(null)
    return
  }
  askChoice(state, side, source, prompt, options, (optionId) => {
    if (optionId === 'skip') {
      onChoose(null)
      return
    }
    const index = Number(optionId.replace(/^deck-/, ''))
    if (!Number.isInteger(index) || !player.deck[index]) {
      onChoose(null)
      return
    }
    const [cardId] = player.deck.splice(index, 1)
    onChoose(cardId)
  })
}

function collectDeckCards(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  predicate: (card: BattleCard) => boolean,
  max: number,
  allowSkip: boolean,
  onDone: (cardIds: string[]) => void,
): void {
  const chosen: string[] = []
  const step = (): void => {
    if (chosen.length >= max) {
      onDone(chosen)
      return
    }
    const player = state.players[side]
    const matching = player.deck.some((id) => state.cards[id] && predicate(state.cards[id]))
    if (!matching) {
      onDone(chosen)
      return
    }
    if (chosen.length === 0 && !allowSkip) {
      chooseDeckCard(state, side, source, prompt, predicate, false, (cardId) => {
        if (!cardId) {
          onDone(chosen)
          return
        }
        chosen.push(cardId)
        step()
      })
      return
    }
    // chooseDeckCard removes the card; show Done alongside the options so
    // "up to N" can end early.
    const current = chosen.length
    const optionsPlayer = state.players[side]
    const entries = optionsPlayer.deck
      .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
      .filter((entry): entry is { cardId: string; index: number; card: BattleCard } => Boolean(entry.card && predicate(entry.card)))
    const options: BattleChoiceOption[] = entries.map((entry) => ({
      id: `deck-${entry.index}`,
      label: entry.card.name,
      kind: 'card',
      cardId: entry.cardId,
    }))
    if (allowSkip) options.push({ id: 'skip', label: current > 0 ? 'Done' : 'Skip', kind: 'skip' })
    askChoice(state, side, source, prompt, options, (optionId) => {
      if (optionId === 'skip') {
        onDone(chosen)
        return
      }
      const index = Number(optionId.replace(/^deck-/, ''))
      if (!Number.isInteger(index) || !optionsPlayer.deck[index]) {
        onDone(chosen)
        return
      }
      const [cardId] = optionsPlayer.deck.splice(index, 1)
      chosen.push(cardId)
      step()
    })
  }
  step()
}

function collectDiscardCards(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  predicate: (card: BattleCard) => boolean,
  max: number,
  allowSkip: boolean,
  onDone: (cardIds: string[]) => void,
): void {
  const chosen: string[] = []
  const step = (): void => {
    if (chosen.length >= max) {
      onDone(chosen)
      return
    }
    const player = state.players[side]
    const entries = player.discard
      .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
      .filter((entry): entry is { cardId: string; index: number; card: BattleCard } => Boolean(entry.card && predicate(entry.card)))
    if (entries.length === 0) {
      onDone(chosen)
      return
    }
    const options: BattleChoiceOption[] = entries.map((entry) => ({
      id: `discard-${entry.index}`,
      label: entry.card.name,
      kind: 'card',
      cardId: entry.cardId,
    }))
    if (allowSkip) options.push({ id: 'skip', label: chosen.length > 0 ? 'Done' : 'Skip', kind: 'skip' })
    askChoice(state, side, source, prompt, options, (optionId) => {
      if (optionId === 'skip') {
        onDone(chosen)
        return
      }
      const index = Number(optionId.replace(/^discard-/, ''))
      if (!Number.isInteger(index) || !player.discard[index]) {
        onDone(chosen)
        return
      }
      const [cardId] = player.discard.splice(index, 1)
      chosen.push(cardId)
      step()
    })
  }
  step()
}

function chooseEnergyFromPokemon(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  pokemon: BattlePokemon,
  predicate: (card: BattleCard) => boolean,
  onChoose: (energyIndex: number) => void,
): void {
  const entries = pokemon.energy
    .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
    .filter((entry): entry is { cardId: string; index: number; card: BattleCard } => Boolean(entry.card && predicate(entry.card)))
  if (entries.length === 0) return
  if (entries.length === 1) {
    onChoose(entries[0].index)
    return
  }
  const options: BattleChoiceOption[] = entries.map((entry) => ({
    id: `energy-${entry.index}`,
    label: `${entry.card.name}`,
    kind: 'energy',
    cardId: entry.cardId,
  }))
  askChoice(state, side, source, prompt, options, (optionId) => {
    const index = Number(optionId.replace(/^energy-/, ''))
    if (Number.isInteger(index)) onChoose(index)
  })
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
  // Any printed rule that shuts Abilities off (Klefki, Garbodor, Glaceon,
  // Path to the Peak, tools and similar cards) is read from its own text.
  for (const sourceSide of SIDES) {
    for (const source of allPokemon(state.players[sourceSide])) {
      const sourceCard = ensureCardInState(state, source.cardId)
      if (!sourceCard) continue
      for (const ability of sourceCard.abilities) {
        const t = normalizeRuleText(ability.effect).toLowerCase()
        if (!/(?:has no abilities|have no abilities|can't use abilities|abilities? (?:of .*?)?(?:don't|doesn't) work|abilities are (?:shut off|ignored)|no pok[eé]mon in play has (?:an )?ability|pok[eé]mon in play have no abilities)/i.test(t)) continue
        if (/as long as this pok[eé]mon is your active|this pok[eé]mon is your active/.test(t) && state.players[sourceSide].active !== source) continue
        if (/your opponent's/.test(t) && sourceSide === side) continue
        if (/your pok[eé]mon/.test(t) && !/opponent|both|each|all/.test(t) && sourceSide !== side) continue
        if (/basic pok[eé]mon/.test(t) && stageOf(card) !== 'Basic') continue
        if (/rule box|pok[eé]mon-ex|pok[eé]mon ex|pok[eé]mon v\b|pok[eé]mon vmax|pok[eé]mon vstar|pok[eé]mon gx/i.test(t) && !hasRuleBox(card)) continue
        if (/this pok[eé]mon has no abilities/.test(t) && source !== pokemon) continue
        if (source === pokemon && hasAbilityName(state, pokemon, 'Mischievous Lock')) continue
        return true
      }
    }
  }
  if (!toolsSuppressed(state)) {
    for (const toolId of pokemon.tools) {
      const tool = state.cards[toolId]
      const t = normalizeRuleText(tool?.effect ?? '').toLowerCase()
      if (/the pok[eé]mon this card is attached to has no abilities|this pok[eé]mon has no abilities|can't use abilities/i.test(t)) return true
    }
  }
  if (state.stadium) {
    const st = normalizeRuleText(state.cards[state.stadium.cardId]?.effect ?? '').toLowerCase()
    if (/abilities of (?:each|all|both).*?(?:don't|doesn't) work|no pok[eé]mon in play has (?:an )?ability|pok[eé]mon in play have no abilities/i.test(st)) {
      if (!/basic pok[eé]mon/.test(st) || stageOf(card) === 'Basic') return true
    }
    if (/with a rule box[^.]*have no abilities|pok[eé]mon with a rule box[^.]*have no abilities/i.test(st) && hasRuleBox(card)) return true
    if (/each pok[eé]mon[^.]*have no abilities/i.test(st)) return true
  }
  return false
}

function activeAbility(state: BattleState, side: BattleSide, name: string): BattlePokemon | null {
  const player = state.players[side]
  for (const pokemon of allPokemon(player)) {
    if (hasAbilityName(state, pokemon, name) && !abilitySuppressed(state, side, pokemon)) return pokemon
  }
  return null
}

function toolsSuppressed(state: BattleState): boolean {
  if (!state.stadium) return false
  const stadium = state.cards[state.stadium.cardId]
  if (!stadium) return false
  if (stadium.name === 'Jamming Tower') return true
  const t = normalizeRuleText(stadium.effect ?? '').toLowerCase()
  return /pok[eé]mon tools? (?:in play )?(?:have no effect|don't work|do not work)|effects? of pok[eé]mon tools? (?:in play )?(?:do not|don't) work|ignore (?:all )?pok[eé]mon tools/i.test(t)
}

function hasTool(state: BattleState, pokemon: BattlePokemon, cardId: string): boolean {
  return !toolsSuppressed(state) && pokemon.tools.includes(cardId)
}

function hasToolNamed(state: BattleState, pokemon: BattlePokemon, name: string): boolean {
  if (toolsSuppressed(state)) return false
  return pokemon.tools.some((id) => state.cards[id]?.name === name)
}

function hpBonusQualifierMatches(text: string, holderCard: BattleCard): boolean {
  const t = normalizeRuleText(text).toLowerCase()
  if (/\bbasic pok[eé]mon\b/.test(t) && !isBasicPokemon(holderCard)) return false
  if (/\bstage 1\b/.test(t) && stageOf(holderCard) !== 'Stage1') return false
  if (/\bstage 2\b/.test(t) && stageOf(holderCard) !== 'Stage2') return false
  if (/evolution pok[eé]mon|evolved pok[eé]mon/.test(t) && !isEvolutionCard(holderCard)) return false
  if (/\bancient\b/.test(t) && !holderCard.subtypes.some((s) => /^Ancient$/i.test(s))) return false
  if (/\bfuture\b/.test(t) && !holderCard.subtypes.some((s) => /^Future$/i.test(s))) return false
  if (/\btera\b/.test(t) && !isTeraPokemon(holderCard)) return false
  if (/single strike/.test(t) && !holderCard.subtypes.some((s) => /^Single Strike$/i.test(s))) return false
  if (/rapid strike/.test(t) && !holderCard.subtypes.some((s) => /^Rapid Strike$/i.test(s))) return false
  if (/fusion strike/.test(t) && !holderCard.subtypes.some((s) => /^Fusion Strike$/i.test(s))) return false
  if (/ultra beast/.test(t) && !holderCard.subtypes.some((s) => /^Ultra Beast$/i.test(s))) return false
  if (/team rocket/.test(t) && !holderCard.name.toLowerCase().includes("team rocket")) return false
  if (/\bn's\b/.test(t) && !holderCard.name.toLowerCase().startsWith("n's")) return false
  if (/cynthia's/.test(t) && !holderCard.name.toLowerCase().startsWith("cynthia's")) return false
  if (/ethan's/.test(t) && !holderCard.name.toLowerCase().startsWith("ethan's")) return false
  if (/pok[eé]mon[ -]?ex\b/.test(t) && !(isPokemonEx(holderCard) || holderCard.subtypes.some((s) => /^ex$/i.test(s)))) return false
  if (/pok[eé]mon vmax\b/.test(t) && !holderCard.subtypes.some((s) => /^VMAX$/i.test(s))) return false
  if (/pok[eé]mon vstar\b/.test(t) && !holderCard.subtypes.some((s) => /^VSTAR$/i.test(s))) return false
  if (/pok[eé]mon v\b/.test(t) && !holderCard.subtypes.some((s) => /^V$/i.test(s))) return false
  if (/pok[eé]mon[ -]?gx\b/.test(t) && !holderCard.subtypes.some((s) => /^GX$/i.test(s))) return false
  const typeMatch = /\{?(grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy|dragon|colorless)\}? pok[eé]mon/i.exec(t)
  if (typeMatch) {
    const type = typeMatch[1][0].toUpperCase() + typeMatch[1].slice(1)
    if (!holderCard.types.some((x) => x.toLowerCase() === type.toLowerCase())) return false
  }
  return true
}

function toolHpBonus(state: BattleState, toolId: string, holderCard: BattleCard): number {
  if (toolsSuppressed(state)) return 0
  const tool = state.cards[toolId]
  if (!tool) return 0
  const text = normalizeRuleText(tool.effect ?? '')
  const match = /(?:gets|has) \+(\d+) hp|\+(\d+) hp/i.exec(text)
  if (!match) return 0
  if (!hpBonusQualifierMatches(text, holderCard)) return 0
  return Number(match[1] ?? match[2] ?? 0)
}

function attachedToolHpBonus(state: BattleState, pokemon: BattlePokemon, holderCard: BattleCard): number {
  return pokemon.tools.reduce((sum, toolId) => sum + toolHpBonus(state, toolId, holderCard), 0)
}

function effectiveRetreatCost(state: BattleState, side: BattleSide, pokemon: BattlePokemon): number {
  const card = cardOf(state, pokemon)
  let cost = card.retreat ?? 0
  if (isFossilCard(card)) return 0
  if (isBasicPokemon(card) && allPokemon(state.players[side]).some((p) => hasAbilityName(state, p, 'Skyliner') && !abilitySuppressed(state, side, p))) cost = 0
  for (const entry of passiveRuleTexts(state)) {
    const t = entry.text.toLowerCase()
    if (!/retreat cost|retreats? (?:cost|for free)|has no retreat cost|can't retreat/.test(t)) continue
    const holder = entry.pokemon
    if (holder) {
      if (entry.tool && holder !== pokemon) continue
      const activeOnly = /as long as this pok[eé]mon is your active|this pok[eé]mon is your active/.test(t)
      if (activeOnly && state.players[entry.side].active !== holder) continue
      if (holder !== pokemon && !/each of your pok[eé]mon|your pok[eé]mon in play|each [a-z]+ pok[eé]mon|both yours and your opponent|each pok[eé]mon in play/i.test(t)) continue
      if (holder !== pokemon && !holderMatchesRuleText(state, side, pokemon, t) && !/each of your pok[eé]mon|your pok[eé]mon in play|each [a-z]+ pok[eé]mon|both yours and your opponent|each pok[eé]mon in play/i.test(t)) continue
    } else if (!entry.stadium) continue
    const fewerSymbols = /(?:\{colorless\})+ less/.test(t) ? (t.match(/\{colorless\}/g)?.length ?? 0) : 0
    if (fewerSymbols > 0) { cost = Math.max(0, cost - fewerSymbols); continue }
    const less = /retreat cost[^.]*?(?:is )?(\d+) less|retreat cost is (\d+) less|retreat cost[^.]*?1 less/i.exec(t)
    const lessMatch = /(\d+) less/.exec(t)
    if (less) {
      const amount = Number(less[1] ?? less[2] ?? lessMatch?.[1] ?? (/1 less/.test(t) ? 1 : 0))
      if (amount > 0) cost = Math.max(0, cost - amount)
    }
    const more = /retreat cost[^.]*?(\d+) more|\+(\d+) to (?:its|the) retreat cost/i.exec(t)
    if (more) cost += Number(more[1] ?? more[2])
    if (/has no retreat cost|retreat cost is 0|doesn't have a retreat cost|retreats? for (?:0|free)/.test(t)) cost = 0
  }
  if (state.stadium?.cardId === 'sv1-167' && isBasicPokemon(card)) cost = Math.max(0, cost - 1)
  const foe = state.players[otherSide(side)]
  if (foe.active && hasAbilityName(state, foe.active, 'Trap Territory') && !abilitySuppressed(state, otherSide(side), foe.active)) cost += 1
  if (hasToolNamed(state, pokemon, 'Gravity Gemstone')) cost += 1
  if (foe.active && foe.active !== pokemon && hasToolNamed(state, foe.active, 'Gravity Gemstone')) cost += 1
  return cost
}

function foeHasNoWeakness(state: BattleState, side: BattleSide): boolean {
  const player = state.players[side]
  if (allPokemon(player).some((pokemon) => hasAbilityName(state, pokemon, 'Blooming Garden') && !abilitySuppressed(state, side, pokemon))) return true
  for (const entry of passiveRuleTexts(state)) {
    const t = entry.text.toLowerCase()
    if (!/has no weakness|have no weakness|weakness[^.]*?is (?:now )?none|ignore weakness/i.test(t)) continue
    if (entry.stadium) return true
    if (entry.pokemon) {
      if (/each of your pok[eé]mon|your pok[eé]mon in play|each [a-z]+ pok[eé]mon|all of your pok[eé]mon|both yours and your opponent|each pok[eé]mon in play/i.test(t)) {
        if (entry.side === side || /both|each player/.test(t)) return true
      }
      if (entry.pokemon === player.active || player.bench.includes(entry.pokemon)) return true
    }
  }
  return false
}

function foeHasNoResistance(state: BattleState, side: BattleSide): boolean {
  const player = state.players[side]
  for (const entry of passiveRuleTexts(state)) {
    const t = entry.text.toLowerCase()
    if (!/has no resistance|ignore resistance/i.test(t)) continue
    if (entry.stadium) return true
    if (entry.pokemon) {
      if (/each of your pok[eé]mon|your pok[eé]mon in play|each [a-z]+ pok[eé]mon|all of your pok[eé]mon|both yours and your opponent|each pok[eé]mon in play/i.test(t)) {
        if (entry.side === side || /both|each player/.test(t)) return true
      }
      if (player.active === entry.pokemon || player.bench.includes(entry.pokemon)) return true
    }
  }
  return false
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

function discardBenchPokemon(state: BattleState, side: BattleSide, benchIndex: number): void {
  const player = state.players[side]
  const [discarded] = player.bench.splice(benchIndex, 1)
  if (!discarded) return
  const card = cardOf(state, discarded)
  player.discard.push(discarded.cardId, ...discarded.under, ...discarded.energy, ...discarded.tools)
  log(state, side, 'discard-bench', { cardId: discarded.cardId, name: card.name })
}

function enforceBenchLimits(state: BattleState, options?: { forcedLimit?: number; order?: BattleSide[] }): void {
  if (state.finished || state.pending) return
  const order = options?.order ?? (['player', 'opponent'] as BattleSide[])
  const step = (): void => {
    if (state.finished) return
    for (const side of order) {
      const player = state.players[side]
      const limit = options?.forcedLimit ?? benchLimit(state, side)
      if (player.bench.length <= limit) continue
      const extra = player.bench.length - limit
      const choices: BattleChoiceOption[] = player.bench.map((pokemon, index) => ({
        id: `bench-${index}`,
        label: pokemonChoiceLabel(state, pokemon, `Bench ${index + 1}`),
        kind: 'target',
        cardId: pokemon.cardId,
        target: { zone: 'bench', index },
      }))
      askChoice(
        state,
        side,
        'Area Zero Underdepths',
        `Area Zero Underdepths: discard ${extra} Benched Pokémon${extra === 1 ? '' : 's'} until you have ${limit}`,
        choices,
        (optionId) => {
          const target = targetFromOptionId(optionId)
          if (target?.zone === 'bench') discardBenchPokemon(state, side, target.index)
          step()
        },
      )
      return
    }
  }
  step()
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
      if (player.bench.length < benchLimit(state, side)) {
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
  if (attached > 0)     log(state, side, 'attach-search', { target: target.cardId, count: attached, energyType: type ?? null })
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
  if (attached > 0) log(state, side, 'attach-discard', { target: target.cardId, count: attached, energyType: type ?? null })
  return attached
}

function removeAttachedEnergy(
  state: BattleState,
  side: BattleSide,
  pokemon: BattlePokemon,
  index: number,
  destination: 'discard' | 'hand' | 'deck' = 'discard',
): string | null {
  const id = pokemon.energy[index]
  if (!id) return null
  const card = state.cards[id]
  const holder = cardOf(state, pokemon)
  pokemon.energy.splice(index, 1)
  if (card?.name === 'Growing Grass Energy' && holder.types.includes('Grass')) {
    pokemon.maxHp = Math.max(0, pokemon.maxHp - 20)
    pokemon.hp = Math.max(0, pokemon.hp - 20)
    log(state, side, 'energy-hp', { pokemon: pokemon.cardId, delta: -20 })
  }
  if (destination === 'discard') state.players[side].discard.push(id)
  return id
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
    removeAttachedEnergy(state, side, pokemon, i, 'discard')
    discarded++
  }
  if (discarded > 0) log(state, side, 'discard-energy', { pokemon: pokemon.cardId, count: discarded, energyType: type ?? null })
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
  clearActiveConditions(state, side, outgoing, reason)
  player.active = incoming
  player.bench.push(outgoing)
  log(state, side, 'switch', { from: outgoing.cardId, to: incoming.cardId, reason })
  triggerOnEnterActiveAbility(state, side, incoming)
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
  else if (condition === 'Confused') {
    pokemon.status.confused = true
    pokemon.status.confusionCounters = 3
  }
}

function hasAnySpecialCondition(pokemon: BattlePokemon): boolean {
  const status = pokemon.status
  return status.poisoned || status.burned || status.asleep || status.paralyzed || status.confused
}

function battleCardInState(state: BattleState, cardId: string): BattleCard | null {
  return state.cards[cardId] ?? loadBattleCard(cardId)
}

function hasEnergyNamed(state: BattleState, pokemon: BattlePokemon, name: string): boolean {
  return pokemon.energy.some((id) => battleCardInState(state, id)?.name === name)
}

function extraEnergyBeyondCost(attacker: BattlePokemon, attack: BattleAttack): number {
  return Math.max(0, attacker.energy.length - attack.cost.length)
}

function cardHasPokePower(card: BattleCard): boolean {
  return card.abilities.some((ability) => /pok[eé][- ]?power/i.test(ability.type) || /pok[eé][- ]?power/i.test(ability.name))
}

/**
 * Evaluate the condition of an "instead" damage-counter clause. Returns null
 * when the clause uses a condition this engine cannot check.
 */
function counterInsteadConditionMet(
  state: BattleState,
  side: BattleSide,
  attacker: BattlePokemon,
  defender: BattlePokemon,
  target: BattlePokemon | null,
  condition: string,
  attack: BattleAttack,
): boolean | null {
  const text = condition.toLowerCase().replace(/[’]/g, "'")
  const foe = state.players[otherSide(side)]
  if (/defending pok[eé]mon already has any damage counters/.test(text)) return damageCounters(defender) > 0
  if (/defending pok[eé]mon is pok[eé]mon-ex/.test(text)) {
    const card = cardOf(state, defender)
    return isPokemonEx(card) || card.subtypes.some((subtype) => /^ex$/i.test(subtype)) || /-ex$/i.test(card.name)
  }
  if (/that pok[eé]mon already has any damage counters/.test(text)) {
    const chosen = target ?? defender
    return damageCounters(chosen) > 0
  }
  if (/that pok[eé]mon has any pok[eé][- ]?powers?/.test(text)) {
    const chosen = target ?? defender
    return cardHasPokePower(cardOf(state, chosen))
  }
  if (/that pok[eé]mon has δ on its card/.test(text)) {
    const chosen = target ?? defender
    return cardOf(state, chosen).name.includes('δ')
  }
  if (/has any react energy cards attached/.test(text)) return hasEnergyNamed(state, attacker, 'React Energy')
  if (/opponent has exactly (\d+) prize cards? remaining/.test(text)) {
    const count = Number(/exactly (\d+) prize cards? remaining/.exec(text)![1])
    return foe.prizes.length === count
  }
  if (/opponent has only 1 prize card left/.test(text)) {
    if (foe.prizes.length !== 1) return false
    if (/only pok[eé]mon you have in play/.test(text)) return allPokemon(state.players[side]).length === 1
    return true
  }
  if (/played acerola's premonition from your hand during this turn/.test(text)) {
    return (state.flags.playedSupporterName ?? '').replace(/[’]/g, "'") === "Acerola's Premonition"
  }
  if (/extra energy attached/.test(text)) {
    const count = /at least (\d+) extra energy/.exec(text)
    if (!count) return null
    return extraEnergyBeyondCost(attacker, attack) >= Number(count[1])
  }
  return null
}

function poisonCounterCountForAttack(
  state: BattleState,
  attacker: BattlePokemon,
  text: string,
  attack: BattleAttack,
): number | null {
  const match = /(?:put|puts|place) (\d+) damage counters[^.]*?instead of 1/i.exec(text)
  if (!match) return null
  const count = Number(match[1])
  const evolution = /If this Pokémon evolved from ([^.]+?) during this turn,/.exec(text)
  if (evolution) {
    const from = evolution[1].trim().toLowerCase()
    const attackerCard = cardOf(state, attacker)
    return attacker.evolvedTurn === state.turn && (attackerCard.evolvesFrom ?? '').toLowerCase() === from ? count : 1
  }
  const extra = /If this Pokémon has at least (\d+) extra Energy attached/i.exec(text)
  if (extra) return extraEnergyBeyondCost(attacker, attack) >= Number(extra[1]) ? count : 1
  return count
}

function scheduleDelayedCounters(
  state: BattleState,
  side: BattleSide,
  targetSide: BattleSide,
  target: BattlePokemon,
  counters: number,
  source: string,
): void {
  if (!state.delayedEffects) state.delayedEffects = []
  state.delayedEffects.push({
    side,
    targetSide,
    targetInstanceId: target.instanceId,
    targetCardId: target.cardId,
    counters,
    source,
    triggerTurn: state.turn + 1,
  })
  log(state, side, 'delayed-counters', { target: target.cardId, counters, source, targetTurn: state.turn + 1 })
}

function applyDelayedCountersAtTurnEnd(state: BattleState, endingSide: BattleSide): void {
  const pending = state.delayedEffects
  if (!pending || pending.length === 0) return
  const due = pending.filter((effect) => effect.targetSide === endingSide && effect.triggerTurn === state.turn)
  if (due.length === 0) return
  state.delayedEffects = pending.filter((effect) => !due.includes(effect))
  for (const effect of due) {
    const target = allPokemon(state.players[effect.targetSide]).find((p) => p.instanceId === effect.targetInstanceId)
    if (!target) continue
    placeDamageCountersOn(state, effect.side, target, effect.counters, effect.source)
    resolveKnockouts(state, false)
    if (state.finished) break
  }
}

function preventsAttackEffects(state: BattleState, pokemon: BattlePokemon): boolean {
  if (hasSpecialEnergy(state, pokemon, 'Mist Energy')) return true
  const ownerSide: BattleSide | null = state.players.player.active === pokemon || state.players.player.bench.includes(pokemon)
    ? 'player'
    : state.players.opponent.active === pokemon || state.players.opponent.bench.includes(pokemon)
      ? 'opponent'
      : null
  if (!ownerSide) return false
  for (const effect of activeTurnEffects(state)) {
    if (effect.kind !== 'prevent-effects') continue
    if (effect.targetInstanceId && effect.targetInstanceId !== pokemon.instanceId) continue
    if (!effect.targetInstanceId && effect.side !== ownerSide && effect.targetSide !== ownerSide) continue
    if (effect.targetSide && effect.targetSide !== ownerSide) continue
    return true
  }
  for (const entry of passiveRuleTexts(state)) {
    const t = entry.text.toLowerCase()
    if (!/prevent all effects of attacks(?:, including damage)?(?:, except damage)?/i.test(t)) continue
    if (passiveEntryAffectsPokemon(state, entry, pokemon, ownerSide)) return true
  }
  return false
}

function logAttackEffectPrevented(state: BattleState, side: BattleSide, pokemon: BattlePokemon, attackName: string): void {
  log(state, side, 'attack-effect-prevented', { source: 'Mist Energy', target: pokemon.cardId, attack: attackName })
}

function hasFullHpKnockoutPrevention(state: BattleState, side: BattleSide, pokemon: BattlePokemon): boolean {
  const card = cardOf(state, pokemon)
  if (!abilitySuppressed(state, side, pokemon)) {
    for (const ability of card.abilities) {
      if (ability.name === 'Sturdy' || /full hp and would be knocked out/i.test(normalizeRuleText(ability.effect))) return true
    }
  }
  if (!toolsSuppressed(state)) {
    for (const toolId of pokemon.tools) {
      const tool = state.cards[toolId]
      if (/full hp and would be knocked out/i.test(normalizeRuleText(tool?.effect ?? ''))) return true
    }
  }
  return false
}

function canBeAffectedByCondition(state: BattleState, side: BattleSide, pokemon: BattlePokemon, condition: string): boolean {
  const holderCard = cardOf(state, pokemon)
  if (isFossilCard(holderCard)) return false
  if (condition === 'Burned' && hasAbilityName(state, pokemon, 'Well-Baked Body') && !abilitySuppressed(state, side, pokemon)) return false
  if (condition === 'Paralyzed' && hasAbilityName(state, pokemon, 'Electricity Pouches') && !abilitySuppressed(state, side, pokemon)) return false
  if (holderCard.types.includes('Water') && hasSpecialEnergy(state, pokemon, 'Bubbly Water Energy')) return false
  if (preventsAttackEffects(state, pokemon)) return false
  for (const effect of activeTurnEffects(state)) {
    if (effect.kind !== 'status-immune') continue
    if (effect.targetInstanceId && effect.targetInstanceId !== pokemon.instanceId) continue
    if (!effect.targetInstanceId && effect.side !== side && effect.targetSide !== side) continue
    if (effect.targetSide && effect.targetSide !== side) continue
    return false
  }
  for (const entry of passiveRuleTexts(state)) {
    const t = entry.text.toLowerCase()
    if (!/can't be affected by (?:any )?special conditions|cannot be affected by (?:any )?special conditions|prevent all special conditions|has no special conditions|isn't affected by special conditions|can't become (?:asleep|burned|confused|paralyzed|poisoned)|cannot be (?:asleep|burned|confused|paralyzed|poisoned)/i.test(t)) continue
    if (entry.pokemon && entry.pokemon !== pokemon) {
      if (!/each of your pok[eé]mon|your pok[eé]mon in play|each [a-z]+ pok[eé]mon|both yours and your opponent|each pok[eé]mon in play/i.test(t)) continue
      if (/your opponent's/.test(t) && entry.side !== side) continue
      if (/your pok[eé]mon/.test(t) && entry.side !== side) continue
      const specific = new RegExp(`can't (?:be|become) ${condition}|cannot (?:be|become) ${condition}`, 'i').test(t)
      const allTypes = /special conditions/i.test(t)
      if (!specific && !allTypes) continue
    } else if (entry.pokemon === pokemon) {
      const specific = new RegExp(`can't (?:be|become) ${condition}|cannot (?:be|become) ${condition}`, 'i').test(t)
      const allTypes = /special conditions/i.test(t)
      if (!specific && !allTypes) continue
    } else if (entry.stadium) {
      if (/your opponent's|your pok[eé]mon/.test(t) && entry.side !== side) continue
      if (!new RegExp(`can't (?:be|become) ${condition}|cannot (?:be|become) ${condition}|special conditions`, 'i').test(t)) continue
    } else continue
    if (t.includes(`${condition.toLowerCase()}`) || /special conditions|any special condition/i.test(t)) return false
  }
  return true
}

function clearActiveConditions(state: BattleState, side: BattleSide, pokemon: BattlePokemon, reason: string): void {
  const status = pokemon.status
  if (!status.poisoned && !status.burned && !status.asleep && !status.paralyzed && !status.confused) return
  pokemon.status = emptyStatus()
  log(state, side, 'condition-cure', { pokemon: pokemon.cardId, condition: 'All', reason })
}

function triggerOnBenchAbility(state: BattleState, side: BattleSide, pokemon: BattlePokemon): void {
  if (abilitySuppressed(state, side, pokemon)) return
  if (hasAbilityName(state, pokemon, 'Flying Entry')) {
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
  const card = ensureCardInState(state, pokemon.cardId)
  if (!card) return
  for (const ability of card.abilities) {
    const text = normalizeRuleText(ability.effect)
    if (!/^(?:(?:When|Whenever) you play (?:this Pok[eé]mon|this card) from your hand (?:onto|to) your Bench|^When you play this Pok[eé]mon from your hand to your Bench|^Once during your turn,?\s*when you play (?:this Pok[eé]mon|this card) from your hand (?:onto|to) your Bench)/i.test(text)) continue
    if (ability.name === 'Flying Entry') continue
    runEffectText(state, side, text, { source: ability.name, ability: true, pokemon, done: () => resolveKnockouts(state, false) })
  }
}

function triggerOnEnterActiveAbility(state: BattleState, side: BattleSide, pokemon: BattlePokemon): void {
  if (abilitySuppressed(state, side, pokemon)) return
  const card = ensureCardInState(state, pokemon.cardId)
  if (!card) return
  for (const ability of card.abilities) {
    const text = normalizeRuleText(ability.effect)
    if (!/^(?:When|Whenever) you play this Pok[eé]mon from your hand to the Active Spot|^When this Pok[eé]mon is (?:moved|switched) (?:in |from your Bench )?to the Active Spot|^Whenever this Pok[eé]mon moves from your Bench to the Active Spot/i.test(text)) continue
    runEffectText(state, side, text, { source: ability.name, ability: true, pokemon, done: () => resolveKnockouts(state, false) })
  }
}

function triggerOnKnockedOutAbility(state: BattleState, ownerSide: BattleSide, knocked: BattlePokemon): void {
  const card = ensureCardInState(state, knocked.cardId)
  if (!card) return
  if (!abilitySuppressed(state, ownerSide, knocked)) {
    for (const ability of card.abilities) {
      const text = normalizeRuleText(ability.effect)
      if (!/(?:is|would be) Knocked Out|^When this Pok[eé]mon is Knocked Out|^If this Pok[eé]mon is Knocked Out/i.test(text)) continue
      if (/as long as|while this pok[eé]mon is in play/i.test(text)) continue
      runEffectText(state, ownerSide, text, { source: ability.name, ability: true, pokemon: knocked, done: () => {} })
      log(state, ownerSide, 'ability-trigger', { name: ability.name, target: knocked.cardId, trigger: 'knockout' })
    }
  }
  if (!toolsSuppressed(state)) {
    for (const toolId of knocked.tools) {
      const tool = state.cards[toolId]
      const text = normalizeRuleText(tool?.effect ?? '')
      if (!/(?:is|would be) Knocked Out/i.test(text) || /as long as|while/i.test(text)) continue
      runEffectText(state, ownerSide, text, { source: tool?.name ?? 'Tool', trainer: true, pokemon: knocked, done: () => {} })
      log(state, ownerSide, 'tool-trigger', { name: tool?.name ?? toolId, target: knocked.cardId, trigger: 'knockout' })
    }
  }
}

function triggerOnDamagedByAttack(state: BattleState, ownerSide: BattleSide, defender: BattlePokemon, attacker: BattlePokemon): void {
  const card = ensureCardInState(state, defender.cardId)
  const attackerSide = otherSide(ownerSide)
  if (card && !abilitySuppressed(state, ownerSide, defender)) {
    for (const ability of card.abilities) {
      const text = normalizeRuleText(ability.effect)
      if (!/(?:is|was) damaged by an attack|damaged by an attack (?:used by|from)/i.test(text)) continue
      if (/as long as|while this pok[eé]mon is in play/i.test(text)) continue
      runEffectText(state, ownerSide, text, { source: ability.name, ability: true, pokemon: defender, done: () => {} })
      log(state, ownerSide, 'ability-trigger', { name: ability.name, target: defender.cardId, trigger: 'damaged' })
    }
  }
  if (!toolsSuppressed(state)) {
    for (const toolId of defender.tools) {
      const tool = state.cards[toolId]
      const text = normalizeRuleText(tool?.effect ?? '')
      if (!/(?:is|was) damaged by an attack/i.test(text)) continue
      if (/as long as|while/i.test(text)) continue
      runEffectText(state, ownerSide, text, { source: tool?.name ?? 'Tool', trainer: true, pokemon: defender, done: () => {} })
      log(state, ownerSide, 'tool-trigger', { name: tool?.name ?? toolId, target: defender.cardId, trigger: 'damaged' })
    }
  }
  void attackerSide
  void attacker
}

function triggerEndTurnAbilities(state: BattleState, side: BattleSide): void {
  for (const pokemon of allPokemon(state.players[side])) {
    if (abilitySuppressed(state, side, pokemon)) continue
    const card = ensureCardInState(state, pokemon.cardId)
    if (!card) continue
    for (const ability of card.abilities) {
      const text = normalizeRuleText(ability.effect)
      if (!/^At the end of (?:your|each) turn|^At the end of your opponent's turn/i.test(text)) continue
      if (/^At the end of your opponent's turn/.test(text) && state.current === side && false) continue
      runEffectText(state, side, text, { source: ability.name, ability: true, pokemon, done: () => {} })
      log(state, side, 'ability-trigger', { name: ability.name, target: pokemon.cardId, trigger: 'end-turn' })
    }
  }
}

function triggerBetweenTurnsAbilities(state: BattleState): void {
  for (const side of SIDES) {
    for (const pokemon of allPokemon(state.players[side])) {
      if (abilitySuppressed(state, side, pokemon)) continue
      const card = ensureCardInState(state, pokemon.cardId)
      if (!card) continue
      for (const ability of card.abilities) {
        const text = normalizeRuleText(ability.effect)
        if (!/^Between turns/i.test(text)) continue
        runEffectText(state, side, text, { source: ability.name, ability: true, pokemon, done: () => {} })
        log(state, side, 'ability-trigger', { name: ability.name, target: pokemon.cardId, trigger: 'between-turns' })
      }
    }
  }
}

function triggerOnEvolveAbility(state: BattleState, side: BattleSide, pokemon: BattlePokemon): void {
  if (abilitySuppressed(state, side, pokemon)) return
  const evolveTexts: { name: string; text: string }[] = []
  const card = ensureCardInState(state, pokemon.cardId)
  if (card) {
    for (const ability of card.abilities) {
      const text = normalizeRuleText(ability.effect)
      if (/^(?:(?:When|Whenever) you play this Pok[eé]mon from your hand to evolve|^When you evolve this Pok[eé]mon|^Once during your turn,?\s*when you play this Pok[eé]mon from your hand to evolve)/i.test(text)) evolveTexts.push({ name: ability.name, text })
    }
  }
  if (hasAbilityName(state, pokemon, 'Enriching Oil')) {
    const own = allPokemon(state.players[side]).filter((p) => p.hp < p.maxHp).sort((a, b) => a.hp - b.hp)
    if (own[0]) {
      const healed = healPokemon(own[0], own[0].maxHp)
      log(state, side, 'ability-heal', { source: 'Enriching Oil', target: own[0].cardId, amount: healed })
    }
  }
  if (hasAbilityName(state, pokemon, 'Psychic Draw')) {
    drawCards(state, side, 2)
    log(state, side, 'ability', { name: 'Psychic Draw', target: pokemon.cardId, drawn: 2 })
  }
  if (hasAbilityName(state, pokemon, 'Punk Up')) {
    const player = state.players[side]
    const attached: string[] = []
    for (let i = 0; i < player.deck.length && attached.length < 5; ) {
      const id = player.deck[i]
      const card = state.cards[id]
      if (card && isBasicEnergy(card) && card.types[0] === 'Darkness') {
        player.deck.splice(i, 1)
        pokemon.energy.push(id)
        attached.push(id)
      } else {
        i++
      }
    }
    if (attached.length > 0) shuffle(state, player.deck)
    log(state, side, 'ability', { name: 'Punk Up', target: pokemon.cardId, attached: attached.length })
  }
  for (const entry of evolveTexts) {
    runEffectText(state, side, entry.text, { source: entry.name, ability: true, pokemon, done: () => resolveKnockouts(state, false) })
    log(state, side, 'ability-trigger', { name: entry.name, target: pokemon.cardId, trigger: 'evolve' })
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

// Take Prize cards. A live player picks each face-down Prize card one at a
// time; the AI and auto-resolved battles take from the top of the pile.
function takePrizes(state: BattleState, side: BattleSide, count: number, value: number): void {
  const taker = state.players[side]
  let left = Math.min(count, taker.prizes.length)
  const finishIfDone = () => {
    if (taker.prizes.length === 0) finishBattle(state, side, 'prizes')
  }
  const take = () => {
    if (left <= 0 || taker.prizes.length === 0) {
      finishIfDone()
      return
    }
    if (side === 'player' && !state.autoResolve) {
      const options: BattleChoiceOption[] = taker.prizes.map((_, index) => ({
        id: `prize-${index}`,
        label: `Prize card ${index + 1}`,
        kind: 'card' as const,
      }))
      askChoice(state, 'player', 'Prize', `Choose a Prize card to take (${left} left)`, options, (optionId) => {
        const index = Number(optionId.replace('prize-', ''))
        if (Number.isInteger(index) && index >= 0 && index < taker.prizes.length) {
          const prize = taker.prizes.splice(index, 1)[0]
          taker.hand.push(prize)
          left--
          log(state, 'player', 'prize', { cardId: prize, remaining: taker.prizes.length, value })
        }
        if (left > 0 && taker.prizes.length > 0) take()
        else finishIfDone()
      })
      return
    }
    const prize = taker.prizes.shift() as string
    taker.hand.push(prize)
    left--
    log(state, side, 'prize', { cardId: prize, remaining: taker.prizes.length, value })
    if (left > 0 && taker.prizes.length > 0) take()
    else finishIfDone()
  }
  take()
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
        const fossil = isFossilCard(knockedCard)
        let prizeCount = fossil ? 0 : hasRuleBox(knockedCard) ? (isMegaEvolutionEx(knockedCard) ? 3 : 2) : 1
        if (byAttack && !templeOfSinnohActive(state) && hasSpecialEnergy(state, knocked, 'Legacy Energy') && !player.legacyEnergyUsed) {
          prizeCount = Math.max(0, prizeCount - 1)
          player.legacyEnergyUsed = true
          log(state, side, 'legacy-energy', { pokemon: knocked.cardId, prizeCount })
        }
        log(state, side, 'knockout', {
          knockout: knocked.cardId,
          name: knockedCard.name,
          winner: foeSide,
          byAttack,
          prizeCount,
          prizesRemaining: foe.prizes.length,
        })
        triggerOnKnockedOutAbility(state, side, knocked)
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
        if (byAttack && !fossil) {
          if (!state.lastTurnKo || state.lastTurnKo.side !== side) {
            state.lastTurnKo = { side, types: [], names: [] }
          }
          for (const type of knockedCard.types) state.lastTurnKo.types.push(type)
          state.lastTurnKo.names.push(knockedCard.name)
        }
        // Take one Prize card per Rule Box value (normal 1, ex/V 2, Mega ex 3).
        takePrizes(state, foeSide, prizeCount, prizeCount)
        if (state.finished) return
        if (foe.prizes.length === 0) {
          finishBattle(state, foeSide, 'prizes')
          return
        }
        if (player.bench.length === 0) {
          finishBattle(state, foeSide, 'no-pokemon')
          return
        }
        // Promote a Benched Pokémon. A live player chooses which one; the AI
        // and auto-resolved battles send out the healthiest at once. The
        // healthiest goes Active temporarily so turn flow stays valid until
        // the player answers, then the Bench is rebuilt in its original order.
        const originalBench = [...player.bench]
        let bestIndex = 0
        for (let i = 1; i < originalBench.length; i++) {
          if (originalBench[i].hp > originalBench[bestIndex].hp) bestIndex = i
        }
        const temporary = originalBench[bestIndex]
        player.active = temporary
        player.bench = originalBench.filter((_, index) => index !== bestIndex)
        if (side === 'player' && !state.autoResolve) {
          askChoice(
            state,
            'player',
            'Knock Out',
            'Choose your new Active Pokémon',
            originalBench.map((pokemon, index) => ({
              id: `promote-${pokemon.instanceId}`,
              label: pokemonChoiceLabel(state, pokemon, `Bench ${index + 1}`),
              kind: 'target' as const,
              cardId: pokemon.cardId,
              target: { zone: 'bench' as const, index },
            })),
            (optionId) => {
              const chosen = originalBench.find((pokemon) => `promote-${pokemon.instanceId}` === optionId)
              if (!chosen) return
              player.active = chosen
              player.bench = originalBench.filter((pokemon) => pokemon !== chosen)
              log(state, 'player', 'promote', { cardId: chosen.cardId, name: cardOf(state, chosen).name })
            },
          )
        } else {
          log(state, side, 'promote', { cardId: temporary.cardId, name: cardOf(state, temporary).name })
        }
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
  triggerBetweenTurnsAbilities(state)
  for (const side of SIDES) {
    const player = state.players[side]
    const active = player.active
    if (!active) continue
    if (active.status.poisoned) {
      placeDamageCountersOn(state, side, active, active.status.poisonCounters, 'poison')
    }
    if (active.status.burned) {
      // Burned stays until it leaves the Active Spot or evolves. Flip a coin:
      // tails puts 2 damage counters on the Burned Pokémon; heads does nothing.
      const heads = coinFlip(state, side, 'burn')
      if (!heads) placeDamageCountersOn(state, side, active, 2, 'burn')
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

function drawOpeningHand(state: BattleState, side: BattleSide): number {
  const player = state.players[side]
  let mulligans = 0
  while (true) {
    const hand = player.deck.splice(0, 7)
    player.hand = hand
    const hasBasic = hand.some((id) => {
      const card = state.cards[id]
      return Boolean(card && isBasicPokemon(card))
    })
    if (hasBasic) return mulligans
    player.deck.push(...hand)
    player.hand = []
    shuffle(state, player.deck)
    mulligans++
    log(state, side, 'mulligan', { mulligans })
    if (mulligans > 100) throw new Error(`${side} could not draw a Basic Pokémon after 100 mulligans`)
  }
}

function placeAiBoardFromHand(state: BattleState): void {
  const side: BattleSide = 'opponent'
  const player = state.players[side]
  const basics = player.hand
    .map((id, index) => ({ id, index, card: state.cards[id] }))
    .filter((entry): entry is { id: string; index: number; card: BattleCard } => Boolean(entry.card && isBasicPokemon(entry.card)))
  if (basics.length === 0) throw new Error('opponent opening hand has no Basic Pokémon')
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
}

function setupFirstAction(state: BattleState, yes: boolean): void {
  const setup = state.setup
  if (!setup || setup.phase !== 'first') throw new Error('the first-player choice is already done')
  if (setup.coin && setup.coin.winner === 'opponent') {
    // The AI won the flip and elects to go second, so the player starts.
    setup.startingSide = 'player'
    log(state, 'opponent', 'setup-ai-first', { startingSide: setup.startingSide })
  } else {
    setup.startingSide = yes ? 'player' : 'opponent'
  }
  // Shuffle again right before dealing, so the opening hand always comes from
  // a fresh deck order instead of whatever order the deck was built in.
  for (const side of SIDES) shuffle(state, state.players[side].deck)
  setup.playerMulligans = drawOpeningHand(state, 'player')
  setup.opponentMulligans = drawOpeningHand(state, 'opponent')
  placeAiBoardFromHand(state)
  setup.phase = 'active'
}

function setupActiveAction(state: BattleState, handIndex: number): void {
  const setup = state.setup
  if (!setup || setup.phase !== 'active') throw new Error('choose the first player and draw your hand first')
  const player = state.players.player
  if (player.active) throw new Error('your Active Pokémon is already placed')
  const cardId = player.hand[handIndex]
  if (!cardId) throw new Error('no card in hand at that index')
  const card = state.cards[cardId]
  if (!card) throw new Error('unknown card')
  if (!isBasicPokemon(card)) throw new Error('only a Basic Pokémon can go in the Active Spot')
  player.hand.splice(handIndex, 1)
  player.active = makePokemon(state, 'player', cardId)
  refreshPassiveHp(state, 'player')
  triggerOnEnterActiveAbility(state, 'player', player.active)
  setup.phase = 'bench'
}

function setupBenchAction(state: BattleState, handIndex: number): void {
  const setup = state.setup
  if (!setup || setup.phase !== 'bench') throw new Error('place your Active Pokémon first')
  const player = state.players.player
  if (!player.active) throw new Error('place your Active Pokémon first')
  const cardId = player.hand[handIndex]
  if (!cardId) throw new Error('no card in hand at that index')
  const card = state.cards[cardId]
  if (!card) throw new Error('unknown card')
  if (!isBasicPokemon(card)) throw new Error('only a Basic Pokémon can be put on the Bench')
  if (player.bench.length >= BENCH_SIZE) throw new Error('your Bench is full')
  player.hand.splice(handIndex, 1)
  const pokemon = makePokemon(state, 'player', cardId)
  player.bench.push(pokemon)
  refreshPassiveHp(state, 'player')
  triggerOnBenchAbility(state, 'player', pokemon)
}

function setupReadyAction(state: BattleState): void {
  const setup = state.setup
  if (!setup || setup.phase !== 'bench') throw new Error('place your Active Pokémon first')
  const player = state.players.player
  if (!player.active) throw new Error('place your Active Pokémon first')
  if (setup.playerMulligans > 0) {
    const bonus = drawCards(state, 'opponent', setup.playerMulligans)
    if (bonus.length > 0) log(state, 'opponent', 'mulligan-bonus', { count: bonus.length })
  }
  if (setup.opponentMulligans > 0) {
    const bonus = drawCards(state, 'player', setup.opponentMulligans)
    if (bonus.length > 0) log(state, 'player', 'mulligan-bonus', { count: bonus.length })
  }
  for (const side of SIDES) {
    const sidePlayer = state.players[side]
    for (let i = 0; i < PRIZE_COUNT && sidePlayer.deck.length > 0; i++) sidePlayer.prizes.push(sidePlayer.deck.shift() as string)
    if (sidePlayer.active) {
      log(state, side, 'setup', {
        active: sidePlayer.active.cardId,
        bench: sidePlayer.bench.map((p) => p.cardId),
        mulligans: side === 'player' ? setup.playerMulligans : setup.opponentMulligans,
      })
    }
  }
  state.setup = null
  state.current = setup.startingSide ?? 'player'
  state.turn = 1
  startTurn(state)
}

function startTurn(state: BattleState): void {
  if (state.finished) return
  state.flags = { attached: false, retreated: false, attacked: false, supporterUsed: false, stadiumPlayed: false, stadiumUsed: false, abilityUsed: [], playedSupporterName: null }
  const side = state.current
  const player = state.players[side]
  activeTurnEffects(state)
  refreshPassiveHp(state, 'player')
  refreshPassiveHp(state, 'opponent')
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
  // The player who goes first does not draw a card on their first turn.
  if (state.turn === 1) {
    log(state, side, 'first-turn-draw-skip')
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
  triggerEndTurnAbilities(state, state.current)
  for (const effect of activeTurnEffects(state)) {
    if (effect.side === state.current && effect.kind === 'end-turn-discard-hand') {
      discardHand(state, state.current)
      log(state, state.current, 'end-turn-discard-hand', { source: effect.source })
    }
  }
  // Ignition Energy and Technical Machines are discarded at the end of the
  // owner's turn.
  const ending = state.players[state.current]
  for (const pokemon of allPokemon(ending)) {
    for (let i = pokemon.energy.length - 1; i >= 0; i--) {
      if (state.cards[pokemon.energy[i]]?.name === 'Ignition Energy') {
        removeAttachedEnergy(state, state.current, pokemon, i, 'discard')
        log(state, state.current, 'discard-energy', { pokemon: pokemon.cardId, energy: 'Ignition Energy', reason: 'end-of-turn' })
      }
    }
    for (let i = pokemon.tools.length - 1; i >= 0; i--) {
      const toolId = pokemon.tools[i]
      const tool = state.cards[toolId]
      if (!/discard (?:this card|it) at the end of your turn/i.test(normalizeRuleText(tool?.effect ?? ''))) continue
      pokemon.tools.splice(i, 1)
      ending.discard.push(toolId)
      log(state, state.current, 'discard-tool', { pokemon: pokemon.cardId, toolId, reason: 'end-of-turn' })
    }
  }
  refreshPassiveHp(state, state.current)
  applyDelayedCountersAtTurnEnd(state, state.current)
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
    flags: { attached: false, retreated: false, attacked: false, supporterUsed: false, stadiumPlayed: false, stadiumUsed: false, abilityUsed: [], playedSupporterName: null },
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
    turnEffects: [],
    delayedEffects: [],
    nextInstance: 1,
    log: [],
    winner: null,
    finished: false,
    pending: null,
    setup: null,
    autoResolve: false,
  }

  if (options.manualSetup) {
    const coin = rollSetupCoin(state)
    state.setup = { phase: 'first', startingSide: null, playerMulligans: 0, opponentMulligans: 0, coin }
    log(state, coin.caller, 'setup-coin', { ...coin })
  }
  for (const side of SIDES) shuffle(state, state.players[side].deck)
  if (options.manualSetup) return state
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
  if (!card || card.supertype !== 'Energy') throw new Error('that card is not an Energy card')
  if (!isSupportedEnergyCard(card)) throw new Error(`${card.name} is not supported in this build`)
  if (passiveEnergyAttachLocked(state, side, targetPokemon, card)) throw new Error('a rule in play prevents attaching that Energy')
  const targetCard = cardOf(state, targetPokemon)
  if (card.name === "Team Rocket's Energy" && !targetCard.name.includes("Team Rocket's")) {
    throw new Error("Team Rocket's Energy can only be attached to a Team Rocket's Pokémon")
  }
  player.hand.splice(handIndex, 1)
  targetPokemon.energy.push(cardId)
  state.flags.attached = true
  log(state, side, 'attach', {
    cardId,
    energyName: card.name,
    energyType: card.types[0] ?? null,
    target: targetPokemon.cardId,
    targetInstance: targetPokemon.instanceId,
  })
  if (!templeOfSinnohActive(state)) {
    if (card.name === 'Enriching Energy') {
      drawCards(state, side, 4)
      log(state, side, 'energy-effect', { name: card.name, target: targetPokemon.cardId, drawn: 4 })
    }
    if (card.name === 'Growing Grass Energy' && targetCard.types.includes('Grass')) {
      targetPokemon.maxHp += 20
      targetPokemon.hp += 20
      log(state, side, 'energy-effect', { name: card.name, target: targetPokemon.cardId, hp: 20 })
    }
    if (card.name === 'Bubbly Water Energy' && targetCard.types.includes('Water')) {
      clearActiveConditions(state, side, targetPokemon, card.name)
      log(state, side, 'energy-effect', { name: card.name, target: targetPokemon.cardId, cured: true })
    }
  }
  triggerOnAttachAbility(state, side, targetPokemon, cardId)
  refreshPassiveHp(state, side)
  if (
    !templeOfSinnohActive(state) &&
    card.name === 'Telepathic Psychic Energy' &&
    targetCard.types.includes('Psychic') &&
    player.bench.length < benchLimit(state, side) &&
    player.deck.some((id) => {
      const c = state.cards[id]
      return Boolean(c && isBasicPokemon(c) && c.types.includes('Psychic'))
    })
  ) {
    collectDeckCards(
      state,
      side,
      card.name,
      'Telepathic Psychic Energy: choose up to 2 Basic Psychic Pokémon from your deck to put on your Bench',
      (c) => isBasicPokemon(c) && c.types.includes('Psychic'),
      Math.min(2, benchLimit(state, side) - player.bench.length),
      true,
      (ids) => {
        for (const id of ids) {
          if (player.bench.length >= benchLimit(state, side)) break
          const benched = makePokemon(state, side, id)
          player.bench.push(benched)
          triggerOnBenchAbility(state, side, benched)
        }
        if (ids.length > 0) shuffle(state, player.deck)
        log(state, side, 'energy-effect', { name: card.name, target: targetPokemon.cardId, benched: ids })
      },
    )
  }
  resolveKnockouts(state, false)
}

function playBasicAction(state: BattleState, side: BattleSide, handIndex: number): void {
  const player = state.players[side]
  const cardId = player.hand[handIndex]
  if (!cardId) throw new Error('no card in hand at that index')
  const card = state.cards[cardId]
  if (!card) throw new Error('unknown card')
  if (!isBasicPokemon(card)) throw new Error('only a Basic Pokémon can be put on the Bench')
  if (player.bench.length >= benchLimit(state, side)) throw new Error('your Bench is full')
  player.hand.splice(handIndex, 1)
  const pokemon = makePokemon(state, side, cardId)
  player.bench.push(pokemon)
  log(state, side, 'basic', { cardId, targetInstance: pokemon.instanceId })
  refreshPassiveHp(state, side)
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
  options: { rareCandy?: boolean; fromDeck?: boolean; allowSameTurn?: boolean } = {},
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
    if (!check.ok && !(options.allowSameTurn && check.reason === 'already evolved this turn')) throw new Error(check.reason ?? 'cannot evolve')
  }
  const oldCard = cardOf(state, pokemon)
  const damage = Math.max(0, pokemon.maxHp - pokemon.hp)
  pokemon.under.push(pokemon.cardId)
  pokemon.cardId = evolutionCardId
  const grassBonus = evolution.types.includes('Grass') && pokemon.energy.some((id) => state.cards[id]?.name === 'Growing Grass Energy') ? 20 : 0
  pokemon.maxHp = (evolution.hp ?? 0) + grassBonus
  pokemon.hp = Math.max(0, pokemon.maxHp - damage)
  pokemon.passiveHp = 0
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
  refreshPassiveHp(state, side)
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
  if (isFossilCard(cardOf(state, active))) throw new Error(`${cardOf(state, active).name} cannot retreat`)
  if (active.retreatLockNext) throw new Error(`${cardOf(state, active).name} cannot retreat this turn`)
  if (passiveRetreatLocked(state, side, active)) throw new Error(`${cardOf(state, active).name} cannot retreat`)
  for (const effect of activeTurnEffects(state)) {
    if (effect.kind !== 'retreat-lock') continue
    if (effect.targetInstanceId && effect.targetInstanceId !== active.instanceId) continue
    if (!effect.targetInstanceId && effect.side !== side && effect.targetSide !== side) continue
    if (effect.targetSide && effect.targetSide !== side) continue
    throw new Error(`${cardOf(state, active).name} cannot retreat this turn`)
  }
  if (benchIndex < 0 || benchIndex >= player.bench.length) throw new Error('choose a Benched Pokémon to retreat to')
  const cost = effectiveRetreatCost(state, side, active)
  if (active.energy.length < cost) throw new Error('not enough attached Energy to retreat')
  if (energyIndices && energyIndices.length > 0) {
    // Validate explicit choices do not spend more than the cost and exist.
    if (energyIndices.length !== cost || energyIndices.some((i) => i < 0 || i >= active.energy.length)) {
      throw new Error('choose Energy equal to the Retreat Cost')
    }
  }
  const finishRetreat = (energyDiscarded: number): void => {
    clearActiveConditions(state, side, active, 'retreat')
    const incoming = player.bench[benchIndex]
    player.bench[benchIndex] = active
    player.active = incoming
    state.flags.retreated = true
    log(state, side, 'retreat', {
      fromCardId: active.cardId,
      toCardId: incoming.cardId,
      retreatCost: cost,
      energyDiscarded,
    })
    triggerOnEnterActiveAbility(state, side, incoming)
  }
  const discardCount = Math.max(0, Math.min(cost, active.energy.length))
  if ((!energyIndices || energyIndices.length === 0) && discardCount > 0 && active.energy.length > discardCount) {
    // More Energy is attached than the Retreat Cost: the player chooses which
    // Energy cards to discard.
    const step = (): void => {
      const energies = active.energy
        .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
        .filter((entry) => Boolean(entry.card))
      if (energies.length <= discardCount) {
        for (let i = active.energy.length - 1; i >= 0; i--) removeAttachedEnergy(state, side, active, i, 'discard')
        finishRetreat(discardCount)
        return
      }
      const options: BattleChoiceOption[] = energies.map((entry) => ({
        id: `energy-${entry.index}`,
        label: entry.card!.name,
        kind: 'energy',
        cardId: entry.cardId,
      }))
      askChoice(state, side, 'Retreat', `Retreat: choose ${discardCount} Energy to discard (${energies.length} left to choose from)`, options, (optionId) => {
        const index = Number(optionId.replace(/^energy-/, ''))
        if (Number.isInteger(index) && active.energy[index] && energies.length > discardCount) {
          removeAttachedEnergy(state, side, active, index, 'discard')
          step()
        }
      })
    }
    step()
    return
  }
  const chosen = new Set(energyIndices ?? [])
  const indices = chosen.size > 0 ? [...chosen].sort((a, b) => b - a) : Array.from({ length: discardCount }, (_, i) => active.energy.length - 1 - i)
  for (const index of indices) {
    removeAttachedEnergy(state, side, active, index, 'discard')
  }
  finishRetreat(discardCount)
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
  if (!abilityIsActiveText(ability.effect)) {
    throw new Error(`${ability.name} is a passive or triggered Ability and cannot be clicked`)
  }
  if (ability.name === 'Squawk and Seize' && player.turnsStarted > 1) {
    throw new Error('Squawk and Seize can be used only on your first turn')
  }
  if (abilityUsedThisTurn(state, pokemon, ability) && !isRepeatableAbility(ability.name, ability.effect)) {
    throw new Error(`${ability.name} has already been used this turn`)
  }
  const previousUsed = state.flags.abilityUsed.length
  markAbilityUsed(state, pokemon, ability)
  try {
    applyAbility(state, side, pokemon, ability, () => {
      resolveKnockouts(state, false)
    })
  } catch (error) {
    state.flags.abilityUsed.length = previousUsed
    throw error
  }
}

function isRepeatableAbility(name: string, text?: string): boolean {
  return abilityIsRepeatableText(text ?? name) || ['Fire Off', 'Strange Behavior', 'Psychic Embrace', 'Solar Transfer'].includes(name)
}

function applyAbility(
  state: BattleState,
  side: BattleSide,
  pokemon: BattlePokemon,
  ability: BattleAbility,
  done: () => void,
): void {
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const card = cardOf(state, pokemon)
  switch (ability.name) {
    case 'Fire Off': {
      const active = player.active
      if (!active) throw new Error('no Active Pokémon to move Fire Energy to')
      const sources = ownPokemonOptions(state, side, (p) =>
        player.bench.includes(p) && p.energy.some((id) => {
          const c = state.cards[id]
          return Boolean(c && isBasicEnergy(c) && c.types[0] === 'Fire')
        }),
      )
      if (sources.length === 0) throw new Error('no Benched Pokémon has Fire Energy to move')
      const moveFrom = (source: BattlePokemon): void => {
        const moved = moveBasicEnergy(state, side, source, active, 1, 'Fire')
        log(state, side, 'ability', { name: ability.name, target: active.cardId, moved })
        done()
      }
      if (sources.length === 1) moveFrom(sources[0].pokemon)
      else askChoice(state, side, ability.name, 'Fire Off: choose a Benched Pokémon with Fire Energy', sources.map((entry) => entry.option), (optionId) => {
        const hit = sources.find((entry) => entry.option.id === optionId)
        if (hit) moveFrom(hit.pokemon)
      })
      return
    }
    case 'Strange Behavior': {
      const damaged = ownPokemonOptions(state, side, (p) => p !== pokemon && p.hp < p.maxHp)
      if (damaged.length === 0) throw new Error('no other damaged Pokémon')
      const moveFrom = (source: BattlePokemon): void => {
        source.hp = Math.min(source.maxHp, source.hp + 10)
        pokemon.hp = Math.max(0, pokemon.hp - 10)
        log(state, side, 'ability', { name: ability.name, from: source.cardId, to: pokemon.cardId })
        done()
      }
      if (damaged.length === 1) moveFrom(damaged[0].pokemon)
      else askChoice(state, side, ability.name, 'Strange Behavior: choose a damaged Pokémon to move 1 damage counter from', damaged.map((entry) => entry.option), (optionId) => {
        const hit = damaged.find((entry) => entry.option.id === optionId)
        if (hit) moveFrom(hit.pokemon)
      })
      return
    }
    case 'Energy Carnival': {
      const hasEnergy = player.hand.some((id) => state.cards[id] && isBasicEnergy(state.cards[id]))
      if (!hasEnergy) throw new Error('no Basic Energy card in hand')
      chooseHandCard(state, side, ability.name, 'Energy Carnival: choose a Basic Energy card from your hand', isBasicEnergy, false, (handIndex) => {
        if (handIndex == null) throw new Error('no Basic Energy card in hand')
        const energyId = removeHandAt(player, handIndex)
        const targets = ownPokemonOptions(state, side)
        const attach = (target: BattlePokemon): void => {
          target.energy.push(energyId)
          log(state, side, 'ability', { name: ability.name, target: target.cardId, energyId })
          done()
        }
        if (targets.length === 1) attach(targets[0].pokemon)
        else askChoice(state, side, ability.name, 'Energy Carnival: choose a Pokémon to attach the Energy to', targets.map((entry) => entry.option), (optionId) => {
          const hit = targets.find((entry) => entry.option.id === optionId)
          if (hit) attach(hit.pokemon)
        })
      })
      return
    }
    case 'Electrogenesis':
    case 'Genius': {
      const hasEnergy = player.deck.some((id) => {
        const c = state.cards[id]
        return Boolean(c && isBasicEnergy(c) && c.types[0] === 'Lightning')
      })
      if (!hasEnergy) {
        log(state, side, 'ability', { name: ability.name, target: pokemon.cardId, found: 0 })
        done()
        return
      }
      chooseDeckCard(state, side, ability.name, `${ability.name}: choose a Basic Lightning Energy card from your deck`, (c) =>
        isBasicEnergy(c) && c.types[0] === 'Lightning', false, (found) => {
        if (found) pokemon.energy.push(found)
        shuffle(state, player.deck)
        log(state, side, 'ability', { name: ability.name, target: pokemon.cardId, energyId: found })
        done()
      })
      return
    }
    case 'Tandem Unit': {
      if (player.bench.length >= benchLimit(state, side)) {
        log(state, side, 'ability', { name: ability.name, found: 0 })
        done()
        return
      }
      const space = benchLimit(state, side) - player.bench.length
      collectDeckCards(state, side, ability.name, 'Tandem Unit: choose up to 2 Basic Lightning Pokémon to put on your Bench', (c) => isBasicPokemon(c) && c.types.includes('Lightning'), Math.min(2, space), true, (ids) => {
        for (const id of ids) {
          if (player.bench.length >= benchLimit(state, side)) break
          const benched = makePokemon(state, side, id)
          player.bench.push(benched)
        }
        shuffle(state, player.deck)
        log(state, side, 'ability', { name: ability.name, found: ids.length })
        done()
      })
      return
    }
    case 'Psychic Embrace': {
      const hasEnergy = player.discard.some((id) => {
        const c = state.cards[id]
        return Boolean(c && isBasicEnergy(c) && c.types[0] === 'Psychic')
      })
      if (!hasEnergy) throw new Error('no Basic Psychic Energy card in the discard pile')
      const targets = ownPokemonOptions(state, side, (p) => cardOf(state, p).types.includes('Psychic') && p.hp > 20)
      if (targets.length === 0) throw new Error('no Psychic Pokémon that can take 2 damage counters')
      const attachTo = (target: BattlePokemon): void => {
        collectDiscardCards(state, side, ability.name, 'Psychic Embrace: choose a Basic Psychic Energy card from your discard pile', (c) => isBasicEnergy(c) && c.types[0] === 'Psychic', 1, false, (ids) => {
          const energyId = ids[0]
          if (!energyId) return
          target.energy.push(energyId)
          placeDamageCountersOn(state, side, target, 2, 'Psychic Embrace')
          log(state, side, 'ability', { name: ability.name, target: target.cardId, energyId })
          done()
        })
      }
      if (targets.length === 1) attachTo(targets[0].pokemon)
      else askChoice(state, side, ability.name, 'Psychic Embrace: choose a Psychic Pokémon to attach the Energy to', targets.map((entry) => entry.option), (optionId) => {
        const hit = targets.find((entry) => entry.option.id === optionId)
        if (hit) attachTo(hit.pokemon)
      })
      return
    }
    case 'Dino Cry': {
      const hasEnergy = player.discard.some((id) => {
        const c = state.cards[id]
        return Boolean(c && isBasicEnergy(c) && c.types[0] === 'Fighting')
      })
      if (!hasEnergy) throw new Error('no Basic Fighting Energy card in the discard pile')
      const targets = ownPokemonOptions(state, side, (p) => isBasicPokemon(cardOf(state, p)) && cardOf(state, p).types.includes('Fighting'))
      if (targets.length === 0) throw new Error('no Basic Fighting Pokémon in play')
      collectDiscardCards(state, side, ability.name, 'Dino Cry: choose up to 2 Basic Fighting Energy cards from your discard pile', (c) => isBasicEnergy(c) && c.types[0] === 'Fighting', 2, true, (ids) => {
        let index = 0
        let attached = 0
        const next = (): void => {
          if (index >= ids.length) {
            log(state, side, 'ability', { name: ability.name, moved: attached })
            done()
            if (!state.finished && !state.pending && state.current === side) {
              log(state, side, 'turn-end-by-ability', { ability: ability.name })
              endTurn(state)
            }
            return
          }
          const energyId = ids[index++]
          const attachTo = (target: BattlePokemon): void => {
            target.energy.push(energyId)
            attached++
            log(state, side, 'ability-attach', { name: ability.name, target: target.cardId, energyId })
            next()
          }
          if (targets.length === 1) attachTo(targets[0].pokemon)
          else askChoice(state, side, ability.name, 'Dino Cry: choose a Basic Fighting Pokémon to attach the Energy to', targets.map((entry) => entry.option), (optionId) => {
            const hit = targets.find((entry) => entry.option.id === optionId)
            if (hit) attachTo(hit.pokemon)
          })
        }
        next()
      })
      return
    }
    case 'Intimidating Howl': {
      if (foe.bench.length === 0) throw new Error('opponent has no Benched Pokémon')
      // The opponent chooses their new Active Pokémon; the AI picks one.
      switchOpponentToBench(state, foeSide, 0, 'Intimidating Howl')
      log(state, side, 'ability', { name: ability.name })
      done()
      return
    }
    case 'Rumbling Engine': {
      const hasEnergy = player.hand.some((id) => state.cards[id]?.supertype === 'Energy')
      if (!hasEnergy) throw new Error('discard an Energy card from hand to use Rumbling Engine')
      chooseHandCard(state, side, ability.name, 'Rumbling Engine: choose an Energy card from your hand to discard', (c) => c.supertype === 'Energy', false, (handIndex) => {
        if (handIndex == null) throw new Error('discard an Energy card from hand to use Rumbling Engine')
        const energyId = removeHandAt(player, handIndex)
        player.discard.push(energyId)
        const need = Math.max(0, 6 - player.hand.length)
        drawCards(state, side, need)
        log(state, side, 'ability', { name: ability.name, discarded: energyId })
        done()
      })
      return
    }
    case 'Busybody Nurse': {
      const active = requireActive(state, side)
      active.status = emptyStatus()
      log(state, side, 'ability', { name: ability.name, target: active.cardId })
      done()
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
      done()
      return
    }
    case 'Run Errand': {
      if (player.active !== pokemon) throw new Error('Run Errand works only in the Active Spot')
      if (state.flags.abilityUsed.filter((key) => key.endsWith(':Run Errand')).length > 1) {
        throw new Error('Run Errand can be used only once each turn')
      }
      drawCards(state, side, 2)
      log(state, side, 'ability', { name: ability.name, drawn: 2 })
      done()
      return
    }
    case 'Teal Dance': {
      const hasEnergy = player.hand.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergyType(c, 'Grass')) })
      if (!hasEnergy) throw new Error('no Basic Grass Energy card in hand')
      chooseHandCard(state, side, ability.name, 'Teal Dance: choose a Basic Grass Energy card from your hand', (c) => isBasicEnergyType(c, 'Grass'), false, (handIndex) => {
        if (handIndex == null) throw new Error('no Basic Grass Energy card in hand')
        const energyId = removeHandAt(player, handIndex)
        pokemon.energy.push(energyId)
        drawCards(state, side, 1)
        log(state, side, 'ability', { name: ability.name, target: pokemon.cardId, energyId })
        done()
      })
      return
    }
    case 'Flip the Script': {
      if (state.lastTurnKo?.side !== side) throw new Error('Flip the Script needs one of your Pokémon Knocked Out last turn')
      if (state.flags.abilityUsed.filter((key) => key.endsWith(':Flip the Script')).length > 1) {
        throw new Error('Flip the Script can be used only once each turn')
      }
      drawCards(state, side, 3)
      log(state, side, 'ability', { name: ability.name, drawn: 3 })
      done()
      return
    }
    case 'Adrena-Brain': {
      const hasDarkness = pokemon.energy.some((id) => { const c = state.cards[id]; return Boolean(c && c.supertype === 'Energy' && c.types[0] === 'Darkness') })
      if (!hasDarkness) throw new Error('Adrena-Brain needs Darkness Energy attached')
      const sources = ownPokemonOptions(state, side, (p) => damageCounters(p) > 0)
      if (sources.length === 0) throw new Error('no damaged Pokémon to move damage counters from')
      const moveFrom = (source: BattlePokemon): void => {
        const moveTo = (target: BattlePokemon): void => {
          const moved = Math.min(3, damageCounters(source))
          if (moved <= 0) { done(); return }
          source.hp = Math.min(source.maxHp, source.hp + moved * 10)
          target.hp = Math.max(0, target.hp - moved * 10)
          log(state, side, 'ability', { name: ability.name, from: source.cardId, to: target.cardId, counters: moved })
          done()
        }
        chooseOpponentPokemon(state, side, ability.name, 'Adrena-Brain: choose an opponent Pokémon to move damage counters to', (p) => p.hp > 0, moveTo)
      }
      if (sources.length === 1) moveFrom(sources[0].pokemon)
      else askChoice(state, side, ability.name, 'Adrena-Brain: choose one of your damaged Pokémon', sources.map((entry) => entry.option), (optionId) => {
        const hit = sources.find((entry) => entry.option.id === optionId)
        if (hit) moveFrom(hit.pokemon)
      })
      return
    }
    case 'Recon Directive': {
      const looked = player.deck.splice(0, Math.min(2, player.deck.length))
      if (looked.length === 0) { log(state, side, 'ability', { name: ability.name, found: null }); done(); return }
      if (looked.length === 1) {
        player.hand.push(looked[0])
        log(state, side, 'ability', { name: ability.name, found: looked[0] })
        done()
        return
      }
      const options: BattleChoiceOption[] = looked.map((cardId, index) => ({
        id: `looked-${index}`, label: state.cards[cardId]?.name ?? cardId, kind: 'card', cardId,
      }))
      askChoice(state, side, ability.name, 'Recon Directive: choose 1 of the top 2 cards to put into your hand', options, (optionId) => {
        const index = Number(optionId.replace(/^looked-/, ''))
        const chosenIndex = Number.isInteger(index) && looked[index] ? index : 0
        const chosen = looked.splice(chosenIndex, 1)[0]
        player.hand.push(chosen)
        player.deck.push(...looked)
        log(state, side, 'ability', { name: ability.name, found: chosen, bottom: looked.length })
        done()
      })
      return
    }
    case 'Last-Ditch Catch': {
      const hasSupporter = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isTrainer(c) && trainerKind(c) === 'Supporter') })
      if (!hasSupporter) { log(state, side, 'ability', { name: ability.name, found: null }); done(); return }
      chooseDeckCard(state, side, ability.name, 'Last-Ditch Catch: choose a Supporter card from your deck', (c) => isTrainer(c) && trainerKind(c) === 'Supporter', false, (found) => {
        if (found) player.hand.push(found)
        shuffle(state, player.deck)
        log(state, side, 'ability', { name: ability.name, found: found ?? null })
        done()
      })
      return
    }
    case 'Trade': {
      if (player.hand.length === 0) throw new Error('Trade needs a card to discard')
      chooseHandCard(state, side, ability.name, 'Trade: choose a card from your hand to discard', () => true, false, (handIndex) => {
        if (handIndex == null) throw new Error('Trade needs a card to discard')
        const discardedId = removeHandAt(player, handIndex)
        player.discard.push(discardedId)
        drawCards(state, side, 2)
        log(state, side, 'ability', { name: ability.name, discarded: discardedId, drawn: 2 })
        done()
      })
      return
    }
    case 'Ripening Charge': {
      const hasEnergy = player.hand.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergyType(c, 'Grass')) })
      if (!hasEnergy) throw new Error('no Basic Grass Energy card in hand')
      chooseHandCard(state, side, ability.name, 'Ripening Charge: choose a Basic Grass Energy card from your hand', (c) => isBasicEnergyType(c, 'Grass'), false, (handIndex) => {
        if (handIndex == null) throw new Error('no Basic Grass Energy card in hand')
        const energyId = removeHandAt(player, handIndex)
        const targets = ownPokemonOptions(state, side)
        const attach = (target: BattlePokemon): void => {
          target.energy.push(energyId)
          const healed = healPokemon(target, 30)
          log(state, side, 'ability', { name: ability.name, target: target.cardId, energyId, healed })
          done()
        }
        if (targets.length === 1) attach(targets[0].pokemon)
        else askChoice(state, side, ability.name, 'Ripening Charge: choose a Pokémon to attach the Energy to', targets.map((entry) => entry.option), (optionId) => {
          const hit = targets.find((entry) => entry.option.id === optionId)
          if (hit) attach(hit.pokemon)
        })
      })
      return
    }
    case 'Solar Transfer': {
      const sources = ownPokemonOptions(state, side, (p) => p.energy.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergyType(c, 'Grass')) }))
      if (sources.length === 0) throw new Error('no Basic Grass Energy attached to move')
      const moveFrom = (source: BattlePokemon): void => {
        const destinations = ownPokemonOptions(state, side, (p) => p !== source)
        if (destinations.length === 0) throw new Error('no other Pokémon to move Energy to')
        moveBasicEnergy(state, side, source, destinations[0].pokemon, 1, 'Grass')
        log(state, side, 'ability', { name: ability.name, from: source.cardId, to: destinations[0].pokemon.cardId, moved: 1 })
        done()
      }
      if (sources.length === 1) moveFrom(sources[0].pokemon)
      else askChoice(state, side, ability.name, 'Solar Transfer: choose a Pokémon to move Grass Energy from', sources.map((entry) => entry.option), (optionId) => {
        const hit = sources.find((entry) => entry.option.id === optionId)
        if (hit) moveFrom(hit.pokemon)
      })
      return
    }
    case 'Charging Up': {
      collectDiscardCards(state, side, ability.name, 'Charging Up: choose a Basic Energy card from your discard pile', isBasicEnergy, 1, false, (ids) => {
        if (ids[0]) pokemon.energy.push(ids[0])
        log(state, side, 'ability', { name: ability.name, target: pokemon.cardId, energyId: ids[0] ?? null })
        done()
      })
      return
    }
    case 'Champion\'s Call': {
      const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && c.supertype === 'Pokémon' && c.name.startsWith("Cynthia's")) })
      if (!hasTarget) { log(state, side, 'ability', { name: ability.name, found: null }); done(); return }
      chooseDeckCard(state, side, ability.name, "Champion's Call: choose a Cynthia's Pokémon from your deck", (c) => c.supertype === 'Pokémon' && c.name.startsWith("Cynthia's"), false, (found) => {
        if (found) player.hand.push(found)
        shuffle(state, player.deck)
        log(state, side, 'ability', { name: ability.name, found: found ?? null })
        done()
      })
      return
    }
    case 'Bonded by the Journey': {
      const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && c.name.includes("Ethan's Adventure")) })
      if (!hasTarget) { log(state, side, 'ability', { name: ability.name, found: null }); done(); return }
      chooseDeckCard(state, side, ability.name, "Bonded by the Journey: choose an Ethan's Adventure card from your deck", (c) => c.name.includes("Ethan's Adventure"), false, (found) => {
        if (found) player.hand.push(found)
        shuffle(state, player.deck)
        log(state, side, 'ability', { name: ability.name, found: found ?? null })
        done()
      })
      return
    }
    case 'Instruct': {
      const need = Math.max(0, 3 - player.hand.length)
      if (need > 0) drawCards(state, side, need)
      log(state, side, 'ability', { name: ability.name, drawn: need })
      done()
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
      done()
      return
    default: {
      if (abilityIsActiveText(ability.effect)) {
        runAbilityText(state, side, pokemon, ability, done)
        void card
        return
      }
      log(state, side, 'ability', { name: ability.name, passive: true, note: 'passive Ability is applied by the rules checks' })
      done()
      void card
      return
    }
  }
}

function useStadiumAction(state: BattleState): void {
  if (!state.stadium) throw new Error('there is no Stadium in play')
  const stadiumCard = state.cards[state.stadium.cardId]
  if (!stadiumCard) throw new Error('the Stadium data is missing')
  const name = stadiumCard.name
  if (name === 'Mesagoza') {
    if (state.flags.stadiumUsed) throw new Error('Mesagoza has already been used this turn')
    const side = state.current
    state.flags.stadiumUsed = true
    if (!coinFlip(state, side, 'Mesagoza')) {
      log(state, side, 'stadium', { name: 'Mesagoza', heads: false })
      return
    }
    chooseDeckCard(state, side, name, 'Mesagoza: choose a Pokémon from your deck', (c) => c.supertype === 'Pokémon', false, (found) => {
      if (found) state.players[side].hand.push(found)
      shuffle(state, state.players[side].deck)
      log(state, side, 'stadium', { name: 'Mesagoza', heads: true, found: found ?? null })
    })
    return
  }
  if (name === 'Grand Tree') {
    if (state.flags.stadiumUsed) throw new Error('Grand Tree has already been used this turn')
    const side = state.current
    const player = state.players[side]
    state.flags.stadiumUsed = true
    log(state, side, 'stadium-use', { name, cardId: stadiumCard.id, target: state.current })
    const finish = (): void => {
      shuffle(state, player.deck)
      resolveKnockouts(state, false)
    }
    const eligibleBasic = (mon: BattlePokemon): boolean => {
      if (!isBasicPokemon(cardOf(state, mon))) return false
      if (player.turnsStarted <= 1) return false
      if (mon.playedTurn >= state.turn) return false
      if (mon.evolvedTurn === state.turn) return false
      return player.deck.some((id) => {
        const c = state.cards[id]
        return Boolean(c && c.supertype === 'Pokémon' && stageOf(c) === 'Stage1' && c.evolvesFrom === cardOf(state, mon).name)
      })
    }
    const basics = allPokemon(player).filter(eligibleBasic)
    if (basics.length === 0) {
      log(state, side, 'stadium', { name, found: null })
      finish()
      return
    }
    const evolveBasic = (mon: BattlePokemon): void => {
      const current = cardOf(state, mon)
      const evo1 = player.deck.find((id) => {
        const c = state.cards[id]
        return Boolean(c && c.supertype === 'Pokémon' && stageOf(c) === 'Stage1' && c.evolvesFrom === current.name)
      })
      if (!evo1) { finish(); return }
      const idx1 = player.deck.indexOf(evo1)
      if (idx1 >= 0) player.deck.splice(idx1, 1)
      evolvePokemon(state, side, mon, evo1, { fromDeck: true })
      const evolved = cardOf(state, mon)
      const evo2 = player.deck.find((id) => {
        const c = state.cards[id]
        return Boolean(c && c.supertype === 'Pokémon' && stageOf(c) === 'Stage2' && c.evolvesFrom === evolved.name)
      })
      log(state, side, 'stadium', { name, evolved: evolved.name, target: mon.cardId })
      const doStage2 = (): void => {
        if (!evo2) { finish(); return }
        const idx2 = player.deck.indexOf(evo2)
        if (idx2 < 0) { finish(); return }
        player.deck.splice(idx2, 1)
        evolvePokemon(state, side, mon, evo2, { fromDeck: true, allowSameTurn: true })
        log(state, side, 'stadium', { name, evolved: cardOf(state, mon).name, target: mon.cardId })
        finish()
      }
      if (!evo2) { finish(); return }
      if (side === 'player' && !state.autoResolve) {
        askYesNo(state, side, name, `Grand Tree: evolve ${evolved.name} into ${state.cards[evo2]?.name}?`, doStage2, finish)
      } else {
        doStage2()
      }
    }
    if (basics.length === 1) evolveBasic(basics[0])
    else {
      const options = makePokemonOptionsForSide(state, side, side, (mon) => basics.includes(mon)).map((entry) => entry.option)
      askChoice(state, side, name, 'Grand Tree: choose a Basic Pokémon to evolve', options, (optionId) => {
        const idx = optionId === 'active' ? -1 : Number(optionId.replace(/^bench-/, ''))
        const target = idx === -1 ? player.active : player.bench[idx]
        if (target) evolveBasic(target)
        else finish()
      })
    }
    return
  }
  if (!stadiumHasActivatedEffect(stadiumCard.effect ?? '')) {
    throw new Error(`${name} is a passive Stadium`)
  }
  if (state.flags.stadiumUsed) throw new Error(`${name} has already been used this turn`)
  const side = state.current
  state.flags.stadiumUsed = true
  const text = stadiumActivatedText(stadiumCard.effect ?? '')
  log(state, side, 'stadium-use', { name, cardId: stadiumCard.id, target: state.current })
  runEffectText(state, side, text, {
    source: name,
    stadium: true,
    done: () => {
      resolveKnockouts(state, false)
    },
  })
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
  if (isFossilCard(card)) throw new Error(`${card.name} is played as a Basic Pokémon, not as a Trainer card`)
  if (player.itemLockTurn != null && player.itemLockTurn >= state.turn && trainerKind(card) !== 'Supporter') {
    throw new Error('Item cards cannot be played this turn')
  }
  const name = card.name
  const kind = trainerKind(card)
  if (kind === 'Supporter' && state.flags.supporterUsed) throw new Error('one Supporter may be played per turn')
  // The player who goes first cannot play a Supporter on their first turn;
  // the player who goes second can. Text that says it may be used on the first
  // turn going first is honored here.
  const firstTurnAllowed = name === "Team Rocket's Proton" || /(?:if you go first|during your first turn|first turn of the game)/i.test(card.effect ?? '')
  if (kind === 'Supporter' && player.turnsStarted <= 1 && state.turn === 1 && !firstTurnAllowed) {
    throw new Error('a Supporter cannot be played on your first turn')
  }
  if (kind === 'Stadium' && state.flags.stadiumPlayed) throw new Error('one Stadium may be played per turn')
  if (kind !== 'Supporter' && passiveActionLock(state, side, kind === 'Stadium')) {
    throw new Error(`${kind} cards cannot be played this turn`)
  }
  const restriction = trainerPlayRestriction(state, side, card)
  if (restriction) throw new Error(restriction)
  const costHandledByHandler = name === 'Ultra Ball' || name === 'Secret Box'
  if (!costHandledByHandler && card.effect && !/as if it were a .*Pokémon/i.test(card.effect)) {
    const [heldCard] = player.hand.splice(handIndex, 1)
    const cost = effectPlayCost(state, side, card)
    if (cost) {
      cost(() => {
        player.hand.unshift(heldCard)
        resolveTrainerPlay(state, side, 0, cardId, card, target, choice, kind)
      })
      return
    }
    player.hand.splice(handIndex, 0, heldCard)
  }

  resolveTrainerPlay(state, side, handIndex, cardId, card, target, choice, kind)
}

function resolveTrainerPlay(
  state: BattleState,
  side: BattleSide,
  handIndex: number,
  cardId: string,
  card: BattleCard,
  target: BattleTarget | undefined,
  choice: string | undefined,
  kind: ReturnType<typeof trainerKind>,
): void {
  const player = state.players[side]
  const name = card.name
  // Cards that require a choice before the card leaves the hand.
  if (name === 'Ultra Ball' && player.hand.length < 3) throw new Error('Ultra Ball needs 2 other cards in hand to discard')
  if (name === 'Secret Box' && player.hand.length < 4) throw new Error('Secret Box needs 3 other cards in hand to discard')
  if (name === 'Gutsy Pickaxe' && player.bench.length === 0) throw new Error('Gutsy Pickaxe needs a Benched Pokémon')

  player.hand.splice(handIndex, 1)
  if (kind === 'Stadium') {
    state.flags.stadiumPlayed = true
    const old = state.stadium
    const oldWasAreaZero = Boolean(old && isAreaZeroUnderdepths(state.cards[old.cardId]))
    if (old) {
      state.players[old.side].discard.push(old.cardId)
      log(state, old.side, 'stadium-replaced', { cardId: old.cardId })
    }
    state.stadium = { cardId, side }
    log(state, side, 'stadium', { cardId, name })
    if (old && oldWasAreaZero) {
      enforceBenchLimits(state, { forcedLimit: BENCH_SIZE, order: [old.side, otherSide(old.side)] })
    }
    const stadiumText = normalizeRuleText(card.effect ?? '')
    if (/can't have more than \d+ benched/i.test(stadiumText)) {
      enforceBenchLimits(state, { order: [side, otherSide(side)] })
    }
    const onPlay = stadiumOnPlayText(card.effect ?? '')
    if (onPlay && /^(?:When|Whenever|Upon playing|If you play)/i.test(onPlay)) {
      runEffectText(state, side, onPlay, { source: name, stadium: true, done: () => resolveKnockouts(state, false) })
    }
    return
  }
  if (kind === 'Supporter') {
    state.flags.supporterUsed = true
    state.flags.playedSupporterName = name
  }
  if (kind === 'Pokémon Tool') {
    const attachTool = (targetPokemon: BattlePokemon | null): void => {
      if (!targetPokemon) throw new Error('no Pokémon can hold this Tool')
      if (targetPokemon.tools.length >= 1) throw new Error('that Pokémon already has a Pokémon Tool attached')
      targetPokemon.tools.push(cardId)
      const toolCard = state.cards[cardId]
      const hpBonus = toolCard ? toolHpBonus(state, cardId, cardOf(state, targetPokemon)) : 0
      refreshPassiveHp(state, side)
      log(state, side, 'tool', { cardId, name, target: targetPokemon.cardId, hpBonus })
      resolveKnockouts(state, false)
    }
    if (target) attachTool(ownTarget(state, side, target))
    else chooseOwnPokemon(state, side, name, `Choose a Pokémon to attach ${name} to`, (p) => p.tools.length === 0, attachTool)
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
      chooseDeckCard(state, side, name, 'Arven: choose an Item card from your deck', (c) => c.supertype === 'Trainer' && trainerKind(c) === 'Item', false, (itemId) => {
        chooseDeckCard(state, side, name, 'Arven: choose a Pokémon Tool card from your deck', (c) => c.supertype === 'Trainer' && trainerKind(c) === 'Pokémon Tool', false, (toolId) => {
          if (itemId) player.hand.push(itemId)
          if (toolId) player.hand.push(toolId)
          shuffle(state, player.deck)
          log(state, side, 'trainer-effect', { name, item: itemId ?? null, tool: toolId ?? null })
          resolveKnockouts(state, false)
        })
      })
      return
    }
    case cardId === 'sv1-173' || name === 'Energy Switch': {
      const moveFrom = (fromTarget: BattlePokemon): void => {
        chooseEnergyFromPokemon(state, side, name, 'Energy Switch: choose a Basic Energy to move', fromTarget, isBasicEnergy, (energyIndex) => {
          const destinations = ownPokemonOptions(state, side, (p) => p !== fromTarget)
          if (destinations.length === 0) throw new Error('no other Pokémon to move Energy to')
          const finishMove = (toTarget: BattlePokemon): void => {
            const [energyId] = fromTarget.energy.splice(energyIndex, 1)
            if (!energyId) return
            toTarget.energy.push(energyId)
            log(state, side, 'trainer-effect', { name, from: fromTarget.cardId, to: toTarget.cardId, moved: 1 })
            resolveKnockouts(state, false)
          }
          if (destinations.length === 1) {
            finishMove(destinations[0].pokemon)
            return
          }
          askChoice(state, side, name, 'Energy Switch: choose the Pokémon to move the Energy to', destinations.map((entry) => entry.option), (optionId) => {
            const hit = destinations.find((entry) => entry.option.id === optionId)
            if (hit) finishMove(hit.pokemon)
          })
        })
      }
      const sources = ownPokemonOptions(state, side, (p) => p.energy.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c)) }))
      if (sources.length === 0) throw new Error('no Pokémon has a Basic Energy to move')
      const clickedSource = target ? pokemonAt(player, target) : null
      if (clickedSource && sources.some((entry) => entry.pokemon === clickedSource)) moveFrom(clickedSource)
      else if (sources.length === 1) moveFrom(sources[0].pokemon)
      else askChoice(state, side, name, 'Energy Switch: choose the Pokémon to move Energy from', sources.map((entry) => entry.option), (optionId) => {
        const hit = sources.find((entry) => entry.option.id === optionId)
        if (hit) moveFrom(hit.pokemon)
      })
      return
    }
    case cardId === 'sv1-171' || name === 'Energy Retrieval': {
      collectDiscardCards(state, side, name, 'Energy Retrieval: choose up to 2 Basic Energy cards from your discard pile', isBasicEnergy, 2, true, (ids) => {
        player.hand.push(...ids)
        log(state, side, 'trainer-effect', { name, found: ids.length })
        resolveKnockouts(state, false)
      })
      return
    }
    case cardId === 'sv1-172' || name === 'Energy Search': {
      chooseDeckCard(state, side, name, 'Energy Search: choose a Basic Energy card from your deck', isBasicEnergy, false, (found) => {
        if (found) player.hand.push(found)
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found: found ?? null })
        resolveKnockouts(state, false)
      })
      return
    }
    case cardId === 'sv1-168' || name === 'Crushing Hammer': {
      if (!coinFlip(state, side, 'Crushing Hammer')) {
        log(state, side, 'trainer-effect', { name, heads: false })
        resolveKnockouts(state, false)
        return
      }
      const targets = opponentPokemonOptions(state, side, (p) => p.energy.length > 0)
      if (targets.length === 0) {
        log(state, side, 'trainer-effect', { name, heads: true, target: null })
        resolveKnockouts(state, false)
        return
      }
      const discardFrom = (targetPokemon: BattlePokemon): void => {
        chooseEnergyFromPokemon(state, side, name, 'Crushing Hammer: choose an Energy to discard', targetPokemon, () => true, (energyIndex) => {
          const [energyId] = targetPokemon.energy.splice(energyIndex, 1)
          if (energyId) {
            foe.discard.push(energyId)
            log(state, foeSide, 'discard-energy', { pokemon: targetPokemon.cardId, count: 1 })
          }
          log(state, side, 'trainer-effect', { name, heads: true, target: targetPokemon.cardId, energyId: energyId ?? null })
          resolveKnockouts(state, false)
        })
      }
      if (targets.length === 1) discardFrom(targets[0].pokemon)
      else askChoice(state, side, name, 'Crushing Hammer: choose an opponent Pokémon with Energy', targets.map((entry) => entry.option), (optionId) => {
        const hit = targets.find((entry) => entry.option.id === optionId)
        if (hit) discardFrom(hit.pokemon)
      })
      return
    }
    case cardId === 'sv1-170' || name === 'Electric Generator': {
      const looked = player.deck.splice(0, Math.min(5, player.deck.length))
      const leftover = [...looked]
      let attached = 0
      const finish = (): void => {
        player.deck.push(...leftover)
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, attached, looked: looked.length })
        resolveKnockouts(state, false)
      }
      const step = (): void => {
        const energyIndexes = leftover
          .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
          .filter((entry): entry is { cardId: string; index: number; card: BattleCard } =>
            Boolean(entry.card && isBasicEnergy(entry.card) && entry.card.types[0] === 'Lightning'),
          )
        const benchTargets = ownPokemonOptions(state, side, (p) => player.bench.includes(p) && cardOf(state, p).types.includes('Lightning'))
        if (attached >= 2 || energyIndexes.length === 0 || benchTargets.length === 0) {
          finish()
          return
        }
        const options: BattleChoiceOption[] = energyIndexes.map((entry) => ({
          id: `looked-${entry.index}`,
          label: entry.card.name,
          kind: 'energy',
          cardId: entry.cardId,
        }))
        options.push({ id: 'skip', label: 'Done', kind: 'skip' })
        askChoice(state, side, name, 'Electric Generator: choose up to 2 Basic Lightning Energy cards to attach', options, (optionId) => {
          if (optionId === 'skip') {
            finish()
            return
          }
          const lookedIndex = Number(optionId.replace(/^looked-/, ''))
          const energyId = leftover[lookedIndex]
          if (!energyId) {
            step()
            return
          }
          askChoice(state, side, name, 'Electric Generator: choose a Benched Lightning Pokémon', benchTargets.map((entry) => entry.option), (targetId) => {
            const hit = benchTargets.find((entry) => entry.option.id === targetId)
            if (!hit) {
              step()
              return
            }
            leftover.splice(lookedIndex, 1)
            hit.pokemon.energy.push(energyId)
            attached++
            log(state, side, 'attach-search', { target: hit.pokemon.cardId, count: 1, energyType: 'Lightning' })
            step()
          })
        })
      }
      step()
      return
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
      collectDeckCards(state, side, name, 'Jacq: choose up to 2 Evolution Pokémon from your deck', (c) => c.supertype === 'Pokémon' && (stageOf(c) === 'Stage1' || stageOf(c) === 'Stage2'), 2, true, (ids) => {
        player.hand.push(...ids)
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found: ids })
        resolveKnockouts(state, false)
      })
      return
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
      collectDiscardCards(state, side, name, 'Miriam: choose up to 5 Pokémon from your discard pile', (c) => c.supertype === 'Pokémon', 5, true, (ids) => {
        player.deck.push(...ids)
        if (ids.length > 0) {
          shuffle(state, player.deck)
          drawCards(state, side, 3)
        }
        log(state, side, 'trainer-effect', { name, shuffled: ids.length })
        resolveKnockouts(state, false)
      })
      return
    }
    case cardId === 'sv1-180' || name === 'Nemona': {
      drawCards(state, side, 3)
      break
    }
    case cardId === 'sv1-181' || name === 'Nest Ball': {
      if (player.bench.length >= benchLimit(state, side)) {
        log(state, side, 'trainer-effect', { name, found: null, note: 'Bench is full' })
        resolveKnockouts(state, false)
        return
      }
      chooseDeckCard(state, side, name, 'Nest Ball: choose a Basic Pokémon from your deck', isBasicPokemon, false, (found) => {
        if (found) {
          const benched = makePokemon(state, side, found)
          player.bench.push(benched)
          triggerOnBenchAbility(state, side, benched)
        }
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found: found ?? null })
        resolveKnockouts(state, false)
      })
      return
    }
    case cardId === 'sv1-183' || name === 'Penny': {
      const returnBasic = (chosen: BattlePokemon | null): void => {
        if (!chosen || !isBasicPokemon(cardOf(state, chosen))) throw new Error('choose a Basic Pokémon in play')
        const wasActive = player.active === chosen
        player.hand.push(chosen.cardId, ...chosen.under, ...chosen.energy, ...chosen.tools)
        chosen.status = emptyStatus()
        if (!wasActive) {
          const index = player.bench.indexOf(chosen)
          if (index >= 0) player.bench.splice(index, 1)
          log(state, side, 'trainer-effect', { name, returned: chosen.cardId })
          resolveKnockouts(state, false)
          return
        }
        player.active = null
        if (player.bench.length === 0) {
          log(state, side, 'trainer-effect', { name, returned: chosen.cardId, discarded: true })
          finishBattle(state, foeSide, 'no-pokemon')
          return
        }
        const promote = (promoted: BattlePokemon): void => {
          const index = player.bench.indexOf(promoted)
          if (index >= 0) player.bench.splice(index, 1)
          player.active = promoted
          log(state, side, 'trainer-effect', { name, returned: chosen.cardId })
          log(state, side, 'promote', { cardId: promoted.cardId, name: cardOf(state, promoted).name })
          resolveKnockouts(state, false)
        }
        const benchEntries = ownPokemonOptions(state, side, (p) => player.bench.includes(p))
        if (benchEntries.length === 1) promote(benchEntries[0].pokemon)
        else askChoice(state, side, name, 'Penny: choose your new Active Pokémon', benchEntries.map((entry) => entry.option), (optionId) => {
          const hit = benchEntries.find((entry) => entry.option.id === optionId)
          if (hit) promote(hit.pokemon)
        })
      }
      const clicked = target ? pokemonAt(player, target) : null
      if (clicked && isBasicPokemon(cardOf(state, clicked))) returnBasic(clicked)
      else chooseOwnPokemon(state, side, name, 'Penny: choose a Basic Pokémon in play to return to your hand', (p) => isBasicPokemon(cardOf(state, p)), returnBasic)
      return
    }
    case cardId === 'sv1-182' || name === 'Pal Pad': {
      collectDiscardCards(state, side, name, 'Pal Pad: choose up to 2 Supporter cards from your discard pile', (c) => trainerKind(c) === 'Supporter', 2, true, (ids) => {
        player.deck.push(...ids)
        if (ids.length > 0) shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, shuffled: ids.length })
        resolveKnockouts(state, false)
      })
      return
    }
    case cardId === 'sv1-184' || name === 'Picnic Basket': {
      for (const s of SIDES) {
        for (const p of allPokemon(state.players[s])) healDamage(state, s, p, 30, name)
      }
      break
    }
    case cardId === 'sv1-185' || name === 'Poké Ball': {
      if (!coinFlip(state, side, 'Poké Ball')) {
        log(state, side, 'trainer-effect', { name, heads: false })
        resolveKnockouts(state, false)
        return
      }
      chooseDeckCard(state, side, name, 'Poké Ball: choose a Pokémon from your deck', (c) => c.supertype === 'Pokémon', false, (found) => {
        if (found) player.hand.push(found)
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, heads: true, found: found ?? null })
        resolveKnockouts(state, false)
      })
      return
    }
    case cardId === 'sv1-187' || name === 'Pokémon Catcher': {
      if (!coinFlip(state, side, 'Pokémon Catcher') || foe.bench.length === 0) {
        log(state, side, 'trainer-effect', { name, heads: false })
        resolveKnockouts(state, false)
        return
      }
      const benchEntries = opponentPokemonOptions(state, side, (p) => foe.bench.includes(p))
      const switchIn = (benchIndex: number): void => {
        if (!foe.bench[benchIndex]) return
        switchOpponentToBench(state, foeSide, benchIndex, 'Pokémon Catcher')
        log(state, side, 'trainer-effect', { name, heads: true, benchIndex })
        resolveKnockouts(state, false)
      }
      if (benchEntries.length === 1) {
        const optionIndex = benchEntries[0].option.target?.zone === 'bench' ? benchEntries[0].option.target.index : 0
        switchIn(optionIndex)
      } else {
        askChoice(state, side, name, "Pokémon Catcher: choose an opponent's Benched Pokémon to switch in", benchEntries.map((entry) => entry.option), (optionId) => {
          const t = targetFromOptionId(optionId)
          if (t?.zone === 'bench') switchIn(t.index)
        })
      }
      return
    }
    case cardId === 'sv1-188' || name === 'Potion': {
      const healChosen = (chosen: BattlePokemon | null): void => {
        if (chosen && chosen.hp < chosen.maxHp) healDamage(state, side, chosen, 30, name)
        log(state, side, 'trainer-effect', { name, target: chosen?.cardId ?? null })
        resolveKnockouts(state, false)
      }
      const clicked = target ? pokemonAt(player, target) : null
      if (clicked && clicked.hp < clicked.maxHp) healChosen(clicked)
      else chooseOwnPokemon(state, side, name, 'Potion: choose a damaged Pokémon to heal', (p) => p.hp < p.maxHp, healChosen)
      return
    }
    case cardId === 'sv1-186' || name === 'Pokégear 3.0': {
      const looked = player.deck.splice(0, Math.min(7, player.deck.length))
      const supporters = looked
        .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
        .filter((entry): entry is { cardId: string; index: number; card: BattleCard } => Boolean(entry.card && trainerKind(entry.card) === 'Supporter'))
      if (supporters.length === 0) {
        player.deck.push(...looked)
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, supporter: null })
        resolveKnockouts(state, false)
        return
      }
      const options: BattleChoiceOption[] = supporters.map((entry) => ({
        id: `looked-${entry.index}`,
        label: entry.card.name,
        kind: 'card',
        cardId: entry.cardId,
      }))
      options.push({ id: 'skip', label: 'None', kind: 'skip' })
      askChoice(state, side, name, 'Pokégear 3.0: choose a Supporter card to put into your hand (or None)', options, (optionId) => {
        let supporter: string | null = null
        if (optionId !== 'skip') {
          const index = Number(optionId.replace(/^looked-/, ''))
          if (Number.isInteger(index) && looked[index]) {
            const removed = looked.splice(index, 1)[0]
            player.hand.push(removed)
            supporter = removed
          }
        }
        player.deck.push(...looked)
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, supporter })
        resolveKnockouts(state, false)
      })
      return
    }
    case cardId === 'sv1-189' || cardId === 'sv1-190' || name === "Professor's Research (Professor Sada)" || name === "Professor's Research (Professor Turo)": {
      discardHand(state, side)
      drawCards(state, side, 7)
      log(state, side, 'trainer-effect', { name })
      break
    }
    case cardId === 'sv1-191' || name === 'Rare Candy': {
      if (player.turnsStarted <= 1) throw new Error('Rare Candy cannot be used on your first turn')
      const stage2Entries = player.hand
        .map((id, index) => ({ id, index, card: state.cards[id] }))
        .filter((entry): entry is { id: string; index: number; card: BattleCard } => Boolean(entry.card && stageOf(entry.card) === 'Stage2'))
      const basics = ownPokemonOptions(state, side, (p) => {
        if (stageOf(cardOf(state, p)) !== 'Basic') return false
        if (p.playedTurn >= state.turn) return false
        return stage2Entries.some((entry) => basicStage1Name(state, entry.card) === cardOf(state, p).name)
      })
      if (basics.length === 0) {
        const anyBasic = allPokemon(player).some((p) => stageOf(cardOf(state, p)) === 'Basic')
        if (anyBasic) throw new Error('Rare Candy cannot evolve a Pokémon put into play this turn or without a matching Stage 2 in hand')
        throw new Error('no Stage 2 card in hand matches a Basic Pokémon in play')
      }
      const evolveBasic = (basicPokemon: BattlePokemon): void => {
        const matches = player.hand
          .map((id, index) => ({ id, index, card: state.cards[id] }))
          .filter((entry): entry is { id: string; index: number; card: BattleCard } =>
            Boolean(entry.card && stageOf(entry.card) === 'Stage2' && basicStage1Name(state, entry.card) === cardOf(state, basicPokemon).name),
          )
        if (matches.length === 0) throw new Error('no Stage 2 card in hand evolves from that Basic')
        const doEvolve = (entry: { id: string; index: number }): void => {
          player.hand.splice(entry.index, 1)
          evolvePokemon(state, side, basicPokemon, entry.id, { rareCandy: true })
          log(state, side, 'trainer-effect', { name, target: basicPokemon.cardId })
          resolveKnockouts(state, false)
        }
        if (matches.length === 1) doEvolve(matches[0])
        else askChoice(state, side, name, 'Rare Candy: choose the Stage 2 card to evolve into', matches.map((entry) => ({
          id: `stage2-${entry.index}`,
          label: entry.card.name,
          kind: 'card',
          cardId: entry.id,
        })), (optionId) => {
          const index = Number(optionId.replace(/^stage2-/, ''))
          const hit = matches.find((entry) => entry.index === index)
          if (hit) doEvolve(hit)
        })
      }
      const clicked = target ? pokemonAt(player, target) : null
      if (clicked && stageOf(cardOf(state, clicked)) === 'Basic' && clicked.playedTurn < state.turn) {
        const hasMatch = stage2Entries.some((entry) => basicStage1Name(state, entry.card) === cardOf(state, clicked).name)
        if (hasMatch) {
          evolveBasic(clicked)
          return
        }
      }
      if (basics.length === 1) evolveBasic(basics[0].pokemon)
      else askChoice(state, side, name, 'Rare Candy: choose a Basic Pokémon in play to evolve', basics.map((entry) => entry.option), (optionId) => {
        const hit = basics.find((entry) => entry.option.id === optionId)
        if (hit) evolveBasic(hit.pokemon)
      })
      return
    }
    case cardId === 'sv1-194' || name === 'Switch': {
      if (player.bench.length === 0) throw new Error('no Benched Pokémon to switch in')
      const doSwitch = (index: number): void => {
        if (!player.bench[index]) throw new Error('choose a Benched Pokémon to switch in')
        switchActiveWithBench(state, side, index, 'Switch')
        log(state, side, 'trainer-effect', { name, benchIndex: index })
        resolveKnockouts(state, false)
      }
      if (target?.zone === 'bench' && player.bench[target.index]) doSwitch(target.index)
      else {
        const benchEntries = ownPokemonOptions(state, side, (p) => player.bench.includes(p))
        askChoice(state, side, name, 'Switch: choose a Benched Pokémon to switch into the Active Spot', benchEntries.map((entry) => entry.option), (optionId) => {
          const t = targetFromOptionId(optionId)
          if (t?.zone === 'bench') doSwitch(t.index)
        })
      }
      return
    }
    case name === 'Prime Catcher': {
      if (foe.bench.length === 0) throw new Error("Prime Catcher needs a Benched Pokémon on the opponent's side")
      if (player.bench.length === 0) throw new Error('Prime Catcher needs a Benched Pokémon on your side')
      const switchOwn = (index: number): void => {
        if (!player.bench[index]) return
        switchActiveWithBench(state, side, index, 'Prime Catcher')
        log(state, side, 'trainer-effect', { name, benchIndex: index })
        resolveKnockouts(state, false)
      }
      const afterOpponentSwitch = (): void => {
        if (target?.zone === 'bench' && player.bench[target.index]) {
          switchOwn(target.index)
          return
        }
        const ownEntries = ownPokemonOptions(state, side, (p) => player.bench.includes(p))
        if (ownEntries.length === 1) {
          switchOwn(player.bench.indexOf(ownEntries[0].pokemon))
          return
        }
        askChoice(state, side, name, 'Prime Catcher: choose your Benched Pokémon to switch in', ownEntries.map((entry) => entry.option), (optionId) => {
          const t = targetFromOptionId(optionId)
          if (t?.zone === 'bench') switchOwn(t.index)
        })
      }
      const benchEntries = opponentPokemonOptions(state, side, (p) => foe.bench.includes(p))
      if (benchEntries.length === 1) {
        const index = foe.bench.indexOf(benchEntries[0].pokemon)
        if (index >= 0) switchOpponentToBench(state, foeSide, index, name)
        afterOpponentSwitch()
        return
      }
      askChoice(state, side, name, "Prime Catcher: choose an opponent's Benched Pokémon to switch in", benchEntries.map((entry) => entry.option), (optionId) => {
        const t = targetFromOptionId(optionId)
        if (t?.zone === 'bench') switchOpponentToBench(state, foeSide, t.index, name)
        afterOpponentSwitch()
      })
      return
    }
    case cardId === 'sv1-195' || name === 'Team Star Grunt': {
      const targetPokemon = foe.active
      if (!targetPokemon || targetPokemon.energy.length === 0) throw new Error('opponent Active has no Energy')
      chooseEnergyFromPokemon(state, side, name, "Team Star Grunt: choose an Energy from your opponent's Active Pokémon", targetPokemon, () => true, (energyIndex) => {
        const [energyId] = targetPokemon.energy.splice(energyIndex, 1)
        if (energyId) foe.deck.unshift(energyId)
        log(state, side, 'trainer-effect', { name, energyId: energyId ?? null, target: targetPokemon.cardId })
        resolveKnockouts(state, false)
      })
      return
    }
    case cardId === 'sv1-196' || name === 'Ultra Ball': {
      const discardStep = (count: number, discarded: string[]): void => {
        chooseHandCard(state, side, name, `Ultra Ball: discard ${count === 0 ? 'a card' : 'another card'} from your hand`, () => true, false, (handIndex) => {
          if (handIndex == null) throw new Error('Ultra Ball needs 2 other cards in hand to discard')
          const [discardedId] = player.hand.splice(handIndex, 1)
          player.discard.push(discardedId)
          const nextDiscarded = [...discarded, discardedId]
          if (nextDiscarded.length < 2) {
            discardStep(nextDiscarded.length, nextDiscarded)
            return
          }
          chooseDeckCard(state, side, name, 'Ultra Ball: choose a Pokémon from your deck', (c) => c.supertype === 'Pokémon', false, (found) => {
            if (found) player.hand.push(found)
            shuffle(state, player.deck)
            log(state, side, 'trainer-effect', { name, discarded: nextDiscarded, found: found ?? null })
            resolveKnockouts(state, false)
          })
        })
      }
      discardStep(0, [])
      return
    }
    case name === 'Lillie\'s Determination': {
      shuffleHandIntoDeck(state, side)
      const count = player.prizes.length === 6 ? 8 : 6
      drawCards(state, side, count)
      log(state, side, 'trainer-effect', { name, drawn: count })
      break
    }
    case name === "Explorer's Guidance": {
      const looked = player.deck.splice(0, Math.min(6, player.deck.length))
      if (looked.length === 0) { log(state, side, 'trainer-effect', { name, found: [] }); break }
      const chosen: string[] = []
      const step = (): void => {
        if (chosen.length >= 2 || looked.length === 0) {
          player.discard.push(...looked)
          player.hand.push(...chosen)
          log(state, side, 'trainer-effect', { name, found: chosen, discarded: looked.length })
          resolveKnockouts(state, false)
          return
        }
        const options: BattleChoiceOption[] = looked.map((cardId, index) => ({
          id: `looked-${index}`, label: state.cards[cardId]?.name ?? cardId, kind: 'card', cardId,
        }))
        askChoice(state, side, name, `Explorer's Guidance: choose a card from the top ${looked.length} to put into your hand`, options, (optionId) => {
          const index = Number(optionId.replace(/^looked-/, ''))
          const chosenIndex = Number.isInteger(index) && looked[index] ? index : 0
          const [cardId] = looked.splice(chosenIndex, 1)
          chosen.push(cardId)
          step()
        })
      }
      step()
      return
    }
    case name === 'Boss\'s Orders': {
      if (foe.bench.length === 0) throw new Error("Boss's Orders needs a Benched Pokémon on the opponent's side")
      const benchEntries = opponentPokemonOptions(state, side, (p) => foe.bench.includes(p))
      const doSwitch = (optionId: string): void => {
        const hit = benchEntries.find((entry) => entry.option.id === optionId)
        if (!hit) return
        const index = foe.bench.indexOf(hit.pokemon)
        if (index >= 0) switchOpponentToBench(state, foeSide, index, name)
        log(state, side, 'trainer-effect', { name, target: hit.pokemon.cardId })
        resolveKnockouts(state, false)
      }
      if (benchEntries.length === 1) doSwitch(benchEntries[0].option.id)
      else askChoice(state, side, name, "Boss's Orders: choose an opponent's Benched Pokémon to switch in", benchEntries.map((entry) => entry.option), doSwitch)
      return
    }
    case name === 'Poké Pad': {
      const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && c.supertype === 'Pokémon' && !hasRuleBox(c)) })
      if (hasTarget) {
        chooseDeckCard(state, side, name, 'Poké Pad: choose a Pokémon without a Rule Box from your deck', (c) => c.supertype === 'Pokémon' && !hasRuleBox(c), false, (found) => {
          if (found) player.hand.push(found)
          shuffle(state, player.deck)
          log(state, side, 'trainer-effect', { name, found: found ?? null })
        })
      } else {
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found: null })
      }
      return
    }
    case name === 'Buddy-Buddy Poffin': {
      const space = benchLimit(state, side) - player.bench.length
      const hasBasic = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicPokemon(c) && (c.hp ?? 0) <= 70) })
      if (space > 0 && hasBasic) {
        collectDeckCards(state, side, name, 'Buddy-Buddy Poffin: choose up to 2 Basic Pokémon with 70 HP or less to put on your Bench', (c) => isBasicPokemon(c) && (c.hp ?? 0) <= 70, Math.min(2, space), true, (ids) => {
          for (const id of ids) {
            if (player.bench.length >= benchLimit(state, side)) break
            const benched = makePokemon(state, side, id)
            player.bench.push(benched)
            triggerOnBenchAbility(state, side, benched)
          }
          shuffle(state, player.deck)
          log(state, side, 'trainer-effect', { name, benched: ids })
          resolveKnockouts(state, false)
        })
      } else {
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, benched: [] })
      }
      return
    }
    case name === 'Night Stretcher': {
      const hasTarget = player.discard.some((id) => { const c = state.cards[id]; return Boolean(c && (c.supertype === 'Pokémon' || isBasicEnergy(c))) })
      if (hasTarget) {
        collectDiscardCards(state, side, name, 'Night Stretcher: choose a Pokémon or Basic Energy card from your discard pile', (c) => c.supertype === 'Pokémon' || isBasicEnergy(c), 1, false, (ids) => {
          if (ids[0]) player.hand.push(ids[0])
          log(state, side, 'trainer-effect', { name, found: ids[0] ?? null })
          resolveKnockouts(state, false)
        })
      } else {
        log(state, side, 'trainer-effect', { name, found: null })
      }
      return
    }
    case name === 'Crispin': {
      const hasFirst = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c)) })
      if (hasFirst) {
        chooseDeckCard(state, side, name, 'Crispin: choose a Basic Energy card from your deck', isBasicEnergy, false, (firstId) => {
          if (!firstId) return
          const firstType = state.cards[firstId]?.types[0]
          const secondPredicate = (c: BattleCard) => isBasicEnergy(c) && c.types[0] !== firstType
          const hasSecond = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && secondPredicate(c)) })
          if (!hasSecond) {
            player.hand.push(firstId)
            shuffle(state, player.deck)
            log(state, side, 'trainer-effect', { name, toHand: firstId, attached: null })
            resolveKnockouts(state, false)
            return
          }
          chooseDeckCard(state, side, name, 'Crispin: choose a second Basic Energy card of a different type from your deck', secondPredicate, false, (secondId) => {
            if (!secondId) {
              player.hand.push(firstId)
              shuffle(state, player.deck)
              log(state, side, 'trainer-effect', { name, toHand: firstId, attached: null })
              resolveKnockouts(state, false)
              return
            }
            player.hand.push(firstId)
            const finishAttach = (target: BattlePokemon | null): void => {
              if (target) target.energy.push(secondId)
              else player.hand.push(secondId)
              shuffle(state, player.deck)
              log(state, side, 'trainer-effect', { name, toHand: firstId, attached: secondId, target: target?.cardId ?? null })
              resolveKnockouts(state, false)
            }
            chooseOwnPokemon(state, side, name, 'Crispin: choose a Pokémon to attach the Energy to', () => true, finishAttach)
          })
        })
      } else {
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, toHand: null, attached: null })
      }
      return
    }
    case name === "Team Rocket's Petrel": {
      const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isTrainer(c)) })
      if (hasTarget) {
        chooseDeckCard(state, side, name, "Team Rocket's Petrel: choose a Trainer card from your deck", isTrainer, false, (found) => {
          if (found) player.hand.push(found)
          shuffle(state, player.deck)
          log(state, side, 'trainer-effect', { name, found: found ?? null })
        })
      } else {
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found: null })
      }
      return
    }
    case name === 'Hilda': {
      const finish = (ids: (string | null)[]): void => {
        const found = ids.filter((id): id is string => Boolean(id))
        player.hand.push(...found)
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found })
        resolveKnockouts(state, false)
      }
      const searchEnergy = (evoId: string | null): void => {
        const hasEnergy = player.deck.some((id) => state.cards[id]?.supertype === 'Energy')
        if (!hasEnergy) { finish([evoId]); return }
        chooseDeckCard(state, side, name, 'Hilda: choose an Energy card from your deck', (c) => c.supertype === 'Energy', false, (energyId) => finish([evoId, energyId]))
      }
      const hasEvolution = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && c.supertype === 'Pokémon' && (stageOf(c) === 'Stage1' || stageOf(c) === 'Stage2')) })
      if (hasEvolution) {
        chooseDeckCard(state, side, name, 'Hilda: choose an Evolution Pokémon from your deck', (c) => c.supertype === 'Pokémon' && (stageOf(c) === 'Stage1' || stageOf(c) === 'Stage2'), false, (evoId) => searchEnergy(evoId))
      } else {
        searchEnergy(null)
      }
      return
    }
    case name === 'Special Red Card': {
      if (foe.prizes.length > 3) throw new Error('Special Red Card needs the opponent to have 3 or fewer Prize cards remaining')
      const handSize = foe.hand.length
      foe.deck.push(...foe.hand)
      foe.hand = []
      if (handSize > 0) drawCards(state, foeSide, 3)
      log(state, side, 'trainer-effect', { name, bottomed: handSize, drawn: handSize > 0 ? 3 : 0 })
      break
    }
    case name === "Team Rocket's Transceiver": {
      const isRocketSupporter = (c: BattleCard) => isTrainer(c) && trainerKind(c) === 'Supporter' && c.name.includes('Team Rocket')
      const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isRocketSupporter(c)) })
      if (hasTarget) {
        chooseDeckCard(state, side, name, "Team Rocket's Transceiver: choose a Team Rocket Supporter from your deck", isRocketSupporter, false, (found) => {
          if (found) player.hand.push(found)
          shuffle(state, player.deck)
          log(state, side, 'trainer-effect', { name, found: found ?? null })
        })
      } else {
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found: null })
      }
      return
    }
    case name === 'Bug Catching Set': {
      const looked = player.deck.splice(0, Math.min(7, player.deck.length))
      const chosen: string[] = []
      const finishLook = (): void => {
        player.deck.push(...looked)
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, chosen })
        resolveKnockouts(state, false)
      }
      const stepLook = (): void => {
        if (chosen.length >= 2) { finishLook(); return }
        const entries = looked
          .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
          .filter((entry): entry is { cardId: string; index: number; card: BattleCard } => {
            const c = entry.card
            return Boolean(c && ((c.supertype === 'Pokémon' && c.types.includes('Grass')) || isBasicEnergyType(c, 'Grass')))
          })
        if (entries.length === 0) { finishLook(); return }
        const options: BattleChoiceOption[] = entries.map((entry) => ({
          id: `looked-${entry.index}`, label: entry.card.name, kind: 'card', cardId: entry.cardId,
        }))
        if (chosen.length > 0) options.push({ id: 'skip', label: 'Done', kind: 'skip' })
        askChoice(state, side, name, 'Bug Catching Set: choose up to 2 Grass Pokémon or Basic Grass Energy cards from the top 7', options, (optionId) => {
          if (optionId === 'skip') { finishLook(); return }
          const index = Number(optionId.replace(/^looked-/, ''))
          if (!Number.isInteger(index) || !looked[index]) { finishLook(); return }
          const [picked] = looked.splice(index, 1)
          chosen.push(picked)
          player.hand.push(picked)
          stepLook()
        })
      }
      stepLook()
      return
    }
    case name === 'Cyrano': {
      const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isPokemonEx(c)) })
      if (hasTarget) {
        collectDeckCards(state, side, name, 'Cyrano: choose up to 3 Pokémon ex from your deck', isPokemonEx, 3, true, (ids) => {
          player.hand.push(...ids)
          shuffle(state, player.deck)
          log(state, side, 'trainer-effect', { name, found: ids })
          resolveKnockouts(state, false)
        })
      } else {
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found: [] })
      }
      return
    }
    case name === 'Dawn': {
      const found: string[] = []
      const stages = ['Basic', 'Stage1', 'Stage2'] as const
      const finishDawn = (): void => {
        player.hand.push(...found)
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found })
        resolveKnockouts(state, false)
      }
      const searchStage = (index: number): void => {
        if (index >= stages.length) { finishDawn(); return }
        const stage = stages[index]
        const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && c.supertype === 'Pokémon' && stageOf(c) === stage) })
        if (!hasTarget) { searchStage(index + 1); return }
        chooseDeckCard(state, side, name, `Dawn: choose a ${stage === 'Basic' ? 'Basic' : stage === 'Stage1' ? 'Stage 1' : 'Stage 2'} Pokémon from your deck`, (c) => c.supertype === 'Pokémon' && stageOf(c) === stage, false, (id) => {
          if (id) found.push(id)
          searchStage(index + 1)
        })
      }
      searchStage(0)
      return
    }
    case name === 'Gwynn': {
      const discarded: string[] = []
      const finishGwynn = (): void => {
        if (discarded.length > 0) drawCards(state, side, discarded.length * 3)
        log(state, side, 'trainer-effect', { name, discarded, drawn: discarded.length * 3 })
        resolveKnockouts(state, false)
      }
      const stepDiscard = (): void => {
        if (discarded.length >= 2) { finishGwynn(); return }
        const hasTarget = player.hand.some((id) => { const c = state.cards[id]; return Boolean(c && c.supertype === 'Pokémon' && !hasRuleBox(c)) })
        if (!hasTarget) { finishGwynn(); return }
        chooseHandCard(state, side, name, 'Gwynn: choose a Pokémon without a Rule Box to discard (or Done)', (c) => c.supertype === 'Pokémon' && !hasRuleBox(c), true, (handIndex) => {
          if (handIndex == null) { finishGwynn(); return }
          const [discardedId] = player.hand.splice(handIndex, 1)
          player.discard.push(discardedId)
          discarded.push(discardedId)
          stepDiscard()
        })
      }
      stepDiscard()
      return
    }
    case name === 'Fighting Gong': {
      const predicate = (c: BattleCard) => (isBasicEnergyType(c, 'Fighting')) || (isBasicPokemon(c) && c.types.includes('Fighting'))
      const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && predicate(c)) })
      if (hasTarget) {
        chooseDeckCard(state, side, name, 'Fighting Gong: choose a Basic Fighting Energy or Basic Fighting Pokémon from your deck', predicate, false, (found) => {
          if (found) player.hand.push(found)
          shuffle(state, player.deck)
          log(state, side, 'trainer-effect', { name, found: found ?? null })
        })
      } else {
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found: null })
      }
      return
    }
    case name === "Team Rocket's Ariana": {
      const allRocket = allPokemon(player).every((p) => cardOf(state, p).name.includes("Team Rocket's"))
      const target = allRocket ? 8 : 5
      const drawCount = Math.max(0, target - player.hand.length)
      if (drawCount > 0) drawCards(state, side, drawCount)
      log(state, side, 'trainer-effect', { name, drawn: drawCount, target })
      break
    }
    case name === "Team Rocket's Proton": {
      const predicate = (c: BattleCard) => isBasicPokemon(c) && c.name.includes("Team Rocket's")
      const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && predicate(c)) })
      if (hasTarget) {
        collectDeckCards(state, side, name, "Team Rocket's Proton: choose up to 3 Basic Team Rocket's Pokémon from your deck", predicate, 3, true, (ids) => {
          player.hand.push(...ids)
          shuffle(state, player.deck)
          log(state, side, 'trainer-effect', { name, found: ids })
          resolveKnockouts(state, false)
        })
      } else {
        shuffle(state, player.deck)
        log(state, side, 'trainer-effect', { name, found: [] })
      }
      return
    }
    case name === "Team Rocket's Giovanni": {
      if (!cardOf(state, active!).name.includes("Team Rocket's")) throw new Error("Team Rocket's Giovanni needs your Active Team Rocket's Pokémon")
      const benchEntries = ownPokemonOptions(state, side, (p) => player.bench.includes(p) && cardOf(state, p).name.includes("Team Rocket's"))
      if (benchEntries.length === 0) throw new Error("no Benched Team Rocket's Pokémon to switch in")
      const switchOwn = (optionId: string): void => {
        const hit = benchEntries.find((entry) => entry.option.id === optionId)
        if (!hit) return
        const index = player.bench.indexOf(hit.pokemon)
        if (index < 0) return
        switchActiveWithBench(state, side, index, name)
        log(state, side, 'trainer-effect', { name, ownSwitch: hit.pokemon.cardId })
        if (foe.bench.length === 0) { resolveKnockouts(state, false); return }
        const foeEntries = opponentPokemonOptions(state, side, (p) => foe.bench.includes(p))
        const switchFoe = (foeOptionId: string): void => {
          const foeHit = foeEntries.find((entry) => entry.option.id === foeOptionId)
          if (!foeHit) return
          const foeIndex = foe.bench.indexOf(foeHit.pokemon)
          if (foeIndex >= 0) switchOpponentToBench(state, foeSide, foeIndex, name)
          log(state, side, 'trainer-effect', { name, foeSwitch: foeHit.pokemon.cardId })
          resolveKnockouts(state, false)
        }
        if (foeEntries.length === 1) switchFoe(foeEntries[0].option.id)
        else askChoice(state, side, name, "Team Rocket's Giovanni: choose an opponent's Benched Pokémon to switch in", foeEntries.map((entry) => entry.option), switchFoe)
      }
      if (benchEntries.length === 1) switchOwn(benchEntries[0].option.id)
      else askChoice(state, side, name, "Team Rocket's Giovanni: choose a Benched Team Rocket's Pokémon to switch in", benchEntries.map((entry) => entry.option), switchOwn)
      return
    }
    case name === 'Unfair Stamp' || name === "Team Rocket's Archer": {
      const ownKnockedOut = state.lastTurnKo?.side === side
      if (!ownKnockedOut) throw new Error(`${name} needs one of your Pokémon Knocked Out during your opponent's last turn`)
      if (name === "Team Rocket's Archer" && !state.lastTurnKo?.names.some((n) => n.includes("Team Rocket's"))) {
        throw new Error("Team Rocket's Archer needs a Team Rocket's Pokémon Knocked Out last turn")
      }
      shuffleHandIntoDeck(state, side)
      shuffleHandIntoDeck(state, foeSide)
      const ownDraw = 5
      const oppDraw = name === "Team Rocket's Archer" ? 3 : 2
      drawCards(state, side, ownDraw)
      drawCards(state, foeSide, oppDraw)
      log(state, side, 'trainer-effect', { name, ownDraw, oppDraw })
      break
    }
    case name === "Ciphermaniac's Codebreaking": {
      const count = Math.min(2, player.deck.length)
      if (count === 0) { log(state, side, 'trainer-effect', { name, found: [] }); break }
      collectDeckCards(state, side, name, "Ciphermaniac's Codebreaking: choose 2 cards from your deck to put on top", () => true, count, count === 1, (ids) => {
        shuffle(state, player.deck)
        player.deck.unshift(...ids)
        log(state, side, 'trainer-effect', { name, found: ids })
        resolveKnockouts(state, false)
      })
      return
    }
    case name === 'Secret Box': {
      const kinds = ['Item', 'Pokémon Tool', 'Supporter', 'Stadium'] as const
      const found: string[] = []
      const finishBox = (): void => {
        const ids: string[] = []
        const nextKind = (index: number): void => {
          if (index >= kinds.length) {
            shuffle(state, player.deck)
            player.hand.push(...ids)
            log(state, side, 'trainer-effect', { name, found: ids })
            resolveKnockouts(state, false)
            return
          }
          const kind = kinds[index]
          const hasTarget = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isTrainer(c) && trainerKind(c) === kind) })
          if (!hasTarget) { nextKind(index + 1); return }
          chooseDeckCard(state, side, name, `Secret Box: choose a ${kind} card from your deck`, (c) => isTrainer(c) && trainerKind(c) === kind, false, (id) => {
            if (id) ids.push(id)
            nextKind(index + 1)
          })
        }
        void found
        nextKind(0)
      }
      const discardStep = (count: number): void => {
        if (count >= 3) { finishBox(); return }
        chooseHandCard(state, side, name, `Secret Box: discard ${3 - count} more card${3 - count === 1 ? '' : 's'} from your hand`, () => true, false, (handIndex) => {
          if (handIndex == null) throw new Error('Secret Box needs 3 other cards in hand to discard')
          const [discardedId] = player.hand.splice(handIndex, 1)
          player.discard.push(discardedId)
          discardStep(count + 1)
        })
      }
      discardStep(0)
      return
    }
    case name === "Wally's Compassion": {
      const hasTarget = allPokemon(player).some((p) => isMegaEvolutionEx(cardOf(state, p)) && p.hp < p.maxHp)
      if (hasTarget) {
        chooseOwnPokemon(state, side, name, "Wally's Compassion: choose a damaged Mega Evolution Pokémon ex to heal", (p) => isMegaEvolutionEx(cardOf(state, p)) && p.hp < p.maxHp, (target) => {
          if (!target) return
          const healed = healPokemon(target, target.maxHp)
          const returned = healed > 0 ? [...target.energy] : []
          if (healed > 0) {
            player.hand.push(...target.energy)
            target.energy = []
          }
          log(state, side, 'trainer-effect', { name, target: target.cardId, healed, returned })
          resolveKnockouts(state, false)
        })
      } else {
        log(state, side, 'trainer-effect', { name, healed: 0 })
      }
      return
    }
    case name === 'Jumbo Ice Cream': {
      if (active && active.energy.length >= 3 && active.hp < active.maxHp) {
        const healed = healDamage(state, side, active, 80, name)
        log(state, side, 'trainer-effect', { name, target: active.cardId, healed })
        resolveKnockouts(state, false)
      } else {
        log(state, side, 'trainer-effect', { name, healed: 0 })
      }
      return
    }
    case name === "N's PP Up": {
      const benchTargets = player.bench.filter((p) => cardOf(state, p).name.includes("N's"))
      const hasEnergy = player.discard.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c)) })
      if (benchTargets.length > 0 && hasEnergy) {
        collectDiscardCards(state, side, name, "N's PP Up: choose a Basic Energy card from your discard pile", isBasicEnergy, 1, false, (ids) => {
          const energyId = ids[0]
          if (!energyId) return
          chooseOwnPokemon(state, side, name, "N's PP Up: choose a Benched N's Pokémon to attach the Energy to", (p) => player.bench.includes(p) && cardOf(state, p).name.includes("N's"), (target) => {
            if (target) target.energy.push(energyId)
            else player.discard.push(energyId)
            log(state, side, 'trainer-effect', { name, target: target?.cardId ?? null, energyId })
            resolveKnockouts(state, false)
          })
        })
      } else {
        log(state, side, 'trainer-effect', { name, attached: false })
      }
      return
    }
    case name === "Rosa's Encouragement": {
      if (player.prizes.length <= foe.prizes.length) throw new Error("Rosa's Encouragement needs you to have more Prize cards remaining")
      const stage2Targets = ownPokemonOptions(state, side, (p) => stageOf(cardOf(state, p)) === 'Stage2')
      const hasEnergy = player.discard.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c)) })
      if (stage2Targets.length > 0 && hasEnergy) {
        chooseOwnPokemon(state, side, name, "Rosa's Encouragement: choose a Stage 2 Pokémon to attach Energy to", (p) => stageOf(cardOf(state, p)) === 'Stage2', (target) => {
          if (!target) return
          collectDiscardCards(state, side, name, "Rosa's Encouragement: choose up to 2 Basic Energy cards from your discard pile", isBasicEnergy, 2, true, (ids) => {
            target.energy.push(...ids)
            log(state, side, 'trainer-effect', { name, target: target.cardId, attached: ids })
            resolveKnockouts(state, false)
          })
        })
      } else {
        log(state, side, 'trainer-effect', { name, attached: [] })
      }
      return
    }
    case name === 'Glass Trumpet': {
      const hasTera = allPokemon(player).some((p) => isTeraPokemon(cardOf(state, p)))
      const eligible = player.bench.filter((p) => cardOf(state, p).types.includes('Colorless'))
      const hasEnergy = player.discard.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c)) })
      if (hasTera && eligible.length > 0 && hasEnergy) {
        const attached: { target: string; energyId: string }[] = []
        const usedTargets = new Set<string>()
        const finishTrumpet = (): void => {
          log(state, side, 'trainer-effect', { name, attached })
          resolveKnockouts(state, false)
        }
        const stepTrumpet = (): void => {
          if (attached.length >= 2) { finishTrumpet(); return }
          const targets = player.bench
            .map((p, index) => ({ p, index }))
            .filter(({ p }) => cardOf(state, p).types.includes('Colorless') && !usedTargets.has(p.instanceId))
          const hasDiscardEnergy = player.discard.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c)) })
          if (targets.length === 0 || !hasDiscardEnergy) { finishTrumpet(); return }
          const options: BattleChoiceOption[] = targets.map(({ p, index }) => ({
            id: `bench-${index}`, label: cardOf(state, p).name, kind: 'target', cardId: p.cardId, target: { zone: 'bench', index },
          }))
          if (attached.length > 0) options.push({ id: 'skip', label: 'Done', kind: 'skip' })
          askChoice(state, side, name, 'Glass Trumpet: choose a Benched Colorless Pokémon to attach Energy to', options, (optionId) => {
            if (optionId === 'skip') { finishTrumpet(); return }
            const targetEntry = targets.find(({ index }) => `bench-${index}` === optionId)
            if (!targetEntry) { finishTrumpet(); return }
            collectDiscardCards(state, side, name, 'Glass Trumpet: choose a Basic Energy card from your discard pile', isBasicEnergy, 1, false, (ids) => {
              const energyId = ids[0]
              if (!energyId) { finishTrumpet(); return }
              targetEntry.p.energy.push(energyId)
              usedTargets.add(targetEntry.p.instanceId)
              attached.push({ target: targetEntry.p.cardId, energyId })
              stepTrumpet()
            })
          })
        }
        stepTrumpet()
      } else {
        log(state, side, 'trainer-effect', { name, attached: [] })
      }
      return
    }
    case cardId === 'sv1-198' || name === 'Youngster': {
      shuffleHandIntoDeck(state, side)
      drawCards(state, side, 5)
      log(state, side, 'trainer-effect', { name })
      break
    }
    case name === 'Marnie': {
      const bottomed: Record<BattleSide, number> = { player: 0, opponent: 0 }
      let anyPut = false
      for (const s of SIDES) {
        const p = state.players[s]
        bottomed[s] = p.hand.length
        if (p.hand.length > 0) {
          anyPut = true
          shuffle(state, p.hand)
          p.deck.push(...p.hand)
          p.hand = []
        }
      }
      if (anyPut) {
        drawCards(state, side, 5)
        drawCards(state, foeSide, 4)
      }
      log(state, side, 'trainer-effect', { name, bottomed, drew: anyPut })
      break
    }
    case name === 'Gutsy Pickaxe': {
      const topId = player.deck.shift()
      if (!topId) {
        log(state, side, 'trainer-effect', { name, revealed: null })
        break
      }
      const topCard = state.cards[topId]
      const isFightingEnergy = Boolean(topCard && isBasicEnergy(topCard) && topCard.types[0] === 'Fighting')
      if (!isFightingEnergy) {
        player.hand.push(topId)
        log(state, side, 'trainer-effect', { name, revealed: topId, toHand: true })
        break
      }
      if (player.bench.length === 0) {
        player.deck.unshift(topId)
        log(state, side, 'trainer-effect', { name, revealed: topId, attached: false })
        break
      }
      const attach = (target: BattlePokemon | null): void => {
        if (!target || !player.bench.includes(target)) {
          player.deck.unshift(topId)
          log(state, side, 'trainer-effect', { name, revealed: topId, attached: false })
          resolveKnockouts(state, false)
          return
        }
        target.energy.push(topId)
        log(state, side, 'trainer-effect', { name, revealed: topId, attached: true, target: target.cardId })
        resolveKnockouts(state, false)
      }
      if (player.bench.length === 1) attach(player.bench[0])
      else chooseOwnPokemon(state, side, name, 'Gutsy Pickaxe: choose a Benched Pokémon to attach the Fighting Energy to', (p) => player.bench.includes(p), attach)
      return
    }
    case name === 'Defiance Band' || name === 'Exp. Share' || name === 'Rock Chestplate' || name === 'Rocky Helmet' || name === 'Vitality Band': {
      // Tools are handled above before this switch; keep a guard for clarity.
      break
    }
    default: {
      // Resolve any Trainer that has no dedicated handler from its printed text.
      void choice
      void active
      const text = card.effect?.trim() || fallbackTrainerText(card)
      runEffectText(state, side, text, {
        source: name,
        trainer: true,
        done: () => resolveKnockouts(state, false),
      })
      return
    }
  }
  if (!state.pending) resolveKnockouts(state, false)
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

function attackerMatchesRuleSubject(state: BattleState, side: BattleSide, attacker: BattlePokemon, subject: string): boolean {
  const t = subject.toLowerCase()
  const card = cardOf(state, attacker)
  if (/this pok[eé]mon|the pok[eé]mon this card is attached to|that pok[eé]mon/.test(t)) return true
  const type = energyTypeFromText(subject)
  if (type && !card.types.some((x) => x.toLowerCase() === type.toLowerCase())) return false
  if (/basic pok[eé]mon/.test(t) && stageOf(card) !== 'Basic') return false
  if (/stage 2/.test(t) && stageOf(card) !== 'Stage2') return false
  if (/stage 1/.test(t) && stageOf(card) !== 'Stage1') return false
  if (/evolved pok[eé]mon|evolution pok[eé]mon/.test(t) && stageOf(card) === 'Basic') return false
  if (/pok[eé]mon-ex|pok[eé]mon ex/.test(t) && !(isPokemonEx(card) || card.subtypes.some((s) => /^ex$/i.test(s)))) return false
  if (/pok[eé]mon vmax/.test(t) && !card.subtypes.some((s) => /^VMAX$/i.test(s))) return false
  if (/pok[eé]mon vstar/.test(t) && !card.subtypes.some((s) => /^VSTAR$/i.test(s))) return false
  if (/pok[eé]mon v\b/.test(t) && !card.subtypes.some((s) => /^V$/i.test(s))) return false
  if (/pok[eé]mon-gx|pok[eé]mon gx/.test(t) && !card.subtypes.some((s) => /^GX$/i.test(s))) return false
  if (/rule box/.test(t) && !hasRuleBox(card)) return false
  if (/single strike/.test(t) && !card.subtypes.some((s) => /Single Strike/i.test(s))) return false
  if (/rapid strike/.test(t) && !card.subtypes.some((s) => /Rapid Strike/i.test(s))) return false
  if (/fusion strike/.test(t) && !card.subtypes.some((s) => /Fusion Strike/i.test(s))) return false
  if (/ancient/.test(t) && !card.subtypes.some((s) => /Ancient/i.test(s))) return false
  if (/future/.test(t) && !card.subtypes.some((s) => /Future/i.test(s))) return false
  if (/tera/.test(t) && !isTeraPokemon(card)) return false
  if (/has an ability/.test(t) && card.abilities.length === 0) return false
  if (/ultra beast/.test(t) && !card.subtypes.some((s) => /Ultra Beast/i.test(s))) return false
  if (/team rocket/.test(t) && !card.name.toLowerCase().includes("team rocket")) return false
  void side
  return true
}

function passiveEntryAffectsPokemon(state: BattleState, entry: { side: BattleSide; text: string; source: string; pokemon?: BattlePokemon; tool?: boolean; stadium?: boolean }, pokemon: BattlePokemon, targetSide: BattleSide): boolean {
  const t = entry.text.toLowerCase()
  if (entry.pokemon === pokemon) return true
  if (entry.stadium) {
    if (/your opponent's/.test(t) && entry.side === targetSide && !/both|each player/.test(t)) return false
    return /each|all|both|your opponent|your pok[eé]mon|pok[eé]mon in play|players?/.test(t)
  }
  if (!entry.pokemon) return false
  if (!/each of your pok[eé]mon|your pok[eé]mon in play|each [a-z]+ pok[eé]mon|both yours and your opponent|each pok[eé]mon in play|all of your pok[eé]mon|your basic pok[eé]mon|your evolved pok[eé]mon/i.test(t)) return false
  if (/your opponent's/.test(t) && entry.side === targetSide && !/both|each player/.test(t)) return false
  if (/your pok[eé]mon|each of your|all of your|your basic|your evolved/.test(t) && entry.side !== targetSide) return false
  const type = energyTypeFromText(t)
  if (type && !cardOf(state, pokemon).types.some((x) => x.toLowerCase() === type.toLowerCase())) return false
  if (/basic pok[eé]mon/.test(t) && stageOf(cardOf(state, pokemon)) !== 'Basic') return false
  if (/evolved pok[eé]mon|evolution pok[eé]mon/.test(t) && stageOf(cardOf(state, pokemon)) === 'Basic') return false
  if (/rule box/.test(t) && !hasRuleBox(cardOf(state, pokemon))) return false
  return true
}

function passiveRetreatLocked(state: BattleState, side: BattleSide, active: BattlePokemon): boolean {
  for (const entry of passiveRuleTexts(state)) {
    const t = entry.text.toLowerCase()
    if (!/can't retreat|cannot retreat/.test(t)) continue
    if (entry.pokemon) {
      const activeOnly = /as long as this pok[eé]mon is your active|this pok[eé]mon is your active/.test(t)
      if (activeOnly && state.players[entry.side].active !== entry.pokemon) continue
      if (entry.pokemon === active) return true
      if (/each of your pok[eé]mon|your pok[eé]mon in play|each [a-z]+ pok[eé]mon|all of your pok[eé]mon|both yours and your opponent|each pok[eé]mon in play/i.test(t)) {
        if (entry.side === side || /both|each player/.test(t)) return true
      }
      if (/your opponent's active pok[eé]mon can't retreat|your opponent's pok[eé]mon can't retreat/.test(t) && side === otherSide(entry.side)) return true
    } else if (entry.stadium) {
      if (/both players|each player|pok[eé]mon in play/.test(t)) return true
      if (/your opponent's/.test(t) && side === otherSide(entry.side)) return true
      if (/your pok[eé]mon/.test(t) && side === entry.side) return true
    }
  }
  for (const effect of activeTurnEffects(state)) {
    if (effect.kind !== 'retreat-lock') continue
    if (effect.targetInstanceId && effect.targetInstanceId !== active.instanceId) continue
    if (!effect.targetInstanceId && effect.side !== side && effect.targetSide !== side) continue
    if (effect.targetSide && effect.targetSide !== side) continue
    return true
  }
  return false
}

function passiveEnergyAttachLocked(state: BattleState, side: BattleSide, target: BattlePokemon, energyCard: BattleCard): boolean {
  for (const entry of passiveRuleTexts(state)) {
    const t = entry.text.toLowerCase()
    if (!/can't attach|cannot attach|can't be attached|cannot be attached|prevent .*attach/.test(t)) continue
    if (/your opponent|opponent's/.test(t)) {
      if (entry.side === side && !/both|each player/.test(t)) continue
      if (entry.stadium && side !== otherSide(entry.side)) continue
    } else if (entry.stadium) {
      if (/both players|each player|players can't/.test(t)) {
      } else if (entry.side !== side) continue
    } else if (entry.side !== side && !/both|each player/.test(t)) continue
    if (entry.pokemon && entry.pokemon !== target && !/each of your pok[eé]mon|your pok[eé]mon in play|each [a-z]+ pok[eé]mon/i.test(t)) continue
    const activeOnly = /as long as this pok[eé]mon is your active|this pok[eé]mon is your active/.test(t)
    if (activeOnly && entry.pokemon && state.players[entry.side].active !== entry.pokemon) continue
    if (/basic energy/.test(t) && !isBasicEnergy(energyCard)) continue
    if (/special energy/.test(t) && !isSpecialEnergy(energyCard)) continue
    if (/energy card|any energy|\benergy\b/.test(t) && energyCard.supertype !== 'Energy') continue
    const type = energyTypeFromText(t)
    if (type && !energyCard.types.some((x) => x.toLowerCase() === type.toLowerCase())) continue
    if (/from your hand/.test(t) && !/your opponent/.test(t) && /your hand/.test(t)) {
      // Attaching from hand is the normal path; no extra check needed.
    }
    if (/to pok[eé]mon ex|to pok[eé]mon v\b/.test(t) && !(isPokemonEx(cardOf(state, target)) || cardOf(state, target).subtypes.some((s) => /^V$/i.test(s)))) continue
    return true
  }
  return false
}

function attacksForPokemon(state: BattleState, pokemon: BattlePokemon): BattleAttack[] {
  const card = cardOf(state, pokemon)
  const attacks = [...card.attacks]
  if (!toolsSuppressed(state)) {
    for (const toolId of pokemon.tools) {
      const tool = state.cards[toolId]
      if (tool?.attacks?.length) attacks.push(...tool.attacks)
    }
  }
  return attacks
}

function passiveDamageReductionFor(
  state: BattleState,
  defenderSide: BattleSide,
  defender: BattlePokemon,
  attackerSide: BattleSide,
  attacker: BattlePokemon,
  attackerType: string,
): number {
  let reduction = 0
  const attackerCard = cardOf(state, attacker)
  for (const entry of passiveRuleTexts(state)) {
    const t = entry.text.toLowerCase()
    if (!/takes? (\d+) less damage|damage (?:done to [^.]*? )?(?:is )?reduced by (\d+)|prevent all damage (?:done to|from attacks)/i.test(t)) continue
    if (!passiveEntryAffectsPokemon(state, entry, defender, defenderSide)) continue
    if (entry.pokemon && entry.pokemon === defender && entry.tool && toolsSuppressed(state)) continue
    const holderType = /\{?(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy|Dragon|Colorless)\}? pok[eé]mon this card is attached to/i.exec(entry.text)?.[1]
    if (holderType && !cardOf(state, defender).types.some((x) => x.toLowerCase() === holderType.toLowerCase())) continue
    const subject = entry.pokemon
    if (subject && subject !== defender && /this pok[eé]mon|the pok[eé]mon this card is attached to/.test(t)) continue
    const qualifier = /(?:from attacks? (?:used by|done by|by)|by attacks? from) ([^.]+)/i.exec(entry.text)?.[1] ?? /\bfrom ([^.]+)/i.exec(entry.text)?.[1] ?? ''
    if (qualifier) {
      const q = qualifier.toLowerCase()
      if (/your opponent's/.test(q)) {
        if (attackerSide === entry.side && subject !== defender) continue
      }
      if (/^your pok[eé]mon|your [a-z]+ pok[eé]mon|each of your/.test(q)) {
        if (subject === defender && attackerSide === defenderSide && attacker === defender) continue
      }
      const type = energyTypeFromText(qualifier)
      if (type && attackerType.toLowerCase() !== type.toLowerCase() && !attackerCard.types.some((x) => x.toLowerCase() === type.toLowerCase())) continue
      if (/basic pok[eé]mon/.test(q) && stageOf(attackerCard) !== 'Basic') continue
      if (/pok[eé]mon-ex|pok[eé]mon ex/.test(q) && !(isPokemonEx(attackerCard) || attackerCard.subtypes.some((s) => /^ex$/i.test(s)))) continue
      if (/pok[eé]mon v\b/.test(q) && !attackerCard.subtypes.some((s) => /^V$/i.test(s))) continue
      if (/rule box/.test(q) && !hasRuleBox(attackerCard)) continue
      if (/evolved pok[eé]mon|evolution pok[eé]mon/.test(q) && stageOf(attackerCard) === 'Basic') continue
    }
    if (/prevent all damage/i.test(t)) { reduction = 999; continue }
    const amount = /takes? (\d+) less damage/i.exec(t)?.[1] ?? /reduced by (\d+)/i.exec(t)?.[1]
    if (amount) reduction += Number(amount)
  }
  for (const effect of activeTurnEffects(state)) {
    if (effect.kind !== 'prevent-damage' && effect.kind !== 'damage-reduce') continue
    if (effect.targetInstanceId && effect.targetInstanceId !== defender.instanceId) continue
    if (!effect.targetInstanceId && effect.side !== defenderSide && effect.targetSide !== defenderSide) continue
    if (effect.targetSide && effect.targetSide !== defenderSide) continue
    if (effect.kind === 'prevent-damage') reduction = 999
    else reduction += effect.amount ?? 0
  }
  return reduction
}

function passiveDamageBoostFor(state: BattleState, side: BattleSide, attacker: BattlePokemon, defender: BattlePokemon): number {
  let bonus = 0
  const defenderCard = cardOf(state, defender)
  for (const entry of passiveRuleTexts(state)) {
    const text = entry.text
    const t = text.toLowerCase()
    const holder = entry.pokemon
    if (entry.tool && (holder !== attacker || entry.side !== side)) continue
    const itUses = /attacks it uses do (\d+) more damage(?:\s*to ([^.(]+))?/i.exec(text)
    const itsAttacks = /its attacks do (\d+) more damage(?:\s*to ([^.(]+))?/i.exec(text)
    const generic = /attacks? (?:used by|of) ([^.]+?) do (\d+) more damage(?:\s*to ([^.(]+))?/i.exec(text)
    const increase = /damage (?:done|dealt) by ([^.]*?) is increased by (\d+)/i.exec(text)
    if (!generic && !itUses && !itsAttacks && !increase) continue
    const amount = Number(generic?.[2] ?? itUses?.[1] ?? itsAttacks?.[1] ?? increase?.[2] ?? 0)
    if (amount <= 0) continue
    const condCtx = { source: entry.source, pokemon: holder, chosenPokemon: holder } as EffectContext
    const condPrefix = /^if ([^,]+),\s*/i.exec(t)
    if (condPrefix && conditionMet(state, entry.side, condPrefix[1], condCtx) !== true) continue
    if (/\bpoisoned pok[eé]mon\b/.test(t) && !(holder && holder.status.poisoned)) continue
    if (/\bburned pok[eé]mon\b/.test(t) && !(holder && holder.status.burned)) continue
    if (/\basleep pok[eé]mon\b/.test(t) && !(holder && holder.status.asleep)) continue
    if (/\bparalyzed pok[eé]mon\b/.test(t) && !(holder && holder.status.paralyzed)) continue
    if (/\bconfused pok[eé]mon\b/.test(t) && !(holder && holder.status.confused)) continue
    const subjectText = generic?.[1] ?? increase?.[1] ?? ''
    const subject = subjectText.toLowerCase()
    const isThis = Boolean(itUses || itsAttacks) || /this pok[eé]mon|this card is attached to|the pok[eé]mon this card/.test(subject)
    if (isThis) {
      if (holder !== attacker) continue
    } else {
      if (/your opponent's/.test(subject)) {
        if (entry.side === side) continue
      } else if (/your pok[eé]mon|each of your|your [a-z]+ pok[eé]mon|all of your/.test(subject)) {
        if (entry.side !== side) continue
      } else if (/both players|each player|each pok[eé]mon in play|both yours and your opponent/.test(subject)) {
        // applies to all attackers
      } else if (holder && holder !== attacker) {
        if (!/each|all/.test(subject)) continue
      }
      if (holder === attacker && !attackerMatchesRuleSubject(state, side, attacker, subject) && !/each|all|both players|each player|pok[eé]mon in play/i.test(subject)) continue
      if (!attackerMatchesRuleSubject(state, side, attacker, subject) && !/each|all|both players|each player|pok[eé]mon in play|your opponent's/i.test(subject)) continue
      const type = energyTypeFromText(subject)
      if (type && !cardOf(state, attacker).types.some((x) => x.toLowerCase() === type.toLowerCase())) continue
    }
    const qualifier = (itUses?.[2] ?? itsAttacks?.[2] ?? generic?.[3] ?? '').toLowerCase()
    if (qualifier) {
      if (/pok[eé]mon[ -]?ex\b/.test(qualifier) && !(isPokemonEx(defenderCard) || defenderCard.subtypes.some((s) => /^ex$/i.test(s)))) continue
      if (/vmax\b/.test(qualifier) && !defenderCard.subtypes.some((s) => /^VMAX$/i.test(s))) continue
      if (/vstar\b/.test(qualifier) && !defenderCard.subtypes.some((s) => /^VSTAR$/i.test(s))) continue
      if (/pok[eé]mon v\b/.test(qualifier) && !defenderCard.subtypes.some((s) => /^V$/i.test(s))) continue
      if (/gx\b/.test(qualifier) && !defenderCard.subtypes.some((s) => /^GX$/i.test(s))) continue
      if (/rule box/.test(qualifier) && !hasRuleBox(defenderCard)) continue
      if (/\btera\b/.test(qualifier) && !isTeraPokemon(defenderCard)) continue
      if (/benched/.test(qualifier) && !state.players[otherSide(side)].bench.includes(defender)) continue
    }
    bonus += amount
  }
  for (const effect of activeTurnEffects(state)) {
    if (effect.kind !== 'damage-boost') continue
    if (effect.side !== side) continue
    const text = effect.text ?? ''
    if (effect.amount && effect.amount > 0) {
      if (attackerMatchesRuleSubject(state, side, attacker, text) || /your pok[eé]mon|each of your|all of your/i.test(text)) bonus += effect.amount
    }
  }
  return bonus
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
  } else if (/Flip a coin\. If heads, (?:put|place) (?:\d+ )?damage counters/i.test(text)) {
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
  if (hasSpecialEnergy(state, attacker, 'Double Turbo Energy') && !templeOfSinnohActive(state)) bonus -= 20
  bonus += passiveDamageBoostFor(state, side, attacker, defender)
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
  done: () => void,
): void {
  const text = attack.effect ?? ''
  if (!text) {
    done()
    return
  }
  let preventionLogged = false
  const blocked = (pokemon: BattlePokemon = defender): boolean => {
    if (!preventsAttackEffects(state, pokemon)) return false
    if (!preventionLogged) {
      preventionLogged = true
      logAttackEffectPrevented(state, side, pokemon, attack.name)
    }
    return true
  }
  const attackerCard = cardOf(state, attacker)
  const defenderCard = cardOf(state, defender)
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const benchDamage = (target: BattlePokemon, amount: number): void => {
    const owner = player.bench.includes(target) ? side : foe.bench.includes(target) ? foeSide : null
    if (owner && owner !== side) {
      const waveVeil = allPokemon(state.players[owner]).some((mon) => hasAbilityName(state, mon, 'Wave Veil') && !abilitySuppressed(state, owner, mon))
      if (waveVeil) {
        log(state, side, 'ability', { name: 'Wave Veil', target: target.cardId, prevented: amount })
        return
      }
    }
    target.hp = Math.max(0, target.hp - amount)
    log(state, side, 'bench-damage', { pokemon: target.cardId, damage: amount })
  }

  // Status conditions on the opponent's Active. Read the coin flip recorded
  // for this attack rather than the attack log entry that follows it.
  const coinEntries = [...state.log].reverse().filter((entry) => entry.type === 'coin' && entry.reason === attack.name)
  const heads = coinEntries[0]?.heads
  const flipCount = coinEntries.filter((entry) => entry.heads === true).length
  // A coin-gated Special Condition applies only on heads.
  const coinGatedStatus = /Flip a coin\. If heads,[^.]*(?:your opponent's Active Pokémon|the Defending Pokémon) is now/i.test(text)
  const applyStatus = !coinGatedStatus || heads === true
  const statusClause = /(?:your opponent's Active Pokémon|the Defending Pokémon) is now ([^.]*)\./i.exec(text)?.[1] ?? ''
  const grantsCondition = (condition: string) => new RegExp(`\\b${condition}\\b`, 'i').test(statusClause)
  if (applyStatus) {
    if (grantsCondition('Asleep') && !blocked()) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Asleep')) applySpecialCondition(defender, 'Asleep')
    }
    if (grantsCondition('Poisoned') && !blocked()) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Poisoned')) {
        applySpecialCondition(defender, 'Poisoned')
        const specialCount = poisonCounterCountForAttack(state, attacker, text, attack)
        if (specialCount != null) defender.status.poisonCounters = specialCount
      }
    }
    if (grantsCondition('Burned') && !blocked()) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Burned')) applySpecialCondition(defender, 'Burned')
    }
    if (grantsCondition('Paralyzed') && !blocked()) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Paralyzed')) applySpecialCondition(defender, 'Paralyzed')
    }
    if (grantsCondition('Confused') && !blocked()) {
      if (canBeAffectedByCondition(state, foeSide, defender, 'Confused')) {
        applySpecialCondition(defender, 'Confused')
        const confusionCount = /(?:Put|Place) (\d+) damage counters instead of 3 on that Pokémon for this Special Condition\./i.exec(text)
        if (confusionCount) defender.status.confusionCounters = Number(confusionCount[1])
      }
    }
  }
  // Attacks that increase Poison counters while the Active is already Poisoned.
  const poisonInstead = /If your opponent['’]s Active Pokémon is Poisoned, (?:put|place) (\d+) damage counters instead of 1 on that Pokémon between turns\./i.exec(text)
  if (poisonInstead && defender.status.poisoned && !blocked()) {
    defender.status.poisonCounters = Number(poisonInstead[1])
  }
  const poisonMore = /If (?:your opponent['’]s Active Pokémon|the Defending Pokémon) is Poisoned, (?:put|place) (\d+) more damage counters on that Pokémon between turns\. This effect can be applied more than once\./i.exec(text)
  if (poisonMore && defender.status.poisoned && !blocked()) {
    defender.status.poisonCounters += Number(poisonMore[1])
  }
  if (/Flip a coin\. If heads, your opponent's Active Pokémon is now Paralyzed\./.test(text) && heads === true && !blocked()) {
    if (canBeAffectedByCondition(state, foeSide, defender, 'Paralyzed')) applySpecialCondition(defender, 'Paralyzed')
  }
  if (/Flip a coin\. If heads, your opponent's Active Pokémon is now Burned\./.test(text) && heads === true && !blocked()) {
    if (canBeAffectedByCondition(state, foeSide, defender, 'Burned')) applySpecialCondition(defender, 'Burned')
  }
  if (/Flip a coin\. If heads, choose a Special Condition\. Your opponent's Active Pokémon is now affected by that Special Condition\./.test(text) && heads === true && !blocked()) {
    const conditions = ['Asleep', 'Burned', 'Confused', 'Paralyzed', 'Poisoned'].filter((condition) =>
      canBeAffectedByCondition(state, foeSide, defender, condition),
    )
    if (conditions.length > 0) {
      askChoice(state, side, attack.name, 'Choose a Special Condition for the Defending Pokémon (or skip)', [
        ...conditions.map((condition) => ({ id: condition, label: condition, kind: 'condition' as const })),
        { id: 'skip', label: 'None', kind: 'skip' as const },
      ], (optionId) => {
        if (optionId !== 'skip' && canBeAffectedByCondition(state, foeSide, defender, optionId)) {
          applySpecialCondition(defender, optionId)
          log(state, side, 'attack-condition', { condition: optionId, target: defender.cardId })
        }
        done()
      })
      return
    }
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
    const amount = Number(/Heal (\d+) damage/.exec(text)![1])
    const damaged = ownPokemonOptions(state, side, (p) => p.hp < p.maxHp)
    if (damaged.length > 0) {
      const finishHeal = (target: BattlePokemon | null): void => {
        if (target) healDamage(state, side, target, amount, attack.name)
        done()
      }
      if (damaged.length === 1) finishHeal(damaged[0].pokemon)
      else askChoice(state, side, attack.name, `Heal ${amount} damage: choose one of your Pokémon`, damaged.map((entry) => entry.option), (optionId) => {
        const hit = damaged.find((entry) => entry.option.id === optionId)
        finishHeal(hit?.pokemon ?? null)
      })
      return
    }
  }
  if (/Heal (\d+) damage from 1 of your Benched Pokémon\./.test(text)) {
    const amount = Number(/Heal (\d+) damage/.exec(text)![1])
    const damaged = ownPokemonOptions(state, side, (p) => player.bench.includes(p) && p.hp < p.maxHp)
    if (damaged.length > 0) {
      const finishHeal = (target: BattlePokemon | null): void => {
        if (target) healDamage(state, side, target, amount, attack.name)
        done()
      }
      if (damaged.length === 1) finishHeal(damaged[0].pokemon)
      else askChoice(state, side, attack.name, `Heal ${amount} damage: choose one of your Benched Pokémon`, damaged.map((entry) => entry.option), (optionId) => {
        const hit = damaged.find((entry) => entry.option.id === optionId)
        finishHeal(hit?.pokemon ?? null)
      })
      return
    }
  }
  if (/Flip a coin\. If heads, this attack does (\d+) more damage, and heal (\d+) damage from this Pokémon\./.test(text) && heads === true) {
    healDamage(state, side, attacker, Number(/heal (\d+) damage/.exec(text)![1]), attack.name)
  }
  // Bench and spread damage.
  if (/This attack also does (\d+) damage to each of your Benched Pokémon\./.test(text)) {
    const amount = Number(/also does (\d+) damage to each of your Benched/.exec(text)![1])
    for (const p of player.bench) benchDamage(p, amount)
  }
  if (/This attack also does (\d+) damage to 1 of your opponent's Benched Pokémon\./.test(text)) {
    const amount = Number(/also does (\d+) damage to 1 of your opponent's Benched/.exec(text)![1])
    const benchEntries = opponentPokemonOptions(state, side, (p) => foe.bench.includes(p))
    if (benchEntries.length > 0) {
      const hitBench = (target: BattlePokemon | null): void => {
        if (target) benchDamage(target, amount)
        done()
      }
      if (benchEntries.length === 1) hitBench(benchEntries[0].pokemon)
      else askChoice(state, side, attack.name, `Choose an opponent's Benched Pokémon to do ${amount} damage to`, benchEntries.map((entry) => entry.option), (optionId) => {
        const hit = benchEntries.find((entry) => entry.option.id === optionId)
        hitBench(hit?.pokemon ?? null)
      })
      return
    }
  }
  const jumpCoin = /Flip a coin\. If heads, this attack does (\d+) damage to 1 of your opponent's Pokémon/.test(text)
  if (/This attack does (\d+) damage to 1 of your opponent's Pokémon\./.test(text) && (!jumpCoin || heads === true)) {
    const amount = Number(/does (\d+) damage to 1 of your opponent's Pokémon/.exec(text)![1])
    const targets = opponentPokemonOptions(state, side, (p) => p.hp > 0)
    if (targets.length > 0) {
      const hitOne = (target: BattlePokemon | null): void => {
        if (target) benchDamage(target, amount)
        done()
      }
      if (targets.length === 1) hitOne(targets[0].pokemon)
      else askChoice(state, side, attack.name, `Choose an opponent's Pokémon to do ${amount} damage to`, targets.map((entry) => entry.option), (optionId) => {
        const hit = targets.find((entry) => entry.option.id === optionId)
        hitOne(hit?.pokemon ?? null)
      })
      return
    }
  }
  const multiTarget = /This attack does (\d+) damage to (\d+) of your opponent's Pokémon\./.exec(text)
  if (multiTarget && Number(multiTarget[2]) >= 2) {
    const amount = Number(multiTarget[1])
    let left = Math.min(Number(multiTarget[2]), allPokemon(foe).length)
    const picked = new Set<BattlePokemon>()
    const step = (): void => {
      if (left <= 0) {
        done()
        return
      }
      const targets = opponentPokemonOptions(state, side, (p) => p.hp > 0 && !picked.has(p))
      if (targets.length === 0) {
        done()
        return
      }
      const hit = (target: BattlePokemon | null): void => {
        if (target) {
          picked.add(target)
          benchDamage(target, amount)
        }
        left--
        step()
      }
      if (left === 1 && targets.length === 1) hit(targets[0].pokemon)
      else askChoice(state, side, attack.name, `Choose an opponent's Pokémon to do ${amount} damage to (${left} remaining)`, targets.map((entry) => entry.option), (optionId) => {
        const found = targets.find((entry) => entry.option.id === optionId)
        hit(found?.pokemon ?? null)
      })
    }
    step()
    return
  }
  // Energy discard, moving and attachment.
  const discardMatch = /Discard (\d+) \{(\w+)\} Energy from this Pokémon\./.exec(text)
  if (discardMatch) discardEnergyFrom(state, side, attacker, Number(discardMatch[1]), discardMatch[2])
  if (/Discard an Energy from this Pokémon\./.test(text)) discardEnergyFrom(state, side, attacker, 1)
  if (/Discard a \{(\w+)\} Energy from this Pokémon\./.test(text)) {
    const type = /Discard a \{(\w+)\} Energy/.exec(text)![1]
    discardEnergyFrom(state, side, attacker, 1, type)
  }
  if (/Discard all Energy from this Pokémon(?:\.| and place)/.test(text)) discardEnergyFrom(state, side, attacker, 99)
  if (/Discard 3 Energy from this Pokémon\./.test(text)) discardEnergyFrom(state, side, attacker, 3)
  if (/Discard 2 Energy from this Pokémon\. If you discarded any Energy in this way, your opponent shuffles their Active Pokémon and all attached cards into their deck\./.test(text)) {
    const discarded = discardEnergyFrom(state, side, attacker, 2)
    if (discarded > 0 && !blocked()) {
      const victim = foe.active
      if (victim) {
        foe.deck.push(victim.cardId, ...victim.under, ...victim.energy, ...victim.tools)
        shuffle(state, foe.deck)
        foe.active = null
        log(state, side, 'shuffle-into-deck', { pokemon: victim.cardId, targetSide: foeSide })
        if (foe.bench.length > 0) foe.active = foe.bench.shift() as BattlePokemon
        else finishBattle(state, side, 'no-pokemon')
      }
    }
  }
  const returnEnergyMatch = /(You may )?[Pp]ut (an|\d+) Energy attached to your opponent's Active Pokémon into their hand\./.exec(text)
  if (returnEnergyMatch && defender.energy.length > 0) {
    const optionalReturn = Boolean(returnEnergyMatch[1])
    const requestedReturn = returnEnergyMatch[2] === 'an' ? 1 : Number(returnEnergyMatch[2])
    if (!blocked()) {
      const returnNow = (): void => {
        const count = Math.min(requestedReturn, defender.energy.length)
        for (let i = 0; i < count; i++) {
          const energyId = defender.energy.shift()
          if (!energyId) break
          foe.hand.push(energyId)
          log(state, side, 'return-energy', { pokemon: defender.cardId, energyId })
        }
        done()
      }
      if (!optionalReturn) {
        returnNow()
        return
      }
      askChoice(state, side, attack.name, `Put ${requestedReturn === 1 ? 'an' : requestedReturn} Energy attached to your opponent's Active Pokémon into their hand?`, [
        { id: 'yes', label: 'Yes', kind: 'confirm' },
        { id: 'no', label: 'No', kind: 'skip' },
      ], (optionId) => {
        if (optionId === 'yes' && defender.energy.length > 0) returnNow()
        else done()
      })
      return
    }
  }
  if (/Move an Energy from your opponent's Active Pokémon to 1 of their Benched Pokémon\./.test(text)) {
    if (defender.energy.length > 0 && foe.bench.length > 0 && !blocked()) {
      const benchEntries = opponentPokemonOptions(state, side, (p) => foe.bench.includes(p))
      const moveTo = (target: BattlePokemon | null): void => {
        if (!target) {
          done()
          return
        }
        const energyId = defender.energy.shift()
        if (energyId) target.energy.push(energyId)
        log(state, side, 'move-energy', { from: defender.cardId, to: target.cardId })
        done()
      }
      if (benchEntries.length === 1) moveTo(benchEntries[0].pokemon)
      else askChoice(state, side, attack.name, "Choose an opponent's Benched Pokémon to move the Energy to", benchEntries.map((entry) => entry.option), (optionId) => {
        const hit = benchEntries.find((entry) => entry.option.id === optionId)
        moveTo(hit?.pokemon ?? null)
      })
      return
    }
  }
  // Attacks that put or place damage counters on the opponent's Pokémon.
  // Skip clauses whose count or timing depends on a condition this handler
  // does not evaluate rather than applying a partial effect.
  const complexCounterText =
    /instead|Then, |this attack also does|at the end of your opponent's next turn|^If .*?(?:put|place)|For each .*?(?:put|place)/i.test(text)
  const counterCoinGate = /Flip a coin\./.test(text) && /If heads, (?:put|place)/i.test(text)
  if ((!counterCoinGate || heads === true) && !complexCounterText) {
    const countersSelfLock = /During your next turn, this Pokémon can't attack\./.test(text)
    const activeCounters = /(?:Put|Place) (\d+) damage counters on your opponent's Active Pokémon\./i.exec(text)
    if (activeCounters) {
      const counters = Number(activeCounters[1])
      if (counters > 0 && !blocked()) placeDamageCountersOn(state, side, defender, counters, attack.name)
    }
    const activePerHand = /Place (\d+) damage counters on your opponent's Active Pokémon for each card in your hand\./.exec(text)
    if (activePerHand) {
      const counters = Number(activePerHand[1]) * player.hand.length
      if (counters > 0 && !blocked()) placeDamageCountersOn(state, side, defender, counters, attack.name)
    }
    const activePerBench = /Put (\d+) damage counters on your opponent's Active Pokémon for each of your opponent's Benched Pokémon\./.exec(text)
    if (activePerBench) {
      const counters = Number(activePerBench[1]) * foe.bench.length
      if (counters > 0 && !blocked()) placeDamageCountersOn(state, side, defender, counters, attack.name)
    }
    const activePerPrize = /Put (\d+) damage counters on your opponent's Active Pokémon for each Prize card your opponent has taken\./.exec(text)
    if (activePerPrize) {
      const counters = Number(activePerPrize[1]) * Math.max(0, PRIZE_COUNT - foe.prizes.length)
      if (counters > 0 && !blocked()) placeDamageCountersOn(state, side, defender, counters, attack.name)
    }
    const activeUntil = /(?:Put|Place) damage counters on your opponent's Active Pokémon until its remaining HP is (\d+)\./.exec(text)
    if (activeUntil && !/If you placed any damage counters in this way/.test(text)) {
      const remaining = Number(activeUntil[1])
      const counters = Math.max(0, Math.ceil((defender.hp - remaining) / 10))
      if (counters > 0 && !blocked()) placeDamageCountersOn(state, side, defender, counters, attack.name)
    }

    const chosenCounters = /(?:Put|Place) (\d+) damage counters on 1 of your opponent's (Benched )?Pokémon\./i.exec(text)
    if (chosenCounters) {
      if (countersSelfLock) attacker.noAttackTurn = state.turn + 2
      const counters = Number(chosenCounters[1])
      const benchOnly = Boolean(chosenCounters[2])
      const pool = (benchOnly ? [...foe.bench] : [foe.active, ...foe.bench]).filter((p): p is BattlePokemon => Boolean(p && p.hp > 0))
      const protectedTarget = pool.find((p) => preventsAttackEffects(state, p))
      if (protectedTarget) blocked(protectedTarget)
      const targets = opponentPokemonOptions(state, side, (p) => pool.includes(p) && !preventsAttackEffects(state, p))
      if (targets.length === 0) {
        done()
        return
      }
      const place = (target: BattlePokemon | null): void => {
        if (target && counters > 0) placeDamageCountersOn(state, side, target, counters, attack.name)
        done()
      }
      if (targets.length === 1) place(targets[0].pokemon)
      else askChoice(state, side, attack.name, `Choose an opponent's Pokémon to place ${counters} damage counters on`, targets.map((entry) => entry.option), (optionId) => {
        const hit = targets.find((entry) => entry.option.id === optionId)
        place(hit?.pokemon ?? null)
      })
      return
    }
    const chosenUntil = /(?:Put|Place) damage counters on 1 of your opponent's Pokémon until its remaining HP is (\d+)\./.exec(text)
    if (chosenUntil) {
      const remaining = Number(chosenUntil[1])
      const pool = [foe.active, ...foe.bench].filter((p): p is BattlePokemon => Boolean(p && p.hp > 0))
      const protectedTarget = pool.find((p) => preventsAttackEffects(state, p))
      if (protectedTarget) blocked(protectedTarget)
      const targets = opponentPokemonOptions(state, side, (p) => pool.includes(p) && !preventsAttackEffects(state, p))
      if (targets.length === 0) {
        done()
        return
      }
      const place = (target: BattlePokemon | null): void => {
        if (target) {
          const counters = Math.max(0, Math.ceil((target.hp - remaining) / 10))
          if (counters > 0) placeDamageCountersOn(state, side, target, counters, attack.name)
        }
        done()
      }
      if (targets.length === 1) place(targets[0].pokemon)
      else askChoice(state, side, attack.name, `Choose an opponent's Pokémon to put damage counters on until it has ${remaining} HP`, targets.map((entry) => entry.option), (optionId) => {
        const hit = targets.find((entry) => entry.option.id === optionId)
        place(hit?.pokemon ?? null)
      })
      return
    }

    const spreadBench = /(?:Put|Place) (\d+) damage counters on your opponent's Benched Pokémon in any way you like\./i.exec(text)
    const spreadAll = /(?:Put|Place) (\d+) damage counters on your opponent's Pokémon in any way you like\./i.exec(text)
    if ((spreadBench || spreadAll) && !/(?:put|place) \d+ damage counters (?:on them )?instead/i.test(text)) {
      if (countersSelfLock) attacker.noAttackTurn = state.turn + 2
      const benchOnly = Boolean(spreadBench)
      const total = Number((spreadBench ?? spreadAll)![1])
      let left = total
      const step = (): void => {
        if (left <= 0) {
          done()
          return
        }
        const pool = (benchOnly ? [...foe.bench] : [foe.active, ...foe.bench]).filter((p): p is BattlePokemon => Boolean(p && p.hp > 0))
        const protectedTarget = pool.find((p) => preventsAttackEffects(state, p))
        if (protectedTarget) blocked(protectedTarget)
        const targets = opponentPokemonOptions(state, side, (p) => pool.includes(p) && !preventsAttackEffects(state, p))
        if (targets.length === 0) {
          done()
          return
        }
        const place = (target: BattlePokemon | null): void => {
          if (target) {
            placeDamageCountersOn(state, side, target, 1, attack.name)
            left--
            step()
          }
        }
        askChoice(state, side, attack.name, `Put ${total} damage counters on your opponent's ${benchOnly ? 'Benched ' : ''}Pokémon (${left} remaining): choose a Pokémon`, targets.map((entry) => entry.option), (optionId) => {
          const found = targets.find((entry) => entry.option.id === optionId)
          place(found?.pokemon ?? null)
        })
      }
      step()
      return
    }
  }

  // Conditional and delayed damage-counter clauses.
  if ((!counterCoinGate || heads === true) && complexCounterText) {
    const delayed =
      /At the end of your opponent's next turn, (?:put|place) (\d+) damage counters? on (?:the Defending Pokémon|your opponent's Active Pokémon)\./i.exec(text) ??
      /(?:Put|Place) (\d+) damage counters? on (?:the Defending Pokémon|your opponent's Active Pokémon) at the end of your opponent's next turn\./i.exec(text)
    if (delayed) {
      const counters = Number(delayed[1])
      if (counters > 0 && !blocked()) {
        scheduleDelayedCounters(state, side, foeSide, defender, counters, attack.name)
      }
      done()
      return
    }

    const mismagius = /^If your opponent's Active Pokémon is affected by a Special Condition, (?:put|place) (\d+) damage counters? on 1 of your opponent's Benched Pokémon\./i.exec(text)
    if (mismagius) {
      const counters = Number(mismagius[1])
      if (hasAnySpecialCondition(defender)) {
        const pool = foe.bench.filter((p) => p.hp > 0)
        const protectedTarget = pool.find((p) => preventsAttackEffects(state, p))
        if (protectedTarget) blocked(protectedTarget)
        const targets = opponentPokemonOptions(state, side, (p) => pool.includes(p) && !preventsAttackEffects(state, p))
        if (targets.length > 0) {
          const place = (target: BattlePokemon | null): void => {
            if (target && counters > 0) placeDamageCountersOn(state, side, target, counters, attack.name)
            done()
          }
          if (targets.length === 1) place(targets[0].pokemon)
          else askChoice(state, side, attack.name, `Choose an opponent's Benched Pokémon to place ${counters} damage counters on`, targets.map((entry) => entry.option), (optionId) => {
            const hit = targets.find((entry) => entry.option.id === optionId)
            place(hit?.pokemon ?? null)
          })
          return
        }
      }
      done()
      return
    }

    const matchaSpin = /^If you have (\d+) or more Pokémon that have the Hide 'n' Sneak Ability in your discard pile, (?:put|place) (\d+) damage counters? on each of your opponent's Pokémon\./i.exec(text)
    if (matchaSpin) {
      const needed = Number(matchaSpin[1])
      const counters = Number(matchaSpin[2])
      const inDiscard = player.discard.filter((id) =>
        battleCardInState(state, id)?.abilities.some((ability) => ability.name === "Hide 'n' Sneak"),
      ).length
      if (inDiscard >= needed && counters > 0) {
        for (const target of allPokemon(foe)) {
          if (target.hp <= 0 || blocked(target)) continue
          placeDamageCountersOn(state, side, target, counters, attack.name)
        }
      }
      done()
      return
    }

    const reBrew = /(?:Put|Place) (\d+) damage counters? on 1 of your opponent['’]s Pokémon for each Basic \{G\} Energy card in your discard pile\. Then, shuffle those Energy cards into your deck\./i.exec(text)
    if (reBrew) {
      const perEnergy = Number(reBrew[1])
      const isBasicGrass = (id: string): boolean => {
        const card = battleCardInState(state, id)
        return Boolean(card && isBasicEnergy(card) && card.types[0] === 'Grass')
      }
      const grassIds = player.discard.filter(isBasicGrass)
      const counters = perEnergy * grassIds.length
      const shuffleGrass = (): void => {
        if (grassIds.length === 0) return
        player.discard = player.discard.filter((id) => !isBasicGrass(id))
        player.deck.push(...grassIds)
        shuffle(state, player.deck)
        log(state, side, 'shuffle-energy', { count: grassIds.length, energyType: 'Grass', source: attack.name })
      }
      const finish = (target: BattlePokemon | null): void => {
        if (target && counters > 0) placeDamageCountersOn(state, side, target, counters, attack.name)
        shuffleGrass()
        done()
      }
      if (counters <= 0) {
        finish(null)
        return
      }
      const pool = [foe.active, ...foe.bench].filter((p): p is BattlePokemon => Boolean(p && p.hp > 0))
      const protectedTarget = pool.find((p) => preventsAttackEffects(state, p))
      if (protectedTarget) blocked(protectedTarget)
      const targets = opponentPokemonOptions(state, side, (p) => pool.includes(p) && !preventsAttackEffects(state, p))
      if (targets.length === 0) {
        finish(null)
        return
      }
      if (targets.length === 1) {
        finish(targets[0].pokemon)
        return
      }
      askChoice(state, side, attack.name, `Choose an opponent's Pokémon to place ${counters} damage counters on`, targets.map((entry) => entry.option), (optionId) => {
        const hit = targets.find((entry) => entry.option.id === optionId)
        finish(hit?.pokemon ?? null)
      })
      return
    }

    const kaboom = /Put damage counters on your opponent's Active Pokémon until its remaining HP is (\d+)\. If you placed any damage counters in this way, this attack also does (\d+) damage to this Pokémon\./i.exec(text)
    if (kaboom) {
      const remaining = Number(kaboom[1])
      const selfDamage = Number(kaboom[2])
      const counters = Math.max(0, Math.ceil((defender.hp - remaining) / 10))
      if (counters > 0 && !blocked()) {
        placeDamageCountersOn(state, side, defender, counters, attack.name)
        if (attacker.hp > 0) {
          attacker.hp = Math.max(0, attacker.hp - selfDamage)
          log(state, side, 'self-damage', { pokemon: attacker.cardId, damage: selfDamage, source: attack.name })
        }
      }
      done()
      return
    }

    const hardFeelings = /^Put (\d+) damage counters on the Defending Pokémon\. Then, count the number of Prize cards your opponent has taken and put that many damage counters on the Defending Pokémon\./i.exec(text)
    if (hardFeelings) {
      const baseCount = Number(hardFeelings[1])
      const taken = Math.max(0, PRIZE_COUNT - foe.prizes.length)
      const total = baseCount + taken
      if (total > 0 && !blocked()) placeDamageCountersOn(state, side, defender, total, attack.name)
      done()
      return
    }

    const insteadClause = /If ([^.]*?), (?:put|place) (\d+) damage counters?(?: on [^.]*?)? instead\./i.exec(text)
    if (insteadClause) {
      const conditionText = insteadClause[1]
      const insteadCount = Number(insteadClause[2])
      const benchSpread = /(?:Put|Place) (\d+) damage counters? on your opponent['’]s Benched Pokémon in any way you like\./i.exec(text)
      const spreadAll = /(?:Put|Place) (\d+) damage counters? on your opponent['’]s Pokémon in any way you like\./i.exec(text)
      const chosen = /(?:Put|Place) (\d+) damage counters? on 1 of your opponent['’]s Pokémon\./i.exec(text)
      const active = /(?:Put|Place) (\d+) damage counters? on (?:the Defending Pokémon|your opponent['’]s Active Pokémon)\./i.exec(text)
      const base = benchSpread ?? spreadAll ?? chosen ?? active
      if (base) {
        const baseCount = Number(base[1])
        const distribute = (total: number, benchOnly: boolean, finish: () => void): void => {
          if (total <= 0) {
            finish()
            return
          }
          const step = (left: number): void => {
            if (left <= 0) {
              finish()
              return
            }
            const pool = (benchOnly ? [...foe.bench] : [foe.active, ...foe.bench]).filter((p): p is BattlePokemon => Boolean(p && p.hp > 0))
            const protectedTarget = pool.find((p) => preventsAttackEffects(state, p))
            if (protectedTarget) blocked(protectedTarget)
            const targets = opponentPokemonOptions(state, side, (p) => pool.includes(p) && !preventsAttackEffects(state, p))
            if (targets.length === 0) {
              finish()
              return
            }
            if (targets.length === 1) {
              placeDamageCountersOn(state, side, targets[0].pokemon, left, attack.name)
              finish()
              return
            }
            askChoice(state, side, attack.name, `Put ${total} damage counters on your opponent's ${benchOnly ? 'Benched ' : ''}Pokémon (${left} remaining): choose a Pokémon`, targets.map((entry) => entry.option), (optionId) => {
              const found = targets.find((entry) => entry.option.id === optionId)
              if (!found) {
                finish()
                return
              }
              placeDamageCountersOn(state, side, found.pokemon, 1, attack.name)
              step(left - 1)
            })
          }
          step(total)
        }
        if (benchSpread) {
          const met = counterInsteadConditionMet(state, side, attacker, defender, null, conditionText, attack)
          if (met !== null) distribute(met ? insteadCount : baseCount, true, done)
          else done()
          return
        }
        if (spreadAll) {
          const met = counterInsteadConditionMet(state, side, attacker, defender, null, conditionText, attack)
          if (met !== null) distribute(met ? insteadCount : baseCount, false, done)
          else done()
          return
        }
        if (chosen) {
          const pool = [foe.active, ...foe.bench].filter((p): p is BattlePokemon => Boolean(p && p.hp > 0))
          const protectedTarget = pool.find((p) => preventsAttackEffects(state, p))
          if (protectedTarget) blocked(protectedTarget)
          const targets = opponentPokemonOptions(state, side, (p) => pool.includes(p) && !preventsAttackEffects(state, p))
          if (targets.length === 0) {
            done()
            return
          }
          const apply = (target: BattlePokemon | null): void => {
            if (!target) {
              done()
              return
            }
            const met = counterInsteadConditionMet(state, side, attacker, defender, target, conditionText, attack)
            if (met === null) {
              done()
              return
            }
            const count = met ? insteadCount : baseCount
            if (count > 0) placeDamageCountersOn(state, side, target, count, attack.name)
            done()
          }
          if (targets.length === 1) apply(targets[0].pokemon)
          else askChoice(state, side, attack.name, "Choose an opponent's Pokémon to place damage counters on", targets.map((entry) => entry.option), (optionId) => {
            const hit = targets.find((entry) => entry.option.id === optionId)
            apply(hit?.pokemon ?? null)
          })
          return
        }
        if (active) {
          const met = counterInsteadConditionMet(state, side, attacker, defender, defender, conditionText, attack)
          if (met !== null) {
            const count = met ? insteadCount : baseCount
            if (count > 0 && !blocked()) placeDamageCountersOn(state, side, defender, count, attack.name)
          }
          done()
          return
        }
      }
    }
  }

  if (/Attach up to 2 Basic Energy cards from your discard pile to your Pokémon in any way you like\./.test(text)) {
    const hasEnergy = player.discard.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c)) })
    if (hasEnergy) {
      collectDiscardCards(state, side, attack.name, 'Choose up to 2 Basic Energy cards from your discard pile to attach', isBasicEnergy, 2, true, (ids) => {
        let index = 0
        const attachNext = (): void => {
          if (index >= ids.length) {
            done()
            return
          }
          const energyId = ids[index++]
          const targets = ownPokemonOptions(state, side)
          const attachTo = (target: BattlePokemon | null): void => {
            if (target) {
              target.energy.push(energyId)
              log(state, side, 'attach-energy', { pokemon: target.cardId, energyId, source: attack.name })
            }
            attachNext()
          }
          if (targets.length === 1) attachTo(targets[0].pokemon)
          else askChoice(state, side, attack.name, 'Choose one of your Pokémon to attach the Energy to', targets.map((entry) => entry.option), (optionId) => {
            const hit = targets.find((entry) => entry.option.id === optionId)
            attachTo(hit?.pokemon ?? null)
          })
        }
        attachNext()
      })
      return
    }
  }
  if (/Move all Energy from this Pokémon to 1 of your Benched Pokémon\./.test(text)) {
    const benchEntries = ownPokemonOptions(state, side, (p) => player.bench.includes(p))
    if (benchEntries.length > 0) {
      const moveTo = (target: BattlePokemon | null): void => {
        if (target) {
          while (attacker.energy.length > 0) {
            const id = attacker.energy.shift() as string
            target.energy.push(id)
          }
          log(state, side, 'move-energy', { from: attacker.cardId, to: target.cardId })
        }
        done()
      }
      if (benchEntries.length === 1) moveTo(benchEntries[0].pokemon)
      else askChoice(state, side, attack.name, 'Choose one of your Benched Pokémon to move all Energy to', benchEntries.map((entry) => entry.option), (optionId) => {
        const hit = benchEntries.find((entry) => entry.option.id === optionId)
        moveTo(hit?.pokemon ?? null)
      })
      return
    }
  }
  if (/Search your deck for a Basic \{(\w+)\} Energy card and attach it to this Pokémon\. Then, shuffle your deck\./.test(text)) {
    const type = /Basic \{(\w+)\} Energy/.exec(text)![1]
    const hasEnergy = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c) && c.types[0] === type) })
    if (hasEnergy) {
      chooseDeckCard(state, side, attack.name, `Choose a Basic ${type} Energy card from your deck to attach`, (c) => isBasicEnergy(c) && c.types[0] === type, true, (found) => {
        if (found) attacker.energy.push(found)
        shuffle(state, player.deck)
                  log(state, side, 'attach-search', { pokemon: attacker.cardId, energyId: found, energyType: type })
        done()
      })
      return
    }
  }
  if (/Search your deck for up to 2 Basic \{(\w+)\} Energy cards and attach them to this Pokémon\. Then, shuffle your deck\./.test(text)) {
    const type = /Basic \{(\w+)\} Energy/.exec(text)![1]
    const hasEnergy = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c) && c.types[0] === type) })
    if (hasEnergy) {
      collectDeckCards(state, side, attack.name, `Choose up to 2 Basic ${type} Energy cards from your deck to attach`, (c) => isBasicEnergy(c) && c.types[0] === type, 2, true, (ids) => {
        for (const id of ids) attacker.energy.push(id)
        shuffle(state, player.deck)
        log(state, side, 'attach-search', { pokemon: attacker.cardId, count: ids.length, energyType: type })
        done()
      })
      return
    }
  }
  if (/Search your deck for up to 2 Basic \{(\w+)\} Energy cards and attach them to 1 of your Basic Pokémon\. Then, shuffle your deck\./.test(text)) {
    const type = /Basic \{(\w+)\} Energy/.exec(text)![1]
    const hasEnergy = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c) && c.types[0] === type) })
    const basics = ownPokemonOptions(state, side, (p) => isBasicPokemon(cardOf(state, p)))
    if (hasEnergy && basics.length > 0) {
      const attachFor = (target: BattlePokemon | null): void => {
        if (!target) {
          done()
          return
        }
        collectDeckCards(state, side, attack.name, `Choose up to 2 Basic ${type} Energy cards from your deck to attach`, (c) => isBasicEnergy(c) && c.types[0] === type, 2, true, (ids) => {
          for (const id of ids) target.energy.push(id)
          shuffle(state, player.deck)
          log(state, side, 'attach-search', { pokemon: target.cardId, count: ids.length, energyType: type })
          done()
        })
      }
      if (basics.length === 1) attachFor(basics[0].pokemon)
      else askChoice(state, side, attack.name, 'Choose one of your Basic Pokémon to attach the Energy to', basics.map((entry) => entry.option), (optionId) => {
        const hit = basics.find((entry) => entry.option.id === optionId)
        attachFor(hit?.pokemon ?? null)
      })
      return
    }
  }
  if (/Search your deck for up to 3 Basic Energy cards, reveal them, and put them into your hand\. Then, shuffle your deck\./.test(text)) {
    const hasEnergy = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicEnergy(c)) })
    if (hasEnergy) {
      collectDeckCards(state, side, attack.name, 'Choose up to 3 Basic Energy cards from your deck', isBasicEnergy, 3, true, (ids) => {
        player.hand.push(...ids)
        shuffle(state, player.deck)
        log(state, side, 'search-hand', { count: ids.length, source: attack.name })
        done()
      })
      return
    }
  }
  if (/Search your deck for up to 2 cards and put them into your hand\. Then, shuffle your deck\./.test(text)) {
    collectDeckCards(state, side, attack.name, 'Choose up to 2 cards from your deck', () => true, 2, true, (ids) => {
      player.hand.push(...ids)
      shuffle(state, player.deck)
      log(state, side, 'search-hand', { count: ids.length, source: attack.name })
      done()
    })
    return
  }
  if (/Search your deck for up to 3 Pokémon Tool cards, reveal them, and put them into your hand\. Then, shuffle your deck\./.test(text)) {
    const hasTool = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && c.supertype === 'Trainer' && trainerKind(c) === 'Pokémon Tool') })
    if (hasTool) {
      collectDeckCards(state, side, attack.name, 'Choose up to 3 Pokémon Tool cards from your deck', (c) => c.supertype === 'Trainer' && trainerKind(c) === 'Pokémon Tool', 3, true, (ids) => {
        player.hand.push(...ids)
        shuffle(state, player.deck)
        log(state, side, 'search-hand', { count: ids.length, source: attack.name })
        done()
      })
      return
    }
  }
  if (/Search your deck for up to 2 Basic Pokémon and put them onto your Bench\. Then, shuffle your deck\./.test(text)) {
    const hasBasic = player.deck.some((id) => { const c = state.cards[id]; return Boolean(c && isBasicPokemon(c)) })
    const space = benchLimit(state, side) - player.bench.length
    if (hasBasic && space > 0) {
      collectDeckCards(state, side, attack.name, 'Choose up to 2 Basic Pokémon to put on your Bench', isBasicPokemon, Math.min(2, space), true, (ids) => {
        for (const id of ids) {
          if (player.bench.length >= benchLimit(state, side)) break
          const benched = makePokemon(state, side, id)
          player.bench.push(benched)
        }
        shuffle(state, player.deck)
        log(state, side, 'search-bench', { count: ids.length, source: attack.name })
        done()
      })
      return
    }
  }
  if (/Search your deck for a card that evolves from 1 of your Pokémon and put it onto that Pokémon to evolve it\. Then, shuffle your deck\./.test(text)) {
    const targets = ownPokemonOptions(state, side, (p) =>
      player.deck.some((id) => state.cards[id]?.evolvesFrom === cardOf(state, p).name),
    )
    if (targets.length > 0) {
      const evolveTarget = (target: BattlePokemon | null): void => {
        if (target) {
          const targetCard = cardOf(state, target)
          const matches = player.deck
            .map((cardId, index) => ({ cardId, index, card: state.cards[cardId] }))
            .filter((entry) => entry.card?.evolvesFrom === targetCard.name)
          const evolveWith = (cardId: string | null): void => {
            if (cardId) {
              const index = player.deck.indexOf(cardId)
              if (index >= 0) {
                player.deck.splice(index, 1)
                evolvePokemon(state, side, target, cardId, { fromDeck: true })
              }
            }
            shuffle(state, player.deck)
            done()
          }
          if (matches.length === 1) evolveWith(matches[0].cardId)
          else if (matches.length > 1) {
            askChoice(state, side, attack.name, 'Choose a card from your deck to evolve the Pokémon', matches.map((entry) => ({
              id: `deck-${entry.index}`,
              label: entry.card!.name,
              kind: 'card' as const,
              cardId: entry.cardId,
            })), (optionId) => {
              const index = Number(optionId.replace(/^deck-/, ''))
              evolveWith(matches.find((entry) => entry.index === index)?.cardId ?? null)
            })
          } else evolveWith(null)
        } else done()
      }
      if (targets.length === 1) evolveTarget(targets[0].pokemon)
      else askChoice(state, side, attack.name, 'Choose one of your Pokémon to evolve', targets.map((entry) => entry.option), (optionId) => {
        const hit = targets.find((entry) => entry.option.id === optionId)
        evolveTarget(hit?.pokemon ?? null)
      })
      return
    }
  }
  if (/Draw a card\./.test(text)) drawCards(state, side, 1)
  if (/Draw 2 cards\./.test(text)) drawCards(state, side, 2)
  if (/Put an Item card from your discard pile into your hand\./.test(text)) {
    const hasItem = player.discard.some((id) => { const c = state.cards[id]; return Boolean(c && trainerKind(c) === 'Item') })
    if (hasItem) {
      collectDiscardCards(state, side, attack.name, 'Choose an Item card from your discard pile', (c) => trainerKind(c) === 'Item', 1, false, (ids) => {
        const id = ids[0]
        if (id) {
          player.hand.push(id)
          log(state, side, 'recover', { cardId: id })
        }
        done()
      })
      return
    }
  }
  if (/Discard a Stadium in play\./.test(text) && state.stadium) {
    const old = state.stadium
    const oldWasAreaZero = isAreaZeroUnderdepths(state.cards[old.cardId])
    state.players[old.side].discard.push(old.cardId)
    state.stadium = null
    log(state, side, 'stadium-discarded', { cardId: old.cardId })
    if (oldWasAreaZero) {
      enforceBenchLimits(state, { forcedLimit: BENCH_SIZE, order: [old.side, otherSide(old.side)] })
    }
  }

  // Switching, returning and deck manipulation.
  if (/Switch this Pokémon with 1 of your Benched Pokémon\./.test(text)) {
    const benchEntries = ownPokemonOptions(state, side, (p) => player.bench.includes(p))
    if (benchEntries.length > 0) {
      const doSwitch = (target: BattlePokemon | null): void => {
        if (target) {
          const index = player.bench.indexOf(target)
          if (index >= 0) switchActiveWithBench(state, side, index, attack.name)
        }
        resolveKnockouts(state, false)
        done()
      }
      if (benchEntries.length === 1) doSwitch(benchEntries[0].pokemon)
      else askChoice(state, side, attack.name, 'Choose a Benched Pokémon to switch into the Active Spot', benchEntries.map((entry) => entry.option), (optionId) => {
        const hit = benchEntries.find((entry) => entry.option.id === optionId)
        doSwitch(hit?.pokemon ?? null)
      })
      return
    }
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
  if (/Switch in 1 of your opponent's Benched Pokémon to the Active Spot\./.test(text)) {
    const benchEntries = opponentPokemonOptions(state, side, (p) => foe.bench.includes(p))
    if (benchEntries.length > 0 && !blocked()) {
      const amount = /This attack does (\d+) damage to the new Active Pokémon/.test(text)
        ? Number(/does (\d+) damage to the new Active/.exec(text)![1])
        : 0
      const switchIn = (target: BattlePokemon | null): void => {
        if (target) {
          const index = foe.bench.indexOf(target)
          if (index >= 0) {
            switchOpponentToBench(state, foeSide, index, attack.name)
            if (amount > 0 && foe.active) {
              foe.active.hp = Math.max(0, foe.active.hp - amount)
              log(state, side, 'bench-damage', { pokemon: foe.active.cardId, damage: amount })
            }
          }
        }
        done()
      }
      if (benchEntries.length === 1) switchIn(benchEntries[0].pokemon)
      else askChoice(state, side, attack.name, "Choose an opponent's Benched Pokémon to switch into the Active Spot", benchEntries.map((entry) => entry.option), (optionId) => {
        const hit = benchEntries.find((entry) => entry.option.id === optionId)
        switchIn(hit?.pokemon ?? null)
      })
      return
    }
  }
  if (/Your opponent chooses 1 of their Benched Pokémon and switches it with their Active Pokémon\. The new Active Pokémon is now Asleep\./.test(text)) {
    if (foe.bench.length > 0 && !blocked()) {
      switchOpponentToBench(state, foeSide, 0, attack.name)
      const newActive = foe.active
      if (newActive && !blocked(newActive) && canBeAffectedByCondition(state, foeSide, newActive, 'Asleep')) {
        applySpecialCondition(newActive, 'Asleep')
      }
    }
  }
  if (/Switch out your opponent's Active Pokémon to the Bench\. \(Your opponent chooses the new Active Pokémon\.\)/.test(text)) {
    if (foe.bench.length > 0 && !blocked()) switchOpponentToBench(state, foeSide, 0, attack.name)
  }
  if (/Flip a coin\. If heads, switch in 1 of your opponent's Benched Pokémon to the Active Spot\./.test(text) && heads === true) {
    if (foe.bench.length > 0 && !blocked()) switchOpponentToBench(state, foeSide, 0, attack.name)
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
    log(state, side, 'shuffle-hand-into-deck', { targetSide: foeSide, count: removed.length, cardIds: removed })
  }
  if (/Your opponent reveals their hand\. Choose a Supporter card you find there and put it on the bottom of their deck\./.test(text)) {
    log(state, side, 'reveal-hand', { targetSide: foeSide, cardIds: [...foe.hand] })
    const supporters = foe.hand
      .map((id, index) => ({ id, index, card: state.cards[id] }))
      .filter((entry): entry is { id: string; index: number; card: BattleCard } => Boolean(entry.card && entry.card.supertype === 'Trainer' && trainerKind(entry.card) === 'Supporter'))
    if (supporters.length > 0) {
      const putBottom = (optionId: string): void => {
        if (optionId !== 'skip') {
          const t = targetFromOptionId(optionId)
          void t
          const parts = /^hand-(\d+)$/.exec(optionId)
          const index = parts ? Number(parts[1]) : -1
          if (index >= 0 && foe.hand[index]) {
            const [id] = foe.hand.splice(index, 1)
            foe.deck.push(id)
            log(state, side, 'opponent-supporter-bottom', { cardId: id })
          }
        }
        done()
      }
      askChoice(state, side, attack.name, "Choose a Supporter from your opponent's hand to put on the bottom of their deck (or skip)", [
        ...supporters.map((entry) => ({ id: `hand-${entry.index}`, label: entry.card.name, kind: 'card' as const, cardId: entry.id })),
        { id: 'skip', label: 'None', kind: 'skip' as const },
      ], putBottom)
      return
    }
  }
  if (/Flip a coin\. If heads, discard the top card of your opponent's deck\./.test(text) && heads === true) {
    const top = foe.deck.pop()
    if (top) {
      foe.discard.push(top)
      log(state, side, 'mill', { targetSide: foeSide, cardId: top })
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
    log(state, side, 'mill', { targetSide: foeSide, heads: coinHeads })
  }
  if (/Flip a coin\. If heads, discard an Energy from your opponent's Active Pokémon\./.test(text) && heads === true && defender.energy.length > 0 && !blocked()) {
    discardEnergyFrom(state, foeSide, defender, 1)
  }
  if (/Flip a coin until you get tails\. For each heads, discard an Energy from your opponent's Active Pokémon\./.test(text) && flipCount > 0 && defender.energy.length > 0 && !blocked()) {
    discardEnergyFrom(state, foeSide, defender, flipCount)
  }
  if (/Discard an Energy from your opponent's Active Pokémon\./.test(text) && defender.energy.length > 0 && !blocked()) {
    discardEnergyFrom(state, foeSide, defender, 1)
  }
  if (/Your opponent reveals their hand\. This attack does/.test(text)) {
    log(state, side, 'reveal-hand', { targetSide: foeSide, cardIds: [...foe.hand] })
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
  if (/During your opponent's next turn, the Defending Pokémon can't retreat\./.test(text) && !blocked()) defender.retreatLockNext = true
  if (/During your opponent's next turn, the Defending Pokémon's attacks do (\d+) less damage/.test(text) && !blocked()) {
    defender.attackPenaltyNext = Number(/attacks do (\d+) less damage/.exec(text)![1])
  }
  if (/During your opponent's next turn, if the Defending Pokémon tries to attack, your opponent flips a coin\./.test(text) && !blocked()) defender.attackFlinchNext = true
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
  if (/Choose 1 of your opponent's Active Pokémon's attacks\. During your opponent's next turn, that Pokémon can't use that attack\./.test(text) && defenderCard.attacks.length > 0 && !blocked()) {
    const options = defenderCard.attacks.map((a, index) => ({ id: `attack-${index}`, label: a.name, kind: 'option' as const }))
    if (options.length === 1) {
      defender.lockedAttackName = defenderCard.attacks[0].name
      defender.lockedAttackTurn = state.turn + 1
    } else if (options.length > 1) {
      askChoice(state, side, attack.name, "Choose an attack from your opponent's Active Pokémon to lock next turn", options, (optionId) => {
        const index = Number(optionId.replace(/^attack-/, ''))
        const named = defenderCard.attacks[index]
        if (named) {
          defender.lockedAttackName = named.name
          defender.lockedAttackTurn = state.turn + 1
          log(state, side, 'lock-attack', { target: defender.cardId, attack: named.name })
        }
        done()
      })
      return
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
    if (coinEntries.length === 2 && coinEntries.every((entry) => entry.heads === true) && !blocked()) defender.hp = 0
  }
  if (/Search your deck for a Basic \{(\w+)\} Energy card and attach it to this Pokémon/.test(text)) {
    // handled above
  }
  if (/Choose up to 2 of your Benched Pokémon\. For each of those Pokémon, search your deck for a card that evolves from that Pokémon and put it onto that Pokémon to evolve it\. Then, shuffle your deck\./.test(text)) {
    let evolvedCount = 0
    const stepEvolve = (): void => {
      if (evolvedCount >= 2) {
        shuffle(state, player.deck)
        done()
        return
      }
      const candidates = player.bench.filter((mon) => {
        if (mon.evolvedTurn === state.turn) return false
        const current = cardOf(state, mon)
        return player.deck.some((id) => {
          const c = state.cards[id]
          return Boolean(c && c.supertype === 'Pokémon' && c.evolvesFrom === current.name)
        })
      })
      if (candidates.length === 0) {
        shuffle(state, player.deck)
        done()
        return
      }
      const options: BattleChoiceOption[] = candidates.map((mon) => {
        const index = player.bench.indexOf(mon)
        return {
          id: `bench-${index}`,
          label: pokemonChoiceLabel(state, mon, `Bench ${index + 1}`),
          kind: 'target' as const,
          cardId: mon.cardId,
          target: { zone: 'bench' as const, index },
        }
      })
      if (evolvedCount > 0) options.push({ id: 'skip', label: 'Done', kind: 'skip' as const })
      askChoice(state, side, attack.name, 'Choose up to 2 of your Benched Pokémon to evolve', options, (optionId) => {
        if (optionId === 'skip') {
          shuffle(state, player.deck)
          done()
          return
        }
        const index = Number(optionId.replace(/^bench-/, ''))
        const target = player.bench[index]
        if (!target) {
          shuffle(state, player.deck)
          done()
          return
        }
        const current = cardOf(state, target)
        const evoId = player.deck.find((id) => {
          const c = state.cards[id]
          return Boolean(c && c.supertype === 'Pokémon' && c.evolvesFrom === current.name)
        })
        if (!evoId) { stepEvolve(); return }
        const deckIdx = player.deck.indexOf(evoId)
        if (deckIdx >= 0) player.deck.splice(deckIdx, 1)
        try {
          evolvePokemon(state, side, target, evoId, { fromDeck: true })
          evolvedCount++
        } catch {
          player.deck.push(evoId)
        }
        stepEvolve()
      })
    }
    stepEvolve()
    return
  }

  void attackerCard
  void defenderCard
  void player
  done()
}

type EffectRunOptions = {
  source: string
  trainer?: boolean
  stadium?: boolean
  ability?: boolean
  pokemon?: BattlePokemon
  target?: BattleTarget
  context?: EffectContext
  done?: () => void
}

type EffectContext = {
  source: string
  trainer?: boolean
  stadium?: boolean
  ability?: boolean
  pokemon?: BattlePokemon
  target?: BattleTarget
  heads?: number
  coinReason?: string
  lastSuccess?: boolean
  chosenPokemon?: BattlePokemon
  chosenTargetSide?: BattleSide
  lookedCards?: string[]
  lookedDestination?: 'hand' | 'discard' | 'bottom' | 'top' | 'shuffle'
  damageBoost?: number
  damageReduce?: number
  didDraw?: number
  didSearch?: boolean
  didSwitch?: boolean
  didDiscard?: boolean
  attachedEnergy?: number
  endTurn?: boolean
  unknownClauses?: string[]
}

function ensureCardInState(state: BattleState, cardId: string): BattleCard | null {
  if (state.cards[cardId]) return state.cards[cardId]
  const loaded = loadBattleCard(cardId)
  if (loaded) state.cards[cardId] = loaded
  return loaded
}

function activeTurnEffects(state: BattleState): BattleTurnEffect[] {
  if (!state.turnEffects) state.turnEffects = []
  state.turnEffects = state.turnEffects.filter((effect) => effect.expiresTurn >= state.turn)
  return state.turnEffects
}

function addTurnEffect(state: BattleState, effect: Omit<BattleTurnEffect, 'expiresTurn'> & { expiresTurn?: number }): void {
  if (!state.turnEffects) state.turnEffects = []
  state.turnEffects.push({ ...effect, expiresTurn: effect.expiresTurn ?? state.turn })
}

/** Continuous ability, tool and Stadium text active anywhere in play. */
function passiveRuleTexts(state: BattleState): { side: BattleSide; text: string; source: string; pokemon?: BattlePokemon; tool?: boolean; stadium?: boolean }[] {
  const entries: { side: BattleSide; text: string; source: string; pokemon?: BattlePokemon; tool?: boolean; stadium?: boolean }[] = []
  for (const side of SIDES) {
    for (const pokemon of allPokemon(state.players[side])) {
      const card = ensureCardInState(state, pokemon.cardId)
      if (!card) continue
      if (!abilitySuppressed(state, side, pokemon)) {
        for (const ability of card.abilities) {
          if (!abilityIsActiveText(ability.effect)) {
            entries.push({ side, text: normalizeRuleText(ability.effect), source: ability.name, pokemon })
          }
        }
      }
      if (!toolsSuppressed(state)) {
        for (const toolId of pokemon.tools) {
          const tool = state.cards[toolId]
          if (tool?.effect) entries.push({ side, text: normalizeRuleText(tool.effect), source: tool.name, pokemon, tool: true })
        }
      }
    }
  }
  if (state.stadium) {
    const stadium = state.cards[state.stadium.cardId]
    if (stadium?.effect) entries.push({ side: state.stadium.side, text: normalizeRuleText(stadium.effect), source: stadium.name, stadium: true })
  }
  return entries
}

function holderMatchesRuleText(state: BattleState, side: BattleSide, pokemon: BattlePokemon, text: string): boolean {
  const card = ensureCardInState(state, pokemon.cardId)
  if (!card) return false
  const t = text.toLowerCase()
  const name = card.name.toLowerCase()
  const type = card.types[0]?.toLowerCase()
  if (/this pok[eé]mon/.test(t)) return true
  if (/the pok[eé]mon this card is attached to/.test(t)) return true
  if (type && new RegExp(`\\b${type}\\b`).test(t)) return true
  if (/basic pok[eé]mon/.test(t) && isBasicPokemon(card)) return true
  if (/evolved pok[eé]mon|evolution pok[eé]mon/.test(t) && isEvolutionCard(card)) return true
  if (/pok[eé]mon-ex|pok[eé]mon ex/.test(t) && (isPokemonEx(card) || card.subtypes.some((s) => /^ex$/i.test(s)))) return true
  if (/pok[eé]mon vmax/.test(t) && card.subtypes.some((s) => /^VMAX$/i.test(s))) return true
  if (/pok[eé]mon vstar/.test(t) && card.subtypes.some((s) => /^VSTAR$/i.test(s))) return true
  if (/pok[eé]mon v\b/.test(t) && card.subtypes.some((s) => /^V$/i.test(s))) return true
  if (/pok[eé]mon-gx|pok[eé]mon gx/.test(t) && card.subtypes.some((s) => /^GX$/i.test(s))) return true
  if (/rule box/.test(t) && hasRuleBox(card)) return true
  if (/single strike/.test(t) && card.subtypes.some((s) => /Single Strike/i.test(s))) return true
  if (/rapid strike/.test(t) && card.subtypes.some((s) => /Rapid Strike/i.test(s))) return true
  if (/fusion strike/.test(t) && card.subtypes.some((s) => /Fusion Strike/i.test(s))) return true
  if (/ancient/.test(t) && card.subtypes.some((s) => /Ancient/i.test(s))) return true
  if (/future/.test(t) && card.subtypes.some((s) => /Future/i.test(s))) return true
  if (/tera/.test(t) && isTeraPokemon(card)) return true
  if (/team rocket/.test(t) && name.includes("team rocket")) return true
  if (/\bn's\b/.test(t) && name.startsWith("n's")) return true
  if (/cynthia's/.test(t) && name.startsWith("cynthia's")) return true
  if (/ethan's/.test(t) && name.startsWith("ethan's")) return true
  if (/mega evolution/.test(t) && isMegaEvolutionEx(card)) return true
  if (/ultra beast/.test(t) && card.subtypes.some((s) => /Ultra Beast/i.test(s))) return true
  if (/has an ability/.test(t) && card.abilities.length > 0) return true
  // Quoted names and the card's own species name.
  const quoted = /"([^"]+)"/.exec(text)
  if (quoted && name.includes(quoted[1].toLowerCase())) return true
  if (name.split(/[\s-]+/)[0] && t.includes(name.split(/[\s-]+/)[0])) return true
  void side
  return false
}

function passiveActionLock(state: BattleState, side: BattleSide, stadium: boolean): boolean {
  for (const effect of activeTurnEffects(state)) {
    if (effect.side !== side) continue
    if (effect.kind === 'trainer-lock' && !stadium) return true
    if (effect.kind === 'item-lock' && !stadium) return true
    if (effect.kind === 'supporter-lock' && !stadium) return true
  }
  const foeSide = otherSide(side)
  for (const entry of passiveRuleTexts(state)) {
    const t = entry.text.toLowerCase()
    if (entry.stadium) {
      if (/both players can't play|players can't play any trainer|no player can play/.test(t)) return true
      continue
    }
    if (!entry.pokemon) continue
    const activeOnly = /as long as this pok[eé]mon is your active|this pok[eé]mon is your active/.test(t)
    if (activeOnly && state.players[entry.side].active !== entry.pokemon) continue
    const opponentLock = /your opponent can't play|your opponent can\u2019t play|opponent cannot play/.test(t)
    const appliesToSide = opponentLock ? side === otherSide(entry.side) : entry.side === side || /both players|each player/.test(t)
    if (!appliesToSide) continue
    if (/stadium/.test(t) && stadium) return true
    if (/pok[eé]mon tool|tool card/.test(t) && !stadium) return true
    if (/supporter/.test(t) && !stadium) return true
    if (/item card|item/.test(t) && !stadium) return true
    if (/trainer card|any trainer|trainer cards/.test(t) && !stadium) return true
  }
  // Stadium-specific lock text.
  if (state.stadium) {
    const st = state.cards[state.stadium.cardId]?.effect ?? ''
    if (/both players can't play|players can't play any/i.test(st)) return true
  }
  void foeSide
  return false
}

function trainerPlayRestriction(state: BattleState, side: BattleSide, card: BattleCard): string | null {
  const text = normalizeRuleText(card.effect ?? fallbackTrainerText(card))
  if (!text) return null
  const player = state.players[side]
  const foe = state.players[otherSide(side)]
  const condition = /You can (?:play|use) this card only (?:if|when) ([^.]*?)(?:\.|\n|$)/i.exec(text)?.[1]?.trim()
  if (!condition) return null
  const t = condition.toLowerCase()
  if (/you have more prize cards remaining than your opponent/.test(t) && player.prizes.length <= foe.prizes.length) {
    return `${card.name} needs you to have more Prize cards remaining than your opponent`
  }
  if (/you have fewer prize cards remaining than your opponent/.test(t) && player.prizes.length >= foe.prizes.length) {
    return `${card.name} needs you to have fewer Prize cards remaining than your opponent`
  }
  const oppPrizes = /opponent has (\d+) or fewer prize cards? remaining/.exec(t)
  if (oppPrizes && foe.prizes.length > Number(oppPrizes[1])) return `${card.name} needs your opponent to have ${oppPrizes[1]} or fewer Prize cards remaining`
  const oppExact = /opponent has exactly (\d+) prize cards? remaining/.exec(t)
  if (oppExact && foe.prizes.length !== Number(oppExact[1])) return `${card.name} needs your opponent to have exactly ${oppExact[1]} Prize cards remaining`
  if (/last card in your hand/.test(t) && player.hand.length > 1) return `${card.name} must be the last card in your hand`
  if (/any of your pok[eé]mon were knocked out during your opponent's last turn/.test(t) && state.lastTurnKo?.side !== side) return `${card.name} needs one of your Pokémon Knocked Out last turn`
  if (/your opponent's active pok[eé]mon is (?:a )?pok[eé]mon (?:ex|v|vmax|vstar|gx)/i.test(t)) {
    const active = foe.active
    const kind = /pok[eé]mon (ex|vmax|vstar|v|gx)/i.exec(t)?.[1]?.toLowerCase()
    const activeCard = active ? ensureCardInState(state, active.cardId) : null
    const ok = Boolean(activeCard && (
      (kind === 'ex' && (isPokemonEx(activeCard) || activeCard.subtypes.some((s) => /^ex$/i.test(s)))) ||
      (kind === 'vmax' && activeCard.subtypes.some((s) => /^VMAX$/i.test(s))) ||
      (kind === 'vstar' && activeCard.subtypes.some((s) => /^VSTAR$/i.test(s))) ||
      (kind === 'v' && activeCard.subtypes.some((s) => /^V$/i.test(s))) ||
      (kind === 'gx' && activeCard.subtypes.some((s) => /^GX$/i.test(s)))
    ))
    if (!ok) return `${card.name} needs your opponent's Active Pokémon to match its condition`
  }
  const oppType = /your opponent's active pok[eé]mon is (?:a )?\{?([A-Za-z]+)\}? (?:type )?pok[eé]mon/i.exec(condition)?.[1]
  if (oppType && foe.active) {
    const activeCard = ensureCardInState(state, foe.active.cardId)
    if (activeCard && !activeCard.types.some((x) => x.toLowerCase() === oppType.toLowerCase())) return `${card.name} needs your opponent's Active Pokémon to be ${oppType}`
  }
  if (/you go second, and only during your first turn/.test(t)) {
    const wentSecond = player.turnsStarted === 1 && state.turn === 2
    if (!wentSecond) return `${card.name} can be used only on the first turn when going second`
  }
  if (/you have \d+ or more pok[eé]mon in play/.test(t)) {
    const need = Number(/(\d+) or more pok[eé]mon/.exec(t)![1])
    if (allPokemon(player).length < need) return `${card.name} needs ${need} Pokémon in play`
  }
  return null
}

/** Costs a Trainer prints before its effect, such as discarding cards from hand. */
function effectPlayCost(state: BattleState, side: BattleSide, card: BattleCard): ((next: () => void) => void) | null {
  const text = normalizeRuleText(card.effect ?? fallbackTrainerText(card))
  if (!text) return null
  const discardCondition = /(?:You can (?:play|use) this card only if|You must)\s+(?:you\s+)?discard ([^.]*?) from your hand/i.exec(text)?.[1]
  if (!discardCondition) return null
  const player = state.players[side]
  const countText = /^(\d+|a|an|another|one|two|three|four)/i.exec(discardCondition.trim())?.[1] ?? '1'
  const count = numberFromText(countText, 1)
  const type = energyTypeFromText(discardCondition)
  const typeEnergy = /energy/i.test(discardCondition) && Boolean(type)
  const specialEnergy = /special energy/i.test(discardCondition)
  const basicEnergy = /basic/i.test(discardCondition) && /energy/i.test(discardCondition)
  const anyEnergy = /energy/i.test(discardCondition) && !typeEnergy && !specialEnergy && !basicEnergy
  const pokemonOnly = /pok[eé]mon/i.test(discardCondition) && !/energy/i.test(discardCondition)
  const predicate = (c: BattleCard): boolean => {
    if (typeEnergy) return isBasicEnergy(c) && c.types[0] === type
    if (specialEnergy) return isSpecialEnergy(c)
    if (basicEnergy) return isBasicEnergy(c)
    if (anyEnergy) return c.supertype === 'Energy'
    if (pokemonOnly) return c.supertype === 'Pokémon'
    return true
  }
  const available = player.hand.filter((id) => state.cards[id] && predicate(state.cards[id])).length
  if (available < count) {
    return () => { throw new Error(`${card.name} needs ${count} matching card${count === 1 ? '' : 's'} in hand to discard`) }
  }
  return (next) => {
    let left = count
    const step = (): void => {
      if (left <= 0) { next(); return }
      chooseHandCard(state, side, card.name, `${card.name}: discard ${left} card${left === 1 ? '' : 's'} from your hand`, predicate, false, (handIndex) => {
        if (handIndex == null) throw new Error(`${card.name} needs ${count} matching card${count === 1 ? '' : 's'} in hand to discard`)
        const [discarded] = player.hand.splice(handIndex, 1)
        player.discard.push(discarded)
        left--
        step()
      })
    }
    step()
  }
}

function runAbilityText(state: BattleState, side: BattleSide, pokemon: BattlePokemon, ability: BattleAbility, done: () => void): void {
  const text = normalizeRuleText(ability.effect)
  log(state, side, 'ability-use', { name: ability.name, target: pokemon.cardId, repeatable: isRepeatableAbility(ability.name, ability.effect) })
  runEffectText(state, side, text, { source: ability.name, ability: true, pokemon, done: () => {
    log(state, side, 'ability', { name: ability.name, target: pokemon.cardId })
    done()
  } })
}

function runEffectText(state: BattleState, side: BattleSide, rawText: string, options: EffectRunOptions): void {
  const done = options.done ?? (() => {})
  const text = stripReminder(rawText)
  if (!text) { done(); return }
  const choose = parseChooseOptions(text)
  if (choose) {
    const optionsList = choose.options.map((label, index) => ({ id: `option-${index}`, label: label.slice(0, 120), kind: 'option' as const }))
    if (choose.both) optionsList.push({ id: 'option-all', label: 'Both', kind: 'option' })
    if (choose.options.length === 1) {
      runEffectText(state, side, choose.options[0], { ...options, done })
      return
    }
    askChoice(state, side, options.source, `${options.source}: ${choose.prompt}`, optionsList, (optionId) => {
      if (optionId === 'option-all') {
        let index = 0
        const nextBranch = (): void => {
          if (index >= choose.options.length) { done(); return }
          runEffectText(state, side, choose.options[index++], { ...options, done: nextBranch })
        }
        nextBranch()
        return
      }
      const picked = Number(optionId.replace('option-', ''))
      const branch = Number.isInteger(picked) ? choose.options[picked] : choose.options[0]
      runEffectText(state, side, branch, { ...options, done })
    })
    return
  }
  const clauses = splitClauses(text)
    .filter((clause) => !isBoilerplateClause(clause))
    .filter((clause) => !/^(?:(?:you may )?use (?:this|that) (?:ability|power)|you may use this ability|you can't play this card|this card can't be affected by any special conditions and can't retreat)\.?$/i.test(normalizeRuleText(clause)))
  const ctx: EffectContext = options.context ?? {
    source: options.source,
    trainer: options.trainer,
    stadium: options.stadium,
    ability: options.ability,
    pokemon: options.pokemon,
    target: options.target,
    unknownClauses: [],
  }
  if (options.pokemon && !ctx.pokemon) ctx.pokemon = options.pokemon
  if (options.target && !ctx.target) ctx.target = options.target
  let index = 0
  const next = (): void => {
    if (index >= clauses.length) {
      if (ctx.unknownClauses && ctx.unknownClauses.length > 0) {
        log(state, side, 'effect-modelled', { source: options.source, clauses: ctx.unknownClauses })
      }
      done()
      if (ctx.endTurn && !state.finished && !state.pending && state.current === side) {
        if (options.ability) log(state, side, 'turn-end-by-ability', { ability: options.source })
        log(state, side, 'turn-end-by-effect', { source: options.source })
        endTurn(state)
      }
      return
    }
    const clause = clauses[index++]
    try {
      execEffectClause(state, side, clause, ctx, next)
    } catch (error) {
      // A clause that cannot resolve must not abort the whole game; log it and continue.
      log(state, side, 'effect-unresolved', { source: options.source, clause: clause.slice(0, 180), error: error instanceof Error ? error.message : String(error) })
      next()
    }
  }
  next()
}

function discardHandByChoice(
  state: BattleState,
  side: BattleSide,
  source: string,
  count: number,
  predicate: (card: BattleCard) => boolean,
  allowSkip: boolean,
  onDone: (discarded: string[]) => void,
): void {
  const player = state.players[side]
  const discarded: string[] = []
  const max = Math.min(count, 99)
  const step = (): void => {
    if (discarded.length >= max) { onDone(discarded); return }
    const any = player.hand.some((id) => state.cards[id] && predicate(state.cards[id]))
    if (!any) { onDone(discarded); return }
    const canSkip = allowSkip || discarded.length > 0
    chooseHandCard(state, side, source, `${source}: choose a card from your hand to discard${allowSkip ? ' (or Done)' : ''}`, predicate, canSkip, (handIndex) => {
      if (handIndex == null) { onDone(discarded); return }
      const [removed] = player.hand.splice(handIndex, 1)
      if (!removed) { onDone(discarded); return }
      player.discard.push(removed)
      discarded.push(removed)
      step()
    })
  }
  step()
}

function effectDrawClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const t = normalizeRuleText(clause).toLowerCase()
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const finish = (drawn: number): void => {
    ctx.lastSuccess = drawn > 0
    ctx.didDraw = (ctx.didDraw ?? 0) + drawn
    next()
  }
  // Shuffle hand into deck and draw N.
  const shuffleDraw = /shuffle your hand(?: and put it on the bottom of your deck| into your deck)?\.? (?:then,? )?draw (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards?/i.exec(clause)
  if (shuffleDraw) {
    shuffleHandIntoDeck(state, side)
    const count = numberFromText(shuffleDraw[1], 1)
    finish(drawCards(state, side, count).length)
    return true
  }
  const bottomHand = /shuffle your hand(?: and)? put it on the bottom of your deck/i.exec(clause)
  if (bottomHand) {
    const had = player.hand.length
    if (had > 0) {
      shuffle(state, player.hand)
      player.deck.push(...player.hand)
      player.hand = []
    }
    ctx.lastSuccess = had > 0
    if (/draw a card|draw 1 card/i.test(clause)) drawCards(state, side, 1)
    next()
    return true
  }
  const eachPlayer = /(?:each player|both players) shuffles? their hand(?: and put it on the bottom of their deck| into their deck)?\.? (?:then,? )?draw[s]? (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards?/i.exec(clause)
  if (eachPlayer) {
    for (const s of SIDES) {
      shuffleHandIntoDeck(state, s)
      drawCards(state, s, numberFromText(eachPlayer[1], 1))
    }
    ctx.lastSuccess = true
    next()
    return true
  }
  if (/each player shuffles their hand(?: and puts? it on the bottom of their deck| into their deck)?\.?$/i.test(clause.trim())) {
    let any = false
    for (const s of SIDES) {
      const p = state.players[s]
      if (p.hand.length === 0) continue
      any = true
      shuffle(state, p.hand)
      p.deck.push(...p.hand)
      p.hand = []
    }
    ctx.lastSuccess = any
    next()
    return true
  }
  const eachPrizeDraw = /each player draws (?:a card|(\d+) cards?) for each of their remaining prize cards?/i.exec(clause)
  if (eachPrizeDraw) {
    const per = eachPrizeDraw[1] ? Number(eachPrizeDraw[1]) : 1
    for (const s of SIDES) drawCards(state, s, Math.max(0, state.players[s].prizes.length * per))
    ctx.lastSuccess = true
    next()
    return true
  }
  const eachPlayerDraw = /each player draws (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards?/i.exec(clause)
  if (eachPlayerDraw) {
    const n = numberFromText(eachPlayerDraw[1], 1)
    for (const s of SIDES) drawCards(state, s, n)
    finish(2 * n)
    return true
  }
  if (/^shuffle your hand into your deck/i.test(clause)) {
    shuffleHandIntoDeck(state, side)
    ctx.lastSuccess = true
    next()
    return true
  }
  if (/^discard your hand and draw (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards?/i.test(clause)) {
    discardHand(state, side)
    const n = numberFromText(/draw (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)/i.exec(clause)![1], 1)
    finish(drawCards(state, side, n).length)
    return true
  }
  if (/^discard your hand\.?$/i.test(clause)) {
    const had = player.hand.length
    discardHand(state, side)
    ctx.lastSuccess = had > 0
    next()
    return true
  }
  // Opponent draws first, so "Your opponent draws 3 cards" is not read as our draw.
  const oppDraw = /your opponent draws (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards?/i.exec(clause)
  if (oppDraw) {
    drawCards(state, foeSide, numberFromText(oppDraw[1], 1))
    next()
    return true
  }
  const until = /draw cards until you have (\d+) cards? in your hand/i.exec(clause)
  if (until) {
    const target = Number(until[1])
    const need = Math.max(0, target - player.hand.length)
    finish(drawCards(state, side, need).length)
    return true
  }
  const forEach = /draw (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards? for each ([^.]*)/i.exec(clause)
  if (forEach) {
    const per = numberFromText(forEach[1], 1)
    const count = countForEffect(state, side, forEach[2], ctx)
    finish(drawCards(state, side, Math.max(0, per * count)).length)
    return true
  }
  const drawMatch = /\bdraw (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)( more)? cards?\b/i.exec(clause)
  if (drawMatch) {
    let n = numberFromText(drawMatch[1], 1)
    if (/more cards?/i.test(clause) && /if your opponent has/i.test(clause)) {
      const cond = /if your opponent has ([^,]*prize cards? remaining)/i.exec(clause)?.[1] ?? 'opponent has exactly'
      const met = conditionMet(state, side, cond, ctx)
      if (met === false) n = 0
    } else if (/if you drew any cards in this way/i.test(clause)) {
      n = 0
    }
    // "Then, draw N" after another operation is fine.
    finish(drawCards(state, side, n).length)
    return true
  }
  // Draw at end after shuffle clause split ("Then, draw 5 cards.")
  if (/^then,? draw\b/i.test(clause)) {
    const m = /draw (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards?/i.exec(clause)
    if (m) { finish(drawCards(state, side, numberFromText(m[1], 1)).length); return true }
  }
  void foe
  return false
}

function effectSwitchClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const t = normalizeRuleText(clause).toLowerCase()
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const ownSwitch = /(?:switch your active pok[eé]mon with 1 of your benched|switch 1 of your benched pok[eé]mon with your active|switch your active pok[eé]mon with a benched)/i.test(clause)
  const oppSwitch = /(?:switch in 1 of your opponent's benched|switch 1 of your opponent's benched|switch out your opponent's active|have your opponent switch (?:their|his or her) active|your opponent switches (?:their|his or her) active|switch your opponent's benched|have your opponent switch their active)/i.test(clause)
  const bothSwitch = /switch your active pok[eé]mon with 1 of your benched pok[eé]mon\.?\s*then,? switch in 1 of your opponent's benched/i.test(clause)
  const doOwn = (done: () => void): void => {
    const entries = makePokemonOptionsForSide(state, side, side, (mon) => player.bench.includes(mon))
    if (entries.length === 0) { done(); return }
    const doPick = (mon: BattlePokemon | null): void => {
      if (!mon) { done(); return }
      const idx = player.bench.indexOf(mon)
      if (idx >= 0) { switchActiveWithBench(state, side, idx, ctx.source); ctx.lastSuccess = true; ctx.didSwitch = true }
      done()
    }
    if (ctx.target?.zone === 'bench' && player.bench[ctx.target.index]) doPick(player.bench[ctx.target.index])
    else chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Benched Pokémon to switch in`, entries, doPick)
  }
  const doOpp = (done: () => void): void => {
    const maxHp = /(\d+) hp or less remaining/.exec(t) ? Number(/(\d+) hp or less/.exec(t)![1]) : null
    const entries = makePokemonOptionsForSide(state, side, foeSide, (mon) => foe.bench.includes(mon) && (maxHp == null || mon.hp <= maxHp))
    if (entries.length === 0) { done(); return }
    const doPick = (mon: BattlePokemon | null): void => {
      if (!mon) { done(); return }
      const idx = foe.bench.indexOf(mon)
      if (idx >= 0) { switchOpponentToBench(state, foeSide, idx, ctx.source); ctx.lastSuccess = true; ctx.didSwitch = true }
      done()
    }
    chooseEffectTarget(state, foeSide, ctx.source, `${ctx.source}: choose an opponent's Benched Pokémon to switch in`, entries, doPick)
  }
  const eachSwitch = /each player switches their active pok[eé]mon with 1 of their benched/i.test(clause)
  if (eachSwitch) {
    // Printed order: the opponent switches first, then the player.
    doOpp(() => doOwn(next))
    return true
  }
  if (bothSwitch) {
    doOwn(() => doOpp(next))
    return true
  }
  if (ownSwitch) { doOwn(next); return true }
  if (oppSwitch) {
    // Tool/Stadium/Ability text can say "if your opponent has a Benched Pokémon".
    doOpp(next)
    return true
  }
  if (/switch a card from your hand with the top card of your deck/i.test(clause)) {
    chooseHandCard(state, side, ctx.source, `${ctx.source}: choose a card to put on top of your deck`, () => true, false, (handIndex) => {
      if (handIndex == null) { next(); return }
      const [chosen] = player.hand.splice(handIndex, 1)
      const top = player.deck.shift()
      player.hand.push(chosen)
      if (chosen) player.deck.unshift(chosen)
      if (top) player.hand.push(top)
      next()
    })
    return true
  }
  void ctx
  return false
}

function effectHealClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const t = normalizeRuleText(clause).toLowerCase()
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const allHeal = /heal all damage/.test(t)
  const amountMatch = /heal (\d+) damage/.exec(t)
  const countersMatch = /remove (\d+) damage counters?/.exec(t)
  const removeCountersAll = /remove all damage counters/.test(t)
  if (!allHeal && !amountMatch && !countersMatch && !removeCountersAll && !/recovers? from all special conditions/.test(t) && !/remove all special conditions/.test(t)) return false
  const amount = allHeal || removeCountersAll ? 9999 : amountMatch ? Number(amountMatch[1]) : countersMatch ? Number(countersMatch[1]) * 10 : 0
  const cure = /recovers? from all special conditions|remove all special conditions/.test(t)
  const targets: 'active' | 'all' | 'each' | 'opponent' | 'none' = /opponent's|opponent/.test(t) ? 'opponent' : /each of your pok[eé]mon|each of your pok[eé]mon in play/.test(t) ? 'each' : /your active pok[eé]mon|this pok[eé]mon/.test(t) ? 'active' : /1 of your pok[eé]mon|your pok[eé]mon/.test(t) ? 'all' : 'active'
  const filterType = energyTypeFromText(clause)
  const damagedPredicate = (mon: BattlePokemon, targetSide: BattleSide): boolean => {
    const card = state.cards[mon.cardId]
    if (filterType && card && !card.types.includes(filterType)) return false
    return mon.hp < mon.maxHp || (cure && hasAnySpecialCondition(mon))
  }
  const applyTo = (mon: BattlePokemon, targetSide: BattleSide): void => {
    const healed = amount > 0 ? healDamage(state, targetSide, mon, amount, ctx.source) : 0
    if (cure) {
      mon.status = emptyStatus()
      log(state, targetSide, 'condition-cure', { pokemon: mon.cardId, condition: 'All' })
    }
    ctx.chosenPokemon = mon
    ctx.lastSuccess = healed > 0 || Boolean(cure)
  }
  if (/heal 30 damage from your active pok[eé]mon\.? if that pok[eé]mon is an arven's/i.test(t)) {
    const active = player.active
    if (!active) { next(); return true }
    const isArven = cardOf(state, active).name.startsWith("Arven's")
    applyTo(active, side)
    if (isArven) healDamage(state, side, active, 70, ctx.source)
    next()
    return true
  }
  if (targets === 'opponent') {
    const pool = allPokemon(foe).filter((mon) => damagedPredicate(mon, foeSide))
    if (pool.length > 0) applyTo(pool[0], foeSide)
    next()
    return true
  }
  if (targets === 'each') {
    for (const mon of allPokemon(player)) {
      if (damagedPredicate(mon, side)) applyTo(mon, side)
    }
    next()
    return true
  }
  if (targets === 'active') {
    if (player.active && damagedPredicate(player.active, side)) applyTo(player.active, side)
    next()
    return true
  }
  const entries = makePokemonOptionsForSide(state, side, side, (mon) => damagedPredicate(mon, side))
  if (entries.length === 0) {
    if (cure && player.active) applyTo(player.active, side)
    next()
    return true
  }
  const clicked = ctx.target ? pokemonAt(player, ctx.target) : null
  const chosen = clicked && damagedPredicate(clicked, side) ? clicked : entries.length === 1 ? entries[0].pokemon : null
  if (chosen) {
    applyTo(chosen, side)
    next()
    return true
  }
  chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon to heal ${amount} damage from`, entries, (mon) => {
    if (mon) applyTo(mon, side)
    next()
  })
  return true
}

function effectStatusClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const t = normalizeRuleText(clause)
  const lower = t.toLowerCase()
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const conditions = ['Asleep', 'Burned', 'Confused', 'Paralyzed', 'Poisoned']
  const found = conditions.filter((condition) => new RegExp(`\\b${condition}\\b`, 'i').test(t))
  if (found.length === 0) return false
  if (/can't be affected|can't become|cannot be|isn't affected|has no special conditions|special conditions?.*can't|remove all special conditions|recovers? from all special conditions|prevent all special conditions/i.test(lower)) return false
  const targetOwn = /your active pok[eé]mon is now|this pok[eé]mon is now|both active pok[eé]mon are now|your pok[eé]mon is now/i.test(lower)
  const targetOpp = /your opponent's active pok[eé]mon is now|the defending pok[eé]mon is now|opponent's active pok[eé]mon is now/i.test(lower)
  const apply = (mon: BattlePokemon, targetSide: BattleSide): void => {
    for (const condition of found) {
      if (!canBeAffectedByCondition(state, targetSide, mon, condition)) continue
      applySpecialCondition(mon, condition)
      log(state, targetSide, 'special-condition', { pokemon: mon.cardId, condition, source: ctx.source })
    }
  }
  if (/both active pok[eé]mon/.test(lower)) {
    if (player.active) apply(player.active, side)
    if (foe.active) apply(foe.active, foeSide)
    next()
    return true
  }
  if (targetOwn && !targetOpp) {
    if (player.active) apply(player.active, side)
    next()
    return true
  }
  if (foe.active) apply(foe.active, foeSide)
  ctx.lastSuccess = true
  next()
  return true
}

function effectDamageCountersClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const m = /(?:put|place) (\d+) damage counters?(?: on| onto) ([^.]*)/i.exec(clause)
  if (!m) return false
  const foeSide = otherSide(side)
  const player = state.players[side]
  const foe = state.players[foeSide]
  if (/would be knocked out|until its remaining hp|in any way you like|for each|instead/i.test(clause)) return false
  const permanent = /permanent/i.test(clause)
  const count = Number(m[1]) * (permanent ? 1 : 1)
  const targetText = m[2].toLowerCase()
  if (/that pok[eé]mon|this pok[eé]mon/.test(targetText)) {
    const chosen = ctx.chosenPokemon ?? ctx.pokemon ?? player.active
    if (chosen) placeDamageCountersOn(state, side, chosen, count, ctx.source)
    next()
    return true
  }
  const own = /your pok[eé]mon|your active|your benched/.test(targetText) && !/opponent/.test(targetText)
  const targetSide = own ? side : foeSide
  const targetPlayer = state.players[targetSide]
  const pool = /benched/.test(targetText)
    ? [...targetPlayer.bench]
    : /each/.test(targetText)
      ? allPokemon(targetPlayer)
      : /opponent's active|active pok[eé]mon|the defending/.test(targetText)
        ? [targetPlayer.active].filter((p): p is BattlePokemon => Boolean(p))
        : allPokemon(targetPlayer)
  if (/each/.test(targetText)) {
    for (const mon of pool) placeDamageCountersOn(state, side, mon, count, ctx.source)
    next()
    return true
  }
  if (pool.length === 0) { next(); return true }
  if (/1 of your opponent's pok[eé]mon|1 of your pok[eé]mon|1 of your opponent's benched|1 of your pok[eé]mon in play/.test(targetText) && pool.length > 1) {
    const entries = makePokemonOptionsForSide(state, side, targetSide, (mon) => pool.includes(mon))
    chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon to put ${count} damage counters on`, entries, (mon) => {
      if (mon) placeDamageCountersOn(state, side, mon, count, ctx.source)
      next()
    })
    return true
  }
  placeDamageCountersOn(state, side, pool[0], count, ctx.source)
  next()
  return true
}

function effectSearchClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const text = normalizeRuleText(clause)
  const lower = text.toLowerCase()
  const player = state.players[side]
  const evolveSearch = /search your deck for a card that evolves from ([^.]*?)(?: and put it onto| and evolve|, and put it onto|$)/i.exec(text)
  if (evolveSearch && /evolv/i.test(text)) {
    const inPlay = allPokemon(player)
    const candidates: { pokemon: BattlePokemon; evoId: string }[] = []
    for (const mon of inPlay) {
      const current = cardOf(state, mon)
      const evoId = player.deck.find((id) => {
        const c = state.cards[id]
        return Boolean(c && c.supertype === 'Pokémon' && c.evolvesFrom === current.name)
      })
      if (evoId) candidates.push({ pokemon: mon, evoId })
    }
    if (candidates.length === 0) { shuffle(state, player.deck); next(); return true }
    const doEvolve = (mon: BattlePokemon): void => {
      const evoId = player.deck.find((id) => {
        const c = state.cards[id]
        return Boolean(c && c.supertype === 'Pokémon' && c.evolvesFrom === cardOf(state, mon).name)
      })
      if (!evoId) { next(); return }
      const idx = player.deck.indexOf(evoId)
      if (idx >= 0) player.deck.splice(idx, 1)
      try {
        evolvePokemon(state, side, mon, evoId, { fromDeck: true })
      } catch {
        player.hand.push(evoId)
      }
      shuffle(state, player.deck)
      ctx.lastSuccess = true
      next()
    }
    if (candidates.length === 1) doEvolve(candidates[0].pokemon)
    else {
      const entries = candidates.map(({ pokemon }) => ({
        pokemon,
        label: cardOf(state, pokemon).name,
        option: { id: `evolve-${pokemon.instanceId}`, label: cardOf(state, pokemon).name, kind: 'target' as const, cardId: pokemon.cardId, target: player.active === pokemon ? { zone: 'active' as const } : { zone: 'bench' as const, index: player.bench.indexOf(pokemon) } },
      }))
      askChoice(state, side, ctx.source, `${ctx.source}: choose a Pokémon to evolve`, entries.map((e) => e.option), (optionId) => {
        const hit = candidates.find(({ pokemon }) => `evolve-${pokemon.instanceId}` === optionId)
        if (hit) doEvolve(hit.pokemon)
        else next()
      })
    }
    return true
  }
  const search = /search your (deck|discard pile) for ([\s\S]*?)(?:\.\s*(?:then|shuffle|reveal|put|and)|,\s*(?:reveal|and|put)|\s+and (?:put|attach|shuffle)|$)/i.exec(text)
  if (!search) return false
  const source = search[1].toLowerCase() === 'discard pile' ? 'discard' : 'deck'
  let phrase = search[2].trim().replace(/[.,]$/, '')
  const optional = /\bup to\b|\bany number of\b|\byou may\b/i.test(phrase) || /\bup to\b/i.test(text)
  const countMatch = /(?:up to|any number of|a|an|\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+/i.exec(phrase)
  let max = 1
  if (/any number of/i.test(phrase)) max = 99
  else if (/up to (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)/i.test(phrase)) max = numberFromText(/up to (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)/i.exec(phrase)![1], 1)
  else if (/^\d+/.test(phrase)) max = Number(/^\d+/.exec(phrase)![0])
  else if (/^(?:a|an|one)\b/i.test(phrase)) max = 1
  phrase = phrase.replace(/^(?:up to|any number of|a|an|\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+/i, '')
  phrase = phrase.replace(/\bcards?\b\s*$/i, '').trim()
  const predicate = criterionPredicate(state, side, phrase, ctx)
  const destination: 'hand' | 'bench' | 'attach' | 'top' | 'bottom' | 'discard' =
    /onto your bench|onto the bench|to your bench/i.test(text) ? 'bench' :
    /\battach\b/i.test(text) ? 'attach' :
    /on top of your deck/i.test(text) ? 'top' :
    /bottom of your deck/i.test(text) ? 'bottom' :
    /discard (?:it|them|that card)/i.test(text) ? 'discard' : 'hand'
  const finish = (found: string[]): void => {
    ctx.lastSuccess = found.length > 0
    ctx.didSearch = found.length > 0
    if (source === 'deck') shuffle(state, player.deck)
    log(state, side, 'search', { source: ctx.source, from: source, found, destination })
    next()
  }
  if (source === 'discard') {
    const has = player.discard.some((id) => state.cards[id] && predicate(state.cards[id]))
    if (!has) { finish([]); return true }
    collectDiscardCards(state, side, ctx.source, `${ctx.source}: choose ${max === 99 ? 'any number of' : `up to ${max}`} matching card${max === 1 ? '' : 's'} from your discard pile`, (c) => predicate(c), max, optional, (ids) => {
      if (destination === 'bench') {
        for (const id of ids) {
          if (player.bench.length >= benchLimit(state, side)) { player.hand.push(id); continue }
          const mon = makePokemon(state, side, id)
          player.bench.push(mon)
          triggerOnBenchAbility(state, side, mon)
        }
      } else if (destination === 'attach') {
        const target = ctx.pokemon ?? player.active
        if (target) target.energy.push(...ids)
        else player.hand.push(...ids)
      } else if (destination === 'top') player.deck.unshift(...ids)
      else if (destination === 'bottom') player.deck.push(...ids)
      else if (destination === 'discard') player.discard.push(...ids)
      else player.hand.push(...ids)
      finish(ids)
    })
    return true
  }
  const has = player.deck.some((id) => state.cards[id] && predicate(state.cards[id]))
  if (!has) { finish([]); return true }
  const chooseNext = (chosen: string[]): void => {
    if (chosen.length >= max) { finish(chosen); return }
    const remaining = player.deck.some((id) => state.cards[id] && predicate(state.cards[id]))
    if (!remaining) { finish(chosen); return }
    const allowSkip = optional || chosen.length > 0
    const entries = player.deck
      .map((id, index) => ({ id, index, card: state.cards[id] }))
      .filter((entry): entry is { id: string; index: number; card: BattleCard } => Boolean(entry.card && predicate(entry.card)))
    const options: BattleChoiceOption[] = entries.map((entry) => ({ id: `deck-${entry.index}`, label: entry.card.name, kind: 'card', cardId: entry.id }))
    if (allowSkip) options.push({ id: 'skip', label: chosen.length > 0 ? 'Done' : 'Skip', kind: 'skip' })
    askChoice(state, side, ctx.source, `${ctx.source}: choose a matching card from your deck`, options, (optionId) => {
      if (optionId === 'skip') { finish(chosen); return }
      const idx = Number(optionId.replace('deck-', ''))
      if (!Number.isInteger(idx) || !player.deck[idx]) { finish(chosen); return }
      const [cardId] = player.deck.splice(idx, 1)
      chosen.push(cardId)
      if (destination === 'hand') player.hand.push(cardId)
      else if (destination === 'bench') {
        if (player.bench.length < benchLimit(state, side)) {
          const mon = makePokemon(state, side, cardId)
          player.bench.push(mon)
          triggerOnBenchAbility(state, side, mon)
        } else player.hand.push(cardId)
      } else if (destination === 'attach') {
        const target = ctx.pokemon ?? player.active
        if (target) {
          target.energy.push(cardId)
          triggerOnAttachAbility(state, side, target, cardId)
        } else player.hand.push(cardId)
      } else if (destination === 'top') player.deck.unshift(cardId)
      else if (destination === 'bottom') player.deck.push(cardId)
      else if (destination === 'discard') player.discard.push(cardId)
      chooseNext(chosen)
    })
  }
  chooseNext([])
  return true
}

function effectDiscardClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const text = normalizeRuleText(clause)
  const lower = text.toLowerCase()
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  if (/discard your hand and draw/i.test(lower)) return false
  if (/discard your hand\.?$/i.test(lower)) {
    discardHand(state, side)
    ctx.lastSuccess = true
    next()
    return true
  }
  const allAttachedEnergy = /^discard all (?:basic |special )?energy(?: cards?)?(?: attached)?(?: to| from) (that pok[eé]mon|this pok[eé]mon|the pok[eé]mon|your active pok[eé]mon)/i.exec(text)
  if (allAttachedEnergy) {
    const target = /that pok[eé]mon|this pok[eé]mon|the pok[eé]mon/.test(allAttachedEnergy[1].toLowerCase())
      ? ctx.chosenPokemon ?? ctx.pokemon ?? player.active
      : player.active
    const ownerSide: BattleSide = target && (player.active === target || player.bench.includes(target)) ? side : foeSide
    if (target && target.energy.length > 0) {
      const removed = [...target.energy]
      target.energy = []
      state.players[ownerSide].discard.push(...removed)
      log(state, ownerSide, 'discard-energy', { pokemon: target.cardId, count: removed.length, energyIds: removed, source: ctx.source })
      ctx.lastSuccess = true
    }
    next()
    return true
  }
  const topDeck = /discard the top (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards? of (your opponent's|their|your) deck/i.exec(text)
  if (topDeck) {
    const count = numberFromText(topDeck[1], 1)
    const targetSide = /opponent|their/i.test(topDeck[2]) ? foeSide : side
    const target = state.players[targetSide]
    const removed: string[] = []
    for (let i = 0; i < count && target.deck.length > 0; i++) {
      const id = target.deck.shift() as string
      target.discard.push(id)
      removed.push(id)
    }
    log(state, targetSide, 'discard-deck', { count: removed.length, cardIds: removed, source: ctx.source })
    ctx.lastSuccess = removed.length > 0
    next()
    return true
  }
  if (/discard a stadium in play|discard the stadium in play/i.test(lower)) {
    if (state.stadium) {
      const old = state.stadium
      state.players[old.side].discard.push(old.cardId)
      state.stadium = null
      log(state, side, 'stadium-discard', { cardId: old.cardId, source: ctx.source })
    }
    next()
    return true
  }
  if (/discard (?:a|an|\d+) (?:pok[eé]mon tool|tool)/i.test(lower) || /discard (?:a|an|\d+) special energy/i.test(lower) || /discard (?:a|an|\d+) energy from (?:1 of )?(?:your|opponent's)/i.test(lower)) {
    const opponent = /opponent/i.test(lower)
    const targetSide = opponent ? foeSide : side
    const targetPlayer = state.players[targetSide]
    const toolOnly = /tool/i.test(lower)
    const specialOnly = /special energy/i.test(lower)
    const energyOnly = /energy/i.test(lower) && !toolOnly
    const type = energyTypeFromText(text)
    const count = /discard (\d+)/i.test(lower) ? Number(/discard (\d+)/i.exec(lower)![1]) : 1
    const pool = /active/i.test(lower) && !/benched/i.test(lower) ? (targetPlayer.active ? [targetPlayer.active] : []) : /benched/i.test(lower) ? [...targetPlayer.bench] : allPokemon(targetPlayer)
    const eligible = pool.filter((mon) => toolOnly ? mon.tools.length > 0 : mon.energy.some((id) => {
      const c = state.cards[id]
      return Boolean(c && (!specialOnly || isSpecialEnergy(c)) && (!type || c.types.includes(type)))
    }))
    if (eligible.length === 0) { next(); return true }
    const removeFrom = (mon: BattlePokemon): void => {
      if (toolOnly) {
        const toolId = mon.tools.shift()
        if (toolId) targetPlayer.discard.push(toolId)
        log(state, targetSide, 'discard-tool', { pokemon: mon.cardId, toolId: toolId ?? null, source: ctx.source })
        next()
        return
      }
      const indices = mon.energy.map((id, index) => ({ id, index, card: state.cards[id] })).filter((e) => Boolean(e.card && (!specialOnly || isSpecialEnergy(e.card)) && (!type || e.card!.types.includes(type))))
      if (indices.length === 0) { next(); return }
      const pick = (energyIndex: number): void => {
        const [energyId] = mon.energy.splice(energyIndex, 1)
        if (energyId) targetPlayer.discard.push(energyId)
        log(state, targetSide, 'discard-energy', { pokemon: mon.cardId, count: 1, energyId: energyId ?? null, source: ctx.source })
        next()
      }
      if (indices.length === 1) pick(indices[0].index)
      else askChoice(state, side, ctx.source, `${ctx.source}: choose an Energy to discard`, indices.map((e) => ({ id: `energy-${e.index}`, label: e.card!.name, kind: 'energy', cardId: e.id })), (optionId) => {
        const idx = Number(optionId.replace('energy-', ''))
        if (Number.isInteger(idx)) pick(idx)
        else next()
      })
    }
    if (eligible.length === 1) removeFrom(eligible[0])
    else {
      const entries = makePokemonOptionsForSide(state, side, targetSide, (mon) => eligible.includes(mon))
      chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon to discard from`, entries, (mon) => {
        if (mon) removeFrom(mon)
        else next()
      })
    }
    void count
    return true
  }
  const handDiscard = /discard (up to )?(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards? from your hand/i.exec(text)
  if (handDiscard) {
    const count = numberFromText(handDiscard[2], 1)
    const optional = Boolean(handDiscard[1]) || /you may/i.test(text)
    discardHandByChoice(state, side, ctx.source, count, () => true, optional, (ids) => {
      ctx.lastSuccess = ids.length > 0
      ctx.didDiscard = ids.length > 0
      next()
    })
    return true
  }
  if (/discard a card from your hand/i.test(lower)) {
    discardHandByChoice(state, side, ctx.source, 1, () => true, false, (ids) => {
      ctx.lastSuccess = ids.length > 0
      next()
    })
    return true
  }
  const oppRandom = /discard a random card from your opponent's hand/i.exec(text)
  if (oppRandom) {
    if (foe.hand.length > 0) {
      const idx = nextRandom(state) % foe.hand.length
      const [id] = foe.hand.splice(idx, 1)
      if (id) foe.discard.push(id)
    }
    next()
    return true
  }
  const oppHandUntil = /your opponent discards cards? from their hand until they have (\d+) cards?/i.exec(text)
  if (oppHandUntil) {
    const target = Number(oppHandUntil[1])
    while (foe.hand.length > target) {
      const id = foe.hand.pop()
      if (id) foe.discard.push(id)
    }
    next()
    return true
  }
  const oppBenchUntil = /your opponent discards pok[eé]mon from their bench until they have (\d+)/i.exec(text)
  if (oppBenchUntil) {
    const target = Number(oppBenchUntil[1])
    const step = (): void => {
      if (foe.bench.length <= target) { next(); return }
      const entries = makePokemonOptionsForSide(state, side, foeSide, (mon) => foe.bench.includes(mon))
      chooseEffectTarget(state, foeSide, ctx.source, `${ctx.source}: choose a Benched Pokémon to discard`, entries, (mon) => {
        if (!mon) { next(); return }
        const idx = foe.bench.indexOf(mon)
        if (idx >= 0) discardBenchPokemon(state, foeSide, idx)
        step()
      })
    }
    step()
    return true
  }
  if (/discard (?:a|an|\d+) cards? from your opponent's hand/i.test(lower)) {
    const count = /discard (\d+)/i.test(lower) ? Number(/discard (\d+)/.exec(lower)![1]) : 1
    for (let i = 0; i < count && foe.hand.length > 0; i++) {
      const id = foe.hand.pop()
      if (id) foe.discard.push(id)
    }
    next()
    return true
  }
  if (/discard (?:the )?top card of your deck/i.test(lower)) {
    const id = player.deck.shift()
    if (id) player.discard.push(id)
    next()
    return true
  }
  void player
  return false
}

function effectAttachClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const text = normalizeRuleText(clause)
  const player = state.players[side]
  const lower = text.toLowerCase()
  if (!/\battach\b/.test(lower)) return false
  if (/attach this card|attach a pok[eé]mon tool|attach an? .*tool/i.test(lower)) return false
  const sourceMatch = /from your (hand|discard pile|deck)/i.exec(text)
  if (!sourceMatch) return false
  const source = sourceMatch[1].toLowerCase() === 'hand' ? 'hand' : sourceMatch[1].toLowerCase() === 'deck' ? 'deck' : 'discard'
  const energyOnly = /energy/i.test(lower)
  const basicOnly = /basic energy/i.test(lower)
  const type = energyTypeFromText(text)
  const countMatch = /attach (up to )?(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)/i.exec(text)
  const max = countMatch ? numberFromText(countMatch[2], 1) : 1
  const optional = Boolean(countMatch?.[1]) || /up to/i.test(text)
  const predicate = (card: BattleCard): boolean => {
    if (energyOnly && card.supertype !== 'Energy') return false
    if (basicOnly && !isBasicEnergy(card)) return false
    if (type && !card.types.includes(type)) return false
    return true
  }
  const targetPhrase = /\bto ([^.]*)/i.exec(text)?.[1]?.toLowerCase() ?? '1 of your pokemon'
  const targetSide: BattleSide = /opponent/.test(targetPhrase) ? otherSide(side) : side
  const targetPlayer = state.players[targetSide]
  const targetPredicate = (mon: BattlePokemon): boolean => {
    const card = state.cards[mon.cardId]
    if (!card) return false
    if (/benched/.test(targetPhrase) && !targetPlayer.bench.includes(mon)) return false
    if (/active/.test(targetPhrase) && targetPlayer.active !== mon) return false
    if (/this pok[eé]mon|that pok[eé]mon/.test(targetPhrase) && ctx.pokemon && mon !== ctx.pokemon) return false
    const t = energyTypeFromText(targetPhrase)
    if (t && !card.types.includes(t)) return false
    if (/pok[eé]mon v\b/.test(targetPhrase) && !card.subtypes.some((s) => /^V$/i.test(s))) return false
    if (/pok[eé]mon ex|pok[eé]mon-ex/.test(targetPhrase) && !(isPokemonEx(card) || card.subtypes.some((s) => /^ex$/i.test(s)))) return false
    if (/stage 2/.test(targetPhrase) && stageOf(card) !== 'Stage2') return false
    if (/stage 1/.test(targetPhrase) && stageOf(card) !== 'Stage1') return false
    if (/basic/.test(targetPhrase) && !isBasicPokemon(card)) return false
    if (/team rocket/.test(targetPhrase) && !card.name.toLowerCase().includes("team rocket")) return false
    return true
  }
  const entries = makePokemonOptionsForSide(state, side, targetSide, targetPredicate)
  if (entries.length === 0) { next(); return true }
  const attachOne = (target: BattlePokemon, done: () => void): void => {
    const available = source === 'hand' ? player.hand : source === 'discard' ? player.discard : player.deck
    const has = available.some((id) => state.cards[id] && predicate(state.cards[id]))
    if (!has) { done(); return }
    if (source === 'deck') {
      const entriesDeck = available.map((id, index) => ({ id, index, card: state.cards[id] })).filter((e): e is { id: string; index: number; card: BattleCard } => Boolean(e.card && predicate(e.card)))
      const options: BattleChoiceOption[] = entriesDeck.map((e) => ({ id: `deck-${e.index}`, label: e.card.name, kind: 'energy', cardId: e.id }))
      if (optional) options.push({ id: 'skip', label: 'Done', kind: 'skip' })
      askChoice(state, side, ctx.source, `${ctx.source}: choose an Energy card from your deck to attach`, options, (optionId) => {
        if (optionId === 'skip') { done(); return }
        const idx = Number(optionId.replace('deck-', ''))
        if (!Number.isInteger(idx) || !player.deck[idx]) { done(); return }
        const [energyId] = player.deck.splice(idx, 1)
        target.energy.push(energyId)
        triggerOnAttachAbility(state, side, target, energyId)
        log(state, side, 'attach-search', { target: target.cardId, energyId, source: ctx.source })
        done()
      })
      return
    }
    if (source === 'discard') {
      collectDiscardCards(state, side, ctx.source, `${ctx.source}: choose an Energy card from your discard pile to attach`, predicate, 1, optional, (ids) => {
        const energyId = ids[0]
        if (energyId) {
          target.energy.push(energyId)
          triggerOnAttachAbility(state, side, target, energyId)
          log(state, side, 'attach-discard', { target: target.cardId, energyId, source: ctx.source })
        }
        done()
      })
      return
    }
    chooseHandCard(state, side, ctx.source, `${ctx.source}: choose an Energy card from your hand to attach`, predicate, optional, (handIndex) => {
      if (handIndex == null) { done(); return }
      const [energyId] = player.hand.splice(handIndex, 1)
      if (!energyId) { done(); return }
      target.energy.push(energyId)
      triggerOnAttachAbility(state, side, target, energyId)
      log(state, side, 'attach-effect', { target: target.cardId, energyId, source: ctx.source })
      done()
    })
  }
  const pickTarget = (done: (target: BattlePokemon | null) => void): void => {
    if (ctx.pokemon && entries.some((e) => e.pokemon === ctx.pokemon)) { done(ctx.pokemon); return }
    if (ctx.target) {
      const clicked = pokemonAt(targetPlayer, ctx.target)
      if (clicked && entries.some((e) => e.pokemon === clicked)) { done(clicked); return }
    }
    if (entries.length === 1) { done(entries[0].pokemon); return }
    chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon to attach Energy to`, entries, done)
  }
  let attached = 0
  const step = (): void => {
    if (attached >= max) { next(); return }
    pickTarget((target) => {
      if (!target) { next(); return }
      attachOne(target, () => {
        attached++
        ctx.attachedEnergy = (ctx.attachedEnergy ?? 0) + 1
        ctx.lastSuccess = true
        if (source === 'deck') shuffle(state, player.deck)
        step()
      })
    })
  }
  step()
  return true
}

function effectRecoverClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const text = normalizeRuleText(clause)
  const lower = text.toLowerCase()
  const player = state.players[side]
  if (!/from your discard pile/i.test(lower)) return false
  if (!/put|shuffle|return|move|attach/i.test(lower)) return false
  const destination: 'hand' | 'deck' | 'bench' | 'attach' =
    /onto your bench|onto the bench/i.test(lower) ? 'bench' :
    /attach/i.test(lower) ? 'attach' :
    /into your deck|into their deck|shuffle .* into your deck/i.test(lower) ? 'deck' : 'hand'
  const phraseMatch = /(?:put|shuffle|return|move|attach) ([\s\S]*?) from your discard pile/i.exec(text)?.[1] ?? 'a card'
  let phrase = phraseMatch.trim()
  const optional = /up to|any number|you may/i.test(text)
  let max = 1
  if (/any number/i.test(phrase)) max = 99
  else if (/up to (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)/i.test(phrase)) max = numberFromText(/up to (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)/i.exec(phrase)![1], 1)
  else if (/^(\d+)/.test(phrase)) max = Number(/^(\d+)/.exec(phrase)![1])
  else if (/^(?:a|an|one)\b/i.test(phrase)) max = 1
  else if (/all /i.test(phrase)) max = 99
  phrase = phrase.replace(/^(?:up to|any number of|all|a|an|\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+/i, '').replace(/\bcards?\b\s*$/i, '').trim()
  const predicate = criterionPredicate(state, side, phrase || 'card', ctx)
  const has = player.discard.some((id) => state.cards[id] && predicate(state.cards[id]))
  if (!has) { next(); return true }
  collectDiscardCards(state, side, ctx.source, `${ctx.source}: choose ${max === 99 ? 'any number of' : `up to ${max}`} matching card${max === 1 ? '' : 's'} from your discard pile`, (c) => predicate(c), max, optional, (ids) => {
    if (destination === 'bench') {
      for (const id of ids) {
        if (player.bench.length >= benchLimit(state, side)) { player.hand.push(id); continue }
        const mon = makePokemon(state, side, id)
        player.bench.push(mon)
        triggerOnBenchAbility(state, side, mon)
      }
    } else if (destination === 'attach') {
      const target = ctx.pokemon ?? player.active
      if (target) target.energy.push(...ids)
      else player.hand.push(...ids)
    } else if (destination === 'deck') {
      player.deck.push(...ids)
      if (ids.length > 0) shuffle(state, player.deck)
    } else {
      player.hand.push(...ids)
    }
    ctx.lastSuccess = ids.length > 0
    log(state, side, 'recover', { source: ctx.source, cardIds: ids, destination })
    next()
  })
  return true
}

function effectLookClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const text = normalizeRuleText(clause)
  const lower = text.toLowerCase()
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const look = /look at the (top|bottom) (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) cards? of (your opponent's|your) deck/i.exec(text)
  if (look) {
    const fromBottom = look[1].toLowerCase() === 'bottom'
    const count = numberFromText(look[2], 1)
    const targetSide = /opponent/.test(look[3]) ? foeSide : side
    const target = state.players[targetSide]
    const looked = fromBottom ? target.deck.splice(Math.max(0, target.deck.length - count), count) : target.deck.splice(0, count)
    ctx.lookedCards = looked
    ctx.lookedDestination = /shuffle .* back|shuffle the other/i.test(lower) ? 'shuffle' : /discard the other|discard the rest/i.test(lower) ? 'discard' : /bottom of your deck/i.test(lower) ? 'bottom' : /top of your deck/i.test(lower) ? 'top' : 'hand'
    log(state, side, 'look-deck', { source: ctx.source, count: looked.length, from: fromBottom ? 'bottom' : 'top', targetSide })
    // If the same clause also says what to do, handle it now.
    if (/put (?:1|one|up to \d+|any number|all) of (?:them|those cards|it) into your hand/i.test(text) || /put (?:it|them) into your hand/i.test(text)) {
      const pickCount = /up to (\d+)/i.test(text) ? Number(/up to (\d+)/i.exec(text)![1]) : /any number/i.test(text) ? looked.length : 1
      const chosen: string[] = []
      const step = (): void => {
        if (chosen.length >= Math.min(pickCount, looked.length)) {
          const rest = looked.filter((id) => !chosen.includes(id))
          if (/discard the other|discard the rest/i.test(text)) target.discard.push(...rest)
          else if (/bottom of your deck/i.test(text)) target.deck.push(...rest)
          else if (/shuffle/i.test(text)) { target.deck.push(...rest); shuffle(state, target.deck) }
          else target.deck.push(...rest)
          ctx.lookedCards = undefined
          ctx.lastSuccess = chosen.length > 0
          next()
          return
        }
        const options: BattleChoiceOption[] = looked.map((id, index) => ({ id: `looked-${index}`, label: state.cards[id]?.name ?? id, kind: 'card', cardId: id }))
        if (chosen.length > 0) options.push({ id: 'skip', label: 'Done', kind: 'skip' })
        askChoice(state, side, ctx.source, `${ctx.source}: choose a card from the top ${looked.length}`, options, (optionId) => {
          if (optionId === 'skip') { chosen.push('__skip__'); step(); return }
          const idx = Number(optionId.replace('looked-', ''))
          if (!Number.isInteger(idx) || !looked[idx]) { step(); return }
          const [id] = looked.splice(idx, 1)
          chosen.push(id)
          player.hand.push(id)
          step()
        })
      }
      step()
      return true
    }
    next()
    return true
  }
  // Follow-up clauses that act on cards already looked at.
  if (ctx.lookedCards && /^(?:discard|shuffle)(?: the other| the rest| them| those| it| all)?(?: cards?)?(?: back into your deck| into your deck)?\.?$/i.test(lower)) {
    const looked = ctx.lookedCards
    const targetSide = /opponent's deck|their deck/i.test(lower) ? foeSide : side
    const target = state.players[targetSide]
    if (/^discard/i.test(lower)) target.discard.push(...looked)
    else {
      target.deck.push(...looked)
      shuffle(state, target.deck)
    }
    ctx.lookedCards = undefined
    next()
    return true
  }
  if (ctx.lookedCards && /(?:put|take|choose|reveal|show|discard|shuffle).*(?:them|those|it|there|card)|\b(?:them|those|there)\b/i.test(lower)) {
    const looked = ctx.lookedCards
    const targetSide = /opponent's deck|their deck/i.test(lower) ? foeSide : side
    const target = state.players[targetSide]
    if (/put (?:it|them|1 of them|one of them|those cards|all of them) (?:into your hand|into their hand)/i.test(lower) || /put .* into your hand/i.test(lower)) {
      const pickCount = /up to (\d+)/i.test(lower) ? Number(/up to (\d+)/i.exec(lower)![1]) : /any number/i.test(lower) ? looked.length : /all/i.test(lower) ? looked.length : 1
      const chosen: string[] = []
      const step = (): void => {
        if (chosen.length >= Math.min(pickCount, looked.length)) {
          const rest = looked.filter((id) => !chosen.includes(id))
          if (/discard the other|discard the rest|discard them/i.test(lower)) target.discard.push(...rest)
          else if (/bottom of your deck/i.test(lower)) target.deck.push(...rest)
          else if (/shuffle/i.test(lower)) { target.deck.push(...rest); shuffle(state, target.deck) }
          else target.deck.push(...rest)
          ctx.lookedCards = undefined
          ctx.lastSuccess = chosen.length > 0
          next()
          return
        }
        const options: BattleChoiceOption[] = looked.map((id, index) => ({ id: `looked-${index}`, label: state.cards[id]?.name ?? id, kind: 'card', cardId: id }))
        if (chosen.length > 0) options.push({ id: 'skip', label: 'Done', kind: 'skip' })
        askChoice(state, side, ctx.source, `${ctx.source}: choose a card from the looked cards`, options, (optionId) => {
          if (optionId === 'skip') { step(); return }
          const idx = Number(optionId.replace('looked-', ''))
          if (!Number.isInteger(idx) || !looked[idx]) { step(); return }
          const [id] = looked.splice(idx, 1)
          chosen.push(id)
          player.hand.push(id)
          step()
        })
      }
      step()
      return true
    }
    if (/reveal .* and put it onto your bench/i.test(lower) || /put .* onto your bench/i.test(lower)) {
      const phrase = /(?:reveal|put) ([\s\S]*?) (?:you find there|and put it onto your bench|onto your bench)/i.exec(text)?.[1] ?? 'Basic Pokémon'
      const predicate = criterionPredicate(state, side, phrase, ctx)
      const found = looked.find((id) => state.cards[id] && predicate(state.cards[id]))
      if (found && player.bench.length < benchLimit(state, side)) {
        looked.splice(looked.indexOf(found), 1)
        const mon = makePokemon(state, side, found)
        player.bench.push(mon)
        triggerOnBenchAbility(state, side, mon)
      }
      target.deck.push(...looked)
      shuffle(state, target.deck)
      ctx.lookedCards = undefined
      next()
      return true
    }
    if (/discard/i.test(lower)) {
      target.discard.push(...looked)
      ctx.lookedCards = undefined
      next()
      return true
    }
    if (/shuffle/i.test(lower)) {
      target.deck.push(...looked)
      shuffle(state, target.deck)
      ctx.lookedCards = undefined
      next()
      return true
    }
    if (/bottom of your deck/i.test(lower)) {
      target.deck.push(...looked)
      ctx.lookedCards = undefined
      next()
      return true
    }
    if (/top of your deck/i.test(lower)) {
      target.deck.unshift(...looked)
      ctx.lookedCards = undefined
      next()
      return true
    }
  }
  return false
}

function effectMoveClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const text = normalizeRuleText(clause)
  const lower = text.toLowerCase()
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const damageMove = /move (up to )?(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) damage counters? from ([^.]*?) to ([^.]*)/i.exec(text)
  if (damageMove) {
    const amount = numberFromText(damageMove[2], 1)
    const sourceText = damageMove[3].toLowerCase()
    const destText = damageMove[4].toLowerCase()
    const sourceSide = /opponent/.test(sourceText) ? foeSide : side
    const destSide = /opponent/.test(destText) ? foeSide : side
    const sourcePool = allPokemon(state.players[sourceSide]).filter((mon) => damageCounters(mon) > 0 && (!/active/.test(sourceText) || state.players[sourceSide].active === mon))
    if (sourcePool.length === 0) { next(); return true }
    const moveFrom = (source: BattlePokemon): void => {
      const destinationPool = allPokemon(state.players[destSide]).filter((mon) => mon !== source || sourceSide !== destSide)
      const doMove = (dest: BattlePokemon | null): void => {
        if (dest) {
          const moved = Math.min(amount, damageCounters(source))
          if (moved > 0) {
            source.hp = Math.min(source.maxHp, source.hp + moved * 10)
            if (!/doesn't knock out|don't knock out|would be knocked out/i.test(lower)) dest.hp = Math.max(10, dest.hp - moved * 10)
            else dest.hp = Math.max(0, dest.hp - moved * 10)
            log(state, side, 'move-counters', { source: ctx.source, from: source.cardId, to: dest.cardId, counters: moved })
          }
        }
        next()
      }
      if (destinationPool.length === 0) { next(); return }
      if (destinationPool.length === 1) doMove(destinationPool[0])
      else {
        const entries = makePokemonOptionsForSide(state, side, destSide, (mon) => destinationPool.includes(mon))
        chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon to move damage counters to`, entries, doMove)
      }
    }
    if (sourcePool.length === 1) moveFrom(sourcePool[0])
    else {
      const entries = makePokemonOptionsForSide(state, side, sourceSide, (mon) => sourcePool.includes(mon))
      chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon to move damage counters from`, entries, (mon) => {
        if (mon) moveFrom(mon)
        else next()
      })
    }
    return true
  }
  const energyMove = /move (?:a |an |up to )?(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)? ?(?:\{([A-Za-z]+)\} )?(basic )?energy (?:card )?from ([^.]*?) to ([^.]*)/i.exec(text)
  if (energyMove) {
    const type = energyTypeFromText(text)
    const count = numberFromText(energyMove[1] ?? '1', 1)
    const sourceText = energyMove[4].toLowerCase()
    const destText = energyMove[5].toLowerCase()
    const sourceSide = /opponent/.test(sourceText) ? foeSide : side
    const destSide = /opponent/.test(destText) ? foeSide : side
    const predicate = (id: string): boolean => {
      const card = state.cards[id]
      return Boolean(card && isBasicEnergy(card) && (!type || card.types.includes(type)))
    }
    const sourcePool = allPokemon(state.players[sourceSide]).filter((mon) => mon.energy.some(predicate))
    if (sourcePool.length === 0) { next(); return true }
    const moveFrom = (source: BattlePokemon): void => {
      const destinationPool = allPokemon(state.players[destSide]).filter((mon) => mon !== source || sourceSide !== destSide)
      if (destinationPool.length === 0) { next(); return }
      const doMove = (dest: BattlePokemon | null): void => {
        if (dest) {
          const moved = moveBasicEnergy(state, sourceSide, source, dest, count, type ?? undefined)
          log(state, side, 'move-energy', { source: ctx.source, from: source.cardId, to: dest.cardId, count: moved })
          ctx.lastSuccess = moved > 0
        }
        next()
      }
      if (destinationPool.length === 1) doMove(destinationPool[0])
      else {
        const entries = makePokemonOptionsForSide(state, side, destSide, (mon) => destinationPool.includes(mon))
        chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon to move Energy to`, entries, doMove)
      }
    }
    if (sourcePool.length === 1) moveFrom(sourcePool[0])
    else {
      const entries = makePokemonOptionsForSide(state, side, sourceSide, (mon) => sourcePool.includes(mon))
      chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon to move Energy from`, entries, (mon) => {
        if (mon) moveFrom(mon)
        else next()
      })
    }
    return true
  }
  void player
  void foe
  return false
}

function promoteAfterLeavingPlay(state: BattleState, side: BattleSide, chosen: BattlePokemon, destination: 'hand' | 'deck' | 'discard', includeAttachedInHand: boolean): void {
  const player = state.players[side]
  const wasActive = player.active === chosen
  const held = [chosen.cardId, ...chosen.under]
  const attached = [...chosen.energy, ...chosen.tools]
  if (destination === 'hand' && includeAttachedInHand) player.hand.push(...held, ...attached)
  else if (destination === 'hand') {
    player.hand.push(...held)
    player.discard.push(...attached)
  } else if (destination === 'deck') {
    player.deck.push(...held, ...attached)
    shuffle(state, player.deck)
  } else {
    player.discard.push(...held, ...attached)
  }
  if (wasActive) {
    player.active = null
    if (player.bench.length === 0) {
      finishBattle(state, otherSide(side), 'no-pokemon')
      return
    }
    const promote = (promoted: BattlePokemon): void => {
      const idx = player.bench.indexOf(promoted)
      if (idx >= 0) player.bench.splice(idx, 1)
      player.active = promoted
      clearActiveConditions(state, side, promoted, 'promotion')
      log(state, side, 'promote', { cardId: promoted.cardId, name: cardOf(state, promoted).name })
      triggerOnEnterActiveAbility(state, side, promoted)
    }
    if (side === 'player' && !state.autoResolve) {
      const entries = makePokemonOptionsForSide(state, side, side, (mon) => player.bench.includes(mon))
      chooseEffectTarget(state, side, 'Switch', 'Choose your new Active Pokémon', entries, (mon) => {
        if (mon) promote(mon)
      })
    } else {
      promote(player.bench[0])
    }
  } else {
    const idx = player.bench.indexOf(chosen)
    if (idx >= 0) player.bench.splice(idx, 1)
  }
}

function effectReturnPokemonClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const text = normalizeRuleText(clause)
  const lower = text.toLowerCase()
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  if (/switch your active|switch in 1 of|switch 1 of your benched/i.test(lower)) return false
  const returnOwn = /put (?:1 of )?your (?:basic )?pok[eé]mon[^.]*? into your hand|return (?:1 of )?your (?:basic )?pok[eé]mon[^.]*? to your hand/i.test(lower)
  const returnOppHand = /put (?:1 of )?your opponent's pok[eé]mon[^.]*? into their hand/i.test(lower)
  const shuffleOppDeck = /shuffle (?:1 of )?your opponent's pok[eé]mon[^.]*? into their deck/i.test(lower)
  const shuffleOwnDeck = /shuffle (?:1 of )?your pok[eé]mon[^.]*? into your deck/i.test(lower)
  if (!returnOwn && !returnOppHand && !shuffleOppDeck && !shuffleOwnDeck) return false
  const targetSide = returnOwn || shuffleOwnDeck ? side : foeSide
  const targetPlayer = state.players[targetSide]
  const filter: (mon: BattlePokemon) => boolean = (mon) => {
    const card = cardOf(state, mon)
    if (/that has any damage counters|damaged/.test(lower) && mon.hp >= mon.maxHp) return false
    if (/basic pok[eé]mon/.test(lower) && !isBasicPokemon(card)) return false
    if (/pok[eé]mon v\b/.test(lower) && !card.subtypes.some((s) => /^V$/i.test(s))) return false
    if (/pok[eé]mon ex|pok[eé]mon-ex/.test(lower) && !(isPokemonEx(card) || card.subtypes.some((s) => /^ex$/i.test(s)))) return false
    const type = energyTypeFromText(text)
    if (type && /pok[eé]mon/.test(lower) && !card.types.includes(type)) return false
    return true
  }
  const entries = makePokemonOptionsForSide(state, side, targetSide, (mon) => allPokemon(targetPlayer).includes(mon) && filter(mon))
  if (entries.length === 0) { next(); return true }
  const doReturn = (mon: BattlePokemon | null): void => {
    if (!mon) { next(); return }
    const destination: 'hand' | 'deck' | 'discard' = shuffleOppDeck || shuffleOwnDeck ? 'deck' : 'hand'
    const includeAttached = /all cards attached to it into your hand|and all cards attached to it into your hand|and all attached cards into your hand/i.test(lower)
    promoteAfterLeavingPlay(state, targetSide, mon, destination, includeAttached)
    ctx.lastSuccess = true
    next()
  }
  if (ctx.target && targetSide === side) {
    const clicked = pokemonAt(targetPlayer, ctx.target)
    if (clicked && filter(clicked)) { doReturn(clicked); return true }
  }
  chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon to return`, entries, doReturn)
  void foe
  return true
}

function effectPrizeClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const text = normalizeRuleText(clause)
  const lower = text.toLowerCase()
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  if (/look at all of your face down prize cards|look at your face-down prize cards/i.test(lower)) {
    log(state, side, 'look-prizes', { source: ctx.source, prizes: [...player.prizes] })
    next()
    return true
  }
  const putPrize = /put (?:up to |any number of )?(\d+|a|an|one|two|three|four|five|six)? ?prize cards? into your hand/i.exec(text)
  if (putPrize) {
    const max = putPrize[1] ? numberFromText(putPrize[1], 1) : player.prizes.length
    const chosen: string[] = []
    const finish = (): void => {
      const swapCount = /put (\d+|a|an|one|two|three|four|five|six) cards? from your hand face down as (?:a )?prize card/i.exec(text)?.[1]
      if (swapCount) {
        let left = numberFromText(swapCount, chosen.length)
        const putBack = (): void => {
          if (left <= 0) { ctx.lastSuccess = chosen.length > 0; next(); return }
          chooseHandCard(state, side, ctx.source, `${ctx.source}: choose a card from your hand to put face down as a Prize card`, () => true, false, (handIndex) => {
            if (handIndex == null) { ctx.lastSuccess = chosen.length > 0; next(); return }
            const [id] = player.hand.splice(handIndex, 1)
            if (id) player.prizes.push(id)
            left--
            putBack()
          })
        }
        putBack()
        return
      }
      ctx.lastSuccess = chosen.length > 0
      next()
    }
    const step = (): void => {
      if (chosen.length >= max || player.prizes.length === 0) { finish(); return }
      const options: BattleChoiceOption[] = player.prizes.map((_, index) => ({ id: `prize-${index}`, label: `Prize card ${index + 1}`, kind: 'card' }))
      if (chosen.length > 0) options.push({ id: 'skip', label: 'Done', kind: 'skip' })
      askChoice(state, side, ctx.source, `${ctx.source}: choose a Prize card to put into your hand`, options, (optionId) => {
        if (optionId === 'skip') { finish(); return }
        const idx = Number(optionId.replace('prize-', ''))
        if (!Number.isInteger(idx) || !player.prizes[idx]) { finish(); return }
        const [id] = player.prizes.splice(idx, 1)
        player.hand.push(id)
        chosen.push(id)
        step()
      })
    }
    step()
    return true
  }
  if (/switch that card with 1 of your face-down prize cards|switch it with 1 of your face-down prize/i.test(lower)) {
    if (player.deck.length === 0 || player.prizes.length === 0) { next(); return true }
    const options: BattleChoiceOption[] = player.prizes.map((_, index) => ({ id: `prize-${index}`, label: `Prize card ${index + 1}`, kind: 'card' }))
    askChoice(state, side, ctx.source, `${ctx.source}: choose a Prize card to switch with the top card of your deck`, options, (optionId) => {
      const idx = Number(optionId.replace('prize-', ''))
      if (Number.isInteger(idx) && player.prizes[idx] && player.deck[0]) {
        const top = player.deck[0]
        player.deck[0] = player.prizes[idx]
        player.prizes[idx] = top
        log(state, side, 'switch-prize', { source: ctx.source })
      }
      next()
    })
    return true
  }
  if (/take (\d+) more prize card|take an extra prize card/i.test(lower)) {
    const count = /take (\d+) more prize/i.test(lower) ? Number(/take (\d+) more prize/.exec(lower)![1]) : 1
    takePrizes(state, side, count, count)
    next()
    return true
  }
  void foe
  return false
}

function effectTurnModifierClause(state: BattleState, side: BattleSide, clause: string, ctx: EffectContext, next: () => void): boolean {
  const text = normalizeRuleText(clause)
  const lower = text.toLowerCase()
  const isDuration = /during your opponent's next turn|during your next turn|during this turn|for the rest of this turn|until the end of your next turn|during your turn|for the rest of the game/i.test(lower)
  if (!isDuration) return false
  const expires = /for the rest of the game/i.test(lower) ? 999999 : /during your opponent's next turn|during your next turn|until the end of your next turn/i.test(lower) ? state.turn + 2 : state.turn
  const off = /do (\d+) less damage|takes (\d+) less damage|damage.*reduced by (\d+)/i.exec(text)
  if (off) {
    const amount = Number(off[1] ?? off[2] ?? off[3])
    const target = /that pok[eé]mon|this pok[eé]mon/.test(lower) ? ctx.chosenPokemon ?? ctx.pokemon : null
    addTurnEffect(state, { side, kind: 'damage-reduce', amount, targetInstanceId: target?.instanceId, text: lower, source: ctx.source, expiresTurn: expires })
    ctx.lastSuccess = true
    next()
    return true
  }
  const boost = /attacks used by ([\s\S]*?) do (\d+) more damage/i.exec(text)
  if (boost) {
    addTurnEffect(state, { side, kind: 'damage-boost', amount: Number(boost[2]), text: boost[1].toLowerCase(), source: ctx.source, expiresTurn: expires })
    ctx.lastSuccess = true
    next()
    return true
  }
  if (/prevent all damage|damage done to [^.]* is prevented|prevent all effects of attacks, including damage/i.test(lower)) {
    const targetText = /(?:done to|to) ([^.]*?)(?: by |\.|$)/i.exec(text)?.[1]?.toLowerCase() ?? 'that pokemon'
    const target = /that pok[eé]mon|this pok[eé]mon/.test(targetText) ? ctx.chosenPokemon ?? ctx.pokemon : null
    const targetSide = /your opponent/.test(targetText) && !/opponent's attacks/.test(lower) ? otherSide(side) : side
    addTurnEffect(state, {
      side,
      targetSide,
      kind: /prevent all effects of attacks, including damage/i.test(lower) ? 'prevent-effects' : 'prevent-damage',
      targetInstanceId: target?.instanceId,
      text: lower,
      source: ctx.source,
      expiresTurn: expires,
    })
    ctx.lastSuccess = true
    next()
    return true
  }
  if (/prevent all effects of attacks, except damage|prevent all effects of attacks, including damage/i.test(lower)) {
    addTurnEffect(state, { side, kind: 'prevent-effects', text: lower, source: ctx.source, expiresTurn: expires })
    next()
    return true
  }
  if (/can't retreat|can\u2019t retreat|cannot retreat/i.test(lower)) {
    const target = /that pok[eé]mon|this pok[eé]mon/.test(lower) ? ctx.chosenPokemon ?? ctx.pokemon : null
    addTurnEffect(state, { side, kind: 'retreat-lock', targetInstanceId: target?.instanceId, text: lower, source: ctx.source, expiresTurn: expires })
    ctx.lastSuccess = true
    next()
    return true
  }
  if (/can't play any item cards|can't play item cards/.test(lower)) {
    addTurnEffect(state, { side: otherSide(side), kind: 'item-lock', source: ctx.source, expiresTurn: expires })
    next()
    return true
  }
  if (/can't play any supporter cards|can't play supporter cards/.test(lower)) {
    addTurnEffect(state, { side: otherSide(side), kind: 'supporter-lock', source: ctx.source, expiresTurn: expires })
    next()
    return true
  }
  if (/can't play any trainer cards|can't play trainer cards/.test(lower)) {
    addTurnEffect(state, { side: otherSide(side), kind: 'trainer-lock', source: ctx.source, expiresTurn: expires })
    next()
    return true
  }
  if (/can't be affected by any special conditions|can't be affected by special conditions/.test(lower)) {
    const target = /that pok[eé]mon|this pok[eé]mon/.test(lower) ? ctx.chosenPokemon ?? ctx.pokemon : null
    addTurnEffect(state, { side, kind: 'status-immune', targetInstanceId: target?.instanceId, source: ctx.source, expiresTurn: expires })
    next()
    return true
  }
  if (/discard your hand at the end of this turn|at the end of this turn, if you have .* discard your hand/i.test(lower)) {
    addTurnEffect(state, { side, kind: 'end-turn-discard-hand', text: lower, source: ctx.source, expiresTurn: state.turn })
    next()
    return true
  }
  // Other turn-long wording is logged as modelled instead of being silently ignored.
  addTurnEffect(state, { side, kind: 'damage-boost', amount: 0, text: lower, source: ctx.source, expiresTurn: expires })
  ctx.lastSuccess = true
  next()
  return true
}

function triggerOnAttachAbility(state: BattleState, side: BattleSide, pokemon: BattlePokemon, energyId: string): void {
  if (abilitySuppressed(state, side, pokemon)) return
  const card = ensureCardInState(state, pokemon.cardId)
  if (!card) return
  for (const ability of card.abilities) {
    if (!/\.?When you attach|Whenever you attach|When an Energy.*is attached/i.test(ability.effect)) continue
    const text = normalizeRuleText(ability.effect)
    if (/remove all special conditions/i.test(text)) pokemon.status = emptyStatus()
    if (/draw a card|draw \d+ cards?/i.test(text)) {
      const m = /draw (\d+|a|an) cards?/i.exec(text)
      drawCards(state, side, m ? numberFromText(m[1], 1) : 1)
    }
    if (/search your deck for a card that evolves from/i.test(text)) {
      const evolutionId = state.players[side].deck.find((id) => {
        const c = state.cards[id]
        return Boolean(c && c.supertype === 'Pokémon' && c.evolvesFrom === card.name)
      })
      if (evolutionId) {
        const idx = state.players[side].deck.indexOf(evolutionId)
        state.players[side].deck.splice(idx, 1)
        try { evolvePokemon(state, side, pokemon, evolutionId, { fromDeck: true }) } catch { state.players[side].hand.push(evolutionId) }
        shuffle(state, state.players[side].deck)
      }
    }
    if (/switch 1 of your opponent's benched|switch in 1 of your opponent's benched/i.test(text)) {
      const foeSide = otherSide(side)
      const foe = state.players[foeSide]
      if (foe.bench.length > 0) switchOpponentToBench(state, foeSide, 0, ability.name)
    }
    log(state, side, 'ability-trigger', { name: ability.name, target: pokemon.cardId, energyId })
  }
  if (!toolsSuppressed(state)) {
    for (const toolId of pokemon.tools) {
      const tool = state.cards[toolId]
      const text = normalizeRuleText(tool?.effect ?? '')
      if (!/\.?When you attach|Whenever you attach|When an Energy.*is attached/i.test(text)) continue
      runEffectText(state, side, text, { source: tool?.name ?? 'Tool', trainer: true, pokemon, done: () => {} })
      log(state, side, 'tool-trigger', { name: tool?.name ?? toolId, target: pokemon.cardId, energyId })
    }
  }
}

function execEffectClause(state: BattleState, side: BattleSide, rawClause: string, ctx: EffectContext, next: () => void): void {
  let clause = normalizeRuleText(rawClause)
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  if (!clause) { next(); return }
  // Strip activation headings and stadium player wording. Stadium text says
  // "that player"; only rewrite their/they when the clause is not already
  // talking about your opponent.
  const stadiumTurnText = /Once during each player's turn/i.test(clause) && !/your opponent/i.test(clause)
  clause = clause
    .replace(/^(?:At the end of your turn|At the end of each turn|Between turns),\s*/i, '')
    .replace(/^At the end of your opponent's turn,\s*/i, '')
    .replace(/^While this card is in play,\s*/i, '')
    .replace(/^Once during your first turn[^,]*,\s*(?:you may\s*)?/i, '')
    .replace(/^Once during your turn[^,]*,\s*(?:you may\s*)?/i, '')
    .replace(/^As often as you (?:like|would like) during your turn[^,]*,\s*(?:you may\s*)?/i, '')
    .replace(/^At any time during your turn[^,]*,\s*(?:you may\s*)?/i, '')
    .replace(/^During your turn,\s*(?:you may\s*)?/i, '')
    .replace(/^Once during each player's turn,\s*(?:that player may\s*)?/i, '')
    .replace(/\bthat player\b/gi, 'you')
  if (stadiumTurnText) clause = clause.replace(/\btheir\b/gi, 'your').replace(/\bthey\b/gi, 'you')
  clause = clause
    .replace(/^you may\s+/i, '')
    .replace(/^then,\s*/i, '')
    .replace(/\byou shuffles\b/gi, 'you shuffle')
    .replace(/\byou has\b/gi, 'you have')
    .trim()
  if (!clause) { next(); return }
  if (/^(?:(?:you may )?use (?:this|that) (?:ability|power)|you may use this ability|you can't play this card|this card can't be affected by any special conditions and can't retreat|you can play only (?:one|1) supporter card (?:each|during your) turn|any attached cards, damage counters, special conditions, turns in play, and any other effects remain on the new pok[eé]mon|this power can't be used if .* is affected by a special condition|you can't use more than 1 .* each turn)\.?$/i.test(clause)) { next(); return }
  if (/^\([^)]*\)\.?$/.test(clause)) { next(); return }
  if (/^your turn ends\.?$/i.test(clause)) {
    ctx.endTurn = true
    next()
    return
  }
  if (/^discard this card from play\.?$/i.test(clause)) {
    if (state.stadium && state.cards[state.stadium.cardId]?.name === ctx.source) {
      const old = state.stadium
      state.players[old.side].discard.push(old.cardId)
      state.stadium = null
      log(state, side, 'stadium-discard', { cardId: old.cardId, source: ctx.source })
    } else if (ctx.pokemon) {
      const toolIdx = ctx.pokemon.tools.findIndex((id) => state.cards[id]?.name === ctx.source)
      if (toolIdx >= 0) {
        const [toolId] = ctx.pokemon.tools.splice(toolIdx, 1)
        if (toolId) player.discard.push(toolId)
        log(state, side, 'discard-tool', { pokemon: ctx.pokemon.cardId, toolId: toolId ?? null, source: ctx.source })
      }
    }
    next()
    return
  }
  if (/^have your opponent reveal (?:their|his or her) hand/i.test(clause)) {
    log(state, side, 'reveal-hand', { target: foeSide, count: foe.hand.length, cardIds: [...foe.hand], source: ctx.source })
    next()
    return
  }

  // Rules-book keeping sentences and play restrictions are checked elsewhere.
  if (/^You can (?:play|use) this card only/i.test(clause) || /^You can play only one Supporter/i.test(clause)) { next(); return }
  if (/^Your turn doesn't end if/i.test(clause) || /^Your turn does not end if/i.test(clause)) { next(); return }
  if (/^If another card with the same name is in play/i.test(clause)) { next(); return }
  if (/^Attach this card to 1 of your Pok[eé]mon/i.test(clause)) { next(); return }
  if (/^The Pok[eé]mon this card is attached to can use the attack/i.test(clause)) { next(); return }
  if (/^This card stays in play/i.test(clause)) { next(); return }
  if (/^You can't use this card/i.test(clause)) { next(); return }
  if (/^Put this card into play/i.test(clause)) { next(); return }
  if (/^Play this card as if it were/i.test(clause)) { next(); return }
  if (/^Treat the new Benched Pok[eé]mon as a Basic/i.test(clause)) { next(); return }
  if (/^If it is a Stage 2 Pok[eé]mon, put/i.test(clause)) { next(); return }
  if (/^You may play this card only/i.test(clause)) { next(); return }
  if (/^This effect works one time/i.test(clause)) { next(); return }
  if (/^You must play 2 .* cards at once/i.test(clause)) { next(); return }
  if (/^Choose which way this card faces/i.test(clause)) { next(); return }
  if (/^Reveal your hand\.?$/i.test(clause)) { next(); return }
  if (/^You may reveal/i.test(clause) && !/put|discard|shuffle|search/i.test(clause)) { next(); return }

  // Discard costs printed on an Ability.
  const abilityCost = /^You must discard (a|an|\d+)? ?([^.]*?) from your hand in order to use this Ability/i.exec(clause)
  if (abilityCost) {
    const count = numberFromText(abilityCost[1] ?? '1', 1)
    const pred = (c: BattleCard): boolean => {
      if (/energy/i.test(abilityCost[2])) return c.supertype === 'Energy'
      if (/pok[eé]mon/i.test(abilityCost[2])) return c.supertype === 'Pokémon'
      if (/trainer/i.test(abilityCost[2])) return c.supertype === 'Trainer'
      return true
    }
    discardHandByChoice(state, side, ctx.source, count, pred, false, () => next())
    return
  }

  // Leading conditional sentence (e.g. "If you do, draw 2 cards").
  const conditional = /^(If|When|Whenever|While|As long as)\s+([^,]+),\s*(.+)$/i.exec(clause)
  if (conditional && !/^If heads|^If tails/i.test(clause)) {
    const condition = conditional[2]
    const met = conditionMet(state, side, condition, ctx)
    if (met === false) { next(); return }
    if (met == null) ctx.unknownClauses?.push(condition)
    clause = conditional[3].trim().replace(/^you may\s+/i, '')
    if (!clause || /^(?:(?:you may )?use (?:this|that) (?:ability|power)|you can't play this card)\.?$/i.test(clause)) { next(); return }
  }

  // Coin flips and their heads/tails branches.
  if (/^Flip a coin until you get tails/i.test(clause)) {
    ctx.coinReason = ctx.source
    let heads = 0
    while (heads < 20 && coinFlip(state, side, ctx.source)) heads++
    ctx.heads = heads
    const remainder = /For each heads,\s*([\s\S]*)$/i.exec(clause)?.[1]?.trim()
    if (remainder) {
      let left = heads
      const one = (): void => {
        if (left <= 0) { next(); return }
        left--
        runEffectText(state, side, remainder, { source: ctx.source, context: ctx, done: one })
      }
      one()
      return
    }
    next()
    return
  }
  if (/^Flip (\d+) coins?/i.test(clause)) {
    const coins = Number(/^Flip (\d+) coins?/i.exec(clause)![1])
    let heads = 0
    for (let i = 0; i < coins; i++) if (coinFlip(state, side, ctx.source)) heads++
    ctx.heads = heads
    const both = /if both(?: of them)? are heads,\s*([\s\S]*?)(?:\.|$)/i.exec(clause)?.[1]
    if (both && heads === coins) {
      runEffectText(state, side, both, { source: ctx.source, context: ctx, done: next })
      return
    }
    if (both) { next(); return }
    const atLeast = /if (?:at least )?(\d+) (?:or more )?(?:of them )?are heads,\s*([\s\S]*?)(?:\.|$)/i.exec(clause)
    if (atLeast && heads >= Number(atLeast[1])) {
      runEffectText(state, side, atLeast[2], { source: ctx.source, context: ctx, done: next })
      return
    }
    const perHeads = /for each heads,\s*([\s\S]*)$/i.exec(clause)?.[1]?.trim()
    if (perHeads) {
      let left = heads
      const one = (): void => {
        if (left <= 0) { next(); return }
        left--
        runEffectText(state, side, perHeads, { source: ctx.source, context: ctx, done: one })
      }
      one()
      return
    }
    next()
    return
  }
  if (/^Flip a coin/i.test(clause)) {
    const branch = parseCoinFlip(clause)
    const heads = coinFlip(state, side, ctx.source)
    ctx.heads = heads ? 1 : 0
    const chosen = heads ? branch?.heads : branch?.tails
    if (chosen) {
      runEffectText(state, side, chosen, { source: ctx.source, context: ctx, done: next })
      return
    }
    next()
    return
  }

  // "Choose 1 of your Pokémon in play" followed by a separate sentence.
  const chooseAlone = /^Choose (?:1|up to (\d+)) of your ([^.]*?)(?: in play)?\.?$/i.exec(clause)
  if (chooseAlone && /your pok[eé]mon/i.test(chooseAlone[2])) {
    const max = chooseAlone[1] ? Number(chooseAlone[1]) : 1
    const entries = makePokemonOptionsForSide(state, side, side, (mon) => {
      const card = cardOf(state, mon)
      if (/damaged|damage counters/.test(clause)) return mon.hp < mon.maxHp
      if (/basic/.test(clause)) return isBasicPokemon(card)
      if (/rapid strike/.test(clause.toLowerCase())) return card.subtypes.some((s) => /Rapid Strike/i.test(s))
      if (/single strike/.test(clause.toLowerCase())) return card.subtypes.some((s) => /Single Strike/i.test(s))
      const type = energyTypeFromText(clause)
      return !type || card.types.includes(type)
    })
    if (entries.length === 0) { next(); return }
    if (max === 1) {
      chooseEffectTarget(state, side, ctx.source, `${ctx.source}: choose a Pokémon`, entries, (mon) => {
        ctx.chosenPokemon = mon ?? undefined
        next()
      })
    } else {
      ctx.chosenPokemon = entries[0].pokemon
      next()
    }
    return
  }

  // Revealing a hand is public information; the following clause draws from it.
  if (/^Your opponent reveals (?:their|his or her) hand/i.test(clause) || /^Look at your opponent's hand/i.test(clause)) {
    log(state, side, 'reveal-hand', { target: foeSide, count: foe.hand.length, cardIds: [...foe.hand], source: ctx.source })
    next()
    return
  }
  if (/^Your opponent shows (?:their|his or her) hand/i.test(clause)) {
    log(state, side, 'reveal-hand', { target: foeSide, count: foe.hand.length, source: ctx.source })
    next()
    return
  }

  if (/^(?:you shuffle your deck|shuffle your deck)(?: afterward| afterwards| after that)?\.?$/i.test(clause)) {
    shuffle(state, player.deck)
    next()
    return
  }
  if (/^your opponent shuffles their deck\.?$/i.test(clause)) {
    shuffle(state, foe.deck)
    next()
    return
  }
  if (/^shuffle the other cards? back into your deck\.?$/i.test(clause)) {
    if (ctx.lookedCards) {
      player.deck.push(...ctx.lookedCards)
      ctx.lookedCards = undefined
    }
    shuffle(state, player.deck)
    next()
    return
  }
  // Card-specific placement not covered by the generic search phrase.
  if (/Put an Energy attached to your opponent's Active Pok[eé]mon (?:on top of|into) their deck/i.test(clause)) {
    const target = foe.active
    if (target && target.energy.length > 0) {
      const idx = target.energy.length - 1
      const [energyId] = target.energy.splice(idx, 1)
      if (energyId) {
        if (/on top/i.test(clause)) foe.deck.unshift(energyId)
        else { foe.deck.push(energyId); shuffle(state, foe.deck) }
      }
      log(state, side, 'return-energy', { pokemon: target.cardId, energyId, deck: true, source: ctx.source })
    }
    next()
    return
  }
  if (/Put a Special Energy attached to 1 of your opponent's Pok[eé]mon on the bottom of their deck/i.test(clause)) {
    const pool = allPokemon(foe).filter((mon) => mon.energy.some((id) => state.cards[id] && isSpecialEnergy(state.cards[id])))
    if (pool.length > 0) {
      const mon = pool[0]
      const idx = mon.energy.findIndex((id) => state.cards[id] && isSpecialEnergy(state.cards[id]))
      if (idx >= 0) {
        const [energyId] = mon.energy.splice(idx, 1)
        if (energyId) foe.deck.push(energyId)
        log(state, side, 'return-energy', { pokemon: mon.cardId, energyId, deck: true, source: ctx.source })
      }
    }
    next()
    return
  }
  if (/Put a card from your hand on (?:the )?(top|bottom) of your deck/i.test(clause)) {
    const top = !/bottom/i.test(clause)
    chooseHandCard(state, side, ctx.source, `${ctx.source}: choose a card from your hand to put on the ${top ? 'top' : 'bottom'} of your deck`, () => true, false, (handIndex) => {
      if (handIndex == null) { next(); return }
      const [id] = player.hand.splice(handIndex, 1)
      if (id) top ? player.deck.unshift(id) : player.deck.push(id)
      next()
    })
    return
  }
  if (/Your opponent puts a card from their hand on top of their deck/i.test(clause)) {
    if (foe.hand.length > 0) {
      const id = foe.hand.pop()
      if (id) foe.deck.unshift(id)
    }
    next()
    return
  }
  if (/Each player shuffles their (?:hand and puts it on the bottom of their deck|hand into their deck)/i.test(clause) && !/draw/i.test(clause)) {
    let any = false
    for (const s of SIDES) {
      const p = state.players[s]
      if (p.hand.length > 0) any = true
      if (/bottom of their deck/i.test(clause)) {
        shuffle(state, p.hand)
        p.deck.push(...p.hand)
        p.hand = []
      } else shuffleHandIntoDeck(state, s)
    }
    ctx.lastSuccess = any
    next()
    return
  }
  if (/Look at the top card of your deck/i.test(clause)) {
    if (player.deck.length > 0 && !ctx.lookedCards) ctx.lookedCards = [player.deck[0]]
    next()
    return
  }
  if (/You may switch that card with 1 of your face-down Prize cards/i.test(clause)) {
    if (player.deck.length > 0 && player.prizes.length > 0) {
      const options: BattleChoiceOption[] = player.prizes.map((_, index) => ({ id: `prize-${index}`, label: `Prize card ${index + 1}`, kind: 'card' }))
      askChoice(state, side, ctx.source, `${ctx.source}: choose a Prize card to switch with the top card of your deck`, options, (optionId) => {
        const idx = Number(optionId.replace('prize-', ''))
        if (Number.isInteger(idx) && player.prizes[idx]) {
          const top = player.deck[0]
          player.deck[0] = player.prizes[idx]
          player.prizes[idx] = top
        }
        next()
      })
      return
    }
    next()
    return
  }
  if (/Take (\d+|a|an) Prize card/i.test(clause) && /more prize|extra prize/i.test(clause)) {
    const m = /Take (\d+|a|an) (?:more|extra) Prize card/i.exec(clause)
    const n = m ? numberFromText(m[1], 1) : 1
    takePrizes(state, side, n, n)
    next()
    return
  }
  if (/Put (?:it|them|that card) into the Lost Zone|Put [^.]* in the Lost Zone/i.test(clause)) {
    // Lost Zone removes the named card from play/discard; model it as discard.
    next()
    return
  }

  // Core action helpers, in specificity order.
  if (effectLookClause(state, side, clause, ctx, next)) return
  if (effectSearchClause(state, side, clause, ctx, next)) return
  if (effectAttachClause(state, side, clause, ctx, next)) return
  if (effectRecoverClause(state, side, clause, ctx, next)) return
  if (effectDiscardClause(state, side, clause, ctx, next)) return
  if (effectTurnModifierClause(state, side, clause, ctx, next)) return
  if (effectPrizeClause(state, side, clause, ctx, next)) return
  if (effectMoveClause(state, side, clause, ctx, next)) return
  if (effectHealClause(state, side, clause, ctx, next)) return
  if (effectStatusClause(state, side, clause, ctx, next)) return
  if (effectDamageCountersClause(state, side, clause, ctx, next)) return
  if (effectReturnPokemonClause(state, side, clause, ctx, next)) return
  if (effectSwitchClause(state, side, clause, ctx, next)) return
  if (effectDrawClause(state, side, clause, ctx, next)) return

  // Any remaining clause is recorded as modelled text so it is visible, not silent.
  ctx.unknownClauses?.push(clause.slice(0, 180))
  next()
}

function countForEffect(state: BattleState, side: BattleSide, phrase: string, ctx: EffectContext): number {
  const p = phrase.toLowerCase().replace(/[’]/g, "'")
  const player = state.players[side]
  const foeSide = otherSide(side)
  const foe = state.players[foeSide]
  const activeCard = (who: BattlePlayerState) => {
    const id = who.active?.cardId
    return id ? state.cards[id] ?? loadBattleCard(id) : null
  }
  const matchesKind = (card: BattleCard | null, text: string): boolean => {
    if (!card) return false
    if (/mega evolution/.test(text)) return isMegaEvolutionEx(card)
    if (/pok[eé]mon vmax/.test(text)) return card.subtypes.some((s) => /^VMAX$/i.test(s))
    if (/pok[eé]mon vstar/.test(text)) return card.subtypes.some((s) => /^VSTAR$/i.test(s))
    if (/pok[eé]mon v\b/.test(text)) return card.subtypes.some((s) => /^V$/i.test(s))
    if (/pok[eé]mon-gx|pok[eé]mon gx/.test(text)) return card.subtypes.some((s) => /^GX$/i.test(s))
    if (/pok[eé]mon-ex|pok[eé]mon ex/.test(text)) return isPokemonEx(card) || card.subtypes.some((s) => /^ex$/i.test(s))
    if (/rule box/.test(text)) return hasRuleBox(card)
    if (/basic/.test(text) && card.supertype === 'Pokémon') return isBasicPokemon(card)
    if (/evolution/.test(text) && card.supertype === 'Pokémon') return isEvolutionCard(card)
    const type = energyTypeFromText(text)
    if (type && card.types.some((t) => t.toLowerCase() === type.toLowerCase())) return true
    if (/pok[eé]mon/.test(text)) return card.supertype === 'Pokémon'
    if (/trainer/.test(text)) return card.supertype === 'Trainer'
    if (/energy/.test(text)) return card.supertype === 'Energy'
    return true
  }
  const filterByText = (text: string): { pokemon: BattlePokemon[]; cards: string[]; label: string } => {
    if (/your opponent's active/.test(text)) return { pokemon: foe.active ? [foe.active] : [], cards: [], label: 'opponent active' }
    if (/your active/.test(text)) return { pokemon: player.active ? [player.active] : [], cards: [], label: 'active' }
    if (/your opponent's benched|opponent's bench/.test(text)) return { pokemon: [...foe.bench], cards: [], label: 'opponent bench' }
    if (/your benched/.test(text)) return { pokemon: [...player.bench], cards: [], label: 'bench' }
    if (/your opponent's pok[eé]mon|opponent's pok[eé]mon/.test(text)) return { pokemon: allPokemon(foe), cards: [], label: 'opponent pokemon' }
    if (/your pok[eé]mon|pok[eé]mon in play/.test(text)) return { pokemon: allPokemon(player), cards: [], label: 'pokemon in play' }
    if (/your opponent's discard/.test(text)) return { pokemon: [], cards: foe.discard, label: 'opponent discard' }
    if (/your discard/.test(text)) return { pokemon: [], cards: player.discard, label: 'discard' }
    if (/your opponent's hand/.test(text)) return { pokemon: [], cards: foe.hand, label: 'opponent hand' }
    if (/your hand/.test(text)) return { pokemon: [], cards: player.hand, label: 'hand' }
    if (/opponent's deck|their deck/.test(text)) return { pokemon: [], cards: foe.deck, label: 'opponent deck' }
    if (/your deck|deck/.test(text)) return { pokemon: [], cards: player.deck, label: 'deck' }
    return { pokemon: allPokemon(player), cards: [], label: 'pokemon' }
  }
  if (/each of your opponent's benched pok[eé]mon|each of your opponent's benched/.test(p)) return foe.bench.length
  if (/each of your benched pok[eé]mon|each of your benched/.test(p)) return player.bench.length
  if (/each of your opponent's pok[eé]mon/.test(p)) {
    return allPokemon(foe).filter((mon) => matchesKind(state.cards[mon.cardId] ?? null, p)).length
  }
  if (/each of your pok[eé]mon/.test(p)) {
    return allPokemon(player).filter((mon) => matchesKind(state.cards[mon.cardId] ?? null, p)).length
  }
  if (/prize card your opponent has taken/.test(p)) return Math.max(0, PRIZE_COUNT - foe.prizes.length)
  if (/prize card you have taken/.test(p)) return Math.max(0, PRIZE_COUNT - player.prizes.length)
  if (/remaining prize card/.test(p) && /opponent/.test(p)) return foe.prizes.length
  if (/remaining prize card/.test(p)) return player.prizes.length
  if (/each card in your hand|for each card in your hand/.test(p)) return player.hand.length
  if (/each card in your opponent's hand/.test(p)) return foe.hand.length
  if (/each trainer card/.test(p) && /opponent/.test(p)) return foe.hand.filter((id) => state.cards[id]?.supertype === 'Trainer').length
  if (/each pok[eé]mon in your discard/.test(p)) return player.discard.filter((id) => state.cards[id]?.supertype === 'Pokémon').length
  if (/each.*energy attached to all of your opponent's pok[eé]mon/.test(p)) return allPokemon(foe).reduce((n, mon) => n + mon.energy.length, 0)
  if (/each.*energy attached to your opponent's active/.test(p)) return foe.active?.energy.length ?? 0
  if (/each.*energy attached to your active/.test(p)) return player.active?.energy.length ?? 0
  if (/each.*energy attached to this pok[eé]mon/.test(p)) return ctx.pokemon?.energy.length ?? player.active?.energy.length ?? 0
  if (/each.*energy attached to your pok[eé]mon/.test(p)) return allPokemon(player).reduce((n, mon) => n + mon.energy.length, 0)
  if (/each.*energy attache?d|each energy attached/.test(p)) return allPokemon(player).reduce((n, mon) => n + mon.energy.length, 0)
  if (/each heads/.test(p)) return ctx.heads ?? 0
  if (/each of your pok[eé]mon that has any/.test(p)) {
    return allPokemon(player).filter((mon) => {
      const card = state.cards[mon.cardId]
      return Boolean(card && mon.energy.some((id) => {
        const e = state.cards[id]
        const type = energyTypeFromText(p)
        return Boolean(e && type && e.types.includes(type))
      }))
    }).length
  }
  const filtered = filterByText(p)
  if (/each .*pok[eé]mon/.test(p)) {
    if (filtered.pokemon.length > 0) return filtered.pokemon.filter((mon) => matchesKind(state.cards[mon.cardId] ?? null, p)).length
    return filtered.cards.filter((id) => matchesKind(state.cards[id] ?? null, p)).length
  }
  if (/each .*card/.test(p)) {
    if (filtered.cards.length > 0) return filtered.cards.filter((id) => matchesKind(state.cards[id] ?? null, p)).length
    return filtered.pokemon.length
  }
  if (/each .*pok[eé]mon/.test(p)) return allPokemon(player).length
  if (/each/.test(p) && /your opponent/.test(p)) return allPokemon(foe).length
  if (/each/.test(p)) return allPokemon(player).length
  void activeCard
  return 1
}

function conditionMet(state: BattleState, side: BattleSide, condition: string, ctx: EffectContext): boolean | null {
  const t = normalizeRuleText(condition).toLowerCase()
  const player = state.players[side]
  const foe = state.players[otherSide(side)]
  const foeSide = otherSide(side)
  if (/^you use this (?:ability|power)|^you used this (?:ability|power)/.test(t)) return true
  if (/^heads\b|coin.*heads/.test(t)) return (ctx.heads ?? 0) > 0
  if (/^tails\b|coin.*tails/.test(t)) return (ctx.heads ?? 1) === 0
  if (/^you do\b|^you did\b|^you drew any|^you attached energy|^you discarded|^that player did|^they do\b|^you put any|^you played any|^you shuffled any|^either player put any|^either player put|^any player put/.test(t)) {
    return ctx.lastSuccess ?? false
  }
  if (/^you don't\b|^you did not|^you didn't/.test(t)) return !(ctx.lastSuccess ?? false)
  const prizeList = /opponent has exactly ([\d, or]+) prize cards? remaining/.exec(t)
  if (prizeList) {
    const values = (prizeList[1].match(/\d+/g) ?? []).map(Number)
    return values.includes(foe.prizes.length)
  }
  if (/opponent has (\d+) or fewer prize cards? remaining/.test(t)) {
    return foe.prizes.length <= Number(/(\d+) or fewer/.exec(t)![1])
  }
  if (/opponent has (\d+) or more prize cards? remaining/.test(t)) {
    return foe.prizes.length >= Number(/(\d+) or more/.exec(t)![1])
  }
  if (/you have more prize cards? remaining than your opponent/.test(t)) return player.prizes.length > foe.prizes.length
  if (/you have fewer prize cards? remaining than your opponent/.test(t)) return player.prizes.length < foe.prizes.length
  if (/you have (\d+) or more cards? in your hand/.test(t)) return player.hand.length >= Number(/(\d+) or more/.exec(t)![1])
  if (/you have (\d+) or fewer cards? in your hand/.test(t)) return player.hand.length <= Number(/(\d+) or fewer/.exec(t)![1])
  if (/your opponent has (\d+) or more cards? in their hand/.test(t)) return foe.hand.length >= Number(/(\d+) or more/.exec(t)![1])
  if (/this pok[eé]mon is in the active spot|this pok[eé]mon is your active|it is in the active spot/.test(t)) {
    const target = ctx.pokemon ?? player.active
    return Boolean(target && player.active === target)
  }
  if (/this pok[eé]mon is on your bench|it is on your bench/.test(t)) {
    const target = ctx.pokemon ?? player.active
    return Boolean(target && player.bench.includes(target))
  }
  if (/this pok[eé]mon is your active pok[eé]mon and is damaged/.test(t)) return Boolean(player.active && player.active.hp < player.active.maxHp)
  if (/any of your pok[eé]mon were knocked out during your opponent's last turn/.test(t)) return state.lastTurnKo?.side === side
  if (/your opponent has any pok[eé]mon (?:ex|v|vmax|vstar|gx|-gx|-ex)/.test(t)) {
    const kind = /pok[eé]mon ([a-z-]+)/.exec(t)?.[1] ?? 'ex'
    return allPokemon(foe).some((mon) => {
      const card = state.cards[mon.cardId]
      if (!card) return false
      const k = kind.replace('-', '')
      if (k === 'ex') return isPokemonEx(card) || card.subtypes.some((s) => /^ex$/i.test(s))
      return card.subtypes.some((s) => s.toLowerCase() === k)
    })
  }
  if (/you played a supporter card|you played a supporter/.test(t)) return Boolean(state.flags.playedSupporterName)
  if (/you have any tera pok[eé]mon in play/.test(t)) return allPokemon(player).some((mon) => isTeraPokemon(cardOf(state, mon)))
  if (/you have (?:a|any) supporter card in your discard pile/.test(t)) return player.discard.some((id) => {
    const c = state.cards[id]
    return Boolean(c && isTrainer(c) && trainerKind(c) === 'Supporter')
  })
  if (/you have (?:a|any) .* card in your discard pile/.test(t) && !/energy/.test(t)) {
    const wanted = /supporter|item|stadium|pok[eé]mon|trainer|tool/.exec(t)?.[0]
    if (wanted === 'supporter') return player.discard.some((id) => state.cards[id] && isTrainer(state.cards[id]) && trainerKind(state.cards[id]) === 'Supporter')
    if (wanted === 'item') return player.discard.some((id) => state.cards[id] && isTrainer(state.cards[id]) && trainerKind(state.cards[id]) === 'Item')
    if (wanted === 'stadium') return player.discard.some((id) => state.cards[id] && isTrainer(state.cards[id]) && trainerKind(state.cards[id]) === 'Stadium')
    if (wanted === 'pokémon' || wanted === 'pokemon') return player.discard.some((id) => state.cards[id]?.supertype === 'Pokémon')
    if (wanted === 'trainer') return player.discard.some((id) => state.cards[id] && isTrainer(state.cards[id]))
  }
  if (/your opponent's active pok[eé]mon is/.test(t) && foe.active) {
    const activeCard = state.cards[foe.active.cardId]
    if (activeCard) {
      const kindMatch = /is (?:a )?pok[eé]mon[ -]?(ex|vmax|vstar|v|gx)/.exec(t)
      if (kindMatch) {
        const k = kindMatch[1]
        if (k === 'ex') return isPokemonEx(activeCard) || activeCard.subtypes.some((s) => /^ex$/i.test(s))
        return activeCard.subtypes.some((s) => s.toLowerCase() === k)
      }
      const type = energyTypeFromText(t)
      if (type && /pok[eé]mon/.test(t)) return activeCard.types.some((x) => x.toLowerCase() === type.toLowerCase())
      if (/poisoned/.test(t)) return foe.active.status.poisoned
      if (/burned/.test(t)) return foe.active.status.burned
      if (/asleep/.test(t)) return foe.active.status.asleep
      if (/paralyzed/.test(t)) return foe.active.status.paralyzed
      if (/confused/.test(t)) return foe.active.status.confused
      if (/has any damage counters|has damage/.test(t)) return damageCounters(foe.active) > 0
    }
  }
  if (/that pok[eé]mon has any damage counters|it has any damage counters/.test(t)) {
    if (ctx.chosenPokemon) return ctx.chosenPokemon.hp < ctx.chosenPokemon.maxHp
    if (ctx.target) {
      const target = pokemonAt(player, ctx.target)
      if (target) return target.hp < target.maxHp
    }
  }
  if (/this pok[eé]mon has any .*energy attached|has a .* energy attached/.test(t)) {
    const type = energyTypeFromText(t)
    const holder = ctx.pokemon ?? player.active
    return Boolean(holder && holder.energy.some((id) => {
      const e = state.cards[id]
      return Boolean(e && (!type || e.types.includes(type)) && /energy/i.test(t))
    }))
  }
  if (/this pok[eé]mon has (\d+) or more energy attached/.test(t)) {
    const holder = ctx.pokemon ?? player.active
    return Boolean(holder && holder.energy.length >= Number(/(\d+) or more energy/.exec(t)![1]))
  }
  if (/this pok[eé]mon has (\d+) energy attached/.test(t)) {
    const holder = ctx.pokemon ?? player.active
    return Boolean(holder && holder.energy.length === Number(/(\d+) energy/.exec(t)![1]))
  }
  if (/you have (\d+) or more pok[eé]mon in play/.test(t)) return allPokemon(player).length >= Number(/(\d+) or more/.exec(t)![1])
  if (/your bench is full/.test(t)) return player.bench.length >= benchLimit(state, side)
  if (/you have no benched pok[eé]mon/.test(t)) return player.bench.length === 0
  if (/you have any .* in play/.test(t)) {
    const type = energyTypeFromText(t)
    if (/tera/.test(t)) return allPokemon(player).some((mon) => isTeraPokemon(cardOf(state, mon)))
    if (type) return allPokemon(player).some((mon) => cardOf(state, mon).types.includes(type))
  }
  if (/this pok[eé]mon has a pok[eé]mon tool attached/.test(t)) return Boolean((ctx.pokemon ?? player.active)?.tools.length)
  if (/doesn't have a rule box|does not have a rule box|has no rule box|without a rule box/.test(t)) {
    const holder = ctx.pokemon ?? ctx.chosenPokemon ?? player.active
    return Boolean(holder && !hasRuleBox(cardOf(state, holder)))
  }
  if (/the pok[eé]mon this card is attached to|this pok[eé]mon/.test(t) && / is (?:poisoned|burned|asleep|paralyzed|confused)\b/.test(t)) {
    const holder = ctx.pokemon ?? ctx.chosenPokemon ?? player.active
    if (!holder) return false
    if (/poisoned/.test(t)) return holder.status.poisoned
    if (/burned/.test(t)) return holder.status.burned
    if (/asleep/.test(t)) return holder.status.asleep
    if (/paralyzed/.test(t)) return holder.status.paralyzed
    if (/confused/.test(t)) return holder.status.confused
  }
  if (/the pok[eé]mon this card is attached to/.test(t)) {
    const holder = ctx.pokemon ?? player.active
    if (!holder) return false
    if (/is knocked out|would be knocked out/.test(t)) return holder.hp <= 0
    if (/is in the active spot|is your active/.test(t)) return player.active === holder
    if (/has any damage counters|is damaged/.test(t)) return holder.hp < holder.maxHp
    return true
  }
  if (/you have exactly (\d+) cards? in your hand/.test(t)) return player.hand.length === Number(/(\d+) cards/.exec(t)![1])
  if (/you have more cards? in your hand than your opponent/.test(t)) return player.hand.length > foe.hand.length
  if (/you have fewer cards? in your hand than your opponent/.test(t)) return player.hand.length < foe.hand.length
  if (/there is a stadium in play|a stadium is in play|you have a stadium in play/.test(t)) return state.stadium != null
  if (/this pok[eé]mon has any damage counters|this pok[eé]mon is damaged/.test(t)) {
    const holder = ctx.pokemon ?? player.active
    return Boolean(holder && holder.hp < holder.maxHp)
  }
  if (/you have any .* energy.* in play|you have (?:a|an) .* energy in play/.test(t)) {
    const type = energyTypeFromText(t)
    return allPokemon(player).some((mon) => mon.energy.some((id) => {
      const e = state.cards[id]
      return Boolean(e && (!type || e.types.some((x) => x.toLowerCase() === type.toLowerCase())))
    }))
  }
  if (/your opponent's active pok[eé]mon has (\d+) or more damage counters|your opponent's active pok[eé]mon has any damage counters/.test(t)) {
    if (!foe.active) return false
    return /or more/.test(t) ? damageCounters(foe.active) >= Number(/(\d+) or more/.exec(t)![1]) : damageCounters(foe.active) > 0
  }
  if (/your opponent has no benched pok[eé]mon/.test(t)) return foe.bench.length === 0
  if (/your opponent has a full bench|your opponent's bench is full/.test(t)) return foe.bench.length >= benchLimit(state, foeSide)
  if (/you have (\d+) or more basic energy/.test(t)) return player.discard.filter((id) => state.cards[id] && isBasicEnergy(state.cards[id])).length >= Number(/(\d+) or more/.exec(t)![1])
  if (/you have any .*energy.*in your discard pile/.test(t)) {
    const type = energyTypeFromText(t)
    return player.discard.some((id) => {
      const c = state.cards[id]
      return Boolean(c && isBasicEnergy(c) && (!type || c.types.includes(type)))
    })
  }
  if (/your opponent's active pok[eé]mon is affected by (?:a )?special condition|opponent's active.*special condition/.test(t)) return Boolean(foe.active && hasAnySpecialCondition(foe.active))
  if (/your turn is the first turn|it is your first turn/.test(t)) return player.turnsStarted === 1
  if (/this pok[eé]mon evolved from/.test(t)) {
    const holder = ctx.pokemon ?? player.active
    const from = /evolved from ([^.]+?)(?: during|,|$)/i.exec(condition)?.[1]?.trim().toLowerCase()
    return Boolean(holder && from && (cardOf(state, holder).evolvesFrom ?? '').toLowerCase() === from && holder.evolvedTurn === state.turn)
  }
  void foeSide
  return null
}

function criterionPredicate(state: BattleState, side: BattleSide, phrase: string, ctx: EffectContext): (card: BattleCard) => boolean {
  const raw = normalizeRuleText(phrase)
  const lower = raw.toLowerCase()
  const player = state.players[side]
  const parts: string[] = []
  const combo = /in any combination of ([\s\S]+)/i.exec(raw)?.[1]
  if (combo) {
    parts.push(...combo.split(/\band\b|,/i).map((s) => s.trim()).filter(Boolean))
  } else if (/\bor\b/.test(lower) && !/or less|or more|or fewer/.test(lower)) {
    parts.push(...raw.split(/\bor\b/i).map((s) => s.trim()).filter(Boolean))
  } else {
    parts.push(raw)
  }
  const matchers = parts.map((part) => {
    const p = part.toLowerCase()
    const type = energyTypeFromText(part)
    const hpLimit = /with (\d+) hp or less/.exec(p)
    const hpExact = /with (\d+) hp\b/.exec(p)
    const evolvesFrom = /evolves from ([^,.]+)/i.exec(part)?.[1]?.trim()
    const quoted = /"([^"]+)"/.exec(part)?.[1]
    const nameContains = /\bwith ([A-Z][A-Za-z0-9 .'-]+?) in its name/i.exec(part)?.[1]?.trim().toLowerCase()
    const namedOwner = /\b(N's|Cynthia's|Ethan's|Team Rocket's|Marnie's|Lillie's|Steven's|Misty's|Brock's|Erika's|Lance's|Blue's|Silver's|Arven's|Iono's|Nemona's)\b/i.exec(part)?.[1]
    const supertype = /pok[eé]mon|pokemon/.test(p) ? 'Pokémon' : /trainer/.test(p) ? 'Trainer' : /energy/.test(p) ? 'Energy' : null
    return (card: BattleCard): boolean => {
      if (supertype && card.supertype !== supertype) return false
      if (/\bbasic energy\b/.test(p) && !isBasicEnergy(card)) return false
      if (/\bspecial energy\b/.test(p) && !isSpecialEnergy(card)) return false
      if (/\benergy\b/.test(p) && !/basic energy|special energy/.test(p) && card.supertype !== 'Energy') return false
      if (/basic pok[eé]mon/.test(p) && !isBasicPokemon(card)) return false
      if (/evolution pok[eé]mon|evolved pok[eé]mon/.test(p) && !isEvolutionCard(card)) return false
      if (/stage 1/.test(p) && stageOf(card) !== 'Stage1') return false
      if (/stage 2/.test(p) && stageOf(card) !== 'Stage2') return false
      if (/\btera\b/.test(p) && !isTeraPokemon(card)) return false
      if (/mega evolution/.test(p) && !isMegaEvolutionEx(card)) return false
      if (/pok[eé]mon-ex|pok[eé]mon ex/.test(p) && !(isPokemonEx(card) || card.subtypes.some((s) => /^ex$/i.test(s)))) return false
      if (/pok[eé]mon vmax/.test(p) && !card.subtypes.some((s) => /^VMAX$/i.test(s))) return false
      if (/pok[eé]mon vstar/.test(p) && !card.subtypes.some((s) => /^VSTAR$/i.test(s))) return false
      if (/pok[eé]mon v\b/.test(p) && !card.subtypes.some((s) => /^V$/i.test(s))) return false
      if (/pok[eé]mon-gx|pok[eé]mon gx/.test(p) && !card.subtypes.some((s) => /^GX$/i.test(s))) return false
      if (/pok[eé]mon sp\b/.test(p) && !card.subtypes.some((s) => /^SP$/i.test(s))) return false
      if (/pok[eé]mon tool|tool card/.test(p) && !(isTrainer(card) && trainerKind(card) === 'Pokémon Tool')) return false
      if (/technical machine/.test(p) && !card.subtypes.some((s) => /Technical Machine/i.test(s))) return false
      if (/\bstadium\b/.test(p) && !(isTrainer(card) && trainerKind(card) === 'Stadium')) return false
      if (/\bsupporter\b/.test(p) && !(isTrainer(card) && trainerKind(card) === 'Supporter')) return false
      if (/\bitem\b/.test(p) && p.includes('trainer') && !(isTrainer(card) && trainerKind(card) === 'Item')) return false
      if (/\bitem card\b/.test(p) && !(isTrainer(card) && trainerKind(card) === 'Item')) return false
      if (/ace spec/.test(p) && !card.subtypes.some((s) => /ACE SPEC/i.test(s))) return false
      if (/single strike/.test(p) && !card.subtypes.some((s) => /Single Strike/i.test(s))) return false
      if (/rapid strike/.test(p) && !card.subtypes.some((s) => /Rapid Strike/i.test(s))) return false
      if (/fusion strike/.test(p) && !card.subtypes.some((s) => /Fusion Strike/i.test(s))) return false
      if (/ancient/.test(p) && !card.subtypes.some((s) => /Ancient/i.test(s))) return false
      if (/future/.test(p) && !card.subtypes.some((s) => /Future/i.test(s))) return false
      if (/ultra beast/.test(p) && !card.subtypes.some((s) => /Ultra Beast/i.test(s))) return false
      if (/team rocket/.test(p) && !card.name.toLowerCase().includes("team rocket")) return false
      if (namedOwner && !card.name.toLowerCase().startsWith(namedOwner.toLowerCase())) return false
      if (quoted && !card.name.toLowerCase().includes(quoted.toLowerCase())) return false
      if (nameContains && !card.name.toLowerCase().includes(nameContains)) return false
      if (/doesn't have a rule box|without a rule box|no rule box/.test(p) && hasRuleBox(card)) return false
      if (/has a rule box|with a rule box/.test(p) && !hasRuleBox(card)) return false
      if (type && !card.types.some((x) => x.toLowerCase() === type.toLowerCase())) return false
      if (hpLimit && (card.hp ?? 0) > Number(hpLimit[1])) return false
      if (hpExact && (card.hp ?? 0) !== Number(hpExact[1])) return false
      if (evolvesFrom) {
        const from = evolvesFrom.toLowerCase()
        if (from.includes('your') || from.includes('1 of')) {
          const matchesInPlay = allPokemon(player).some((mon) => cardOf(state, mon).name.toLowerCase() === (card.evolvesFrom ?? '').toLowerCase())
          if (!matchesInPlay) return false
        } else if ((card.evolvesFrom ?? '').toLowerCase() !== from) return false
      }
      if (/with an ability|has an ability/.test(p) && card.abilities.length === 0) return false
      return true
    }
  })
  return (card: BattleCard) => (combo ? matchers.some((matcher) => matcher(card)) : matchers.every((matcher) => matcher(card)))
}

function chooseEffectTarget(
  state: BattleState,
  side: BattleSide,
  source: string,
  prompt: string,
  targets: { pokemon: BattlePokemon; label: string; option: BattleChoiceOption }[],
  onChoose: (pokemon: BattlePokemon | null) => void,
): void {
  if (targets.length === 0) { onChoose(null); return }
  if (targets.length === 1) { onChoose(targets[0].pokemon); return }
  askChoice(state, side, source, prompt, targets.map((entry) => entry.option), (optionId) => {
    const hit = targets.find((entry) => entry.option.id === optionId)
    onChoose(hit?.pokemon ?? null)
  })
}

function makePokemonOptionsForSide(state: BattleState, side: BattleSide, targetSide: BattleSide, predicate: (pokemon: BattlePokemon) => boolean): { pokemon: BattlePokemon; label: string; option: BattleChoiceOption }[] {
  const player = state.players[targetSide]
  const entries: { pokemon: BattlePokemon; label: string; option: BattleChoiceOption }[] = []
  if (player.active && predicate(player.active)) {
    entries.push({
      pokemon: player.active,
      label: 'Active',
      option: { id: 'active', label: pokemonChoiceLabel(state, player.active, 'Active'), kind: 'target', cardId: player.active.cardId, target: { zone: 'active' } },
    })
  }
  player.bench.forEach((pokemon, index) => {
    if (!predicate(pokemon)) return
    entries.push({
      pokemon,
      label: `Bench ${index + 1}`,
      option: { id: `bench-${index}`, label: pokemonChoiceLabel(state, pokemon, `Bench ${index + 1}`), kind: 'target', cardId: pokemon.cardId, target: { zone: 'bench', index } },
    })
  })
  void side
  return entries
}

function refreshPassiveHp(state: BattleState, side: BattleSide): void {
  for (const pokemon of allPokemon(state.players[side])) {
    const card = cardOf(state, pokemon)
    const desired = passiveHpBonusFor(state, side, pokemon, card)
    const applied = pokemon.passiveHp ?? 0
    const delta = desired - applied
    if (delta === 0) continue
    pokemon.passiveHp = desired
    pokemon.maxHp = Math.max(1, pokemon.maxHp + delta)
    pokemon.hp = Math.max(0, Math.min(pokemon.maxHp, pokemon.hp + delta))
  }
}

function passiveHpBonusFor(state: BattleState, side: BattleSide, pokemon: BattlePokemon, card: BattleCard): number {
  let bonus = 0
  for (const entry of passiveRuleTexts(state)) {
    const text = entry.text
    const lower = text.toLowerCase()
    const holder = entry.pokemon
    const isGlobal = /each of your pok[eé]mon|your pok[eé]mon in play|each [a-z]+ pok[eé]mon|all of your pok[eé]mon|both yours and your opponent|each pok[eé]mon in play|your (?:basic|evolved|stage \d) pok[eé]mon/i.test(lower)
    if (entry.tool) {
      if (holder !== pokemon) continue
    } else if (holder && holder !== pokemon) {
      if (!isGlobal) continue
      if (entry.side !== side && !/both|each pok[eé]mon in play|each player/i.test(lower)) continue
    } else if (!holder && !entry.stadium) continue
    if (!isGlobal && /this pok[eé]mon|this card is attached to/.test(lower) && holder !== pokemon) continue
    const hpMatch = /(?:gets|has) \+(\d+) hp|\+(\d+) hp/i.exec(text)
    if (hpMatch) {
      const amount = Number(hpMatch[1] ?? hpMatch[2])
      if (hpBonusQualifierMatches(text, card)) bonus += amount
    }
    const perEnergy = /(?:gets|has) \+(\d+) hp for each ([^.]*?)(?:energy|card)/i.exec(text)
    if (perEnergy) {
      const per = Number(perEnergy[1])
      const type = energyTypeFromText(perEnergy[2])
      const basicOnly = /basic energy/i.test(perEnergy[2])
      const count = pokemon.energy.filter((id) => {
        const e = state.cards[id]
        if (!e) return false
        if (basicOnly && !isBasicEnergy(e)) return false
        if (type && !e.types.some((x) => x.toLowerCase() === type.toLowerCase())) return false
        return true
      }).length
      if (per > 0 && count > 0) bonus += per * count
    }
  }
  void card
  return bonus
}

function checkAttackPreconditions(state: BattleState, side: BattleSide, attacker: BattlePokemon): void {
  if (attacker.status.asleep) throw new Error(`${cardOf(state, attacker).name} is Asleep and cannot attack`)
  if (attacker.status.paralyzed) throw new Error(`${cardOf(state, attacker).name} is Paralyzed and cannot attack`)
  if (attacker.playedTurn === state.turn) throw new Error(`${cardOf(state, attacker).name} was played this turn and cannot attack`)
  if (attacker.noAttackTurn === state.turn) throw new Error(`${cardOf(state, attacker).name} cannot attack this turn`)
}

function executeAttack(
  state: BattleState,
  side: BattleSide,
  attackIndex: number,
  target?: BattleTarget,
  choice?: string,
): void {
  void choice
  if (state.flags.attacked) throw new Error('already attacked this turn')
  if (state.turn === 1) throw new Error('the starting player cannot attack on the first turn')
  const foeSide = otherSide(side)
  const active = requireActive(state, side)
  const foeActive = requireActive(state, foeSide)
  checkAttackPreconditions(state, side, active)
  const attacker = cardOf(state, active)
  const defender = cardOf(state, foeActive)
  const activeAttacks = attacksForPokemon(state, active)
  const chosen = activeAttacks[attackIndex]
  if (!chosen) throw new Error('no attack at that index')
  if (active.lockedAttackName && active.lockedAttackTurn === state.turn && chosen.name === active.lockedAttackName) {
    throw new Error(`${chosen.name} cannot be used this turn`)
  }
  if (!canPayCost(active.energy, chosen.cost, state.cards, attacker, state)) throw new Error('not enough Energy for that attack')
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
      const confusionDamage = (active.status.confusionCounters ?? 3) * 10
      active.hp = Math.max(0, active.hp - confusionDamage)
      log(state, side, 'confusion-hit', { pokemon: active.cardId, damage: confusionDamage })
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
  if (/Before doing damage, discard all Pokémon Tools from your opponent's Active Pokémon\./.test(text) && foeActive.tools.length > 0) {
    if (preventsAttackEffects(state, foeActive)) {
      logAttackEffectPrevented(state, side, foeActive, chosen.name)
    } else {
      for (const tool of foeActive.tools) {
        state.players[foeSide].discard.push(tool)
      }
      foeActive.tools = []
      refreshPassiveHp(state, foeSide)
      log(state, side, 'discard-tools', { target: foeActive.cardId })
    }
  }
  const mods = damageForAttack(state, side, active, foeActive, chosen)
  const attackerType = attacker.types[0] ?? null
  let totalBase = mods.skipDamage ? 0 : Math.max(0, mods.base + mods.bonus)
  if (mods.skipDamage) totalBase = 0
  let instantKo = mods.instantKo && !preventsAttackEffects(state, foeActive)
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
    applyAttackText(state, side, active, foeActive, chosen, () => {
      state.flags.attacked = true
      resolveKnockouts(state, false)
      if (!state.finished) endTurn(state)
    })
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
        ignoreResistance: mods.ignoreResistance || foeHasNoResistance(state, foeSide),
      })
      weakness = calc.weakness
      resistance = calc.resistance
      finalDamage = Math.max(0, calc.damage - reduced)
      if (foeActive.preventAllNext) finalDamage = 0
      if (foeActive.preventBasicNext && isBasicPokemon(attacker)) finalDamage = 0
      if (hasAbilityName(state, foeActive, 'Well-Baked Body') && !abilitySuppressed(state, foeSide, foeActive) && attackerType === 'Fire') finalDamage = 0
      if (foeActive.hp === foeActive.maxHp && finalDamage >= foeActive.hp && hasFullHpKnockoutPrevention(state, foeSide, foeActive)) {
        finalDamage = Math.max(0, foeActive.hp - 10)
        log(state, foeSide, 'ability-survive', { pokemon: foeActive.cardId, remaining: 10 })
      }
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
  const boomerangIds = templeOfSinnohActive(state) ? [] : active.energy.filter((id) => state.cards[id]?.name === 'Boomerang Energy')
  // Attack effects that trigger only if damage was dealt are still printed
  // effects on the attack; apply them after the hit.
  applyAttackText(state, side, active, foeActive, chosen, () => {
    // Defender retaliation abilities, tools and Energy (even if knocked out).
    if (finalDamage > 0 || instantKo) {
      if (!templeOfSinnohActive(state) && hasSpecialEnergy(state, foeActive, 'Spiky Energy')) {
        placeDamageCountersOn(state, foeSide, active, 2, 'Spiky Energy')
      }
      triggerOnDamagedByAttack(state, foeSide, foeActive, active)
    }
    // Boomerang Energy returns after being discarded by this Pokémon's attack.
    for (const id of boomerangIds) {
      const discardIndex = state.players[side].discard.indexOf(id)
      if (discardIndex >= 0) {
        state.players[side].discard.splice(discardIndex, 1)
        active.energy.push(id)
        log(state, side, 'energy-return', { pokemon: active.cardId, energyId: id, name: 'Boomerang Energy' })
      }
    }
    if (instantKo) foeActive.hp = 0
    state.flags.attacked = true
    resolveKnockouts(state, true)
    if (!state.finished) endTurn(state)
  })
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
  if (cardOf(state, defender).types.includes('Fighting') && hasSpecialEnergy(state, defender, 'Rocky Fighting Energy') && !templeOfSinnohActive(state)) reduction += 30
  if (hasAbilityName(state, defender, 'Well-Baked Body') && !abilitySuppressed(state, otherSide(attackerSide), defender) && attackerType === 'Fire') reduction += 999
  reduction += passiveDamageReductionFor(state, otherSide(attackerSide), defender, attackerSide, attacker, attackerType)
  void attacker
  return reduction
}

export function applyAction(state: BattleState, action: BattleAction): BattleState {
  if (state.finished) throw new Error('battle is finished')
  if (state.setup) {
    if (action.type === 'setup-first') setupFirstAction(state, action.yes)
    else if (action.type === 'setup-active') setupActiveAction(state, action.handIndex)
    else if (action.type === 'setup-bench') setupBenchAction(state, action.handIndex)
    else if (action.type === 'setup-ready') setupReadyAction(state)
    else throw new Error('Finish setup first')
    return state
  }
  if (action.type === 'setup-first' || action.type === 'setup-active' || action.type === 'setup-bench' || action.type === 'setup-ready') {
    throw new Error('Setup is already finished')
  }
  if (state.pending && action.type !== 'choose') {
    throw new Error(`Choose first: ${state.pending.prompt}`)
  }
  if (!state.pending && action.type === 'choose') throw new Error('no choice is waiting')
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
      executeAttack(state, side, action.attackIndex, action.target, action.choice)
      break
    case 'choose': {
      const pending = state.pending
      if (!pending) throw new Error('no choice is waiting')
      if (!pending.options.some((option) => option.id === action.optionId)) {
        throw new Error('that choice is not available')
      }
      state.pending = null
      pending.resolve(action.optionId)
      break
    }
    case 'pass':
      log(state, side, 'pass')
      if (!state.finished) endTurn(state)
      break
    default: {
      const exhaustive: never = action
      throw new Error(`unknown action: ${JSON.stringify(exhaustive)}`)
    }
  }
  if (!state.finished) {
    refreshPassiveHp(state, 'player')
    refreshPassiveHp(state, 'opponent')
  }
  if (!state.pending && !state.finished) enforceBenchLimits(state)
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
    side,
    flags: { ...state.flags, abilityUsed: [...state.flags.abilityUsed] },
    stadium: state.stadium ? { ...state.stadium } : null,
    lastTurnKo: state.lastTurnKo ? { ...state.lastTurnKo, types: [...state.lastTurnKo.types], names: [...state.lastTurnKo.names] } : null,
    self: {
      active: clonePokemon(self.active),
      bench: self.bench.map((p) => clonePokemon(p) as BattlePokemon),
      hand: [...self.hand],
      discard: [...self.discard],
      prizesRemaining: self.prizes.length,
      deckCount: self.deck.length,
      turnsStarted: self.turnsStarted,
      itemLocked: self.itemLockTurn != null && self.itemLockTurn >= state.turn,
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

const AI_TRAINER_NAMES = new Set<string>([
  'Arven', 'Energy Switch', 'Energy Retrieval', 'Energy Search', 'Crushing Hammer',
  'Electric Generator', 'Gutsy Pickaxe', 'Judge', 'Jacq', 'Katy', 'Marnie', 'Miriam', 'Nemona', 'Nest Ball',
  'Penny', 'Pal Pad', 'Picnic Basket', 'Poké Ball', 'Pokémon Catcher', 'Potion',
  'Pokégear 3.0', 'Rare Candy', 'Switch', 'Team Star Grunt', 'Ultra Ball', 'Youngster',
  "Professor's Research", "Professor's Research (Professor Sada)", "Professor's Research (Professor Turo)",
  "Lillie's Determination", "Boss's Orders", 'Poké Pad', 'Buddy-Buddy Poffin',
  'Night Stretcher', 'Crispin', "Team Rocket's Petrel", 'Hilda', 'Special Red Card',
  "Team Rocket's Transceiver", 'Bug Catching Set', 'Cyrano', 'Dawn', 'Gwynn',
  'Fighting Gong', "Team Rocket's Ariana", "Team Rocket's Proton", "Team Rocket's Giovanni",
  'Unfair Stamp', "Team Rocket's Archer", "Ciphermaniac's Codebreaking", 'Secret Box',
  "Wally's Compassion", 'Jumbo Ice Cream', "N's PP Up", "Rosa's Encouragement", 'Glass Trumpet',
  "Explorer's Guidance", 'Prime Catcher',
])

function aiSupportedTrainer(card: BattleCard): boolean {
  return SUPPORTED_TRAINER_NAMES.has(card.name) || trainerTextSupported(card)
}

function basicNameForStage2(stage2: BattleCard): string | null {
  if (!stage2.evolvesFrom) return null
  const row = db
    .prepare(
      `SELECT cc.evolves_from AS evolvesFrom FROM cards c
       JOIN card_combat cc ON cc.card_id = c.id
       WHERE c.name = ? AND cc.stage = 'Stage1' AND cc.evolves_from IS NOT NULL
       LIMIT 1`,
    )
    .get(stage2.evolvesFrom) as { evolvesFrom: string } | undefined
  return row?.evolvesFrom ?? null
}

function aiPrizeValue(view: AiView, pokemon: BattlePokemon): number {
  const card = view.cards[pokemon.cardId]
  if (!card || !hasRuleBox(card)) return 1
  return isMegaEvolutionEx(card) ? 3 : 2
}

function aiDamageCounters(pokemon: BattlePokemon): number {
  return Math.max(0, Math.floor((pokemon.maxHp - pokemon.hp) / 10))
}

function aiPreviewDamage(view: AiView, attackerCard: BattleCard, attack: BattleAttack, defender: BattlePokemon): number {
  let base = attack.baseDamage ?? 0
  if (attack.baseDamage == null && attack.effect) {
    const dealt = /does (\d+) damage/.exec(attack.effect)
    if (dealt) base = Number(dealt[1])
  }
  if (base <= 0) return 0
  const defenderCard = view.cards[defender.cardId]
  if (!defenderCard) return base
  return calculateDamage(base, attackerCard.types[0] ?? null, defenderCard).damage
}

function aiBestAttack(
  view: AiView,
  attackerCard: BattleCard,
  energy: string[],
  defender: BattlePokemon | null,
  lockedAttackName: string | null = null,
): { index: number; score: number; damage: number } | null {
  if (!defender) return null
  const defenderCard = view.cards[defender.cardId]
  let best: { index: number; score: number; damage: number } | null = null
  for (const attack of attackerCard.attacks) {
    if (lockedAttackName && attack.name === lockedAttackName) continue
    if (!canPayCost(energy, attack.cost, view.cards, attackerCard)) continue
    const damage = aiPreviewDamage(view, attackerCard, attack, defender)
    let score = damage
    if (damage >= defender.hp) score += 1000 + (defenderCard && hasRuleBox(defenderCard) ? aiPrizeValue(view, defender) * 30 : 0)
    if (attack.effect) {
      score += 1
      if (/Knocked Out|damage counters|Benched/i.test(attack.effect)) score += 15
    }
    if (!best || score > best.score) best = { index: attack.index, score, damage }
  }
  return best
}

/** Deterministic AI that uses only the filtered view, never hidden information. */

function aiBenchLimit(view: AiView): number {
  if (!view.stadium) return BENCH_SIZE
  const stadium = view.cards[view.stadium.cardId]
  if (stadium?.name !== 'Area Zero Underdepths') return BENCH_SIZE
  const ownPokemon = [view.self.active, ...view.self.bench].filter(Boolean) as BattlePokemon[]
  return ownPokemon.some((pokemon) => isTeraPokemon(view.cards[pokemon.cardId])) ? AREA_ZERO_BENCH_SIZE : BENCH_SIZE
}

/** Deterministic AI that uses only the filtered view, never hidden information. */
export function chooseAiAction(view: AiView): BattleAction {
  const active = view.self.active
  if (!active) return { type: 'pass' }
  const selfCard = view.cards[active.cardId]
  if (!selfCard) return { type: 'pass' }
  const activeTarget: BattleTarget = { zone: 'active' }
  const benchCap = aiBenchLimit(view)

  // Put Basic Pokémon onto the Bench to prepare for Knock Outs and evolution.
  // Prefer setup Basics that already have an evolution in hand.
  if (view.self.bench.length < benchCap) {
    let bestIndex = -1
    let bestScore = -Infinity
    for (const [handIndex, id] of view.self.hand.entries()) {
      const card = view.cards[id]
      if (!card || !isBasicPokemon(card)) continue
      const hasEvolutionInHand = view.self.hand.some((hid) => {
        const evo = view.cards[hid]
        return Boolean(evo && evo.supertype === 'Pokémon' && (stageOf(evo) === 'Stage1' || stageOf(evo) === 'Stage2') && evo.evolvesFrom === card.name)
      })
      let score = (card.hp ?? 0) / 10 + (card.abilities.length > 0 ? 4 : 0)
      if (hasEvolutionInHand) score += 45
      else if (view.cards && Object.values(view.cards).some((evo) => evo.supertype === 'Pokémon' && evo.evolvesFrom === card.name)) score += 10
      if (isTeraPokemon(card)) score += 3
      if (hasRuleBox(card)) score -= 2
      if (score > bestScore) {
        bestScore = score
        bestIndex = handIndex
      }
    }
    if (bestIndex >= 0) return { type: 'play-basic', handIndex: bestIndex }
  }

  // Evolve a Pokémon when the evolution card is in hand. Prefer the Active
  // attacker and higher Stages.
  const ownTargets: { target: BattleTarget; pokemon: BattlePokemon }[] = [
    { target: activeTarget, pokemon: active },
    ...view.self.bench.map((pokemon, index) => ({ target: { zone: 'bench' as const, index }, pokemon })),
  ]
  if (view.self.turnsStarted > 1 && view.turn > 1) {
    let bestEvolve: { handIndex: number; target: BattleTarget; score: number } | null = null
    for (const [handIndex, id] of view.self.hand.entries()) {
      const card = view.cards[id]
      if (!card || card.supertype !== 'Pokémon') continue
      const stage = stageOf(card)
      if (stage !== 'Stage1' && stage !== 'Stage2') continue
      for (const candidate of ownTargets) {
        const targetCard = view.cards[candidate.pokemon.cardId]
        if (!targetCard || targetCard.name !== card.evolvesFrom) continue
        if (candidate.pokemon.playedTurn >= view.turn || candidate.pokemon.evolvedTurn === view.turn) continue
        const score = (stage === 'Stage2' ? 30 : 10) + (candidate.target.zone === 'active' ? 20 : 0) + (card.hp ?? 0) / 20 + (card.abilities.length > 0 ? 5 : 0)
        if (!bestEvolve || score > bestEvolve.score) bestEvolve = { handIndex, target: candidate.target, score }
      }
    }
    if (bestEvolve) return { type: 'evolve', handIndex: bestEvolve.handIndex, target: bestEvolve.target }
  }

  // Ability users: use a useful active/bench ability once per turn.
  const allOwn = [active, ...view.self.bench]
  const handHasBasicEnergy = (type?: string) => view.self.hand.some((id) => {
    const c = view.cards[id]
    return Boolean(c && isBasicEnergy(c) && (!type || c.types[0] === type))
  })
  const discardHasBasicEnergy = (type?: string) => view.self.discard.some((id) => {
    const c = view.cards[id]
    return Boolean(c && isBasicEnergy(c) && (!type || c.types[0] === type))
  })
  const abilityCandidates: { target: BattleTarget; pokemon: BattlePokemon }[] = [
    { target: activeTarget, pokemon: active },
    ...view.self.bench.map((pokemon, index) => ({ target: { zone: 'bench' as const, index }, pokemon })),
  ]
  for (const candidate of abilityCandidates) {
    const card = view.cards[candidate.pokemon.cardId]
    if (!card || card.abilities.length === 0) continue
    for (let abilityIndex = 0; abilityIndex < card.abilities.length; abilityIndex++) {
      const ability = card.abilities[abilityIndex]
      const key = `${candidate.pokemon.instanceId}:${ability.name}`
      if (view.flags.abilityUsed.includes(key) && !isRepeatableAbility(ability.name)) continue
      const abilityUsedAnywhere = (name: string) => view.flags.abilityUsed.some((used) => used.endsWith(`:${name}`))
      let usable = false
      switch (ability.name) {
        case 'Instruct':
          usable = view.self.hand.length < 3 && view.self.deckCount > 0
          break
        case 'Strange Behavior':
          usable = candidate.pokemon.hp > 10 && allOwn.some((p) => p !== candidate.pokemon && p.hp < p.maxHp)
          break
        case 'Tandem Unit':
          usable = view.self.bench.length < benchCap && view.self.deckCount > 0
          break
        case 'Electrogenesis':
        case 'Genius':
          usable = view.self.deckCount > 0
          break
        case 'Energy Carnival':
          usable = handHasBasicEnergy()
          break
        case 'Psychic Embrace':
          usable = discardHasBasicEnergy('Psychic') && allOwn.some((p) => {
            const c = view.cards[p.cardId]
            return Boolean(c && c.types.includes('Psychic') && p.hp > 20)
          })
          break
        case 'Dino Cry':
          usable = discardHasBasicEnergy('Fighting') && allOwn.some((p) => {
            const c = view.cards[p.cardId]
            return Boolean(c && isBasicPokemon(c) && c.types.includes('Fighting'))
          })
          break
        case 'Intimidating Howl':
          usable = view.opponent.bench.length > 0
          break
        case 'Rumbling Engine':
          usable = view.self.hand.some((id) => view.cards[id]?.supertype === 'Energy') && view.self.hand.length < 6
          break
        case 'Busybody Nurse':
          usable = active.status.asleep || active.status.burned || active.status.confused || active.status.paralyzed || active.status.poisoned
          break
        case 'Nest Stash':
          usable = view.self.hand.length > 0
          break
        case 'Fire Off':
          usable = view.self.bench.some((p) => p.energy.some((id) => {
            const c = view.cards[id]
            return Boolean(c && isBasicEnergy(c) && c.types[0] === 'Fire')
          }))
          break
        case 'Run Errand':
          usable = candidate.target.zone === 'active' && view.self.deckCount > 0 && !abilityUsedAnywhere('Run Errand')
          break
        case 'Teal Dance':
          usable = handHasBasicEnergy('Grass')
          break
        case 'Flip the Script':
          usable = view.lastTurnKo?.side === view.side && view.self.deckCount > 0 && !abilityUsedAnywhere('Flip the Script')
          break
        case 'Adrena-Brain':
          usable = candidate.pokemon.energy.some((id) => {
            const c = view.cards[id]
            return Boolean(c && c.supertype === 'Energy' && c.types[0] === 'Darkness')
          }) && allOwn.some((p) => aiDamageCounters(p) > 0) && Boolean(view.opponent.active && view.opponent.active.hp > 0)
          break
        case 'Recon Directive':
          usable = view.self.deckCount > 0
          break
        case 'Last-Ditch Catch':
          usable = candidate.target.zone === 'bench' && candidate.pokemon.playedTurn === view.turn && view.self.deckCount > 0
          break
        case 'Trade':
          usable = view.self.hand.length >= 1 && view.self.deckCount > 0
          break
        case 'Ripening Charge':
          usable = handHasBasicEnergy('Grass')
          break
        case 'Solar Transfer':
          usable = !active.energy.some((id) => {
            const c = view.cards[id]
            return Boolean(c && isBasicEnergy(c) && c.types[0] === 'Grass')
          }) && view.self.bench.some((p) => p.energy.some((id) => {
            const c = view.cards[id]
            return Boolean(c && isBasicEnergy(c) && c.types[0] === 'Grass')
          }))
          break
        case 'Charging Up':
          usable = discardHasBasicEnergy()
          break
        case "Champion's Call":
          usable = view.self.deckCount > 0
          break
        case 'Bonded by the Journey':
          usable = view.self.deckCount > 0
          break
        default:
          usable = false
      }
      if (usable) return { type: 'use-ability', target: candidate.target, abilityIndex }
    }
  }

  // Play Trainers: choose the highest-value usable Trainer, not just the first
  // card in hand. Unknown or unmodelled cards (for example cards whose effect
  // data is empty) are skipped instead of being wasted.
  const foeActive = view.opponent.active
  const foeCard = foeActive ? view.cards[foeActive.cardId] : null
  const activeLockedName = active.lockedAttackName && active.lockedAttackTurn === view.turn ? active.lockedAttackName : null
  const activeCannotAttack = view.turn <= 1 || active.playedTurn === view.turn || active.noAttackTurn === view.turn
  const activeBest = activeCannotAttack ? null : aiBestAttack(view, selfCard, active.energy, foeActive, activeLockedName)
  const handBasicEnergies = view.self.hand
    .map((id, index) => ({ id, index, card: view.cards[id] }))
    .filter((entry): entry is { id: string; index: number; card: BattleCard } => Boolean(entry.card && isBasicEnergy(entry.card)))
  const handSupportedEnergies = view.self.hand
    .map((id, index) => ({ id, index, card: view.cards[id] }))
    .filter((entry): entry is { id: string; index: number; card: BattleCard } => Boolean(entry.card && entry.card.supertype === 'Energy' && isSupportedEnergyCard(entry.card)))

  const ownDamage = (p: BattlePokemon) => Math.max(0, p.maxHp - p.hp)
  const findBasicLine = (stage2: BattleCard): { target: BattleTarget; pokemon: BattlePokemon } | null => {
    const basicName = basicNameForStage2(stage2)
    if (!basicName) return null
    for (const candidate of ownTargets) {
      const current = view.cards[candidate.pokemon.cardId]
      if (!current || !isBasicPokemon(current) || current.name !== basicName) continue
      if (candidate.pokemon.playedTurn >= view.turn) continue
      return candidate
    }
    return null
  }
  const switchTarget = ((): BattleTarget | null => {
    if (view.self.bench.length === 0 || activeBest) return null
    const benchPlan = view.self.bench.map((p, index) => {
      const c = view.cards[p.cardId]
      if (!c) return { index, score: -Infinity, canAttack: false, hp: p.hp }
      let bestAttack: number | null = null
      const energyOptions = [p.energy, ...handSupportedEnergies.slice(0, 1).map((e) => [...p.energy, e.id])]
      for (const energy of energyOptions) {
        const plan = aiBestAttack(view, c, energy, foeActive)
        if (plan && (bestAttack == null || plan.score > bestAttack)) bestAttack = plan.score
      }
      let score = p.hp / 10
      if (bestAttack != null) score += 100 + bestAttack
      if (active.hp <= active.maxHp * 0.4) score += 25 + (p.hp > active.hp ? 25 : -15)
      return { index, score, canAttack: bestAttack != null, hp: p.hp }
    })
    const best = benchPlan.sort((a, b) => b.score - a.score)[0]
    if (!best) return null
    if (best.canAttack) return { zone: 'bench', index: best.index }
    if (!activeBest && active.hp <= active.maxHp * 0.4 && best.hp > active.hp + 10) return { zone: 'bench', index: best.index }
    return null
  })()
  const hasGrassCard = [...allOwn, ...view.self.hand].some((entry) => {
    if (typeof entry === 'string') {
      const c = view.cards[entry]
      return Boolean(c && ((c.supertype === 'Pokémon' && c.types.includes('Grass')) || isBasicEnergy(c) && c.types[0] === 'Grass'))
    }
    const c = view.cards[entry.cardId]
    return Boolean(c && ((c.supertype === 'Pokémon' && c.types.includes('Grass')) || isBasicEnergy(c) && c.types[0] === 'Grass'))
  })
  const hasFightingCard = [...allOwn, ...view.self.hand].some((entry) => {
    if (typeof entry === 'string') {
      const c = view.cards[entry]
      return Boolean(c && ((c.supertype === 'Pokémon' && c.types.includes('Fighting')) || isBasicEnergy(c) && c.types[0] === 'Fighting'))
    }
    const c = view.cards[entry.cardId]
    return Boolean(c && ((c.supertype === 'Pokémon' && c.types.includes('Fighting')) || isBasicEnergy(c) && c.types[0] === 'Fighting'))
  })
  let bestTrainer: { handIndex: number; score: number; target?: BattleTarget } | null = null
  const considerTrainer = (handIndex: number, score: number, target?: BattleTarget): void => {
    if (!bestTrainer || score > bestTrainer.score) bestTrainer = { handIndex, score, target }
  }
  for (const [handIndex, id] of view.self.hand.entries()) {
    const card = view.cards[id]
    if (!card || !isTrainer(card)) continue
    if (!aiSupportedTrainer(card)) continue
    const kind = trainerKind(card)
    const name = card.name
    if (view.self.itemLocked && kind !== 'Supporter') continue
    if (kind === 'Supporter' && view.flags.supporterUsed) continue
    if (kind === 'Supporter' && view.self.turnsStarted <= 1 && view.turn === 1 && name !== "Team Rocket's Proton") continue
    if (kind === 'Stadium') {
      if (view.flags.stadiumPlayed || view.stadium?.cardId === id) continue
      considerTrainer(handIndex, 40)
      continue
    }
    if (kind === 'Pokémon Tool') {
      if (active.tools.length === 0) { considerTrainer(handIndex, 36, activeTarget); continue }
      const targetIndex = view.self.bench.findIndex((p) => p.tools.length === 0)
      if (targetIndex >= 0) considerTrainer(handIndex, 36, { zone: 'bench', index: targetIndex })
      continue
    }
    switch (name) {
      case 'Ultra Ball':
        if (view.self.hand.length >= 3 && view.self.deckCount > 0) considerTrainer(handIndex, 92)
        break
      case 'Secret Box':
        if (view.self.hand.length >= 4 && view.self.deckCount > 0) considerTrainer(handIndex, 90)
        break
      case 'Buddy-Buddy Poffin':
        if (view.self.bench.length < benchCap && view.self.deckCount > 0) considerTrainer(handIndex, 89)
        break
      case 'Nest Ball':
        if (view.self.bench.length < benchCap && view.self.deckCount > 0) considerTrainer(handIndex, 85)
        break
      case 'Marnie':
        if (view.self.hand.length >= 4 && view.self.deckCount > 0) considerTrainer(handIndex, 52)
        break
      case 'Gutsy Pickaxe':
        if (view.self.bench.length > 0 && view.self.deckCount > 0) considerTrainer(handIndex, 44)
        break
      case 'Arven':
        if (view.self.deckCount > 0) considerTrainer(handIndex, 84)
        break
      case 'Crispin':
        if (view.self.deckCount > 0) considerTrainer(handIndex, 82)
        break
      case "Lillie's Determination": {
        const drawCount = view.self.prizesRemaining === 6 ? 8 : 6
        if (view.self.hand.length <= drawCount) considerTrainer(handIndex, 81)
        break
      }
      case "Explorer's Guidance":
        if (view.self.deckCount >= 4 && view.self.hand.length <= 6) considerTrainer(handIndex, 80)
        break
      case "Team Rocket's Petrel":
      case 'Hilda':
      case 'Dawn':
      case 'Cyrano':
        if (view.self.deckCount > 0) considerTrainer(handIndex, 80)
        break
      case 'Poké Ball':
        if (view.self.deckCount > 0) considerTrainer(handIndex, 79)
        break
      case 'Poké Pad':
        if (view.self.deckCount > 0) considerTrainer(handIndex, 77)
        break
      case "Team Rocket's Transceiver":
        if (view.self.deckCount > 0) considerTrainer(handIndex, 76)
        break
      case 'Night Stretcher':
        if (view.self.discard.some((did) => { const c = view.cards[did]; return Boolean(c && (c.supertype === 'Pokémon' || isBasicEnergy(c))) })) considerTrainer(handIndex, 75)
        break
      case 'Jacq':
        if (view.self.deckCount > 0) considerTrainer(handIndex, 74)
        break
      case 'Bug Catching Set':
        if (view.self.deckCount > 0 && hasGrassCard) considerTrainer(handIndex, 73)
        break
      case 'Fighting Gong':
        if (view.self.deckCount > 0 && hasFightingCard) considerTrainer(handIndex, 73)
        break
      case 'Rare Candy': {
        if (view.self.turnsStarted <= 1 || view.turn <= 1) break
        let target: BattleTarget | undefined
        for (const hid of view.self.hand) {
          const stage2 = view.cards[hid]
          if (!stage2 || stage2.supertype !== 'Pokémon' || stageOf(stage2) !== 'Stage2') continue
          const line = findBasicLine(stage2)
          if (line) { target = line.target; break }
        }
        if (target) considerTrainer(handIndex, 95, target)
        break
      }
      case 'Nemona':
        if (view.self.hand.length <= 5 && view.self.deckCount > 0) considerTrainer(handIndex, 78)
        break
      case 'Professor\'s Research':
      case "Professor's Research (Professor Sada)":
      case "Professor's Research (Professor Turo)":
        if (view.self.hand.length <= 5 && view.self.deckCount > 0) considerTrainer(handIndex, 72)
        break
      case 'Team Rocket\'s Ariana': {
        const allRocket = allOwn.every((p) => view.cards[p.cardId]?.name.includes("Team Rocket's"))
        const targetSize = allRocket ? 8 : 5
        if (view.self.hand.length <= targetSize && view.self.deckCount > 0) considerTrainer(handIndex, 79)
        break
      }
      case "Team Rocket's Proton":
        if (view.self.deckCount > 0) considerTrainer(handIndex, 74)
        break
      case 'Judge':
        if (view.self.hand.length <= 4) considerTrainer(handIndex, 55)
        break
      case 'Youngster':
        if (view.self.hand.length <= 5 && view.self.deckCount > 0) considerTrainer(handIndex, 68)
        break
      case 'Gwynn':
        if (view.self.hand.some((hid) => { const c = view.cards[hid]; return Boolean(c && c.supertype === 'Pokémon' && !hasRuleBox(c)) })) considerTrainer(handIndex, 70)
        break
      case "Boss's Orders":
        if (view.opponent.bench.length > 0) considerTrainer(handIndex, 66)
        break
      case "Team Rocket's Giovanni":
        if (selfCard.name.includes("Team Rocket's") && view.self.bench.some((p) => view.cards[p.cardId]?.name.includes("Team Rocket's"))) considerTrainer(handIndex, 60)
        break
      case 'Pokégear 3.0':
        if (view.self.deckCount > 0) considerTrainer(handIndex, 65)
        break
      case 'Katy':
        if (view.self.deckCount > 0) considerTrainer(handIndex, 62)
        break
      case 'Miriam':
        if (allOwn.some((p) => p.hp < p.maxHp) || view.self.discard.some((did) => view.cards[did]?.supertype === 'Pokémon')) considerTrainer(handIndex, 58)
        break
      case 'Picnic Basket':
        if (allOwn.some((p) => p.hp < p.maxHp)) considerTrainer(handIndex, 58)
        break
      case 'Potion': {
        let target: BattleTarget | undefined
        if (active.hp < active.maxHp) target = activeTarget
        else {
          const bestBench = view.self.bench.map((p, index) => ({ p, index })).filter(({ p }) => p.hp < p.maxHp).sort((a, b) => ownDamage(b.p) - ownDamage(a.p))[0]
          if (bestBench) target = { zone: 'bench', index: bestBench.index }
        }
        if (target) considerTrainer(handIndex, 58, target)
        break
      }
      case 'Switch':
        if (switchTarget) considerTrainer(handIndex, 60, switchTarget)
        break
      case 'Prime Catcher':
        if (switchTarget && view.opponent.bench.length > 0) considerTrainer(handIndex, 61, switchTarget)
        break
      case 'Pokémon Catcher':
        if (view.opponent.bench.length > 0) considerTrainer(handIndex, 56)
        break
      case 'Crushing Hammer':
        if (view.opponent.active && view.opponent.active.energy.length > 0 || view.opponent.bench.some((p) => p.energy.length > 0)) considerTrainer(handIndex, 48)
        break
      case 'Team Star Grunt':
        if (view.opponent.active && view.opponent.active.energy.length > 0) considerTrainer(handIndex, 50)
        break
      case 'Energy Switch': {
        const inPlay = allOwn
        const minCost = Math.min(...selfCard.attacks.map((a) => a.cost.length), 99)
        if (inPlay.length >= 2 && active.energy.length > minCost && active.energy.some((eid) => { const c = view.cards[eid]; return Boolean(c && isBasicEnergy(c)) })) {
          considerTrainer(handIndex, 46)
        }
        break
      }
      case 'Energy Retrieval':
        if (view.self.discard.some((did) => { const c = view.cards[did]; return Boolean(c && isBasicEnergy(c)) })) considerTrainer(handIndex, 54)
        break
      case 'Energy Search':
        if (view.self.deckCount > 0) considerTrainer(handIndex, handBasicEnergies.length === 0 ? 70 : 42)
        break
      case 'Electric Generator':
        if (view.self.deckCount > 0) considerTrainer(handIndex, 46)
        break
      case 'Pal Pad':
        if (view.self.discard.some((did) => { const c = view.cards[did]; return Boolean(c && isTrainer(c) && trainerKind(c) === 'Supporter') })) considerTrainer(handIndex, 45)
        break
      case 'Special Red Card':
        if (view.opponent.prizesRemaining <= 3 && view.opponent.deckCount > 0) considerTrainer(handIndex, 50)
        break
      case 'Unfair Stamp':
      case "Team Rocket's Archer": {
        const ownKo = view.lastTurnKo?.side === view.side
        const archerOk = name === 'Unfair Stamp' || Boolean(view.lastTurnKo?.names.some((n) => n.includes("Team Rocket's")))
        if (ownKo && archerOk) considerTrainer(handIndex, 42)
        break
      }
      case "Ciphermaniac's Codebreaking":
        if (view.self.deckCount >= 2) considerTrainer(handIndex, 28)
        break
      case "Wally's Compassion":
        if (allOwn.some((p) => { const c = view.cards[p.cardId]; return Boolean(c && isMegaEvolutionEx(c) && p.hp < p.maxHp) })) {
          considerTrainer(handIndex, 58)
        }
        break
      case 'Jumbo Ice Cream':
        if (active.energy.length >= 3 && active.hp < active.maxHp) considerTrainer(handIndex, 58)
        break
      case "N's PP Up":
        if (view.self.bench.some((p) => view.cards[p.cardId]?.name.includes("N's")) && view.self.discard.some((did) => { const c = view.cards[did]; return Boolean(c && isBasicEnergy(c)) })) considerTrainer(handIndex, 66)
        break
      case "Rosa's Encouragement":
        if (view.self.prizesRemaining > view.opponent.prizesRemaining && allOwn.some((p) => { const c = view.cards[p.cardId]; return Boolean(c && stageOf(c) === 'Stage2') }) && view.self.discard.some((did) => { const c = view.cards[did]; return Boolean(c && isBasicEnergy(c)) })) considerTrainer(handIndex, 74)
        break
      case 'Glass Trumpet':
        if (allOwn.some((p) => { const c = view.cards[p.cardId]; return Boolean(c && isTeraPokemon(c)) }) && view.self.bench.some((p) => view.cards[p.cardId]?.types.includes('Colorless')) && view.self.discard.some((did) => { const c = view.cards[did]; return Boolean(c && isBasicEnergy(c)) })) considerTrainer(handIndex, 66)
        break
      case 'Penny':
        break
      default:
        break
    }
  }
  if (bestTrainer) {
    const chosen = bestTrainer as { handIndex: number; score: number; target?: BattleTarget }
    return chosen.target
      ? { type: 'play-trainer', handIndex: chosen.handIndex, target: chosen.target }
      : { type: 'play-trainer', handIndex: chosen.handIndex }
  }

  // Use Mesagoza and attach Energy to the best attacker, not always the
  // Active Pokémon. Prefer an attachment that unlocks an attack (KO first).
  if (view.stadium?.cardId === 'sv1-178' && !view.flags.stadiumUsed) return { type: 'use-stadium' }
  if (!view.flags.attached && foeActive) {
    const targets: { target: BattleTarget; pokemon: BattlePokemon }[] = [
      { target: activeTarget, pokemon: active },
      ...view.self.bench.map((pokemon, index) => ({ target: { zone: 'bench' as const, index }, pokemon })),
    ]
    // Energy placed on the Bench is stranded when the Active Pokémon can
    // neither attack nor leave the Active Spot. Without this check the AI
    // keeps powering a Bench attacker while its Active Pokémon sits idle,
    // which can stall a duel for dozens of turns.
    const activePlan = aiBestAttack(view, selfCard, active.energy, foeActive)
    const activeCanAttack = Boolean(activePlan && (activePlan.damage > 0 || activePlan.score > 0))
    const retreatCost = Math.max(0, (selfCard.retreat ?? 0) - (view.stadium?.cardId === 'sv1-167' ? 1 : 0))
    const canSwitchActive = active.energy.length >= retreatCost || view.self.hand.some((hid) => {
      const n = view.cards[hid]?.name
      return n === 'Switch' || n === 'Escape Rope' || n === 'Penny'
    })
    const foePlan = foeCard ? aiBestAttack(view, foeCard, foeActive.energy, active) : null
    const activeWillBeKo = Boolean(foePlan && foePlan.damage >= active.hp)
    const activeStuck = !activeCanAttack && !canSwitchActive && !activeWillBeKo
    const benchHasReadyAttacker = view.self.bench.some((b) => {
      const c = view.cards[b.cardId]
      if (!c) return false
      const plan = aiBestAttack(view, c, b.energy, foeActive)
      return Boolean(plan && (plan.damage > 0 || plan.score > 0))
    })
    let bestAttach: { handIndex: number; target: BattleTarget; score: number } | null = null
    for (const [handIndex, id] of view.self.hand.entries()) {
      const energyCard = view.cards[id]
      if (!energyCard || energyCard.supertype !== 'Energy' || !isSupportedEnergyCard(energyCard)) continue
      const activeCanUseEnergy = selfCard.attacks.some((attack) => attack.cost.every((cost) => cost === 'Colorless' || energyUnitsFor(energyCard, selfCard).flat().includes(cost)))
      for (const target of targets) {
        const targetCard = view.cards[target.pokemon.cardId]
        if (!targetCard) continue
        if (energyCard.name === "Team Rocket's Energy" && !targetCard.name.includes("Team Rocket's")) continue
        const providedTypes = new Set(energyUnitsFor(energyCard, targetCard).flat())
        const energyFits = targetCard.attacks.some((attack) => attack.cost.every((cost) => cost === 'Colorless' || providedTypes.has(cost)))
        const beforeEnergy = target.pokemon.energy
        const afterEnergy = [...beforeEnergy, id]
        if (!energyFits) {
          // Energy that cannot pay any attack is only useful on the Active
          // Spot if it pays for a Retreat to a ready Bench attacker.
          const units = providedTypes.size
          const retreatsNow = target.target.zone === 'active' && beforeEnergy.length < retreatCost && beforeEnergy.length + units >= retreatCost
          if (!(retreatsNow && benchHasReadyAttacker)) continue
        }
        const beforeBest = aiBestAttack(view, targetCard, beforeEnergy, foeActive)
        const afterBest = aiBestAttack(view, targetCard, afterEnergy, foeActive)
        // Ignition Energy is discarded at the end of the turn, so it is wasted
        // unless it pays for an attack right now and can be brought to the
        // Active Spot this turn when placed on the Bench.
        if (energyCard.name === 'Ignition Energy') {
          if (!afterBest) continue
          if (target.target.zone === 'bench' && !canSwitchActive) continue
        }
        let score = 0
        if (afterBest) {
          const beforeDamage = beforeBest?.damage ?? 0
          const deltaDamage = afterBest.damage - beforeDamage
          if (!beforeBest) score += afterBest.damage > 0 || afterBest.score >= 5 ? 15 : 3
          if (deltaDamage > 0) score += deltaDamage * 1.5
          score += (afterBest.score - (beforeBest?.score ?? 0)) / 5
          if (afterBest.damage >= foeActive.hp && beforeDamage < foeActive.hp) score += 60
        }
        const beforeUnits = beforeEnergy.flatMap((eid) => energyUnitsFor(view.cards[eid], targetCard)).flat()
        for (const attack of targetCard.attacks) {
          const typedNeeds = attack.cost.filter((cost) => cost !== 'Colorless' && providedTypes.has(cost))
          const hasColorless = attack.cost.includes('Colorless')
          if (typedNeeds.length === 0 && !hasColorless) continue
          if (typedNeeds.length > 0) {
            score += 6
            const have = beforeUnits.filter((unit) => typedNeeds.includes(unit)).length
            if (have < typedNeeds.length) score += 5
          } else if (providedTypes.has('Colorless')) {
            score += 6
            const needed = attack.cost.filter((cost) => cost === 'Colorless').length
            const have = beforeUnits.filter((unit) => unit === 'Colorless').length
            if (have < needed) score += 5
          }
          if (hasColorless) score += 2
        }
        if (target.target.zone === 'active') {
          if (active.playedTurn === view.turn) score -= 60
          else score += 35
        } else {
          score += 6 + (targetCard.hp ?? 0) / 200
          // Prefer giving Energy to an evolution or Rule Box attacker on the Bench.
          if (targetCard.stage === 'Stage2' || hasRuleBox(targetCard)) score += 3
        }
        if (activeStuck && activeCanUseEnergy && target.target.zone !== 'active') score = Math.min(score, -70)
        if (!bestAttach || score > bestAttach.score) bestAttach = { handIndex, target: target.target, score }
      }
    }
    if (bestAttach) return { type: 'attach', handIndex: bestAttach.handIndex, target: bestAttach.target }
  }

  if (view.turn > 1 && !view.flags.attacked && foeActive && active.playedTurn !== view.turn && active.noAttackTurn !== view.turn) {
    if (foeCard) {
      const best = aiBestAttack(view, selfCard, active.energy, foeActive, activeLockedName)
      // Do not spend the attack on a 0-damage, no-effect attack while a
      // Benched attacker can take over after a Retreat.
      if (best && (best.damage > 0 || best.score > 0)) return { type: 'attack', attackIndex: best.index }
    }
  }

  // Retreat to a Benched attacker when the Active Pokémon cannot attack, or to
  // a healthier Pokémon when the Active Pokémon is close to being Knocked Out.
  if (!view.flags.retreated && view.self.bench.length > 0) {
    const cost = Math.max(0, (selfCard.retreat ?? 0) - (view.stadium?.cardId === 'sv1-167' ? 1 : 0))
    if (active.energy.length >= cost) {
      let bestIndex = -1
      let bestScore = -Infinity
      let bestAttack = 0
      for (const [index, benchPokemon] of view.self.bench.entries()) {
        if (benchPokemon.hp <= 0) continue
        const benchCard = view.cards[benchPokemon.cardId]
        if (!benchCard) continue
        const plan = aiBestAttack(view, benchCard, benchPokemon.energy, foeActive)
        let score = benchPokemon.hp / 10
        if (plan) {
          bestAttack = Math.max(bestAttack, plan.score)
          score += 200 + plan.score
        }
        if (active.hp <= active.maxHp * 0.35) score += 30 + (benchPokemon.hp > active.hp ? 30 : -20)
        if (score > bestScore) {
          bestScore = score
          bestIndex = index
        }
      }
      if (bestIndex >= 0 && (bestAttack > 0 || (active.hp <= active.maxHp * 0.35 && view.self.bench[bestIndex].hp > active.hp))) {
        return { type: 'retreat', benchIndex: bestIndex }
      }
    }
  }

  return { type: 'pass' }
}

/** Play both sides with the AI until one side wins by Prizes, no Pokémon or deck-out. */
export function autoBattle(options: BattleOptions & { maxTurns?: number }): { state: BattleState; result: BattleResult } {
  const state = createBattle(options)
  state.autoResolve = true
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
