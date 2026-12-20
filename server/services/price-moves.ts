import { db } from '../lib/db'
import { round2 } from './market'

// A market move is a change in the card's quoted price over a recent window.
// It is separate from return on cost: a pack pull can have a tiny cost share
// and a huge return on cost while its market price has not moved at all.
export type PriceMove = {
  from: number
  to: number
  changePct: number
}

/**
 * Trailing market move from real stored quotes (no simulated prices), one per
 * card. Returns no entry when the card has no quote on or before the window
 * start, or no fresh quote inside the window.
 *
 * A card is compared with itself: its anchor quote (TCGplayer first, then
 * normal / holofoil / any printing) a window ago against the same source and
 * printing now, so a different marketplace or printing never reads as a move.
 */
export function marketMoves(cardIds: string[], days = 7): Map<string, PriceMove> {
  const out = new Map<string, PriceMove>()
  const ids = [...new Set(cardIds.filter(Boolean))]
  if (ids.length === 0) return out
  const since = new Date(Date.now() - days * 86_400_000).toISOString()
  const anchorStmt = db.prepare(
    `SELECT kind, variant FROM price_records
     WHERE card_id = ? AND market IS NOT NULL AND kind != 'simulated'
     ORDER BY CASE kind WHEN 'tcgplayer' THEN 0 ELSE 1 END,
              CASE variant WHEN 'normal' THEN 0 WHEN 'holofoil' THEN 1 ELSE 2 END,
              retrieved_at DESC, variant
     LIMIT 1`,
  )
  const oldStmt = db.prepare(
    `SELECT market FROM price_records
     WHERE card_id = ? AND kind = ? AND variant = ? AND market IS NOT NULL AND retrieved_at <= ?
     ORDER BY retrieved_at DESC, id DESC LIMIT 1`,
  )
  const newStmt = db.prepare(
    `SELECT market, retrieved_at FROM price_records
     WHERE card_id = ? AND kind = ? AND variant = ? AND market IS NOT NULL
     ORDER BY retrieved_at DESC, id DESC LIMIT 1`,
  )
  for (const id of ids) {
    const anchor = anchorStmt.get(id) as { kind: string; variant: string } | undefined
    if (!anchor) continue
    const oldRow = oldStmt.get(id, anchor.kind, anchor.variant, since) as { market: number } | undefined
    const newRow = newStmt.get(id, anchor.kind, anchor.variant) as { market: number; retrieved_at: string } | undefined
    if (!oldRow || !newRow) continue
    if (oldRow.market <= 0.5 || newRow.market <= 0 || newRow.retrieved_at < since) continue
    out.set(id, {
      from: round2(oldRow.market),
      to: round2(newRow.market),
      changePct: newRow.market / oldRow.market - 1,
    })
  }
  return out
}
