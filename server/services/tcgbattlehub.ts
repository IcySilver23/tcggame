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
import { applyRankedResult, currentRankedMatch } from './tcgranked'
import { createBattleFromDeck, getDeck, validateDeck } from './tcgdecks'
import { getTournamentBattleSetup, recordTournamentResult } from './tcgtournaments'
import {
  aiView,
  applyAction,
  battleResult,
  chooseAiAction,
  createBattle,
  loadBattleCard,
  saveBattleResult,
  type ActivePokemon,
  type BattleAction,
  type BattleCard,
  type BattleLogEntry,
  type BattleSide,
  type BattleState,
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

export type BattleMode = 'casual' | 'ranked' | 'tournament'

export type PublicBattleCard = BattleCard & {
  imageSmall: string | null
  rarity: string | null
}

export type PublicBattleSide = {
  active: ActivePokemon | null
  hand: string[]
  handCount: number
  deckCount: number
  discard: string[]
}

export type PublicBattleView = {
  sessionId: string
  turn: number
  current: BattleSide
  flags: TurnFlags
  player: PublicBattleSide
  opponent: PublicBattleSide
  cards: Record<string, PublicBattleCard>
  log: BattleLogEntry[]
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
}

let active: ActiveBattle | null = null

function cardMeta(cardId: string): { imageSmall: string | null; rarity: string | null } {
  const row = db.prepare('SELECT image_small AS imageSmall, rarity FROM cards WHERE id = ?').get(cardId) as
    | { imageSmall: string | null; rarity: string | null }
    | undefined
  return row ?? { imageSmall: null, rarity: null }
}

function publicLog(state: BattleState): BattleLogEntry[] {
  return state.log.map((entry) => {
    if (entry.side !== 'opponent') return entry
    if (entry.type === 'draw') {
      const { cardId: _cardId, ...rest } = entry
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
  for (const side of ['player', 'opponent'] as const) {
    const player = state.players[side]
    if (player.active) {
      add(player.active.cardId)
      for (const energy of player.active.energy) add(energy)
    }
    if (side === 'player') for (const id of player.hand) add(id)
    for (const id of player.discard) add(id)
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
    return {
      active: player.active ? { ...player.active, energy: [...player.active.energy] } : null,
      hand: side === 'player' ? [...player.hand] : [],
      handCount: player.hand.length,
      deckCount: player.deck.length,
      discard: [...player.discard],
    }
  }
  return {
    sessionId: battle.sessionId,
    turn: state.turn,
    current: state.current,
    flags: { ...state.flags },
    player: sideView('player'),
    opponent: sideView('opponent'),
    cards,
    log,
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
      '#/battles/tcg',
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
          '#/battles/tcg-tournament',
        )
      } else if (outcome.eliminated) {
        logActivity(
          'tcg_tournament',
          `TCG Tournament — knocked out in the ${outcome.roundLabel} vs ${outcome.opponentName}${outcome.expired ? ' (round timer expired)' : ''}.`,
          0,
          '#/battles/tcg-tournament',
        )
      } else {
        logActivity(
          'tcg_tournament',
          `TCG Tournament — won the ${outcome.roundLabel} vs ${outcome.opponentName}. Next: ${outcome.nextRoundLabel ?? 'Final'}.`,
          0,
          '#/battles/tcg-tournament',
        )
      }
    } else {
      logActivity(
        'tcg_tournament',
        `TCG Tournament — result could not be recorded: ${outcome.error}`,
        0,
        '#/battles/tcg-tournament',
      )
    }
  } else {
    battle.savedBattleId = saveBattleResult(result, { mode: 'casual', opponentName: battle.opponentName })
    logActivity(
      'tcg_battle',
      `TCG Battle — ${won ? 'you won' : 'you lost'} with ${battle.deckName} vs ${battle.opponentName} in ${turns}.`,
      0,
      '#/battles/tcg',
    )
  }
  try {
    achievementsTick(undefined, true)
  } catch (error) {
    console.log('[tcg] achievement check failed:', error instanceof Error ? error.message : error)
  }
}

export function getActiveBattle(): PublicBattleView | null {
  return active ? publicView(active) : null
}

export function clearActiveBattle(): { ok: true } {
  if (active && active.mode === 'tournament' && !active.state.finished && active.tournamentId != null && active.tournamentRound != null) {
    const outcome = recordTournamentResult(active.tournamentId, active.tournamentRound, false)
    if (outcome.ok) {
      logActivity(
        'tcg_tournament',
        `TCG Tournament — conceded the ${outcome.roundLabel} vs ${outcome.opponentName}.`,
        0,
        '#/battles/tcg-tournament',
      )
    }
  }
  active = null
  return { ok: true }
}

export function startBattle(
  deckId: number,
  mode: 'casual' | 'ranked' = 'casual',
): { ok: true; battle: PublicBattleView } | { ok: false; error: string } {
  if (active && !active.state.finished) return { ok: false, error: 'Finish your current TCG battle first.' }
  const deck = getDeck(deckId)
  if (!deck) return { ok: false, error: 'Deck not found.' }
  const validation = validateDeck(deck.cards, deck.format)
  if (!validation.ok) return { ok: false, error: `Deck is not legal: ${validation.reasons.join('; ')}` }
  try {
    const ranked = mode === 'ranked' ? currentRankedMatch() : null
    const tier = ranked ? ranked.tier : null
    const opponentDeck = tier ? tier.deck : CASUAL_OPPONENT_DECK
    const state = createBattleFromDeck(deckId, opponentDeck, randomUUID())
    active = {
      sessionId: randomUUID(),
      state,
      deckId: deck.id,
      deckName: deck.name,
      savedBattleId: null,
      mode,
      opponentName: tier ? tier.name : OPPONENT_NAME,
      opponentAvatar: tier ? tier.avatar : OPPONENT_AVATAR,
      opponentTier: tier ? tier.id : null,
      seasonKey: ranked ? ranked.season.key : null,
      ratingBefore: ranked ? ranked.rating : null,
      ratingAfter: null,
      ratingDelta: null,
      divisionBefore: ranked ? ranked.division.name : null,
      divisionAfter: null,
      tournamentId: null,
      tournamentRound: null,
    }
    return { ok: true, battle: publicView(active) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not start the battle.' }
  }
}

/** Start the player's next TCG tournament round with the locked deck snapshot. */
export function startTournamentBattle(): { ok: true; battle: PublicBattleView } | { ok: false; error: string } {
  if (active && !active.state.finished) return { ok: false, error: 'Finish your current TCG battle first.' }
  const setup = getTournamentBattleSetup()
  if (!setup.ok) return setup
  try {
    const state = createBattle({
      seed: randomUUID(),
      playerDeck: setup.deckCards,
      opponentDeck: setup.opponent.deck,
      format: setup.format,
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
    }
    return { ok: true, battle: publicView(active) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not start the tournament battle.' }
  }
}

function isBattleAction(value: unknown): value is BattleAction {
  if (!value || typeof value !== 'object') return false
  const action = value as Record<string, unknown>
  if (action.type === 'pass') return true
  if (action.type === 'attach' || action.type === 'retreat') {
    return typeof action.handIndex === 'number' && Number.isInteger(action.handIndex) && action.handIndex >= 0
  }
  if (action.type === 'attack') {
    return typeof action.attackIndex === 'number' && Number.isInteger(action.attackIndex) && action.attackIndex >= 0
  }
  return false
}

export function act(action: unknown): { ok: true; battle: PublicBattleView } | { ok: false; error: string } {
  if (!active) return { ok: false, error: 'No active battle.' }
  if (active.state.finished) return { ok: false, error: 'This battle is already finished.' }
  if (active.state.current !== 'player') return { ok: false, error: 'It is not your turn.' }
  if (!isBattleAction(action)) return { ok: false, error: 'Invalid battle action.' }
  try {
    applyAction(active.state, action)
    let guard = 0
    while (!active.state.finished && (active.state.current as BattleSide) === 'opponent') {
      if (++guard > 1000) throw new Error('opponent turn did not finish')
      applyAction(active.state, chooseAiAction(aiView(active.state, 'opponent')))
    }
    if (active.state.finished) finishBattle(active)
    return { ok: true, battle: publicView(active) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Battle action failed.' }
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
