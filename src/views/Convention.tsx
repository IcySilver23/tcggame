import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  api,
  type BoothItem,
  type BoothStockResponse,
  type ConventionBoothRow,
  type ConventionStatus,
  type ConventionSummary,
  type EstateBuyResult,
  type EstateLotRow,
  type EstateSection,
  type FloorHaggleResult,
  type FloorItem,
  type FloorOffersResponse,
  type FloorSellResult,
  type FloorStatus,
  type FloorTable,
  type StockableRow,
  type VendorStatus,
} from '../api'
import { useStore } from '../store'
import { DensityToggle, FirstUseTip, fmtUsd, SlabCard } from '../components'
import { Tabs, useEscape, useFocusTrap } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { PrebuyInspectButton } from '../ui/PrebuyInspectButton'

const SPECIALTY_LABEL: Record<string, string> = {
  deals: 'Deal Bins',
  bulk: 'Bulk Tables',
  vintage: 'Vintage Specialist',
  modern: 'Modern Chaser',
  graded: 'Slab Dealer',
  trap: 'Tourist Trap',
}

/** Vendor avatars are stored as emoji; render their meaning as a typed icon. */
const VENDOR_ICON: Record<string, IconName> = {
  '🎯': 'tag',
  '🗃️': 'boxes',
  '🕰️': 'clock',
  '🔥': 'flame',
  '🛡️': 'scale',
  '🎡': 'store',
}
const SPECIALTY_ICON: Record<string, IconName> = {
  deals: 'tag',
  bulk: 'boxes',
  vintage: 'clock',
  modern: 'flame',
  graded: 'scale',
  trap: 'store',
}

function VendorAvatar({ avatar, specialty, size = 'md' }: { avatar?: string | null; specialty?: string; size?: 'sm' | 'md' | 'lg' }) {
  const icon = (avatar && VENDOR_ICON[avatar]) || (specialty && SPECIALTY_ICON[specialty]) || 'store'
  return (
    <span className={`cv-avatar cv-avatar-${size}`} aria-hidden>
      <Icon name={icon} size={size === 'lg' ? 24 : size === 'sm' ? 15 : 19} />
    </span>
  )
}

const MOOD_META: Record<string, { icon: IconName; tone: string }> = {
  cheerful: { icon: 'sparkles', tone: 'good' },
  fair: { icon: 'check-circle', tone: 'ok' },
  grumpy: { icon: 'alert', tone: 'warn' },
  miserable: { icon: 'x-circle', tone: 'bad' },
  unknown: { icon: 'info', tone: 'muted' },
}

function MoodIcon({ mood }: { mood?: string | null }) {
  const meta = MOOD_META[mood ?? 'unknown'] ?? MOOD_META.unknown
  const label = mood ?? 'unknown'
  return (
    <span className={`cv-mood is-${meta.tone}`} role="img" aria-label={`Mood: ${label}`} title={`Mood: ${label}`}>
      <Icon name={meta.icon} size={15} />
    </span>
  )
}

function DeltaBadge({ delta }: { delta: number }) {
  const label = delta < -0.1 ? 'DEAL' : delta > 0.15 ? 'PRICEY' : 'FAIR'
  const cls = delta < -0.1 ? 'is-below' : delta > 0.15 ? 'is-above' : 'is-at'
  return <span className={`cv-delta ${cls}`}>{label} {delta > 0 ? '+' : ''}{Math.round(delta * 100)}%</span>
}

function DeltaPill({ delta }: { delta: number }) {
  const cls = delta < -0.1 ? 'is-below' : delta > 0.15 ? 'is-above' : 'is-at'
  return <span className={`cv-delta cv-delta-sm ${cls}`}>{delta > 0 ? '+' : ''}{Math.round(delta * 100)}%</span>
}

function BackButton({ onClick, children = 'Back to the floor' }: { onClick: () => void; children?: ReactNode }) {
  return (
    <button type="button" className="cv-btn cv-btn-ghost" onClick={onClick}>
      <Icon name="chevron-left" size={15} /> {children}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Floor — walk dealer tables, haggle, buy at the sticker and sell out of your
// own binder, grade-and-go boxes.
// ---------------------------------------------------------------------------

function FloorSection({ entered, onBought }: { entered: boolean; onBought: () => void }) {
  const { toast, refreshState, openCard } = useStore()
  const [floor, setFloor] = useState<FloorStatus | null>(null)
  const [tableId, setTableId] = useState<number | null>(null)
  const [sellFor, setSellFor] = useState<number | null>(null)

  // The floor used to `return null` when its fetch failed, so a show that was
  // actually open looked like it had no floor at all.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.floor()
      .then((f) => { setFloor(f); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])
  useEffect(() => {
    const t = setInterval(load, 20000)
    return () => clearInterval(t)
  }, [])

  if (status === 'error') {
    return (
      <div className="cv-panel cv-state-panel">
        <div className="cv-empty">
          <span className="cv-empty-icon"><Icon name="alert" size={24} /></span>
          <b>Couldn't load the convention floor</b>
          <p>The local server did not answer. Nothing was changed.</p>
          <button type="button" className="cv-btn cv-btn-primary" onClick={() => { setStatus('loading'); load() }}>Try again</button>
        </div>
      </div>
    )
  }
  if (!floor) {
    return (
      <div className="cv-panel cv-state-panel">
        <div className="cv-empty">
          <span className="cv-empty-icon"><Icon name="tent" size={24} /></span>
          <b>Walking the floor…</b>
          <p>Reading every dealer's table, mood and stock.</p>
        </div>
      </div>
    )
  }
  if (!floor.open) return null

  if (tableId !== null) {
    return (
      <>
        <FloorTableView
          boothId={tableId}
          onBack={() => { setTableId(null); load() }}
          onBought={() => { onBought(); refreshState(); load() }}
          onSell={() => setSellFor(tableId)}
        />
        {sellFor !== null && <SellModal boothId={sellFor} onClose={() => { setSellFor(null); load(); refreshState() }} />}
      </>
    )
  }

  return (
    <div className="cv-panel cv-floor">
      <div className="cv-sec-head">
        <div>
          <div className="cv-sec-title">
            <span className="cv-sec-ico"><Icon name="users" size={16} /></span>
            Walk the floor
          </div>
          <p className="cv-sec-sub">
            Every dealer has a mood — it drives their lowest number, their patience for your offers, and what they'll pay for
            your cards. Two rounds of haggling max; push past it and the table goes cold for the whole show.
          </p>
        </div>
        {typeof floor.minutesLeft === 'number' && (
          <span className="cv-chip"><Icon name="clock" size={13} /> closes in {floor.minutesLeft} min</span>
        )}
      </div>

      <div className="cv-booth-grid">
        {floor.tables.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`cv-booth${t.soured ? ' is-cold' : ''}`}
            disabled={!entered || t.soured}
            onClick={() => setTableId(t.id)}
          >
            <div className="cv-booth-top">
              <VendorAvatar avatar={t.avatar} specialty={t.specialty} />
              <MoodIcon mood={t.moodSeen} />
            </div>
            <b className="cv-booth-name">{t.vendor_name}</b>
            <span className="cv-tag"><Icon name={SPECIALTY_ICON[t.specialty] ?? 'tag'} size={12} /> {SPECIALTY_LABEL[t.specialty] ?? t.specialty}</span>
            <div className="cv-booth-meta">
              {t.soured ? (
                <span className="cv-cold"><Icon name="alert" size={13} /> Cold — done with you</span>
              ) : (
                `${t.stock} items · mood ${t.moodSeen}`
              )}
              {t.haggleTries > 0 && !t.soured && ` · ${t.haggleTries} counter${t.haggleTries === 1 ? '' : 's'}`}
            </div>
            {!t.soured && entered && (
              <span className="cv-booth-go">Visit table <Icon name="arrow-right" size={13} /></span>
            )}
          </button>
        ))}
      </div>
      {sellFor !== null && <SellModal boothId={sellFor} onClose={() => { setSellFor(null); load(); refreshState() }} />}
    </div>
  )
}

function FloorTableView({ boothId, onBack, onBought, onSell }: { boothId: number; onBack: () => void; onBought: () => void; onSell: () => void }) {
  const { toast, refreshState, openCard } = useStore()
  const [data, setData] = useState<FloorTable | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [offerFor, setOfferFor] = useState<FloorItem | null>(null)
  const [credit, setCredit] = useState(0)

  // "Walking over…" forever was the only failure state: a dead fetch never
  // resolved into an error, so the spinner ran indefinitely.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () => {
    api.floorTable(boothId)
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
    api.floorOffers(boothId).then((r) => { if (r.ok) setCredit(r.credit ?? 0) }).catch(() => {})
  }
  useEffect(() => { load() }, [boothId])

  const buyAtAsk = async (item: FloorItem) => {
    setBusy(item.id)
    try {
      const res = await api.floorBuy(item.id)
      if (res.ok) {
        toast(`${res.card} — paid the sticker, ${fmtUsd(res.paid ?? 0)}`, 'good')
        onBought()
        load()
      } else toast(res.error ?? 'Purchase failed', 'bad')
    } finally { setBusy(null) }
  }

  const creditBuy = async (item: FloorItem) => {
    setBusy(item.id)
    try {
      const res = await api.floorCreditBuy(boothId, item.id)
      if (res.ok) {
        toast(`${res.card} — ${fmtUsd(res.creditUsed ?? 0)} credit + ${fmtUsd(res.cashUsed ?? 0)} cash`, 'good')
        onBought()
        load()
      } else toast(res.error ?? 'Purchase failed', 'bad')
    } finally { setBusy(null) }
  }

  if (!data && status === 'error') {
    return (
      <div className="cv-panel cv-state-panel">
        <div className="cv-callout is-bad">
          Couldn't load this table — the local server did not answer. Nothing was bought or offered.{' '}
          <button type="button" className="cv-btn cv-btn-sm" onClick={() => { setStatus('loading'); load() }}>Try again</button>
        </div>
        <BackButton onClick={onBack} />
      </div>
    )
  }
  if (!data) {
    return (
      <div className="cv-panel cv-state-panel">
        <div className="cv-state"><span className="spinner" /> Walking over…</div>
      </div>
    )
  }
  if (!data.ok) {
    return (
      <div className="cv-panel cv-state-panel">
        <div className="cv-callout is-bad">{data.error}</div>
        <BackButton onClick={onBack} />
      </div>
    )
  }

  return (
    <div className="cv-table-view">
      <div className="cv-panel cv-table-hero">
        <div className="cv-table-who">
          <VendorAvatar avatar={data.booth!.avatar} specialty={data.booth!.specialty} size="lg" />
          <div className="cv-table-who-main">
            <div className="cv-table-name">
              <h2>{data.booth!.vendorName}</h2>
              <MoodIcon mood={data.moodSeen} />
            </div>
            <div className="cv-table-sub">
              {SPECIALTY_LABEL[data.booth!.specialty] ?? data.booth!.specialty} — {data.booth!.blurb}
            </div>
          </div>
        </div>
        <div className="cv-table-actions">
          <button type="button" className="cv-btn cv-btn-ghost" onClick={onSell}>
            <Icon name="briefcase" size={15} /> Open my binder
          </button>
          <BackButton onClick={onBack} />
        </div>
      </div>

      {data.soured ? (
        <div className="cv-callout is-cold">
          <Icon name="alert" size={16} /> {data.booth!.vendorName} is done talking to you today. Pay sticker or move along.
        </div>
      ) : (
        <div className="cv-meta-line">
          <span><Icon name="sparkles" size={13} /> Mood: {data.moodSeen} ({data.mood}/100)</span>
          <span><Icon name="handshake" size={13} /> haggling rounds used: {data.haggleTries}/2</span>
          {data.playerOffered ? <span>your last offer: {fmtUsd(data.playerOffered)}</span> : null}
          {credit > 0 ? <span><Icon name="ticket" size={13} /> store credit here: {fmtUsd(credit)}</span> : null}
        </div>
      )}

      {data.items!.length === 0 ? (
        <div className="cv-panel cv-empty-slim">Table's been picked clean.</div>
      ) : (
        <div className="cv-item-grid">
          {data.items!.map((it) => (
            <div key={it.id} className="cv-item-card">
              <div className="cv-item-top">
                <button type="button" className="cv-item-art" aria-label={`Inspect ${it.name}`} onClick={() => openCard(it.card_id)}>
                  <SlabCard src={it.image_small ?? null} alt={it.name} grade={it.graded_grade} setName={it.set_name} />
                </button>
                <div className="cv-item-main">
                  <button type="button" className="cv-item-name" onClick={() => openCard(it.card_id)}>{it.name}</button>
                  <div className="cv-item-set">{it.set_name}</div>
                  <div className="cv-badges">
                    {it.graded_grade && <span className="cv-badge is-hit">{it.graded_grade}</span>}
                    <span className="cv-badge">{it.graded_grade ? 'SLAB' : it.condition}</span>
                    <DeltaBadge delta={it.delta} />
                  </div>
                  <div className="cv-item-price">
                    <span className="cv-price">{fmtUsd(it.ask)}</span>
                    <span className="cv-item-mkt">mkt {fmtUsd(it.anchor)}</span>
                  </div>
                  {!it.graded_grade && (
                    <div style={{ marginBottom: 6 }}>
                      <PrebuyInspectButton venue="floor" id={it.id} value={it.anchor} label="Inspect before buying" />
                    </div>
                  )}
                  {data.soured ? (
                    <button type="button" className="cv-btn cv-btn-primary cv-btn-block" disabled={busy === it.id} onClick={() => buyAtAsk(it)}>
                      {busy === it.id ? 'Working…' : 'Pay sticker'}
                    </button>
                  ) : (
                    <div className="cv-item-actions">
                      <button type="button" className="cv-btn cv-btn-primary cv-btn-grow" disabled={busy === it.id} onClick={() => setOfferFor(it)}>Offer</button>
                      <button type="button" className="cv-btn" title="Pay the sticker price — no haggling, no risk" disabled={busy === it.id} onClick={() => buyAtAsk(it)}>
                        {busy === it.id ? '…' : 'Sticker'}
                      </button>
                      {credit > 0 && (
                        <button type="button" className="cv-btn" disabled={busy === it.id} onClick={() => creditBuy(it)}>Credit</button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {offerFor && <OfferModal item={offerFor} boothId={boothId} onClose={() => setOfferFor(null)} onDone={() => { setOfferFor(null); onBought(); load() }} fallbackFocus={() => document.querySelector<HTMLElement>('.cv-table-actions .cv-btn')} />}
    </div>
  )
}

function OfferModal({ item, boothId, onClose, onDone, fallbackFocus }: { item: FloorItem; boothId: number; onClose: () => void; onDone: () => void; fallbackFocus?: () => HTMLElement | null }) {
  const { toast, refreshState } = useStore()
  const [val, setVal] = useState(String(Math.max(1, Math.round(item.ask * 0.6 * 100) / 100)))
  const [reply, setReply] = useState<FloorHaggleResult | null>(null)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(true, ref, fallbackFocus)
  useEscape(true, onClose)

  const send = async () => {
    if (busy) return
    setBusy(true)
    try {
      const num = Number(val)
      if (!(num > 0)) { toast('Enter a real number', 'bad'); return }
      const res = await api.floorHaggle(item.id, num)
      if (!res.ok) { toast(res.error ?? 'The dealer waves you off', 'bad'); return }
      setReply(res)
      refreshState()
    } finally { setBusy(false) }
  }

  return (
    <div className="cv-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className="cv-modal" role="dialog" aria-modal="true" aria-labelledby="cv-offer-title">
        <div className="cv-modal-head">
          <div className="cv-modal-title-wrap">
            <span className="cv-modal-ico"><Icon name="handshake" size={18} /></span>
            <div>
              <h2 id="cv-offer-title">The offer</h2>
              <div className="cv-modal-sub">{item.name} · asked {fmtUsd(item.ask)} · market {fmtUsd(item.anchor)}</div>
            </div>
          </div>
          <button type="button" className="cv-icon-btn" aria-label="Close offer dialog" onClick={onClose}><Icon name="x" size={17} /></button>
        </div>
        {reply ? (
          <div className="cv-modal-body">
            <div className="cv-callout">{reply.message}</div>
            {reply.accepted ? (
              <button type="button" className="cv-btn cv-btn-primary" onClick={onDone}>
                <Icon name="check" size={15} /> Done
              </button>
            ) : reply.counter ? (
              <div className="cv-modal-actions">
                <button
                  type="button"
                  className="cv-btn cv-btn-primary"
                  disabled={busy}
                  onClick={async () => { if (busy) return; setBusy(true); try { const r = await api.floorHaggle(item.id, reply.counter!); if (r.accepted) { toast(`${r.card} for ${fmtUsd(r.paid ?? 0)}`, 'good'); onDone() } else { setReply(r) } } finally { setBusy(false) } }}
                >
                  Pay {fmtUsd(reply.counter)}
                </button>
                <button type="button" className="cv-btn cv-btn-ghost" onClick={onDone}>Walk away</button>
              </div>
            ) : (
              <button type="button" className="cv-btn cv-btn-ghost" onClick={onDone}>Walk away</button>
            )}
          </div>
        ) : (
          <div className="cv-modal-body">
            <div className="cv-offer-field">
              <span className="cv-offer-currency">$</span>
              <input
                className="cv-input"
                data-autofocus
                aria-label="Offer amount"
                value={val}
                inputMode="decimal"
                disabled={busy}
                onChange={(e) => setVal(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') send() }}
              />
              <button type="button" className="cv-btn cv-btn-primary" disabled={busy} onClick={send}>Make the offer</button>
            </div>
            <p className="cv-modal-note">Meet their number and it's yours. Get close and they counter. Lowball a grumpy dealer and the table goes cold.</p>
          </div>
        )}
      </div>
    </div>
  )
}

function SellModal({ boothId, onClose }: { boothId: number; onClose: () => void }) {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<FloorOffersResponse | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [gradeFor, setGradeFor] = useState<number | null>(null)
  const [loadErr, setLoadErr] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(true, ref)
  useEscape(true, onClose)

  const load = () => api.floorOffers(boothId).then((d) => { setData(d); setLoadErr(false) }).catch(() => setLoadErr(true))
  useEffect(() => { load() }, [boothId])

  const act = async (inventoryId: number, mode: 'cash' | 'credit' | 'haggle') => {
    if (busy != null) return
    setBusy(inventoryId)
    try {
      const res: FloorSellResult = await api.floorSell(boothId, inventoryId, mode)
      if (!res.ok) { toast(res.error ?? 'The dealer is not interested', 'bad'); load(); return }
      if (res.sold) {
        toast(res.credit ? `${res.card} — ${fmtUsd(res.paid ?? 0)} in store credit` : `${res.card} sold for ${fmtUsd(res.paid ?? 0)}`, 'good')
        refreshState()
        load()
      } else {
        toast(res.message ?? 'They passed', 'info')
        if (res.souredNow) { refreshState(); onClose() } else load()
      }
    } finally { setBusy(null) }
  }

  const boxIt = async (inventoryId: number) => {
    if (busy != null) return
    setBusy(inventoryId)
    try {
      const res = await api.floorGradeAndGo(boothId, inventoryId)
      if (res.ok) { toast(`${res.card} in the PSA box — ${fmtUsd(res.fee ?? 0)}`, 'good'); refreshState(); load() }
      else toast(res.error ?? 'Box refused the card', 'bad')
    } finally { setBusy(null) }
  }

  return (
    <div className="cv-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className="cv-modal cv-modal-wide" role="dialog" aria-modal="true" aria-labelledby="cv-binder-title">
        <div className="cv-modal-head">
          <div className="cv-modal-title-wrap">
            <span className="cv-modal-ico"><Icon name="briefcase" size={18} /></span>
            <div>
              <h2 id="cv-binder-title">Your binder across the table</h2>
              <div className="cv-modal-sub">
                {data?.booth
                  ? <><VendorAvatar avatar={data.booth.avatar} size="sm" /> {data.booth.vendorName} — offers anchor to real market minus their margin (mood {data.mood}){data.credit ? <> · <Icon name="ticket" size={12} /> credit: {fmtUsd(data.credit)}</> : ''}</>
                  : 'Loading offers…'}
              </div>
            </div>
          </div>
          <button type="button" className="cv-icon-btn" aria-label="Close binder dialog" onClick={onClose}><Icon name="x" size={17} /></button>
        </div>
        {loadErr && !data ? (
          <div className="cv-modal-body cv-muted">Couldn't load your binder. Close this window and try again.</div>
        ) : !data || !data.ok ? (
          <div className="cv-modal-body cv-muted">{data && 'error' in data ? data.error : '…'}</div>
        ) : data.offers!.length === 0 ? (
          <div className="cv-modal-body cv-muted">Nothing in the binder worth a dealer's time.</div>
        ) : (
          <div className="cv-table-scroll">
            <table className="cv-table">
              <thead><tr><th>Card</th><th className="cv-right">Market</th><th className="cv-right">Cash offer</th><th className="cv-right">Credit (+8%)</th><th></th></tr></thead>
              <tbody>
                {data.offers!.map((o) => (
                  <tr key={o.id}>
                    <td><b>{o.name}</b> <span className="cv-muted">{o.gradedGrade ?? o.condition}</span></td>
                    <td className="cv-num cv-muted">{fmtUsd(o.anchor)}</td>
                    <td className="cv-num">{fmtUsd(o.offer)}</td>
                    <td className="cv-num cv-muted">{fmtUsd(o.creditOffer)}</td>
                    <td>
                      <div className="cv-row-actions">
                        <button type="button" className="cv-btn cv-btn-primary cv-btn-sm" disabled={busy != null} onClick={() => act(o.id, 'cash')}>Sell</button>
                        <button type="button" className="cv-btn cv-btn-sm" disabled={busy != null} onClick={() => act(o.id, 'credit')}>Credit</button>
                        <button type="button" className="cv-btn cv-btn-ghost cv-btn-sm" disabled={busy != null} onClick={() => act(o.id, 'haggle')}>Push</button>
                        {!o.gradedGrade && (
                          <button type="button" className="cv-btn cv-btn-ghost cv-btn-sm cv-icon-only" title="Drop it in the dealer's PSA grade-and-go box" aria-label="Drop it in the dealer's PSA grade-and-go box" disabled={busy != null} onClick={() => boxIt(o.id)}>
                            <Icon name="package" size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="cv-modal-note">
          A card handed over bare — no sleeve — is offered under a protected copy at every table. Push = one haggle round on their offer. Happy dealers may bump it; grumpy ones show you the door — and a soured
          table stops buying AND haggling for the rest of the show. <Icon name="package" size={13} /> drops the raw card into PSA's floor box ($20 standard fee).
          Credit spends at this dealer's table only, and rides out with the show.
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Estate lots — bundled mystery collections, one price, no peeking
// ---------------------------------------------------------------------------

const FLAVOR_ICON: Record<string, IconName> = {
  bulk_clearout: 'package',
  mixed_vault: 'boxes',
  collector_decay: 'landmark',
}

function signed(n: number): string {
  return (n >= 0 ? '+$' : '-$') + fmtUsd(Math.abs(n)).slice(1)
}

function EstateReveal({ result, onClose, fallbackFocus }: { result: EstateBuyResult; onClose: () => void; fallbackFocus?: () => HTMLElement | null }) {
  const { openCard } = useStore()
  const profit = result.profit ?? 0
  const good = profit >= 0
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(true, ref, fallbackFocus)
  useEscape(true, onClose)

  return (
    <div className="cv-modal-backdrop" onClick={onClose}>
      <div ref={ref} className="cv-modal cv-modal-wide cv-reveal" role="dialog" aria-modal="true" aria-labelledby="cv-reveal-title" onClick={(e) => e.stopPropagation()}>
        <div className="cv-reveal-head">
          <span className={`cv-reveal-mark ${good ? 'is-good' : 'is-bad'}`}><Icon name={good ? 'trophy' : 'alert'} size={28} /></span>
          <h2 id="cv-reveal-title">{result.verdict}</h2>
          <div className="cv-modal-sub">The estate claimed {fmtUsd(result.estimate ?? 0)} — the real number is below.</div>
        </div>
        <div className="cv-reveal-totals">
          <div>
            <span className="cv-stat-lbl">YOU PAID</span>
            <b className="cv-price cv-reveal-num">{fmtUsd(result.paid ?? 0)}</b>
          </div>
          <div>
            <span className="cv-stat-lbl">REALIZED VALUE</span>
            <b className="cv-price cv-reveal-num">{fmtUsd(result.realized ?? 0)}</b>
          </div>
          <div>
            <span className="cv-stat-lbl">NET</span>
            <b className={`cv-price cv-reveal-num ${good ? 'is-up' : 'is-down'}`}>{signed(profit)}</b>
          </div>
        </div>
        <div className="cv-modal-note cv-center">
          All {result.cards?.length ?? 0} cards landed in your collection — tap any to inspect.
        </div>
        <div className="cv-reveal-grid">
          {(result.cards ?? []).map((c) => (
            <button key={c.card_id} type="button" className="cv-reveal-card"
              onClick={() => { onClose(); openCard(c.card_id) }}>
              <img src={c.image_small ?? ''} alt={c.name} className="cv-card-img"
                onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden' }} />
              <b>{c.name}</b>
              <div className="cv-reveal-card-foot">
                <span className="cv-badge">{c.condition}</span>
                <span className="cv-price cv-price-sm">{fmtUsd(c.value)}</span>
              </div>
            </button>
          ))}
        </div>
        <div className="cv-reveal-foot">
          <button type="button" className="cv-btn cv-btn-primary" onClick={onClose}>Add to collection</button>
        </div>
      </div>
    </div>
  )
}

function EstateFloor({ entered, onSold }: { entered: boolean; onSold: () => void }) {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<EstateSection | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [reveal, setReveal] = useState<EstateBuyResult | null>(null)

  const load = () => api.estate().then(setData).catch(() => {})
  useEffect(() => { load() }, [])
  useEffect(() => {
    const t = setInterval(load, 20000)
    return () => clearInterval(t)
  }, [])

  const buy = async (lot: EstateLotRow) => {
    const lines = [
      `Buy out "${lot.seller_name}"?`,
      '',
      `${lot.card_count} cards, one price: ${fmtUsd(lot.ask)}`,
      `The estate estimates ${fmtUsd(lot.seller_estimate)} — they're guessing.`,
      'Contents stay wrapped until you pay.',
    ]
    if (!confirm(lines.join('\n'))) return
    setBusy(lot.id)
    try {
      const res = await api.estateBuy(lot.id)
      if (res.ok) {
        setReveal(res)
        refreshState()
        onSold()
      } else {
        toast(res.error ?? 'Purchase failed', 'bad')
        load()
      }
    } finally {
      setBusy(null)
    }
  }

  if (!data) return null
  const { lots, history, stats } = data
  const showTable = entered && (lots.length > 0 || history.length > 0)
  const restoreEstateFloorFocus = () => {
    const next = document.querySelector<HTMLElement>('.cv-estate .cv-lot .cv-btn-primary:not(:disabled)')
    if (next) { next.focus(); return next }
    const tab = document.querySelector<HTMLElement>('[role=tab].is-active')
    if (tab) { tab.focus(); return tab }
    return null
  }
  if (!showTable) return null

  return (
    <div className="cv-estate">
      {lots.length > 0 && (
        <div className="cv-lot-grid">
          {lots.map((lot) => (
            <div key={lot.id} className="cv-lot">
              <div className="cv-lot-head">
                <div className="cv-lot-title">
                  <span className="cv-lot-ico"><Icon name={FLAVOR_ICON[lot.flavor] ?? 'package'} size={17} /></span>
                  <div>
                    <b>{lot.seller_name}</b>
                    <span className="cv-tag">{lot.flavor_label}</span>
                  </div>
                </div>
                <div className="cv-lot-math">
                  <span className="cv-muted">{lot.card_count} cards</span>
                  <span className="cv-price">{fmtUsd(lot.ask)}</span>
                  <span className="cv-muted">estate says {fmtUsd(lot.seller_estimate)}</span>
                </div>
              </div>
              <p className="cv-lot-blurb">{lot.flavor_blurb}</p>
              <div className="cv-lot-preview">
                {lot.preview.map((p, i) => (
                  <div key={i} className="cv-lot-peek">
                    <img src={p.image_small ?? ''} alt={p.name} className="cv-card-img"
                      onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden' }} />
                    <span className="cv-lot-peek-name">{p.name}</span>
                    <span className="cv-badge cv-badge-xs">{p.condition}</span>
                    <PrebuyInspectButton venue="estatelot" id={`${lot.id}|${p.card_id}|${p.condition}`} value={p.value} label="Inspect" />
                  </div>
                ))}
              </div>
              <button type="button" className="cv-btn cv-btn-primary cv-btn-block" disabled={busy === lot.id} onClick={() => buy(lot)}>
                {busy === lot.id ? 'Counting cash…' : `Buy the lot — ${fmtUsd(lot.ask)}`}
              </button>
              {lot.ask <= lot.seller_estimate * 0.8 && (
                <div className="cv-lot-deal-note">Priced under the estate's own guess</div>
              )}
            </div>
          ))}
        </div>
      )}

      {lots.length === 0 && history.length === 0 && (
        <div className="cv-panel cv-empty-slim">No estate tables left at this show.</div>
      )}

      {history.length > 0 && (
        <div className="cv-panel cv-ledger">
          <div className="cv-sec-head">
            <div>
              <div className="cv-sec-title">
                <span className="cv-sec-ico"><Icon name="package" size={16} /></span>
                Estate ledger
              </div>
              <div className="cv-ledger-stats">
                {stats.lotsBought} lot{stats.lotsBought === 1 ? '' : 's'} · spent {fmtUsd(stats.totalSpent)} · realized {fmtUsd(stats.totalRealized)} ·
                <b className={stats.netProfit >= 0 ? 'is-up' : 'is-down'}> {signed(stats.netProfit)} all-time</b>
                {stats.beatEstimateRate != null && <> · beat the estate's guess {stats.beatEstimateRate}% of the time</>}
              </div>
            </div>
          </div>
          {stats.best && (
            <div className="cv-ledger-best">
              Best rip: {stats.best.seller} — {fmtUsd(stats.best.ask)} in, {fmtUsd(stats.best.realized)} out ({stats.best.gain >= 0 ? '+' : ''}{fmtUsd(stats.best.gain)})
            </div>
          )}
          <div className="cv-table-scroll">
            <table className="cv-table">
              <thead>
                <tr><th>Lot</th><th>Show</th><th>Paid</th><th>Estimate</th><th>Realized</th><th>Net</th></tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td>{h.seller_name} <span className="cv-muted">({h.card_count})</span></td>
                    <td className="cv-muted">{h.show_name}</td>
                    <td>{fmtUsd(h.ask)}</td>
                    <td className="cv-muted">{fmtUsd(h.estimate)}</td>
                    <td>{fmtUsd(h.realized)}</td>
                    <td className={h.profit >= 0 ? 'is-up' : 'is-down'}>{signed(h.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reveal && <EstateReveal result={reveal} onClose={() => { setReveal(null); load() }} fallbackFocus={restoreEstateFloorFocus} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Vendor tables — rent a spot and sell your own cards during the show
// ---------------------------------------------------------------------------

function PricePicker({ row, onStock, onClose }: { row: StockableRow; onStock: (ask: number) => void; onClose: () => void }) {
  const [ask, setAsk] = useState(String(row.suggestedAsk.toFixed(2)))
  const num = Number(ask)
  const delta = row.anchor > 0 && num > 0 ? num / row.anchor - 1 : 0
  const label = delta < -0.1 ? 'DEAL — will fly off the table' : delta > 0.15 ? 'PRICEY — buyers will walk' : 'FAIR — steady interest'
  const cls = delta < -0.1 ? 'is-below' : delta > 0.15 ? 'is-above' : 'is-at'
  return (
    <div className="cv-price-picker">
      <b className="cv-price-picker-title">Price {row.name} ×{row.quantity}</b>
      <div className="cv-price-picker-row">
        <span className="cv-offer-currency">$</span>
        <input
          className="cv-input"
          aria-label={`Ask price for ${row.name}`}
          value={ask}
          onChange={(e) => setAsk(e.target.value.replace(/[^0-9.]/g, ''))}
          placeholder="0.00"
        />
        <span className={`cv-delta ${cls}`}>{label}</span>
      </div>
      <div className="cv-modal-note">
        Market: {fmtUsd(row.anchor)} each · your cost: {fmtUsd(row.cost_basis * row.quantity)} ·
        {' '}quick fills: {fmtUsd(row.suggestedAsk)}
        {row.quantity > 1 && <> · asking <b>per card</b>? enter {fmtUsd(row.anchor * 0.95)} then ×{row.quantity}</>}
      </div>
      <div className="cv-modal-actions">
        <button type="button" className="cv-btn cv-btn-primary" disabled={!(num > 0)} onClick={() => onStock(Math.round(num * 100) / 100)}>Put on table</button>
        <button type="button" className="cv-btn" onClick={onClose}>Cancel</button>
      </div>
    </div>
  )
}

function VendorPanel({ entered, onChange }: { entered: boolean; onChange: () => void }) {
  const { toast, refreshState, density } = useStore()
  const [data, setData] = useState<VendorStatus | null>(null)
  const [picker, setPicker] = useState<StockableRow | null>(null)
  const [pickers, setPickers] = useState<StockableRow[] | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => api.vendorTable().then(setData).catch(() => {})
  useEffect(() => { load() }, [])
  useEffect(() => {
    const t = setInterval(load, 12000)
    return () => clearInterval(t)
  }, [])

  const rent = async (location: string) => {
    setBusy(true)
    try {
      const res = await api.vendorRent(location)
      if (res.ok) {
        toast(`Table secured — ${res.location}. Now stock it.`, 'good')
        load()
        onChange()
      } else toast(res.error ?? 'Could not rent a table', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const doStock = async (row: StockableRow, ask: number) => {
    setBusy(true)
    try {
      const res = await api.vendorStock(row.id, ask)
      if (res.ok) {
        toast(`${row.name} on the table at ${fmtUsd(ask)}`, 'good')
        setPicker(null)
        load()
        onChange()
      } else toast(res.error ?? 'Could not stock that card', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const unstock = async (id: number, name: string) => {
    const res = await api.vendorUnstock(id)
    if (res.ok) {
      toast(`${name} back in the binder`, 'good')
      load()
      onChange()
    } else toast(res.error ?? 'Failed', 'bad')
  }

  const openPicker = async () => {
    setBusy(true)
    try {
      const res = await api.vendorStockable()
      if (res.ok) setPickers(res.rows)
      else toast(res.error ?? 'Nothing to stock', 'bad')
    } finally {
      setBusy(false)
    }
  }

  if (!data) return null
  if (!data.showOpen) return null
  if (!data.active) {
    if (!entered) {
      return (
        <div className="cv-panel cv-vendor-intro">
          <div className="cv-sec-title">
            <span className="cv-sec-ico"><Icon name="store" size={16} /></span>
            Your own table
          </div>
          <p className="cv-sec-sub">Pay entry at the door first, then rent a table and sell from your own binder.</p>
        </div>
      )
    }
    return (
      <div className="cv-panel cv-vendor-intro">
        <div className="cv-sec-head">
          <div>
            <div className="cv-sec-title">
              <span className="cv-sec-ico"><Icon name="store" size={16} /></span>
              Rent a vendor table
            </div>
            <p className="cv-sec-sub">Sell from your own collection while the show runs. {data.minutesLeft} min left — buyers dry up at close.</p>
          </div>
        </div>
        <div className="cv-rent-grid">
          {data.locations.map((l) => (
            <div key={l.id} className="cv-rent-card">
              <div className="cv-rent-top">
                <b>{l.label}</b>
                <span className="cv-price cv-price-sm">{fmtUsd(l.fee)}</span>
              </div>
              <p>{l.blurb}</p>
              <span className="cv-tag"><Icon name="users" size={12} /> traffic ×{l.traffic}</span>
              <button type="button" className="cv-btn cv-btn-primary cv-btn-block" disabled={busy} onClick={() => rent(l.id)}>
                Rent this spot
              </button>
            </div>
          ))}
        </div>
      </div>
    )
  }

  const t = data.table
  return (
    <div className="cv-panel cv-vendor-panel">
      <div className="cv-vendor-head">
        <div>
          <div className="cv-sec-title">
            <span className="cv-sec-ico"><Icon name="store" size={16} /></span>
            Your table — {t.location}
          </div>
          <div className="cv-muted cv-vendor-meta">
            Rent {fmtUsd(t.fee)} · {data.slotsUsed}/{data.slotsMax} slots · {data.unitsOnTable} unit{data.unitsOnTable === 1 ? '' : 's'} out · closes in {data.minutesLeft} min
          </div>
        </div>
        <div className="cv-vendor-stats">
          <div>
            <span className="cv-stat-lbl">Gross sales</span>
            <b className="cv-price">{fmtUsd(t.revenue)}</b>
          </div>
          <div>
            <span className="cv-stat-lbl">{t.buyerCount} buyer{t.buyerCount === 1 ? '' : 's'} · net of rent &amp; cost</span>
            <b className={`cv-price ${t.profit >= 0 ? 'is-up' : 'is-down'}`}>
              {t.profit >= 0 ? '+' : ''}{fmtUsd(t.profit)}
            </b>
          </div>
          <button type="button" className="cv-btn cv-btn-primary" disabled={busy} onClick={openPicker}>
            <Icon name="plus" size={15} /> Stock cards
          </button>
        </div>
      </div>

      <div className="cv-vendor-tools">
        {data.stock.length > 0 && <DensityToggle />}
      </div>
      {data.stock.length === 0 ? (
        <div className="cv-empty-slim">Empty table — buyers walk right past. Stock it with cards priced under market.</div>
      ) : density !== 'comfortable' ? (
        <div className={`cv-stock-grid card-grid ${density === 'list' ? 'density-list' : 'density-compact'}`}>
          {data.stock.map((r) => (
            <div key={r.id} className="card-cell cv-stock-cell">
              <SlabCard src={r.image_small ?? null} alt={r.name} grade={null} />
              <div className="card-meta">
                <div className="nm">{r.name}{r.quantity > 1 && <span className="cv-muted"> ×{r.quantity}</span>}</div>
                <div className="st">{r.set_name} · {r.condition}</div>
                <div className="card-row-between">
                  <span className="cv-price cv-price-sm">{fmtUsd(r.ask)}</span>
                  {r.delta != null && <DeltaPill delta={r.delta} />}
                </div>
              </div>
              <button type="button" className="cv-btn cv-btn-ghost cv-btn-sm cv-btn-block" onClick={() => unstock(r.id, r.name)}>Take back</button>
            </div>
          ))}
        </div>
      ) : (
        <div className="cv-table-scroll">
          <table className="cv-table cv-stock-table">
            <thead>
              <tr>
                <th className="cv-left">Card</th>
                <th>Set</th>
                <th>Cond</th>
                <th>Ask</th>
                <th>Market</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.stock.map((r) => (
                <tr key={r.id}>
                  <td className="cv-left">
                    <b>{r.name}</b> {r.quantity > 1 && <span className="cv-badge">×{r.quantity}</span>}
                  </td>
                  <td className="cv-muted">{r.set_name}</td>
                  <td>{r.condition}</td>
                  <td className="cv-price cv-price-sm">{fmtUsd(r.ask)}</td>
                  <td className="cv-muted">
                    {fmtUsd(r.anchor)}{' '}
                    {r.delta != null && <DeltaPill delta={r.delta} />}
                  </td>
                  <td><button type="button" className="cv-btn cv-btn-sm" onClick={() => unstock(r.id, r.name)}>Take back</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pickers && (
        <div className="cv-picker">
          <div className="cv-picker-head">
            <b>Pick from your binder — {pickers.length} raw cards available</b>
            <button type="button" className="cv-btn cv-btn-ghost cv-btn-sm" onClick={() => setPickers(null)}>Close</button>
          </div>
          {pickers.length === 0 ? (
            <div className="cv-muted cv-picker-empty">No eligible cards (listed, graded, or slotted cards can't come out).</div>
          ) : (
            <div className="cv-picker-list">
              <table className="cv-table">
                <tbody>
                  {pickers.map((r) => (
                    <tr key={r.id}>
                      <td className="cv-left">
                        <b>{r.name}</b> {r.quantity > 1 && <span className="cv-badge">×{r.quantity}</span>}
                        <span className="cv-muted"> · {r.set_name} · {r.condition}</span>
                      </td>
                      <td className="cv-muted">mkt {fmtUsd(r.anchor)}</td>
                      <td className="cv-muted">cost {fmtUsd(r.cost_basis * r.quantity)}</td>
                      <td>
                        <button type="button" className="cv-btn cv-btn-sm" disabled={busy} onClick={() => setPicker(picker?.id === r.id ? null : r)}>
                          {picker?.id === r.id ? 'Close' : 'Price it'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {picker && <PricePicker key={picker.id} row={picker} onStock={(ask) => doStock(picker, ask)} onClose={() => setPicker(null)} />}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The shell around the four things a show is for.
// ---------------------------------------------------------------------------

type ShowSection = 'floor' | 'booths' | 'estate' | 'table'

const SHOW_SECTIONS: { id: ShowSection; label: string; icon: IconName; verb: string }[] = [
  { id: 'floor', label: 'The floor', icon: 'users', verb: 'Walk dealer tables, haggle, and sell cards out of your own binder' },
  { id: 'booths', label: 'Booths', icon: 'cart', verb: 'Singles priced under market by specialists — slabs, vintage, deal bins' },
  { id: 'estate', label: 'Estate lots', icon: 'package', verb: 'Mystery bundles, one price, contents wrapped until you pay' },
  { id: 'table', label: 'Your table', icon: 'store', verb: 'Rent a spot, price your spare cards, and let walk-ups buy' },
]

const SHOW_PREP: { icon: IconName; title: string; detail: string }[] = [
  { icon: 'users', title: 'The floor', detail: 'Walk dealer tables and haggle. Every vendor has a mood — two rounds and a table can go cold for the rest of the show. You can also sell straight out of your binder.' },
  { icon: 'cart', title: 'The booths', detail: 'Singles priced under market by specialists: slabs, vintage, deal bins, modern chasers. Other shoppers snipe the real bargains while you browse.' },
  { icon: 'package', title: 'Estate lots', detail: 'Mystery bundles at one price. The seller guesses the value; you find out what it was actually worth after you pay.' },
  { icon: 'store', title: 'Your own table', detail: 'Rent a spot by the door, price your spare cards, and let walk-up buyers do the work. Tables close when the hall does.' },
]

/** Ticks down from the server's answer, so a shifted dev clock can't lie. */
function Countdown({ minutes }: { minutes: number }) {
  const [startedAt] = useState(() => Date.now())
  const [, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  const total = Math.max(0, Math.floor((minutes * 60_000 - (Date.now() - startedAt)) / 1000))
  const d = Math.floor(total / 86_400)
  const h = Math.floor((total % 86_400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const text = d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s).padStart(2, '0')}s`
  return <div className="cv-clock">{text}</div>
}

/**
 * Outside the weekend windows the hall is empty for a scheduled reason. That
 * used to be a dead panel with a calendar emoji: ~150 of the week's 168 hours.
 * Now it answers the only question worth asking before a show — when is it, and
 * what am I walking into — and shows the player's own record there.
 */
function HallClosed({ status }: { status: Extract<ConventionStatus, { open: false }> }) {
  const [summary, setSummary] = useState<ConventionSummary | null>(null)
  useEffect(() => { api.conventionSummary().then(setSummary).catch(() => {}) }, [])
  const totals = summary?.totals
  const last = summary?.lastShow ?? null
  const when = status.nextShowAt ? new Date(status.nextShowAt) : null

  return (
    <div className="cv">
      <section className="cv-hero cv-hero-closed">
        <div className="cv-hero-main">
          <span className="cv-kicker"><Icon name="tent" size={13} /> Convention center</span>
          <h1>Conventions</h1>
          <p>Pop-up card shows that come to town on the game clock.</p>
        </div>
        <span className="cv-chip"><Icon name="clock" size={13} /> {status.liveNow ? 'Doors opening' : 'Hall closed'}</span>
      </section>

      <div className="cv-closed">
        <div className="cv-closed-head">
          <span className="cv-closed-mark"><Icon name="tent" size={30} /></span>
          <div className="cv-closed-main">
            <div className="cv-kicker">{status.liveNow ? 'Doors opening' : 'The hall is dark'}</div>
            <h2>{status.nextShowTitle ?? 'The next show'}</h2>
            <div className="cv-muted">
              {when
                ? `${when.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })} · ${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                : 'Back on the weekly rhythm soon.'}
            </div>
          </div>
          {status.nextShowAt && !status.liveNow && (
            <div className="cv-clock-block">
              <div className="cv-stat-lbl">doors open in</div>
              <Countdown minutes={status.nextShowInMin} />
            </div>
          )}
        </div>
        <div className="cv-closed-note">
          {status.liveNow
            ? 'Vendors are unloading the vans — the doors open within the minute. Check back in a moment.'
            : 'The scene runs on a weekly clock: the flea market takes Saturday, the mega show takes Sunday. Nothing to buy until the doors open.'}
        </div>
      </div>

      <div className="cv-panel cv-prep">
        <div className="cv-sec-title">
          <span className="cv-sec-ico"><Icon name="briefcase" size={16} /></span>
          What a show is for
        </div>
        <div className="cv-prep-list">
          {SHOW_PREP.map((p) => (
            <div key={p.title} className="cv-prep-row">
              <span className="cv-prep-ic"><Icon name={p.icon} size={17} /></span>
              <div>
                <div className="cv-prep-t">{p.title}</div>
                <div className="cv-prep-d">{p.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="cv-panel">
        <div className="cv-sec-title">
          <span className="cv-sec-ico"><Icon name="book" size={16} /></span>
          Your convention record
        </div>
        {totals && totals.shows > 0 ? (
          <>
            <div className="cv-record">
              <div><span className="cv-stat-lbl">shown up</span><b>{totals.shows}</b></div>
              <div><span className="cv-stat-lbl">spent</span><b>{fmtUsd(totals.spent)}</b></div>
              <div><span className="cv-stat-lbl">cards worth</span><b>{fmtUsd(totals.value)}</b></div>
              <div>
                <span className="cv-stat-lbl">net</span>
                <b className={totals.net >= 0 ? 'is-up' : 'is-down'}>
                  {totals.net >= 0 ? '+' : '−'}{fmtUsd(Math.abs(totals.net))}
                </b>
              </div>
            </div>
            {last && (
              <div className="cv-muted cv-record-last">
                Last one: {last.name} · {new Date(last.date).toLocaleDateString([], { month: 'short', day: 'numeric' })} ·
                {' '}{last.cards} card{last.cards === 1 ? '' : 's'} for {fmtUsd(last.spent)} · worth {fmtUsd(last.value)}
              </div>
            )}
          </>
        ) : (
          <div className="cv-muted cv-record-last">
            No shows attended yet. The first one teaches you the floor — entry is cheap, and every dealer there has a mood you can read.
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * The booths were the screen's missing verb: the tutorial promised "booths sell
 * singles below market" and `#/convention` rendered them as greyed-out cards you
 * could not open. The endpoints were always there (`/api/convention/booth/:id`,
 * `/api/convention/buy/:item`); nothing had ever called them.
 */
function BoothSection({ booths, onBought }: { booths: ConventionBoothRow[]; onBought: () => void }) {
  const { toast, refreshState, openCard } = useStore()
  const [openId, setOpenId] = useState<number | null>(null)
  const [stock, setStock] = useState<BoothStockResponse | null>(null)
  const [stockErr, setStockErr] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [busy, setBusy] = useState<number | null>(null)
  const lastFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (openId == null) { setStock(null); setStockErr(false); return }
    let alive = true
    const load = () => api.conventionBooth(openId)
      .then((r) => { if (alive) { setStock(r); setStockErr(false) } })
      .catch(() => { if (alive) setStockErr(true) })
    load()
    const t = setInterval(load, 15_000) // shoppers snipe; keep the table honest
    return () => { alive = false; clearInterval(t) }
  }, [openId, reloadKey])

  const closeBooth = () => {
    setOpenId(null)
    requestAnimationFrame(() => lastFocus.current?.focus())
  }

  const buy = async (item: BoothItem) => {
    setBusy(item.id)
    try {
      const res = await api.conventionBuy(item.id)
      if (res.ok) {
        toast(res.message ?? `${item.name} — ${fmtUsd(res.paid ?? item.ask)}`, res.verdict === 'You paid tourist price.' ? 'info' : 'good')
        refreshState()
        onBought()
        if (openId != null) api.conventionBooth(openId).then(setStock).catch(() => {})
      } else toast(res.error ?? 'Someone else grabbed it', 'bad')
    } finally {
      setBusy(null)
    }
  }

  if (openId == null) {
    return (
      <div className="cv-panel cv-booths-panel">
        <div className="cv-sec-head">
          <div>
            <div className="cv-sec-title">
              <span className="cv-sec-ico"><Icon name="cart" size={16} /></span>
              Booths
            </div>
            <p className="cv-sec-sub">
              Specialists buy deep and price to move. The deals vanish as other shoppers walk the aisles, so a table you
              liked at noon may be picked clean by two.
            </p>
          </div>
          <span className="cv-chip"><Icon name="store" size={13} /> {booths.length} tables · priced under market</span>
        </div>
        <div className="cv-booth-grid">
          {booths.map((b) => (
            <button key={b.id} type="button" className="cv-booth cv-booth-btn" onClick={() => { lastFocus.current = document.activeElement as HTMLElement | null; setOpenId(b.id) }}>
              <div className="cv-booth-top">
                <VendorAvatar avatar={b.avatar} specialty={b.specialty} />
                <span className="cv-chip cv-chip-sm">{b.stock} on table</span>
              </div>
              <b className="cv-booth-name">{b.vendor_name}</b>
              <span className="cv-tag"><Icon name={SPECIALTY_ICON[b.specialty] ?? 'tag'} size={12} /> {SPECIALTY_LABEL[b.specialty] ?? b.specialty}</span>
              <div className="cv-booth-meta">{b.blurb}</div>
              <span className="cv-booth-go">Browse table <Icon name="arrow-right" size={13} /></span>
            </button>
          ))}
        </div>
      </div>
    )
  }

  const booth = stock && stock.ok ? stock.booth : booths.find((b) => b.id === openId)
  const items = stock && stock.ok ? stock.items : []

  return (
    <div className="cv-panel cv-booth-view">
      <div className="cv-subhead">
        <BackButton onClick={closeBooth}>All booths</BackButton>
        <div className="cv-subhead-main">
          {booth && <VendorAvatar avatar={booth.avatar} specialty={booth.specialty} size="lg" />}
          <div>
            <h2>{booth?.vendor_name ?? 'Booth'}</h2>
            <div className="cv-table-sub">
              {booth ? `${SPECIALTY_LABEL[booth.specialty] ?? booth.specialty} — ${booth.blurb}` : ''}
            </div>
          </div>
        </div>
      </div>

      {!stock ? (
        stockErr ? (
          <div className="cv-callout is-bad">
            Couldn't reach this booth.{' '}
            <button type="button" className="cv-btn cv-btn-sm" onClick={() => setReloadKey((k) => k + 1)}>Try again</button>
          </div>
        ) : <div className="cv-state"><span className="spinner" /> Walking over…</div>
      ) : !stock.ok ? (
        <div className="cv-callout is-bad">{stock.error}</div>
      ) : items.length === 0 ? (
        <div className="cv-empty-slim">Picked clean — the good stuff went early. Try another table.</div>
      ) : (
        <div className="cv-item-grid">
          {items.map((it) => (
            <div key={it.id} className="cv-item-card">
              <div className="cv-item-top">
                <button type="button" className="cv-item-art" aria-label={`Inspect ${it.name}`} onClick={() => openCard(it.card_id)}>
                  <SlabCard src={it.image_small ?? null} alt={it.name} grade={it.graded_grade} setName={it.set_name} />
                </button>
                <div className="cv-item-main">
                  <button type="button" className="cv-item-name" onClick={() => openCard(it.card_id)}>{it.name}</button>
                  <div className="cv-item-set">{it.set_name}</div>
                  <div className="cv-badges">
                    {it.graded_grade && <span className="cv-badge is-hit">{it.graded_grade}</span>}
                    <span className="cv-badge">{it.graded_grade ? 'SLAB' : it.condition}</span>
                    <DeltaBadge delta={it.delta} />
                  </div>
                  <div className="cv-item-price">
                    <span className="cv-price">{fmtUsd(it.ask)}</span>
                    <span className="cv-item-mkt">mkt {fmtUsd(it.anchor)}</span>
                  </div>
                  {!it.graded_grade && (
                    <div style={{ marginBottom: 6 }}>
                      <PrebuyInspectButton venue="convention" id={it.id} value={it.anchor} label="Inspect before buying" />
                    </div>
                  )}
                  <button
                    type="button"
                    className="cv-btn cv-btn-primary cv-btn-block"
                    disabled={busy === it.id}
                    onClick={() => buy(it)}
                  >
                    {busy === it.id ? 'Working…' : `Buy — ${fmtUsd(it.ask)}`}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function ConventionView() {
  const { toast, refreshState } = useStore()
  const [status, setStatus] = useState<ConventionStatus | null>(null)
  const [entering, setEntering] = useState(false)
  const [section, setSection] = useState<ShowSection>('floor')
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = (initial = false) => {
    if (initial) setLoadState('loading')
    api.convention()
      .then((d) => { setStatus(d); setLoadState('ready') })
      .catch(() => { if (initial) setLoadState('error') })
  }
  useEffect(() => { load(true) }, [])
  useEffect(() => {
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  const enter = async () => {
    setEntering(true)
    try {
      const res = await api.conventionEnter()
      if (res.ok) {
        toast('Welcome in — wristband on.', 'good')
        load()
        refreshState()
      } else {
        toast(res.error ?? 'Entry failed', 'bad')
      }
    } finally {
      setEntering(false)
    }
  }

  if (loadState === 'error') {
    return (
      <div className="cv">
        <div className="cv-panel cv-state-panel">
          <div className="cv-empty">
            <span className="cv-empty-icon"><Icon name="alert" size={24} /></span>
            <b>Couldn't load the convention calendar</b>
            <p>The local server did not answer. Nothing was changed.</p>
            <button type="button" className="cv-btn cv-btn-primary" onClick={() => load(true)}>Try again</button>
          </div>
        </div>
      </div>
    )
  }
  if (!status) {
    return (
      <div className="cv">
        <div className="cv-panel cv-state-panel">
          <div className="cv-empty">
            <span className="cv-empty-icon"><Icon name="tent" size={24} /></span>
            <b>Checking the calendar…</b>
            <p>Looking for the next open convention floor.</p>
          </div>
        </div>
      </div>
    )
  }

  if (!status.open) return <HallClosed status={status} />

  // Entry is server-authoritative: the wristband survives page reloads.
  const alreadyIn = status.entered
  const sectionTabs = SHOW_SECTIONS.map((s) => ({
    id: s.id,
    label: s.label,
    icon: s.icon,
    title: `${s.label} — ${s.verb}`,
    ...(s.id === 'booths' ? { badge: status.booths.length } : {}),
  }))

  return (
    <div className="cv">
      <section className="cv-hero">
        <div className="cv-hero-main">
          <span className="cv-kicker"><Icon name="tent" size={13} /> Convention floor</span>
          <h1>{status.show.name}</h1>
          <p>{status.show.blurb}</p>
        </div>
        <div className="cv-hero-stats">
          <div className="cv-hero-stat">
            <span className="cv-stat-lbl">Closes in</span>
            <b className="cv-hero-val">{status.minutesLeft} min</b>
          </div>
          <div className="cv-hero-stat">
            <span className="cv-stat-lbl">On the floor</span>
            <b className="cv-hero-val-sm">{status.booths.length} tables · {status.totalStock} singles</b>
          </div>
        </div>
      </section>

      {!alreadyIn && (
        <div className="cv-door">
          <span className="cv-door-mark"><Icon name="ticket" size={26} /></span>
          <div className="cv-door-main">
            <b>Entry {fmtUsd(status.show.entry_fee)}</b>
            <p>
              The wristband buys the whole hall: {status.booths.length} dealer tables with {status.totalStock} singles on
              them, the estate lots, and the right to sell out of your own binder across the table.
            </p>
          </div>
          <button type="button" className="cv-btn cv-btn-primary cv-btn-lg" disabled={entering} onClick={enter}>
            {entering ? 'Paying…' : `Pay ${fmtUsd(status.show.entry_fee)} & come in`}
          </button>
        </div>
      )}

      {alreadyIn && (
        <FirstUseTip surface="convention">
          <b className="cv-tip-lead"><Icon name="tent" size={14} /> First show?</b> Four ways to make money under one roof: <b>the floor</b> — walk dealer
          tables, haggle over their stock, and sell them cards from your own binder (every dealer has a mood); <b>booths</b> sell
          singles below market; the <b>estate floor</b> auctions mystery lots (pay the estimate, learn the truth after the hammer);
          and <b>your vendor table</b> lets YOU be the seller: rent it, stock it, and let walk-up buyers find your cards. Shows last
          about {status.minutesLeft > 0 ? status.minutesLeft : 'a few dozen'} minutes of active play — stock up early, bargains die fast.
        </FirstUseTip>
      )}

      <Tabs
        items={sectionTabs}
        value={section}
        onChange={setSection}
        ariaLabel="Show sections"
        className="cv-tabs"
      />

      {section === 'floor' && <FloorSection entered={alreadyIn} onBought={load} />}
      {section === 'booths' && <BoothSection booths={status.booths} onBought={load} />}
      {section === 'estate' && <EstateFloor entered={alreadyIn} onSold={load} />}
      {section === 'table' && <VendorPanel entered={alreadyIn} onChange={load} />}

      {!alreadyIn && (
        <div className="cv-panel cv-through-door">
          <div className="cv-sec-head">
            <div className="cv-sec-title">
              <span className="cv-sec-ico"><Icon name="users" size={16} /></span>
              Through the door
            </div>
            <span className="cv-chip"><Icon name="store" size={13} /> {status.booths.length} tables · {status.totalStock} singles priced today</span>
          </div>
          <div className="cv-booth-grid">
            {status.booths.map((b) => (
              <div key={b.id} className="cv-booth cv-booth-static">
                <div className="cv-booth-top">
                  <VendorAvatar avatar={b.avatar} specialty={b.specialty} />
                  <span className="cv-chip cv-chip-sm">{b.stock} on table</span>
                </div>
                <b className="cv-booth-name">{b.vendor_name}</b>
                <span className="cv-tag"><Icon name={SPECIALTY_ICON[b.specialty] ?? 'tag'} size={12} /> {SPECIALTY_LABEL[b.specialty] ?? b.specialty}</span>
                <div className="cv-booth-meta">{b.blurb}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
