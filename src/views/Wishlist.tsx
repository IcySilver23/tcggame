import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useStore } from '../store'
import { byNum, byStr, CardImg, fmtUsd, matchesQuery, PriceTag, RarityBadge, SourceBadge } from '../components'
import type { WishlistRow, AgentsSection } from '../api'
import { Icon } from '../ui/icons'
import { Badge, Button, EmptyState as UiEmptyState, Input, LoadingState, ProgressBar, Select, StatTile } from '../ui/components'
import { CardInspect, type InspectItem } from '../ui/CardInspect'

// ---------------------------------------------------------------------------
// Wishlist — the hunt board.
//
// Two jobs hide in here: the cards you're hunting (with a price you'd pay) and
// the agents that hunt them for you overnight. The cards are rows, each one
// carrying its own hunt status: a meter from today's price down to your target,
// a HIT flag when the market is already under it, and inline editors instead of
// browser prompts. The agents get one panel at the bottom where all of them live
// together, because they're a policy, not a per-card chore.
// ---------------------------------------------------------------------------

type HuntFilter = 'all' | 'targets' | 'hits'

const FILTERS: { id: HuntFilter; label: string; verb: string }[] = [
  { id: 'all', label: 'All', verb: 'Everything on the list, in the current sort order' },
  { id: 'targets', label: 'Targets', verb: 'Only cards with a price you decided to pay' },
  { id: 'hits', label: 'Hits', verb: 'Cards already at or under your target — go buy them' },
]

export function WishlistView() {
  const { toast, openCard, refreshState } = useStore()
  const [rows, setRows] = useState<WishlistRow[]>([])
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('added_desc')
  const [filter, setFilter] = useState<HuntFilter>('all')
  const [agents, setAgents] = useState<AgentsSection | null>(null)
  // Loading / ready / failed, said out loud: an empty board and a board that
  // never answered used to look identical.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  // Which row has an open editor, and what's typed in it.
  const [targetFor, setTargetFor] = useState<string | null>(null)
  const [targetDraft, setTargetDraft] = useState('')
  const [agentFor, setAgentFor] = useState<string | null>(null)
  const [agentCap, setAgentCap] = useState('')
  const [agentCond, setAgentCond] = useState('NM')
  const [capDraft, setCapDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [inspect, setInspect] = useState<{ items: InspectItem[]; index: number } | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)

  // A failed refresh keeps the last good board on screen; only a failure with
  // nothing to show becomes the error state.
  const load = () => {
    setStatus((s) => (s === 'ready' ? s : 'loading'))
    api.wishlist()
      .then((r) => { setRows(r); setStatus('ready') })
      .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
    api.agents().then((a) => { setAgents(a); setCapDraft(a.orderCap.toFixed(2)) }).catch(() => {})
  }
  useEffect(() => { load() }, [])

  const priceOf = (r: WishlistRow) => r.price.usd ?? null

  const isHit = (r: WishlistRow) => {
    const p = priceOf(r)
    return r.target_price != null && p != null && p <= r.target_price
  }

  // Return focus once the editor's action button is back in the DOM.
  useEffect(() => {
    if (!focusId) return
    document.getElementById(focusId)?.focus()
    setFocusId(null)
  }, [focusId, rows])

  const closeTargetEditor = (r: WishlistRow) => {
    setTargetFor(null)
    setFocusId(`wish-target-${r.card_id}`)
  }
  const closeAgentEditor = (r: WishlistRow) => {
    setAgentFor(null)
    setFocusId(`wish-agent-${r.card_id}`)
  }

  const armAgent = async (r: WishlistRow, max: number) => {
    setBusy(true)
    try {
      const res = await api.agentsSet(r.card_id, true, max, agentCond)
      if (res.ok) {
        toast(`Agent armed: ${r.name} — auto-buys ${agentCond} at ≤ ${fmtUsd(max)}. Sweeps once a game-day.`, 'good')
        closeAgentEditor(r)
        load(); refreshState()
      } else toast(res.error ?? 'Could not arm the agent', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not arm the agent', 'bad')
    } finally { setBusy(false) }
  }

  const disarmAgent = async (r: WishlistRow) => {
    setBusy(true)
    try {
      const res = await api.agentsSet(r.card_id, false, null, 'NM')
      if (res.ok) { toast(`Agent disarmed: ${r.name}`, 'info'); load() }
      else toast(res.error ?? 'Could not disarm', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not disarm the agent', 'bad')
    } finally { setBusy(false) }
  }

  const saveTarget = async (r: WishlistRow, raw: string) => {
    const trimmed = raw.trim()
    let target: number | null = null
    if (trimmed !== '') {
      const value = Number(trimmed)
      if (!Number.isFinite(value) || value <= 0) { toast('Enter a target above $0, or clear it', 'bad'); return }
      target = Math.max(0.01, Math.round(value * 100) / 100)
    }
    try {
      const res = await api.setWishlistAlert(r.card_id, target)
      if (!res.ok) { toast('Could not save the target', 'bad'); return }
      toast(target ? `Alert set at ${fmtUsd(target)} — fires when the market drops to it.` : 'Alert cleared')
      closeTargetEditor(r)
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the target', 'bad')
    }
  }

  const saveCap = async () => {
    const cap = Number(capDraft.trim())
    if (!Number.isFinite(cap) || cap < 1) { toast('Cap must be at least $1', 'bad'); return }
    try {
      const res = await api.agentsCap(cap)
      if (res.ok) { toast(`Agent per-order cash cap: ${fmtUsd(cap)}`, 'good'); load() }
      else toast(res.error ?? 'Rejected', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the cap', 'bad')
    }
  }

  const runNow = async () => {
    setBusy(true)
    try {
      const res = await api.agentsRun()
      if (res.ok) {
        const buys = res.buys ?? []
        if (buys.length === 0) toast('Agents swept the feeds — nothing at or under cap right now.', 'info')
        else { toast(`${buys.length} buy${buys.length === 1 ? '' : 's'}: ${buys.map((b) => b.name).join(', ')}`, 'good'); refreshState() }
        load()
      } else toast(res.error ?? 'Sweep failed', 'bad')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Sweep failed', 'bad')
    } finally { setBusy(false) }
  }

  const submitAgent = (r: WishlistRow) => {
    const max = Number(agentCap.trim())
    if (!Number.isFinite(max) || max < 0.5) { toast('Enter a cap of at least $0.50', 'bad'); return }
    void armAgent(r, max)
  }

  const remove = async (r: WishlistRow) => {
    try {
      await api.wishlistToggle(r.card_id)
      toast('Removed from wishlist')
      load()
      refreshState()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the wish', 'bad')
    }
  }

  const totals = useMemo(() => ({
    all: rows.reduce((a, r) => a + (priceOf(r) ?? 0), 0),
    targets: rows.filter((r) => r.target_price != null).length,
    hits: rows.filter(isHit).length,
  }), [rows])

  const shown = useMemo(() => {
    let out = rows.filter((r) => matchesQuery(r, q, (x) => [x.name, x.set_name, x.rarity]))
    if (filter === 'targets') out = out.filter((r) => r.target_price != null)
    if (filter === 'hits') out = out.filter(isHit)
    const sorters: Record<string, (a: WishlistRow, b: WishlistRow) => number> = {
      added_desc: byStr((r) => r.added_at, 'desc'),
      added_asc: byStr((r) => r.added_at, 'asc'),
      price_desc: byNum((r) => r.price.usd, 'desc'),
      price_asc: byNum((r) => r.price.usd, 'asc'),
      name_asc: byStr((r) => r.name, 'asc'),
      set_asc: byStr((r) => r.set_name, 'asc'),
    }
    return [...out].sort(sorters[sort] ?? sorters.added_desc)
  }, [rows, q, sort, filter])

  const inspectItems = useMemo<InspectItem[]>(() => shown.map((r) => {
    const price = priceOf(r)
    const hit = isHit(r)
    const note = r.target_price != null
      ? `Your target: ${fmtUsd(r.target_price)}${hit ? ' · target hit' : ''}${r.agent_enabled ? ' · agent armed' : ''}`
      : r.agent_enabled ? 'Agent armed, no target set yet.' : 'No target set yet.'
    return {
      cardId: r.card_id,
      name: r.name,
      setName: r.set_name,
      rarity: r.rarity,
      imageSmall: r.image_small,
      priceUsd: price,
      valueLabel: 'Market price',
      note,
    }
  }), [shown])

  const openInspect = (r: WishlistRow) => {
    const idx = shown.findIndex((x) => x.card_id === r.card_id)
    setInspect({ items: inspectItems, index: idx < 0 ? 0 : idx })
  }

  const shownValue = shown.reduce((a, r) => a + (priceOf(r) ?? 0), 0)
  const hasFilters = !!(q || sort !== 'added_desc' || filter !== 'all')
  const clearFilters = () => { setQ(''); setSort('added_desc'); setFilter('all') }
  const filterCount = (id: HuntFilter) => (id === 'all' ? rows.length : id === 'targets' ? totals.targets : totals.hits)

  return (
    <div className="cg-page cg-wishlist-page">
      <header className="cg-hero">
        <div className="cg-hero-main">
          <div className="cg-kicker"><Icon name="star" size={13} /> Hunt board</div>
          <h1>Wishlist</h1>
          <p>Cards you're hunting — priced live, with a target you'd actually pay and agents that buy for you.</p>
        </div>
      </header>

      {status === 'error' ? (
        <div className="cg-panel">
          <UiEmptyState
            icon="alert"
            title="Couldn't load the hunt board"
            text="The local server did not answer. Nothing on your list was changed."
            action={<Button variant="primary" onClick={load}>Try again</Button>}
          />
        </div>
      ) : status === 'loading' ? (
        <div className="cg-panel"><LoadingState text="Opening the hunt board…" /></div>
      ) : rows.length === 0 ? (
        <div className="cg-panel">
          <UiEmptyState
            icon="star"
            title="Nothing on the hunt board"
            text="Open any card from the market or your collection and add it to your wishlist. Set a target and the board watches the price for you."
            action={<Button variant="primary" icon="store" onClick={() => { window.location.hash = '#/market' }}>Browse the market</Button>}
          />
        </div>
      ) : (
        <>
          <div className="cg-binder-stats cg-wish-stats">
            <StatTile label="To acquire all" value={fmtUsd(totals.all)} icon="coins" tone="accent" />
            <StatTile label="Wishes" value={rows.length} icon="star" />
            <StatTile label="Targets" value={totals.targets} icon="tag" />
            <StatTile label="Hits" value={totals.hits} icon="check-circle" tone={totals.hits > 0 ? 'positive' : 'default'} />
            {agents && agents.armed.length > 0 && (
              <StatTile label="Agents on duty" value={agents.armed.length} note={`cap ${fmtUsd(agents.orderCap)} per buy`} icon="repeat" tone="positive" />
            )}
          </div>

          <div className="cg-toolbar">
            <div className="cg-toolbar-row cg-toolbar-filters">
              <Input
                leading="search"
                type="search"
                className="cg-search"
                aria-label="Search the hunt board"
                placeholder="Search wishes…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <div className="cg-filter-scroll">
                <div className="cg-seg cg-wish-filters" role="group" aria-label="Wishlist filters">
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={filter === f.id ? 'is-on' : ''}
                      aria-pressed={filter === f.id}
                      title={f.verb}
                      onClick={() => setFilter(f.id)}
                    >
                      {f.label}
                      <span className="cg-seg-count">{filterCount(f.id)}</span>
                    </button>
                  ))}
                </div>
                <Select aria-label="Sort wishlist" className="cg-select" value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="added_desc">Recently added</option>
                  <option value="added_asc">Oldest wishes</option>
                  <option value="price_desc">Price high→low</option>
                  <option value="price_asc">Cheapest first</option>
                  <option value="name_asc">Name A→Z</option>
                  <option value="set_asc">By set</option>
                </Select>
              </div>
            </div>
            <div className="cg-toolbar-row cg-toolbar-row-2">
              <div className="cg-toolbar-right">
                <span className="cg-result">{shown.length} of {rows.length} · {fmtUsd(shownValue)}</span>
                {hasFilters && <button type="button" className="cg-clear" onClick={clearFilters}>Clear filters</button>}
              </div>
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="cg-panel">
              <UiEmptyState
                icon={filter === 'hits' ? 'check-circle' : filter === 'targets' ? 'tag' : 'search'}
                title={filter === 'hits' ? 'No hits yet' : filter === 'targets' ? 'No targets set' : 'Nothing matches'}
                text={filter === 'hits'
                  ? 'Every price is still above your targets. The board fires the moment one drops to it.'
                  : filter === 'targets'
                    ? 'Set a target on a card and it moves here — the market fires the alert when it gets there.'
                    : 'Try a different search, or switch back to All.'}
                action={hasFilters ? <Button variant="primary" onClick={clearFilters}>Clear filters</Button> : undefined}
              />
            </div>
          ) : (
            <div className="cg-wish-list">
              {shown.map((r) => {
                const price = priceOf(r)
                const hit = isHit(r)
                const gap = r.target_price != null && price != null ? price - r.target_price : null
                // How close today's price is to the target: full bar = already there.
                const pct = r.target_price != null && price != null && price > 0
                  ? Math.min(1, r.target_price / price)
                  : hit ? 1 : 0
                const editing = targetFor === r.card_id
                const arming = agentFor === r.card_id
                return (
                  <article key={r.card_id} className={`cg-wish-row${hit ? ' is-hit' : ''}`}>
                    <button
                      type="button"
                      className="cg-wish-art"
                      onClick={() => void openCard(r.card_id)}
                      aria-label={`Open ${r.name} details`}
                    >
                      <CardImg src={r.image_small} alt={r.name} cardId={r.card_id} rarity={r.rarity} noZoom />
                    </button>
                    <div className="cg-wish-body">
                      <div className="cg-wish-head">
                        <div className="cg-wish-id">
                          <button type="button" className="cg-wish-name" onClick={() => void openCard(r.card_id)}>{r.name}</button>
                          <div className="cg-wish-sub">
                            <RarityBadge rarity={r.rarity} />
                            <span>{r.set_name}</span>
                          </div>
                        </div>
                        <div className="cg-wish-top-actions">
                          <button
                            type="button"
                            className="cg-wish-iconbtn"
                            aria-label={`Inspect ${r.name} full screen`}
                            title="Inspect full screen"
                            onClick={() => openInspect(r)}
                          >
                            <Icon name="maximize" size={15} />
                          </button>
                          <button
                            type="button"
                            className="cg-wish-iconbtn is-danger"
                            aria-label={`Remove ${r.name} from wishlist`}
                            title="Remove from wishlist"
                            onClick={() => void remove(r)}
                          >
                            <Icon name="x" size={15} />
                          </button>
                        </div>
                      </div>

                      <div className="cg-wish-market">
                        <PriceTag price={r.price} />
                        <SourceBadge price={r.price} />
                        {hit && <Badge tone="positive">Target hit</Badge>}
                      </div>

                      {r.target_price != null ? (
                        <div className="cg-wish-target">
                          <ProgressBar value={pct * 100} tone={hit ? 'positive' : 'accent'} label={`${r.name} target progress`} />
                          <div className="cg-wish-target-line">
                            {hit ? (
                              <span className="cg-wish-hit">
                                <Badge tone="positive">HIT</Badge> Market {fmtUsd(price!)} is at or under your {fmtUsd(r.target_price)}. Go buy it.
                              </span>
                            ) : (
                              <span>Target {fmtUsd(r.target_price)}{gap != null && gap > 0 && <span className="cg-wish-gap"> · {fmtUsd(gap)} to go</span>}</span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="cg-wish-target-line is-empty">No target — set one and this row watches the price for you.</div>
                      )}

                      {editing ? (
                        <div
                          className="cg-wish-editor"
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') { e.stopPropagation(); closeTargetEditor(r) }
                          }}
                        >
                          <span className="cg-field-label">Alert when market ≤</span>
                          <Input
                            className="cg-wish-amount"
                            inputMode="decimal"
                            autoFocus
                            placeholder="dollars"
                            aria-label="Target price"
                            value={targetDraft}
                            onChange={(e) => setTargetDraft(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') void saveTarget(r, targetDraft) }}
                          />
                          <Button size="sm" variant="primary" onClick={() => void saveTarget(r, targetDraft)}>Save</Button>
                          {r.target_price != null && <Button size="sm" variant="ghost" onClick={() => void saveTarget(r, '')}>Clear</Button>}
                          <Button size="sm" variant="ghost" onClick={() => closeTargetEditor(r)}>Cancel</Button>
                        </div>
                      ) : arming ? (
                        <div
                          className="cg-wish-editor"
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') { e.stopPropagation(); closeAgentEditor(r) }
                          }}
                        >
                          <span className="cg-field-label">Auto-buy</span>
                          <Select className="cg-wish-cond" aria-label="Auto-buy condition" value={agentCond} onChange={(e) => setAgentCond(e.target.value)}>
                            {(agents?.conditions ?? ['NM', 'LP', 'MP']).map((c) => <option key={c} value={c}>{c}</option>)}
                          </Select>
                          <span className="cg-field-label">at ≤</span>
                          <Input
                            className="cg-wish-amount"
                            inputMode="decimal"
                            autoFocus
                            placeholder="cap"
                            aria-label="Auto-buy price cap"
                            value={agentCap}
                            onChange={(e) => setAgentCap(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') submitAgent(r) }}
                          />
                          <Button size="sm" variant="primary" loading={busy} onClick={() => submitAgent(r)}>Arm</Button>
                          <Button size="sm" variant="ghost" onClick={() => closeAgentEditor(r)}>Cancel</Button>
                        </div>
                      ) : (
                        <div className="cg-wish-actions">
                          <Button
                            id={`wish-target-${r.card_id}`}
                            size="sm"
                            variant="secondary"
                            icon="tag"
                            onClick={() => {
                              setAgentFor(null)
                              setTargetFor(r.card_id)
                              setTargetDraft(r.target_price != null ? r.target_price.toFixed(2) : (price != null ? (price * 0.85).toFixed(2) : ''))
                            }}
                          >
                            {r.target_price != null ? 'Edit target' : 'Set target'}
                          </Button>
                          <Button
                            id={`wish-agent-${r.card_id}`}
                            size="sm"
                            variant={r.agent_enabled ? 'primary' : 'secondary'}
                            icon={r.agent_enabled ? 'check-circle' : 'repeat'}
                            title={r.agent_enabled
                              ? 'Disarm this agent'
                              : 'Arm a standing auto-buy: sweeps the market feed and BidBay once a game-day, buys at or under your cap'}
                            onClick={() => {
                              if (r.agent_enabled) { void disarmAgent(r); return }
                              setTargetFor(null)
                              setAgentFor(r.card_id)
                              setAgentCap((r.agent_max_price ?? r.target_price ?? price ?? 0).toFixed(2))
                            }}
                          >
                            {r.agent_enabled ? `Agent on · ≤ ${fmtUsd(r.agent_max_price ?? r.target_price ?? 0)}` : 'Arm agent'}
                          </Button>
                        </div>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </>
      )}

      {agents && (agents.armed.length > 0 || rows.length > 0) && (
        <section className="cg-panel cg-wish-agents">
          <div className="cg-wish-agents-head">
            <div className="cg-wish-agents-title"><Icon name="repeat" size={15} /> Agents</div>
            <span>
              {agents.armed.length > 0
                ? `${agents.armed.length} on duty · ${fmtUsd(agents.orderCap)} cap per buy`
                : 'none armed — arm one from any wish'}
            </span>
          </div>

          {agents.armed.length === 0 ? (
            <p className="cg-wish-note">
              An armed agent sweeps the market feed and BidBay once per game-day and auto-buys a listed lot at or under your cap.
              It never pays distributor price, and one sweep can't spend more than the cash cap below.
            </p>
          ) : (
            <>
              <div className="cg-wish-agent-list">
                {agents.armed.map((a) => (
                  <span key={a.cardId} className="cg-wish-agent-chip" title={`Auto-buys ${a.condition} at ≤ ${fmtUsd(a.cap)} on the market feed and BidBay`}>
                    <Icon name="check-circle" size={12} /> {a.name} · ≤ {fmtUsd(a.cap)} · {a.condition}
                    {a.needsTarget && <span className="cg-wish-gap"> (no target)</span>}
                  </span>
                ))}
              </div>
              <div className="cg-wish-cap-row">
                <span className="cg-field-label">Per-buy / per-sweep cash cap</span>
                <Input
                  className="cg-wish-amount"
                  inputMode="decimal"
                  aria-label="Per-buy and per-sweep cash cap"
                  value={capDraft}
                  onChange={(e) => setCapDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void saveCap() }}
                />
                <Button size="sm" variant="secondary" onClick={() => void saveCap()}>Save cap</Button>
                <Button size="sm" variant="primary" icon="search" loading={busy} className="cg-wish-sweep" onClick={() => void runNow()}>Sweep now</Button>
              </div>
              <p className="cg-wish-note">Sweeps run overnight; sweep manually any time. Listed lots only — agents never pay distributor market price.</p>
            </>
          )}
        </section>
      )}

      {inspect && inspect.items[inspect.index] && (
        <CardInspect
          items={inspect.items}
          index={inspect.index}
          onIndexChange={(index) => setInspect((cur) => (cur ? { ...cur, index } : cur))}
          onClose={() => setInspect(null)}
          onOpenDetails={(cardId) => { setInspect(null); void openCard(cardId) }}
        />
      )}
    </div>
  )
}
