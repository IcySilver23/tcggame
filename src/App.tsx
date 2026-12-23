import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { isLightTheme, THEMES, useStore } from './store'
import { gameDayMsFor } from './lib/gameday'
import { fmtUsd } from './format'
import { api, type TodayResponse, type TodayRoll, type UpdateStatus } from './api'
// Route metadata (labels, gates, legacy hashes) lives in its own module so the
// shell never imports a screen just to name it in the breadcrumb.
import { collectionModeLabel, dealVenueLabel, DEALS_GATE, DEAL_VENUE_IDS, eventsModeLabel, inventoryModeLabel, LEGACY_EVENT_ROUTES, marketModeLabel, tcgHeading } from './route-meta'
import { useWhatsNewBadge, verNewer } from './changelog-badge'
import { uiSound } from './audio'
import { NotificationBell } from './views/Notifications'
import { Icon, type IconName } from './ui/icons'
import { Button, EmptyState, IconButton, ProgressBar, Tooltip } from './ui/components'
import { ToastStack } from './ui/ToastStack'
import { ReleaseGift } from './views/ReleaseGift'
import { AppUpdateBanner, InstallAppBanner } from './ui/InstallPrompt'
import { trackPageview } from './analytics'

// Route-level code splitting (roadmap 16.0): each screen is its own chunk, so
// the shell, sidebar and day clock paint without waiting on the market, the
// shop, the foil inspector or the pack ceremony. Opening a screen fetches its
// chunk once; revisits are served from the browser cache.
const HomePage = lazy(() => import('./views/Home').then((m) => ({ default: m.HomePage })))
const TownView = lazy(() => import('./views/Town').then((m) => ({ default: m.TownView })))
const ProfileView = lazy(() => import('./views/Profile').then((m) => ({ default: m.ProfileView })))
const CollectionHubView = lazy(() => import('./views/CollectionHub').then((m) => ({ default: m.CollectionHubView })))
const PortfolioView = lazy(() => import('./views/Portfolio').then((m) => ({ default: m.PortfolioView })))
const SetDetailView = lazy(() => import('./views/SetDetail').then((m) => ({ default: m.SetDetailView })))
const MarketHubView = lazy(() => import('./views/MarketHub').then((m) => ({ default: m.MarketHubView })))
const PacksView = lazy(() => import('./views/Packs').then((m) => ({ default: m.PacksView })))
const PackOpeningView = lazy(() => import('./views/PackOpening').then((m) => ({ default: m.PackOpeningView })))
const InventoryHubView = lazy(() => import('./views/InventoryHub').then((m) => ({ default: m.InventoryHubView })))
const SettingsView = lazy(() => import('./views/Settings').then((m) => ({ default: m.SettingsView })))
const AcademyView = lazy(() => import('./views/Academy').then((m) => ({ default: m.AcademyView })))
const AchievementsView = lazy(() => import('./views/Achievements').then((m) => ({ default: m.AchievementsView })))
const PullHistoryView = lazy(() => import('./views/PullHistory').then((m) => ({ default: m.PullHistoryView })))
const GradingView = lazy(() => import('./views/Grading').then((m) => ({ default: m.GradingView })))
const TradeView = lazy(() => import('./views/Trade').then((m) => ({ default: m.TradeView })))
const ForumView = lazy(() => import('./views/Forum').then((m) => ({ default: m.ForumView })))
const DealsView = lazy(() => import('./views/Deals').then((m) => ({ default: m.DealsView })))
const EventsHubView = lazy(() => import('./views/EventsHub').then((m) => ({ default: m.EventsHubView })))
const AdventView = lazy(() => import('./views/Advent').then((m) => ({ default: m.AdventView })))
const PackBattlesView = lazy(() => import('./views/PackBattles').then((m) => ({ default: m.PackBattlesView })))
const TcgView = lazy(() => import('./views/Tcg').then((m) => ({ default: m.TcgView })))
const StreamView = lazy(() => import('./views/Stream').then((m) => ({ default: m.StreamView })))
const ResaleView = lazy(() => import('./views/Resale').then((m) => ({ default: m.ResaleView })))
const ShopView = lazy(() => import('./views/Shop').then((m) => ({ default: m.ShopView })))
const CardDetailModal = lazy(() => import('./views/CardDetail').then((m) => ({ default: m.CardDetailModal })))
const StartingTutorial = lazy(() => import('./views/Tutorial').then((m) => ({ default: m.StartingTutorial })))
const ChangelogModal = lazy(() => import('./views/WhatsNew').then((m) => ({ default: m.ChangelogModal })))
const DevPanelView = lazy(() => import('./views/DevPanel').then((m) => ({ default: m.DevPanelView })))

/** What the content pane shows while a screen's chunk is in flight. */
function ScreenFallback({ label }: { label: string }) {
  return <div className="empty" style={{ minHeight: 240 }}><h1 className="sr-only">{label}</h1><span className="spinner" /> Loading…</div>
}

/** Dev-only inspector. The ternary is folded at build time, so a packaged build
 *  carries no launcher and no inspector chunk. */
const HoloDebugLauncher = import.meta.env.DEV
  ? lazy(() => import('./foil/HoloDebug').then((m) => ({ default: m.HoloDebugLauncher })))
  : null

export type ViewId =
  | 'home' | 'town' | 'profile' | 'collection' | 'portfolio' | 'set' | 'binder' | 'market' | 'packs' | 'opening' | 'inventory' | 'grading' | 'trade' | 'forum'  | 'events' | 'advent' | 'tcg' | 'battles' | 'stream'  | 'resale' | 'shop' | 'deals' | 'settings' | 'pulls-history' | 'achievements' | 'academy' | 'dev'

type UnlockState = { cash: number; collectionValue: number; inventoryValue: number; netWorth: number; progress: { cardsOwned: number; salesCount: number; followers: number; hasShop: boolean; hasResale: boolean } }
type NavEntry = { id: ViewId; label: string; icon: string; section: string; /** When set, the view stays locked (shown as a 🔒 hint row) until the predicate fires. */ locked?: (s: UnlockState) => boolean; hint?: string; /** One sentence of the locked screen's own guidance, shown on the lock row. */ note?: string; /** Tie-break for next-unlock sorting when two goals need the same progress. */ goal?: number }

const NAV: NavEntry[] = [
  { id: 'home', label: 'Home', icon: '◉', section: '' },
  { id: 'town', label: 'Town', icon: 'map', section: 'WORLD' },
  { id: 'profile', label: 'Profile', icon: 'user', section: 'SYSTEM' },
  { id: 'collection', label: 'Collection', icon: '▤', section: 'COLLECT' },
  { id: 'portfolio', label: 'Portfolio', icon: '📈', section: 'COLLECT' },
  // Binders, Set Completion and Wishlist are MODES of the Collection hub now
  // (roadmap 8.0) — four ways of looking at the same cards, one door.
  { id: 'achievements', label: 'Achievements', icon: '🏆', section: '' },
  { id: 'grading', label: 'Grading', icon: '⚖', section: '' },
  { id: 'market', label: 'Market', icon: '⇄', section: 'MARKET' },
  { id: 'packs', label: 'Pack Shop', icon: '📦', section: '' },
  // Auction House and Buylist are MODES of the Market hub now (roadmap 9.0)
  // — three ways of buying and selling a card, one door.
  { id: 'trade', label: 'Trading Post', icon: '🔁', section: '' },
  { id: 'forum', label: 'Community', icon: '🫂', section: '' },
  // One door for seven venues (roadmap 1.0). The gate is the EARLIEST venue
  // gate, so the hub can never open onto an empty shell — unlocking it always
  // unlocks the Pawn Shop with it. The venues' own gates live in DEAL_VENUES
  // and print on the tabs inside.
  { id: 'deals', label: 'Deals', icon: '🏷', section: 'DEALS', locked: (s) => s.progress.salesCount >= DEALS_GATE, hint: `Make ${DEALS_GATE} sales`, goal: DEALS_GATE },
  // One door for the calendar, the convention floor and your own shows
  // (roadmap 10.0). The calendar is the index — it already lists convention
  // weekends and show windows — and the other two are what you attend. The old
  // #/calendar, #/convention and #/shows hashes normalize into it below.
  { id: 'events', label: 'Events', icon: '🎪', section: 'EVENTS' },
  { id: 'advent', label: 'Advent Calendar', icon: '🎄', section: 'EVENTS' },
  // Storage & Auctions is a mode of Inventory now (roadmap 11.0) — one door
  // for the cards and the roof over them. The capacity strip and every saved
  // #/storage link still open that mode.
  { id: 'inventory', label: 'Inventory', icon: '🗃', section: 'BUSINESS' },
  // $500 is the SAVE-UP gate for a shop you do not have yet. Once the lease is
  // signed the door has to stay open: the deposit itself takes you under $500,
  // so a cash-only gate re-locked the shop you had just paid for (and kept
  // charging rent) the moment the money left. `progress.hasShop` is the row the
  // lease writes, and leasing is the only way to get one.
  { id: 'shop', label: 'My Card Shop', icon: '🏪', section: '', locked: (s) => s.progress.hasShop || s.cash >= 500, hint: 'Save $500 · lease $250', note: '$6/day while stocked — fill a case and walk-ins buy.', goal: 500 },
  // Same shape as My Card Shop: $400 is the save-up for a desk you have never
  // used, and the first lot spends it. `progress.hasResale` is set by that
  // purchase, so the tab stays open while the stock it bought is still yours.
  { id: 'resale', label: 'Resale Desk', icon: '💼', section: '', locked: (s) => s.progress.hasResale || s.cash >= 400, hint: 'Save $400', note: 'Sellers leave lots priced under market — buy, then flip the cards.', goal: 400 },
  { id: 'tcg', label: 'TCG', icon: '🃏', section: 'PLAY' },
  { id: 'battles', label: 'Pack Battles', icon: '⚔️', section: '' },
  // Streaming EARNS the followers, so gating Stream behind five of them was a
  // deadlock on a fresh save: the one screen that grows the channel was the one
  // the channel count kept shut. It opens from the start; the default following
  // is what you build on.
  { id: 'stream', label: 'Stream', icon: '📡', section: '' },
  { id: 'academy', label: 'Academy', icon: '🎓', section: 'SYSTEM' },
  { id: 'settings', label: 'Settings', icon: '⚙', section: 'SYSTEM' },
]

// ---------------------------------------------------------------------------
// TCG Life 2.0 primary navigation. Compact destinations replace the long
// sidebar; every existing view stays reachable through the contextual sub-nav
// above the content. Gates still come from NAV (and DEALS' self-gated hub).
// ---------------------------------------------------------------------------
type SubNavItem = {
  id: string
  label: string
  icon: IconName
  hash: string
  view?: ViewId
  param?: string
  aliases?: string[]
  action?: 'whats-new'
}
type PrimaryDef = { id: string; label: string; icon: IconName; route: ViewId; sub: SubNavItem[] }

const PRIMARY_NAV: PrimaryDef[] = [
  { id: 'home', label: 'Home', icon: 'home', route: 'home', sub: [] },
  { id: 'advent', label: 'Advent', icon: 'gift', route: 'advent', sub: [] },
  {
    id: 'town', label: 'Town', icon: 'map', route: 'town',
    sub: [
      { id: 'square', label: 'Town Square', icon: 'map', hash: '#/town', view: 'town' },
      { id: 'card-shop', label: 'Local Card Shop', icon: 'bag', hash: '#/packs', view: 'packs' },
      { id: 'conventions', label: 'Conventions', icon: 'building', hash: '#/events/conventions', view: 'events', param: 'conventions' },
      { id: 'auctions', label: 'Auction House', icon: 'hammer', hash: '#/market/auctions', view: 'market', param: 'auctions' },
      { id: 'storage', label: 'Storage', icon: 'warehouse', hash: '#/inventory/storage', view: 'inventory', param: 'storage' },
    ],
  },
  {
    id: 'collection', label: 'Collection', icon: 'library', route: 'collection',
    sub: [
      { id: 'cards', label: 'Cards', icon: 'grid', hash: '#/collection/cards', view: 'collection', param: 'cards', aliases: ['cards', ''] },
      { id: 'inventory', label: 'Inventory', icon: 'boxes', hash: '#/inventory/cards', view: 'inventory', param: 'cards', aliases: ['cards', ''] },
      { id: 'binders', label: 'Binders', icon: 'book', hash: '#/collection/binders', view: 'collection', param: 'binders' },
      { id: 'sets', label: 'Sets', icon: 'layers', hash: '#/collection/sets', view: 'collection', param: 'sets' },
      { id: 'wishlist', label: 'Wishlist', icon: 'star', hash: '#/collection/wishlist', view: 'collection', param: 'wishlist' },
      { id: 'portfolio', label: 'Portfolio', icon: 'line', hash: '#/portfolio', view: 'portfolio' },
    ],
  },
  {
    id: 'market', label: 'Market', icon: 'store', route: 'packs',
    sub: [
      { id: 'packs', label: 'Pack Shop', icon: 'package', hash: '#/packs', view: 'packs' },
      { id: 'feed', label: 'Marketplace', icon: 'tag', hash: '#/market/feed', view: 'market', param: 'feed', aliases: ['feed', ''] },
      { id: 'auctions', label: 'Auction House', icon: 'hammer', hash: '#/market/auctions', view: 'market', param: 'auctions' },
      { id: 'buylist', label: 'Buylist', icon: 'clipboard', hash: '#/market/buylist', view: 'market', param: 'buylist' },
      { id: 'deals', label: 'Deals', icon: 'handshake', hash: '#/deals', view: 'deals' },
      { id: 'trade', label: 'Trading Post', icon: 'repeat', hash: '#/trade', view: 'trade' },
      { id: 'forum', label: 'Community', icon: 'users', hash: '#/forum', view: 'forum' },
    ],
  },
  {
    id: 'business', label: 'Business', icon: 'briefcase', route: 'shop',
    sub: [
      { id: 'shop', label: 'My Card Shop', icon: 'store', hash: '#/shop', view: 'shop' },
      { id: 'grading', label: 'Grading', icon: 'clipboard', hash: '#/grading', view: 'grading' },
      { id: 'storage', label: 'Storage & Auctions', icon: 'warehouse', hash: '#/inventory/storage', view: 'inventory', param: 'storage' },
      { id: 'resale', label: 'Resale Desk', icon: 'briefcase', hash: '#/resale', view: 'resale' },
      { id: 'stream', label: 'Stream', icon: 'radio', hash: '#/stream', view: 'stream' },
    ],
  },
  {
    id: 'play', label: 'Play', icon: 'gamepad', route: 'tcg',
    sub: [
      { id: 'tcg-battle', label: 'TCG Battle', icon: 'swords', hash: '#/tcg', view: 'tcg', param: 'battle', aliases: ['battle', ''] },
      { id: 'tcg-events', label: 'TCG Events', icon: 'timer', hash: '#/tcg/events', view: 'tcg', param: 'events' },
      { id: 'tcg-tournament', label: 'Tournament', icon: 'trophy', hash: '#/tcg/tournament', view: 'tcg', param: 'tournament' },
      { id: 'pack-battles', label: 'Pack Battles', icon: 'activity', hash: '#/battles', view: 'battles' },
      { id: 'calendar', label: 'Event Calendar', icon: 'calendar', hash: '#/events/calendar', view: 'events', param: 'calendar', aliases: ['calendar', ''] },
      { id: 'advent', label: 'Advent Calendar', icon: 'gift', hash: '#/advent', view: 'advent' },
      { id: 'conventions', label: 'Conventions', icon: 'building', hash: '#/events/conventions', view: 'events', param: 'conventions' },
      { id: 'shows', label: 'Card Shows', icon: 'star', hash: '#/events/shows', view: 'events', param: 'shows' },
    ],
  },
  {
    id: 'profile', label: 'Profile', icon: 'user', route: 'profile',
    sub: [
      { id: 'overview', label: 'Overview', icon: 'user', hash: '#/profile', view: 'profile' },
      { id: 'achievements', label: 'Achievements', icon: 'trophy', hash: '#/achievements', view: 'achievements' },
      { id: 'pulls', label: 'Pull History', icon: 'clock', hash: '#/pulls-history', view: 'pulls-history' },
      { id: 'academy', label: 'Academy', icon: 'academy', hash: '#/academy', view: 'academy' },
      { id: 'settings', label: 'Settings', icon: 'settings', hash: '#/settings', view: 'settings' },
      { id: 'whats-new', label: "What's New", icon: 'sparkles', hash: '', action: 'whats-new' },
    ],
  },
]

const PRIMARY_OF: Record<ViewId, string> = {
  home: 'home', town: 'town',
  collection: 'collection', portfolio: 'collection', set: 'collection', binder: 'collection',
  market: 'market', deals: 'market', trade: 'market', forum: 'market', packs: 'market', opening: 'market',
  inventory: 'collection', grading: 'business', shop: 'business', resale: 'business', stream: 'business',
  tcg: 'play', battles: 'play', events: 'play', advent: 'advent',
  profile: 'profile', settings: 'profile', 'pulls-history': 'profile', achievements: 'profile', academy: 'profile',
  dev: 'dev',
}

/**
 * The in-game day clock (top right): DAY n with a progress bar filling toward
 * the next day. A game day is 2 real hours by default (rent, wear, disasters
 * and save snapshots all roll at the same UTC boundaries — every even hour),
 * so the bar shows how close the next daily roll is. It recomputes twice a
 * second from the wall clock rather than polling the server.
 */
const ROLL_ICON: Record<string, IconName> = {
  rent: 'store',
  mortgage: 'home',
  payroll: 'users',
  insurance: 'clipboard',
  lockers: 'warehouse',
  vault: 'lock',
  interest: 'banknote',
  snapshot: 'disc',
  wear: 'card',
  disaster: 'alert',
}

function DayClock({ day }: { day?: { number: number; progress: number; resetsAt: string; lengthHours: 2 | 12 | 24; skipFee?: number; offsetMs?: number } }) {
  const [, setTick] = useState(0)
  const [hover, setHover] = useState(false)
  const [today, setToday] = useState<TodayResponse | null>(null)
  const [skipping, setSkipping] = useState(false)
  const cash = useStore((s) => s.state?.cash ?? 0)
  const refreshState = useStore((s) => s.refreshState)
  const toast = useStore((s) => s.toast)
  const hoverT = useRef<number | undefined>(undefined)
  const lastRollRefresh = useRef(0)
  // The countdown is derived from the wall clock, so it has to be re-rendered by
  // a clock this component owns. It used to be a 15s setInterval, which froze
  // whenever the window was not the focused one: Chromium throttles timers in a
  // background or occluded window, so the bar and the countdown sat still until
  // a hover happened to re-render them. rAF runs whenever the window is really
  // on screen, and the wake listeners catch the moment it comes back.
  useEffect(() => {
    let raf = 0
    let last = 0
    const loop = (t: number) => {
      if (t - last >= 500) { last = t; setTick((x) => x + 1) }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    // A slow interval behind rAF: in a window Chromium has fully throttled the
    // frame loop, this still moves the countdown about once a minute.
    const slow = setInterval(() => setTick((x) => x + 1), 15_000)
    const wake = () => setTick((x) => x + 1)
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(slow)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [])
  // As soon as the boundary passes, ask the server for the new day instead of
  // leaving yesterday's number up until the next poll.
  useEffect(() => {
    if (!day) return
    if (new Date(day.resetsAt).getTime() > Date.now()) return
    if (Date.now() - lastRollRefresh.current < 20_000) return
    lastRollRefresh.current = Date.now()
    void refreshState()
  })
  // Fresh rolls on every hover-open — checkboxes stay honest even across midnight.
  useEffect(() => {
    if (hover) api.today().then(setToday).catch(() => {})
  }, [hover])
  if (!day) return null
  // Recompute progress locally from resetsAt so the bar moves between polls.
  const remaining = Math.max(0, new Date(day.resetsAt).getTime() - Date.now())
  const progress = Math.min(1, Math.max(0, 1 - remaining / gameDayMsFor(day.lengthHours ?? 2)))
  const hoursLeft = Math.floor(remaining / 3_600_000)
  const minsLeft = Math.floor((remaining % 3_600_000) / 60_000)
  // Final hour: the chip turns into a countdown so rent/wear/snapshot/disaster never land unseen.
  const urgent = remaining <= 10 * 60_000
  const finalHour = remaining <= 3_600_000
  const cls = finalHour ? (urgent ? 'hud-dayclock urgent' : 'hud-dayclock finalhour') : 'hud-dayclock'
  const countdown = `${Math.floor(remaining / 60_000)}:${String(Math.floor((remaining % 60_000) / 1_000)).padStart(2, '0')}`
  // Game date and time: the save's shifted clock, beside the day number.
  const clockTime = new Date(Date.now() + (day.offsetMs ?? 0)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const rolls = today?.rolls ?? []
  const knownOut = rolls.reduce((a, r) => a + (r.amount ?? 0), 0)
  // The day pass: a ticket priced by the wait it buys (a sixth of the old 12-hour
  // ticket on a 2-hour day). The board it opens is paid for
  // only if used — a deal claimed on a skipped day pays its own resale margin on
  // top, which the deal rows carry as `surcharge`. It buys the rollovers, not the
  // rolls: rent, payroll, the deals board and the price tick land exactly as they
  // would at a real boundary.
  const skipFee = day.skipFee ?? 0
  const canSkip = skipFee > 0 && cash >= skipFee
  const skipDay = async () => {
    if (skipping) return
    setSkipping(true)
    try {
      const r = await api.skipDay()
      await refreshState()
      toast(r.message, 'good')
      setHover(false)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The calendar would not turn', 'bad')
    } finally {
      setSkipping(false)
    }
  }
  const daily = rolls.filter((r) => r.cadence === 'daily')
  const weekly = rolls.filter((r) => r.cadence === 'weekly')
  return (
    <div
      className={cls}
      tabIndex={0}
      role="group"
      aria-label="Game day and time — press Enter for today's rolls"
      onMouseEnter={() => { window.clearTimeout(hoverT.current); setHover(true) }}
      onMouseLeave={() => { hoverT.current = window.setTimeout(() => setHover(false), 250) }}
      onFocus={() => { window.clearTimeout(hoverT.current); setHover(true) }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(false) }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { setHover(false); return }
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setHover((v) => !v) }
      }}
      title="Game day and time — hover for today's rolls"
    >
      <span className="hud-day-icon" aria-hidden><Icon name="calendar" size={15} /></span>
      <span className="hud-day-main">
        <span className="lbl">{finalHour ? 'Rolls in' : 'Game day'}</span>
        <b>{finalHour ? countdown : day.number}</b>
      </span>
      <span className="hud-day-time">{clockTime}</span>
      <div className="daybar" role="progressbar" aria-label="Progress to the next game day" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
        <div className="dayfill" style={{ width: `${progress * 100}%` }} />
      </div>
      {hover && (
        <div className="daydrop" onClick={(e) => e.stopPropagation()}>
          <div className="daydrop-head">
            <b className="small">Today — game day {day.number}</b>
            <span className="small faint">{finalHour ? `${countdown} to the rolls` : `~${hoursLeft}h ${minsLeft}m to the rolls`}</span>
          </div>
          {today == null && <div className="faint small" style={{ padding: '6px 0' }}>loading today's rolls…</div>}
          {daily.map((r) => <DayRollRow key={r.kind} r={r} />)}
          {weekly.length > 0 && (
            <>
              <div className="small faint" style={{ margin: '6px 0 2px', letterSpacing: '0.08em' }}>WEEKLY</div>
              {weekly.map((r) => <DayRollRow key={r.kind} r={r} />)}
            </>
          )}
          {knownOut > 0 && (
            <div className="small faint" style={{ borderTop: '1px solid var(--border)', marginTop: 6, paddingTop: 6 }}>
              known out <b style={{ color: 'var(--red, #e0644d)' }}>-{fmtUsd(knownOut)}</b> at the next 00:00/12:00 UTC boundary
            </div>
          )}
          {skipFee > 0 && (
            <div style={{ borderTop: '1px solid var(--border)', marginTop: 6, paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'flex-start' }}>
              <button
                className="primary small"
                disabled={!canSkip || skipping}
                title={canSkip
                  ? `Skip the wait: ${fmtUsd(skipFee)} turns the calendar to the next day now. A deal claimed on the skipped day pays its own resale margin, so the board is paid for only when you use it.`
                  : `A day pass costs ${fmtUsd(skipFee)} — the drawer holds ${fmtUsd(cash)}`}
                onClick={skipDay}
              >
                {skipping ? 'Turning the calendar…' : `Skip to the next day · ${fmtUsd(skipFee)}`}
              </button>
              <span className="faint small">
                {canSkip
                  ? 'deals claimed that day pay their resale margin · rent, payroll, deals and prices roll now'
                  : `needs ${fmtUsd(skipFee)} in cash`}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** One row of the day-clock hover dropdown — icon, label, fired/amount state. */
function DayRollRow({ r }: { r: TodayRoll }) {
  const fired = r.firedKey === '1'
  return (
    <div className="row" style={{ gap: 8, padding: '4px 0', borderTop: '1px solid var(--border)', opacity: fired ? 0.55 : 1, alignItems: 'center' }}>
      <span style={{ width: 16, display: 'grid', placeItems: 'center', color: 'var(--text-faint)' }}><Icon name={fired ? 'check-circle' : ROLL_ICON[r.kind] ?? 'sparkles'} size={13} /></span>
      <span className="small" style={{ flex: 1, minWidth: 0, textDecoration: fired ? 'line-through' : undefined, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.label}</span>
      <span className="small" style={{ whiteSpace: 'nowrap', color: r.amount && r.amount > 0 && !fired ? 'var(--red, #e0644d)' : undefined }}>
        {fired ? 'done' : r.amount != null && r.amount > 0 ? `-${fmtUsd(r.amount)}` : r.cadence === 'weekly' ? 'weekly' : 'next boundary'}
      </span>
    </div>
  )
}

/** Current progress toward a goal — powers the (cur/goal) quest-counter in hint rows. */
function goalProgress(n: NavEntry, s: UnlockState): { cur: number; goal: number } {
  if (n.id === 'shop' || n.id === 'resale') return { cur: Math.floor(s.cash), goal: n.goal! }
  if (n.id === 'stream') return { cur: s.progress.followers, goal: n.goal! }
  return { cur: s.progress.salesCount, goal: n.goal! }
}

/**
 * Requirements page shown when a locked view is opened. Deals keeps its own
 * hub gate; every other gated screen lands here instead of bouncing to Home,
 * so the URL, the content and the menu agree. The wording follows the NAV entry,
 * which means a future gated view gets the same page without another branch.
 */
function LockedViewGate({ entry, snap }: { entry: NavEntry; snap: UnlockState }) {
  const isCash = entry.id === 'shop' || entry.id === 'resale'
  // Cash gates show the exact balance (cents included); the sub-nav counter
  // stays whole-dollar. A future gated view falls back to sales progress.
  const prog = isCash ? { cur: Math.max(0, snap.cash), goal: entry.goal ?? 0 } : goalProgress(entry, snap)
  const remaining = Math.max(0, prog.goal - prog.cur)
  const unit = isCash ? 'cash' : prog.goal === 1 ? 'sale' : 'sales'
  const goalText = isCash ? fmtUsd(prog.goal) : String(prog.goal)
  const curText = isCash ? fmtUsd(prog.cur) : String(prog.cur)
  const title = `${entry.label} opens at ${goalText} ${unit}`
  const text =
    entry.id === 'shop'
      ? `You have ${fmtUsd(snap.cash)} cash. ${fmtUsd(remaining)} more unlocks My Card Shop. Leases start at a ${fmtUsd(250)} deposit (${fmtUsd(6)}/day while stocked), and the door stays open once you sign.`
      : entry.id === 'resale'
        ? `You have ${fmtUsd(snap.cash)} cash. ${fmtUsd(remaining)} more unlocks the Resale Desk. Once you buy your first lot, the desk stays open even after the cash leaves.`
        : `You've made ${prog.cur} of ${prog.goal} sales. ${remaining} more ${remaining === 1 ? 'sale' : 'sales'} unlocks it — every path counts: the Market, the Buylist, the Trading Post, your shop cases.`
  return (
    <div className="dh gate-page">
      <h1 className="sr-only">{entry.label}</h1>
      <div className="dh-bar">
        <div className="dh-bar-intro">
          <span className="dh-kicker"><Icon name="lock" size={13} /> {entry.label}</span>
          <span className="dh-summary">Locked</span>
        </div>
      </div>
      <div className="dh-locked">
        <EmptyState
          icon="lock"
          title={title}
          text={text}
          action={
            <Button variant="primary" iconRight="arrow-right" onClick={() => { window.location.hash = '#/home' }}>
              Back to Home
            </Button>
          }
        />
      </div>
      <div className="dh-next">
        <span className="dh-next-ico"><Icon name={isCash ? 'wallet' : 'handshake'} size={14} /></span>
        <span className="dh-next-text">
          Requirement: <b>{entry.hint ?? `${prog.goal} ${unit}`}</b>
          {entry.note ? <> — {entry.note}</> : null}
        </span>
        <ProgressBar value={prog.cur} max={prog.goal} label={`Progress to ${entry.label}`} />
        <span className="dh-next-count">{curText}/{goalText}</span>
      </div>
    </div>
  )
}

const themeLabel = (t: (typeof THEMES)[number]['id']) => THEMES.find((x) => x.id === t)?.label ?? 'Midnight'

/** Cycles the chrome palettes in picker order. Persisted in localStorage; the
 *  store applies data-theme to <html> so the first paint is already right. */
function ThemeToggle() {
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)
  const idx = Math.max(0, THEMES.findIndex((t) => t.id === theme))
  const next = THEMES[(idx + 1) % THEMES.length]
  return (
    <button
      type="button"
      className="theme-toggle hud-icon-btn"
      title={`${themeLabel(theme)} — click for ${next.label} (${next.blurb})`}
      aria-label={`Theme: ${themeLabel(theme)}. Switch to ${next.label}`}
      onClick={() => setTheme(next.id)}
    >
      <Icon name={isLightTheme(theme) ? 'sun' : 'moon'} size={18} />
    </button>
  )
}

function SoundToggle() {
  const soundOn = useStore((s) => s.soundOn)
  const setSoundOn = useStore((s) => s.setSoundOn)
  return (
    <button
      type="button"
      className="sound-toggle hud-icon-btn"
      title={soundOn ? 'Sound on — click to mute' : 'Sound off — click to unmute'}
      aria-label={soundOn ? 'Mute sound' : 'Unmute sound'}
      aria-pressed={soundOn}
      onClick={() => { const next = !soundOn; setSoundOn(next); if (next) uiSound('good') }}
    >
      <Icon name={soundOn ? 'volume-2' : 'volume-x'} size={18} />
    </button>
  )
}

export default function App() {
  const { state, refreshState, toasts, dismissToast, detailCardId, toast } = useStore()
  const [whatsNewCount, refreshWhatsNew] = useWhatsNewBadge()
  const mainRef = useRef<HTMLElement | null>(null)
  const [showChangelog, setShowChangelog] = useState(false)
  // A newer build opens What's New by itself once this save is past the
  // release-gift check. The desktop updater already does this with justUpdated;
  // the hosted site and phone apps have no updater marker, so compare versions.
  const [unseenChangelog, setUnseenChangelog] = useState(false)
  // The 1.0 thank-you pop-up checks the save on startup. StartingTutorial and
  // the update prompt wait until it is done, and while it is open.
  const [releaseGift, setReleaseGift] = useState<{ checked: boolean; open: boolean }>({ checked: false, open: false })
  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  const [updateBusy, setUpdateBusy] = useState(false)
  // Dismissing is per version: "Later" on 0.77.68 must not hide 0.78.0.
  const [updateDismissed, setUpdateDismissed] = useState<string | null>(null)
  const [immersive, setImmersive] = useState(false)
  const [adventReady, setAdventReady] = useState(0)

  // During December, show a badge on the Advent tab while doors are waiting.
  useEffect(() => {
    if (new Date().getMonth() !== 11) return
    let live = true
    const load = () => {
      api.advent()
        .then((s) => { if (live) setAdventReady(s.doors.filter((d) => d.unlocked && !d.claimed).length) })
        .catch(() => {})
    }
    load()
    const t = window.setInterval(load, 60_000)
    const onChanged = () => load()
    window.addEventListener('tcglife:advent-changed', onChanged)
    return () => {
      live = false
      window.clearInterval(t)
      window.removeEventListener('tcglife:advent-changed', onChanged)
    }
  }, [])

  // Routing: hash-first (#/view), with path-fallback for packaged mode where
  // the server SPA-serves deep links like /buylist. Path mode re-render comes
  // from popstate; the render is derived, so a plain reload also works.
  const basePath = import.meta.env.BASE_URL
  const pathRoute = window.location.pathname.startsWith(basePath)
    ? window.location.pathname.slice(basePath.length)
    : window.location.pathname.replace(/^\//, '')
  const hash = window.location.hash.replace('#/', '') || pathRoute
  const [rawRoute, rawParam] = hash.split('/') as [string, string?]
  // The seven venues used to be routes of their own, and the feed still
  // carries hrefs pointing at them — 200 rows in an existing save say #/live
  // alone. Old links normalize into the hub rather than falling through to
  // "page not found — headed home".
  const legacyVenue = DEAL_VENUE_IDS.includes(rawRoute)
  // The same treatment for the four COLLECT screens: Binders, Set Completion
  // and Wishlist are modes of the Collection hub now (roadmap 8.0), and the
  // Home dashboard plus the set browser still write those old hashes.
  const legacyCollect = rawRoute === 'binders' || rawRoute === 'sets' || rawRoute === 'wishlist'
  // Auction House and Buylist are modes of the Market hub now (roadmap 9.0).
  const legacyMarket = rawRoute === 'auctions' || rawRoute === 'buylist'
  // Same treatment for EVENTS (roadmap 10.0): calendar rows, the Home
  // dashboard and server-written feed items still link #/convention, #/shows
  // and #/calendar, so those map onto hub modes rather than bouncing home.
  const legacyEvents = LEGACY_EVENT_ROUTES[rawRoute]
  // Storage & Auctions was its own door before roadmap 11.0. The capacity
  // strip and old bookmarks still write #/storage, so it lands on the
  // Inventory hub's storage mode instead of bouncing home.
  const legacyStorage = rawRoute === 'storage'
  // TCG used to be two tabs inside Pack Battles. Old deep links and saved
  // activity hrefs open the new top-level TCG screen instead.
  const legacyTcg = rawRoute === 'battles' && (rawParam === 'tcg' || rawParam === 'tcg-tournament')
  const route = legacyVenue ? 'deals' : legacyCollect ? 'collection' : legacyMarket ? 'market' : legacyEvents ? 'events' : legacyStorage ? 'inventory' : legacyTcg ? 'tcg' : rawRoute
  const routeParam = legacyVenue || legacyCollect || legacyMarket ? rawRoute : legacyEvents ?? (legacyStorage ? 'storage' : legacyTcg ? (rawParam === 'tcg-tournament' ? 'tournament' : undefined) : rawParam)
  const view = (route || 'home') as ViewId
  const routeKey = `${view}:${routeParam ?? ''}`
  const prevRoute = useRef(routeKey)

  // Move focus to the new screen and reset its scroll position so keyboard and
  // screen-reader users land at the top of each route instead of on the old link.
  useEffect(() => {
    if (prevRoute.current === routeKey) return
    prevRoute.current = routeKey
    const main = mainRef.current
    if (!main) return
    main.scrollTop = 0
    main.focus({ preventScroll: true })
  }, [routeKey])

  useEffect(() => {
    if (!legacyTcg) return
    const next = rawParam === 'tcg-tournament' ? '#/tcg/tournament' : '#/tcg'
    if (window.location.hash !== next) window.history.replaceState(null, '', next)
  }, [legacyTcg, rawParam])

  useEffect(() => {
    refreshState()
    const t = setInterval(refreshState, 15000)
    return () => clearInterval(t)
  }, [])

  // Update checks: once at launch and then every half hour, so a release
  // published while the game is open still finds the player. A just-installed
  // version opens What's New straight away; a newer build — from the GitHub
  // release page, or a setup in Downloads — gets the offer. The marker is
  // cleared only after we have acted on it, so a failed hand-off cannot make
  // the changelog pop up on every reload.
  useEffect(() => {
    let alive = true
    api.changelogSeen()
      .then((seen) => {
        if (!alive) return
        const unseen = seen.seen ? verNewer(seen.current, seen.seen) : seen.veteran
        if (unseen) setUnseenChangelog(true)
      })
      .catch(() => { /* offline or the save is still starting */ })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (!unseenChangelog || !releaseGift.checked || releaseGift.open) return
    setUnseenChangelog(false)
    if (!showChangelog) setShowChangelog(true)
  }, [unseenChangelog, releaseGift.checked, releaseGift.open, showChangelog])

  useEffect(() => {
    let alive = true
    const check = () => {
      api.updateCheck().then((u) => {
        if (!alive) return
        if (u.justUpdated) {
          setShowChangelog(true)
          api.updateSeen().catch(() => {})
        } else if (u.available) {
          setUpdate(u)
        } else {
          setUpdate(null)
        }
      }).catch(() => { /* offline — keep what we already knew */ })
    }
    check()
    const t = setInterval(check, 30 * 60_000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const applyUpdate = async () => {
    if (!update?.version || updateBusy) return
    setUpdateBusy(true)
    try {
      const r = await api.updateApply(update.version)
      if (!r.ok) throw new Error(r.error || 'Update failed')
      toast(`Installing v${r.version ?? update.version} — the game will reopen when it is ready.`, 'good')
    } catch (err) {
      setUpdateBusy(false)
      toast(`Update failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'bad')
    }
  }

  // A portable copy cannot install over itself, so its offer opens the release
  // page and lets the player unzip the new build where they keep the game.
  const openRelease = async () => {
    try {
      const r = await api.updateOpenRelease(update?.pageUrl)
      toast(`Opened ${r.url ?? 'the release page'} — download the new build there.`, 'info')
    } catch {
      toast('Could not open the release page — github.com/IcySilver23/tcggame/releases', 'bad')
    }
  }

  useEffect(() => {
    const onNav = () => useStore.setState((s) => ({ ...s }))
    window.addEventListener('hashchange', onNav)
    window.addEventListener('popstate', onNav)
    return () => {
      window.removeEventListener('hashchange', onNav)
      window.removeEventListener('popstate', onNav)
    }
  }, [])

  // Unlock toasts: when a previously-locked view becomes reachable, celebrate
  // it once. The first pass seeds the baseline silently (a veteran save that
  // loads already-unlocked stays quiet); only live transitions toast.
  const unlockedSeen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!state?.progress) return
    const snap = { cash: state.cash, collectionValue: state.collectionValue, inventoryValue: state.inventoryValue, netWorth: state.netWorth, progress: state.progress }
    const nowOpen = new Set(NAV.filter((n) => n.locked && n.locked(snap)).map((n) => n.id))
    const allLockedIds = NAV.filter((n) => n.locked).map((n) => n.id)
    if (unlockedSeen.current === null) {
      unlockedSeen.current = new Set(allLockedIds.filter((id) => nowOpen.has(id)))
      return
    }
    for (const id of allLockedIds) {
      if (nowOpen.has(id) && !unlockedSeen.current.has(id)) {
        unlockedSeen.current.add(id)
        const entry = NAV.find((n) => n.id === id)
        toast(`Unlocked: ${entry?.label ?? id}`, 'good')
      }
    }
  }, [state?.cash, state?.collectionValue, state?.inventoryValue, state?.netWorth, state?.progress])

  const nav = (id: ViewId) => {
    // Locked views open their own requirements page (see LockedViewGate), so
    // the door is never a dead end and the address always matches the screen.
    window.location.hash = `#/${id}`
  }

  // Unknown views (stale bookmarks, typos) bounce home — previously they
  // rendered a blank main with no explanation.
  const activeEntry = NAV.find((n) => n.id === view)
  // 'set' and 'binder' are param routes (not nav entries) — only known with a param.
  // 'opening' and 'pulls-history' are hidden ceremony-adjacent views (deep-linked
  // from the Pack Shop and the ceremony summary) — known without a nav entry.
  const knownView = !!activeEntry || view === 'home' || view === 'opening' || view === 'pulls-history' || view === 'dev' || ((view === 'set' || view === 'binder') && !!routeParam)
  const snap: UnlockState | null = state?.progress
    ? { cash: state.cash, collectionValue: state.collectionValue, inventoryValue: state.inventoryValue, netWorth: state.netWorth, progress: state.progress }
    : null
  // Deals keeps its own hub gate (tabs, venue rungs). Every other gated view
  // shows its requirements page in place rather than redirecting home.
  const viewGated = !!activeEntry?.locked && view !== 'deals' && !!snap && !activeEntry.locked(snap)
  const needsParam = (view === 'set' || view === 'binder') && !routeParam
  const unknownView = !knownView
  useEffect(() => {
    if (unknownView) { toast(needsParam ? 'Pick a set or binder first' : `Page "${view}" not found — headed home`, 'bad'); window.location.hash = '#/home' }
  }, [unknownView, view, needsParam])

  // Immersive gameplay is available on the battle, pack-battle and pack-opening
  // screens. Leaving those screens (or pressing Escape) restores the shell.
  const gameplayView = view === 'tcg' || view === 'battles' || view === 'opening'
  useEffect(() => { if (!gameplayView && immersive) setImmersive(false) }, [gameplayView, immersive])
  useEffect(() => {
    if (!immersive) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setImmersive(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [immersive])

  const activePrimary = unknownView
    ? 'home'
    : view === 'dev'
      ? 'dev'
      : view === 'inventory' && routeParam === 'storage'
        ? 'business'
        : PRIMARY_OF[view] ?? 'home'
  const activePrimaryDef = view === 'dev'
    ? { id: 'dev', label: 'Dev', icon: 'settings' as IconName, route: 'dev' as ViewId, sub: [] }
    : PRIMARY_NAV.find((p) => p.id === activePrimary) ?? PRIMARY_NAV[0]
  const badgeFor = (id: string) => {
    if (id === 'advent') return adventReady
    if (id === 'business') return (state?.counters?.authVerdicts ?? 0) + (state?.counters?.gradingReady ?? 0)
    if (id === 'profile') return state?.academyReady ?? 0
    return 0
  }
  const isSubActive = (item: SubNavItem) => {
    if (!item.view || view !== item.view) return false
    if (item.param === undefined) return true
    return (item.aliases ?? [item.param]).includes((routeParam ?? '').split('?')[0])
  }
  const activeSub = activePrimaryDef.sub.find((item) => isSubActive(item))
  const consolidateHubNav = view === 'collection' || view === 'market'
  const goSub = (item: SubNavItem) => {
    if (item.action === 'whats-new') { setShowChangelog(true); return }
    if (item.hash) window.location.hash = item.hash
  }

  const currentLabel =
    view === 'dev' ? 'Dev panel'
    : view === 'set' ? 'Set Detail'
    : view === 'binder' ? 'Binder'
    : view === 'pulls-history' ? 'Pull History'
    : view === 'opening' ? 'Pack Opening'
    : view === 'inventory' ? inventoryModeLabel((routeParam ?? '').split('?')[0]) ?? 'Inventory'
    : view === 'deals' ? dealVenueLabel(routeParam) ?? 'Deals'
    : view === 'collection' ? collectionModeLabel(routeParam) ?? 'Collection'
    : view === 'market' ? marketModeLabel(routeParam) ?? 'Market'
    : view === 'events' ? eventsModeLabel(routeParam) ?? 'Events'
    : view === 'tcg' ? tcgHeading(routeParam)
    : NAV.find((n) => n.id === view)?.label ?? 'TCG Life'

  useEffect(() => {
    document.title = view === 'dev'
      ? 'Dev panel · TCG Life'
      : view === 'home' && !routeParam
        ? 'TCG Life — Collector life sim'
        : `${currentLabel} · TCG Life`
    trackPageview()
  }, [routeKey, view, routeParam, currentLabel])

  return (
    <div className={`app app-v2${immersive ? ' is-immersive' : ''}${consolidateHubNav ? ' is-hub-consolidated' : ''}`}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <div className="sr-only" aria-live="polite" aria-atomic="true">{currentLabel}</div>
      {HoloDebugLauncher && <Suspense fallback={null}><HoloDebugLauncher /></Suspense>}

      {/* Compact primary rail — tooltips on hover. */}
      <aside className="app-rail" aria-label="Primary navigation">
        <Tooltip label="TCG Life — Home" side="right">
          <button type="button" className="rail-brand" onClick={() => nav('home')} aria-label="TCG Life home">
            <span className="brand-mark" aria-hidden><Icon name="layers" size={20} /></span>
          </button>
        </Tooltip>
        <nav className="rail-list">
          {PRIMARY_NAV.map((p) => {
            const badge = badgeFor(p.id)
            return (
              <Tooltip key={p.id} label={p.label} side="right">
                <button
                  type="button"
                  className={`rail-btn${activePrimary === p.id ? ' is-active' : ''}${p.id === 'advent' ? ' is-festive' : ''}`}
                  onClick={() => nav(p.route)}
                  aria-current={activePrimary === p.id ? 'page' : undefined}
                >
                  <Icon name={p.icon} size={20} />
                  <span>{p.label}</span>
                  {badge > 0 && <span className="rail-badge">{badge > 9 ? '9+' : badge}</span>}
                </button>
              </Tooltip>
            )
          })}
        </nav>
        <div className="rail-foot">
          <Tooltip label="Collector's Academy" side="right">
            <button
              type="button"
              className={`rail-btn${view === 'academy' ? ' is-active' : ''}`}
              onClick={() => nav('academy')}
              aria-label="Collector's Academy"
            >
              <Icon name="academy" size={18} />
              <span>Academy</span>
              {(state?.academyReady ?? 0) > 0 && <span className="rail-badge">{(state?.academyReady ?? 0) > 9 ? '9+' : state?.academyReady}</span>}
            </button>
          </Tooltip>
          <Tooltip label="Settings" side="right">
            <button
              type="button"
              className={`rail-btn${view === 'settings' ? ' is-active' : ''}`}
              onClick={() => nav('settings')}
              aria-label="Settings"
            >
              <Icon name="settings" size={18} />
              <span>Settings</span>
            </button>
          </Tooltip>
          <Tooltip label="What's New" side="right">
            <button type="button" className="rail-btn" onClick={() => setShowChangelog(true)} aria-label="What's New">
              <Icon name="sparkles" size={18} />
              <span>News</span>
              {whatsNewCount > 0 && <span className="rail-badge">{whatsNewCount > 9 ? '9+' : whatsNewCount}</span>}
            </button>
          </Tooltip>
        </div>
      </aside>

      <div className="main">
        <header className="app-hud">
          <div className="hud-crumbs">
            <span className="hud-crumb-root">{activePrimaryDef.label}</span>
            <Icon name="chevron-right" size={13} />
            <span className="hud-crumb">{currentLabel}</span>
          </div>
          <div className="hud-stats">
            <div className="hud-stat hud-cash" title="Cash on hand">
              <Icon name="wallet" size={15} />
              <span className="lbl">Cash</span>
              <b>{fmtUsd(state?.cash)}</b>
            </div>
            <div className="hud-stat hud-nw" title="Net worth">
              <Icon name="trending" size={15} />
              <span className="lbl">Net worth</span>
              <b>{fmtUsd(state?.netWorth)}</b>
            </div>
            <DayClock day={state?.day} />
            <div className="hud-actions">
              {gameplayView && (
                <IconButton
                  icon={immersive ? 'minimize' : 'maximize'}
                  label={immersive ? 'Exit immersive view' : 'Immersive view'}
                  active={immersive}
                  onClick={() => setImmersive((v) => !v)}
                />
              )}
              <SoundToggle />
              <ThemeToggle />
              <NotificationBell />
              <IconButton icon="settings" label="Settings" active={view === 'settings'} onClick={() => nav('settings')} />
              <button type="button" className="hud-avatar" onClick={() => nav('profile')} title="Profile" aria-label="Profile">
                <Icon name="user" size={16} />
              </button>
            </div>
          </div>
        </header>

        {!immersive && <InstallAppBanner />}
        {!immersive && <AppUpdateBanner />}

        {!immersive && activePrimaryDef.sub.length > 0 && (
          <nav className="app-subnav" aria-label={`${activePrimaryDef.label} sections`}>
            <span className="subnav-label">{activePrimaryDef.label}</span>
            <label className="subnav-select-wrap">
              <span className="sr-only">{activePrimaryDef.label} section</span>
              <select
                className="subnav-select"
                value={activeSub?.id ?? activePrimaryDef.sub[0]?.id ?? ''}
                onChange={(e) => {
                  const item = activePrimaryDef.sub.find((s) => s.id === e.target.value)
                  if (item) goSub(item)
                }}
              >
                {activePrimaryDef.sub.map((item) => {
                  const entry = item.view ? NAV.find((n) => n.id === item.view) : undefined
                  const subLocked = !!(entry?.locked && snap && !entry.locked(snap))
                  return <option key={item.id} value={item.id}>{item.label}{subLocked ? ' (locked)' : ''}</option>
                })}
              </select>
            </label>
            {activePrimaryDef.sub.map((item) => {
              const entry = item.view ? NAV.find((n) => n.id === item.view) : undefined
              const subLocked = !!(entry?.locked && snap && !entry.locked(snap))
              const active = isSubActive(item)
              const prog = subLocked && entry && snap ? goalProgress(entry, snap) : null
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`subnav-item${active ? ' is-active' : ''}${subLocked ? ' is-locked' : ''}`}
                  title={subLocked && entry ? `${item.label} — ${entry.hint ?? 'keep playing'}${entry.note ? `. ${entry.note}` : ''}` : item.label}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => goSub(item)}
                >
                  <Icon name={subLocked ? 'lock' : item.icon} size={14} />
                  <span>{item.label}</span>
                  {prog && <span className="subnav-progress">{prog.cur}/{prog.goal}</span>}
                </button>
              )
            })}
          </nav>
        )}

        {state?.sync.running && (
          <div className="syncbar">
            <span className="spinner" />
            <span>
              Syncing real card database — {state.sync.cardCount.toLocaleString()} cards
              {state.sync.currentSet ? ` · ${state.sync.currentSet}` : ''}
            </span>
            <div className="bar">
              <div className="fill" style={{ width: state.sync.setsTotal ? `${(state.sync.setsDone / state.sync.setsTotal) * 100}%` : '10%' }} />
            </div>
            <span>{state.sync.setsTotal ? `${state.sync.setsDone}/${state.sync.setsTotal} sets` : 'starting…'}</span>
          </div>
        )}

        <main id="main-content" ref={mainRef} tabIndex={-1} className="content">
          {/* Keyed screen: each route fades in as its own scene. */}
          <div className="screen" key={`${view}:${routeParam ?? ''}`}>
          <Suspense fallback={<ScreenFallback label={currentLabel} />}>
          {unknownView ? <HomePage /> : !snap && activeEntry?.locked ? <ScreenFallback label={currentLabel} /> : viewGated && activeEntry && snap ? <LockedViewGate entry={activeEntry} snap={snap} /> : (
            <>
              {view === 'home' && <HomePage />}
              {view === 'town' && <TownView />}
              {view === 'profile' && <ProfileView onOpenChangelog={() => setShowChangelog(true)} whatsNewCount={whatsNewCount} />}
              {view === 'collection' && <CollectionHubView mode={routeParam} />}
              {view === 'portfolio' && <PortfolioView />}
              {view === 'achievements' && <AchievementsView />}
              {view === 'set' && routeParam && <SetDetailView setId={routeParam} />}
              {view === 'market' && <MarketHubView mode={routeParam} />}
              {view === 'packs' && <PacksView />}
              {view === 'opening' && <PackOpeningView />}
              {view === 'inventory' && <InventoryHubView mode={routeParam} />}
              {view === 'grading' && <GradingView />}
              {view === 'trade' && <TradeView />}
              {view === 'forum' && <ForumView />}
              {view === 'deals' && <DealsView venue={routeParam} />}
              {view === 'events' && <EventsHubView mode={routeParam} />}
              {view === 'advent' && <AdventView />}
              {view === 'tcg' && <TcgView initialTab={routeParam === 'tournament' ? 'tournament' : routeParam === 'events' ? 'events' : 'battle'} />}
              {view === 'battles' && <PackBattlesView initialTab={routeParam === 'tournament' ? 'tournament' : undefined} />}
              {view === 'stream' && <StreamView />}
              {view === 'resale' && <ResaleView />}
              {view === 'shop' && <ShopView />}
              {view === 'settings' && <SettingsView />}
              {view === 'academy' && <AcademyView />}
              {view === 'pulls-history' && <PullHistoryView />}
              {view === 'dev' && <DevPanelView />}
            </>
          )}
          </Suspense>
          </div>
        </main>
      </div>

      {!immersive && (
        <nav className="app-bottom-nav" aria-label="Primary navigation">
          {PRIMARY_NAV.map((p) => {
            const badge = badgeFor(p.id)
            return (
              <button
                key={p.id}
                type="button"
                className={`bottom-item${activePrimary === p.id ? ' is-active' : ''}${p.id === 'advent' ? ' is-festive' : ''}`}
                onClick={() => nav(p.route)}
                aria-current={activePrimary === p.id ? 'page' : undefined}
                aria-label={p.label}
              >
                <Icon name={p.icon} size={19} />
                <span>{p.label}</span>
                {badge > 0 && <span className="bottom-badge">{badge > 9 ? '9+' : badge}</span>}
              </button>
            )
          })}
        </nav>
      )}

      {immersive && (
        <button type="button" className="immersive-exit" onClick={() => setImmersive(false)}>
          <Icon name="minimize" size={15} /> Exit immersive
        </button>
      )}

      <Suspense fallback={null}>
        {detailCardId && <CardDetailModal />}
        {showChangelog && <ChangelogModal onClose={() => { setShowChangelog(false); refreshWhatsNew() }} />}
        {update?.available && updateDismissed !== update.version && !showChangelog && releaseGift.checked && !releaseGift.open && (
          <div className="modal-backdrop">
            <div className="modal" style={{ width: 'min(470px, 94vw)' }}>
              <div className="modal-head">
                <div>
                  <h2 style={{ margin: 0 }}>Update available</h2>
                  <div className="faint small">TCG Life v{update.version} is ready — you're on v{update.currentVersion}.</div>
                </div>
              </div>
              <p className="small" style={{ lineHeight: 1.6, marginTop: 0 }}>
                {updateBusy
                  ? 'Downloading and installing now. The game will close and reopen — your save, collection and settings stay exactly as they are.'
                  : update.canSelfUpdate === false
                    ? 'This is a portable copy, so it cannot replace its own files. Open the release page and download the new build — unzip it over this folder and your save in data/ comes with it.'
                    : update.source === 'github'
                      ? 'Update now downloads the new setup from GitHub, closes the game, installs it, and opens it again. Your save, collection and settings stay exactly as they are.'
                      : 'Update now closes the game, installs the new version, and opens it again. Your save, collection and settings stay exactly as they are.'}
              </p>
              {update.installerName && (
                <div className="faint small" style={{ marginBottom: 14 }}>
                  {update.source === 'github' ? 'Downloads' : 'Found'} {update.installerName}
                  {update.size ? ` · ${Math.round(update.size / 1_000_000)} MB` : ''}.
                </div>
              )}
              <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                {!updateBusy && <button className="ghost" onClick={() => setUpdateDismissed(update.version ?? '')}>Later</button>}
                {update.canSelfUpdate === false ? (
                  <button className="primary" onClick={openRelease}>Open the release page</button>
                ) : (
                  <button className="primary" disabled={updateBusy} onClick={applyUpdate}>{updateBusy ? 'Updating…' : 'Update now'}</button>
                )}
              </div>
            </div>
          </div>
        )}
        {releaseGift.checked && !releaseGift.open && <StartingTutorial />}
      </Suspense>
      <ReleaseGift onStatus={(checked, open) => setReleaseGift({ checked, open })} />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}
