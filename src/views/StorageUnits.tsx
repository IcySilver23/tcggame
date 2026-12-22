import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { StorageUnitsSection, StorageOpenResult, StorageCapacity } from '../api'
import { useStore } from '../store'
import { CardImg, FirstUseTip, fmtUsd } from '../components'
import { Button, EmptyState as UiEmpty, ProgressBar } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'

// ---------------------------------------------------------------------------
// Storage & the vault — capacity meter, locker rental, and the graded-slab
// rider policy. The bedroom shelf holds 100 raw cards free; slabs are metered
// separately and stack nowhere without the vault rider.
// ---------------------------------------------------------------------------

function CapacityMeter({ label, icon, used, cap, pct }: { label: string; icon: IconName; used: number; cap: number; pct: number }) {
  const full = pct >= 1
  const tone = full ? 'negative' : pct >= 0.75 ? 'accent' : 'positive'
  return (
    <div className={`st-meter${full ? ' is-full' : ''}`}>
      <div className="st-meter-head">
        <span className="st-meter-label"><Icon name={icon} size={15} />{label}</span>
        <span className="st-meter-count">{used}/{cap}{full ? ' FULL' : ''}</span>
      </div>
      <ProgressBar value={Math.min(100, Math.round(pct * 100))} max={100} tone={tone} label={`${label} capacity`} />
    </div>
  )
}

export function StoragePanel() {
  const { toast, refreshState } = useStore()
  const [cap, setCap] = useState<StorageCapacity | null>(null)
  const [busy, setBusy] = useState(false)
  const [floorDraft, setFloorDraft] = useState('')
  // It used to return null while loading — and forever after a failed fetch —
  // so storage simply vanished with no explanation.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = () =>
    api.storageCapacity()
      .then((c) => { setCap(c); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [])

  if (status === 'error') {
    return (
      <section className="st-panel">
        <UiEmpty
          icon="alert"
          title="Couldn't load your storage"
          text="The local server did not answer. Nothing was changed."
          action={<Button variant="primary" size="sm" onClick={load}>Try again</Button>}
        />
      </section>
    )
  }
  if (!cap) {
    return (
      <section className="st-panel">
        <UiEmpty icon="warehouse" title="Reading your storage…" text="Shelf and vault capacity, your lockers and the overflow policy." />
      </section>
    )
  }

  const act = async (fn: () => Promise<{ ok: boolean; error?: string }>, good: string) => {
    setBusy(true)
    try {
      const r = await fn()
      if (!r.ok) { toast(r.error ?? 'Failed', 'bad'); return }
      toast(good, 'good')
      refreshState()
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="st-panel" aria-label="Your storage">
      <header className="st-panel-head">
        <div className="st-panel-title">
          <span className="st-panel-mark" aria-hidden><Icon name="warehouse" size={18} /></span>
          <h2>Your storage</h2>
        </div>
        {cap.monthlyTotal > 0
          ? <span className="st-bill"><Icon name="receipt" size={14} />storage bills: <b>{fmtUsd(cap.monthlyTotal)}/mo</b></span>
          : <span className="st-bill st-dim">the shelf is free — lockers rent monthly</span>}
      </header>

      <div className="st-meters">
        <CapacityMeter label="Raw cards" icon="box" used={cap.rawOwned} cap={cap.rawCapacity} pct={cap.rawPct} />
        <CapacityMeter label="Graded slabs" icon="trophy" used={cap.slabOwned} cap={cap.slabCapacity} pct={cap.slabPct} />
      </div>

      {cap.slabOwned > 0 && cap.slabOwned > cap.slabCapacity && (
        <div className="st-warn" role="status">
          <Icon name="alert" size={16} />
          <span>
            {cap.slabOwned - cap.slabCapacity} slab{cap.slabOwned - cap.slabCapacity === 1 ? '' : 's'} beyond the vault slots sleep{cap.slabOwned - cap.slabCapacity === 1 ? 's' : ''} at home — disasters can reach them. Rent more vault coverage or move a slab out.
          </span>
        </div>
      )}

      <div className="st-tiers">
        {cap.tiers.map((t) => (
          <article key={t.id} className="st-tier">
            <div className="st-tier-head">
              <span className="st-tier-name"><span className="st-tier-icon" aria-hidden><Icon name="archive" size={16} /></span>{t.label}</span>
              <span className="st-tier-price">{fmtUsd(t.monthly)}<em>/mo</em></span>
            </div>
            <p className="st-tier-blurb">{t.blurb}</p>
            <div className="st-tier-foot">
              <span className="st-tier-slots"><Icon name="plus" size={13} />{t.capacity} card slots</span>
              <Button variant="primary" size="sm" disabled={busy} onClick={() =>
                act(() => api.storageRentLocker(t.id), `${t.label} rented — +${t.capacity} slots, first month paid.`)
              }>Rent</Button>
            </div>
          </article>
        ))}
      </div>

      {cap.lockers.length > 0 && (
        <div className="st-lockers">
          <h3 className="st-subhead"><Icon name="key" size={15} />Your lockers</h3>
          <ul className="st-locker-list">
            {cap.lockers.map((l) => (
              <li key={l.id} className="st-locker-row">
                <span className="st-locker-name"><Icon name="archive" size={15} />{l.label}</span>
                <span className="st-dim">+{l.capacity} slots</span>
                <span className="st-dim">{fmtUsd(l.monthly)}/mo</span>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() =>
                  act(() => api.storageCloseLocker(l.id), 'Locker turned in — key back, one less bill.')
                }>Turn in</Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="st-policy">
        <div className="st-policy-head">
          <div className="st-policy-title">
            <span className="st-policy-icon" aria-hidden><Icon name="repeat" size={16} /></span>
            <div>
              <h3>When the shelf is full</h3>
              <p>What happens to a delivery that doesn't fit:</p>
            </div>
          </div>
          <div className="st-seg" role="group" aria-label="Overflow policy">
            <Button
              variant={cap.overflowPolicy === 'refuse' ? 'primary' : 'ghost'}
              size="sm"
              aria-pressed={cap.overflowPolicy === 'refuse'}
              disabled={busy}
              onClick={() => act(() => api.storageOverflowPolicy('refuse'), 'Overflow policy: refuse — a full shelf turns deliveries away, nothing you own is touched.')}
            >Refuse the buy</Button>
            <Button
              variant={cap.overflowPolicy === 'scrap' ? 'primary' : 'ghost'}
              size="sm"
              aria-pressed={cap.overflowPolicy === 'scrap'}
              disabled={busy}
              onClick={() => act(() => api.storageOverflowPolicy('scrap'), `Overflow policy: auto-scrap — the cheapest bulk sells at ${Math.round(cap.bulkRate * 100)}¢ on the dollar until the delivery fits. Favorites are spared.`)}
            >Auto-scrap for room</Button>
          </div>
        </div>
        <p className="st-note">
          {cap.overflowPolicy === 'refuse'
            ? 'Refuse the buy — market buys and shop shelves bounce with the count; pack rips and lots leave their overflow behind. Nothing you own is ever sold for room.'
            : `Auto-scrap is on for ${cap.overflowSurfaces.map((s) => s.label.toLowerCase()).join(', ')}: each full-shelf buy sells your cheapest spare cardboard first. Favorites, binder pockets, cases, and bulk boxes are never touched.`}
        </p>
        {cap.overflowPolicy === 'scrap' && (
          <div className="st-floor-row">
            <label className="st-floor-label" htmlFor="st-scrap-floor">Floor: never auto-scrap cards worth more than</label>
            <div className="st-floor-ctrl">
              <input
                id="st-scrap-floor"
                className="st-input st-floor-input"
                inputMode="decimal"
                placeholder="$0 (off)"
                value={floorDraft}
                onChange={(e) => setFloorDraft(e.target.value)}
              />
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  const v = Number(floorDraft)
                  if (floorDraft.trim() !== '' && (!Number.isFinite(v) || v < 0)) { toast('Enter a dollar amount, or clear it to disable', 'bad'); return }
                  act(() => api.storageScrapFloor(floorDraft.trim() === '' ? 0 : v), floorDraft.trim() === '' || v <= 0 ? 'Scrap floor cleared — any spare is fair game.' : `Scrap floor set at ${fmtUsd(v)} — collector cardboard stays.`)
                  setFloorDraft('')
                }}
              >Set floor</Button>
              {cap.scrapFloor > 0 && (
                <>
                  <span className="st-floor-badge"><Icon name="shield-check" size={13} />floor at {fmtUsd(cap.scrapFloor)}</span>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() =>
                    act(() => api.storageScrapFloor(0), 'Scrap floor cleared — any spare is fair game.')
                  }>Clear</Button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="st-vault">
        {cap.vault ? (
          <>
            <div className="st-vault-text">
              <span className="st-vault-icon" aria-hidden><Icon name="shield-check" size={17} /></span>
              <p><b>Vault rider active</b> — {cap.vault.capacity} insured slab slots under camera and glass, {fmtUsd(cap.vault.monthly)}/mo. Slabs stored off-site are untouchable: leaks, spills, heat, and break-ins can't reach them.</p>
            </div>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() =>
              act(() => api.storageVaultCancel(), 'Vault rider cancelled — the slabs come home to the dresser.')
            }>Cancel rider</Button>
          </>
        ) : (
          <>
            <div className="st-vault-text">
              <span className="st-vault-icon" aria-hidden><Icon name="shield-check" size={17} /></span>
              <p><b>Vault rider</b> — graded slabs don't stack. {fmtUsd(12)}/mo for 25 insured slab slots beyond your 2 dresser spots — and vault slabs are immune to the insurance disaster roll.</p>
            </div>
            <Button variant="primary" size="sm" disabled={busy} onClick={() =>
              act(() => api.storageVaultSubscribe(), 'Vault rider active — the slabs are safe now.')
            }>Add the rider</Button>
          </>
        )}
      </div>
    </section>
  )
}

export function StorageUnitsView() {
  const { toast, refreshState, openCard } = useStore()
  const [data, setData] = useState<StorageUnitsSection | null>(null)
  const [bid, setBid] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const [openHaul, setOpenHaul] = useState<StorageOpenResult | null>(null)
  const [keep, setKeep] = useState<Set<string>>(new Set())
  const [racksFree, setRacksFree] = useState<number | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const seenWon = useRef<Set<number> | null>(null)
  const prevLeaders = useRef<Map<number, string>>(new Map())

  const load = () => {
    api.storageUnits()
      .then((d) => {
        // A win can land on the hammer tick while you are watching: surface
        // the haul as soon as the locker leaves the block in your favour.
        const wonNow = d.history.filter((h) => h.won)
        if (seenWon.current == null) {
          seenWon.current = new Set(wonNow.map((h) => h.id))
        } else {
          for (const h of wonNow) {
            if (seenWon.current.has(h.id)) continue
            seenWon.current.add(h.id)
            toast(`SOLD — Unit ${h.unit_code} is yours for ${fmtUsd(h.paid ?? 0)}. Go open the door.`, 'good')
            refreshState()
            api.storageOpen(h.id).then((res) => {
              if (res.ok) { setOpenHaul(res); setKeep(new Set()) }
            }).catch(() => {})
          }
        }
        const prev = prevLeaders.current
        for (const u of d.units) {
          const old = prev.get(u.id)
          if (old === 'you' && u.current_bidder !== 'you') {
            toast(`Outbid on unit ${u.unit_code} — ${u.current_bidder} is at ${fmtUsd(u.current_bid)}. Raise or walk.`, 'bad')
          }
          prev.set(u.id, u.current_bidder)
        }
        for (const id of [...prev.keys()]) {
          if (!d.units.some((u) => u.id === id)) prev.delete(id)
        }
        setData(d)
        setStatus('ready')
      })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
    api.storageCapacity().then((c) => setRacksFree(c.rawFree)).catch(() => {})
  }
  useEffect(() => {
    load()
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [])

  const doBid = async (unitId: number, amount: number) => {
    setBusy(true)
    try {
      const r = await api.storageBid(unitId, amount)
      if (!r.ok) { toast(r.error ?? 'Bid failed', 'bad'); load(); return }
      if (r.won) {
        toast(`SOLD — locker is yours for ${fmtUsd(r.paid ?? 0)}. Go open the door.`, 'good')
        const h = await api.storageOpen(unitId)
        if (h.ok) { setOpenHaul(h); setKeep(new Set()) }
        refreshState()
        load()
      } else if (r.outbid || r.counter) {
        toast(`${r.bidder ?? 'A rival'} outbids you at ${fmtUsd(r.current ?? r.counter ?? 0)} — raise or walk.`, 'bad')
        load()
      } else {
        toast(`You lead at ${fmtUsd(r.current ?? amount)} — hammer coming.`, 'good')
        load()
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Bid failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const sortHaul = async () => {
    if (!openHaul?.unit) return
    setBusy(true)
    try {
      const r = await api.storageSort(openHaul.unit.id, [...keep])
      if (r.ok) {
        toast(`Haul sorted — ${r.kept} to the binder, ${r.bulkCount} to scrap for ${fmtUsd(r.bulkCash ?? 0)}.`, 'good')
        setOpenHaul(null)
        refreshState()
        load()
      } else toast(r.error ?? 'Sort failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  if (status === 'error') {
    return (
      <div className="st-page">
        <UiEmpty
          icon="alert"
          title="Couldn't load the locker block"
          text="The local server did not answer. Nothing was bid on."
          action={<Button variant="primary" size="sm" onClick={load}>Try again</Button>}
        />
      </div>
    )
  }
  if (!data) {
    return (
      <div className="st-page">
        <UiEmpty icon="key" title="Walking the lockers…" text="Reading today's delinquent units, their door-gap peek and your history." />
      </div>
    )
  }

  if (openHaul?.ok && openHaul.unit) {
    const cards = openHaul.cards ?? []
    const keptValue = cards.filter((c) => keep.has(c.card_id)).reduce((a, c) => a + c.value, 0)
    const scrapValue = cards.filter((c) => !keep.has(c.card_id)).reduce((a, c) => a + c.value, 0) * (data?.bulkRate ?? 0.08)
    return (
      <div className="st-page">
        <header className="st-hero st-hero-haul">
          <div className="st-hero-main">
            <span className="st-kicker"><Icon name="door" size={14} />Locker haul</span>
            <h1>Unit {openHaul.unit.unit_code} — the haul</h1>
            <p>
              {openHaul.unit.facility} · paid <b>{fmtUsd(openHaul.unit.paid ?? 0)}</b> · contents worth <b>{fmtUsd(openHaul.contentsValue ?? 0)}</b> at market
              {openHaul.collectionFound && (
                <> · <span className="st-collection"><Icon name="trophy" size={14} />A COLLECTION — card-savers, near-mint, the real thing</span></>
              )}
            </p>
          </div>
          <span className="st-hero-mark" aria-hidden><Icon name="door" size={26} /></span>
        </header>

        <section className="st-sort" aria-label="Sort the haul">
          <div className="st-sort-head">
            <h2><Icon name="boxes" size={17} />Sort it: keep for the binder, scrap the rest</h2>
            <div className="st-sort-totals">
              <span className="st-sort-stat"><span>Keeping</span><b>{keep.size}</b><em>{fmtUsd(keptValue)}</em></span>
              <span className="st-sort-stat"><span>Scrap pays</span><b>{fmtUsd(scrapValue)}</b><em>{Math.round((data?.bulkRate ?? 0.08) * 100)}¢ on the dollar, now</em></span>
            </div>
          </div>
          {racksFree != null && keep.size > racksFree && (
            <div className="st-warn" role="status">
              <Icon name="alert" size={15} />
              <span>racks only take {racksFree} more — overflows go to scrap</span>
            </div>
          )}
          <div className="st-sort-actions">
            <Button variant="primary" disabled={busy} onClick={sortHaul} icon="check">Lock it in</Button>
            <Button variant="ghost" onClick={() => setKeep(new Set(cards.map((c) => c.card_id)))} icon="archive">Keep everything</Button>
          </div>
        </section>

        <div className="st-haul-grid">
          {cards.map((c) => {
            const isKept = keep.has(c.card_id)
            return (
              <article key={c.card_id} className={`st-haul-card${isKept ? ' is-kept' : ''}`}>
                <button type="button" className="st-haul-art" aria-label={`Open ${c.name}`} onClick={() => openCard(c.card_id)}>
                  <CardImg src={c.image_small} alt={c.name} cardId={c.card_id} />
                </button>
                <div className="st-haul-body">
                  <div className="st-haul-top">
                    <b className="st-haul-name">{c.name}</b>
                    {c.hidden_collection === 1 && c.value >= 8 && (
                      <span className="st-collection-tag" role="img" aria-label="Part of the found collection" title="Part of the found collection">
                        <Icon name="trophy" size={13} />
                      </span>
                    )}
                  </div>
                  <div className="st-haul-meta">{c.set_name} · {c.condition}</div>
                  <div className="st-haul-foot">
                    <span className="st-haul-value">{fmtUsd(c.value)}</span>
                    <Button
                      variant={isKept ? 'secondary' : 'primary'}
                      size="sm"
                      aria-pressed={isKept}
                      onClick={() =>
                        setKeep((k) => { const n = new Set(k); if (n.has(c.card_id)) n.delete(c.card_id); else n.add(c.card_id); return n })
                      }
                    >
                      {isKept ? <><Icon name="check" size={13} />keeping</> : 'keep'}
                    </Button>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="st-page">
      <header className="st-hero">
        <div className="st-hero-main">
          <span className="st-kicker"><Icon name="warehouse" size={14} />Storage room</span>
          <h1>Storage &amp; Auctions</h1>
          <p>Your shelf holds 100 cards free. Below, delinquent lockers sell sight-unseen — bid, win, and sort the haul: keep what is good, scrap the rest for fast cash.</p>
        </div>
        <span className="st-hero-mark" aria-hidden><Icon name="warehouse" size={26} /></span>
        <div className="st-hero-side">
          <span className="st-chip"><Icon name="gavel" size={14} /><b>{data.units.length}</b> locker{data.units.length === 1 ? '' : 's'} on the block</span>
          {data.history.length > 0 && (
            <span className="st-chip"><Icon name="history" size={14} /><b>{data.history.length}</b> in history</span>
          )}
        </div>
      </header>

      <FirstUseTip surface="storage">
        <div className="st-guide">
          <div className="st-guide-head"><Icon name="key" size={16} />The locker gamble</div>
          <ul className="st-guide-list">
            <li><Icon name="eye" size={15} /><span><b>One look</b> — a door-gap peek and an opening bid — everything else is a read</span></li>
            <li><Icon name="swords" size={15} /><span><b>Better info</b> — other pickers will run the bid up; know when it is worth more to you than to them</span></li>
            <li><Icon name="package" size={15} /><span><b>Keep or scrap</b> — sort the haul card by card — scrap pays ~8¢ on the dollar, cash on the spot</span></li>
            <li><Icon name="boxes" size={15} /><span><b>Rack space</b> — keep only what fits; the rest goes to scrap before it can overflow</span></li>
          </ul>
        </div>
      </FirstUseTip>

      <StoragePanel />

      {data.units.length === 0 && (
        <UiEmpty icon="key" title="No lockers on the block" text="Facilities clear delinquencies every few days — check back." />
      )}

      {data.units.length > 0 && (
        <div className="st-units">
          {data.units.map((u) => {
            const hammerLeft = u.hammer_at ? Math.max(0, Math.ceil((new Date(u.hammer_at).getTime() - Date.now()) / 1000)) : null
            return (
            <article key={u.id} className="st-unit">
              <div className="st-unit-head">
                <div className="st-unit-title">
                  <span className="st-unit-mark" aria-hidden><Icon name="archive" size={16} /></span>
                  <div>
                    <h2>Unit {u.unit_code}</h2>
                    <div className="st-unit-facility"><Icon name="building" size={12} />{u.facility}</div>
                  </div>
                </div>
                <span className={`st-pill${u.minutes_left < 30 ? ' is-urgent' : ''}`}>
                  <Icon name="timer" size={13} />
                  {u.minutes_left >= 60 ? `${Math.round(u.minutes_left / 60)}h left` : `${u.minutes_left}m left`}
                </span>
              </div>

              <div className="st-peek">
                <div className="st-peek-line"><b>Through the door gap:</b> {u.peek.line}</div>
                <div className="st-peek-blurb">{u.peek.label} — {u.peek.blurb}</div>
              </div>

              <div className="st-bid-row">
                <div className="st-bid-stats">
                  <span className="st-bid-cur">
                    Current: <b>{fmtUsd(u.current_bid)}</b>{' '}
                    <span className="st-dim">({u.current_bidder === 'you' ? 'you lead' : u.current_bidder})</span>
                  </span>
                  {hammerLeft != null ? (
                    <span className="st-bid-open"><Icon name="timer" size={12} /> hammer in {hammerLeft}s</span>
                  ) : (
                    <span className="st-bid-open">opening {fmtUsd(u.street_price)}</span>
                  )}
                </div>
                <div className="st-bid-form">
                  <input
                    className="st-input"
                    aria-label={`Bid on unit ${u.unit_code}`}
                    inputMode="decimal"
                    placeholder={u.min_next.toFixed(2)}
                    value={bid[u.id] ?? ''}
                    onChange={(e) => setBid((b) => ({ ...b, [u.id]: e.target.value }))}
                  />
                  <Button
                    variant="primary"
                    disabled={busy || u.current_bidder === 'you'}
                    icon="gavel"
                    onClick={() => {
                      const amt = Number(bid[u.id])
                      if (!Number.isFinite(amt) || amt <= 0) { toast('Enter a bid first', 'bad'); return }
                      doBid(u.id, amt)
                    }}
                  >{u.current_bidder === 'you' ? 'LEADING' : 'PLACE BID'}</Button>
                </div>
              </div>
            </article>
            )
          })}
        </div>
      )}

      {data.history.length > 0 && (
        <section className="st-history" aria-label="Locker history">
          <h2 className="st-subhead"><Icon name="history" size={16} />Locker history</h2>
          <ul className="st-hist-list">
            {data.history.map((h) => (
              <li key={h.id} className="st-hist-row">
                <span className="st-hist-where">{h.facility} · {h.unit_code}</span>
                <span className="st-hist-flavor">{h.flavor_label}</span>
                {h.won ? (
                  <span className="st-hist-nums">
                    <span>paid {fmtUsd(h.paid ?? 0)}</span>
                    <span>worth {fmtUsd(h.contents_value ?? 0)}</span>
                    <b className={(h.profit ?? 0) >= 0 ? 'is-pos' : 'is-neg'}>
                      {(h.profit ?? 0) >= 0 ? '+' : ''}{fmtUsd(h.profit ?? 0)}
                    </b>
                  </span>
                ) : (
                  <span className="st-hist-lost">{h.passed ? 'passed — nobody bid' : 'lost to another bidder'}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
