import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useStore } from '../store'
import { byNum, byStr, CardImg, fmtUsd, matchesQuery, OverflowMenu, SearchInput, SortSelect } from '../components'
import { Button, Dialog, EmptyState } from '../ui/components'
import { Icon } from '../ui/icons'
import { PackArt } from '../ui/PackArt'
import { useIsNarrow } from '../lib/use-is-narrow'
import type { DailyDealHistoryDay, ProductDetail, ProductRow, TillGiftStatus } from '../types'

// ---------------------------------------------------------------------------
// 📦 Pack Shop — a shop (roadmap: one verb per venue — RIP).
//
// It used to be a grid of tiles on a dark background: a dashboard of products,
// not a store you could stand in. This is a floor plan instead. Products sit on
// shelving planks under aisle signs, each with a stick-on price label like a
// real shelf edge, and the till stands beside the floor — always on screen, so
// the thing you picked is the thing you can pay for.
//
// The numbers stay honest: the label shows the typical (median) rip as a share
// of the price, and the till carries the chase maths. Nothing here is modelled
// beyond what the server already publishes.
// ---------------------------------------------------------------------------

// WotC sets whose unlimited packs can ghost 1st Edition pulls.
const GHOST_SETS = new Set(['base1', 'base2', 'base3', 'gym1', 'gym2', 'neo1', 'neo2', 'neo3', 'neo4', 'base5'])

/** The shelf price from the lazy detail, before any daily deal. */
const marketOf = (d: ProductDetail | undefined) => d?.market ?? 0
/** The till price: today's deal when the shop has one, otherwise the shelf price.
 *  A deal on a day a paid day pass opened carries its own resale margin on top —
 *  the same number the server charges, so the tag never lies. */
const priceOf = (p: ProductRow, d: ProductDetail | undefined) => {
  const market = marketOf(d)
  if (!(market > 0)) return null
  if (!p.deal) return market
  const dealPrice = Math.round(market * (1 - p.deal.discountPct / 100) * 100) / 100
  return Math.round((dealPrice + (p.deal.surcharge ?? 0)) * 100) / 100
}
/** The day-pass share baked into this deal, if any. */
const passShareOf = (p: ProductRow) => p.deal?.surcharge ?? 0
/** A published quote, not a modelled shelf price. */
const isRealPrice = (source: ProductRow['price_source']) => source === 'pricecharting' || source === 'tcgplayer' || source === 'pokeinvest'
const priceSourceName = (source: ProductRow['price_source']) =>
  source === 'tcgplayer' ? 'TCGplayer market'
    : source === 'pricecharting' ? 'PriceCharting guide'
      : source === 'pokeinvest' ? 'PokeInvest market'
        : 'pack contents'
const priceSourceTitle = (source: ProductRow['price_source']) => isRealPrice(source)
  ? `Published market quote — ${priceSourceName(source)}`
  : 'Model estimate derived from the packs inside — not a published quote'
/** Purchases of this many dollars or more ask for confirmation at the till. */
const HIGH_PRICE_CONFIRM = 250
/** Below this typical return a pack is flagged as low return. */
const LOW_TYP = 0.5
/** True for an expensive product whose typical rip returns less than half. */
const isLowTypBuy = (price: number | null, typical: number | null) =>
  price != null && price >= HIGH_PRICE_CONFIRM && typical != null && typical < LOW_TYP

/** Packs inside one purchase — a display is not priced like a booster. */
const packsIn = (p: ProductRow) => Math.max(1, p.packs ?? 1)
/** Drop the era prefix the shelf already knows, for narrow labels. */
const shortDealName = (name: string) => name.replace(/Scarlet & Violet—|Sword & Shield—/, '')
/** Sorts whose numbers live in productDetail(), not the fast list. */
const DETAIL_SORTS = new Set(['p50_desc', 'p50_asc', 'avg_desc', 'chase_desc', 'price_asc', 'price_desc'])

/** Typical return: median pack value × packs, against the product's price. */
const p50Of = (p: ProductRow, d: ProductDetail | undefined) => {
  const price = priceOf(p, d)
  return d && price && price > 0 ? (d.est.p50 * packsIn(p)) / price : null
}
/** Chase-weighted return — the long-run mean, dominated by the top hits. */
const avgOf = (p: ProductRow, d: ProductDetail | undefined) => {
  const price = priceOf(p, d)
  return d && price && price > 0 ? (d.est.avg * packsIn(p)) / price : null
}
/** "7h 12m" until the game day rolls, without a live second-by-second tick. */
function timeLeft(endsAt: string | undefined, now: number): string {
  const ms = Date.parse(endsAt ?? '') - now
  if (!Number.isFinite(ms) || ms <= 0) return 'rolling over'
  const mins = Math.max(1, Math.floor(ms / 60000))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

/** A past game-day key as a short shelf label: "Nov 12 · PM". */
function dealDayLabel(dayKey: string): string {
  const [y = 1970, m = 1, d = 1] = dayKey.slice(0, 10).split('-').map(Number)
  const label = new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', timeZone: 'UTC',
  })
  const tail = dayKey.slice(11)
  if (tail === 'am') return `${label} · AM`
  if (tail === 'pm') return `${label} · PM`
  // The 2-hour clock stamps keys by hour; without it two shelves a day apart
  // would carry the same label.
  if (/^\d{1,2}$/.test(tail)) return `${label} · ${tail.padStart(2, '0')}:00`
  return label
}

/** 0.01 → "1%", 0.89 → "89%", 27 → "27×" — never a four-digit percentage. */
const ratioLabel = (r: number) => {
  if (!Number.isFinite(r) || r <= 0) return '0%'
  if (r >= 10) return `${Math.round(r)}×`
  return `${Math.round(r * 100)}%`
}

/** Aisle signage, in the order you walk the store. */
const AISLE_LABEL: Record<string, string> = {
  booster: 'Booster packs',
  bundle: 'Bundles',
  etb: 'Elite Trainer Boxes',
  display: 'Displays & cases',
  tin: 'Tins & special',
  special: 'Counter stock',
  other: 'Counter stock',
}
const aisleRank = (kind: string) => {
  const order = ['booster', 'bundle', 'etb', 'display', 'tin', 'other']
  const i = order.indexOf(kind)
  return i === -1 ? order.length : i
}
const isNew = (p: ProductRow) => {
  const t = Date.parse(p.release_date ?? '')
  return Number.isFinite(t) && Date.now() - t < 1000 * 60 * 60 * 24 * 400
}

/** One honest sentence about the rip, in this product's own numbers. */
function ripLine(p: ProductRow, d: ProductDetail | undefined): string {
  if (!d) return 'The clerk is weighing this pack — the numbers land in a moment.'
  const chase = d.est.topChases[0]
  const typical = p50Of(p, d) ?? 0
  const oop = p.oop
    ? ` The print run ended ${(p.oop_months ?? 0) >= 36 ? `${Math.round((p.oop_months ?? 0) / 12)} years` : `${p.oop_months ?? 0} months`} ago — sealed only gets rarer.`
    : ''
  if (GHOST_SETS.has(p.set_id)) {
    return `Unlimited WotC-era print run — every pack can still ghost a 1st Edition.${oop}`
  }
  if (chase) {
    return `Chase is ${chase.name} at ${fmtUsd(chase.value)}; a typical rip returns ${ratioLabel(typical)} of the pack.${oop}`
  }
  return `${p.packs} pack${p.packs > 1 ? 's' : ''} × ${p.cards_per_pack} cards — a typical rip returns ${fmtUsd(d.est.p50)} on ${fmtUsd(priceOf(p, d) ?? 0)}.${oop}`
}

/** A mini pack's foil slot, as the server measures it. */
type SequinOdds = NonNullable<ProductDetail['mini']>

/** The shelf tag for that slot: "SEQUIN 1 IN 8", or "SEQUIN IN EVERY PACK". */
function sequinBadge(m: SequinOdds): string {
  if (m.guaranteed.length > 0) return 'SEQUIN IN EVERY PACK'
  if (m.draws === 1 && m.cards.length === m.pool) return `SEQUIN 1 IN ${m.pool}`
  if (m.pool > 0) return `SEQUIN ${m.cards.length} IN ${m.pool}`
  return 'SEQUIN'
}

/** The hover card: every named Sequin printing, its value and its chance. */
function sequinDetail(m: SequinOdds): string {
  const pct = (p: number) => {
    const s = (p * 100).toFixed(1).replace(/\.0$/, '')
    return `${s}%`
  }
  const head = m.guaranteed.length > 0
    ? `One Sequin card in every pack, plus ${m.draws} more draw${m.draws === 1 ? '' : 's'} from ${m.pool}.`
    : `One of the pack's ${m.cardsPerPack} cards is a Sequin Holofoil draw from ${m.pool}.`
  const rows = m.cards.map((c) => `  ${c.name} ${fmtUsd(c.value)} — ${pct(c.chance)}`)
  return `Sequin Holofoil: ${pct(m.anyChance)} of packs hold one.\n${head}\n${rows.join('\n')}`
}

type ShelfItemProps = {
  p: ProductRow
  detail?: ProductDetail
  active: boolean
  busy: string | null
  cash: number
  onSelect: (id: string) => void
  onVisible: (id: string) => void
  onBuy: (p: ProductRow, qty: number) => void
}

/** One facing. It asks for its own price/EV detail when it scrolls into view,
 *  so the first Shop paint never waits for the whole catalogue's pack models. */
function ShelfItem({ p, detail, active, busy, cash, onSelect, onVisible, onBuy }: ShelfItemProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [qty, setQty] = useState(1)
  const price = priceOf(p, detail)
  const typical = p50Of(p, detail)
  const claimed = Boolean(p.deal?.claimed)
  const quoted = isRealPrice(p.price_source)
  // How many can actually be bought: the shelf price is known, so the cash on
  // hand is the real ceiling. A daily deal is a single unit by the server's rule.
  const maxQty = p.deal ? 1 : Math.max(1, Math.min(36, price != null && price > 0 ? Math.floor(cash / price) : 1))
  const buyQty = Math.min(qty, maxQty)
  const flagged = Boolean(p.deal) || isNew(p) || p.oop
  const tone = typical == null ? 'mid' : typical >= 1 ? 'good' : typical >= 0.5 ? 'mid' : 'low'
  const lowTyp = isLowTypBuy(price, typical)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof IntersectionObserver === 'undefined') {
      onVisible(p.id)
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        onVisible(p.id)
        observer.disconnect()
      }
    }, { rootMargin: '320px 0px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [p.id, onVisible])

  return (
    <div
      ref={ref}
      role="option"
      aria-selected={active}
      tabIndex={0}
      className={`bay-item ${active ? 'sel' : ''}`}
      title={price == null
        ? `${p.name} — weighing the packs…`
        : `${p.name} — ${fmtUsd(price)}${p.deal ? ` (daily deal, was ${fmtUsd(marketOf(detail))})` : ''} · ${priceSourceName(p.price_source)} · typical rip returns ${ratioLabel(typical ?? 0)}`}
      onClick={() => onSelect(p.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(p.id) }
      }}
    >
      {p.deal ? (
        <span
          className={`bay-flag deal${p.deal.claimed ? ' claimed' : ''}`}
          title={passShareOf(p) > 0
            ? `This board was opened by a day pass — the claim pays its own resale margin, ${fmtUsd(passShareOf(p))} on top`
            : `Daily deal: ${p.deal.discountPct}% off`}
        >
          {p.deal.claimed ? 'CLAIMED' : passShareOf(p) > 0 ? 'PASS' : `-${p.deal.discountPct}%`}
        </span>
      ) : (isNew(p) || p.oop) && (
        <span className={`bay-flag ${p.oop ? 'oop' : 'new'}`}>{p.oop ? 'OOP' : 'NEW'}</span>
      )}
      <span
        className={`bay-price-source ${quoted ? 'quote' : 'model'}${flagged ? ' below-flag' : ''}`}
        title={priceSourceTitle(p.price_source)}
      >
        {quoted ? 'QUOTE' : 'MODEL'}
      </span>
      <span className="bay-art"><PackArt p={p} /></span>
      <span className="bay-name">{p.name.replace(/Scarlet & Violet—|Sword & Shield—/, '')}</span>
      {p.promos && p.promos.length > 0 && (
        <span
          className="bay-promo"
          title={p.promos.length === 1
            ? `Promo included: ${p.promos[0]}`
            : p.promoPolicy === 'all'
              ? `Promos included: ${p.promos.join(', ')}`
              : `One of these promos is included: ${p.promos.join(' or ')}`}
        >
          PROMO · {p.promos.length === 1
            ? p.promos[0]
            : p.promoPolicy === 'all'
              ? p.promos.join(' + ')
              : p.promos.join(' or ')}
        </span>
      )}
      {/* Shelf-edge label: price big, unit price small, and the typical return
          as the shop's own honesty sticker. Both numbers arrive with detail. */}
      <span className="bay-label">
        <b>{price == null ? '…' : fmtUsd(price)}</b>
        <em>{packsIn(p) > 1 ? `${packsIn(p)} pk` : '1 pk'}</em>
        <i className={tone}>TYP {typical == null ? '…' : ratioLabel(typical)}</i>
      </span>
      {lowTyp && (
        <span className="bay-lowtyp" title={`Low typical return — a typical rip returns about ${ratioLabel(typical ?? 0)} of this price`}>
          LOW TYP
        </span>
      )}
      {detail?.mini && (
        <span className="bay-sequin" title={sequinDetail(detail.mini)}>
          {sequinBadge(detail.mini)}
        </span>
      )}
      {active && (
        <button
          className="bay-rip"
          disabled={busy === p.id || price == null || cash < price * buyQty || claimed}
          title={claimed
            ? 'Daily deal claimed for this game day'
            : price == null
              ? 'Weighing the packs…'
              : cash < price * buyQty
                ? 'Not enough cash'
                : `Buy ${buyQty}× sealed for ${fmtUsd(price * buyQty)}`}
          onClick={(e) => { e.stopPropagation(); onBuy(p, buyQty); setQty(1) }}
        >
          {claimed ? 'CLAIMED' : price == null ? '…' : cash < price * buyQty ? 'NO CASH' : buyQty > 1 ? `PURCHASE ×${buyQty}` : 'PURCHASE'}
        </button>
      )}
      {/* Buy by the armful: the quantity sits with the button that spends the
          cash, capped by the money on hand (and by one unit on a daily deal,
          which the server enforces anyway). A total you cannot pay is not a
          quantity, so the stepper stops at what the cash buys. */}
      {active && price != null && !claimed && (
        <span className="bay-buy">
          <span className="bay-qty" role="group" aria-label="How many to buy" onClick={(e) => e.stopPropagation()}>
            <button
              aria-label="One fewer"
              disabled={qty <= 1}
              onClick={(e) => { e.stopPropagation(); setQty((n) => Math.max(1, n - 1)) }}
            >−</button>
            <b>{qty}</b>
            <button
              aria-label="One more"
              disabled={p.deal ? true : qty >= maxQty}
              title={p.deal ? 'Daily deals are one per game day' : qty >= maxQty ? 'That is as many as the cash on hand buys' : 'Buy one more'}
              onClick={(e) => { e.stopPropagation(); setQty((n) => Math.min(maxQty, n + 1)) }}
            >+</button>
          </span>
        </span>
      )}
    </div>
  )
}
const PACK_PAGE = 8

export function PacksView() {
  const { toast, refreshState } = useStore()
  const cash = useStore((s) => s.state?.cash ?? 0)
  const [products, setProducts] = useState<ProductRow[]>([])
  // Three distinct states, because they used to be one: the shop said "shop
  // opens when sets finish syncing" while the fetch was still in flight.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [busy, setBusy] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('all')
  const [era, setEra] = useState('all')
  const [source, setSource] = useState('all')
  // "What fits in the drawer?" cannot be answered from the fast shelf rows:
  // prices live in productDetail(). Turning this on weighs the whole shelf, then
  // the bays keep only products whose real till price is within the cash you hold.
  const [affordable, setAffordable] = useState(false)
  // The shelf opens in catalogue order; EV/price sorts weigh the products on
  // demand instead of holding the first paint hostage to 500 pack models.
  const [sort, setSort] = useState('release_desc')
  // The shelf opens with a few facings per aisle; "show more" adds another
  // slice to every aisle, so the first paint never mounts the whole catalogue.
  // Phones show fewer per aisle so the stalls stay short to scroll.
  const narrow = useIsNarrow()
  const pageSize = narrow ? 2 : PACK_PAGE
  const [visiblePerAisle, setVisiblePerAisle] = useState(pageSize)
  const [sel, setSel] = useState<string | null>(null)
  const [clock, setClock] = useState(() => Date.now())
  const [pastDeals, setPastDeals] = useState<DailyDealHistoryDay[]>([])
  const [details, setDetails] = useState<Record<string, ProductDetail>>({})
  const [detailFailed, setDetailFailed] = useState<Record<string, boolean>>({})
  const detailsRef = useRef<Record<string, ProductDetail>>({})
  const pendingDetails = useRef(new Set<string>())
  const [detailBusy, setDetailBusy] = useState(false)
  const [sortPending, setSortPending] = useState<string | null>(null)
  // How many the till is about to ring up. One product at a time, so the count
  // belongs to the selection and resets when you pick something else.
  const [tillQty, setTillQty] = useState(1)
  const [tillGift, setTillGift] = useState<TillGiftStatus | null>(null)
  // An expensive purchase waits here for a second click that repeats the price,
  // the typical return and how many packs the estimate was tested on.
  const [confirmBuy, setConfirmBuy] = useState<{ p: ProductRow; qty: number } | null>(null)

  const loadTillGift = useCallback(() => {
    api.tillGift().then(setTillGift).catch(() => {})
  }, [])

  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    api.dailyDealsHistory().then(setPastDeals).catch(() => {})
  }, [])

  useEffect(() => { loadTillGift() }, [loadTillGift])

  // The strip holds three days of three offers, so a full history is the last
  // nine. Count the same bought flags the rows show rather than keeping a second
  // ledger that could drift from the saved claims.
  const pastDealTally = useMemo(() => {
    const offers = pastDeals.flatMap((day) => day.deals)
    const claimed = offers.filter((deal) => deal.bought).length
    return { total: offers.length, claimed, missed: offers.length - claimed }
  }, [pastDeals])

  const rememberDetails = useCallback((list: ProductDetail[]) => {
    if (list.length === 0) return
    const next = { ...detailsRef.current }
    for (const detail of list) next[detail.id] = detail
    detailsRef.current = next
    setDetails(next)
    setDetailFailed((failed) => {
      let changed = false
      const cleared = { ...failed }
      for (const detail of list) {
        if (cleared[detail.id]) { delete cleared[detail.id]; changed = true }
      }
      return changed ? cleared : failed
    })
  }, [])

  /** One product, requested by the selected till or by a visible bay. */
  const requestDetail = useCallback((id: string) => {
    if (!id || detailsRef.current[id] || pendingDetails.current.has(id)) return
    pendingDetails.current.add(id)
    api.productDetail(id)
      .then((detail) => { if (detail) rememberDetails([detail]) })
      .catch(() => { setDetailFailed((failed) => failed[id] ? failed : { ...failed, [id]: true }) })
      .finally(() => { pendingDetails.current.delete(id) })
  }, [rememberDetails])

  /** An explicit EV/price sort asks for the shown products' details in chunks. */
  const loadAllDetails = useCallback(async (ids: string[]) => {
    const need = ids.filter((id) => !detailsRef.current[id])
    if (need.length === 0) return
    setDetailBusy(true)
    try {
      for (let i = 0; i < need.length; i += 40) {
        const chunk = need.slice(i, i + 40)
        for (const id of chunk) pendingDetails.current.add(id)
        try {
          rememberDetails(await api.productDetails(chunk))
        } catch {
          // Leave the missing rows for a later retry; one bad chunk must not
          // stop the rest of the shelf's sort from loading.
        } finally {
          for (const id of chunk) pendingDetails.current.delete(id)
        }
      }
    } finally {
      setDetailBusy(false)
    }
  }, [rememberDetails])

  const load = (quiet = false) => {
    if (!quiet) setStatus('loading')
    api.products()
      .then((rows) => { setProducts(rows); setStatus('ready') })
      .catch(() => { if (!quiet) setStatus('error') })
  }
  useEffect(() => { load() }, [])

  // The daily-deal board sits above the shelf, so its three prices are worth
  // fetching at once even before a bay scrolls into view.
  useEffect(() => {
    for (const p of products) if (p.deal) requestDetail(p.id)
  }, [products, requestDetail])

  const buyNow = async (p: ProductRow, qty: number) => {
    setBusy(p.id)
    try {
      // A purchase is always sealed. Opening is a deliberate second step in
      // Inventory → Sealed, so the shop can never rip a product on the way out.
      const r = await api.buyProduct(p.id, qty)
      refreshState()
      if (p.deal) load(true)
      loadTillGift()
      const packs = r.tillPacks && r.tillPacks.count > 0
        ? ` Plus ${r.tillPacks.count}× ${r.tillPacks.name} (${r.tillPacks.cards} promo cards each) in sealed stock.`
        : ''
      toast(`Added ${qty}× ${p.name} sealed — open it from Inventory → Sealed whenever you want.${packs}`, 'good')
    } catch (e) {
      if (p.deal) load(true)
      toast(e instanceof Error ? e.message : 'Purchase failed', 'bad')
    } finally {
      setBusy(null)
    }
  }

  /** Every buy path goes through here: four-figure buys need a confirmation. */
  const buy = (p: ProductRow, qty: number) => {
    const price = priceOf(p, detailsRef.current[p.id])
    if (price != null && price * qty >= HIGH_PRICE_CONFIRM) {
      setConfirmBuy({ p, qty })
      return
    }
    void buyNow(p, qty)
  }

  const realCount = products.filter((p) => isRealPrice(p.price_source)).length

  const kinds = useMemo(
    () => [...new Set(products.map((p) => p.kind))].sort((a, b) => aisleRank(a) - aisleRank(b)),
    [products],
  )
  const eras = useMemo(() => {
    const e = new Set<string>()
    for (const p of products) {
      const y = p.release_date?.slice(0, 4)
      if (y) e.add(Number(y) <= 2002 ? 'WotC (1999–2002)' : Number(y) <= 2007 ? 'ex era (2003–07)' : Number(y) <= 2019 ? 'Modern classic' : 'Sword & Shield / SV')
    }
    return [...e]
  }, [products])
  const eraOf = (p: ProductRow): string => {
    const y = Number(p.release_date?.slice(0, 4) ?? 0)
    if (y <= 2002) return 'WotC (1999–2002)'
    if (y <= 2007) return 'ex era (2003–07)'
    if (y <= 2019) return 'Modern classic'
    return 'Sword & Shield / SV'
  }

  const shown = useMemo(() => {
    const out = products.filter((p) => {
      if (!matchesQuery(p, q, (r) => [r.name, r.set_name, r.id])) return false
      if (kind !== 'all' && p.kind !== kind) return false
      if (era !== 'all' && eraOf(p) !== era) return false
      if (source === 'real' && !isRealPrice(p.price_source)) return false
      if (source === 'est' && isRealPrice(p.price_source)) return false
      if (source === 'ghost' && !GHOST_SETS.has(p.set_id)) return false
      if (source === 'oop' && !p.oop) return false
      if (affordable) {
        // An unpriced product is not yet known to be affordable, so it stays off
        // the shelf rather than promising a price the till may not honour.
        const price = priceOf(p, details[p.id])
        if (price == null || price > cash) return false
      }
      return true
    })
    const sorters: Record<string, (a: ProductRow, b: ProductRow) => number> = {
      p50_desc: byNum((p) => p50Of(p, details[p.id]), 'desc'),
      p50_asc: byNum((p) => p50Of(p, details[p.id]), 'asc'),
      avg_desc: byNum((p) => avgOf(p, details[p.id]), 'desc'),
      chase_desc: byNum((p) => details[p.id]?.est.topChases[0]?.value ?? null, 'desc'),
      name_asc: byStr((p) => p.name, 'asc'),
      name_desc: byStr((p) => p.name, 'desc'),
      price_asc: byNum((p) => priceOf(p, details[p.id]), 'asc'),
      price_desc: byNum((p) => priceOf(p, details[p.id]), 'desc'),
      release_desc: byStr((p) => p.release_date, 'desc'),
      release_asc: byStr((p) => p.release_date, 'asc'),
      oop_desc: byNum((p) => (p.oop ? p.oop_months ?? 0 : -1), 'desc'),
    }
    return [...out].sort(sorters[sort] ?? sorters.release_desc)
  }, [products, q, kind, era, source, affordable, cash, sort, details])

  useEffect(() => { setVisiblePerAisle(pageSize) }, [q, kind, era, source, affordable, sort, pageSize])

  /** Turn the afford filter on only once every price tag has been read. */
  const toggleAffordable = () => {
    if (affordable) { setAffordable(false); return }
    setAffordable(true)
    loadAllDetails(products.map((p) => p.id)).catch(() => {})
  }

  const changeSort = (next: string) => {
    if (sortPending) return
    if (!DETAIL_SORTS.has(next)) { setSort(next); return }
    setSortPending(next)
    loadAllDetails(shown.map((p) => p.id))
      .then(() => setSort(next))
      .catch(() => {})
      .finally(() => setSortPending(null))
  }

  // The floor is shelved by aisle; filters narrow the aisles, never reorder them
  // across the shop, so a product stays where you found it.
  const aisles = useMemo(() => {
    const map = new Map<string, ProductRow[]>()
    for (const p of shown) {
      const list = map.get(p.kind) ?? []
      list.push(p)
      map.set(p.kind, list)
    }
    return [...map.entries()]
      .sort(([a], [b]) => aisleRank(a) - aisleRank(b))
      .map(([k, items]) => ({ kind: k, label: AISLE_LABEL[k] ?? AISLE_LABEL.other, items }))
  }, [shown])
  const visibleCount = aisles.reduce((n, a) => n + Math.min(a.items.length, visiblePerAisle), 0)
  const hasMorePacks = aisles.some((a) => a.items.length > visiblePerAisle)

  // The picked pack follows the shop. Until a product's detail arrives its
  // price is unknown, so the fallback only prefers an affordable row once the
  // list has a known price for it.
  const selProduct = useMemo(
    () => shown.find((p) => p.id === sel)
      ?? shown.find((p) => {
        const price = priceOf(p, details[p.id])
        return price != null && price <= cash
      })
      ?? shown[0]
      ?? null,
    [shown, sel, cash, details],
  )

  useEffect(() => {
    if (selProduct) requestDetail(selProduct.id)
  }, [selProduct, requestDetail])

  const dailyDeals = useMemo(() => products.filter((p) => p.deal), [products])
  const dailyEnds = dailyDeals[0]?.deal?.endsAt
  const selDetail = selProduct ? details[selProduct.id] : undefined

  const selP50 = selProduct ? p50Of(selProduct, selDetail) ?? 0 : 0
  const selAvg = selProduct ? avgOf(selProduct, selDetail) ?? 0 : 0
  const selPrice = selProduct ? priceOf(selProduct, selDetail) : null
  const selClaimed = Boolean(selProduct?.deal?.claimed)
  const selQuoted = isRealPrice(selDetail?.price_source)
  const selChase = selDetail?.est.topChases[0] ?? null
  const packsPerChase = selChase && selPrice && selPrice > 0 ? Math.max(1, Math.round(selChase.value / selPrice)) : null
  const afford = selPrice && selPrice > 0 ? Math.floor(cash / selPrice) : 0
  // The same rule the shelf uses: the count stops at what the drawer can pay,
  // and a daily deal is one unit per game day because the server says so.
  const tillMax = selClaimed || selPrice == null || selPrice <= 0 ? 1 : Math.max(1, Math.min(36, Math.floor(cash / selPrice)))
  const tillBuy = Math.min(tillQty, tillMax)

  // The numbers the confirmation repeats, read from the same detail the shelf uses.
  const confirmDetail = confirmBuy ? details[confirmBuy.p.id] : undefined
  const confirmPrice = confirmBuy ? priceOf(confirmBuy.p, confirmDetail) : null
  const confirmTotal = confirmBuy && confirmPrice != null ? confirmPrice * confirmBuy.qty : null
  const confirmTypical = confirmBuy ? p50Of(confirmBuy.p, confirmDetail) : null
  const confirmTypicalDollars = confirmBuy && confirmDetail
    ? confirmDetail.est.p50 * packsIn(confirmBuy.p) * confirmBuy.qty
    : null
  const confirmRuns = confirmDetail?.est.runs ?? 0
  const confirmLow = confirmTypical != null && confirmTypical < LOW_TYP

  useEffect(() => { setTillQty(1) }, [sel])

  return (
    <div className="pk-shop">
      {/* The sign over the door. */}
      <header className="pk-shop-hero">
        <div className="pk-shop-hero-main">
          <span className="pk-kicker"><Icon name="store" size={13} /> Local card shop</span>
          <h1>Pack Shop</h1>
          <p>
            Sealed product, priced at the <b>typical</b> rip — the median pack, not the mean. Pick something; the till rings it up sealed.
            Everything leaves the counter sealed — open it from <b>Inventory → Sealed</b> whenever you want.
          </p>
          {products.length > 0 && (
            <p className="pk-shop-note">
              TYP is that median as a share of the price: TYP 80% means the cards inside typically resell for about 80% of what the pack costs.
              QUOTE is a published market price; MODEL is estimated from the packs inside.
            </p>
          )}
        </div>
        <div className="pk-shop-wallet">
          <span className="pk-wallet-label"><Icon name="wallet" size={14} /> In the drawer</span>
          <b>{fmtUsd(cash)}</b>
          <span className="pk-wallet-sub">
            {realCount > 0 ? `${realCount}/${products.length} priced from real data` : 'Sealed stock, ready to buy'}
          </span>
        </div>
      </header>

      {status === 'error' ? (
        <EmptyState
          icon="alert"
          title="Couldn't open the shop"
          text="The product list didn't come back from the local server — your cash and inventory are untouched."
          action={<Button variant="primary" icon="reset" onClick={() => load()}>Try again</Button>}
        />
      ) : status === 'loading' ? (
        <EmptyState icon="package-open" title="Unlocking the doors…" text="Fetching every product for your synced sets." />
      ) : products.length === 0 ? (
        <EmptyState icon="package" title="Shop opens when sets finish syncing" text="Products appear as soon as their set's cards are in the database." />
      ) : (
        <>
          {tillGift && tillGift.poolSize > 0 && (
            <section className="till-gift" aria-label="Till gift">
              <div className="till-gift-head">
                <div>
                  <span className="daily-deals-kicker"><Icon name="gift" size={12} /> GIFT WITH PURCHASE</span>
                  <h2>{tillGift.packName}</h2>
                </div>
                <span className="till-gift-side">
                  <span className="till-gift-state">BUY {tillGift.perPurchase} AT ONCE</span>
                  <span className="daily-deals-clock">1 pack per {tillGift.perPurchase} products</span>
                </span>
              </div>
              <div className="till-gift-body">
                <span className="till-gift-art till-gift-pack" aria-hidden><Icon name="gift" size={26} /></span>
                <div className="till-gift-info">
                  <b>{tillGift.packSize} random promo cards per pack</b>
                  <span>Example pull: {tillGift.nextCards.map((c) => c.name).join(', ')}</span>
                  <span>From the Promos setlist ({tillGift.poolSize} cards). No event-only or other product-only promos.</span>
                  {tillGift.unopenedPacks > 0 && (
                    <span>{tillGift.unopenedPacks} unopened pack{tillGift.unopenedPacks === 1 ? '' : 's'} in Inventory → Sealed.</span>
                  )}
                </div>
              </div>
              <div className="till-gift-note">
                Buy {tillGift.perPurchase} products in one Pack Shop purchase to get a {tillGift.packName}. Buy {tillGift.perPurchase * 2} at once for 2 packs; fewer than {tillGift.perPurchase} gives none. Open pack{tillGift.packSize === 1 ? '' : 's'} from Inventory → Sealed.
              </div>
            </section>
          )}

          {dailyDeals.length > 0 && (
            <section className="daily-deals" aria-label="Daily deals">
              <div className="daily-deals-head">
                <div>
                  <span className="daily-deals-kicker"><Icon name="tag" size={12} /> TODAY AT THE COUNTER</span>
                  <h2>Daily deals</h2>
                </div>
                <span className="daily-deals-clock">
                  <Icon name="clock" size={13} /> Ends in <b>{timeLeft(dailyEnds, clock)}</b>
                </span>
              </div>
              <div className="daily-deals-grid">
                {dailyDeals.map((p) => {
                  const d = details[p.id]
                  const price = priceOf(p, d)
                  const market = marketOf(d)
                  const share = passShareOf(p)
                  return (
                    <button
                      type="button"
                      className={`daily-deal${p.deal!.claimed ? ' claimed' : ''}`}
                      key={p.id}
                      title={p.deal!.claimed
                        ? `${p.name} — today's deal is already claimed; back when the day rolls`
                        : price == null
                          ? `${p.name} — weighing the packs…`
                          : `${p.name} — ${fmtUsd(price)}, was ${fmtUsd(market)}`}
                      onClick={() => {
                        // The board sits above the aisle filters, so a deal hidden by
                        // one must still be reachable: clear the shelf's filters
                        // before taking the product to the till.
                        setQ('')
                        setKind('all')
                        setEra('all')
                        setSource('all')
                        setAffordable(false)
                        setSel(p.id)
                        document.getElementById('pack-till')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                      }}
                    >
                      <span className="daily-deal-art"><PackArt p={p} /></span>
                      <span className="daily-deal-body">
                        <b>{shortDealName(p.name)}</b>
                        <span>{p.set_name} · {packsIn(p)} pack{packsIn(p) === 1 ? '' : 's'} · {isRealPrice(p.price_source) ? 'QUOTE' : 'MODEL'}</span>
                      </span>
                      <span className="daily-deal-price">
                        {p.deal!.claimed ? (
                          <em className="daily-deal-claimed">CLAIMED TODAY</em>
                        ) : (
                          <>
                            {share === 0 && <s>{price == null ? '…' : fmtUsd(market)}</s>}
                            <strong>{price == null ? '…' : fmtUsd(price)}</strong>
                            {share > 0
                              ? <em title={`A day pass opened this board — the claim pays the deal's own resale margin, ${fmtUsd(share)}`}>PASS +{fmtUsd(share)}</em>
                              : <em>{p.deal!.discountPct}% OFF</em>}
                          </>
                        )}
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>
          )}

          {pastDeals.length > 0 && (
            <section className="daily-history" aria-label="Past daily deals">
              <div className="daily-history-head">
                <span className="daily-deals-kicker"><Icon name="clock" size={12} /> EARLIER AT THE COUNTER</span>
                <span
                  className="daily-history-summary"
                  title={`Across the last ${pastDealTally.total} past offers: ${pastDealTally.claimed} claimed, ${pastDealTally.missed} missed`}
                >
                  <b>{pastDealTally.claimed}</b> of {pastDealTally.total} claimed
                  <i aria-hidden>·</i>
                  <em>{pastDealTally.missed}</em> missed
                </span>
              </div>
              <div className="daily-history-grid">
                {pastDeals.map((day) => (
                  <div className="daily-history-day" key={day.dayKey}>
                    <div className="daily-history-date">{dealDayLabel(day.dayKey)}</div>
                    <div className="daily-history-items">
                      {day.deals.map((deal) => (
                        <div
                          className={`daily-history-deal ${deal.bought ? 'bought' : 'missed'}`}
                          key={deal.productId}
                          title={`${deal.productName} (${deal.setName}) — ${fmtUsd(deal.dealPrice)} (${deal.discountPct}% off, was ${fmtUsd(deal.basePrice)}) · ${deal.bought ? 'claimed' : 'missed'}`}
                        >
                          <b>{shortDealName(deal.productName)}</b>
                          <span>{deal.discountPct}% · {fmtUsd(deal.dealPrice)}</span>
                          <em>{deal.bought ? 'CLAIMED' : 'MISSED'}</em>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="shop-tools">
            <div className="pk-search">
              <Icon name="search" size={15} />
              <SearchInput value={q} onChange={setQ} placeholder="Ask the clerk — packs, boxes, sets…" />
            </div>
            <div className="pk-sort">
              <Icon name="tag" size={15} />
              <SortSelect
                value={sortPending ?? sort}
                onChange={changeSort}
                options={[
                  { value: 'release_desc', label: 'Shelf: Newest sets' },
                  { value: 'p50_desc', label: 'Shelf: Best typical rip' },
                  { value: 'p50_asc', label: 'Shelf: Worst typical rip' },
                  { value: 'avg_desc', label: 'Shelf: Chase-weighted EV' },
                  { value: 'chase_desc', label: 'Shelf: Biggest chase' },
                  { value: 'price_asc', label: 'Shelf: Cheapest' },
                  { value: 'price_desc', label: 'Shelf: Most expensive' },
                  { value: 'name_asc', label: 'Shelf: Name A→Z' },
                  { value: 'oop_desc', label: 'Shelf: Most out-of-print' },
                ]}
              />
            </div>
            <span className="pk-result-count">
              {detailBusy ? 'Weighing the shelves…' : visibleCount < shown.length ? `Showing ${visibleCount} of ${shown.length} on the shelves` : `${shown.length} on the shelves`}
            </span>
          </div>

          {/* Aisle signage doubles as the filter — you walk to a shelf. */}
          <div className="shop-aisles" role="group" aria-label="Aisles">
            <button type="button" className={`pk-chip${kind === 'all' ? ' is-on' : ''}`} aria-pressed={kind === 'all'} onClick={() => setKind('all')}>Whole shop</button>
            {kinds.map((k) => (
              <button
                type="button"
                key={k}
                className={`pk-chip${kind === k ? ' is-on' : ''}`}
                aria-pressed={kind === k}
                onClick={() => setKind(kind === k ? 'all' : k)}
              >
                {AISLE_LABEL[k] ?? k}
              </button>
            ))}
            <span className="shop-aisles-sep" aria-hidden />
            <label className="pk-era">
              <Icon name="calendar" size={14} />
              <select value={era} onChange={(e) => setEra(e.target.value)} aria-label="Era">
                <option value="all">All eras</option>
                {eras.map((e) => (
                  <option key={e} value={e}>{e}</option>
                ))}
              </select>
            </label>
            <button type="button" className={`pk-chip${source === 'real' ? ' is-on' : ''}`} aria-pressed={source === 'real'} onClick={() => setSource(source === 'real' ? 'all' : 'real')}>Real price</button>
            <button type="button" className={`pk-chip${source === 'est' ? ' is-on' : ''}`} aria-pressed={source === 'est'} onClick={() => setSource(source === 'est' ? 'all' : 'est')}>Estimated</button>
            <button type="button" className={`pk-chip${source === 'ghost' ? ' is-on' : ''}`} aria-pressed={source === 'ghost'} onClick={() => setSource(source === 'ghost' ? 'all' : 'ghost')}><Icon name="ghost" size={13} /> 1st Ed</button>
            <button type="button" className={`pk-chip${source === 'oop' ? ' is-on' : ''}`} aria-pressed={source === 'oop'} onClick={() => setSource(source === 'oop' ? 'all' : 'oop')}><Icon name="trending" size={13} /> OOP</button>
            <button
              type="button"
              className={`pk-chip${affordable ? ' is-on' : ''}`}
              aria-pressed={affordable}
              onClick={toggleAffordable}
              title={affordable
                ? `Hiding anything priced above ${fmtUsd(cash)} — click to show the whole shelf again`
                : `Show only products you can pay for with ${fmtUsd(cash)}`}
            >
              <Icon name="wallet" size={13} /> I can afford
            </button>
            {(q || kind !== 'all' || era !== 'all' || source !== 'all' || affordable || sort !== 'release_desc') && (
              <button type="button" className="pk-chip pk-chip-reset" onClick={() => { setQ(''); setKind('all'); setEra('all'); setSource('all'); setAffordable(false); setSort('release_desc') }}><Icon name="x" size={13} /> Reset</button>
            )}
          </div>

          <div className="shop-body">
            <div className="shop-floor">
              {aisles.map((a) => {
                const items = a.items.slice(0, visiblePerAisle)
                return (
                  <section className="aisle" key={a.kind}>
                    <div className="aisle-head">
                      <span className="aisle-name">{a.label}</span>
                      <span className="aisle-count">
                        {items.length < a.items.length ? `${items.length} of ${a.items.length}` : a.items.length} facing{a.items.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="shelf" role="listbox" aria-label={a.label}>
                      {items.map((p) => (
                        <ShelfItem
                          key={p.id}
                          p={p}
                          detail={details[p.id]}
                          active={selProduct?.id === p.id}
                          busy={busy}
                          cash={cash}
                          onSelect={setSel}
                          onVisible={requestDetail}
                          onBuy={buy}
                        />
                      ))}
                    </div>
                  </section>
                )
              })}
              {hasMorePacks && (
                <button
                  type="button"
                  className="pk-more"
                  onClick={() => setVisiblePerAisle((n) => n + pageSize)}
                >
                  Show {pageSize} more per aisle
                  <span className="pk-more-count">{visibleCount} of {shown.length} shown</span>
                </button>
              )}
              {aisles.length === 0 && (affordable && detailBusy ? (
                <EmptyState icon="wallet" title="Checking the price tags…" text={`Weighing every product against the ${fmtUsd(cash)} in the drawer.`} />
              ) : affordable ? (
                <EmptyState icon="wallet" title="Nothing you can afford" text={`No product on these shelves comes in under ${fmtUsd(cash)} with these filters — sell some cards or reset them.`} />
              ) : (
                <EmptyState icon="search" title="Nothing on that shelf" text="No product matches these filters — try another aisle or reset them." />
              ))}
            </div>

            {/* The till. It never scrolls away, so whatever you picked is
                always the thing you can pay for. */}
            {selProduct && (
              <aside className="till" id="pack-till" aria-label="Till">
                <div className="till-head">
                  <span className="till-sign"><Icon name="store" size={13} /> TILL</span>
                  <span className="till-clerk" aria-hidden><Icon name="user" size={17} /></span>
                </div>
                <div className="till-item">{selProduct.name}</div>
                <div className="till-meta faint small">{selProduct.set_name} · {selProduct.kind}</div>
                <div className="till-price">{selPrice == null ? '…' : fmtUsd(selPrice)}</div>
                <div className={`till-price-source ${selQuoted ? 'quote' : 'model'}`} title={priceSourceTitle(selProduct.price_source)}>
                  <span>{selDetail ? (selQuoted ? 'PUBLISHED QUOTE' : 'MODEL ESTIMATE') : 'PRICING…'}</span>
                  <em>{selDetail ? (selQuoted ? priceSourceName(selProduct.price_source) : 'from the packs inside') : 'weighing the packs'}</em>
                </div>
                {selProduct.deal && (
                  <div className={`till-deal${selProduct.deal.claimed ? ' claimed' : ''}`}>
                    <span>
                      {selProduct.deal.claimed
                        ? 'DAILY DEAL · CLAIMED TODAY'
                        : `DAILY DEAL · ${selProduct.deal.discountPct}% OFF${passShareOf(selProduct) > 0 ? ` + ${fmtUsd(passShareOf(selProduct))} PASS SHARE` : ''}`}
                    </span>
                    <s>{selProduct.deal.claimed ? 'back next game day' : selDetail ? `was ${fmtUsd(marketOf(selDetail))}` : 'was …'}</s>
                  </div>
                )}
                {/* The pay button sits at the TOP of the till, right under the
                    price it charges. It used to live below the pack contents,
                    the promos and the EV maths — a long scroll from the number
                    you were deciding on, and off-screen entirely on a phone. */}
                <button
                  className="primary till-pay"
                  disabled={busy === selProduct.id || selPrice == null || afford < tillBuy || selClaimed}
                  onClick={() => { buy(selProduct, tillBuy); setTillQty(1) }}
                >
                  <Icon name="bag" size={16} />
                  <span>
                    {selClaimed
                      ? 'Daily deal claimed today'
                      : selPrice == null
                        ? 'Weighing…'
                        : afford < tillBuy
                          ? 'Not enough cash'
                          : tillBuy > 1
                            ? `PURCHASE ×${tillBuy} · ${fmtUsd(selPrice * tillBuy)}`
                            : `PURCHASE · ${fmtUsd(selPrice)}`}
                  </span>
                </button>
                {/* The armful lives with the button that spends the cash, at the
                    till as well as on the shelf: set the count here and the
                    button above charges for it. */}
                {!selClaimed && selPrice != null && (
                  <div className="till-buy">
                    <span className="bay-qty" role="group" aria-label="How many to buy">
                      <button
                        aria-label="One fewer"
                        disabled={busy === selProduct.id || tillQty <= 1}
                        onClick={() => setTillQty((n) => Math.max(1, n - 1))}
                      >−</button>
                      <b>{tillBuy}</b>
                      <button
                        aria-label="One more"
                        disabled={busy === selProduct.id || tillQty >= tillMax}
                        title={tillMax <= 1 ? 'That is as many as the cash on hand buys' : 'Buy one more'}
                        onClick={() => setTillQty((n) => Math.min(tillMax, n + 1))}
                      >+</button>
                    </span>
                    <span className="faint small">
                      {tillBuy > 1 ? `${fmtUsd(selPrice)} each · ${fmtUsd(selPrice * tillBuy)} total` : 'sealed · buy one or by the armful'}
                    </span>
                  </div>
                )}
                <div className="till-line" aria-hidden />
                <p className="till-say">“{ripLine(selProduct, selDetail)}”</p>
                {selDetail?.slots && selDetail.slots.length > 0 && (
                  <div className="till-slots" aria-label="What is in the pack">
                    <div className="till-slots-head">In the pack</div>
                    {selDetail.slots.map((s) => (
                      <div className="till-slot" key={s.slot} title={s.detail}>
                        <span className="till-slot-count">{s.count}×</span>
                        <span className="till-slot-label">{s.label}</span>
                        <span className="till-slot-note">{s.detail}</span>
                      </div>
                    ))}
                  </div>
                )}
                {selProduct.promos && selProduct.promos.length > 0 && (
                  <div className="till-promos" aria-label="Promo included">
                    <div className="till-promos-head">
                      {selProduct.promos.length === 1 ? 'Promo included' : selProduct.promoPolicy === 'all' ? 'Promos included' : 'One of these promos'}
                    </div>
                    {selProduct.promos.map((name, i) => {
                      // The promo you are actually buying, shown as the card it is:
                      // a list of names told you a Charizard UPC carried three
                      // promos without ever showing one.
                      const card = selProduct.promoCards?.[i]
                      const art = card?.image ?? null
                      return (
                        <div className="till-promo" key={name}>
                          {art
                            ? <span className="till-promo-art"><CardImg src={art} alt={name} cardId={card?.cardId ?? null} /></span>
                            : card?.cardId
                              ? <span className="till-promo-art"><CardImg src={null} alt={name} cardId={card.cardId} /></span>
                              : <span className="till-promo-star" aria-hidden><Icon name="star" size={14} /></span>}
                          <span>{name}</span>
                        </div>
                      )
                    })}
                    {selProduct.promos.length > 1 && selProduct.promoPolicy !== 'all' && (
                      <div className="till-promo-note">One is sealed in each box.</div>
                    )}
                  </div>
                )}
                {selDetail ? (
                  <>
                    <div className="ev-bar" title={`Typical rip ${fmtUsd(selDetail.est.p50 * packsIn(selProduct))} against a ${fmtUsd(selPrice ?? 0)} purchase`}>
                      <span
                        className={selP50 >= 1 ? 'good' : selP50 >= 0.5 ? '' : 'low'}
                        style={{ width: `${Math.max(3, Math.min(100, Math.round(selP50 * 100)))}%` }}
                      />
                    </div>
                    <div className="ev-caption">
                      <span>typical returns <b>{ratioLabel(selP50)}</b> of {fmtUsd(selPrice ?? 0)}</span>
                      <span className="faint">· average {ratioLabel(selAvg)} (chase-weighted)</span>
                      {selChase && packsPerChase != null && (
                        <span className="faint">· {selChase.name} {fmtUsd(selChase.value)} — {packsPerChase} of these buys it</span>
                      )}
                    </div>
                    <div className="till-nums">
                      <span><span className="faint">P50</span> {fmtUsd(selDetail.est.p50 * packsIn(selProduct))}</span>
                      <span><span className="faint">AVG</span> {fmtUsd(selDetail.est.avg * packsIn(selProduct))}</span>
                      <span><span className="faint">P90</span> {fmtUsd(selDetail.est.p90 * packsIn(selProduct))}</span>
                    </div>
                  </>
                ) : detailFailed[selProduct.id] ? (
                  <div className="faint small">
                    Couldn't weigh this product.{' '}
                    <button className="ghost small" onClick={() => requestDetail(selProduct.id)}>Retry</button>
                  </div>
                ) : (
                  <div className="faint small">Weighing the packs for this product…</div>
                )}
                <div className="till-foot">
                  <span className="faint small">
                    {selClaimed ? 'this deal returns next game day' : selPrice == null ? 'price and pack maths loading' : `you can afford ${afford} · sealed at the till`}
                  </span>
                  {!selClaimed && (
                    <OverflowMenu
                      title={`More ways to buy ${selProduct.name}`}
                      items={[
                        ...(selProduct.kind === 'booster' && !selProduct.deal ? [{
                          label: 'Buy 10 sealed packs',
                          hint: 'Ten sealed boosters — open them one at a time later',
                          onClick: () => buy(selProduct, 10),
                        }] : []),
                      ]}
                    />
                  )}
                </div>
                <button className="ghost small till-history" onClick={() => (window.location.hash = '#/pulls-history')}>
                  Pull history <Icon name="arrow-right" size={14} />
                </button>
              </aside>
            )}
          </div>
        </>
      )}
      {confirmBuy && (
        <Dialog
          open
          onClose={() => setConfirmBuy(null)}
          title="Confirm this purchase"
          subtitle={`${confirmBuy.p.name} · ${confirmBuy.p.set_name}`}
          size="sm"
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmBuy(null)}>Cancel</Button>
              <Button
                variant="primary"
                icon="bag"
                onClick={() => {
                  const { p, qty } = confirmBuy
                  setConfirmBuy(null)
                  setTillQty(1)
                  void buyNow(p, qty)
                }}
              >
                Buy {confirmBuy.qty > 1 ? `${confirmBuy.qty}× ` : ''}for {fmtUsd(confirmTotal ?? 0)}
              </Button>
            </>
          }
        >
          <div className="pk-confirm">
            <div className="pk-confirm-row">
              <span>Price</span>
              <b>
                {confirmPrice == null ? '…' : confirmBuy.qty > 1
                  ? `${fmtUsd(confirmPrice)} × ${confirmBuy.qty} = ${fmtUsd(confirmTotal ?? 0)}`
                  : fmtUsd(confirmPrice)}
              </b>
            </div>
            <div className="pk-confirm-row">
              <span>Typical return (TYP)</span>
              <b>{confirmTypical == null ? '…' : `${ratioLabel(confirmTypical)} · ${fmtUsd(confirmTypicalDollars ?? 0)}`}</b>
            </div>
            <div className="pk-confirm-row">
              <span>Pack test</span>
              <b>{confirmRuns > 0 ? `${confirmRuns} simulated packs` : 'not tested yet'}</b>
            </div>
            {confirmLow && (
              <p className="pk-confirm-warn">
                Low typical return: a typical rip returns about {ratioLabel(confirmTypical ?? 0)} of what you pay.
              </p>
            )}
            <p className="pk-confirm-note">
              This spends {fmtUsd(confirmTotal ?? 0)} on sealed stock. Open it from Inventory → Sealed whenever you want.
            </p>
          </div>
        </Dialog>
      )}
    </div>
  )
}
