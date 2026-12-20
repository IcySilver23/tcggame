import { useEffect, useState } from 'react'
import { api } from '../api'
import { useStore } from '../store'
import { EmptyState, fmtUsd, LoadFailure, SearchInput, SortSelect, Chip, BestPullCard } from '../components'
import type { PullRow } from '../types'
import { Icon } from '../ui/icons'

const PAGE = 50

export function PullHistoryView() {
  const [pulls, setPulls] = useState<PullRow[]>([])
  const [total, setTotal] = useState(0)
  const [allTotal, setAllTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof api.pullsSummary>> | null>(null)
  const [best, setBest] = useState<Awaited<ReturnType<typeof api.pullsBest>> | null>(null)
  const { openCard } = useStore()
  const [q, setQ] = useState('')
  const [hitsOnly, setHitsOnly] = useState(false)
  const [sort, setSort] = useState('recent')
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadingPulls, setLoadingPulls] = useState(false)
  const [metaReady, setMetaReady] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  const load = () => {
    setStatus('loading')
    setMetaReady(false)
    setReloadKey((k) => k + 1)
  }

  useEffect(() => {
    let cancelled = false
    Promise.allSettled([
      api.pullsSummary().then((r) => { if (!cancelled) setSummary(r) }),
      api.pullsBest().then((r) => { if (!cancelled) setBest(r) }),
    ]).then(() => { if (!cancelled) setMetaReady(true) })
    return () => { cancelled = true }
  }, [reloadKey])

  useEffect(() => {
    let cancelled = false
    setLoadingPulls(true)
    const t = setTimeout(() => {
      api
        .pulls({ limit: PAGE, offset, q, hits: hitsOnly ? 1 : undefined, sort })
        .then((r) => {
          if (cancelled) return
          setPulls(r.pulls)
          setTotal(r.total)
          setAllTotal(r.allTotal)
          setOffset(r.offset)
          setStatus('ready')
        })
        .catch(() => { if (!cancelled) setStatus('error') })
        .finally(() => { if (!cancelled) setLoadingPulls(false) })
    }, 220)
    return () => { cancelled = true; clearTimeout(t) }
  }, [q, hitsOnly, sort, offset, reloadKey])

  const sessions = summary?.sessions ?? []
  const filtered = q.trim().length > 0 || hitsOnly
  const from = total === 0 ? 0 : offset + 1
  const to = Math.min(offset + pulls.length, total)
  const countLabel = total === 0
    ? (filtered ? `No matching pulls · ${allTotal.toLocaleString()} total` : '0 pulls')
    : `${from.toLocaleString()}–${to.toLocaleString()} of ${total.toLocaleString()} ${filtered ? 'matching ' : ''}pulls${filtered && allTotal !== total ? ` (${allTotal.toLocaleString()} total)` : ''}`

  return (
    <div>
      <div className="page-head desk">
        <div className="ph-id">
          <span className="ph-mark" aria-hidden><Icon name="package" size={19} /></span>
          <div>
            <h1>Pull History</h1>
            <div className="sub">Every pack you've ripped — and whether luck was on your side.</div>
          </div>
        </div>
      </div>

      {((status === 'loading' || !metaReady) && pulls.length === 0) ? (
        <div className="faint small" style={{ padding: 16 }}>Loading pull history…</div>
      ) : status === 'error' && pulls.length === 0 ? (
        <LoadFailure what="your pull history" sub="The pack log did not load. Nothing was changed." onRetry={load} />
      ) : sessions.length === 0 ? (
        <EmptyState iconName="package" text="No packs opened yet" sub="Your sessions, pull values, and ROI will appear here." />
      ) : (
        <>
          {best && best.cardId && (
            <div className="panel mb14" style={{ borderColor: 'rgba(250,204,21,.4)', background: 'linear-gradient(160deg,rgba(250,204,21,.06),transparent 60%)' }}>
              <div className="faint small" style={{ marginBottom: 6, letterSpacing: '.08em' }}><Icon name="crown" size={13} /> ALL-TIME BEST PULL</div>
              <BestPullCard best={best} onOpenCard={openCard} />
            </div>
          )}

          <div className="grid cols3 mb14">
            {sessions.slice(0, 6).map((s) => (
              <div key={s.session_id} className="kpi">
                <div className="lbl">{new Date(s.opened_at).toLocaleString()}</div>
                <div className="val" style={{ fontSize: 18 }}>{fmtUsd(s.total_value)}</div>
                <div className="note">{s.card_count} cards · {s.hits} hit{s.hits === 1 ? '' : 's'}</div>
              </div>
            ))}
          </div>

          <div className="panel">
            <h2>All pulls</h2>
            <div className="filter-row" style={{ marginBottom: 10 }}>
              <SearchInput value={q} onChange={(v) => { setQ(v); setOffset(0) }} placeholder="Search pulls by card, set, rarity…" />
              <SortSelect
                value={sort}
                onChange={(v) => { setSort(v); setOffset(0) }}
                options={[
                  { value: 'recent', label: 'Sort: Most recent' },
                  { value: 'oldest', label: 'Sort: Oldest first' },
                  { value: 'value_desc', label: 'Sort: Biggest pulls' },
                  { value: 'value_asc', label: 'Sort: Smallest pulls' },
                  { value: 'name_asc', label: 'Sort: Name A→Z' },
                ]}
              />
              <Chip on={hitsOnly} onClick={() => { setHitsOnly(!hitsOnly); setOffset(0) }}><Icon name="zap" size={12} /> Hits only</Chip>
            </div>
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Pull history">
              <table className="table" aria-busy={loadingPulls}>
                <thead><tr><th>Card</th><th>Set</th><th>Rarity</th><th className="right">Value at pull</th><th className="right">When</th></tr></thead>
                <tbody>
                  {pulls.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <b className="small">{p.name}</b>
                        {p.is_hit ? <span className="badge hit" style={{ marginLeft: 6 }}>HIT</span> : null}
                      </td>
                      <td className="small muted">{p.set_name}</td>
                      <td className="small">{p.rarity ?? '—'}</td>
                      <td className="num">{fmtUsd(p.value)}</td>
                      <td className="num faint small">{new Date(p.opened_at).toLocaleString()}</td>
                    </tr>
                  ))}
                  {!loadingPulls && pulls.length === 0 && (
                    <tr><td colSpan={5} className="faint small" style={{ textAlign: 'center', padding: 16 }}>No pulls match these filters.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
              <span className="result-count faint small" aria-live="polite">{loadingPulls ? 'Loading pulls…' : countLabel}</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="ghost small" disabled={offset <= 0 || loadingPulls} onClick={() => setOffset(Math.max(0, offset - PAGE))}><Icon name="chevron-left" size={14} /> Previous</button>
                <button type="button" className="ghost small" disabled={offset + pulls.length >= total || loadingPulls} onClick={() => setOffset(offset + PAGE)}>Next <Icon name="chevron-right" size={14} /></button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
