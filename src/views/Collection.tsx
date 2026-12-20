import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useStore } from '../store'
import { CardImg, CapacityStrip, fmtUsd, RarityBadge, SetSection, VirtualGrid } from '../components'
import { variantTag } from '../variant-label'
import type { CardRow, InventoryPickRow, SetRow } from '../types'
import { Icon, type IconName } from '../ui/icons'
import { Button, DensityControl, EmptyState as UiEmptyState, Input, LoadingState, Select } from '../ui/components'
import { CardInspect, cardRowInspectItem, type InspectItem } from '../ui/CardInspect'

// The server caps /api/cards/search at 250 rows per request; that's also the
// page this view streams in.
const PAGE = 250

export function CollectionView() {
  const { state, openCard, density, setDensity, browse, setBrowse } = useStore()
  const [sets, setSets] = useState<SetRow[]>([])
  const [cards, setCards] = useState<CardRow[]>([])
  const [inv, setInv] = useState<InventoryPickRow[]>([])
  const [total, setTotal] = useState(0)
  const [q, setQ] = useState('')
  const [setId, setSetId] = useState('')
  const [rarity, setRarity] = useState('')
  const [type, setType] = useState('')
  const [sort, setSort] = useState('price_desc')
  const [ownedOnly, setOwnedOnly] = useState(true)
  const [promoEventOnly, setPromoEventOnly] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [facets, setFacets] = useState<{ rarities: { rarity: string; n: number }[]; types: string[] }>({ rarities: [], types: [] })
  const [loading, setLoading] = useState(false)
  // A failed page read used to fall through to "No cards here yet", which reads
  // as an empty collection rather than a failed request.
  const [failed, setFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [inspect, setInspect] = useState<{ items: InspectItem[]; index: number } | null>(null)

  useEffect(() => {
    api.sets().then(setSets).catch(() => {})
    api.facets().then(setFacets).catch(() => {})
    api.inventoryLight().then(setInv).catch(() => {})
  }, [])

  // Page one — refetched (and the list replaced) whenever a filter moves.
  // 250 is the server's per-request ceiling; further pages stream in below.
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setFailed(false)
    // 'owned' is filtered server-side so owned cards surface regardless of price rank
    const t = setTimeout(() => {
      api
        .cardsSearch({ q, setId, rarity, type, sort, limit: PAGE, offset: 0, owned: ownedOnly ? 1 : undefined, promoEvent: promoEventOnly ? 1 : undefined })
        .then((r) => { if (!cancelled) { setCards(r.cards); setTotal(r.total) } })
        .catch(() => { if (!cancelled) setFailed(true) })
        .finally(() => { if (!cancelled) setLoading(false) })
    }, 220)
    return () => { cancelled = true; clearTimeout(t) }
  }, [q, setId, rarity, type, sort, ownedOnly, promoEventOnly, reloadKey])

  // Next page — requested by the sentinel at the bottom of the grid, so the
  // collection fills itself the way Inventory does instead of making the
  // player click "Load more" every 60 cards.
  const loadMore = useCallback(() => {
    if (loading || loadingMore) return
    setLoadingMore(true)
    api
      .cardsSearch({ q, setId, rarity, type, sort, limit: PAGE, offset: cards.length, owned: ownedOnly ? 1 : undefined, promoEvent: promoEventOnly ? 1 : undefined })
      .then((r) => {
        setTotal(r.total)
        // Append only if the list is still the one we read `offset` from — a
        // filter change may have replaced it mid-flight.
        setCards((prev) => (prev.length === cards.length ? [...prev, ...r.cards] : prev))
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false))
  }, [q, setId, rarity, type, sort, ownedOnly, promoEventOnly, loading, loadingMore, cards.length])

  const sentinel = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el || cards.length >= total) return
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) loadMore() },
      { rootMargin: '600px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [loadMore, cards.length, total])

  const shown = cards

  // Showcase picks real favorites, graded slabs and top-value copies from the
  // light inventory read. Gallery rows fill in large art and card numbers when
  // they are already in the loaded page; otherwise the thumbnail and derived
  // card URL chain still work.
  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  const showcase = useMemo(() => {
    const seen = new Set<string>()
    const sorted = [...inv]
      .filter((r) => r.status === 'collection')
      .sort((a, b) => (Number(b.favorite) - Number(a.favorite))
        || ((b.graded_grade ? 1 : 0) - (a.graded_grade ? 1 : 0))
        || (b.value - a.value))
    const out: { row: InventoryPickRow; card?: CardRow }[] = []
    for (const row of sorted) {
      if (seen.has(row.card_id)) continue
      seen.add(row.card_id)
      out.push({ row, card: cardById.get(row.card_id) })
      if (out.length >= 8) break
    }
    return out
  }, [inv, cardById])

  const showcaseItems = useMemo<InspectItem[]>(() => showcase.map(({ row, card }) => ({
    cardId: row.card_id,
    name: row.name,
    setName: row.set_name,
    number: card?.number,
    rarity: card?.rarity ?? null,
    imageSmall: row.image_small ?? card?.image_small ?? null,
    imageLarge: card?.image_large ?? null,
    priceUsd: row.value,
    valueLabel: 'Copy value',
    ownedQty: row.quantity,
    variant: row.variant,
    variantLabel: variantTag(row.variant),
    condition: row.condition,
    grade: row.graded_grade,
    note: row.graded_grade
      ? 'Graded slab in your collection.'
      : row.favorite
        ? 'Marked as a favorite in your collection.'
        : 'One of your highest-value cards.',
  })), [showcase])

  const shownIndex = useMemo(() => {
    const map = new Map<string, number>()
    shown.forEach((c, i) => map.set(c.id, i))
    return map
  }, [shown])

  const shownInspect = useMemo(() => shown.map(cardRowInspectItem), [shown])

  // Grouped browse: sections in the same order the flat view sorts, so
  // switching modes never scrambles the cards — it only re-organizes them.
  const groups = useMemo(() => {
    const m = new Map<string, CardRow[]>()
    for (const c of shown) {
      const k = c.set_name || 'Unknown set'
      const arr = m.get(k)
      if (arr) arr.push(c)
      else m.set(k, [c])
    }
    return [...m.entries()]
  }, [shown])

  const hasFilters = !!(q || setId || rarity || type || promoEventOnly || !ownedOnly || sort !== 'price_desc')
  const clearFilters = () => {
    setQ(''); setSetId(''); setRarity(''); setType(''); setSort('price_desc')
    setOwnedOnly(true); setPromoEventOnly(false)
  }

  const openDetails = (cardId: string) => {
    setInspect(null)
    void openCard(cardId)
  }

  const ownedTotal = state?.progress.cardsOwned ?? inv.reduce((n, r) => n + r.quantity, 0)
  const collectionValue = state?.collectionValue ?? inv.reduce((n, r) => n + r.value, 0)

  const renderTile = (c: CardRow) => {
    const idx = shownIndex.get(c.id) ?? 0
    const owned = c.ownedQty ?? 0
    const variants = (c.ownedVariants ?? []).map((v) => v.label).join(', ')
    const label = `${c.name}, ${c.set_name ?? 'Unknown set'} #${c.number}, ${fmtUsd(c.price?.usd)}, ${owned ? `owned ×${owned}` : 'not owned'}${variants ? `, variants: ${variants}` : ''}`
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
            <div className="cg-card-set">{c.set_name ?? 'Unknown set'} · #{c.number}</div>
            <div className="cg-card-row">
              <RarityBadge rarity={c.rarity} />
              <span className="cg-card-price">{fmtUsd(c.price?.usd)}</span>
            </div>
            {(c.ownedVariants ?? []).length > 0 && (
              <div className="cg-variants">
                {(c.ownedVariants ?? []).map((v) => (
                  <span
                    key={v.variant}
                    className="cg-variant"
                    title={`You own this as ${v.label} — a separate printing of #${c.number}, not the plain card`}
                  >
                    {v.label}{v.qty > 1 ? ` ×${v.qty}` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
        </button>
        <button
          type="button"
          className="cg-inspect-btn"
          aria-label={`Inspect ${c.name} full screen`}
          title="Inspect full screen"
          onClick={() => setInspect({ items: shownInspect, index: idx })}
        >
          <Icon name="maximize" size={15} />
        </button>
      </article>
    )
  }

  return (
    <div className="cg-page">
      <header className="cg-hero">
        <div className="cg-hero-main">
          <div className="cg-kicker"><Icon name="library" size={13} /> Collection vault</div>
          <h1>Collection</h1>
          <p>Every card you own — priced from real TCGplayer market data. Inspect the art up close or flip through your binders.</p>
        </div>
        <div className="cg-hero-stats">
          <div className="cg-stat">
            <span className="cg-stat-icon"><Icon name="layers" size={17} /></span>
            <div>
              <div className="cg-stat-lbl">Cards owned</div>
              <div className="cg-stat-val">{ownedTotal.toLocaleString()}</div>
            </div>
          </div>
          <div className="cg-stat">
            <span className="cg-stat-icon"><Icon name="coins" size={17} /></span>
            <div>
              <div className="cg-stat-lbl">Collection value</div>
              <div className="cg-stat-val">{fmtUsd(collectionValue)}</div>
            </div>
          </div>
          <div className="cg-stat">
            <span className="cg-stat-icon"><Icon name="book" size={17} /></span>
            <div>
              <div className="cg-stat-lbl">Binders</div>
              <div className="cg-stat-val">{state?.binders.count ?? 0}</div>
            </div>
          </div>
        </div>
      </header>

      <CapacityStrip />

      {showcase.length > 0 && (
        <section className="cg-showcase" aria-labelledby="cg-showcase-title">
          <div className="cg-sec-head">
            <div>
              <div className="cg-kicker"><Icon name="star" size={12} /> Showcase</div>
              <h2 id="cg-showcase-title">Highlights from your collection</h2>
            </div>
            <p>Favorites, graded slabs and top values — click one to inspect it full screen</p>
          </div>
          <div className="cg-showcase-rail">
            {showcase.map(({ row, card }, i) => {
              const tag = row.favorite ? 'Favorite' : row.graded_grade ? row.graded_grade : 'Top value'
              const tagIcon: IconName = row.favorite ? 'star' : row.graded_grade ? 'trophy' : 'sparkles'
              return (
                <button
                  key={row.id}
                  type="button"
                  className="cg-showcase-card"
                  aria-label={`Inspect ${row.name} full screen`}
                  title={`Inspect ${row.name}`}
                  onClick={() => setInspect({ items: showcaseItems, index: i })}
                >
                  <span className="cg-showcase-art">
                    <CardImg
                      src={row.image_small ?? card?.image_small ?? null}
                      alt={row.name}
                      cardId={row.card_id}
                      rarity={card?.rarity ?? null}
                      variant={row.variant}
                      noZoom
                    />
                  </span>
                  <span className="cg-showcase-meta">
                    <b>{row.name}</b>
                    <span>{row.set_name} · {row.condition}</span>
                    <span className={`cg-showcase-tag${row.favorite ? ' is-fav' : ''}`}>
                      <Icon name={tagIcon} size={11} /> {tag}
                    </span>
                    <span className="cg-showcase-val">{fmtUsd(row.value)}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      <div className="cg-toolbar">
        <div className="cg-toolbar-row cg-toolbar-filters">
          <Input
            leading="search"
            type="search"
            className="cg-search"
            aria-label="Search cards"
            placeholder="Search name, number, set…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="cg-filter-scroll">
            <Select aria-label="Set" className="cg-select" value={setId} onChange={(e) => setSetId(e.target.value)}>
              <option value="">All sets</option>
              {sets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
            <Select aria-label="Rarity" className="cg-select" value={rarity} onChange={(e) => setRarity(e.target.value)}>
              <option value="">All rarities</option>
              {facets.rarities.map((r) => <option key={r.rarity} value={r.rarity}>{r.rarity} ({r.n})</option>)}
            </Select>
            <Select aria-label="Type" className="cg-select" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All types</option>
              {facets.types.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
            <Select aria-label="Sort cards" className="cg-select" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="price_desc">Price ↓</option>
              <option value="price_asc">Price ↑</option>
              <option value="name_asc">Name A–Z</option>
              <option value="set_desc">Newest set</option>
              <option value="number_asc">Set order</option>
            </Select>
            <div className="cg-chips">
              <button
                type="button"
                className={`cg-chip${ownedOnly ? ' is-on' : ''}`}
                aria-pressed={ownedOnly}
                onClick={() => setOwnedOnly(!ownedOnly)}
              >
                <Icon name={ownedOnly ? 'check' : 'library'} size={13} /> Owned only
              </button>
              <button
                type="button"
                className={`cg-chip${promoEventOnly ? ' is-on' : ''}`}
                aria-pressed={promoEventOnly}
                onClick={() => setPromoEventOnly(!promoEventOnly)}
                title="Only promos you could not buy inside a product: league and tournament rewards, store events, movies, magazines and gifts with purchase"
              >
                <Icon name={promoEventOnly ? 'check' : 'sparkles'} size={13} /> Promo events
              </button>
            </div>
          </div>
        </div>
        <div className="cg-toolbar-row cg-toolbar-row-2">
          <div className="cg-toolbar-right">
            <span className="cg-result">
              {shown.length.toLocaleString()}{total > shown.length ? ` of ${total.toLocaleString()}` : ''} card{shown.length === 1 && total <= 1 ? '' : 's'}
            </span>
            {hasFilters && <button type="button" className="cg-clear" onClick={clearFilters}>Clear filters</button>}
            <div className="cg-seg" role="group" aria-label="Browse mode">
              <button type="button" className={browse === 'flat' ? 'is-on' : ''} aria-pressed={browse === 'flat'} onClick={() => setBrowse('flat')} title="Flat grid">
                <Icon name="grid" size={14} /> Flat
              </button>
              <button type="button" className={browse === 'byset' ? 'is-on' : ''} aria-pressed={browse === 'byset'} onClick={() => setBrowse('byset')} title="Group by set">
                <Icon name="layers" size={14} /> By set
              </button>
            </div>
            <DensityControl value={density} onChange={setDensity} />
          </div>
        </div>
      </div>

      {failed && cards.length === 0 ? (
        <UiEmptyState
          icon="alert"
          title="Couldn't load your cards"
          text="The catalogue did not answer. Nothing was changed."
          action={<Button variant="primary" onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>}
        />
      ) : loading && cards.length === 0 ? (
        <LoadingState text="Loading cards…" />
      ) : shown.length === 0 ? (
        <UiEmptyState
          icon="library"
          title="No cards here yet"
          text="Rip some packs or buy singles on the Market."
          action={<Button variant="primary" icon="package-open" onClick={() => { window.location.hash = '#/packs' }}>Open packs</Button>}
        />
      ) : browse === 'byset' ? (
        <div className="cg-set-sections">
          {groups.map(([name, cardsInSet]) => {
            const ownedCount = cardsInSet.reduce((a, c) => a + (c.ownedQty ?? 0), 0)
            const value = cardsInSet.reduce((a, c) => a + (c.price?.usd ?? 0) * (c.ownedQty || 0), 0)
            return (
              <SetSection
                key={name}
                setName={name}
                stats={<>{cardsInSet.length} card{cardsInSet.length === 1 ? '' : 's'} · {ownedCount} owned · {fmtUsd(value)}</>}
              >
                <VirtualGrid
                  className={`cg-grid ${density !== 'comfortable' ? `density-${density}` : ''}`}
                  items={cardsInSet}
                  density={density}
                  minHeight={200}
                  empty={null}
                  render={(c) => renderTile(c)}
                />
              </SetSection>
            )
          })}
        </div>
      ) : (
        <VirtualGrid
          className={`cg-grid ${density !== 'comfortable' ? `density-${density}` : ''}`}
          items={shown}
          density={density}
          empty={null}
          render={(c) => renderTile(c)}
        />
      )}

      {/* Scroll sentinel: crossing it pulls the next 250 cards. Placed after
          whichever grid is mounted so both browse modes fill themselves. */}
      {shown.length < total && shown.length > 0 && (
        <div ref={sentinel} style={{ height: 1 }} aria-hidden="true" />
      )}
      {loadingMore && (
        <div className="cg-more">Loading more cards…</div>
      )}

      {inspect && inspect.items[inspect.index] && (
        <CardInspect
          items={inspect.items}
          index={inspect.index}
          onIndexChange={(index) => setInspect((cur) => (cur ? { ...cur, index } : cur))}
          onClose={() => setInspect(null)}
          onOpenDetails={openDetails}
        />
      )}
    </div>
  )
}
