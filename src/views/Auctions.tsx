import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type AuctionLot } from '../api'
import { useStore } from '../store'
import {
  byNum, byStr, CardImg, FirstUseTip, fmtUsd, matchesQuery,
  SlabCard,
} from '../components'
import { EmptyState as UiEmpty } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { PrebuyInspectButton } from '../ui/PrebuyInspectButton'

// ---------------------------------------------------------------------------
// 🔨 Auction House — the room (roadmap: one verb per venue).
//
// The verb is BID. A grid of lot cards let you browse eleven auctions at once,
// which is the same shape as every other screen and the wrong question: an
// auction is one lot under a clock, with a room around it and a number you
// have to commit to. So the screen is a room — the lot currently closest to
// the hammer fills the stage, the rest of the night queues in the rail, and
// everything you need to decide (current bid, the estimate band, the anchor,
// your hidden max, the escrow, the snipe guard) sits under one countdown.
//
// No mechanic changed: hidden-max proxy bids, refunded escrow, the 45-second
// snipe guard and the house's 15% cut are the same server calls as before.
// ---------------------------------------------------------------------------

const round2 = (n: number) => Math.round(n * 100) / 100

function useCountdown(closesAt: string) {
  const [left, setLeft] = useState(() => new Date(closesAt).getTime() - Date.now())
  const ref = useRef(closesAt)
  ref.current = closesAt
  useEffect(() => {
    setLeft(new Date(ref.current).getTime() - Date.now())
    const t = setInterval(() => setLeft(new Date(ref.current).getTime() - Date.now()), 1000)
    return () => clearInterval(t)
  }, [closesAt])
  const s = Math.max(0, Math.floor(left / 1000))
  const m = Math.floor(s / 60)
  return {
    expired: left <= 0,
    secs: s,
    label: m >= 1 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`,
  }
}

/** Heat reads the room: how far the bidding has climbed into the estimate. */
function heatOf(lot: AuctionLot): 'cool' | 'hot' | 'frenzy' {
  const vs = lot.current_bid / Math.max(1, lot.estimate_high)
  return vs > 1.1 ? 'frenzy' : vs > 0.85 ? 'hot' : 'cool'
}

const leaderLabel = (lot: AuctionLot) =>
  lot.leader === 'you' ? 'you lead' : lot.leader ? `${lot.leader} leads` : 'no bids yet'

const AUCTION_TIPS: { icon: IconName; label: string; text: string }[] = [
  { icon: 'gavel', label: 'Hidden max', text: 'you enter the most you will pay; the house bids for you one increment at a time and never spends the rest.' },
  { icon: 'coins', label: 'Escrow', text: 'your max is held up front and returned in full if the room beats it.' },
  { icon: 'timer', label: 'Snipe guard', text: 'a bid inside the last 45 seconds extends the lot — no last-second steals.' },
  { icon: 'tag', label: 'Consigning', text: 'free to list, the house keeps 15% of the hammer.' },
]

/** The bid desk: a hidden max, priced against the live min and the estimate. */
function BidDesk({ lot, onBid }: { lot: AuctionLot; onBid: (id: number, max: number) => void }) {
  const { toast } = useStore()
  const minBid = lot.current_bid > 0 ? round2(Math.max(lot.current_bid + 0.25, lot.current_bid * 1.05)) : 0.5
  const [val, setVal] = useState(minBid.toFixed(2))
  // A new lot on the stage starts from its own minimum — a stale max from the
  // previous lot is how people overpay by a factor of ten.
  useEffect(() => { setVal(minBid.toFixed(2)) }, [lot.id, minBid])

  const leading = lot.leader === 'you'
  const quick: { label: string; v: number }[] = [
    { label: 'Min', v: minBid },
    { label: '+10%', v: round2(minBid * 1.1) },
    { label: 'Est. high', v: round2(lot.estimate_high) },
    { label: 'Anchor', v: round2(lot.anchor) },
  ]

  const submit = () => {
    const v = round2(Number(val))
    if (!v || v < minBid) { toast(`Bid at least ${fmtUsd(minBid)}`, 'bad'); return }
    onBid(lot.id, v)
  }

  return (
    <div className="au-desk">
      <div className="au-desk-row">
        <input
          type="number"
          className="au-bid-input"
          aria-label="Hidden maximum bid"
          min={minBid}
          step="0.5"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
          title={`Minimum ${fmtUsd(minBid)} — this is your hidden maximum, not your next bid`}
        />
        <button type="button" className="au-btn au-btn-primary" onClick={submit} disabled={lot.bid_count < 0}>
          <Icon name="gavel" size={15} /> {leading ? 'RAISE MY MAX' : 'PLACE MAX BID'}
        </button>
      </div>
      <div className="au-quick">
        {quick.map((q) => (
          <button type="button" key={q.label} className="au-quick-btn" onClick={() => setVal(q.v.toFixed(2))} title={`Set my max to ${fmtUsd(q.v)}`}>
            {q.label}
          </button>
        ))}
      </div>
      <div className="au-desk-note">
        {lot.my_escrow > 0
          ? <>Your max is <b className="au-gold">{fmtUsd(lot.my_escrow)}</b>, escrowed — proxy bids for you only as far as it must, and the whole max comes back if the room beats it.</>
          : <>Your bid is a <b>hidden max</b>. The house escrows it and bids for you one increment at a time; nothing above the winning price is spent.</>}
      </div>
    </div>
  )
}

/** One queue row in the rail. Own component so each row keeps its own clock. */
function RailLot({ lot, active, onPick }: { lot: AuctionLot; active: boolean; onPick: () => void }) {
  const cd = useCountdown(lot.closes_at)
  return (
    <button
      type="button"
      className={`au-rail-row ${active ? 'is-active' : ''}`}
      onClick={onPick}
      title={`${lot.name} — ${fmtUsd(lot.current_bid)} · ${lot.bid_count} bid${lot.bid_count === 1 ? '' : 's'}`}
    >
      <span className={`au-rail-timer ${cd.secs < 45 ? 'is-frenzy' : `is-${heatOf(lot)}`}`}>{cd.expired ? 'HAMMER' : cd.label}</span>
      <img src={lot.image_small ?? ''} alt="" onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden' }} />
      <span className="au-rail-main">
        <b>{lot.name}</b>
        <span className="au-rail-sub">
          {lot.graded_grade ?? lot.condition}{lot.seller === 'you' ? ' · YOUR LOT' : ''}{lot.leader === 'you' ? ' · LEADING' : ''}
        </span>
      </span>
      <span className="au-rail-bid">
        {fmtUsd(lot.current_bid)}
        <span className="au-rail-count"> {lot.bid_count}b</span>
      </span>
    </button>
  )
}

export function AuctionView() {
  const { toast, refreshState, openCard } = useStore()
  const [data, setData] = useState<{ live: AuctionLot[]; closed: AuctionLot[] } | null>(null)
  const [consignId, setConsignId] = useState<number | ''>('')
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('closing')
  const [mineOnly, setMineOnly] = useState(false)
  const [focusId, setFocusId] = useState<number | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const prevLeaders = useRef<Map<number, string | null>>(new Map())
  const load = (initial = false) => {
    if (initial) setStatus('loading')
    api.auctions()
      .then((d) => {
        const prev = prevLeaders.current
        for (const lot of d.live) {
          const old = prev.get(lot.id)
          if (old === 'you' && lot.leader !== 'you' && lot.seller !== 'you') {
            toast(`Outbid on ${lot.name} — ${lot.leader ?? 'a rival'} is at ${fmtUsd(lot.current_bid)}. Escrow returned.`, 'bad')
          }
        }
        prevLeaders.current = new Map(d.live.map((lot) => [lot.id, lot.leader]))
        setData(d)
        setStatus('ready')
      })
      .catch(() => { if (initial) setStatus('error') })
  }
  useEffect(() => { load(true) }, [])
  useEffect(() => {
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [])

  const onBid = async (id: number, max: number) => {
    try {
      const r = await api.auctionBid(id, max)
      if (r.ok) { toast(r.message ?? 'Bid placed', r.outbid ? 'bad' : 'good'); refreshState(); load() }
      else toast(r.error ?? 'Bid failed', 'bad')
    } catch { toast('Bid failed', 'bad') }
  }

  const consign = async () => {
    if (!consignId) return
    setBusy(true)
    try {
      const r = await api.auctionConsign(Number(consignId))
      if (r.ok) { toast(r.message ?? 'Consigned', 'good'); setConsignId(''); refreshState(); load() }
      else toast(r.error ?? 'Consign failed', 'bad')
    } finally { setBusy(false) }
  }

  const live = data?.live ?? []

  // The queue: the rail obeys the filters, but the stage always shows the lot
  // you picked — a search must never yank the lot you are bidding on.
  const shownLots = useMemo(() => {
    const out = live.filter((l) => {
      if (mineOnly && l.seller !== 'you' && l.leader !== 'you' && !l.my_escrow) return false
      return matchesQuery(l, q, (x) => [x.name, x.set_name, x.rarity, x.seller, x.graded_grade, x.condition])
    })
    const sorters: Record<string, (a: AuctionLot, b: AuctionLot) => number> = {
      closing: byStr((l) => l.closes_at, 'asc'),
      bid_desc: byNum((l) => l.current_bid, 'desc'),
      bid_asc: byNum((l) => l.current_bid, 'asc'),
      est_desc: byNum((l) => l.estimate_high, 'desc'),
      name_asc: byStr((l) => l.name, 'asc'),
    }
    return [...out].sort(sorters[sort] ?? sorters.closing)
  }, [live, q, sort, mineOnly])

  const focused = useMemo(() => {
    const picked = focusId != null ? live.find((l) => l.id === focusId) : undefined
    // A lot past its close time is waiting on the settlement tick: it can no
    // longer take bids, so the stage moves on rather than parking on a dead
    // lot with a bid box the server will refuse.
    const open = shownLots.find((l) => new Date(l.closes_at).getTime() > Date.now())
    return picked ?? open ?? shownLots[0] ?? live[0] ?? null
  }, [live, focusId, shownLots])
  const cd = useCountdown(focused?.closes_at ?? new Date(Date.now() + 60_000).toISOString())
  const focusIndex = focused ? live.findIndex((l) => l.id === focused.id) : -1
  const yours = live.filter((l) => l.seller === 'you')
  // What to point at when the stage's lot has closed: the next one still
  // taking bids, so the room never dead-ends on a hammer.
  const nextOpenLot = useMemo(
    () => shownLots.find((l) => l.id !== focused?.id && new Date(l.closes_at).getTime() > Date.now()) ?? null,
    [shownLots, focused],
  )

  const [collection, setCollection] = useState<{ id: number; label: string }[]>([])
  useEffect(() => {
    api.inventoryLight().then((rows) =>
      setCollection(rows.filter((r) => r.status === 'collection').map((r) => ({ id: r.id as number, label: `${r.name} (${r.condition}${r.graded_grade ? ' · ' + r.graded_grade : ''})` }))),
    ).catch(() => {})
  }, [data])

  return (
    <div className="au-page">
      <section className="au-hero">
        <div className="au-hero-main">
          <span className="au-kicker"><Icon name="gavel" size={13} /> Auction House · live room</span>
          <h1>Auction House</h1>
          <p>
            One lot under the hammer at a time — hidden maxes, proxy bidding and a 45-second snipe guard.
            The hammer settles against real market.
          </p>
        </div>
        <div className="au-hero-side">
          <span className="au-live-chip"><span className="au-live-dot" aria-hidden /> {live.length} live lots</span>
        </div>
      </section>

      <FirstUseTip surface="auction">
        <div className="au-tips">
          <b className="au-tips-title">How the room works</b>
          {AUCTION_TIPS.map((it) => (
            <div key={it.label} className="au-tip">
              <span className="au-tip-ic"><Icon name={it.icon} size={15} /></span>
              <span><b>{it.label}</b> — {it.text}</span>
            </div>
          ))}
        </div>
      </FirstUseTip>

      {status === 'error' ? (
        <UiEmpty
          icon="alert"
          title="Couldn't load the auction room"
          text="The local server did not answer. Nothing was changed."
          action={<button type="button" className="au-btn au-btn-primary" onClick={() => load(true)}>Try again</button>}
        />
      ) : !data ? (
        <UiEmpty icon="gavel" title="Opening the doors…" text="Fetching tonight's lots from the house." />
      ) : live.length === 0 ? (
        <UiEmpty
          icon="gavel"
          title="No live lots right now"
          text="The house keeps a rolling floor of lots — check back in a moment, or consign one of your own to open the room."
        />
      ) : (
        <div className="au-room">
          {focused && (
            <section className="au-stage">
              <div className="au-lights" aria-hidden />
              <div className="au-stage-head">
                <span className="au-kicker">On the block</span>
                <span className="au-stage-count">Lot {focusIndex + 1} of {live.length}</span>
                {focused.seller === 'you' && <span className="au-badge is-warn">YOUR CONSIGNMENT</span>}
                {focused.leader === 'you' && <span className="au-badge is-good">YOU LEAD</span>}
                <span className="au-grow" />
                <span className={`au-timer ${cd.secs < 45 ? 'is-frenzy' : `is-${heatOf(focused)}`}`} title="Time until the hammer">
                  {cd.expired ? 'HAMMER FALLING…' : cd.label}
                </span>
              </div>

              <div className="au-stage-body">
                <button type="button" className="au-art" onClick={() => openCard(focused.card_id)} title="Open the card" aria-label={`Open ${focused.name}`}>
                  {focused.graded_grade
                    ? <SlabCard src={focused.image_small} alt={focused.name} grade={focused.graded_grade} setName={focused.set_name} cardId={focused.card_id} />
                    : <CardImg src={focused.image_small} alt={focused.name} cardId={focused.card_id} />}
                </button>
                <div className="au-info">
                  <h2>{focused.name}</h2>
                  <div className="au-info-meta">
                    {focused.set_name}
                    {focused.rarity ? ` · ${focused.rarity}` : ''} · {focused.graded_grade ?? focused.condition}
                  </div>
                  {focused.seller !== 'you' && !focused.graded_grade && !cd.expired && (
                    <div style={{ marginTop: 8 }}>
                      <PrebuyInspectButton venue="auction" id={focused.id} value={focused.anchor} />
                    </div>
                  )}

                  <div className="au-bid">
                    <div className="au-label">CURRENT BID</div>
                    <div className="au-bid-num">{fmtUsd(focused.current_bid)}</div>
                    <div className="au-bid-sub">
                      {focused.bid_count} bid{focused.bid_count === 1 ? '' : 's'} · {leaderLabel(focused)}
                    </div>
                  </div>

                  <div className="au-est">
                    EST. {fmtUsd(focused.estimate_low)}–{fmtUsd(focused.estimate_high)} · ANCHOR {fmtUsd(focused.anchor)}
                    {focused.current_bid > focused.estimate_high && (
                      <b className="au-est-warn"> · already past the high estimate</b>
                    )}
                    {focused.current_bid < focused.anchor * 0.9 && (
                      <b className="au-est-good"> · still under market</b>
                    )}
                  </div>

                  {focused.seller === 'you' ? (
                    <div className="au-foot">
                      Your lot is on the block. You can't bid on it — the hammer takes 15%, you keep the rest.
                    </div>
                  ) : cd.expired ? (
                    <div className="au-foot">
                      <b className="au-est-warn">The hammer is falling on this lot.</b>{' '}
                      Bids are closed while it settles — the result posts on the next house tick.
                      {nextOpenLot && (
                        <div className="au-next-wrap">
                          <button type="button" className="au-btn au-btn-sm" onClick={() => setFocusId(nextOpenLot.id)}>
                            Next lot: {nextOpenLot.name} →
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <BidDesk lot={focused} onBid={onBid} />
                  )}
                </div>
              </div>
            </section>
          )}

          <aside className="au-rail">
            <div className="au-rail-head">
              <span><Icon name="gavel" size={13} /> Up next</span>
              <span>{shownLots.length} lot{shownLots.length === 1 ? '' : 's'}</span>
            </div>
            <div className="au-rail-filters">
              <label className="au-search">
                <Icon name="search" size={14} />
                <input
                  type="search"
                  aria-label="Find a lot"
                  placeholder="Find a lot…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </label>
              <select className="au-sort" aria-label="Sort lots" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="closing">Closing soonest</option>
                <option value="bid_desc">Bid high→low</option>
                <option value="bid_asc">Bid low→high</option>
                <option value="est_desc">Estimate high→low</option>
                <option value="name_asc">Name A→Z</option>
              </select>
              <button
                type="button"
                className={`au-chip ${mineOnly ? 'is-on' : ''}`}
                aria-pressed={mineOnly}
                onClick={() => setMineOnly(!mineOnly)}
              >
                <Icon name="user" size={13} /> Mine
              </button>
            </div>
            <div className="au-rail-list">
              {shownLots.length === 0 ? (
                <div className="au-rail-empty">No lots match that — clear the search or the Mine filter.</div>
              ) : (
                shownLots.map((lot) => (
                  <RailLot key={lot.id} lot={lot} active={focused?.id === lot.id} onPick={() => setFocusId(lot.id)} />
                ))
              )}
            </div>
          </aside>
        </div>
      )}

      {yours.length > 0 && (
        <section className="au-panel">
          <div className="au-panel-head">
            <h2><Icon name="tag" size={15} /> Your consignments</h2>
          </div>
          <div className="au-list">
            {yours.map((l) => (
              <div key={l.id} className="au-row">
                <span><b>{l.name}</b> · {l.graded_grade ?? l.condition}</span>
                <span className="au-row-sub">
                  {fmtUsd(l.current_bid)} current · {l.bid_count} bid{l.bid_count === 1 ? '' : 's'}
                  {l.leader === 'you' ? '' : l.leader ? ` · ${l.leader} leading` : ' · no bids yet'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="au-panel au-consign">
        <div className="au-consign-head">
          <Icon name="gavel" size={15} />
          <b>Consign a card:</b>
        </div>
        <select
          className="au-select"
          aria-label="Choose a card to consign"
          value={consignId}
          onChange={(e) => setConsignId(e.target.value ? Number(e.target.value) : '')}
        >
          <option value="">Choose from your collection…</option>
          {collection.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <button type="button" className="au-btn au-btn-primary" disabled={!consignId || busy} onClick={consign}>
          {busy ? '…' : 'Put on the block'}
        </button>
        <span className="au-note">Free to list · the house keeps 15% of the hammer</span>
      </section>

      {data && data.closed.length > 0 && (
        <section className="au-panel">
          <div className="au-panel-head">
            <h2><Icon name="hammer" size={15} /> Hammered</h2>
          </div>
          <div>
            {data.closed.map((lot) => (
              <div key={lot.id} className="au-row">
                <span>
                  <b>{lot.name}</b>{(lot.graded_grade ?? lot.condition) ? ` (${lot.graded_grade ?? lot.condition})` : ''}
                  {' — '}
                  <span className={lot.leader === 'you' ? 'au-win' : ''}>
                    {lot.status === 'passed' ? 'passed (no bids)' : `${fmtUsd(lot.final_bid ?? 0)} to ${lot.leader === 'you' ? 'YOU' : lot.leader}`}
                  </span>
                </span>
                <span className="au-row-sub">
                  {lot.seller === 'you' ? 'your consignment' : `est ${fmtUsd(lot.estimate_low)}–${fmtUsd(lot.estimate_high)}`}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
