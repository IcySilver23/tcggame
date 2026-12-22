import { db, nowIso, logActivity, getMeta, setMeta } from '../lib/db'
import { valueOf, valueOfRow, round2, type Condition } from './market'
import { cleanupSlotsForInventory } from './binders'
import { BARE_SALE_CUT, presentationFactor } from './supplies'
import * as vault from './vault'
import { deckGuardCard } from './deckguard'

// ---------------------------------------------------------------------------
// Phase 4 — Reselling operation. Sellers with real cards message you offers;
// the ask deviates from true market value (their noise is your margin). Buy a
// lot and it lands in your inventory as flip stock; flip it by instant dealer
// offer (fast cash below market) or by listing at market like everything else.
// The ledger tracks capital deployed, realized P&L, and ROI per deal.
// ---------------------------------------------------------------------------

type SellerProfile = {
  type: string
  label: string
  minV: number
  maxV: number
  /** Ask as a multiple of true value. */
  askLow: number
  askHigh: number
  minCards: number
  maxCards: number
  blurb: string[]
}

const SELLERS: SellerProfile[] = [
  {
    type: 'collection', label: 'Collection Seller', minV: 1, maxV: 400, askLow: 0.52, askHigh: 0.95, minCards: 4, maxCards: 12,
    blurb: ['Selling the collection, no time wasters please.', 'Everything must go this weekend.', 'Prices are firm-ish. Bring cash vibes.'],
  },
  {
    type: 'dupes', label: 'Bulk Dupes Seller', minV: 0.3, maxV: 15, askLow: 0.42, askHigh: 0.78, minCards: 8, maxCards: 25,
    blurb: ['Got doubles of loads of these.', 'Bulk box cleanup — take the lot.', 'These were spares in my dupes binder.'],
  },
  {
    type: 'chase', label: 'Chase Chaser', minV: 30, maxV: 600, askLow: 0.72, askHigh: 1.12, minCards: 1, maxCards: 3,
    blurb: ['Need gone ASAP, priced to move.', 'You know what this is. Cash only.', 'Might regret selling this tomorrow.'],
  },
  {
    type: 'storage', label: 'Storage Unit Find', minV: 0.5, maxV: 200, askLow: 0.36, askHigh: 0.7, minCards: 10, maxCards: 30,
    blurb: ['Unit cleared out, boxes of cards inside.', 'No idea what these are worth.', 'Take it all, it is taking up my garage.'],
  },
]

const SELLER_NAMES = [
  'Dave M.', 'Karen O.', 'Luis G.', 'Priya S.', 'Marcus T.', 'Ellen W.', 'Toby H.', 'Rosa D.',
  'Chen W.', 'Big Mike', 'Sam P.', 'Nadia K.', 'Grumpy Gary', 'Honest Helen', 'Fast Freddie',
]

type DealRow = {
  id: number
  seller: string
  seller_type: string
  message: string
  ask: number
  true_value: number
  haggled: number
  status: string
  created_at: string
  expires_at: string
}

type LotCard = { position: number; cardId: string; name: string; image: string | null; setName: string; condition: Condition; market: number }

const fmtUsd = (n: number): string => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`

/** Charge for the admitted cards. A full lot costs the exact ask; a partial
 * lot pays its share of the ask to the nearest cent. */
function quoteCharge(ask: number, rawCount: number, admitted: number): number {
  if (admitted <= 0 || rawCount <= 0) return 0
  if (admitted >= rawCount) return round2(ask)
  const askCents = Math.round(ask * 100)
  return Math.round((askCents * admitted) / rawCount) / 100
}

const nameStmt = db.prepare('SELECT name, set_id FROM cards WHERE id = ?')
const setStmt = db.prepare('SELECT name FROM sets WHERE id = ?')

function cardMeta(cardId: string): { name: string; setName: string } {
  const c = nameStmt.get(cardId) as { name: string; set_id: string } | undefined
  const s = c ? (setStmt.get(c.set_id) as { name: string } | undefined) : undefined
  return { name: c?.name ?? cardId, setName: s?.name ?? '' }
}

const imgStmt = db.prepare(`SELECT image_small FROM cards WHERE id = ?`)
function cardImage(cardId: string): string | null {
  return (imgStmt.get(cardId) as { image_small: string | null } | undefined)?.image_small ?? null
}

function sampleLotCards(profile: SellerProfile): { cardId: string; condition: Condition; market: number }[] {
  const n = profile.minCards + Math.floor(Math.random() * (profile.maxCards - profile.minCards + 1))
  // Sample from the SAME price the player realizes: kind='tcgplayer' with a
  // 'normal' variant row. Sampling any kind (simulated rows included) valued
  // holo-only promos at a fraction of their real holofoil ask and handed the
  // desk a 2.4× windfall the sellers never actually offered.
  const rows = db
    .prepare(
      `SELECT c.id, pr.market
       FROM cards c
       JOIN price_records pr ON pr.card_id = c.id AND pr.variant = 'normal' AND pr.kind = 'tcgplayer'
       WHERE c.supertype = 'Pokémon' AND pr.market IS NOT NULL AND pr.market >= ? AND pr.market <= ?
       ORDER BY RANDOM() LIMIT ?`,
    )
    .all(profile.minV, profile.maxV, n * 2) as { id: string; market: number }[]
  const usable = rows.filter((r) => r.market != null).slice(0, n)
  const conditions: Condition[] = ['NM', 'NM', 'NM', 'LP', 'LP', 'MP', 'HP', 'DM']
  return usable.map((r) => {
    const condition = conditions[Math.floor(Math.random() * conditions.length)]
    const mult = condition === 'NM' ? 1 : condition === 'LP' ? 0.8 : condition === 'MP' ? 0.65 : condition === 'HP' ? 0.5 : 0.35
    return { cardId: r.id, condition, market: round2(r.market * mult) }
  })
}

function ensureOpenDeal() {
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM resale_deals WHERE status = 'open'`).get() as { n: number }).n
  if (n >= 3) return
  const profile = SELLERS[Math.floor(Math.random() * SELLERS.length)]
  const cards = sampleLotCards(profile)
  if (cards.length < profile.minCards) return
  const trueValue = round2(cards.reduce((a, c) => a + c.market, 0))
  if (trueValue < 2) return
  const noise = profile.askLow + Math.random() * (profile.askHigh - profile.askLow)
  const ask = Math.max(1, round2(trueValue * noise))
  const seller = SELLER_NAMES[Math.floor(Math.random() * SELLER_NAMES.length)]
  const message = profile.blurb[Math.floor(Math.random() * profile.blurb.length)]
  const info = db
    .prepare(
      `INSERT INTO resale_deals (seller, seller_type, message, ask, true_value, status, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
    )
    // ISO, not datetime('now','+2 hours'): every reader compares expires_at to
    // nowIso() with plain string ordering, and SQLite format (' 20:26') sorts
    // BELOW ISO ('T20:26') on the same date — deals died the tick they were
    // created, which made ensureOpenDeal re-run its full price_records sample
    // on every tick (server-wide CPU peg) while the inbox showed nothing.
    .run(seller, profile.type, message, ask, trueValue, nowIso(), new Date(Date.now() + 2 * 3600_000).toISOString())
  const dealId = Number(info.lastInsertRowid)
  const ins = db.prepare(`INSERT INTO resale_deal_cards (deal_id, card_id, condition, position) VALUES (?, ?, ?, ?)`)
  cards.forEach((c, i) => ins.run(dealId, c.cardId, c.condition, i))
}

export function inbox() {
  // Marketplace churn keeps the inbox alive; generated on read like other NPC systems.
  if (Math.random() < 0.4) ensureOpenDeal()
  const rows = db
    .prepare(`SELECT * FROM resale_deals WHERE status = 'open' AND expires_at > ? ORDER BY id DESC`)
    .all(nowIso()) as DealRow[]
  return rows.map((d) => {
    const cards = dealCards(d.id)
    const plan = vault.roomPlan(cards.length)
    const admitted = plan.admitted
    const margin = d.ask > 0 ? (d.true_value - d.ask) / d.ask : 0
    return {
      id: d.id,
      seller: d.seller,
      sellerType: d.seller_type,
      message: d.message,
      ask: d.ask,
      cards: cards.length,
      admitted,
      short: cards.length - admitted,
      charge: quoteCharge(d.ask, cards.length, admitted),
      shelf: { used: plan.owned, capacity: plan.capacity, free: plan.free },
      preview: cards.slice(0, 6),
      trueValueKnown: d.haggled > 0,
      estTrueValue: d.haggled > 0 ? d.true_value : round2(d.ask * (0.9 + Math.random() * 0.5)),
      margin: Math.round(margin * 100),
      expiresAt: d.expires_at,
    }
  })
}

function dealCards(dealId: number): LotCard[] {
  const rows = db
    .prepare(`SELECT card_id, condition FROM resale_deal_cards WHERE deal_id = ? ORDER BY position`)
    .all(dealId) as { card_id: string; condition: Condition }[]
  return rows.map((r, i) => {
    const mult = r.condition === 'NM' ? 1 : r.condition === 'LP' ? 0.8 : r.condition === 'MP' ? 0.65 : r.condition === 'HP' ? 0.5 : 0.35
    const market = round2(valueOf(r.card_id) * mult)
    const meta = cardMeta(r.card_id)
    return { position: i, cardId: r.card_id, name: meta.name, image: cardImage(r.card_id), setName: meta.setName, condition: r.condition, market }
  })
}

export async function prebuyInspect(dealId: number, position: number) {
  const d = db.prepare(`SELECT * FROM resale_deals WHERE id = ? AND status = 'open'`).get(dealId) as DealRow | undefined
  if (!d) return { ok: false as const, error: 'Deal not found or gone' }
  const cards = dealCards(dealId)
  const card = cards.find((c) => c.position === position)
  if (!card) return { ok: false as const, error: 'That card is not in this lot.' }
  const auth = await import('./auth')
  return auth.prebuyInspectStart(`resale:${dealId}:${position}`, { cardId: card.cardId, variant: 'normal', condition: card.condition, via: 'resale' })
}

export function inspectDeal(id: number) {
  const d = db.prepare(`SELECT * FROM resale_deals WHERE id = ? AND status = 'open'`).get(id) as DealRow | undefined
  if (!d) return { ok: false as const, error: 'Deal not found or gone' }
  const cards = dealCards(id)
  const plan = vault.roomPlan(cards.length)
  return {
    ok: true as const,
    cards,
    ask: d.ask,
    trueValue: d.true_value,
    count: cards.length,
    admitted: plan.admitted,
    short: cards.length - plan.admitted,
    charge: quoteCharge(d.ask, cards.length, plan.admitted),
    shelf: { used: plan.owned, capacity: plan.capacity, free: plan.free },
  }
}

export function haggleDeal(id: number) {
  const d = db.prepare(`SELECT * FROM resale_deals WHERE id = ? AND status = 'open' AND haggled = 0`).get(id) as DealRow | undefined
  if (!d) return { ok: false as const, error: 'Already haggled or gone' }
  // One counteroffer: the seller meets you partway between their ask and
  // their floor (just above true value). Only worth it when the ask is high.
  const floor = d.true_value * 1.05
  const counter = round2(d.ask <= floor * 1.08 ? d.ask : floor + (d.ask - floor) * (0.35 + Math.random() * 0.3))
  db.prepare(`UPDATE resale_deals SET haggled = 1, ask = ? WHERE id = ?`).run(counter, id)
  return { ok: true as const, counter, sellerReply: `Tell you what — ${fmtUsd(counter)} and it is yours. Final offer.` }
}

export function buyDeal(id: number) {
  const d = db.prepare(`SELECT * FROM resale_deals WHERE id = ? AND status = 'open'`).get(id) as DealRow | undefined
  if (!d) return { ok: false as const, error: 'Deal not found or gone' }
  // First-use tutorial gate: buying (or trying to buy) a lot counts as taught.
  if (getMeta('tut:resale') !== '1') setMeta('tut:resale', '1')
  const cards = dealCards(d.id)
  if (cards.length === 0) return { ok: false as const, error: 'Lot is empty' }
  const rawCount = cards.length
  // Preview admission before checking cash and charging. A partial lot costs
  // less than its full ask, so the wallet check must use the real charge.
  const plan = vault.roomPlan(rawCount)
  if (plan.admitted <= 0) {
    return { ok: false as const, error: `Resale lot: no room on the shelf — ${plan.owned}/${plan.capacity} cards stored. Sell or scrap before buying another lot.` }
  }
  const upfront = quoteCharge(d.ask, rawCount, plan.admitted)
  const state = db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }
  if (state.cash < upfront) {
    return {
      ok: false as const,
      error: plan.admitted < rawCount
        ? `Ask is ${fmtUsd(upfront)} for ${plan.admitted} of ${rawCount} cards — not enough cash`
        : `Ask is ${fmtUsd(d.ask)} — not enough cash`,
    }
  }
  // Storage & the vault: make room per the overflow policy. Whatever still
  // doesn't fit stays with the seller, and you are charged only for what you
  // actually carry home — the old code billed the full ask for a partial lot.
  const admitted = vault.makeRoomFor(rawCount, 'Resale lot')
  if (admitted <= 0) {
    const cap = vault.capacity()
    return { ok: false as const, error: `Resale lot: no room on the shelf — ${cap.rawOwned}/${cap.rawCapacity} cards stored. Sell or scrap before buying another lot.` }
  }
  const charged = quoteCharge(d.ask, rawCount, admitted)
  // Keep the card's REAL condition: the ask was discounted for LP/MP/HP copies,
  // so booking them all as NM would launder worn cardboard into near-mint (the
  // dealer desk would then pay NM rates for it).
  const ins = db.prepare(
    `INSERT INTO inventory (card_id, variant, condition, quantity, status, acquired_via, cost_basis, acquired_at, acquired_ref)
     VALUES (?, 'normal', ?, 1, 'collection', 'resale', ?, ?, ?)`,
  )
  const added: { inventoryId: number; cardId: string; condition: string; prebuyKey: string }[] = []
  const chargedCents = Math.round(charged * 100)
  const baseCents = Math.floor(chargedCents / admitted)
  const extraCents = chargedCents - baseCents * admitted
  // Cash, cards and the deal's status move together: a failed insert must not
  // take the money and leave the lot with the seller. The charge was missing
  // entirely until now — the desk checked that you COULD pay, then handed the
  // cards over and only wrote "-$x" into the activity log, so every lot was
  // free and the wallet never saw it.
  const addInv = db.transaction(() => {
    db.prepare('UPDATE game_state SET cash = cash - ? WHERE id = 1').run(charged)
    cards.slice(0, admitted).forEach((c, i) => {
      // Split the exact charge across the cards taken so the inventory basis
      // adds up to what the wallet paid, even when the ask does not divide evenly.
      const cardBasis = (baseCents + (i < extraCents ? 1 : 0)) / 100
      const res = ins.run(c.cardId, c.condition, cardBasis, nowIso(), `resale_deal:${d.id}`)
      added.push({ inventoryId: Number(res.lastInsertRowid), cardId: c.cardId, condition: c.condition, prebuyKey: `resale:${d.id}:${c.position}` })
    })
    db.prepare(`UPDATE resale_deals SET status = 'bought', paid = ? WHERE id = ?`).run(charged, d.id)
  })
  addInv()
  // Dealer lots are pre-owned cardboard of unknown provenance (auth.ts).
  import('./auth').then((a) => a.stampRiskBatch(added, 'resale')).catch(() => {})

  // Bought in, permanently. The Resale Desk's other gate is $400 in cash, which
  // a lot the size of the desk's own asks takes away the moment you pay for it:
  // without this flag the tab locked itself after the first purchase while the
  // stock it had just bought sat in the shelf. One lot is the entry; selling it
  // all does not revoke it.
  setMeta('resale:boughtIn', '1')
  const short = rawCount - admitted
  logActivity(
    'resale',
    short > 0
      ? `Bought ${admitted} of ${rawCount} cards from ${d.seller} for ${fmtUsd(charged)} — ${short} stayed with the seller, no shelf room.`
      : `Bought ${admitted} ${admitted === 1 ? 'card' : 'cards'} from ${d.seller} for ${fmtUsd(charged)} (est. ${fmtUsd(d.true_value)} value).`,
    -charged,
  )

  return { ok: true as const, bought: admitted, spent: charged, estValue: round2(d.true_value * (admitted / rawCount)), short }
}

export function walkDeal(id: number) {
  db.prepare(`UPDATE resale_deals SET status = 'walked' WHERE id = ? AND status = 'open'`).run(id)
  return { ok: true as const }
}

export function expireDeals() {
  db.prepare(`UPDATE resale_deals SET status = 'expired' WHERE status = 'open' AND expires_at <= ?`).run(nowIso())
}

// ------------------------- Flip stock desk -------------------------

const DEALER_NAMES = ['QuickFlip Quinns', 'CaseFresh Cards', 'The Buylist Bin', 'WallStreet Slabs', 'Corner Shop Cards']

/**
 * The dealer's rate for one specific card, stable for as long as the card sits
 * on your shelf. 0.70–0.92 of market, scrambled off the row id.
 *
 * It used to be `0.70 + Math.random() * 0.22` — rolled on every read of the
 * shelf AND rolled again inside the sale — so the displayed offer was not the
 * offer you got, and reloading was a way to reroll your own quote.
 */
export function dealerMultiplier(inventoryId: number): number {
  const x = Math.sin(inventoryId * 12.9898) * 43758.5453
  const frac = x - Math.floor(x)
  return 0.7 + frac * 0.22
}

/** Instant dealer offers on held flip stock: 70–92% of market, cash now. */
export function flipStock() {
  const rows = db
    .prepare(
      `SELECT i.id, i.card_id, i.variant, i.condition, i.quantity, i.graded_grade, i.cost_basis, i.acquired_at, i.acquired_ref, i.protection,
              c.name AS name, c.image_small AS image
       FROM inventory i JOIN cards c ON c.id = i.card_id
       WHERE i.status = 'collection' AND i.acquired_via = 'resale'
       ORDER BY i.acquired_at DESC`,
    )
    .all() as { id: number; card_id: string; variant: string; condition: string; quantity: number; graded_grade: string | null; cost_basis: number; acquired_at: string; acquired_ref: string | null; protection: string | null; name: string; image: string | null }[]
  const dealer = DEALER_NAMES[Math.floor(Math.random() * DEALER_NAMES.length)]
  const lots = rows.map((r) => {
    const market = round2(valueOfRow({ card_id: r.card_id, variant: r.variant, condition: r.condition, graded_grade: r.graded_grade }))
    const basis = round2(r.cost_basis * r.quantity)
    const mult = dealerMultiplier(r.id)
    // A bare card is worth less to the dealer — same rule as every counter.
    const factor = presentationFactor(r.protection, r.graded_grade != null)
    const offer = round2(market * mult * factor)
    return {
      inventoryId: r.id,
      cardId: r.card_id,
      name: r.name,
      image: r.image,
      condition: r.condition,
      variant: r.variant,
      quantity: r.quantity,
      costBasis: basis,
      market,
      offer,
      bare: factor < 1,
      marginPct: market > 0 ? Math.round(((offer - basis) / Math.max(basis, 0.01)) * 100) : 0,
      heldSince: r.acquired_at,
    }
  })
  return { dealer, lots }
}

export function instantSell(inventoryId: number) {
  const r = db
    .prepare(`SELECT id, card_id, variant, condition, quantity, graded_grade, cost_basis, acquired_via, protection FROM inventory WHERE id = ? AND status = 'collection'`)
    .get(inventoryId) as { id: number; card_id: string; variant: string; condition: string; quantity: number; graded_grade: string | null; cost_basis: number; acquired_via: string; protection: string | null } | undefined
  if (!r) return { ok: false as const, error: 'Card not in stock' }
  const deckErr = deckGuardCard(r.card_id)
  if (deckErr) return { ok: false as const, error: deckErr }
  const market = round2(valueOfRow({ card_id: r.card_id, variant: r.variant, condition: r.condition, graded_grade: r.graded_grade }))
  // Same rate the shelf quoted — this is the half that made the quote a lie.
  const mult = dealerMultiplier(r.id)
  const factor = presentationFactor(r.protection, r.graded_grade != null)
  const offer = round2(market * mult * factor)
  const fee = 0
  const proceeds = offer
  const cost = round2(r.cost_basis * r.quantity)
  const profit = round2(proceeds - cost)

  const sellRow = db.prepare(`UPDATE inventory SET status = 'sold', quantity = 0 WHERE id = ?`)
  const insertSale = db.prepare(
    `INSERT INTO sale_history (inventory_id, card_id, variant, condition, quantity, sale_price, cost_basis, fee, profit, buyer, sale_type, sold_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'instant', ?)`,
  )
  sellRow.run(r.id)
  cleanupSlotsForInventory([r.id])
  insertSale.run(r.id, r.card_id, r.variant, r.condition, r.quantity, proceeds, cost, fee, profit, 'Instant dealer', nowIso())
  db.prepare('UPDATE game_state SET cash = cash + ? WHERE id = 1').run(proceeds)
  const name = cardMeta(r.card_id).name
  logActivity('resale', `Instant-sold ${name} to the dealer for ${fmtUsd(proceeds)} (market ${fmtUsd(market)}${factor < 1 ? `, ${Math.round(BARE_SALE_CUT * 100)}% under a sleeved copy — it went over bare` : ''}). ${profit >= 0 ? 'Profit' : 'Loss'} ${fmtUsd(Math.abs(profit))}.`, proceeds)

  return { ok: true as const, proceeds, profit, market }
}

// ------------------------- Ledger -------------------------

export function ledger() {
  const deployed = db
    .prepare(`SELECT COALESCE(SUM(COALESCE(paid, ask)), 0) AS t FROM resale_deals WHERE status = 'bought'`)
    .get() as { t: number }
  const stock = db
    .prepare(`SELECT id, card_id, variant, condition, quantity, graded_grade, cost_basis FROM inventory WHERE status = 'collection' AND acquired_via = 'resale'`)
    .all() as { id: number; card_id: string; variant: string; condition: string; quantity: number; graded_grade: string | null; cost_basis: number }[]
  let stockValue = 0
  let stockBasis = 0
  for (const r of stock) {
    stockValue += valueOfRow({ card_id: r.card_id, variant: r.variant, condition: r.condition, graded_grade: r.graded_grade }) * r.quantity
    stockBasis += r.cost_basis * r.quantity
  }
  const realized = db
    .prepare(
      `SELECT COALESCE(SUM(sale_price), 0) AS proceeds, COUNT(*) AS n
       FROM sale_history sh JOIN inventory i ON i.id = sh.inventory_id
       WHERE sh.sale_type = 'instant' AND i.acquired_via = 'resale'`,
    )
    .get() as { proceeds: number; n: number }
  // Listed flip stock that already sold through normal market listing:
  const listedRealized = db
    .prepare(
      `SELECT COALESCE(SUM(sh.profit), 0) AS profit, COUNT(*) AS n FROM sale_history sh
       JOIN inventory i ON i.id = sh.inventory_id WHERE i.acquired_via = 'resale' AND sh.sale_type != 'instant'`,
    )
    .get() as { profit: number; n: number }

  const totalRealized = round2(listedRealized.profit + instantProfit())
  const unrealized = round2(stockValue - stockBasis)
  return {
    capitalDeployed: round2(deployed.t),
    stockCount: stock.length,
    stockValue: round2(stockValue),
    stockBasis: round2(stockBasis),
    unrealized,
    instantSales: realized.n,
    instantProceeds: round2(realized.proceeds),
    marketSales: listedRealized.n,
    realized: totalRealized,
    roiPct: deployed.t > 0 ? Math.round(((totalRealized + unrealized) / deployed.t) * 100) : 0,
  }
}

function instantProfit(): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(sh.profit), 0) AS p FROM sale_history sh JOIN inventory i ON i.id = sh.inventory_id
       WHERE sh.sale_type = 'instant' AND i.acquired_via = 'resale'`,
    )
    .get() as { p: number }
  return row.p
}

export function resaleTick() {
  expireDeals()
  if (Math.random() < 0.5) ensureOpenDeal()
}
