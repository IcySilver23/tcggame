import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { TearPack, RecordMoment, glowClass, CardImg, FirstUseTip, fmtUsd } from '../components'
import type { LiveItem, LiveSection, LiveChannel, LiveBreakBoard } from '../api'
import { useStore } from '../store'
import { Icon, type IconName } from '../ui/icons'
import { PrebuyInspectButton } from '../ui/PrebuyInspectButton'
import { EmptyState as UIEmptyState, Tabs as UITabs, useEscape, useFocusTrap, type TabItem } from '../ui/components'

// ---------------------------------------------------------------------------
// Live Shopping — the Whatnot wing: a live studio hub of rooms (For You /
// Following, category chips), then a room with a video stage, host overlay,
// pinned lot bar, listings rail and chat. Six formats ride underneath
// unchanged — rip streams, rapid auctions, $1 sudden death, team breaks,
// rip-it-or-ship-it and sealed mystery boxes.
// ---------------------------------------------------------------------------

const STYLE_ICON: Record<string, IconName> = { rip: 'clapperboard', auction: 'gavel', mystery: 'gift', sudden: 'zap', teambreak: 'boxes', ripship: 'truck' }
const STYLE_LABEL: Record<string, string> = { rip: 'Rip streams', auction: 'Auctions', mystery: 'Mystery boxes', sudden: 'Sudden death', teambreak: 'Team breaks', ripship: 'Rip it or ship it' }
/** Chip order on the home grid — fixed, so muscle memory holds. */
const CAT_ORDER = ['rip', 'auction', 'mystery', 'sudden', 'teambreak', 'ripship']

const FEED_TABS: TabItem<'foryou' | 'following'>[] = [
  { id: 'foryou', label: 'For You', icon: 'sparkles' },
  { id: 'following', label: 'Following', icon: 'heart' },
]

const LIVE_TIPS: { icon: IconName; label: string; text: string }[] = [
  { icon: 'gavel', label: 'Auctions', text: 'anti-snipe — every late bid extends the clock' },
  { icon: 'zap', label: 'Sudden death', text: 'no extensions; the last bid wins' },
  { icon: 'boxes', label: 'Team breaks', text: 'claim a species — every pull of it is yours' },
  { icon: 'truck', label: 'Rip or ship', text: 'keep the card or send it home' },
  { icon: 'gift', label: 'Mystery boxes', text: 'a sealed unknown with a hit already inside' },
]

const hueOf = (s: string) => {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360
  return h
}

/** Auction clocks read like the real thing: 0:12, not "12s". */
function mmss(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function countdown(target: string, nowMs: number): string {
  const ms = new Date(target).getTime() - nowMs
  if (ms <= 0) return 'now'
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

function localTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

// Following lives on the device, like the real app's local follow state.
const FOLLOW_KEY = 'wn-following'
function readFollow(): string[] {
  try { return JSON.parse(localStorage.getItem(FOLLOW_KEY) ?? '[]') as string[] } catch { return [] }
}

function HostAvatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const h = hueOf(name)
  return (
    <span
      className={`ls-ava ls-ava-${size}`}
      style={{ background: `linear-gradient(140deg,hsl(${h} 45% 32%),hsl(${(h + 40) % 360} 45% 20%))` }}
      aria-hidden="true"
    >
      <Icon name="user" size={size === 'lg' ? 22 : size === 'sm' ? 13 : 16} />
    </span>
  )
}

// Sealed/no-card lots stay inert — there's nothing to inspect behind the box.
// Card-lot thumbs arm CardImg's built-in hover-zoom + click-to-open via cardId.
function ZoomThumb({ item, small }: { item: LiveItem; small?: boolean }) {
  if (!item.image || !item.cardId) return <CardImg src={item.image} alt={item.name} className={small ? 'ls-thumb-sm' : 'ls-thumb'} />
  return <CardImg src={item.image} alt={item.name} className={small ? 'ls-thumb-sm' : 'ls-thumb'} cardId={item.cardId} />
}

// The HIT-CAM — full-screen pull art when a hit comes out of YOUR pack (or the
// room's). One hit at a time; Next steps through multi-hit packs. Chat-eruption
// flavor runs along the bottom like the real thing.
function HitCam({ hits, idx, onNext, onClose, fallbackFocus }: { hits: { name: string; image: string | null; value: number }[]; idx: number; onNext: () => void; onClose: () => void; fallbackFocus?: () => HTMLElement | null }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(true, ref, fallbackFocus)
  useEscape(true, onClose)
  const hit = hits[idx]
  if (!hit) return null
  const more = idx + 1 < hits.length
  return (
    <div ref={ref} className="ls-hitcam" onClick={onNext} role="dialog" aria-modal="true" aria-label="Hit cam">
      <div className="ls-hitcam-tag"><Icon name="flame" size={20} /> HIT-CAM</div>
      <div className="ls-hitcam-glow" aria-hidden="true" />
      <div className="ls-hitcam-card">
        <CardImg src={hit.image} alt={hit.name} />
      </div>
      <div className="ls-hitcam-name">{hit.name}</div>
      <div className="ls-hitcam-value">market {fmtUsd(hit.value)}</div>
      <div className="ls-hitcam-chat">
        <span>LETS GOOO</span><span>clip it clip it clip it</span><span>NO WAY</span><span>chat im shaking</span><span>THE ROOM IS ON FIRE</span>
      </div>
      <button type="button" className="ls-cta ls-hitcam-btn" onClick={(e) => { e.stopPropagation(); onNext() }}>
        {more ? <>Next hit ({idx + 2}/{hits.length}) <Icon name="arrow-right" size={14} /></> : 'Back to the stream'}
      </button>
    </div>
  )
}

export function LiveShoppingView() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<LiveSection | null>(null)
  const [busy, setBusy] = useState(false)
  const [bidAmt, setBidAmt] = useState<Record<number, string>>({})
  const snipedRef = useRef<Set<number>>(new Set())
  const [reveal, setReveal] = useState<{ paid: number; cards: { name: string; value: number }[]; total: number } | null>(null)
  const [tearing, setTearing] = useState<{ name: string; symbol: string | null; image: string | null; reveal: { paid: number; cards: { name: string; value: number }[]; total: number }; hits: { name: string; cardId: string; image: string | null; value: number }[] | null; recordValue: number | null; packRecordValue: number | null } | null>(null)
  const [hitcam, setHitcam] = useState<{ name: string; cardId: string; image: string | null; value: number }[] | null>(null)
  const [camIdx, setCamIdx] = useState(0)
  const [clockSkew, setClockSkew] = useState(0)
  const [tick, setTick] = useState(0)

  // Browsing vs. being in a room. `null` = home grid, like the app's feed.
  const [watched, setWatched] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<'foryou' | 'following'>('foryou')
  const [cat, setCat] = useState<string>('all')
  const [following, setFollowing] = useState<string[]>(() => readFollow())
  // Chat you type yourself — the room echoes it locally, no server write.
  const [myChat, setMyChat] = useState<{ at: number; who: string; avatar: string; text: string }[]>([])
  const [draft, setDraft] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const tearRef = useRef<HTMLDivElement>(null)
  const revealRef = useRef<HTMLDivElement>(null)
  const restoreRoomFocus = () => {
    const modal = document.querySelector<HTMLElement>('.ls-modal-backdrop [role=dialog]')
    if (modal) {
      const btn = modal.querySelector<HTMLElement>('button')
      if (btn) { btn.focus(); return btn }
      modal.tabIndex = -1
      modal.focus()
      return modal
    }
    const next = document.querySelector<HTMLElement>('.ls-room .ls-cta:not(:disabled), .ls-side .ls-cta:not(:disabled)')
    if (next) { next.focus(); return next }
    const back = document.querySelector<HTMLElement>('.ls-back')
    if (back) { back.focus(); return back }
    if (rootRef.current) { rootRef.current.tabIndex = -1; rootRef.current.focus(); return rootRef.current }
    return null
  }
  useFocusTrap(!!tearing, tearRef, restoreRoomFocus)
  useFocusTrap(!!reveal, revealRef, restoreRoomFocus)
  useEscape(!!tearing, () => setTearing(null))
  useEscape(!!reveal, () => setReveal(null))

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const load = () => api.live(watched ?? undefined)
    .then((d) => {
      setData(d)
      setStatus('ready')
      if (d.currentShow) setClockSkew(Date.now() - new Date(d.currentShow.serverNow).getTime())
    })
    .catch(() => setStatus((s) => (s === 'ready' ? s : 'error')))
  useEffect(() => { load() }, [watched])
  // Live room polls like a stream; a 1s ticker keeps countdowns honest.
  useEffect(() => {
    const p = setInterval(load, 5000)
    const t = setInterval(() => setTick((x) => x + 1), 1000)
    return () => { clearInterval(p); clearInterval(t) }
  }, [watched])

  const now = Date.now() - clockSkew
  void tick // re-render trigger for countdowns

  const run = async (fn: () => Promise<any>, okMsg: (r: any) => string) => {
    setBusy(true)
    try {
      const r = await fn()
      if (r.ok) { toast(okMsg(r), 'good'); refreshState(); load(); return r }
      toast(r.error ?? 'Rejected', 'bad')
      return r
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'bad')
      return null
    } finally {
      setBusy(false)
    }
  }

  const show = data?.currentShow
  const channels = data?.channels ?? []
  const watchedShow = watched != null ? channels.find((c) => c.showId === watched) : null
  useEffect(() => {
    if (watched != null && !watchedShow) setWatched(null) // channel wrapped — snap back home
  }, [watched, watchedShow])
  useEffect(() => {
    window.scrollTo(0, 0)
    const target = rootRef.current?.querySelector<HTMLElement>(watched == null ? '.ls-logo' : '.ls-back')
    target?.focus({ preventScroll: true })
  }, [watched])

  const toggleFollow = (host: string) => {
    setFollowing((prev) => {
      const next = prev.includes(host) ? prev.filter((h) => h !== host) : [...prev, host]
      try { localStorage.setItem(FOLLOW_KEY, JSON.stringify(next)) } catch { /* private mode */ }
      return next
    })
  }

  // A stale watched id (fetched a beat ago) shows a tuning state rather than
  // flashing another host's room.
  const roomPending = watched != null && (!show || show.id !== watched)

  const catList = CAT_ORDER.filter((s) => channels.some((c) => c.style === s))

  const handleMystery = async (id: number) => {
    const best = await api.pullsBest().catch(() => ({ value: 0, bestPackTotal: 0 }))
    run(() => api.liveMystery(id), () => 'Paid — the reveal is up.').then((r) => {
      if (r && r.ok) {
        const product = show?.product
        const recordCard = best.value > 0 ? (r.cards as { value: number }[]).find((c) => c.value > best.value) : undefined
        const packRecordValue = (best.bestPackTotal ?? 0) > 0 && r.total! > best.bestPackTotal! ? r.total! : null
        setTearing({ name: product?.name ?? 'Mystery pile', symbol: product?.symbol ?? null, image: product?.image ?? null, reveal: { paid: r.paid, cards: r.cards, total: r.total }, hits: null, recordValue: recordCard ? recordCard.value : null, packRecordValue })
      }
    })
  }

  const handleChoose = async (id: number, choice: 'rip' | 'ship') => {
    const best = await api.pullsBest().catch(() => ({ value: 0, bestPackTotal: 0 }))
    run(() => api.liveRipshipChoose(id, choice), (r) =>
      r.choice === 'rip' ? `RIPPED ON STREAM — ${r.cards!.length} cards for ${fmtUsd(r.paid)} (worth ${fmtUsd(r.total)}). In the binder.`
        : `SHIPPED — sealed ${r.product} is yours for ${fmtUsd(r.paid)}. It's in the Pack Shop stash.`)
      .then((r) => {
        if (r && r.ok && r.choice === 'rip') {
          const hits = r.hits && r.hits.length > 0 ? r.hits : null
          const maxVal = ((r.cards ?? []) as { value: number }[]).reduce((a, c) => Math.max(a, c.value), 0)
          const recordValue = best.value > 0 && maxVal > best.value ? maxVal : null
          const packRecordValue = (best.bestPackTotal ?? 0) > 0 && r.total! > best.bestPackTotal! ? r.total! : null
          const product = show?.product
          setTearing({ name: product?.name ?? 'Booster pack', symbol: product?.symbol ?? null, image: product?.image ?? null, reveal: { paid: r.paid!, cards: r.cards!, total: r.total! }, hits, recordValue, packRecordValue })
        }
      })
  }

  const onBid = (id: number, amt: number) =>
    run(() => api.liveBid(id, amt), (r) => r.leading ? `You're leading at ${fmtUsd(r.current)}${r.extended ? ' — hammer extended' : ''}.` : `Outbid — the room is at ${fmtUsd(r.current)}.`)
  const onSnipe = (id: number) => {
    if (snipedRef.current.has(id)) return
    snipedRef.current.add(id)
    run(() => api.liveSnipe(id), (r) => r.stolen ? `SNIPE! Stolen at the buzzer for ${fmtUsd(r.paid)} — ${r.card} is yours.` : `Bid landed at ${fmtUsd(r.paid)} — the window hadn't opened yet.`)
      .then(() => { setTimeout(() => snipedRef.current.delete(id), 4000) })
  }
  const onBin = (id: number) => run(() => api.liveBin(id), (r) => `Won — ${r.card} for ${fmtUsd(r.paid)}. In the binder.`)

  // Entering a room clears your typed lines — chat belongs to that show.
  const enter = (showId: number) => { setMyChat([]); setDraft(''); setWatched(showId) }

  const sendChat = () => {
    const text = draft.trim()
    if (!text) return
    setMyChat((m) => [...m, { at: Date.now(), who: 'you', avatar: '', text }])
    setDraft('')
  }

  const followingSet = useMemo(() => new Set(following), [following])
  const q = query.trim().toLowerCase()
  const gridChannels = channels.filter((c) => {
    if (tab === 'following' && !followingSet.has(c.host)) return false
    if (cat !== 'all' && c.style !== cat) return false
    if (q && !(`${c.host} ${c.product}`.toLowerCase().includes(q))) return false
    return true
  })

  return (
    <div ref={rootRef} className="ls">
      {watched == null ? (
        // ------------------------------------------------------------- HOME
        <>
          <header className="ls-hero">
            <div className="ls-hero-main">
              <span className="ls-kicker"><span className="ls-live-dot" aria-hidden="true" /> <Icon name="tv" size={13} /> Live rooms · six formats</span>
              <h1 className="ls-logo" tabIndex={-1}>Live Shopping</h1>
              <p className="ls-hero-sub">Pick a room, watch the host, and pounce before the clock runs out.</p>
              <div className="ls-search">
                <Icon name="search" size={16} />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search shows, sellers and cards" aria-label="Search shows, sellers and cards" />
              </div>
            </div>
            <span className="ls-hero-mark" aria-hidden="true"><Icon name="tv" size={28} /></span>
          </header>

          <FirstUseTip surface="live">
            <div className="ls-tips">
              <div className="ls-tips-title"><Icon name="tv" size={15} /> Pick a room</div>
              <div className="ls-tip-grid">
                {LIVE_TIPS.map((t) => (
                  <div key={t.label} className="ls-tip">
                    <span className="ls-tip-icon" aria-hidden="true"><Icon name={t.icon} size={14} /></span>
                    <span><b>{t.label}</b> — {t.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </FirstUseTip>

          <UITabs ariaLabel="Feed" value={tab} onChange={setTab} items={FEED_TABS} className="ls-tabs" />

          <div className="ls-cats" role="group" aria-label="Show categories">
            {[['all', 'All'], ...catList.map((s) => [s, STYLE_LABEL[s]])].map(([id, label]) => (
              <button key={id} type="button" className={`ls-chip${cat === id ? ' is-on' : ''}`} aria-pressed={cat === id} onClick={() => setCat(id)}>
                <Icon name={id === 'all' ? 'sparkles' : STYLE_ICON[id] ?? 'tv'} size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {status === 'error' && channels.length === 0 ? (
            <div className="ls-state">
              <UIEmptyState
                icon="alert"
                title="Couldn't load the shopping channels"
                text="The room list did not load. Nothing was bought."
                action={<button type="button" className="ui-btn ui-btn-primary ui-btn-md" onClick={load}><span>Try again</span></button>}
              />
            </div>
          ) : channels.length === 0 ? (
            <div className="ls-state">
              <UIEmptyState
                icon="tv"
                title="Channels warming up"
                text="The pack catalog is still seeding — rooms open the moment there are products to rip. Three rooms are always live once it lands."
              />
            </div>
          ) : gridChannels.length === 0 ? (
            <div className="ls-state">
              <UIEmptyState
                icon={tab === 'following' ? 'users' : 'search'}
                title={tab === 'following' ? "You're not following anyone yet" : 'Nothing matches that'}
                text={tab === 'following'
                  ? 'Follow a seller from any show card and their rooms land here first.'
                  : 'Clear the search or pick another category — six formats are running right now.'}
                action={<button type="button" className="ui-btn ui-btn-primary ui-btn-md" onClick={() => { setQuery(''); setCat('all'); setTab('foryou') }}><span>Show everything</span></button>}
              />
            </div>
          ) : (
            <div className="ls-grid">
              {gridChannels.map((c) => (
                <ShowCard key={c.showId} c={c} now={now} following={followingSet.has(c.host)} onFollow={() => toggleFollow(c.host)} onEnter={() => enter(c.showId)} />
              ))}
            </div>
          )}

          {data && data.hosts.length > 0 && (
            <section className="ls-shelf">
              <h2 className="ls-shelf-h"><Icon name="users" size={15} /> Top sellers</h2>
              <div className="ls-sellers">
                {data.hosts.map((h) => (
                  <div key={h.name} className="ls-seller">
                    <HostAvatar name={h.name} size="lg" />
                    <div className="ls-seller-b">
                      <b>{h.name}</b>
                      <span className="ls-dim"><Icon name={STYLE_ICON[h.style] ?? 'tv'} size={12} /> {STYLE_LABEL[h.style] ?? h.style} · {h.followers.toLocaleString()} followers · <Icon name="star" size={12} /> {h.rating.toFixed(1)}</span>
                      <span className="ls-dim ls-note">{h.note}</span>
                    </div>
                    <button type="button" className={`ls-follow${followingSet.has(h.name) ? ' is-on' : ''}`} aria-pressed={followingSet.has(h.name)} onClick={() => toggleFollow(h.name)}>
                      {followingSet.has(h.name) ? 'Following' : 'Follow'}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {data && data.recentShows.length > 0 && (
            <section className="ls-shelf">
              <h2 className="ls-shelf-h"><Icon name="history" size={15} /> Recent shows</h2>
              <div className="ls-list">
                {data.recentShows.map((s) => (
                  <div key={s.id} className="ls-line">
                    <HostAvatar name={s.host} />
                    <span className="ls-line-b"><b>{s.host}</b><span className="ls-dim">{s.rips} rips{s.bestPull ? ` · best ${s.bestPull.name} (${fmtUsd(s.bestPull.value)})` : ''}</span></span>
                    <span className="ls-line-r">{fmtUsd(s.proceeds)} <span className="ls-dim">spent</span></span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {data && data.wins.length > 0 && (
            <section className="ls-shelf">
              <h2 className="ls-shelf-h"><Icon name="trophy" size={15} /> Your wins</h2>
              <div className="ls-list">
                {data.wins.slice(0, 8).map((w, i) => (
                  <div key={i} className="ls-line">
                    <span className="ls-line-b"><b>{w.card}{w.variant !== 'normal' ? ` (${w.variant})` : ''}</b><span className="ls-dim">from {w.host}</span></span>
                    <span className={`ls-line-r ${w.value >= w.paid ? 'is-up' : 'is-down'}`}>{fmtUsd(w.paid)} → {fmtUsd(w.value)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {data && data.upcoming.length > 0 && (
            <section className="ls-shelf">
              <h2 className="ls-shelf-h"><Icon name="calendar" size={15} /> Scheduled</h2>
              <div className="ls-list">
                {data.upcoming.slice(0, 4).map((u, i) => (
                  <div key={i} className="ls-line">
                    <HostAvatar name={u.host} />
                    <span className="ls-line-b"><b>{u.title}</b><span className="ls-dim">{u.host} · {new Date(u.start).toLocaleDateString([], { weekday: 'short' })} {localTime(u.start)}–{localTime(u.end)}</span></span>
                    <span className={`ls-line-r${u.now ? ' is-up' : ''}`}>{u.now ? 'LIVE' : `in ${countdown(u.start, now)}`}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        // ------------------------------------------------------------- ROOM
        <>
          <h1 className="sr-only">Live Shopping</h1>
          <div className="ls-room-bar">
            <button type="button" className="ls-back" onClick={() => setWatched(null)}><Icon name="chevron-left" size={15} /> All shows</button>
            <span className="ls-dim ls-room-context"><Icon name="tv" size={14} /> {watchedShow ? `${watchedShow.host}'s room · ${STYLE_LABEL[watchedShow.style] ?? 'live'}` : 'tuning in…'}</span>
          </div>

          {roomPending || !show ? (
            <div className="ls-tuning">
              <span className="ls-live-dot" aria-hidden="true" />
              Tuning in…
            </div>
          ) : (
            <div className="ls-room">
              <div className="ls-stage" style={{ '--h': hueOf(show.host?.name ?? 'live') } as React.CSSProperties}>
                {/* THE CAMERA — what the host is holding up right now. A room
                    sells one thing at a time, so the item on the block fills the
                    stage and the rest of the board waits in Up next. */}
                <div className="ls-cam">
                  <div className="ls-cam-glow" aria-hidden="true" />
                  {show.onCam && (show.onCam.imageLarge || show.onCam.image || show.product.image) ? (
                    <>
                      {/* A blind pile has no card to show, so the stage holds the
                          pack it came out of — the tag still names the lot. */}
                      <img className="ls-cam-card" src={(show.onCam.imageLarge ?? show.onCam.image ?? show.product.image)!} alt={show.onCam.name} />
                      <div className="ls-cam-tag">
                        <span className="ls-cam-on"><span className="ls-live-dot" aria-hidden="true" /> ON CAMERA</span>
                        <b>{show.onCam.name}</b>
                        <span className="ls-cam-ask">
                          {show.onCam.kind === 'auction' || show.onCam.kind === 'sudden' || show.onCam.kind === 'ripship'
                            ? <>bid {fmtUsd(show.onCam.currentBid ?? show.onCam.ask ?? 0)} · {show.onCam.bids} bids</>
                            : <>asking {fmtUsd(show.onCam.ask ?? 0)}</>}
                        </span>
                        {show.onCam.status === 'open' && show.onCam.cardId && show.onCam.kind !== 'mystery' && show.onCam.kind !== 'teamspot' && (
                          <div style={{ marginTop: 4 }}>
                            <PrebuyInspectButton venue="live" id={show.onCam.id} value={show.onCam.market} label="Inspect" />
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      {show.product.image
                        ? <img className="ls-cam-art" src={show.product.image} alt="" />
                        : <span className="ls-cam-fallback"><Icon name="tv" size={76} /></span>}
                      {/* Between lots. The room is live, the board is empty for a
                          moment, and the stage says so instead of floating a
                          wrapper in the dark with no label at all. */}
                      <div className="ls-cam-tag">
                        <span className="ls-cam-on is-dim">BETWEEN LOTS</span>
                        <b>{show.product.name}</b>
                        <span className="ls-cam-ask">the next one is coming</span>
                      </div>
                    </>
                  )}
                </div>

                {/* host overlay + viewer pills */}
                <div className="ls-stage-top">
                  <div className="ls-ov">
                    <span className="ls-live"><span className="ls-live-dot" aria-hidden="true" /> LIVE</span>
                    <HostAvatar name={show.host?.name ?? ''} size="sm" />
                    <span className="ls-handle">{show.host?.name}</span>
                    <button type="button" className={`ls-follow ls-follow-sm${followingSet.has(show.host?.name ?? '') ? ' is-on' : ''}`} aria-pressed={followingSet.has(show.host?.name ?? '')} onClick={() => show.host && toggleFollow(show.host.name)}>
                      {followingSet.has(show.host?.name ?? '') ? 'Following' : 'Follow'}
                    </button>
                    <span className="ls-pill"><Icon name="star" size={12} /> {show.host?.rating.toFixed(1)}</span>
                  </div>
                  <div className="ls-ov-r">
                    <span className="ls-pill"><Icon name="eye" size={13} /> {show.viewers.toLocaleString()}</span>
                    <span className="ls-pill"><Icon name="timer" size={13} /> ends in {countdown(show.endsAt, now)}</span>
                  </div>
                </div>

                {/* chat ticker along the bottom-left, like the real overlay */}
                <div className="ls-ticker">
                  {[...show.chat, ...myChat].slice(-2).map((c, i) => (
                    <div key={i}><b>{c.who}</b> {c.text}</div>
                  ))}
                </div>

                {/* pinned product bar */}
                <PinnedBar
                  item={pickPinned(show.items)}
                  now={now}
                  busy={busy}
                  bid={bidAmt}
                  setBid={setBidAmt}
                  leading={(i) => show.items.find((x) => x.id === i)?.leading ?? false}
                  onBid={onBid}
                  onSnipe={onSnipe}
                  onBin={onBin}
                  onMystery={handleMystery}
                  onChoose={handleChoose}
                />
              </div>

              <aside className="ls-side">
                {show.justSold && show.justSold.length > 0 && (
                  <div className="ls-panel ls-soldfeed">
                    <div className="ls-panel-h"><b><Icon name="receipt" size={15} /> Just sold</b><span className="ls-dim">the room's receipts</span></div>
                    {show.justSold.map((s) => (
                      <div key={s.id} className="ls-soldrow">
                        <span className={`ls-stamp ${s.sold ? 'is-yes' : 'is-no'}`}>{s.sold ? 'SOLD' : 'PASSED'}</span>
                        <span className="ls-soldrow-n">{s.name}</span>
                        <span className="ls-soldrow-p">{s.sold ? fmtUsd(s.price) : '—'}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="ls-panel ls-listings">
                  <div className="ls-panel-h">
                    <b><Icon name="ticket" size={15} /> Up next</b>
                    {/* Counted the way the rail counts: the lot on camera is not
                        queued, and the server's six-item preview is not the
                        room's total. */}
                    <span className="ls-dim">
                      {(show.items ?? []).filter((i) =>
                        i.kind !== 'teamspot' && i.id !== show.onCam?.id && (i.status === 'open' || i.status === 'pending'),
                      ).length}{' '}waiting
                    </span>
                  </div>
                  <ListingRail
                    show={show}
                    now={now}
                    busy={busy}
                    bid={bidAmt}
                    setBid={setBidAmt}
                    onBid={onBid}
                    onSnipe={onSnipe}
                    onBin={onBin}
                    onMystery={handleMystery}
                    onSpot={(itemId, spotId) => run(() => api.liveSpot(itemId, spotId), (r) => `Spot claimed — ${r.team} is yours; its pulls land at settle.`)}
                    onChoose={handleChoose}
                  />
                </div>

                <div className="ls-panel ls-chat">
                  <div className="ls-panel-h"><b><Icon name="message" size={15} /> Chat</b><span className="ls-dim">{show.viewers.toLocaleString()} watching</span></div>
                  <div className="ls-chat-log">
                    {[...show.chat, ...myChat].slice(-40).map((c, i) => (
                      <div key={i} className="ls-msg"><b>{c.who}</b> {c.text}</div>
                    ))}
                  </div>
                  <div className="ls-chat-in">
                    <input
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') sendChat() }}
                      placeholder="Say something…"
                      maxLength={120}
                      aria-label="Chat message"
                    />
                    <button type="button" className="ls-send" onClick={sendChat} aria-label="Send message"><Icon name="send" size={15} /></button>
                  </div>
                </div>
              </aside>
            </div>
          )}
        </>
      )}

      {tearing && (
        <div className="ls-modal-backdrop">
          <div ref={tearRef} className={`ls-modal ls-modal-tear ${tearing.recordValue != null || tearing.packRecordValue != null ? glowClass(tearing.recordValue != null, tearing.packRecordValue != null) : ''}`} role="dialog" aria-modal="true" aria-label="Ripped on stream" onClick={(e) => e.stopPropagation()}>
            <h2 className="ls-modal-title"><Icon name="tv" size={18} /> Ripped on stream</h2>
            {tearing.recordValue != null && <RecordMoment active value={tearing.recordValue} />}
            {tearing.packRecordValue != null && <RecordMoment active value={tearing.packRecordValue} variant="pack" />}
            <div className="ls-modal-note">{tearing.recordValue != null ? 'A new best pull on record — tear it open' : tearing.packRecordValue != null ? 'A new best pack on record — tear it open' : 'Tear it open to see what the host pulled'}</div>
            <TearPack
              compact
              symbolUrl={tearing.symbol}
              imageUrl={tearing.image}
              name={tearing.name}
              sub={`you paid ${fmtUsd(tearing.reveal.paid)}`}
              globalEnter
              onTorn={() => {
                setTimeout(() => {
                  if (tearing.hits) { setHitcam(tearing.hits); setCamIdx(0) }
                  setReveal(tearing.reveal)
                  setTearing(null)
                }, 520)
              }}
            />
          </div>
        </div>
      )}

      {hitcam && hitcam.length > 0 && (
        <HitCam hits={hitcam} idx={camIdx} onNext={() => (camIdx + 1 < hitcam.length ? setCamIdx(camIdx + 1) : setHitcam(null))} onClose={() => setHitcam(null)} fallbackFocus={restoreRoomFocus} />
      )}

      {reveal && (
        <div className="ls-modal-backdrop" role="presentation" onClick={() => setReveal(null)}>
          <div ref={revealRef} className="ls-modal ls-reveal" role="dialog" aria-modal="true" aria-label="The reveal" onClick={(e) => e.stopPropagation()}>
            <h2 className="ls-modal-title"><Icon name="gift" size={18} /> The reveal</h2>
            <div className="ls-dim ls-reveal-sub">Paid {fmtUsd(reveal.paid)} — worth {fmtUsd(reveal.total)} ({reveal.total >= reveal.paid ? '+' : ''}{fmtUsd(reveal.total - reveal.paid)}).</div>
            {reveal.cards.map((c, i) => (
              <div key={i} className="ls-reveal-row">
                <span>{c.name}</span><span>{fmtUsd(c.value)}</span>
              </div>
            ))}
            <button type="button" className="ls-cta ls-reveal-close" onClick={() => setReveal(null)}>Sick. Close it.</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// HOME — a show card from the feed.
// ---------------------------------------------------------------------------

function ShowCard({ c, now, following, onFollow, onEnter }: { c: LiveChannel; now: number; following: boolean; onFollow: () => void; onEnter: () => void }) {
  const h = hueOf(c.host)
  return (
    <article className="ls-card">
      <button type="button" className="ls-thumb" onClick={onEnter} style={{ '--h': h } as React.CSSProperties} title={`Watch ${c.host}`}>
        {c.image
          ? <img className="ls-thumb-art" src={c.image} alt="" loading="lazy" />
          : <span className="ls-thumb-ava"><Icon name="tv" size={54} /></span>}
        <span className="ls-live"><span className="ls-live-dot" aria-hidden="true" /> LIVE</span>
        <span className="ls-thumb-view"><Icon name="eye" size={12} /> {c.viewers.toLocaleString()}</span>
        <span className="ls-thumb-title">{c.product}</span>
        <span className="ls-thumb-foot">
          <Icon name={STYLE_ICON[c.style] ?? 'tv'} size={13} /> {STYLE_LABEL[c.style] ?? c.style}
        </span>
      </button>
      <div className="ls-card-b">
        <HostAvatar name={c.host} />
        <span className="ls-card-names">
          <b>{c.host}</b>
          <span className="ls-dim">{c.followers.toLocaleString()} followers · <Icon name="star" size={11} /> {c.rating.toFixed(1)} · ends in {countdown(c.endsAt, now)}</span>
        </span>
        <button type="button" className={`ls-follow ls-follow-sm${following ? ' is-on' : ''}`} aria-pressed={following} onClick={onFollow}>{following ? 'Following' : 'Follow'}</button>
      </div>
    </article>
  )
}

// ---------------------------------------------------------------------------
// PINNED BAR — Whatnot pins one product to the bottom of the stage with its
// image, title, price and the one button you need. Ours pins the most urgent
// thing in the room: your won rip-pack, the auction closing soonest, or the
// next buy-it-now.
// ---------------------------------------------------------------------------

function pickPinned(items: LiveItem[]): LiveItem | null {
  const won = items.find((i) => i.kind === 'ripship' && i.status === 'pending')
  if (won) return won
  const timed = items
    .filter((i) => (i.kind === 'auction' || i.kind === 'sudden') && i.status === 'open' && i.endsAt)
    .sort((a, b) => new Date(a.endsAt ?? 0).getTime() - new Date(b.endsAt ?? 0).getTime())
  if (timed.length) return timed[0]
  return items.find((i) => i.kind === 'drop' && i.status === 'open')
    ?? items.find((i) => i.kind === 'mystery' && i.status === 'open')
    ?? items.find((i) => i.kind === 'ripship' && i.status === 'open')
    ?? null
}

function PinnedBar({ item, now, busy, bid, setBid, onBid, onSnipe, onBin, onMystery, onChoose, leading }: {
  item: LiveItem | null
  now: number
  busy: boolean
  bid: Record<number, string>
  setBid: (x: Record<number, string>) => void
  leading: (id: number) => boolean
  onBid: (id: number, amt: number) => void
  onSnipe: (id: number) => void
  onBin: (id: number) => void
  onMystery: (id: number) => void
  onChoose: (id: number, choice: 'rip' | 'ship') => void
}) {
  if (!item) return null
  const endsMs = item.endsAt ? new Date(item.endsAt).getTime() - now : 0
  const isTimed = item.kind === 'auction' || item.kind === 'sudden'
  const isSudden = item.kind === 'sudden'
  const lead = leading(item.id)
  const outbid = !lead && item.outbid
  const price = isTimed ? (item.currentBid ?? item.ask ?? 0) : (item.ask ?? 0)

  return (
    <div className={`ls-pin${lead ? ' is-lead' : outbid ? ' is-out' : ''}`}>
      <ZoomThumb item={item} small />
      <div className="ls-pin-b">
        <b>{item.kind === 'ripship' && item.status === 'pending' ? <><Icon name="trophy" size={14} /> You won {item.name}</> : item.name}</b>
        <span className="ls-dim">
          {item.kind === 'mystery' ? 'contents hidden — the host’s honesty is the only tell'
            : isTimed ? `${item.bids} bids · market ${fmtUsd(item.market)}`
            : <>market {fmtUsd(item.market)}{item.bids ? ` · ${item.bids} bids` : ''}</>}
        </span>
        {item.status === 'open' && item.cardId && item.kind !== 'mystery' && item.kind !== 'teamspot' && (
          <div style={{ marginTop: 4 }}>
            <PrebuyInspectButton venue="live" id={item.id} value={item.market} label="Inspect" />
          </div>
        )}
      </div>
      <div className="ls-pin-price">
        <b>{fmtUsd(price)}</b>
        {isTimed && (
          <span className={`ls-clock${endsMs < 15_000 ? ' is-hot' : ''}`}>
            {isSudden && <span title="Sudden Death — no extensions" className="ls-clock-sudden"><Icon name="zap" size={11} /></span>}
            {endsMs <= 0 ? 'hammer…' : mmss(endsMs)}
          </span>
        )}
      </div>
      <div className="ls-pin-act">
        {item.kind === 'ripship' && item.status === 'pending' ? (
          <>
            <button type="button" className="ls-cta" disabled={busy} onClick={() => onChoose(item.id, 'rip')}><Icon name="tv" size={14} /> Rip it on stream</button>
            <button type="button" className="ls-cta is-ghost" disabled={busy} onClick={() => onChoose(item.id, 'ship')}><Icon name="package" size={14} /> Ship it sealed</button>
          </>
        ) : isTimed ? (
          endsMs <= 0 ? (
            <button type="button" className="ls-cta" disabled={busy}>Hammering…</button>
          ) : isSudden && endsMs <= 2_000 ? (
            <button type="button" className="ls-cta is-snipe" disabled={busy} onClick={() => onSnipe(item.id)}><Icon name="zap" size={14} /> Snipe {fmtUsd((item.currentBid ?? 0) + 1)}</button>
          ) : (
            <>
              <input className="ls-bidin" value={bid[item.id] ?? ''} placeholder={fmtUsd((item.currentBid ?? 0) + 1)} aria-label={`Bid amount for ${item.name}`}
                onChange={(e) => setBid({ ...bid, [item.id]: e.target.value })} />
              <button type="button" className="ls-cta" disabled={busy} onClick={() => onBid(item.id, Number(bid[item.id]) || (item.currentBid ?? 0) + 1)}>
                {lead ? 'Leading' : 'Bid'}
              </button>
            </>
          )
        ) : (
          <button type="button" className="ls-cta" disabled={busy} onClick={() => (item.kind === 'mystery' ? onMystery(item.id) : onBin(item.id))}>
            {item.kind === 'mystery' ? 'Buy & reveal' : 'Buy now'}
          </button>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// LISTING RAIL — the right-hand "Show listings" panel: filter chips, then one
// row per listing. Sudden Death rows carry the bolt on the timer, because
// that hammer never extends.
// ---------------------------------------------------------------------------

type Filt = 'all' | 'buy' | 'auction' | 'sudden' | 'break' | 'rip'

function ListingRail({ show, now, busy, bid, setBid, onBid, onSnipe, onBin, onMystery, onSpot, onChoose }: {
  show: NonNullable<LiveSection['currentShow']>
  now: number
  busy: boolean
  bid: Record<number, string>
  setBid: (x: Record<number, string>) => void
  onBid: (id: number, amt: number) => void
  onSnipe: (id: number) => void
  onBin: (id: number) => void
  onMystery: (id: number) => void
  onSpot: (itemId: number, spotId: number) => void
  onChoose: (id: number, choice: 'rip' | 'ship') => void
}) {
  const [filt, setFilt] = useState<Filt>('all')
  // The be in the frame is not also in the queue: the rail is what comes next,
  // so the lot the host is working now is dropped from it.
  const items = show.items.filter((i) => i.kind !== 'teamspot' && i.id !== show.onCam?.id)
  const counts: Record<Filt, number> = {
    all: items.length,
    buy: items.filter((i) => i.kind === 'drop' || i.kind === 'mystery').length,
    auction: items.filter((i) => i.kind === 'auction').length,
    sudden: items.filter((i) => i.kind === 'sudden').length,
    rip: items.filter((i) => i.kind === 'ripship').length,
    break: (show.boards ?? []).length,
  }
  const match = (i: LiveItem) =>
    filt === 'all' ? true
      : filt === 'buy' ? (i.kind === 'drop' || i.kind === 'mystery')
      : filt === 'auction' ? i.kind === 'auction'
      : filt === 'sudden' ? i.kind === 'sudden'
      : filt === 'rip' ? i.kind === 'ripship'
      : false

  // Order reads the way a room moves: your won pack, live clocks, then buy-now.
  const rank = (i: LiveItem) =>
    i.status === 'pending' ? 0
      : i.kind === 'auction' ? 1
      : i.kind === 'sudden' ? 2
      : i.kind === 'ripship' ? 3
      : i.kind === 'drop' ? 4 : 5
  const rows = items.filter(match).sort((a, b) => {
    const r = rank(a) - rank(b)
    if (r !== 0) return r
    return new Date(a.endsAt ?? 0).getTime() - new Date(b.endsAt ?? 0).getTime()
  })
  const showBoards = filt === 'all' || filt === 'break'

  const chips: [Filt, string][] = [
    ['all', 'All'], ['buy', 'Buy it now'], ['auction', 'Auctions'], ['sudden', 'Sudden Death'], ['rip', 'Rip it or ship it'], ['break', 'Breaks'],
  ]

  return (
    <>
      <div className="ls-filters" role="group" aria-label="Listing filters">
        {chips.map(([id, label]) => (
          <button type="button" key={id} className={`ls-chip ls-chip-sm${filt === id ? ' is-on' : ''}`} aria-pressed={filt === id} onClick={() => setFilt(id)} disabled={counts[id] === 0 && id !== 'all'}>
            {id === 'sudden' && <Icon name="zap" size={12} />}
            <span>{label}</span>
            {counts[id] > 0 && <span className="ls-chip-n">{counts[id]}</span>}
          </button>
        ))}
      </div>

      <div className="ls-rows">
        {rows.length === 0 && !(showBoards && (show.boards ?? []).length > 0) && (
          <div className="ls-empty">Nothing on the rails yet — the host is working up to the first rip.</div>
        )}

        {rows.map((it) => (
          <RailRow key={it.id} it={it} now={now} busy={busy} bid={bid} setBid={setBid}
            onBid={onBid} onSnipe={onSnipe} onBin={onBin} onMystery={onMystery} onChoose={onChoose} />
        ))}

        {showBoards && (show.boards ?? []).map((b) => (
          <BoardCard key={b.itemId} b={b} busy={busy} onSpot={onSpot} />
        ))}
      </div>
    </>
  )
}

function RailRow({ it, now, busy, bid, setBid, onBid, onSnipe, onBin, onMystery, onChoose }: {
  it: LiveItem
  now: number
  busy: boolean
  bid: Record<number, string>
  setBid: (x: Record<number, string>) => void
  onBid: (id: number, amt: number) => void
  onSnipe: (id: number) => void
  onBin: (id: number) => void
  onMystery: (id: number) => void
  onChoose: (id: number, choice: 'rip' | 'ship') => void
}) {
  const endsMs = it.endsAt ? new Date(it.endsAt).getTime() - now : 0
  const isTimed = it.kind === 'auction' || it.kind === 'sudden'
  const isSudden = it.kind === 'sudden'
  const price = isTimed ? (it.currentBid ?? it.ask ?? 0) : (it.ask ?? 0)
  const deal = dealTag(it)
  const state = it.status === 'pending' ? 'won' : it.leading ? 'lead' : it.outbid ? 'out' : ''

  if (it.status === 'pending') {
    return (
      <div className="ls-row is-won">
        <ZoomThumb item={it} small />
        <div className="ls-row-b">
          <b className="ls-ell ls-won-title"><Icon name="trophy" size={14} /><span>You won — {it.name}</span></b>
          <span className="ls-dim">Winner's call: rip it on stream, or it ships home sealed.</span>
          <div className="ls-row-act">
            <button type="button" className="ls-cta ls-cta-sm" disabled={busy} onClick={() => onChoose(it.id, 'rip')}><Icon name="tv" size={13} /> Rip it</button>
            <button type="button" className="ls-cta ls-cta-sm is-ghost" disabled={busy} onClick={() => onChoose(it.id, 'ship')}><Icon name="package" size={13} /> Ship it</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={`ls-row${state ? ` is-${state}` : ''}`}>
      <ZoomThumb item={it} small />
      <div className="ls-row-b">
        <b className="ls-ell" title={it.name}>{it.name}</b>
        <span className="ls-dim">
          {it.kind === 'mystery' ? 'contents hidden' : <>market {fmtUsd(it.market)}</>}
          {deal && <span className={`ls-deal${deal === 'RICH' ? ' is-rich' : ''}`}>{deal === 'DEAL' ? 'DEAL' : 'OVERPRICED'}</span>}
          {isSudden && <span className="ls-sd"><Icon name="zap" size={11} /> Sudden Death</span>}
        </span>
        {it.status === 'open' && it.cardId && it.kind !== 'mystery' && it.kind !== 'teamspot' && (
          <div style={{ marginTop: 3 }}>
            <PrebuyInspectButton venue="live" id={it.id} value={it.market} label="Inspect" />
          </div>
        )}
        <div className="ls-row-act">
          <span className="ls-price">
            {fmtUsd(price)}
            {isTimed && <span className={`ls-clock${endsMs < 15_000 ? ' is-hot' : ''}`}>{isSudden && <Icon name="zap" size={11} />}{endsMs <= 0 ? 'hammer…' : mmss(endsMs)}</span>}
            {it.leading && <span className="ls-flag is-lead">you're leading</span>}
            {it.outbid && !it.leading && <span className="ls-flag is-out">outbid</span>}
          </span>
          {isTimed ? (
            endsMs <= 0 ? <span className="ls-cta ls-cta-sm is-ghost">closing</span>
              : isSudden && endsMs <= 2_000
                ? <button type="button" className="ls-cta ls-cta-sm is-snipe" disabled={busy} onClick={() => onSnipe(it.id)}><Icon name="zap" size={13} /> Snipe</button>
                : <>
                    <input className="ls-bidin ls-bidin-sm" value={bid[it.id] ?? ''} placeholder={fmtUsd((it.currentBid ?? 0) + 1)} aria-label={`Bid amount for ${it.name}`}
                      onChange={(e) => setBid({ ...bid, [it.id]: e.target.value })} />
                    <button type="button" className="ls-cta ls-cta-sm" disabled={busy} onClick={() => onBid(it.id, Number(bid[it.id]) || (it.currentBid ?? 0) + 1)}>Bid</button>
                  </>
          ) : (
            <button type="button" className="ls-cta ls-cta-sm" disabled={busy} onClick={() => (it.kind === 'mystery' ? onMystery(it.id) : onBin(it.id))}>
              {it.kind === 'mystery' ? 'Reveal' : 'Buy'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function BoardCard({ b, busy, onSpot }: { b: LiveBreakBoard; busy: boolean; onSpot: (itemId: number, spotId: number) => void }) {
  const taken = b.spots.filter((s) => s.holder).length
  return (
    <div className="ls-board">
      <div className="ls-board-h">
        <b><Icon name="boxes" size={14} /> Team break</b>
        <span className="ls-dim">{taken}/{b.spots.length} claimed · pulls pay the species owner at settle</span>
      </div>
      <div className="ls-spots">
        {b.spots.map((s) => (
          <div key={s.id} className={`ls-spot${s.mine ? ' is-mine' : ''}${s.holder && !s.mine ? ' is-taken' : ''}`}>
            <b className="ls-ell">{s.team}</b>
            <span className="ls-spot-state">{s.mine ? <><Icon name="check" size={12} /> yours</> : s.holder ? s.holder : fmtUsd(s.ask)}</span>
            {!s.holder && (
              <button type="button" className="ls-cta ls-cta-sm" disabled={busy} onClick={() => onSpot(b.itemId, s.id)}>Claim</button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function dealTag(item: LiveItem): 'DEAL' | 'RICH' | null {
  if (item.kind === 'mystery') return item.ask != null && item.market > 0 ? (item.ask < item.market * 0.9 ? 'DEAL' : item.ask > item.market * 1.1 ? 'RICH' : null) : null
  if (item.ask == null || item.market <= 0) return null
  const ratio = item.ask / item.market
  return ratio < 0.85 ? 'DEAL' : ratio > 1.25 ? 'RICH' : null
}
