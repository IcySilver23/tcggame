// Promo hand-outs at the weekly League night, the local store's promo day, the
// movie night, the newsstand, tournament nights and Prerelease Night
// (roadmap 2.0, phases 3.5 and 3.6).
//
// An event never invents a card. The card it hands over is chosen from the
// cards that already have a recorded route of the event's kind and pass the
// promo-event filter: at least one recorded hand-out route and no recorded
// sold-product route. Prerelease Night is the one exception: prerelease is
// itself classed as a sold-product route (Build & Battle boxes), so that kind
// uses its own route filter and does not apply the no-sold-product rule. Rows
// with a non-plain printing or a condition (a staff or participation copy) are
// left out, because the inventory copy an event hands over is the plain card.
// Every candidate carries its own source and place, and the event says which
// row it read. A second attend on the same occurrence is refused; each
// occurrence is keyed by its start instant.
import { db, nowIso, logActivity } from '../lib/db'
import * as schedule from './schedule'
import * as acq from './acquisitions'

export type PromoEventKind = 'league' | 'store-event' | 'movie' | 'magazine' | 'tournament' | 'prerelease'

export const PROMO_EVENT_ROUTES: Readonly<Record<PromoEventKind, acq.AcquisitionRoute>> = {
  league: 'league',
  'store-event': 'store-event',
  movie: 'movie',
  magazine: 'magazine',
  tournament: 'tournament',
  prerelease: 'prerelease',
}

const PROMO_EVENT_KINDS = Object.keys(PROMO_EVENT_ROUTES) as PromoEventKind[]

export type PromoHandout = {
  cardId: string
  name: string
  image: string | null
  route: acq.AcquisitionRoute
  routeLabel: string
  place: string | null
  source: string
}

export type PromoEventInfo = {
  eventId: string
  kind: PromoEventKind
  start: string
  end: string | null
  live: boolean
  handout: PromoHandout | null
  attended: boolean
}

export type AttendedPromo = PromoHandout & {
  eventId: string
  attendedAt: string
}

db.exec(`
  CREATE TABLE IF NOT EXISTS promo_event_attendance (
    event_id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL REFERENCES cards(id),
    route TEXT NOT NULL,
    place TEXT,
    source TEXT NOT NULL,
    attended_at TEXT NOT NULL
  )
`)

const hashStr = (s: string): number => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

type Candidate = PromoHandout

/**
 * The cards a kind of event can hand over, in a fixed order. Every candidate
 * has a recorded route of that kind, is the plain card with no condition, has
 * a non-empty source and place, and (except prerelease) has no recorded
 * sold-product route. Prerelease is the exception because its route is itself
 * a sold-product route, so the general promo-event filter would exclude every
 * candidate.
 */
export function candidates(kind: PromoEventKind): Candidate[] {
  const route = PROMO_EVENT_ROUTES[kind]
  const eventFilter = kind === 'prerelease' ? '' : `AND ${acq.promoEventCardSql('ca.card_id')}`
  const rows = db
    .prepare(
      `SELECT c.id AS cardId, c.name AS name, c.image_small AS image, ca.route AS route,
              ca.place AS place, ca.source AS source
       FROM card_acquisition ca
       JOIN cards c ON c.id = ca.card_id
       WHERE ca.route = ?
         AND ca.printing = 'plain'
         AND ca.condition IS NULL
         AND TRIM(ca.source) <> ''
         AND ca.place IS NOT NULL AND TRIM(ca.place) <> ''
         ${eventFilter}
       ORDER BY c.id, COALESCE(ca.window_start, '9999') ASC, ca.place ASC, ca.source ASC`,
    )
    .all(route) as { cardId: string; name: string; image: string | null; route: string; place: string | null; source: string }[]
  const seen = new Set<string>()
  const out: Candidate[] = []
  for (const r of rows) {
    if (seen.has(r.cardId)) continue
    seen.add(r.cardId)
    out.push({
      cardId: r.cardId,
      name: r.name,
      image: r.image,
      route: route,
      routeLabel: acq.routeLabel(route),
      place: r.place,
      source: r.source,
    })
  }
  return out
}

function promoKindOf(event: schedule.CalendarEvent): PromoEventKind | null {
  return PROMO_EVENT_KINDS.includes(event.kind as PromoEventKind) ? (event.kind as PromoEventKind) : null
}

/** The card one occurrence hands over: deterministic per occurrence id. */
export function handoutFor(event: schedule.CalendarEvent): PromoHandout | null {
  const kind = promoKindOf(event)
  if (!kind) return null
  const list = candidates(kind)
  if (list.length === 0) return null
  return list[hashStr(event.id) % list.length]
}

function attendedMap(): Map<string, { card_id: string; attended_at: string }> {
  const rows = db.prepare('SELECT event_id, card_id, attended_at FROM promo_event_attendance').all() as {
    event_id: string
    card_id: string
    attended_at: string
  }[]
  return new Map(rows.map((r) => [r.event_id, { card_id: r.card_id, attended_at: r.attended_at }]))
}

/** This week's and next week's promo events, with their hand-out. */
export function listPromoEvents(weeks = 2): PromoEventInfo[] {
  const attended = attendedMap()
  const out: PromoEventInfo[] = []
  for (const event of schedule.upcoming(weeks)) {
    const kind = promoKindOf(event)
    if (!kind) continue
    out.push({
      eventId: event.id,
      kind,
      start: event.start,
      end: event.end,
      live: event.now,
      handout: handoutFor(event),
      attended: attended.has(event.id),
    })
  }
  return out
}

/** Enrich a calendar event with its promo hand-out, when it is a promo event. */
export function enrich<T extends schedule.CalendarEvent>(event: T): T & { promo?: PromoEventInfo } {
  const kind = promoKindOf(event)
  if (!kind) return event
  const attended = db.prepare('SELECT 1 FROM promo_event_attendance WHERE event_id = ?').get(event.id)
  const info: PromoEventInfo = {
    eventId: event.id,
    kind,
    start: event.start,
    end: event.end,
    live: event.now,
    handout: handoutFor(event),
    attended: Boolean(attended),
  }
  return { ...event, promo: info }
}

/**
 * Attend a live promo event and take its promo card. Refuses an event that is
 * not live, is not one of the promo kinds, has no sourced candidate, or was
 * already attended.
 */
export function attendPromoEvent(eventId: string): AttendedPromo & { name: string } {
  const event = schedule.upcoming(2).find((e) => e.id === eventId)
  if (!event) throw new Error('That event is not on the calendar')
  const kind = promoKindOf(event)
  if (!kind) throw new Error('That event does not hand out a promo card')
  if (!event.now) throw new Error('That event is not live right now')
  const already = db.prepare('SELECT 1 FROM promo_event_attendance WHERE event_id = ?').get(eventId)
  if (already) throw new Error('You already got the promo for this event')
  const handout = handoutFor(event)
  if (!handout) throw new Error('No sourced promo card is recorded for this event')
  const attendedAt = nowIso()
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO promo_event_attendance (event_id, card_id, route, place, source, attended_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(eventId, handout.cardId, handout.route, handout.place, handout.source, attendedAt)
    db.prepare(
      `INSERT INTO inventory (card_id, variant, condition, quantity, status, acquired_via, acquired_ref, cost_basis, acquired_at)
       VALUES (?, 'normal', 'NM', 1, 'collection', 'event', ?, 0, ?)`,
    ).run(handout.cardId, eventId, attendedAt)
    logActivity('event', `${event.title}: ${handout.name} handed over (${handout.routeLabel})`, 0)
  })
  tx()
  return { ...handout, eventId, attendedAt }
}

/** Attendance rows, newest first — what the binder records say about events. */
export function attendedPromos(): AttendedPromo[] {
  const rows = db
    .prepare(
      `SELECT a.event_id AS eventId, a.card_id AS cardId, c.name AS name, c.image_small AS image,
              a.route AS route, a.place AS place, a.source AS source, a.attended_at AS attendedAt
       FROM promo_event_attendance a JOIN cards c ON c.id = a.card_id
       ORDER BY a.attended_at DESC`,
    )
    .all() as { eventId: string; cardId: string; name: string; image: string | null; route: string; place: string | null; source: string; attendedAt: string }[]
  return rows.map((r) => ({
    ...r,
    route: r.route as acq.AcquisitionRoute,
    routeLabel: acq.routeLabel(r.route),
  }))
}
