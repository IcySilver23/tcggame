import { Fragment, useEffect, useRef, useState } from 'react'
import { api, type ChangelogEntry } from '../api'
import { verNewer } from '../changelog-badge'
import { Icon } from '../ui/icons'

export { useWhatsNewBadge } from '../changelog-badge'

/** One version's card in the full changelog. */
function EntryBlock({ entry, items, current }: { entry: ChangelogEntry; items: string[]; current: boolean }) {
  const groups = entry.categories?.length ? entry.categories : [{ name: '', items }]
  return (
    <article className={`wn-entry${current ? ' is-current' : ''}`} data-version={entry.version}>
      <div className="wn-entry-head">
        <div className="wn-entry-title">
          <span className="wn-version">v{entry.version}</span>
          <b>{entry.title}</b>
          {current && <span className="wn-here">You are here</span>}
        </div>
        <span className="wn-entry-side">
          <span className="wn-entry-count">{items.length} change{items.length === 1 ? '' : 's'}</span>
          <span className="wn-date">{entry.date}</span>
        </span>
      </div>
      {groups.map((group, gi) => (
        <section key={gi} className="wn-entry-group">
          {group.name && <h4 className="wn-entry-cat">{group.name}</h4>}
          <ul className="wn-entry-list">
            {group.items.map((f, i) => <li key={i}>{f}</li>)}
          </ul>
        </section>
      ))}
    </article>
  )
}

function HighlightCard({ entry, current }: { entry: ChangelogEntry; current: boolean }) {
  const items = entry.highlights?.length ? entry.highlights : entry.features
  return (
    <article className="wn-feature">
      <div className="wn-feature-head">
        <span className="wn-version">v{entry.version}</span>
        <span className="wn-meta">
          <span>{entry.date}</span>
          {current && <span className="wn-here">You are here</span>}
        </span>
      </div>
      <ol className="wn-highlights">
        {items.map((line, i) => (
          <li key={i}>
            <span className="wn-num" aria-hidden>{i + 1}</span>
            <span>{line}</span>
          </li>
        ))}
      </ol>
    </article>
  )
}

export function ChangelogModal({ onClose }: { onClose: () => void }) {
  const [log, setLog] = useState<{ current: string; entries: ChangelogEntry[] } | null>(null)
  const [unseenCount, setUnseenCount] = useState<number | null>(null)
  const [full, setFull] = useState(false)
  /** The version a dated row sent us to; the full view scrolls to it. */
  const [target, setTarget] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [year, setYear] = useState('')
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    Promise.all([api.changelog(), api.changelogSeen()])
      .then(([log, seen]) => {
        const unseen = seen.seen ? log.entries.filter((e) => verNewer(e.version, seen.seen!)) : []
        setLog(log)
        setUnseenCount(seen.seen ? unseen.length : (seen.veteran ? log.entries.length : 0))
        // Opening the panel IS catching up — mark the current version seen.
        if (seen.seen !== log.current) api.changelogMarkSeen(log.current).catch(() => {})
      })
      .catch(() => setLog({ current: '—', entries: [] }))
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  // Jump to the row's version once the full list is in the DOM.
  useEffect(() => {
    if (!full || !target) return
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-version="${target}"]`)
    if (el) el.scrollIntoView({ block: 'start' })
  }, [full, target])

  const entries = log?.entries ?? []
  const years = Array.from(new Set(entries.map((e) => e.date.slice(0, 4))))
  const normalizedQuery = query.trim().toLowerCase()
  const fullEntries = entries.filter((e) => {
    if (year && !e.date.startsWith(year)) return false
    if (!normalizedQuery) return true
    const grouped = (e.categories ?? []).flatMap((c) => [c.name, ...c.items]).join(' ')
    const haystack = `${e.version} ${e.title} ${e.date} ${(e.highlights ?? []).join(' ')} ${e.features.join(' ')} ${grouped}`.toLowerCase()
    return haystack.includes(normalizedQuery)
  })
  const filtersActive = !!normalizedQuery || !!year

  const scrollTop = () => scrollRef.current?.scrollTo({ top: 0 })
  const clearFilters = () => { setQuery(''); setYear('') }
  const openFull = () => {
    setTarget(null)
    clearFilters()
    scrollTop()
    setFull(true)
  }
  const openFullAt = (version: string) => {
    clearFilters()
    setTarget(version)
    setFull(true)
  }
  const backToHighlights = () => {
    setTarget(null)
    clearFilters()
    scrollTop()
    setFull(false)
  }
  const pickYear = (next: string) => {
    setYear(next)
    scrollTop()
  }
  const changeQuery = (next: string) => {
    setQuery(next)
    scrollTop()
  }

  // The panel leads with the newest version's headline items only; everything
  // ever shipped is one click away in the full changelog, in full detail.
  const newest = log?.entries[0]
  const earlier = log?.entries.slice(1, 7) ?? []
  const rest = Math.max(0, (log?.entries.length ?? 0) - 7)

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal wn-modal" role="dialog" aria-modal="true" aria-label={full ? 'Full changelog' : "What's New"}>
        <div className="wn-head">
          <span className="wn-head-mark" aria-hidden><Icon name="sparkles" size={22} /></span>
          <div className="wn-head-copy">
            <div className="wn-kicker">{full ? 'Full changelog' : "What's New"}</div>
            <h2 className="wn-title">
              {full ? 'Every update' : newest ? newest.title : "What's New"}
            </h2>
            <div className="wn-sub">
              {full
                ? `${log?.entries.length ?? 0} updates · running v${log?.current ?? ''}`
                : log && newest
                  ? <>v{newest.version} · {newest.date}{unseenCount === null ? '' : unseenCount > 0 ? ` · ${unseenCount} new update${unseenCount === 1 ? '' : 's'}` : ' · You are all caught up'}</>
                  : unseenCount === null ? '' : `Running v${log?.current ?? ''}`}
            </div>
          </div>
          <button type="button" className="ghost wn-close" onClick={onClose} aria-label="Close changelog">
            <Icon name="x" size={16} />
          </button>
        </div>

        <div ref={scrollRef} className="wn-scroll">
          {!log && <div className="faint small">Loading…</div>}

          {log && !full && (
            <>
              {newest && <HighlightCard entry={newest} current={newest.version === log.current} />}

              {earlier.length > 0 && (
                <>
                  <div className="wn-section-label">Earlier updates</div>
                  <div className="wn-earlier">
                    {earlier.map((e) => (
                      <button
                        key={e.version}
                        type="button"
                        className="wn-earlier-row"
                        onClick={() => openFullAt(e.version)}
                        title={`Open v${e.version} in the full changelog`}
                      >
                        <span className="wn-version">v{e.version}</span>
                        <span className="wn-earlier-copy">
                          <b className="wn-earlier-title">{e.title}</b>
                          <span className="wn-earlier-line">{e.highlights?.[0] ?? e.features[0]}</span>
                        </span>
                        <span className="wn-earlier-date">{e.date}</span>
                        <Icon name="chevron-right" size={14} className="wn-earlier-arrow" />
                      </button>
                    ))}
                  </div>
                  {rest > 0 && (
                    <button type="button" className="wn-rest-btn" onClick={openFull}>
                      <Icon name="layers" size={14} />
                      <span>See every update ever shipped</span>
                      <Icon name="chevron-right" size={14} className="wn-rest-arrow" />
                    </button>
                  )}
                </>
              )}
            </>
          )}

          {log && full && (
            <>
              <div className="wn-tools">
                <div className="wn-tools-row">
                  <button type="button" className="ghost small wn-back" onClick={backToHighlights}>
                    <Icon name="chevron-left" size={14} /> Highlights
                  </button>
                  <div className="wn-search">
                    <Icon name="search" size={14} />
                    <input
                      type="search"
                      value={query}
                      placeholder="Search version, title or change…"
                      aria-label="Search updates"
                      onChange={(e) => changeQuery(e.target.value)}
                    />
                    {query && (
                      <button type="button" className="wn-search-clear" onClick={() => changeQuery('')} aria-label="Clear search">
                        <Icon name="x" size={13} />
                      </button>
                    )}
                  </div>
                </div>
                {years.length > 1 && (
                  <div className="wn-years" role="group" aria-label="Filter updates by year">
                    <button
                      type="button"
                      className={`wn-year-chip${year === '' ? ' is-active' : ''}`}
                      aria-pressed={year === ''}
                      onClick={() => pickYear('')}
                    >All</button>
                    {years.map((y) => (
                      <button
                        key={y}
                        type="button"
                        className={`wn-year-chip${year === y ? ' is-active' : ''}`}
                        aria-pressed={year === y}
                        onClick={() => pickYear(y)}
                      >{y}</button>
                    ))}
                  </div>
                )}
                {filtersActive && (
                  <div className="wn-tools-count">
                    Showing {fullEntries.length} of {entries.length} updates
                  </div>
                )}
              </div>

              {fullEntries.length === 0 ? (
                <div className="wn-empty">
                  <span className="wn-empty-mark" aria-hidden><Icon name="search" size={20} /></span>
                  <b>No updates match</b>
                  <div className="faint small">Try another word, version or year.</div>
                  <button type="button" className="small" onClick={clearFilters}>Clear filters</button>
                </div>
              ) : (
                fullEntries.map((e, i) => {
                  const entryYear = e.date.slice(0, 4)
                  const prevYear = i > 0 ? fullEntries[i - 1].date.slice(0, 4) : ''
                  return (
                    <Fragment key={e.version}>
                      {entryYear !== prevYear && (
                        <div className="wn-year-head">
                          <span>{entryYear}</span>
                        </div>
                      )}
                      <EntryBlock entry={e} items={e.features} current={e.version === log.current} />
                    </Fragment>
                  )
                })
              )}
            </>
          )}
        </div>

        <div className="wn-foot">
          {full ? (
            <button type="button" className="ghost" onClick={backToHighlights}>
              <Icon name="chevron-left" size={14} /> Highlights
            </button>
          ) : (
            <button type="button" className="ghost" onClick={openFull}>
              Full changelog <Icon name="chevron-right" size={14} />
            </button>
          )}
          <button type="button" className="primary" onClick={onClose}>Back to the game</button>
        </div>
      </div>
    </div>
  )
}
