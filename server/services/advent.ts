import { db, nowIso, logActivity } from '../lib/db'
import * as sealed from './sealed'

// ---------------------------------------------------------------------------
// The Advent Calendar — a real-world December event.
//
// Doors 1–24 open one per calendar day (local time, the same wall clock the
// seasonal events use). Each door pays once per calendar year per save with a
// mix of cash, a real card, and sealed product: cash lands in game_state, cards
// go into inventory at zero cost, and sealed prizes go into sealed_inventory at
// zero cost. Missed doors stay claimable through December 31; outside December
// every door is locked and the screen shows when the season returns.
//
// Rewards are fixed per door so every save sees the same calendar. The sealed
// product and card behind a door are picked deterministically from the real
// catalogue the game already holds, and the claim row records what was paid, so
// the saved state never depends on the catalogue later.
// ---------------------------------------------------------------------------

export type AdventRewardKind = 'cash' | 'pack' | 'etb' | 'display' | 'card'

export type AdventCardTier = 'art' | 'ultra' | 'sir'

type DoorDef = {
  day: number
  kind: AdventRewardKind
  /** Cash paid when this door opens. */
  cash: number
  /** Units of the sealed product for pack/etb/display doors. */
  qty: number
  /** Card gift, independent of the sealed kind (door 24 carries both). */
  cardTier?: AdventCardTier
  cardQty?: number
}

/**
 * The calendar. Cash-only doors carry `kind: 'cash'`; sealed doors carry their
 * product family and `qty`; card doors carry `kind: 'card'` and a rarity tier.
 * Door 24 is the grand prize: a booster box, a Special Illustration Rare card
 * and cash.
 */
export const ADVENT_DOORS: DoorDef[] = [
  { day: 1, kind: 'cash', cash: 100, qty: 0 },
  { day: 2, kind: 'card', cash: 0, qty: 1, cardTier: 'art', cardQty: 1 },
  { day: 3, kind: 'pack', cash: 0, qty: 1 },
  { day: 4, kind: 'cash', cash: 200, qty: 0 },
  { day: 5, kind: 'pack', cash: 0, qty: 2 },
  { day: 6, kind: 'card', cash: 0, qty: 1, cardTier: 'art', cardQty: 1 },
  { day: 7, kind: 'cash', cash: 300, qty: 0 },
  { day: 8, kind: 'pack', cash: 0, qty: 1 },
  { day: 9, kind: 'card', cash: 0, qty: 1, cardTier: 'ultra', cardQty: 1 },
  { day: 10, kind: 'pack', cash: 0, qty: 2 },
  { day: 11, kind: 'cash', cash: 400, qty: 0 },
  { day: 12, kind: 'etb', cash: 0, qty: 1 },
  { day: 13, kind: 'card', cash: 0, qty: 1, cardTier: 'art', cardQty: 1 },
  { day: 14, kind: 'pack', cash: 0, qty: 2 },
  { day: 15, kind: 'cash', cash: 500, qty: 0 },
  { day: 16, kind: 'pack', cash: 0, qty: 3 },
  { day: 17, kind: 'card', cash: 0, qty: 1, cardTier: 'ultra', cardQty: 1 },
  { day: 18, kind: 'pack', cash: 0, qty: 2 },
  { day: 19, kind: 'cash', cash: 700, qty: 0 },
  { day: 20, kind: 'pack', cash: 0, qty: 3 },
  { day: 21, kind: 'card', cash: 0, qty: 1, cardTier: 'sir', cardQty: 1 },
  { day: 22, kind: 'etb', cash: 0, qty: 1 },
  { day: 23, kind: 'cash', cash: 1000, qty: 0 },
  { day: 24, kind: 'display', cash: 1000, qty: 1, cardTier: 'sir', cardQty: 1 },
]

export const ADVENT_LAST_DOOR = 24

// schema.sql carries the same DDL for fresh saves; this keeps existing saves
// working without a migration step.
db.exec(`CREATE TABLE IF NOT EXISTS advent_claims (
  year INTEGER NOT NULL,
  door INTEGER NOT NULL,
  claimed_at TEXT NOT NULL,
  reward_kind TEXT NOT NULL,
  reward_label TEXT NOT NULL,
  cash REAL NOT NULL DEFAULT 0,
  product_id TEXT,
  card_id TEXT,
  qty INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (year, door)
)`)
try { db.exec('ALTER TABLE advent_claims ADD COLUMN card_id TEXT') } catch { /* exists */ }

export type AdventAward = {
  kind: AdventRewardKind
  label: string
  cash: number
  productId: string | null
  cardId: string | null
  qty: number
}

export type AdventDoorState = {
  door: number
  unlocked: boolean
  claimed: boolean
  claimedAt: string | null
  award: AdventAward | null
}

export type AdventState = {
  year: number
  month: number
  today: number
  inSeason: boolean
  /** Highest door open right now: 0 outside December, 1–24 in December. */
  unlockedThrough: number
  opened: number
  doors: AdventDoorState[]
  nextUnlockAt: string | null
  serverNow: string
}

export type ClaimDoorResult =
  | { ok: true; door: number; award: AdventAward; state: AdventState }
  | { ok: false; error: string }

type ClaimRow = {
  door: number
  claimed_at: string
  reward_kind: string
  reward_label: string
  cash: number
  product_id: string | null
  card_id: string | null
  qty: number
}

function fmtCash(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`
}

/** FNV-1a: stable across processes and platforms. */
function hash(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

type ProductCandidate = { id: string; set_id: string; name: string }

function candidates(kind: 'pack' | 'etb' | 'display'): ProductCandidate[] {
  const dbKind = kind === 'pack' ? 'booster' : kind
  const rows = db
    .prepare(
      `SELECT p.id, p.set_id, p.name
       FROM pack_products p
       WHERE p.kind = ?
         AND EXISTS (
           SELECT 1 FROM pack_product_cards pc
           WHERE pc.pack_product_id = CASE WHEN p.kind = 'booster' THEN p.id ELSE p.set_id || '-booster' END
         )
       ORDER BY p.id`,
    )
    .all(dbKind) as ProductCandidate[]
  return rows.filter((r) => sealed.sellsProduct(r.id, r.set_id))
}

/** Pick a deterministic sellable product for this year and door. */
function pickProduct(kind: 'pack' | 'etb' | 'display', year: number, door: number): ProductCandidate | null {
  const chain: ('pack' | 'etb' | 'display')[] = kind === 'display' ? ['display', 'etb', 'pack'] : kind === 'etb' ? ['etb', 'pack'] : ['pack']
  for (const k of chain) {
    const list = candidates(k)
    if (list.length === 0) continue
    return list.sort(
      (a, b) => hash(`${year}:${door}:${b.id}`) - hash(`${year}:${door}:${a.id}`) || a.id.localeCompare(b.id),
    )[0]
  }
  return null
}

type CardCandidate = { id: string; name: string; rarity: string }

const CARD_RARITY: Record<AdventCardTier, string> = {
  art: 'Illustration Rare',
  ultra: 'Ultra Rare',
  sir: 'Special Illustration Rare',
}

/** Card value band each tier is picked from (latest recorded market price). */
const CARD_PRICE_BAND: Record<AdventCardTier, [number, number]> = {
  art: [8, 70],
  ultra: [5, 45],
  sir: [60, 260],
}

/**
 * Pick a deterministic real card for this year, door and tier. Preference goes
 * to cards inside the tier's price band; if none has a recorded price in that
 * band, any card of that rarity is eligible.
 */
function pickCard(tier: AdventCardTier, year: number, door: number): CardCandidate | null {
  const rarity = CARD_RARITY[tier]
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.rarity,
              COALESCE((
                SELECT p.market FROM price_records p
                WHERE p.card_id = c.id AND p.market IS NOT NULL
                ORDER BY p.retrieved_at DESC, p.id DESC LIMIT 1
              ), 0) AS price
       FROM cards c
       WHERE c.rarity = ?`,
    )
    .all(rarity) as (CardCandidate & { price: number })[]
  if (rows.length === 0) return null
  const [min, max] = CARD_PRICE_BAND[tier]
  const banded = rows.filter((r) => r.price >= min && r.price <= max)
  const pool = banded.length > 0 ? banded : rows
  return pool.sort(
    (a, b) => hash(`${year}:${door}:card:${b.id}`) - hash(`${year}:${door}:card:${a.id}`) || a.id.localeCompare(b.id),
  )[0]
}

/** Cash value used only if the catalogue has no sealed product or card to hand out. */
const FALLBACK_CASH: Record<Exclude<AdventRewardKind, 'cash' | 'card'>, number> = { pack: 25, etb: 60, display: 150 }
const CARD_FALLBACK_CASH: Record<AdventCardTier, number> = { art: 20, ultra: 15, sir: 100 }

function unlockThrough(at: Date): { year: number; month: number; today: number; inSeason: boolean; unlockedThrough: number } {
  const year = at.getFullYear()
  const month = at.getMonth() + 1
  const today = at.getDate()
  const inSeason = month === 12
  return { year, month, today, inSeason, unlockedThrough: inSeason ? Math.min(today, ADVENT_LAST_DOOR) : 0 }
}

function nextUnlockAt(at: Date, unlockedThrough: number): string | null {
  const year = at.getFullYear()
  const month = at.getMonth()
  if (month === 11 && unlockedThrough < ADVENT_LAST_DOOR) {
    const next = new Date(year, 11, unlockedThrough + 1, 0, 0, 0, 0)
    return next.toISOString()
  }
  if (month === 11) return null // all doors are already open this December
  // Next December 1 at local midnight.
  return new Date(year, 11, 1, 0, 0, 0, 0).toISOString()
}

function claimsFor(year: number): Map<number, ClaimRow> {
  const rows = db
    .prepare('SELECT door, claimed_at, reward_kind, reward_label, cash, product_id, card_id, qty FROM advent_claims WHERE year = ?')
    .all(year) as ClaimRow[]
  return new Map(rows.map((r) => [r.door, r]))
}

function rowToAward(row: ClaimRow): AdventAward {
  return {
    kind: row.reward_kind as AdventRewardKind,
    label: row.reward_label,
    cash: row.cash,
    productId: row.product_id,
    cardId: row.card_id,
    qty: row.qty,
  }
}

export function state(at: Date = new Date()): AdventState {
  const clock = unlockThrough(at)
  const claimed = claimsFor(clock.year)
  const doors: AdventDoorState[] = ADVENT_DOORS.map((def) => {
    const row = claimed.get(def.day)
    return {
      door: def.day,
      unlocked: def.day <= clock.unlockedThrough,
      claimed: Boolean(row),
      claimedAt: row?.claimed_at ?? null,
      award: row ? rowToAward(row) : null,
    }
  })
  return {
    year: clock.year,
    month: clock.month,
    today: clock.today,
    inSeason: clock.inSeason,
    unlockedThrough: clock.unlockedThrough,
    opened: doors.filter((d) => d.claimed).length,
    doors,
    nextUnlockAt: nextUnlockAt(at, clock.unlockedThrough),
    serverNow: nowIso(),
  }
}

export function claimDoor(doorInput: number, at: Date = new Date()): ClaimDoorResult {
  const door = Number(doorInput)
  if (!Number.isInteger(door) || door < 1 || door > ADVENT_LAST_DOOR) {
    return { ok: false, error: 'That door does not exist on the Advent Calendar.' }
  }
  const clock = unlockThrough(at)
  if (!clock.inSeason) {
    return { ok: false, error: 'The Advent Calendar opens on December 1.' }
  }
  if (door > clock.unlockedThrough) {
    return { ok: false, error: `Door ${door} opens on December ${door}.` }
  }
  const def = ADVENT_DOORS.find((d) => d.day === door)
  if (!def) return { ok: false, error: 'That door does not exist on the Advent Calendar.' }

  const already = db.prepare('SELECT 1 FROM advent_claims WHERE year = ? AND door = ?').get(clock.year, door)
  if (already) return { ok: false, error: `Door ${door} is already open on this save.` }

  const stamp = nowIso()
  let award: AdventAward | null = null

  try {
    db.transaction(() => {
      let cash = def.cash
      let productId: string | null = null
      let productQty = 0
      let cardId: string | null = null
      let cardQty = 0
      const parts: string[] = []

      if (def.kind === 'pack' || def.kind === 'etb' || def.kind === 'display') {
        const product = pickProduct(def.kind, clock.year, door)
        if (product) {
          productId = product.id
          productQty = def.qty
          parts.push(`${productQty}× ${product.name}`)
        } else {
          // No sealed product in the catalogue: pay its modelled cash value instead.
          cash += FALLBACK_CASH[def.kind] * def.qty
        }
      }

      if (def.cardTier) {
        const copies = def.cardQty ?? 1
        const card = pickCard(def.cardTier, clock.year, door)
        if (card) {
          cardId = card.id
          cardQty = copies
          parts.push(`${copies > 1 ? `${copies}× ` : ''}${card.name} (${card.rarity})`)
        } else {
          cash += CARD_FALLBACK_CASH[def.cardTier] * copies
        }
      }

      if (cash > 0) parts.push(fmtCash(cash))

      const kind: AdventRewardKind = productId
        ? (def.kind as 'pack' | 'etb' | 'display')
        : cardId
          ? 'card'
          : 'cash'
      const label = parts.join(' + ')

      if (cash > 0) {
        const changed = db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(cash)
        if (changed.changes === 0) throw new Error('Could not find this game save.')
      }
      if (productId && productQty > 0) {
        db.prepare(
          `INSERT INTO sealed_inventory (product_id, quantity, cost, condition, acquired_at)
           VALUES (?, ?, 0, 'fresh', ?)`,
        ).run(productId, productQty, stamp)
      }
      if (cardId && cardQty > 0) {
        db.prepare(
          `INSERT INTO inventory (card_id, variant, condition, quantity, status, acquired_via, acquired_ref, cost_basis, acquired_at)
           VALUES (?, 'normal', 'NM', ?, 'collection', 'advent', ?, 0, ?)`,
        ).run(cardId, cardQty, `advent:${clock.year}:${door}`, stamp)
      }
      const insert = db
        .prepare(
          `INSERT INTO advent_claims (year, door, claimed_at, reward_kind, reward_label, cash, product_id, card_id, qty)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(clock.year, door, stamp, kind, label, cash, productId, cardId, productQty || cardQty)
      if (insert.changes !== 1) throw new Error(`Door ${door} is already open on this save.`)

      award = { kind, label, cash, productId, cardId, qty: productQty || cardQty }
      logActivity('gift', `Advent Calendar door ${door}: ${label}.`, cash || 0)
    })()
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not open that door.' }
  }

  if (!award) return { ok: false, error: 'Could not open that door.' }
  return { ok: true, door, award, state: state(at) }
}

/** Test hook: read one saved claim row for a year and door. */
export function savedClaim(year: number, door: number): ClaimRow | null {
  const row = db
    .prepare('SELECT door, claimed_at, reward_kind, reward_label, cash, product_id, card_id, qty FROM advent_claims WHERE year = ? AND door = ?')
    .get(year, door) as ClaimRow | undefined
  return row ?? null
}
