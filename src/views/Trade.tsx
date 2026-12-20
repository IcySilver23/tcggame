import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import type { TradeHistoryRow, TradeOfferRow, TradeReply, TraderRow } from '../api'
import { useStore } from '../store'
import { CardImg, fmtUsd } from '../components'
import { Button, EmptyState, Tabs, type TabItem } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { variantTag } from '../variant-label'

// ---------------------------------------------------------------------------
// Trading Post — negotiate with collectors.
//
// Three jobs, three modes: the offers on the table (incoming approaches and
// counters to your proposals), the traders you can walk up to, and the ledger
// of how you've done against each of them.
//
// The old screen stacked all three as one column and rendered the ledger as a
// five-column table (Trader · Trades · Lifetime EV · Avg / trade · Took their
// offers) that simply ran off the right edge — the "Avg / trade" column was
// clipped mid-number. The haggling slider also shared a line with its two
// labels, which at this width squeezed the track to nothing. Rows and a mode
// bar fix both without touching the negotiation maths. Phase 5 rebuilds the
// table, roster and ledger with the shared design system and Lucide icons.
// ---------------------------------------------------------------------------

/** Trader avatars are stored as emoji; render their meaning as a typed icon. */
const AVATAR_ICON: Record<string, IconName> = {
  '🏆': 'trophy',
  '📑': 'book',
  '📈': 'trending',
  '✨': 'sparkles',
  '🕰️': 'clock',
  '💰': 'banknote',
}

export function TraderAvatar({ avatar, size = 'md' }: { avatar: string | null | undefined; size?: 'sm' | 'md' | 'lg' }) {
  const icon = (avatar && AVATAR_ICON[avatar]) || 'user'
  return (
    <span className={`tr-avatar tr-avatar-${size}`} aria-hidden>
      <Icon name={icon} size={size === 'sm' ? 16 : size === 'lg' ? 24 : 19} />
    </span>
  )
}

/** Lifetime value won/lost trading with this NPC, colored. */
function EvCell({ v, per }: { v: number; per?: number }) {
  const tone = v > 0.5 ? 'win' : v < -0.5 ? 'loss' : 'even'
  return (
    <span className={`tr-ev is-${tone}`}>
      {v >= 0 ? '+' : '−'}{fmtUsd(Math.abs(v))}{per !== undefined && <span className="tr-ev-per"> /trade</span>}
      <span className="tr-ev-badge">{v > 0.5 ? 'WIN' : v < -0.5 ? 'LOSS' : 'EVEN'}</span>
    </span>
  )
}

export const ARCH_LABEL: Record<string, string> = {
  grail_hunter: 'Grail Hunter',
  set_builder: 'Set Builder',
  flipper: 'Flipper',
  holo_hoarder: 'Holo Hoarder',
  vintage_purist: 'Vintage Purist',
  deal_seeker: 'Deal Seeker',
}

// Stance chips: warm → neutral → cold, matching the badge palette.
const STANCE_TONE: Record<string, 'good' | 'flat' | 'warn' | 'bad'> = {
  Trusted: 'good',
  Friendly: 'good',
  Neutral: 'flat',
  Wary: 'warn',
  Hostile: 'bad',
}
const REP_SUMMARY: Record<string, string> = {
  Trusted: 'Best prices, soft counters, they seek you out',
  Friendly: 'Better prices, they initiate often',
  Neutral: 'Standard treatment',
  Wary: 'Lowball offers, harder counters',
  Hostile: 'Bitter prices, rarely approaches, may refuse outright',
}

export function StanceChip({ stance, rep }: { stance: string; rep: number }) {
  const sign = rep > 0 ? '+' : ''
  return (
    <span
      className={`tr-stance tr-stance-${STANCE_TONE[stance] ?? 'flat'}`}
      title={REP_SUMMARY[stance] ?? ''}
    >
      {stance} {sign}{rep.toFixed(1)}
    </span>
  )
}

function CardChip({ cardId, name, image, value, condition }: { cardId?: string; name: string; image: string | null; value: number; condition?: string }) {
  return (
    <div className="tr-cardchip">
      <CardImg src={image} alt={name} cardId={cardId} className="tr-cardchip-art" />
      <div className="tr-cardchip-main">
        <b title={name}>{name}</b>
        <span>{condition ? `${condition} · ` : ''}<em>{fmtUsd(value)}</em></span>
      </div>
    </div>
  )
}

/**
 * Fairness math, in the open. Counters: the game caps any counter ask so
 * accepting always lands you at ≥ ~90% of your card's real market value
 * (lineup + net cash). Incoming offers: no guarantee — it's the trader's
 * opening gambit, and the block just shows the arithmetic honestly.
 */
function CounterFairness({ lineupValue, yourValue, netCash, variant = 'counter' }: { lineupValue: number; yourValue: number; netCash: number; variant?: 'counter' | 'incoming' }) {
  if (yourValue <= 0) return null
  const landed = (lineupValue + netCash) / yourValue
  const pct = Math.round(landed * 100)
  const tone = landed >= 0.9 ? 'good' : landed >= 0.8 ? 'warn' : 'bad'
  return (
    <div className={`tr-fair is-${tone}`}>
      <div className="tr-fair-head"><Icon name="scale" size={14} /> Why this number</div>
      <div className="tr-fair-math">
        Their cards at market: <b className="is-gold">${lineupValue.toFixed(2)}</b> · your card at market: ${yourValue.toFixed(2)} ·{' '}
        {netCash > 0 ? <>they add <b className="is-up">${netCash.toFixed(2)}</b></> : netCash < 0 ? <>you add ${(-netCash).toFixed(2)}</> : 'no cash moves'}
      </div>
      <div className="tr-fair-meter">
        <div
          className="tr-meter-track"
          role="progressbar"
          aria-label="Share of your card's market value"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(100, Math.max(0, pct))}
          aria-valuetext={`${pct}% of your card's market value`}
        >
          <span className="tr-meter-fill" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
        </div>
        <b className="tr-fair-pct">{pct}%</b>
      </div>
      <div className="tr-fair-note">
        {variant === 'counter' ? (
          landed >= 0.9 ? (
            <>Accepting lands you at <b>{pct}%</b> of your card's market value — counters are capped so you never dip below ~90%.</>
          ) : (
            <>Accepting lands you at <b>{pct}%</b> of your card's market value — that's below the ~90% fairness cap, so this trader is squeezing you.</>
          )
        ) : landed > 1.05 ? (
          <>They're offering <b>{pct}%</b> of your card's market value — they want this card badly. Take the money.</>
        ) : landed >= 0.9 ? (
          <>A fair opening number — <b>{pct}%</b> of your card's market value across cards and cash.</>
        ) : (
          <>A lowball at <b>{pct}%</b> of your card's market value — traders open cheap hoping you don't check the math. No guarantee here; counter by proposing your card back to them.</>
        )}
      </div>
    </div>
  )
}

function OfferDelta({ total, anchor }: { total: number; anchor: number }) {
  if (anchor <= 0) return null
  const delta = total / anchor - 1
  const label = delta > 0.1 ? 'OVERPAY' : delta > -0.1 ? 'FAIR' : 'LOWBALL'
  // Trade semantics, not price semantics: an OVERPAY is a windfall for you
  // (green), a LOWBALL shortchanges you (red) — so both map opposite to the
  // app's price-oriented below/above palette.
  const tone = delta > 0.1 ? 'win' : delta > -0.1 ? 'flat' : 'loss'
  return (
    <span className={`tr-delta is-${tone}`}>
      {label} {delta >= 0 ? '+' : ''}{(delta * 100).toFixed(0)}%
    </span>
  )
}

/**
 * Live haggle slider on any pending thread. On counters it's clamped at the
 * bottom by the fairness floor (the 90%-of-fair guarantee the scale block
 * explains — dragging below it is impossible). On incoming offers it starts
 * at the current sweetener and asks for more — the trader's patience decides
 * concede or walk. The patience ceiling is deliberately NOT shown: push and
 * find out.
 */
function HaggleBar({ offer, onChanged }: { offer: TradeOfferRow; onChanged: () => void }) {
  const { toast, refreshState } = useStore()
  const h = offer.haggle
  const [val, setVal] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => setVal(null), [h?.current])
  const showTutorial = useStore((s) => (s.state ? !s.state.haggledOnce : false))
  if (!h) return null
  const v = Math.round((val ?? h.current) * 100) / 100
  const floor = h.min
  const ceil = Math.max(h.current + 12, floor + 15)
  const lineup = offer.their_cards.reduce((a, c) => a + c.value, 0)
  const yourV = offer.your_items.reduce((a, i) => a + i.value, 0)
  const pct = yourV > 0 ? Math.round(((lineup + v) / yourV) * 100) : 100
  const showFloorPct = !h.incoming
  const pctFloor = yourV > 0 ? Math.round(((lineup + floor) / yourV) * 100) : 100
  const tone = pct >= 90 ? 'good' : pct >= 80 ? 'warn' : 'bad'
  const go = async () => {
    setBusy(true)
    try {
      const res = await api.tradeHaggle(offer.id, v)
      if (res.result === 'accepted') {
        toast('Haggle accepted — deal done', 'good')
        refreshState()
        onChanged()
      } else if (res.result === 'countered') {
        setMsg(res.reply ?? null)
        toast('They came back with another number', 'good')
        onChanged()
      } else if (res.result === 'walked') {
        toast('They walked — thread closed', 'bad')
        onChanged()
      } else if (res.error) toast(res.error, 'bad')
    } finally {
      setBusy(false)
    }
  }
  // One-time negotiation tutorial: server flips `haggledOnce` on the first
  // real haggle attempt, so this block shows until the mechanics have been
  // exercised once (any outcome — even a walk teaches the lesson).
  return (
    <div className="tr-haggle">
      {showTutorial && (
        <div className="tr-haggle-tut">
          <b><Icon name="handshake" size={14} /> First time haggling?</b> Drag to name your cash number — <b className="is-up">green</b> means they pay you, red means you add.
          Every trader has their own patience: a polite ask gets a counter-offer back (<i>"Best I can do is…"</i>),
          but push too hard and they'll <b>walk away for good</b>, taking the deal with them — and word gets around.
          {showFloorPct && <> The slider's bottom stop is a hard fairness floor: the game never lets a counter dip below <b>90%</b> of your card's worth.</>}
        </div>
      )}
      {/* Label and number on one line, track on its own — sharing a row squeezed
          the slider to nothing at this width. */}
      <div className="tr-haggle-row">
        <span className="tr-haggle-lbl"><Icon name="handshake" size={14} /> Haggle cash</span>
        <b>
          {v > 0 ? <>they pay <span className="is-up">{fmtUsd(v)}</span></> : v < 0 ? <>you add {fmtUsd(-v)}</> : 'no cash'}
        </b>
      </div>
      <input
        type="range"
        className="tr-range"
        aria-label="Haggle cash"
        aria-valuetext={v > 0
          ? `They pay ${fmtUsd(v)} — ${pct}% of your card's worth`
          : v < 0
            ? `You add ${fmtUsd(-v)} — ${pct}% of your card's worth`
            : `No cash moves — ${pct}% of your card's worth`}
        min={floor}
        max={ceil}
        step={0.05}
        value={v}
        disabled={busy}
        onChange={(e) => setVal(Number(e.target.value))}
      />
      <div className="tr-haggle-foot">
        <span>
          Lands at <b className={`is-${tone}`}>{pct}%</b> of your card's worth
          {showFloorPct && <> · floor {pctFloor}%</>}
        </span>
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          disabled={busy || v === h.current}
          onClick={go}
        >
          {/* Zero on an incoming offer used to print "Ask for $0.00" — with no
              number named, the button is simply taking their offer. */}
          {busy ? 'Haggling…'
            : h.incoming
              ? (v > 0 ? `Ask for ${fmtUsd(v)}` : v < 0 ? `Ask to add ${fmtUsd(-v)}` : 'Take their offer')
              : (v > 0 ? `Ask ${fmtUsd(v)}` : v < 0 ? `Ask to add ${fmtUsd(-v)}` : 'Accept as-is')}
        </Button>
      </div>
      {msg && <div className="tr-haggle-msg">{msg}</div>}
    </div>
  )
}

/** One offer on the table — both sides stacked, because a two-column swap bar
 *  at this width turns into two half-width stubs. */
function OfferCard({ o, onChanged }: { o: TradeOfferRow; onChanged: () => void }) {
  const { toast, refreshState } = useStore()
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState<string | null>(null)

  const isCounter = o.direction === 'outgoing'
  const netCash = o.your_cash - o.their_cash // counters: what cash moves TO you (>0) or from you (<0)
  // Incoming offers store their_cash as the sweetener PAID TO YOU
  // (your_cash is always 0), so netCash would read negative there — the
  // sign convention differs by direction. Normalize to what actually
  // moves and in which direction:
  const cashToYou = isCounter ? netCash : o.their_cash
  const cashFromYou = isCounter ? -netCash : 0
  // Value you receive: their cards plus cash in your favor. On counters
  // the stored their_cash is the ask (money you'd owe), so use net cash —
  // otherwise a positive ask would inflate the apparent value.
  const theirCards = o.their_cards.reduce((a, c) => a + c.value, 0)
  const theirTotal = theirCards + cashToYou
  const yourValue = o.your_items.reduce((a, i) => a + i.value, 0)

  const act = async (fn: () => Promise<{ ok: boolean; reply?: string; error?: string; improved?: boolean; bump?: number }>, what: string) => {
    setBusy(true)
    try {
      const res = await fn()
      if (res.reply) setReply(res.reply)
      if (res.ok) {
        toast(what, 'good')
        onChanged()
        refreshState()
      } else if (res.error) {
        toast(res.error, 'bad')
        onChanged()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <article
      className={`tr-offer${isCounter ? ' is-counter' : ''}`}
      aria-label={isCounter ? `Counter offer with ${o.trader_name}` : `Offer from ${o.trader_name}`}
    >
      <header className="tr-offer-head">
        <TraderAvatar avatar={o.avatar} size="sm" />
        <div className="tr-offer-who">
          <b>{o.trader_name}</b>
          <span>{o.handle}</span>
        </div>
        {isCounter ? (
          o.their_cash > 0
            ? <span className="tr-tag is-warn">counter — wants {fmtUsd(o.their_cash)}</span>
            : <span className="tr-tag is-good">counter — adds {fmtUsd(-o.their_cash)}</span>
        ) : (
          o.rounds > 0 && <span className="tr-tag is-muted">improved ×{o.rounds}</span>
        )}
      </header>

      <div className="tr-sides">
        <section className="tr-side tr-side-them" aria-label="They give">
          <div className="tr-side-lbl"><Icon name="arrow-left-right" size={13} /> They give</div>
          {o.their_cards.map((c) => (
            <CardChip key={c.cardId} cardId={c.cardId} name={c.name} image={c.image} value={c.value} condition={c.condition} />
          ))}
          {cashToYou > 0 && <div className="tr-cash-line is-in"><Icon name="banknote" size={13} /> + {fmtUsd(cashToYou)} cash</div>}
        </section>

        <section className="tr-side tr-side-you" aria-label="You give">
          <div className="tr-side-lbl"><Icon name="arrow-left-right" size={13} /> You give</div>
          {o.your_items.map((i) => (
            <CardChip key={i.inventoryId} cardId={i.cardId} name={i.name} image={i.image} value={i.value} condition={i.condition} />
          ))}
          {cashFromYou > 0 && <div className="tr-cash-line is-out"><Icon name="banknote" size={13} /> + {fmtUsd(cashFromYou)} cash</div>}
        </section>
      </div>

      <div className="tr-offer-total">
        <OfferDelta total={theirTotal} anchor={yourValue} />
        <span className="tr-total-nums">{fmtUsd(theirTotal)} <em>vs</em> {fmtUsd(yourValue)}</span>
      </div>

      {!reply && (
        <div className="tr-offer-actions">
          {isCounter ? (
            <>
              <Button
                variant="primary"
                size="sm"
                icon="check"
                disabled={busy}
                onClick={() => act(() => api.tradeAcceptCounter(o.id), 'Counter accepted — deal done')}
              >
                {netCash < 0 ? `Accept & pay ${fmtUsd(-netCash)}` : netCash > 0 ? `Accept & take ${fmtUsd(netCash)}` : 'Accept'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="x"
                disabled={busy}
                onClick={() => act(() => api.tradeDeclineCounter(o.id), 'Walked away')}
              >
                Walk away
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="primary"
                size="sm"
                icon="check"
                disabled={busy}
                onClick={() => act(() => api.tradeAcceptIncoming(o.id), 'Trade accepted')}
              >
                Accept
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="x"
                disabled={busy}
                onClick={() => act(() => api.tradeRejectIncoming(o.id), 'Offer rejected')}
              >
                Reject
              </Button>
            </>
          )}
        </div>
      )}

      <CounterFairness lineupValue={theirCards} yourValue={yourValue} netCash={cashToYou} variant={isCounter ? 'counter' : 'incoming'} />
      <HaggleBar offer={o} onChanged={onChanged} />
      <p className="tr-offer-msg">{o.message}</p>
      {reply && <div className="tr-reply"><Icon name="handshake" size={14} /><span>{reply}</span></div>}
    </article>
  )
}

function TradersPanel({ traders, onChanged }: { traders: TraderRow[]; onChanged: () => void }) {
  const { toast, refreshState, openCard, state } = useStore()
  // The cap the server enforces, read from the state poll — the picker stops
  // at it instead of letting you build an offer that cannot be sent.
  const maxOffer = state?.trade?.maxOfferCards ?? 0
  const [traderId, setTraderId] = useState<number | null>(null)
  const [collection, setCollection] = useState<{ id: number; name: string; condition: string; value: number }[]>([])
  // A trade can put several cards up at once. They are one offer: the trader
  // fits their lineup to the bundle's total worth and the fairness floor
  // compares the whole thing, so a $40 card plus a $5 card is a $45 offer.
  const [offered, setOffered] = useState<number[]>([])
  const [cash, setCash] = useState('')
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState<TradeReply | null>(null)

  const loadCollection = useCallback(() => {
    api
      .inventory()
      .then((rows) =>
        setCollection(
          rows
            .filter((r) => r.status === 'collection' && !r.graded_grade && (r.quantity as number) === 1)
            .map((r) => ({
              id: r.id as number,
              name: `${r.name} (${r.condition}${variantTag(r.variant) ? ` · ${variantTag(r.variant)}` : ''})`,
              condition: r.condition as string,
              value: r.value as number,
            })),
        ),
      )
      .catch(() => {})
  }, [])

  useEffect(() => { loadCollection() }, [loadCollection])

  const trader = traders.find((t) => t.id === traderId) ?? null
  // Selecting the same card twice is not two cards, so the chips read from
  // the collection itself and a removed card never lingers in the offer.
  const offeredCards = offered.flatMap((id) => collection.filter((c) => c.id === id))
  const offerValue = offeredCards.reduce((a, c) => a + c.value, 0)
  const offerFull = maxOffer > 0 && offered.length >= maxOffer

  const propose = async () => {
    if (!traderId || offered.length === 0) return
    setBusy(true)
    setReply(null)
    try {
      const res = await api.tradePropose(traderId, offered, Number(cash) || 0)
      setReply(res)
      if (res.ok) {
        if (res.accepted) {
          toast('Trade complete', 'good')
          setOffered([])
          setCash('')
          loadCollection()
          onChanged()
          refreshState()
        }
      } else if (res.error) {
        toast(res.error, 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tr-negotiation">
      <aside className="tr-panel tr-roster">
        <div className="tr-sec-head">
          <div className="tr-sec-title">
            <span className="tr-sec-ico"><Icon name="handshake" size={16} /></span>
            <h2>The traders</h2>
            <span className="tr-sec-meta">{traders.length} regulars</span>
          </div>
          <p className="tr-sec-sub">Every trader values your cards through their own obsession.</p>
        </div>
        <div className="tr-roster-list">
          {traders.map((t) => (
            <button
              type="button"
              key={t.id}
              className={`tr-trader${traderId === t.id ? ' is-sel' : ''}`}
              aria-pressed={traderId === t.id}
              onClick={() => { setTraderId(t.id); setReply(null) }}
            >
              <TraderAvatar avatar={t.avatar} size="md" />
              <span className="tr-trader-main">
                <span className="tr-trader-top">
                  <b>{t.name}</b>
                  <StanceChip stance={t.stance} rep={t.reputation} />
                </span>
                <span className="tr-trader-meta">
                  {ARCH_LABEL[t.archetype] ?? t.archetype} · {t.card_count} cards · {t.trade_count} trades
                  {t.trade_count > 0 && <> · <EvCell v={t.ev_net} /></>}
                </span>
                {(t.guarding || t.generous) && (
                  <span className="tr-trader-tags">
                    {t.guarding && <span className="tr-tag is-warn"><Icon name="lock" size={11} /> guarding binder</span>}
                    {t.generous && <span className="tr-tag is-good"><Icon name="handshake" size={11} /> back of the binder</span>}
                  </span>
                )}
              </span>
              <span className="tr-trader-cash" title="Trader's cash"><b>{fmtUsd(t.cash)}</b></span>
            </button>
          ))}
        </div>
      </aside>

      <section className="tr-panel tr-table">
        {!trader ? (
          <div className="tr-table-empty">
            <span className="tr-empty-ico"><Icon name="handshake" size={22} /></span>
            <b>Pick a trader above to open negotiations.</b>
          </div>
        ) : (
          <>
            <header className="tr-trader-head">
              <TraderAvatar avatar={trader.avatar} size="lg" />
              <div className="tr-trader-info">
                <div className="tr-trader-title">
                  <h2>{trader.name}</h2>
                  <span>{trader.handle}</span>
                  <StanceChip stance={trader.stance} rep={trader.reputation} />
                </div>
                <p className="tr-trader-blurb">
                  <b>{ARCH_LABEL[trader.archetype] ?? trader.archetype}</b> — {trader.blurb}
                </p>
                <p className="tr-trader-rel">
                  {trader.stance === 'Neutral' && trader.trade_count === 0
                    ? 'No history yet — trades build trust, walk-aways sour it.'
                    : `${trader.stance} · reputation ${trader.reputation > 0 ? '+' : ''}${trader.reputation.toFixed(1)} — ${REP_SUMMARY[trader.stance] ?? ''}`}
                  {trader.walked_away > 0 ? ` · turned you away ${trader.walked_away}× lately` : ''}
                </p>
                {trader.guarding && (
                  <p className="tr-trader-alert is-warn">
                    <Icon name="lock" size={14} /> You're way up on them lifetime — they keep their best cards in the binder. Trade fair to open it back up.
                  </p>
                )}
                {trader.generous && (
                  <p className="tr-trader-alert is-good">
                    <Icon name="handshake" size={14} /> You've had the rough end against them — they're courting your business: best cards surface, lineups get sweeter.
                  </p>
                )}
                {(trader.trade_count > 0 || trader.offer_accept_rate !== null) && (
                  <p className="tr-trader-lifetime">
                    Lifetime vs you: <EvCell v={trader.ev_net} per={trader.avg_ev} />
                    {trader.offer_accept_rate !== null && <span>· took {trader.offer_accept_rate}% of their offers</span>}
                  </p>
                )}
              </div>
            </header>

            <div className="tr-binder-head">
              <h3>Their binder ({trader.cards.length})</h3>
              <span>Select a card to inspect</span>
            </div>
            <div className="tr-binder" role="group" aria-label={`${trader.name}'s binder`} tabIndex={0}>
              {trader.cards.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  className="tr-binder-card"
                  onClick={() => openCard(c.card_id)}
                  aria-label={`Open ${c.name}`}
                >
                  <span className="tr-binder-art">
                    <CardImg src={c.image_small} alt={c.name} cardId={c.card_id} />
                  </span>
                  <span className="tr-binder-name">{c.name}</span>
                  <span className="tr-binder-meta">{c.condition} · {fmtUsd(c.value)}</span>
                </button>
              ))}
            </div>

            <div className="tr-offer-builder">
              <div className="tr-builder-head">
                <h3>Your offer</h3>
                {maxOffer > 0 && <span>Up to {maxOffer} cards</span>}
              </div>
              <div className="tr-propose">
                <div className="tr-propose-select">
                  <Icon name="layers" size={15} />
                  <select
                    value=""
                    aria-label="Add a card to your offer"
                    disabled={offerFull}
                    onChange={(e) => {
                      const id = Number(e.target.value)
                      if (id && !offerFull) setOffered((o) => (o.includes(id) ? o : [...o, id]))
                      e.currentTarget.value = ''
                    }}
                  >
                    <option value="">
                      {offerFull
                        ? `Offer is full — ${maxOffer} cards`
                        : offered.length === 0 ? 'Choose a card from your collection…' : 'Add another card…'}
                    </option>
                    {collection
                      .filter((c) => !offered.includes(c.id))
                      .map((c) => (
                        <option key={c.id} value={c.id}>{c.name} — {fmtUsd(c.value)}</option>
                      ))}
                  </select>
                </div>
                <div className="tr-propose-cash">
                  <span aria-hidden>$</span>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="+ cash"
                    aria-label="Cash to add"
                    value={cash}
                    onChange={(e) => setCash(e.target.value)}
                  />
                </div>
                <Button
                  variant="primary"
                  icon="handshake"
                  disabled={offered.length === 0 || busy}
                  onClick={propose}
                >
                  {busy ? 'Negotiating…' : offered.length > 1 ? `Propose trade · ${offered.length} cards` : 'Propose trade'}
                </Button>
              </div>
              {offerFull && (
                <div className="tr-note is-warn">
                  That's the whole offer — one trade holds up to {maxOffer} of your cards. Click a chip above to take one back off.
                </div>
              )}
              {offeredCards.length > 0 && (
                <div className="tr-offer-chips">
                  {offeredCards.map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      className="tr-offer-chip"
                      title={`Remove ${c.name} from the offer`}
                      aria-label={`Remove ${c.name} from the offer`}
                      onClick={() => setOffered((o) => o.filter((id) => id !== c.id))}
                    >
                      <span>{c.name} — {fmtUsd(c.value)}</span>
                      <Icon name="x" size={13} />
                    </button>
                  ))}
                </div>
              )}
              {offeredCards.length > 0 && (
                <div className="tr-offer-summary">
                  Offering {offeredCards.length === 1 ? offeredCards[0].name : `${offeredCards.length}${maxOffer > 0 ? ` of ${maxOffer}` : ''} cards`} (market {fmtUsd(offerValue)}){Number(cash) > 0 ? ` + ${fmtUsd(Number(cash))} cash` : ''}{offeredCards.length > 1 ? ' — the trader values the bundle as one offer.' : ''}
                </div>
              )}
            </div>

            {reply?.reply && (
              <div className="tr-reply is-trader">
                <Icon name="handshake" size={15} />
                <div>
                  {reply.reply}
                  {reply.accepted && reply.gained !== undefined && reply.gave !== undefined && (
                    <div className={`tr-reply-result ${reply.gained >= reply.gave ? 'is-up' : 'is-down'}`}>
                      Received {fmtUsd(reply.gained)} in value · gave {fmtUsd(reply.gave)}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}

export function TradeView() {
  const [traders, setTraders] = useState<TraderRow[]>([])
  const [offers, setOffers] = useState<TradeOfferRow[]>([])
  const [history, setHistory] = useState<TradeHistoryRow[]>([])
  const [tab, setTab] = useState<'offers' | 'traders' | 'ledger'>('offers')
  const { state } = useStore()
  // A dead server used to read as "0 traders in town" and "nothing on the
  // table" — both of which are real game states, so the screen could not be
  // trusted. It now says which one it is.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = () => {
    Promise.allSettled([
      api.traders().then(setTraders),
      api.tradePending().then(setOffers),
      api.tradeHistory().then(setHistory),
    ]).then((settled) =>
      setStatus(settled.some((r) => r.status === 'fulfilled') ? 'ready' : 'error'),
    )
  }
  useEffect(() => { load() }, [])
  // Offers arrive on the game tick — poll alongside the state cycle. Traders
  // refresh too, so reputation shifts show up without leaving the screen.
  useEffect(() => {
    const t = setInterval(() => {
      api.tradePending().then(setOffers).catch(() => {})
      api.traders().then(setTraders).catch(() => {})
    }, 15000)
    return () => clearInterval(t)
  }, [])

  const totalTrades = useMemo(() => traders.reduce((a, t) => a + t.trade_count, 0), [traders])
  const lifetime = useMemo(
    () => traders.filter((t) => t.trade_count > 0 || t.ev_net !== 0 || t.offer_accept_rate !== null).sort((a, b) => b.ev_net - a.ev_net),
    [traders],
  )
  const netEv = lifetime.reduce((a, t) => a + t.ev_net, 0)

  const tabItems: TabItem<'offers' | 'traders' | 'ledger'>[] = [
    { id: 'offers', label: 'Offers', icon: 'inbox', badge: offers.length, title: 'Offers on the table — incoming approaches and counters' },
    { id: 'traders', label: 'Traders', icon: 'users', badge: traders.length, title: 'Walk up to a trader and open negotiations' },
    { id: 'ledger', label: 'Ledger', icon: 'chart', title: "How you've done against each trader, and the trade log" },
  ]

  if (status === 'error') {
    return (
      <div className="tr">
        <div className="tr-state-wrap">
          <EmptyState
            icon="alert"
            title="Couldn't load the trading post"
            text="The local server did not answer. No offer was answered."
            action={<Button variant="primary" icon="repeat" onClick={() => { setStatus('loading'); load() }}>Try again</Button>}
          />
        </div>
      </div>
    )
  }
  if (status === 'loading') {
    return (
      <div className="tr">
        <div className="tr-state-wrap">
          <EmptyState
            icon="handshake"
            title="Opening the trading post…"
            text="Reading the traders, the offers on the table and your trade log."
          />
        </div>
      </div>
    )
  }

  return (
    <div className="tr">
      <header className="tr-hero">
        <div className="tr-hero-main">
          <span className="tr-kicker"><Icon name="handshake" size={14} /> Face-to-face · Collectors</span>
          <h1>Trading Post</h1>
          <p>Negotiate with collectors — real prices, personal obsessions.</p>
        </div>
        <span className="tr-hero-mark" aria-hidden><Icon name="handshake" size={28} /></span>
      </header>

      <div className="tr-stats" role="group" aria-label="Trading post totals">
        <div className="tr-stat">
          <span className="tr-stat-icon"><Icon name="repeat" size={17} /></span>
          <span className="tr-stat-lbl">Trades done</span>
          <b className="tr-stat-val">{totalTrades}</b>
          <span className="tr-stat-note">{traders.length} traders in town</span>
        </div>
        <div className="tr-stat">
          <span className="tr-stat-icon"><Icon name="inbox" size={17} /></span>
          <span className="tr-stat-lbl">On the table</span>
          <b className="tr-stat-val">{offers.length}</b>
          <span className="tr-stat-note">{offers.length === 0 ? 'nothing waiting' : 'offers expire'}</span>
        </div>
        <div className="tr-stat">
          <span className="tr-stat-icon"><Icon name="trending" size={17} /></span>
          <span className="tr-stat-lbl">Lifetime vs them</span>
          <b className={`tr-stat-val ${netEv > 0.5 ? 'is-up' : netEv < -0.5 ? 'is-down' : ''}`}>{fmtUsd(netEv)}</b>
          <span className="tr-stat-note">{lifetime.length} with history</span>
        </div>
        <div className="tr-stat">
          <span className="tr-stat-icon"><Icon name="wallet" size={17} /></span>
          <span className="tr-stat-lbl">Cash</span>
          <b className="tr-stat-val">{fmtUsd(state?.cash)}</b>
          <span className="tr-stat-note">yours to sweeten offers</span>
        </div>
      </div>

      <Tabs
        items={tabItems}
        value={tab}
        onChange={setTab}
        ariaLabel="Trading post modes"
        className="tr-tabs"
      />

      {tab === 'offers' && (
        <section className="tr-panel">
          <div className="tr-sec-head">
            <div className="tr-sec-title">
              <span className="tr-sec-ico"><Icon name="inbox" size={16} /></span>
              <h2>On the table</h2>
              <span className="tr-sec-meta">answered offers disappear</span>
            </div>
          </div>
          {offers.length === 0 ? (
            <div className="tr-empty-inline">
              <span className="tr-empty-ico"><Icon name="inbox" size={20} /></span>
              <p>No offers right now. Traders approach when you're active — or open negotiations yourself from the Traders tab.</p>
            </div>
          ) : (
            <div className="tr-offer-list">
              {offers.map((o) => <OfferCard key={o.id} o={o} onChanged={load} />)}
            </div>
          )}
        </section>
      )}

      {tab === 'traders' && <TradersPanel traders={traders} onChanged={load} />}

      {tab === 'ledger' && (
        <>
          <section className="tr-panel">
            <div className="tr-sec-head">
              <div className="tr-sec-title">
                <span className="tr-sec-ico"><Icon name="chart" size={16} /></span>
                <h2>Trader report card</h2>
                <span className="tr-sec-meta">{lifetime.length} with history</span>
              </div>
              <p className="tr-sec-sub">
                Lifetime value won or lost against each trader — positive means their offers and haggles have favoured you.
                "Took" is how often you accepted what they put on the table.
              </p>
            </div>
            {lifetime.length === 0 ? (
              <p className="tr-empty-copy">No history yet. Your first trade writes this card.</p>
            ) : (
              <div className="tr-ledger-list">
                {lifetime.map((t) => (
                  <div key={t.id} className="tr-ledger-row">
                    <TraderAvatar avatar={t.avatar} size="sm" />
                    <div className="tr-ledger-main">
                      <b>{t.name}</b>
                      <span>
                        {ARCH_LABEL[t.archetype] ?? t.archetype} · {t.trade_count} trade{t.trade_count === 1 ? '' : 's'}
                        {t.offer_accept_rate !== null ? ` · took ${t.offer_accept_rate}% of theirs` : ''}
                      </span>
                    </div>
                    <div className="tr-ledger-nums">
                      <EvCell v={t.ev_net} />
                      <span className="tr-ledger-avg">avg <EvCell v={t.avg_ev} /></span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="tr-panel">
            <div className="tr-sec-head">
              <div className="tr-sec-title">
                <span className="tr-sec-ico"><Icon name="history" size={16} /></span>
                <h2>Trade log</h2>
                <span className="tr-sec-meta">{history.length} entries</span>
              </div>
            </div>
            {history.length === 0 ? (
              <p className="tr-empty-copy">Nothing logged yet.</p>
            ) : (
              <div className="tr-log">
                {history.slice(0, 20).map((h) => (
                  <div key={h.id} className="tr-log-row">
                    <span className="tr-log-dot" aria-hidden />
                    <span className="tr-log-msg">{h.message}</span>
                    <time className="tr-log-date" dateTime={h.created_at}>{new Date(h.created_at).toLocaleDateString()}</time>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <footer className="tr-foot">
        Card values anchor to real TCGplayer / PriceCharting / eBay data; each trader's opinion of them is their own.
      </footer>
    </div>
  )
}
