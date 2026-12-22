import { db, nowIso, logActivity } from '../lib/db'
import { round2, valueOf, withTcgPriceCache } from './market'
import { bandedCeiling, bandText } from './roomband'
import { resolveStack, stackHeat } from './stacks'
import { rollPack } from './packs'
import { listBattlableProducts } from './packbattles'
import { settleStream, sponsorForKind, maybeGenerateOffer } from './sponsors'
import { settleBreakFor, linkBreakFor } from './streamlinks'
import { deckGuardCard, deckGuardInventoryIds } from './deckguard'

// ---------------------------------------------------------------------------
// Streaming room — run your own pack-opening stream. Real product, real rips,
// simulated viewers whose count reacts to what you pull, chat that reacts to
// every card, donations that land on hits. Followers persist as channel stats.
// ---------------------------------------------------------------------------

type LiveRow = {
  id: number
  product_id: string
  product_name: string
  set_id: string
  kind: string
  price: number
  cost_paid: number
  packs_opened: number
  packs_planned: number
  peak_viewers: number
  donations_total: number
  chat_lines: number
  best_card_id: string | null
  best_card_name: string | null
  best_card_value: number | null
  status: string
  started_at: string
  ended_at: string | null
}

type StreamStatsRow = {
  id: number
  followers: number
  total_streams: number
  total_packs: number
  total_donations: number
  best_card_name: string | null
  best_card_value: number | null
}

export type StreamChatLine = { at: number; who: string; avatar: string; text: string }

type RipCard = { cardId: string; isHit: boolean; value: number; variant: string }

// Migration: cost_paid column (refunds unopened packs when a stream wraps early).
try { db.prepare(`ALTER TABLE streams ADD COLUMN cost_paid REAL NOT NULL DEFAULT 0`).run() } catch { /* exists */ }

const nameStmt = db.prepare('SELECT name FROM cards WHERE id = ?')
export function cardName(id: string): string {
  return (nameStmt.get(id) as { name: string } | undefined)?.name ?? id
}

export function liveStream(): LiveRow | undefined {
  return db
    .prepare(`SELECT * FROM streams WHERE status = 'live' ORDER BY id DESC LIMIT 1`)
    .get() as LiveRow | undefined
}

function stats(): StreamStatsRow {
  const row = db
    .prepare(`SELECT * FROM stream_stats WHERE id = 1`)
    .get() as StreamStatsRow | undefined
  if (!row) {
    db.prepare(`INSERT OR IGNORE INTO stream_stats (id, followers) VALUES (1, 120)`).run()
    return db.prepare(`SELECT * FROM stream_stats WHERE id = 1`).get() as StreamStatsRow
  }
  return row
}

function liveState() {
  const st = liveStream()
  if (!st) return null
  return {
    id: st.id,
    product: { id: st.product_id, name: st.product_name, set_id: st.set_id, kind: st.kind, price: st.price },
    packsOpened: st.packs_opened,
    packsPlanned: st.packs_planned,
    viewers: st.peak_viewers,
    peak: st.peak_viewers,
    donationsTotal: st.donations_total,
    chatLines: st.chat_lines,
    best: st.best_card_name ? { name: st.best_card_name, value: st.best_card_value ?? 0 } : null,
  }
}

export function channel() {
  const s = stats()
  const st = liveStream()
  return {
    followers: s.followers,
    totalStreams: s.total_streams,
    totalPacks: s.total_packs,
    totalDonations: s.total_donations,
    bestCardName: s.best_card_name,
    bestCardValue: s.best_card_value,
    live: liveState(),
    // The selling half of the room: the lot on camera, the room's receipts, and
    // the cards you could put up next. Empty while the channel is dark.
    lots: st
      ? streamLotsFor(st.id)
      : { live: null, recent: [], totals: { listed: 0, sold: 0, unsold: 0, gross: 0, fees: 0, net: 0, sellThrough: 0, feePct: Math.round(LOT_FEE * 100) } },
    // The picker loads its own searchable page from /api/stream/sellable; the
    // 3-second channel poll only carries how many copies there are to sell.
    sellableTotal: st ? sellableCount() : 0,
    contract: currentContractSafe(),
    offers: offersSafe(),
  }
}

import { currentContract, listOffers } from './sponsors'
function currentContractSafe() {
  try { return currentContract() } catch { return null }
}
function offersSafe() {
  try { return listOffers() } catch { return [] }
}

export function goLive(productId: string, packs: number) {
  if (liveStream()) return { ok: false as const, error: 'You are already live' }
  const products = listBattlableProducts()
  const p = products.find((x) => x.id === productId)
  if (!p) return { ok: false as const, error: 'Unknown product' }
  const price = round2(p.market_price ?? p.msrp)

  // A pending break owns its product already — this stream rips THAT product
  // free of charge (the break paid for every pack up front). Nothing else may
  // ride along, and the pack count is the one bought with the break.
  const pendingBreakRow = db
    .prepare(`SELECT * FROM stream_breaks WHERE stream_id IS NULL AND status = 'selling' ORDER BY id DESC LIMIT 1`)
    .get() as
    | { id: number; product_id: string; product_name: string; spots_total: number; product_cost: number; packs: number | null }
    | undefined
  const planned = pendingBreakRow
    ? Math.max(1, Math.round(pendingBreakRow.packs ?? 1))
    : Math.max(1, Math.min(20, Math.round(packs))) * Math.max(1, p.packs)
  if (pendingBreakRow && productId !== pendingBreakRow.product_id) {
    return { ok: false as const, error: `A break is pending for ${pendingBreakRow.product_name} — break that, or cancel it first` }
  }

  // The break bought all of its packs when it opened; a normal stream buys its
  // packs here. A box is not always one pack (bundle 6, ETB 9, half display 18,
  // display 36), so what is bought is boxes and what is queued is the packs
  // inside them — the same split the break and the shop already use.
  const units = Math.max(1, Math.min(20, Math.round(packs)))
  const cost = pendingBreakRow ? 0 : round2(price * units)
  const state = db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }
  if (state.cash < cost) {
    return { ok: false as const, error: `Streaming ${units} × ${p.name} (${planned} packs) costs $${cost.toFixed(2)} — not enough cash` }
  }

  if (cost > 0) db.prepare('UPDATE game_state SET cash = cash - ? WHERE id = 1').run(cost)
  const info = db
    .prepare(
      `INSERT INTO streams (product_id, product_name, set_id, kind, price, cost_paid, packs_planned, started_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(p.id, p.name, p.set_id, p.kind, price, cost, planned, nowIso())
  const streamId = Number(info.lastInsertRowid)

  // A slice of the follower base shows up; exact count rolls per stream.
  // Sponsored product? The brand promotes the stream — a bigger room arrives.
  const followers = stats().followers
  const base = Math.max(3, Math.round(followers * 0.22))
  const sponsorActive = !!sponsorForKind(p.kind)
  const boostedBase = sponsorActive ? Math.round(base * 1.5) : base
  db.prepare(`UPDATE streams SET peak_viewers = ? WHERE id = ?`).run(boostedBase + Math.floor(Math.random() * 5), streamId)

  // A pending case break rides this stream — bind it synchronously (the
  // registry avoids a static import cycle), and the room skews bigger
  // (break viewers are a different crowd than pack rips).
  const linkedBreak = linkBreakFor(streamId) as { spots_total: number } | null
  if (linkedBreak) {
    const bump = Math.max(2, Math.round(followers * 0.08))
    db.prepare(`UPDATE streams SET peak_viewers = peak_viewers + ? WHERE id = ?`).run(bump, streamId)
  }

  logActivity('stream', pendingBreakRow
    ? `Went live with the ${p.name} break — ${pendingBreakRow.spots_total} spots on sale, ${planned} pack${planned === 1 ? '' : 's'} to rip ($${round2(price * planned).toFixed(2)} all in). ${boostedBase} viewers for the rip.`
    : sponsorActive
      ? `Went live opening ${units} × ${p.name} (${planned} pack${planned === 1 ? '' : 's'}) — sponsor promo pulled in a bigger room (${boostedBase} viewers). Cost $${cost.toFixed(2)}.`
      : `Went live opening ${units} × ${p.name} (${planned} pack${planned === 1 ? '' : 's'}) — ${base} viewers showed up. Cost $${cost.toFixed(2)}.`,
    cost > 0 ? -cost : undefined)

  return { ok: true as const, live: liveState() }
}

// Viewer handle pool — stable within a stream, reshuffled each stream.
const VIEWER_NAMES = [
  'PikaPump', 'holo_hunter', 'RipKing', 'slabking88', 'nostalgia', 'BulkGoblin', 'toploader_ted',
  'CharizardCarl', 'packgod_ry', 'BinderBee', 'moonbreon_mia', 'EV_Evelyn', 'FOMO_Finn', 'grail_greg',
  'ShinySam', 'reverse_foil_fan', 'WOTC_Wes', 'psa10_pat', 'crimpedpacks', 'InvestorIke',
  'etb_andy', 'chasethechase', 'sealedsarah', 'boosterboxben', 'rainbow_rhonda', 'zero_apm', 'ladderluck',
  'ThePullGuru', 'vintonly', 'casebreaker', 'gold_gus', 'JumboJenny', 'PromoPedro', 'shill_slayer',
]
export const VIEWER_AVATARS = ['🦎', '🐸', '🦊', '🐼', '🐧', '🦉', '🐙', '🦝']

const viewerHandles = new Map<number, string[]>()

export function handlesFor(streamId: number): string[] {
  let list = viewerHandles.get(streamId)
  if (!list) {
    list = [...VIEWER_NAMES].sort(() => Math.random() - 0.5).slice(0, 14)
    viewerHandles.set(streamId, list)
  }
  return list
}

export function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

// Chat flavor per card tier — mirrors how real pack-stream chat reacts.
function chatFor(name: string, value: number): string {
  if (value >= 100)
    return pick([
      `NO WAY. ${name}?! CLIP IT`,
      `${name} ON STREAM?? I'M SCREAMING`,
      'THE ALGORITHM BLESSED YOU TODAY',
      'THAT PAYS RENT. FRAMED BY FRIDAY.',
    ])
  if (value >= 30)
    return pick([
      `HIT!!! ${name}`,
      `${name}?? chat we witnessed that live`,
      `GRAIL ALERT ${name}`,
      "okay okay OKAY that's a banger",
    ])
  if (value >= 8)
    return pick([
      `${name} — binder card, no debate`,
      'clean pull o7',
      `${name} slaps`,
      "that's a keep for sure",
    ])
  if (value >= 1.5)
    return pick([
      'decent holo',
      `${name} nice`,
      'trade bait',
      'bout it',
    ])
  return pick([
    'quarter-bin special',
    'the bulk cometh',
    'o7 to the bulk',
    'F for that slot',
    'bulk god',
    'nature is healing',
  ])
}

// Donation flavor — viewers tip when the stream delivers.
function donationFor(name: string, value: number): { amount: number; who: string; text: string } {
  if (value >= 100)
    return { amount: round2(5 + Math.random() * 10), who: 'anonymous tip', text: `for the ${name}. INSANE pull.` }
  if (value >= 30)
    return { amount: round2(2 + Math.random() * 5), who: 'anonymous tip', text: `the ${name} made my week` }
  return { amount: round2(1 + Math.random() * 2), who: 'anonymous tip', text: 'great stream as always' }
}

export type StreamRip = {
  cards: { cardId: string; name: string; value: number; isHit: boolean; variant: string }[]
  viewers: number
  viewerDelta: number
  sponsored: boolean
  chat: StreamChatLine[]
  donations: { amount: number; who: string; text: string }[]
  donationsTotal: number
  packsOpened: number
  packsPlanned: number
  streamDone: boolean
  newBest: { name: string; value: number } | null
}

export function ripOnStream(): { ok: false; error: string } | ({ ok: true } & StreamRip) {
  const st = liveStream()
  if (!st) return { ok: false, error: 'Not live' }
  if (st.packs_opened >= st.packs_planned) return { ok: false, error: 'Stream queue is empty — wrap it up' }
  // A break stream rips through the break engine, not the house-keep path.
  const liveBreak = db.prepare(`SELECT id FROM stream_breaks WHERE stream_id = ? AND status = 'selling'`).get(st.id)
  if (liveBreak) return { ok: false, error: 'This is a break stream — rip with the break button, the spots own the pulls' }

  const sessionId = `stream_${st.id}_${Date.now()}`
  const cards: RipCard[] = rollPack(st.set_id, sessionId) ?? []
  if (cards.length === 0) return { ok: false, error: 'Pull engine returned nothing for this set' }

  // The cards are yours to keep — straight into the collection, ghosts included.
  // Cost basis is the stream's per-pack price split across the rip.
  const perCardCost = round2(st.price / Math.max(1, cards.length))
  const addInv = db.prepare(
    `INSERT INTO inventory (card_id, variant, condition, quantity, status, acquired_via, cost_basis, acquired_at)
     VALUES (?, ?, 'NM', 1, 'collection', 'stream', ?, ?)`,
  )
  for (const c of cards) addInv.run(c.cardId, c.variant || 'normal', perCardCost, nowIso())

  const prevBest = st.best_card_value ?? 0
  const packBest = cards.reduce((m, c) => (c.value > m.value ? c : m), cards[0])
  const newBest = packBest.value > prevBest ? { name: cardName(packBest.cardId), value: packBest.value } : null

  // Viewership: grows on big pulls, leaks on bulk. Floor of 2.
  // Sponsored stream: the brand shills in chat and pays to boost the clip —
  // gains are +50%, bulk bleed is halved.
  const sponsor = sponsorForKind(st.kind)
  let viewers = st.peak_viewers
  const perPackValue = cards.reduce((a, c) => a + c.value, 0)
  let viewerDelta = 0
  if (perPackValue >= 25) viewerDelta = Math.max(1, Math.round(viewers * (0.06 + Math.random() * 0.1)))
  else if (perPackValue >= 8) viewerDelta = Math.round(Math.random() * Math.max(1, viewers * 0.04))
  else viewerDelta = -Math.round(Math.random() * Math.max(0, viewers * 0.05))
  if (sponsor) {
    viewerDelta = viewerDelta >= 0 ? Math.round(viewerDelta * 1.5) : Math.round(viewerDelta / 2)
  }
  viewers = Math.max(2, viewers + viewerDelta)

  const pool = handlesFor(st.id)
  const chat: StreamChatLine[] = []
  let at = st.packs_opened * 100
  for (const c of cards) {
    if (Math.random() < 0.45) {
      chat.push({ at, who: pick(pool), avatar: pick(VIEWER_AVATARS), text: chatFor(cardName(c.cardId), c.value) })
    }
    at += 1
  }
  if (viewerDelta >= 2) chat.push({ at, who: 'STREAM', avatar: '📣', text: `${viewers} watching — the room is GROWING${sponsor ? ' — sponsor push working' : ''}` })
  if (sponsor && Math.random() < 0.35) {
    chat.push({ at: at + 1, who: pick(pool), avatar: pick(VIEWER_AVATARS), text: pick([
      `wait this stream is ${sponsor.brand} sponsored? based`,
      `came here from the ${sponsor.brand} promo, staying for the hits`,
      `${sponsor.brand} ad between packs is actually fire ngl`,
    ]) })
  }

  // Donations land on the pack's best card if it's tip-worthy.
  const donations: { amount: number; who: string; text: string }[] = []
  let donationsTotal = 0
  if (packBest.value >= 30) {
    const d = donationFor(cardName(packBest.cardId), packBest.value)
    donations.push(d)
    donationsTotal = d.amount
    chat.push({ at: at + 1, who: d.who, avatar: '💰', text: `tipped $${d.amount.toFixed(2)} — ${d.text}` })
  }

  const bestName = newBest ? cardName(packBest.cardId) : st.best_card_name
  const bestId = newBest ? packBest.cardId : st.best_card_id
  const bestValue = newBest ? packBest.value : st.best_card_value
  db.prepare(
    `UPDATE streams SET packs_opened = packs_opened + 1, peak_viewers = ?, donations_total = donations_total + ?, chat_lines = chat_lines + ?, best_card_id = ?, best_card_name = ?, best_card_value = ? WHERE id = ?`,
  ).run(viewers, donationsTotal, chat.length, bestId, bestName, bestValue, st.id)

  return {
    ok: true,
    cards: cards.map((c) => ({ cardId: c.cardId, name: cardName(c.cardId), value: c.value, isHit: c.isHit, variant: c.variant || 'normal' })),
    viewers,
    viewerDelta,
    sponsored: !!sponsor,
    chat,
    donations,
    donationsTotal,
    packsOpened: st.packs_opened + 1,
    packsPlanned: st.packs_planned,
    streamDone: st.packs_opened + 1 >= st.packs_planned,
    newBest,
  }
}

export function endStream() {
  const st = liveStream()
  if (!st) return { ok: false as const, error: 'Not live' }
  // A break with sold spots has to actually rip what those buyers paid for:
  // wrapping early would keep the spot money and hand out nothing, and the
  // unopened packs would vanish with the product.
  const brk = db.prepare(`SELECT spots_sold FROM stream_breaks WHERE stream_id = ? AND status = 'selling'`).get(st.id) as
    | { spots_sold: number }
    | undefined
  if (brk && brk.spots_sold > 0 && st.packs_opened < st.packs_planned) {
    const left = st.packs_planned - st.packs_opened
    return {
      ok: false as const,
      error: `You sold ${brk.spots_sold} spot${brk.spots_sold === 1 ? '' : 's'} — rip the ${left} pack${left === 1 ? '' : 's'} still in the box before you wrap.`,
    }
  }
  const s = stats()
  const packs = st.packs_opened
  // Unopened packs go back to cash. A break bought its packs when the break
  // opened (cost 0 here), and an old live row from before cost_paid existed
  // is derived from its stored unit price and the product's packs per unit.
  const unopenedPacks = Math.max(0, st.packs_planned - packs)
  let refund = 0
  if (unopenedPacks > 0) {
    let paid = st.cost_paid ?? 0
    if (paid <= 0 && !brk && st.price > 0) {
      const prod = db.prepare('SELECT packs FROM pack_products WHERE id = ?').get(st.product_id) as { packs: number } | undefined
      const perUnit = Math.max(1, Number(prod?.packs ?? 1))
      paid = round2(st.price * (st.packs_planned / perUnit))
    }
    if (paid > 0 && st.packs_planned > 0) {
      refund = Math.round(((paid * unopenedPacks) / st.packs_planned) * 100) / 100
    }
    if (refund > 0) db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(refund)
  }
  let followersGain = Math.max(1, Math.round(packs * (0.8 + Math.random() * 1.2) + (st.peak_viewers > 10 ? 3 : 0)))

  // A live break settles with the stream: house keeps unsold-spot pulls,
  // sold spots were already paid at claim time, and the crowd swells the
  // follower gain (breaks are the channel's best growth content).
  const breakSettled = settleBreakFor(st.id)
  if (breakSettled) {
    followersGain += Math.max(2, Math.round(breakSettled.spotsSold * (0.6 + Math.random() * 0.8)))
  }

  // Sponsor settlement rides the stream's actual product kind + pack count.
  const sponsor = settleStream(st.kind, packs, s.followers)
  const followersGainTotal = followersGain + (sponsor?.followerBonus ?? 0)
  const newFollowers = s.followers + followersGainTotal

  // Migration: followers_gain column (added for channel analytics).
  try { db.prepare(`ALTER TABLE streams ADD COLUMN followers_gain INTEGER`).run() } catch { /* exists */ }

  const streamBest = st.best_card_value ?? 0
  const channelBest = s.best_card_value ?? 0
  const bestName = streamBest > channelBest ? st.best_card_name : s.best_card_name
  const bestValue = streamBest > channelBest ? streamBest : channelBest

  db.prepare(
    `UPDATE stream_stats SET followers = ?, total_streams = total_streams + 1, total_packs = total_packs + ?, total_donations = total_donations + ?, best_card_name = ?, best_card_value = ? WHERE id = 1`,
  ).run(newFollowers, packs, st.donations_total, bestName, bestValue)

  // A lot still on camera when you wrap goes back to the binder untouched.
  returnOpenLots(st.id)
  const sales = streamLotsFor(st.id).totals

  db.prepare(`UPDATE streams SET status = 'ended', ended_at = ?, followers_gain = ? WHERE id = ?`).run(nowIso(), followersGainTotal, st.id)
  viewerHandles.delete(st.id)

  const tips = round2(st.donations_total || 0)
  logActivity(
    'stream',
    `Stream ended — ${packs} packs opened, peak ${st.peak_viewers} viewers, $${st.donations_total.toFixed(2)} in tips, +${followersGainTotal} followers.${refund > 0 ? ` Refunded $${refund.toFixed(2)} for ${unopenedPacks} unopened pack${unopenedPacks === 1 ? '' : 's'}.` : ''}`,
    round2(tips + refund) || undefined,
  )
  if (tips > 0) {
    db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(tips)
  }

  // Sponsors slide in right after the numbers are public.
  maybeGenerateOffer()

  return {
    ok: true as const,
    followersGain: followersGainTotal,
    followers: newFollowers,
    packs,
    unopenedPacks,
    refund,
    sales,
    peakViewers: st.peak_viewers,
    donationsTotal: round2(st.donations_total),
    best: st.best_card_name ? { name: st.best_card_name, value: st.best_card_value ?? 0 } : null,
    sponsor: sponsor
      ? {
          brand: sponsor.brand,
          packs: sponsor.packs,
          payout: sponsor.payout,
          completed: sponsor.completed,
          followerBonus: sponsor.followerBonus,
          remaining: sponsor.remaining,
        }
      : null,
    break: breakSettled,
  }
}

// ---------------------------------------------------------------------------
// SELLING ON STREAM — the other half of a live channel. Ripping is the show;
// selling is the business, and the business is not guaranteed. You put one card
// on the block at a time, the room bids what it thinks the card is worth, and a
// lot that never reaches your reserve comes back to the binder untouched. Sales
// pay out minus the platform's cut, the same way every live-selling app takes
// one. Audience size is the only lever you control: a dead room has a low
// ceiling, so a thin crowd means unsold lots, not free money.
// ---------------------------------------------------------------------------

db.exec(`
CREATE TABLE IF NOT EXISTS stream_lots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stream_id INTEGER NOT NULL,
  inventory_id INTEGER,                 -- the escrowed copy; null once sold
  card_id TEXT NOT NULL,
  variant TEXT NOT NULL DEFAULT 'normal',
  start_price REAL NOT NULL,
  reserve REAL NOT NULL,
  current_bid REAL,
  bids INTEGER NOT NULL DEFAULT 0,
  ceiling REAL,                         -- hidden top of the room's interest
  status TEXT NOT NULL DEFAULT 'live',  -- live | sold | passed
  sold_price REAL,
  winner TEXT,
  chat TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  ends_at TEXT NOT NULL
)`)

// A stack is the same lot with many copies behind it: kind 'stack' carries the
// count and the pile's market, and stream_lot_cards is the escrow list.
try { db.exec(`ALTER TABLE stream_lots ADD COLUMN kind TEXT NOT NULL DEFAULT 'single'`) } catch { /* exists */ }
try { db.exec(`ALTER TABLE stream_lots ADD COLUMN cards INTEGER NOT NULL DEFAULT 1`) } catch { /* exists */ }
try { db.exec(`ALTER TABLE stream_lots ADD COLUMN market REAL`) } catch { /* exists */ }
try { db.exec(`ALTER TABLE stream_lots ADD COLUMN last_bid_at TEXT`) } catch { /* exists */ }
db.exec(`
CREATE TABLE IF NOT EXISTS stream_lot_cards (
  lot_id INTEGER NOT NULL,
  inventory_id INTEGER NOT NULL,
  PRIMARY KEY (lot_id, inventory_id)
)`)

const LOT_FEE = 0.08            // the platform's cut on a streamed sale
const LOT_MS = 75_000           // a lot gets a little over a minute on camera
const LOT_BID_EVERY_MS = 6_000

const BIDDER_HANDLES = ['slabseeker', 'wagie_gradr', 'holo_hannah', 'dextright', 'packripper88', 'vintageVick', 'dexhole', 'packsbyanna', 'moonbreon_mia', 'binderbee']

// Stream room bidding mirrors Live Shopping's regulars: a persistent style per
// lot instead of a dice roll every tick. Some lots never draw a bidder, casual
// bidders open once and vanish, steady/collector bidders climb in steps, a
// sniper waits for the final seconds and a desperate bidder keeps answering.
const STREAM_BID_STYLES = ['casual', 'steady', 'collector', 'sniper', 'desperate'] as const
type StreamBidStyle = (typeof STREAM_BID_STYLES)[number]
function streamBidStyle(id: number): StreamBidStyle {
  return STREAM_BID_STYLES[Math.abs(id) % STREAM_BID_STYLES.length]
}
function streamRoomAbsent(id: number): boolean {
  return Math.abs(id) % 11 === 0
}
const STREAM_BID_CADENCE: Record<StreamBidStyle, number> = {
  casual: 0,
  steady: 7_500,
  collector: 5_000,
  sniper: 3_000,
  desperate: 3_000,
}
const STREAM_BID_JUMP: Record<StreamBidStyle, number> = {
  casual: 0.25,
  steady: 0.24,
  collector: 0.28,
  sniper: 0.5,
  desperate: 0.4,
}

type LotRow = {
  id: number; stream_id: number; inventory_id: number | null; card_id: string; variant: string
  start_price: number; reserve: number; current_bid: number | null; bids: number; ceiling: number | null
  status: string; sold_price: number | null; winner: string | null; chat: string; created_at: string; ends_at: string
  kind: string; cards: number; market: number | null; last_bid_at: string | null
}

function pushLotChat(lotId: number, lines: { who: string; avatar: string; text: string }[]): void {
  const row = db.prepare('SELECT chat FROM stream_lots WHERE id = ?').get(lotId) as { chat: string } | undefined
  if (!row) return
  const arr = JSON.parse(row.chat) as { at: number; who: string; avatar: string; text: string }[]
  const at = Date.now()
  for (const l of lines) arr.push({ at, who: l.who, avatar: l.avatar ?? '💬', text: l.text })
  while (arr.length > 40) arr.shift()
  db.prepare('UPDATE stream_lots SET chat = ? WHERE id = ?').run(JSON.stringify(arr), lotId)
}

function lotView(l: LotRow) {
  const isStack = l.kind === 'stack'
  const name = isStack ? `Stack of ${l.cards} cards` : cardName(l.card_id)
  const image = isStack
    ? null
    : (db.prepare('SELECT image_small FROM cards WHERE id = ?').get(l.card_id) as { image_small: string | null } | undefined)?.image_small ?? null
  const net = l.status === 'sold' ? round2((l.sold_price ?? 0) * (1 - LOT_FEE)) : 0
  return {
    id: l.id,
    kind: isStack ? ('stack' as const) : ('single' as const),
    cards: isStack ? l.cards : 1,
    cardId: l.card_id,
    variant: l.variant,
    name,
    image,
    market: round2(l.market ?? valueOf(l.card_id, l.variant)),
    start: l.start_price,
    reserve: l.reserve,
    currentBid: l.current_bid,
    bids: l.bids,
    status: l.status,
    soldPrice: l.sold_price,
    net,
    fee: l.status === 'sold' ? round2((l.sold_price ?? 0) * LOT_FEE) : 0,
    winner: l.winner,
    endsAt: l.ends_at,
    chat: JSON.parse(l.chat) as { at: number; who: string; avatar: string; text: string }[],
  }
}

export type SellableCard = {
  id: number
  cardId: string
  variant: string
  quantity: number
  name: string
  set: string
  number: string | null
  image: string | null
  market: number
}

// The binder is priced as one snapshot and reused for a few seconds: a search
// box that re-priced six thousand cards on every keystroke would feel broken,
// and the only cost of a stale list is a row the server refuses when you press
// the button (it re-checks the copy). Anything that moves a copy drops it.
let sellableCache: { at: number; rows: SellableCard[] } | null = null
const SELLABLE_TTL_MS = 10_000

function sellableSnapshot(): SellableCard[] {
  if (sellableCache && Date.now() - sellableCache.at < SELLABLE_TTL_MS) return sellableCache.rows
  const rows = db
    .prepare(
      `SELECT i.id, i.card_id, i.variant, i.quantity, c.name, c.image_small, c.number, c.set_id, s.name AS set_name
       FROM inventory i
       JOIN cards c ON c.id = i.card_id
       LEFT JOIN sets s ON s.id = c.set_id
       WHERE i.status = 'collection' AND i.graded_grade IS NULL AND i.quantity > 0`,
    )
    .all() as {
    id: number; card_id: string; variant: string; quantity: number
    name: string; image_small: string | null; number: string | null; set_id: string; set_name: string | null
  }[]
  // One price_records query for the whole shelf, then value them off the cache.
  const priced = withTcgPriceCache(rows.map((r) => r.card_id), () =>
    rows.map((r) => ({
      id: r.id,
      cardId: r.card_id,
      variant: r.variant,
      quantity: r.quantity,
      name: r.name,
      set: r.set_name ?? r.set_id,
      number: r.number,
      image: r.image_small,
      market: round2(valueOf(r.card_id, r.variant)),
    })),
  )
  priced.sort((a, b) => b.market - a.market || a.name.localeCompare(b.name))
  sellableCache = { at: Date.now(), rows: priced }
  return priced
}

/** A copy moved (listed, sold or returned) — the next search re-reads the binder. */
export function forgetSellable(): void {
  sellableCache = null
}

/**
 * Every ungraded copy in the binder, dearest first. There is NO row cap on the
 * search: a binder holding ten thousand cards has to be able to list its
 * oldest, cheapest one, so the snapshot reads all of them and the caller pages
 * by limit. Text is what narrows the list, never a silent cutoff.
 */
/**
 * A spread of the whole cheap pool, not the page the picker happens to hold.
 * `Fill 20` used to sample the loaded rows, so the pile it built was worth
 * whatever the first screen of the list held; this walks every eligible copy
 * and takes an even stride through them.
 */
export function stackFill(count = 20, max = 2) {
  const take = Math.max(1, Math.min(40, Math.round(count) || 20))
  const cap = max > 0 ? max : 2
  const pool = sellableSnapshot()
    .filter((r) => r.market > 0 && r.market <= cap)
    .slice()
    .sort((a, b) => a.market - b.market)
  if (pool.length === 0) return { ok: false as const, error: 'Nothing in the binder is under the stack cap yet' }
  const want = Math.min(take, pool.length)
  const step = pool.length / want
  const picked: SellableCard[] = []
  for (let k = 0; k < want; k++) {
    const row = pool[Math.min(pool.length - 1, Math.floor(k * step))]
    if (!picked.some((p) => p.id === row.id)) picked.push(row)
  }
  return {
    ok: true as const,
    ids: picked.map((p) => p.id),
    count: picked.length,
    market: round2(picked.reduce((s, p) => s + p.market, 0)),
    pool: pool.length,
  }
}

/**
 * `max` flips the ranking: the picker normally offers the most valuable copies
 * first, but a stack is built from the cheap end, so a cap asks for the cards
 * that could ride in one and orders them cheapest first.
 */
export function sellableCards(opts: { q?: string; limit?: number; max?: number } = {}): { total: number; items: SellableCard[]; truncated: boolean } {
  const limit = Math.max(1, Math.min(500, Math.round(opts.limit ?? 100)))
  const q = (opts.q ?? '').trim().toLowerCase()
  const all = sellableSnapshot()
  const searched = q
    ? all.filter((r) =>
        r.name.toLowerCase().includes(q) || r.set.toLowerCase().includes(q) || r.cardId.toLowerCase().includes(q),
      )
    : all
  const capped = opts.max && opts.max > 0 ? searched.filter((r) => r.market > 0 && r.market <= opts.max!) : searched
  const matched = opts.max && opts.max > 0 ? capped.slice().sort((a, b) => a.market - b.market) : capped
  const items = matched.slice(0, limit)
  return { total: matched.length, items, truncated: matched.length > items.length }
}

/** The count only — the channel payload does not need to price the whole binder. */
export function sellableCount(): number {
  return (db
    .prepare(`SELECT COUNT(*) AS n FROM inventory WHERE status = 'collection' AND graded_grade IS NULL AND quantity > 0`)
    .get() as { n: number }).n
}

export function streamLotsFor(streamId: number) {
  const live = db.prepare(`SELECT * FROM stream_lots WHERE stream_id = ? AND status = 'live' ORDER BY id DESC LIMIT 1`).get(streamId) as LotRow | undefined
  // A queued lot is not history: it is the next thing on the block.
  const queued = db.prepare(`SELECT * FROM stream_lots WHERE stream_id = ? AND status = 'queued' ORDER BY id ASC LIMIT 1`).get(streamId) as LotRow | undefined
  const recent = db.prepare(`SELECT * FROM stream_lots WHERE stream_id = ? AND status NOT IN ('live', 'queued') ORDER BY id DESC LIMIT 6`).all(streamId) as LotRow[]
  const row = db
    .prepare(
      // A queued lot has not been offered to the room yet, so it is not a
      // listing: counting it would dip the night's sell-through while a pile
      // sits in the wings doing nothing wrong.
      `SELECT COUNT(*) AS listed,
              SUM(CASE WHEN status = 'sold' THEN 1 ELSE 0 END) AS sold,
              SUM(CASE WHEN status = 'passed' THEN 1 ELSE 0 END) AS unsold,
              COALESCE(SUM(CASE WHEN status = 'sold' THEN sold_price ELSE 0 END), 0) AS gross,
              COALESCE(SUM(CASE WHEN status = 'sold' THEN sold_price * ? ELSE 0 END), 0) AS fees
       FROM stream_lots WHERE stream_id = ? AND status != 'queued'`,
    )
    .get(LOT_FEE, streamId) as { listed: number; sold: number | null; unsold: number | null; gross: number; fees: number }
  const sold = row.sold ?? 0
  const unsold = row.unsold ?? 0
  return {
    live: live ? lotView(live) : null,
    queued: queued ? lotView(queued) : null,
    recent: recent.map(lotView),
    totals: {
      listed: row.listed,
      sold,
      unsold,
      gross: round2(row.gross),
      fees: round2(row.fees),
      net: round2(row.gross - row.fees),
      sellThrough: row.listed > 0 ? Math.round((sold / row.listed) * 100) : 0,
      feePct: Math.round(LOT_FEE * 100),
    },
  }
}

export function listStreamLot(inventoryId: number, startPrice?: number | null, reserve?: number | null) {
  const st = liveStream()
  if (!st) return { ok: false as const, error: 'Go live first — a lot needs a room.' }
  const openLot = db.prepare(`SELECT id FROM stream_lots WHERE stream_id = ? AND status = 'live'`).get(st.id)
  if (openLot) return { ok: false as const, error: 'One thing at a time — hammer the card on camera first.' }
  const queuedLot = db.prepare(`SELECT id FROM stream_lots WHERE stream_id = ? AND status = 'queued'`).get(st.id)
  if (queuedLot) return { ok: false as const, error: 'A pile is waiting for the block — let it have the hammer before a single goes up.' }
  const inv = db
    .prepare(`SELECT id, card_id, variant, quantity, cost_basis FROM inventory WHERE id = ? AND status = 'collection' AND graded_grade IS NULL`)
    .get(inventoryId) as { id: number; card_id: string; variant: string; quantity: number; cost_basis: number } | undefined
  if (!inv) return { ok: false as const, error: 'That card is not free to sell — it is listed, graded or already escrowed.' }
  const deckErr = deckGuardCard(inv.card_id)
  if (deckErr) return { ok: false as const, error: deckErr }
  const auctioned = (db.prepare(`SELECT COUNT(*) AS n FROM ebay_auctions WHERE inventory_id = ? AND status = 'live'`).get(inv.id) as { n: number }).n
  if (auctioned > 0) return { ok: false as const, error: 'That copy is in a live BidBay auction — it cannot go on the block until the auction ends.' }
  const market = round2(valueOf(inv.card_id, inv.variant))
  const start = round2(Math.max(0.99, startPrice && startPrice > 0 ? startPrice : market * 0.3))
  const reserveWanted = reserve && reserve > 0 ? reserve : market * 0.65
  const floor = round2(Math.max(start, reserveWanted))

  // Escrow exactly one copy: the lot must be able to come back untouched.
  let escrowId = inv.id
  const tx = db.transaction(() => {
    if (inv.quantity > 1) {
      db.prepare('UPDATE inventory SET quantity = quantity - 1 WHERE id = ?').run(inv.id)
      const info = db
        .prepare(`INSERT INTO inventory (card_id, variant, condition, quantity, status, acquired_via, cost_basis, acquired_at) VALUES (?, ?, 'NM', 1, 'escrowed', 'stream_sale', ?, ?)`)
        .run(inv.card_id, inv.variant, inv.cost_basis, nowIso())
      escrowId = Number(info.lastInsertRowid)
    } else {
      db.prepare(`UPDATE inventory SET status = 'escrowed' WHERE id = ?`).run(inv.id)
    }
  })
  tx()

  // The room's interest is not your reserve. A big room chases close to market;
  // a thin one stalls well under it, which is exactly how a real lot passes.
  const heat = 0.35 + Math.random() * 0.6 + Math.min(0.35, st.peak_viewers / 900)
  const ceiling = round2(market * heat)
  // The read model carries the band, not the ceiling — the room's number stays
  // here. Say it up front when the ask is already past the room: the card will
  // sit for its whole clock and nobody will touch it.
  const room = bandedCeiling(ceiling)
  const overAsk = start > ceiling
  const info = db
    .prepare(
      `INSERT INTO stream_lots (stream_id, inventory_id, card_id, variant, start_price, reserve, ceiling, market, created_at, ends_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(st.id, escrowId, inv.card_id, inv.variant, start, floor, ceiling, market, nowIso(), new Date(Date.now() + LOT_MS).toISOString())
  const lotId = Number(info.lastInsertRowid)
  pushLotChat(lotId, [
    { who: 'STREAM', avatar: '📣', text: `${cardName(inv.card_id)} is ON CAMERA — opens at $${start.toFixed(2)}, reserve $${floor.toFixed(2)}` },
    ...(overAsk
      ? [{ who: 'STREAM', avatar: '🤔', text: `Opening at $${start.toFixed(2)}? This room looks like a ${bandText(room)} crowd tonight — it may just sit.` }]
      : []),
  ])
  forgetSellable()
  logActivity('stream', `Went on the block: ${cardName(inv.card_id)} — opens $${start.toFixed(2)}, reserve $${floor.toFixed(2)}.`)
  return { ok: true as const, lot: lotView(db.prepare('SELECT * FROM stream_lots WHERE id = ?').get(lotId) as LotRow), market, ceilingBand: room, overAsk }
}

/**
 * Put the next queued lot on camera. A queue is one deep: the pile a host builds
 * while the current lot is being bid on takes the block the moment it settles,
 * with a fresh clock — waiting time never eats a lot's airtime.
 */
function promoteQueuedLot(streamId: number): number | null {
  const next = db
    .prepare(`SELECT * FROM stream_lots WHERE stream_id = ? AND status = 'queued' ORDER BY id ASC LIMIT 1`)
    .get(streamId) as LotRow | undefined
  if (!next) return null
  const now = Date.now()
  db.prepare(`UPDATE stream_lots SET status = 'live', created_at = ?, ends_at = ? WHERE id = ?`).run(
    nowIso(),
    new Date(now + LOT_MS).toISOString(),
    next.id,
  )
  const name = next.kind === 'stack' ? `${next.cards}-card stack` : cardName(next.card_id)
  pushLotChat(next.id, [
    { who: 'STREAM', avatar: '📣', text: `${name} is ON CAMERA — opens at $${next.start_price.toFixed(2)}, reserve $${next.reserve.toFixed(2)}` },
  ])
  logActivity('stream', `${name} takes the block — opens $${next.start_price.toFixed(2)}, reserve $${next.reserve.toFixed(2)}.`)
  return next.id
}

/** Hammer one lot: sold if the room reached the reserve, otherwise it goes home. */
function settleLot(l: LotRow): void {
  if (l.kind === 'stack') settleStackLot(l)
  else settleSingleLot(l)
  promoteQueuedLot(l.stream_id)
}

function settleSingleLot(l: LotRow): void {
  const name = cardName(l.card_id)
  const bid = l.current_bid ?? 0
  const reached = l.bids > 0 && bid >= l.reserve
  if (reached) {
    const net = round2(bid * (1 - LOT_FEE))
    const fee = round2(bid * LOT_FEE)
    const tx = db.transaction(() => {
      if (l.inventory_id) db.prepare('DELETE FROM inventory WHERE id = ?').run(l.inventory_id)
      db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(net)
      db.prepare(`UPDATE stream_lots SET status = 'sold', sold_price = ?, winner = ? WHERE id = ?`).run(bid, 'the room', l.id)
    })
    tx()
    forgetSellable()
    pushLotChat(l.id, [{ who: 'STREAM', avatar: '🔨', text: `SOLD — ${name} at $${bid.toFixed(2)} to ${pick(BIDDER_HANDLES)}. You keep $${net.toFixed(2)} after the $${fee.toFixed(2)} fee.` }])
    logActivity('stream', `Sold ${name} on stream for $${bid.toFixed(2)} — $${net.toFixed(2)} after fees.`, net)
    return
  }
  // No sale. The copy goes back to the binder exactly as it left it.
  const tx = db.transaction(() => {
    if (l.inventory_id) db.prepare(`UPDATE inventory SET status = 'collection' WHERE id = ?`).run(l.inventory_id)
    db.prepare(`UPDATE stream_lots SET status = 'passed' WHERE id = ?`).run(l.id)
  })
  tx()
  forgetSellable()
  const why = l.bids === 0 ? 'nobody opened it' : `the room stopped at $${bid.toFixed(2)}`
  pushLotChat(l.id, [{ who: 'STREAM', avatar: '🚫', text: `NO SALE — ${name} went back to the binder: ${why}, under your $${l.reserve.toFixed(2)} reserve.` }])
  logActivity('stream', `No sale on ${name} — ${why}, under the $${l.reserve.toFixed(2)} reserve. Card returned.`)
}

/**
 * A stack goes up as one lot: 10–40 junk copies, one ask, one clock, and the
 * froth that makes the pile worth staging (the measurement lives in stacks.ts).
 * Escrow is all-or-nothing — a copy that cannot be reserved fails the listing.
 */
export function listStreamStack(inventoryIds: number[], startPrice?: number | null, reserve?: number | null) {
  const st = liveStream()
  if (!st) return { ok: false as const, error: 'Go live first — a stack needs a room.' }
  const liveLot = db.prepare(`SELECT id FROM stream_lots WHERE stream_id = ? AND status = 'live'`).get(st.id)
  const waiting = db.prepare(`SELECT id FROM stream_lots WHERE stream_id = ? AND status = 'queued'`).get(st.id)
  if (waiting) return { ok: false as const, error: 'One pile is already waiting for the hammer — the queue is one deep.' }
  const resolved = resolveStack(inventoryIds)
  if (!resolved.ok) return resolved
  const deckErr = deckGuardInventoryIds(inventoryIds)
  if (deckErr) return { ok: false as const, error: deckErr }
  const { copies, market, distinctSets } = resolved
  // A stack opens at a hammer, not at a whistle: the floor is $2.99 because a
  // pile worth one bid is not worth the airtime.
  const start = round2(Math.max(2.99, startPrice && startPrice > 0 ? startPrice : market * 0.6))
  const reserveWanted = reserve && reserve > 0 ? reserve : market * 0.75
  const floor = round2(Math.max(start, reserveWanted))
  const ceiling = round2(market * stackHeat(st.peak_viewers ?? 0, distinctSets))
  const room = bandedCeiling(ceiling)
  const overAsk = start > ceiling

  let lotId = 0
  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO stream_lots (stream_id, inventory_id, card_id, variant, start_price, reserve, ceiling, kind, cards, market, status, created_at, ends_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, 'stack', ?, ?, ?, ?, ?)`,
      )
      .run(
        st.id,
        copies[0].cardId,
        copies[0].variant,
        start,
        floor,
        ceiling,
        copies.length,
        market,
        // A pile built while something is on the block waits its turn.
        liveLot ? 'queued' : 'live',
        nowIso(),
        new Date(Date.now() + LOT_MS).toISOString(),
      )
    lotId = Number(info.lastInsertRowid)
    for (const c of copies) {
      const took = db.prepare(`UPDATE inventory SET status = 'escrowed' WHERE id = ? AND status = 'collection'`).run(c.id)
      if (took.changes !== 1) throw new Error('One of those copies is no longer free to sell')
      db.prepare(`INSERT INTO stream_lot_cards (lot_id, inventory_id) VALUES (?, ?)`).run(lotId, c.id)
    }
  })
  try {
    tx()
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : 'Could not put the stack up' }
  }

  pushLotChat(lotId, [
    {
      who: 'STREAM',
      avatar: '📣',
      text: liveLot
        ? `${copies.length} cards are next up — $${market.toFixed(2)} of market across ${distinctSets} set${distinctSets === 1 ? '' : 's'}, opens at $${start.toFixed(2)}. They wait for the hammer.`
        : `${copies.length} cards hit the block as one stack — $${market.toFixed(2)} of market across ${distinctSets} set${distinctSets === 1 ? '' : 's'}, opens at $${start.toFixed(2)}`,
    },
    ...(overAsk
      ? [{ who: 'STREAM', avatar: '🤔', text: `Opening at $${start.toFixed(2)}? This room looks like a ${bandText(room)} crowd — a stack that high may just sit.` }]
      : []),
  ])
  forgetSellable()
  logActivity(
    'stream',
    liveLot
      ? `A ${copies.length}-card stack is queued behind the live lot — $${market.toFixed(2)} of market, opens $${start.toFixed(2)}, reserve $${floor.toFixed(2)}.`
      : `Put a ${copies.length}-card stack on the block — $${market.toFixed(2)} of market, opens $${start.toFixed(2)}, reserve $${floor.toFixed(2)}.`,
  )
  return {
    ok: true as const,
    lot: lotView(db.prepare('SELECT * FROM stream_lots WHERE id = ?').get(lotId) as LotRow),
    queued: !!liveLot,
    market,
    ceilingBand: room,
    overAsk,
  }
}

/**
 * A stack settles as one sale: every copy leaves with a sale record, or every
 * copy comes home. The winner bought the pile, so the per-copy split is a
 * bookkeeping detail and never a second sale.
 */
function settleStackLot(l: LotRow): void {
  const copies = db.prepare('SELECT inventory_id FROM stream_lot_cards WHERE lot_id = ?').all(l.id) as { inventory_id: number }[]
  const count = copies.length
  const bid = l.current_bid ?? 0
  const reached = l.bids > 0 && bid >= l.reserve
  if (reached) {
    const net = round2(bid * (1 - LOT_FEE))
    const fee = round2(bid * LOT_FEE)
    const per = round2(bid / Math.max(1, count))
    const tx = db.transaction(() => {
      for (const c of copies) {
        const row = db
          .prepare('SELECT card_id, variant, condition, cost_basis FROM inventory WHERE id = ?')
          .get(c.inventory_id) as { card_id: string; variant: string; condition: string; cost_basis: number } | undefined
        if (row) {
          db.prepare(
            `INSERT INTO sale_history (inventory_id, card_id, variant, condition, quantity, sale_price, cost_basis, fee, profit, buyer, sale_type, sold_at)
             VALUES (?, ?, ?, ?, 1, ?, ?, 0, ?, 'the room', 'stream_stack', ?)`,
          ).run(c.inventory_id, row.card_id, row.variant, row.condition, per, round2(row.cost_basis), round2(per - row.cost_basis), nowIso())
        }
        db.prepare(`UPDATE inventory SET status = 'sold', quantity = 0 WHERE id = ?`).run(c.inventory_id)
      }
      db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(net)
      db.prepare(`UPDATE stream_lots SET status = 'sold', sold_price = ?, winner = ? WHERE id = ?`).run(bid, 'the room', l.id)
    })
    tx()
    forgetSellable()
    pushLotChat(l.id, [
      { who: 'STREAM', avatar: '🔨', text: `SOLD — the ${count}-card stack at $${bid.toFixed(2)} to ${pick(BIDDER_HANDLES)}. You keep $${net.toFixed(2)} after the $${fee.toFixed(2)} fee.` },
    ])
    logActivity('stream', `Sold a ${count}-card stack on stream for $${bid.toFixed(2)} — $${net.toFixed(2)} after fees.`, net)
    return
  }
  const tx = db.transaction(() => {
    for (const c of copies) db.prepare(`UPDATE inventory SET status = 'collection' WHERE id = ?`).run(c.inventory_id)
    db.prepare(`UPDATE stream_lots SET status = 'passed' WHERE id = ?`).run(l.id)
  })
  tx()
  forgetSellable()
  const why = l.bids === 0 ? 'nobody opened it' : `the room stopped at $${bid.toFixed(2)}`
  pushLotChat(l.id, [
    { who: 'STREAM', avatar: '🚫', text: `NO SALE — the ${count}-card stack went back to the binder: ${why}, under your $${l.reserve.toFixed(2)} reserve.` },
  ])
  logActivity('stream', `No sale on the ${count}-card stack — ${why}, under the $${l.reserve.toFixed(2)} reserve. All ${count} cards returned.`)
}

/** 2.5s heartbeat: the room raises, the hammer falls. */
export function streamLotTick(): void {
  const st = liveStream()
  if (!st) return
  const lots = db.prepare(`SELECT * FROM stream_lots WHERE stream_id = ? AND status = 'live'`).all(st.id) as LotRow[]
  // An empty block with a pile waiting means the last hammer never came round.
  if (lots.length === 0) promoteQueuedLot(st.id)
  for (const l of lots) {
    const now = Date.now()
    const ends = new Date(l.ends_at).getTime()
    if (now >= ends) { settleLot(l); continue }
    // The room needs a beat to see the card before anyone opens it.
    const created = new Date(l.created_at).getTime()
    if (now - created < LOT_BID_EVERY_MS) continue
    if (streamRoomAbsent(l.id)) continue
    const style = streamBidStyle(l.id)
    const target = round2(l.ceiling ?? l.start_price)
    const bid = l.current_bid ?? 0
    if (bid >= target) continue // the room is at its ceiling; it just watches now
    // Nobody opens a lot above what the room will pay for it. Without this the
    // opening bid walked straight past the ceiling and every over-ask sold.
    if (bid === 0 && l.start_price > target) continue
    if (style === 'casual' && l.bids > 0) continue
    if (style === 'sniper' && ends - now > 15_000) continue
    const lastBid = l.last_bid_at ? new Date(l.last_bid_at).getTime() : 0
    if (lastBid > 0 && now - lastBid < STREAM_BID_CADENCE[style]) continue
    // Bidding is not linear: a cold lot sits on one low bid, a contested one
    // climbs fast toward whatever the room is actually willing to pay.
    const next =
      bid === 0
        ? round2(Math.min(l.start_price, target))
        : round2(Math.min(target, bid + Math.max(1, (target - bid) * STREAM_BID_JUMP[style])))
    db.prepare('UPDATE stream_lots SET current_bid = ?, bids = bids + 1, last_bid_at = ? WHERE id = ?')
      .run(next, new Date(now).toISOString(), l.id)
    // Chat follows the style instead of a dice roll: snipers only speak up in
    // the final seconds, and every style gets lines that fit it.
    const seq = l.bids + 1
    if (style === 'casual' || style === 'sniper' || seq % 2 === 0) {
      const idx = Math.abs(l.id * 7 + seq * 3)
      const who = BIDDER_HANDLES[idx % BIDDER_HANDLES.length]
      const avatar = VIEWER_AVATARS[(idx + seq) % VIEWER_AVATARS.length]
      const lines = style === 'sniper'
        ? [`$${next.toFixed(2)} — last seconds`, `$${next.toFixed(2)} right at the hammer`]
        : style === 'desperate'
          ? [`$${next.toFixed(2)} — don't test me`, `$${next.toFixed(2)}, again`, `I'm taking it at $${next.toFixed(2)}`]
          : style === 'casual'
            ? [`$${next.toFixed(2)}`, `I'll open it at $${next.toFixed(2)}`]
            : [`$${next.toFixed(2)}`, `I'm in at $${next.toFixed(2)}`, `$${next.toFixed(2)} — that's my ceiling`, `let me have it at $${next.toFixed(2)}`]
      pushLotChat(l.id, [{ who, avatar, text: lines[(idx + l.bids) % lines.length] }])
    }
  }
}

/** Every live lot returns to the binder when the stream ends. */
function returnOpenLots(streamId: number): void {
  // Queued lots never got their airtime, so their copies come home too.
  const lots = db.prepare(`SELECT * FROM stream_lots WHERE stream_id = ? AND status IN ('live', 'queued')`).all(streamId) as LotRow[]
  if (lots.length > 0) forgetSellable()
  const tx = db.transaction(() => {
    for (const l of lots) {
      if (l.kind === 'stack') {
        const copies = db.prepare('SELECT inventory_id FROM stream_lot_cards WHERE lot_id = ?').all(l.id) as { inventory_id: number }[]
        for (const c of copies) db.prepare(`UPDATE inventory SET status = 'collection' WHERE id = ?`).run(c.inventory_id)
      } else if (l.inventory_id) {
        db.prepare(`UPDATE inventory SET status = 'collection' WHERE id = ?`).run(l.inventory_id)
      }
      db.prepare(`UPDATE stream_lots SET status = 'passed' WHERE id = ?`).run(l.id)
    }
  })
  tx()
}

// ---------------------------- Channel analytics ----------------------------

export function ensureFollowersGainColumn() {
  try { db.prepare(`ALTER TABLE streams ADD COLUMN followers_gain INTEGER`).run() } catch { /* exists */ }
}

/**
 * Backfill followers_gain for streams ended before analytics existed.
 * Honest source: the end-of-stream activity line's "+N followers" suffix.
 */
export function backfillFollowersGain() {
  ensureFollowersGainColumn()
  const rows = db
    .prepare(
      `SELECT s.id, s.started_at,
              (SELECT MIN(s2.started_at) FROM streams s2 WHERE s2.id > s.id) AS next_start
       FROM streams s WHERE s.status = 'ended' AND s.followers_gain IS NULL`,
    )
    .all() as { id: number; started_at: string; next_start: string | null }[]
  if (rows.length === 0) return
  const upd = db.prepare(`UPDATE streams SET followers_gain = ? WHERE id = ?`)
  for (const r of rows) {
    // The stream's own end line is the earliest 'Stream ended' entry between
    // its start and the next stream's start.
    const line = r.next_start
      ? (db
          .prepare(`SELECT message FROM activity_log WHERE kind = 'stream' AND message LIKE 'Stream ended —%' AND created_at >= ? AND created_at < ? ORDER BY created_at ASC LIMIT 1`)
          .get(r.started_at, r.next_start) as { message: string } | undefined)
      : (db
          .prepare(`SELECT message FROM activity_log WHERE kind = 'stream' AND message LIKE 'Stream ended —%' AND created_at >= ? ORDER BY created_at ASC LIMIT 1`)
          .get(r.started_at) as { message: string } | undefined)
    const m = line?.message.match(/\+(\d+) followers\.?$/)
    upd.run(m ? Number(m[1]) : 0, r.id)
  }
}

export type ProductGrowth = {
  product: string
  kind: string
  streams: number
  packs: number
  avgPeak: number
  followersPerPack: number
  totalFollowers: number
}

export function streamAnalytics() {
  ensureFollowersGainColumn()
  const totals = db
    .prepare(
      `SELECT COALESCE(SUM(followers_gain), 0) AS followers, COALESCE(AVG(peak_viewers), 0) AS avg_peak,
              COUNT(*) AS streams, COALESCE(SUM(packs_opened), 0) AS packs
       FROM streams WHERE status = 'ended'`,
    )
    .get() as { followers: number; avg_peak: number; streams: number; packs: number }

  const byProduct = db
    .prepare(
      `SELECT product_name AS product, kind,
              COUNT(*) AS streams, SUM(packs_opened) AS packs,
              AVG(peak_viewers) AS avg_peak, SUM(followers_gain) AS total_followers
       FROM streams WHERE status = 'ended'
       GROUP BY product_name, kind`,
    )
    .all() as { product: string; kind: string; streams: number; packs: number; avg_peak: number; total_followers: number | null }[]

  const ranking: ProductGrowth[] = byProduct
    .map((r) => ({
      product: r.product,
      kind: r.kind,
      streams: r.streams,
      packs: r.packs,
      avgPeak: Math.round(r.avg_peak * 10) / 10,
      followersPerPack: r.packs > 0 ? Math.round(((r.total_followers ?? 0) / r.packs) * 1000) / 1000 : 0,
      totalFollowers: r.total_followers ?? 0,
    }))
    .sort((a, b) => b.followersPerPack - a.followersPerPack)

  const history = db
    .prepare(`SELECT id, product_name AS product, peak_viewers AS peak, followers_gain AS gain, packs_opened AS packs, started_at AS at FROM streams WHERE status = 'ended' ORDER BY id DESC LIMIT 20`)
    .all() as { id: number; product: string; peak: number; gain: number | null; packs: number; at: string }[]

  return {
    totals: {
      streams: totals.streams,
      packs: totals.packs,
      followersGained: totals.followers,
      followersPerStream: totals.streams > 0 ? Math.round((totals.followers / totals.streams) * 10) / 10 : 0,
      avgPeak: Math.round(totals.avg_peak * 10) / 10,
    },
    ranking,
    history,
  }
}

export function streamHistory() {
  const rows = db
    .prepare(`SELECT * FROM streams WHERE status = 'ended' ORDER BY id DESC LIMIT 15`)
    .all() as LiveRow[]
  return rows.map((r) => ({
    id: r.id,
    product: r.product_name,
    packsOpened: r.packs_opened,
    peakViewers: r.peak_viewers,
    donationsTotal: r.donations_total,
    best: r.best_card_name ? { name: r.best_card_name, value: r.best_card_value ?? 0 } : null,
    startedAt: r.started_at,
  }))
}

export function listStreamProducts() {
  return listBattlableProducts()
}

// Boot-time safety: if the process died mid-stream, quietly archive it.
// Donations earned before the crash are still paid out — chat saw them happen.
export function recoverOrphanStreams() {
  const st = liveStream()
  if (st) {
    // A break attached to the dead stream would otherwise never settle: the
    // product is paid for and the pulls never land anywhere.
    settleBreakFor(st.id)
    returnOpenLots(st.id)
    if (st.donations_total > 0) {
      db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(round2(st.donations_total))
    }
    db.prepare(`UPDATE streams SET status = 'ended', ended_at = ? WHERE id = ?`).run(nowIso(), st.id)
  }
}
