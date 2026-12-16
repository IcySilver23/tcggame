// Phase 3.5 check — a League night and a store promo day hand over a recorded
// promo card from the promo-event list, once per occurrence, with no guess.
import fs from 'node:fs'
import path from 'node:path'

const HOME = path.resolve('tmp/promoevents-home')
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
for (const suffix of ['', '-wal', '-shm']) {
  const src = path.join('data', `tcglife.db${suffix}`)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(HOME, 'data', `tcglife.db${suffix}`))
}
process.env.TCGLIFE_HOME = HOME

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

async function main() {
  const { db } = await import('../server/lib/db')
  const acq = await import('../server/services/acquisitions')
  const schedule = await import('../server/services/schedule')
  const pe = await import('../server/services/promoevents')

  db.prepare('DELETE FROM card_acquisition').run()
  acq.seedAcquisitions()

  console.log('\n1. the calendar carries a weekly League night and a store promo day')
  const kinds = new Set(schedule.WEEKLY_SLOTS.map((s) => s.kind))
  check(kinds.has('league') && kinds.has('store-event'), 'both kinds are weekly slots')

  console.log('\n2. every candidate is a recorded hand-out with no sold-product route')
  for (const kind of ['league', 'store-event'] as const) {
    const list = pe.candidates(kind)
    const route = pe.PROMO_EVENT_ROUTES[kind]
    const bad = list.filter((c) => {
      const row = db.prepare("SELECT 1 FROM card_acquisition WHERE card_id = ? AND route = ? AND printing = 'plain' AND condition IS NULL AND TRIM(source) <> ''").get(c.cardId, route)
      const inFilter = db.prepare(`SELECT 1 FROM cards c WHERE c.id = ? AND ${acq.promoEventCardSql('c.id')}`).get(c.cardId)
      return !row || !inFilter || c.route !== route || !/^https?:\/\//.test(c.source) || c.place == null
    })
    check(list.length > 0 && bad.length === 0, `${kind}: ${list.length} candidate card(s), all routed, sourced and passing the promo-event filter`)
    check(list.every((c) => c.routeLabel.length > 0), `${kind}: every candidate names its route`)
  }

  // Find a Tuesday 19:00 UTC (League slot) and a Thursday 17:00 UTC (store slot).
  const tuesday = new Date(Date.UTC(2026, 0, 6, 19, 0, 0))
  while (tuesday.getUTCDay() !== 2) tuesday.setUTCDate(tuesday.getUTCDate() + 1)
  const thursday = new Date(Date.UTC(2026, 0, 6, 17, 0, 0))
  while (thursday.getUTCDay() !== 4) thursday.setUTCDate(thursday.getUTCDate() + 1)
  const setNow = (d: Date) => schedule.setClockOffset(d.getTime() - Date.now())

  for (const [kind, when, slotId] of [['league', tuesday, 'league_night'], ['store-event', thursday, 'store_day']] as const) {
    setNow(when)
    console.log(`\n3. ${kind} event is live and hands over card ${kind === 'league' ? 'from a League route' : 'from a store-event route'}`)
    const events = schedule.upcoming(2)
    const live = events.find((e) => e.kind === kind && e.now && e.id.startsWith(`${slotId}@`))
    check(Boolean(live), `${slotId} occurrence is live at its slot`)
    if (!live) continue
    const info = pe.enrich(live)
    const handout = info.promo?.handout
    check(Boolean(handout), 'the event names the card it hands over')
    if (!handout) continue
    check(handout.route === pe.PROMO_EVENT_ROUTES[kind], `the handout route is ${kind}`)
    const rows = db.prepare("SELECT printing, condition, place, source FROM card_acquisition WHERE card_id = ? AND route = ? AND printing = 'plain' AND condition IS NULL").all(handout.cardId, handout.route) as { place: string | null; source: string }[]
    check(rows.length === 1 && rows[0].source === handout.source && rows[0].place === handout.place, 'the handout quotes the recorded row and its source')
    const inFilter = db.prepare(`SELECT 1 FROM cards c WHERE c.id = ? AND ${acq.promoEventCardSql('c.id')}`).get(handout.cardId)
    check(Boolean(inFilter), 'the handout card passes the promo-event filter')
    check(pe.handoutFor(live)?.cardId === handout.cardId, 'the pick is deterministic for the occurrence')
    check(info.promo?.attended === false, 'not attended yet')

    const before = (db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM inventory WHERE card_id = ?').get(handout.cardId) as { n: number }).n
    const got = pe.attendPromoEvent(live.id)
    check(got.cardId === handout.cardId && got.route === handout.route, 'attending returns the promised card')
    const after = (db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM inventory WHERE card_id = ?').get(handout.cardId) as { n: number }).n
    check(after === before + 1, 'one copy lands in the binder')
    const inv = db.prepare("SELECT variant, status, acquired_via, acquired_ref FROM inventory WHERE card_id = ? AND acquired_via = 'event' ORDER BY id DESC LIMIT 1").get(handout.cardId) as { variant: string; status: string; acquired_via: string; acquired_ref: string }
    check(inv.variant === 'normal' && inv.status === 'collection' && inv.acquired_ref === live.id, 'the copy is the plain card, collected from this event')
    const att = db.prepare('SELECT card_id, route, place, source FROM promo_event_attendance WHERE event_id = ?').get(live.id) as { card_id: string; route: string; place: string | null; source: string }
    check(att.card_id === handout.cardId && att.route === handout.route && att.place === handout.place && att.source === handout.source, 'the attendance row stores the route, place and source')
    let threw = false
    try {
      pe.attendPromoEvent(live.id)
    } catch {
      threw = true
    }
    check(threw, 'attending the same occurrence twice is refused')
    check(pe.enrich(live).promo?.attended === true, 'the calendar marks the occurrence attended')

    const nextWeek = schedule.upcoming(3).find((e) => e.kind === kind && !e.now && new Date(e.start).getTime() > schedule.nowMs())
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

  setNow(tuesday)
  const other = schedule.upcoming(1).find((e) => e.kind === 'convention' && e.now) ?? schedule.upcoming(1).find((e) => e.kind === 'tournament')
  if (other) {
    let refused = false
    try {
      pe.attendPromoEvent(other.id)
    } catch {
      refused = true
    }
    check(refused, 'an event that does not hand out promos is refused')
  }

  console.log('\n4. the list endpoint form shows the two events and attendance')
  const listed = pe.listPromoEvents(2)
  check(listed.length > 0 && listed.every((e) => e.handout && e.handout.route === pe.PROMO_EVENT_ROUTES[e.kind]), `${listed.length} promo event occurrence(s), each with a sourced handout`)
  const attended = pe.attendedPromos()
  check(attended.length === 2, 'two attendance rows recorded (League and store)')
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
