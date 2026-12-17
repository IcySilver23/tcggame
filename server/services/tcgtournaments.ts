// TCG tournaments (PLAYABLE-TCG-ROADMAP.md, Slice 5).
//
// A separate single-elimination card-battle bracket. The pack-rip tournaments
// table is never touched here: a TCG bracket stores its own locked deck,
// round timer, bracket and prize. Entry is cash; the prize is an existing
// Pack Shop product added to sealed stock, never an exclusive card.
import { randomUUID } from 'node:crypto'
import { db, nowIso, logActivity } from '../lib/db'
import type { TcgFormat } from './tcgcombat'
import { autoBattle } from './tcgbattle'
import { getDeck, validateDeck } from './tcgdecks'
import { RANKED_AI_TIERS } from './tcgranked'
import * as schedule from './schedule'

export const TCG_TOURNAMENT_ROUND_MS = 30 * 60 * 1000
const PLAYER_ID = '__you__'

export type TcgTournamentOpponent = {
  id: string
  name: string
  avatar: string
  deck: string[]
}

// Seven opponents for the 8-player bracket. The three ranked AI decks are
// reused so every opponent is a legal 60-card deck built from real sv1 cards.
export const TCG_TOURNAMENT_OPPONENTS: TcgTournamentOpponent[] = [
  { id: 'rookie', name: 'Rookie AI', avatar: '🧢', deck: RANKED_AI_TIERS[0].deck },
  { id: 'veteran', name: 'Veteran AI', avatar: '🎓', deck: RANKED_AI_TIERS[1].deck },
  { id: 'champion', name: 'Champion AI', avatar: '👑', deck: RANKED_AI_TIERS[2].deck },
  { id: 'ace', name: 'League Ace', avatar: '⭐', deck: RANKED_AI_TIERS[1].deck },
  { id: 'scout', name: 'Talent Scout', avatar: '🔎', deck: RANKED_AI_TIERS[0].deck },
  { id: 'rival', name: 'Rival Trainer', avatar: '🧢', deck: RANKED_AI_TIERS[0].deck },
  { id: 'master', name: 'Tournament Master', avatar: '🏆', deck: RANKED_AI_TIERS[2].deck },
]

type FormatDef = {
  size: 4 | 8
  title: string
  entry: number
  prizeProductId: string
  rounds: string[]
  window: 'night' | 'championship'
  windowLabel: string
}

const FORMATS: Record<number, FormatDef> = {
  4: {
    size: 4,
    title: 'TCG Night',
    entry: 10,
    prizeProductId: 'sv1-bundle',
    rounds: ['Semifinal', 'Final'],
    window: 'night',
    windowLabel: 'Thursday 20:00 UTC',
  },
  8: {
    size: 8,
    title: 'TCG Championship',
    entry: 20,
    prizeProductId: 'sv1-etb',
    rounds: ['Quarterfinal', 'Semifinal', 'Final'],
    window: 'championship',
    windowLabel: 'Saturday 19:00 UTC',
  },
}

export type TcgBracketSlot = { a: string | null; b: string | null; winner: string | null }
export type TcgBracket = TcgBracketSlot[][]

export type TcgTournamentFormatInfo = {
  size: number
  title: string
  entry: number
  prizeProductId: string
  prizeName: string
  rounds: string[]
  window: 'night' | 'championship'
  windowLabel: string
  windowOpen: boolean
}

export type TcgTournamentLast = {
  id: number
  size: number
  title: string
  status: 'won' | 'eliminated' | 'abandoned'
  deckName: string
  prizeName: string
  prizeGranted: boolean
  roundLabel: string
  finishedAt: string | null
}

type TcgTournamentBase = {
  serverNow: string
  opponents: { id: string; name: string; avatar: string }[]
  formats: TcgTournamentFormatInfo[]
  last: TcgTournamentLast | null
}

export type TcgTournamentStatus =
  | (TcgTournamentBase & { active: false })
  | (TcgTournamentBase & {
      active: true
      id: number
      size: number
      title: string
      entry: number
      round: number
      roundLabel: string
      rounds: string[]
      bracket: TcgBracket
      deckName: string
      deckId: number | null
      prizeProductId: string
      prizeName: string
      roundDeadline: string
      roundStartedAt: string
      nextOpponent: { id: string; name: string; avatar: string } | null
    })

export type JoinTcgTournamentResult =
  | { ok: true; title: string; size: number; entry: number; prizeName: string }
  | { ok: false; error: string }

export type TcgTournamentBattleSetup =
  | {
      ok: true
      tournamentId: number
      round: number
      roundLabel: string
      title: string
      deckId: number | null
      deckName: string
      deckCards: string[]
      format: TcgFormat
      opponent: TcgTournamentOpponent
    }
  | { ok: false; error: string }

export type TcgTournamentOutcome =
  | {
      ok: true
      title: string
      roundLabel: string
      nextRoundLabel: string | null
      opponentName: string
      champion: boolean
      eliminated: boolean
      expired: boolean
      prizeProductId: string
      prizeName: string
      prizeGranted: boolean
      bracket: TcgBracket
    }
  | { ok: false; error: string }

type TcgTournamentRow = {
  id: number
  size: number
  entry: number
  deck_id: number | null
  deck_name: string
  deck_cards: string
  format: string
  round: number
  bracket: string
  status: string
  prize_product_id: string
  prize_granted: number
  round_started_at: string
  round_deadline: string | null
  created_at: string
  finished_at: string | null
}

function productName(productId: string): string {
  const row = db.prepare('SELECT name FROM pack_products WHERE id = ?').get(productId) as { name: string } | undefined
  return row?.name ?? productId
}

function titleFor(size: number): string {
  return FORMATS[size]?.title ?? 'TCG Tournament'
}

function roundLabelFor(size: number, round: number): string {
  return FORMATS[size]?.rounds[round] ?? 'Final'
}

function opponentById(id: string | null): TcgTournamentOpponent | null {
  return TCG_TOURNAMENT_OPPONENTS.find((opponent) => opponent.id === id) ?? null
}

function parseBracket(value: string): TcgBracket {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? (parsed as TcgBracket) : []
  } catch {
    return []
  }
}

function parseCards(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function makeBracket(size: number): TcgBracket {
  const firstCount = size / 2
  const first: TcgBracketSlot[] = Array.from({ length: firstCount }, () => ({ a: null, b: null, winner: null }))
  first[0].a = PLAYER_ID
  let opp = 0
  for (let i = 0; i < first.length; i++) {
    if (i === 0) {
      first[i].b = TCG_TOURNAMENT_OPPONENTS[opp++].id
    } else {
      first[i].a = TCG_TOURNAMENT_OPPONENTS[opp++].id
      first[i].b = TCG_TOURNAMENT_OPPONENTS[opp++].id
    }
  }
  const rounds: TcgBracket = [first]
  let count = firstCount / 2
  while (count >= 1) {
    rounds.push(Array.from({ length: count }, () => ({ a: null, b: null, winner: null })))
    count = Math.floor(count / 2)
  }
  return rounds
}

function simulateNpcMatch(aId: string, bId: string): string {
  const a = opponentById(aId)
  const b = opponentById(bId)
  if (!a || !b) return aId
  try {
    const { result } = autoBattle({ seed: randomUUID(), playerDeck: a.deck, opponentDeck: b.deck, format: 'expanded' })
    return result.winner === 'player' ? aId : bId
  } catch (error) {
    console.log('[tcg-tournament] NPC match failed:', error instanceof Error ? error.message : error)
    return aId
  }
}

function seedNextRound(bracket: TcgBracket, round: number): void {
  const slots = bracket[round] ?? []
  const next = bracket[round + 1] ?? []
  for (let i = 0; i < slots.length; i += 2) {
    const target = next[Math.floor(i / 2)]
    if (!target) continue
    target.a = slots[i]?.winner ?? null
    target.b = slots[i + 1]?.winner ?? null
  }
}

function expireIfNeeded(row: TcgTournamentRow): TcgTournamentRow {
  if (row.status !== 'active' || !row.round_deadline) return row
  if (Date.parse(row.round_deadline) > schedule.nowMs()) return row
  const stamp = nowIso()
  db.prepare(`UPDATE tcg_tournaments SET status = 'eliminated', round_deadline = NULL, finished_at = ? WHERE id = ?`).run(
    stamp,
    row.id,
  )
  logActivity(
    'tcg_tournament',
    `TCG Tournament — round timer expired in ${roundLabelFor(row.size, row.round)}; eliminated.`,
    0,
    '#/tcg/tournament',
  )
  return { ...row, status: 'eliminated', round_deadline: null, finished_at: stamp }
}

function lastSummary(): TcgTournamentLast | null {
  const row = db
    .prepare(`SELECT * FROM tcg_tournaments WHERE status != 'active' ORDER BY id DESC LIMIT 1`)
    .get() as TcgTournamentRow | undefined
  if (!row) return null
  return {
    id: row.id,
    size: row.size,
    title: titleFor(row.size),
    status: row.status as TcgTournamentLast['status'],
    deckName: row.deck_name,
    prizeName: productName(row.prize_product_id),
    prizeGranted: row.prize_granted === 1,
    roundLabel: roundLabelFor(row.size, row.round),
    finishedAt: row.finished_at,
  }
}

function formatInfos(): TcgTournamentFormatInfo[] {
  const window = schedule.tcgTournamentAllowed()
  return [FORMATS[4], FORMATS[8]].map((format) => ({
    size: format.size,
    title: format.title,
    entry: format.entry,
    prizeProductId: format.prizeProductId,
    prizeName: productName(format.prizeProductId),
    rounds: format.rounds,
    window: format.window,
    windowLabel: format.windowLabel,
    windowOpen: window === format.window,
  }))
}

function nextOpponentFor(row: TcgTournamentRow, bracket: TcgBracket): { id: string; name: string; avatar: string } | null {
  const slot = (bracket[row.round] ?? []).find((entry) => entry.a === PLAYER_ID || entry.b === PLAYER_ID)
  if (!slot) return null
  const opponent = opponentById(slot.a === PLAYER_ID ? slot.b : slot.a)
  return opponent ? { id: opponent.id, name: opponent.name, avatar: opponent.avatar } : null
}

export function tournamentStatus(): TcgTournamentStatus {
  const base: TcgTournamentBase = {
    serverNow: new Date(schedule.nowMs()).toISOString(),
    opponents: TCG_TOURNAMENT_OPPONENTS.map(({ id, name, avatar }) => ({ id, name, avatar })),
    formats: formatInfos(),
    last: lastSummary(),
  }
  const activeRow = db
    .prepare(`SELECT * FROM tcg_tournaments WHERE status = 'active' ORDER BY id DESC LIMIT 1`)
    .get() as TcgTournamentRow | undefined
  if (!activeRow) return { active: false, ...base }
  const row = expireIfNeeded(activeRow)
  if (row.status !== 'active') return { active: false, ...base, last: lastSummary() }
  const format = FORMATS[row.size]
  const bracket = parseBracket(row.bracket)
  return {
    active: true,
    ...base,
    id: row.id,
    size: row.size,
    title: format.title,
    entry: row.entry,
    round: row.round,
    roundLabel: roundLabelFor(row.size, row.round),
    rounds: format.rounds,
    bracket,
    deckName: row.deck_name,
    deckId: row.deck_id,
    prizeProductId: row.prize_product_id,
    prizeName: productName(row.prize_product_id),
    roundDeadline: row.round_deadline ?? nowIso(),
    roundStartedAt: row.round_started_at,
    nextOpponent: nextOpponentFor(row, bracket),
  }
}

export function joinTournament(size: number, deckId: number): JoinTcgTournamentResult {
  const format = FORMATS[size]
  if (!format) return { ok: false, error: 'Bracket must be 4 or 8 players.' }
  const existing = db
    .prepare(`SELECT * FROM tcg_tournaments WHERE status = 'active' ORDER BY id DESC LIMIT 1`)
    .get() as TcgTournamentRow | undefined
  if (existing && expireIfNeeded(existing).status === 'active') {
    return { ok: false, error: 'Finish your current TCG tournament first.' }
  }
  const window = schedule.tcgTournamentAllowed()
  if (!window) return { ok: false, error: 'No TCG tournament window is open — check the Calendar for TCG nights.' }
  if (window !== format.window) {
    return {
      ok: false,
      error: `This window is for the ${window === 'night' ? 'TCG Night (4-player)' : 'TCG Championship (8-player)'} — the ${format.title} runs ${format.windowLabel}.`,
    }
  }
  const deck = getDeck(deckId)
  if (!deck) return { ok: false, error: 'Choose a saved deck.' }
  const validation = validateDeck(deck.cards, deck.format)
  if (!validation.ok) return { ok: false, error: `Deck is not legal: ${validation.reasons.join('; ')}` }
  const prize = db.prepare('SELECT id FROM pack_products WHERE id = ?').get(format.prizeProductId)
  if (!prize) return { ok: false, error: 'The tournament prize is not in the Pack Shop.' }
  const state = db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }
  if (state.cash < format.entry) return { ok: false, error: `Entry costs $${format.entry.toFixed(2)}.` }

  const stamp = nowIso()
  const deadline = new Date(schedule.nowMs() + TCG_TOURNAMENT_ROUND_MS).toISOString()
  const bracket = makeBracket(format.size)
  db.transaction(() => {
    db.prepare('UPDATE game_state SET cash = cash - ? WHERE id = 1').run(format.entry)
    db.prepare(
      `INSERT INTO tcg_tournaments
         (size, entry, deck_id, deck_name, deck_cards, format, round, bracket, status,
          prize_product_id, round_started_at, round_deadline, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'active', ?, ?, ?, ?)`,
    ).run(
      format.size,
      format.entry,
      deck.id,
      deck.name,
      JSON.stringify(deck.cards),
      deck.format,
      JSON.stringify(bracket),
      format.prizeProductId,
      stamp,
      deadline,
      stamp,
    )
    logActivity(
      'tcg_tournament',
      `Entered the ${format.title} — paid $${format.entry.toFixed(2)}. Deck locked: ${deck.name}.`,
      -format.entry,
      '#/tcg/tournament',
    )
  })()
  return { ok: true, title: format.title, size: format.size, entry: format.entry, prizeName: productName(format.prizeProductId) }
}

export function getTournamentBattleSetup(): TcgTournamentBattleSetup {
  const activeRow = db
    .prepare(`SELECT * FROM tcg_tournaments WHERE status = 'active' ORDER BY id DESC LIMIT 1`)
    .get() as TcgTournamentRow | undefined
  if (!activeRow) return { ok: false, error: 'No active TCG tournament.' }
  const row = expireIfNeeded(activeRow)
  if (row.status !== 'active') return { ok: false, error: 'The round timer expired. You were eliminated.' }
  const format = FORMATS[row.size]
  const bracket = parseBracket(row.bracket)
  const slot = (bracket[row.round] ?? []).find((entry) => entry.a === PLAYER_ID || entry.b === PLAYER_ID)
  if (!slot) return { ok: false, error: 'No match is ready in this round.' }
  const opponent = opponentById(slot.a === PLAYER_ID ? slot.b : slot.a)
  if (!opponent) return { ok: false, error: 'Opponent not found.' }
  return {
    ok: true,
    tournamentId: row.id,
    round: row.round,
    roundLabel: roundLabelFor(row.size, row.round),
    title: format.title,
    deckId: row.deck_id,
    deckName: row.deck_name,
    deckCards: parseCards(row.deck_cards),
    format: row.format === 'standard' ? 'standard' : row.format === 'unlimited' ? 'unlimited' : 'expanded',
    opponent,
  }
}

export function recordTournamentResult(tournamentId: number, round: number, won: boolean): TcgTournamentOutcome {
  const row = db.prepare('SELECT * FROM tcg_tournaments WHERE id = ?').get(tournamentId) as TcgTournamentRow | undefined
  if (!row) return { ok: false, error: 'Tournament not found.' }
  if (row.status !== 'active' || row.round !== round) return { ok: false, error: 'Tournament round is not active.' }
  const format = FORMATS[row.size]
  const expired = row.round_deadline != null && Date.parse(row.round_deadline) <= schedule.nowMs()
  const effectiveWon = won && !expired
  const bracket = parseBracket(row.bracket)
  const slots = bracket[round] ?? []
  const idx = slots.findIndex((slot) => slot.a === PLAYER_ID || slot.b === PLAYER_ID)
  if (idx < 0) return { ok: false, error: 'No player match in this round.' }
  const slot = slots[idx]
  const opponent = opponentById(slot.a === PLAYER_ID ? slot.b : slot.a)
  if (!opponent) return { ok: false, error: 'Opponent not found.' }
  slot.winner = effectiveWon ? PLAYER_ID : opponent.id
  for (const other of slots) {
    if (other.winner) continue
    if (other.a && other.b) other.winner = simulateNpcMatch(other.a, other.b)
  }

  const roundLabel = roundLabelFor(row.size, round)
  const nextRoundLabel = effectiveWon && round + 1 < format.rounds.length ? format.rounds[round + 1] : null
  const stamp = nowIso()
  const prizeName = productName(row.prize_product_id)
  let champion = false
  let eliminated = false
  let prizeGranted = false
  try {
    db.transaction(() => {
      if (effectiveWon) {
        if (round + 1 < bracket.length) {
          seedNextRound(bracket, round)
          const deadline = new Date(schedule.nowMs() + TCG_TOURNAMENT_ROUND_MS).toISOString()
          db.prepare(
            `UPDATE tcg_tournaments SET bracket = ?, round = ?, round_started_at = ?, round_deadline = ? WHERE id = ?`,
          ).run(JSON.stringify(bracket), round + 1, stamp, deadline, row.id)
        } else {
          champion = true
          prizeGranted = true
          db.prepare(
            `UPDATE tcg_tournaments SET bracket = ?, status = 'won', prize_granted = 1, round_deadline = NULL, finished_at = ? WHERE id = ?`,
          ).run(JSON.stringify(bracket), stamp, row.id)
          db.prepare(
            `INSERT INTO sealed_inventory (product_id, quantity, cost, condition, acquired_at)
             VALUES (?, 1, 0, 'fresh', ?)`,
          ).run(row.prize_product_id, stamp)
        }
      } else {
        eliminated = true
        db.prepare(
          `UPDATE tcg_tournaments SET bracket = ?, status = 'eliminated', round_deadline = NULL, finished_at = ? WHERE id = ?`,
        ).run(JSON.stringify(bracket), stamp, row.id)
      }
    })()
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not record the tournament result.' }
  }
  return {
    ok: true,
    title: format.title,
    roundLabel,
    nextRoundLabel,
    opponentName: opponent.name,
    champion,
    eliminated,
    expired,
    prizeProductId: row.prize_product_id,
    prizeName,
    prizeGranted,
    bracket,
  }
}

export function abandonTournament(): { ok: true } | { ok: false; error: string } {
  const activeRow = db
    .prepare(`SELECT * FROM tcg_tournaments WHERE status = 'active' ORDER BY id DESC LIMIT 1`)
    .get() as TcgTournamentRow | undefined
  if (!activeRow) return { ok: false, error: 'No active TCG tournament.' }
  const row = expireIfNeeded(activeRow)
  if (row.status !== 'active') return { ok: false, error: 'The round timer expired. You were eliminated.' }
  db.prepare(`UPDATE tcg_tournaments SET status = 'abandoned', round_deadline = NULL, finished_at = ? WHERE id = ?`).run(
    nowIso(),
    row.id,
  )
  logActivity('tcg_tournament', `Withdrew from the ${titleFor(row.size)}. Entry forfeited.`, 0, '#/tcg/tournament')
  return { ok: true }
}
