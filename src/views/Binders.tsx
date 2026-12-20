import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, type BinderAvailableRow, type BinderCover, type BinderDetail, type BinderSlot, type BinderSummary } from '../api'
import { useStore } from '../store'
import { CardImg, fmtUsd } from '../components'
import { variantTag } from '../variant-label'
import { Icon } from '../ui/icons'
import {
  Button,
  DensityControl,
  Drawer,
  EmptyState as UiEmptyState,
  Input,
  LoadingState,
  ProgressBar,
  StatTile,
} from '../ui/components'
import { CardInspect, type InspectItem } from '../ui/CardInspect'

// ---------------------------------------------------------------------------
// Binders — the physical half of the collection.
//
// Two states, one verb: put cards in pockets and flip through them.
//
// The shelf shows CLOSED BINDERS: a board with a spine down the left, hinges,
// the cover stock you chose, a paper title label and the page block on the
// right edge. Opening one shows a real spread — two 3×3 pages around a ring
// spine — with page-turn motion and keyboard flipping. Covers are earned by
// filling binders (the server owns the unlock rule), not bought.
// ---------------------------------------------------------------------------

const SLOTS_PER_PAGE = 9
// Stored per binder, so the KEYS are save data — only the swatch values are
// themed (var(--blue) darkens in the dark theme).
const ACCENTS: Record<string, string> = {
  yellow: '#ffcb05', blue: 'var(--blue)', red: '#ff5d5d', green: '#2ee6a8', purple: '#a78bfa',
}
const ACCENT_KEYS = Object.keys(ACCENTS)

const PAGE_SLOTS = Array.from({ length: SLOTS_PER_PAGE }, (_, i) => i)

/** The cover catalogue plus the slotted count that unlocks it. */
function useCoverCatalog() {
  const [cat, setCat] = useState<{ covers: BinderCover[]; slotted: number } | null>(null)
  const reload = useCallback(() => {
    api.binderCovers().then(setCat).catch(() => {})
  }, [])
  useEffect(() => { reload() }, [reload])
  return { cat, reload }
}

/** A row of cover stocks. Locked ones say what earns them, and the server
 *  enforces the same rule on both create and update. */
function CoverPicker({ cat, value, onPick, busy, compact }: {
  cat: { covers: BinderCover[]; slotted: number } | null
  value: string
  onPick: (id: string) => void
  busy?: boolean
  compact?: boolean
}) {
  if (!cat) return <div className="faint small">Checking the cover stock…</div>
  return (
    <div className="cg-cover-grid" role="group" aria-label="Cover stock">
      {cat.covers.map((c) => {
        const locked = cat.slotted < c.unlockAt
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={value === c.id}
            disabled={locked || busy}
            className={`cg-cover-opt cg-stock-${c.id}${value === c.id ? ' is-on' : ''}${locked ? ' is-locked' : ''}`}
            title={locked
              ? `${c.label} — unlocks at ${c.unlockAt} cards in binders (you have ${cat.slotted})`
              : `${c.label} — ${c.blurb}`}
            onClick={() => onPick(c.id)}
          >
            <span className="cg-cover-swatch" aria-hidden>
              {locked ? <Icon name="lock" size={13} /> : c.special ? <Icon name="sparkles" size={13} /> : null}
            </span>
            <span className="cg-cover-opt-text">
              <b>{c.label}</b>
              {(locked || !compact) && <span>{locked ? `Unlocks at ${c.unlockAt} slotted` : c.blurb}</span>}
            </span>
            {value === c.id && <Icon name="check" size={15} />}
          </button>
        )
      })}
    </div>
  )
}

export function BindersView() {
  const { toast } = useStore()
  const [binders, setBinders] = useState<BinderSummary[]>([])
  // One detail read per binder so the shelf can show a real peek and a real
  // fill meter — the summary only carries counts, not what's in the pockets.
  const [covers, setCovers] = useState<Record<number, BinderDetail>>({})
  const [openId, setOpenId] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState('')
  const [draftAccent, setDraftAccent] = useState('yellow')
  const [draftCover, setDraftCover] = useState('vinyl')
  const [busy, setBusy] = useState(false)
  const [deletingId, setDeletingId] = useState<number | null>(null)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const { cat, reload: reloadCovers } = useCoverCatalog()

  const load = useCallback(async () => {
    // A failed shelf read used to become an empty array, which rendered the
    // "No binders yet" invitation over binders that still existed.
    const rows = await api.binders().catch(() => null)
    if (!rows) { setStatus((s) => (s === 'ready' ? s : 'error')); return }
    setBinders(rows)
    setStatus('ready')
    reloadCovers()
    // Every binder, not the first twelve: a capped slice made binder 13 and up
    // silently lose its peek and its page count on the shelf.
    const pairs = await Promise.all(
      rows.map(async (b) => {
        const d = await api.binderDetail(b.id).catch(() => null)
        return [b.id, d] as const
      }),
    )
    const next: Record<number, BinderDetail> = {}
    for (const [id, d] of pairs) if (d) next[id] = d
    setCovers(next)
  }, [reloadCovers])

  useEffect(() => { load() }, [load])

  const resetDraft = () => {
    setDraft('')
    setDraftAccent('yellow')
    setDraftCover('vinyl')
  }

  const create = async () => {
    const name = draft.trim()
    if (!name) { toast('Name the binder first', 'bad'); return }
    setBusy(true)
    try {
      const b = await api.createBinder(name, draftAccent, draftCover)
      toast(`Binder "${name}" created`, 'good')
      resetDraft()
      setCreating(false)
      await load()
      if (b?.id) setOpenId(b.id)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create the binder', 'bad')
    } finally { setBusy(false) }
  }

  const destroy = async (b: BinderSummary) => {
    if (!confirm(`Delete binder "${b.name}"? The cards go back to your collection — nothing is lost.`)) return
    setDeletingId(b.id)
    try {
      await api.deleteBinder(b.id)
      toast('Binder deleted — cards kept')
      await load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not delete the binder', 'bad')
    } finally { setDeletingId(null) }
  }

  if (openId != null) {
    return <BinderDetailV id={openId} cat={cat} onCovers={reloadCovers} onBack={() => { setOpenId(null); load() }} onChanged={load} />
  }

  // Summed from the shelf rows, not from /api/state: a binding or a removal
  // has to move this number immediately, and the shelf is what just reloaded.
  const slotted = binders.reduce((n, b) => n + b.cardCount, 0)
  const totalValue = binders.reduce((n, b) => n + b.value, 0)

  return (
    <div className="cg-page">
      <header className="cg-hero cg-binders-hero">
        <div className="cg-hero-main">
          <div className="cg-kicker"><Icon name="book" size={13} /> Binder shelf</div>
          <h1>Binders</h1>
          <p>Nine pockets a page, two pages a spread. Pick the cover, fill the pockets, and flip through the book.</p>
        </div>
        {!creating && (
          <div className="cg-hero-actions">
            <Button variant="primary" icon="book" onClick={() => setCreating(true)}>New binder</Button>
          </div>
        )}
      </header>

      {binders.length > 0 && (
        <div className="cg-binder-stats">
          <StatTile label="Binders" value={binders.length} icon="book" />
          <StatTile label="Slotted cards" value={slotted.toLocaleString()} icon="layers" />
          <StatTile label="Binder value" value={fmtUsd(totalValue)} icon="coins" tone="accent" />
        </div>
      )}

      {creating && (
        <section className="cg-panel cg-binder-new" aria-label="New binder">
          <div className="cg-binder-new-head"><Icon name="book" size={16} /> New binder</div>
          <div className="cg-form-row">
            <Input
              autoFocus
              className="cg-new-name"
              leading="book"
              placeholder="Name it — “Trade Binder”, “Vintage”…"
              value={draft}
              aria-label="Binder name"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void create() }}
            />
            <div className="cg-control-block">
              <span className="cg-field-label">Spine colour</span>
              <div className="cg-accent-row" role="group" aria-label="Spine colour">
                {ACCENT_KEYS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={draftAccent === k}
                    aria-label={k}
                    title={`${k} spine`}
                    className={`cg-accent${draftAccent === k ? ' is-on' : ''}`}
                    style={{ background: ACCENTS[k] }}
                    onClick={() => setDraftAccent(k)}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="cg-cover-panel">
            <span className="cg-field-label">Cover stock</span>
            <CoverPicker cat={cat} value={draftCover} onPick={setDraftCover} />
          </div>
          <div className="cg-form-actions">
            <Button variant="ghost" onClick={() => { setCreating(false); resetDraft() }}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={() => void create()}>Create binder</Button>
          </div>
        </section>
      )}

      {status === 'loading' && binders.length === 0 ? (
        <div className="cg-panel"><LoadingState text="Loading binders…" /></div>
      ) : status === 'error' && binders.length === 0 ? (
        <div className="cg-panel">
          <UiEmptyState
            icon="alert"
            title="Couldn't load your binders"
            text="The binder shelf did not load. Nothing was changed."
            action={<Button variant="primary" onClick={() => void load()}>Try again</Button>}
          />
        </div>
      ) : binders.length === 0 ? (
        <div className="cg-panel">
          <UiEmptyState
            icon="book"
            title="No binders yet"
            text="A binder is where a pile of cards becomes a collection you can flip through. Make one, then drop cards in."
            action={creating ? undefined : <Button variant="primary" icon="book" onClick={() => setCreating(true)}>New binder</Button>}
          />
        </div>
      ) : (
        <div className="cg-binder-shelf">
          {binders.map((b) => {
            const d = covers[b.id]
            const pages = d?.pages ?? Math.max(1, Math.ceil(b.cardCount / SLOTS_PER_PAGE))
            const cap = pages * SLOTS_PER_PAGE
            const free = Math.max(0, cap - b.cardCount)
            const pct = cap > 0 ? Math.min(100, (b.cardCount / cap) * 100) : 0
            const peek = (d?.slots ?? []).slice(0, 3)
            const stock = cat?.covers.find((c) => c.id === b.cover)
            return (
              <article
                key={b.id}
                className={`cg-binder cg-stock-${b.cover ?? 'vinyl'}${stock?.special ? ' is-special' : ''}`}
                style={{ '--accent': ACCENTS[b.accent] ?? ACCENTS.yellow } as React.CSSProperties}
              >
                <div
                  className="cg-binder-open"
                  role="button"
                  tabIndex={0}
                  aria-label={`Open binder ${b.name} — ${stock?.label ?? 'vinyl'}`}
                  onClick={() => setOpenId(b.id)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(b.id) }
                  }}
                  title={`Open ${b.name} — ${stock?.label ?? 'vinyl'}`}
                >
                  <span className="cg-binder-spine" aria-hidden />
                  <div className="cg-binder-body">
                    <div className="cg-binder-plate">
                      <b>{b.name}</b>
                      <span>{b.cardCount} card{b.cardCount === 1 ? '' : 's'} · {pages} page{pages === 1 ? '' : 's'} · {stock?.label ?? 'black vinyl'}</span>
                    </div>
                    <div className="cg-binder-peek" aria-hidden>
                      {peek.map((s) => (
                        <div key={s.inventory_id} className="cg-binder-peek-card">
                          <CardImg src={s.image_small} alt="" cardId={s.card_id} rarity={s.rarity} variant={s.variant} noZoom />
                        </div>
                      ))}
                      {Array.from({ length: Math.max(0, 3 - peek.length) }, (_, i) => (
                        <div key={`gap-${i}`} className="cg-binder-peek-card is-empty" />
                      ))}
                    </div>
                    <div className="cg-binder-foot">
                      <ProgressBar value={pct} label={`${b.name} fill`} />
                      <div className="cg-binder-foot-row">
                        <span>{free === 0 ? 'Full — add another binder' : `${free} pocket${free === 1 ? '' : 's'} free`}</span>
                        <b>{fmtUsd(b.value)}</b>
                      </div>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="cg-binder-del"
                  title={`Delete binder ${b.name}`}
                  aria-label={`Delete binder ${b.name}`}
                  disabled={deletingId === b.id}
                  onClick={(e) => { e.stopPropagation(); void destroy(b) }}
                >
                  <Icon name="x" size={15} />
                </button>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

function BinderDetailV({ id, cat, onCovers, onBack, onChanged }: {
  id: number
  cat: { covers: BinderCover[]; slotted: number } | null
  onCovers: () => void
  onBack: () => void
  onChanged: () => void
}) {
  const { toast, openCard, density, setDensity } = useStore()
  const [detail, setDetail] = useState<BinderDetail | null>(null)
  // A spread is TWO pages: left = 2·spread, right = 2·spread + 1.
  const [spread, setSpread] = useState(0)
  const [turnDir, setTurnDir] = useState<'next' | 'prev' | ''>('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerQ, setPickerQ] = useState('')
  const [available, setAvailable] = useState<BinderAvailableRow[] | null>(null)
  const [dragging, setDragging] = useState<{ page: number; slot: number } | null>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [inspect, setInspect] = useState<{ items: InspectItem[]; index: number } | null>(null)
  const [moving, setMoving] = useState<{ page: number; slot: number } | null>(null)
  const [loadError, setLoadError] = useState(false)

  const load = useCallback(async () => {
    setLoadError(false)
    try { setDetail(await api.binderDetail(id)) } catch { setLoadError(true) }
  }, [id])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!pickerOpen) return
    setAvailable(null)
    let alive = true
    const t = setTimeout(() => {
      api.binderAvailable(pickerQ)
        .then((rows) => { if (alive) setAvailable(rows) })
        .catch(() => { if (alive) setAvailable([]) })
    }, 180)
    return () => { alive = false; clearTimeout(t) }
  }, [pickerQ, pickerOpen])

  // Esc cancels an in-progress drag or tap-to-move.
  useEffect(() => {
    if (!dragging && !moving) return
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setDragging(null)
      setMoving(null)
      setDragOver(null)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [dragging, moving])

  const orderedSlots = useMemo(
    () => (detail ? [...detail.slots].sort((a, b) => a.page - b.page || a.slot - b.slot) : []),
    [detail],
  )
  const inspectItems = useMemo<InspectItem[]>(() => orderedSlots.map((s) => ({
    cardId: s.card_id,
    name: s.name,
    setName: s.set_name,
    number: s.number,
    rarity: s.rarity,
    imageSmall: s.image_small,
    imageLarge: s.image_large,
    valueUsd: s.value,
    valueLabel: 'Copy value',
    ownedQty: 1,
    variant: s.variant,
    variantLabel: variantTag(s.variant),
    condition: s.condition,
    note: `Page ${s.page + 1}, pocket ${s.slot + 1}.`,
  })), [orderedSlots])

  // The open spread always shows two pages, so the count includes the blank
  // right-hand sheet of a one-page binder.
  const pageCount = detail ? Math.max(1, Math.max(0, ...detail.slots.map((s) => s.page), 0) + 1) : 1
  const spreadCount = Math.max(1, Math.ceil(Math.max(pageCount, 2) / 2))
  useEffect(() => {
    if (spread >= spreadCount) setSpread(spreadCount - 1)
  }, [spread, spreadCount])

  if (!detail) {
    return (
      <div className="cg-page cg-binder-detail">
        <div className="cg-binder-detail-top">
          <Button variant="ghost" size="sm" icon="chevron-left" className="cg-binder-back" onClick={onBack}>All binders</Button>
        </div>
        {loadError ? (
          <div className="cg-panel">
            <UiEmptyState
              icon="alert"
              title="Couldn't load this binder"
              text="The binder did not load. Nothing was changed."
              action={<Button variant="primary" onClick={() => void load()}>Try again</Button>}
            />
          </div>
        ) : <LoadingState text="Loading binder…" />}
      </div>
    )
  }

  const { binder, slots } = detail
  const maxPage = pageCount - 1
  const leftPage = spread * 2
  const rightPage = leftPage + 1
  const shownPages = spreadCount * 2
  const slotsOn = (p: number) => slots.filter((s) => s.page === p)
  const freeOnPage = (p: number) => PAGE_SLOTS.filter((i) => !slots.some((s) => s.page === p && s.slot === i))
  const stock = cat?.covers.find((c) => c.id === binder.cover)

  const goSpread = (target: number) => {
    if (target < 0 || target >= spreadCount || target === spread) return
    setTurnDir(target > spread ? 'next' : 'prev')
    setSpread(target)
  }

  const place = async (inventoryId: number, target?: { page: number; slot: number }): Promise<boolean> => {
    try {
      const res = await api.binderPlace(id, inventoryId, target?.page, target?.slot)
      toast(target ? 'Moved' : 'Placed in binder', 'good')
      // Follow the card: a new placement can land on a page you cannot see.
      if (res && typeof res.page === 'number') {
        const nextSpread = Math.floor(res.page / 2)
        if (nextSpread !== spread) setTurnDir(nextSpread > spread ? 'next' : 'prev')
        setSpread(nextSpread)
      }
      await load()
      onChanged()
      onCovers()
      return true
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Placement failed', 'bad')
      return false
    }
  }

  const remove = async (inventoryId: number) => {
    setMoving(null)
    try {
      await api.binderRemove(id, inventoryId)
      toast('Removed from binder')
      await load()
      onChanged()
      onCovers()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the card', 'bad')
    }
  }

  /** Drop or tap-place a card onto a pocket: moves it, or swaps if occupied. */
  const dropOn = async (to: { page: number; slot: number }) => {
    const from = dragging ?? moving
    setDragging(null)
    setMoving(null)
    setDragOver(null)
    if (!from) return
    if (from.page === to.page && from.slot === to.slot) return
    try {
      const res = await api.binderMove(id, from, to)
      toast(res.swapped ? 'Swapped pockets' : 'Moved to new pocket', 'good')
      await load()
      onChanged()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Move failed', 'bad')
    }
  }

  /** The arrows move a whole spread, so a dropped card takes the first gap in it. */
  const dropOnSpread = async (target: number) => {
    if (!dragging) return
    if (target < 0) return
    const first = target * 2
    const gap = freeOnPage(first)[0]
    if (gap !== undefined) { await dropOn({ page: first, slot: gap }); return }
    const second = freeOnPage(first + 1)[0]
    if (second !== undefined) { await dropOn({ page: first + 1, slot: second }); return }
    toast('Both pages of that spread are full', 'bad')
  }

  const updateMeta = async (patch: { name?: string; accent?: string; cover?: string }): Promise<boolean> => {
    try {
      await api.updateBinder(id, patch)
      await load()
      onChanged()
      onCovers()
      if (patch.cover) toast(`Cover changed to ${cat?.covers.find((c) => c.id === patch.cover)?.label ?? patch.cover}`, 'good')
      return true
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not change the binder', 'bad')
      return false
    }
  }

  const closeRename = () => {
    setRenaming(false)
    requestAnimationFrame(() => document.getElementById('cg-rename-btn')?.focus())
  }

  const saveRename = async () => {
    const trimmed = nameDraft.trim()
    if (!trimmed) { toast('Name the binder first', 'bad'); return }
    if (await updateMeta({ name: trimmed })) closeRename()
  }

  const flipTarget = (target: number) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragging || target < 0 || target >= spreadCount) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      e.currentTarget.classList.add('drag-over')
    },
    onDragLeave: (e: React.DragEvent) => e.currentTarget.classList.remove('drag-over'),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); e.currentTarget.classList.remove('drag-over'); void dropOnSpread(target) },
  })

  const openPocketInspect = (s: BinderSlot) => {
    const idx = orderedSlots.findIndex((x) => x.inventory_id === s.inventory_id)
    setInspect({ items: inspectItems, index: Math.max(0, idx) })
  }

  const pageSheet = (pageNo: number) => {
    const onPage = slotsOn(pageNo)
    const beyond = pageNo > maxPage
    return (
      <div className={`cg-sheet${beyond ? ' is-blank' : ''}`} key={`p${pageNo}`}>
        <div className="cg-page-tag">
          <span>Page {pageNo + 1}</span>
          <span>{onPage.length}/{SLOTS_PER_PAGE} pockets</span>
        </div>
        <div className="cg-pockets">
          {PAGE_SLOTS.map((i) => {
            const s = onPage.find((x) => x.slot === i)
            const pos = { page: pageNo, slot: i }
            const isMoveSource = moving?.page === pageNo && moving.slot === i
            return (
              <Pocket
                key={i}
                slotData={s}
                dragging={dragging !== null}
                moving={moving !== null}
                isMoveSource={isMoveSource}
                isTarget={moving !== null && !isMoveSource}
                targetLabel={`page ${pageNo + 1}, pocket ${i + 1}`}
                isDragOver={dragOver === `${pageNo}:${i}`}
                onDragStart={() => { setMoving(null); setDragging(pos) }}
                onDragEnd={() => { setDragging(null); setDragOver(null) }}
                onDragOverPocket={() => setDragOver(`${pageNo}:${i}`)}
                onDragLeavePocket={() => setDragOver(null)}
                onDropPocket={() => { void dropOn(pos) }}
                onClick={() => {
                  if (moving) void dropOn(pos)
                  else if (s && !dragging) void openCard(s.card_id)
                }}
                onInspect={() => { if (s) openPocketInspect(s) }}
                onMove={() => setMoving((cur) => (cur && cur.page === pageNo && cur.slot === i ? null : pos))}
                onRemove={() => { if (s) void remove(s.inventory_id) }}
              />
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="cg-page cg-binder-detail">
      <header className="cg-binder-detail-head">
        <div className="cg-binder-detail-top">
          <Button variant="ghost" size="sm" icon="chevron-left" className="cg-binder-back" onClick={onBack}>All binders</Button>
          <Button variant="primary" icon="layers" onClick={() => { setMoving(null); setPickerOpen(true) }}>Add cards</Button>
        </div>

        <div className="cg-binder-title-row">
          {renaming ? (
            <>
              <Input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                autoFocus
                className="cg-rename-input"
                aria-label="Binder name"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') { closeRename(); return }
                  if (e.key === 'Enter') void saveRename()
                }}
              />
              <Button variant="primary" size="sm" onClick={() => void saveRename()}>Save</Button>
              <Button variant="ghost" size="sm" onClick={closeRename}>Cancel</Button>
            </>
          ) : (
            <>
              <h1><Icon name="book" size={24} /> {binder.name}</h1>
              <Button id="cg-rename-btn" variant="ghost" size="sm" onClick={() => { setNameDraft(binder.name); setRenaming(true) }}>Rename</Button>
            </>
          )}
        </div>

        <div className="cg-binder-meta">
          <span><Icon name="layers" size={14} /> {detail.cardCount} card{detail.cardCount === 1 ? '' : 's'}</span>
          <span><Icon name="book" size={14} /> {pageCount} page{pageCount === 1 ? '' : 's'}</span>
          <span><Icon name="sparkles" size={14} /> {stock?.label ?? 'Black vinyl'} cover</span>
          <span className="cg-meta-val">Value {fmtUsd(detail.value)}</span>
        </div>

        <div className="cg-binder-controls">
          <div className="cg-control-block">
            <span className="cg-field-label">Spine colour</span>
            <div className="cg-accent-row" role="group" aria-label="Spine colour">
              {ACCENT_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={binder.accent === key}
                  aria-label={key}
                  title={`${key} spine`}
                  className={`cg-accent${binder.accent === key ? ' is-on' : ''}`}
                  style={{ background: ACCENTS[key] }}
                  onClick={() => void updateMeta({ accent: key })}
                />
              ))}
            </div>
          </div>
          <div className="cg-control-block cg-cover-panel">
            <span className="cg-field-label">Cover stock</span>
            <CoverPicker compact cat={cat} value={binder.cover ?? 'vinyl'} onPick={(cover) => void updateMeta({ cover })} />
          </div>
        </div>
      </header>

      {(dragging || moving) && (
        <div className="cg-drag-hint" role="status">
          <span>
            {dragging
              ? 'Drop on a pocket to move it — or on Prev / Next to send it to another spread.'
              : 'Tap another pocket to move or swap the card. You can also flip spreads first.'}
          </span>
          <Button variant="ghost" size="sm" onClick={() => { setDragging(null); setMoving(null); setDragOver(null) }}>Cancel</Button>
        </div>
      )}

      <section
        className={`cg-book cg-stock-${binder.cover ?? 'vinyl'}${stock?.special ? ' is-special' : ''}`}
        style={{ '--accent': ACCENTS[binder.accent] ?? ACCENTS.yellow } as React.CSSProperties}
        aria-label={`${binder.name} binder spread`}
      >
        <div className="cg-book-top">
          <div className="cg-book-title"><Icon name="book" size={15} /> {binder.name} <span>{stock?.label ?? 'Vinyl'}</span></div>
          <span className="cg-book-spread-meta">Spread {spread + 1} of {spreadCount}</span>
        </div>

        <div
          className="cg-book-stage"
          tabIndex={0}
          role="group"
          aria-label="Binder pages — use Left and Right arrow keys to flip"
          onKeyDown={(e) => {
            if ((e.target as HTMLElement).closest('input, textarea, select')) return
            if (e.key === 'ArrowLeft') { e.preventDefault(); goSpread(spread - 1) }
            else if (e.key === 'ArrowRight') { e.preventDefault(); goSpread(spread + 1) }
          }}
        >
          <div className={`cg-spread${turnDir ? ` turn-${turnDir}` : ''}`} key={spread}>
            {pageSheet(leftPage)}
            <div className="cg-rings" aria-hidden>
              <span /><span /><span /><span /><span />
            </div>
            {pageSheet(rightPage)}
          </div>
        </div>

        <div className="cg-book-nav">
          <Button
            variant="secondary"
            icon="chevron-left"
            disabled={spread === 0}
            className="cg-flip"
            onClick={() => goSpread(spread - 1)}
            aria-label="Previous spread"
            title="Previous spread"
            {...flipTarget(spread - 1)}
          >
            Prev
          </Button>
          <div className="cg-book-pagenum">
            Pages {leftPage + 1}–{rightPage + 1} of {shownPages}
            <span>{slotsOn(leftPage).length + slotsOn(rightPage).length}/{SLOTS_PER_PAGE * 2} pockets on this spread · {spreadCount} spread{spreadCount === 1 ? '' : 's'}</span>
          </div>
          <Button
            variant="secondary"
            iconRight="chevron-right"
            disabled={spread >= spreadCount - 1}
            className="cg-flip"
            onClick={() => goSpread(spread + 1)}
            aria-label="Next spread"
            title="Next spread"
            {...flipTarget(spread + 1)}
          >
            Next
          </Button>
        </div>
      </section>

      <div className="cg-book-hint">
        <span>
          {(freeOnPage(leftPage).length + freeOnPage(rightPage).length) > 0
            ? `${freeOnPage(leftPage).length + freeOnPage(rightPage).length} empty pocket${(freeOnPage(leftPage).length + freeOnPage(rightPage).length) === 1 ? '' : 's'} on this spread — Add cards drops straight into the first one, and the book follows the card.`
            : 'This spread is full. Flip on, or drop a card on Next to start the next page.'}
        </span>
        <span className="cg-book-keys"><kbd>←</kbd><kbd>→</kbd> flip spreads <span>·</span> drag or use Move to rearrange <span>·</span> the expand button inspects full screen</span>
      </div>

      <Drawer
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title={`Add cards to ${binder.name}`}
        subtitle="Pick a card to drop it into the first free pocket."
        width={760}
      >
        <div className="cg-picker-tools">
          <Input
            autoFocus
            leading="search"
            type="search"
            placeholder="Search your un-slotted cards…"
            value={pickerQ}
            aria-label="Search un-slotted cards"
            onChange={(e) => setPickerQ(e.target.value)}
          />
          <DensityControl value={density} onChange={setDensity} />
        </div>
        {available === null ? (
          <LoadingState text="Loading your cards…" />
        ) : available.length === 0 ? (
          <UiEmptyState icon="boxes" title="Nothing to add" text="Every raw card is already in a binder." />
        ) : (
          <div className={`cg-picker-grid${density !== 'comfortable' ? ` is-${density}` : ''}`}>
            {available.map((a) => (
              <button
                key={a.id}
                type="button"
                className="cg-picker-tile"
                aria-label={`Add ${a.name} to ${binder.name}`}
                onClick={() => {
                  void place(a.id).then((ok) => {
                    if (ok) setAvailable((rows) => (rows ? rows.filter((r) => r.id !== a.id) : rows))
                  })
                }}
              >
                <div className="cg-picker-art">
                  <CardImg src={a.image_small} alt={a.name} cardId={a.card_id} variant={a.variant} noZoom />
                </div>
                <div className="cg-picker-name">{a.name}</div>
                <div className="cg-picker-set">{a.set_name} · {a.condition}</div>
                <div className="cg-picker-row">
                  <span>{fmtUsd(a.value)}</span>
                  <span className="cg-picker-add">Add +</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </Drawer>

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

function Pocket({ slotData, dragging, moving, isMoveSource, isTarget, targetLabel, isDragOver, onDragStart, onDragEnd, onDragOverPocket, onDragLeavePocket, onDropPocket, onClick, onInspect, onMove, onRemove }: {
  slotData?: BinderSlot
  dragging: boolean
  moving: boolean
  isMoveSource: boolean
  isTarget: boolean
  targetLabel: string
  isDragOver: boolean
  onDragStart: () => void
  onDragEnd: () => void
  onDragOverPocket: () => void
  onDragLeavePocket: () => void
  onDropPocket: () => void
  onClick: () => void
  onInspect: () => void
  onMove: () => void
  onRemove: () => void
}) {
  const acceptDrop = (e: React.DragEvent) => { if (dragging) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; onDragOverPocket() } }
  const dropProps = {
    onDragOver: acceptDrop,
    onDragLeave: onDragLeavePocket,
    onDrop: (e: React.DragEvent) => { e.preventDefault(); onDropPocket() },
  }
  if (!slotData) {
    const cls = `cg-pocket is-empty${dragging || moving ? ' is-target' : ''}${isDragOver ? ' is-drag-over' : ''}`
    if (moving) {
      return (
        <button type="button" className={cls} aria-label={`Move card to ${targetLabel}`} onClick={onClick} {...dropProps}>
          {isDragOver ? 'Drop' : 'Move here'}
        </button>
      )
    }
    return <div className={cls} {...dropProps}>{isDragOver ? 'Drop' : ''}</div>
  }
  return (
    <div
      className={`cg-pocket is-filled${dragging && !isDragOver ? ' is-drag-source' : ''}${isDragOver ? ' is-drag-over' : ''}${isTarget ? ' is-target' : ''}${isMoveSource ? ' is-move-source' : ''}`}
      {...dropProps}
    >
      <div
        className="cg-pocket-open"
        role="button"
        tabIndex={0}
        aria-label={moving ? `Move card to ${targetLabel}` : `Open ${slotData.name} details`}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() }
        }}
      >
        <span className="cg-pocket-art">
          <span className="cg-pocket-drag" draggable onDragStart={onDragStart} onDragEnd={onDragEnd} title="Drag to another pocket">
            <CardImg src={slotData.image_small} alt={slotData.name} cardId={slotData.card_id} rarity={slotData.rarity} variant={slotData.variant} />
          </span>
          {slotData.favorite ? <span className="cg-pocket-fav" title="Favorite"><Icon name="star" size={11} /></span> : null}
        </span>
        <span className="cg-pocket-label">
          <span className="cg-pocket-name">{slotData.name}</span>
          <span className="cg-pocket-value">{fmtUsd(slotData.value)}</span>
        </span>
      </div>
      <div className="cg-pocket-actions">
        <button
          type="button"
          className="cg-pocket-btn"
          title="Inspect full screen"
          aria-label={`Inspect ${slotData.name} full screen`}
          onClick={onInspect}
        >
          <Icon name="maximize" size={14} />
        </button>
        <button
          type="button"
          className="cg-pocket-btn"
          title={isMoveSource ? 'Cancel move' : 'Move or swap'}
          aria-label={isMoveSource ? `Cancel moving ${slotData.name}` : `Move ${slotData.name}`}
          aria-pressed={isMoveSource}
          onClick={onMove}
        >
          <Icon name="arrow-left-right" size={14} />
        </button>
        <button
          type="button"
          className="cg-pocket-btn"
          title="Remove from binder"
          aria-label={`Remove ${slotData.name} from binder`}
          onClick={onRemove}
        >
          <Icon name="x" size={14} />
        </button>
      </div>
    </div>
  )
}
