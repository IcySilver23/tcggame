import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { gameDayMsFor } from '../lib/gameday'
import type { LendingDesk as LendingDeskData, PawnSection, PawnQuoteRow } from '../api'
import { useStore } from '../store'
import { CardImg, FirstUseTip, fmtUsd } from '../components'
import { EmptyState } from '../ui/components'
import { Icon } from '../ui/icons'

// ---------------------------------------------------------------------------
// THE GOLD EXCHANGE — a counter with a clock.
//
// The verb here is HOCK: cash now against a card you intend to get back. The
// screen's main object is the ticket in your pocket and the clock running on
// it; the quotes are the counter you walk up to after you know what a loan
// costs. Mechanics are untouched: same /api/pawn payload, same three actions
// (sell, hock, redeem), same case and history.
// ---------------------------------------------------------------------------

function daysLeft(dueAt: string, hours: 12 | 24 = 12): number {
  return Math.ceil((new Date(dueAt).getTime() - Date.now()) / gameDayMsFor(hours))
}

const dayLabel = (d: string) =>
  new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** A number too small to print must not print as nothing — a pawn shop runs on cents. */
const money = (n: number) => (n > 0 && n < 0.01 ? '<$0.01' : fmtUsd(n))

// --- the clock: one ticket per active loan ----------------------------------

function Ticket({
  l,
  days,
  rateDaily,
  busy,
  onRedeem,
}: {
  l: PawnSection['loans'][number]
  days: number
  rateDaily: number
  busy: boolean
  onRedeem: () => void
}) {
  const dl = daysLeft(l.due_at)
  const late = dl <= 0
  const soon = !late && dl <= 3
  // Term used up — the meter is how much of the 30 days you have already burned.
  const used = Math.max(0, Math.min(1, (days - Math.max(0, dl)) / days))
  const perDay = l.principal * rateDaily
  return (
    <article className={`pn-ticket${late ? ' is-late' : soon ? ' is-soon' : ''}`}>
      <div className="pn-ticket-stub" aria-hidden>
        <span className="pn-ticket-no">#{l.id}</span>
        <span className="pn-ticket-sep" />
        <span className="pn-ticket-date">{dayLabel(l.issued_at)}</span>
      </div>

      <div className="pn-ticket-body">
        <div className="pn-ticket-top">
          <b title={l.card}>{l.card}</b>
          <span className={`pn-clock${late ? ' is-late' : soon ? ' is-soon' : ''}`}>
            {late ? <><Icon name="alert" size={12} /> due now</> : `${dl}d left`}
          </span>
        </div>

        <div
          className="pn-meter"
          title={`${Math.round(used * 100)}% of the ${days}-day window used`}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(used * 100)}
          aria-label={`${Math.round(used * 100)}% of the loan window used`}
        >
          <i style={{ width: `${used * 100}%` }} />
        </div>

        <div className="pn-ticket-facts">
          <span>hocked <b>{fmtUsd(l.principal)}</b></span>
          <span className="pn-grow">
            interest <b>+{money(l.interest)}</b>
            <em>≈{money(perDay)}/day</em>
          </span>
          <span>payoff today <b className="pn-due">{fmtUsd(l.total)}</b></span>
          <span className="pn-dim">due {dayLabel(l.due_at)}</span>
        </div>
      </div>

      <div className="pn-ticket-act">
        <button type="button" className="pn-btn pn-btn-primary" disabled={busy} onClick={onRedeem} title="Pay principal plus interest — the card goes straight back in the binder">
          Redeem
        </button>
        <span className="pn-ticket-pay">{fmtUsd(l.total)}</span>
        {late && <span className="pn-ticket-warn">It's in the case — buy it back below</span>}
      </div>
    </article>
  )
}

// --- the view ---------------------------------------------------------------

export function PawnShopView() {
  const { toast, refreshState, openCard } = useStore()
  const [data, setData] = useState<PawnSection | null>(null)
  const [busy, setBusy] = useState(false)
  const [hockAmt, setHockAmt] = useState<Record<number, string>>({})
  const [filter, setFilter] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = (initial = false) => {
    if (initial) setLoadState('loading')
    api.pawn()
      .then((d) => { setData(d); setLoadState('ready') })
      .catch(() => { if (initial) setLoadState('error') })
  }
  useEffect(() => { load(true) }, [])

  const run = async (fn: () => Promise<{ ok: boolean; error?: string; paid?: number; principal?: number }>, okMsg: (r: { paid?: number; principal?: number }) => string) => {
    setBusy(true)
    try {
      const r = await fn()
      if (r.ok) { toast(okMsg(r), 'good'); refreshState(); load() } else toast(r.error ?? 'Rejected', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const terms = data?.terms
  const loans = data?.loans ?? []
  const quotes = data?.quotes ?? []
  const shelf = data?.shelf

  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return needle ? quotes.filter((q) => q.name.toLowerCase().includes(needle)) : quotes
  }, [quotes, filter])

  if (loadState === 'error') {
    return (
      <div className="pn-page">
        <EmptyState
          icon="alert"
          title="Couldn't load the pawn counter"
          text="The local server did not answer. Nothing was changed."
          action={<button type="button" className="pn-btn pn-btn-primary" onClick={() => load(true)}>Try again</button>}
        />
      </div>
    )
  }
  if (!data) {
    return (
      <div className="pn-page">
        <EmptyState icon="store" title="Opening the counter…" text="Reading today's buy list and your tickets." />
      </div>
    )
  }

  const owedToday = loans.reduce((a, l) => a + l.total, 0)
  const nextDue = loans.length > 0 ? Math.min(...loans.map((l) => daysLeft(l.due_at))) : 0

  return (
    <div className="pn-page">
      <section className="pn-hero">
        <div className="pn-hero-main">
          <span className="pn-kicker"><Icon name="store" size={13} /> The Gold Exchange · instant cash</span>
          <h1>Pawn Shop</h1>
          <p>Instant cash, no questions. Sell outright, or leave the card as collateral and walk out with a ticket.</p>
        </div>
        <div className="pn-hero-mark" aria-hidden><Icon name="coins" size={30} /></div>
      </section>

      {/* The shop sign — the four numbers every decision on this page is made against. */}
      {terms && (
        <div className="pn-terms" role="group" aria-label="Counter terms">
          <span className="pn-term"><b>{(terms.rateDaily * 100).toFixed(2)}%</b><em>per game-day</em></span>
          <span className="pn-term"><b>{terms.days}</b><em>game-days to pay</em></span>
          <span className="pn-term"><b>40%</b><em>of fire-sale, hocked</em></span>
          <span className="pn-term"><b>{terms.graceDays}</b><em>days grace, then default</em></span>
          <span className="pn-term"><b>{terms.shelfMarkup}×</b><em>if you default</em></span>
        </div>
      )}

      <FirstUseTip surface="pawn">
        <div className="pn-guide">
          <div className="pn-guide-head"><Icon name="info" size={14} /> The pawn math is honest — and rough</div>
          <ul className="pn-guide-list">
            <li><Icon name="banknote" size={14} /><span><b>Sell outright ≈ 30¢</b> — they value your card at <b>75% of a quick dump</b>, then offer <b>40% of that</b> — cash now</span></li>
            <li><Icon name="lock" size={14} /><span><b>Hock it instead</b> — leave the card in the case and walk out with a <b>30-game-day loan</b> at <b>0.75% a day, compounded</b></span></li>
            <li><Icon name="check-circle" size={14} /><span><b>Pay on time</b> — the ticket clears and the card comes home</span></li>
            <li><Icon name="clock" size={14} /><span><b>Miss the date</b> — it goes in the case at a <b>25% markup</b>, first come first served — you can buy your own card back like any stranger</span></li>
            <li><Icon name="layers" size={14} /><span><b>Bare is cheap</b> — an unsleeved card is valued under a protected one — the counter pays for how it is stored</span></li>
            <li><Icon name="book" size={14} /><span><b>Off the books</b> — the loan shows up nowhere on your net worth. Your conscience still knows</span></li>
          </ul>
        </div>
      </FirstUseTip>

      {/* --- THE CLOCK ---------------------------------------------------- */}
      <section className="pn-clockwall" aria-label="Your pawn tickets">
        <div className="pn-clockbar">
          <span className="pn-clockbar-ico" aria-hidden><Icon name={loans.length > 0 ? 'timer' : 'ticket'} size={22} /></span>
          <div className="pn-clockbar-txt">
            <b>{loans.length > 0 ? `${loans.length} ticket${loans.length === 1 ? '' : 's'} in your pocket` : 'No tickets in your pocket'}</b>
            <span className="pn-dim pn-sm">
              {loans.length > 0
                ? `${fmtUsd(data?.outstanding ?? 0)} borrowed · next due in ${nextDue}d · interest compounds every game-day`
                : 'Hock a card from the counter and the clock starts — 30 game-days to get it back.'}
            </span>
          </div>
          {loans.length > 0 && (
            <div className="pn-clockbar-owed">
              <span>owed today</span>
              <b>{fmtUsd(owedToday)}</b>
            </div>
          )}
        </div>

        {loans.length > 0 && (
          <div className="pn-tickets">
            {loans
              .slice()
              .sort((a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime())
              .map((l) => (
                <Ticket
                  key={l.id}
                  l={l}
                  days={terms?.days ?? 30}
                  rateDaily={terms?.rateDaily ?? 0.0075}
                  busy={busy}
                  onRedeem={() => run(() => api.pawnPayoff(l.id), (r) => `Redeemed for ${fmtUsd(r.paid ?? 0)} — card's back in the binder.`)}
                />
              ))}
          </div>
        )}
      </section>

      {/* --- THE COUNTER -------------------------------------------------- */}
      <section className="pn-panel pn-counter" aria-label="The counter">
        <div className="pn-sec-head pn-counter-head">
          <b className="pn-sec-title"><Icon name="store" size={16} /> The counter</b>
          <label className="pn-filter">
            <Icon name="search" size={15} />
            <input
              placeholder="Find a card to move…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              aria-label="Filter your cards"
            />
          </label>
          <span className="pn-sm pn-dim pn-count">
            {shown.length === quotes.length ? `${quotes.length} cards on the shelf` : `${shown.length} of ${quotes.length} cards`}
          </span>
        </div>

        <div className="pn-legend-row">
          <span className="pn-legend is-sell"><Icon name="banknote" size={14} /><span><b>Sell</b> — instant cash on the glass, gone forever · the cut is printed on every card</span></span>
          <span className="pn-legend is-hock"><Icon name="lock" size={14} /><span><b>Hock</b> — up to 40% of fire-sale, {terms?.days ?? 30} days, card comes home</span></span>
        </div>

        {shown.length === 0 ? (
          quotes.length === 0 ? (
            <EmptyState icon="store" title="Nothing in your collection to quote" text="Pull cards, win auctions, or hit the buylist — then walk in." />
          ) : (
            <EmptyState icon="search" title="No card by that name" text="The counter quotes everything you own — clear the search to see it all." />
          )
        ) : (
          <div className="pn-quotes">
            {shown.slice(0, 30).map((q: PawnQuoteRow) => {
              const sellPct = q.market > 0 ? Math.round((q.cashNow / q.market) * 100) : 0
              const hockPct = q.market > 0 ? Math.round((q.loanMax / q.market) * 100) : 0
              return (
                <div key={q.inventoryId} className="pn-quote">
                  <CardImg src={q.image} alt={q.name} className="pn-quote-img" cardId={q.cardId} />

                  <div className="pn-quote-name">
                    <button type="button" className="pn-card-link" onClick={() => openCard(q.cardId)} title={q.name}>{q.name}</button>
                    <span className="pn-dim pn-sm">
                      {q.condition}{q.gradedGrade ? ` · ${q.gradedGrade}` : ''} · mkt {fmtUsd(q.market)}
                    </span>
                  </div>

                  <div className="pn-quote-opts">
                    <button
                      type="button"
                      className="pn-opt pn-opt-sell"
                      disabled={busy}
                      title="Cash on the glass — the card leaves your collection for good"
                      onClick={() => run(() => api.pawnSell(q.inventoryId), (r) => `Sold for ${fmtUsd(r.paid ?? 0)} cash — no questions asked.`)}
                    >
                      <span className="pn-opt-label">Sell now</span>
                      <b>{fmtUsd(q.cashNow)}</b>
                      <em>{sellPct}% of market</em>
                    </button>

                    <div className="pn-opt pn-opt-hock">
                      <span className="pn-opt-label">Hock</span>
                      <div className="pn-hock-row">
                        <input
                          className="pn-input"
                          inputMode="decimal"
                          placeholder={String(Math.floor(q.loanMax))}
                          value={hockAmt[q.inventoryId] ?? ''}
                          aria-label={`Loan amount against ${q.name}`}
                          onChange={(e) => setHockAmt((h) => ({ ...h, [q.inventoryId]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="pn-btn pn-btn-primary pn-btn-sm"
                          disabled={busy}
                          title={`Leave the card as collateral for up to ${fmtUsd(q.loanMax)}`}
                          onClick={() => {
                            const amt = Number(hockAmt[q.inventoryId])
                            run(() => api.pawnHock(q.inventoryId, Number.isFinite(amt) && amt > 0 ? amt : undefined), (r) => `Hocked for ${fmtUsd(r.principal ?? 0)} — ${terms?.days ?? 30} days on the ticket.`)
                          }}
                        >
                          Take loan
                        </button>
                      </div>
                      <em>up to {fmtUsd(q.loanMax)} · {hockPct}% of market</em>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* --- THE CASE ----------------------------------------------------- */}
      {shelf && shelf.rows.length > 0 && (
        <section className="pn-panel pn-case" aria-label="The case">
          <div className="pn-sec-head pn-case-head">
            <b className="pn-sec-title"><Icon name="lock" size={16} /> The case</b>
            <span className="pn-sm pn-dim">
              defaulted tickets · {terms?.shelfMarkup ?? 1.25}× what was owed · first come, first served
              {shelf.mineCount > 0 && <> · <b className="pn-mine">{shelf.mineCount} of them are yours</b></>}
            </span>
          </div>
          <div className="pn-case-grid">
            {shelf.rows.map((r) => (
              <article key={r.id} className={`pn-case-item${r.mine ? ' is-mine' : ''}`}>
                <div className="pn-case-name">
                  <b title={r.name}>{r.name}</b>
                  {r.mine && <span className="pn-tag is-gold">yours</span>}
                </div>
                <div className="pn-case-figs">
                  <span className="pn-dim">mkt {fmtUsd(r.market)}</span>
                  <b>{fmtUsd(r.ask)}</b>
                </div>
                <button
                  type="button"
                  className="pn-btn pn-btn-primary pn-btn-sm"
                  disabled={busy}
                  title={r.mine ? 'Buy your own card back — the house always wins the vig' : 'Anyone can take it at this ask'}
                  onClick={() => run(() => api.pawnBuyBack(r.id), (r2) => `${r.mine ? 'Bought it back' : 'Bought it'} for ${fmtUsd(r2.paid ?? 0)} — out of the case and into the binder.`)}
                >
                  {r.mine ? 'Buy back' : 'Buy'}
                </button>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* --- HISTORY ------------------------------------------------------ */}
      {data && data.history.length > 0 && (
        <section className="pn-panel pn-history" aria-label="Ticket history">
          <button type="button" className="pn-history-head" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}>
            <b className="pn-sec-title"><Icon name="receipt" size={16} /> Ticket history</b>
            <span className="pn-dim pn-sm">
              {data.history.length} records · {showHistory ? 'hide' : 'show'}
              <Icon name={showHistory ? 'chevron-down' : 'chevron-right'} size={14} />
            </span>
          </button>
          {showHistory && (
            <div className="pn-history-rows">
              {data.history.slice(0, 20).map((h) => (
                <div key={h.id} className="pn-history-row">
                  <span className="pn-dim pn-when">{new Date(h.issued_at).toLocaleDateString()}</span>
                  <span className="pn-history-card">{h.card}</span>
                  <span className="pn-dim">{fmtUsd(h.principal)} hocked</span>
                  {h.status === 'repaid' && <span className="pn-ok">redeemed {fmtUsd(h.repaid_amount ?? h.total)}</span>}
                  {h.status === 'defaulted' && <span className="pn-bad">defaulted at {fmtUsd(h.total)}</span>}
                  {h.status === 'active' && <b>live · {fmtUsd(h.total)}</b>}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <LendingCounter />
    </div>
  )
}

// ---------------------------------------------------------------------------
// THE DESK — the same counter, from behind it. The town borrows against a
// card; you set the rate and either collect the interest or the collateral.
// ---------------------------------------------------------------------------

function money2(n: number) {
  return n > 0 && n < 0.01 ? '<$0.01' : fmtUsd(n)
}

function LendingCounter() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<LendingDeskData | null>(null)
  const [rate, setRate] = useState(0.004) // must be one of DESK_TERMS.rates
  const [busy, setBusy] = useState(false)

  const load = () => { api.lending().then(setData).catch(() => {}) }
  useEffect(() => { load() }, [])

  const write = async (offerId: number) => {
    setBusy(true)
    try {
      const r = await api.lend(offerId, rate)
      if (r.ok) {
        toast(`Ticket written for ${fmtUsd(r.principal ?? 0)} — due in ${data?.terms.days ?? 14} game-days.`, 'good')
        refreshState()
        load()
      } else toast(r.error ?? 'Rejected', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  if (!data) {
    return (
      <section className="pn-panel pn-desk" aria-label="Lending desk">
        <b className="pn-sec-title"><Icon name="banknote" size={16} /> The desk</b>
        <div className="pn-dim pn-sm">Reading the walk-in queue…</div>
      </section>
    )
  }

  const s = data.stats
  return (
    <section className="pn-panel pn-desk" aria-label="Lending desk">
      <div className="pn-desk-head">
        <div className="pn-desk-title">
          <b className="pn-sec-title"><Icon name="banknote" size={16} /> The desk — lend against collateral</b>
          <div className="pn-dim pn-sm">
            {data.terms.days} game-days · up to {Math.round(data.terms.maxLtv * 100)}% of market · plain daily interest on what you lend
          </div>
        </div>
        <div className="pn-desk-stats" role="group" aria-label="Lending statistics">
          <span>lent out <b>{fmtUsd(s.lentOut)}</b></span>
          <span>interest earned <b>{fmtUsd(s.interestEarned)}</b></span>
          <span>collateral <b>{fmtUsd(s.collateralValue)}</b></span>
          <span>defaults <b>{s.defaulted}</b>{s.defaultRate != null && <em className="pn-dim"> ({Math.round(s.defaultRate * 100)}%)</em>}</span>
        </div>
      </div>

      {data.offers.length === 0 ? (
        <div className="pn-dim pn-sm pn-desk-empty">
          Nobody is at the desk right now. Walk-ins arrive on the game-day roll — a borrower with a card worth lending against.
        </div>
      ) : (
        <div className="pn-desk-offers">
          <div className="pn-rate-row">
            <span className="pn-sm pn-dim">Your rate</span>
            <div className="pn-rates" role="group" aria-label="Your daily lending rate">
              {data.terms.rates.map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`pn-rate${Math.abs(rate - r) < 1e-9 ? ' is-on' : ''}`}
                  onClick={() => setRate(r)}
                  aria-pressed={Math.abs(rate - r) < 1e-9}
                  title="The rate you charge per game-day. Higher rates pay more and get walked away from more often."
                >
                  {(r * 100).toFixed(2)}%/day
                </button>
              ))}
            </div>
          </div>

          <div className="pn-offers">
            {data.offers.map((o) => {
              const interest = o.interest[String(rate)] ?? 0
              return (
                <div key={o.id} className="pn-offer-row">
                  <span className="pn-offer-main">
                    <b className="pn-sm">{o.card}</b>
                    <span className="pn-dim pn-sm"> · {o.borrower} · {o.condition} · mkt {money2(o.market)}</span>
                  </span>
                  <span className="pn-sm">asks <b>{money2(o.ask)}</b></span>
                  <span className="pn-sm pn-dim">returns {money2(o.ask + interest)} in {data.terms.days}d</span>
                  <button type="button" className="pn-btn pn-btn-primary pn-btn-sm" disabled={busy} onClick={() => write(o.id)} title="Cash leaves the till now; the card is theirs until the loan is not repaid">
                    Write ticket
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {data.loans.length > 0 && (
        <div className="pn-street">
          <b className="pn-sm">Tickets in the street</b>
          <div className="pn-street-rows">
            {data.loans.map((l) => (
              <div key={l.id} className="pn-loan-row">
                <span className="pn-offer-main">
                  <b className="pn-sm">{l.card}</b>
                  <span className="pn-dim pn-sm"> · {l.borrower} · {(l.rate_daily * 100).toFixed(2)}%/day</span>
                </span>
                <span className="pn-sm">owed <b>{money2(l.payoff)}</b></span>
                <span className="pn-sm pn-dim">mkt {money2(l.worth)}{l.worth < l.payoff ? ' — underwater' : ''}</span>
                <span className={`pn-sm ${l.daysLeft <= 2 ? 'pn-bad' : 'pn-dim'}`}>{l.daysLeft}d left</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {data.history.length > 0 && (
        <div className="pn-dim pn-sm pn-desk-note">
          Last {data.history.length}: {data.history.filter((h) => h.status === 'repaid').length} repaid,{' '}
          {data.history.filter((h) => h.status === 'defaulted').length} defaulted
          {s.defaultedValue > 0 && <> · collateral kept, worth {money2(s.defaultedValue)} today</>}.
        </div>
      )}
    </section>
  )
}
