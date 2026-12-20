import { useEffect, useState } from 'react'
import { api, type GuestOption, type ShowDealer, type ShowsStatus, type ShowResultRow, type StockableRow } from '../api'
import { useStore } from '../store'
import { FirstUseTip, fmtUsd, LoadFailure } from '../components'
import { Button, EmptyState, ProgressBar, Tabs } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'

// ---------------------------------------------------------------------------
// Card Shows — you're the organizer now. Book a hall, price the gate, sell
// vendor tables to the NPC dealer scene, and live or die by reputation. Once
// your own doors are open, you can also claim a table as your own booth and
// sell your stock to the very crowd you paid to gather.
//
// A booked show is four small decisions — the deal, the lineup, your own
// booth, and the dealer scene — so they are four sections now, and which ones
// are still live depends on whether the doors are open. Phase 6 restyles the
// whole hall with scoped .sh-* classes and typed icons; the booking, pricing
// and booth calls stay exactly as they were.
// ---------------------------------------------------------------------------

type VendorStatusTable = Extract<import('../api').VendorStatus, { active: true }>

const VENUE_ICON: Record<string, IconName> = {
  rec_center: 'academy',
  hotel_hall: 'building',
  convention_hall: 'landmark',
}

const SPECIALTY_LABEL: Record<string, string> = {
  deals: 'Deal Bins', bulk: 'Bulk Tables', vintage: 'Vintage',
  modern: 'Modern', graded: 'Slabs', trap: 'Tourist Trap',
}

type ShowSection = 'deal' | 'guests' | 'booth' | 'dealers'

const SHOW_SECTIONS: { id: ShowSection; label: string; icon: IconName; verb: string }[] = [
  { id: 'deal', label: 'The deal', icon: 'clipboard', verb: 'What the hall costs, what the gate and tables are priced at, and the way out' },
  { id: 'guests', label: 'Guests', icon: 'star', verb: 'Sign headliners — real money up front, real crowds on the day' },
  { id: 'booth', label: 'My booth', icon: 'store', verb: 'Hold a dealer table for yourself and sell your own stock to your crowd' },
  { id: 'dealers', label: 'Dealers', icon: 'handshake', verb: "Who is committing at today's table price — and who thinks you've lost it" },
]

const SPECIALTY_ICON: Record<string, IconName> = {
  deals: 'tag',
  bulk: 'boxes',
  vintage: 'book',
  modern: 'sparkles',
  graded: 'scale',
  trap: 'alert',
}

function GateVerdict({ gate }: { gate: number }) {
  const label =
    gate === 0 ? 'FREE — maximum walk-ins, zero gate revenue'
    : gate <= 5 ? 'cheap — the crowd barely notices'
    : gate <= 12 ? 'fair — typical for the scene'
    : gate <= 20 ? 'steep — casual collectors start balking'
    : 'daylight robbery — only the devoted (and the lost) pay'
  const cls = gate <= 5 ? 'below' : gate <= 12 ? 'at' : 'above'
  return <span className={`sh-verdict is-${cls}`}>{label}</span>
}

function TableVerdict({ price, anchor }: { price: number; anchor: number }) {
  if (price === 0) return <span className="sh-verdict is-below">FREE — every dealer in the scene shows up, you make nothing</span>
  const ratio = anchor > 0 ? price / anchor : 2
  const label =
    ratio < 0.5 ? 'a steal — tables sell out on the spot'
    : ratio <= 1.05 ? 'in the money — most dealers bite'
    : ratio <= 1.5 ? 'pushing it — only the motivated commit'
    : 'nobody pays this — the hall goes empty'
  const cls = ratio < 0.5 ? 'below' : ratio <= 1.05 ? 'at' : 'above'
  return <span className={`sh-verdict is-${cls}`}>{label}</span>
}

/** Ticks down from the server's own answer, so a shifted dev clock can't lie. */
function DoorsCountdown({ minutes }: { minutes: number }) {
  const [startedAt] = useState(() => Date.now())
  const [, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  const total = Math.max(0, Math.floor((minutes * 60_000 - (Date.now() - startedAt)) / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return (
    <div className="sh-countdown">
      <div className="sh-kicker">doors open in</div>
      <b>{h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s).padStart(2, '0')}s`}</b>
    </div>
  )
}

function HostBoothPanel({ opensInMin, closesInMin, hostBooth, venueName, tablePrice, tablesTotal, refresh }: {
  opensInMin: number
  closesInMin: number
  hostBooth: boolean
  venueName: string
  tablePrice: number
  tablesTotal: number
  refresh: () => void
}) {
  const { toast, refreshState } = useStore()
  const [stockable, setStockable] = useState<StockableRow[] | null>(null)
  const [table, setTable] = useState<VendorStatusTable | null>(null)
  const [ask, setAsk] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  // The booth's own two calls failed invisibly: the table vanished and the
  // stock list read "nothing stockable" even when the fetch never answered.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = () => {
    Promise.allSettled([
      api.vendorTable().then((s) => { if (s.active) setTable(s); else setTable(null) }),
      api.vendorStockable().then((r) => { if (r.ok) setStockable(r.rows) }),
    ]).then((settled) =>
      setStatus(settled.some((r) => r.status === 'fulfilled') ? 'ready' : 'error'),
    )
  }
  useEffect(() => { load() }, [hostBooth])

  const claim = async () => {
    setBusy(true)
    try {
      const r = await api.showBoothClaim()
      if (r.ok) { toast(`Booth claimed — the spot costs you one of your ${fmtUsd(tablePrice)} dealer tables. Stock it!`, 'good'); refresh(); refreshState() }
      else toast(r.error ?? 'Could not claim a booth', 'bad')
    } finally { setBusy(false) }
  }

  const stock = async (inventoryId: number) => {
    const a = Number(ask[inventoryId])
    if (!a || a <= 0) { toast('Set an ask first', 'bad'); return }
    setBusy(true)
    try {
      const r = await api.vendorStock(inventoryId, a)
      if (r.ok) { toast('On the table.', 'good'); load(); refresh() }
      else toast(r.error ?? 'Could not stock', 'bad')
    } finally { setBusy(false) }
  }

  const unstock = async (inventoryId: number) => {
    setBusy(true)
    try {
      const r = await api.vendorUnstock(inventoryId)
      if (r.ok) { load(); refresh() }
      else toast(r.error ?? 'Could not pull it', 'bad')
    } finally { setBusy(false) }
  }

  if (opensInMin > 0) {
    return (
      <div className="sh-booth-note">
        <Icon name="clock" size={15} />
        <span>Your own booth unlocks when the doors open — one dealer table is held for it, so the floor runs one short.</span>
      </div>
    )
  }

  if (!hostBooth) {
    return (
      <div className="sh-booth-claim">
        <Button variant="primary" icon="store" disabled={busy} onClick={claim}>Set up my own booth</Button>
        <p className="sh-booth-copy">
          Free — but the spot is one of your own dealer tables ({fmtUsd(tablePrice)} each). Sell to the crowd you paid for, at show prices.
        </p>
      </div>
    )
  }

  return (
    <div className="sh-booth">
      <div className="sh-booth-head">
        <b className="sh-booth-title"><Icon name="store" size={15} /> Your booth — {venueName}</b>
        {table && (
          <span className="sh-booth-stats">
            <span className="sh-pill is-good">{table.slotsUsed}/{table.slotsMax} slots</span>
            gross {fmtUsd(table.table.revenue)} · profit {fmtUsd(table.table.profit)} · {table.table.buyerCount} sale{table.table.buyerCount === 1 ? '' : 's'}
          </span>
        )}
      </div>
      {table && table.stock.length > 0 && (
        <div className="sh-stock-list">
          {table.stock.map((r) => (
            <div key={r.id} className="sh-stock-row">
              <span className="sh-stock-id">
                <b>{r.name}{r.quantity > 1 ? ` ×${r.quantity}` : ''}</b>
                <span className="sh-muted">@ {fmtUsd(r.ask)}</span>
              </span>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => unstock(r.id)}>Pull</Button>
            </div>
          ))}
        </div>
      )}
      <p className="sh-booth-copy">Stock from your collection — the show's walk-ins pay the same premium convention buyers do.</p>
      <div className="sh-stock-list">
        {status === 'error' ? (
          <div className="sh-booth-error">
            <span>Couldn't load your table and binder — the local server did not answer. Nothing was stocked or sold.</span>
            <Button variant="ghost" size="sm" onClick={() => { setStatus('loading'); load() }}>Try again</Button>
          </div>
        ) : status === 'loading' ? (
          <div className="sh-muted">Reading your booth's table and binder…</div>
        ) : null}
        {(stockable ?? []).slice(0, 12).map((r) => (
          <div key={r.id} className="sh-stock-row">
            <span className="sh-stock-id">
              <b>{r.name}{r.quantity > 1 ? ` ×${r.quantity}` : ''}</b>
              <span className="sh-muted">mkt {fmtUsd(r.anchor)}</span>
            </span>
            <span className="sh-stock-act">
              <input
                className="sh-input sh-ask-input"
                aria-label={`Ask price for ${r.name}`}
                inputMode="decimal"
                placeholder={fmtUsd(r.suggestedAsk)}
                value={ask[r.id] ?? ''}
                onChange={(e) => setAsk((m) => ({ ...m, [r.id]: e.target.value }))}
              />
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => stock(r.id)}>Stock</Button>
            </span>
          </div>
        ))}
        {stockable != null && stockable.length === 0 && <div className="sh-muted">Nothing stockable — only raw, unlisted collection cards can hit the table.</div>}
        {stockable != null && stockable.length > 12 && <div className="sh-muted">…and {stockable.length - 12} more in your binder.</div>}
      </div>
      <p className="sh-booth-copy">Closes in {closesInMin} min — settlement packs the booth and books the missed dealer table as your rent.</p>
    </div>
  )
}

function DealerRow({ d }: { d: ShowDealer }) {
  return (
    <div className={`sh-dealer-row${d.committed ? ' is-in' : ''}`}>
      <span className="sh-dealer-main">
        <span className="sh-dealer-ico" aria-hidden>
          <Icon name={SPECIALTY_ICON[d.specialty] ?? 'store'} size={14} />
        </span>
        <span className="sh-dealer-name">{d.name}</span>
        <span className="sh-pill">{SPECIALTY_LABEL[d.specialty] ?? d.specialty}</span>
      </span>
      {d.committed
        ? <span className="sh-pill is-good"><Icon name="check" size={11} /> in</span>
        : <span className="sh-pill is-warn sh-reason">{d.reason}</span>}
    </div>
  )
}

/**
 * Past shows as rows rather than a seven-column table: at the width this game is
 * played, "Net" was the only column that fit on screen, which is the one number
 * the history is actually for.
 */
function PastShows({ rows }: { rows: ShowResultRow[] }) {
  if (rows.length === 0) return null
  return (
    <section className="sh-panel sh-past">
      <div className="sh-sec-head">
        <div className="sh-sec-title">
          <span className="sh-sec-ico"><Icon name="chart" size={15} /></span>
          <h2>Past shows</h2>
        </div>
      </div>
      <div className="sh-results">
        {rows.map((r) => (
          <div key={r.id} className="sh-result">
            <div className="sh-result-top">
              <span className="sh-result-venue">
                <Icon name={VENUE_ICON[r.venue] ?? 'building'} size={14} />
                <b>{r.venue.replace(/_/g, ' ')}</b>
              </span>
              <span className={`sh-result-profit${r.profit >= 0 ? ' is-up' : ' is-down'}`}>
                {r.profit >= 0 ? '+' : ''}{fmtUsd(r.profit)}
              </span>
            </div>
            <div className="sh-result-meta">
              {r.walkins ?? '—'} walk-ins · {r.tables_sold ?? '—'} tables · gate {r.gate_revenue != null ? fmtUsd(r.gate_revenue) : '—'} ·
              {' '}tables {r.table_revenue != null ? fmtUsd(r.table_revenue) : '—'}
              {r.rep_delta ? ` · rep ${r.rep_delta > 0 ? '+' : ''}${r.rep_delta}` : ''}
            </div>
          </div>
        ))}
      </div>
      {rows.some((r) => r.notes) && (
        <div className="sh-muted sh-past-notes">{rows.find((r) => r.notes)?.notes}</div>
      )}
    </section>
  )
}

function GuestCard({ opt, selected, feeKnown, onToggle }: {
  opt: GuestOption
  selected: boolean
  feeKnown: boolean
  onToggle: () => void
}) {
  const g = opt.guest
  return (
    <button
      type="button"
      className={`sh-guest${selected ? ' is-selected' : ''}${opt.declined ? ' is-declined' : ''}`}
      aria-disabled={opt.declined || undefined}
      aria-pressed={selected}
      onClick={() => { if (!opt.declined) onToggle() }}
    >
      <span className="sh-guest-top">
        <b className="sh-guest-name"><Icon name="star" size={13} /> {g.name}</b>
        {opt.declined
          ? <span className="sh-pill is-warn">needs rep {g.repRequired}</span>
          : <span className={`sh-pill${selected ? ' is-good' : ' is-accent'}`}>{selected ? <><Icon name="check" size={11} /> booked</> : feeKnown ? `${fmtUsd(g.fee)}` : `+ ${fmtUsd(g.fee)}`}</span>}
      </span>
      <span className="sh-guest-blurb">{g.blurb}</span>
      <span className="sh-guest-meta">
        <span className="sh-pill"><Icon name="users" size={11} /> crowd ×{g.crowdMult}</span>
        <span className="sh-pill"><Icon name="trending" size={11} /> rep +{g.repBonus}</span>
      </span>
    </button>
  )
}

/**
 * Lineup editor for a booked show: toggling a guest previews the walk-in
 * delta (compounded with what's already booked) before you commit the fee.
 * Removing guests warns that fees are sunk.
 */
function GuestLineupEditor({ options, booked, busy, onSave }: {
  options: GuestOption[]
  booked: string[]
  busy: boolean
  onSave: (guests: string[]) => void
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set(booked))
  useEffect(() => { setPicked(new Set(booked)) }, [booked.join(',')])
  const added = [...picked].filter((id) => !booked.includes(id))
  const dropped = booked.filter((id) => !picked.has(id))
  const addedFees = options.filter((o) => added.includes(o.guest.id)).reduce((a, o) => a + o.guest.fee, 0)
  // crowdMult compounds multiplicatively across the whole lineup
  const multOf = (ids: string[]) => options.filter((o) => ids.includes(o.guest.id)).reduce((a, o) => a * o.guest.crowdMult, 1)
  const currentMult = multOf(booked)
  const newMult = multOf([...picked])
  const dirty = added.length > 0 || dropped.length > 0
  return (
    <div className="sh-lineup">
      <div className="sh-lineup-head">
        <b className="sh-sub-title">Special guests</b>
        {newMult !== currentMult && (
          <span className={`sh-pill ${newMult > currentMult ? 'is-good' : 'is-warn'}`}>
            walk-ins ×{currentMult.toFixed(2)} → ×{newMult.toFixed(2)}
          </span>
        )}
      </div>
      <p className="sh-copy">Add or drop headliners before doors open. Adding charges the fee now; dropping refunds nothing.</p>
      <div className="sh-guest-grid">
        {options.map((opt) => (
          <GuestCard key={opt.guest.id} opt={opt} selected={picked.has(opt.guest.id)} feeKnown={booked.includes(opt.guest.id)} onToggle={() => setPicked((s) => { const n = new Set(s); if (n.has(opt.guest.id)) n.delete(opt.guest.id); else n.add(opt.guest.id); return n })} />
        ))}
      </div>
      {dirty && (
        <div className="sh-lineup-actions">
          <Button variant="ghost" size="sm" onClick={() => setPicked(new Set(booked))}>Discard</Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={() => onSave([...picked])}>
            {added.length > 0 ? `Sign ${added.length} guest${added.length === 1 ? '' : 's'} — ${fmtUsd(addedFees)}` : `Drop ${dropped.length} guest${dropped.length === 1 ? '' : 's'}`}
          </Button>
        </div>
      )}
    </div>
  )
}

export function CardShowsView() {
  const { toast, refreshState } = useStore()
  const [status, setStatus] = useState<ShowsStatus | null>(null)
  const [gate, setGate] = useState('5')
  const [tablePrice, setTablePrice] = useState('25')
  const [pickedGuests, setPickedGuests] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [section, setSection] = useState<ShowSection>('deal')
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = (initial = false) => {
    if (initial) setLoadState('loading')
    api.shows()
      .then((d) => { setStatus(d); setLoadState('ready') })
      .catch(() => { if (initial) setLoadState('error') })
  }
  useEffect(() => { load(true) }, [])
  useEffect(() => {
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  const toggleGuest = (id: string) => {
    setPickedGuests((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  const doBook = async (venue: string) => {
    setBusy(true)
    try {
      const r = await api.showBook(venue, Number(gate), Number(tablePrice), [...pickedGuests])
      if (r.ok) {
        toast('Hall booked — dealers are already hearing about it.', 'good')
        setPickedGuests(new Set())
        setSection('deal')
        load(); refreshState()
      } else toast(r.error ?? 'Booking failed', 'bad')
    } finally { setBusy(false) }
  }

  const doPricing = async () => {
    setBusy(true)
    try {
      const r = await api.showPricing(Number(gate), Number(tablePrice))
      if (r.ok) { toast('Pricing updated — the roster reacts instantly.', 'good'); load() }
      else toast(r.error ?? 'Update failed', 'bad')
    } finally { setBusy(false) }
  }

  const doCancel = async () => {
    const booked = status?.hasShow ? status.bookedGuests : []
    const note = booked.length > 0 ? ` Guest fees (${fmtUsd(booked.reduce((a, g) => a + g.fee, 0))}) are non-refundable.` : ''
    if (!confirm(`Cancel the show? The hall keeps half the deposit.${note}`)) return
    setBusy(true)
    try {
      const r = await api.showCancel()
      if (r.ok) { toast('Show cancelled — the hall kept half the deposit.', 'bad'); load(); refreshState() }
      else toast(r.error ?? 'Cancel failed', 'bad')
    } finally { setBusy(false) }
  }

  const doLineup = async (guests: string[]) => {
    if (status?.hasShow) {
      const dropped = status.bookedGuests.filter((g) => !guests.includes(g.id))
      if (dropped.length > 0 && !confirm(`Drop ${dropped.map((g) => g.name).join(', ')}? Their ${fmtUsd(dropped.reduce((a, g) => a + g.fee, 0))} in fees are already spent and won't come back.`)) return
    }
    setBusy(true)
    try {
      const r = await api.showGuests(guests)
      if (r.ok) {
        toast(r.spent ? `Guest signed — ${fmtUsd(r.spent)} in appearance fees.` : 'Lineup updated.', 'good')
        load(); refreshState()
      } else toast(r.error ?? 'Update failed', 'bad')
    } finally { setBusy(false) }
  }

  if (loadState === 'error') return <LoadFailure what="the show calendar" onRetry={() => load(true)} />
  if (!status) {
    return (
      <div className="sh sh-state">
        <EmptyState
          icon="building"
          title="Checking the halls…"
          text="Reading your booking, the dealer roster and the scene's calendar."
        />
      </div>
    )
  }

  const gateNum = Math.max(0, Math.min(40, Number(gate) || 0))
  const tableNum = Math.max(0, Math.min(500, Number(tablePrice) || 0))

  return (
    <div className="sh">
      <section className="sh-hero">
        <div className="sh-hero-main">
          <span className="sh-kicker"><Icon name="ticket" size={13} /> Host a card show</span>
          <h1>Card Shows</h1>
          <p>Stop attending shows — run them.</p>
        </div>
        <div className="sh-rep-card">
          <div className="sh-rep-head">
            <span className="sh-rep-icon" aria-hidden><Icon name="trophy" size={18} /></span>
            <div className="sh-rep-copy">
              <span className="sh-rep-label">Scene reputation</span>
              <b>{status.rep}/100</b>
            </div>
          </div>
          <ProgressBar value={status.rep} max={100} label="Scene reputation" />
          <span className="sh-rep-tier">{status.nextRepTier.label}</span>
        </div>
      </section>

      <div className="sh-tip">
        <FirstUseTip surface="convention">
          <b className="sh-tip-title"><Icon name="building" size={13} /> First time hosting?</b> Your money comes from two taps: the <b>gate</b> (every
          walk-in pays it) and <b>table rent</b> (NPC dealers pay per table). Price both too high and the hall goes empty — watch the
          roster react live as you change the numbers. Deliver a profitable show and your <b>reputation</b> rises, which draws more
          dealers and bigger crowds to the next one. Run a dead hall and the scene remembers.
        </FirstUseTip>
      </div>

      {status.hasShow ? (
        <>
          <section className={`sh-banner${status.opensInMin <= 0 ? ' is-live' : ''}`} aria-label="Current show">
            <div className="sh-banner-top">
              <div className="sh-banner-id">
                <span className="sh-venue-mark" aria-hidden>
                  <Icon name={VENUE_ICON[status.venue.id] ?? 'building'} size={23} />
                </span>
                <div className="sh-banner-copy">
                  <span className="sh-kicker">{status.opensInMin > 0 ? 'The hall is yours' : 'Doors are open'}</span>
                  <h2 className="sh-venue-name">{status.venue.name}</h2>
                  <p className="sh-banner-sub">
                    {status.opensInMin > 0 ? status.venue.blurb : `closes in ${status.closesInMin} min of active play`}
                  </p>
                </div>
              </div>
              {status.opensInMin > 0
                ? <DoorsCountdown minutes={status.opensInMin} />
                : <div className="sh-live-tag"><span className="sh-live-dot" aria-hidden />LIVE</div>}
            </div>
            <div className="sh-stats" role="group" aria-label="Show forecast">
              <div className="sh-stat">
                <span className="sh-stat-lbl"><Icon name="users" size={13} /> projected walk-ins</span>
                <b>{status.projectedWalkins}</b>
              </div>
              <div className="sh-stat">
                <span className="sh-stat-lbl"><Icon name="ticket" size={13} /> gate</span>
                <b>{fmtUsd(status.show.gate)}</b>
              </div>
              <div className="sh-stat">
                <span className="sh-stat-lbl"><Icon name="store" size={13} /> dealers</span>
                <b>{status.committed}/{status.show.tables_total}</b>
              </div>
              <div className="sh-stat">
                <span className="sh-stat-lbl"><Icon name="banknote" size={13} /> projected gate</span>
                <b>{fmtUsd(status.expectedGate)}</b>
              </div>
            </div>
          </section>

          <Tabs
            items={SHOW_SECTIONS.map((s) => ({
              id: s.id,
              label: s.label,
              icon: s.icon,
              title: `${s.label} — ${s.verb}`,
              badge: s.id === 'dealers' ? String(status.committed) : undefined,
            }))}
            value={section}
            onChange={setSection}
            ariaLabel="Show planning"
            className="sh-tabs"
          />

          {section === 'deal' && (
            <section className="sh-panel">
              <div className="sh-sec-head">
                <div className="sh-sec-title">
                  <span className="sh-sec-ico"><Icon name="clipboard" size={15} /></span>
                  <h2>{status.opensInMin > 0 ? 'The deal on the table' : 'The deal you signed'}</h2>
                </div>
              </div>
              <div className="sh-terms" role="group" aria-label="Hall terms">
                <div className="sh-term"><span>hall rent</span><b>{fmtUsd(status.venue.cost)}</b></div>
                <div className="sh-term"><span>deposit</span><b>{fmtUsd(status.venue.deposit)}</b></div>
                <div className="sh-term"><span>crowd pull</span><b>×{status.venue.crowd}</b></div>
                <div className="sh-term"><span>tables</span><b>{status.show.tables_total}</b></div>
              </div>

              {status.opensInMin > 0 ? (
                <>
                  <p className="sh-copy">
                    Price the doors before they open. Dealers walk at a table price they won't pay; casuals balk at a steep gate.
                  </p>
                  <div className="sh-price-grid">
                    <label className="sh-field">
                      <span className="sh-label">Gate $</span>
                      <input className="sh-input" inputMode="decimal" value={gate} onChange={(e) => setGate(e.target.value)} />
                      <GateVerdict gate={gateNum} />
                    </label>
                    <label className="sh-field">
                      <span className="sh-label">Table $</span>
                      <input className="sh-input" inputMode="decimal" value={tablePrice} onChange={(e) => setTablePrice(e.target.value)} />
                      <TableVerdict price={tableNum} anchor={status.tableAnchorHint} />
                    </label>
                  </div>
                  <div className="sh-actions">
                    <Button variant="ghost" disabled={busy} onClick={doCancel} title="Walk away — the hall keeps half the deposit">Cancel show</Button>
                    <Button variant="primary" disabled={busy} onClick={doPricing}>Update pricing</Button>
                  </div>
                </>
              ) : (
                <p className="sh-copy">
                  Pricing is locked at {fmtUsd(status.show.gate)} gate / {fmtUsd(status.show.table_price)} table while the doors are open.
                  {status.hostBooth ? ' Your own booth is holding one of the dealer tables.' : ''}
                </p>
              )}
            </section>
          )}

          {section === 'guests' && (
            <section className="sh-panel">
              <div className="sh-sec-head">
                <div className="sh-sec-title">
                  <span className="sh-sec-ico"><Icon name="star" size={15} /></span>
                  <h2>{status.opensInMin > 0 ? 'Special guests' : 'On the marquee'}</h2>
                </div>
              </div>
              {status.opensInMin > 0 ? (
                status.guests.length > 0 ? (
                  <GuestLineupEditor
                    options={status.guests}
                    booked={status.bookedGuests.map((g) => g.id)}
                    busy={busy}
                    onSave={doLineup}
                  />
                ) : (
                  <p className="sh-copy">No headliners are taking your calls yet — reputation brings them around.</p>
                )
              ) : (
                <>
                  {status.bookedGuests.length > 0 ? (
                    <div className="sh-guest-chips">
                      {status.bookedGuests.map((g) => (
                        <span key={g.id} className="sh-pill is-good"><Icon name="star" size={11} /> {g.name}</span>
                      ))}
                    </div>
                  ) : (
                    <p className="sh-copy">No headliners — the crowd is whatever your reputation and pricing pull.</p>
                  )}
                  <p className="sh-copy">The lineup locks when the doors open. Sign the next one before it does.</p>
                </>
              )}
            </section>
          )}

          {section === 'booth' && (
            <section className="sh-panel">
              <div className="sh-sec-head">
                <div className="sh-sec-title">
                  <span className="sh-sec-ico"><Icon name="store" size={15} /></span>
                  <h2>Your booth</h2>
                </div>
              </div>
              <HostBoothPanel
                opensInMin={status.opensInMin}
                closesInMin={status.closesInMin}
                hostBooth={Boolean(status.hostBooth)}
                venueName={status.venue.name}
                tablePrice={status.show.table_price}
                tablesTotal={status.show.tables_total}
                refresh={load}
              />
            </section>
          )}

          {section === 'dealers' && (
            <section className="sh-panel">
              <div className="sh-sec-head">
                <div className="sh-sec-title">
                  <span className="sh-sec-ico"><Icon name="handshake" size={15} /></span>
                  <h2>The dealer scene right now</h2>
                </div>
                <p className="sh-copy">Who's in at today's table price — and who thinks you've lost the plot.</p>
              </div>
              <div className="sh-dealer-list">
                {status.roster.map((d) => <DealerRow key={d.name} d={d} />)}
                {status.hostBooth && (
                  <div className="sh-dealer-row is-host">
                    <span className="sh-dealer-main">
                      <span className="sh-dealer-ico" aria-hidden><Icon name="store" size={14} /></span>
                      <span className="sh-dealer-name">your booth</span>
                      <span className="sh-pill">you</span>
                    </span>
                    <span className="sh-pill is-good"><Icon name="check" size={11} /> holding a table</span>
                  </div>
                )}
              </div>
              <p className="sh-muted">
                Roster locks when doors open. Reputation ({status.rep}/100 — {status.nextRepTier.label}) shifts every decision:
                {status.nextRepTier.next != null ? ` reach ${status.nextRepTier.next} to hit the next tier.` : ' you run this scene now.'}
              </p>
            </section>
          )}
        </>
      ) : (
        <>
          <section className="sh-panel">
            <div className="sh-sec-head">
              <div className="sh-sec-title">
                <span className="sh-sec-ico"><Icon name="sliders" size={15} /></span>
                <h2>Price the doors</h2>
              </div>
              <p className="sh-copy">
                The gate is what every walk-in pays. Table rent is what dealers pay for a spot. Both decide who shows up.
              </p>
            </div>
            <div className="sh-price-grid">
              <label className="sh-field">
                <span className="sh-label">Gate $</span>
                <input className="sh-input" inputMode="decimal" value={gate} onChange={(e) => setGate(e.target.value)} />
                <GateVerdict gate={gateNum} />
              </label>
              <label className="sh-field">
                <span className="sh-label">Table $</span>
                <input className="sh-input" inputMode="decimal" value={tablePrice} onChange={(e) => setTablePrice(e.target.value)} />
                <TableVerdict price={tableNum} anchor={status.tableAnchorHint} />
              </label>
            </div>
          </section>

          {status.guests.length > 0 && (
            <section className="sh-panel">
              <div className="sh-sec-head">
                <div className="sh-sec-title">
                  <span className="sh-sec-ico"><Icon name="star" size={15} /></span>
                  <h2>Special guests</h2>
                  {pickedGuests.size > 0 && (
                    <span className="sh-pill is-good sh-head-pill">
                      +{fmtUsd(status.guests.filter((o) => pickedGuests.has(o.guest.id)).reduce((a, o) => a + o.guest.fee, 0))} in fees
                    </span>
                  )}
                </div>
                <p className="sh-copy">
                  Headliners cost real money up front and pull real crowds. Picked here, they're signed when you book the hall.
                </p>
              </div>
              <div className="sh-guest-grid">
                {status.guests.map((opt) => (
                  <GuestCard key={opt.guest.id} opt={opt} selected={pickedGuests.has(opt.guest.id)} feeKnown={false} onToggle={() => toggleGuest(opt.guest.id)} />
                ))}
              </div>
            </section>
          )}

          <section className="sh-panel">
            <div className="sh-sec-head">
              <div className="sh-sec-title">
                <span className="sh-sec-ico"><Icon name="building" size={15} /></span>
                <h2>Pick a hall</h2>
              </div>
              <p className="sh-copy">
                You pay rent and a refundable deposit at booking. Every dealer table you sell is income; every empty one is rent you ate.
              </p>
            </div>
            <div className="sh-halls">
              {status.venues.map((v) => (
                <article key={v.id} className="sh-hall">
                  <div className="sh-hall-top">
                    <span className="sh-hall-mark" aria-hidden><Icon name={VENUE_ICON[v.id] ?? 'building'} size={23} /></span>
                    <span className="sh-pill">{v.capacity} tables</span>
                  </div>
                  <h3>{v.name}</h3>
                  <p className="sh-copy">{v.blurb}</p>
                  <div className="sh-hall-facts">
                    <span className="sh-pill"><Icon name="users" size={11} /> crowd ×{v.crowd}</span>
                    <span className="sh-pill">{v.capacity} spots</span>
                  </div>
                  <div className="sh-hall-price">
                    <b>{fmtUsd(v.total)}</b> down <span className="sh-muted">({fmtUsd(v.cost)} rent + {fmtUsd(v.deposit)} deposit)</span>
                  </div>
                  {tableNum > 0 && (
                    <div className="sh-hall-math">
                      sell every table at {fmtUsd(tableNum)} → {fmtUsd(v.capacity * tableNum)} back
                    </div>
                  )}
                  <Button variant="primary" className="sh-book-btn" disabled={busy} onClick={() => doBook(v.id)}>
                    Book this hall
                  </Button>
                </article>
              ))}
            </div>
          </section>
        </>
      )}

      <PastShows rows={status.recent} />
    </div>
  )
}
