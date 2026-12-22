// TCG Battle hub (PLAYABLE-TCG-ROADMAP.md, Slice 3).
//
// One casual battle-lite match at a time. The engine state stays on the server;
// the browser receives only what a player can see: both Active Pokémon, the
// player's hand, public discard piles, counts, and a log with the opponent's
// hidden draws and opening hand removed. A finished battle is saved to
// tcg_battles, written to the activity feed, and checked for achievements.
import { randomUUID } from 'node:crypto'
import { db, logActivity } from '../lib/db'
import { achievementsTick } from './achievements'
import { RANKED_AI_TIERS, applyRankedResult, currentRankedMatch } from './tcgranked'
import { STARTER_DECK_CARDS, STARTER_DECK_NAME, createBattleFromDeck, getDeck, validateDeck } from './tcgdecks'
import { getTournamentBattleSetup, recordTournamentResult } from './tcgtournaments'
import { completeEvent, eventBattleSetup } from './tcgevents'
import { LIMITLESS_DECKS, LIMITLESS_SOURCE_URL, limitlessDeckForRotation } from './tcglimitless'
import {
  aiView,
  applyAction,
  battleResult,
  chooseAiAction,
  createBattle,
  loadBattleCard,
  saveBattleResult,
  type BattleAction,
  type BattleCard,
  type BattleLogEntry,
  type BattlePendingChoice,
  type BattlePokemon,
  type BattleSide,
  type BattleState,
  type BattleStadium,
  type BattleTarget,
  type TurnFlags,
} from './tcgbattle'

export const OPPONENT_NAME = 'Rival Trainer'
export const OPPONENT_AVATAR = '🧢'

// A fixed, legal battle-lite opponent deck built from real sv1 cards.
const CASUAL_OPPONENT_DECK = [
  ...Array(4).fill('sv1-119'),
  ...Array(4).fill('sv1-112'),
  ...Array(4).fill('sv1-115'),
  ...Array(48).fill('sv1-258'),
]

export type CasualOpponentInfo = {
  id: string
  name: string
  avatar: string
  source?: 'limitless'
  sourceUrl?: string
  deckNote?: string
}

// Casual opponents reuse the existing AI decks plus the static Limitless TCG
// tournament library. The server picks one at random for each casual queue;
// the player never chooses an opponent.
export const CASUAL_OPPONENTS: (CasualOpponentInfo & { deck: string[] })[] = [
  { id: 'rival', name: OPPONENT_NAME, avatar: OPPONENT_AVATAR, deck: CASUAL_OPPONENT_DECK },
  {
    id: 'veteran',
    name: 'League Veteran',
    avatar: '🎓',
    deck: RANKED_AI_TIERS.find((tier) => tier.id === 'veteran')?.deck ?? CASUAL_OPPONENT_DECK,
  },
  {
    id: 'champion',
    name: 'Champion Rival',
    avatar: '👑',
    deck: RANKED_AI_TIERS.find((tier) => tier.id === 'champion')?.deck ?? CASUAL_OPPONENT_DECK,
  },
  ...LIMITLESS_DECKS.map((deck) => ({
    id: deck.id,
    name: deck.name,
    avatar: deck.avatar,
    deck: deck.deck,
    source: deck.source,
    sourceUrl: deck.sourceUrl,
    deckNote: deck.deckNote,
  })),
]

export function casualOpponents(): CasualOpponentInfo[] {
  return CASUAL_OPPONENTS.map(({ deck: _deck, ...info }) => info)
}

export function limitlessSourceUrl(): string {
  return LIMITLESS_SOURCE_URL
}

export type BattleMode = 'casual' | 'ranked' | 'tournament' | 'event'

export type PublicBattleCard = BattleCard & {
  imageSmall: string | null
  rarity: string | null
}

export type PublicBattleSide = {
  active: BattlePokemon | null
  bench: BattlePokemon[]
  hand: string[]
  handCount: number
  deckCount: number
  discard: string[]
  prizesRemaining: number
}

export type PublicBattleSetup = {
  phase: 'first' | 'active' | 'bench'
  startingSide: BattleSide | null
  coin: {
    caller: BattleSide
    call: 'heads' | 'tails'
    result: 'heads' | 'tails'
    winner: BattleSide
  } | null
}

export type PublicBattleView = {
  sessionId: string
  turn: number
  current: BattleSide
  setup: PublicBattleSetup | null
  flags: TurnFlags
  stadium: BattleStadium | null
  player: PublicBattleSide
  opponent: PublicBattleSide
  cards: Record<string, PublicBattleCard>
  log: BattleLogEntry[]
  pending: BattlePendingChoice | null
  finished: boolean
  winner: BattleSide | null
  savedBattleId: number | null
  deckId: number
  deckName: string
  opponentName: string
  opponentAvatar: string
  mode: BattleMode
  opponentTier: string | null
  seasonKey: string | null
  ratingBefore: number | null
  ratingAfter: number | null
  ratingDelta: number | null
  divisionBefore: string | null
  divisionAfter: string | null
  tournamentId: number | null
  tournamentRound: number | null
  eventId: string | null
  eventTitle: string | null
  eventRewardLabel: string | null
  eventRewardGranted: boolean
}

export type BattleHistoryRow = {
  id: number
  winner: BattleSide
  turns: number
  format: string
  createdAt: string
  mode: BattleMode
  opponentTier: string | null
  opponentName: string | null
  seasonKey: string | null
  ratingDelta: number | null
  ratingAfter: number | null
  tournamentId: number | null
  tournamentRound: number | null
}

type ActiveBattle = {
  sessionId: string
  state: BattleState
  deckId: number
  deckName: string
  savedBattleId: number | null
  mode: BattleMode
  opponentName: string
  opponentAvatar: string
  opponentTier: string | null
  seasonKey: string | null
  ratingBefore: number | null
  ratingAfter: number | null
  ratingDelta: number | null
  divisionBefore: string | null
  divisionAfter: string | null
  tournamentId: number | null
  tournamentRound: number | null
  eventId: string | null
  eventTitle: string | null
  eventWeekKey: string | null
  eventRewardLabel: string | null
  eventRewardGranted: boolean
}

let active: ActiveBattle | null = null
let activeLoaded = false

function ensureActiveTable(): void {
  db.exec(`CREATE TABLE IF NOT EXISTS tcg_active_battles (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    session_id TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`)
}

function ensureActiveLoaded(): void {
  if (activeLoaded) return
  activeLoaded = true
  try {
    ensureActiveTable()
    const row = db.prepare('SELECT data FROM tcg_active_battles WHERE id = 1').get() as { data: string } | undefined
    if (!row) return
    const parsed = JSON.parse(row.data) as ActiveBattle
    if (!parsed?.state || parsed.state.finished) {
      db.prepare('DELETE FROM tcg_active_battles WHERE id = 1').run()
      return
    }
    // A pending choice holds a resolver closure that cannot be serialized;
    // snapshots are only written between choices, so a restored battle has none.
    parsed.state.pending = null
    active = parsed
  } catch (error) {
    console.log('[tcg] active battle restore failed:', error instanceof Error ? error.message : error)
  }
}

function persistActive(): void {
  try {
    ensureActiveTable()
    if (!active) {
      db.prepare('DELETE FROM tcg_active_battles WHERE id = 1').run()
      return
    }
    // Do not overwrite a clean snapshot with a state that is waiting for a
    // choice; the earlier snapshot still has the card in hand.
    if (active.state.pending) return
    db.prepare(
      `INSERT INTO tcg_active_battles (id, session_id, data, updated_at) VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, data = excluded.data, updated_at = excluded.updated_at`,
    ).run(active.sessionId, JSON.stringify(active), new Date().toISOString())
  } catch (error) {
    console.log('[tcg] active battle save failed:', error instanceof Error ? error.message : error)
  }
}

function cardMeta(cardId: string): { imageSmall: string | null; rarity: string | null } {
  const row = db.prepare('SELECT image_small AS imageSmall, rarity FROM cards WHERE id = ?').get(cardId) as
    | { imageSmall: string | null; rarity: string | null }
    | undefined
  return row ?? { imageSmall: null, rarity: null }
}

function publicLog(state: BattleState): BattleLogEntry[] {
  return state.log.map((entry) => {
    if (entry.type === 'reveal-hand') {
      if (entry.targetSide === 'opponent') {
        const { cardIds: _cardIds, ...rest } = entry
        return { ...rest, hidden: true }
      }
      return entry
    }
    if (entry.side !== 'opponent') {
      if (entry.type === 'draw-many' && Array.isArray(entry.cardIds)) {
        const { cardIds: _cardIds, ...rest } = entry
        return { ...rest, hidden: true }
      }
      return entry
    }
    if (entry.type === 'draw') {
      const { cardId: _cardId, ...rest } = entry
      return { ...rest, hidden: true }
    }
    if (entry.type === 'draw-many' || entry.type === 'search' || entry.type === 'prize' || entry.type === 'mulligan-bonus') {
      const { cardId: _cardId, cardIds: _cardIds, ...rest } = entry
      return { ...rest, hidden: true }
    }
    if (entry.type === 'setup') {
      const { hand: _hand, ...rest } = entry
      return rest
    }
    return entry
  })
}

function visibleCardIds(state: BattleState, log: BattleLogEntry[]): Set<string> {
  const ids = new Set<string>()
  const add = (value: unknown) => {
    if (typeof value === 'string' && value) ids.add(value)
  }
  const addPokemon = (pokemon: BattlePokemon | null) => {
    if (!pokemon) return
    add(pokemon.cardId)
    for (const energy of pokemon.energy) add(energy)
    for (const tool of pokemon.tools) add(tool)
    for (const under of pokemon.under) add(under)
  }
  for (const side of ['player', 'opponent'] as const) {
    const player = state.players[side]
    addPokemon(player.active)
    for (const pokemon of player.bench) addPokemon(pokemon)
    if (side === 'player') for (const id of player.hand) add(id)
    for (const id of player.discard) add(id)
  }
  if (state.stadium) add(state.stadium.cardId)
  if (state.pending) {
    for (const option of state.pending.options) add(option.cardId)
  }
  for (const entry of log) {
    add(entry.cardId)
    add(entry.attackerId)
    add(entry.defenderId)
    add(entry.knockout)
    add(entry.fromCardId)
    add(entry.toCardId)
    add(entry.target)
    add(entry.active)
    add(entry.energyId)
    add(entry.supporter)
  }
  return ids
}

function publicView(battle: ActiveBattle): PublicBattleView {
  const state = battle.state
  const log = publicLog(state)
  const cards: Record<string, PublicBattleCard> = {}
  for (const id of visibleCardIds(state, log)) {
    const card = loadBattleCard(id)
    if (card) cards[id] = { ...card, ...cardMeta(id) }
  }
  const sideView = (side: BattleSide): PublicBattleSide => {
    const player = state.players[side]
    const copy = (pokemon: BattlePokemon): BattlePokemon => ({
      ...pokemon,
      energy: [...pokemon.energy],
      tools: [...pokemon.tools],
      under: [...pokemon.under],
      status: { ...pokemon.status },
    })
    return {
      active: player.active ? copy(player.active) : null,
      bench: player.bench.map(copy),
      hand: side === 'player' ? [...player.hand] : [],
      handCount: player.hand.length,
      deckCount: player.deck.length,
      discard: [...player.discard],
      prizesRemaining: player.prizes.length,
    }
  }
  return {
    sessionId: battle.sessionId,
    turn: state.turn,
    current: state.current,
    setup: state.setup
      ? {
          phase: state.setup.phase,
          startingSide: state.setup.startingSide,
          coin: state.setup.coin ? { ...state.setup.coin } : null,
        }
      : null,
    flags: { ...state.flags, abilityUsed: [...state.flags.abilityUsed] },
    stadium: state.stadium ? { ...state.stadium } : null,
    player: sideView('player'),
    opponent: sideView('opponent'),
    cards,
    log,
    pending: state.pending
      ? {
          id: state.pending.id,
          side: state.pending.side,
          source: state.pending.source,
          prompt: state.pending.prompt,
          options: state.pending.options,
        }
      : null,
    finished: state.finished,
    winner: state.winner,
    savedBattleId: battle.savedBattleId,
    deckId: battle.deckId,
    deckName: battle.deckName,
    opponentName: battle.opponentName,
    opponentAvatar: battle.opponentAvatar,
    mode: battle.mode,
    opponentTier: battle.opponentTier,
    seasonKey: battle.seasonKey,
    ratingBefore: battle.ratingBefore,
    ratingAfter: battle.ratingAfter,
    ratingDelta: battle.ratingDelta,
    divisionBefore: battle.divisionBefore,
    divisionAfter: battle.divisionAfter,
    tournamentId: battle.tournamentId,
    tournamentRound: battle.tournamentRound,
    eventId: battle.eventId,
    eventTitle: battle.eventTitle,
    eventRewardLabel: battle.eventRewardLabel,
    eventRewardGranted: battle.eventRewardGranted,
  }
}

function finishBattle(battle: ActiveBattle): void {
  if (battle.savedBattleId != null) return
  const result = battleResult(battle.state)
  const won = result.winner === 'player'
  const turns = `${result.turns} turn${result.turns === 1 ? '' : 's'}`
  if (battle.mode === 'ranked' && battle.seasonKey) {
    const outcome = applyRankedResult(battle.seasonKey, won)
    battle.ratingBefore = outcome.before
    battle.ratingAfter = outcome.after
    battle.ratingDelta = outcome.delta
    battle.divisionBefore = outcome.divisionBefore.name
    battle.divisionAfter = outcome.divisionAfter.name
    battle.savedBattleId = saveBattleResult(result, {
      mode: 'ranked',
      opponentTier: battle.opponentTier,
      opponentName: battle.opponentName,
      seasonKey: battle.seasonKey,
      ratingBefore: outcome.before,
      ratingAfter: outcome.after,
      ratingDelta: outcome.delta,
    })
    const change = `${outcome.before} → ${outcome.after} (${outcome.delta >= 0 ? '+' : ''}${outcome.delta})`
    const division =
      outcome.divisionBefore.id !== outcome.divisionAfter.id ? ` ${outcome.divisionAfter.name} division.` : ''
    logActivity(
      'tcg_battle',
      `Ranked TCG Battle — ${won ? 'you won' : 'you lost'} with ${battle.deckName} vs ${battle.opponentName} in ${turns}. Rating ${change}.${division}`,
      0,
      '#/tcg',
    )
  } else if (battle.mode === 'tournament' && battle.tournamentId != null && battle.tournamentRound != null) {
    const outcome = recordTournamentResult(battle.tournamentId, battle.tournamentRound, won)
    battle.savedBattleId = saveBattleResult(result, {
      mode: 'tournament',
      opponentTier: battle.opponentTier,
      opponentName: battle.opponentName,
      tournamentId: battle.tournamentId,
      tournamentRound: battle.tournamentRound,
    })
    if (outcome.ok) {
      if (outcome.champion) {
        logActivity(
          'tcg_tournament',
          `TCG Tournament — champion of the ${outcome.title}! Prize: 1× ${outcome.prizeName} added to sealed stock.`,
          0,
          '#/tcg/tournament',
        )
      } else if (outcome.eliminated) {
        logActivity(
          'tcg_tournament',
          `TCG Tournament — knocked out in the ${outcome.roundLabel} vs ${outcome.opponentName}${outcome.expired ? ' (round timer expired)' : ''}.`,
          0,
          '#/tcg/tournament',
        )
      } else {
        logActivity(
          'tcg_tournament',
          `TCG Tournament — won the ${outcome.roundLabel} vs ${outcome.opponentName}. Next: ${outcome.nextRoundLabel ?? 'Final'}.`,
          0,
          '#/tcg/tournament',
        )
      }
    } else {
      logActivity(
        'tcg_tournament',
        `TCG Tournament — result could not be recorded: ${outcome.error}`,
        0,
        '#/tcg/tournament',
      )
    }
  } else if (battle.mode === 'event' && battle.eventId && battle.eventWeekKey) {
    let granted: { kind: 'cash' | 'pack'; label: string; amount?: number } | null = null
    let failure: string | null = null
    if (won) {
      const outcome = completeEvent(battle.eventWeekKey, battle.eventId)
      if (outcome.ok) {
        granted = outcome.reward
        battle.eventRewardGranted = true
        battle.eventRewardLabel = outcome.reward.label
      } else {
        failure = outcome.error
      }
    }
    battle.savedBattleId = saveBattleResult(result, {
      mode: 'event',
      opponentTier: battle.opponentTier,
      opponentName: battle.opponentName,
    })
    if (won && granted) {
      logActivity(
        'tcg_event',
        `TCG Event — cleared ${battle.eventTitle} vs ${battle.opponentName} in ${turns}! Reward: ${granted.label}.`,
        granted.kind === 'cash' ? granted.amount ?? 0 : 0,
        '#/tcg/events',
      )
    } else if (!won) {
      logActivity(
        'tcg_event',
        `TCG Event — lost ${battle.eventTitle} vs ${battle.opponentName} in ${turns}. You can retry this week.`,
        0,
        '#/tcg/events',
      )
    } else {
      logActivity(
        'tcg_event',
        `TCG Event — won ${battle.eventTitle} vs ${battle.opponentName}, but the reward could not be granted: ${failure ?? 'unknown error'}.`,
        0,
        '#/tcg/events',
      )
    }
  } else {
    battle.savedBattleId = saveBattleResult(result, {
      mode: 'casual',
      opponentTier: battle.opponentTier,
      opponentName: battle.opponentName,
    })
    logActivity(
      'tcg_battle',
      `TCG Battle — ${won ? 'you won' : 'you lost'} with ${battle.deckName} vs ${battle.opponentName} in ${turns}.`,
      0,
      '#/tcg',
    )
  }
  try {
    achievementsTick(undefined, true)
  } catch (error) {
    console.log('[tcg] achievement check failed:', error instanceof Error ? error.message : error)
  }
}

export function getActiveBattle(): PublicBattleView | null {
  ensureActiveLoaded()
  return active ? publicView(active) : null
}

export function clearActiveBattle(): { ok: true } {
  ensureActiveLoaded()
  if (active && active.mode === 'tournament' && !active.state.finished && active.tournamentId != null && active.tournamentRound != null) {
    const outcome = recordTournamentResult(active.tournamentId, active.tournamentRound, false)
    if (outcome.ok) {
      logActivity(
        'tcg_tournament',
        `TCG Tournament — conceded the ${outcome.roundLabel} vs ${outcome.opponentName}.`,
        0,
        '#/tcg/tournament',
      )
    }
  }
  active = null
  persistActive()
  return { ok: true }
}

export function startBattle(
  deckId: number,
  mode: 'casual' | 'ranked' = 'casual',
): { ok: true; battle: PublicBattleView } | { ok: false; error: string } {
  ensureActiveLoaded()
  if (active && !active.state.finished) return { ok: false, error: 'Finish your current TCG battle first.' }
  const starter = deckId === 0
  const deck = starter ? null : getDeck(deckId)
  if (!starter && !deck) return { ok: false, error: 'Deck not found.' }
  const validation = deck ? validateDeck(deck.cards, deck.format) : { ok: true, reasons: [], count: 60, format: 'unlimited' as const }
  if (!validation.ok) return { ok: false, error: `Deck is not legal: ${validation.reasons.join('; ')}` }
  try {
    const ranked = mode === 'ranked' ? currentRankedMatch() : null
    const casual = mode === 'casual'
      ? CASUAL_OPPONENTS[Math.min(CASUAL_OPPONENTS.length - 1, Math.floor(Math.random() * CASUAL_OPPONENTS.length))]
      : null
    const opponent = ranked ? ranked.tier : casual
    // Gold+ ranked tiers pilot a rotating real Limitless TCG tournament deck;
    // Bronze/Silver keep the fixed Rookie deck for onboarding.
    const rankedDeck = ranked && ranked.tier.id !== 'rookie'
      ? limitlessDeckForRotation(`${ranked.season.key}:${ranked.tier.id}`)?.deck
      : null
    const opponentDeck = rankedDeck ?? (opponent ? opponent.deck : CASUAL_OPPONENT_DECK)
    const state = starter
      ? createBattle({ seed: randomUUID(), playerDeck: STARTER_DECK_CARDS, opponentDeck, format: 'unlimited', manualSetup: true })
      : createBattleFromDeck(deckId, opponentDeck, randomUUID(), true)
    active = {
      sessionId: randomUUID(),
      state,
      deckId: starter ? 0 : (deck?.id ?? deckId),
      deckName: starter ? STARTER_DECK_NAME : (deck?.name ?? 'Deck'),
      savedBattleId: null,
      mode,
      opponentName: opponent ? opponent.name : OPPONENT_NAME,
      opponentAvatar: opponent ? opponent.avatar : OPPONENT_AVATAR,
      opponentTier: opponent ? opponent.id : null,
      seasonKey: ranked ? ranked.season.key : null,
      ratingBefore: ranked ? ranked.rating : null,
      ratingAfter: null,
      ratingDelta: null,
      divisionBefore: ranked ? ranked.division.name : null,
      divisionAfter: null,
      tournamentId: null,
      tournamentRound: null,
      eventId: null,
      eventTitle: null,
      eventWeekKey: null,
      eventRewardLabel: null,
      eventRewardGranted: false,
    }
    persistActive()
    return { ok: true, battle: publicView(active) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not start the battle.' }
  }
}

/** Start a weekly TCG event duel against its AI opponent. */
export function startEventBattle(
  deckId: number,
  eventId: string,
): { ok: true; battle: PublicBattleView } | { ok: false; error: string } {
  ensureActiveLoaded()
  if (active && !active.state.finished) return { ok: false, error: 'Finish your current TCG battle first.' }
  const deck = getDeck(deckId)
  if (!deck) return { ok: false, error: 'Deck not found.' }
  const validation = validateDeck(deck.cards, deck.format)
  if (!validation.ok) return { ok: false, error: `Deck is not legal: ${validation.reasons.join('; ')}` }
  const setup = eventBattleSetup(eventId)
  if (!setup.ok) return setup
  try {
    const state = createBattleFromDeck(deckId, setup.opponent.deck, randomUUID(), true)
    active = {
      sessionId: randomUUID(),
      state,
      deckId: deck.id,
      deckName: deck.name,
      savedBattleId: null,
      mode: 'event',
      opponentName: setup.opponent.name,
      opponentAvatar: setup.opponent.avatar,
      opponentTier: setup.opponent.id,
      seasonKey: null,
      ratingBefore: null,
      ratingAfter: null,
      ratingDelta: null,
      divisionBefore: null,
      divisionAfter: null,
      tournamentId: null,
      tournamentRound: null,
      eventId: setup.event.id,
      eventTitle: setup.event.title,
      eventWeekKey: setup.weekKey,
      eventRewardLabel: setup.reward.label,
      eventRewardGranted: false,
    }
    persistActive()
    return { ok: true, battle: publicView(active) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not start the event battle.' }
  }
}

/** Start the player's next TCG tournament round with the locked deck snapshot. */
export function startTournamentBattle(): { ok: true; battle: PublicBattleView } | { ok: false; error: string } {
  ensureActiveLoaded()
  if (active && !active.state.finished) return { ok: false, error: 'Finish your current TCG battle first.' }
  const setup = getTournamentBattleSetup()
  if (!setup.ok) return setup
  try {
    const state = createBattle({
      seed: randomUUID(),
      playerDeck: setup.deckCards,
      opponentDeck: setup.opponent.deck,
      format: setup.format,
      manualSetup: true,
    })
    active = {
      sessionId: randomUUID(),
      state,
      deckId: setup.deckId ?? 0,
      deckName: setup.deckName,
      savedBattleId: null,
      mode: 'tournament',
      opponentName: setup.opponent.name,
      opponentAvatar: setup.opponent.avatar,
      opponentTier: setup.opponent.id,
      seasonKey: null,
      ratingBefore: null,
      ratingAfter: null,
      ratingDelta: null,
      divisionBefore: null,
      divisionAfter: null,
      tournamentId: setup.tournamentId,
      tournamentRound: setup.round,
      eventId: null,
      eventTitle: null,
      eventWeekKey: null,
      eventRewardLabel: null,
      eventRewardGranted: false,
    }
    persistActive()
    return { ok: true, battle: publicView(active) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not start the tournament battle.' }
  }
}

function isTarget(value: unknown): value is BattleTarget {
  if (!value || typeof value !== 'object') return false
  const target = value as Record<string, unknown>
  if (target.zone === 'active') return true
  if (target.zone === 'bench') {
    // Area Zero Underdepths can expand a Bench to 8 Pokémon (slots 0 to 7).
    return typeof target.index === 'number' && Number.isInteger(target.index) && target.index >= 0 && target.index < 8
  }
  return false
}

function isHandIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isBattleAction(value: unknown): value is BattleAction {
  if (!value || typeof value !== 'object') return false
  const action = value as Record<string, unknown>
  if (action.type === 'pass' || action.type === 'use-stadium' || action.type === 'setup-ready') return true
  if (action.type === 'setup-first') return typeof action.yes === 'boolean'
  if (action.type === 'setup-active' || action.type === 'setup-bench') return isHandIndex(action.handIndex)
  if (action.type === 'attach') {
    return isHandIndex(action.handIndex) && (action.target === undefined || isTarget(action.target))
  }
  if (action.type === 'play-basic') return isHandIndex(action.handIndex)
  if (action.type === 'evolve') return isHandIndex(action.handIndex) && isTarget(action.target)
  if (action.type === 'retreat') {
    return typeof action.benchIndex === 'number' && Number.isInteger(action.benchIndex) && action.benchIndex >= 0
  }
  if (action.type === 'play-trainer') {
    return isHandIndex(action.handIndex) && (action.target === undefined || isTarget(action.target)) &&
      (action.choice === undefined || typeof action.choice === 'string')
  }
  if (action.type === 'use-ability') {
    return isTarget(action.target) && (action.abilityIndex === undefined || isHandIndex(action.abilityIndex))
  }
  if (action.type === 'attack') {
    return typeof action.attackIndex === 'number' && Number.isInteger(action.attackIndex) && action.attackIndex >= 0 &&
      (action.target === undefined || isTarget(action.target)) &&
      (action.choice === undefined || typeof action.choice === 'string')
  }
  if (action.type === 'choose') return typeof action.optionId === 'string' && action.optionId.length > 0
  return false
}

function applyAiAction(battle: ActiveBattle): void {
  try {
    applyAction(battle.state, chooseAiAction(aiView(battle.state, 'opponent')))
  } catch (error) {
    battle.state.log.push({
      turn: battle.state.turn,
      side: 'opponent',
      type: 'ai-skip',
      reason: error instanceof Error ? error.message : String(error),
    })
    applyAction(battle.state, { type: 'pass' })
  }
}

export function act(
  action: unknown,
  options?: { autoAi?: boolean },
): { ok: true; battle: PublicBattleView } | { ok: false; error: string } {
  ensureActiveLoaded()
  if (!active) return { ok: false, error: 'No active battle.' }
  if (active.state.finished) return { ok: false, error: 'This battle is already finished.' }
  if (!isBattleAction(action)) return { ok: false, error: 'Invalid battle action.' }
  const answeringChoice = active.state.pending?.side === 'player' && action.type === 'choose'
  if (active.state.current !== 'player' && !answeringChoice) return { ok: false, error: 'It is not your turn.' }
  try {
    applyAction(active.state, action)
    if (options?.autoAi !== false) {
      let guard = 0
      while (!active.state.finished && !active.state.pending && (active.state.current as BattleSide) === 'opponent') {
        if (++guard > 1000) throw new Error('opponent turn did not finish')
        applyAiAction(active)
      }
    }
    if (active.state.finished) finishBattle(active)
    persistActive()
    return { ok: true, battle: publicView(active) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Battle action failed.' }
  }
}

/** Resolve one opponent action so the browser can show the AI turn step by step. */
export function aiStep(): { ok: true; battle: PublicBattleView } | { ok: false; error: string } {
  ensureActiveLoaded()
  if (!active) return { ok: false, error: 'No active battle.' }
  if (active.state.finished) return { ok: false, error: 'This battle is already finished.' }
  if (active.state.setup) return { ok: false, error: 'Finish setup first.' }
  if (active.state.pending) return { ok: false, error: 'A choice is waiting.' }
  if (active.state.current !== 'opponent') return { ok: false, error: "It is not your opponent's turn." }
  try {
    applyAiAction(active)
    if (active.state.finished) finishBattle(active)
    persistActive()
    return { ok: true, battle: publicView(active) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Opponent action failed.' }
  }
}

export function battleHistory(limit = 20): BattleHistoryRow[] {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit) || 20))
  return db
    .prepare(
      `SELECT id, winner, turns, format, created_at AS createdAt,
              COALESCE(mode, 'casual') AS mode, opponent_tier AS opponentTier,
              opponent_name AS opponentName, season_key AS seasonKey,
              rating_delta AS ratingDelta, rating_after AS ratingAfter,
              tournament_id AS tournamentId, tournament_round AS tournamentRound
       FROM tcg_battles
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(safeLimit) as BattleHistoryRow[]
}
