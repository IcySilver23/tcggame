import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, type AccountantStatus, type BagRevealResult, type BagRow, type BulkBoxRow, type ConsignmentStatus, type FinanceStatus, type FranchiseDm, type FranchiseInternalCandidate, type FranchiseManagerCandidate, type FranchiseShelfRow, type FranchiseSlot, type FranchiseStore, type IntelCard, type IntelStatus, type LoyaltyView, type PnlResponse, type PnlStatement, type ProtectionCosts, type RivalStatus, type PnlWeekRow, type ShopBagRow, type ShopBulkRow, type ShopCaseRow, type ShopProperty, type ShopStatus, type ShopStockRow, type StockableRow, type StaffCandidate, type StaffMember, type RepackStatus, type RepackStockable, type TaxStatus } from '../api'
import { useStore } from '../store'
import { gameDayMsFor } from '../lib/gameday'
import { fmtUsd, LoadFailure, matchesQuery, OverflowMenu } from '../components'
import { Dialog, ProgressBar, Tabs } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'

/** A subpanel says why it is blank: still reading, or the fetch failed. Used by
 *  the panels that used to `return null` and vanish without a word. */
function PanelState({ status, what, onRetry }: { status: 'loading' | 'ready' | 'error'; what: string; onRetry: () => void }) {
  return (
    <div className="panel">
      <div className="shop-state-line">
        {status === 'error' ? (
          <><Icon name="alert-circle" size={16} className="shop-ico is-danger" /><span>Couldn't load {what} — the local server did not answer. Nothing was changed.</span><button className="small ghost" onClick={onRetry}>Try again</button></>
        ) : (
          <><span className="ui-spinner small" aria-hidden /><span>Reading {what}…</span></>
        )}
      </div>
    </div>
  )
}

/** Player-facing bullet list with typed icons instead of emoji. */
function ShopTipList({ items }: { items: { icon: IconName; label: string; text: ReactNode }[] }) {
  return (
    <div className="shop-tips">
      {items.map((it) => (
        <div key={it.label} className="shop-tip">
          <span className="shop-tip-icon"><Icon name={it.icon} size={13} /></span>
          <span><b>{it.label}</b> — {it.text}</span>
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The Card Shop — your permanent storefront
// ---------------------------------------------------------------------------

function DeltaBadge({ delta }: { delta: number | null }) {
  if (delta == null) return null
  const label = delta < -0.1 ? 'DEAL' : delta > 0.15 ? 'PRICEY' : 'FAIR'
  const cls = delta < -0.1 ? 'below' : delta > 0.15 ? 'above' : 'at'
  return (
    <span className={`badge ${cls}`} style={{ fontSize: 10, padding: '2px 8px' }}>
      {label} {delta > 0 ? '+' : ''}{Math.round(delta * 100)}%
    </span>
  )
}

function RepBadge({ rep }: { rep: number }) {
  const label = rep >= 20 ? 'Beloved' : rep >= 6 ? 'Well-liked' : rep <= -10 ? 'Notorious' : rep <= -3 ? 'Shady' : 'Unknown'
  return (
    <span className="badge shop-rep" title="Fair deals build word of mouth; gouging ruins it">
      <Icon name="star" size={12} /> {label} ({rep >= 0 ? '+' : ''}{rep})
    </span>
  )
}

function ShopHeroDeck() {
  return (
    <div className="shop-hero-deck" aria-hidden>
      <span className="shop-hero-card shop-hero-card-one" />
      <span className="shop-hero-card shop-hero-card-two" />
      <span className="shop-hero-card shop-hero-card-three" />
    </div>
  )
}

function ShopJump({ items, onJump }: { items: { id: string; label: string }[]; onJump: (id: string) => void }) {
  return (
    <nav className="shop-jump" aria-label="Jump to section">
      {items.map((it) => (
        <button key={it.id} type="button" className="shop-jump-chip" onClick={() => onJump(it.id)}>
          {it.label}
        </button>
      ))}
    </nav>
  )
}

const PRODUCT_JUMPS = [
  { id: 'shop-products-bulk', label: 'Bulk boxes' },
  { id: 'shop-products-bags', label: 'Grab bags' },
  { id: 'shop-products-repacks', label: 'Repacks' },
]
const MONEY_JUMPS = [
  { id: 'shop-money-property', label: 'Property' },
  { id: 'shop-money-pnl', label: 'P&L' },
  { id: 'shop-money-accountant', label: 'Accountant' },
  { id: 'shop-money-credit', label: 'Credit' },
  { id: 'shop-money-tax', label: 'Tax' },
  { id: 'shop-money-sales-tax', label: 'Sales tax' },
]
const OFFICE_JUMPS = [
  { id: 'shop-office-staff', label: 'Staff' },
  { id: 'shop-office-rivals', label: 'Rival' },
]

function LeasePanel({ onLeased }: { onLeased: () => void }) {
  const { toast, refreshState, state } = useStore()
  const [name, setName] = useState('')
  const [tier, setTier] = useState('hole-in-the-wall')
  const [busy, setBusy] = useState(false)
  const cash = state?.cash ?? 0

  const tiers: { id: string; icon: IconName; label: string; tag: string; blurb: string; deposit: number; rent: number }[] = [
    { id: 'hole-in-the-wall', icon: 'door', label: 'Hole-in-the-wall', tag: 'Starter', blurb: 'A narrow slot between a laundromat and a phone repair kiosk.', deposit: 250, rent: 6 },
    { id: 'storefront', icon: 'store', label: 'Storefront', tag: 'Most popular', blurb: 'Real windows, real sign, a door that opens with intention.', deposit: 900, rent: 22.5 },
    { id: 'flagship', icon: 'building', label: 'Flagship', tag: 'Prestige', blurb: 'The corner location everyone in the scene knows by name.', deposit: 3000, rent: 70 },
  ]
  const pick = tiers.find((t) => t.id === tier) ?? tiers[0]
  const short = cash < pick.deposit

  const lease = async () => {
    setBusy(true)
    try {
      const res = await api.shopLease(name, tier)
      if (res.ok) {
        toast(`Keys in hand — welcome to ${res.name}.`, 'good')
        refreshState()
        onLeased()
      } else toast(res.error ?? 'Lease failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="shop-page">
      <header className="shop-hero">
        <ShopHeroDeck />
        <span className="shop-hero-mark" aria-hidden><Icon name="store" size={26} /></span>
        <div className="shop-hero-main">
          <div className="shop-kicker">Card shop · Storefront</div>
          <h1 className="shop-title">Open a Card Shop</h1>
          <div className="shop-sub">Pick a spot, name it, and open the doors.</div>
        </div>
      </header>

      <div className="shop-tiers" role="radiogroup" aria-label="Location">
        {tiers.map((t) => (
          <button
            key={t.id}
            role="radio"
            aria-checked={tier === t.id}
            className={`shop-tier${tier === t.id ? ' on' : ''}`}
            onClick={() => setTier(t.id)}
          >
            <span className="shop-tier-icon" aria-hidden><Icon name={t.icon} size={21} /></span>
            <span className="shop-tier-main">
              <span className="shop-tier-tag">{t.tag}</span>
              <span className="shop-tier-name">{t.label}</span>
              <span className="shop-tier-blurb">{t.blurb}</span>
            </span>
            <span className="shop-tier-nums">
              <b>{fmtUsd(t.deposit)}</b>
              <span>{fmtUsd(t.rent)}/day</span>
            </span>
          </button>
        ))}
      </div>

      <div className="shop-sign">
        <div className="shop-sign-preview" aria-hidden>
          <span className="shop-sign-preview-awning" />
          <span className="shop-sign-preview-body">
            <Icon name="store" size={18} />
            <b>{name.trim() || 'Your Card Shop'}</b>
            <em>{pick.label} · {fmtUsd(pick.rent)}/day</em>
          </span>
        </div>
        <div className="shop-sign-facts">
          <div><span>Deposit</span><b>{fmtUsd(pick.deposit)}</b></div>
          <div><span>Rent</span><b>{fmtUsd(pick.rent)}/day</b></div>
          <div><span>Cash after</span><b style={{ color: short ? 'var(--red)' : undefined }}>{fmtUsd(cash - pick.deposit)}</b></div>
        </div>
        <input className="input shop-sign-name" placeholder="Shop name — e.g. The Dragon Vault" value={name} maxLength={40}
          aria-label="Shop name" onChange={(e) => setName(e.target.value)} />
        <button className="primary" disabled={busy || !name.trim() || short} onClick={lease}>
          <Icon name="key" size={16} /> {short ? `Need ${fmtUsd(pick.deposit - cash)} more` : 'Sign the lease'}
        </button>
        <div className="shop-lease-note">
          Rent starts when a case has cards in it.
        </div>
      </div>
    </div>
  )
}

function CaseCard({ shopCase, onUnstock, onUnstockSealed, onStockInto }: {
  shopCase: ShopCaseRow
  onUnstock: (id: number, name: string) => void
  onUnstockSealed: (id: number, name: string) => void
  onStockInto: (c: ShopCaseRow) => void
}) {
  const { openCard } = useStore()
  const full = shopCase.used >= shopCase.slots
  const empty = shopCase.cards.length === 0 && shopCase.sealed.length === 0
  return (
    <div className="shop-case">
      <div className="shop-case-head">
        <div className="shop-case-title">
          <b><Icon name="box" size={15} /> {shopCase.label}</b>
          <div className="faint small">{shopCase.blurb}</div>
        </div>
        <button className={empty ? 'small primary' : 'small'} disabled={full} onClick={() => onStockInto(shopCase)}>
          <Icon name={full ? 'lock' : 'plus'} size={13} /> {full ? 'Full' : 'Stock'}
        </button>
      </div>
      <div className="shop-case-fill">
        <ProgressBar value={shopCase.used} max={Math.max(1, shopCase.slots)} tone={full ? 'negative' : 'accent'} label={`${shopCase.label} slots used`} />
        <span className="small faint">{shopCase.used}/{shopCase.slots}</span>
      </div>
      {empty ? (
        <div className="shop-case-empty">
          <span className="faint small">Empty — no stock in this case yet.</span>
          <button className="small" onClick={() => onStockInto(shopCase)}><Icon name="plus" size={13} /> Stock this case</button>
        </div>
      ) : (
        <div className="shop-case-cards">
          {shopCase.cards.map((r) => (
            <div key={r.id} className="shop-case-card">
              <button type="button" className="shop-case-thumb" onClick={() => openCard(r.card_id)} title={r.name} aria-label={`Open ${r.name}`}>
                <img src={r.image_small ?? ''} alt={r.name}
                  onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden' }} />
              </button>
              <span className="shop-case-main">
                <span className="shop-case-name" title={r.name}>{r.name}</span>
                <DeltaBadge delta={r.delta} />
              </span>
              <span className="shop-case-nums">
                <b>{fmtUsd(r.ask)}</b>
                <button className="small ghost" onClick={() => onUnstock(r.id, r.name)}>Take out</button>
              </span>
            </div>
          ))}
          {shopCase.sealed.map((r) => (
            <div key={`sealed-${r.id}`} className="shop-case-card">
              <span className="shop-case-thumb" aria-hidden style={{ display: 'grid', placeItems: 'center' }}>
                {r.image_url
                  ? <img src={r.image_url} alt={r.name} onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden' }} />
                  : <Icon name="package" size={18} />}
              </span>
              <span className="shop-case-main">
                <span className="shop-case-name" title={r.name}>{r.name}{r.quantity > 1 ? ` ×${r.quantity}` : ''}</span>
                <DeltaBadge delta={r.delta} />
              </span>
              <span className="shop-case-nums">
                <b>{fmtUsd(r.ask)}</b>
                <button className="small ghost" onClick={() => onUnstockSealed(r.id, r.name)}>Take out</button>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function StockPicker({ targetCase, onClose, onStocked }: { targetCase: ShopCaseRow; onClose: () => void; onStocked: () => void }) {
  const { toast, refreshState } = useStore()
  const [rows, setRows] = useState<ShopStockRow[] | null>(null)
  const [sealedRows, setSealedRows] = useState<ShopStockRow[] | null>(null)
  const [q, setQ] = useState('')
  const [ask, setAsk] = useState<Record<number, string>>({})
  const [askSealed, setAskSealed] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.shopStockable().then((r) => setRows(r.ok ? r.rows : [])).catch(() => setRows([]))
    api.shopStockableSealed().then((r) => setSealedRows(r.ok ? r.rows : [])).catch(() => setSealedRows([]))
  }, [])

  const shown = useMemo(
    () => (rows ?? []).filter((r) => matchesQuery(r, q, (x) => [x.name, x.set_name, x.rarity])),
    [rows, q],
  )
  const sealedShown = useMemo(
    () => (sealedRows ?? []).filter((r) => matchesQuery(r, q, (x) => [x.name, x.set_name, x.condition])),
    [sealedRows, q],
  )

  const put = async (r: ShopStockRow) => {
    const raw = ask[r.id] ?? r.suggestedAsk.toFixed(2)
    const num = Number(raw)
    if (!(num > 0)) { toast('Set a real price', 'bad'); return }
    setBusy(true)
    try {
      const res = await api.shopStock(targetCase.id, r.id, Math.round(num * 100) / 100)
      if (res.ok) {
        toast(`${r.name} in the ${targetCase.label.toLowerCase()}`, 'good')
        refreshState()
        onStocked()
      } else toast(res.error ?? 'Could not stock', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const putSealed = async (r: ShopStockRow) => {
    const raw = askSealed[r.id] ?? r.suggestedAsk.toFixed(2)
    const num = Number(raw)
    if (!(num > 0)) { toast('Set a real price', 'bad'); return }
    setBusy(true)
    try {
      const res = await api.shopStockSealed(targetCase.id, r.id, Math.round(num * 100) / 100)
      if (res.ok) {
        toast(`${r.name} in the ${targetCase.label.toLowerCase()}`, 'good')
        refreshState()
        onStocked()
      } else toast(res.error ?? 'Could not stock', 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="shop-inset">
      <div className="shop-inset-head">
        <b className="small"><Icon name="package-search" size={15} /> Stock the {targetCase.label} — pick from your binder and sealed stock</b>
        <button className="small ghost" onClick={onClose}>Close</button>
      </div>
      <div className="shop-search-row">
        <Icon name="search" size={15} />
        <input className="input" placeholder="Search cards and sealed stock…" value={q} aria-label="Search cards and sealed stock" onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="shop-picker-scroll">
        {(!rows || !sealedRows) ? (
          <div className="faint small">Opening the binder and sealed stock…</div>
        ) : shown.length === 0 && sealedShown.length === 0 ? (
          <div className="faint small">Nothing eligible (listed, slotted, graded cards, and escrowed or fake sealed stock stay put).</div>
        ) : (
          <>
            {shown.length > 0 && (
              <div className="shop-table-wrap">
                <table className="table shop-stock-picker-table">
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.id}>
                        <td className="shop-stock-info" style={{ textAlign: 'left' }}>
                          <b className="small">{r.name}</b> {r.quantity > 1 && <span className="badge">×{r.quantity}</span>}
                          <span className="faint small"> · {r.set_name} · {r.condition}</span>
                        </td>
                        <td className="shop-stock-market faint small">mkt {fmtUsd(r.anchor)}{r.quantity > 1 ? ` ×${r.quantity} = ${fmtUsd(r.anchor * r.quantity)}` : ''}</td>
                        <td className="shop-stock-price">
                          <input className="input" inputMode="decimal" value={ask[r.id] ?? r.suggestedAsk.toFixed(2)}
                            aria-label={`Ask for ${r.name}`}
                            title={r.quantity > 1 ? `Total for all ${r.quantity} copies ($${(r.anchor).toFixed(2)} each)` : undefined}
                            onChange={(e) => setAsk({ ...ask, [r.id]: e.target.value.replace(/[^0-9.]/g, '') })} />
                        </td>
                        <td className="shop-stock-action"><button className="small" disabled={busy} onClick={() => put(r)}>Display</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {sealedShown.length > 0 && (
              <div className="shop-table-wrap">
                <div className="faint small" style={{ padding: '6px 4px 2px' }}>Sealed stock</div>
                <table className="table shop-stock-picker-table">
                  <tbody>
                    {sealedShown.map((r) => (
                      <tr key={`sealed-${r.id}`}>
                        <td className="shop-stock-info" style={{ textAlign: 'left' }}>
                          <b className="small">{r.name}</b> {r.quantity > 1 && <span className="badge">×{r.quantity}</span>}
                          <span className="faint small"> · {r.set_name} · {r.condition} · sealed</span>
                        </td>
                        <td className="shop-stock-market faint small">mkt {fmtUsd(r.anchor)}{r.quantity > 1 ? ` ×${r.quantity} = ${fmtUsd(r.anchor * r.quantity)}` : ''}</td>
                        <td className="shop-stock-price">
                          <input className="input" inputMode="decimal" value={askSealed[r.id] ?? r.suggestedAsk.toFixed(2)}
                            aria-label={`Ask for ${r.name}`}
                            title={r.quantity > 1 ? `Total for all ${r.quantity} units ($${(r.anchor).toFixed(2)} each)` : undefined}
                            onChange={(e) => setAskSealed({ ...askSealed, [r.id]: e.target.value.replace(/[^0-9.]/g, '') })} />
                        </td>
                        <td className="shop-stock-action"><button className="small" disabled={busy} onClick={() => putSealed(r)}>Display</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 💳 Finance — credit line, loans, and the rent-day pressure cooker
// ---------------------------------------------------------------------------

function TaxPanel() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<import('../api').TaxStatus | null>(null)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.taxStatus()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])
  if (!data) return <PanelState status={status} what="the tax desk" onRetry={load} />

  const switchStrategy = async (s: import('../api').TaxStrategy) => {
    const r = await api.setTaxStrategy(s).catch(() => null)
    if (r?.ok) {
      toast(s === 'aggressive' ? 'Books switched to aggressive — audits are watching' : 'Books back to honest', 'good')
      load()
    } else toast((r && 'error' in r && r.error) || 'Switch failed', 'bad')
  }

  const c = data.current
  const ratePct = Math.round((c.effectiveRate || 0) * 100)

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="receipt" size={15} /> Tax season</b>
          <div className="faint small">Quarterly estimates, then a true-up.</div>
        </div>
        {(() => {
          const l = data.license
          const expired = l.licensed && (l.daysLeft ?? 0) < 0
          const soon = l.licensed && !expired && (l.daysLeft ?? 99) <= 14
          return (
            <div className="shop-tray" style={{ cursor: 'default', padding: '8px 12px', minWidth: 220 }}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <b className="small"><Icon name="badge-check" size={15} /> {l.licensed ? (expired ? 'License LAPSED' : l.renewalDue ? 'Renewal PAST DUE' : 'Licensed') : 'No business license'}</b>
                {!l.licensed || expired ? (
                  <button className="small primary" onClick={async () => {
                    const r = await api.renewLicense().catch(() => null)
                    if (r?.ok && r.expiresAt) { toast(`Licensed through ${r.expiresAt.slice(0, 10)} — first quarterly renewal included`, 'good'); load(); refreshState() }
                    else toast((r && 'error' in r && r.error) || 'Renewal failed', 'bad')
                  }}>
                    {l.licensed ? 'Renew' : 'Get licensed'} · {fmtUsd(data.licenseFee)}
                  </button>
                ) : l.renewalDue ? (
                  <button className="small primary" onClick={async () => {
                    // Back-pay by touching the license tick: borrow-then-repay is overkill; direct path:
                    const r = await api.payLicenseRenewal().catch(() => null)
                    if (r?.ok) { toast(`Quarterly renewal paid — ${fmtUsd(l.renewalFee)}`, 'good'); load(); refreshState() }
                    else toast((r && 'error' in r && r.error) || 'Payment failed', 'bad')
                  }}>
                    Pay {fmtUsd(l.renewalFee)}
                  </button>
                ) : (
                  <span className="faint small" style={{ color: soon ? 'var(--amber)' : undefined }}>{expired ? `lapsed ${-(l.daysLeft ?? 0)}d ago` : `${l.daysLeft}d left`}</span>
                )}
              </div>
              <div className="faint small mt8">
                {l.licensed
                  ? l.renewalDue
                    ? `Quarterly ${fmtUsd(l.renewalFee)} renewal unpaid — 21 days late suspends the license.`
                    : `Renewal ${fmtUsd(l.renewalFee)} is current.`
                  : `Unlicensed trading risks a ${fmtUsd(60)} fine.`}
              </div>
            </div>
          )
        })()}
      </div>

      {(() => {
        const e = data.estimate
        return (
          <div className="mt10">
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <b className="small"><Icon name="calendar" size={15} /> {e.quarter} estimates — quarter to date</b>
            </div>
            <div className="shop-money-mini mt8">
              <div><span>QTD revenue</span><b>{fmtUsd(e.running.revenue)}</b></div>
              <div><span>Projected bill</span><b style={{ color: e.projectedTax > 0 ? 'var(--red)' : 'var(--green)' }}>{fmtUsd(e.projectedTax)}</b></div>
              <div><span>Paid</span><b>{fmtUsd(e.paidSoFar)}</b></div>
              <div><span>Suggested</span><b>{fmtUsd(e.suggestedPayment)}</b></div>
            </div>
            <div className="row mt8" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="primary small" disabled={e.suggestedPayment <= 0} onClick={async () => {
                const r = await api.payEstimate(e.suggestedPayment).catch(() => null)
                if (r?.ok) { toast(`Paid ${fmtUsd(r.amount)} toward ${e.quarter}`, 'good'); load(); refreshState() }
                else toast((r && 'error' in r && r.error) || 'Payment failed', 'bad')
              }} style={e.suggestedPayment <= 0 ? { opacity: 0.5 } : undefined}>
                Pay suggested {fmtUsd(e.suggestedPayment)}
              </button>
              <button className="small" onClick={async () => {
                const input = window.prompt(`Estimated payment toward ${e.quarter} ($):`, e.suggestedPayment > 0 ? e.suggestedPayment.toFixed(2) : '50')
                if (!input) return
                const amt = Number(input)
                if (!Number.isFinite(amt) || amt <= 0) { toast('Enter a positive amount'); return }
                const r = await api.payEstimate(amt).catch(() => null)
                if (r?.ok) { toast(`Paid ${fmtUsd(r.amount)} toward ${e.quarter}`, 'good'); load(); refreshState() }
                else toast((r && 'error' in r && r.error) || 'Payment failed', 'bad')
              }}>
                Custom amount…
              </button>
            </div>
          </div>
        )
      })()}

      <div className="row mt10" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="clipboard-list" size={15} /> {c.quarter} closed — true-up</b>
          <div className="faint small">Estimates applied. Underpayment draws a fine.</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="faint small">True bill for {c.quarter}</div>
          <div className="price" style={{ fontSize: 20, color: c.tax > 0 ? 'var(--red)' : 'var(--good, var(--green))' }}>
            {c.tax > 0 ? `-${fmtUsd(c.tax)}` : 'No tax due'}
          </div>
          {c.tax > 0 && <div className="faint small">effective rate {ratePct}%</div>}
        </div>
      </div>

      <details className="shop-fold">
        <summary>How the bill is worked out</summary>
        <div className="shop-money-mini mt8">
          <div><span>Revenue</span><b>{fmtUsd(c.revenue)}</b></div>
          <div><span>Overhead</span><b>{fmtUsd(c.deductions)}</b></div>
          <div><span>Grading</span><b>{fmtUsd(c.grading.total)}</b></div>
          <div><span>Taxable profit</span><b>{fmtUsd(c.taxable)}</b></div>
        </div>
      </details>

      {(() => {
        const np = data.nonprofit
        return (
          <div className="shop-tray mt10" style={{ cursor: 'default', outline: np ? '2px solid var(--green)' : undefined }}>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <b className="small"><Icon name="heart" size={15} /> {np ? 'Nonprofit charter — active' : 'Nonprofit charter'}</b>
                <div className="faint small mt8" style={{ maxWidth: 560 }}>
                  {np
                    ? 'No income or register sales tax. Walk-ins browse more, spend less.'
                    : `No income or sales tax. Walk-ins browse 20% more and spend 15% less. Fee $${data.nonprofitCharterFee}.`}
                </div>
                {np && (
                  <label className="row small mt8" style={{ gap: 8, cursor: 'pointer', maxWidth: 560 }}>
                    <input
                      type="checkbox"
                      defaultChecked={data.roundUpsEnabled}
                      onChange={async (e) => {
                        await api.setRoundUps(e.target.checked).catch(() => null)
                        toast(e.target.checked ? 'The register suggests round-ups for the cause' : 'Round-up prompts retired', 'good')
                        load()
                      }}
                    />
                    Suggest round-ups at the register (donors give +rep)
                  </label>
                )}
              </div>
              <button
                className={np ? 'small' : 'small primary'}
                onClick={async () => {
                  const r = await api.setNonprofit(np).catch(() => null)
                  if (r?.ok) {
                    toast(np ? 'Charter revoked — welcome back to capitalism' : `Nonprofit charter filed — $${r.fee}`, np ? 'good' : 'good')
                    load(); refreshState()
                  } else toast((r && 'error' in r && r.error) || 'Failed', 'bad')
                }}
              >
                {np ? 'Revoke charter' : `File charter · $${data.nonprofitCharterFee}`}
              </button>
            </div>
          </div>
        )
      })()}

      <div className="row mt10" style={{ gap: 10, flexWrap: 'wrap' }}>
        {(
          [
            {
              id: 'honest' as const,
              label: 'Honest books',
              blurb: 'Sleep well. Audits pass.',
            },
            {
              id: 'aggressive' as const,
              label: 'Aggressive books',
              blurb: `Phantom deductions. Saves ${fmtUsd(c.taxSavedIfPhantomsHold)} now · ${Math.round(c.auditChance * 100)}% audit chance · caught costs ${fmtUsd(c.penaltyIfCaught)} and credit.`,
            },
          ]
        ).map((opt) => {
          const active = data.strategy === opt.id
          return (
            <div key={opt.id} className="shop-tray grow" style={{ cursor: 'default', outline: active ? '2px solid var(--ds-accent)' : undefined, opacity: active ? 1 : 0.72 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <b className="small"><Icon name={opt.id === 'honest' ? 'file-text' : 'flame'} size={15} className={opt.id === 'honest' ? 'shop-ico' : 'shop-ico is-warn'} /> {opt.label}{active ? ' · current' : ''}</b>
                {!active && <button className="small" onClick={() => switchStrategy(opt.id)}>{opt.id === 'aggressive' ? 'Cook the books' : 'Come clean'}</button>}
              </div>
              <div className="faint small mt8">{opt.blurb}</div>
            </div>
          )
        })}
      </div>
      {data.pendingAudits > 0 && (
        <div className="small mt8 shop-warn-line">
          <Icon name="alert" size={14} className="shop-ico is-warn" /> {data.pendingAudits} aggressive return{data.pendingAudits === 1 ? '' : 's'} still under audit watch.
        </div>
      )}

      {data.auditFindings.length > 0 && (
        <div className="mt10">
          {data.auditFindings.map((f) => (
            <div key={f.id} className="shop-tray" style={{ cursor: 'default', outline: '2px solid var(--red)' }}>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <b className="small" style={{ color: 'var(--red)' }}><Icon name="alert" size={15} className="shop-ico is-danger" /> AUDIT FINDING — {f.month} return</b>
                  <div className="faint small mt8">${f.phantom.toFixed(2)} disallowed. Penalty <b>${f.penalty.toFixed(2)}</b> · credit −40 · reputation −10.</div>
                  <div className="faint small">Auditor mood: <i>{f.mood}</i>. Bribe <b>${f.bribePrice.toFixed(2)}</b> to make it vanish. Next bribe costs more.</div>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <button className="small" onClick={async () => {
                    const r = await api.payAuditPenalty(f.id).catch(() => null)
                    if (r?.ok) { toast(`Penalty paid — ${fmtUsd(f.penalty)}, reputation −10`, 'good'); load(); refreshState() }
                    else toast((r && 'error' in r && r.error) || 'Failed', 'bad')
                  }}>Pay the penalty</button>
                  <button className="small primary" onClick={async () => {
                    const r = await api.bribeAuditor(f.id).catch(() => null)
                    if (r?.ok) { toast(`The finding… went away. $${f.bribePrice.toFixed(2)} lighter`, 'good'); load(); refreshState() }
                    else toast((r && 'error' in r && r.error) || 'Failed', 'bad')
                  }}><Icon name="handshake" size={14} /> Bribe the auditor · {fmtUsd(f.bribePrice)}</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {c.filed && <div className="faint small mt8"><Icon name="check-circle" size={14} className="shop-ico is-good" /> {c.quarter} has been filed.</div>}
      {!c.filed && c.tax > 0 && (
        <div className="row mt10" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="faint small">Settle the true-up early.</div>
          <button
            onClick={async () => {
              const r = await api.fileTax(c.quarter).catch((e: Error) => ({ ok: false, error: e.message }))
              if ('ok' in r && r.ok) { toast(`Filed ${c.quarter} — ${fmtUsd(c.tax)} true bill, estimates applied`); load(); refreshState() }
              else toast(('error' in r && r.error) || 'Filing failed')
            }}
          >
            File true-up
          </button>
        </div>
      )}

      {data.filings.length > 0 && (
        <details className="shop-fold">
          <summary>Past filings ({data.filings.length})</summary>
        <div className="shop-rows mt10">
          {data.filings.map((f) => (
            <div className="shop-row" key={f.id}>
              <div className="shop-row-main">
                <b className="shop-row-name">
                  {f.month}
                  {f.strategy === 'aggressive' && <span className="faint small"> · <Icon name="flame" size={12} className="shop-ico is-warn" /></span>}
                </b>
                <div className="faint small">
                  {fmtUsd(f.revenue)} revenue · {fmtUsd(f.deductions)} deductions · {Math.round(f.rate * 100)}% rate
                  {f.audited === 1 && (
                    <span style={{ color: f.penalty > 0 ? 'var(--red)' : 'var(--green)' }}>
                      {f.penalty > 0 ? ` · audited −${fmtUsd(f.penalty)}` : ' · audited clean'}
                    </span>
                  )}
                  {f.fine > 0 && <span style={{ color: 'var(--amber)' }}> · underpaid −{fmtUsd(f.fine)}</span>}
                </div>
              </div>
              <div className="shop-row-nums">
                <b className="small" style={{ color: f.tax > 0 ? 'var(--red)' : 'var(--green)' }}>{f.tax > 0 ? `-${fmtUsd(f.tax)}` : '—'}</b>
                <div className="faint small">{fmtUsd(f.taxable)} taxable</div>
              </div>
            </div>
          ))}
        </div>
        </details>
      )}
    </div>
  )
}

function SalesTaxPanel() {
  const { toast, refreshState } = useStore()
  const [st, setSt] = useState<import('../api').SalesTaxStatus | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = () =>
    api.shop()
      .then((d) => {
        if (d.open) setSt(d.salesTax)
        setStatus('ready')
      })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => {
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [])
  if (!st) {
    if (status === 'ready') return null // the shop is shut — nothing to remit
    return <PanelState status={status} what="the sales-tax desk" onRetry={load} />
  }

  const remitNow = async () => {
    const r = await api.salesTaxRemit().catch(() => null)
    if (r?.ok) {
      const total = r.remitted.reduce((a, m) => a + m.remitted, 0)
      toast(total > 0 ? `Remitted ${fmtUsd(total)} to the city` : 'Nothing due — trust is settled', 'good')
      refreshState()
      api.shop().then((d) => { if (d.open) setSt(d.salesTax) }).catch(() => {})
    } else toast('Remittance failed', 'bad')
  }

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="landmark" size={15} /> City sales tax</b>
          <div className="faint small">{st.district ? `${st.district} district · ` : ''}{Math.round(st.rate * 100)}% at the register · remit monthly.</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="faint small">Held in trust</div>
          <div className="price" style={{ fontSize: 20, color: st.held > 0 ? 'var(--amber)' : undefined }}>{fmtUsd(st.held)}</div>
        </div>
      </div>

      <div className="row mt10" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="shop-money-mini grow">
          <div><span>Collected</span><b>{fmtUsd(st.collectedAllTime)}</b></div>
          <div><span>Remitted</span><b>{fmtUsd(st.remittedAllTime)}</b></div>
        </div>
        <button className={st.held > 0 ? 'primary' : ''} disabled={st.held <= 0} onClick={remitNow} style={st.held <= 0 ? { opacity: 0.5 } : undefined}>
          Remit {fmtUsd(st.held)}
        </button>
      </div>

      {st.filings.length > 0 && (
        <details className="shop-fold">
          <summary>Past filings ({st.filings.length})</summary>
        <div className="shop-rows mt10">
          {st.filings.map((f) => (
            <div className="shop-row" key={f.id}>
              <div className="shop-row-main">
                <b className="shop-row-name">{f.month}</b>
                <div className="faint small">filed {new Date(f.filed_at).toLocaleDateString()}</div>
              </div>
              <div className="shop-row-nums">
                <b className="small">{fmtUsd(f.collected)}</b>
                <div className="faint small">{fmtUsd(f.remitted)} remitted</div>
              </div>
            </div>
          ))}
        </div>
        </details>
      )}
    </div>
  )
}

/** One-line ownership summary for the shop header. */
function propertyHeadline(p: ShopProperty): string {
  if (p.owned) return p.mortgage && !p.mortgage.paidOff ? `owned · ${fmtUsd(p.mortgage.daily)}/day mortgage` : 'owned outright · no rent'
  if (p.rentCurrent > p.rentBase) return `${fmtUsd(p.rentCurrent)}/day rent · crept from ${fmtUsd(p.rentBase)}`
  return `${fmtUsd(p.rentCurrent)}/day rent`
}

// ---------------------------------------------------------------------------
// 🏠 Rent vs buy (v0.5.97) — the landlord's revenue reviews vs the bank's
// mortgage. Tenants see the creep and the buy card; owners see the payoff.
// ---------------------------------------------------------------------------

function PropertyPanel({ prop, onChanged }: { prop: ShopProperty; onChanged: () => void }) {
  const { toast, refreshState } = useStore()
  const [busy, setBusy] = useState(false)
  const [extra, setExtra] = useState('')

  const buy = async () => {
    setBusy(true)
    try {
      const res = await api.shopBuyBuilding()
      if (res.ok) {
        toast(`Deed signed — ${fmtUsd(res.price!)} building, ${fmtUsd(res.down!)} down, ${fmtUsd(res.daily!)}/day mortgage. Rent is $0 from now on.`, 'good')
        refreshState()
        onChanged()
      } else toast(res.error ?? 'Could not buy the building', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const payExtra = async () => {
    if (!prop.mortgage || prop.mortgage.paidOff) return
    const num = Number(extra)
    if (!(num > 0)) { toast('Enter an amount', 'bad'); return }
    setBusy(true)
    try {
      const res = await api.financeRepay(prop.mortgage.id, Math.round(num * 100) / 100)
      if (res.ok) {
        toast(res.cleared ? 'Mortgage cleared — the building is yours outright' : `Paid ${fmtUsd(res.paid)} — ${fmtUsd(res.remaining ?? 0)} left`, 'good')
        setExtra('')
        refreshState()
        onChanged()
      } else toast(res.error ?? 'Payment failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const m = prop.mortgage
  const live = m && !m.paidOff ? m : null

  if (!prop.owned) {
    const reviewMs = Math.max(0, Date.parse(prop.nextReviewAt) - Date.now())
    const reviewIn = Math.max(1, Math.ceil(reviewMs / 86_400_000))
    return (
      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <b className="small"><Icon name="home" size={15} /> Rent or buy?</b>
            <div className="faint small">
              Next rent review in ~{reviewIn}d
              {prop.rentCurrent > prop.rentBase && <span className="bad"> · rent rose from {fmtUsd(prop.rentBase)}</span>}
            </div>
          </div>
          <div className="row" style={{ gap: 14 }}>
            <div style={{ textAlign: 'right' }}>
              <div className="faint small">Rent now</div>
              <div className="price">{fmtUsd(prop.rentCurrent)}<span className="faint small">/day</span></div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="faint small">If you own</div>
              <div className="price" style={{ color: 'var(--good, var(--green))' }}>{fmtUsd(prop.daily)}<span className="faint small">/day</span></div>
            </div>
          </div>
        </div>

        <div className="grid cols3 mt8">
          <div>
            <div className="faint small">Asking price</div>
            <div className="price">{fmtUsd(prop.price)}</div>
          </div>
          <div>
            <div className="faint small">Down payment (cash)</div>
            <div className="price">{fmtUsd(prop.down)}</div>
          </div>
          <div>
            <div className="faint small">Mortgage</div>
            <div className="price">{fmtUsd(prop.principal)}</div>
            <div className="faint small">{(prop.rate * 100).toFixed(2)}%/game-day · {fmtUsd(prop.daily)}/day</div>
          </div>
        </div>

        <div className="row mt8" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div className="small faint" style={{ maxWidth: 560 }}>
            Own it and pay {fmtUsd(prop.daily)}/day instead of rent.
          </div>
          <button className="primary small" disabled={busy} onClick={buy}>Buy the building — {fmtUsd(prop.price)}</button>
        </div>
      </div>
    )
  }

  const paidPct = m ? Math.min(100, Math.max(0, Math.round((1 - m.balance / m.principal) * 100))) : 100

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <b className="small"><Icon name="home" size={15} /> You own the building</b>
          <div className="faint small">Deed {fmtUsd(prop.deedPrice ?? prop.price)} · no rent.</div>
        </div>
        <div className="row" style={{ gap: 14 }}>
          <div style={{ textAlign: 'right' }}>
            <div className="faint small">Rent</div>
            <div className="price" style={{ color: 'var(--good, var(--green))' }}>{fmtUsd(0)}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="faint small">Mortgage / day</div>
            <div className="price" style={{ color: live ? undefined : 'var(--good, var(--green))' }}>{live ? fmtUsd(live.daily) : 'clear'}</div>
          </div>
        </div>
      </div>

      {live ? (
        <>
          <div className="shop-progress">
            <ProgressBar value={paidPct} max={100} tone="accent" label="Mortgage paid" />
          </div>
          <div className="row mt8" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div className="faint small">
              {paidPct}% paid · {fmtUsd(live.balance)} left · {live.lender}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <input className="input" style={{ width: 110 }} placeholder="0.00" value={extra}
                onChange={(e) => setExtra(e.target.value.replace(/[^0-9.]/g, ''))} />
              <button className="small" disabled={busy} onClick={payExtra}>Pay extra</button>
            </div>
          </div>
          <div className="faint small mt8">Extra payments come straight off the balance.</div>
        </>
      ) : (
        <div className="shop-inset mt8" style={{ borderColor: 'var(--green)' }}>
          <Icon name="check-circle" size={15} className="shop-ico is-good" /> Paid off — {fmtUsd(0)}/day from here on.
        </div>
      )}
    </div>
  )
}

function FinancePanel() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<FinanceStatus | null>(null)
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.finance()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])

  if (!data) return <PanelState status={status} what="the books" onRetry={load} />
  const scoreLabel = data.creditScore >= 720 ? 'Excellent' : data.creditScore >= 640 ? 'Fair' : 'Risky'
  const scoreCls = data.creditScore >= 720 ? 'good' : data.creditScore >= 640 ? '' : 'bad'
  const utilization = data.creditLimit > 0 ? data.outstanding / data.creditLimit : 0

  const borrow = async () => {
    const num = Number(amount)
    if (!(num > 0)) { toast('Enter an amount', 'bad'); return }
    setBusy(true)
    try {
      const res = await api.financeBorrow(Math.round(num * 100) / 100)
      if (res.ok) {
        toast(`Borrowed ${fmtUsd(res.amount!)} from ${res.lender} at ${(res.rateDaily! * 100).toFixed(1)}%/day`, 'good')
        setAmount('')
        load()
        refreshState()
      } else toast(res.error ?? 'Loan failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const repay = async (loanId: number, full: boolean, balance: number) => {
    setBusy(true)
    try {
      const res = await api.financeRepay(loanId, full ? undefined : undefined)
      if (res.ok) {
        toast(res.cleared ? 'Loan cleared — credit climbing' : `Paid ${fmtUsd(res.paid)} — ${fmtUsd(res.remaining ?? 0)} left`, 'good')
        load()
        refreshState()
      } else toast(res.error ?? 'Repayment failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <b className="small"><Icon name="card" size={15} /> Business credit</b>
          <div className="faint small">
            Score <span className={scoreCls}>{data.creditScore} ({scoreLabel})</span>
            {data.missedDrafts > 0 && <span className="bad"> · {data.missedDrafts}/3 missed drafts</span>}
          </div>
        </div>
        <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
          <div style={{ textAlign: 'right' }}>
            <div className="faint small">Credit line</div>
            <div className="price">{fmtUsd(data.creditLimit)}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="faint small">Outstanding</div>
            <div className="price" style={{ color: data.outstanding > 0 ? 'var(--red)' : undefined }}>−{fmtUsd(data.outstanding)}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="faint small">Interest / day</div>
            <div className="price">{fmtUsd(data.dailyInterest)}</div>
          </div>
        </div>
      </div>

      {utilization >= 0.75 && (
        <div className="shop-inset bad mt8" style={{ borderColor: 'var(--red)' }}>
          <Icon name="alert" size={14} className="shop-ico is-danger" /> Credit utilization {Math.round(utilization * 100)}% — the bank watches anything over 75%.
        </div>
      )}

            {data.loans.length > 0 && (
        <div className="shop-rows mt8">
          {data.loans.map((l) => (
            <div className="shop-row" key={l.id}>
              <div className="shop-row-main">
                <b className="shop-row-name">{l.lender}{l.kind === 'overdraft' ? <span> · <Icon name="alert" size={12} className="shop-ico is-danger" /> overdraft</span> : ''}</b>
                <div className="faint small">
                  {fmtUsd(l.principal)} at {(l.rateDaily * 100).toFixed(1)}%/day · {l.daysOld}d old · {fmtUsd(l.interestPaid)} interest
                </div>
              </div>
              <div className="shop-row-nums">
                <b className="small">{fmtUsd(l.balance)}</b>
                <button className="small" disabled={busy} onClick={() => repay(l.id, true, l.balance)}>Pay off</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="row mt8" style={{ gap: 8 }}>
        <input className="input" style={{ width: 120 }} placeholder="0.00" value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
        <button className="primary small" disabled={busy || data.availableCredit <= 0} onClick={borrow}>
          Borrow{data.availableCredit > 0 ? ` (up to ${fmtUsd(data.availableCredit)})` : ' — no credit'}
        </button>
      </div>
      <details className="shop-fold mt8">
        <summary>Rates and rules</summary>
        <div className="small faint">Score 720+: 0.6%/day · 640+: 1%/day · below: 1.75%/day. Missed rent becomes a 2.5% overdraft; three missed drafts lose the shop.</div>
      </details>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 🗑️ Bulk boxes — the dollar bin. Junk cards, flat price, sold by the handful.
// ---------------------------------------------------------------------------

const BOX_PRESETS = [
  { label: 'Quarter Bin', price: 0.25, capacity: 300, note: 'Junk at 25¢. Handfuls of 1-4 — the volume play.' },
  { label: 'Dollar Box', price: 1, capacity: 200, note: 'The classic. Handfuls of 1-3.' },
  { label: 'Two-Dollar Box', price: 2, capacity: 150, note: 'Nicer junk. Handfuls of 1-2.' },
]

function FillPicker({ box, onClose, onFilled }: { box: BulkBoxRow; onClose: () => void; onFilled: () => void }) {
  const { toast, refreshState } = useStore()
  const [rows, setRows] = useState<ShopBulkRow[] | null>(null)
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.bulkStockable(box.price_per_card).then((r) => setRows(r.ok ? r.rows : [])).catch(() => setRows([]))
  }, [box.id])

  const shown = useMemo(
    () => (rows ?? []).filter((r) => matchesQuery(r, q, (x) => [x.name, x.set_name, x.rarity])),
    [rows, q],
  )
  const room = box.capacity - box.count
  const pickedArr = [...picked].slice(0, room)
  const allArr = shown.slice(0, room).map((r) => r.id)

  const fillIds = async (ids: number[]) => {
    if (ids.length === 0) { toast('Pick some cards first', 'bad'); return }
    if (busy) return
    setBusy(true)
    try {
      const res = await api.bulkFill(box.id, ids)
      if (res.ok) {
        toast(`${res.added} card${res.added === 1 ? '' : 's'} into the ${box.label}`, 'good')
        refreshState()
        onFilled()
      } else toast(res.error ?? 'Fill failed', 'bad')
    } finally {
      setBusy(false)
    }
  }
  const fill = () => fillIds(pickedArr)

  return (
    <div className="shop-inset" style={{ marginTop: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <b className="small"><Icon name="box" size={15} /> Fill the {box.label} — cards worth under ~{fmtUsd(box.price_per_card * 3)}</b>
        <button className="small" onClick={onClose}>Close</button>
      </div>
      <div className="row mt8" style={{ gap: 8, flexWrap: 'wrap' }}>
        <input className="input" style={{ flex: 1, minWidth: 160 }} placeholder="Search your collection…" aria-label="Search your collection" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="primary small" disabled={busy} onClick={fill}>Add {pickedArr.length || ''}</button>
        <button
          className="small"
          disabled={busy || allArr.length === 0}
          title={`Add ${allArr.length} eligible card${allArr.length === 1 ? '' : 's'} from the list, up to the box's free slots`}
          onClick={() => fillIds(allArr)}
        >
          {busy ? 'Adding…' : `Add all (${allArr.length})`}
        </button>
      </div>
      <div style={{ maxHeight: 220, overflowY: 'auto', marginTop: 8 }}>
        {!rows ? (
          <div className="faint small">Digging through the binder…</div>
        ) : shown.length === 0 ? (
          <div className="faint small">No junk-tier cards left — that's a good problem.</div>
        ) : (
          <div className="shop-table-wrap">
            <table className="table">
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className={picked.has(r.id) ? 'shop-pick-row is-picked' : 'shop-pick-row'}
                    onClick={() => setPicked((p) => { const n = new Set(p); if (n.has(r.id)) n.delete(r.id); else if (p.size < room) n.add(r.id); return n })}>
                    <td style={{ textAlign: 'left' }}>
                      <b className="small">{r.name}</b>
                      <span className="faint small"> · {r.set_name} · {r.condition}</span>
                    </td>
                    <td className="faint small">mkt {fmtUsd(r.anchor)}</td>
                    <td className="faint small">cost {fmtUsd(r.cost_basis)}</td>
                    <td><span className={picked.has(r.id) ? 'shop-pick-check is-on' : 'shop-pick-check'}>{picked.has(r.id) && <Icon name="check" size={12} />}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function BulkPanel({ boxes, onChange }: { boxes: BulkBoxRow[]; onChange: () => void }) {
  const { toast, refreshState } = useStore()
  const [fillInto, setFillInto] = useState<BulkBoxRow | null>(null)

  const buy = async (p: typeof BOX_PRESETS[number]) => {
    const res = await api.bulkBuy(p.label, p.price, p.capacity)
    if (res.ok) {
      toast(`${p.label} set up`, 'good')
      refreshState()
      onChange()
    } else toast(res.error ?? 'Failed', 'bad')
  }

  const act = async (fn: () => Promise<{ ok: boolean; error?: string; [k: string]: unknown }>, good: string) => {
    const res = await fn()
    if (res.ok) {
      toast(good, 'good')
      refreshState()
      onChange()
    } else toast(res.error ?? 'Failed', 'bad')
  }

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="trash" size={15} /> Dollar bins</b>
          <div className="faint small">Junk cards, flat price. Full bins sell faster.</div>
        </div>
      </div>

      {boxes.length > 0 && (
        <div className="grid cols3 mt8" style={{ gap: 10 }}>
          {boxes.map((b) => {
            const profit = b.revenue - b.paid
            return (
              <div key={b.id} className="shop-tray" style={{ cursor: 'default' }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <b className="small">{b.label}</b>
                  <span className="badge">{fmtUsd(b.price_per_card)}/card</span>
                </div>
                <div className="faint small mt8">{b.count}/{b.capacity} cards · {b.cards_sold} sold</div>
                <div className="shop-progress">
                  <ProgressBar value={Math.min(b.count, b.capacity)} max={Math.max(1, b.capacity)} tone={b.count >= b.capacity ? 'neutral' : 'accent'} label={`${b.label} fill`} />
                </div>
                <div className="row mt8" style={{ justifyContent: 'space-between' }}>
                  <span className="faint small">rev {fmtUsd(b.revenue)}</span>
                  <span className="small" style={{ color: profit >= 0 ? 'var(--good, var(--green))' : 'var(--red)' }}>
                    {profit >= 0 ? '+' : ''}{fmtUsd(profit)} vs basis
                  </span>
                </div>
                {b.sample.length > 0 && (
                  <div className="row mt8" style={{ gap: 4 }}>
                    {b.sample.slice(0, 6).map((s) => (
                      <img key={s.id} src={s.image_small ?? ''} alt={s.name} title={`${s.name} · cost ${fmtUsd(s.cost_basis)}`}
                        style={{ width: 26, borderRadius: 3, display: 'block' }}
                        onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden' }} />
                    ))}
                  </div>
                )}
                <div className="row mt8" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {b.count < b.capacity && <button className="small" onClick={() => setFillInto(fillInto?.id === b.id ? null : b)}>+ Fill</button>}
                  <OverflowMenu
                    title={`More box actions — ${b.label}`}
                    items={[
                      ...(b.count > 0 ? [{
                        label: 'Sell to dealer',
                        hint: 'The Bin Dealer buys the whole box',
                        onClick: () => act(() => api.bulkSell(b.id), 'Bin Dealer bought the box'),
                      }] : []),
                      { label: 'Empty the box', hint: 'Dump it back into the binder', onClick: () => act(() => api.bulkEmpty(b.id), 'Box dumped back into the binder') },
                    ]}
                  />
                </div>
                {fillInto?.id === b.id && <FillPicker box={b} onClose={() => setFillInto(null)} onFilled={() => { setFillInto(null); onChange() }} />}
              </div>
            )
          })}
        </div>
      )}

      {boxes.length < 3 && (
        <div className="row mt10" style={{ gap: 10, flexWrap: 'wrap' }}>
          {BOX_PRESETS.filter((p) => !boxes.some((b) => b.label === p.label)).map((p) => (
            <div key={p.label} className="shop-tray" style={{ cursor: 'default', flex: 1, minWidth: 180 }}>
              <b className="small">{p.label}</b>
              <div className="faint small">{fmtUsd(p.price)} each · {p.capacity} cards</div>
              <div className="faint small">Setup ≈ {fmtUsd(p.price * 20)}</div>
              <button className="primary small mt8" style={{ width: '100%' }} onClick={() => buy(p)}>Set up box</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 🎁 Mystery grab bags — sealed 10-card packs with a guaranteed hit
// ---------------------------------------------------------------------------

function BagRevealModal({ result, onClose }: { result: BagRevealResult; onClose: () => void }) {
  const r = result
  if (!r.ok || !r.reveal) return null
  const roi = r.roi ?? 0
  return (
    <Dialog
      open
      onClose={onClose}
      title="Bag ripped open!"
      subtitle={<>Paid {fmtUsd(r.price ?? 0)} · cards inside worth {fmtUsd(r.totalValue ?? 0)} ({roi >= 0 ? '+' : ''}{Math.round(roi * 100)}%)</>}
      size="lg"
    >
      <div className="shop-bag-reveal">
        <div className="shop-bag-hero">
          <span className="shop-bag-mark" aria-hidden><Icon name="gift" size={26} /></span>
        </div>
        <div className="shop-bag-grid">
          {r.reveal.map((c) => (
            <div key={c.inventoryId} className={`shop-bag-card${c.isHit ? ' is-hit' : ''}`}>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <img src={c.image ?? ''} alt={c.name}
                  onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden' }} />
                <div className="grow small" style={{ minWidth: 0 }}>
                  <b>{c.isHit && <Icon name="star" size={13} className="shop-ico" />}{c.name}</b>
                  {c.isHit && <div className="badge hit">GUARANTEED HIT</div>}
                  <div className="faint small">{c.setName}</div>
                  <div className="price">{fmtUsd(c.value)}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="shop-bag-foot">
          <button className="primary" onClick={onClose}>Sweet — all cards to the collection</button>
        </div>
      </div>
    </Dialog>
  )
}

function BagAssembler({ price, onClose, onAssembled }: { price: number; onClose: () => void; onAssembled: () => void }) {
  const { toast, refreshState } = useStore()
  const [rows, setRows] = useState<ShopBagRow[] | null>(null)
  const [q, setQ] = useState('')
  const [junk, setJunk] = useState<Set<number>>(new Set())
  const [hit, setHit] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.bagsStockable(price).then((r) => setRows(r.ok ? r.rows : [])).catch(() => setRows([]))
  }, [price])

  const shown = useMemo(
    () => (rows ?? []).filter((r) => matchesQuery(r, q, (x) => [x.name, x.set_name, x.rarity])),
    [rows, q],
  )

  const toggle = (r: ShopBagRow) => {
    if (junk.has(r.id)) { setJunk((p) => { const n = new Set(p); n.delete(r.id); return n }); return }
    if (hit === r.id) { setHit(null); return }
    if (r.isHitTier && hit === null) { setHit(r.id); return }
    if (junk.size < 9) setJunk((p) => new Set(p).add(r.id))
  }

  const seal = async () => {
    if (junk.size !== 9 || hit === null) { toast('Pick 9 junk + 1 hit', 'bad'); return }
    setBusy(true)
    try {
      const res = await api.bagsAssemble(price, [...junk], hit)
      if (res.ok) {
        toast('Bag sealed — hit hidden inside', 'good')
        refreshState()
        onAssembled()
      } else toast(res.error ?? 'Assembly failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="shop-inset" style={{ marginTop: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <b className="small"><Icon name="gift" size={15} /> Assemble a ${price} bag — 9 junk (under {fmtUsd(price * 2.5)}) + 1 hit (over {fmtUsd(price * 5)})</b>
        <button className="small" onClick={onClose}>Close</button>
      </div>
      <div className="row mt8" style={{ gap: 8 }}>
        <input className="input" style={{ flex: 1 }} placeholder="Search…" aria-label="Search your collection" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="badge">{junk.size}/9 junk</span>
        <span className="badge hit">{hit ? <><Icon name="check" size={12} /> hit</> : 'no hit'}</span>
        <button className="primary small" disabled={busy || junk.size !== 9 || hit === null} onClick={seal}>Seal the bag</button>
      </div>
      <div className="shop-picker-scroll">
        {!rows ? (
          <div className="faint small">Digging…</div>
        ) : (
          <div className="shop-table-wrap">
            <table className="table">
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className={hit === r.id ? 'shop-pick-row is-hit' : junk.has(r.id) ? 'shop-pick-row is-junk' : 'shop-pick-row'}
                    onClick={() => toggle(r)}>
                    <td style={{ textAlign: 'left' }}>
                      <b className="small">{r.name}</b>
                      <span className="faint small"> · {r.set_name} · {r.condition}</span>
                    </td>
                    <td className="faint small">mkt {fmtUsd(r.anchor)}</td>
                    <td>{r.isHitTier ? <span className="badge hit" style={{ fontSize: 9 }}>HIT</span> : r.isJunkTier ? <span className="badge" style={{ fontSize: 9 }}>junk</span> : <span className="faint small">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 🃏 YOUR OWN REPACKS — five sealed five-card packs, one chase, printed odds.
// The odds are a claim you make on the wrapper: better than the truth sells
// faster until the complaints land.
// ---------------------------------------------------------------------------

function RepacksPanel({ onChange }: { onChange: () => void }) {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<RepackStatus | null>(null)
  const [stock, setStock] = useState<RepackStockable | null>(null)
  const [price, setPrice] = useState(12)
  const [printed, setPrinted] = useState(5)
  const [chase, setChase] = useState('')
  const [busy, setBusy] = useState(false)
  const [reveal, setReveal] = useState<{ name: string; value: number }[] | null>(null)

  const load = () => {
    api.repacks().then(setData).catch(() => setData(null))
    api.repacksStockable().then(setStock).catch(() => setStock(null))
  }
  useEffect(() => { load() }, [])
  const refresh = () => { load(); onChange(); refreshState() }

  const multiple = stock?.terms.minChaseMultiple ?? 4
  const eligible = (stock?.rows ?? []).filter((r) => r.anchor >= price * multiple).slice(0, 60)
  const filler = stock?.fillerCount ?? 0
  const need = stock?.need ?? 24

  const seal = async () => {
    if (!chase) { toast('Pick the chase card that goes in the run', 'bad'); return }
    setBusy(true)
    try {
      const r = await api.repacksAssemble(price, Number(chase), printed)
      if (r.ok) {
        toast(`Sealed five repacks at $${price} — chase ~$${(r.chaseValue ?? 0).toFixed(2)}, printed 1 in ${printed}, truth 1 in ${r.actualOdds ?? 5}.`, 'good')
        setChase('')
        refresh()
      } else toast(r.error ?? 'Rejected', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const rip = async (id: number) => {
    setBusy(true)
    try {
      const r = await api.repacksBuy(id)
      if (r.ok) {
        setReveal((r.reveal ?? []).map((c) => ({ name: c.name, value: c.value })))
        toast(`Ripped one: ${fmtUsd(r.totalValue ?? 0)} of cards${r.chase ? ' — the chase was inside' : ''}.`, 'good')
        refresh()
      } else toast(r.error ?? 'Rejected', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const unseal = async (id: number) => {
    setBusy(true)
    try {
      const r = await api.repacksStockBack(id)
      if (r.ok) {
        toast(`Pulled the run apart — ${r.returned ?? 0} cards back in the collection.`, 'good')
        refresh()
      } else toast(r.error ?? 'Rejected', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const rep = data?.reputation ?? 50
  return (
    <div className="panel" style={{ padding: '13px 14px' }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ minWidth: 0 }}>
          <b className="small"><Icon name="layers" size={15} /> Your repacks</b>
          <div className="faint small">Five packs · one chase worth {multiple}× the price.</div>
        </div>
        <span className="small" title="Buyers remember what they pulled. Honest odds build it, complaints cut it, a posted hit pays it back.">
          rep <b>{rep}</b>/100
        </span>
      </div>

      <div className="row" style={{ gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 10 }}>
        <label className="small">
          <span className="faint">Price</span>
          <select className="input" value={price} onChange={(e) => { setPrice(Number(e.target.value)); setChase('') }}>
            {(data?.terms.prices ?? [8, 12, 20]).map((p) => <option key={p} value={p}>${p}</option>)}
          </select>
        </label>
        <label className="small">
          <span className="faint">Printed odds</span>
          <select className="input" value={printed} onChange={(e) => setPrinted(Number(e.target.value))}>
            {(data?.terms.publishedOdds ?? [3, 5, 10]).map((o) => <option key={o} value={o}>1 in {o}{o < 5 ? ' (hype)' : o === 5 ? ' (honest)' : ' (modest)'}</option>)}
          </select>
        </label>
        <label className="small" style={{ minWidth: 0, flex: 1 }}>
          <span className="faint">Chase card (needs ~${(price * multiple).toFixed(0)}+)</span>
          <select className="input" value={chase} onChange={(e) => setChase(e.target.value)}>
            <option value="">Pick a card…</option>
            {eligible.map((r) => <option key={r.id} value={r.id}>{r.name} — {fmtUsd(r.anchor)}</option>)}
          </select>
        </label>
        <button className="primary small" disabled={busy} onClick={seal}>Seal a run</button>
      </div>

      <div className="faint small" style={{ marginTop: 6 }}>
        Filler: <b>{filler}</b> / {need} needed{filler < need ? ' — not enough to seal.' : ''}
      </div>

      {(data?.batches.length ?? 0) > 0 && (
        <div style={{ marginTop: 10 }}>
          {data!.batches.map((b) => (
            <div key={b.id} className="shop-repack-row">
              <span style={{ minWidth: 0, flex: 1 }}>
                <b className="small">{b.card} chase</b>
                <span className="faint small"> · {fmtUsd(b.price)} · printed 1 in {b.published_odds} · truth 1 in {b.actual_odds} · {b.remaining}/{b.pack_count} left</span>
              </span>
              {!b.honest && <span className="badge hit" title="You are promising better odds than the run can deliver — each sale can earn a complaint">hype</span>}
              {b.complaints > 0 && <span className="small shop-bad-text">{b.complaints} complaint{b.complaints === 1 ? '' : 's'}</span>}
              <span className="small faint">margin {fmtUsd(b.margin)}/pack</span>
              <button className="small" disabled={busy} onClick={() => rip(b.id)} title="Buy one of your own packs and open it">Rip one</button>
              <button className="small ghost" disabled={busy} onClick={() => unseal(b.id)} title="Unseal the run and put the cards back">Unseal</button>
            </div>
          ))}
        </div>
      )}

      {reveal && reveal.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <div className="faint small">Last rip — {fmtUsd(reveal.reduce((a, c) => a + c.value, 0))} of cards:</div>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            {reveal.map((c, i) => <span key={i} className="small">{c.name} <b>{fmtUsd(c.value)}</b></span>)}
          </div>
        </div>
      )}
    </div>
  )
}

function GrabBagsPanel({ bags = [], history = [], prices = [], onChange }: {
  bags?: BagRow[]
  history?: import('../api').BagHistoryRow[]
  prices?: number[]
  onChange: () => void
}) {
  const { toast, refreshState } = useStore()
  const [assembling, setAssembling] = useState<number | null>(null)
  const [reveal, setReveal] = useState<BagRevealResult | null>(null)

  const rip = async (bag: BagRow) => {
    const bought = await api.bagsBuy(bag.id)
    if (!bought.ok) { toast(bought.error ?? 'Buy failed', 'bad'); return }
    refreshState()
    const opened = await api.bagsOpen(bag.id)
    if (opened.ok) {
      setReveal(opened)
      refreshState()
      onChange()
    } else toast(opened.error ?? 'Open failed', 'bad')
  }

  const stockBack = async (bag: BagRow) => {
    const res = await api.bagsStockBack(bag.id)
    if (res.ok) { toast(`Unsealed — ${res.returned} cards back`, 'good'); refreshState(); onChange() }
    else toast(res.error ?? 'Failed', 'bad')
  }

  return (
    <div className="panel">
      <b className="small"><Icon name="gift" size={15} /> Mystery grab bags</b>
      <div className="faint small">10 cards, one guaranteed hit.</div>

      {bags.length > 0 && (
        <div className="grid cols2 mt8" style={{ gap: 10 }}>
          {bags.map((b) => (
            <div key={b.id} className="shop-tray" style={{ cursor: 'default' }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <b className="small"><Icon name="gift" size={15} /> {b.label}</b>
                <span className="badge hit">{fmtUsd(b.price)}</span>
              </div>
              <div className="faint small mt8">hit ≥ {fmtUsd(b.price * 5)} · margin {b.margin >= 0 ? '+' : ''}{fmtUsd(b.margin)}</div>
              <div className="row mt8" style={{ gap: 6 }}>
                <button className="primary small" onClick={() => rip(b)}>Rip it yourself</button>
                <button className="small" onClick={() => stockBack(b)}>Unseal</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="row mt10" style={{ gap: 10, flexWrap: 'wrap' }}>
        {prices.map((p) => (
          <button key={p} className={assembling === p ? 'primary small' : 'small'} onClick={() => setAssembling(assembling === p ? null : p)}>
            Make {fmtUsd(p)} bag
          </button>
        ))}
      </div>

      {assembling !== null && (
        <BagAssembler price={assembling} onClose={() => setAssembling(null)} onAssembled={() => { setAssembling(null); onChange() }} />
      )}

      {history.length > 0 && (
        <details className="shop-fold">
          <summary>Past bags ({history.length})</summary>
          <div className="shop-table-wrap mt10">
          <table className="table">
            <thead>
              <tr><th style={{ textAlign: 'left' }}>Bag</th><th>Price</th><th>Outcome</th><th>Profit</th></tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td style={{ textAlign: 'left' }} className="small">{h.label} · {new Date(h.resolved_at ?? h.created_at).toLocaleDateString()}</td>
                  <td className="faint small">{fmtUsd(h.price)}</td>
                  <td className="faint small">
                    {h.status === 'sold' ? `sold to ${h.sold_to}` : h.status === 'opened' ? 'ripped yourself' : 'unsealed'}
                    {' · '}hit was worth {fmtUsd(h.hit_value)}
                  </td>
                  <td className={h.profit >= 0 ? 'good small' : 'bad small'}>{h.profit >= 0 ? '+' : ''}{fmtUsd(h.profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </details>
      )}

      {reveal && <BagRevealModal result={reveal} onClose={() => { setReveal(null); onChange() }} />}
    </div>
  )
}

function PnlPanel() {
  const [data, setData] = useState<{ current: PnlStatement; history: PnlWeekRow[]; protection: ProtectionCosts } | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = () =>
    api.pnl()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => {
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [])

  if (!data) return <PanelState status={status} what="your books" onRetry={load} />
  const s = data.current
  const net = s.net
  const lines: { label: string; icon: IconName; revenue: number; entries: number }[] = [
    { label: 'Case sales', icon: 'box', revenue: s.lines.cases.revenue, entries: s.lines.cases.entries },
    { label: 'Dollar bins', icon: 'trash', revenue: s.lines.bulk.revenue, entries: s.lines.bulk.entries },
    { label: 'Grab bags', icon: 'gift', revenue: s.lines.bags.revenue, entries: s.lines.bags.entries },
    { label: 'Your repacks', icon: 'layers', revenue: s.lines.repacks.revenue, entries: s.lines.repacks.entries },
    { label: 'Lending desk', icon: 'hand-coins', revenue: s.lines.lending.revenue, entries: s.lines.lending.entries },
    { label: 'Consignment cut', icon: 'handshake', revenue: s.lines.consignment.revenue, entries: s.lines.consignment.entries },
  ]
  const costs: { label: string; icon: IconName; amount: number; entries: number }[] = [
    { label: 'Rent', icon: 'home', ...s.overhead.rent },
    // The deed's daily draft — only ever nonzero once you've bought the building.
    ...(s.overhead.mortgage.amount !== 0 ? [{ label: 'Mortgage', icon: 'home' as IconName, ...s.overhead.mortgage }] : []),
    { label: 'Payroll', icon: 'users', ...s.overhead.payroll },
    { label: 'Loan interest', icon: 'percent', ...s.overhead.interest },
    { label: 'Other', icon: 'receipt', ...s.overhead.other },
  ]
  const monday = new Date(s.week + 'T00:00:00Z').toLocaleDateString([], { month: 'short', day: 'numeric' })

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="chart" size={15} /> Weekly books</b>
          <div className="faint small">Week of {monday}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="faint small">Net this week</div>
          <div className="price" style={{ fontSize: 20, color: net >= 0 ? 'var(--good, var(--green))' : 'var(--red)' }}>
            {net >= 0 ? '+' : '−'}{fmtUsd(Math.abs(net))}
          </div>
        </div>
      </div>

      <div className="shop-money-mini mt10">
        <div><span>Revenue</span><b>{fmtUsd(s.productRevenue)}</b></div>
        <div><span>Costs</span><b>{fmtUsd(s.totalCosts)}</b></div>
        <div><span>Margin</span><b style={{ color: s.margin != null && s.margin < 0 ? 'var(--red)' : undefined }}>{s.margin != null ? `${Math.round(s.margin * 100)}%` : '—'}</b></div>
      </div>

      <details className="shop-fold">
        <summary>Revenue and costs</summary>
        <div className="grid cols2 mt10" style={{ gap: 16 }}>
        <div>
          <b className="small">Revenue</b>
          <div className="shop-table-wrap mt8">
            <table className="table">
              <tbody>
                {lines.map((l) => (
                  <tr key={l.label}>
                    <td style={{ textAlign: 'left' }} className="small"><Icon name={l.icon} size={13} className="shop-ico" /> {l.label}</td>
                    <td className="faint small">{l.entries} entr{l.entries === 1 ? 'y' : 'ies'}</td>
                    <td className="price" style={{ textAlign: 'right' }}>{fmtUsd(l.revenue)}</td>
                  </tr>
                ))}
                <tr>
                  <td style={{ textAlign: 'left' }} className="small"><Icon name="landmark" size={13} className="shop-ico" /> Sales tax collected (trust)</td>
                  <td className="faint small">{s.salesTaxCollected.entries} entr{s.salesTaxCollected.entries === 1 ? 'y' : 'ies'}</td>
                  <td className="faint small" style={{ textAlign: 'right' }} title="Never yours — held for the city, remitted monthly">{s.salesTaxCollected.revenue === 0 ? '—' : fmtUsd(s.salesTaxCollected.revenue)}</td>
                </tr>
                <tr>
                  <td style={{ textAlign: 'left' }}><b className="small">Product revenue</b></td>
                  <td />
                  <td className="price" style={{ textAlign: 'right' }}>{fmtUsd(s.productRevenue)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <b className="small">Overhead</b>
          <div className="shop-table-wrap mt8">
            <table className="table">
              <tbody>
                {costs.map((c) => (
                  <tr key={c.label}>
                    <td style={{ textAlign: 'left' }} className="small"><Icon name={c.icon} size={13} className="shop-ico" /> {c.label}</td>
                    <td className="faint small">{c.entries} entr{c.entries === 1 ? 'y' : 'ies'}</td>
                    <td className="price" style={{ textAlign: 'right', color: c.amount < 0 ? 'var(--red)' : undefined }}>{c.amount === 0 ? '—' : fmtUsd(c.amount)}</td>
                  </tr>
                ))}
                <tr>
                  <td style={{ textAlign: 'left' }}><b className="small">Total costs</b></td>
                  <td />
                  <td className="price" style={{ textAlign: 'right', color: 'var(--red)' }}>{fmtUsd(-s.totalCosts)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
      </details>

      {s.margin != null && (
        <div className="faint small mt8">
          Margin on product revenue: <b style={{ color: s.margin >= 0 ? 'var(--good, var(--green))' : 'var(--red)' }}>{Math.round(s.margin * 100)}%</b>
          {s.margin < 0 && ' — the shop is spending more than it sells. Raise prices, empty the payroll, or find a hit bag.'}
        </div>
      )}

      {data.protection?.active && (
        <div className="panel" style={{ margin: '10px 0 0', padding: '8px 10px', background: 'var(--panel2)' }}>
          <div className="row small" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
            <span><Icon name="shield-check" size={14} className="shop-ico" /> <b>Protection this week</b> — what safety costs:</span>
            <b>{fmtUsd(-data.protection.total)}</b>
          </div>
          <div className="faint small" style={{ marginTop: 3 }}>
            {[
              data.protection.insurance > 0 && `${data.protection.policyTier ?? 'insurance'} ${fmtUsd(-data.protection.insurance)}/wk`,
              data.protection.lockerRent > 0 && `${data.protection.lockers} locker${data.protection.lockers === 1 ? '' : 's'} ${fmtUsd(-data.protection.lockerRent)}/wk`,
              data.protection.vaultRider > 0 && `vault rider ${fmtUsd(-data.protection.vaultRider)}/wk`,
            ].filter(Boolean).join(' · ')} — booked as it drafts; disasters pay it back in claims.
          </div>
        </div>
      )}

      {data.history.length > 1 && (
        <details className="shop-fold">
          <summary>Past weeks ({data.history.length})</summary>
          <div className="shop-table-wrap mt10">
          <table className="table">
            <thead>
              <tr><th style={{ textAlign: 'left' }}>Week</th><th>Revenue</th><th>Costs</th><th>Net</th></tr>
            </thead>
            <tbody>
              {data.history.map((w) => (
                <tr key={w.week} style={{ fontWeight: w.week === s.week ? 700 : undefined }}>
                  <td style={{ textAlign: 'left' }} className="small">{new Date(w.week + 'T00:00:00Z').toLocaleDateString([], { month: 'short', day: 'numeric' })}{w.week === s.week ? ' (now)' : ''}</td>
                  <td className="small" style={{ textAlign: 'right' }}>{fmtUsd(w.revenue)}</td>
                  <td className="faint small" style={{ textAlign: 'right' }}>{fmtUsd(w.costs)}</td>
                  <td className="small" style={{ textAlign: 'right', color: w.net >= 0 ? 'var(--green)' : 'var(--red)' }}>{w.net >= 0 ? '+' : ''}{fmtUsd(w.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </details>
      )}
    </div>
  )
}

function Stars({ n }: { n: number }) {
  return (
    <span className="shop-stars" title={`${n}-star staff`}>
      {Array.from({ length: 5 }, (_, i) => (
        <Icon key={i} name="star" size={12} className={i < n ? 'is-on' : 'is-off'} />
      ))}
    </span>
  )
}

const ROLE_ICON: Record<string, IconName> = { buyer: 'search', grader: 'microscope', counter: 'user' }

function StaffPanel() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<{ candidates: StaffCandidate[]; roster: StaffMember[]; payroll: number; counterBoost: number; limits: Record<string, number> } | null>(null)
  const [busy, setBusy] = useState(false)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.staff()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])

  if (!data) return <PanelState status={status} what="the staff roster" onRetry={load} />

  const hire = async (c: StaffCandidate) => {
    setBusy(true)
    try {
      const res = await api.staffHire({ name: c.name, role: c.role, quality: c.quality, wage: c.wage })
      if (res.ok) {
        toast(`${c.name} hired — payroll now ${fmtUsd(data.payroll + c.wage)}/day`, 'good')
        load()
        refreshState()
      } else toast(res.error ?? 'Hire failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const fire = async (e: StaffMember) => {
    const res = await api.staffFire(e.id)
    if (res.ok) {
      toast(`${e.name} let go`, 'good')
      load()
      refreshState()
    } else toast(res.error ?? 'Failed', 'bad')
  }

  // The three conversations: a day off, a rival offer, and the huff.
  const dayOffAct = async (e: StaffMember, action: 'grant' | 'refuse') => {
    setBusy(true)
    try {
      const res = await api.staffDayOff(e.id, action)
      if (res.ok) {
        toast(action === 'grant' ? `${e.name} has ${res.label} off — granted` : `${e.name} takes the no — noted`, 'good')
        load()
        refreshState()
      } else toast(res.error ?? 'Failed', 'bad')
    } finally { setBusy(false) }
  }

  const poachAct = async (e: StaffMember, action: 'match' | 'letgo') => {
    setBusy(true)
    try {
      const res = await api.staffPoach(e.id, action)
      if (res.ok) {
        if (res.left) toast(`${e.name} left for the rival`, 'bad')
        else toast(`${e.name} stays at ${fmtUsd(res.wage ?? 0)}/day`, 'good')
        load()
        refreshState()
      } else toast(res.error ?? 'Failed', 'bad')
    } finally { setBusy(false) }
  }

  const huffAct = async (e: StaffMember, action: 'grant' | 'refuse') => {
    setBusy(true)
    try {
      const res = await api.staffHuff(e.id, action)
      if (res.ok) {
        if (res.left) toast(`${e.name} quit in a huff`, 'bad')
        else toast(res.wage != null ? `Heard out — ${e.name} stays at ${fmtUsd(res.wage)}/day` : `Heard out — ${res.label} is theirs`, 'good')
        load()
        refreshState()
      } else toast(res.error ?? 'Failed', 'bad')
    } finally { setBusy(false) }
  }

  const statLine = (e: StaffMember) => {
    if (e.role === 'buyer') {
      const gain = e.sourced_value - e.sourced_cost
      return `sourced ${fmtUsd(e.sourced_value)} of stock for ${fmtUsd(e.sourced_cost)} (${gain >= 0 ? '+' : ''}${fmtUsd(gain)})`
    }
    if (e.role === 'grader') return `${e.submits} submission${e.submits === 1 ? '' : 's'} to the grading desk`
    return `on the register for ${e.sales_lift} sale${e.sales_lift === 1 ? '' : 's'}`
  }

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="users" size={15} /> Staff</b>
          <div className="faint small">Payroll {fmtUsd(data.payroll)}/day · register ×{data.counterBoost}</div>
        </div>
      </div>

      {data.roster.some((e) => e.huff || e.poach || e.day_off_ask) && (
        <div className="stack mt8">
          {data.roster.filter((e) => e.huff).map((e) => (
            <div key={`huff-${e.id}`} className="shop-tray shop-tray-bad">
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <b className="small"><Icon name="flame" size={15} className="shop-ico is-danger" /> {e.name} is in a huff</b>
                  <div className="faint small mt8">“{e.huff!.text}”</div>
                  <div className="faint small">{e.huff!.daysLeft} day{e.huff!.daysLeft === 1 ? '' : 's'} to answer.</div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button className="primary small" disabled={busy} onClick={() => huffAct(e, 'grant')}><Icon name="message" size={14} /> Hear them out</button>
                  <button className="small" disabled={busy} onClick={() => huffAct(e, 'refuse')}>Say no — they walk</button>
                </div>
              </div>
            </div>
          ))}
          {data.roster.filter((e) => e.poach).map((e) => (
            <div key={`poach-${e.id}`} className="shop-tray shop-tray-warn">
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <b className="small"><Icon name="scale" size={15} className="shop-ico is-warn" /> {e.name} has an offer from {e.poach!.rival}</b>
                  <div className="faint small">{fmtUsd(e.poach!.offered)}/day · {e.poach!.daysLeft}d to answer</div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button className="primary small" disabled={busy} onClick={() => poachAct(e, 'match')}><Icon name="handshake" size={14} /> Match the offer</button>
                  <button className="small" disabled={busy} onClick={() => poachAct(e, 'letgo')}>Let them go</button>
                </div>
              </div>
            </div>
          ))}
          {data.roster.filter((e) => e.day_off_ask).map((e) => (
            <div key={`ask-${e.id}`} className="shop-tray shop-tray-good">
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <b className="small"><Icon name="calendar" size={15} className="shop-ico is-good" /> {e.name} asks for {e.dayOffAskLabel} off</b>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button className="primary small" disabled={busy} onClick={() => dayOffAct(e, 'grant')}>Grant the day</button>
                  <button className="small" disabled={busy} onClick={() => dayOffAct(e, 'refuse')}>Refuse</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {data.roster.length > 0 && (
        <div className="shop-table-wrap mt8">
          <table className="table">
            <thead>
              <tr><th style={{ textAlign: 'left' }}>Employee</th><th>Track record</th><th>Wage</th><th></th></tr>
            </thead>
            <tbody>
              {data.roster.map((e) => (
                <tr key={e.id}>
                  <td style={{ textAlign: 'left' }}>
                    <b className="small"><Icon name={ROLE_ICON[e.role] ?? 'user'} size={14} className="shop-ico" /> {e.name}</b>
                    <span className="faint small"> · {e.roleLabel}</span>
                    {e.offToday && <span className="badge" style={{ fontSize: 10, marginLeft: 6 }}><Icon name="calendar" size={11} /> off today</span>}
                    <div className="faint small">
                      <Stars n={e.quality} />
                      {e.nextXp != null ? <span> · {e.xp}/{e.nextXp} XP to {e.quality + 1}-star</span> : <span> · {e.xp} XP · fully trained</span>}
                    </div>
                    <div className="faint small">mood: {e.mood >= 60 ? <Icon name="check-circle" size={13} className="shop-ico is-good" /> : e.mood >= 40 ? <Icon name="minus" size={13} className="shop-ico" /> : e.mood >= 20 ? <Icon name="alert" size={13} className="shop-ico is-warn" /> : <Icon name="shield-alert" size={13} className="shop-ico is-danger" />} {e.moodLabel} · {Math.round(e.mood)}</div>
                  </td>
                  <td className="faint small">{statLine(e)}{e.offToday ? ' · off the clock today' : ''}</td>
                  <td className="price">
                    {fmtUsd(e.wage)}/d
                    {e.wage < e.marketWage && <div className="faint small" style={{ fontWeight: 400 }}>market {fmtUsd(e.marketWage)}</div>}
                  </td>
                  <td><button className="small" onClick={() => fire(e)}>Let go</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <b className="small mt10" style={{ display: 'block' }}>Applicants this week</b>
      {data.candidates.length === 0 ? (
        <div className="faint small mt8">Nobody's looking right now.</div>
      ) : (
        <div className="grid cols3 mt8" style={{ gap: 8 }}>
          {data.candidates.map((c) => (
            <div key={c.role + c.name} className="shop-tray" style={{ cursor: 'default' }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <b className="small"><Icon name={ROLE_ICON[c.role] ?? 'user'} size={14} className="shop-ico" /> {c.name}</b>
                <span className="faint small">{c.roleLabel}</span>
              </div>
              <Stars n={c.quality} />
              <div className="row mt8" style={{ justifyContent: 'space-between' }}>
                <span className="price">{fmtUsd(c.wage)}/day</span>
                <button className="primary small" disabled={busy} onClick={() => hire(c)}>Hire</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 🛰 The Chain — satellites beyond the flagship: per-store managers, a
// district manager, and one shared shelf pool with over-the-road transfers.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 🤝 The consignment counter — NPC collectors' cards on your shelf, your 20%.
// ---------------------------------------------------------------------------

function ConsignmentPanel() {
  const { toast, refreshState, state } = useStore()
  const [data, setData] = useState<ConsignmentStatus | null>(null)
  const [asks, setAsks] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.consignment()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])
  useEffect(() => {
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  if (!data) return <PanelState status={status} what="the consignment counter" onRetry={load} />
  const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / gameDayMsFor(state?.day?.lengthHours ?? 2)))

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="handshake" size={15} /> Consignment counter</b>
          <div className="faint small">Price locals' cards on your shelf — you keep {Math.round(data.commissionPct * 100)}% when they sell.</div>
        </div>
      </div>

      <div className="shop-money-mini mt10">
        <div><span>Commission earned</span><b>{fmtUsd(data.earned)}</b></div>
        <div><span>On the counter</span><b>{data.active.length}/{data.slots}</b></div>
        <div><span>Offers waiting</span><b>{data.offers.length}</b></div>
      </div>

      {data.offers.length > 0 && (
        <>
          <b className="small mt10" style={{ display: 'block' }}>Offers on the table</b>
          <div className="grid cols3 mt8" style={{ gap: 8 }}>
            {data.offers.map((o) => {
              const suggested = Math.max(o.ownerMin, Math.round(o.anchor * 100) / 100)
              return (
                <div key={o.id} className="shop-tray">
                  <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                    <b className="small">{o.name}</b>
                    <span className="faint small">mkt {fmtUsd(o.anchor)}</span>
                  </div>
                  <div className="faint small">{o.setName} · {o.condition} · owner floor {fmtUsd(o.ownerMin)}</div>
                  <input className="input mt8" style={{ width: '100%' }} inputMode="decimal" placeholder={`ask ≥ ${o.ownerMin.toFixed(2)} — try ${suggested.toFixed(2)}`} value={asks[o.id] ?? ''} onChange={(e) => setAsks((a) => ({ ...a, [o.id]: e.target.value }))} />
                  <div className="row mt8" style={{ gap: 6 }}>
                    <button className="primary small" style={{ flex: 1 }} disabled={busy} onClick={async () => {
                      setBusy(true)
                      try {
                        const val = Number(asks[o.id] || suggested)
                        const r = await api.consignmentAccept(o.id, val)
                        if (r.ok) { toast(`Consignment accepted — ${o.ownerName}'s card is on the counter at ${fmtUsd(val)}.`, 'good'); load(); refreshState() }
                        else toast(r.error ?? 'Failed', 'bad')
                      } finally { setBusy(false) }
                    }}>Take it in</button>
                    <button className="small" disabled={busy} onClick={async () => {
                      setBusy(true)
                      try {
                        const r = await api.consignmentDecline(o.id)
                        if (r.ok) { load() }
                        else toast(r.error ?? 'Failed', 'bad')
                      } finally { setBusy(false) }
                    }}>Pass</button>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {data.active.length > 0 && (
        <details className="shop-fold">
          <summary><Icon name="box" size={14} /> On the counter ({data.active.length}/{data.slots})</summary>
          <div className="shop-table-wrap">
            <table className="table">
              <thead><tr><th style={{ textAlign: 'left' }}>Card</th><th>Owner</th><th>Ask</th><th>Market</th><th>Your cut</th><th>Patience</th><th></th></tr></thead>
              <tbody>
                {data.active.map((c) => (
                  <tr key={c.id}>
                    <td style={{ textAlign: 'left' }}><b className="small">{c.name}</b><span className="faint small"> · {c.condition}</span></td>
                    <td className="faint small">{c.ownerName}</td>
                    <td className="price">{fmtUsd(c.ask)} {c.delta != null && <span className={`badge ${c.delta < -0.1 ? 'below' : c.delta > 0.15 ? 'above' : 'at'}`} style={{ fontSize: 9 }}>{c.delta > 0 ? '+' : ''}{Math.round(c.delta * 100)}%</span>}</td>
                    <td className="faint small">{fmtUsd(c.anchor)}</td>
                    <td className="good small">{fmtUsd(c.commission)}</td>
                    <td className={daysLeft(c.expiresAt) <= 3 ? 'bad small' : 'faint small'}>{daysLeft(c.expiresAt)}d left</td>
                    <td><button className="small" disabled={busy} onClick={async () => {
                      setBusy(true)
                      try {
                        const r = await api.consignmentReturn(c.id)
                        if (r.ok) { toast(`Handed back to ${c.ownerName}`, 'good'); load() }
                        else toast(r.error ?? 'Failed', 'bad')
                      } finally { setBusy(false) }
                    }}>Return</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {data.offers.length === 0 && data.active.length === 0 && (
        <div className="faint small mt8">No consignments right now — reputation brings more.</div>
      )}

      {data.history.length > 0 && (
        <details className="shop-fold">
          <summary><Icon name="clock" size={14} /> Consignment history ({data.history.length})</summary>
          <div className="shop-table-wrap">
            <table className="table">
              <tbody>
                {data.history.map((c) => (
                  <tr key={c.id}>
                    <td style={{ textAlign: 'left' }}><b className="small">{c.name}</b><span className="faint small"> · {c.ownerName}</span></td>
                    <td className={c.status === 'sold' ? 'good small' : 'faint small'}>
                      {c.status === 'sold' ? `sold ${fmtUsd(c.soldPrice ?? 0)} — cut ${fmtUsd(c.commission)}` : 'taken back'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  )
}

function FranchisePanel() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<import('../api').FranchiseStatus | null>(null)
  // Per-slot draft for the "open store" forms: name, tier, and who takes the keys.
  type SlotDraft = { name: string; tier: string; viaInternal: boolean; manager: FranchiseManagerCandidate | null; internal: FranchiseInternalCandidate | null }
  const emptyDraft: SlotDraft = { name: '', tier: 'hole-in-the-wall', viaInternal: true, manager: null, internal: null }
  const [drafts, setDrafts] = useState<Record<number, SlotDraft>>({})
  const [openSlot, setOpenSlot] = useState<number | null>(null)
  const [poolOpen, setPoolOpen] = useState(false)
  const [poolRows, setPoolRows] = useState<(StockableRow & { inPool?: boolean; store?: number })[] | null>(null)
  const [ask, setAsk] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const [dmOpen, setDmOpen] = useState(false)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.franchise()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])
  useEffect(() => {
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  if (!data) return <PanelState status={status} what="the chain" onRetry={load} />

  if (!data.canOpen) {
    return (
      <div className="panel">
        <b className="small"><Icon name="building" size={15} /> The Chain</b>
        <div className="faint small mt8">{data.reason}</div>
      </div>
    )
  }

  const draftFor = (id: number): SlotDraft => drafts[id] ?? emptyDraft
  const setDraft = (id: number, patch: Partial<SlotDraft>) =>
    setDrafts((d) => ({ ...d, [id]: { ...emptyDraft, ...d[id], ...patch } }))

  const loadPool = async () => {
    const res = await api.franchiseStockable()
    if (res.ok) setPoolRows(res.rows.map((r) => ({ ...r })))
    else toast(res.error ?? 'Nothing to ship', 'bad')
  }
  const togglePool = () => {
    if (!poolOpen && !poolRows) loadPool()
    setPoolOpen(!poolOpen)
  }

  const ship = async (inventoryId: number, store: number, storeName: string) => {
    const val = Number(ask[inventoryId] || poolRows?.find((r) => r.id === inventoryId)?.suggestedAsk || 0)
    setBusy(true)
    try {
      const r = await api.franchiseStock(inventoryId, val, store)
      if (r.ok) { toast(`${poolRows?.find((x) => x.id === inventoryId)?.name ?? 'Card'} shipped to ${storeName}`, 'good'); loadPool(); load() }
      else toast(r.error ?? 'Failed', 'bad')
    } finally { setBusy(false) }
  }

  const transfer = async (inventoryId: number, from: string, to: number, toName: string, suggested: number) => {
    setBusy(true)
    try {
      const r = await api.franchiseStock(inventoryId, suggested, to)
      if (r.ok) { toast(`${from} → ${toName}: on the truck, lands tomorrow`, 'good'); load() }
      else toast(r.error ?? 'Failed', 'bad')
    } finally { setBusy(false) }
  }

  const dm = data.dm
  const stores = data.stores
  const openSlots = data.slots.filter((s) => !s.locked)
  const lockedSlots = data.slots.filter((s) => s.locked)

  return (
    <div className="shop-chain">
      {/* ---- Chain header ------------------------------------------------ */}
      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <b className="small"><Icon name="building" size={15} /> The Chain</b>
            <div className="faint small">{stores.length + 1} location{stores.length + 1 === 1 ? '' : 's'} · pool {data.sharedPool.used}/{data.sharedPool.cap} rows</div>
          </div>
        </div>
        <div className="shop-money-mini mt10">
          <div><span>Revenue</span><b>{fmtUsd(data.chainPnl.revenue)}</b></div>
          <div><span>Rent & wages</span><b>{fmtUsd(data.chainPnl.costs)}</b></div>
          <div><span>Net this week</span><b style={{ color: data.chainPnl.net >= 0 ? 'var(--good, var(--green))' : 'var(--red)' }}>{data.chainPnl.net >= 0 ? '+' : '−'}{fmtUsd(Math.abs(data.chainPnl.net))}</b></div>
        </div>

        {/* ---- Regional manager ------------------------------------------ */}
        {data.regional ? (
          <>
          <div className="row mt10" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div style={{ minWidth: 260 }}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <b className="small"><Icon name="map" size={15} /> {data.regional.name}</b>
                <LoyaltyMeter l={data.regional.loyalty} compact />
              </div>
              <div className="faint small mt4"><Stars n={data.regional.quality} /> {fmtUsd(data.regional.wage)}/day · reports {data.regional.reportDay} · unlocks {data.regional.unlocks}</div>
            </div>
            <button className="small" disabled={busy} onClick={async () => {
              if (!confirm(`Let ${data.regional!.name} go? The regional office empties, coaching ends, and store #3's slot locks until you hire a new regional.`)) return
              setBusy(true)
              try {
                const r = await api.franchiseRegionalFire()
                if (r.ok) { toast('The regional office is empty', 'good'); load(); refreshState() }
                else toast(r.error ?? 'Failed', 'bad')
              } finally { setBusy(false) }
            }}>Release</button>
          </div>
          {data.regional.loyalty.demand && (
            <DemandBanner name={data.regional.name} wage={data.regional.wage} l={data.regional.loyalty} busy={busy} onResolve={async (action) => {
              setBusy(true)
              try {
                const r = await api.franchiseLoyaltyResolve({ regional: true, action })
                if (r.ok && r.granted != null) toast(`${data.regional!.name} stays — +${fmtUsd(r.granted)}/day`, 'good')
                else if (r.ok) toast(`${data.regional!.name} takes it professionally — loyalty −${r.loyaltyHit}`, 'bad')
                else toast(r.error ?? 'Failed', 'bad')
                load()
              } finally { setBusy(false) }
            }} />
          )}
          </>
        ) : data.regionalCandidates.length > 0 ? (
          <details className="shop-fold">
            <summary><Icon name="map" size={14} /> Hire a regional manager ({data.regionalCandidates.length})</summary>
            <div className="faint small">Runs the district, tightens every till and unlocks store #3. Reports Fridays.</div>
            <div className="grid cols3 mt8" style={{ gap: 8 }}>
              {data.regionalCandidates.map((c) => (
                <div key={c.name} className="shop-tray">
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <b className="small">{c.name}</b>
                    <span className="price">{fmtUsd(c.wage)}/d</span>
                  </div>
                  <Stars n={c.quality} />
                  <button className="small mt8" style={{ width: '100%' }} disabled={busy} onClick={async () => {
                    setBusy(true)
                    try {
                      const r = await api.franchiseRegionalHire({ name: c.name, quality: c.quality, wage: c.wage })
                      if (r.ok) { toast(`${c.name} takes the regional office — store #3 unlocked`, 'good'); load(); refreshState() }
                      else toast(r.error ?? 'Failed', 'bad')
                    } finally { setBusy(false) }
                  }}>Hire — {fmtUsd(c.wage * 7)} signing</button>
                </div>
              ))}
            </div>
          </details>
        ) : null}

        {/* ---- District manager ----------------------------------------- */}
        {dm ? (
          <>
          <div className="row mt10" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div style={{ minWidth: 260 }}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <b className="small"><Icon name="users" size={15} /> {dm.name}</b>
                <LoyaltyMeter l={dm.loyalty} compact />
              </div>
              <div className="faint small mt4"><Stars n={dm.quality} /> {fmtUsd(dm.wage)}/day · coaches the floors</div>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button className="small" disabled={busy} onClick={async () => {
                if (!confirm(`Let ${dm.name} go? Coaching ends and the salary line stops.${dm.promoted ? ' They return to the flagship counter if you have room.' : ''}`)) return
                setBusy(true)
                try {
                  const r = await api.franchiseDmFire()
                  if (r.ok) { toast('The district office is empty', 'good'); load(); refreshState() }
                  else toast(r.error ?? 'Failed', 'bad')
                } finally { setBusy(false) }
              }}>Release</button>
            </div>
          </div>
          {dm.loyalty.demand && (
            <DemandBanner name={dm.name} wage={dm.wage} l={dm.loyalty} busy={busy} onResolve={async (action) => {
              setBusy(true)
              try {
                const r = await api.franchiseLoyaltyResolve({ dm: true, action })
                if (r.ok && r.granted != null) toast(`${dm.name} stays — +${fmtUsd(r.granted)}/day`, 'good')
                else if (r.ok) toast(`${dm.name} takes it professionally — loyalty −${r.loyaltyHit}`, 'bad')
                else toast(r.error ?? 'Failed', 'bad')
                load()
              } finally { setBusy(false) }
            }} />
          )}
          </>
        ) : (
          <div className="mt10">
            {!dmOpen ? (
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="faint small">A second satellite needs a district manager — you can't run two stores alone.</span>
                <button className="small" onClick={() => setDmOpen(true)}><Icon name="users" size={14} /> Hire a district manager</button>
              </div>
            ) : (
              <>
                <b className="small" style={{ display: 'block' }}><Icon name="users" size={15} /> District manager applicants</b>
                <div className="grid cols3 mt8" style={{ gap: 8 }}>
                  {data.dmCandidates.map((c) => (
                    <div key={c.name} className="shop-tray">
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <b className="small">{c.name}</b>
                        <span className="price">{fmtUsd(c.wage)}/d</span>
                      </div>
                      <Stars n={c.quality} />
                      <button className="small mt8" style={{ width: '100%' }} disabled={busy} onClick={async () => {
                        setBusy(true)
                        try {
                          const r = await api.franchiseDmHire({ name: c.name, quality: c.quality, wage: c.wage })
                          if (r.ok) { toast(`${c.name} takes the district office`, 'good'); load(); refreshState() }
                          else toast(r.error ?? 'Failed', 'bad')
                        } finally { setBusy(false) }
                      }}>Hire — {fmtUsd(c.wage * 7)} signing</button>
                    </div>
                  ))}
                </div>
                {data.dmInternal.length > 0 && (
                  <>
                    <b className="small mt10" style={{ display: 'block' }}><Icon name="arrow-up-right" size={15} /> …or promote a proven counter hand</b>
                    <div className="grid cols3 mt8" style={{ gap: 8 }}>
                      {data.dmInternal.map((c) => (
                        <div key={c.employeeId} className="shop-tray">
                          <div className="row" style={{ justifyContent: 'space-between' }}>
                            <b className="small">{c.name} <span className="badge" style={{ fontSize: 9 }}>counter · {c.salesLift} sales</span></b>
                            <span className="price">{fmtUsd(c.counterWage)}→{fmtUsd(Math.max(c.counterWage + 6, Math.round((9 + c.quality * 4) * 4) / 4))}/d</span>
                          </div>
                          <Stars n={c.quality} />
                          <button className="small mt8" style={{ width: '100%' }} disabled={busy} onClick={async () => {
                            setBusy(true)
                            try {
                              const r = await api.franchiseDmHire({ employeeId: c.employeeId })
                              if (r.ok) { toast(`${r.name ?? c.name} steps into the district office`, 'good'); load(); refreshState() }
                              else toast(r.error ?? 'Failed', 'bad')
                            } finally { setBusy(false) }
                          }}>Promote — no signing fee</button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                <button className="small mt8" onClick={() => setDmOpen(false)}>Never mind</button>
              </>
            )}
          </div>
        )}
      </div>

      {/* ---- Pricing intel -------------------------------------------------- */}
      <IntelPanel reload={load} toast={toast} />

      {/* ---- Open stores -------------------------------------------------- */}
      {stores.map((s) => <StoreCard key={s.id} s={s} dm={dm} siblings={stores.filter((x) => x.id !== s.id)} busy={busy} setBusy={setBusy} reload={load} refreshState={refreshState} transfer={transfer} toast={toast} />)}

      {/* ---- Empty slots -------------------------------------------------- */}
      {openSlots.map((slot) => {
        const d = draftFor(slot.id)
        const chosen = d.manager ?? slot.candidates[Math.min(2, slot.candidates.length - 1)]
        const picked = d.internal ?? slot.internal[0] ?? null
        const tier = slot.tiers.find((t) => t.id === d.tier)
        const down = (tier?.deposit ?? 0) + chosen.wage * 7
        const promoteDown = tier?.deposit ?? 0
        const expanded = openSlot === slot.id
        return (
          <div key={slot.id} className="panel" style={{ borderColor: 'var(--accent)' }}>
            {!expanded ? (
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="faint small">Location slot {slot.id} is empty — the chain can grow.</span>
                <button className="small" onClick={() => setOpenSlot(slot.id)}><Icon name="plus" size={14} /> Open location {slot.id}</button>
              </div>
            ) : (
              <>
                <b className="small"><Icon name="building" size={15} /> Open location {slot.id}</b>
                <div className="faint small mt4">Another set of doors. You stock it; a manager runs the till.</div>
                <div className="row mt10" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input className="input" style={{ width: 220 }} placeholder="Location name — e.g. Eastgate" value={d.name} maxLength={40} onChange={(e) => setDraft(slot.id, { name: e.target.value })} />
                  <select className="input" style={{ width: 190 }} value={d.tier} onChange={(e) => setDraft(slot.id, { tier: e.target.value })}>
                    {slot.tiers.map((t) => <option key={t.id} value={t.id}>{t.label} — {fmtUsd(t.rent)}/day</option>)}
                  </select>
                </div>
                {slot.internal.length > 0 && (
                  <>
                    <b className="small mt10" style={{ display: 'block' }}><Icon name="arrow-up-right" size={15} /> Promote from within</b>
                    <div className="grid cols3 mt8" style={{ gap: 8 }}>
                      {slot.internal.map((c) => (
                        <div key={c.employeeId} className="shop-tray" style={{ cursor: 'pointer', borderColor: d.viaInternal && picked?.employeeId === c.employeeId ? 'var(--accent)' : undefined }} onClick={() => setDraft(slot.id, { viaInternal: true, internal: c })}>
                          <div className="row" style={{ justifyContent: 'space-between' }}>
                            <b className="small">{c.name} <span className="badge" style={{ fontSize: 9 }}>counter · {c.salesLift} sales</span></b>
                            <span className="price">{fmtUsd(c.counterWage)}→{fmtUsd(c.wage)}/d</span>
                          </div>
                          <Stars n={c.quality} />
                        </div>
                      ))}
                    </div>
                  </>
                )}
                <b className="small mt10" style={{ display: 'block' }}>…or hire a manager</b>
                <div className="grid cols3 mt8" style={{ gap: 8 }}>
                  {slot.candidates.map((c) => (
                    <div key={c.name + c.quality} className="shop-tray" style={{ cursor: 'pointer', borderColor: !d.viaInternal && chosen.quality === c.quality ? 'var(--accent)' : undefined }} onClick={() => setDraft(slot.id, { viaInternal: false, manager: c })}>
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <b className="small">{c.name}</b>
                        <span className="price">{fmtUsd(c.wage)}/d</span>
                      </div>
                      <Stars n={c.quality} />
                    </div>
                  ))}
                </div>
                <div className="row mt10" style={{ justifyContent: 'space-between' }}>
                  <span className="faint small">
                    {d.viaInternal && picked
                      ? `${picked.name} steps up — no signing fee, just the ${fmtUsd(promoteDown)} deposit. Leaves a gap at the counter.`
                      : `Due at signing: ${fmtUsd(down)} (deposit + one week of ${chosen.name}'s wage)`}
                  </span>
                  <div className="row" style={{ gap: 8 }}>
                    <button className="small" onClick={() => setOpenSlot(null)}>Cancel</button>
                    {d.viaInternal && picked ? (
                      <button className="primary" disabled={busy || !d.name.trim()} onClick={async () => {
                        setBusy(true)
                        try {
                          const r = await api.franchisePromote(picked.employeeId, d.name.trim(), d.tier, slot.id)
                          if (r.ok) { toast(`${r.managerName ?? picked.name} got the keys — no signing fee, and they already know the regulars.`, 'good'); setOpenSlot(null); load(); refreshState() }
                          else toast(r.error ?? 'Failed', 'bad')
                        } finally { setBusy(false) }
                      }}>Promote {picked.name}</button>
                    ) : (
                      <button className="primary" disabled={busy || !d.name.trim()} onClick={async () => {
                        setBusy(true)
                        try {
                          const r = await api.franchiseOpen(d.name.trim(), d.tier, chosen.name, chosen.quality, chosen.wage, slot.id)
                          if (r.ok) { toast('Location leased — stock the shelves to open the doors.', 'good'); setOpenSlot(null); load(); refreshState() }
                          else toast(r.error ?? 'Failed', 'bad')
                        } finally { setBusy(false) }
                      }}>Sign the lease</button>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )
      })}
      {lockedSlots.map((slot) => (
        <div key={slot.id} className="panel faint small shop-locked">
          <Icon name="lock" size={14} /> Location {slot.id}: {slot.lockReason}
        </div>
      ))}

      {/* ---- Shared pool picker ------------------------------------------- */}
      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <b className="small"><Icon name="package" size={15} /> Shared shelf pool</b>
            <div className="faint small">Ship cards to any store, or move stock between stores (1 day on the truck).</div>
          </div>
          <button className="small" onClick={togglePool}>{poolOpen ? 'Close' : 'Ship / transfer'}</button>
        </div>
        {poolOpen && poolRows && (
          <div style={{ marginTop: 10 }}>
            {poolRows.length === 0 ? <div className="faint small">No eligible cards — everything else is listed, cased, sold, or on a shelf already.</div> : (
              <div className="shop-picker-scroll">
                <div className="shop-table-wrap">
                  <table className="table">
                    <tbody>
                      {poolRows.map((r) => (
                        <tr key={r.id}>
                          <td style={{ textAlign: 'left' }}><b className="small">{r.name}</b>{r.quantity > 1 && <span className="badge">×{r.quantity}</span>}<span className="faint small"> · {r.set_name} · {r.condition}</span></td>
                          <td className="faint small">mkt {fmtUsd(r.anchor)}</td>
                          <td>
                            <input className="input" style={{ width: 90 }} inputMode="decimal" placeholder={r.suggestedAsk.toFixed(2)} value={ask[r.id] ?? ''} aria-label={`Ask for ${r.name}`} onChange={(e) => setAsk((a) => ({ ...a, [r.id]: e.target.value }))} />
                          </td>
                          <td>
                            {stores.length === 0 ? <span className="faint small">no stores yet</span> : stores.length === 1 ? (
                              <button className="small" disabled={busy} onClick={() => ship(r.id, stores[0].id, stores[0].name)}>Ship</button>
                            ) : (
                              <select className="input" style={{ width: 150 }} defaultValue="" disabled={busy} aria-label={`Send ${r.name} to a store`} onChange={(e) => { const store = Number(e.target.value); if (store) ship(r.id, store, stores.find((s) => s.id === store)?.name ?? `store ${store}`); e.currentTarget.value = '' }}>
                                <option value="" disabled>Send to…</option>
                                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                              </select>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Chain pricing intel — the advisory that reads each floor's foot traffic
// (reputation, manager, counter staff) plus your ask-vs-market, and routes
// every listed card to the storefront where it sells fastest.
// ---------------------------------------------------------------------------

function IntelPanel(props: { reload: () => void; toast: (msg: string, kind?: 'good' | 'bad') => void }) {
  const { reload, toast } = props
  const [data, setData] = useState<IntelStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.franchiseIntel()
      .then((d) => { if (d.ok) setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])
  useEffect(() => {
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [])

  if (!data) {
    if (status === 'ready') return null // nothing listed anywhere — no advice to give
    return <PanelState status={status} what="chain pricing" onRetry={load} />
  }
  if (data.cards.length === 0) return null

  const moveCount = data.cards.filter((c) => c.verdict === 'move').length

  const transfer = async (c: IntelCard) => {
    if (!c.best) return
    setBusy(true)
    try {
      const r = await api.franchiseIntelTransfer(c.inventoryId, c.best.kind, c.best.id)
      if (r.ok) {
        toast(r.lost ? `The truck lost ${c.name} between stores — written off.` : `${c.name} is headed to ${r.to ?? c.best.name}.`, r.lost ? 'bad' : 'good')
        load(); reload()
      } else toast(r.error ?? 'Transfer failed', 'bad')
    } finally { setBusy(false) }
  }

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <b className="small"><Icon name="trending" size={15} /> Pricing intel</b>
          <div className="faint small">
            {moveCount > 0
              ? `${moveCount} of ${data.summary.total} listed card${data.summary.total === 1 ? '' : 's'} would move faster on another floor.`
              : `${data.summary.total} listed card${data.summary.total === 1 ? '' : 's'} — every one is already on its best floor.`}
          </div>
        </div>
        <button className="small" onClick={() => setOpen(!open)}>{open ? 'Close' : `Review${moveCount > 0 ? ` (${moveCount})` : ''}`}</button>
      </div>
      {open && (
        <div className="shop-picker-scroll shop-intel-scroll">
          <div className="shop-table-wrap">
            <table className="table">
            <tbody>
              {data.cards.map((c) => {
                const isHome = !!c.here && !!c.best && c.here.kind === c.best.kind && c.here.id === c.best.id
                const etaLabel = (h: number) => (h > 1e12 ? 'no buyers at this ask' : `~${h}h to sell`)
                return (
                  <tr key={c.inventoryId} style={{ opacity: c.verdict === 'move' ? 1 : 0.7 }}>
                    <td style={{ textAlign: 'left' }}>
                      <b className="small">{c.name}</b>{c.quantity > 1 && <span className="badge">×{c.quantity}</span>}
                      <span className="faint small"> · {c.setName} · {c.condition}</span>
                      <div className="faint small">ask {fmtUsd(c.ask)} · mkt {fmtUsd(c.anchor)}{c.transferNote ? ` · ${c.transferNote}` : ''}</div>
                    </td>
                    <td className="faint small">
                      {c.here ? <>{c.here.name}<br />{c.here.score > 0 && c.here.etaHours > 0 ? etaLabel(c.here.etaHours) : 'mid-transfer'}</> : '—'}
                    </td>
                    <td className="faint small">
                      {c.best && !isHome ? (
                        <>→ {c.best.name}<br />{c.best.etaHours <= 1e12 ? etaLabel(c.best.etaHours) : ''}{c.gainHours != null && c.gainHours > 0 ? ` (+${c.gainHours}h saved)` : ''}</>
                      ) : c.best ? c.best.note : ''}
                    </td>
                    <td>
                      {c.verdict === 'move' && c.best ? (
                        <button className="small" disabled={busy} onClick={() => transfer(c)}>Move → {c.best.name}</button>
                      ) : c.verdict === 'leave' ? (
                        <span className="badge" style={{ fontSize: 9 }}>best floor</span>
                      ) : (
                        <span className="faint small">no market data</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            </table>
          </div>
          <details className="shop-fold">
            <summary>How moves are scored</summary>
            <div className="small faint">
              <ShopTipList
                items={[
                  { icon: 'users', label: 'Walk-ins', text: <>reputation, manager and staff set the traffic</> },
                  { icon: 'coins', label: 'Ask vs market', text: <>price decides whether traffic converts</> },
                  { icon: 'truck', label: 'Moves', text: <>a transfer takes a day; cheap managers lose crates</> },
                ]}
              />
            </div>
          </details>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The accountant — retained bookkeeper: weekly report, waste flags, auto-estimates.
// ---------------------------------------------------------------------------

function AccountantPanel() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<import('../api').AccountantStatus | null>(null)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.accountant()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])
  if (!data) return <PanelState status={status} what="the accountant's books" onRetry={load} />

  if (!data.hired) {
    return (
      <div className="panel">
        <b className="small"><Icon name="file-text" size={15} /> Hire an accountant</b>
        <div className="faint small mt8">Files weekly, flags waste, and pays suggested estimates on time. ${data.weeklyFee}/week.</div>
        <div className="grid cols3 mt10">
          {data.applicants.map((a) => (
            <div key={a.name} className="shop-tray" style={{ cursor: 'default' }}>
              <b className="small">{a.name}</b>
              <div className="shop-accountant-meta"><Stars n={a.quality} /></div>
              <button className="primary small mt8" style={{ width: '100%' }} onClick={async () => {
                const r = await api.hireAccountant(a.name, a.quality).catch(() => null)
                if (r?.ok) { toast(`${a.name} is on retainer — report lands Monday`, 'good'); load(); refreshState() }
                else toast('Hire failed', 'bad')
              }}>Retain · ${data.weeklyFee}/wk</button>
            </div>
          ))}
        </div>
      </div>
    )
  }

  const usd = (n: number) => (n < 0 ? '−' : '+') + '$' + Math.abs(n).toFixed(2)
  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="file-text" size={15} /> {data.name}</b>
          <div className="shop-accountant-meta"><Stars n={data.quality} /> · ${data.weeklyFee}/week · reports Mondays</div>
        </div>
        <button className="small ghost" onClick={async () => {
          const r = await api.fireAccountant().catch(() => null)
          if (r?.ok) { toast('Retainer ended — the books are all yours', 'good'); load(); refreshState() }
          else toast((r && 'error' in r && r.error) || 'Failed', 'bad')
        }}>End retainer</button>
      </div>

      <div className="shop-money-mini mt10">
        <div><span>Revenue</span><b>{fmtUsd(data.thisWeek.revenue)}</b></div>
        <div><span>Net</span><b style={{ color: data.thisWeek.net >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtUsd(data.thisWeek.net)}</b></div>
        <div><span>Extra deductions</span><b>+{Math.round(data.deductionBonusPct * 100)}%</b></div>
      </div>

      <b className="small mt14" style={{ display: 'block' }}>Waste flags{data.flags.length === 0 ? <span className="faint small" style={{ fontWeight: 400 }}> — none</span> : null}</b>
      {data.flags.length > 0 && (
        <div className="stack mt8">
          {data.flags.map((f) => (
            <div key={f.title} className="shop-tray" style={{ cursor: 'default' }}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <b className="small"><Icon name="alert" size={14} className="shop-ico is-warn" /> {f.title}</b>
                {f.atStake > 0 && <span className="badge" style={{ fontSize: 10 }}>{fmtUsd(f.atStake)} at stake</span>}
              </div>
              <div className="faint small mt8">{f.detail}</div>
            </div>
          ))}
        </div>
      )}

    </div>
  )
}

// ---------------------------------------------------------------------------
// Manager loyalty — trust meter + raise-demand banner + interim rehire.
// ---------------------------------------------------------------------------

function LoyaltyMeter(props: { l: LoyaltyView; compact?: boolean }) {
  const { l, compact } = props
  const pct = Math.round(l.loyalty)
  const tone = l.interim ? 'interim' : pct >= 65 ? 'good' : pct >= 45 ? 'mid' : 'bad'
  return (
    <span className={`shop-loyalty${compact ? ' is-compact' : ''}`}>
      <span className="shop-loyalty-track" aria-hidden>
        <span className={`shop-loyalty-fill is-${tone}`} style={{ width: `${pct}%` }} />
      </span>
      <span className="faint small">{l.interim ? 'interim cover' : `${l.mood} · ${pct}`}{!l.interim && l.drawBonus != null && l.drawBonus > 0 ? ` · +${l.drawBonus}% draw` : ''}</span>
    </span>
  )
}

function DemandBanner(props: { name: string; wage: number; l: LoyaltyView; busy: boolean; onResolve: (a: 'grant' | 'refuse') => void }) {
  const { name, wage, l, busy, onResolve } = props
  const d = l.demand!
  return (
    <div className="shop-tray shop-tray-warn mt10">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="megaphone" size={15} className="shop-ico is-warn" /> {name} wants +{fmtUsd(d.asked)}/day</b>
          <div className="faint small">
            makes {fmtUsd(wage)}/day · market is {fmtUsd(l.marketWage)} for their stars
            {l.tenureDays >= 60 ? ` · ${Math.floor(l.tenureDays / 30)} months of service` : ''} · walks in {d.walksInDays} day{d.walksInDays === 1 ? '' : 's'} if held
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button className="small" disabled={busy} onClick={() => onResolve('grant')}><Icon name="handshake" size={14} /> Grant the raise</button>
          <button className="small" disabled={busy} onClick={() => onResolve('refuse')}>Hold the line</button>
        </div>
      </div>
    </div>
  )
}

function InterimCover(props: { s: FranchiseStore; busy: boolean; reload: () => void; toast: (msg: string, kind?: 'good' | 'bad') => void }) {
  const { s, busy, reload, toast } = props
  const [pick, setPick] = useState('')
  // Names repeat on the applicant list — match on the full triple.
  const cand = s.interimCandidates.find((c) => `${c.name}|${c.quality}|${c.wage}` === pick)
  return (
    <div className="shop-tray shop-tray-bad mt10">
      <b className="small"><Icon name="door" size={15} className="shop-ico is-warn" /> {s.managerName} is minding the store</b>
      <div className="faint small">Interim cover holds the keys but draws no wage, draws fewer regulars, and the till leaks. Hire a real manager from this week's applicants:</div>
      <div className="row mt8" style={{ gap: 6, flexWrap: 'wrap' }}>
        <select className="input" style={{ width: 260 }} aria-label="Pick an interim manager" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">This week's applicants…</option>
          {s.interimCandidates.map((c) => (
            <option key={`${c.name}|${c.quality}|${c.wage}`} value={`${c.name}|${c.quality}|${c.wage}`}>{c.name} — {c.quality}-star · {fmtUsd(c.wage)}/day</option>
          ))}
        </select>
        {cand && (
          <button className="small" disabled={busy} onClick={async () => {
            if (!confirm(`Hire ${cand.name} (${cand.quality}-star) to run ${s.name} at ${fmtUsd(cand.wage)}/day? Fresh start, fresh trust.`)) return
            try {
              const r = await api.franchiseLoyaltyRehire({ store: s.id, name: cand.name, quality: cand.quality, wage: cand.wage })
              if (r.ok) { toast(`${cand.name} takes the keys to ${s.name}`, 'good'); setPick(''); reload() }
              else toast(r.error ?? 'Failed', 'bad')
            } catch { toast('Failed', 'bad') }
          }}>Hire — {fmtUsd(cand.wage)}/day</button>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// The rival across the street — their board, their wars, and the buyout.
// ---------------------------------------------------------------------------

function RivalPanel() {
  const { toast, refreshState: reload } = useStore()
  const [data, setData] = useState<RivalStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [offer, setOffer] = useState('')
  const [busy, setBusy] = useState(false)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.rival()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])

  if (!data) return <PanelState status={status} what="the rival across the street" onRetry={load} />
  if (!data.exists && !data.closed) {
    return (
      <div className="panel">
        <b className="small"><Icon name="store" size={15} /> Across the street</b>
        <div className="faint small mt4">No rival on the block right now.</div>
      </div>
    )
  }

  const buyout = async () => {
    const amount = Number(offer)
    if (!amount || amount <= 0) { setOffer(String(Math.ceil(data.buyoutPrice))) ; return }
    setBusy(true)
    try {
      const r = await api.rivalBuyout(amount)
      if (r.ok) { toast(`Deal — the rival sign comes down. $${r.paid?.toFixed(2)}`, 'good'); setOffer(''); load(); reload() }
      else if (r.refused) { toast(`Refused. Their price is now $${r.ask?.toFixed(2)}`, 'bad'); load() }
      else toast(r.error ?? 'Offer failed', 'bad')
    } finally { setBusy(false) }
  }

  const match = async () => {
    setBusy(true)
    try {
      const r = await api.rivalMatch()
      if (r.ok && r.matched) { toast(`Matched ${r.matched} case${r.matched === 1 ? '' : 's'} — $${r.surrendered?.toFixed(2)} of margin conceded. The war is over.`, 'good'); load(); reload() }
      else if (r.ok) toast("They aren't undercutting anything of yours — the war is already moot.", 'bad')
      else toast(r.error ?? 'Match failed', 'bad')
    } finally { setBusy(false) }
  }

  if (!data.exists) {
    return (
      <div className="panel">
        <b className="small"><Icon name="store" size={15} /> Across the street</b>
        <div className="faint small mt4">No rival on the block. It is yours.</div>
      </div>
    )
  }

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="store" size={15} /> {data.name}</b> <span className="badge" style={{ fontSize: 9 }}>rival · {data.quality}-star staff</span>
          {data.war && <span className="badge" style={{ fontSize: 9, marginLeft: 6, borderColor: 'var(--red)', color: 'var(--red)' }}><Icon name="swords" size={11} /> price war thru {data.war.until}</span>}
          {data.humbled && !data.war && <span className="badge" style={{ fontSize: 9, marginLeft: 6, borderColor: 'var(--amber)', color: 'var(--amber)' }}><Icon name="shield-alert" size={11} /> humbled — no new wars until its rep recovers</span>}
          <div className="faint small">rep {data.reputation} · your walk-ins ×{data.poach.toFixed(2)} while they're open</div>
        </div>
        <button className="small" onClick={() => setOpen(!open)}>{open ? 'Close' : `Peek at their cases (${data.stock.length})`}</button>
      </div>

      {data.war && (
        <div className="shop-tray shop-tray-bad mt10">
          <b className="small"><Icon name="swords" size={15} className="shop-ico is-danger" /> They're undercutting you</b>
          <div className="faint small">They are undercutting your cases.</div>
          <div className="row mt8" style={{ gap: 6 }}>
            <button className="small" disabled={busy} onClick={match}><Icon name="swords" size={14} /> Match their price</button>

          </div>
        </div>
      )}

      {open && (
        <div className="shop-picker-scroll shop-intel-scroll">
          <div className="shop-table-wrap">
            <table className="table">
              <tbody>
                {data.stock.map((s, i) => (
                  <tr key={`${s.card_id}-${i}`} style={{ opacity: s.undercutsYou ? 1 : 0.75 }}>
                    <td style={{ textAlign: 'left' }}>
                      <b className="small">{s.name}</b>
                      {s.undercutsYou && <span className="badge" style={{ fontSize: 9, marginLeft: 6, borderColor: 'var(--red)', color: 'var(--red)' }}>undercuts you</span>}
                      <div className="faint small">{s.set_name} · case {s.case_no}</div>
                    </td>
                    <td className="price">{fmtUsd(s.ask)}</td>
                    <td className="faint small">mkt {fmtUsd(s.anchor)} {s.delta != null && <span className={`badge ${s.delta < -0.05 ? 'below' : s.delta > 0.15 ? 'above' : 'at'}`} style={{ fontSize: 9 }}>{s.delta > 0 ? '+' : ''}{Math.round(s.delta * 100)}%</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.recent.length > 0 && (
            <div className="faint small mt8">Their counter just rang: {data.recent.slice(0, 3).map((r) => `${r.name} → ${r.buyer} (${fmtUsd(r.price)})`).join(' · ')}</div>
          )}
        </div>
      )}

      <div className="shop-tray mt10">
        <b className="small"><Icon name="key" size={15} /> Buy them out</b>
        <div className="faint small">Their price: <b>{fmtUsd(data.buyoutPrice)}</b>{data.bump > 1 ? ` (×${data.bump.toFixed(2)} after a refused offer)` : ''}. Buy them out and the block is yours.</div>
        <div className="row mt8" style={{ gap: 6 }}>
          <input className="input" style={{ width: 130 }} placeholder={String(Math.ceil(data.buyoutPrice))} value={offer} onChange={(e) => setOffer(e.target.value)} />
          <button className="small" disabled={busy} onClick={buyout}>Make an offer</button>
          <button className="small" disabled={busy} onClick={async () => { setOffer(String(Math.ceil(data.buyoutPrice))); setBusy(true); try { const r = await api.rivalBuyout(Math.ceil(data.buyoutPrice)); if (r.ok) { toast(`Deal — $${r.paid?.toFixed(2)}. The block is yours.`, 'good'); load(); reload() } else if (r.refused) toast(`Refused — now $${r.ask?.toFixed(2)}`, 'bad'); else toast(r.error ?? 'Failed', 'bad') } finally { setBusy(false) } }}>Pay their price</button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// One satellite in the chain — per-store books, shelf, transfers, audit.
// ---------------------------------------------------------------------------

function StoreCard(props: {
  s: FranchiseStore
  dm: FranchiseDm | null
  siblings: FranchiseStore[]
  busy: boolean
  setBusy: (v: boolean) => void
  reload: () => void
  refreshState: () => void
  transfer: (inventoryId: number, from: string, to: number, toName: string, suggested: number) => Promise<void>
  toast: (msg: string, kind?: 'good' | 'bad') => void
}) {
  const { s, dm, siblings, busy, setBusy, reload, refreshState, transfer, toast } = props

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <b className="small"><Icon name="building" size={15} /> {s.name}</b> <span className="badge" style={{ fontSize: 9 }}>store #{s.id}</span>
          <div className="faint small">{s.tierLabel} · {fmtUsd(s.rent)}/day rent · run by {s.managerName} <Stars n={s.managerQuality} />{s.managerWage > 0 ? <> at {fmtUsd(s.managerWage)}/day</> : ''}{s.promoted && <span className="badge" style={{ fontSize: 9, marginLeft: 6 }}><Icon name="arrow-up-right" size={11} /> from the flagship counter</span>}</div>
          <div className="mt4"><LoyaltyMeter l={s.loyalty} compact /></div>
        </div>
        <div className="right">
          <RepBadge rep={s.reputation} />
          <div className="faint small mt8">Today: {s.todayCustomers} sales · {fmtUsd(s.todayRevenue)}</div>
        </div>
      </div>

      {s.loyalty.demand && s.managerWage > 0 && (
        <DemandBanner name={s.managerName} wage={s.managerWage} l={s.loyalty} busy={busy} onResolve={async (action) => {
          setBusy(true)
          try {
            const r = await api.franchiseLoyaltyResolve({ store: s.id, action })
            if (r.ok && r.granted != null) toast(`${s.managerName} stays — +${fmtUsd(r.granted)}/day`, 'good')
            else if (r.ok) toast(`${s.managerName} takes it professionally — loyalty −${r.loyaltyHit}`, 'bad')
            else toast(r.error ?? 'Failed', 'bad')
            reload()
          } finally { setBusy(false) }
        }} />
      )}

      {s.loyalty.interim && <InterimCover s={s} busy={busy} reload={reload} toast={toast} />}

      <div className="shop-money-mini mt10">
        <div><span>This week</span><b style={{ color: s.pnl.net >= 0 ? 'var(--good, var(--green))' : 'var(--red)' }}>{s.pnl.net >= 0 ? '+' : '−'}{fmtUsd(Math.abs(s.pnl.net))}</b></div>
        <div><span>Leak risk</span><b style={{ color: s.leakChance > 0.2 ? 'var(--red)' : 'var(--good, var(--green))' }}>{Math.round(s.leakChance * 100)}%</b></div>
        <div><span>Lifetime</span><b>{fmtUsd(s.lifetimeRevenue - s.lifetimeCost)}</b></div>
        <div><span>Shelf</span><b>{s.shelfRows}/{s.shelfCap}</b></div>
      </div>
      <div className="faint small mt8">
        {fmtUsd(s.pnl.revenue)} revenue − {fmtUsd(s.pnl.costs)} costs · {s.skimStreak > 0 ? `${s.skimStreak} clean audit${s.skimStreak === 1 ? '' : 's'}${dm ? ' · DM watching' : ''}` : `audit to keep honest${dm ? ' · DM watching' : ''}`}{s.inTransit > 0 ? ` · ${s.inTransit} on the truck` : ''}
      </div>

      <div className="row mt10" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="small" disabled={busy} onClick={async () => {
          setBusy(true)
          try {
            const r = await api.franchiseAudit(s.id)
            if (r.ok) { toast(r.message ?? 'Audit complete', r.clean ? 'good' : 'bad'); reload() }
            else toast(r.error ?? 'Audit failed', 'bad')
          } finally { setBusy(false) }
        }} title="Show up unannounced and reconcile the till">
          <Icon name="search" size={14} /> Audit the till
        </button>
        <button className="small" disabled={busy} onClick={async () => {
          if (!confirm(`Close ${s.name}? ${s.promoted ? `${s.managerName} returns to the flagship counter if you haven't filled it — otherwise they move on` : `${s.managerName} moves on`} and all shelf stock comes home.`)) return
          setBusy(true)
          try {
            const r = await api.franchiseClose(s.id)
            if (r.ok) { toast(`${s.name} closed`, 'good'); reload(); refreshState() }
            else toast(r.error ?? 'Failed', 'bad')
          } finally { setBusy(false) }
        }}>Shut it down</button>
      </div>

      {s.shelves.length === 0 ? (
        <div className="faint small mt8">Empty shelves — ship stock from the shared pool below.</div>
      ) : (
        <details className="shop-fold">
          <summary><Icon name="box" size={14} /> On the shelf ({s.shelfRows}/{s.shelfCap} rows)</summary>
          <div className="shop-table-wrap">
            <table className="table">
              <thead><tr><th style={{ textAlign: 'left' }}>On the shelf</th><th>Set</th><th>Ask</th><th>Market</th><th></th></tr></thead>
              <tbody>
                {s.shelves.map((r: FranchiseShelfRow) => (
                  <tr key={r.id}>
                    <td style={{ textAlign: 'left' }}><b className="small">{r.name}</b>{r.quantity > 1 && ` ×${r.quantity}`}</td>
                    <td className="faint small">{r.set_name}</td>
                    <td className="price">{fmtUsd(r.ask)}</td>
                    <td className="faint small">{fmtUsd(r.anchor)} {r.delta != null && <span className={`badge ${r.delta < -0.1 ? 'below' : r.delta > 0.15 ? 'above' : 'at'}`} style={{ fontSize: 9 }}>{r.delta > 0 ? '+' : ''}{Math.round(r.delta * 100)}%</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <StoreRowActions r={r} s={s} siblings={siblings} busy={busy} reload={reload} transfer={transfer} toast={toast} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {s.recent.length > 0 && (
        <details className="shop-fold">
          <summary><Icon name="receipt" size={14} /> Recent sales ({s.recent.length})</summary>
          <div className="shop-table-wrap">
            <table className="table">
              <thead><tr><th style={{ textAlign: 'left' }}>Card</th><th>Buyer</th><th>Booked</th><th>Skimmed</th><th>When</th></tr></thead>
              <tbody>
                {s.recent.slice(0, 8).map((r) => (
                  <tr key={r.id}>
                    <td style={{ textAlign: 'left' }}><b className="small">{r.name}</b>{r.quantity > 1 && ` ×${r.quantity}`}</td>
                    <td className="faint small">{r.buyer}</td>
                    <td className="price">{fmtUsd(r.price)}</td>
                    <td className={r.skimmed > 0 ? 'bad small' : 'faint small'}>{r.skimmed > 0 ? `−${fmtUsd(r.skimmed)}` : '—'}</td>
                    <td className="faint small">{new Date(r.sold_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Shelf row actions: move to a sibling store (a day on the truck) or recall.
// ---------------------------------------------------------------------------

function StoreRowActions(props: { r: FranchiseShelfRow; s: FranchiseStore; siblings: FranchiseStore[]; busy: boolean; reload: () => void; transfer: (inventoryId: number, from: string, to: number, toName: string, suggested: number) => Promise<void>; toast: (msg: string, kind?: 'good' | 'bad') => void }) {
  const { r, s, siblings, busy, reload, transfer, toast } = props
  return (
    <>
      {siblings.length > 0 && (
        <select className="input" style={{ width: 130, marginRight: 6 }} defaultValue="" disabled={busy} title="Move to another store (arrives tomorrow)" onChange={(e) => {
          const to = Number(e.target.value)
          const dest = siblings.find((x) => x.id === to)
          if (to && dest) transfer(r.id, s.name, to, dest.name, Math.max(0.01, r.ask))
          e.currentTarget.value = ''
        }}>
          <option value="" disabled>Move to…</option>
          {siblings.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      )}
      <button className="small" disabled={busy} onClick={async () => {
        const res = await api.franchiseUnstock(r.id)
        if (res.ok) { toast(`${r.name} recalled home`, 'good'); reload() } else toast(res.error ?? 'Failed', 'bad')
      }}>Recall</button>
    </>
  )
}

type OpenShop = Extract<ShopStatus, { open: true }>
type MoneyView = 'home' | 'week' | 'building' | 'credit' | 'tax' | 'sales-tax' | 'accountant'

/** Simple icon + label segmented control used inside the Goods and Team tabs. */
function ShopSeg({ items, value, onChange }: {
  items: { id: string; label: string; icon: IconName; badge?: string | number }[]
  value: string
  onChange: (id: string) => void
}) {
  return (
    <div className="shop-seg" role="tablist" aria-label="Section">
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          role="tab"
          aria-selected={value === it.id}
          className={`shop-seg-btn${value === it.id ? ' is-active' : ''}`}
          onClick={() => onChange(it.id)}
        >
          <Icon name={it.icon} size={15} />
          <span>{it.label}</span>
          {it.badge !== undefined && it.badge !== 0 && <span className="shop-seg-badge">{it.badge}</span>}
        </button>
      ))}
    </div>
  )
}

/** Money home: a weekly summary and five big tiles, one panel at a time. */
function MoneyTab({ data, onChanged }: { data: OpenShop; onChanged: () => void }) {
  const [view, setView] = useState<MoneyView>('home')
  const [pnl, setPnl] = useState<PnlResponse | null>(null)
  const [fin, setFin] = useState<FinanceStatus | null>(null)
  const [tax, setTax] = useState<TaxStatus | null>(null)
  const [acct, setAcct] = useState<AccountantStatus | null>(null)

  const loadSummaries = () => {
    api.pnl().then(setPnl).catch(() => {})
    api.finance().then(setFin).catch(() => {})
    api.taxStatus().then(setTax).catch(() => {})
    api.accountant().then(setAcct).catch(() => {})
  }
  useEffect(() => {
    loadSummaries()
    const t = setInterval(loadSummaries, 30000)
    return () => clearInterval(t)
  }, [])

  const back = () => { setView('home'); onChanged(); loadSummaries() }

  if (view !== 'home') {
    const labels = {
      week: 'Weekly books', building: 'Building', credit: 'Credit',
      tax: 'Income tax', 'sales-tax': 'Sales tax', accountant: 'Accountant',
    } as const
    return (
      <div className="shop-drill">
        <div className="shop-drill-bar">
          <button type="button" className="small ghost" onClick={back}><Icon name="chevron-left" size={14} /> Money</button>
          <b>{labels[view]}</b>
        </div>
        {view === 'week' && <PnlPanel />}
        {view === 'building' && <PropertyPanel prop={data.shop.property} onChanged={() => { onChanged(); loadSummaries() }} />}
        {view === 'credit' && <FinancePanel />}
        {view === 'tax' && <TaxPanel />}
        {view === 'sales-tax' && <SalesTaxPanel />}
        {view === 'accountant' && <AccountantPanel />}
      </div>
    )
  }

  const p = data.shop.property
  const net = pnl?.current.net ?? null
  const taxDue = tax && tax.current.tax > 0 && !tax.current.filed ? tax.current : null
  const taxEst = tax?.estimate
  const taxValue = taxDue ? fmtUsd(taxDue.tax) : taxEst && taxEst.projectedTax > 0 ? fmtUsd(taxEst.projectedTax) : 'Paid up'
  const taxNote = taxDue ? `${taxDue.quarter} due to file` : taxEst && taxEst.suggestedPayment > 0 ? `${fmtUsd(taxEst.suggestedPayment)} suggested now` : 'Nothing due'
  const acctValue = acct ? (acct.hired ? acct.name : 'None') : '—'
  const acctNote = acct ? (acct.hired ? `${fmtUsd(acct.weeklyFee)}/week · reports Mondays` : `Hire from ${fmtUsd(acct.weeklyFee)}/week`) : ''
  const propValue = p.owned ? (p.mortgage && !p.mortgage.paidOff ? `${fmtUsd(p.mortgage.daily)}/day` : 'Owned') : `${fmtUsd(p.rentCurrent)}/day`
  const propNote = p.owned ? (p.mortgage && !p.mortgage.paidOff ? 'Mortgage · no rent' : 'No rent, no landlord') : `Buy for ${fmtUsd(p.price)}`
  const creditValue = fin ? fmtUsd(fin.outstanding) : '—'
  const creditNote = fin ? (fin.outstanding > 0 ? `${fmtUsd(fin.dailyInterest)}/day interest · score ${fin.creditScore}` : `${fmtUsd(fin.availableCredit)} available · score ${fin.creditScore}`) : ''
  const salesValue = fmtUsd(data.salesTax.held)
  const salesNote = data.salesTax.held > 0 ? `${Math.round(data.salesTax.rate * 100)}% held to remit` : `${Math.round(data.salesTax.rate * 100)}% at the register`

  const tiles: { view: MoneyView; icon: IconName; label: string; value: string; note: string; tone: string }[] = [
    { view: 'building', icon: 'home', label: p.owned ? 'Building' : 'Rent', value: propValue, note: propNote, tone: 'cyan' },
    { view: 'credit', icon: 'card', label: 'Credit', value: creditValue, note: creditNote, tone: 'amber' },
    { view: 'tax', icon: 'receipt', label: 'Income tax', value: taxValue, note: taxNote, tone: 'accent' },
    { view: 'sales-tax', icon: 'landmark', label: 'Sales tax', value: salesValue, note: salesNote, tone: 'green' },
    { view: 'accountant', icon: 'file-text', label: 'Accountant', value: acctValue, note: acctNote, tone: 'accent' },
  ]

  return (
    <div className="shop-money">
      <section className="shop-money-head">
        <div className="shop-money-head-copy">
          <span className="shop-kicker">This week</span>
          <div className="shop-money-net">{net == null ? '—' : `${net >= 0 ? '+' : '−'}${fmtUsd(Math.abs(net))}`}</div>
          <div className="shop-money-sub">{pnl ? `${fmtUsd(pnl.current.productRevenue)} in · ${fmtUsd(pnl.current.totalCosts)} costs` : 'Reading the books…'}</div>
        </div>
        <button type="button" className="small" onClick={() => setView('week')}>Weekly details <Icon name="chevron-right" size={14} /></button>
      </section>
      <div className="shop-money-tiles">
        {tiles.map((t) => (
          <button key={t.view} type="button" className={`shop-money-tile is-${t.tone}`} onClick={() => setView(t.view)}>
            <span className="shop-money-tile-icon" aria-hidden><Icon name={t.icon} size={18} /></span>
            <span className="shop-money-tile-copy">
              <span className="shop-money-tile-label">{t.label}</span>
              <b>{t.value}</b>
              <span className="shop-money-tile-note">{t.note}</span>
            </span>
            <Icon name="chevron-right" size={15} className="shop-money-tile-arrow" />
          </button>
        ))}
      </div>
    </div>
  )
}

export function ShopView() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<ShopStatus | null>(null)
  const [stockInto, setStockInto] = useState<ShopCaseRow | null>(null)
  const [tab, setTab] = useState('shop')
  const [productView, setProductView] = useState('bins')
  const [teamView, setTeamView] = useState('staff')
  const [showFurnish, setShowFurnish] = useState(false)

  // The storefront spinner never became an error: a failed fetch left the
  // shop on "Checking the storefront…" forever.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () =>
    api.shop()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])
  useEffect(() => {
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  const unstock = async (id: number, name: string) => {
    const res = await api.shopUnstock(id)
    if (res.ok) {
      toast(`${name} back in the binder`, 'good')
      load()
      refreshState()
    } else toast(res.error ?? 'Failed', 'bad')
  }

  const unstockSealed = async (id: number, name: string) => {
    const res = await api.shopUnstockSealed(id)
    if (res.ok) {
      toast(`${name} back in sealed stock`, 'good')
      load()
      refreshState()
    } else toast(res.error ?? 'Failed', 'bad')
  }

  const buyCase = async (caseId: number) => {
    const res = await api.shopBuyCase(caseId)
    if (res.ok) {
      toast(`${res.label} installed`, 'good')
      load()
      refreshState()
    } else toast(res.error ?? 'Purchase failed', 'bad')
  }

  const closeShop = async () => {
    const res = await api.shopClose()
    if (res.ok) {
      toast('Shop closed — stock back in your collection', 'good')
      load()
      refreshState()
    } else toast(res.error ?? 'Failed', 'bad')
  }

  if (!data && status === 'error') {
    return <div className="shop-page"><LoadFailure what="your shop" sub="The local server did not answer. No stock, case or sale was changed." onRetry={() => { setStatus('loading'); load() }} /></div>
  }
  if (!data) return (
    <div className="shop-page">
      <div className="panel">
        <div className="shop-state-line"><span className="ui-spinner small" aria-hidden /> Checking the storefront…</div>
      </div>
    </div>
  )

  if (!data.open) return <LeasePanel onLeased={load} />

  const s = data.shop
  const ownedCases = data.cases.filter((c) => c.owned)
  const shopCases = data.cases.filter((c) => !c.owned && !c.locked)
  const lockedCases = data.cases.filter((c) => !c.owned && c.locked)
  const firstCaseToStock = ownedCases.find((c) => c.used < c.slots)
  const startStocking = () => {
    setTab('shop')
    if (firstCaseToStock) setStockInto(firstCaseToStock)
    else setShowFurnish(true)
  }

  const tabs: { id: string; label: string; icon: IconName; badge?: string | number }[] = [
    { id: 'shop', label: 'Shop', icon: 'store', badge: s.displayedUnits || undefined },
    { id: 'goods', label: 'Goods', icon: 'package', badge: (data.boxes.length + data.bags.length) || undefined },
    { id: 'money', label: 'Money', icon: 'card' },
    { id: 'team', label: 'Team', icon: 'users' },
  ]

  return (
    <div className="shop-page">
      <header className="shop-hero">
        <ShopHeroDeck />
        <span className="shop-hero-mark" aria-hidden><Icon name="store" size={26} /></span>
        <div className="shop-hero-main">
          <div className="shop-kicker">{s.tierLabel} · {propertyHeadline(s.property)}</div>
          <h1 className="shop-title">{s.name}</h1>
          <div className="shop-sub">{s.displayedUnits} item{s.displayedUnits === 1 ? '' : 's'} on display · {s.todayCustomers} sale{s.todayCustomers === 1 ? '' : 's'} today</div>
        </div>
        <div className="shop-hero-side">
          <button type="button" className="primary small shop-hero-cta" onClick={startStocking}>
            <Icon name={firstCaseToStock ? 'plus' : 'store'} size={14} /> {ownedCases.length === 0 ? 'Choose a case' : firstCaseToStock ? 'Stock a case' : 'Add a case'}
          </button>
          <span className="shop-open-pill"><span className="shop-open-dot" aria-hidden /> Open</span>
          <RepBadge rep={s.reputation} />
        </div>
      </header>

      <div className="shop-stats">
        <div className="shop-stat shop-stat-today">
          <div className="shop-stat-head"><span className="shop-stat-icon" aria-hidden><Icon name="sun" size={15} /></span><div className="lbl">Today</div></div>
          <div className="val">{fmtUsd(s.todayRevenue)}</div>
          <div className="note">{s.todayCustomers} sale{s.todayCustomers === 1 ? '' : 's'}</div>
        </div>
        <div className="shop-stat shop-stat-revenue">
          <div className="shop-stat-head"><span className="shop-stat-icon" aria-hidden><Icon name="layers" size={15} /></span><div className="lbl">On display</div></div>
          <div className="val">{s.displayedUnits}</div>
          <div className="note">{ownedCases.length} case{ownedCases.length === 1 ? '' : 's'}</div>
        </div>
        <div className="shop-stat shop-stat-rent">
          <div className="shop-stat-head"><span className="shop-stat-icon" aria-hidden><Icon name="store" size={15} /></span><div className="lbl">Rent / day</div></div>
          <div className="val">{fmtUsd(s.rent)}</div>
          <div className="note">{s.property.owned ? 'Owned — no rent' : 'Charged while stocked'}</div>
        </div>
        <div className="shop-stat shop-stat-profit">
          <div className="shop-stat-head"><span className="shop-stat-icon" aria-hidden><Icon name="banknote" size={15} /></span><div className="lbl">Lifetime sales</div></div>
          <div className="val">{fmtUsd(s.lifetimeRevenue)}</div>
          <div className="note">{s.customerCount} sale{s.customerCount === 1 ? '' : 's'}</div>
        </div>
      </div>

      <div className="shop-nav">
        <div className="shop-tabs-wrap">
          <Tabs
            items={tabs.map(({ id, label, icon, badge }) => ({ id, label, icon, title: label, badge }))}
            value={tab}
            onChange={(id) => setTab(id)}
            ariaLabel="Shop sections"
            className="shop-tabs"
          />
        </div>
      </div>

      {tab === 'shop' && (
        <>
          {stockInto && (
            <div id="shop-stock-picker" className="shop-anchor">
              <StockPicker targetCase={stockInto} onClose={() => setStockInto(null)} onStocked={() => { setStockInto(null); load() }} />
            </div>
          )}
          {ownedCases.length > 0 ? (
            <div id="shop-floor-cases" className="shop-case-list">
              {ownedCases.map((c) => (
                <CaseCard key={c.id} shopCase={c} onUnstock={unstock} onUnstockSealed={unstockSealed} onStockInto={setStockInto} />
              ))}
            </div>
          ) : (
            <div className="shop-empty">
              <span className="shop-empty-mark" aria-hidden><Icon name="box" size={22} /></span>
              <b>Your floor is empty</b>
              <div className="faint small">Pick a display case below, then fill it from your binder.</div>
            </div>
          )}

          {ownedCases.length > 0 && shopCases.length > 0 && (
            <button type="button" className="small shop-furnish-toggle" onClick={() => setShowFurnish((v) => !v)}>
              <Icon name={showFurnish ? 'layers' : 'plus'} size={14} /> {showFurnish ? 'Hide display cases' : 'Add a display case'}
            </button>
          )}

          {shopCases.length > 0 && (showFurnish || ownedCases.length === 0) && (
            <div className="panel shop-anchor shop-furnish" id="shop-floor-furnish" style={{ padding: '13px 14px' }}>
              <div className="shop-section"><Icon name="store" size={15} /> Choose a display case</div>
              <div className="shop-rows shop-furnish-grid">
                {shopCases.map((c) => (
                  <div className="shop-row" key={c.id}>
                    <div className="shop-row-main">
                      <b className="shop-row-name">{c.label}</b>
                      <div className="faint small">{c.slots} slots</div>
                    </div>
                    <div className="shop-row-nums">
                      <b className="small">{fmtUsd(c.price)}</b>
                      <button className="small" onClick={() => buyCase(c.id)}>Buy</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {lockedCases.length > 0 && (
            <div className="panel faint small shop-locked" style={{ lineHeight: 1.5 }}>
              <Icon name="lock" size={14} /> Bigger leases unlock: {lockedCases.map((c) => c.label).join(' · ')}
            </div>
          )}

          {data.recent.length > 0 && (
            <div className="panel shop-recent" style={{ padding: '13px 14px' }}>
              <div className="shop-section">
                <Icon name="users" size={15} /> Recent sales
                {data.roundUps.donors > 0 && (
                  <span className="faint small" style={{ marginLeft: 'auto', textTransform: 'none', letterSpacing: 0 }}>
                    <Icon name="heart" size={13} className="shop-ico" /> {data.roundUps.donors} round-up{data.roundUps.donors === 1 ? '' : 's'} · {fmtUsd(data.roundUps.total)}
                  </span>
                )}
              </div>
              <div className="shop-rows">
                {data.recent.slice(0, 4).map((r) => (
                  <div className="shop-row" key={r.id}>
                    <div className="shop-row-main">
                      <b className="shop-row-name">{r.name}{r.quantity > 1 ? ` ×${r.quantity}` : ''}</b>
                      <div className="faint small">{r.buyer} · {new Date(r.sold_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                    </div>
                    <div className="shop-row-nums">
                      <b className="small">{fmtUsd(r.price)}</b>
                      <div className="small" style={{ color: r.profit >= 0 ? 'var(--green)' : 'var(--red)' }}>
                        {r.profit >= 0 ? '+' : ''}{fmtUsd(r.profit)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <details className="shop-fold shop-fold-danger">
            <summary><Icon name="door" size={14} /> Shop settings</summary>
            <div className="shop-fold-body">
              <div className="small faint">Close the shop for good. Displayed cards return to your binder and sealed lots to stock.</div>
              <button className="small" onClick={closeShop}>Close the shop</button>
            </div>
          </details>
        </>
      )}

      {tab === 'goods' && (
        <>
          <ShopSeg
            items={[
              { id: 'bins', label: 'Dollar bins', icon: 'trash', badge: data.boxes.length || undefined },
              { id: 'bags', label: 'Grab bags', icon: 'gift', badge: data.bags.length || undefined },
              { id: 'repacks', label: 'Repacks', icon: 'layers' },
            ]}
            value={productView}
            onChange={setProductView}
          />
          {productView === 'bins' && <BulkPanel boxes={data.boxes} onChange={load} />}
          {productView === 'bags' && <GrabBagsPanel bags={data.bags} history={data.bagHistory} prices={data.bagPrices} onChange={load} />}
          {productView === 'repacks' && <RepacksPanel onChange={load} />}
        </>
      )}

      {tab === 'money' && <MoneyTab data={data} onChanged={load} />}

      {tab === 'team' && (
        <>
          <ShopSeg
            items={[
              { id: 'staff', label: 'Staff', icon: 'users' },
              { id: 'consignment', label: 'Consignment', icon: 'handshake', badge: data.consignment.active.length || undefined },
              { id: 'rival', label: 'Rival', icon: 'store' },
              { id: 'chain', label: 'Chain', icon: 'building' },
            ]}
            value={teamView}
            onChange={setTeamView}
          />
          {teamView === 'staff' && <StaffPanel />}
          {teamView === 'consignment' && <ConsignmentPanel />}
          {teamView === 'rival' && <RivalPanel />}
          {teamView === 'chain' && <FranchisePanel />}
        </>
      )}
    </div>
  )
}
