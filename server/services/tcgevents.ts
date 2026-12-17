// Weekly TCG events — three free event duels that reset every Monday 00:00 UTC.
//
// Each event is one duel against an existing AI deck. A win grants the event's
// reward once per UTC week (cash or an existing Pack Shop product added to
// sealed stock), recorded in tcg_event_clears. No exclusive cards.
import { db, nowIso } from '../lib/db'
import * as schedule from './schedule'
import { RANKED_AI_TIERS } from './tcgranked'

export type TcgEventReward = {
  kind: 'cash' | 'pack'
  label: string
  amount?: number
  productId?: string
}

export type TcgEventOpponent = {
  id: string
  name: string
  avatar: string
}

export type TcgEventInfo = {
  id: string
  title: string
  blurb: string
  opponent: TcgEventOpponent
  reward: TcgEventReward
  cleared: boolean
  clearedAt: string | null
}

export type TcgEventStatus = {
  serverNow: string
  weekKey: string
  weekStart: string
  weekEnd: string
  resetsInMs: number
  events: TcgEventInfo[]
}

type EventDef = {
  id: string
  title: string
  blurb: string
  opponentTier: 'rookie' | 'veteran' | 'champion'
  reward:
    | { kind: 'cash'; amount: number }
    | { kind: 'pack'; productId: string }
}

export const TCG_EVENT_DEFS: EventDef[] = [
  {
    id: 'rookie_rush',
    title: 'Rookie Rush',
    blurb: 'A warm-up duel against Rookie AI. Win once this week to earn cash for your collection.',
    opponentTier: 'rookie',
    reward: { kind: 'cash', amount: 10 },
  },
  {
    id: 'veteran_trial',
    title: 'Veteran Trial',
    blurb: 'Veteran AI plays a tighter list. Win once this week to add a booster pack to sealed stock.',
    opponentTier: 'veteran',
    reward: { kind: 'pack', productId: 'sv1-booster' },
  },
  {
    id: 'champion_challenge',
    title: "Champion's Challenge",
    blurb: 'The hardest weekly test. Beat Champion AI once this week to add a booster bundle to sealed stock.',
    opponentTier: 'champion',
    reward: { kind: 'pack', productId: 'sv1-bundle' },
  },
]

const WEEK_MS = 7 * 24 * 3600_000

export function weekOf(nowMs: number): { key: string; start: string; startMs: number; end: string; endMs: number } {
  const d = new Date(nowMs)
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const dow = start.getUTCDay()
  start.setUTCDate(start.getUTCDate() - ((dow + 6) % 7))
  const startMs = start.getTime()
  const endMs = startMs + WEEK_MS
  return {
    key: start.toISOString().slice(0, 10),
    start: start.toISOString(),
    startMs,
    end: new Date(endMs).toISOString(),
    endMs,
  }
}

function productName(productId: string): string {
  const row = db.prepare('SELECT name FROM pack_products WHERE id = ?').get(productId) as { name: string } | undefined
  return row?.name ?? productId
}

function rewardFor(def: EventDef): TcgEventReward {
  if (def.reward.kind === 'cash') {
    return { kind: 'cash', amount: def.reward.amount, label: `$${def.reward.amount} cash` }
  }
  return {
    kind: 'pack',
    productId: def.reward.productId,
    label: `1× ${productName(def.reward.productId)} (sealed stock)`,
  }
}

function opponentForTier(tierId: string): TcgEventOpponent & { deck: string[] } {
  const tier = RANKED_AI_TIERS.find((entry) => entry.id === tierId) ?? RANKED_AI_TIERS[0]
  return { id: tier.id, name: tier.name, avatar: tier.avatar, deck: tier.deck }
}

function clearedRows(weekKey: string): { eventId: string; clearedAt: string }[] {
  return db
    .prepare('SELECT event_id AS eventId, cleared_at AS clearedAt FROM tcg_event_clears WHERE week_key = ?')
    .all(weekKey) as { eventId: string; clearedAt: string }[]
}

export function eventStatus(): TcgEventStatus {
  const now = schedule.nowMs()
  const week = weekOf(now)
  const cleared = new Map(clearedRows(week.key).map((row) => [row.eventId, row.clearedAt]))
  const events: TcgEventInfo[] = TCG_EVENT_DEFS.map((def) => ({
    id: def.id,
    title: def.title,
    blurb: def.blurb,
    opponent: (({ id, name, avatar }) => ({ id, name, avatar }))(opponentForTier(def.opponentTier)),
    reward: rewardFor(def),
    cleared: cleared.has(def.id),
    clearedAt: cleared.get(def.id) ?? null,
  }))
  return {
    serverNow: new Date(now).toISOString(),
    weekKey: week.key,
    weekStart: week.start,
    weekEnd: week.end,
    resetsInMs: Math.max(0, week.endMs - now),
    events,
  }
}

export type EventBattleSetup =
  | {
      ok: true
      weekKey: string
      event: { id: string; title: string }
      opponent: TcgEventOpponent & { deck: string[] }
      reward: TcgEventReward
    }
  | { ok: false; error: string }

export function eventBattleSetup(eventId: string): EventBattleSetup {
  const def = TCG_EVENT_DEFS.find((entry) => entry.id === eventId)
  if (!def) return { ok: false, error: 'Event not found.' }
  const week = weekOf(schedule.nowMs())
  const cleared = db
    .prepare('SELECT 1 FROM tcg_event_clears WHERE week_key = ? AND event_id = ?')
    .get(week.key, def.id)
  if (cleared) return { ok: false, error: 'You already cleared this event this week.' }
  return {
    ok: true,
    weekKey: week.key,
    event: { id: def.id, title: def.title },
    opponent: opponentForTier(def.opponentTier),
    reward: rewardFor(def),
  }
}

export type CompleteEventResult =
  | { ok: true; reward: TcgEventReward }
  | { ok: false; error: string }

/** Record a weekly event win and grant its reward once per week. */
export function completeEvent(weekKey: string, eventId: string): CompleteEventResult {
  const def = TCG_EVENT_DEFS.find((entry) => entry.id === eventId)
  if (!def) return { ok: false, error: 'Event not found.' }
  const reward = rewardFor(def)
  const existing = db
    .prepare('SELECT 1 FROM tcg_event_clears WHERE week_key = ? AND event_id = ?')
    .get(weekKey, eventId)
  if (existing) return { ok: false, error: 'You already cleared this event this week.' }
  try {
    db.transaction(() => {
      const stamp = nowIso()
      if (reward.kind === 'cash') {
        const amount = reward.amount ?? 0
        db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(amount)
      } else {
        const product = db
          .prepare('SELECT id FROM pack_products WHERE id = ?')
          .get(reward.productId) as { id: string } | undefined
        if (!product) throw new Error('The event reward pack is not in the Pack Shop.')
        db.prepare(
          `INSERT INTO sealed_inventory (product_id, quantity, cost, condition, acquired_at)
           VALUES (?, 1, 0, 'fresh', ?)`,
        ).run(product.id, stamp)
      }
      db.prepare(
        `INSERT INTO tcg_event_clears (week_key, event_id, reward_kind, reward_label, cleared_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(weekKey, eventId, reward.kind, reward.label, stamp)
    })()
    return { ok: true, reward }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not grant the event reward.' }
  }
}
