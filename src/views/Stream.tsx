import { useEffect, useRef, useState } from 'react'
import {
  api,
  type StreamProduct,
  type BreakRipResult,
  type BreakStatus,
  type StreamChannel,
  type StreamChat,
  type StreamEndResult,
  type StreamLot,
  type StreamLotTotals,
  type StreamRipResult,
  type StreamSellable,
} from '../api'
import { useStore } from '../store'
import { CardImg, fmtUsd, LoadFailure } from '../components'
import { EmptyState as UiEmpty, ProgressBar, StatTile } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'

// ---------------------------------------------------------------------------
// Streaming room — go live, rip real packs, chat reacts, donations land.
// Case breaks: sell team spots on the stream; pulls go to spot-holders.
// ---------------------------------------------------------------------------

const SPOT_MIN = 4
const SPOT_MAX = 16

export function StreamView() {
  const { toast, refreshState, openCard, state } = useStore()
  const [channel, setChannel] = useState<StreamChannel | null>(null)
  const [products, setProducts] = useState<StreamProduct[]>([])
  const [selProduct, setSelProduct] = useState('')
  const [packs, setPacks] = useState(6)
  const [busy, setBusy] = useState(false)
  const [chat, setChat] = useState<StreamChat[]>([])
  const [lastRip, setLastRip] = useState<StreamRipResult | null>(null)
  const [viewers, setViewers] = useState(0)
  const [summary, setSummary] = useState<StreamEndResult | null>(null)
  const [breakState, setBreakState] = useState<BreakStatus>(null)
  const [lastBreakRip, setLastBreakRip] = useState<BreakRipResult | null>(null)
  const [spotsInput, setSpotsInput] = useState(8)
  // Packs are bought with the break, so the suggested ask and the spot split are
  // measured on the whole product, not one pack.
  const [breakPacks, setBreakPacks] = useState(1)
  const [priceInput, setPriceInput] = useState('')
  // A charge that eats a big slice of the wallet asks first. Only the KIND is
  // stored: the amount is read from the current packs and product, so the bar
  // can never show a total the click would not charge.
  const [confirm, setConfirm] = useState<'live' | 'break' | null>(null)
  // A live break priced past the room used to be dead for the rest of the
  // stream. Cutting the ask is the move a real host makes.
  const [cutInput, setCutInput] = useState('')
  // Selling on stream: one card on the block at a time, and the room is free to
  // say no. The picker is the cheapest honest interface — a card, a start, a
  // reserve — because that is the whole decision a real seller makes.
  const [pickInv, setPickInv] = useState<number | null>(null)
  const [lotStart, setLotStart] = useState('')
  const [lotReserve, setLotReserve] = useState('')
  const [clock, setClock] = useState(0)
  // A dead channel fetch used to render a go-live panel with an empty product
  // list — it read as "you own nothing", not "the server is down".
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const loadChannel = () =>
    api.streamChannel()
      .then((c) => { setChannel(c); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  const loadBreak = () => api.breakStatus().then(setBreakState).catch(() => {})
  useEffect(() => {
    loadChannel()
    loadBreak()
    api.streamProducts().then((ps) => {
      setProducts(ps)
      if (ps.length > 0) setSelProduct((s) => s || ps[0].id)
    }).catch(() => {})
  }, [])

  // Going back online after an ended stream resets the local scene.
  useEffect(() => {
    if (channel && !channel.live) {
      setChat([])
      setLastRip(null)
      setLastBreakRip(null)
      loadBreak()
    } else if (channel?.live) {
      setViewers(channel.live.viewers)
      loadBreak()
    }
  }, [channel?.live?.id])

  // A live lot is a clock and a bid feed, so the room polls while it is open and
  // a local ticker keeps the countdown honest between polls.
  useEffect(() => {
    if (!channel?.live) return
    const p = setInterval(() => { loadChannel() }, 3000)
    const t = setInterval(() => setClock((x) => x + 1), 1000)
    return () => { clearInterval(p); clearInterval(t) }
  }, [channel?.live?.id])

  const cashOnHand = state?.cash ?? 0
  const bigCharge = (amount: number) => amount > 0 && (amount >= 20 || amount >= cashOnHand * 0.1)
  const pctOfCash = (amount: number) => Math.round((amount / Math.max(1, cashOnHand)) * 100)

  // Changing the thing being bought throws the question away — the amount on the
  // bar is re-read every render anyway, but the click has to be asked afresh.
  useEffect(() => {
    setConfirm(null)
  }, [selProduct, breakPacks, packs])

  const goLive = async (force = false) => {
    if (!selProduct) return
    const prod = products.find((p) => p.id === selProduct)
    const unit = prod ? prod.market_price ?? prod.msrp : 0
    const breakWaiting = breakState && breakState.status === 'selling' && !breakState.live
    const liveCost = breakWaiting ? 0 : Math.round(unit * packs * 100) / 100
    if (!force && bigCharge(liveCost)) {
      setConfirm('live')
      return
    }
    setConfirm(null)
    setBusy(true)
    try {
      const res = await api.streamGoLive(selProduct, packs)
      if (res.ok) {
        toast(breakState && breakState.status === 'selling' && !breakState.live ? 'You are LIVE — break spots are on sale' : 'You are LIVE — chat is rolling in', 'good')
        refreshState()
        loadChannel()
        loadBreak()
      } else {
        toast(res.error ?? 'Could not go live', 'bad')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not go live', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const createBreak = async (force = false) => {
    if (!selProduct) return
    const prod = products.find((p) => p.id === selProduct)
    const unit = prod ? prod.market_price ?? prod.msrp : 0
    const breakCost = Math.round(unit * breakPacks * 100) / 100
    if (!force && bigCharge(breakCost)) {
      setConfirm('break')
      return
    }
    setConfirm(null)
    setBusy(true)
    try {
      const res = await api.breakCreate(selProduct, spotsInput, priceInput ? Number(priceInput) : null, breakPacks)
      if (res.ok) {
        toast(`Break listed — ${res.spotsTotal} spots at ${fmtUsd(res.spotPrice ?? 0)} for ${res.packs ?? breakPacks} pack${(res.packs ?? breakPacks) === 1 ? '' : 's'}`, 'good')
        setPriceInput('')
        refreshState()
        loadBreak()
      } else {
        toast(res.error ?? 'Could not open the break', 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  const cancelBreak = async () => {
    if (!breakState) return
    setBusy(true)
    try {
      const res = await api.breakCancel(breakState.id)
      if (res.ok) {
        toast('Break cancelled — product refunded', 'good')
        refreshState()
        loadBreak()
      } else {
        toast(res.error ?? 'Could not cancel', 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  const sellSpot = async (team: string) => {
    if (!breakState) return
    setBusy(true)
    try {
      const res = await api.breakBuy(breakState.id, team)
      if (res.ok) {
        if (res.chat) setChat((c) => [...c, { at: Date.now(), ...res.chat! }].slice(-80))
        refreshState()
        loadBreak()
      } else {
        toast(res.error ?? 'Spot sale failed', 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  const cutPrice = async () => {
    if (!breakState) return
    const v = Number(cutInput)
    if (!Number.isFinite(v) || v <= 0) return
    setBusy(true)
    try {
      const res = await api.breakReprice(breakState.id, v)
      if (res.ok) {
        const room = !res.pending && res.roomBand ? ` · the room looks like a ${fmtUsd(res.roomBand.low)}–${fmtUsd(res.roomBand.high)} crowd` : ''
        toast(`${res.pending ? 'Spots set to' : 'Spots cut to'} ${fmtUsd(res.spotPrice ?? v)}${room}`, 'good')
        setCutInput('')
        refreshState()
        loadBreak()
      } else {
        toast(res.error ?? 'Could not cut the price', 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  const ripBreak = async () => {
    setBusy(true)
    try {
      const res = await api.breakRip()
      if (res.ok) {
        setLastBreakRip(res)
        if (res.viewers != null) setViewers(res.viewers)
        if (res.chat) setChat((c) => [...c, ...res.chat!].slice(-80))
        loadChannel()
        loadBreak()
      } else {
        toast(res.error ?? 'Break rip failed', 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  const rip = async () => {
    setBusy(true)
    try {
      const res = await api.streamRip()
      if (res.ok) {
        setLastRip(res)
        if (res.viewers != null) setViewers(res.viewers)
        if (res.chat) setChat((c) => [...c, ...res.chat!].slice(-80))
        loadChannel()
      } else {
        toast(res.error ?? 'Rip failed', 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  const end = async () => {
    setBusy(true)
    try {
      const res = await api.streamEnd()
      if (res.ok) {
        setSummary(res)
        refreshState()
        loadChannel()
        loadBreak()
      } else {
        toast(res.error ?? 'Could not end stream', 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  const acceptOffer = async (id: number) => {
    setBusy(true)
    try {
      const res = await api.sponsorAccept(id)
      if (res.ok) {
        toast('Deal signed — open the required packs on stream to get paid', 'good')
        loadChannel()
      } else {
        toast(res.error ?? 'Could not sign', 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  const listLot = async () => {
    if (!pickInv) return
    setBusy(true)
    try {
      const r = await api.streamLot(pickInv, lotStart ? Number(lotStart) : null, lotReserve ? Number(lotReserve) : null)
      if (r.ok) {
        toast(`${r.lot?.name ?? 'Card'} is on the block — reserve ${fmtUsd(r.lot?.reserve ?? 0)}`, 'good')
        setPickInv(null)
        setLotStart('')
        setLotReserve('')
        loadChannel()
        refreshState()
      } else {
                    toast(r.error ?? 'Could not list it', 'bad')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not list it', 'bad')
    } finally {
      setBusy(false)
    }
  }

  // A stack is the same block with many copies behind it: 10–40 junk cards, one
  // ask, one buyer. The server escrows every copy and settles them together.
  const listStack = async (ids: number[], start: string, reserve: string) => {
    setBusy(true)
    try {
      const r = await api.stackList(ids, start ? Number(start) : null, reserve ? Number(reserve) : null)
      if (r.ok) {
        toast(
          r.queued
            ? `A ${r.lot?.cards ?? ids.length}-card stack is queued behind the live lot — reserve ${fmtUsd(r.lot?.reserve ?? 0)}`
            : `A ${r.lot?.cards ?? ids.length}-card stack is on the block — reserve ${fmtUsd(r.lot?.reserve ?? 0)}`,
          'good',
        )
        setLotStart('')
        setLotReserve('')
        loadChannel()
        refreshState()
      } else {
        toast(r.error ?? 'Could not put the stack up', 'bad')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not put the stack up', 'bad')
    } finally {
      setBusy(false)
    }
  }


  const declineOffer = async (id: number) => {
    setBusy(true)
    try {
      await api.sponsorDecline(id)
      loadChannel()
    } finally {
      setBusy(false)
    }
  }

  if (status === 'error') {
    return (
      <div className="stream-page">
        <StreamHead />
        <div className="stream-state">
          <LoadFailure what="your channel" sub="The local server did not answer. You are not live and nothing was sold." onRetry={() => { setStatus('loading'); loadChannel(); loadBreak() }} />
        </div>
      </div>
    )
  }
  if (!channel) {
    return (
      <div className="stream-page">
        <StreamHead />
        <UiEmpty icon="radio" title="Opening the stream room…" text="Reading your channel, your break status and the products you can rip." />
      </div>
    )
  }

  if (summary) {
    return (
      <div className="stream-page">
        <StreamHead />
        <section className="stream-settle">
          <div className="stream-settle-hero">
            <span className="stream-settle-mark" aria-hidden><Icon name="radio" size={26} /></span>
            <div>
              <span className="stream-kicker">Broadcast wrapped</span>
              <h2>Stream ended</h2>
            </div>
          </div>
          <div className="stream-settle-stats">
            <div className="stream-settle-stat"><span>Packs opened</span><b>{summary.packs}</b></div>
            <div className="stream-settle-stat"><span>Peak viewers</span><b>{summary.peakViewers}</b></div>
            <div className="stream-settle-stat"><span>Tips</span><b className="is-good">{fmtUsd(summary.donationsTotal ?? 0)}</b></div>
            <div className="stream-settle-stat"><span>New followers</span><b className="is-good">+{summary.followersGain}</b></div>
          </div>
          {(summary.sales && summary.sales.listed > 0) || summary.sponsor || summary.break || (summary.refund ?? 0) > 0 ? (
            <div className="stream-settle-cards">
              {(summary.refund ?? 0) > 0 && (
                <div className="stream-settle-card">
                  <b><Icon name="package" size={15} /> Unopened packs refunded</b> — {summary.unopenedPacks ?? 0} pack{(summary.unopenedPacks ?? 0) === 1 ? '' : 's'} went back to cash ·{' '}
                  <b className="is-good">{fmtUsd(summary.refund ?? 0)}</b>
                </div>
              )}
              {summary.sales && summary.sales.listed > 0 && (
                <div className="stream-settle-card">
                  <b><Icon name="gavel" size={15} /> Sold on stream</b> — {summary.sales.sold}/{summary.sales.listed} lots ({summary.sales.sellThrough}% sell-through)
                  {summary.sales.unsold > 0 && <> · <span className="is-bad">{summary.sales.unsold} came back</span></>}
                  <div className="stream-meta">
                    gross {fmtUsd(summary.sales.gross)} − {summary.sales.feePct}% fees {fmtUsd(summary.sales.fees)} ={' '}
                    <b className="is-good">{fmtUsd(summary.sales.net)}</b>
                  </div>
                </div>
              )}
              {summary.sponsor && (
                <div className="stream-settle-card is-sponsor">
                  <b><Icon name="briefcase" size={15} /> {summary.sponsor.brand}</b> — {summary.sponsor.packs} pack{summary.sponsor.packs === 1 ? '' : 's'} delivered · <b>{fmtUsd(summary.sponsor.payout)}</b> paid
                  {summary.sponsor.completed
                    ? ` · deal complete, +${summary.sponsor.followerBonus} followers`
                    : ` · ${summary.sponsor.remaining} to go`}
                </div>
              )}
              {summary.break && (
                <div className="stream-settle-card">
                  <b><Icon name="package" size={15} /> Break settled</b> — {summary.break.spotsSold}/{summary.break.spotsTotal} spots sold · {fmtUsd(summary.break.gross)} gross − {fmtUsd(summary.break.productCost)} product ={' '}
                  <b className={summary.break.net >= 0 ? 'is-good' : 'is-bad'}>{summary.break.net >= 0 ? '+' : '−'}{fmtUsd(Math.abs(summary.break.net))} net</b>
                  {summary.break.houseCards > 0 && <> · house kept {summary.break.houseCards} card{summary.break.houseCards === 1 ? '' : 's'}</>}
                  {summary.break.best && (
                    <div className="stream-meta">
                      Best pull: <b>{summary.break.best.name}</b> ({fmtUsd(summary.break.best.value)})
                      {summary.break.best.holder ? <> → {summary.break.best.holder} ({summary.break.best.team})</> : <> → the house</>}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
          {summary.best && summary.best.value > 0 && (
            <div className="stream-settle-best"><Icon name="flame" size={15} /> Best pull: <b>{summary.best.name}</b> — {fmtUsd(summary.best.value)}</div>
          )}
          <div className="stream-settle-foot">
            <span className="stream-meta">{summary.followers} followers and counting</span>
            <button className="primary" onClick={() => setSummary(null)}><Icon name="radio" size={15} /> Back to the channel</button>
          </div>
        </section>
      </div>
    )
  }

  const live = channel.live
  const liveBreak = breakState && breakState.live && breakState.status === 'selling' ? breakState : null
  if (live && liveBreak) {
    return (
      <div className="stream-page">
        <StreamHead live />
        <section className="stream-onair is-break" aria-label="Live break">
          <div className="stream-onair-head">
            <div className="stream-onair-id">
              <span className="stream-live-pill"><span className="stream-live-dot" aria-hidden /> LIVE</span>
              <div className="stream-onair-title">
                <span className="stream-kicker"><Icon name="package" size={13} /> Break</span>
                <h2>{liveBreak.productName}</h2>
                <div className="stream-meta">
                  {liveBreak.spotsSold}/{liveBreak.spotsTotal} spots sold · {Math.max(0, live.packsPlanned - live.packsOpened)} of{' '}
                  {live.packsPlanned} pack{live.packsPlanned === 1 ? '' : 's'} left · {fmtUsd(liveBreak.spotPrice)} each · gross{' '}
                  {fmtUsd(liveBreak.gross)}
                </div>
              </div>
            </div>
            <div className="stream-onair-side">
              <span className="stream-viewers"><Icon name="eye" size={15} /> {viewers || live.viewers}</span>
              <span className="stream-tips">tips {fmtUsd(live.donationsTotal)}</span>
              <button className="primary" disabled={busy || !!lastBreakRip?.streamDone} onClick={ripBreak}>
                {busy ? 'Ripping…' : lastBreakRip?.streamDone ? 'Product done' : <><Icon name="tv" size={15} /> Rip pack {live.packsOpened + 1}</>}
              </button>
              <button disabled={busy} onClick={end}>End stream &amp; settle</button>
            </div>
          </div>
          <div className="stream-onair-progress">
            <ProgressBar value={Math.min(live.packsOpened, live.packsPlanned)} max={Math.max(1, live.packsPlanned)} tone="accent" label="Break packs opened" />
            <span>{live.packsOpened}/{live.packsPlanned} packs opened</span>
          </div>
        </section>
        <div className="stream-live-grid">
          <div className="stream-live-main">
            <section className="stream-panel">
              <div className="stream-sec-head">
                <h3><Icon name="layers" size={15} /> The spots</h3>
                <span className="stream-sec-note">{liveBreak.spotsSold}/{liveBreak.spotsTotal} sold</span>
              </div>
              <p className="stream-lead">Sell spots from chat — holders keep every pull from their Pokémon team. Unsold spots are yours: their pulls stay with the house.</p>
              <div className="stream-spots-grid">
                {liveBreak.spots.map((s) => (
                  <div key={s.id} className="stream-spot">
                    <div className="stream-spot-head">
                      <b>{s.team}</b>
                      <span>{fmtUsd(s.payout)} earned</span>
                    </div>
                    <div className="stream-spot-meta">{s.holder} · {s.pulls} pull{s.pulls === 1 ? '' : 's'}</div>
                  </div>
                ))}
              </div>
              {liveBreak.openTeams.length > 0 && (
                <div className="stream-sell-box">
                  <div className="stream-sell-head">
                    <b>Sell a spot</b>
                    <span className="stream-meta">{fmtUsd(liveBreak.spotPrice)} a spot · this room looks like a {fmtUsd(liveBreak.roomBand.low)}–{fmtUsd(liveBreak.roomBand.high)} crowd</span>
                  </div>
                  {live.packsOpened >= live.packsPlanned && (
                    <div className="stream-warn-line">
                      The packs are open — spots are closed. Spots buy rips, so a spot sold now would buy nothing.
                    </div>
                  )}
                  <div className="stream-team-list">
                    {liveBreak.openTeams.map((t) => (
                      <button key={t} className="small" disabled={busy || live.packsOpened >= live.packsPlanned} onClick={() => sellSpot(t)}>
                        + {t}
                      </button>
                    ))}
                  </div>
                  <div className="stream-inline-form">
                    <input
                      className="stream-input is-price"
                      type="number"
                      min="0.25"
                      step="0.25"
                      aria-label="New spot price"
                      value={cutInput}
                      onChange={(e) => setCutInput(e.target.value)}
                      placeholder={liveBreak.spotPrice.toFixed(2)}
                      disabled={busy}
                    />
                    <button
                      className="small"
                      disabled={busy || !cutInput || Number(cutInput) <= 0 || Number(cutInput) >= liveBreak.spotPrice}
                      onClick={cutPrice}
                    >
                      Cut the ask
                    </button>
                    <span className="stream-hint">spots already sold keep the price they paid</span>
                  </div>
                </div>
              )}
            </section>
            <section className="stream-panel">
              <div className="stream-sec-head">
                <h3><Icon name="camera" size={15} /> Last pack on camera</h3>
              </div>
              {!lastBreakRip ? (
                <UiEmpty icon="package" title="Rip the first pack of the break" text="Every pull goes to its team's spot — or to the house." />
              ) : (
                <div className="stream-rip-grid">
                  {lastBreakRip.cards?.map((c, i) => (
                    <button type="button" key={i} className="stream-rip-card" onClick={() => openCard(c.cardId)} aria-label={`Open ${c.name}`}>
                      <CardImgById cardId={c.cardId} name={c.name} />
                      <span className="stream-rip-foot">
                        <span className="stream-tag">{c.spot ?? 'HOUSE'}</span>
                        <span className="stream-rip-price">{fmtUsd(c.value)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {lastBreakRip?.ok && lastBreakRip.packBest && (
                <div className="stream-callout is-best">
                  <Icon name="flame" size={15} />
                  <span>Pack best: <b>{lastBreakRip.packBest.name}</b> ({fmtUsd(lastBreakRip.packBest.value)})
                  {lastBreakRip.packBest.holder ? <> → {lastBreakRip.packBest.holder} ({lastBreakRip.packBest.team})</> : <> → house keeps it</>}</span>
                </div>
              )}
              {lastBreakRip?.donations && lastBreakRip.donations.length > 0 && (
                <div className="stream-callout is-tip">
                  <Icon name="hand-coins" size={15} />
                  <span>{lastBreakRip.donations.map((d) => `${d.who} tipped ${fmtUsd(d.amount)} — ${d.text}`).join(' · ')}</span>
                </div>
              )}
            </section>
          </div>
          <aside className="stream-chat-panel">
            <div className="stream-sec-head">
              <h3><Icon name="message-circle" size={15} /> Break chat</h3>
              <span className="stream-sec-note">live</span>
            </div>
            <ChatBox lines={chat} />
          </aside>
        </div>
      </div>
    )
  }
  if (live) {
    return (
      <div className="stream-page">
        <StreamHead live />
        <section className="stream-onair" aria-label="Live stream">
          <div className="stream-onair-head">
            <div className="stream-onair-id">
              <span className="stream-live-pill"><span className="stream-live-dot" aria-hidden /> LIVE</span>
              <div className="stream-onair-title">
                <span className="stream-kicker"><Icon name="radio" size={13} /> On air</span>
                <h2>{live.product.name}</h2>
                <div className="stream-meta">
                  Pack {live.packsOpened} of {live.packsPlanned} · best pull {live.best ? `${live.best.name} (${fmtUsd(live.best.value)})` : '— none yet'}
                </div>
              </div>
            </div>
            <div className="stream-onair-side">
              <span className="stream-viewers"><Icon name="eye" size={15} /> {viewers || live.viewers}</span>
              <span className="stream-tips">tips {fmtUsd(live.donationsTotal)}</span>
              {channel.contract && channel.contract.kind === live.product.kind && (
                <span className="stream-sponsor-chip" title={`Sponsor deal: ${fmtUsd(channel.contract.payoutPerPack)} per pack`}>
                  <Icon name="briefcase" size={13} /> {channel.contract.brand} · {channel.contract.packsDelivered}/{channel.contract.packsRequired} sponsored
                </span>
              )}
              <button className="primary" disabled={busy || !!lastRip?.streamDone} onClick={rip}>
                {busy ? 'Ripping…' : lastRip?.streamDone ? 'Queue empty' : <><Icon name="tv" size={15} /> Rip next pack</>}
              </button>
              <button
                disabled={busy}
                onClick={end}
                title={live.packsPlanned > live.packsOpened
                  ? `End stream — ${live.packsPlanned - live.packsOpened} unopened pack${live.packsPlanned - live.packsOpened === 1 ? '' : 's'} will be refunded`
                  : 'End stream'}
              >End stream</button>
            </div>
          </div>
          <div className="stream-onair-progress">
            <ProgressBar value={Math.min(live.packsOpened, live.packsPlanned)} max={Math.max(1, live.packsPlanned)} tone="accent" label="Packs opened" />
            <span>{live.packsOpened}/{live.packsPlanned} packs opened</span>
          </div>
          {lastRip && lastRip.ok && lastRip.viewerDelta != null && lastRip.viewerDelta !== 0 && (
            <div className={`stream-viewer-delta${lastRip.viewerDelta > 0 ? ' is-up' : ' is-down'}`}>
              <Icon name={lastRip.sponsored ? 'briefcase' : 'trending'} size={14} />
              {lastRip.viewerDelta > 0 ? `+${lastRip.viewerDelta}` : lastRip.viewerDelta} viewers after that pack
              {lastRip.sponsored && lastRip.viewerDelta > 0 && ' — sponsor push boosting the room'}
              {lastRip.sponsored && lastRip.viewerDelta < 0 && ' — sponsor promo softening the loss'}
            </div>
          )}
        </section>

        <LotBoard
          lots={channel.lots}
          busy={busy}
          pick={pickInv}
          setPick={setPickInv}
          start={lotStart}
          setStart={setLotStart}
          reserve={lotReserve}
          setReserve={setLotReserve}
          onList={listLot}
          onStackList={listStack}
          onOpen={openCard}
          now={Date.now()}
        />

        <div className="stream-live-grid">
          <div className="stream-live-main">
            <section className="stream-panel">
              <div className="stream-sec-head">
                <h3><Icon name="camera" size={15} /> Last pack on camera</h3>
                {lastRip?.cards?.length ? <span className="stream-sec-note">{lastRip.cards.length} cards</span> : null}
              </div>
              {!lastRip ? (
                <UiEmpty icon="tv" title="Open your first pack on stream" text="Chat is waiting. Don't fumble the shuffle." />
              ) : (
                <div className="stream-rip-grid">
                  {lastRip.cards?.map((c, i) => (
                    <button type="button" key={i} className="stream-rip-card" onClick={() => openCard(c.cardId)} aria-label={`Open ${c.name}`}>
                      <CardImgById cardId={c.cardId} name={c.name} />
                      <span className="stream-rip-foot">
                        <span className="stream-tag">{c.isHit ? 'HIT' : '—'}</span>
                        <span className="stream-rip-price">{fmtUsd(c.value)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {lastRip?.donations && lastRip.donations.length > 0 && (
                <div className="stream-callout is-tip">
                  <Icon name="hand-coins" size={15} />
                  <span>{lastRip.donations.map((d) => `${d.who} tipped ${fmtUsd(d.amount)} — ${d.text}`).join(' · ')}</span>
                </div>
              )}
            </section>
          </div>
          <aside className="stream-chat-panel">
            <div className="stream-sec-head">
              <h3><Icon name="message-circle" size={15} /> Stream chat</h3>
              <span className="stream-sec-note">live</span>
            </div>
            <ChatBox lines={chat} />
          </aside>
        </div>
      </div>
    )
  }

  // Offline — channel hub + go-live setup.
  const product = products.find((p) => p.id === selProduct)
  const price = product ? product.market_price ?? product.msrp : 0
  // A break bought every pack it rips when it opened, so going live is free for
  // it; a normal stream buys its packs here.
  const breakWaiting = breakState && breakState.status === 'selling' && !breakState.live
  const cost = breakWaiting ? 0 : Math.round(price * packs * 100) / 100
  const breakCost = Math.round(price * breakPacks * 100) / 100
  // What one box holds: bundle 6, ETB 9, half display 18, display 36. The panels
  // below buy BOXES; the break and the stream queue the packs inside them, which
  // is why an 18-pack display now reads "18 packs to rip" instead of "1".
  const selPerBox = Math.max(1, product?.packs ?? 1)

  return (
    <div className="stream-page">
      <StreamHead />
      <div className="stream-stats">
        <StatTile icon="users" label="Followers" value={channel.followers} note="Channel audience" />
        <StatTile icon="radio" label="Streams" value={channel.totalStreams} note="Broadcasts run" />
        <StatTile icon="package" label="Packs ripped live" value={channel.totalPacks} note="Opened on stream" />
        <StatTile icon="banknote" label="Tips earned" value={fmtUsd(channel.totalDonations)} tone="positive" note="From viewers" />
        <StatTile icon="trophy" label="Channel best pull" value={channel.bestCardName ?? '—'} note={channel.bestCardName ? fmtUsd(channel.bestCardValue ?? 0) : 'No pulls yet'} />
      </div>

      {breakState && breakState.status === 'selling' && (
        <section className="stream-panel is-warn">
          <div className="stream-sec-head">
            <div>
              <span className="stream-kicker"><Icon name="package" size={13} /> Break pending</span>
              <h3>{breakState.productName}</h3>
            </div>
            <button className="small" onClick={cancelBreak}>Cancel break (refund)</button>
          </div>
          <p className="stream-lead">
            {breakState.packs} pack{breakState.packs === 1 ? '' : 's'} · {breakState.spotsTotal} spots · go live to put them on
            sale. Product cost {fmtUsd(breakState.productCost)} is already out of pocket.
          </p>
          {/* The number is yours before the room exists — nothing has been
              shown or sold, so a bad ask gets fixed here, not mid-stream. */}
          <div className="stream-inline-form">
            <span className="stream-price-line">
              <b>{fmtUsd(breakState.spotPrice)}</b> a spot · even split <b>{fmtUsd(breakState.evenSplit)}</b>
            </span>
            <input
              className="stream-input is-price"
              type="number"
              min="0.25"
              step="0.25"
              aria-label="Spot price"
              value={cutInput}
              onChange={(e) => setCutInput(e.target.value)}
              placeholder={breakState.spotPrice.toFixed(2)}
              disabled={busy}
            />
            <button
              className="small"
              disabled={busy || !cutInput || Number(cutInput) <= 0 || Number(cutInput) === breakState.spotPrice}
              onClick={cutPrice}
            >
              {Number(cutInput) > breakState.spotPrice ? 'Raise the ask' : 'Set the ask'}
            </button>
            <span className="stream-hint">nothing is sold yet — set it or cut it before you go live</span>
          </div>
        </section>
      )}

      <div className="stream-desk">
        <section className="stream-panel">
          <div className="stream-sec-head">
            <div>
              <span className="stream-kicker"><Icon name="package" size={13} /> Case breaks</span>
              <h3>Open a case break</h3>
            </div>
          </div>
          <div className="stream-tips-list">
            <div className="stream-tip"><span className="stream-tip-icon"><Icon name="card" size={14} /></span><span><b>Buy first</b> — the product is out of pocket before a spot sells</span></div>
            <div className="stream-tip"><span className="stream-tip-icon"><Icon name="ticket" size={14} /></span><span><b>Sell {SPOT_MIN}–{SPOT_MAX} spots</b> — at your price; every pull goes to that Pokémon's holder</span></div>
            <div className="stream-tip"><span className="stream-tip-icon"><Icon name="chart" size={14} /></span><span><b>Unsold spots</b> — mean the house keeps those pulls; a full sellout is pure margin</span></div>
          </div>
          {products.length === 0 ? (
            <UiEmpty icon="package" title="Nothing to break" text="Seed the pack shop catalog first." />
          ) : (
            <>
              <div className="stream-form">
                <label className="stream-field is-wide">
                  <span className="stream-label">Product</span>
                  <select
                    className="stream-select"
                    value={selProduct}
                    onChange={(e) => {
                      setSelProduct(e.target.value)
                      setPriceInput('')
                    }}
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {fmtUsd(p.market_price ?? p.msrp)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="stream-field is-num">
                  <span className="stream-label">Spots</span>
                  <input
                    className="stream-input"
                    type="number"
                    aria-label="Break spots"
                    min={SPOT_MIN}
                    max={SPOT_MAX}
                    value={spotsInput}
                    onChange={(e) => setSpotsInput(Math.max(SPOT_MIN, Math.min(SPOT_MAX, Number(e.target.value) || SPOT_MIN)))}
                  />
                </label>
                <label className="stream-field is-num" title="Boxes are bought now — a bundle holds 6 packs, an ETB 9, a half display 18, a display 36, and the break rips every pack inside. The suggested ask splits the whole box across the board">
                  <span className="stream-label">Boxes</span>
                  <input
                    className="stream-input"
                    type="number"
                    aria-label="Break boxes"
                    min={1}
                    max={20}
                    value={breakPacks}
                    onChange={(e) => setBreakPacks(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                  />
                </label>
                <label className="stream-field is-num" title="Leave blank for the suggested ask: even split + 10% house margin">
                  <span className="stream-label">Spot price</span>
                  <input
                    className="stream-input"
                    type="number"
                    min={0.25}
                    step={0.25}
                    placeholder={`auto · ${(() => {
                      const p = products.find((x) => x.id === selProduct)
                      const unit = p ? p.market_price ?? p.msrp : 0
                      return fmtUsd(Math.max(0.5, Math.ceil(((unit * breakPacks * 1.1) / Math.max(SPOT_MIN, Math.min(SPOT_MAX, spotsInput))) * 2) / 2))
                    })()}`}
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                  />
                </label>
                <div className="stream-form-action">
                  <button className="primary" disabled={busy || !selProduct} onClick={() => { void createBreak() }}>
                    {busy ? 'Listing…' : <><Icon name="package" size={15} /> Open the break</>}
                  </button>
                </div>
              </div>
              <div className="stream-cost-line">
                out of pocket{' '}
                {fmtUsd(
                  (products.find((p) => p.id === selProduct)?.market_price ?? products.find((p) => p.id === selProduct)?.msrp ?? 0) *
                    breakPacks,
                )}{' '}
                for {breakPacks} box{breakPacks === 1 ? '' : 'es'} — {breakPacks * selPerBox} pack{breakPacks * selPerBox === 1 ? '' : 's'}
              </div>
            </>
          )}
          {confirm === 'break' && (
            <div className="stream-confirm">
              <span>
                This spends <b>{fmtUsd(breakCost)}</b> on {breakPacks} box{breakPacks === 1 ? '' : 'es'} ({breakPacks * selPerBox} packs) — {pctOfCash(breakCost)}% of your cash.
              </span>
              <div className="stream-confirm-actions">
                <button className="primary small" disabled={busy} onClick={() => { void createBreak(true) }}>Yes, buy the packs</button>
                <button className="small" onClick={() => setConfirm(null)}>Not now</button>
              </div>
            </div>
          )}
        </section>

        <section className="stream-panel stream-go-live">
          <div className="stream-sec-head">
            <div>
              <span className="stream-kicker"><Icon name="signal" size={13} /> Broadcast setup</span>
              <h3>Go live</h3>
            </div>
          </div>
          <p className="stream-lead">The cards stay yours unless you put one on the block — a stream pays in tips, followers and whatever actually sells. Cost below is just buying the product.</p>
          {products.length === 0 ? (
            <UiEmpty icon="package" title="No streamable products" text="Seed the pack shop catalog first." />
          ) : (
            <div className="stream-form">
              <label className="stream-field is-wide">
                <span className="stream-label">Product</span>
                <select className="stream-select" value={selProduct} onChange={(e) => setSelProduct(e.target.value)}>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {fmtUsd(p.market_price ?? p.msrp)}
                    </option>
                  ))}
                </select>
              </label>
              {breakWaiting && breakState ? (
                <div className="stream-field is-wide">
                  <span className="stream-label">Packs</span>
                  <span className="stream-buy-note">packs <b>{breakState.packs}</b> — bought with the break</span>
                </div>
              ) : (
                <label className="stream-field is-num" title="Boxes, not packs — a display of 36 queued to rip all 36">
                  <span className="stream-label">Boxes</span>
                  <input
                    className="stream-input"
                    type="number"
                    aria-label="Stream boxes"
                    min={1}
                    max={20}
                    value={packs}
                    onChange={(e) => setPacks(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                  />
                </label>
              )}
              <div className="stream-form-action">
                <button className="primary" disabled={busy || !selProduct} onClick={() => { void goLive() }}>
                  {busy ? 'Starting…' : <><Icon name={breakState && breakState.status === 'selling' ? 'signal' : 'play'} size={15} /> {breakState && breakState.status === 'selling' ? 'Go live — open the break' : 'Go live'}</>}
                </button>
              </div>
            </div>
          )}
          <div className="stream-cost-line">
            cost {fmtUsd(cost)}{breakWaiting ? '' : ` for ${packs * selPerBox} pack${packs * selPerBox === 1 ? '' : 's'}`}
          </div>
          {breakState && breakState.status === 'selling' && (
            <div className="stream-hint">the break rides this stream — its packs are already paid for</div>
          )}
          {confirm === 'live' && (
            <div className="stream-confirm">
              <span>
                Going live spends <b>{fmtUsd(cost)}</b> on {packs} box{packs === 1 ? '' : 'es'} ({packs * selPerBox} packs) — {pctOfCash(cost)}% of your cash.
              </span>
              <div className="stream-confirm-actions">
                <button className="primary small" disabled={busy} onClick={() => { void goLive(true) }}>Yes, go live</button>
                <button className="small" onClick={() => setConfirm(null)}>Not now</button>
              </div>
            </div>
          )}
        </section>
      </div>

      <SponsorSection
        contract={channel.contract ?? null}
        offers={channel.offers ?? []}
        busy={busy}
        onAccept={acceptOffer}
        onDecline={declineOffer}
      />

      <AnalyticsSection followers={channel.followers} />

      <section className="stream-section">
        <h2 className="stream-section-title"><Icon name="history" size={17} /> Recent streams</h2>
        <StreamHistory />
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------
// SELL LIVE — one card on the block, a reserve the room may not reach, and the
// receipts underneath. This is the half of a real channel that ripping never
// covered: a sale has to be earned, and an unsold lot is a normal night.
// ---------------------------------------------------------------------------
function LotBoard({ lots, busy, pick, setPick, start, setStart, reserve, setReserve, onList, onStackList, onOpen, now }: {
  lots: { live: StreamLot | null; queued: StreamLot | null; recent: StreamLot[]; totals: StreamLotTotals } | null
  busy: boolean
  pick: number | null
  setPick: (id: number | null) => void
  start: string
  setStart: (v: string) => void
  reserve: string
  setReserve: (v: string) => void
  onList: () => void
  onStackList: (ids: number[], start: string, reserve: string) => void
  onOpen: (id: string) => void
  now: number
}) {
  const lot = lots?.live ?? null
  const totals = lots?.totals
  const secs = lot ? Math.max(0, Math.ceil((new Date(lot.endsAt).getTime() - now) / 1000)) : 0
  const bid = lot?.currentBid ?? 0
  const met = lot ? bid >= lot.reserve : false
  // THE WHOLE BINDER IS SELLABLE. The picker used to be handed the most valuable
  // cards among the newest few hundred rows, so a card that had been in the
  // collection for months simply could not be listed. It now asks the server for
  // a page, which reads every ungraded copy and ranks the matches by value; text
  // is what narrows the list.
  const [mode, setMode] = useState<'single' | 'stack'>('single')
  const [stackIds, setStackIds] = useState<number[]>([])
  const queued = lots?.queued ?? null
  // A single waits for an empty block; a stack may be built while one is being
  // bid on, as long as nothing is already queued behind it.
  const blocked = busy || (mode === 'single' ? !!lot || !!queued : !!queued)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<StreamSellable[]>([])
  const [total, setTotal] = useState(0)
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    const t = setTimeout(() => {
      setLoading(true)
      api.streamSellable(q, 100, mode === 'stack' ? 2 : 0)
        .then((r) => {
          if (!alive) return
          setRows(r.items)
          setTotal(r.total)
          setTruncated(r.truncated)
        })
        .catch(() => { if (alive) { setRows([]); setTotal(0); setTruncated(false) } })
        .finally(() => { if (alive) setLoading(false) })
    }, q ? 250 : 0)
    return () => { alive = false; clearTimeout(t) }
  }, [q, mode])
  const picked = rows.find((s) => s.id === pick) ?? null

  // Stacks: pick from the cheap end of the binder, price the pile, put it up.
  const [quote, setQuote] = useState<{ market: number; count: number; distinctSets: number; viewers: number; band: { low: number; high: number }; buylist: { low: number; high: number } } | null>(null)
  useEffect(() => {
    if (mode !== 'stack' || stackIds.length < 10) {
      setQuote(null)
      return
    }
    let alive = true
    const t = setTimeout(() => {
      api
        .stackQuote(stackIds)
        .then((r) => {
          if (!alive) return
          setQuote(r.ok && r.band && r.buylist ? { market: r.market ?? 0, count: r.count ?? stackIds.length, distinctSets: r.distinctSets ?? 0, viewers: r.viewers ?? 0, band: r.band, buylist: r.buylist } : null)
        })
        .catch(() => { if (alive) setQuote(null) })
    }, 250)
    return () => { alive = false; clearTimeout(t) }
  }, [stackIds, mode])
  // A stack's ask starts at 60% of the pile and its reserve at 75%, the same
  // shape a single lot uses.
  useEffect(() => {
    if (mode !== 'stack' || !quote) return
    if (!start) setStart(String(Math.round(quote.market * 0.6)))
    if (!reserve) setReserve(String(Math.round(quote.market * 0.75)))
  }, [quote?.market, mode])

  return (
    <section className="stream-panel stream-lot-panel">
      <div className="stream-sec-head">
        <div>
          <span className="stream-kicker"><Icon name="gavel" size={13} /> Live selling</span>
          <h3>Sell live</h3>
        </div>
        {totals && totals.listed > 0 && (
          <div className="stream-lot-totals">
            <span>{totals.sold}/{totals.listed} sold · {totals.sellThrough}%</span>
            <span>net <b className="is-good">{fmtUsd(totals.net)}</b> <span className="stream-faint">after {totals.feePct}%</span></span>
          </div>
        )}
      </div>
      <p className="stream-lead">
        The room bids what it thinks the card is worth — a lot under your reserve goes straight back to the binder. A stack sells 10–40 junk cards as one pile.
      </p>

      <div className="stream-board-grid">
        <div className="stream-board-side">
          <div className={`stream-block-card${lot ? ' is-live' : ''}`}>
            <div className="stream-block-label">On the block</div>
            {lot ? (
              <>
                {lot.kind === 'stack' ? (
                  <div className="stream-block-stack"><Icon name="layers" size={18} /> {lot.cards} cards · one buyer takes the whole pile</div>
                ) : lot.image ? (
                  <button type="button" className="stream-block-art" onClick={() => onOpen(lot.cardId)} aria-label={`Open ${lot.name}`}>
                    <img src={lot.image} alt={lot.name} />
                  </button>
                ) : null}
                <div className="stream-block-name">{lot.name}</div>
                <div className="stream-block-meta">market {fmtUsd(lot.market)}</div>
                <div className="stream-block-stats">
                  <div className="stream-block-stat"><span>Bid</span><b>{lot.bids > 0 ? fmtUsd(bid) : '—'}</b></div>
                  <div className="stream-block-stat"><span>Bids</span><b>{lot.bids}</b></div>
                  <div className="stream-block-stat"><span>Left</span><b className={secs < 12 ? 'is-bad' : undefined}>{secs}s</b></div>
                </div>
                <div className="stream-block-meta">reserve {fmtUsd(lot.reserve)}</div>
                <div className={`stream-block-state${met ? ' is-good' : ' is-warn'}`}>
                  {met ? 'reserve met — it sells at the hammer' : `needs ${fmtUsd(lot.reserve - bid)} more to sell`}
                </div>
              </>
            ) : (
              <div className="stream-block-empty">Nothing up. Pick a card and put it on.</div>
            )}
          </div>

          {queued && (
            <div className="stream-block-card">
              <div className="stream-block-label">Next up</div>
              <div className="stream-block-name">{queued.name}</div>
              <div className="stream-block-meta">market {fmtUsd(queued.market)}</div>
              <div className="stream-block-meta">opens {fmtUsd(queued.start)} · reserve {fmtUsd(queued.reserve)}</div>
              <div className="stream-block-state is-warn">waits for the hammer</div>
            </div>
          )}
        </div>

        <div className="stream-builder">
          <div className="stream-builder-top">
            <b className="stream-builder-title">Put it up</b>
            <button
              type="button"
              className={mode === 'single' ? 'primary small' : 'small'}
              aria-pressed={mode === 'single'}
              disabled={busy}
              onClick={() => { setMode('single'); setStackIds([]) }}
            >
              One card
            </button>
            <button
              type="button"
              className={mode === 'stack' ? 'primary small' : 'small'}
              aria-pressed={mode === 'stack'}
              disabled={busy}
              onClick={() => { setMode('stack'); setStackIds([]) }}
            >
              A stack
            </button>
            <span className="stream-hint">
              {mode === 'stack' ? '10–40 cards, none over $2, sold as one pile' : 'one card, one ask'}
            </span>
          </div>

          <div className="stream-picker">
            <div className="stream-search-wrap">
              <Icon name="search" size={15} className="stream-search-ico" />
              <input
                className="stream-search"
                type="search"
                value={q}
                placeholder={mode === 'stack' ? 'Search the cheap end — name, set or card id' : 'Search the binder — name, set or card id'}
                aria-label="Search your binder"
                disabled={blocked}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <div className="stream-results" role="listbox" aria-label="Cards you can sell">
              {loading && rows.length === 0 && <div className="stream-result-empty">Reading the binder…</div>}
              {!loading && rows.length === 0 && (
                <div className="stream-result-empty">
                  {q ? `No ungraded card matches “${q}”.` : 'No free cards in the binder — everything is listed, graded or already escrowed.'}
                </div>
              )}
              {rows.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="option"
                  aria-selected={mode === 'stack' ? stackIds.includes(s.id) : pick === s.id}
                  className={`stream-result ${(mode === 'stack' ? stackIds.includes(s.id) : pick === s.id) ? 'is-on' : ''}`}
                  disabled={blocked}
                  onClick={() => {
                    if (mode === 'stack') {
                      setStackIds((ids) => ids.includes(s.id) ? ids.filter((x) => x !== s.id) : ids.length >= 40 ? ids : [...ids, s.id])
                      return
                    }
                    setPick(s.id)
                    setStart(String(Math.round(s.market * 0.25 * 100) / 100))
                    setReserve(String(Math.round(s.market * 0.65 * 100) / 100))
                  }}
                >
                  {s.image ? <img src={s.image} alt="" /> : <span className="stream-result-ph" />}
                  <span className="stream-result-main">
                    <b>{s.name}</b>
                    <em>
                      {s.set}{s.number ? ` · ${s.number}` : ''}{s.quantity > 1 ? ` · ×${s.quantity}` : ''}
                    </em>
                  </span>
                  <span className="stream-result-price">{fmtUsd(s.market)}</span>
                </button>
              ))}
            </div>
            <div className="stream-picker-count">
              {mode === 'stack'
                ? `${total} ${total === 1 ? 'copy' : 'copies'} under $2${truncated ? ` · showing the ${rows.length} cheapest` : ''}`
                : `${total} ungraded ${total === 1 ? 'copy' : 'copies'} in the binder${truncated ? ` · showing the ${rows.length} most valuable — search to narrow it` : ''}`}
            </div>
          </div>

          {mode === 'stack' && (
            <div className={`stream-stack-box${stackIds.length >= 10 ? ' is-ready' : ''}`}>
              <div className="stream-stack-head">
                <span>
                  <b>{stackIds.length}</b> picked{quote ? ` · market ${fmtUsd(quote.market)} across ${quote.distinctSets} set${quote.distinctSets === 1 ? '' : 's'}` : ''}
                </span>
                <span className="stream-stack-actions">
                  <button
                    type="button"
                    className="small"
                    disabled={busy || !!queued}
                    onClick={async () => {
                      // The server spreads the pick across the WHOLE cheap pool,
                      // so the pile is not limited to the page the picker holds.
                      const r = await api.stackFill(20, 2).catch(() => null)
                      if (r?.ok && r.ids?.length) setStackIds(r.ids)
                    }}
                  >
                    Fill 20
                  </button>
                  <button type="button" className="small" disabled={busy || stackIds.length === 0} onClick={() => setStackIds([])}>
                    Clear
                  </button>
                </span>
              </div>
              {quote ? (
                <div className="stream-hint">
                  the room looks like <b>{fmtUsd(quote.band.low)}–{fmtUsd(quote.band.high)}</b>
                  <span className="stream-faint"> · the buylist pays {fmtUsd(quote.buylist.low)}–{fmtUsd(quote.buylist.high)} now{quote.viewers === 0 ? ' · nobody watching yet, so no froth' : ''}</span>
                </div>
              ) : (
                <div className="stream-hint">Pick at least 10 cards under $2. A stack only pays while a room is watching.</div>
              )}
            </div>
          )}

          <div className="stream-lot-form">
            <label className="stream-field is-num">
              <span className="stream-label">Opens at</span>
              <input className="stream-input" type="number" min={0.99} step={0.5} value={start} onChange={(e) => setStart(e.target.value)} disabled={blocked} />
            </label>
            <label className="stream-field is-num">
              <span className="stream-label">Reserve</span>
              <input className="stream-input" type="number" min={0.99} step={0.5} value={reserve} onChange={(e) => setReserve(e.target.value)} disabled={blocked} />
            </label>
          </div>
          <div className="stream-lot-actions">
            {queued ? (
              <span className="stream-hint">One pile is already waiting for the hammer — it takes the block when this lot settles.</span>
            ) : mode === 'stack' ? (
              <button className="primary" disabled={busy || stackIds.length < 10} onClick={() => { onStackList(stackIds, start, reserve); setStackIds([]) }}>
                {lot ? 'Queue the stack behind this lot' : 'Put the stack on the block'}
              </button>
            ) : lot ? (
              <span className="stream-hint">One lot at a time — hammer what is on camera before the next single goes up. A stack can be queued behind it.</span>
            ) : (
              <button className="primary" disabled={busy || !pick} onClick={onList}>
                Put it on the block
              </button>
            )}
            {mode === 'single' && picked && Number(reserve) > 0 && (
              <span className="stream-hint">at the reserve you'd net {fmtUsd(Number(reserve) * 0.92)}</span>
            )}
          </div>
          <div className="stream-hint">
            A thin room has a low ceiling: real sales need an audience. Tips, followers and sales all land when you wrap.
          </div>
        </div>
      </div>

      {lots && lots.recent.length > 0 && (
        <div className="stream-lot-recent">
          {lots.recent.map((r) => (
            <span key={r.id} className={`stream-lot-pill${r.status === 'sold' ? ' is-sold' : ' is-passed'}`}>
              {r.status === 'sold' ? `SOLD · ${r.name} · ${fmtUsd(r.soldPrice ?? 0)}` : `PASSED · ${r.name}`}
            </span>
          ))}
        </div>
      )}
    </section>
  )
}

function StreamHead({ live = false }: { live?: boolean }) {
  return (
    <header className="stream-hero">
      <span className="stream-hero-mark" aria-hidden><Icon name="mic" size={24} /></span>
      <div className="stream-hero-main">
        <span className="stream-kicker"><Icon name="radio" size={13} /> Broadcast studio</span>
        <h1 className="stream-title">Stream</h1>
        <div className="stream-sub">Run your own pack-opening stream — real product, real rips, a card on the block and chat that never sleeps.</div>
      </div>
      <div className="stream-hero-side">
        <span className={`stream-status-chip${live ? ' is-live' : ''}`}>
          <Icon name={live ? 'signal' : 'radio'} size={14} /> {live ? 'On air' : 'Studio ready'}
        </span>
      </div>
    </header>
  )
}

function SponsorSection({
  contract,
  offers,
  busy,
  onAccept,
  onDecline,
}: {
  contract: import('../api').SponsorContract | null
  offers: import('../api').SponsorOffer[]
  busy: boolean
  onAccept: (id: number) => void
  onDecline: (id: number) => void
}) {
  const safeOffers = offers ?? []
  return (
    <div className="stream-sponsor-wrap">
      {contract && (
        <section className="stream-panel stream-sponsor">
          <div className="stream-sec-head">
            <div>
              <span className="stream-kicker"><Icon name="briefcase" size={13} /> Sponsor deal</span>
              <h3>{contract.brand}</h3>
            </div>
            <span className={`stream-status-pill${contract.remaining === 0 ? ' is-good' : ''}`}>
              {contract.remaining === 0
                ? <><Icon name="circle-check" size={13} /> Delivered — pays at stream end</>
                : `${contract.packsDelivered}/${contract.packsRequired} delivered · ${contract.remaining} to go`}
            </span>
          </div>
          <p className="stream-lead">
            Open {contract.packsRequired} {contract.kind} pack{contract.packsRequired === 1 ? '' : 's'} on stream — {fmtUsd(contract.payoutPerPack)} each + {contract.followerBonus} followers on completion
          </p>
          <ProgressBar value={Math.min(contract.packsDelivered, contract.packsRequired)} max={Math.max(1, contract.packsRequired)} tone={contract.remaining === 0 ? 'positive' : 'accent'} label="Sponsor packs delivered" />
          <div className="stream-meta">worth {fmtUsd(contract.payoutPerPack * contract.packsRequired)} total</div>
        </section>
      )}
      {safeOffers.length > 0 && (
        <section className="stream-section">
          <h3 className="stream-section-title"><Icon name="inbox" size={16} /> Sponsor offers</h3>
          <div className="stream-offers-grid">
            {safeOffers.map((o) => (
              <div key={o.id} className="stream-offer">
                <div className="stream-offer-head">
                  <div>
                    <b>{o.brand}</b>
                    <div className="stream-quote">"{o.tagline}"</div>
                  </div>
                  <span className="stream-tag">{o.kind}</span>
                </div>
                <div className="stream-offer-facts">
                  <b>{o.packsRequired}</b> × {o.kind} pack{o.packsRequired === 1 ? '' : 's'} · <b className="is-good">{fmtUsd(o.totalPayout)}</b> ({fmtUsd(o.payoutPerPack)}/pack) · +{o.followerBonus} followers
                </div>
                <div className="stream-offer-actions">
                  <button className="small" disabled={busy} onClick={() => onDecline(o.id)}>Pass</button>
                  <button className="primary small" disabled={busy || !!contract} onClick={() => onAccept(o.id)}>
                    {contract ? 'Deal active' : 'Sign deal'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function AnalyticsSection({ followers }: { followers: number }) {
  const [data, setData] = useState<import('../api').StreamAnalytics | null>(null)
  useEffect(() => {
    api.streamAnalytics().then(setData).catch(() => setData(null))
  }, [])
  if (!data || data.totals.streams === 0) return null
  const maxPeak = Math.max(...data.history.map((h) => h.peak), 1)
  const maxFpp = Math.max(...data.ranking.map((r) => r.followersPerPack), 0.001)

  return (
    <section className="stream-panel stream-analytics">
      <div className="stream-sec-head">
        <div>
          <span className="stream-kicker"><Icon name="chart" size={13} /> Performance</span>
          <h3>Channel analytics</h3>
        </div>
      </div>
      <div className="stream-mini-stats">
        <div className="stream-mini-stat"><span>Followers / stream</span><b>+{data.totals.followersPerStream}</b></div>
        <div className="stream-mini-stat"><span>Avg peak viewers</span><b>{data.totals.avgPeak}</b></div>
        <div className="stream-mini-stat"><span>Followers gained</span><b className="is-good">+{data.totals.followersGained}</b></div>
        <div className="stream-mini-stat"><span>Current followers</span><b>{followers}</b></div>
      </div>

      {data.history.length > 1 && (
        <div className="stream-analytics-block">
          <b className="stream-subhead">Viewer history (peak per stream)</b>
          <div className="stream-bars">
            {[...data.history].reverse().map((h) => (
              <div key={h.id} className="stream-bar-wrap" title={`${h.product} — peak ${h.peak}, +${h.gain ?? '?'} followers`}>
                <div className="stream-bar" style={{ height: `${Math.max(6, (h.peak / maxPeak) * 90)}px` }} />
              </div>
            ))}
          </div>
          <div className="stream-bars-caption">oldest → newest · {data.history.length} streams · followers {followers - data.totals.followersGained} → {followers}</div>
        </div>
      )}

      {data.ranking.length > 0 && (
        <div className="stream-analytics-block">
          <b className="stream-subhead">Growth by product (followers per pack opened)</b>
          <div className="stream-rankings">
            {data.ranking.map((r, i) => (
              <div key={r.product} className="stream-rank-row">
                <span className="stream-rank-name" title={r.product}>
                  {i === 0 && <Icon name="star" size={12} className="stream-star" />}
                  {r.product}
                </span>
                <div className="stream-rank-track">
                  <div className="stream-rank-fill" style={{ width: `${Math.max(4, (r.followersPerPack / maxFpp) * 100)}%` }} />
                </div>
                <span className="stream-rank-meta">
                  +{r.followersPerPack}/pack · {r.streams} stream{r.streams === 1 ? '' : 's'} · peak {r.avgPeak}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

function StreamHistory() {
  const [rows, setRows] = useState<import('../api').StreamHistoryRow[] | null>(null)
  useEffect(() => {
    api.streamHistory().then(setRows).catch(() => setRows([]))
  }, [])
  if (!rows) return null
  if (rows.length === 0) {
    return (
      <div className="stream-empty-line">
        <Icon name="radio" size={15} /> No streams yet — your first broadcast writes itself here.
      </div>
    )
  }
  return (
    <div className="stream-table-wrap">
      <table className="stream-table">
        <thead>
          <tr><th>Product</th><th>Packs</th><th>Peak viewers</th><th>Tips</th><th>Best pull</th><th>Date</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.product}</td>
              <td>{r.packsOpened}</td>
              <td>{r.peakViewers}</td>
              <td>{fmtUsd(r.donationsTotal)}</td>
              <td>{r.best ? `${r.best.name} (${fmtUsd(r.best.value)})` : '—'}</td>
              <td className="stream-table-muted">{new Date(r.startedAt).toLocaleDateString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const CHAT_ICONS: IconName[] = ['user', 'users', 'heart', 'star', 'eye', 'message-circle', 'flame', 'zap', 'ghost', 'sparkles', 'trophy', 'crown']

function chatAvatarIcon(line: StreamChat): IconName {
  if (line.who === 'STREAM' || line.avatar === '\u{1F4E3}') return 'megaphone'
  if (line.who === 'anonymous tip' || line.avatar === '\u{1F4B0}') return 'coins'
  if (line.avatar === '\u{1F528}') return 'gavel'
  if (line.avatar === '\u{1F6AB}') return 'x-circle'
  if (line.avatar === '\u{1F914}') return 'message-circle'
  let sum = 0
  for (let i = 0; i < line.who.length; i += 1) sum = (sum + line.who.charCodeAt(i)) % CHAT_ICONS.length
  return CHAT_ICONS[sum]
}

function ChatBox({ lines }: { lines: StreamChat[] }) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    ref.current?.scrollTo({ top: 999999, behavior: 'smooth' })
  }, [lines.length])
  return (
    <div className="stream-chat-box" ref={ref}>
      {lines.length === 0 && <div className="stream-chat-empty"><Icon name="message-circle" size={15} /> Chat is quiet… rip a pack.</div>}
      {lines.map((l, i) => (
        <div key={i} className={`stream-chat-line${l.who === 'anonymous tip' ? ' is-donation' : ''}${l.who === 'STREAM' ? ' is-system' : ''}`}>
          <span className="stream-chat-avatar"><Icon name={chatAvatarIcon(l)} size={13} /></span>
          <div className="stream-chat-body"><b>{l.who}</b> <span>{l.text}</span></div>
        </div>
      ))}
    </div>
  )
}

// Image lookup with a module-level cache (same pattern as the battle ceremony).
const imgCache = new Map<string, string | null>()
const imgPending = new Set<string>()
const imgWaiters = new Set<() => void>()

function CardImgById({ cardId, name }: { cardId: string; name: string }) {
  const [src, setSrc] = useState<string | null>(imgCache.get(cardId) ?? null)
  useEffect(() => {
    if (imgCache.has(cardId)) { setSrc(imgCache.get(cardId) ?? null); return }
    if (imgPending.has(cardId)) return
    imgPending.add(cardId)
    api.cardDetail(cardId)
      .then((d) => { imgCache.set(cardId, d.card.image_small); imgWaiters.forEach((n) => n()); imgPending.delete(cardId) })
      .catch(() => { imgCache.set(cardId, null); imgPending.delete(cardId) })
  }, [cardId])
  useEffect(() => {
    const notify = () => setSrc(imgCache.get(cardId) ?? null)
    imgWaiters.add(notify)
    return () => { imgWaiters.delete(notify) }
  }, [cardId])
  return <CardImg src={src} alt={name} cardId={cardId} />
}
