import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useStore } from '../store'
import { byNum, byStr, CardImg, fmtUsd, matchesQuery, RarityBadge, VirtualGrid } from '../components'
import type { SetDetailResponse, SetRow } from '../types'
import { Icon } from '../ui/icons'
import { Badge, Button, DensityControl, EmptyState as UiEmptyState, Input, LoadingState, ProgressBar, Select, StatTile } from '../ui/components'
import { CardInspect, cardRowInspectItem, type InspectItem } from '../ui/CardInspect'
import { useIsNarrow } from '../lib/use-is-narrow'

/**
 * A set's printing language, as a reader says it. Sets are English unless the
 * catalogue says otherwise, so `en` never shows a badge — the badge marks the
 * exceptions, which are the lines English never printed (roadmap 2.0, phase 0.1).
 */
const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  'zh-CN': 'Simplified Chinese',
  'zh-TW': 'Traditional Chinese',
  ja: 'Japanese',
  ko: 'Korean',
}
const languageLabel = (code?: string | null) => LANGUAGE_LABELS[code ?? 'en'] ?? code ?? 'English'

/**
 * Set art for the gallery: the real expansion logo, with the tiny set symbol as
 * a fallback and a Lucide glyph after that. Keeps the original logo → symbol →
 * fallback chain while matching the new gallery surfaces.
 */
function SetArt({ set }: { set: SetRow }) {
  const chain = [set.logo_url, set.symbol_url].filter((u): u is string => !!u)
  const [stage, setStage] = useState(0)
  useEffect(() => { setStage(0) }, [set.id])
  const url = chain[stage]
  if (!url) {
    return (
      <div className="cg-set-art is-fallback" aria-hidden>
        <Icon name="layers" size={34} />
      </div>
    )
  }
  return (
    <div className="cg-set-art">
      <img
        key={url}
        className={stage === 0 ? undefined : 'is-symbol'}
        src={url}
        alt={set.name}
        loading="lazy"
        onError={() => setStage((s) => s + 1)}
      />
    </div>
  )
}

export function SetsGalleryView() {
  const [sets, setSets] = useState<SetRow[]>([])
  const [q, setQ] = useState('')
  const [series, setSeries] = useState('all')
  const [lang, setLang] = useState('all')
  const [sort, setSort] = useState('release_desc')
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const narrow = useIsNarrow()
  const pageSize = narrow ? 12 : 24
  const [visibleCount, setVisibleCount] = useState(pageSize)

  const load = () => {
    setStatus('loading')
    api.sets()
      .then((d) => { setSets(d); setStatus('ready') })
      .catch(() => setStatus('error'))
  }
  useEffect(() => { load() }, [])

  const seriesList = useMemo(() => [...new Set(sets.map((s) => s.series))], [sets])
  // Built from the data, so a Japanese line appears here the day it lands.
  const langList = useMemo(() => [...new Set(sets.map((s) => s.language ?? 'en'))].sort(), [sets])
  const shown = useMemo(() => {
    const out = sets.filter((s) => {
      if (!matchesQuery(s, q, (r) => [r.name, r.series, r.ptcgo_code])) return false
      if (series !== 'all' && s.series !== series) return false
      if (lang !== 'all' && (s.language ?? 'en') !== lang) return false
      return true
    })
    const syncPct = (s: SetRow) => (s.total > 0 ? (s.cards_synced ?? 0) / s.total : 0)
    const sorters: Record<string, (a: SetRow, b: SetRow) => number> = {
      release_desc: byStr((s) => s.release_date, 'desc'),
      release_asc: byStr((s) => s.release_date, 'asc'),
      name_asc: byStr((s) => s.name, 'asc'),
      name_desc: byStr((s) => s.name, 'desc'),
      cards_desc: byNum((s) => s.total, 'desc'),
      cards_asc: byNum((s) => s.total, 'asc'),
      sync_desc: byNum(syncPct, 'desc'),
      // Most complete first: the sets you are actually closest to finishing.
      // Ties break on raw owned count, so a 50% slice of a 300-card set edges
      // out a 50% slice of a 60-card one rather than flipping on row order.
      complete_desc: (a, b) => {
        const pct = (s: SetRow) => (s.total > 0 ? (s.owned ?? 0) / s.total : 0)
        return pct(b) - pct(a) || (b.owned ?? 0) - (a.owned ?? 0)
      },
    }
    return [...out].sort(sorters[sort] ?? sorters.release_desc)
  }, [sets, q, series, lang, sort])

  const hasFilters = !!(q || series !== 'all' || lang !== 'all' || sort !== 'release_desc')
  const clearFilters = () => {
    setQ(''); setSeries('all'); setLang('all'); setSort('release_desc')
  }
  const visible = shown.slice(0, visibleCount)
  useEffect(() => { setVisibleCount(pageSize) }, [q, series, lang, sort, pageSize])

  return (
    <div className="cg-page cg-sets-page">
      <header className="cg-hero">
        <div className="cg-hero-main">
          <div className="cg-kicker"><Icon name="layers" size={13} /> Set archive</div>
          <h1>Sets</h1>
          <p>Every real Pokémon TCG expansion and the Promos setlist — {sets.length} sets on file. Track completion set by set and jump into any card.</p>
        </div>
      </header>

      {status === 'error' && sets.length === 0 ? (
        <div className="cg-panel">
          <UiEmptyState
            icon="alert"
            title="Couldn't load the set gallery"
            text="The local server did not answer. Nothing was changed."
            action={<Button variant="primary" onClick={load}>Try again</Button>}
          />
        </div>
      ) : status === 'loading' && sets.length === 0 ? (
        <div className="cg-panel"><LoadingState text="Loading the sets…" /></div>
      ) : (
        <>
          <div className="cg-toolbar">
            <div className="cg-toolbar-row cg-toolbar-filters">
              <Input
                leading="search"
                type="search"
                className="cg-search"
                aria-label="Search sets"
                placeholder="Search sets…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <div className="cg-filter-scroll">
                <Select aria-label="Sort sets" className="cg-select" value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="complete_desc">Most complete</option>
                  <option value="release_desc">Newest first</option>
                  <option value="release_asc">Oldest first</option>
                  <option value="name_asc">Name A→Z</option>
                  <option value="name_desc">Name Z→A</option>
                  <option value="cards_desc">Biggest sets</option>
                  <option value="cards_asc">Smallest sets</option>
                  <option value="sync_desc">Most synced</option>
                </Select>
                {narrow ? (
                  <Select aria-label="Filter by series" className="cg-select" value={series} onChange={(e) => setSeries(e.target.value)}>
                    <option value="all">All series</option>
                    {seriesList.map((s) => <option key={s} value={s}>{s}</option>)}
                  </Select>
                ) : (
                  <div className="cg-chips" role="group" aria-label="Filter by series">
                    <button type="button" className={`cg-chip${series === 'all' ? ' is-on' : ''}`} aria-pressed={series === 'all'} onClick={() => setSeries('all')}>
                      <Icon name="layers" size={13} /> All series
                    </button>
                    {seriesList.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={`cg-chip${series === s ? ' is-on' : ''}`}
                        aria-pressed={series === s}
                        onClick={() => setSeries(series === s ? 'all' : s)}
                      >
                        {series === s && <Icon name="check" size={13} />} {s}
                      </button>
                    ))}
                  </div>
                )}
                {langList.length > 1 && (
                  <div className="cg-chips" role="group" aria-label="Filter by language">
                    <button type="button" className={`cg-chip${lang === 'all' ? ' is-on' : ''}`} aria-pressed={lang === 'all'} onClick={() => setLang('all')}>
                      All languages
                    </button>
                    {langList.map((l) => (
                      <button
                        key={l}
                        type="button"
                        className={`cg-chip${lang === l ? ' is-on' : ''}`}
                        aria-pressed={lang === l}
                        onClick={() => setLang(lang === l ? 'all' : l)}
                      >
                        {lang === l && <Icon name="check" size={13} />} {languageLabel(l)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="cg-toolbar-row cg-toolbar-row-2">
              <div className="cg-toolbar-right">
                <span className="cg-result">{visible.length < shown.length ? `Showing ${visible.length} of ${shown.length} sets` : `${shown.length} of ${sets.length} sets`}</span>
                {hasFilters && <button type="button" className="cg-clear" onClick={clearFilters}>Clear filters</button>}
                {langList.length > 1 && (
                  <span className="cg-result">
                    {sets.filter((s) => (s.language ?? 'en') !== 'en').length} sets English never printed
                  </span>
                )}
              </div>
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="cg-panel">
              <UiEmptyState
                icon="layers"
                title={sets.length === 0 ? 'No sets on file yet' : 'No sets match'}
                text={sets.length === 0 ? 'The catalog is still syncing expansions — try again in a moment.' : 'Try a different name or clear the filters.'}
                action={sets.length === 0
                  ? <Button variant="primary" onClick={load}>Try again</Button>
                  : hasFilters ? <Button variant="primary" onClick={clearFilters}>Clear filters</Button> : undefined}
              />
            </div>
          ) : (
            <div className="cg-sets-grid">
              {visible.map((s) => {
                // The dex read: how far through THIS set you are, not how much of the
                // catalog has synced. Secret rares count — a finished set is a
                // finished set, master printings included.
                const owned = s.owned ?? 0
                const pct = s.total > 0 ? Math.min(100, (owned / s.total) * 100) : 0
                const done = s.total > 0 && owned >= s.total
                return (
                  <article key={s.id} className={`cg-set-card${done ? ' is-done' : ''}`}>
                    <a
                      className="cg-set-open"
                      href={`#/set/${s.id}`}
                      aria-label={`Open ${s.name}, ${owned} of ${s.total} owned`}
                    >
                      <SetArt set={s} />
                      <div className="cg-set-body">
                        <div className="cg-set-name">{s.name}</div>
                        <div className="cg-set-sub">
                          {(s.language ?? 'en') !== 'en' && <Badge>{languageLabel(s.language)}</Badge>}
                          <span>{s.series}{s.release_date ? ` · ${s.release_date}` : ''}</span>
                        </div>
                        <div className="cg-set-progress">
                          <ProgressBar value={owned} max={Math.max(1, s.total)} tone={done ? 'positive' : 'accent'} label={`${s.name} completion`} />
                          <div className="cg-set-progress-meta">
                            <span>{owned} of {s.total}</span>
                            <span>{Math.round(pct)}%</span>
                            {s.ptcgo_code && <span className="cg-set-code">{s.ptcgo_code}</span>}
                          </div>
                        </div>
                      </div>
                    </a>
                  </article>
                )
              })}
            </div>
          )}
          {visible.length < shown.length && (
            <button
              type="button"
              className="cg-more-btn"
              onClick={() => setVisibleCount((n) => n + pageSize)}
            >
              Show {Math.min(pageSize, shown.length - visible.length)} more sets
              <span>{visible.length} of {shown.length} shown</span>
            </button>
          )}
        </>
      )}
    </div>
  )
}

export function SetDetailView({ setId }: { setId: string }) {
  const { openCard, density, setDensity } = useStore()
  const [data, setData] = useState<SetDetailResponse | null>(null)
  const [hideOwned, setHideOwned] = useState(false)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('number_asc')
  const [rarity, setRarity] = useState('all')
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [inspect, setInspect] = useState<{ items: InspectItem[]; index: number } | null>(null)

  const load = () => {
    setStatus('loading')
    api.setDetail(setId)
      .then((d) => { setData(d); setStatus('ready') })
      .catch(() => setStatus('error'))
  }
  useEffect(() => { setData(null); setInspect(null); load() }, [setId])

  const cards = data?.cards ?? []
  const rarityList = useMemo(() => [...new Set(cards.map((c) => c.rarity).filter(Boolean) as string[])], [cards])
  const shownCards = useMemo(() => {
    const out = cards.filter((c) => {
      if (hideOwned && (c.ownedQty ?? 0) > 0) return false
      if (!matchesQuery(c, q, (r) => [r.name, r.number, r.rarity])) return false
      if (rarity !== 'all' && c.rarity !== rarity) return false
      return true
    })
    const numKey = (c: SetDetailResponse['cards'][number]) => {
      const m = c.number.match(/(\d+)/)
      return m ? Number(m[1]) : 0
    }
    const sorters: Record<string, (a: SetDetailResponse['cards'][number], b: SetDetailResponse['cards'][number]) => number> = {
      number_asc: (a, b) => numKey(a) - numKey(b),
      number_desc: (a, b) => numKey(b) - numKey(a),
      name_asc: byStr((c) => c.name, 'asc'),
      name_desc: byStr((c) => c.name, 'desc'),
      price_desc: byNum((c) => c.price?.usd, 'desc'),
      price_asc: byNum((c) => c.price?.usd, 'asc'),
    }
    return [...out].sort(sorters[sort] ?? sorters.number_asc)
  }, [cards, hideOwned, q, rarity, sort])

  const shownInspect = useMemo(() => shownCards.map(cardRowInspectItem), [shownCards])
  const inspectAt = (cardId: string) => {
    const idx = shownCards.findIndex((c) => c.id === cardId)
    setInspect({ items: shownInspect, index: idx < 0 ? 0 : idx })
  }

  const backButton = (
    <Button variant="ghost" size="sm" icon="chevron-left" className="cg-binder-back" onClick={() => { window.location.hash = '#/collection/sets' }}>
      All sets
    </Button>
  )

  if (status === 'error' || !data || cards.length === 0) {
    return (
      <div className="cg-page cg-set-detail">
        <div className="cg-binder-detail-top">{backButton}</div>
        {status === 'error' ? (
          <div className="cg-panel">
            <UiEmptyState
              icon="alert"
              title="Couldn't load that set"
              text="The catalog did not answer. Your collection is safe — this was only the set page."
              action={<Button variant="primary" onClick={load}>Try again</Button>}
            />
          </div>
        ) : !data ? (
          <LoadingState text="Loading set…" />
        ) : (
          <div className="cg-panel">
            <UiEmptyState
              icon="layers"
              title="This set has no cards yet"
              text="The catalog is still filling it — try again in a moment."
              action={<Button variant="primary" onClick={load}>Try again</Button>}
            />
          </div>
        )}
      </div>
    )
  }

  const missing = cards.filter((c) => (c.ownedQty ?? 0) === 0)
  const hasFilters = !!(q || rarity !== 'all' || hideOwned || sort !== 'number_asc')
  const clearFilters = () => {
    setQ(''); setRarity('all'); setHideOwned(false); setSort('number_asc')
  }

  return (
    <div className="cg-page cg-set-detail">
      <header className="cg-hero cg-set-hero">
        <div className="cg-hero-main">
          {backButton}
          <div className="cg-kicker"><Icon name="layers" size={13} /> Set completion</div>
          <h1>{data.set.name}</h1>
          <p>
            {(data.set.language ?? 'en') !== 'en' && (
              <Badge>{languageLabel(data.set.language)}</Badge>
            )}{' '}
            {data.set.series}{data.set.release_date ? ` · Released ${data.set.release_date}` : setId === 'promos' ? ' setlist' : ''} · {data.set.total} cards
          </p>
          <div className="cg-set-hero-progress">
            <ProgressBar
              value={data.completion.owned}
              max={Math.max(1, data.completion.total)}
              tone={missing.length === 0 ? 'positive' : 'accent'}
              label={`${data.set.name} completion`}
            />
            <span>{data.completion.pct}% complete · {data.completion.owned} of {data.completion.total}</span>
          </div>
        </div>
      </header>

      <div className="cg-binder-stats cg-set-stats">
        <StatTile label="Completion" value={`${data.completion.pct}%`} note={`${data.completion.owned} / ${data.completion.total} cards`} icon="trophy" tone="accent" />
        <StatTile label="Cards owned" value={data.completion.owned} note={`${data.completion.total - data.completion.owned} missing`} icon="library" />
        <StatTile label="Collection value" value={fmtUsd(data.completion.collectionValue)} note="owned cards at market" icon="coins" />
        <StatTile label="Cost to complete" value={fmtUsd(data.completion.missingValue)} note="missing cards at market" icon="tag" />
      </div>

      <div className="cg-toolbar">
        <div className="cg-toolbar-row cg-toolbar-filters">
          <Input
            leading="search"
            type="search"
            className="cg-search"
            aria-label={`Search ${data.set.name}`}
            placeholder="Search cards…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="cg-filter-scroll">
            <Select aria-label="Sort cards" className="cg-select" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="number_asc">Card number ↑</option>
              <option value="number_desc">Card number ↓</option>
              <option value="name_asc">Name A→Z</option>
              <option value="name_desc">Name Z→A</option>
              <option value="price_desc">Price high→low</option>
              <option value="price_asc">Price low→high</option>
            </Select>
            <Select aria-label="Rarity" className="cg-select" value={rarity} onChange={(e) => setRarity(e.target.value)}>
              <option value="all">All rarities</option>
              {rarityList.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
            <div className="cg-chips">
              <button
                type="button"
                className={`cg-chip${hideOwned ? ' is-on' : ''}`}
                aria-pressed={hideOwned}
                onClick={() => setHideOwned(!hideOwned)}
              >
                <Icon name={hideOwned ? 'check' : 'search'} size={13} /> Missing only
              </button>
            </div>
          </div>
        </div>
        <div className="cg-toolbar-row cg-toolbar-row-2">
          <div className="cg-toolbar-right">
            <span className="cg-result">{shownCards.length} of {data.cards.length} cards</span>
            {hasFilters && <button type="button" className="cg-clear" onClick={clearFilters}>Clear filters</button>}
            <DensityControl value={density} onChange={setDensity} />
          </div>
        </div>
      </div>
      <div className="cg-set-hint">Silhouettes are cards you don't own yet — click a card for details, or the expand button to inspect it full screen.</div>

      {shownCards.length === 0 ? (
        <div className="cg-panel">
          <UiEmptyState
            icon="search"
            title="No cards match"
            text="Try a different search or rarity, or turn off the missing-only filter."
            action={hasFilters ? <Button variant="primary" onClick={clearFilters}>Clear filters</Button> : undefined}
          />
        </div>
      ) : (
        <VirtualGrid
          className={`card-grid cg-grid ${density !== 'comfortable' ? `density-${density}` : ''}`}
          items={shownCards}
          density={density}
          empty={null}
          render={(c) => {
            const owned = c.ownedQty ?? 0
            const label = `${c.name}, #${c.number}${c.rarity ? `, ${c.rarity}` : ''}, ${fmtUsd(c.price?.usd)}, ${owned ? `owned ×${owned}` : 'not owned'}`
            return (
              <article key={c.id} className={`card-cell cg-card${owned === 0 ? ' is-missing' : ''}`}>
                <button
                  type="button"
                  className="cg-card-open"
                  onClick={() => void openCard(c.id)}
                  aria-label={label}
                >
                  <div className="cg-card-art">
                    <CardImg src={c.image_small} alt={c.name} cardId={c.id} rarity={c.rarity} />
                    {owned > 1 && <span className="cg-qty">×{owned}</span>}
                  </div>
                  <div className="cg-card-info">
                    <div className="cg-card-name">{c.name}</div>
                    <div className="cg-card-set">#{c.number}{c.artist ? ` · ${c.artist}` : ''}</div>
                    <div className="cg-card-row">
                      <RarityBadge rarity={c.rarity} />
                      <span className="cg-card-price">{fmtUsd(c.price?.usd)}</span>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  className="cg-inspect-btn"
                  aria-label={`Inspect ${c.name} full screen`}
                  title="Inspect full screen"
                  onClick={() => inspectAt(c.id)}
                >
                  <Icon name="maximize" size={15} />
                </button>
              </article>
            )
          }}
        />
      )}

      {missing.length === 0 && data.completion.total > 0 && (
        <div className="cg-panel cg-set-complete">
          <span className="cg-set-complete-icon"><Icon name="trophy" size={22} /></span>
          <div>
            <h2>Set complete</h2>
            <p>Every single card in {data.set.name} — you absolute completionist.</p>
          </div>
        </div>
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
