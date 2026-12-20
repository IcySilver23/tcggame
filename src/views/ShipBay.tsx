import { useEffect, useState } from 'react'
import { api, type ShipmentRow, type ShipMethodInfo, type PackLevelInfo, type SuppliesStatus } from '../api'
import { useStore } from '../store'
import { CardImg, EmptyState, FirstUseTip, fmtUsd, LoadFailure } from '../components'
import { Dialog } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'

// ---------------------------------------------------------------------------
// To-ship & disputes — a BidBay sale isn't money until the envelope lands.
// Pick postage, burn real packing supplies (or ship bare and gamble), take
// pack-out photos, and pray the arrival dice are kind. Lost disputes refund
// the buyer IN FULL and the card never comes back.
// ---------------------------------------------------------------------------

const METHOD_ICONS: Record<string, IconName> = { economy: 'mailbox', standard: 'package', priority: 'truck' }
const methodIcon = (id: string): IconName => METHOD_ICONS[id] ?? 'mailbox'

const PACK_ICONS: Record<string, IconName> = { bare: 'mail', sleeved: 'package', toploaded: 'package-check', museum: 'shield-check' }
const packIcon = (id: string): IconName => PACK_ICONS[id] ?? 'package'

function ShipItemTitle({ sh }: { sh: ShipmentRow }) {
  return (
    <>
      {sh.quantity > 1 ? `${sh.quantity}× ` : ''}
      {sh.name}
    </>
  )
}

export function ShipSection() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<import('../api').ShipmentsSection | null>(null)
  const [supplies, setSupplies] = useState<SuppliesStatus | null>(null)
  const [shipFor, setShipFor] = useState<ShipmentRow | null>(null)
  const [busy, setBusy] = useState(false)
  // A failed read used to render every section as empty — "nothing to ship"
  // when the truth was that nobody answered.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = () => {
    api.shipments()
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
    api.supplies().then(setSupplies).catch(() => {})
  }
  useEffect(() => { load() }, [])
  // Poll: sales can land while the player sits on this page — without a poll
  // the To-ship queue stayed stale until a full navigate away and back.
  useEffect(() => {
    const t = setInterval(() => { api.shipments().then(setData).catch(() => {}) }, 8000)
    return () => clearInterval(t)
  }, [])

  const stock = (kind: string) => supplies?.stock.find((s) => s.kind === kind)?.quantity ?? 0

  const ship = async (method: string, pack: string, photos: boolean) => {
    if (!shipFor) return
    setBusy(true)
    try {
      const r = await api.shipOrder(shipFor.kind, shipFor.ref_id, method, pack, photos)
      if (r.ok) {
        toast(`Shipped — postage ${fmtUsd(r.postage ?? 0)} booked`, 'good')
        setShipFor(null)
        refreshState()
      } else toast(r.error ?? 'Ship failed', 'bad')
      load()
    } finally { setBusy(false) }
  }

  const resolve = async (sh: ShipmentRow) => {
    setBusy(true)
    try {
      const r = await api.resolveDispute(sh.kind, sh.ref_id)
      if (r.ok) {
        toast(r.message ?? (r.outcome === 'won' ? 'Dispute won' : 'Dispute lost'), r.outcome === 'won' ? 'good' : 'bad')
        refreshState()
      } else toast(r.error ?? 'Failed', 'bad')
      load()
    } finally { setBusy(false) }
  }

  const toShip = data?.toShip ?? []
  const disputes = (data?.inFlight ?? []).filter((s) => s.status === 'disputed')
  const transit = (data?.inFlight ?? []).filter((s) => s.status === 'in_transit')
  const history = data?.history ?? []
  const quiet = toShip.length === 0 && disputes.length === 0 && transit.length === 0 && history.length === 0

  if (!data) {
    return status === 'error'
      ? <LoadFailure what="the ship bay" sub="The to-ship queue did not load. No shipment was changed." onRetry={load} />
      : <EmptyState icon="mailbox" text="Checking the to-ship queue…" />
  }

  return (
    <div className="sb-page">
      <FirstUseTip surface="shipping">
        <b className="sb-tip-lead"><Icon name="mailbox" size={15} /> Every sale needs shipping now.</b> A sold order isn't money yet — it waits in <b>To-ship</b>. Pick a postage speed, pack the card from your real supplies stock (or ship it bare and gamble), and snap pack-out photos. When it lands, a damaged-arrival dispute may hit: your <b>photos and packing</b> are the evidence. Lose one and the refund comes out of your pocket — and the card is gone for good.
      </FirstUseTip>

      {quiet && (
        <div className="sb-empty">
          <span className="sb-empty-icon"><Icon name="package-check" size={22} /></span>
          <div>
            <b>The mailroom is clear</b>
            <p>No orders waiting to ship, no disputes and no parcels in transit. New sales land here as soon as they leave escrow.</p>
          </div>
        </div>
      )}

      {toShip.length > 0 && (
        <section className="sb-sec" aria-label="To ship">
          <header className="sb-sec-head">
            <span className="sb-sec-icon is-due"><Icon name="package" size={16} /></span>
            <h2>To-ship</h2>
            <span className="sb-count">{toShip.length}</span>
            <span className="sb-sec-note">Sales waiting on a mailbox run.</span>
          </header>
          <div className="sb-list">
            {toShip.map((sh) => (
              <article key={sh.id} className="sb-row is-due">
                <div className="sb-thumb"><CardImg src={sh.image_small ?? null} alt={sh.name ?? ''} className="row-thumb" cardId={sh.card_id} /></div>
                <div className="sb-row-main">
                  <b className="sb-row-title"><ShipItemTitle sh={sh} /></b>
                  <div className="sb-row-meta">
                    <span>{sh.buyer}</span>
                    <span>gross {fmtUsd(sh.gross)}</span>
                    <span>fee −{fmtUsd(sh.fee)}</span>
                    <span className="sb-escrow">escrowed <b>{fmtUsd(sh.net)}</b></span>
                  </div>
                  <div className="sb-stock">
                    <span><Icon name="package" size={12} /> sleeves {stock('sleeve')}</span>
                    <span><Icon name="layers" size={12} /> toploaders {stock('toploader')}</span>
                    <span><Icon name="shield-check" size={12} /> one-touches {stock('one_touch')}</span>
                    <span><Icon name="mailbox" size={12} /> mailers {stock('mailer')}</span>
                  </div>
                </div>
                <div className="sb-row-act">
                  <button className="primary small" onClick={() => setShipFor(sh)}>
                    <Icon name="send" size={14} /> Pack &amp; ship
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {disputes.length > 0 && (
        <section className="sb-sec" aria-label="Disputes">
          <header className="sb-sec-head is-bad">
            <span className="sb-sec-icon is-bad"><Icon name="scale" size={16} /></span>
            <h2>Disputes</h2>
            <span className="sb-count is-bad">{disputes.length}</span>
            <span className="sb-sec-note">Buyers claim the parcel arrived damaged.</span>
          </header>
          <div className="sb-list">
            {disputes.map((sh) => (
              <article key={sh.id} className="sb-row is-dispute">
                <div className="sb-thumb"><CardImg src={sh.image_small ?? null} alt={sh.name ?? ''} className="row-thumb" cardId={sh.card_id} /></div>
                <div className="sb-row-main">
                  <b className="sb-row-title"><ShipItemTitle sh={sh} /></b>
                  <div className="sb-row-meta">
                    <span>{sh.buyer} claims it arrived damaged</span>
                    <span>pack: <b>{sh.pack}</b></span>
                    <span className={sh.photos ? 'sb-photos' : 'sb-photos is-missing'}>
                      <Icon name="camera" size={13} /> {sh.photos ? 'photos attached' : 'no photos'}
                    </span>
                    <span className="sb-at-stake">{fmtUsd(sh.net)} at stake</span>
                  </div>
                </div>
                <div className="sb-row-act">
                  <button className="small sb-btn-danger" disabled={busy} onClick={() => resolve(sh)}>
                    <Icon name="shield-alert" size={14} /> Present evidence
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {transit.length > 0 && (
        <section className="sb-sec" aria-label="In transit">
          <header className="sb-sec-head">
            <span className="sb-sec-icon"><Icon name="truck" size={16} /></span>
            <h2>In transit</h2>
            <span className="sb-count">{transit.length}</span>
            <span className="sb-sec-note">Parcels on the way to the buyer.</span>
          </header>
          <div className="sb-list">
            {transit.map((sh) => (
              <article key={sh.id} className="sb-row">
                <div className="sb-thumb"><CardImg src={sh.image_small ?? null} alt={sh.name ?? ''} className="row-thumb" cardId={sh.card_id} /></div>
                <div className="sb-row-main">
                  <b className="sb-row-title"><ShipItemTitle sh={sh} /></b>
                  <div className="sb-row-meta">
                    <span>{sh.buyer}</span>
                    <span>{sh.method}</span>
                    <span>{sh.pack}</span>
                    {sh.photos && <span className="sb-photos" title="Pack-out photos attached"><Icon name="camera" size={13} /> photos</span>}
                    <span>arrives shortly</span>
                  </div>
                </div>
                <div className="sb-row-end">
                  <span className="sb-flight"><Icon name="clock" size={13} /> {fmtUsd(sh.net)} on arrival</span>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {history.length > 0 && (
        <section className="sb-sec" aria-label="Shipment history">
          <header className="sb-sec-head">
            <span className="sb-sec-icon"><Icon name="history" size={16} /></span>
            <h2>Shipment history</h2>
            <span className="sb-count">{history.length}</span>
            <span className="sb-sec-note">Delivered, lost and resolved parcels.</span>
          </header>
          <div className="sb-list">
            {history.map((sh) => (
              <article key={sh.id} className="sb-row is-history">
                <div className="sb-thumb"><CardImg src={sh.image_small ?? null} alt={sh.name ?? ''} className="row-thumb" cardId={sh.card_id} /></div>
                <div className="sb-row-main">
                  <b className="sb-row-title"><ShipItemTitle sh={sh} /></b>
                  <div className="sb-row-meta">
                    <span>{sh.buyer}</span>
                    <span>{sh.method}</span>
                    <span>{sh.pack}</span>
                    {sh.photos && <span className="sb-photos" title="Pack-out photos attached"><Icon name="camera" size={13} /> photos</span>}
                    <span>postage {fmtUsd(sh.postage)}</span>
                  </div>
                </div>
                <div className="sb-row-end"><ShipmentBadge sh={sh} /></div>
              </article>
            ))}
          </div>
        </section>
      )}

      {shipFor && (
        <ShipModal
          sh={shipFor}
          methods={data?.methods ?? []}
          packs={data?.packs ?? []}
          stock={stock}
          busy={busy}
          onClose={() => setShipFor(null)}
          onShip={ship}
        />
      )}
    </div>
  )
}

function ShipmentBadge({ sh }: { sh: ShipmentRow }) {
  if (sh.outcome === 'won_dispute') {
    return <span className="sb-badge is-good"><Icon name="shield-check" size={12} /> dispute won</span>
  }
  if (sh.outcome === 'refund') {
    return <span className="sb-badge is-bad"><Icon name="undo" size={12} /> refunded</span>
  }
  if (sh.status === 'lost') {
    return <span className="sb-badge is-bad"><Icon name="alert-circle" size={12} /> lost</span>
  }
  return <span className="sb-badge"><Icon name="circle-check" size={12} /> delivered {fmtUsd(sh.net)}</span>
}

function ShipModal({ sh, methods, packs, stock, busy, onClose, onShip }: {
  sh: ShipmentRow
  methods: ShipMethodInfo[]
  packs: PackLevelInfo[]
  stock: (kind: string) => number
  busy: boolean
  onClose: () => void
  onShip: (method: string, pack: string, photos: boolean) => void
}) {
  const [method, setMethod] = useState('standard')
  const [pack, setPack] = useState('sleeved')
  const [photos, setPhotos] = useState(true)
  const est = sh.est_postage?.[method] ?? 0
  const chosenPack = packs.find((p) => p.id === pack)

  const shortOf = (lvl: PackLevelInfo | undefined) => {
    if (!lvl) return null
    if (stock('mailer') < 1) return 'bubble mailer'
    for (const pc of lvl.perCard) if (stock(pc.kind) < pc.n * sh.quantity) return pc.kind === 'sleeve' ? 'penny sleeves' : pc.kind === 'toploader' ? 'toploaders' : 'one-touches'
    return null
  }
  const short = shortOf(chosenPack)

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      className="sb-dialog"
      title={`Pack & ship — ${sh.quantity > 1 ? `${sh.quantity}× ` : ''}${sh.name}`}
      subtitle={`${sh.buyer} · escrowed ${fmtUsd(sh.net)} after fee ${fmtUsd(sh.fee)}`}
      footer={(
        <div className="sb-dialog-foot">
          <span className="sb-due">
            Postage due: <b>{fmtUsd(est)}</b> · net on delivery <b>{fmtUsd(sh.gross - sh.fee - est)}</b>
          </span>
          <button className="primary" disabled={busy || !!short} onClick={() => onShip(method, pack, photos)}>
            {short ? `Restock ${short}` : <><Icon name={methodIcon(method)} size={15} /> Ship it</>}
          </button>
        </div>
      )}
    >
      <div className="sb-field">
        <span className="sb-field-label">Postage</span>
        <div className="sb-methods" role="group" aria-label="Postage">
          {methods.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`sb-opt${method === m.id ? ' is-on' : ''}`}
              aria-pressed={method === m.id}
              onClick={() => setMethod(m.id)}
            >
              <span className="sb-opt-title"><Icon name={methodIcon(m.id)} size={15} /> {m.label}</span>
              <span className="sb-opt-price">{fmtUsd(m.base + sh.gross * m.pct)}</span>
              <span className="sb-opt-blurb">{m.blurb}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="sb-field">
        <span className="sb-field-label">Packing</span>
        <div className="sb-packs" role="group" aria-label="Packing">
          {packs.map((p) => {
            const missing = shortOf(p)
            return (
              <button
                key={p.id}
                type="button"
                className={`sb-opt${pack === p.id ? ' is-on' : ''}${missing ? ' is-off' : ''}`}
                aria-pressed={pack === p.id}
                disabled={!!missing}
                onClick={() => !missing && setPack(p.id)}
              >
                <span className="sb-opt-title"><Icon name={packIcon(p.id)} size={15} /> {p.label}</span>
                <span className="sb-opt-blurb">{p.blurb}</span>
                <span className={`sb-opt-need${missing ? ' is-short' : ''}`}>
                  {p.perCard.length === 0 ? 'uses nothing' : p.perCard.map((pc) => `${pc.n * sh.quantity}× ${pc.kind}`).join(' + ')} + 1 mailer{missing ? ` — short ${missing}!` : ''}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <label className="sb-photo-toggle">
        <input type="checkbox" checked={photos} onChange={(e) => setPhotos(e.target.checked)} />
        <span className="sb-photo-box" aria-hidden><Icon name="camera" size={15} /></span>
        <span className="sb-photo-text">
          <b>Take pack-out photos</b>
          <span>free — your evidence in any dispute</span>
        </span>
      </label>
    </Dialog>
  )
}
