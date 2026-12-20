import type { ComponentType } from 'react'
import { LEGACY_EVENT_ROUTES, EVENTS_MODES_META, eventsModeLabel, isEventsMode, type EventsModeId } from '../route-meta'
import { Button, Tabs } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { CalendarView } from './Calendar'
import { ConventionView } from './Convention'
import { CardShowsView } from './CardShows'

/**
 * The EVENTS hub (roadmap item 10.0).
 *
 * Calendar, Conventions and Card Shows were three sidebar rows for one subject:
 * what's on this week and whether you're going. The calendar is the index the
 * other two hang off — it already lists convention weekends and show windows
 * with countdowns and jump links — so it leads the bar and the two things you
 * can actually attend follow it.
 *
 * Same shape as the DEALS, COLLECTION and MARKET hubs: param route
 * (#/events/conventions), fixed-order mode bar, and the three old hashes
 * (#/calendar, #/convention, #/shows) normalized into it by App instead of
 * bouncing home. Convention and show links still get written all over the
 * game — the calendar rows, the Home dashboard, server-side feed items — so the
 * legacy hashes have to keep working forever, not just for one release.
 *
 * Tab order is fixed. No gates here: the calendar is public information, the
 * convention floor and your own show hall have always been open.
 */
export type { EventsModeId }
export { LEGACY_EVENT_ROUTES, eventsModeLabel, isEventsMode }

export type EventsMode = {
  id: EventsModeId
  label: string
  icon: string
  /** What this mode is for. Hover-only: the tabs stay uncluttered. */
  verb: string
  Component: ComponentType
}

const EVENTS_COMPONENTS: Record<EventsModeId, ComponentType> = {
  calendar: CalendarView,
  conventions: ConventionView,
  shows: CardShowsView,
}

export const EVENTS_MODES: EventsMode[] = EVENTS_MODES_META.map((m) => ({ ...m, Component: EVENTS_COMPONENTS[m.id] }))

const MODE_ICONS: Record<EventsModeId, IconName> = {
  calendar: 'calendar',
  conventions: 'tent',
  shows: 'trophy',
}

const go = (id: EventsModeId) => {
  window.location.hash = `#/events/${id}`
}

export function EventsHubView({ mode }: { mode?: string }) {
  const active = EVENTS_MODES.find((m) => m.id === mode) ?? EVENTS_MODES[0]
  const Body = active.Component

  return (
    <div className="ev-hub">
      <div className="ev-hub-bar">
        <div className="ev-hub-modes">
          <span className="ev-hub-kicker">
            <Icon name="ticket" size={13} />
            Events
          </span>
          <Tabs
            items={EVENTS_MODES.map((m) => ({
              id: m.id,
              label: m.label,
              icon: MODE_ICONS[m.id],
              title: `${m.label} — ${m.verb}`,
            }))}
            value={active.id}
            onChange={go}
            ariaLabel="Events modes"
            className="ev-hub-tabs"
          />
        </div>
        <div className="ev-hub-shortcuts" role="group" aria-label="TCG shortcuts">
          <Button variant="primary" size="sm" icon="swords" onClick={() => { window.location.hash = '#/tcg' }}>
            TCG Battle
          </Button>
          <Button variant="secondary" size="sm" icon="timer" onClick={() => { window.location.hash = '#/tcg/events' }}>
            TCG Events
          </Button>
          <Button variant="secondary" size="sm" icon="trophy" onClick={() => { window.location.hash = '#/tcg/tournament' }}>
            TCG Tournament
          </Button>
        </div>
      </div>
      <p className="ev-hub-verb">
        <Icon name={MODE_ICONS[active.id]} size={14} />
        <span>{active.verb}</span>
      </p>
      <Body />
    </div>
  )
}
