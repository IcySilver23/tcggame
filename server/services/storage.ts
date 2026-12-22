import { db, nowIso, logActivity } from '../lib/db'
import { valueOf, CONDITION_MULT, round2, type Condition } from './market'
import * as vault from './vault'

// The scrap dealer's street rate — shared with the auto-scrap overflow policy
// (vault.ts), so a haul sort and an overflow scrap never pay different rates.
const BULK_RATE = vault.BULK_RATE

// ---------------------------------------------------------------------------
// STORAGE UNIT AUCTIONS — the locker gamble. Facilities roll new delinquent
// units onto the block every so often; each lists a blind starting bid and a
// one-line peek (a sealed bin label, not the contents). You bid against NPC
// pickers who have their own hidden limit and their own way of bidding:
// casual pickers may never notice the unit, steady ones raise in steps,
// snipers wait for the last seconds, and desperate ones answer every bid
// immediately. Win, and the roll-up door rattles open: sort the haul card by
// card into the binder or the junk pile — the junk pile pays out instantly at
// bulk rates (the scrap dealer buys by the pound), the binder keeps everything
// else at an even per-card cost basis. Roughly one locker in ten hides a real
// collection.
// ---------------------------------------------------------------------------

type Flavor = { id: string; label: string; blurb: string; minV: number; maxV: number; size: [number, number]; conds: Condition[]; collectionChance: number }

const FLAVORS: Flavor[] = [
  {
    id: 'junk_drawer',
    label: 'Junk drawer',
    blurb: 'Someone\'s abandoned odds and ends. Mostly a loss — sometimes a lesson.',
    minV: 0.05, maxV: 1.5, size: [12, 30], conds: ['MP', 'HP', 'DM'], collectionChance: 0.02,
  },
  {
    id: 'random_locker',
    label: 'Random locker',
    blurb: 'The everyday delinquency clean-out: boxes of who-knows-what.',
    minV: 0.1, maxV: 12, size: [15, 40], conds: ['NM', 'NM', 'LP', 'MP', 'HP'], collectionChance: 0.08,
  },
  {
    id: 'collector_unit',
    label: 'Collector\'s unit',
    blurb: 'The neighbors say someone in a Charizard shirt rented this one. Bidding gets spicy.',
    minV: 0.5, maxV: 60, size: [20, 45], conds: ['NM', 'NM', 'NM', 'LP', 'MP'], collectionChance: 0.18,
  },
  {
    id: 'hoarder_dream',
    label: 'Hoarder\'s dream',
    blurb: 'Packed floor to ceiling. The auctioneer\'s voice cracks when he starts it.',
    minV: 0.25, maxV: 200, size: [30, 60], conds: ['NM', 'NM', 'LP', 'LP', 'MP', 'HP', 'DM'], collectionChance: 0.3,
  },
]

const FACILITIES = ['Sunbelt Self Storage', 'U-Stor-It on Fairview', 'LockTite storage Co.', 'Route 9 Mini Storage', 'Greenfield Lockups']
const UNIT_ROWS = ['A', 'B', 'C', 'D', 'E']

type RivalStyle = 'casual' | 'steady' | 'collector' | 'sniper' | 'desperate'
type RivalRow = {
  id: number; unit_id: number; name: string; style: RivalStyle
  max_bid: number; bids_made: number; created_at: string
}

const RIVAL_NAMES: Record<RivalStyle, string[]> = {
  casual: ["Pickin' Paula", 'Dumpster Dave', 'Quiet Lou', 'Binder Bob'],
  steady: ['Locker Larry', 'Storage Steve', 'Auction Annie', 'FlipZone Fred'],
  collector: ['Backlot Bruno', 'Vintage Vanessa'],
  sniper: ['LastSecond Lena', 'Snipey Sam'],
  desperate: ['Desperate Dan', 'BidWar Benny'],
}

// How many pickers even notice a unit, by flavor (0–4).
const RIVAL_COUNT_WEIGHTS: Record<string, number[]> = {
  junk_drawer: [0.4, 0.4, 0.2],
  random_locker: [0.22, 0.35, 0.28, 0.15],
  collector_unit: [0.1, 0.2, 0.35, 0.25, 0.1],
  hoarder_dream: [0.05, 0.15, 0.3, 0.3, 0.2],
}

const STYLE_POOL: Record<string, RivalStyle[]> = {
  junk_drawer: ['casual', 'casual', 'casual', 'steady', 'sniper'],
  random_locker: ['casual', 'casual', 'steady', 'steady', 'collector', 'sniper', 'desperate'],
  collector_unit: ['steady', 'collector', 'collector', 'sniper', 'sniper', 'desperate', 'desperate'],
  hoarder_dream: ['steady', 'collector', 'collector', 'sniper', 'sniper', 'desperate', 'desperate', 'casual'],
}

// Once bidding starts the auctioneer runs the countdown: a bid resets it, and
// a sniper can only strike inside its last few seconds. No instant win from
// clicking fast — the hammer falls after the room has had its say.
const HAMMER_MS = 12_000
const SNIPE_WINDOW_MS = 4_500

function flavorInfo(id: string) { return FLAVORS.find((f) => f.id === id) ?? FLAVORS[1] }

function rand(min: number, max: number) { return min + Math.random() * (max - min) }
function randInt(min: number, max: number) { return Math.floor(rand(min, max + 1)) }
function pick<T>(arr: T[]): T { return arr[Math.floor(Math.random() * arr.length)] }

function bidIncrement(price: number) { return Math.max(0.5, round2(price * 0.05)) }

function rollCount(weights: number[]) {
  const roll = Math.random()
  let sum = 0
  for (let i = 0; i < weights.length; i++) {
    sum += weights[i]
    if (roll < sum) return i
  }
  return weights.length - 1
}

function rivalMaxFor(style: RivalStyle, trueValue: number) {
  const mult = {
    casual: rand(0.35, 0.8),
    steady: rand(0.7, 1.05),
    collector: rand(0.9, 1.25),
    sniper: rand(0.8, 1.2),
    desperate: rand(1.1, 1.6),
  }[style]
  return round2(Math.max(1, trueValue * mult))
}

// ---------------------------------------------------------------------------
// Spawning — a unit or two shows up most game days; windows last ~2 game days.
// ---------------------------------------------------------------------------

export function spawnUnits() {
  const openCount = (db.prepare(`SELECT COUNT(*) AS n FROM storage_units WHERE status = 'open'`).get() as { n: number }).n
  if (openCount >= 4) return
  if (Math.random() > 0.35) return // most ticks: nothing new on the block

  const prof = pick(FLAVORS)
  const code = `${pick(UNIT_ROWS)}-${randInt(1, 48)}`
  const insert = db.prepare(
    `INSERT INTO storage_units (facility, unit_code, flavor, street_price, current_bid, closes_at) VALUES (?, ?, ?, ?, ?, ?)`,
  )
  // Anchor the ask loosely to expected contents so the gamble isn't pure noise.
  const expected = expectedValueFor(prof)
  const street = Math.max(5, round2(expected * rand(0.35, 0.7)))
  const res = insert.run(pick(FACILITIES), code, prof.id, street, street, new Date(Date.now() + rand(30, 55) * 3_600_000).toISOString())
  const u = db.prepare(`SELECT * FROM storage_units WHERE id = ?`).get(Number(res.lastInsertRowid)) as UnitRow
  seedRivals(u)
}

/** Rough expected contents value for a flavor, from real priced cards. */
function expectedValueFor(prof: Flavor): number {
  const row = db
    .prepare(
      `SELECT AVG(p.market) AS m FROM cards c
       JOIN price_records p ON p.card_id = c.id AND p.kind = 'tcgplayer' AND p.market IS NOT NULL
       WHERE c.rarity IS NOT NULL AND c.rarity != '' AND p.market >= ? AND p.market <= ?`,
    )
    .get(prof.minV, prof.maxV) as { m: number | null }
  const avg = row.m ?? 0.6
  const n = randInt(prof.size[0], prof.size[1])
  const base = avg * n * 0.75 // condition discounts
  // The collection jackpot skews the mean upward for everyone.
  return base * (1 + prof.collectionChance * 6)
}

// ---------------------------------------------------------------------------
// Unit generation — contents drawn from the real priced catalog
// ---------------------------------------------------------------------------

function generateContents(prof: Flavor): { card_id: string; condition: Condition; hidden_collection: number; value: number }[] {
  const pool = db
    .prepare(
      `SELECT c.id, (SELECT market FROM price_records pr WHERE pr.card_id = c.id AND pr.kind = 'tcgplayer' AND pr.market IS NOT NULL ORDER BY retrieved_at DESC LIMIT 1) AS m
       FROM cards c WHERE c.rarity IS NOT NULL AND c.rarity != ''
       ORDER BY RANDOM() LIMIT 600`,
    )
    .all() as { id: string; m: number | null }[]
  const valued = pool.filter((p) => p.m != null && p.m >= prof.minV && p.m <= prof.maxV)
  if (valued.length < 5) return []

  const n = Math.min(randInt(prof.size[0], prof.size[1]), valued.length)
  const out: { card_id: string; condition: Condition; hidden_collection: number; value: number }[] = []
  const isCollection = Math.random() < prof.collectionChance
  let collectionBudget = isCollection ? randInt(4, 9) : 0

  const used = new Set<string>()
  for (let i = 0; i < n; i++) {
    const c = pick(valued)
    if (used.has(c.id)) continue
    used.add(c.id)
    let cond = pick(prof.conds)
    let inCollection = false
    // The found collection: near-mint high-value cards tucked in card-saver boxes.
    if (collectionBudget > 0) {
      const worthMore = valued.filter((v) => (v.m ?? 0) >= 8)
      if (worthMore.length > 0 && Math.random() < 0.5) {
        const cc = pick(worthMore)
        if (!used.has(cc.id)) {
          used.add(cc.id)
          out.push({ card_id: cc.id, condition: 'NM', hidden_collection: 1, value: valueOf(cc.id, 'normal', 'NM') })
          collectionBudget--
          continue
        }
        continue
      }
      collectionBudget--
      cond = 'NM'
      inCollection = out.length >= 0 && Math.random() < 0.4
    }
    out.push({ card_id: c.id, condition: cond, hidden_collection: inCollection ? 1 : 0, value: valueOf(c.id, 'normal', cond) })
  }
  return out
}

// ---------------------------------------------------------------------------
// Read model — the block: open units + your history
// ---------------------------------------------------------------------------

type UnitRow = {
  id: number; facility: string; unit_code: string; flavor: string
  street_price: number; contents_value: number | null; winner_bid: number | null
  status: string; closes_at: string; opened_by: string | null; opened_at: string | null
  current_bid: number; current_bidder: string; bid_count: number
  hammer_at: string | null; extended: number; rivals_seeded: number
}

/** A "peek": a flavor-tinted one-liner plus the smell of the door, never numbers. */
function peekFor(u: UnitRow) {
  const f = flavorInfo(u.flavor)
  const lines: Record<string, string[]> = {
    junk_drawer: ['Cardboard dust and old magazines.', 'A single PG-rated binder, face-down.', 'Empty longboxes. Emphasis on empty.'],
    random_locker: ['Sealed banker\'s boxes, taped shut.', 'A filing cabinet and two totes.', 'Christmas decorations... hopefully on top.'],
    collector_unit: ['Card-saver boxes stacked like bricks.', 'A graded-slab case under a moving blanket.', 'Toploader brick, sealed, dusty.'],
    hoarder_dream: ['Floor-to-ceiling: no back wall visible.', 'The door is hard to open — it\'s that full.', 'Something heavy under a tarp.'],
  }
  return { label: f.label, blurb: f.blurb, line: pick(lines[u.flavor] ?? lines.random_locker) }
}

/** Generate and store the haul once, so the hidden contents, the haul reveal
 *  and the rivals' private limits all refer to the same locker. */
function ensureContents(u: UnitRow) {
  const existing = (db.prepare(`SELECT COUNT(*) AS n FROM storage_unit_cards WHERE unit_id = ?`).get(u.id) as { n: number }).n
  if (existing === 0) {
    const prof = flavorInfo(u.flavor)
    const generated = generateContents(prof)
    const ins = db.prepare(`INSERT INTO storage_unit_cards (unit_id, card_id, condition, hidden_collection) VALUES (?, ?, ?, ?)`)
    const tx = db.transaction(() => {
      for (const c of generated) ins.run(u.id, c.card_id, c.condition, c.hidden_collection)
      const trueValue = round2(generated.reduce((a, c) => a + c.value, 0))
      db.prepare(`UPDATE storage_units SET contents_value = ? WHERE id = ?`).run(trueValue, u.id)
      u.contents_value = trueValue
    })
    tx()
  } else if (u.contents_value == null) {
    const rows = db.prepare(`SELECT card_id, condition FROM storage_unit_cards WHERE unit_id = ?`).all(u.id) as { card_id: string; condition: Condition }[]
    const trueValue = round2(rows.reduce((a, r) => a + valueOf(r.card_id, 'normal', r.condition), 0))
    db.prepare(`UPDATE storage_units SET contents_value = ? WHERE id = ?`).run(trueValue, u.id)
    u.contents_value = trueValue
  }
}

/** Give a unit its persistent roster of rival pickers (once). Zero rivals is
 *  a real outcome: the unit goes unnoticed and can be won at the opening bid. */
function seedRivals(u: UnitRow) {
  if (u.rivals_seeded) return
  ensureContents(u)
  const prof = flavorInfo(u.flavor)
  const trueValue = u.contents_value ?? 0
  const count = rollCount(RIVAL_COUNT_WEIGHTS[u.flavor] ?? RIVAL_COUNT_WEIGHTS.random_locker)
  const styles = STYLE_POOL[u.flavor] ?? STYLE_POOL.random_locker
  const usedNames = new Set<string>()
  const ins = db.prepare(
    `INSERT INTO storage_unit_rivals (unit_id, name, style, max_bid, created_at) VALUES (?, ?, ?, ?, ?)`,
  )
  db.transaction(() => {
    for (let i = 0; i < count; i++) {
      const style = pick(styles)
      const names = RIVAL_NAMES[style].filter((n) => !usedNames.has(n))
      if (names.length === 0) continue
      const name = pick(names)
      usedNames.add(name)
      ins.run(u.id, name, style, rivalMaxFor(style, trueValue), nowIso())
    }
    db.prepare(`UPDATE storage_units SET rivals_seeded = 1 WHERE id = ?`).run(u.id)
  })()
  u.rivals_seeded = 1
}

function ensureReady(u: UnitRow) {
  if (!u.rivals_seeded) seedRivals(u)
  else if (u.contents_value == null) ensureContents(u)
}

function minNextBid(u: UnitRow) {
  if (u.bid_count === 0 || !u.current_bid || u.current_bid <= 0) return round2(Math.max(u.street_price, u.current_bid || 0))
  return round2(u.current_bid + bidIncrement(u.current_bid))
}

export function unitsSection() {
  const open = db
    .prepare(`SELECT * FROM storage_units WHERE status = 'open' ORDER BY closes_at ASC`)
    .all() as UnitRow[]
  const history = db
    .prepare(`SELECT * FROM storage_units WHERE status != 'open' ORDER BY id DESC LIMIT 12`)
    .all() as UnitRow[]
  return {
    units: open.map((raw) => {
      ensureReady(raw)
      const u = db.prepare(`SELECT * FROM storage_units WHERE id = ?`).get(raw.id) as UnitRow
      const f = flavorInfo(u.flavor)
      return {
        id: u.id,
        facility: u.facility,
        unit_code: u.unit_code,
        flavor: u.flavor,
        flavor_label: f.label,
        flavor_blurb: f.blurb,
        street_price: u.street_price,
        peek: peekFor(u),
        closes_at: u.closes_at,
        minutes_left: Math.max(0, Math.round((new Date(u.closes_at).getTime() - Date.now()) / 60_000)),
        current_bid: round2(u.current_bid || u.street_price),
        current_bidder: u.bid_count > 0 ? (u.current_bidder || 'no bids yet') : 'no bids yet',
        min_next: minNextBid(u),
        bid_count: u.bid_count,
        hammer_at: u.hammer_at,
      }
    }),
    history: history.map((u) => ({
      id: u.id,
      unit_code: u.unit_code,
      facility: u.facility,
      flavor_label: flavorInfo(u.flavor).label,
      paid: u.winner_bid,
      contents_value: u.contents_value,
      profit: u.winner_bid != null && u.contents_value != null ? round2(u.contents_value - u.winner_bid) : null,
      won: (u.status === 'won' || u.status === 'settled') && u.winner_bid != null && u.opened_by == null,
      passed: u.status === 'settled' && u.winner_bid == null,
    })),
    bulkRate: BULK_RATE,
  }
}

// ---------------------------------------------------------------------------
// Bidding — you against a room of persistent pickers with hidden limits
// ---------------------------------------------------------------------------

export function placeBid(unitId: number, amount: number) {
  let u = db.prepare(`SELECT * FROM storage_units WHERE id = ? AND status = 'open'`).get(unitId) as UnitRow | undefined
  if (!u) return { ok: false as const, error: 'That locker already closed' }
  if (new Date(u.closes_at).getTime() <= Date.now()) return { ok: false as const, error: 'The gavel already fell' }
  const amt = round2(amount)
  if (!(amt > 0) || !Number.isFinite(amt)) return { ok: false as const, error: 'Enter a bid first' }

  ensureReady(u)
  u = db.prepare(`SELECT * FROM storage_units WHERE id = ? AND status = 'open'`).get(unitId) as UnitRow | undefined
  if (!u) return { ok: false as const, error: 'That locker already closed' }

  if (u.current_bidder === 'you' && u.bid_count > 0) {
    return { ok: false as const, error: `You're already leading at $${round2(u.current_bid).toFixed(2)} — wait for a rival or the hammer` }
  }
  const min = minNextBid(u)
  if (amt < min) {
    return {
      ok: false as const,
      error: u.bid_count > 0
        ? `Bid at least $${min.toFixed(2)} — ${u.current_bidder} is at $${round2(u.current_bid).toFixed(2)}`
        : `Opening bid is $${min.toFixed(2)}`,
    }
  }
  const state = db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number }
  if (state.cash < amt) return { ok: false as const, error: `Not enough cash (need $${amt.toFixed(2)})` }

  const now = Date.now()
  const hammerAt = new Date(now + HAMMER_MS).toISOString()
  let counter: number | null = null
  let counterName: string | null = null

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE storage_units SET current_bid = ?, current_bidder = 'you', bid_count = bid_count + 1,
       hammer_at = ?, extended = 0, opened_at = COALESCE(opened_at, ?) WHERE id = ?`,
    ).run(amt, hammerAt, nowIso(), u!.id)
    logActivity('storage', `${u!.facility} unit ${u!.unit_code}: you bid $${amt.toFixed(2)}.`, 0)

    // Persistent pickers, not a fresh dice roll on every click. A sniping
    // picker deliberately waits; everyone else answers in style order and
    // never bids more than their hidden limit.
    const rivals = db.prepare(`SELECT * FROM storage_unit_rivals WHERE unit_id = ? ORDER BY id`).all(u!.id) as RivalRow[]
    const eligible = rivals.filter((r) => r.max_bid > amt)
    const order: RivalStyle[] = ['desperate', 'collector', 'steady', 'casual']
    let responder: RivalRow | undefined
    for (const style of order) {
      const group = eligible.filter((r) => r.style === style)
      // A casual picker bids once and then vanishes.
      const usable = style === 'casual' ? group.filter((r) => r.bids_made === 0) : group
      if (usable.length > 0) { responder = pick(usable); break }
    }
    if (responder) {
      const next = round2(Math.min(responder.max_bid, amt + bidIncrement(amt)))
      if (next > amt) {
        db.prepare(
          `UPDATE storage_units SET current_bid = ?, current_bidder = ?, bid_count = bid_count + 1, hammer_at = ?, extended = 0 WHERE id = ?`,
        ).run(next, responder.name, new Date(now + HAMMER_MS).toISOString(), u!.id)
        db.prepare(`UPDATE storage_unit_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(responder.id)
        logActivity('storage', `${u!.facility} unit ${u!.unit_code}: ${responder.name} outbids your $${amt.toFixed(2)} at $${next.toFixed(2)} — raise or walk.`, 0)
        counter = next
        counterName = responder.name
      }
    }
  })
  tx()

  if (counter != null) {
    return {
      ok: true as const, won: false as const, leading: false as const, outbid: true as const,
      counter, bidder: counterName, current: counter, hammerAt: new Date(now + HAMMER_MS).toISOString(),
    }
  }
  return {
    ok: true as const, won: false as const, leading: true as const, outbid: false as const,
    current: amt, bidder: 'you', counter: null, hammerAt,
  }
}

function winUnit(u: UnitRow, bid: number, openedBy: string | null) {
  const cash = (db.prepare(`SELECT cash FROM game_state WHERE id = 1`).get() as { cash: number }).cash
  if (cash < bid) return false
  db.transaction(() => {
    db.prepare(`UPDATE game_state SET cash = cash - ? WHERE id = 1`).run(bid)
    db.prepare(
      `UPDATE storage_units SET status = 'won', winner_bid = ?, contents_value = COALESCE(contents_value, 0),
       opened_by = ?, opened_at = ?, hammer_at = NULL WHERE id = ?`,
    ).run(bid, openedBy, nowIso(), u.id)
  })()
  logActivity('storage', `Won ${u.facility} unit ${u.unit_code} for $${bid.toFixed(2)} — the roll-up door is waiting.`, -bid)
  return true
}

function passUnit(u: UnitRow) {
  db.prepare(
    `UPDATE storage_units SET status = 'settled', winner_bid = NULL, contents_value = COALESCE(contents_value, 0),
     opened_by = 'no bids', hammer_at = NULL WHERE id = ?`,
  ).run(u.id)
  logActivity('storage', `${u.facility} unit ${u.unit_code} passed — nobody bid.`, 0)
}

function settleHammer(raw: UnitRow) {
  const u = db.prepare(`SELECT * FROM storage_units WHERE id = ? AND status = 'open'`).get(raw.id) as UnitRow | undefined
  if (!u || !u.hammer_at) return
  const bid = round2(u.current_bid)
  if (u.bid_count > 0 && u.current_bidder === 'you') {
    if (!winUnit(u, bid, null)) passUnit(u)
    return
  }
  if (u.bid_count > 0 && u.current_bidder && u.current_bidder !== 'no bids yet') {
    db.prepare(
      `UPDATE storage_units SET status = 'settled', winner_bid = ?, contents_value = COALESCE(contents_value, 0),
       opened_by = ?, hammer_at = NULL WHERE id = ?`,
    ).run(bid, u.current_bidder, u.id)
    logActivity('storage', `${u.facility} unit ${u.unit_code} hammered to ${u.current_bidder} at $${bid.toFixed(2)} — you were outbid.`, 0)
    return
  }
  passUnit(u)
}

/** Fast heartbeat for live storage auctions: snipers strike in the final
 *  seconds and the hammer falls when the countdown reaches zero. */
export function storageMicroTick() {
  const now = Date.now()
  const units = db.prepare(`SELECT * FROM storage_units WHERE status = 'open' AND hammer_at IS NOT NULL`).all() as UnitRow[]
  for (const raw of units) {
    const msLeft = new Date(raw.hammer_at!).getTime() - now
    if (msLeft <= 0) { settleHammer(raw); continue }
    if (msLeft <= SNIPE_WINDOW_MS && !raw.extended) {
      const u = db.prepare(`SELECT * FROM storage_units WHERE id = ? AND status = 'open'`).get(raw.id) as UnitRow | undefined
      if (!u || !u.hammer_at) continue
      const snipers = db
        .prepare(`SELECT * FROM storage_unit_rivals WHERE unit_id = ? AND style = 'sniper' AND max_bid > ? ORDER BY max_bid DESC`)
        .all(u.id, u.current_bid) as RivalRow[]
      const sniper = snipers.find((s) => s.name !== u.current_bidder)
      if (!sniper) continue
      const next = round2(Math.min(sniper.max_bid, u.current_bid + bidIncrement(u.current_bid)))
      if (next <= u.current_bid) continue
      const wasYou = u.current_bidder === 'you'
      db.transaction(() => {
        db.prepare(
          `UPDATE storage_units SET current_bid = ?, current_bidder = ?, bid_count = bid_count + 1,
           hammer_at = ?, extended = 1 WHERE id = ?`,
        ).run(next, sniper.name, new Date(now + HAMMER_MS).toISOString(), u.id)
        db.prepare(`UPDATE storage_unit_rivals SET bids_made = bids_made + 1 WHERE id = ?`).run(sniper.id)
      })()
      logActivity('storage', `${u.facility} unit ${u.unit_code}: ${sniper.name} snipes at the last second — $${next.toFixed(2)}${wasYou ? ' over your bid' : ''}.`, 0)
    }
  }
}

// ---------------------------------------------------------------------------
// NPC take at the outer close — an open unit you ignored closes to a picker
// (or passes when nobody noticed it).
// ---------------------------------------------------------------------------

export function storageTick() {
  spawnUnits()
  storageMicroTick()
  const open = db.prepare(`SELECT * FROM storage_units WHERE status = 'open'`).all() as UnitRow[]
  for (const raw of open) {
    if (new Date(raw.closes_at).getTime() > Date.now()) continue
    if (raw.hammer_at) { settleHammer(raw); continue }
    ensureReady(raw)
    const u = db.prepare(`SELECT * FROM storage_units WHERE id = ?`).get(raw.id) as UnitRow
    if (u.current_bidder === 'you' && u.bid_count > 0) {
      if (!winUnit(u, round2(u.current_bid), null)) passUnit(u)
      continue
    }
    if (u.bid_count > 0 && u.current_bidder && u.current_bidder !== 'no bids yet') {
      db.prepare(
        `UPDATE storage_units SET status = 'settled', winner_bid = ?, opened_by = ?, hammer_at = NULL WHERE id = ?`,
      ).run(round2(u.current_bid), u.current_bidder, u.id)
      logActivity('storage', `${u.facility} unit ${u.unit_code} hammered to ${u.current_bidder} at $${round2(u.current_bid).toFixed(2)}.`, 0)
      continue
    }
    const top = db
      .prepare(`SELECT * FROM storage_unit_rivals WHERE unit_id = ? AND max_bid >= ? ORDER BY max_bid DESC LIMIT 1`)
      .get(u.id, u.street_price) as RivalRow | undefined
    if (top) {
      const bid = round2(Math.min(top.max_bid, Math.max(u.street_price, u.street_price + bidIncrement(u.street_price))))
      db.prepare(
        `UPDATE storage_units SET status = 'settled', winner_bid = ?, contents_value = COALESCE(contents_value, 0),
         opened_by = ?, hammer_at = NULL WHERE id = ?`,
      ).run(bid, top.name, u.id)
      logActivity('storage', `${u.facility} unit ${u.unit_code} hammer to ${top.name} at $${bid.toFixed(2)} — you watched it go.`, 0)
    } else {
      passUnit(u)
    }
  }
}

// ---------------------------------------------------------------------------
// Opening the haul — the reveal + the sort
// ---------------------------------------------------------------------------

export type HaulCard = {
  card_id: string; name: string; image_small: string | null; rarity: string | null
  set_name: string; condition: Condition; value: number; hidden_collection: number
}

export function openUnit(unitId: number) {
  const u = db.prepare(`SELECT * FROM storage_units WHERE id = ? AND status = 'won'`).get(unitId) as UnitRow | undefined
  if (!u) return { ok: false as const, error: 'Nothing to open — you have to win the unit first' }
  const rows = db
    .prepare(
      `SELECT suc.card_id, suc.condition, suc.hidden_collection, c.name, c.image_small, c.rarity, s.name AS set_name
       FROM storage_unit_cards suc JOIN cards c ON c.id = suc.card_id JOIN sets s ON s.id = c.set_id
       WHERE suc.unit_id = ?`,
    )
    .all(unitId) as { card_id: string; condition: Condition; hidden_collection: number; name: string; image_small: string | null; rarity: string | null; set_name: string }[]
  const cards: HaulCard[] = rows
    .map((c) => ({ ...c, value: round2(valueOf(c.card_id, 'normal', c.condition)) }))
    .sort((a, b) => b.value - a.value)
  return {
    ok: true as const,
    unit: { id: u.id, facility: u.facility, unit_code: u.unit_code, paid: u.winner_bid },
    contentsValue: u.contents_value,
    collectionFound: cards.some((c) => c.hidden_collection === 1 && c.value >= 8),
    cards,
  }
}

/** Sort the haul: everything listed goes to the binder, the rest sells in bulk. */
export function sortHaul(unitId: number, keepCardIds: string[]) {
  const u = db.prepare(`SELECT * FROM storage_units WHERE id = ? AND status = 'won'`).get(unitId) as UnitRow | undefined
  if (!u) return { ok: false as const, error: 'Unit not won or already sorted' }
  const keep = new Set(keepCardIds)
  const rows = db
    .prepare(`SELECT suc.card_id, suc.condition, suc.hidden_collection FROM storage_unit_cards suc WHERE suc.unit_id = ?`)
    .all(unitId) as { card_id: string; condition: Condition; hidden_collection: number }[]
  if (rows.length === 0) return { ok: false as const, error: 'Unit is empty' }

  const perCard = round2((u.winner_bid ?? 0) / rows.length)
  // Storage & the vault: the haul is bigger than your racks. You can only carry
  // what fits — the rest goes to the scrap dealer at bulk rates whether you
  // wanted it or not. (Haul cards are raw; the vault never sees them.)
  const plannedKeeps = keep.size
  const keepAllowed = vault.trimToCapacity(plannedKeeps)
  const storageWarning = plannedKeeps > keepAllowed
    ? `Locker sort: only ${keepAllowed} of ${plannedKeeps} keeps fit on the racks — the rest went to scrap. Rent a locker to keep a full haul.`
    : null
  const insertInv = db.prepare(
    `INSERT INTO inventory (card_id, variant, condition, quantity, status, acquired_via, acquired_ref, cost_basis, acquired_at)
     VALUES (?, 'normal', ?, 1, 'collection', 'storage_unit', ?, ?, ?)`,
  )
  const stamped: { inventoryId: number; cardId: string; condition: string }[] = []
  const kept: { card_id: string; name: string }[] = []
  let bulkCash = 0
  let bulkCount = 0

  let keptThisSort = 0
  const tx = db.transaction(() => {
    for (const r of rows) {
      const name = (db.prepare(`SELECT name FROM cards WHERE id = ?`).get(r.card_id) as { name: string }).name
      if (keep.has(r.card_id) && keptThisSort < keepAllowed) {
        const res = insertInv.run(r.card_id, r.condition, String(u.id), perCard, nowIso())
        stamped.push({ inventoryId: Number(res.lastInsertRowid), cardId: r.card_id, condition: r.condition })
        kept.push({ card_id: r.card_id, name })
        keptThisSort++
      } else {
        bulkCash += valueOf(r.card_id, 'normal', r.condition) * BULK_RATE
        bulkCount++
      }
    }
    if (bulkCount > 0) {
      const cash = round2(bulkCash)
      db.prepare(`UPDATE game_state SET cash = cash + ? WHERE id = 1`).run(cash)
    }
    db.prepare(`UPDATE storage_units SET status = 'settled' WHERE id = ?`).run(unitId)
  })
  tx()
  // Lockers are uncurated time capsules — high-value keeps can be counterfeit (auth.ts).
  import('./auth').then((a) => a.stampRiskBatch(stamped, 'storage_unit')).catch(() => {})
  if (storageWarning) logActivity('storage', storageWarning, 0)

  const bulkTotal = round2(bulkCash)
  logActivity(
    'storage',
    `Sorted ${u.facility} unit ${u.unit_code}: ${kept.length} card${kept.length === 1 ? '' : 's'} to the binder, ${bulkCount} to the scrap dealer${bulkCount > 0 ? ` (+$${bulkTotal.toFixed(2)})` : ''}.`,
    bulkCount > 0 ? bulkTotal : 0,
  )
  return { ok: true as const, kept: kept.length, bulkCount, bulkCash: bulkTotal }
}
