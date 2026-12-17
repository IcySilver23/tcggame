// Ranked TCG ladder (PLAYABLE-TCG-ROADMAP.md, Slice 4).
//
// A season is a fixed 28-day block starting on a Monday at 00:00 UTC. Rating,
// record, streak, season best and claimed rewards live in tcg_ranked_seasons,
// one row per season. Ranked battles use AI tiers first; there is no live
// multiplayer in this slice. Rewards are cash or existing Pack Shop products,
// never an exclusive card.
import { db, nowIso, logActivity } from '../lib/db'
import { round2 } from './market'

export const RANKED_SEASON_DAYS = 28
export const RANKED_START_RATING = 1000
export const RANKED_MIN_RATING = 800
export const RANKED_WIN_POINTS = 25
export const RANKED_LOSS_POINTS = 15
export const RANKED_RESET_RULE =
  'Seasons last 28 days. A new season starts every 4 weeks on Monday at 00:00 UTC. Rating resets to 1000 and rewards reset each season.'

const DAY_MS = 24 * 60 * 60 * 1000
// 1970-01-05 was a Monday. Every 28-day block starts on a Monday.
const SEASON_ANCHOR_MS = Date.UTC(1970, 0, 5)

export type RankedDivision = {
  id: string
  name: string
  icon: string
  minRating: number
  nextAt: number | null
}

export type RankedOpponent = {
  id: string
  name: string
  avatar: string
  rating: number
}

export type AiTier = RankedOpponent & { deck: string[] }

export type RankedReward = {
  id: string
  label: string
  description: string
  kind: 'cash' | 'pack'
  amount?: number
  productId?: string
  productName?: string
  eligible: boolean
  claimed: boolean
}

export type RankedSeason = {
  key: string
  number: number
  start: string
  end: string
  daysLeft: number
  lengthDays: number
}

export type RankedSeasonSummary = {
  key: string
  number: number
  start: string
  end: string
  rating: number
  peakRating: number
  division: RankedDivision
  wins: number
  losses: number
  streak: number
  bestStreak: number
  rewardsClaimed: number
  current: boolean
}

export type RankedState = {
  season: RankedSeason
  rating: number
  peakRating: number
  division: RankedDivision
  wins: number
  losses: number
  streak: number
  bestStreak: number
  opponent: RankedOpponent
  rewards: RankedReward[]
  seasons: RankedSeasonSummary[]
  resetRule: string
}

type SeasonRow = {
  season_key: string
  rating: number
  peak_rating: number
  wins: number
  losses: number
  streak: number
  best_streak: number
  rewards_claimed: string
  created_at: string
  updated_at: string
}

const DIVISION_DEFS: { id: string; name: string; icon: string; minRating: number }[] = [
  { id: 'bronze', name: 'Bronze', icon: '🥉', minRating: 0 },
  { id: 'silver', name: 'Silver', icon: '🥈', minRating: 1200 },
  { id: 'gold', name: 'Gold', icon: '🥇', minRating: 1400 },
  { id: 'platinum', name: 'Platinum', icon: '💠', minRating: 1600 },
  { id: 'diamond', name: 'Diamond', icon: '💎', minRating: 1800 },
  { id: 'master', name: 'Master', icon: '👑', minRating: 2000 },
]

export function divisionFor(rating: number): RankedDivision {
  let index = 0
  for (let i = 0; i < DIVISION_DEFS.length; i++) {
    if (rating >= DIVISION_DEFS[i].minRating) index = i
  }
  const current = DIVISION_DEFS[index]
  const next = DIVISION_DEFS[index + 1]
  return { ...current, nextAt: next ? next.minRating : null }
}

// Three legal 60-card AI decks built from real sv1 cards. The tier is chosen
// from the player's rating, so Bronze/Silver meet Rookie, Gold/Platinum meet
// Veteran, and Diamond/Master meet Champion.
export const RANKED_AI_TIERS: AiTier[] = [
  {
    id: 'rookie',
    name: 'Rookie AI',
    avatar: '🧢',
    rating: 1000,
    deck: [
      ...Array(4).fill('sv1-119'),
      ...Array(4).fill('sv1-112'),
      ...Array(4).fill('sv1-115'),
      ...Array(48).fill('sv1-258'),
    ],
  },
  {
    id: 'veteran',
    name: 'Veteran AI',
    avatar: '🎓',
    rating: 1400,
    deck: [
      ...Array(4).fill('sv1-118'),
      ...Array(4).fill('sv1-119'),
      ...Array(4).fill('sv1-112'),
      ...Array(48).fill('sv1-258'),
    ],
  },
  {
    id: 'champion',
    name: 'Champion AI',
    avatar: '👑',
    rating: 1800,
    deck: [
      ...Array(4).fill('sv1-121'),
      ...Array(4).fill('sv1-124'),
      ...Array(4).fill('sv1-122'),
      ...Array(48).fill('sv1-258'),
    ],
  },
]

export function opponentForRating(rating: number): AiTier {
  if (rating < 1400) return RANKED_AI_TIERS[0]
  if (rating < 1800) return RANKED_AI_TIERS[1]
  return RANKED_AI_TIERS[2]
}

export function tierById(id: string | null | undefined): AiTier | null {
  return RANKED_AI_TIERS.find((tier) => tier.id === id) ?? null
}

type RewardDef = {
  id: string
  label: string
  description: string
  kind: 'cash' | 'pack'
  amount?: number
  productId?: string
  productName?: string
  requirement: 'wins' | 'peak'
  at: number
}

export const RANKED_REWARDS: RewardDef[] = [
  {
    id: 'wins_1',
    label: '$10 cash',
    description: 'Win 1 ranked battle this season.',
    kind: 'cash',
    amount: 10,
    requirement: 'wins',
    at: 1,
  },
  {
    id: 'wins_3',
    label: 'Scarlet & Violet Booster Pack',
    description: 'Win 3 ranked battles this season.',
    kind: 'pack',
    productId: 'sv1-booster',
    productName: 'Scarlet & Violet Booster Pack',
    requirement: 'wins',
    at: 3,
  },
  {
    id: 'wins_5',
    label: '$25 cash',
    description: 'Win 5 ranked battles this season.',
    kind: 'cash',
    amount: 25,
    requirement: 'wins',
    at: 5,
  },
  {
    id: 'gold',
    label: 'Scarlet & Violet Booster Bundle',
    description: 'Reach Gold division (1400 rating) this season.',
    kind: 'pack',
    productId: 'sv1-bundle',
    productName: 'Scarlet & Violet Booster Bundle',
    requirement: 'peak',
    at: 1400,
  },
]

export function seasonFor(now: Date = new Date()): RankedSeason {
  const ms = now.getTime()
  const index = Math.floor((ms - SEASON_ANCHOR_MS) / (RANKED_SEASON_DAYS * DAY_MS))
  const startMs = SEASON_ANCHOR_MS + index * RANKED_SEASON_DAYS * DAY_MS
  const endMs = startMs + RANKED_SEASON_DAYS * DAY_MS
  const start = new Date(startMs)
  const end = new Date(endMs)
  return {
    key: start.toISOString().slice(0, 10),
    number: index + 1,
    start: start.toISOString(),
    end: end.toISOString(),
    daysLeft: Math.max(0, Math.ceil((endMs - ms) / DAY_MS)),
    lengthDays: RANKED_SEASON_DAYS,
  }
}

function parseClaimed(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function ensureSeason(seasonKey: string): SeasonRow {
  const stamp = nowIso()
  db.prepare(
    `INSERT OR IGNORE INTO tcg_ranked_seasons
       (season_key, rating, peak_rating, wins, losses, streak, best_streak, rewards_claimed, created_at, updated_at)
     VALUES (?, ?, ?, 0, 0, 0, 0, '[]', ?, ?)`,
  ).run(seasonKey, RANKED_START_RATING, RANKED_START_RATING, stamp, stamp)
  return db.prepare('SELECT * FROM tcg_ranked_seasons WHERE season_key = ?').get(seasonKey) as SeasonRow
}

function rewardEligible(reward: RewardDef, row: SeasonRow): boolean {
  return reward.requirement === 'wins' ? row.wins >= reward.at : row.peak_rating >= reward.at
}

function publicReward(reward: RewardDef, row: SeasonRow, claimed: string[]): RankedReward {
  return {
    id: reward.id,
    label: reward.label,
    description: reward.description,
    kind: reward.kind,
    amount: reward.amount,
    productId: reward.productId,
    productName: reward.productName,
    eligible: rewardEligible(reward, row),
    claimed: claimed.includes(reward.id),
  }
}

function publicOpponent(tier: AiTier): RankedOpponent {
  return { id: tier.id, name: tier.name, avatar: tier.avatar, rating: tier.rating }
}

function seasonSummary(row: SeasonRow, currentKey: string): RankedSeasonSummary {
  const season = seasonFor(new Date(`${row.season_key}T00:00:00.000Z`))
  return {
    key: row.season_key,
    number: season.number,
    start: season.start,
    end: season.end,
    rating: row.rating,
    peakRating: row.peak_rating,
    division: divisionFor(row.rating),
    wins: row.wins,
    losses: row.losses,
    streak: row.streak,
    bestStreak: row.best_streak,
    rewardsClaimed: parseClaimed(row.rewards_claimed).length,
    current: row.season_key === currentKey,
  }
}

export function getRankedState(now: Date = new Date()): RankedState {
  const season = seasonFor(now)
  const row = ensureSeason(season.key)
  const claimed = parseClaimed(row.rewards_claimed)
  const rows = db
    .prepare('SELECT * FROM tcg_ranked_seasons ORDER BY season_key DESC')
    .all() as SeasonRow[]
  return {
    season,
    rating: row.rating,
    peakRating: row.peak_rating,
    division: divisionFor(row.rating),
    wins: row.wins,
    losses: row.losses,
    streak: row.streak,
    bestStreak: row.best_streak,
    opponent: publicOpponent(opponentForRating(row.rating)),
    rewards: RANKED_REWARDS.map((reward) => publicReward(reward, row, claimed)),
    seasons: rows.map((entry) => seasonSummary(entry, season.key)),
    resetRule: RANKED_RESET_RULE,
  }
}

export type RankedOutcome = {
  seasonKey: string
  before: number
  after: number
  delta: number
  won: boolean
  wins: number
  losses: number
  streak: number
  bestStreak: number
  peakRating: number
  divisionBefore: RankedDivision
  divisionAfter: RankedDivision
}

/** Apply one finished ranked battle to its season row. */
export function applyRankedResult(seasonKey: string, won: boolean): RankedOutcome {
  const row = ensureSeason(seasonKey)
  const before = row.rating
  const rawDelta = won ? RANKED_WIN_POINTS : -RANKED_LOSS_POINTS
  const after = Math.max(RANKED_MIN_RATING, before + rawDelta)
  const delta = after - before
  const wins = row.wins + (won ? 1 : 0)
  const losses = row.losses + (won ? 0 : 1)
  const streak = won ? row.streak + 1 : 0
  const bestStreak = Math.max(row.best_streak, streak)
  const peakRating = Math.max(row.peak_rating, after)
  db.prepare(
    `UPDATE tcg_ranked_seasons
     SET rating = ?, peak_rating = ?, wins = ?, losses = ?, streak = ?, best_streak = ?, updated_at = ?
     WHERE season_key = ?`,
  ).run(after, peakRating, wins, losses, streak, bestStreak, nowIso(), seasonKey)
  return {
    seasonKey,
    before,
    after,
    delta,
    won,
    wins,
    losses,
    streak,
    bestStreak,
    peakRating,
    divisionBefore: divisionFor(before),
    divisionAfter: divisionFor(after),
  }
}

export type ClaimRankedRewardResult =
  | { ok: true; state: RankedState }
  | { ok: false; error: string }

/** Claim one season reward. Cash or an existing Pack Shop product only. */
export function claimRankedReward(rewardId: string, now: Date = new Date()): ClaimRankedRewardResult {
  const season = seasonFor(now)
  const row = ensureSeason(season.key)
  const reward = RANKED_REWARDS.find((entry) => entry.id === rewardId)
  if (!reward) return { ok: false, error: 'Unknown ranked reward.' }
  const claimed = parseClaimed(row.rewards_claimed)
  if (claimed.includes(reward.id)) return { ok: false, error: 'That reward is already claimed this season.' }
  if (!rewardEligible(reward, row)) return { ok: false, error: 'That reward is not unlocked yet.' }

  const stamp = nowIso()
  try {
    db.transaction(() => {
      if (reward.kind === 'cash') {
        const amount = reward.amount ?? 0
        db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(round2(amount))
        logActivity('tcg_battle', `Ranked reward — $${amount} cash added for ${reward.label}.`, amount, '#/battles/tcg')
      } else {
        const product = db
          .prepare('SELECT id, name FROM pack_products WHERE id = ?')
          .get(reward.productId) as { id: string; name: string } | undefined
        if (!product) throw new Error('That reward pack is not in the Pack Shop.')
        db.prepare(
          `INSERT INTO sealed_inventory (product_id, quantity, cost, condition, acquired_at)
           VALUES (?, 1, 0, 'fresh', ?)`,
        ).run(product.id, stamp)
        logActivity('tcg_battle', `Ranked reward — 1× ${product.name} added to sealed stock.`, 0, '#/battles/tcg')
      }
      const nextClaimed = [...claimed, reward.id]
      db.prepare('UPDATE tcg_ranked_seasons SET rewards_claimed = ?, updated_at = ? WHERE season_key = ?').run(
        JSON.stringify(nextClaimed),
        stamp,
        season.key,
      )
    })()
    return { ok: true, state: getRankedState(now) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not claim the reward.' }
  }
}
