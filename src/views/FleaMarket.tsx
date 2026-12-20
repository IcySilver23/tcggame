import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { FleaSection, FleaMarketRow, FleaBin, FleaDigResult } from '../api'
import type { ActivityRow } from '../types'
import { useStore } from '../store'
import { CardImg, ConditionBadge, fmtUsd } from '../components'
import { EmptyState, useEscape, useFocusTrap } from '../ui/components'
import { Icon } from '../ui/icons'

// ---------------------------------------------------------------------------
// Flea Markets — the bins ARE the UI.
//
// A dig is a physical act, so the screen is a ground: bins as objects you can
// see filling up, a clock counting the grounds down, and a live feed of what
// the pickers just took out from under you. Nothing about the economy moved:
// same flat prices, same 3% gold chance, same 15–120× score pool, same picker
// drain, same counterfeit risk stamp.
// ---------------------------------------------------------------------------

type Reveal = FleaDigResult & { binPrice: number }

const priceColor = (p: number) =>
  p === 0.25 ? 'var(--green)' : p === 0.5 ? 'var(--blue)' : p === 1 ? 'var(--violet)' : p === 2 ? 'var(--amber)' : 'var(--red)'

function ago(iso: string, now: number): string {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const h = Math.round(mins / 60)
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}

/** `4h 12m` / `12m 03s` — the grounds clock. */
function until(target: string, now: number): { text: string; soon: boolean; done: boolean } {
  const ms = new Date(target).getTime() - now
  if (ms <= 0) return { text: 'packed up', soon: false, done: true }
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  if (h > 0) return { text: `${h}h ${String(m).padStart(2, '0')}m left`, soon: false, done: false }
  return { text: `${m}m ${String(s).padStart(2, '0')}s left`, soon: true, done: false }
}

// --- page header ------------------------------------------------------------

const groundLabel = (name: string) => (name ? name.charAt(0).toUpperCase() + name.slice(1) : name)

function FleaHero() {
  return (
    <header className="fl-hero">
      <div className="fl-hero-main">
        <span className="fl-kicker"><Icon name="cart" size={13} /> Weekend mornings · cash only</span>
        <h1>Flea Markets</h1>
        <p>Flat-price bins. Dig one at a time while other pickers drain the same boxes.</p>
      </div>
      <div className="fl-hero-mark" aria-hidden><Icon name="cart" size={30} /></div>
    </header>
  )
}

// --- the ground header ------------------------------------------------------

function GroundHead({ m, now }: { m: FleaMarketRow; now: number }) {
  const left = until(m.closesAt, now)
  const totalLeft = m.bins.reduce((a, b) => a + b.remaining, 0)
  const liveBins = m.bins.filter((b) => b.remaining > 0).length
  // pickerTick() runs on every server tick against ANY live market — it never
  // checks the calendar. So "pickers digging" is true exactly while the
  // grounds are open, weekday or not.
  const digging = !left.done
  return (
    <header className={`fl-head${left.done ? ' is-done' : ''}`}>
      <div className="fl-head-main">
        <span className="fl-kicker"><Icon name="cart" size={13} /> Flea grounds · cash only</span>
        <h2 className="fl-grounds">
          <span className="fl-grounds-mark" aria-hidden><Icon name="store" size={24} /></span>
          {groundLabel(m.grounds)}
        </h2>
        <div className="fl-head-sub">
          <b>{totalLeft}</b> cards in <b>{liveBins}</b> bins · flat price, dig one at a time · cash only
        </div>
      </div>

      <div className="fl-head-side">
        <div className="fl-clock" data-soon={left.soon || undefined} aria-live="off">
          <span className="fl-clock-num">{left.text}</span>
          <span className="fl-clock-lbl">{left.done ? 'the trucks are loaded' : 'until the grounds close'}</span>
        </div>
        <div className={`fl-pickers${digging ? ' is-on' : ''}`}>
          <span className="fl-dot" aria-hidden />
          {digging ? 'pickers digging' : 'packing up'}
        </div>
      </div>
    </header>
  )
}

// --- one bin ----------------------------------------------------------------

function BinCard({
  b,
  digging,
  onDig,
}: {
  b: FleaBin
  digging: number | null
  onDig: (b: FleaBin, btn: HTMLButtonElement) => void
}) {
  const pct = b.total > 0 ? Math.round((b.remaining / b.total) * 100) : 0
  const empty = b.remaining === 0
  const busy = digging === b.id
  return (
    <article className="fl-bin" data-empty={empty || undefined}>
      {/* The cardboard price sign — taped to the front of the box. */}
      <div className="fl-sign" style={{ '--sign': priceColor(b.price) } as React.CSSProperties}>
        <span className="fl-sign-price">{fmtUsd(b.price)}</span>
        <span className="fl-sign-ea">each</span>
      </div>

      <div className="fl-bin-label">{b.label}</div>

      <div className="fl-gauge" title={`${b.remaining} of ${b.total} left`} role="progressbar" aria-valuemin={0} aria-valuemax={b.total} aria-valuenow={b.remaining} aria-label={`${b.label}: ${b.remaining} of ${b.total} left`}>
        <div className="fl-gauge-fill" style={{ width: `${pct}%` }} />
      </div>

      <div className="fl-bin-foot">
        <span className={`fl-count${empty ? ' is-gone' : ''}`}>
          {empty ? 'picked clean' : `${b.remaining}/${b.total} left`}
        </span>
        {b.hotScores > 0 && (
          <span className="fl-hot" title="Cards still in this bin worth 20×+ the bin price">
            <Icon name="flame" size={12} /> {b.hotScores}
          </span>
        )}
      </div>

      <button
        type="button"
        className="fl-dig"
        disabled={busy || empty}
        onClick={(e) => onDig(b, e.currentTarget)}
        style={empty ? undefined : ({ '--dig': priceColor(b.price) } as React.CSSProperties)}
      >
        {busy ? <><span className="fl-spinner" aria-hidden /> Digging…</> : empty ? 'Picked clean' : <>Dig {fmtUsd(b.price)}</>}
      </button>
    </article>
  )
}

// --- live ticker: what just left the tables --------------------------------

function Ticker({ feed, now }: { feed: ActivityRow[]; now: number }) {
  return (
    <section className="fl-card">
      <h3 className="fl-card-h"><Icon name="history" size={15} /> Just went</h3>
      {feed.length === 0 ? (
        <p className="fl-empty">Nothing pulled yet. The 6 AM crew is still on their coffee.</p>
      ) : (
        <ul className="fl-feed">
          {feed.slice(0, 7).map((e) => (
            <li key={e.id}>
              <span className="fl-feed-time">{ago(e.created_at, now)}</span>
              <span className="fl-feed-msg">{e.message}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// --- your digs --------------------------------------------------------------

function Digs({ digs, now }: { digs: FleaSection['myDigs']; now: number }) {
  return (
    <section className="fl-card">
      <h3 className="fl-card-h"><Icon name="inbox" size={15} /> Your digs <span className="fl-card-count">{digs.length}</span></h3>
      {digs.length === 0 ? (
        <p className="fl-empty">You haven't pulled anything yet.</p>
      ) : (
        <ul className="fl-digs">
          {digs.map((d, i) => {
            const mult = d.paid > 0 ? d.trueMarket / d.paid : 0
            return (
              <li key={i}>
                <div className="fl-dig-name">{d.name}</div>
                <div className="fl-dig-meta">
                  <ConditionBadge cond={d.condition} />
                  <span className="fl-dig-paid">{fmtUsd(d.paid)} paid</span>
                  <span className="fl-dig-comps">~{fmtUsd(d.trueMarket)}</span>
                  <span
                    className={`fl-mult${mult >= 10 ? ' is-score' : mult >= 1 ? ' is-good' : ' is-bad'}`}
                    title="Comps ÷ what you paid"
                  >
                    {d.paid > 0 ? `${mult.toFixed(1)}×` : '—'}
                  </span>
                </div>
                <div className="fl-dig-when">{ago(d.at, now)}</div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

// --- the reveal -------------------------------------------------------------

function RevealModal({ r, onClose, fallbackFocus }: { r: Reveal; onClose: () => void; fallbackFocus?: () => HTMLElement | null }) {
  const { refreshState } = useStore()
  const ref = useRef<HTMLDivElement>(null)
  const close = () => { onClose(); refreshState() }
  useFocusTrap(true, ref, fallbackFocus)
  useEscape(true, close)
  const mult = r.binPrice > 0 ? r.trueMarket / r.binPrice : 0
  const isScore = mult >= 10
  const isFair = mult >= 1 && !isScore
  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div ref={ref} className={`fl-reveal${isScore ? ' is-score' : ''}`} role="dialog" aria-modal="true" aria-label={`You pulled ${r.name}`}>
        <div className="fl-reveal-tag">
          {isScore ? <><Icon name="flame" size={14} /> SCORE</> : isFair ? <><Icon name="handshake" size={14} /> Fair pull</> : <><Icon name="cart" size={14} /> Out of the bin</>}
        </div>

        <div className="fl-reveal-art">
          {r.cardId ? (
            <CardImg src={null} alt={r.name} className="fl-reveal-img" cardId={r.cardId} />
          ) : (
            <div className="fl-reveal-noart"><Icon name="layers" size={44} /></div>
          )}
        </div>

        <div className="fl-reveal-name">{r.name}</div>
        <div className="fl-reveal-cond">
          <ConditionBadge cond={r.condition} />
        </div>

        <div className="fl-reveal-nums">
          <div>
            <span>Paid</span>
            <b>{fmtUsd(r.paid)}</b>
          </div>
          <div>
            <span>Comps</span>
            <b>~{fmtUsd(r.trueMarket)}</b>
          </div>
          <div>
            <span>Multiple</span>
            <b className={isScore ? 'is-score' : isFair ? 'is-good' : 'is-bad'}>
              {r.paid > 0 ? `${mult.toFixed(1)}×` : '—'}
            </b>
          </div>
        </div>

        <p className="fl-reveal-note">
          {isScore
            ? `That card was worth ${Math.round(mult)}× the bin. Somebody was going to find it.`
            : isFair
              ? 'Pays for itself and then some — the bin was honest with you.'
              : mult >= 0.5
                ? 'Not a find. The bin was priced about right.'
                : 'You paid more than it is worth. That is what the bins are for.'}
        </p>

        <button
          type="button"
          className="fl-btn fl-btn-primary"
          onClick={close}
        >
          Back to the bins
        </button>
      </div>
    </div>
  )
}

// --- the view ---------------------------------------------------------------

export function FleaMarketView() {
  const { toast } = useStore()
  const [data, setData] = useState<FleaSection | null>(null)
  const [feed, setFeed] = useState<ActivityRow[]>([])
  const [err, setErr] = useState(false)
  const [digging, setDigging] = useState<number | null>(null)
  const [reveal, setReveal] = useState<Reveal | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const lastDigBtn = useRef<HTMLButtonElement | null>(null)

  const restoreFleaFocus = () => {
    const last = lastDigBtn.current
    if (last && last.isConnected && !last.disabled) { last.focus(); return last }
    const next = document.querySelector<HTMLElement>('.fl-bins .fl-dig:not(:disabled)')
    if (next) { next.focus(); return next }
    const root = document.querySelector<HTMLElement>('.fl-page')
    if (root) { root.tabIndex = -1; root.focus(); return root }
    return null
  }

  const load = () => {
    api
      .flea()
      .then((d) => {
        setData(d)
        setErr(false)
      })
      .catch(() => setErr(true))
    api
      .activity()
      .then((rows) => setFeed(rows.filter((r) => r.kind === 'flea')))
      .catch(() => {})
  }

  useEffect(() => {
    load()
  }, [])

  // The grounds clock is the tension — it has to actually move.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // The bins breathe: pickers drain them while you read the table.
  const anyLive = (data?.markets ?? []).some((m) => !m.expired)
  useEffect(() => {
    if (!anyLive) return
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [anyLive])

  const dig = async (bin: FleaBin, btn: HTMLButtonElement) => {
    lastDigBtn.current = btn
    setDigging(bin.id)
    try {
      const r = await api.fleaDig(bin.id)
      if (r.ok && r.card) {
        setReveal({ ...r.card, binPrice: bin.price })
      } else {
        toast(r.error ?? 'The bin is empty', 'bad')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Dig failed', 'bad')
    }
    setDigging(null)
    load()
  }

  const markets = data?.markets ?? []
  const side = feed.length > 0 || (data?.myDigs ?? []).length > 0

  // --- states: loading / failure / closed / live ---------------------------

  if (err && !data) {
    return (
      <div className="fl-page">
        <FleaHero />
        <EmptyState
          icon="alert"
          title="Couldn't reach the flea"
          text="The grounds feed didn't come back. Nothing was spent."
          action={<button type="button" className="fl-btn fl-btn-primary" onClick={load}>Try again</button>}
        />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="fl-page">
        <FleaHero />
        <div className="fl-loading" aria-hidden>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div className="fl-bin is-skeleton" key={i} />
          ))}
        </div>
      </div>
    )
  }

  // A market can be live on a weekday (it spawns over a weekend and runs to
  // Sunday night), so "is it the weekend" only decides the CLOSED message —
  // it must never hide grounds that are actually open.
  const closedNote = data.isWeekend ? (
    <EmptyState
      icon="cart"
      title="No grounds are open right now"
      text="Flea markets pop up weekend mornings. They don't announce themselves — keep an eye on the feed."
    />
  ) : (
    <EmptyState
      icon="cart"
      title="The flea grounds are closed — it's a weekday"
      text={`Markets spawn weekend mornings from ${data.openHour}:00 AM, and the 6 AM crew takes the good stuff first. Check the Calendar for what's live.`}
    />
  )

  if (markets.length === 0 && !side) return <div className="fl-page"><FleaHero />{closedNote}</div>

  return (
    <div className="fl-page">
      <FleaHero />
      {markets.map((m) => (
        <div key={m.id} className="fl-market">
          <GroundHead m={m} now={now} />
          <div className="fl-bins">
            {m.bins.map((b) => (
              <BinCard key={b.id} b={b} digging={digging} onDig={dig} />
            ))}
          </div>
        </div>
      ))}

      {markets.length === 0 && closedNote}

      {side && (
        <div className="fl-side">
          <Ticker feed={feed} now={now} />
          <Digs digs={data.myDigs ?? []} now={now} />
        </div>
      )}

      {reveal && <RevealModal r={reveal} onClose={() => setReveal(null)} fallbackFocus={restoreFleaFocus} />}
    </div>
  )
}
