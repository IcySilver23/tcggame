import { db, nowIso, logActivity } from '../lib/db'
import * as conventions from './conventions'
import * as sponsors from './sponsors'
import * as shows from './shows'

// ---------------------------------------------------------------------------
// Event calendar — the collector scene runs on a weekly rhythm. Conventions
// land on weekends, the Pack Battle scene runs midweek, and sponsor drops hit
// Friday when everyone's watching. The calendar replaces the old always-on
// spawners with scheduled windows so the world has a pulse you can plan around.
// ---------------------------------------------------------------------------

export type EventKind = 'convention' | 'tournament' | 'tcg-tournament' | 'sponsor' | 'hosted-show' | 'live-shopping' | 'league' | 'store-event' | 'movie' | 'magazine' | 'prerelease'

export type CalendarEvent = {
  id: string
  kind: EventKind
  title: string
  blurb: string
  /** ISO instant this occurrence opens. */
  start: string
  /** ISO instant this occurrence ends (null for instant drops like sponsor offers). */
  end: string | null
  /** True when the event is live right now. */
  now: boolean
}

type WeeklySlot = {
  id: string
  kind: EventKind
  /** 0 = Sunday … 6 = Saturday (matches Date.getUTCDay). */
  day: number
  /** Hour the window opens, UTC. */
  hour: number
  /** Window length in hours (null = instant drop, fires once during its hour). */
  durationHours: number | null
  title: string
  blurb: string
}

// The weekly rhythm — anchored to UTC so server restarts never drift the scene.
export const WEEKLY_SLOTS: WeeklySlot[] = [
  { id: 'flea', kind: 'convention', day: 6, hour: 15, durationHours: 4, title: 'Weekend Flea Market', blurb: 'Vendor tables, estate lots, and a deal if you dig.' },
  { id: 'mega', kind: 'convention', day: 0, hour: 17, durationHours: 5, title: 'Mega Collectors Show', blurb: 'The big one — slab dealers, trap tables, deep pockets everywhere.' },
  { id: 'mini', kind: 'tournament', day: 3, hour: 19, durationHours: 6, title: 'Mini Invitational Night', blurb: '4-player bracket night — booster rip into a bundle final.' },
  { id: 'grand', kind: 'tournament', day: 5, hour: 19, durationHours: 8, title: 'Grand Slam Weekend Opener', blurb: '8 players, three rounds, an ETB championship on the line.' },
  { id: 'tcg_night', kind: 'tcg-tournament', day: 4, hour: 20, durationHours: 4, title: 'TCG Night — 4-player bracket', blurb: 'Bring a locked 60-card deck; two single-elimination rounds; booster bundle prize.' },
  { id: 'tcg_champ', kind: 'tcg-tournament', day: 6, hour: 19, durationHours: 4, title: 'TCG Championship — 8-player bracket', blurb: 'Three single-elimination rounds with a locked deck; Elite Trainer Box prize.' },
  { id: 'sponsor', kind: 'sponsor', day: 5, hour: 16, durationHours: 2, title: 'Sponsor Drop', blurb: 'Brands finalize weekly budgets — offers slide in for channels they like.' },
  { id: 'host_show', kind: 'hosted-show', day: 5, hour: 16, durationHours: 3, title: 'Your Card Show', blurb: "Your hall, your rules — gate, tables, and your name on the door. Book it from the Card Shows page." },
  { id: 'live_fri', kind: 'live-shopping', day: 5, hour: 18, durationHours: 3, title: 'Friday Night Live Rips', blurb: "The scene's sellers go live — flash drops, rolling hammers, mystery boxes. Camp it from the Live Shopping page." },
  { id: 'live_sun', kind: 'live-shopping', day: 0, hour: 13, durationHours: 3, title: 'Sunday Matinee Streams', blurb: 'Weekend rip streams and grail auctions while the driveways are still open.' },
  { id: 'league_night', kind: 'league', day: 2, hour: 18, durationHours: 4, title: 'Weekly League Night', blurb: 'Play at the local League — everyone who comes in takes home one recorded League promo card.' },
  { id: 'store_day', kind: 'store-event', day: 4, hour: 16, durationHours: 4, title: 'Local Store Promo Day', blurb: 'The local card shop hands one recorded store-event promo card to everyone who visits during the window.' },
  { id: 'movie_night', kind: 'movie', day: 1, hour: 19, durationHours: 3, title: 'Movie Night', blurb: 'The late showing hands one recorded movie promo card to everyone who comes.' },
  { id: 'newsstand', kind: 'magazine', day: 2, hour: 10, durationHours: 3, title: 'Newsstand', blurb: "This week's issue comes with one recorded magazine promo card." },
  { id: 'prerelease_night', kind: 'prerelease', day: 3, hour: 12, durationHours: 4, title: 'Prerelease Night', blurb: 'A prerelease window — one recorded prerelease promo card goes to everyone who comes.' },
]

const SLOT_MS = (h: number) => h * 3600_000

// Dev/verification clock offset — shifts the whole scene forward or back.
// In-memory only: a restart snaps back to real time by design.
let clockOffsetMs = 0

export function nowMs(): number {
  return Date.now() + clockOffsetMs
}

export function setClockOffset(ms: number): void {
  clockOffsetMs = ms
  lastSpawnCheck = 0
}

export function clockOffset(): number {
  return clockOffsetMs
}

/** The Monday 00:00 UTC that starts the week containing `at`. */
function weekStartOf(at: Date): Date {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
  const dow = d.getUTCDay()
  const back = (dow + 6) % 7 // Monday = 0
  d.setUTCDate(d.getUTCDate() - back)
  return d
}

/** Concrete start/end instants for a slot within the week starting `weekStart` (a Monday). */
function slotWindow(slot: WeeklySlot, weekStart: Date): { start: Date; end: Date } {
  const start = new Date(weekStart)
  // slot.day is getUTCDay-style (0 = Sunday); convert to days since Monday.
  start.setUTCDate(start.getUTCDate() + ((slot.day + 6) % 7))
  start.setUTCHours(slot.hour, 0, 0, 0)
  const end = new Date(start.getTime() + SLOT_MS(slot.durationHours ?? 1))
  return { start, end }
}

/** Expand the calendar across `weeks` weeks centered on this one. */
export function upcoming(weeks = 3): CalendarEvent[] {
  const now = nowMs()
  const thisWeek = weekStartOf(new Date(now))
  const out: CalendarEvent[] = []
  for (let w = -1; w < weeks; w++) {
    const weekStart = new Date(thisWeek.getTime() + w * 7 * 24 * 3600_000)
    for (const slot of WEEKLY_SLOTS) {
      const { start, end } = slotWindow(slot, weekStart)
      out.push({
        id: `${slot.id}@${start.toISOString()}`,
        kind: slot.kind,
        title: slot.title,
        blurb: slot.blurb,
        start: start.toISOString(),
        end: slot.durationHours == null ? null : end.toISOString(),
        now: now >= start.getTime() && now < end.getTime(),
      })
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start))
}

/** The live window right now, if any. */
export function liveEvent(): CalendarEvent | null {
  return upcoming(1).find((e) => e.now) ?? null
}

/** The next event strictly after now. */
export function nextEvent(): CalendarEvent | null {
  const now = nowMs()
  return upcoming(2).find((e) => new Date(e.start).getTime() > now) ?? null
}

/**
 * The next convention window — the live one if a window is open right now,
 * otherwise the next scheduled one. Show status reads this so "when does the
 * next show start" is a real answer from the calendar, instead of a countdown
 * inferred from whenever the last hall happened to close (which was 0 — i.e.
 * meaningless — whenever the last show closed more than 45 minutes ago, or
 * on a save that had never hosted one).
 */
export function nextConvention(): { start: string; end: string; title: string; live: boolean } | null {
  const now = nowMs()
  const next = upcoming(2)
    .filter((e) => e.kind === 'convention' && new Date(e.end ?? e.start).getTime() > now)
    .sort((a, b) => a.start.localeCompare(b.start))[0]
  if (!next) return null
  return {
    start: next.start,
    end: next.end ?? next.start,
    title: next.title,
    live: new Date(next.start).getTime() <= now,
  }
}

function isOpen(slotId: string): boolean {
  return upcoming(1).some((event) => event.now && event.id.startsWith(slotId + '@'))
}

// ---------------------------------------------------------------------------
// Gating hooks the other services call before spawning anything.
// ---------------------------------------------------------------------------

/** True when a convention window is open (or was open within its grace). */
export function conventionAllowed(): boolean {
  return isOpen('flea') || isOpen('mega')
}

/** Which tournament window is open right now, if either. */
export function tournamentAllowed(): 'mini' | 'grand' | null {
  if (isOpen('mini')) return 'mini'
  if (isOpen('grand')) return 'grand'
  return null
}

/** Which TCG tournament window is open right now, if either. */
export function tcgTournamentAllowed(): 'night' | 'championship' | null {
  if (isOpen('tcg_night')) return 'night'
  if (isOpen('tcg_champ')) return 'championship'
  return null
}

/** True during the Friday sponsor-drop window. */
export function sponsorDropLive(): boolean {
  return isOpen('sponsor')
}

// ---------------------------------------------------------------------------
// Scheduled spawning — called from the market tick every few minutes.
// ---------------------------------------------------------------------------

let lastSpawnCheck = 0

export function calendarTick(): void {
  const now = nowMs()
  if (now - lastSpawnCheck < 60_000) return // check at most once a minute
  lastSpawnCheck = now
  void nowIso // (imported for future scheduled logging paths)

  // Conventions: inside a window, open a show if none is running. Outside a
  // window, closeExpiredShow (already ticked by conventions) empties the hall.
  if (conventionAllowed()) conventions.ensureShow()

  // Hosted shows: resolve a finished one so the slot frees up on the calendar.
  shows.showsTick()

  // Sponsor drop: brands release offers on the schedule, not on dice rolls.
  // Existing random offers (stream-end generation) still work — this just
  // guarantees the Friday window produces a drop for eligible channels.
  if (sponsorDropLive() && !sponsorDropFiredThisWeek()) {
    db.prepare(
      `INSERT INTO meta (key, value) VALUES ('sponsorDropWeek', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(weekKey())
    const offerId = sponsors.maybeGenerateOffer()
    logActivity('stream', offerId != null
      ? `📅 Sponsor Drop: brands are reviewing this week's numbers — new offers just landed.`
      : `📅 Sponsor Drop window is open — no brand bit this week (channel growth matters).`)
  }
}

function weekKey(): string {
  return weekStartOf(new Date()).toISOString().slice(0, 10)
}

function sponsorDropFiredThisWeek(): boolean {
  const row = db.prepare(`SELECT value FROM meta WHERE key = 'sponsorDropWeek'`).get() as { value: string } | undefined
  return row?.value === weekKey()
}

/** Force the world to a known point in the weekly rhythm (dev/tests). */
export function debugSetClock(iso: string): void {
  setClockOffset(new Date(iso).getTime() - Date.now())
  logActivity('system', `📅 Calendar clock shifted — the scene now thinks it's ${iso}.`)
}

export function debugResetClock(): void {
  setClockOffset(0)
}
