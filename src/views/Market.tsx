import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import type { MarketRegimes, MarketScene, MarketSeasonal } from '../api'
import { useStore } from '../store'
import { CardImg, ConditionBadge, fmtUsd, OverflowHint } from '../components'
import { EmptyState as UiEmpty } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import type { ListingRow } from '../types'
import { variantTag } from '../variant-label'
import { useIsNarrow } from '../lib/use-is-narrow'
import { PrebuyInspectButton } from '../ui/PrebuyInspectButton'

// ---------------------------------------------------------------------------
// ⇄ Marketplace — the price desk (roadmap problem #1: no two venues share a shape).
//
// BidBay is the eBay storefront: rival listings, timers, you undercut them.
// Local Deals is Facebook Marketplace: square tiles, a stranger, a car park.
// This screen is deliberately neither. Its OBJECT is the quote, not the
// listing: one line per card *and condition*, carrying the market anchor, the
// cheapest live ask, the spread between them and a ladder of the sellers under
// it. You don't browse a feed here — you price a card, and buy the cheapest ask
// in one click because there is nothing to negotiate and no clock to beat.
//
// The depth is the spread and the seller ladder (a −14% ask from a ★4.2 seller
// on a 3-day ETA is a different decision from the same number from a nobody),
// which is knowledge no other venue gives you: BidBay hides it behind an
// auction, Local hides it behind a meet-up.
// ---------------------------------------------------------------------------

// Colours ride the theme tokens rather than fixed greens and oranges: a dark
// green reads as mud on Forest's or Nebula's panels, and a fixed slate is
// invisible on a light board.
const PHASE_META: Record<MarketRegimes['phase'], { icon: IconName; label: string; color: string; note: string }> = {
  bull: { icon: 'trending', label: 'BULL', color: 'var(--green)', note: 'Sellers emboldened — your inventory is ripening.' },
  bear: { icon: 'activity', label: 'BEAR', color: 'var(--amber)', note: 'Wallets closed — a buying season, not a selling one.' },
  chop: { icon: 'arrow-left-right', label: 'CHOP', color: 'var(--text-dim)', note: 'No direction — pickers hunt misprices, deals go fast.' },
}

/** Deal-quality trust line — names the anchor so the comparison is explicit.
 *  "priced vs LP" under a badge means the delta compares the ask against this
 *  condition's own market, not NM; the tooltip adds where that anchor came
 *  from (live TCGplayer, PriceCharting, simulated…). Badges without an anchor
 *  (graded lots anchor to their PSA price) stay as-is. */
function TrustLine({ cond, anchorKind }: { cond?: string; anchorKind?: string | null }) {
  if (!cond) return null
  const kindLabel: Record<string, string> = {
    tcgplayer: 'live TCGplayer market',
    pricecharting: 'PriceCharting',
    ebay: 'eBay comps',
    cardmarket: 'Cardmarket trend',
    simulated: 'the simulated market',
    model: 'a comparable-based estimate',
    estimated: 'an estimate',
    'pc-graded': 'real graded comps',
  }
  const src = anchorKind ? kindLabel[anchorKind] ?? anchorKind : null
  return (
    <div
      className="mk-trust"
      title={src ? `The ${cond} anchor comes from ${src}.` : `Anchored against ${cond} market value.`}
    >
      priced vs {cond}
    </div>
  )
}

/** How far under the anchor a card's cheapest ask has to be before it gets a name. */
type Verdict = 'steal' | 'deal' | 'under' | 'at' | 'over'
function verdictOf(delta: number): Verdict {
  if (delta <= -0.15) return 'steal'
  if (delta <= -0.05) return 'deal'
  if (delta <= -0.02) return 'under'
  if (delta < 0.08) return 'at'
  return 'over'
}
const VERDICT_LABEL: Record<Verdict, string> = { steal: 'STEAL', deal: 'DEAL', under: 'UNDER', at: 'AT', over: 'OVER' }

/** The detectable bands the desk can be tuned to. */
const BANDS: { min: number; label: string }[] = [
  { min: 0, label: 'Everything' },
  { min: 0.02, label: '≥2% under' },
  { min: 0.05, label: '≥5% under' },
  { min: 0.1, label: '≥10% under' },
  { min: 0.2, label: '≥20% under' },
]

const DENSITIES: { id: 'comfortable' | 'compact' | 'list'; icon: IconName; label: string }[] = [
  { id: 'comfortable', icon: 'grid', label: 'Comfortable grid' },
  { id: 'compact', icon: 'boxes', label: 'Compact grid' },
  { id: 'list', icon: 'menu', label: 'List' },
]

/** One card+condition line: the quote. */
type Quote = {
  key: string
  cardId: string
  name: string
  image: string | null
  setName: string | null
  rarity: string | null
  condition: string
  /** The printing this line prices — a Sequin copy is not the plain promo. */
  variant: string
  /** Market anchor for this exact condition — null when nothing is published. */
  market: number | null
  anchorKind: string | null
  /** Cheapest ask, and every seller offering this card in this condition. */
  asks: ListingRow[]
  best: ListingRow
  /** Cheapest ask vs the anchor (the server's condition-aware delta). */
  spread: number
  sellers: number
}

const MARKET_PAGE = 40

export function MarketView() {
  const { toast, refreshState, openCard, density, setDensity } = useStore()
  const [listings, setListings] = useState<ListingRow[]>([])
  const [q, setQ] = useState('')
  const [band, setBand] = useState(0)
  const [sort, setSort] = useState<'spread' | 'ask' | 'sellers'>('spread')
  const narrow = useIsNarrow()
  const pageSize = narrow ? 12 : MARKET_PAGE
  const [visibleCount, setVisibleCount] = useState(pageSize)
  const [regime, setRegime] = useState<MarketRegimes | null>(null)
  const [seasonal, setSeasonal] = useState<MarketSeasonal | null>(null)
  const [scene, setScene] = useState<MarketScene | null>(null)
  const [sweptAt, setSweptAt] = useState<number>(() => Date.now())
  const timer = useRef<number | null>(null)
  // An empty desk and a desk that never got an answer used to look identical:
  // both showed six zeroes and "no quotes". They are now different sentences.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    api.marketRegimes().then(setRegime).catch(() => {})
    api.marketSeasonal().then(setSeasonal).catch(() => {})
    api.marketScene().then(setScene).catch(() => {})
  }, [])

  const load = useCallback(async (query: string) => {
    try {
      setListings(await api.marketListings({ q: query }))
      setSweptAt(Date.now())
      setStatus('ready')
    } catch {
      // Keep the last sweep on screen rather than blanking it; only a failure
      // with nothing to show is the error state.
      setStatus((s) => (s === 'ready' ? s : 'error'))
    }
  }, [])

  useEffect(() => {
    const t = setTimeout(() => load(q), 200)
    return () => clearTimeout(t)
  }, [q, load])

  useEffect(() => {
    // Listings refresh so expirations/NPC purchases create urgency
    timer.current = window.setInterval(() => load(q), 25000)
    return () => { if (timer.current) clearInterval(timer.current) }
  }, [q, load])

  // COLLAPSE THE FEED INTO QUOTES. A listing is a seller's opinion; the quote
  // is what the card costs right now. Grouping by card+condition is the whole
  // difference between this screen and BidBay's result list — and the variant
  // rides in the key, because a Sequin Holofoil copy or a stamped reverse is a
  // different printing at a different price, not the same quote with a note on
  // it. Merging them would compare a cereal promo's ask against the plain
  // card's anchor and print a spread that belongs to neither.
  const quotes = useMemo(() => {
    const byCard = new Map<string, ListingRow[]>()
    for (const l of listings) {
      const key = `${l.card_id}|${l.condition}|${l.variant || 'normal'}`
      const bucket = byCard.get(key)
      if (bucket) bucket.push(l)
      else byCard.set(key, [l])
    }
    const out: Quote[] = []
    for (const [key, raw] of byCard) {
      const asks = [...raw].sort((a, b) => a.total - b.total)
      const best = asks[0]
      out.push({
        key,
        cardId: best.card_id,
        name: best.name,
        image: best.image_small,
        setName: best.set_name ?? null,
        rarity: best.rarity,
        condition: best.condition,
        variant: best.variant || 'normal',
        market: best.market?.usd ?? null,
        anchorKind: best.market?.kind ?? null,
        asks,
        best,
        spread: best.delta,
        sellers: new Set(asks.map((a) => a.seller_name)).size,
      })
    }
    return out
  }, [listings])

  // What the sweep found, in the terms a price desk thinks in: cards, asks,
  // how many cards sit under their anchor, the best spread and the median one.
  const radar = useMemo(() => {
    const spreads = quotes.map((c) => c.spread).filter((d) => Number.isFinite(d)).sort((a, b) => a - b)
    const at = (p: number) => (spreads.length ? spreads[Math.min(spreads.length - 1, Math.floor(spreads.length * p))] : 0)
    return {
      cards: quotes.length,
      asks: listings.length,
      under: spreads.filter((d) => d <= -0.02).length,
      steals: spreads.filter((d) => d <= -0.15).length,
      best: spreads.length ? spreads[0] : 0,
      median: at(0.5),
    }
  }, [quotes, listings])

  const shown = useMemo(() => {
    const cutoff = band === 0 ? Infinity : -band
    const rows = quotes.filter((c) => c.spread <= cutoff)
    const sorted = [...rows]
    if (sort === 'ask') sorted.sort((a, b) => a.best.total - b.best.total)
    else if (sort === 'sellers') sorted.sort((a, b) => b.sellers - a.sellers)
    else sorted.sort((a, b) => a.spread - b.spread)
    return sorted
  }, [quotes, band, sort])
  const visibleShown = shown.slice(0, visibleCount)

  useEffect(() => { setVisibleCount(pageSize) }, [q, band, sort, pageSize])

  const buy = async (l: ListingRow) => {
    try {
      const r = await api.buyListing(l.id)
      toast(r.message, 'good')
      refreshState()
      setListings((ls) => ls.filter((x) => x.id !== l.id))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Purchase failed', 'bad')
      load(q)
    }
  }

  if (status === 'error') {
    return (
      <div className="mk-page">
        <h1 className="sr-only">Marketplace</h1>
        <UiEmpty
          icon="alert"
          title="Couldn't load the market board"
          text="The local server did not answer. No listing was bought or changed."
          action={<button type="button" className="mk-btn mk-btn-primary" onClick={() => { setStatus('loading'); load(q) }}>Try again</button>}
        />
      </div>
    )
  }
  if (status === 'loading') {
    return (
      <div className="mk-page">
        <h1 className="sr-only">Marketplace</h1>
        <UiEmpty
          icon="receipt"
          title="Pricing the board…"
          text="Scanning every live ask and matching it to its condition's anchor."
        />
      </div>
    )
  }

  return (
    <div className="mk-page">
      <section className="mk-hero">
        <div className="mk-hero-main">
          <span className="mk-kicker"><Icon name="store" size={13} /> Market desk · price guide</span>
          <h1>Marketplace</h1>
          <p>
            The reference desk: the real anchor, the cheapest ask, the spread. No haggling, no clock — pay the ask and it ships.
          </p>
        </div>
        <div className="mk-hero-side">
          <button type="button" className="mk-btn" onClick={() => load(q)}>
            <Icon name="reset" size={15} /> Re-price the board
          </button>
        </div>
      </section>

      {regime && (() => {
        const meta = PHASE_META[regime.phase]
        const driftPct = Math.round((regime.drift - 1) * 100)
        return (
          <section className="mk-signal" style={{ borderLeftColor: meta.color }}>
            <div className="mk-signal-head">
              <span className="mk-signal-title" style={{ color: meta.color }}>
                <Icon name={meta.icon} size={15} /> {meta.label} MARKET
              </span>
              <span className="mk-signal-sub">
                ~{regime.daysLeft}d left in the regime · board {driftPct >= 0 ? '+' : ''}{driftPct}% from baseline · {meta.note}
              </span>
            </div>
            {regime.shocks.length > 0 && (
              <div className="mk-shocks">
                {regime.shocks.map((s) => {
                  const recovering = Math.round(s.severity * (1 - s.ageDays / 21) * 100)
                  return (
                    <button type="button" key={s.card_id} className="mk-shock" onClick={() => openCard(s.card_id)} title="Open the card">
                      <Icon name="megaphone" size={13} />
                      <span>
                        <b>{s.name}</b> — reprint announced{s.ageDays > 0 ? ` ${s.ageDays}d ago` : ' today'} · down {Math.round(s.severity * 100)}%{s.ageDays > 0 ? `, ${recovering}% off and recovering` : ''}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        )
      })()}

      {scene && (() => {
        // Population & meta drift — only show the strip when the scene has
        // actually moved (a live boom, or any era taste ≥4% off neutral).
        const pct = (v: number) => `${v >= 1 ? '+' : ''}${Math.round((v - 1) * 100)}%`
        const moved = Math.abs(scene.population.vintage - 1) >= 0.04 || Math.abs(scene.population.mid - 1) >= 0.04 || Math.abs(scene.population.modern - 1) >= 0.04
        if (scene.booms.length === 0 && !moved) return null
        const arrow = (t: number) => (t > 0.005 ? ' ↑' : t < -0.005 ? ' ↓' : '')
        const setLine = (list: MarketScene['hottest']) => list.slice(0, 3).map((s) => `${s.name} ${pct(s.demand)}${arrow(s.trend)}`).join(' · ')
        return (
          <section className="mk-signal mk-meta">
            {scene.booms.map((b) => (
              <div key={b.id} className="mk-signal-head">
                <span className="mk-signal-title is-meta"><Icon name="sparkles" size={15} /> META</span>
                <span className="mk-signal-sub"><b>{b.headline}</b> — {b.blurb}</span>
                <span className="mk-signal-note">+{Math.round((b.mult - 1) * 100)}% {b.era === 'all' ? 'hobby-wide' : b.era} chase at peak · ~{b.daysLeft}d left</span>
              </div>
            ))}
            <div className="mk-meta-row">
              <span><Icon name="landmark" size={13} /> vintage {pct(scene.population.vintage)}{scene.population.vintage > 1.03 ? ' · supply thinning — the old guard holds' : ''}</span>
              <span><Icon name="layers" size={13} /> mid {pct(scene.population.mid)}</span>
              <span><Icon name="sparkles" size={13} /> modern {pct(scene.population.modern)}</span>
              {scene.hottest.length > 0 && <span className="mk-meta-hot"><Icon name="flame" size={13} /> hottest demand: {setLine(scene.hottest)}</span>}
            </div>
            {scene.coldest.length > 0 && (
              <div className="mk-meta-row is-cool">
                <span><Icon name="activity" size={13} /> coolest: {setLine(scene.coldest)}</span>
                <span>set demand drifts on two collector cohorts — chase hunters and set builders, each on their own rhythm</span>
              </div>
            )}
          </section>
        )
      })()}

      {seasonal && seasonal.event && (() => {
        const ev = seasonal.event
        const pct = (n: number) => `${n >= 1 ? '+' : ''}${Math.round((n - 1) * 100)}%`
        const tone = ev.mult.price >= 1 ? 'var(--gold)' : 'var(--blue-text)'
        return (
          <section className="mk-signal" style={{ borderLeftColor: tone }}>
            <div className="mk-signal-head">
              <span className="mk-signal-title" style={{ color: tone }}>
                <Icon name="calendar" size={15} /> {ev.name.toUpperCase()}
              </span>
              <span className="mk-signal-sub">{ev.blurb}</span>
            </div>
            <div className="mk-meta-row">
              <span><Icon name="cart" size={13} /> foot traffic {pct(ev.mult.walkIn)}</span>
              <span><Icon name="tag" size={13} /> prices {pct(ev.mult.price)}</span>
              <span><Icon name="tent" size={13} /> show crowds {pct(ev.mult.crowd)}</span>
              <span><Icon name="gift" size={13} /> impulse buys {pct(ev.mult.pack)}</span>
              <span className="mk-meta-end">~{ev.daysLeft}d left — ends {new Date(new Date(ev.endsAt).getTime() - 86_400_000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
            </div>
          </section>
        )
      })()}
      {seasonal && !seasonal.event && seasonal.next && (
        <div className="mk-next-line">
          <Icon name="calendar" size={14} /> Next on the hobby calendar: <b>{seasonal.next.name}</b> in {seasonal.next.startsInDays}d
        </div>
      )}

      {/* The desk head: what the sweep found, before a single card is read. */}
      <section className="mk-radar" aria-label="Price board summary">
        <div className="mk-radar-scope" aria-hidden>
          <span className="mk-radar-ring" />
          <span className="mk-radar-ring is-inner" />
          <span className="mk-radar-sweep" />
          <span className="mk-radar-blip" />
        </div>
        <div className="mk-radar-main">
          <div className="mk-radar-stats" role="group" aria-label="Scan summary">
            <div><span className="mk-stat-lbl">CARDS QUOTED</span><strong className="mk-stat-val">{radar.cards}</strong></div>
            <div><span className="mk-stat-lbl">ASKS SCANNED</span><strong className="mk-stat-val">{radar.asks}</strong></div>
            <div><span className="mk-stat-lbl">BELOW ANCHOR</span><strong className="mk-stat-val is-good">{radar.under}</strong></div>
            <div><span className="mk-stat-lbl">STEALS ≤15%</span><strong className="mk-stat-val is-accent">{radar.steals}</strong></div>
            <div><span className="mk-stat-lbl">BEST SPREAD</span><strong className="mk-stat-val is-good">{Math.round(radar.best * 100)}%</strong></div>
            <div><span className="mk-stat-lbl">MEDIAN SPREAD</span><strong className="mk-stat-val">{radar.median > 0 ? '+' : ''}{Math.round(radar.median * 100)}%</strong></div>
          </div>
          <div className="mk-radar-copy">
            <p><b>Per condition</b> — an LP at −12% is a real discount; the ask is measured against its own anchor, never NM.</p>
            <p><b>Why here</b> — BidBay is where sellers undercut; this is where you learn the number first.</p>
            <p className="mk-radar-time">
              last sweep {new Date(sweptAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · re-prices every 25s
            </p>
            {/* An empty scan is a finding, not a failure: say the board is priced
                high instead of leaving six zeroes to be interpreted. */}
            {radar.cards > 0 && radar.under === 0 && (
              <p className="mk-radar-warn">
                No quote sits under its anchor this sweep — every ask is at or above market. The list still ranks the
                least-bad quotes, and the band chips fill in as sellers list.
              </p>
            )}
          </div>
        </div>
      </section>

      <div className="mk-toolbar">
        <label className="mk-search">
          <Icon name="search" size={15} />
          <input
            type="search"
            aria-label="Price a card"
            placeholder="Price a card (e.g. Charizard)…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <div className="mk-bands" role="group" aria-label="Discount filter">
          {BANDS.map((b) => (
            <button
              type="button"
              key={b.min}
              className={`mk-chip ${band === b.min ? 'is-on' : ''}`}
              aria-pressed={band === b.min}
              onClick={() => setBand(b.min)}
            >
              {b.label}
            </button>
          ))}
        </div>
        <select
          className="mk-sort"
          aria-label="Sort quotes"
          value={sort}
          onChange={(e) => setSort(e.target.value as 'spread' | 'ask' | 'sellers')}
        >
          <option value="spread">Sort: Biggest spread</option>
          <option value="ask">Sort: Cheapest ask</option>
          <option value="sellers">Sort: Most sellers</option>
        </select>
        <span className="mk-count">{visibleShown.length < shown.length ? `Showing ${visibleShown.length} of ${shown.length} quotes` : `${shown.length} quotes`}</span>
        <div className="mk-density" role="group" aria-label="Card density">
          {DENSITIES.map((d) => (
            <button
              type="button"
              key={d.id}
              className={density === d.id ? 'is-on' : ''}
              aria-pressed={density === d.id}
              aria-label={d.label}
              title={d.label}
              onClick={() => setDensity(d.id)}
            >
              <Icon name={d.icon} size={14} />
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <UiEmpty
          icon={band === 0 ? 'search' : 'sliders'}
          title={band === 0 ? 'No quotes on the board' : `No card is ${Math.round(band * 100)}% under its anchor`}
          text={band === 0 ? 'The feed refills continuously — re-price the board in a moment.' : 'Widen the band, or wait for the next sweep — sellers list under the anchor as stock turns over.'}
        />
      ) : (
        <>
        <div className={`mk-list is-${density}`} role="group" aria-label="Quotes">
          {visibleShown.map((c) => {
            const v = verdictOf(c.spread)
            const pct = Math.round(c.spread * 100)
            const save = c.market == null ? null : c.market - c.best.total
            return (
              <article key={c.key} className={`mk-quote is-${v}`}>
                <button
                  type="button"
                  className="mk-thumb"
                  onClick={() => openCard(c.cardId)}
                  aria-label={`Open ${c.name}`}
                >
                  <CardImg src={c.image} alt={c.name} cardId={c.cardId} noZoom />
                </button>
                <div className="mk-quote-main">
                  <div className="mk-quote-title">
                    <button type="button" className="mk-name" onClick={() => openCard(c.cardId)}>{c.name}</button>
                    <ConditionBadge cond={c.condition} />
                    {variantTag(c.variant) && (
                      <span className="mk-badge" title="A separate printing of this number — the asks and the anchor on this line are that printing's">
                        {variantTag(c.variant)}
                      </span>
                    )}
                    <span className={`mk-verdict is-${v}`}>{VERDICT_LABEL[v]}</span>
                    <span className="mk-sellers" title="Distinct sellers offering this card in this condition">
                      {c.sellers} seller{c.sellers === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="mk-quote-sub">{c.setName ?? '—'}{c.rarity ? ` · ${c.rarity}` : ''}</div>
                  {/* The ladder: what the sellers under the anchor are asking,
                      best first. This is the depth BidBay's list can't show. */}
                  <div className="mk-ladder">
                    {c.asks.slice(0, 3).map((a, i) => (
                      <span
                        key={a.id}
                        className={i === 0 ? 'is-best' : ''}
                        title={`Listing ${fmtUsd(a.price)} + ${fmtUsd(a.shipping)} shipping · ETA ${a.eta_days} game-day${a.eta_days === 1 ? '' : 's'}`}
                      >
                        {i === 0 ? 'best' : 'then'} {fmtUsd(a.total)} · {a.seller_name} <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}><Icon name="star" size={10} />{a.seller_rating.toFixed(1)}</span> · {a.eta_days}d
                      </span>
                    ))}
                    {c.asks.length > 3 && <span className="mk-ladder-more">+{c.asks.length - 3} more</span>}
                  </div>
                  <TrustLine cond={c.condition} anchorKind={c.anchorKind} />
                </div>
                <div className="mk-metrics">
                  <div><span className="mk-metric-lbl">CHEAPEST ASK</span><strong className="mk-price">{fmtUsd(c.best.total)}</strong></div>
                  <div><span className="mk-metric-lbl">ANCHOR</span><strong className="mk-mkt">{fmtUsd(c.market)}</strong></div>
                  <div><span className="mk-metric-lbl">SPREAD</span><strong className={`mk-spread ${c.spread <= -0.02 ? 'is-good' : c.spread >= 0.08 ? 'is-bad' : ''}`}>{pct > 0 ? '+' : ''}{pct}%</strong></div>
                  <div className="mk-save-col"><span className="mk-metric-lbl">UNDER ANCHOR</span><strong className="mk-save">{save != null && save > 0 ? fmtUsd(save) : '—'}</strong></div>
                </div>
                <div className="mk-act">
                  <PrebuyInspectButton venue="market" id={c.best.id} value={c.market} label="Inspect before buying" />
                  <button
                    type="button"
                    className="mk-btn mk-btn-primary"
                    onClick={() => buy(c.best)}
                    title={`Buy the cheapest ask: ${fmtUsd(c.best.total)} from ${c.best.seller_name}`}
                  >
                    <Icon name="cart" size={15} /> BUY CHEAPEST
                  </button>
                  <OverflowHint count={1} align="right" />
                </div>
              </article>
            )
          })}
        </div>
        {visibleShown.length < shown.length && (
          <button
            type="button"
            className="mk-btn mk-more"
            onClick={() => setVisibleCount((n) => n + pageSize)}
          >
            Show {Math.min(pageSize, shown.length - visibleShown.length)} more quotes
            <span>{visibleShown.length} of {shown.length} shown</span>
          </button>
        )}
        </>
      )}
    </div>
  )
}
