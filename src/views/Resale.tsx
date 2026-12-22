import { useEffect, useMemo, useState } from 'react'
import { api, type FlipStock, type ResaleDeal, type ResaleLedger } from '../api'
import { useStore } from '../store'
import { byNum, CardImg, FirstUseTip, fmtUsd, LoadFailure, SortSelect } from '../components'
import { Button, Dialog, EmptyState as UiEmpty, LoadingState, Tabs } from '../ui/components'
import { Icon } from '../ui/icons'
import { variantTag } from '../variant-label'
import { PrebuyInspectButton } from '../ui/PrebuyInspectButton'

// ---------------------------------------------------------------------------
// Resale desk — the business screen.
//
// Three lanes over one standing ledger: the inbox is a stack of notes sellers
// have left on the desk, the shelf is what those lots turned into, and the
// statement is where the money has gone. The ledger tape stays visible in every
// lane, because "am I up?" is the question this screen exists to answer.
// ---------------------------------------------------------------------------

type ResaleTab = 'inbox' | 'stock' | 'ledger'

// Condition colours ride the tokens: a lime '#9acd32' and a bright yellow are
// unreadable as text on the light palettes.
const COND_COLOR: Record<string, string> = {
  NM: 'var(--green)',
  LP: 'var(--gold)',
  MP: 'var(--amber)',
  HP: 'var(--red)',
  DM: 'var(--text-faint)',
}

function untilText(iso: string, now: number): string {
  const ms = new Date(iso).getTime() - now
  if (!Number.isFinite(ms) || ms <= 0) return 'closing'
  const m = Math.round(ms / 60_000)
  if (m < 60) return `${m}m left`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m left`
}

function heldText(iso: string): string {
  const days = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000))
  return days === 0 ? 'today' : `${days}d`
}

const pnl = (n: number) => (n >= 0 ? 'rd-pos' : 'rd-neg')
const sign = (n: number) => (n >= 0 ? '+' : '−')
const cardWord = (n: number) => (n === 1 ? 'card' : 'cards')

export function ResaleView() {
  const { toast, refreshState, openCard, state } = useStore()
  const [tab, setTab] = useState<ResaleTab>('inbox')
  const [inbox, setInbox] = useState<ResaleDeal[] | null>(null)
  const [stock, setStock] = useState<FlipStock | null>(null)
  const [ledger, setLedger] = useState<ResaleLedger | null>(null)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [confirmBuy, setConfirmBuy] = useState<ResaleDeal | null>(null)
  const [busy, setBusy] = useState(false)
  const [stockSort, setStockSort] = useState('edge_desc')
  const [now, setNow] = useState(() => Date.now())
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  // Countdowns want to move; 30s is enough for a two-hour window.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(t)
  }, [])

  const shownLots = useMemo(() => {
    const lots = [...(stock?.lots ?? [])]
    const sorters: Record<string, (a: FlipStock['lots'][number], b: FlipStock['lots'][number]) => number> = {
      edge_desc: byNum((l) => l.marginPct, 'desc'),
      edge_asc: byNum((l) => l.marginPct, 'asc'),
      offer_desc: byNum((l) => l.offer, 'desc'),
      market_desc: byNum((l) => l.market, 'desc'),
      held_desc: byNum((l) => new Date(l.heldSince).getTime(), 'asc'),
    }
    return lots.sort(sorters[stockSort] ?? sorters.edge_desc)
  }, [stock, stockSort])

  const shelfOffer = useMemo(
    () => Math.round(shownLots.reduce((a, l) => a + l.offer, 0) * 100) / 100,
    [shownLots],
  )

  // Each lane answers on its own. A failed read stays null so the lane reports
  // the failure instead of claiming the desk is empty, and the last good data
  // survives a failed refresh.
  const load = () => {
    Promise.allSettled([
      api.resaleInbox().then(setInbox),
      api.resaleStock().then(setStock),
      api.resaleLedger().then(setLedger),
    ]).then((rs) => setStatus(rs.some((r) => r.status === 'fulfilled') ? 'ready' : 'error'))
  }
  useEffect(() => { load() }, [])

  const haggle = async (id: number) => {
    setBusy(true)
    try {
      const r = await api.resaleHaggle(id)
      if (r.ok) {
        toast(r.sellerReply ?? 'Counteroffer received', 'good')
        load()
      } else toast(r.error ?? 'Haggle failed', 'bad')
    } finally { setBusy(false) }
  }

  const buy = async (id: number) => {
    setBusy(true)
    try {
      const r = await api.resaleBuy(id)
      if (r.ok) {
        const bought = r.bought ?? 0
        const short = r.short ?? 0
        const total = bought + short
        toast(
          short > 0
            ? `Bought ${bought} of ${total} ${cardWord(total)} for ${fmtUsd(r.spent ?? 0)} — ${short} stayed with the seller`
            : `Bought ${bought} ${cardWord(bought)} for ${fmtUsd(r.spent ?? 0)} — on the shelf`,
          'good',
        )
        refreshState()
        setExpanded(null)
        load()
        setTab('stock')
      } else toast(r.error ?? 'Buy failed', 'bad')
    } finally { setBusy(false) }
  }

  const walk = async (id: number) => {
    setBusy(true)
    try {
      await api.resaleWalk(id)
      setExpanded(null)
      load()
    } finally { setBusy(false) }
  }

  const instant = async (inventoryId: number) => {
    setBusy(true)
    try {
      const r = await api.resaleInstant(inventoryId)
      if (r.ok) {
        const profit = r.profit ?? 0
        toast(`Sold for ${fmtUsd(r.proceeds ?? 0)} — ${profit >= 0 ? 'profit' : 'loss'} ${fmtUsd(Math.abs(profit))}`, profit >= 0 ? 'good' : 'bad')
        refreshState()
        load()
      } else toast(r.error ?? 'Sale failed', 'bad')
    } finally { setBusy(false) }
  }

  const deals = inbox?.length ?? 0
  const shelfCount = stock?.lots.length ?? 0

  return (
    <div className="rd-page">
      <header className="rd-hero">
        <div className="rd-hero-main">
          <span className="rd-mark" aria-hidden><Icon name="briefcase" size={21} /></span>
          <div className="rd-id">
            <span className="rd-kicker">Dealer's back office</span>
            <h1>Resale Desk</h1>
            <div className="rd-tag">
              Buy the lot, flip the cardboard.
              {stock?.dealer ? <> <b>{stock.dealer}</b> is on the phone today.</> : null}
            </div>
          </div>
        </div>
        <Tabs<ResaleTab>
          items={[
            { id: 'inbox', label: 'Inbox', icon: 'inbox', badge: deals, title: 'Notes sellers have left on the desk' },
            { id: 'stock', label: 'Shelf', icon: 'box', badge: shelfCount, title: 'Lots you bought, waiting to flip' },
            { id: 'ledger', label: 'Statement', icon: 'receipt', title: 'Where the money has gone' },
          ]}
          value={tab}
          onChange={setTab}
          ariaLabel="Resale desk lanes"
          className="rd-tabs"
        />
      </header>

      {ledger && (
        <div className="rd-tape" role="group" aria-label="Ledger summary">
          <div className="rd-cell">
            <span className="rd-cell-ico" aria-hidden><Icon name="banknote" size={15} /></span>
            <div className="rd-cell-main">
              <span className="rd-cell-label">Out</span>
              <b>{fmtUsd(ledger.capitalDeployed)}</b>
              <em>capital</em>
            </div>
          </div>
          <div className="rd-cell">
            <span className="rd-cell-ico" aria-hidden><Icon name="hand-coins" size={15} /></span>
            <div className="rd-cell-main">
              <span className="rd-cell-label">Realized</span>
              <b className={pnl(ledger.realized)}>{sign(ledger.realized)}{fmtUsd(Math.abs(ledger.realized))}</b>
              <em>{ledger.instantSales + ledger.marketSales} sales</em>
            </div>
          </div>
          <div className="rd-cell">
            <span className="rd-cell-ico" aria-hidden><Icon name="trending" size={15} /></span>
            <div className="rd-cell-main">
              <span className="rd-cell-label">Unrealized</span>
              <b className={pnl(ledger.unrealized)}>{sign(ledger.unrealized)}{fmtUsd(Math.abs(ledger.unrealized))}</b>
              <em>{ledger.stockCount} on shelf</em>
            </div>
          </div>
          <div className="rd-cell">
            <span className="rd-cell-ico" aria-hidden><Icon name="percent" size={15} /></span>
            <div className="rd-cell-main">
              <span className="rd-cell-label">ROI</span>
              <b className={pnl(ledger.roiPct)}>{sign(ledger.roiPct)}{Math.abs(ledger.roiPct)}%</b>
              <em>all in</em>
            </div>
          </div>
        </div>
      )}

      {tab === 'inbox' && (
        <div className="rd-lane">
          <FirstUseTip surface="resale">
            <b className="rd-tip-lead"><Icon name="briefcase" size={14} /> Reading the notes.</b> Sellers leave a lot on the desk priced under what's inside —
            the <b>edge bar</b> is how far under. It is an estimate until you <b>haggle</b>, which costs you nothing but also reveals
            the true value. Buy, then sell fast off the <b>shelf</b> at dealer rates or list at full market from your Collection.
            Notes expire; the clock is on each one.
          </FirstUseTip>

          {status === 'error' && !inbox ? (
            <LoadFailure what="the resale desk" sub="The notes, shelf and ledger did not load. Nothing was changed." onRetry={load} />
          ) : !inbox ? (
            <LoadingState text="Loading the inbox…" />
          ) : inbox.length === 0 ? (
            <UiEmpty icon="inbox" title="No notes on the desk" text="Sellers drift in while you play — check back or keep grinding." />
          ) : (
            <div className="rd-list">
              {inbox.map((d) => {
                const hot = d.margin >= 15
                const cold = d.margin < 0
                const ratio = d.ask > 0 ? d.estTrueValue / d.ask : 1
                const fill = Math.max(4, Math.min(100, (ratio / 2) * 100))
                const msLeft = new Date(d.expiresAt).getTime() - now
                const open = expanded === d.id
                const partial = d.admitted < d.cards
                const fits = d.admitted > 0
                const stays = d.cards - d.admitted
                return (
                  <article key={d.id} className={`rd-deal ${hot ? 'is-hot' : cold ? 'is-cold' : ''}`}>
                    <div className="rd-deal-top">
                      <div className="rd-seller">
                        <b>{d.seller}</b>
                        <span className="rd-kind">{d.sellerType}</span>
                      </div>
                      <span className={`rd-clock ${msLeft < 30 * 60_000 ? 'is-urgent' : ''}`}>
                        <Icon name="clock" size={13} /> {untilText(d.expiresAt, now)}
                      </span>
                    </div>

                    <p className="rd-quote">“{d.message}”</p>

                    <button
                      type="button"
                      className="rd-fan"
                      onClick={() => setExpanded(open ? null : d.id)}
                      title={open ? 'Hide the lot' : 'Look through the lot'}
                      aria-expanded={open}
                      aria-label={open ? 'Hide the lot' : 'Look through the lot'}
                    >
                      {d.preview.slice(0, 4).map((c, i) => (
                        <CardImg key={`${c.cardId}-${i}`} src={c.image} alt={c.name} cardId={c.cardId} />
                      ))}
                      {d.cards > Math.min(4, d.preview.length) && (
                        <span className="rd-fan-more">+{d.cards - Math.min(4, d.preview.length)}</span>
                      )}
                    </button>

                    <div className="rd-metrics">
                      <div><span>Ask</span><b>{fmtUsd(d.ask)}</b></div>
                      <div><span>{d.trueValueKnown ? 'True value' : 'Est. value'}</span><b>{fmtUsd(d.estTrueValue)}</b></div>
                      <div><span>Cards</span><b>{d.cards}</b></div>
                    </div>

                    <div className="rd-meter" aria-hidden>
                      <i style={{ width: `${fill}%` }} />
                      <u />
                    </div>
                    <div className="rd-edge">
                      <span>{d.trueValueKnown ? 'Checked against market' : 'Estimate — haggle to know'}</span>
                      <b className={pnl(d.margin)}>{sign(d.margin)}{Math.abs(d.margin)}% edge</b>
                    </div>

                    {partial && (
                      <p className={`rd-partial${fits ? '' : ' is-blocked'}`} role="note">
                        {fits ? (
                          <>
                            Your shelf fits only <b>{d.admitted} of {d.cards} cards</b> — {stays} {stays === 1 ? 'stays' : 'stay'} with the seller. You pay <b>{fmtUsd(d.charge)}</b> instead of {fmtUsd(d.ask)}.
                          </>
                        ) : (
                          <>
                            No shelf room ({d.shelf.used}/{d.shelf.capacity} stored) — {d.cards === 1 ? 'the card stays' : `${d.cards} cards stay`} with the seller. Sell or scrap cards before buying this lot.
                          </>
                        )}
                      </p>
                    )}

                    <div className="rd-actions">
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={busy || !fits}
                        title={!fits ? 'No shelf room for this lot' : partial ? `Only ${d.admitted} of ${d.cards} cards fit — you pay ${fmtUsd(d.charge)}` : undefined}
                        onClick={() => { if (partial) setConfirmBuy(d); else void buy(d.id) }}
                      >
                        {fits ? `Buy ${fmtUsd(d.charge)}` : 'No shelf room'}
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy || d.trueValueKnown}
                        icon={d.trueValueKnown ? 'check' : 'handshake'}
                        onClick={() => haggle(d.id)}
                      >
                        {d.trueValueKnown ? 'Value known' : 'Haggle'}
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        icon={open ? 'chevron-down' : 'eye'}
                        onClick={() => setExpanded(open ? null : d.id)}
                      >
                        {open ? 'Close lot' : 'Look'}
                      </Button>
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => walk(d.id)}>Pass</Button>
                    </div>

                    {open && (
                      <div className="rd-lot">
                        {d.preview.map((c, i) => (
                          <div key={`${c.cardId}-${i}`} className="rd-lot-cell">
                            <button
                              type="button"
                              className="rd-lot-card"
                              onClick={() => openCard(c.cardId)}
                              aria-label={`${c.name} — ${c.condition}, ${fmtUsd(c.market)}`}
                            >
                              <CardImg src={c.image} alt={c.name} cardId={c.cardId} />
                              <span>
                                <b style={{ color: COND_COLOR[c.condition] ?? 'var(--text-faint)' }}>{c.condition}</b>
                                <b>{fmtUsd(c.market)}</b>
                              </span>
                            </button>
                            <PrebuyInspectButton venue="resale" id={`${d.id}:${i}`} value={c.market} label="Inspect" />
                          </div>
                        ))}
                        {d.cards > d.preview.length && (
                          <span className="rd-lot-more">
                            +{d.cards - d.preview.length} more
                          </span>
                        )}
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'stock' && (
        <div className="rd-lane">
          {!stock ? (
            <LoadingState text="Counting the boxes…" />
          ) : stock.lots.length === 0 ? (
            <UiEmpty icon="box" title="The shelf is empty" text="Buy a lot from the inbox and it lands here." />
          ) : (
            <>
              <div className="rd-banner">
                <div className="rd-banner-text">
                  <span className="rd-banner-ico" aria-hidden><Icon name="hand-coins" size={16} /></span>
                  <div>
                    <b>{stock.dealer}</b> will take the whole shelf today for <b>{fmtUsd(shelfOffer)}</b>
                    <span className="faint small"> — dealer offers run 70–92% of market, cash now. Listing at full market in Collection pays more, slower.</span>
                  </div>
                </div>
                <SortSelect
                  value={stockSort}
                  onChange={setStockSort}
                  options={[
                    { value: 'edge_desc', label: 'Best return first' },
                    { value: 'edge_asc', label: 'Worst return first' },
                    { value: 'offer_desc', label: 'Biggest offer' },
                    { value: 'market_desc', label: 'Most valuable' },
                    { value: 'held_desc', label: 'Longest held' },
                  ]}
                />
              </div>

              <div className="rd-shelf">
                {shownLots.map((l) => (
                  <article key={l.inventoryId} className="rd-flip">
                    <button
                      type="button"
                      className="rd-flip-art"
                      onClick={() => openCard(l.cardId)}
                      aria-label={`Open ${l.name}`}
                    >
                      <CardImg src={l.image} alt={l.name} cardId={l.cardId} />
                    </button>
                    <div className="rd-flip-body">
                      <div className="rd-flip-name">{l.name}</div>
                      <div className="rd-flip-meta">
                        {l.condition}{variantTag(l.variant) ? ` · ${variantTag(l.variant)}` : ''}
                        {l.bare ? <span className="rd-bare" title="Raw and sleeveless — the dealer pays under a protected copy"> · bare</span> : null} · held {heldText(l.heldSince)}
                      </div>
                      <div className="rd-flip-nums">
                        <span><em>cost</em> {fmtUsd(l.costBasis)}</span>
                        <span><em>market</em> {fmtUsd(l.market)}</span>
                      </div>
                      <div className="rd-flip-foot">
                        <div className="rd-flip-offer">
                          <b>{fmtUsd(l.offer)}</b>
                          <em className={pnl(l.marginPct)}>{sign(l.marginPct)}{Math.abs(l.marginPct)}%</em>
                          <span className="faint small">vs cost</span>
                        </div>
                        <Button
                          variant="primary"
                          size="sm"
                          icon="hand-coins"
                          disabled={busy}
                          onClick={() => instant(l.inventoryId)}
                        >
                          Sell now
                        </Button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'ledger' && ledger && (
        <div className="rd-statement">
          <div className="rd-st-head">
            <span className="rd-st-title"><Icon name="receipt" size={14} /> Statement</span>
            <span>Day {state?.day?.number ?? '—'}</span>
          </div>
          <div className="rd-line"><span>Capital deployed</span><b>{fmtUsd(ledger.capitalDeployed)}</b></div>
          <div className="rd-line"><span>Shelf at cost</span><b>{fmtUsd(ledger.stockBasis)}</b></div>
          <div className="rd-line"><span>Shelf at market ({ledger.stockCount} cards)</span><b>{fmtUsd(ledger.stockValue)}</b></div>
          <div className="rd-line">
            <span>Unrealized</span>
            <b className={pnl(ledger.unrealized)}>{sign(ledger.unrealized)}{fmtUsd(Math.abs(ledger.unrealized))}</b>
          </div>
          <div className="rd-line">
            <span>Dealer sales — proceeds ({ledger.instantSales})</span>
            <b>{fmtUsd(ledger.instantProceeds)}</b>
          </div>
          <div className="rd-line">
            <span>Market sales — profit ({ledger.marketSales})</span>
            <b className={pnl(ledger.realized)}>{sign(ledger.realized)}{fmtUsd(Math.abs(ledger.realized))} profit</b>
          </div>
          <div className="rd-total">
            <span>Total ROI</span>
            <b className={pnl(ledger.roiPct)}>{sign(ledger.roiPct)}{Math.abs(ledger.roiPct)}%</b>
          </div>
          <div className="rd-note">
            <div className="rd-note-row">
              <Icon name="trending" size={15} />
              <b>ROI</b>
              <span>realized profit plus the shelf at today's market, over every dollar you put into lots</span>
            </div>
            <div className="rd-note-row">
              <Icon name="banknote" size={15} />
              <b>Dealer</b>
              <span>70–92% of market immediately, no fee</span>
            </div>
            <div className="rd-note-row">
              <Icon name="tag" size={15} />
              <b>Market</b>
              <span>full price when a buyer bites, minus the usual 10%</span>
            </div>
          </div>
        </div>
      )}

      {confirmBuy && (
        <Dialog
          open
          onClose={() => setConfirmBuy(null)}
          title="Only part of this lot fits"
          subtitle={`${confirmBuy.seller} · ${confirmBuy.cards} ${cardWord(confirmBuy.cards)} in the lot`}
          size="sm"
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmBuy(null)}>Cancel</Button>
              <Button
                variant="primary"
                icon="bag"
                onClick={() => {
                  const id = confirmBuy.id
                  setConfirmBuy(null)
                  void buy(id)
                }}
              >
                Buy {confirmBuy.admitted} {cardWord(confirmBuy.admitted)} for {fmtUsd(confirmBuy.charge)}
              </Button>
            </>
          }
        >
          <div className="pk-confirm">
            <div className="pk-confirm-row">
              <span>Cards you get</span>
              <b>{confirmBuy.admitted} of {confirmBuy.cards} {cardWord(confirmBuy.cards)}</b>
            </div>
            <div className="pk-confirm-row">
              <span>Cards left with {confirmBuy.seller}</span>
              <b>{confirmBuy.short} {cardWord(confirmBuy.short)}</b>
            </div>
            <div className="pk-confirm-row">
              <span>You pay</span>
              <b>{fmtUsd(confirmBuy.charge)}</b>
            </div>
            <div className="pk-confirm-row">
              <span>Full lot price</span>
              <b>{fmtUsd(confirmBuy.ask)}</b>
            </div>
            <p className="pk-confirm-note">
              Your shelf has room for {confirmBuy.admitted} of {confirmBuy.cards} {cardWord(confirmBuy.cards)} ({confirmBuy.shelf.used}/{confirmBuy.shelf.capacity} stored). You pay only for the cards you buy; {confirmBuy.short} {confirmBuy.short === 1 ? 'stays' : 'stay'} with the seller.
            </p>
          </div>
        </Dialog>
      )}
    </div>
  )
}
