import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { gameDayEtaFor } from '../lib/gameday'
import type { GradingReveal, GradingService, GradingStats } from '../api'
import { useStore } from '../store'
import { byNum, byStr, CardImg, fmtUsd, GRADE_BADGE, GradeRevealModal, matchesQuery, SearchInput, SlabCard, SortSelect } from '../components'
import { Button } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'

// ---------------------------------------------------------------------------
// Grading — the lab.
//
// Three jobs live here and the old screen rendered all three as tables: a
// candidate table with eight columns (Card · Raw · Best service · Gem chance ·
// Expected profit · If gem · Edge · button), a nine-column ROI-per-service
// table, a pending table and a nine-column sales table. At this game's width
// exactly one column of each was readable, and the four headline numbers were
// four full-width panels above it all.
//
// So the shape is now: what the operation has made (one hero), what is worth
// grading right now (rows with the GRADE button attached), what is in the lab,
// what each service returns, and what sold. Same endpoints, same maths, same
// reveal ceremony. Phase 5 rebuilds the surface as a themed workstation.
// ---------------------------------------------------------------------------

const SERVICE_NAME: Record<string, string> = {
  standard: 'PSA Standard Grading',
  express: 'PSA Express Grading',
  premium: 'PSA Premium Grading',
  beckett: 'Beckett Grading (BGS)',
  cgc: 'CGC Cards Grading',
  psa_special: 'PSA Special',
}

function BenchHead({ icon, title, meta, sub }: { icon: IconName; title: string; meta?: string; sub?: string }) {
  return (
    <div className="gd-sec-head">
      <div className="gd-sec-title">
        <span className="gd-sec-ico"><Icon name={icon} size={16} /></span>
        <h2>{title}</h2>
        {meta && <span className="gd-sec-meta">{meta}</span>}
      </div>
      {sub && <p className="gd-sec-sub">{sub}</p>}
    </div>
  )
}

export function GradingView() {
  const { toast, refreshState, openCard, state, rushShortcut, setRushShortcut } = useStore()
  const [stats, setStats] = useState<GradingStats | null>(null)
  const [services, setServices] = useState<GradingService[]>([])
  const [pending, setPending] = useState<{ id: number; name: string; image_small: string | null; card_id: string; grading_service: string | null; grading_due_at: string; condition: string }[]>([])
  const [submitting, setSubmitting] = useState<number | null>(null)
  const [candQ, setCandQ] = useState('')
  const [candSort, setCandSort] = useState('edge_desc')
  const [rushOnly, setRushOnly] = useState(false)
  // Reveal ceremony: /api/grading/pending resolves due grades server-side and
  // hands each verdict back EXACTLY ONCE — a load() that takes g.pending and
  // drops g.revealed destroys the ceremony for good. Queue every fresh verdict
  // (toasting each) and walk through them one at a time; the seen-set keeps a
  // 20s re-poll from ever re-opening a closed reveal.
  const [revealQueue, setRevealQueue] = useState<GradingReveal[]>([])
  const revealedIds = useRef(new Set<number>())
  const reveal = revealQueue[0] ?? null
  const closeReveal = () => setRevealQueue((q) => q.slice(1))

  const load = useCallback(async () => {
    try {
      // Ask the lab FIRST — before stats/services — so this poll is the one
      // that captures the verdict (anything else that resolves grades first
      // spends them silently).
      const g = await api.gradingPending()
      setPending(g.pending)
      const fresh = g.revealed.filter((r) => !revealedIds.current.has(r.inventoryId))
      for (const r of fresh) {
        revealedIds.current.add(r.inventoryId)
        toast(`${r.name} came back ${r.gradeLabel}!`, r.value >= r.costBasis ? 'good' : 'bad')
      }
      if (fresh.length > 0) setRevealQueue((q) => [...q, ...fresh])
      setStats(await api.gradingStats())
      setServices(await api.gradingServices())
    } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(load, 20000) // grades resolve on the game tick — poll for reveals
    return () => clearInterval(t)
  }, [load])

  // One-shot from Home's rush shortcut: land pre-filtered to rush-eligible cards.
  useEffect(() => {
    if (rushShortcut) {
      setRushOnly(true)
      setRushShortcut(false)
    }
  }, [rushShortcut, setRushShortcut])

  const roiTone = (roi: number | null) => (roi == null ? 'is-muted' : roi >= 0 ? 'is-up' : 'is-down')

  const submit = async (c: { inventoryId: number; serviceId: string; serviceName: string; taxSavings: { honest: number } }) => {
    setSubmitting(c.inventoryId)
    try {
      const res = await api.gradingSubmit(c.inventoryId, c.serviceId)
      toast(
        `Off to ${c.serviceName} (${fmtUsd(res.cost)}) — deductible next filing${c.taxSavings.honest > 0 ? `, saves ~${fmtUsd(c.taxSavings.honest)} in tax` : ''}`,
        'good',
      )
      await load()
      refreshState()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Submit failed', 'bad')
    } finally {
      setSubmitting(null)
    }
  }

  const shownCandidates = useMemo(() => {
    const all = stats?.candidates ?? []
    // Rush filter: the cards the $10 line is the play for — candidates whose
    // best service IS the special (it accepts raw ≥ its floor; grails still
    // route to express/premium). If the event ends mid-filter, it no-ops
    // instead of emptying the list.
    const rushActive = stats?.rush?.active ?? false
    const out = all.filter(
      (c) => matchesQuery(c, candQ, (x) => [x.name, x.set, x.condition, x.serviceName]) &&
        (!rushOnly || !rushActive || c.serviceId === 'psa_special'),
    )
    const sorters: Record<string, (a: typeof all[number], b: typeof all[number]) => number> = {
      edge_desc: byNum((c) => c.edge, 'desc'),
      profit_desc: byNum((c) => c.expectedProfit, 'desc'),
      gem_desc: byNum((c) => c.gemChance, 'desc'),
      raw_asc: byNum((c) => c.rawValue, 'asc'),
      raw_desc: byNum((c) => c.rawValue, 'desc'),
      name_asc: byStr((c) => c.name, 'asc'),
    }
    return [...out].sort(sorters[candSort] ?? sorters.edge_desc)
  }, [stats, candQ, candSort, rushOnly])

  const gemRate = stats?.totals.gemRate
  const maxDist = Math.max(1, ...(stats?.distribution ?? []).map((d) => d.n))
  const held = Math.max(0, stats?.totals.heldCount ?? 0)
  const soldCount = stats?.totals.soldCount ?? 0
  const net = stats?.totals.net ?? 0
  const gemsLine = gemRate != null
    ? <>gem rate <b>{gemRate}%</b></>
    : soldCount > 0
      ? `${soldCount} slab${soldCount === 1 ? '' : 's'} sold · no grade on file`
      : 'no results back yet'

  return (
    <div className="gd">
      <header className="gd-hero">
        <div className="gd-hero-main">
          <span className="gd-kicker"><Icon name="microscope" size={14} /> Grading lab · Workstation</span>
          <h1>Grading</h1>
          <p>Your grading operation — what's worth slabbing, what's in the queue, and what the lab has actually been worth.</p>
        </div>
        <div className="gd-net">
          <span className="gd-net-label">Net — profit + held − spent</span>
          <strong className={net < 0 ? 'is-down' : undefined}>{fmtUsd(stats?.totals.net)}</strong>
          <span className="gd-net-sub">{gemsLine}</span>
        </div>
      </header>

      <div className="gd-stats" role="group" aria-label="Grading totals">
        <div className="gd-stat">
          <span className="gd-stat-icon"><Icon name="wallet" size={17} /></span>
          <span className="gd-stat-lbl">Spent</span>
          <b className="gd-stat-val">{fmtUsd(stats?.totals.spent)}</b>
          <span className="gd-stat-note">{stats?.totals.submitted ?? 0} submitted</span>
        </div>
        <div className="gd-stat">
          <span className="gd-stat-icon"><Icon name="banknote" size={17} /></span>
          <span className="gd-stat-lbl">Realized</span>
          <b className={`gd-stat-val ${(stats?.totals.profit ?? 0) < 0 ? 'is-down' : 'is-up'}`}>{fmtUsd(stats?.totals.profit)}</b>
          <span className="gd-stat-note">{stats?.totals.soldCount ?? 0} slab{stats?.totals.soldCount === 1 ? '' : 's'} sold</span>
        </div>
        <div className="gd-stat">
          <span className="gd-stat-icon"><Icon name="layers" size={17} /></span>
          <span className="gd-stat-lbl">Held</span>
          <b className="gd-stat-val">{fmtUsd(stats?.totals.unrealized)}</b>
          <span className="gd-stat-note">{held} slab{held === 1 ? '' : 's'} on the shelf</span>
        </div>
        <div className="gd-stat">
          <span className="gd-stat-icon"><Icon name="microscope" size={17} /></span>
          <span className="gd-stat-lbl">In the lab</span>
          <b className="gd-stat-val">{pending.length}</b>
          <span className="gd-stat-note">{pending.length === 0 ? 'queue clear' : 'waiting on a verdict'}</span>
        </div>
      </div>

      {(() => {
        const rush = stats?.rush
        if (!rush || (!rush.active && rush.backlogDays <= 0)) return null
        if (rush.active) {
          return (
            <div className="gd-rush">
              <div className="gd-rush-head">
                <span className="gd-rush-title"><Icon name="tag" size={15} /> PSA Special — live</span>
                <span className="gd-pill is-accent">slabs +{Math.round((rush.slabPremium - 1) * 100)}%</span>
                {rush.specialOpen
                  ? <span className="gd-pill is-good"><Icon name="timer" size={12} /> quota {rush.quotaUsed}/{rush.quotaTotal} · {Math.max(0, rush.quotaUsed - (rush.npcUsed ?? 0))} yours</span>
                  : <span className="gd-pill is-bad">quota gone</span>}
              </div>
              <p className="gd-rush-copy">
                $10 a card, and the whole scene is in line. Slabs you already own sell into the premium; cards submitted now wait
                ~{rush.backlogDays}d in the same queue that ends the party. Ends {new Date(rush.endsAt ?? Date.now()).toLocaleDateString()}.
              </p>
            </div>
          )
        }
        return (
          <div className="gd-rush is-backlog">
            <div className="gd-rush-head">
              <span className="gd-rush-title"><Icon name="clock" size={15} /> Backlog hangover</span>
            </div>
            <p className="gd-rush-copy">
              The rush is over, the queue isn't: ~<b>{rush.backlogDays}</b> extra game-days on every
              submission, and slab prices still carry +{Math.round((rush.slabPremium - 1) * 100)}% while the scene waits it out.
            </p>
          </div>
        )
      })()}

      {(stats?.candidates ?? []).length > 0 ? (
        <section className="gd-panel">
          <BenchHead
            icon="scale"
            title="Worth grading now"
            meta={`${shownCandidates.length} of ${(stats?.candidates ?? []).length}`}
            sub="Expected graded value uses your grade odds per condition and real graded comps, minus the 10% sale fee and the grading fee — compared against selling the card raw."
          />
          <div className="gd-tools">
            <div className="gd-search">
              <Icon name="search" size={15} />
              <SearchInput value={candQ} onChange={setCandQ} placeholder="Search gradeable cards…" />
            </div>
            <div className="gd-sort">
              <SortSelect
                value={candSort}
                onChange={setCandSort}
                options={[
                  { value: 'edge_desc', label: 'Sort: Best grading edge' },
                  { value: 'profit_desc', label: 'Sort: Expected profit' },
                  { value: 'gem_desc', label: 'Sort: Gem chance' },
                  { value: 'raw_desc', label: 'Sort: Priciest raw cards' },
                  { value: 'raw_asc', label: 'Sort: Cheapest raw cards' },
                  { value: 'name_asc', label: 'Sort: Name A→Z' },
                ]}
              />
            </div>
          </div>
          {stats?.rush?.active && (
            <button
              type="button"
              className={`gd-rush-filter${rushOnly ? ' is-on' : ''}`}
              aria-pressed={rushOnly}
              onClick={() => setRushOnly((v) => !v)}
              title={`Cards where the $10 special is the best play — it accepts raw ≥ ${fmtUsd(stats.rush.minRawValue)}; quota ${stats.rush.quotaUsed}/${stats.rush.quotaTotal}`}
            >
              <Icon name="tag" size={13} /> Rush-eligible only {rushOnly && <Icon name="check" size={13} />}
            </button>
          )}

          {shownCandidates.length === 0 ? (
            <p className="gd-empty-copy">Nothing matches — clear the search{rushOnly ? ' or the rush filter' : ''}.</p>
          ) : (
            <div className="gd-cand-list">
              {shownCandidates.map((c) => {
                const pristineNote = c.serviceId === 'cgc' && c.pristineChance == null
                  ? 'inspect for Pristine odds'
                  : c.pristineChance != null && c.pristineChance > 0
                    ? `${c.pristineChance}% ${c.serviceId === 'cgc' ? 'Pristine' : 'Black Label'}`
                    : null
                return (
                  <article key={c.inventoryId} className="gd-cand">
                    <button type="button" className="gd-cand-art" onClick={() => openCard(c.cardId)} aria-label={`Open ${c.name}`}>
                      <CardImg src={c.image} alt={c.name} cardId={c.cardId} />
                    </button>
                    <div className="gd-cand-body">
                      <div className="gd-cand-top">
                        <div className="gd-cand-title">
                          <button type="button" className="gd-cand-name" onClick={() => openCard(c.cardId)}>{c.name}</button>
                          <div className="gd-cand-meta">
                            <span>{c.set}</span>
                            <span className="gd-cond">{c.condition}</span>
                          </div>
                        </div>
                        <div className="gd-edge" title="Expected edge over selling raw, after fees">
                          <span>Edge</span>
                          <b>{c.edge >= 0 ? '+' : ''}{fmtUsd(c.edge)}</b>
                        </div>
                      </div>

                      <div className="gd-cand-service">
                        <span>raw {fmtUsd(c.rawValue)}</span>
                        <span aria-hidden>·</span>
                        <b>{c.serviceName}</b>
                        <span>({fmtUsd(c.cost)})</span>
                      </div>

                      <div className="gd-metrics">
                        <div className="gd-metric">
                          <span>Gem chance</span>
                          <b>{c.gemChance}% gem</b>
                        </div>
                        <div className="gd-metric">
                          <span>Profit</span>
                          <b>{fmtUsd(c.expectedProfit)}</b>
                        </div>
                        <div className="gd-metric">
                          <span>If top grade</span>
                          <b>{fmtUsd(c.upside)}</b>
                        </div>
                      </div>
                      {pristineNote && <div className="gd-pristine">{pristineNote}</div>}

                      <div className="gd-cand-foot">
                        <span
                          className={`gd-tax-note${c.taxSavings.honest > 0 ? ' has-benefit' : ''}`}
                          title={`Grading fees are deductible: saves ~${fmtUsd(c.taxSavings.honest)} at your ${Math.round(c.taxSavings.bracketRate * 100)}% bracket`}
                        >
                          <Icon name="receipt" size={13} />
                          {c.taxSavings.honest > 0 ? `−${fmtUsd(c.taxSavings.honest)} tax` : 'no tax benefit'}
                        </span>
                        <Button
                          variant="primary"
                          size="sm"
                          icon="scale"
                          disabled={submitting === c.inventoryId}
                          onClick={() => submit(c)}
                        >
                          {submitting === c.inventoryId ? 'Submitting…' : 'Grade'}
                        </Button>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      ) : stats && (stats.ownedRaw ?? 0) > 0 ? (
        <section className="gd-panel">
          <BenchHead
            icon="scale"
            title="Worth grading now"
            meta={`0 of ${stats.ownedRaw} raw card${stats.ownedRaw === 1 ? '' : 's'} clear the bar`}
            sub={stats.floor
              ? `${stats.floor.name} costs ${fmtUsd(stats.floor.cost)} and only takes cards worth ${fmtUsd(stats.floor.minRawValue)}+ raw. After that fee and the 10% sale fee, nothing in your binder is worth slabbing yet — sell those raw at the Buylist, and this list fills itself when a pack hands you a card that earns the plastic.`
              : 'After the grading fee and the 10% sale fee, nothing in your binder is worth slabbing yet. Sell those raw at the Buylist, and this list fills itself when a pack hands you a card that earns the plastic.'}
          />
        </section>
      ) : null}

      <div className="gd-two">
        <section className="gd-panel">
          <BenchHead
            icon="factory"
            title={`In the lab (${pending.length})`}
            meta={pending.length === 0 ? 'nothing in transit' : 'verdicts pop when they land'}
          />
          {pending.length === 0 ? (
            <p className="gd-empty-copy">
              Nothing out for grading. A card has to clear the fee before it appears above as a candidate; once submitted, its verdict waits here for {state?.day?.lengthHours ?? 2}h game-days.
            </p>
          ) : (
            <div className="gd-pending-list">
              {pending.map((p) => {
                const msLeft = new Date(p.grading_due_at).getTime() - Date.now()
                // Game-days are 12h or 24h per the save's setting — day-scale ETAs, then h/m as the reveal closes.
                const back = gameDayEtaFor(state?.day?.lengthHours ?? 2, msLeft)
                return (
                  <button type="button" className="gd-pending" key={p.id} onClick={() => openCard(p.card_id)} title={`Open ${p.name}`}>
                    <span className="gd-pending-slab" aria-hidden>
                      <SlabCard src={p.image_small} alt={p.name} grade={p.grading_service === 'beckett' ? 'BGS10' : p.grading_service === 'cgc' ? 'CGC10' : 'PSA10'} />
                    </span>
                    <span className="gd-pending-main">
                      <b className="gd-pending-name">{p.name}</b>
                      <span className="gd-pending-svc">{SERVICE_NAME[p.grading_service ?? ''] ?? p.grading_service ?? '—'}</span>
                    </span>
                    <span className="gd-pending-eta">
                      <b>{back}</b>
                      <span>to go</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <section className="gd-panel">
          <BenchHead icon="chart" title="ROI by service" meta="profit + held − fees, ÷ fees" />
          {(stats?.services ?? []).length === 0 ? (
            <p className="gd-empty-copy">No grading history yet — the first slab writes this table.</p>
          ) : (
            <div className="gd-svc-list">
              {(stats?.services ?? []).map((s) => (
                <div className="gd-svc" key={s.service ?? 'unknown'}>
                  <div className="gd-svc-main">
                    <b className="gd-svc-name">{SERVICE_NAME[s.service ?? ''] ?? s.service ?? 'Unknown'}</b>
                    <span className="gd-svc-meta">
                      {s.submitted} submitted · {s.soldCount} sold · {s.gemRate != null ? `${s.gemRate}% gem (${s.gems}/${s.returned})` : s.soldCount > 0 ? 'no grade on file' : 'no verdicts'} · {fmtUsd(s.spent)} spent
                    </span>
                  </div>
                  <div className="gd-svc-nums">
                    <b className={s.profit >= 0 ? 'is-up' : 'is-down'}>{fmtUsd(s.profit)}</b>
                    <div className="gd-svc-sub">
                      <span>held {fmtUsd(s.unrealized)}</span>
                      <span className={`gd-svc-roi ${roiTone(s.roi)}`}>
                        {s.roi != null ? `${s.roi > 0 ? '+' : ''}${s.roi}%` : '—'}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="gd-two">
        <section className="gd-panel">
          <BenchHead icon="chart" title="Grade distribution" meta={`${stats?.totals.returned ?? 0} back`} />
          {(stats?.distribution ?? []).length === 0 ? (
            <p className="gd-empty-copy">No graded cards yet.</p>
          ) : (
            <div className="gd-dist-list">
              {(stats?.distribution ?? []).map((d) => (
                <div className="gd-dist-row" key={d.grade}>
                  <div className="gd-dist-top">
                    <span className="gd-grade">{GRADE_BADGE[d.grade] ?? d.grade}</span>
                    <b>{d.n}</b>
                  </div>
                  <div className="gd-dist-bar">
                    <span style={{ width: `${(d.n / maxDist) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="gd-tiers">
            <h3 className="gd-subhead">Tiers</h3>
            {services.map((s) => (
              <div key={s.id} className="gd-tier">
                <div className="gd-tier-main">
                  <b>{s.name}{s.id === 'psa_special' && <Icon name="tag" size={13} />}</b>
                  <span>{s.desc}</span>
                </div>
                <div className="gd-tier-nums">
                  <b>{fmtUsd(s.cost)}</b>
                  <span>{s.daysMin}–{s.daysMax}d</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="gd-panel">
          <BenchHead icon="receipt" title="Graded sales" meta={`${stats?.totals.soldCount ?? 0} sold`} />
          {(stats?.history ?? []).length === 0 ? (
            <p className="gd-empty-copy">No graded sales yet — list a slab from your inventory and it lands here with its full ROI.</p>
          ) : (
            <div className="gd-sale-list">
              {(stats?.history ?? []).map((h) => {
                // Profit here already has the grading fee deducted server-side.
                const totalCost = (h.grading_cost ?? 0) + (h.sale_price - h.fee - h.profit)
                const roi = totalCost > 0 ? Math.round((h.profit / totalCost) * 100) : null
                return (
                  <button type="button" className="gd-sale" key={h.id} onClick={() => openCard(h.card_id)} title={`Open ${h.name}`}>
                    <span className="gd-sale-slab" aria-hidden><SlabCard src={h.image_small} alt={h.name} grade={h.grade} /></span>
                    <span className="gd-sale-main">
                      <b>{h.name} <span className="gd-grade">{GRADE_BADGE[h.grade] ?? h.grade}</span></b>
                      <span className="gd-sale-meta">
                        {SERVICE_NAME[h.service ?? ''] ?? h.service ?? '—'} · {new Date(h.sold_at).toLocaleDateString()}
                      </span>
                    </span>
                    <span className="gd-sale-nums">
                      <b className={h.profit >= 0 ? 'is-up' : 'is-down'}>{fmtUsd(h.profit)}</b>
                      <span>{roi != null ? `${roi > 0 ? '+' : ''}${roi}% ROI` : fmtUsd(h.sale_price)}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      </div>

      {/* The ceremony for verdicts this page's own poll just resolved. */}
      {reveal && (
        <GradeRevealModal
          reveal={reveal}
          onClose={closeReveal}
          onSeeCollection={() => { window.location.hash = '#/inventory' }}
        />
      )}
    </div>
  )
}
