import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { YardCard, YardOfferResult, YardPickResult, YardSaleRow, YardSection, YardBoxResult } from '../api'
import { useStore } from '../store'
import { CardImg, FirstUseTip, fmtUsd } from '../components'
import { EmptyState, useEscape, useFocusTrap } from '../ui/components'
import { Icon } from '../ui/icons'

// ---------------------------------------------------------------------------
// YARD SALES — read the table.
//
// Sibling to the Flea Market (same in-person-bargain DNA) but the opposite
// verb: the flea charges one flat price and you dig; here every pile has its
// own vibes-priced ask and a one-line peek that is the only data you get.
// Mechanics are untouched: same /api/yard payload, same rigidity/counter math
// on the server, same weekend window, same mystery box.
// ---------------------------------------------------------------------------

type Say = { kind: 'counter' | 'nah'; amount?: number; text: string }

/** `4h 12m` / `12m 03s` — the window clock. It has to actually move. */
function until(target: string, now: number): { text: string; soon: boolean; done: boolean } {
  const ms = new Date(target).getTime() - now
  if (ms <= 0) return { text: 'packed up', soon: false, done: true }
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  if (h > 0) return { text: `${h}h ${String(m).padStart(2, '0')}m left`, soon: false, done: false }
  return { text: `${m}m ${String(s).padStart(2, '0')}s left`, soon: true, done: false }
}

// --- one pile on the table --------------------------------------------------

function Pile({
  c,
  expired,
  busy,
  offer,
  say,
  setOffer,
  onOffer,
  onBuy,
}: {
  c: YardCard
  expired: boolean
  busy: boolean
  offer: string
  say: Say | undefined
  setOffer: (v: string) => void
  onOffer: (rowId: number, amount: number) => void
  onBuy: (rowId: number) => void
}) {
  const myOffer = Number(offer) || 0
  return (
    <article className="yd-pile">
      {/* The peek IS the data — no name, no image, no market column. */}
      <p className="yd-peek">{c.peek}</p>

      <div className="yd-tag" aria-label={`${c.qty > 1 ? `Stack of ${c.qty} cards, ` : ''}${c.condition} condition, asking ${fmtUsd(c.ask)}`}>
        <span className="yd-tag-cond">{c.condition}{c.qty > 1 ? ` ×${c.qty}` : ''}</span>
        <b className="yd-tag-ask">{fmtUsd(c.ask)}</b>
      </div>

      {say && (
        <div className={`yd-say ${say.kind === 'counter' ? 'is-counter' : 'is-nah'}`}>
          {say.kind === 'counter' ? (
            <>“Best I'll do is <b>{fmtUsd(say.amount ?? 0)}</b>.”</>
          ) : (
            <>{say.text}</>
          )}
        </div>
      )}

      <div className="yd-haggle">
        <input
          className="yd-offer-in"
          inputMode="decimal"
          placeholder={`offer ${Math.max(1, Math.round(c.ask * 0.7))}`}
          value={offer}
          disabled={expired || busy}
          aria-label={`Your offer on this pile (asking ${fmtUsd(c.ask)})`}
          onChange={(e) => setOffer(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && myOffer > 0) onOffer(c.id, myOffer) }}
        />
        <button
          type="button"
          className="yd-btn yd-btn-blue"
          disabled={expired || busy || myOffer <= 0}
          title="Talk them down — they counter twice at most, then they wave you off"
          onClick={() => onOffer(c.id, myOffer)}
        >
          Offer
        </button>
        <button
          type="button"
          className="yd-btn yd-btn-sticker"
          disabled={expired || busy}
          title="Pay the sticker — no haggling, nobody gets sore"
          onClick={() => onBuy(c.id)}
        >
          {fmtUsd(c.ask)} sticker
        </button>
      </div>

      {say?.kind === 'counter' && say.amount != null && (
        <button type="button" className="yd-take" disabled={expired || busy} onClick={() => onOffer(c.id, say.amount!)}>
          Take {fmtUsd(say.amount)}
        </button>
      )}
    </article>
  )
}

// --- one driveway -----------------------------------------------------------

function Driveway({
  s,
  now,
  busy,
  offers,
  says,
  setOffer,
  onOffer,
  onBuy,
  onBox,
}: {
  s: YardSaleRow
  now: number
  busy: boolean
  offers: Record<number, string>
  says: Record<number, Say>
  setOffer: (rowId: number, v: string) => void
  onOffer: (rowId: number, amount: number) => void
  onBuy: (rowId: number, saleId: number) => void
  onBox: (saleId: number) => void
}) {
  const left = until(s.closesAt, now)
  const expired = s.expired || left.done
  const counters = s.sellerCounters

  return (
    <section className={`yd-drive${expired ? ' is-done' : ''}`} data-sale={s.id} aria-label={`${s.seller}, ${s.neighborhood}`}>
      <header className="yd-head">
        <div className="yd-head-main">
          <div className="yd-seller"><Icon name="tent" size={16} /> {s.seller}</div>
          <div className="yd-hood">
            {s.neighborhood} · {s.table.length} pile{s.table.length === 1 ? '' : 's'} on the table
          </div>
        </div>

        <div className="yd-haggle-state" title="Sellers counter twice at most — after that they sour">
          <Icon name={counters === 0 ? 'users' : 'messages'} size={13} />
          {counters === 0 ? 'fresh — nobody has haggled yet' : `${counters}/2 counters used`}
        </div>

        <div className="yd-clock" data-soon={left.soon || undefined}>
          <span className="yd-clock-num">{left.text}</span>
          <span className="yd-clock-lbl">{left.done ? 'the table is in the garage' : 'until they bring it in'}</span>
        </div>
      </header>

      {s.table.length === 0 ? (
        <p className="yd-bare"><Icon name="eye" size={15} /> The table's bare — somebody read it before you.</p>
      ) : (
        <div className="yd-table">
          {s.table.map((c) => (
            <Pile
              key={c.id}
              c={c}
              expired={expired}
              busy={busy}
              offer={offers[c.id] ?? ''}
              say={says[c.id]}
              setOffer={(v) => setOffer(c.id, v)}
              onOffer={onOffer}
              onBuy={(id) => onBuy(id, s.id)}
            />
          ))}
        </div>
      )}

      {s.boxAsk != null && !s.boxTaken && !expired && (
        <div className="yd-box">
          <div className="yd-box-art" aria-hidden><Icon name="package" size={24} /></div>
          <div className="yd-box-txt">
            <b>Mystery box in the garage</b>
            <span className="yd-dim yd-sm">{s.boxCount} cards, taped shut, no peek — {fmtUsd(s.boxAsk)} takes it</span>
          </div>
          <button type="button" className="yd-btn yd-btn-primary" disabled={busy} onClick={() => onBox(s.id)}>
            Take the box — {fmtUsd(s.boxAsk)}
          </button>
        </div>
      )}
      {s.boxTaken && <p className="yd-boxgone yd-dim yd-sm"><Icon name="package" size={14} /> the box went home with somebody.</p>}
    </section>
  )
}

// --- the view ---------------------------------------------------------------

export function YardSalesView() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<YardSection | null>(null)
  const [err, setErr] = useState(false)
  const [busy, setBusy] = useState(false)
  const [offers, setOffers] = useState<Record<number, string>>({})
  const [says, setSays] = useState<Record<number, Say>>({})
  const [reveal, setReveal] = useState<YardBoxResult | null>(null)
  // A table buy used to end in a toast, which is not an answer to "what did I
  // just carry home?" — this is the card, its condition, and what it is worth.
  const [pick, setPick] = useState<YardPickResult | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const pickRef = useRef<HTMLDivElement>(null)
  const revealRef = useRef<HTMLDivElement>(null)
  const lastDriveRef = useRef<number | null>(null)
  const revealOpen = !!(reveal && reveal.ok && reveal.cards)
  const restoreYardFocus = () => {
    // The bought pile is gone after the reload, so focus a pile still on the
    // same driveway (never the first button at the top of the page).
    const drive = lastDriveRef.current != null
      ? document.querySelector<HTMLElement>(`.yd-drive[data-sale="${lastDriveRef.current}"]`)
      : null
    const next = (drive ?? document).querySelector<HTMLElement>(
      '.yd-btn-sticker:not(:disabled), .yd-box button.yd-btn:not(:disabled), .yd-take:not(:disabled)',
    )
    if (next) { next.focus({ preventScroll: true }); return next }
    const root = document.querySelector<HTMLElement>('.yd-page')
    if (root) { root.tabIndex = -1; root.focus({ preventScroll: true }); return root }
    return null
  }
  useFocusTrap(!!pick, pickRef, restoreYardFocus)
  useFocusTrap(revealOpen, revealRef, restoreYardFocus)
  useEscape(!!pick, () => setPick(null))
  useEscape(revealOpen, () => setReveal(null))

  const load = () => {
    api.yard().then((d) => { setData(d); setErr(false) }).catch(() => setErr(true))
  }
  useEffect(() => { load() }, [])

  // The window is the tension — the clock has to actually move.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const run = async (fn: () => Promise<any>, okMsg: (r: any) => string) => {
    setBusy(true)
    try {
      const r = await fn()
      if (r.ok === false) { toast(r.error ?? 'Rejected', 'bad'); return r }
      const msg = okMsg(r)
      if (msg) toast(msg, 'good')
      refreshState()
      load()
      return r
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'bad')
      return null
    } finally {
      setBusy(false)
    }
  }

  /** Offer → accept, counter, or a door shut in your face. All three are talk. */
  const offer = async (rowId: number, amt: number, saleId: number) => {
    lastDriveRef.current = saleId
    const r = (await run(
      () => api.yardOffer(rowId, amt),
      (res) => (res.accepted ? `Sold — ${res.card} for ${fmtUsd(res.paid ?? 0)}.` : ''),
    )) as YardOfferResult | null
    if (!r || r.ok === false) return
    if (r.accepted) {
      setSays((s) => { const n = { ...s }; delete n[rowId]; return n })
      setOffers((o) => ({ ...o, [rowId]: '' }))
      setPick(r)
      return
    }
    setSays((s) => ({
      ...s,
      [rowId]: r.counter
        ? { kind: 'counter', amount: r.counter, text: r.message ?? '' }
        : { kind: 'nah', text: r.message ?? "“Nah, I know what I've got.”" },
    }))
    if (!r.counter) toast(r.message ?? 'They passed.', 'info')
  }

  const buy = async (rowId: number, saleId: number) => {
    // No toast: the reveal is the receipt.
    lastDriveRef.current = saleId
    const r = (await run(() => api.yardBuy(rowId), () => '')) as YardPickResult | null
    if (r && r.ok) setPick(r)
  }

  const openBox = (s: YardSaleRow) => {
    lastDriveRef.current = s.id
    return run(() => api.yardBox(s.id), () => 'Box paid — tear it open.').then((r: any) => {
      if (r && r.ok && r.cards) setReveal(r)
    })
  }

  // --- states: failure / loading / closed ----------------------------------

  if (err && !data) {
    return (
      <div className="yd-page">
        <EmptyState
          icon="alert"
          title="Couldn't reach the street"
          text="The driveway feed didn't come back. Nothing was spent."
          action={<button type="button" className="yd-btn yd-btn-primary" onClick={load}>Try again</button>}
        />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="yd-page">
        <div className="yd-loading" aria-hidden>
          {[0, 1, 2, 3, 4, 5].map((i) => <div className="yd-pile is-skeleton" key={i} />)}
        </div>
      </div>
    )
  }

  const sales = data.sales

  return (
    <div className="yd-page">
      <section className="yd-hero">
        <div className="yd-hero-main">
          <span className="yd-kicker"><Icon name="tent" size={13} /> Weekend driveways · read the table</span>
          <h1>Yard Sales</h1>
          <p>Saturday-morning driveways. Nobody prices from a database — read the table, make an offer, and grab it before somebody else does.</p>
        </div>
        <div className="yd-hero-mark" aria-hidden><Icon name="pin" size={30} /></div>
      </section>

      <FirstUseTip surface="yard">
        <div className="yd-guide">
          <div className="yd-guide-head"><Icon name="eye" size={14} /> The peek is the whole game</div>
          <ul className="yd-guide-list">
            <li><Icon name="book" size={14} /><span><b>Read the peek</b> — a rough read on what is on top of each pile — no names, no prices to check against</span></li>
            <li><Icon name="layers" size={14} /><span><b>Some piles are stacks</b> — the tag marks <b>×2 or more</b> when you carry home several copies</span></li>
            <li><Icon name="sparkles" size={14} /><span><b>Vibes pricing</b> — most households guess wildly: some piles are <b>4× over</b>, a few are <b>near-giveaways</b>, 1 in 8 prices it right</span></li>
            <li><Icon name="messages" size={14} /><span><b>Haggle carefully</b> — they counter <b>twice at most</b>, then they sour — pay the sticker to stay friendly</span></li>
            <li><Icon name="package" size={14} /><span><b>The box</b> — some garages run a <b>mystery box</b>: flat price, contents unknown until you pay</span></li>
            <li><Icon name="clock" size={14} /><span><b>Weekends only</b> — windows last hours — <b>by Sunday evening the driveways are bare</b></span></li>
          </ul>
        </div>
      </FirstUseTip>

      {data && !data.isWeekend && sales.length > 0 && (
        <div className="yd-note yd-dim yd-sm">
          It's a weekday — only the stray driveway is out. Real volume comes Saturday and Sunday morning.
        </div>
      )}

      {sales.length === 0 ? (
        <EmptyState
          icon="tent"
          title={data.isWeekend ? 'No driveways out right now' : "The street is quiet — it's a weekday"}
          text={
            data.isWeekend
              ? 'Card tables go up in the morning. Check the Calendar for what else is on this weekend.'
              : 'Real volume comes Saturday and Sunday morning — only the stray driveway is out midweek.'
          }
        />
      ) : (
        sales.map((s) => (
          <Driveway
            key={s.id}
            s={s}
            now={now}
            busy={busy}
            offers={offers}
            says={says}
            setOffer={(rowId, v) => setOffers((o) => ({ ...o, [rowId]: v }))}
            onOffer={(rowId, amt) => void offer(rowId, amt, s.id)}
            onBuy={buy}
            onBox={(saleId) => void openBox(sales.find((x) => x.id === saleId) ?? s)}
          />
        ))
      )}

      {pick && (
        <div className="yd-reveal-back" onClick={() => setPick(null)}>
          <div ref={pickRef} className="yd-reveal" role="dialog" aria-modal="true" aria-label="What you carried home" onClick={(e) => e.stopPropagation()}>
            <div className="yd-reveal-head">
              <b><Icon name="tent" size={17} /> What you carried home</b>
              <button type="button" className="yd-btn yd-btn-ghost yd-btn-sm" onClick={() => setPick(null)}>close</button>
            </div>
            <div className="yd-pick">
              <CardImg src={null} alt={pick.card ?? 'the pile'} cardId={pick.cardId} className="yd-pick-art" />
              <div className="yd-pick-info">
                <b>{pick.card}</b>
                <span className="yd-dim yd-sm">
                  {pick.condition}{pick.qty && pick.qty > 1 ? ` ×${pick.qty}` : ''} · off a driveway table
                </span>
                <span className="yd-dim yd-sm">Paid at the sticker, no haggling.</span>
              </div>
            </div>
            <div className="yd-reveal-tally">
              <span>paid <b>{fmtUsd(pick.paid ?? 0)}</b></span>
              <span>worth <b>{fmtUsd(pick.value ?? 0)}</b></span>
              <span className={(pick.value ?? 0) >= (pick.paid ?? 0) ? 'yd-good' : 'yd-bad'}>
                {(pick.value ?? 0) >= (pick.paid ?? 0) ? '+' : '−'}
                {fmtUsd(Math.abs((pick.value ?? 0) - (pick.paid ?? 0)))}
                {(pick.value ?? 0) >= (pick.paid ?? 0) ? ' under market' : ' over market'}
              </span>
            </div>
            <div className="yd-dim yd-sm">It's in your binder now — acquired at a yard sale.</div>
          </div>
        </div>
      )}

      {reveal && reveal.ok && reveal.cards && (
        <div className="yd-reveal-back" onClick={() => setReveal(null)}>
          <div ref={revealRef} className="yd-reveal" role="dialog" aria-modal="true" aria-label="The box, torn open" onClick={(e) => e.stopPropagation()}>
            <div className="yd-reveal-head">
              <b><Icon name="package" size={17} /> The box, torn open</b>
              <button type="button" className="yd-btn yd-btn-ghost yd-btn-sm" onClick={() => setReveal(null)}>close</button>
            </div>
            <div className="yd-reveal-tally">
              <span>paid <b>{fmtUsd(reveal.paid ?? 0)}</b></span>
              <span>
                worth <b>{fmtUsd(reveal.trueTotal ?? 0)}</b>
              </span>
              <span className={(reveal.trueTotal ?? 0) >= (reveal.paid ?? 0) ? 'yd-good' : 'yd-bad'}>
                {(reveal.trueTotal ?? 0) >= (reveal.paid ?? 0) ? '+' : '−'}
                {fmtUsd(Math.abs((reveal.trueTotal ?? 0) - (reveal.paid ?? 0)))}
                {(reveal.trueTotal ?? 0) >= (reveal.paid ?? 0) ? ' under' : ' over'}
              </span>
            </div>
            <ul className="yd-reveal-list">
              {reveal.cards.slice().sort((a, b) => b.value - a.value).map((c, i) => (
                <li key={i}>
                  <b>{c.name}</b>
                  <span className="yd-dim">{c.condition}{c.qty > 1 ? ` ×${c.qty}` : ''}</span>
                  <b className="yd-reveal-val">{fmtUsd(c.value)}</b>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}
