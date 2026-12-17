// Phase 3.5 + 3.6 check — League Night, Local Store Promo Day, Movie Night,
// Newsstand, Tournament nights and Prerelease Night each hand over a recorded
// promo card from their own sourced route, once per occurrence, with no guess.
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'

const HOME = path.resolve('tmp/promoevents-home')
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
copySave('data/tcglife.db', path.join(HOME, 'data/tcglife.db'))
process.env.TCGLIFE_HOME = HOME

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

const KINDS = ['league', 'store-event', 'movie', 'magazine', 'tournament', 'prerelease'] as const
const EXPECTED: Record<(typeof KINDS)[number], number> = {
  league: 145,
  'store-event': 8,
  movie: 20,
  magazine: 9,
  tournament: 44,
  prerelease: 103,
}

async function main() {
  const { db } = await import('../server/lib/db')
  const localcatalog = await import('../server/services/localcatalog')
  const promoSeed = await import('../server/catalog/promo-cards')
  const acq = await import('../server/services/acquisitions')
  const schedule = await import('../server/services/schedule')
  const pe = await import('../server/services/promoevents')

  localcatalog.applyReleaseLines()
  promoSeed.applyPromoCards()
  db.prepare('DELETE FROM card_acquisition').run()
  acq.seedAcquisitions()

  console.log('\n1. the weekly calendar carries a slot for every promo kind')
  const slots = schedule.WEEKLY_SLOTS
  const kinds = new Set(slots.map((s) => s.kind))
  for (const kind of KINDS) check(kinds.has(kind), `${kind} has a weekly slot`)
  check(slots.filter((s) => (KINDS as readonly string[]).includes(s.kind)).length === 7, 'seven weekly promo occurrences (two tournament nights)')
  check(slots.some((s) => s.id === 'movie_night' && s.kind === 'movie'), 'Movie Night is a movie slot')
  check(slots.some((s) => s.id === 'newsstand' && s.kind === 'magazine'), 'Newsstand is a magazine slot')
  check(slots.some((s) => s.id === 'prerelease_night' && s.kind === 'prerelease'), 'Prerelease Night is a prerelease slot')
  check(slots.filter((s) => s.kind === 'tournament').length === 2, 'Mini Invitational and Grand Slam are the two tournament prize windows')

  console.log('\n2. every candidate is a recorded hand-out with no sold-product route')
  const candIds = new Map<string, Set<string>>()
  for (const kind of KINDS) {
    const list = pe.candidates(kind)
    candIds.set(kind, new Set(list.map((c) => c.cardId)))
    const route = pe.PROMO_EVENT_ROUTES[kind]
    const bad = list.filter((c) => {
      const row = db
        .prepare(
          "SELECT 1 FROM card_acquisition WHERE card_id = ? AND route = ? AND printing = 'plain' AND condition IS NULL AND TRIM(source) <> '' AND place IS NOT NULL AND TRIM(place) <> ''",
        )
        .get(c.cardId, route)
      const inFilter =
        kind === 'prerelease'
          ? db.prepare("SELECT 1 FROM card_acquisition WHERE card_id = ? AND route = 'prerelease' AND printing = 'plain' AND condition IS NULL").get(c.cardId)
          : db.prepare(`SELECT 1 FROM cards c WHERE c.id = ? AND ${acq.promoEventCardSql('c.id')}`).get(c.cardId)
      return !row || !inFilter || c.route !== route || !/^https?:\/\//.test(c.source) || c.place == null || !c.place.trim()
    })
    check(list.length === EXPECTED[kind], `${kind}: ${list.length} candidate card(s) (pinned ${EXPECTED[kind]})`)
    check(list.length > 0 && bad.length === 0, `${kind}: every candidate is routed, sourced, plain and passes its filter`)
    check(list.every((c) => c.routeLabel.length > 0), `${kind}: every candidate names its route`)
    // A card whose only row on this route carries a condition (a staff or
    // participation copy) must never be a candidate.
    const onlyCondition = db
      .prepare(
        `SELECT DISTINCT card_id FROM card_acquisition
         WHERE route = ? AND printing = 'plain' AND condition IS NOT NULL
           AND card_id NOT IN (SELECT card_id FROM card_acquisition WHERE route = ? AND printing = 'plain' AND condition IS NULL)`,
      )
      .all(route, route) as { card_id: string }[]
    check(onlyCondition.every((r) => !candIds.get(kind)!.has(r.card_id)), `${kind}: condition-only rows (${onlyCondition.length}) stay out`)
  }
  check(candIds.get('movie')!.has('basep-2'), 'Electabuzz (Mewtwo Strikes Back theatrical) is a movie candidate')
  check(candIds.get('magazine')!.has('basep-12'), 'Mewtwo (Nintendo Power, April 2000) is a magazine candidate')
  check(candIds.get('tournament')!.has('bp-1') && candIds.get('tournament')!.has('mep-092'), 'Best of Game and World Championships promos are tournament candidates')
  check(candIds.get('prerelease')!.has('mep-001'), 'A Build & Battle prerelease promo is a prerelease candidate')
  check(candIds.get('league')!.has('basep-1') && candIds.get('store-event')!.has('basep-40'), 'League and store-event samples stay candidates')
  check(!candIds.get('league')!.has('svp-209') && !candIds.get('prerelease')!.has('svp-209'), 'an ETB-only card is not handed out at any event')
  // Prerelease is itself a sold-product route, so its pool is the one that the
  // general promo-event filter would empty; assert that difference is real.
  const preByFilter = db
    .prepare(
      `SELECT c.id FROM cards c
       WHERE EXISTS (SELECT 1 FROM card_acquisition ca WHERE ca.card_id = c.id AND ca.route = 'prerelease' AND ca.printing = 'plain' AND ca.condition IS NULL)
         AND ${acq.promoEventCardSql('c.id')}`,
    )
    .all() as { id: string }[]
  check(preByFilter.length === 0 && candIds.get('prerelease')!.size > 0, 'prerelease cards pass through their own rule, not the promo-event filter')

  const baseMonday = new Date(Date.UTC(2026, 0, 5, 0, 0, 0)) // Monday 5 January 2026
  const promoSlots = slots.filter((s) => (KINDS as readonly string[]).includes(s.kind))
  const setNow = (d: Date) => schedule.setClockOffset(d.getTime() - Date.now())
  const whenFor = (slot: (typeof slots)[number]) => {
    const d = new Date(baseMonday.getTime())
    d.setUTCDate(d.getUTCDate() + ((slot.day + 6) % 7))
    d.setUTCHours(slot.hour, 30, 0, 0) // half an hour into the window
    return d
  }

  for (const slot of promoSlots) {
    const kind = slot.kind as (typeof KINDS)[number]
    const route = pe.PROMO_EVENT_ROUTES[kind]
    const when = whenFor(slot)
    setNow(when)
    console.log(`\n3. ${slot.id} (${kind}) is live and hands over a ${route} card`)
    const events = schedule.upcoming(2)
    const live = events.find((e) => e.kind === kind && e.now && e.id.startsWith(`${slot.id}@`))
    check(Boolean(live), `${slot.id} occurrence is live at its slot`)
    if (!live) continue
    const info = pe.enrich(live)
    const handout = info.promo?.handout
    check(Boolean(handout), 'the event names the card it hands over')
    if (!handout) continue
    check(handout.route === route, `the handout route is ${route}`)
    const rows = db
      .prepare(
        "SELECT printing, condition, place, source FROM card_acquisition WHERE card_id = ? AND route = ? AND printing = 'plain' AND condition IS NULL",
      )
      .all(handout.cardId, handout.route) as { place: string | null; source: string }[]
    check(rows.length >= 1 && rows.some((r) => r.source === handout.source && r.place === handout.place), 'the handout quotes a recorded row and its source')
    if (kind !== 'prerelease') {
      const inFilter = db.prepare(`SELECT 1 FROM cards c WHERE c.id = ? AND ${acq.promoEventCardSql('c.id')}`).get(handout.cardId)
      check(Boolean(inFilter), 'the handout card passes the promo-event filter')
    }
    check(pe.handoutFor(live)?.cardId === handout.cardId, 'the pick is deterministic for the occurrence')
    check(info.promo?.attended === false, 'not attended yet')

    const before = (db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM inventory WHERE card_id = ?').get(handout.cardId) as { n: number }).n
    const got = pe.attendPromoEvent(live.id)
    check(got.cardId === handout.cardId && got.route === handout.route, 'attending returns the promised card')
    const after = (db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM inventory WHERE card_id = ?').get(handout.cardId) as { n: number }).n
    check(after === before + 1, 'one copy lands in the binder')
    const inv = db
      .prepare("SELECT variant, status, acquired_via, acquired_ref FROM inventory WHERE card_id = ? AND acquired_via = 'event' ORDER BY id DESC LIMIT 1")
      .get(handout.cardId) as { variant: string; status: string; acquired_via: string; acquired_ref: string }
    check(inv.variant === 'normal' && inv.status === 'collection' && inv.acquired_ref === live.id, 'the copy is the plain card, collected from this event')
    const att = db.prepare('SELECT card_id, route, place, source FROM promo_event_attendance WHERE event_id = ?').get(live.id) as {
      card_id: string
      route: string
      place: string | null
      source: string
    }
    check(att.card_id === handout.cardId && att.route === handout.route && att.place === handout.place && att.source === handout.source, 'the attendance row stores the route, place and source')
    let threw = false
    try {
      pe.attendPromoEvent(live.id)
    } catch {
      threw = true
    }
    check(threw, 'attending the same occurrence twice is refused')
    check(pe.enrich(live).promo?.attended === true, 'the calendar marks the occurrence attended')

    const nextWeek = schedule.upcoming(3).find((e) => e.kind === kind && !e.now && new Date(e.start).getTime() > schedule.nowMs() && e.id.startsWith(`${slot.id}@`))
    if (nextWeek) {
      let early = false
      try {
        pe.attendPromoEvent(nextWeek.id)
      } catch {
        early = true
      }
      check(early, 'a future occurrence cannot be attended before it is live')
    }
  }

  // A live event that is not one of the promo kinds still refuses attendance.
  const nonPromoSlot = slots.find((s) => s.kind === 'convention')!
  setNow(whenFor(nonPromoSlot))
  const other = schedule.upcoming(1).find((e) => e.kind === 'convention' && e.now)
  if (other) {
    let refused = false
    try {
      pe.attendPromoEvent(other.id)
    } catch {
      refused = true
    }
    check(refused, 'an event that does not hand out promos is refused')
  }

  setNow(whenFor(promoSlots[0]))
  console.log('\n4. the list endpoint form shows every promo kind and its attendance')
  const listed = pe.listPromoEvents(2)
  check(listed.length > 0 && listed.every((e) => e.handout && e.handout.route === pe.PROMO_EVENT_ROUTES[e.kind]), `${listed.length} promo event occurrence(s), each with a sourced handout`)
  check(new Set(listed.map((e) => e.kind)).size === KINDS.length, 'all six promo kinds appear in the two-week window')
  const attended = pe.attendedPromos()
  check(attended.length === promoSlots.length, `${attended.length} attendance rows recorded (one per weekly promo slot)`)
  check(attended.every((a) => a.source.startsWith('http')), 'every attended promo keeps its source')
  check(attended.every((a) => a.cardId !== a.name), 'every attended promo resolves its card name')

  schedule.debugResetClock()
  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  db.close()
  fs.rmSync(HOME, { recursive: true, force: true })
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
