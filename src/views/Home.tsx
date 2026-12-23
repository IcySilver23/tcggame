import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  api,
  type AchievementsStatus,
  type AdventState,
  type CalendarEvent,
  type CalendarResponse,
  type CollectorStats,
  type ConventionSummary,
  type MarketDigest,
  type NetWorthHistory,
  type PsaRushSection,
  type ShopStatsResponse,
  type TradeOfferRow,
} from '../api'
import { useStore } from '../store'
import { DEALS_GATE } from '../route-meta'
import { BestPullCard, CardImg, Delta, fmtDate, fmtWait, fmtWhen, LoadFailure, PriceChart, timeAgo } from '../components'
import { fmtRoiPct, fmtUsd } from '../format'
import type { ActivityRow, CardRow, InventoryPickRow, SetRow } from '../types'
import { Icon, type IconName } from '../ui/icons'
import {
  Badge,
  Button,
  Drawer,
  EmptyState as UiEmptyState,
  LoadingState,
  ProgressBar,
  StatTile,
  Tabs,
  Tooltip,
} from '../ui/components'
import { NotificationList, type NotificationRow } from '../ui/Notifications'
import { FestiveLights, FestiveSnow } from '../ui/Festive'

// ---------------------------------------------------------------------------
// Home — the collector room (TCG Life 2.0, Phase 2).
//
// The room is the page now: a desk for packs, a bookshelf for binders, a
// display cabinet for favorites and graded cards, sealed shelves, a computer
// for the market and community, a mailbox for deliveries and grading returns,
// a trophy shelf and a calendar. Every hotspot opens the same existing system
// it always did. The compact side panel covers today, and the ledger below the
// room keeps every number, record and feed without letting them lead the page.
// ---------------------------------------------------------------------------

const WANT_LIST_END = 'posted a new want list — check the buylist before you sell.'

function feedRows(rows: ActivityRow[]): { row: ActivityRow; n: number }[] {
  const out: { row: ActivityRow; n: number }[] = []
  for (const r of rows) {
    const last = out[out.length - 1]
    if (r.message.endsWith(WANT_LIST_END) && last && last.row.message.endsWith(WANT_LIST_END)) last.n++
    else out.push({ row: r, n: 1 })
  }
  return out
}

const KIND_ICON: Record<string, IconName> = {
  sale: 'banknote',
  buy: 'bag',
  pack: 'package-open',
  listing: 'tag',
  release: 'sparkles',
  show: 'building',
  digest: 'clipboard',
  market: 'trending',
  live: 'tv',
  yard: 'store',
  insurance: 'clipboard',
  tcg_battle: 'swords',
  tcg_tournament: 'trophy',
  gift: 'gift',
}

const kindIcon = (kind: string): IconName => KIND_ICON[kind] ?? 'sparkles'

const CAL_ICON: Record<string, IconName> = {
  convention: 'building',
  tournament: 'swords',
  'tcg-tournament': 'trophy',
  sponsor: 'gift',
  'hosted-show': 'star',
  'live-shopping': 'tv',
  league: 'trophy',
  'store-event': 'store',
  movie: 'tv',
  magazine: 'book',
  prerelease: 'package',
}

function calIcon(kind: string): IconName {
  return CAL_ICON[kind] ?? 'calendar'
}

function eventHash(e: CalendarEvent): string {
  if (e.kind === 'convention') return '#/events/conventions'
  if (e.kind === 'hosted-show') return '#/events/shows'
  return '#/events/calendar'
}

/** Hash navigation shared by the room hotspots and the side panel. */
function goHash(href: string) {
  window.location.hash = href.startsWith('#') ? href.slice(1) : href
}

function fmtCd(ms: number): string {
  if (ms <= 0) return 'now'
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

type NowRow = {
  id: string
  icon: IconName
  title: string
  meta: ReactNode
  live?: boolean
  action?: { label: string; hash: string }
  progress?: { used: number; total: number }
}

type LedgerTab = 'finances' | 'market' | 'records' | 'activity'

const LEDGER_TABS: { id: LedgerTab; label: string; icon: IconName }[] = [
  { id: 'finances', label: 'Finances', icon: 'wallet' },
  { id: 'market', label: 'Market', icon: 'line' },
  { id: 'records', label: 'Records', icon: 'trophy' },
  { id: 'activity', label: 'Activity', icon: 'clock' },
]

type CabinetCard = {
  key: string
  cardId: string
  name: string
  image: string | null
  grade: string | null
}

// Search sorts by the raw quote for speed; the watchlist shows resolved prices,
// so order the returned page by the price players actually see.
function byResolvedPrice(cards: CardRow[]): CardRow[] {
  return [...cards].sort((a, b) => (b.price?.usd ?? -1) - (a.price?.usd ?? -1))
}

// The weekly digest only calls history young when the save really has less
// than two weeks of real quotes; otherwise it reports what the data shows.
function digestEmptyText(d: MarketDigest): string {
  if (d.sampled > 0) {
    return `Prices held steady over the last 7 days. ${d.sampled} card${d.sampled === 1 ? '' : 's'} had a real quote a week ago and now, and none moved more than 3%.`
  }
  if (d.historyDays < 14) {
    return d.historyDays > 0
      ? `No movers to show yet. Price history is only ${d.historyDays} day${d.historyDays === 1 ? '' : 's'} old, so the digest is still filling in.`
      : 'No movers to show yet. The digest fills in as real price quotes arrive.'
  }
  return 'No movers to show yet. No card has a real quote from a week ago and a fresh quote now to compare.'
}

export function HomePage() {
  const { state, openCard, setRushShortcut } = useStore()
  const [activity, setActivity] = useState<ActivityRow[]>([])
  const [watch, setWatch] = useState<CardRow[]>([])
  const [conv, setConv] = useState<ConventionSummary | null>(null)
  const [cal, setCal] = useState<CalendarResponse | null>(null)
  const [advent, setAdvent] = useState<AdventState | null>(null)
  const [nw, setNw] = useState<NetWorthHistory | null>(null)
  const [rec, setRec] = useState<CollectorStats | null>(null)
  const [shopPerf, setShopPerf] = useState<ShopStatsResponse | null>(null)
  const [digest, setDigest] = useState<MarketDigest | null>(null)
  const [setsById, setSetsById] = useState<Record<string, SetRow>>({})
  const [ach, setAch] = useState<AchievementsStatus | null>(null)
  const [rush, setRush] = useState<PsaRushSection | null>(null)
  const [bestPull, setBestPull] = useState<Awaited<ReturnType<typeof api.pullsBest>> | null>(null)
  const [trades, setTrades] = useState<TradeOfferRow[]>([])
  const [inventory, setInventory] = useState<InventoryPickRow[]>([])
  const [gradingMail, setGradingMail] = useState<Awaited<ReturnType<typeof api.gradingPending>> | null>(null)
  const [notifications, setNotifications] = useState<NotificationRow[]>([])
  const [notifStatus, setNotifStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [mailOpen, setMailOpen] = useState(false)
  const [ledgerTab, setLedgerTab] = useState<LedgerTab>('finances')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const loadNotifications = useCallback(async () => {
    try {
      const r = await fetch('/api/notifications')
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const rows = (await r.json()) as NotificationRow[]
      setNotifications(rows)
      setNotifStatus('ready')
    } catch {
      setNotifStatus((s) => (s === 'ready' ? s : 'error'))
    }
  }, [])

  const loadDashboard = useCallback(() => {
    setStatus('loading')
    const reqs = [
      api.activity().then(setActivity),
      api.sets().then((rows) => setSetsById(Object.fromEntries(rows.map((s) => [s.id, s])))),
      api.conventionSummary().then(setConv),
      api.calendar().then(setCal),
      api.advent().then(setAdvent).catch(() => {}),
      api.netWorthHistory().then(setNw),
      api.collectorStats().then(setRec),
      api.shopStats().then(setShopPerf),
      api.marketDigest().then(setDigest),
      api.achievements().then(setAch),
      api.pullsBest().then(setBestPull),
      api.psaRush().then(setRush),
      api.tradePending().then(setTrades),
      api.inventoryLight().then(setInventory),
      api.gradingPending().then(setGradingMail),
      loadNotifications(),
      api
        .cardsSearch({ sort: 'price_desc', limit: 10, q: '' })
        .then((r) => setWatch(byResolvedPrice(r.cards))),
    ]
    Promise.allSettled(reqs).then((settled) =>
      setStatus(settled.some((r) => r.status === 'fulfilled') ? 'ready' : 'error'),
    )
  }, [loadNotifications])

  useEffect(() => { loadDashboard() }, [loadDashboard])

  // A notice read or cleared from the header bell updates the room's unread badge.
  useEffect(() => {
    const onChanged = () => { void loadNotifications() }
    window.addEventListener('tcglife:notifications-changed', onChanged)
    return () => window.removeEventListener('tcglife:notifications-changed', onChanged)
  }, [loadNotifications])

  // The 1.0 thank-you gift lands while Home is underneath the pop-up; refresh
  // the ledger, activity and trophies so they show the new cash at once.
  useEffect(() => {
    const onGiftClaimed = () => { loadDashboard() }
    window.addEventListener('tcglife:release-gift-claimed', onGiftClaimed)
    return () => window.removeEventListener('tcglife:release-gift-claimed', onGiftClaimed)
  }, [loadDashboard])

  // Keep the watchlist prices, side panel's clock, offers, mail and grading
  // returns fresh.
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const r = await api.cardsSearch({ sort: 'price_desc', limit: 10 })
        setWatch(byResolvedPrice(r.cards))
      } catch { /* keep the last list */ }
      try { setActivity(await api.activity()) } catch { /* ignore */ }
      try { api.conventionSummary().then(setConv).catch(() => {}) } catch { /* ignore */ }
      try { api.calendar().then(setCal).catch(() => {}) } catch { /* ignore */ }
      try { api.advent().then(setAdvent).catch(() => {}) } catch { /* ignore */ }
      try { api.shopStats().then(setShopPerf).catch(() => {}) } catch { /* ignore */ }
      try { api.marketDigest().then(setDigest).catch(() => {}) } catch { /* ignore */ }
      try { api.psaRush().then(setRush).catch(() => {}) } catch { /* ignore */ }
      try { api.tradePending().then(setTrades).catch(() => {}) } catch { /* ignore */ }
      try { api.gradingPending().then(setGradingMail).catch(() => {}) } catch { /* ignore */ }
      void loadNotifications()
    }, 20000)
    return () => clearInterval(t)
  }, [loadNotifications])

  // The rush countdown ticks live while the event runs.
  useEffect(() => {
    if (!rush?.active) return
    const t = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(t)
  }, [rush?.active])

  const syncDone = state?.sync.phase === 'done' || (state?.sync.cardCount ?? 0) > 1000
  const catalogCount = state ? (state.sync.cardCount ?? 0) : null

  // Weekly catalog delta — surface what it pulled without taking over Home.
  const releaseItems = (() => {
    const s = state?.sync.delta?.lastSummary
    if (!s || (s.newSets.length === 0 && s.updatedSets.length === 0)) return []
    const weekAgo = Date.now() - 7 * 24 * 3600_000
    const ranAt = new Date(s.at).getTime()
    const releasedRecently = (iso: string | undefined) => {
      if (!iso) return false
      const t = new Date(iso).getTime()
      return !Number.isNaN(t) && t >= weekAgo && t <= ranAt + 24 * 3600_000
    }
    const items = [
      ...s.newSets.map((x) => ({ ...x, isNew: true, at: s.at })),
      ...s.updatedSets.map((x) => ({ ...x, isNew: false, at: s.at })),
    ]
    const fresh = items.filter((x) => releasedRecently(setsById[x.id]?.release_date))
    return (fresh.length > 0 ? fresh : items).slice(0, 4)
  })()

  // Where the net worth sits — the last recorded week of the history feed.
  const split = (() => {
    const p = nw?.points[nw.points.length - 1]
    if (!p) return null
    const rows = [
      { label: 'Cash', value: p.cash, color: 'var(--green)' },
      { label: 'Collection', value: p.collection, color: 'var(--yellow)' },
      { label: 'Listed', value: p.listed, color: 'var(--blue)' },
      { label: 'Sealed', value: p.sealed, color: 'var(--magenta, #d946ef)' },
    ].filter((r) => r.value > 0)
    const total = rows.reduce((a, r) => a + r.value, 0)
    return total > 0 ? { rows, total } : null
  })()

  const incomingTrades = trades.filter((t) => t.direction === 'incoming')
  const latestIncoming = incomingTrades[0]
  const deliveryRows = notifications.filter((n) => n.kind === 'delivery')
  const unreadDelivery = deliveryRows.filter((n) => !n.read_at).length
  const latestDelivery = deliveryRows.find((n) => !n.read_at) ?? deliveryRows[0]
  const unreadMail = notifications.filter((n) => !n.read_at).length
  const gradingReady = gradingMail?.revealed.length ?? 0
  const gradingPending = gradingMail?.pending.length ?? 0

  const markNotificationRead = (n: NotificationRow) => {
    if (!n.read_at) {
      fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: n.id }),
      }).then(() => {
        setNotifications((rows) => rows.map((r) => (r.id === n.id ? { ...r, read_at: r.read_at ?? new Date().toISOString() } : r)))
        window.dispatchEvent(new Event('tcglife:notifications-changed'))
      }).catch(() => {})
    }
  }

  const openNotification = (n: NotificationRow) => {
    markNotificationRead(n)
    if (n.href) goHash(n.href)
    setMailOpen(false)
  }

  const markAllNotifications = () => {
    fetch('/api/notifications/read-all', { method: 'POST' }).then(() => {
      setNotifications((rows) => rows.map((r) => ({ ...r, read_at: r.read_at ?? new Date().toISOString() })))
      window.dispatchEvent(new Event('tcglife:notifications-changed'))
    }).catch(() => {})
  }

  const refreshMail = useCallback(() => {
    setNotifStatus((s) => (notifications.length ? s : 'loading'))
    void loadNotifications()
    api.gradingPending().then(setGradingMail).catch(() => {})
  }, [loadNotifications, notifications.length])

  const openMail = () => {
    setMailOpen(true)
    refreshMail()
  }

  // "Right now" — every time-bound thing the scene is doing, most urgent first.
  const nowRows: NowRow[] = []
  if (cal?.live) {
    const kind = cal.live.kind
    nowRows.push({
      id: 'live',
      icon: calIcon(kind),
      title: cal.live.title,
      live: true,
      meta: cal.live.end
        ? <>ends in <b>{fmtCd(new Date(cal.live.end).getTime() - new Date(cal.serverNow).getTime())}</b></>
        : 'running now — it ends when the scene moves on',
      action: kind === 'convention'
        ? { label: 'Walk the floor', hash: '#/events/conventions' }
        : { label: 'Open calendar', hash: '#/events/calendar' },
    })
  }
  if (conv?.next.open) {
    nowRows.push({
      id: 'conv',
      icon: 'building',
      title: conv.next.showName,
      live: true,
      meta: conv.next.entered
        ? <>you're set up inside · doors close in <b>{conv.next.minutesLeft} min</b></>
        : <>entry {fmtUsd(conv.next.entryFee)} · doors close in <b>{conv.next.minutesLeft} min</b></>,
      action: { label: conv.next.entered ? 'Back to your table' : 'Walk in', hash: '#/events/conventions' },
    })
  }
  if (rush?.active) {
    const total = rush.quotaTotal
    const used = Math.min(rush.quotaUsed, total)
    const gone = !rush.specialOpen
    nowRows.push({
      id: 'rush',
      icon: 'tag',
      title: 'PSA special — $10 slabs',
      meta: gone
        ? <>quota <b>gone</b> — slabs still sell at +{Math.round((rush.slabPremium - 1) * 100)}%.</>
        : <>{used}/{total} quota used · ends in <b>{fmtCd(new Date(rush.endsAt ?? Date.now()).getTime() - nowMs)}</b></>,
      action: gone ? undefined : { label: 'Rush grading', hash: '#/grading' },
      progress: { used, total },
    })
  }
  if (!cal?.live && cal?.next) {
    const ev = cal.next
    nowRows.push({
      id: 'next',
      icon: calIcon(ev.kind),
      title: ev.title,
      meta: <>starts in <b>{fmtCd(new Date(ev.start).getTime() - new Date(cal.serverNow).getTime())}</b></>,
      action: { label: 'Calendar', hash: '#/events/calendar' },
    })
  }
  const convNext = conv?.next
  if (convNext && !convNext.open && convNext.nextShowAt) {
    nowRows.push({
      id: 'convnext',
      icon: 'building',
      title: convNext.nextShowTitle ?? 'The next convention',
      meta: <>{fmtWhen(convNext.nextShowAt)} · {fmtWait(convNext.nextShowInMin)}</>,
      action: { label: 'Conventions', hash: '#/events/conventions' },
    })
  }

  // Upcoming calendar events for the side panel (deduped by id).
  const serverNowMs = cal ? new Date(cal.serverNow).getTime() : Date.now()
  const upcomingEvents = (() => {
    const seen = new Set<string>()
    return (cal?.events ?? [])
      .filter((e) => !e.now && new Date(e.start).getTime() > serverNowMs)
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .slice(0, 3)
  })()

  // A brand-new save gets a short route to the Deals district.
  const sold = state?.progress.salesCount ?? 0
  const firstMoves = state && sold < DEALS_GATE
    ? [
        {
          id: 'rip',
          icon: 'package-open' as IconName,
          title: 'Rip your first pack',
          done: state.progress.cardsOwned > 0,
          meta: 'Any set on the shelf, $2.50 and up. The cards land in your collection.',
          action: { label: 'Pack Shop', hash: '#/packs' },
        },
        {
          id: 'sell',
          icon: 'clipboard' as IconName,
          title: "Sell what you don't keep at the Buylist",
          done: sold > 0,
          meta: 'Six shops buy outright at 55–75% of market — instant cash, no listing wait.',
          action: { label: 'Buylist', hash: '#/market/buylist' },
        },
        {
          id: 'deals',
          icon: 'tag' as IconName,
          title: `Make ${DEALS_GATE} sales to open the Deals district`,
          done: sold >= DEALS_GATE,
          meta: `${Math.max(0, DEALS_GATE - sold)} to go (${sold}/${DEALS_GATE}). Then the Pawn Shop, Yard Sales and more open up.`,
          action: { label: 'Keep selling', hash: '#/market/buylist' },
        },
      ]
    : []

  // The display cabinet shows favorites and graded cards; if the save has
  // none yet it falls back to its most valuable cards, then to the best pull.
  const cabinetCards = useMemo<CabinetCard[]>(() => {
    const ranked = [...inventory]
      .filter((r) => r.favorite || r.graded_grade)
      .sort((a, b) => (b.favorite - a.favorite) || ((b.graded_grade ? 1 : 0) - (a.graded_grade ? 1 : 0)) || (b.value - a.value))
      .slice(0, 3)
    if (ranked.length > 0) {
      return ranked.map((r) => ({ key: `inv-${r.id}`, cardId: r.card_id, name: r.name, image: r.image_small, grade: r.graded_grade }))
    }
    const top = [...inventory].sort((a, b) => b.value - a.value).slice(0, 3)
    if (top.length > 0) {
      return top.map((r) => ({ key: `inv-${r.id}`, cardId: r.card_id, name: r.name, image: r.image_small, grade: r.graded_grade }))
    }
    if (bestPull?.cardId) {
      return [{ key: `pull-${bestPull.cardId}`, cardId: bestPull.cardId, name: bestPull.name ?? 'Best pull', image: bestPull.image ?? null, grade: null }]
    }
    return []
  }, [inventory, bestPull])

  // A single opportunity line for the side panel.
  const opportunity = (() => {
    if (rush?.active && rush.specialOpen) {
      const left = Math.max(0, rush.quotaTotal - Math.min(rush.quotaUsed, rush.quotaTotal))
      return {
        icon: 'tag' as IconName,
        title: 'PSA special — $10 slabs',
        meta: `${left} of ${rush.quotaTotal} spots left`,
        go: () => { setRushShortcut(true); goHash('#/grading') },
      }
    }
    const gainer = digest?.gainers?.[0]
    if (gainer) {
      return {
        icon: 'trending' as IconName,
        title: `${gainer.name} is up ${(gainer.changePct * 100).toFixed(1)}% this week`,
        meta: `${gainer.setName} · ${fmtUsd(gainer.from)} → ${fmtUsd(gainer.to)}`,
        go: () => openCard(gainer.cardId),
      }
    }
    const owned = rec?.paperGains?.[0]
    if (owned) {
      if (owned.acquiredVia === 'pack' && owned.gain > 0) {
        return {
          icon: 'trending' as IconName,
          title: `Pack hit: ${owned.name} +${fmtUsd(owned.gain)}`,
          meta: `${owned.setName} · ${fmtUsd(owned.value)} on ${fmtUsd(owned.costBasis)} pack-cost share`,
          go: () => openCard(owned.cardId),
        }
      }
      if (owned.marketMove && owned.marketMove.changePct > 0.0005) {
        return {
          icon: 'trending' as IconName,
          title: `${owned.name} is up ${(owned.marketMove.changePct * 100).toFixed(1)}% this week`,
          meta: `${owned.setName} · ${fmtUsd(owned.marketMove.from)} → ${fmtUsd(owned.marketMove.to)}`,
          go: () => openCard(owned.cardId),
        }
      }
      return {
        icon: 'trending' as IconName,
        title: `${owned.name}: ${fmtRoiPct(owned.gainPct)} on cost`,
        meta: `${owned.setName} · worth ${fmtUsd(owned.value)}`,
        go: () => openCard(owned.cardId),
      }
    }
    const top = watch[0]
    if (top) {
      return {
        icon: 'line' as IconName,
        title: `Market watch: ${top.name}`,
        meta: `${top.set_name ?? 'Market'} · ${fmtUsd(top.price?.usd)}`,
        go: () => openCard(top.id),
      }
    }
    return null
  })()

  const cardsOwned = rec?.cardsOwned ?? state?.progress.cardsOwned ?? 0
  const roomStage = state?.progress.hasShop ? 'master' : cardsOwned >= 500 ? 'seasoned' : 'starter'
  const isHoliday = new Date().getMonth() === 11
  const readyAdventDoors = (advent?.doors ?? []).filter((d) => d.unlocked && !d.claimed)
  const readyDoors = readyAdventDoors.length
  const nextReadyDoor = readyAdventDoors[0]?.door
  const adventOpened = advent?.opened ?? 0
  const adventLine = !advent
    ? 'Open the calendar to see today’s door.'
    : readyDoors > 0
      ? readyDoors === 1
        ? `Door ${nextReadyDoor} is ready to open.`
        : `${readyDoors} doors are ready to open, starting with door ${nextReadyDoor}.`
      : adventOpened >= 24
        ? 'All 24 doors are open. Catch up through December 31.'
        : 'You are all caught up. Come back tomorrow for the next door.'

  if (status === 'error') {
    return <LoadFailure what="your collector room" sub="None of the widgets answered the local server. Your save was not touched." onRetry={loadDashboard} />
  }
  if (status === 'loading') {
    return (
      <div className="home2-loading">
        <LoadingState text="Opening your collector room…" />
      </div>
    )
  }

  const tradeLabel = incomingTrades.length > 0
    ? `${incomingTrades.length} trade offer${incomingTrades.length === 1 ? '' : 's'} waiting`
    : 'No trade offers'
  const tradeMeta = latestIncoming
    ? `${latestIncoming.trader_name} · ${latestIncoming.their_cards[0]?.name ?? 'offer on the table'}${latestIncoming.their_cards.length > 1 ? ` +${latestIncoming.their_cards.length - 1}` : ''}`
    : 'Visit the Trading Post to make an offer'
  const mailLabel = unreadDelivery > 0
    ? `${unreadDelivery} delivery notice${unreadDelivery === 1 ? '' : 's'}`
    : gradingReady > 0
      ? `${gradingReady} graded card${gradingReady === 1 ? '' : 's'} ready`
      : 'Mailbox'
  const mailMeta = latestDelivery?.title
    ?? (gradingReady > 0
      ? 'Grading returns are ready to reveal'
      : gradingPending > 0
        ? `${gradingPending} card${gradingPending === 1 ? '' : 's'} at the grader`
        : 'No deliveries on the way')

  return (
    <div className={`collector-room${isHoliday ? ' is-holiday' : ''}`}>
      <div className="room-head">
        <div>
          <span className="room-kicker"><Icon name="home" size={13} /> Home · Collector room</span>
          <h1>Your collector room</h1>
          <p>Your cards, shelves and the rest of the hobby, one click away.</p>
        </div>
        <div className="room-head-meta">
          {isHoliday && <span className="room-chip is-holiday"><Icon name="gift" size={14} /> Holiday season</span>}
          <span className="room-chip"><Icon name="calendar" size={14} /> Game day {state?.day.number ?? '—'}</span>
          <span className="room-chip"><Icon name="layers" size={14} /> {cardsOwned.toLocaleString()} cards</span>
          {ach && <span className="room-chip"><Icon name="trophy" size={14} /> {ach.unlockedCount}/{ach.total} trophies</span>}
        </div>
      </div>

      {isHoliday && (
        <section className="home-advent-banner" aria-label="Advent Calendar">
          <FestiveLights className="home-advent-lights" count={16} />
          <FestiveSnow className="home-advent-snow" count={14} fall="260px" />
          <div className="home-advent-copy">
            <span className="home-advent-kicker"><Icon name="gift" size={14} /> Christmas event</span>
            <h2>Advent Calendar</h2>
            <p>{adventLine}</p>
          </div>
          <div className="home-advent-side">
            {advent && (
              <span className="home-advent-progress">
                <b>{adventOpened}<span> / 24 doors opened</span></b>
                <span className="home-advent-bar" aria-hidden><i style={{ width: `${(adventOpened / 24) * 100}%` }} /></span>
              </span>
            )}
            <button type="button" className="home-advent-cta" onClick={() => goHash('#/advent')}>
              <Icon name="gift" size={16} />
              {readyDoors > 0 ? (readyDoors === 1 ? 'Open today’s door' : `Open ${readyDoors} ready doors`) : 'Open Advent Calendar'}
            </button>
          </div>
        </section>
      )}

      {state && !syncDone && (
        <div className="room-sync">
          <span className="ui-spinner small" aria-hidden />
          <div>
            <b>Building the real card database…</b>
            <span>Browse and rip packs now — prices land as sets arrive.</span>
          </div>
          <Button size="sm" variant="primary" onClick={() => goHash('#/packs')}>Open packs</Button>
        </div>
      )}

      <div className="home-layout">
        <section className="room-scene" data-stage={roomStage} aria-label="Interactive collector room">
          <div className="room-bg" aria-hidden>
            <img className="room-image" src={`${import.meta.env.BASE_URL}home/collector-room-opt.jpg`} alt="" draggable={false} decoding="async" />
            <span className="room-vignette" />
            {isHoliday && (
              <span className="room-holiday" aria-hidden>
                <FestiveLights className="room-lights" count={20} />
                <span className="room-wreath" />
                <FestiveSnow className="room-snow" count={18} fall="860px" />
              </span>
            )}
          </div>

          <div className="room-hotspots">
            <div className="hotspot-slot hs-bookshelf">
              <Tooltip label="Bookshelf — open your binders" side="bottom">
                <button type="button" className="room-hotspot" onClick={() => goHash('#/collection/binders')}
                  aria-label={`Bookshelf — open binders (${state?.binders?.count ?? 0})`}>
                  <span className="hs-visual" aria-hidden><span className="hs-mobile-thumb" /></span>
                  <span className="hs-plaque">
                    <Icon name="book" size={14} />
                    <span><b>Bookshelf</b><em>{state?.binders?.count ?? 0} binder{(state?.binders?.count ?? 0) === 1 ? '' : 's'}</em></span>
                  </span>
                </button>
              </Tooltip>
            </div>

            <div className="hotspot-slot hs-cabinet">
              <Tooltip label="Display cabinet — favorites and graded cards" side="bottom">
                <button type="button" className="room-hotspot" onClick={() => goHash('#/collection/cards')}
                  aria-label="Display cabinet — open your displayed cards">
                  <span className="hs-visual" aria-hidden>
                    <span className="hs-mobile-thumb" />
                    {cabinetCards.length > 0 && (
                      <span className="hs-cabinet-cards">
                        {cabinetCards.map((c) => (
                          <span key={c.key} className={`hs-cab-card${c.grade ? ' is-graded' : ''}`}>
                            <CardImg src={c.image} alt={c.name} cardId={c.cardId} noZoom />
                            {c.grade && <span className="hs-cab-grade">{c.grade}</span>}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                  <span className="hs-plaque">
                    <Icon name="star" size={14} />
                    <span><b>Display Cabinet</b><em>{cabinetCards.length > 0 ? 'Favorites & graded' : 'Waiting for cards'}</em></span>
                  </span>
                </button>
              </Tooltip>
            </div>

            <div className="hotspot-slot hs-shelves">
              <Tooltip label="Shelves — sealed products" side="bottom">
                <button type="button" className="room-hotspot" onClick={() => goHash('#/inventory/cards')}
                  aria-label="Shelves — open sealed products and inventory">
                  <span className="hs-visual" aria-hidden><span className="hs-mobile-thumb" /></span>
                  <span className="hs-plaque">
                    <Icon name="package" size={14} />
                    <span><b>Sealed Shelves</b><em>Boxes & bundles</em></span>
                  </span>
                </button>
              </Tooltip>
            </div>

            {isHoliday ? (
              <div className="hotspot-slot hs-calendar hs-advent">
                <Tooltip label={readyDoors > 0 ? `Advent Calendar — ${readyDoors} door${readyDoors === 1 ? '' : 's'} ready` : 'Advent Calendar — December event'} side="bottom">
                  <button type="button" className="room-hotspot is-advent" onClick={() => goHash('#/advent')}
                    aria-label={`Advent Calendar${readyDoors > 0 ? ` — ${readyDoors} door${readyDoors === 1 ? '' : 's'} ready to open` : advent ? ` — ${advent.opened} of 24 doors opened` : ''}`}>
                    <span className="hs-visual" aria-hidden><span className="hs-mobile-thumb" /></span>
                    <span className="hs-plaque">
                      <Icon name="gift" size={14} />
                      <span>
                        <b>Advent Calendar</b>
                        <em>{readyDoors > 0 ? `${readyDoors} ready` : advent ? `${advent.opened}/24 opened` : 'December event'}</em>
                      </span>
                      {readyDoors > 0 && <span className="hs-plaque-count">{readyDoors}</span>}
                    </span>
                  </button>
                </Tooltip>
              </div>
            ) : (
              <div className="hotspot-slot hs-calendar">
                <Tooltip label="Calendar — upcoming events and shows" side="bottom">
                  <button type="button" className="room-hotspot" onClick={() => goHash('#/events/calendar')}
                    aria-label="Calendar — open events">
                    <span className="hs-visual" aria-hidden><span className="hs-mobile-thumb" /></span>
                    <span className="hs-plaque"><Icon name="calendar" size={14} /><span><b>Calendar</b><em>Events</em></span></span>
                  </button>
                </Tooltip>
              </div>
            )}

            <div className="hotspot-slot hs-trophy">
              <Tooltip label="Trophy display — achievements" side="bottom">
                <button type="button" className="room-hotspot" onClick={() => goHash('#/achievements')}
                  aria-label={`Trophy display — open achievements (${ach?.unlockedCount ?? 0} of ${ach?.total ?? 0})`}>
                  <span className="hs-visual" aria-hidden><span className="hs-mobile-thumb" /></span>
                  <span className="hs-plaque">
                    <Icon name="trophy" size={14} />
                    <span><b>Trophies</b><em>{ach ? `${ach.unlockedCount}/${ach.total} unlocked` : 'Achievements'}</em></span>
                  </span>
                </button>
              </Tooltip>
            </div>

            <div className="hotspot-slot hs-desk">
              <Tooltip label="Desk — open packs and add to your collection" side="top">
                <button type="button" className="room-hotspot" onClick={() => goHash('#/packs')}
                  aria-label="Desk — open the Pack Shop">
                  <span className="hs-visual" aria-hidden><span className="hs-mobile-thumb" /></span>
                  <span className="hs-plaque">
                    <Icon name="package-open" size={14} />
                    <span><b>Desk</b><em>Open packs</em></span>
                  </span>
                </button>
              </Tooltip>
            </div>

            <div className="hotspot-slot hs-computer">
              <Tooltip label="Computer — marketplaces and community" side="top">
                <button type="button" className="room-hotspot" onClick={() => goHash('#/market/feed')}
                  aria-label="Computer — open marketplaces and community">
                  <span className="hs-visual" aria-hidden><span className="hs-mobile-thumb" /></span>
                  <span className="hs-plaque">
                    <Icon name="line" size={14} />
                    <span><b>Computer</b><em>Marketplace</em></span>
                  </span>
                </button>
              </Tooltip>
            </div>

            <div className="hotspot-slot hs-mail">
              <Tooltip label="Mail — deliveries and grading returns" side="top">
                <button type="button" className="room-hotspot" onClick={openMail}
                  aria-label={`Mailbox — deliveries and grading returns${unreadMail > 0 ? ` (${unreadMail} unread)` : ''}`}>
                  <span className="hs-visual" aria-hidden><span className="hs-mobile-thumb" /></span>
                  <span className="hs-plaque">
                    <Icon name="mail" size={14} />
                    <span><b>Mail</b><em>{gradingReady > 0 ? 'Grading return' : 'Deliveries'}</em></span>
                    {unreadMail > 0 && <span className="hs-plaque-count">{unreadMail > 9 ? '9+' : unreadMail}</span>}
                  </span>
                </button>
              </Tooltip>
            </div>
          </div>
        </section>

        <aside className="home-side" aria-label="Today at a glance">
          <div className="home-side-head">
            <div>
              <span className="home-side-kicker">Today · Game day {state?.day.number ?? '—'}</span>
              <h2>At a glance</h2>
            </div>
            {unreadMail > 0 && <Badge tone="accent">{unreadMail} unread</Badge>}
          </div>

          <section className="home-side-card">
            <div className="home-side-card-head">
              <span><Icon name="clock" size={15} /> Today</span>
              {nowRows.some((r) => r.live) && <span className="home-live"><i /> Live</span>}
            </div>
            {nowRows.length === 0 ? (
              <p className="home-side-empty">A quiet day. Open a pack or check the market.</p>
            ) : (
              <div className="home-side-list">
                {nowRows.slice(0, 2).map((r) => (
                  <div key={r.id} className="home-side-row">
                    <span className="home-side-ico"><Icon name={r.icon} size={16} /></span>
                    <span className="home-side-txt">
                      <b>{r.title}</b>
                      <em>{r.meta}</em>
                      {r.progress && <ProgressBar value={r.progress.used} max={r.progress.total} label={`${r.title} progress`} />}
                    </span>
                    {r.action && (
                      <button
                        type="button"
                        className="home-side-go"
                        onClick={() => {
                          if (r.id === 'rush') setRushShortcut(true)
                          goHash(r.action!.hash)
                        }}
                      >
                        {r.action.label}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="home-side-card">
            <div className="home-side-card-head">
              <span><Icon name="calendar" size={15} /> Upcoming</span>
              <button type="button" className="home-side-link" onClick={() => goHash('#/events/calendar')}>Calendar</button>
            </div>
            {upcomingEvents.length === 0 ? (
              <p className="home-side-empty">No events on the upcoming calendar.</p>
            ) : (
              <div className="home-side-list">
                {upcomingEvents.slice(0, 2).map((e) => (
                  <button key={e.id} type="button" className="home-side-row as-btn" onClick={() => goHash(eventHash(e))}>
                    <span className="home-side-ico"><Icon name={calIcon(e.kind)} size={16} /></span>
                    <span className="home-side-txt">
                      <b>{e.title}</b>
                      <em>{fmtWhen(e.start)} · in {fmtCd(new Date(e.start).getTime() - serverNowMs)}</em>
                    </span>
                    <Icon name="chevron-right" size={15} />
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="home-side-card">
            <div className="home-side-card-head">
              <span><Icon name="mail" size={15} /> Offers & mail</span>
            </div>
            <div className="home-side-list">
              <button type="button" className="home-side-row as-btn" onClick={() => goHash('#/trade')}>
                <span className={`home-side-ico${incomingTrades.length > 0 ? ' is-hot' : ''}`}><Icon name="handshake" size={16} /></span>
                <span className="home-side-txt">
                  <b>{tradeLabel}</b>
                  <em>{tradeMeta}</em>
                </span>
                <Icon name="chevron-right" size={15} />
              </button>
              <button type="button" className="home-side-row as-btn" onClick={openMail}>
                <span className={`home-side-ico${unreadDelivery > 0 || gradingReady > 0 ? ' is-hot' : ''}`}><Icon name="truck" size={16} /></span>
                <span className="home-side-txt">
                  <b>{mailLabel}</b>
                  <em>{mailMeta}</em>
                </span>
                <Icon name="chevron-right" size={15} />
              </button>
            </div>
          </section>

          <section className="home-side-card">
            <div className="home-side-card-head">
              <span><Icon name="sparkles" size={15} /> Opportunities</span>
            </div>
            {opportunity && (
              <button type="button" className="home-side-row as-btn" onClick={opportunity.go}>
                <span className="home-side-ico is-hot"><Icon name={opportunity.icon} size={16} /></span>
                <span className="home-side-txt">
                  <b>{opportunity.title}</b>
                  <em>{opportunity.meta}</em>
                </span>
                <Icon name="chevron-right" size={15} />
              </button>
            )}
            {firstMoves.length > 0 && (
              <div className="home-first-moves">
                <div className="home-first-head">
                  <b>Your first moves</b>
                  <span>{sold}/{DEALS_GATE} sales</span>
                </div>
                {firstMoves.map((m) => (
                  <div key={m.id} className={`home-first-row${m.done ? ' is-done' : ''}`}>
                    <span className="home-first-check"><Icon name={m.done ? 'check-circle' : m.icon} size={14} /></span>
                    <span className="home-first-txt"><b>{m.title}</b><em>{m.meta}</em></span>
                    {!m.done && <button type="button" className="home-side-go" onClick={() => goHash(m.action.hash)}>{m.action.label}</button>}
                  </div>
                ))}
              </div>
            )}
            {!opportunity && firstMoves.length === 0 && (
              <p className="home-side-empty">Nothing urgent. Browse the market for a deal.</p>
            )}
          </section>
        </aside>
      </div>

      <section className="home-ledger" aria-label="Collector ledger">
        <div className="home-ledger-head">
          <div>
            <span className="home-side-kicker">Collector ledger</span>
            <h2>Numbers, market and records</h2>
          </div>
          <Tabs items={LEDGER_TABS} value={ledgerTab} onChange={setLedgerTab} ariaLabel="Home ledger" />
        </div>

        {ledgerTab === 'finances' && (
          <div className="home-ledger-body">
            <div className="ledger-grid">
              <div className="ledger-card ledger-worth-card">
                <div className="ledger-card-head">
                  <h3><Icon name="wallet" size={16} /> Net worth</h3>
                  <span className="ledger-muted">cash is the only slice you can spend today</span>
                </div>
                <div className="ledger-worth-row">
                  <b className="ledger-worth">{fmtUsd(state?.netWorth)}</b>
                  {nw?.change != null && (
                    <span className={`ledger-change${nw.change >= 0 ? ' is-up' : ' is-down'}`}>
                      <Icon name={nw.change >= 0 ? 'trending' : 'trending'} size={14} />
                      {nw.change >= 0 ? '+' : '-'}{fmtUsd(Math.abs(nw.change))} since you started
                    </span>
                  )}
                </div>
                {split ? (
                  <>
                    <div className="ledger-split" title={split.rows.map((r) => `${r.label} ${fmtUsd(r.value)}`).join(' · ')}>
                      {split.rows.map((r) => (
                        <span key={r.label} style={{ width: `${(r.value / split.total) * 100}%`, background: r.color }} />
                      ))}
                    </div>
                    <div className="ledger-legend">
                      {split.rows.map((r) => (
                        <div key={r.label}>
                          <span className="sw" style={{ background: r.color }} />
                          <span>{r.label}</span>
                          <b>{fmtUsd(r.value)}</b>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="ledger-legend">
                    <div><span className="sw" style={{ background: 'var(--green)' }} /><span>Cash</span><b>{fmtUsd(state?.cash)}</b></div>
                    <div><span className="sw" style={{ background: 'var(--yellow)' }} /><span>Collection</span><b>{fmtUsd(state?.collectionValue)}</b></div>
                  </div>
                )}
                <div className="ledger-mini">
                  {catalogCount == null ? 'Reading the card catalogue…' : `${catalogCount.toLocaleString()} real cards priced`}
                </div>
              </div>

              {rec && (
                <div className="ledger-stats">
                  <StatTile label="Cards owned" value={rec.cardsOwned.toLocaleString()} note={`${rec.uniqueCards.toLocaleString()} unique${rec.gradedCount > 0 ? ` · ${rec.gradedCount} graded` : ''}`} icon="layers" />
                  <StatTile label="Invested" value={fmtUsd(rec.totalInvested)} note={`now ${fmtUsd(rec.collectionValue)}`} icon="wallet" />
                  <StatTile
                    label="Unrealized"
                    value={<span style={{ color: rec.unrealized >= 0 ? 'var(--green)' : 'var(--red)' }}>{rec.unrealized >= 0 ? '+' : '-'}{fmtUsd(Math.abs(rec.unrealized))}</span>}
                    note="vs what you paid"
                    icon="trending"
                    tone={rec.unrealized >= 0 ? 'positive' : 'negative'}
                  />
                  <StatTile label="Active days" value={rec.daysPlayed} note={`since ${fmtDate(rec.firstPlayed)}`} icon="calendar" />
                  <StatTile label="Realized profit" value={<span style={{ color: rec.realizedProfit >= 0 ? 'var(--green)' : 'var(--red)' }}>{rec.realizedProfit >= 0 ? '+' : '-'}{fmtUsd(Math.abs(rec.realizedProfit))}</span>} note={`${rec.salesCount} sale${rec.salesCount === 1 ? '' : 's'}`} icon="banknote" />
                  <StatTile label="Sales made" value={rec.salesCount} note={`${fmtUsd(rec.lifetimeEarned)} earned`} icon="handshake" />
                </div>
              )}
            </div>

            <div className="ledger-grid two">
              {nw && nw.points.length >= 2 && (
                <div className="ledger-card">
                  <div className="ledger-card-head">
                    <h3><Icon name="line" size={16} /> Week by week</h3>
                    {nw.change != null && (
                      <span className={nw.change >= 0 ? 'ledger-change is-up' : 'ledger-change is-down'}>
                        {nw.change >= 0 ? '+' : '-'}{fmtUsd(Math.abs(nw.change))}
                      </span>
                    )}
                  </div>
                  <PriceChart history={nw.points.map((p) => ({ value: p.netWorth, at: p.week }))} height={130} />
                </div>
              )}

              {shopPerf && shopPerf.open && (
                <div className="ledger-card">
                  <div className="ledger-card-head">
                    <h3><Icon name="store" size={16} /> {shopPerf.shopName}</h3>
                    <button type="button" className="home-side-link" onClick={() => goHash('#/shop')}>Run the shop →</button>
                  </div>
                  <div className="ledger-shop-stats">
                    <div><span>Today</span><b>{fmtUsd(shopPerf.todayRevenue)}</b><em>{shopPerf.todayCustomers} walk-in{shopPerf.todayCustomers === 1 ? '' : 's'}</em></div>
                    <div><span>7-day revenue</span><b>{fmtUsd(shopPerf.week.revenue)}</b><em>{shopPerf.week.customers} customers</em></div>
                    <div><span>Reputation</span><b style={{ color: shopPerf.reputation >= 0 ? 'var(--green)' : 'var(--red)' }}>{shopPerf.reputation >= 0 ? '+' : ''}{shopPerf.reputation}</b><em>current score</em></div>
                    <div><span>Lifetime net</span><b style={{ color: shopPerf.lifetimeNet >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtUsd(shopPerf.lifetimeNet)}</b><em>{shopPerf.bestLine ? `best: ${shopPerf.bestLine.label}` : 'no best line yet'}</em></div>
                  </div>
                  {shopPerf.week.series.length > 1 && (
                    <div className="ledger-shop-bars" aria-label="Daily shop net">
                      {(() => {
                        const s = shopPerf.week.series
                        const max = Math.max(...s.map((d) => Math.abs(d.net)), 1)
                        return s.map((d) => (
                          <span key={d.day} title={`${d.day}: ${d.net >= 0 ? '+' : ''}${fmtUsd(d.net)} net · ${d.customers} customers`}>
                            <i style={{ height: `${Math.max(8, Math.round((Math.abs(d.net) / max) * 100))}%`, background: d.net >= 0 ? 'var(--green)' : 'var(--red)' }} />
                          </span>
                        ))
                      })()}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="ledger-card ledger-play">
              <div className="ledger-card-head">
                <h3><Icon name="swords" size={16} /> Play TCG</h3>
                <span className="ledger-muted">Build a deck from your binder and play. Cards are never consumed.</span>
              </div>
              <div className="ledger-play-actions">
                <Button variant="primary" icon="swords" onClick={() => goHash('#/tcg')}>TCG Battle</Button>
                <Button icon="timer" onClick={() => goHash('#/tcg/events')}>TCG Events</Button>
                <Button icon="trophy" onClick={() => goHash('#/tcg/tournament')}>Tournament</Button>
                <Button icon="activity" onClick={() => goHash('#/battles')}>Pack Battles</Button>
              </div>
            </div>
          </div>
        )}

        {ledgerTab === 'market' && (
          <div className="home-ledger-body">
            <div className="ledger-grid two">
              <div className="ledger-card">
                <div className="ledger-card-head">
                  <h3><Icon name="line" size={16} /> Market Watch <Badge tone="positive">Live</Badge></h3>
                  <button type="button" className="home-side-link" onClick={() => goHash('#/market')}>Full market →</button>
                </div>
                {watch.length === 0 ? (
                  <UiEmptyState icon="line" title="Market loading" text="Waiting for the first synced sets." />
                ) : (
                  <div className="ledger-list">
                    {watch.slice(0, 8).map((c, i) => (
                      <button key={`${c.id}-${i}`} type="button" className="ledger-row" onClick={() => openCard(c.id)}>
                        <span className="ledger-thumb"><CardImg src={c.image_small} alt={c.name} cardId={c.id} noZoom /></span>
                        <span className="ledger-row-txt">
                          <b>{c.name}</b>
                          <em>{c.set_name}</em>
                        </span>
                        <span className="ledger-row-right">
                          <b>{fmtUsd(c.price?.usd)}</b>
                          {c.change7d != null && Math.abs(c.change7d) > 0.001 && (
                            <span title="7-day price move">
                              <Delta pct={c.change7d} />
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {digest && (
                <div className="ledger-card">
                  <div className="ledger-card-head">
                    <h3><Icon name="clipboard" size={16} /> Weekly digest</h3>
                    <span className="ledger-muted">
                      week of {digest.week}{digest.sampled > 0 ? ` · ${digest.sampled} compared` : ''}
                    </span>
                  </div>
                  {digest.gainers.length === 0 && digest.losers.length === 0 ? (
                    <p className="ledger-mini">{digestEmptyText(digest)}</p>
                  ) : (
                    <div className="ledger-digest">
                      {([
                        { label: 'Top price gainers — 7 days', movers: digest.gainers, color: 'var(--green)' },
                        { label: 'Biggest price drops — 7 days', movers: digest.losers, color: 'var(--red)' },
                      ] as const).map((col) => (
                        <div key={col.label}>
                          <div className="ledger-digest-label" style={{ color: col.color }}>{col.label}</div>
                          {col.movers.slice(0, 4).map((m, i) => (
                            <button key={`${m.cardId}-${i}`} type="button" className="ledger-row compact" onClick={() => openCard(m.cardId)}>
                              <span className="ledger-thumb"><CardImg src={m.image} alt={m.name} cardId={m.cardId} noZoom /></span>
                              <span className="ledger-row-txt"><b>{m.name}</b><em>{m.setName}</em></span>
                              <span className="ledger-row-right">
                                <b style={{ color: col.color }}>{m.changePct > 0 ? '+' : ''}{(m.changePct * 100).toFixed(1)}%</b>
                                <em>{fmtUsd(m.from)} → {fmtUsd(m.to)}</em>
                              </span>
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {ledgerTab === 'records' && (
          <div className="home-ledger-body">
            <div className="ledger-grid two">
              <div className="ledger-card">
                <div className="ledger-card-head">
                  <h3><Icon name="trophy" size={16} /> Records</h3>
                </div>
                {bestPull && bestPull.cardId && (
                  <div className="ledger-record-block">
                    <b>Best pull on record</b>
                    <BestPullCard best={bestPull} onOpenCard={openCard} compact />
                  </div>
                )}
                <div className="ledger-record-block">
                  <b>Best flip</b>
                  {!rec?.bestFlip ? (
                    <p className="ledger-mini">No sales yet — your first flip writes itself here.</p>
                  ) : (
                    <button type="button" className="ledger-row" onClick={() => openCard(rec.bestFlip!.cardId)}>
                      <span className="ledger-thumb wide"><CardImg src={rec.bestFlip.image} alt={rec.bestFlip.name} cardId={rec.bestFlip.cardId} noZoom /></span>
                      <span className="ledger-row-txt">
                        <b>{rec.bestFlip.name}</b>
                        <em>{rec.bestFlip.setName} · sold {fmtDate(rec.bestFlip.soldAt)}</em>
                        <em>{fmtUsd(rec.bestFlip.bought)} → {fmtUsd(rec.bestFlip.sold)}</em>
                      </span>
                      <span className="ledger-row-right">
                        <b style={{ color: rec.bestFlip.profit >= 0 ? 'var(--green)' : 'var(--red)' }}>{rec.bestFlip.profit >= 0 ? '+' : ''}{fmtUsd(rec.bestFlip.profit)}</b>
                        {rec.bestFlip.roi != null && <em style={{ color: rec.bestFlip.roi >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtRoiPct(rec.bestFlip.roi)} ROI on cost</em>}
                      </span>
                    </button>
                  )}
                </div>
                {rec && rec.paperGains.length > 0 && (
                  <div className="ledger-record-block">
                    <b>Biggest paper gains</b>
                    <p className="ledger-mini">Unsold value minus what you paid. Pack pulls share the box cost.</p>
                    <div className="ledger-list">
                      {rec.paperGains
                        .filter((g, i, arr) => arr.findIndex((x) => x.cardId === g.cardId && x.condition === g.condition) === i)
                        .slice(0, 4)
                        .map((g, i) => (
                          <button key={`${g.cardId}-${g.condition}-${i}`} type="button" className="ledger-row" onClick={() => openCard(g.cardId)}>
                            <span className="ledger-thumb"><CardImg src={g.image} alt={g.name} cardId={g.cardId} noZoom /></span>
                            <span className="ledger-row-txt">
                              <b>{g.name}{g.quantity > 1 ? ` ×${g.quantity}` : ''}{g.gradedGrade ? ` · ${g.gradedGrade}` : ''}</b>
                              <em>{g.setName} · worth {fmtUsd(g.value)}</em>
                            </span>
                            <span className="ledger-row-right">
                              <b style={{ color: 'var(--green)' }}>+{fmtUsd(g.gain)}</b>
                              {g.acquiredVia === 'pack'
                                ? <em className="faint">pack hit · {fmtUsd(g.costBasis)} pack-cost share</em>
                                : <em style={{ color: 'var(--green)' }}>{fmtRoiPct(g.gainPct)} on cost</em>}
                            </span>
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="ledger-card">
                <div className="ledger-card-head">
                  <h3><Icon name="trophy" size={16} /> Trophy shelf</h3>
                  {ach && <button type="button" className="home-side-link" onClick={() => goHash('#/achievements')}>{ach.unlockedCount}/{ach.total} unlocked →</button>}
                </div>
                {ach && (
                  <>
                    <div className="ledger-ach-list">
                      {ach.rows.filter((r) => r.unlockedAt).length === 0 && (
                        <p className="ledger-mini">Nothing on the shelf yet — first sale, first gem, first completed set.</p>
                      )}
                      {ach.rows.filter((r) => r.unlockedAt).slice(-12).map((r) => (
                        <span key={r.id} className="ledger-ach-chip" title={`${r.title} — ${r.desc} (${fmtDate(r.unlockedAt)})`}>
                          <Icon name="trophy" size={13} /> {r.title}
                        </span>
                      ))}
                    </div>
                    {(() => {
                      const next = ach.rows.find((r) => r.isNext && !r.unlockedAt)
                      return next ? (
                        <div className="ledger-next-ach">
                          <span className="home-side-ico"><Icon name="star" size={15} /></span>
                          <span><b>Next: {next.title}</b><em>{next.desc}{next.label ? ` (${next.label})` : ''}</em></span>
                        </div>
                      ) : null
                    })()}
                  </>
                )}
                {releaseItems.length > 0 && (
                  <div className="ledger-record-block">
                    <b>New releases this week</b>
                    <div className="ledger-list">
                      {releaseItems.map((r) => (
                        <button key={r.id} type="button" className="ledger-row" onClick={() => goHash(`#/set/${r.id}`)}>
                          <span className="ledger-set-symbol">
                            {setsById[r.id]?.symbol_url
                              ? <img src={setsById[r.id].symbol_url!} alt="" loading="lazy" />
                              : <Icon name="layers" size={16} />}
                          </span>
                          <span className="ledger-row-txt">
                            <b>{r.name} <Badge tone={r.isNew ? 'accent' : 'neutral'}>{r.isNew ? 'New' : 'Updated'}</Badge></b>
                            <em>{r.cards} card{r.cards === 1 ? '' : 's'} added · {setsById[r.id]?.series ?? ''}</em>
                          </span>
                          <span className="ledger-row-right"><em>{timeAgo(r.at)}</em></span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {ledgerTab === 'activity' && (
          <div className="home-ledger-body">
            <div className="ledger-card">
              <div className="ledger-card-head">
                <h3><Icon name="clock" size={16} /> Recent activity</h3>
                <span className="ledger-muted">your moves and the town's</span>
              </div>
              {activity.length === 0 ? (
                <UiEmptyState icon="clock" title="No activity yet" text="Buy a pack, hunt the market, list a card." />
              ) : (
                <div className="ledger-activity">
                  {feedRows(activity).slice(0, 12).map(({ row: a, n }) => {
                    const body = (
                      <>
                        <span className="ledger-activity-ico"><Icon name={kindIcon(a.kind)} size={15} /></span>
                        <span className="ledger-activity-txt">
                          {n > 1 ? `${n} shops posted new want lists — check the buylist before you sell.` : a.message}
                        </span>
                        <span className="ledger-activity-time">{timeAgo(a.created_at)}{a.href && <Icon name="chevron-right" size={13} />}</span>
                      </>
                    )
                    return a.href ? (
                      <button key={a.id} type="button" className="ledger-activity-row is-link" title="Open" onClick={() => goHash(a.href!)}>{body}</button>
                    ) : (
                      <div key={a.id} className="ledger-activity-row">{body}</div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      <Drawer
        open={mailOpen}
        onClose={() => setMailOpen(false)}
        title="Mailbox"
        subtitle="Deliveries, grading returns and shop notices"
        width={440}
      >
        <div className="mail-summary">
          <div className="mail-sum-card">
            <span className="mail-sum-ico"><Icon name="truck" size={17} /></span>
            <div>
              <b>{unreadDelivery > 0 ? `${unreadDelivery} delivery notice${unreadDelivery === 1 ? '' : 's'}` : 'Deliveries'}</b>
              <span>{latestDelivery?.title ?? 'No deliveries on the way'}</span>
            </div>
          </div>
          <div className="mail-sum-card">
            <span className="mail-sum-ico"><Icon name="clipboard" size={17} /></span>
            <div>
              <b>{gradingReady > 0 ? `${gradingReady} graded card${gradingReady === 1 ? '' : 's'} ready` : 'Grading returns'}</b>
              <span>{gradingPending > 0 ? `${gradingPending} card${gradingPending === 1 ? '' : 's'} at the grader` : 'Nothing at the grader'}</span>
            </div>
            <Button size="sm" onClick={() => { setMailOpen(false); goHash('#/grading') }}>Grading</Button>
          </div>
        </div>
        <NotificationList
          rows={notifications}
          status={notifStatus}
          onOpen={openNotification}
          onMarkAll={markAllNotifications}
          onRetry={refreshMail}
          title="Recent mail"
        />
      </Drawer>

    </div>
  )
}
