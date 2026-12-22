import { db, nowIso, logActivity, getMeta, setMeta } from '../lib/db'
import { valueOf, gradedPriceOf, round2, CONDITIONS, type Condition } from './market'
import { deckGuardCard } from './deckguard'

// ---------------------------------------------------------------------------
// The room
// ---------------------------------------------------------------------------

type RivalStyle = 'casual' | 'steady' | 'collector' | 'sniper' | 'desperate'
type RivalRow = {
  id: number; auction_id: number; name: string; style: RivalStyle
  max_bid: number; bids_made: number; created_at: string
}

const RIVAL_NAMES: Record<RivalStyle, string[]> = {
  casual: ['CheapCheapChen', 'QuietQLou', 'FlipZoneFred', 'BinderBossBridget'],
  steady: ['GrailChaser_88', 'CardboardCarl', 'ReverseRiley', 'MomentumMike', 'HoloHawk'],
  collector: ['VintageVanessa', 'NostalgiaNed', 'SlabWhisperer', 'GemRateGoblin'],
  sniper: ['LastSecondLena', 'ZoomZoomZack'],
  desperate: ['BidWarBenny', 'PSAorDeath', 'PackToTheFuture'],
}

const STYLE_POOL: RivalStyle[] = ['casual', 'casual', 'steady', 'steady', 'collector', 'sniper', 'desperate']
const PREMIER_STYLE_POOL: RivalStyle[] = ['steady', 'collector', 'collector', 'sniper', 'sniper', 'desperate', 'desperate']

const DRAMA = [
  'The room leans forward.', 'Phones come out — this one is being watched.',
  'Two collectors are NOT letting this go.', 'Auctioneer is struggling to keep up.',
  'Someone in the back just discovered their limit.', 'This is the lot people came for.',
]

type AuctionLotRow = {
  id: number; card_id: string; variant: string; condition: string; graded_grade: string | null
  seller: string; inventory_id: number | null; anchor: number; estimate_low: number; estimate_high: number
  current_bid: number; bid_count: number; leader: string | null; my_escrow: number
  opened_at: string; closes_at: string; extended: number; rivals_seeded: number
  status: string; final_bid: number | null; settled_at: string | null
}

function rand(min: number, max: number) {
  return min + Math.random() * (max - min)
}
function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

/** Next legal raise: 5% over the current bid (at least a quarter). Matches the
 *  bid desk's minimum so the UI and the server always agree. */
function nextBid(price: number) {
  return round2(Math.max(price + 0.25, price * 1.05))
}

function cardName(cardId: string) {
  return (db.prepare('SELECT name FROM cards WHERE id = ?').get(cardId) as { name: string } | undefined)?.name ?? cardId
}

function raidStylesFor(style: RivalStyle, reference: number) {
  const mult = {
    casual: rand(0.5, 0.85),
    steady: rand(0.78, 1.12),
    collector: rand(0.95, 1.35),
    sniper: rand(0.85, 1.28),
    desperate: rand(1.05, 1.6),
  }[style]
  return round2(Math.max(reference * 0.35, reference * mult * rand(0.9, 1.1)))
}

function rollCount(weights: number[]) {
  const roll = Math.random()
  let sum = 0
  for (let i = 0; i < weights.length; i++) {
    sum += weights[i]
    if (roll < sum) return i
  }
  return weights.length - 1
}

/** Pre-buy hand inspection for a live public lot. */
export async function prebuyInspect(lotId: number) {
  const lot = db.prepare(`SELECT id, card_id, variant, condition, graded_grade, status, seller FROM auctions WHERE id = ?`).get(lotId) as
    | { id: number; card_id: string; variant: string; condition: string; graded_grade: string | null; status: string; seller: string }
    | undefined
  if (!lot) return { ok: false as const, error: 'That lot is gone.' }
  if (lot.status !== 'live') return { ok: false as const, error: 'That lot is not on the block.' }
  if (lot.seller === 'you') return { ok: false as const, error: 'That is your own consignment.' }
  if (lot.graded_grade) return { ok: false as const, error: 'That card is in a slab — the label is the verdict, not a hand check.' }
  const auth = await import('./auth')
  return auth.prebuyInspectStart(`auction:${lot.id}`, { cardId: lot.card_id, variant: lot.variant, condition: lot.condition, via: 'auction' })
}

/** Persistent rival bidders for one lot: some lots get nobody (they go
 *  unnoticed), most get one to four regulars with hidden limits. */
function seedAuctionRivals(auctionId: number, reference: number, premier: boolean) {
  const weights = premier ? [0.05, 0.15, 0.3, 0.3, 0.2] : [0.22, 0.3, 0.25, 0.15, 0.08]
  const count = rollCount(weights)
  const styles = premier ? PREMIER_STYLE_POOL : STYLE_POOL
  const usedNames = new Set<string>()
  const ins = db.prepare(
    `INSERT INTO auction_rivals (auction_id, name, style, max_bid, created_at) VALUES (?, ?, ?, ?, ?)`,
  )
  db.transaction(() => {
    for (let i = 0; i < count; i++) {
      const style = pick(styles)
      const names = RIVAL_NAMES[style].filter((n) => !usedNames.has(n))
      if (names.length === 0) continue
      const name = pick(names)
      usedNames.add(name)
      ins.run(auctionId, name, style, raidStylesFor(style, reference), nowIso())
    }
    db.prepare(`UPDATE auctions SET rivals_seeded = 1 WHERE id = ?`).run(auctionId)
  })()
}

function ensureAuctionRivals(lot: AuctionLotRow) {
  if (lot.rivals_seeded) return
  const reference = lot.seller === 'you' ? Math.max(lot.anchor, lot.current_bid) : lot.anchor
  seedAuctionRivals(lot.id, reference, false)
  lot.rivals_seeded = 1
}

// ---------------------------------------------------------------------------
// Lot spawning — the house only auctions cards with REAL market data
// ---------------------------------------------------------------------------

function scheduleFor(anchor: number): number {
  // Tighter windows (was 5–35 min): with ~10 lots live the room always has
  // something starting and something about to hammer.
  if (anchor <= 50) return rand(3, 9) * 60_000
  if (anchor <= 200) return rand(5, 14) * 60_000
  return rand(8, 20) * 60_000
}

function spawnLot() {
  const slab = Math.random() < 0.15
  const grade = slab ? pick(['PSA10', 'PSA9', 'PSA8', 'BGS10']) : null
  const minMarket = grade ? 30 : 1
  const maxMarket = grade ? 5000 : 2500
  const cond: Condition = grade ? 'NM' : pick(CONDITIONS.filter((c) => c !== 'DM'))

  // Premier nights: rare chance of a high-value headliner.
  const premier = Math.random() < 0.12
  const pool = db
    .prepare(
      `SELECT c.id FROM cards c
       WHERE (SELECT market FROM price_records pr WHERE pr.card_id = c.id AND pr.kind = 'tcgplayer' AND pr.market IS NOT NULL ORDER BY retrieved_at DESC LIMIT 1) BETWEEN ? AND ?
       ORDER BY RANDOM() LIMIT 1`,
    )
    .get(premier ? 400 : minMarket, premier ? 5000 : maxMarket) as { id: string } | undefined
  if (!pool) return

  const cardId = pool.id
  const anchor = grade ? gradedPriceOf(cardId, grade).usd : valueOf(cardId, 'normal', cond)
  if (anchor <= 0) return

  // Opening bid well under the anchor — that's what drags the room in.
  const openFrac = premier ? rand(0.35, 0.5) : rand(0.4, 0.6)
  const low = anchor * (premier ? 1.1 : 0.9)
  const high = anchor * (premier ? 2.2 : 1.35)
  const dur = scheduleFor(anchor) * (premier ? 1.6 : 1)
  const open = round2(anchor * openFrac)

  const res = db.prepare(
    `INSERT INTO auctions (card_id, variant, condition, graded_grade, seller, anchor, estimate_low, estimate_high, current_bid, opened_at, closes_at, status)
     VALUES (?, 'normal', ?, ?, 'house', ?, ?, ?, ?, ?, ?, 'live')`,
  ).run(cardId, cond, grade, round2(anchor), round2(low), round2(high), open, nowIso(), new Date(Date.now() + dur).toISOString())
  const auctionId = Number(res.lastInsertRowid)
  seedAuctionRivals(auctionId, anchor, premier)

  const name = cardName(cardId)
  logActivity('auction', `Lot opens: ${name}${grade ? ` (${grade})` : ` (${cond})`} — bidding from $${open.toFixed(2)} (est. $${round2(low).toFixed(2)}–$${round2(high).toFixed(2)}).`)
}

// ---------------------------------------------------------------------------
// The war — persistent rivals with hidden limits and real bidding styles
// ---------------------------------------------------------------------------

function applySnipeGuard(lot: AuctionLotRow, now: number) {
  const msLeft = new Date(lot.closes_at).getTime() - now
  if (msLeft > 0 && msLeft < 45_000 && !lot.extended) {
    return { closesAt: new Date(now + 45_000).toISOString(), extended: 1, didExtend: true }
  }
  return { closesAt: lot.closes_at, extended: lot.extended, didExtend: false }
}

/** One rival makes one challenge. Hidden proxy rules: the higher limit leads,
 *  and the price only moves one step past the loser's limit. If the player's
 *  escrowed max loses, the whole escrow comes back immediately. */
function rivalChallenge(lot: AuctionLotRow, rival: RivalRow) {
  if (lot.leader === rival.name) return null
  const now = Date.now()
  if (new Date(lot.closes_at).getTime() <= now) return null
  if (rival.max_bid < nextBid(lot.current_bid)) return null
  const name = cardName(lot.card_id)
  const guard = applySnipeGuard(lot, now)

  if (lot.leader === 'you' && lot.my_escrow > 0) {
    if (rival.max_bid > lot.my_escrow) {
      const price = round2(Math.max(nextBid(lot.current_bid), Math.min(rival.max_bid, nextBid(lot.my_escrow))))
      db.prepare(
        `UPDATE auctions SET current_bid = ?, bid_count = bid_count + 1, leader = ?, my_escrow = 0,
         closes_at = ?, extended = ? WHERE id = ?`,
      ).run(price, rival.name, guard.closesAt, guard.extended, lot.id)
      db.prepare(`UPDATE auction_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rival.id)
      db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(lot.my_escrow)
      logActivity('auction', `Outbid on ${name} — ${rival.name} beat your $${lot.my_escrow.toFixed(2)} max at $${price.toFixed(2)}. $${lot.my_escrow.toFixed(2)} escrow returned.${guard.didExtend ? ' Snipe guard extended 45s!' : ''}`)
      return { outbid: true, price, didExtend: guard.didExtend, leader: rival.name }
    }
    // The player's proxy holds: the price rises to the challenger's limit
    // plus one step, never past the player's max.
    const price = round2(Math.max(lot.current_bid, Math.min(lot.my_escrow, nextBid(rival.max_bid))))
    db.prepare(
      `UPDATE auctions SET current_bid = ?, bid_count = bid_count + 1, closes_at = ?, extended = ? WHERE id = ?`,
    ).run(price, guard.closesAt, guard.extended, lot.id)
    db.prepare(`UPDATE auction_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rival.id)
    if (price > lot.current_bid) {
      logActivity('auction', `${name}: ${rival.name} pushes to $${price.toFixed(2)} — your proxy holds.${guard.didExtend ? ' Snipe guard extended 45s!' : ''}`)
    }
    return { outbid: false, price, didExtend: guard.didExtend, leader: 'you' }
  }

  let price: number
  let newLeader: string
  if (lot.leader && lot.leader !== 'you') {
    const leader = db.prepare(`SELECT * FROM auction_rivals WHERE auction_id = ? AND name = ? LIMIT 1`).get(lot.id, lot.leader) as RivalRow | undefined
    const leaderMax = leader?.max_bid ?? lot.current_bid
    if (rival.max_bid > leaderMax) {
      price = round2(Math.max(lot.current_bid, Math.min(rival.max_bid, nextBid(leaderMax))))
      newLeader = rival.name
    } else {
      price = round2(Math.min(leaderMax, Math.max(lot.current_bid, nextBid(rival.max_bid))))
      newLeader = lot.leader
    }
  } else {
    price = nextBid(lot.current_bid)
    newLeader = rival.name
  }
  if (price <= lot.current_bid && newLeader !== rival.name) return null
  db.prepare(
    `UPDATE auctions SET current_bid = ?, bid_count = bid_count + 1, leader = ?, closes_at = ?, extended = ? WHERE id = ?`,
  ).run(price, newLeader, guard.closesAt, guard.extended, lot.id)
  db.prepare(`UPDATE auction_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rival.id)
  if (lot.bid_count === 2 || price > lot.estimate_high * 1.25) {
    logActivity('auction', `${name}: $${price.toFixed(2)} — ${pick(DRAMA)}${guard.didExtend ? ' Snipe guard extended 45s!' : ''}`)
  }
  return { outbid: false, price, didExtend: guard.didExtend, leader: newLeader }
}

function npcWarPass() {
  const now = Date.now()
  const tickSlot = Math.floor(now / 20_000)
  const lots = db.prepare(`SELECT * FROM auctions WHERE status = 'live'`).all() as AuctionLotRow[]
  for (let raw of lots) {
    ensureAuctionRivals(raw)
    const fresh = db.prepare(`SELECT * FROM auctions WHERE id = ? AND status = 'live'`).get(raw.id) as AuctionLotRow | undefined
    if (!fresh) continue
    const lot = fresh
    const rivals = db.prepare(`SELECT * FROM auction_rivals WHERE auction_id = ? ORDER BY id`).all(lot.id) as RivalRow[]
    if (rivals.length === 0) continue
    const msLeft = new Date(lot.closes_at).getTime() - now
    const age = now - new Date(lot.opened_at).getTime()
    const canAct = (r: RivalRow) => {
      if (r.name === lot.leader) return false
      if (r.max_bid < nextBid(lot.current_bid)) return false
      switch (r.style) {
        case 'desperate':
          return age >= 20_000
        case 'sniper':
          return msLeft > 0 && msLeft <= 30_000
        case 'casual':
          return r.bids_made === 0 && lot.bid_count === 0 && age >= 10_000
        case 'steady':
          return age >= 40_000 && (tickSlot + r.id) % 2 === 0
        case 'collector':
          return age >= 30_000 && (tickSlot + r.id) % 2 === 0
      }
    }
    const order: RivalStyle[] = msLeft <= 30_000
      ? ['sniper', 'desperate', 'collector', 'steady', 'casual']
      : ['desperate', 'collector', 'steady', 'casual', 'sniper']
    let challenger: RivalRow | undefined
    for (const style of order) {
      const group = rivals.filter((r) => r.style === style && canAct(r))
      if (group.length > 0) {
        challenger = group[tickSlot % group.length]
        break
      }
    }
    if (!challenger) continue
    rivalChallenge(lot, challenger)
  }
}

/** Your bid — escrows your full max, proxy-counters rivals, refunds if beaten. */
export function placeBid(auctionId: number, maxBid: number): {
  ok: boolean; error?: string; escrowed?: number; minBid?: number; message?: string; outbid?: boolean
} {
  let lot = db.prepare(`SELECT * FROM auctions WHERE id = ? AND status = 'live'`).get(auctionId) as AuctionLotRow | undefined
  if (!lot) return { ok: false, error: 'Lot is not live' }
  if (lot.seller === 'you') return { ok: false, error: "That's your own lot — no self-bidding" }
  // First-use tutorial gate: any real bid attempt counts as taught.
  if (getMeta('tut:auction') !== '1') setMeta('tut:auction', '1')
  const msLeft = new Date(lot.closes_at).getTime() - Date.now()
  if (msLeft <= 0) return { ok: false, error: 'The hammer already fell' }
  ensureAuctionRivals(lot)
  lot = db.prepare(`SELECT * FROM auctions WHERE id = ? AND status = 'live'`).get(auctionId) as AuctionLotRow
  const bid = round2(maxBid)
  if (!(bid > 0) || !Number.isFinite(bid)) return { ok: false, error: 'Enter a bid first' }
  const name = cardName(lot.card_id)

  if (lot.leader === 'you' && lot.my_escrow > 0) {
    // Raising your own max: escrow grows, hammer price doesn't move.
    if (bid <= lot.my_escrow) return { ok: false, error: `Your max is already $${lot.my_escrow.toFixed(2)} — raise it to stay ahead` }
    const extra = round2(bid - lot.my_escrow)
    const gs = db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number }
    if (gs.cash < extra) return { ok: false, error: `Escrow needs $${extra.toFixed(2)} — not enough cash` }
    db.prepare(`UPDATE game_state SET cash = cash - ? WHERE id = 1`).run(extra)
    const now = Date.now()
    const guard = applySnipeGuard(lot, now)
    db.prepare(`UPDATE auctions SET my_escrow = ?, closes_at = ?, extended = ? WHERE id = ?`).run(bid, guard.closesAt, guard.extended, lot.id)
    logActivity('auction', `You raised your max to $${bid.toFixed(2)} on ${name}. Escrow locked: $${bid.toFixed(2)}.`)
    return {
      ok: true, escrowed: bid, minBid: nextBid(lot.current_bid), outbid: false,
      message: `Max raised to $${bid.toFixed(2)} — escrow topped up $${extra.toFixed(2)}.${guard.didExtend ? ' Extended 45s!' : ''}`,
    }
  }

  const minBid = lot.current_bid > 0 ? nextBid(lot.current_bid) : 0.5
  if (bid < minBid) return { ok: false, error: `Bid at least $${minBid.toFixed(2)}` }
  const gs = db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number }
  const available = gs.cash + (lot.my_escrow > 0 ? lot.my_escrow : 0)
  if (available < bid) return { ok: false, error: `Escrow needs $${bid.toFixed(2)} — not enough cash` }
  // Return any stale escrow from an earlier outbid before locking the new one.
  if (lot.my_escrow > 0) {
    db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(lot.my_escrow)
    db.prepare(`UPDATE auctions SET my_escrow = 0 WHERE id = ?`).run(lot.id)
  }

  const rivalLeader = lot.leader && lot.leader !== 'you'
    ? db.prepare(`SELECT * FROM auction_rivals WHERE auction_id = ? AND name = ? LIMIT 1`).get(lot.id, lot.leader) as RivalRow | undefined
    : undefined

  if (rivalLeader && bid <= rivalLeader.max_bid) {
    // The leader's hidden max covers your bid: you are outbid at once.
    const price = round2(Math.max(lot.current_bid, bid))
    const now = Date.now()
    const guard = applySnipeGuard(lot, now)
    db.prepare(
      `UPDATE auctions SET current_bid = ?, bid_count = bid_count + 1, closes_at = ?, extended = ? WHERE id = ?`,
    ).run(price, guard.closesAt, guard.extended, lot.id)
    db.prepare(`UPDATE auction_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(rivalLeader.id)
    logActivity('auction', `Outbid immediately on ${name} — ${rivalLeader.name}'s hidden max beat your $${bid.toFixed(2)}. Still leading at $${price.toFixed(2)}.${guard.didExtend ? ' Snipe guard extended 45s!' : ''}`)
    return {
      ok: true, escrowed: 0, minBid: nextBid(price), outbid: true,
      message: `Outbid immediately — ${rivalLeader.name}'s max beat your $${bid.toFixed(2)}. Still at $${price.toFixed(2)}. No escrow held.${guard.didExtend ? ' Extended 45s!' : ''}`,
    }
  }

  const now = Date.now()
  const guard = applySnipeGuard(lot, now)
  const price = rivalLeader
    ? round2(Math.max(minBid, Math.min(bid, nextBid(rivalLeader.max_bid))))
    : minBid
  db.prepare(`UPDATE game_state SET cash = cash - ? WHERE id = 1`).run(bid)
  db.prepare(
    `UPDATE auctions SET current_bid = ?, bid_count = bid_count + 1, leader = 'you', my_escrow = ?,
     closes_at = ?, extended = ? WHERE id = ?`,
  ).run(price, bid, guard.closesAt, guard.extended, lot.id)
  logActivity('auction', `You bid up to $${bid.toFixed(2)} on ${name}. Escrow locked: $${bid.toFixed(2)}.${guard.didExtend ? ' Snipe guard extended 45s.' : ''}`)

  // Desperate bidders answer at once — no waiting for the next tick.
  let fresh = db.prepare(`SELECT * FROM auctions WHERE id = ?`).get(lot.id) as AuctionLotRow
  const desperate = db
    .prepare(`SELECT * FROM auction_rivals WHERE auction_id = ? AND style = 'desperate' ORDER BY max_bid DESC`)
    .all(lot.id) as RivalRow[]
  let outbidNow: string | null = null
  for (const d of desperate) {
    fresh = db.prepare(`SELECT * FROM auctions WHERE id = ?`).get(lot.id) as AuctionLotRow
    if (fresh.leader !== 'you') break
    if (d.name === fresh.leader) continue
    const res = rivalChallenge(fresh, d)
    if (res?.outbid) outbidNow = d.name
  }
  fresh = db.prepare(`SELECT * FROM auctions WHERE id = ?`).get(lot.id) as AuctionLotRow

  if (outbidNow || fresh.leader !== 'you') {
    return {
      ok: true, escrowed: 0, minBid: nextBid(fresh.current_bid), outbid: true,
      message: `Outbid immediately by ${fresh.leader ?? outbidNow} at $${fresh.current_bid.toFixed(2)} — your $${bid.toFixed(2)} escrow was returned.`,
    }
  }
  return {
    ok: true, escrowed: bid, minBid: nextBid(fresh.current_bid), outbid: false,
    message: `Max bid $${bid.toFixed(2)} locked. You lead at $${fresh.current_bid.toFixed(2)}.${guard.didExtend ? ' Extended 45s!' : ''}`,
  }
}

// ---------------------------------------------------------------------------
// Settlement — hammers fall, escrow unwinds, slabs and singles change hands
// ---------------------------------------------------------------------------

function settlePass() {
  const lots = db
    .prepare(`SELECT * FROM auctions WHERE status = 'live' AND closes_at <= ?`)
    .all(nowIso()) as AuctionLotRow[]

  for (const lot of lots) {
    const name = cardName(lot.card_id)
    const unsold = lot.bid_count === 0

    if (unsold) {
      db.prepare(`UPDATE auctions SET status = 'passed' WHERE id = ?`).run(lot.id)
      if (lot.seller === 'you') {
        db.prepare(`UPDATE inventory SET status = 'collection', listing_price = NULL WHERE id = ?`).run(lot.inventory_id)
        logActivity('auction', `${name} failed to sell at auction — it's back in your collection.`)
      }
      continue
    }

    const hammer = lot.current_bid
    db.prepare(`UPDATE auctions SET status = 'won', final_bid = ?, settled_at = ? WHERE id = ?`).run(hammer, nowIso(), lot.id)

    if (lot.leader === 'you') {
      const refund = round2(lot.my_escrow - hammer)
      if (refund > 0) db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(refund)
      else if (refund < 0) db.prepare(`UPDATE game_state SET cash = cash - ? WHERE id = 1`).run(-refund)
      const gradeForDb = lot.graded_grade
      const ins = db.prepare(
        `INSERT INTO inventory (card_id, variant, condition, quantity, status, graded_grade, acquired_via, cost_basis, acquired_at)
         VALUES (?, ?, ?, 1, 'collection', ?, 'auction', ?, ?)`,
      ).run(lot.card_id, lot.variant, lot.condition, gradeForDb, hammer, nowIso())
      // Auction lots are consigned second-hand cardboard — the dice can land a counterfeit.
      import('./auth').then((a) => a.stampRisk(Number(ins.lastInsertRowid), lot.card_id, lot.variant, lot.condition, 'auction', `auction:${lot.id}`)).catch(() => {})
      const deal = hammer < lot.anchor * 0.9 ? 'Under market — nice.' : hammer > lot.anchor * 1.2 ? 'Above market. Love is expensive.' : 'About market.'
      logActivity('auction', `YOU WON ${name}${lot.graded_grade ? ` (${lot.graded_grade})` : ''} for $${hammer.toFixed(2)} — ${deal}`)
    } else if (lot.seller === 'you') {
      const proceeds = round2(hammer * 0.85)
      const cost = (db.prepare(`SELECT cost_basis FROM inventory WHERE id = ?`).get(lot.inventory_id) as { cost_basis: number })?.cost_basis ?? 0
      const fee = round2(hammer - proceeds)
      const profit = round2(proceeds - cost)
      db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(proceeds)
      db.prepare(`UPDATE inventory SET status = 'sold', quantity = 0 WHERE id = ?`).run(lot.inventory_id)
      db.prepare(
        `INSERT INTO sale_history (inventory_id, card_id, variant, condition, quantity, sale_price, cost_basis, fee, profit, buyer, sale_type, sold_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 'auction', ?)`,
      ).run(lot.inventory_id, lot.card_id, lot.variant, lot.condition, proceeds, cost, fee, profit, lot.leader ?? 'auction', nowIso())
      logActivity('auction', `Your ${name} hammered for $${hammer.toFixed(2)} — $${proceeds.toFixed(2)} to you after the house's 15%.`)
    } else {
      logActivity('auction', `${name} sold for $${hammer.toFixed(2)} to ${lot.leader}.`)
    }

    // If you were outbid on a house lot, any leftover escrow comes straight back.
    if (lot.leader !== 'you' && lot.my_escrow > 0) {
      db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(lot.my_escrow)
      logActivity('auction', `Outbid on ${name} — $${lot.my_escrow.toFixed(2)} escrow returned.`)
    }
  }
}

// ---------------------------------------------------------------------------
// Consignment — put YOUR card on the block
// ---------------------------------------------------------------------------

export function consignCard(inventoryId: number) {
  const row = db
    .prepare(`SELECT i.*, c.name FROM inventory i JOIN cards c ON c.id = i.card_id WHERE i.id = ? AND i.status = 'collection'`)
    .get(inventoryId) as { id: number; card_id: string; condition: string; graded_grade: string | null; name: string; fake_revealed: number; is_fake: number } | undefined
  if (!row) return { ok: false, error: 'Card not available to consign' }
  const deckErr = deckGuardCard(row.card_id)
  if (deckErr) return { ok: false, error: deckErr }
  // AUTH META: known fakes trade nowhere but the training wall — and no
  // auction house is authenticating on the player's word.
  if (row.fake_revealed || row.is_fake) return { ok: false, error: 'Known counterfeit — buylist shops pay $1 flat for it (Inventory → Authentication)' }
  const anchor = row.graded_grade ? gradedPriceOf(row.card_id, row.graded_grade).usd : valueOf(row.card_id, 'normal', (row.condition as Condition) || 'NM')
  if (anchor <= 0) return { ok: false, error: 'No market data for that card yet' }

  const open = round2(anchor * 1.1)
  const dur = rand(15, 30) * 60_000
  let auctionId = 0
  db.transaction(() => {
    db.prepare(`UPDATE inventory SET status = 'listed', listed_at = ? WHERE id = ?`).run(nowIso(), row.id)
    const res = db.prepare(
      `INSERT INTO auctions (card_id, variant, condition, graded_grade, seller, inventory_id, anchor, estimate_low, estimate_high, current_bid, opened_at, closes_at, status)
       VALUES (?, 'normal', ?, ?, 'you', ?, ?, ?, ?, ?, ?, ?, 'live')`,
    ).run(row.card_id, row.condition, row.graded_grade, row.id, round2(anchor), round2(anchor * 0.9), round2(anchor * 1.6), open, nowIso(), new Date(Date.now() + dur).toISOString())
    auctionId = Number(res.lastInsertRowid)
  })()
  seedAuctionRivals(auctionId, Math.max(round2(anchor), open), false)
  logActivity('auction', `You consigned ${row.name} — bidding opens at $${open.toFixed(2)} (est. $${round2(anchor * 0.9).toFixed(2)}+).`)
  return { ok: true, open, message: `${row.name} on the block — opening $${open.toFixed(2)}.` }
}

// ---------------------------------------------------------------------------
// Read models + tick
// ---------------------------------------------------------------------------

export function listLots() {
  const live = db
    .prepare(
      `SELECT a.*, c.name, c.image_small, c.rarity, s.name AS set_name
       FROM auctions a JOIN cards c ON c.id = a.card_id JOIN sets s ON s.id = c.set_id
       WHERE a.status = 'live' ORDER BY a.closes_at ASC`,
    )
    .all() as (Record<string, unknown> & AuctionLotRow)[]
  for (const lot of live) {
    if (!lot.rivals_seeded) ensureAuctionRivals(lot)
  }
  const closed = db
    .prepare(
      `SELECT a.*, c.name, c.image_small, s.name AS set_name
       FROM auctions a JOIN cards c ON c.id = a.card_id JOIN sets s ON s.id = c.set_id
       WHERE a.status != 'live' ORDER BY a.settled_at DESC NULLS LAST LIMIT 12`,
    )
    .all() as Record<string, unknown>[]
  return { live, closed }
}

export function auctionTick() {
  settlePass()
  // CONSTANT INFLUX — the house keeps a rolling floor of ~10 live lots at all
  // times (target wobbles 7–13 so the room breathes), spawning up to two per
  // tick, and lot windows are shortened so lots are always starting AND
  // ending. The board never goes quiet: bid now or watch it close.
  const target = 10 + Math.floor(Math.random() * 4) - Math.floor(Math.random() * 4) // 7..13
  const liveCount = (db.prepare(`SELECT COUNT(*) AS n FROM auctions WHERE status = 'live' AND seller = 'house'`).get() as { n: number }).n

  let toSpawn = Math.min(2, Math.max(0, target - liveCount))
  while (toSpawn > 0) {
    spawnLot()
    toSpawn--
  }
  npcWarPass()
}
