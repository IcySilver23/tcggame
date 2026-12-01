// How a card actually reached a hand (roadmap 2.0, phase 0.4).
//
// The catalogue could always say what a card IS; nothing recorded how a copy got
// into somebody's binder. That gap is why a promo like Thundurus lived as a
// comment in catalog/promo-cards.ts — the fact "this came in Black Bolt's Elite
// Trainer Box" had nowhere to go.
//
// A row here is a CLAIM, not a guess: `source` is required, a card with no row
// has no recorded route, and the seeder only writes what a source states. The
// table is the input for two later phases: the event-promo calendar (3.5) reads
// routes to know what a pack can hand over, and acquisition costs (0.5) price a
// route instead of a single shelf price.
import { db } from '../lib/db'
import { SEQUIN_PRINTINGS } from '../../src/foil/printing-db'
import { ETB_PROMO_IDS } from '../catalog/sealed-evidence'

/**
 * The closed list of ways a card reaches a hand. Kept closed on purpose: a typo
 * in a release file should fail to insert rather than invent a sixteenth route
 * that no UI or query knows about.
 *
 * `place` is deliberately separate from `route`: the route says what kind of
 * thing you did (bought an ETB, attended a prerelease), the place says which one.
 */
export const ACQUISITION_ROUTES = [
  'booster', // out of a booster pack on the shelf
  'etb', // sealed inside an Elite Trainer Box
  'bundle', // Booster Bundle
  'display', // Booster Display / booster box
  'blister', // single- or multi-pack blister
  'prerelease', // Build & Battle prerelease kit
  'league', // League / Play! Pokémon reward
  'tournament', // event prize or top-cut payout
  'store-stamp', // store-stamped version of a card
  'movie', // cinema or movie-ticket promotion
  'magazine', // magazine or book insert
  'gift-with-purchase', // free with a purchase, e.g. a cereal box
  'redemption-code', // Pokémon TCG Live / online code card
  'mail-in', // mailed away for, or posted in
] as const

export type AcquisitionRoute = (typeof ACQUISITION_ROUTES)[number]

const ROUTE_LABELS: Record<AcquisitionRoute, string> = {
  booster: 'Booster pack',
  etb: 'Elite Trainer Box',
  bundle: 'Booster Bundle',
  display: 'Booster Display',
  blister: 'Blister pack',
  prerelease: 'Prerelease kit',
  league: 'League reward',
  tournament: 'Tournament prize',
  'store-stamp': 'Store-stamped',
  movie: 'Movie promotion',
  magazine: 'Magazine insert',
  'gift-with-purchase': 'Gift with purchase',
  'redemption-code': 'Redemption code',
  'mail-in': 'Mail-in offer',
}

export function routeLabel(route: string): string {
  return ROUTE_LABELS[route as AcquisitionRoute] ?? route
}

export type Acquisition = {
  cardId: string
  printing: string
  route: string
  place: string | null
  country: string | null
  windowStart: string | null
  windowEnd: string | null
  condition: string | null
  source: string
}

const isRoute = (route: string): route is AcquisitionRoute => (ACQUISITION_ROUTES as readonly string[]).includes(route)

/**
 * Record a route. Returns false when the row already exists, when the card is
 * not in the catalogue, or when the route is not one of the closed list — a
 * write that cannot be trusted is better refused than stored.
 */
export function registerAcquisition(a: Acquisition): boolean {
  if (!isRoute(a.route)) throw new Error(`Unknown acquisition route: ${a.route}`)
  if (!a.source.trim()) throw new Error('An acquisition needs a source')
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO card_acquisition
         (card_id, printing, route, place, country, window_start, window_end, condition, source)
       SELECT @cardId, @printing, @route, @place, @country, @windowStart, @windowEnd, @condition, @source
       WHERE EXISTS (SELECT 1 FROM cards WHERE id = @cardId)`,
    )
    .run({
      cardId: a.cardId,
      printing: a.printing || 'plain',
      route: a.route,
      place: a.place ?? null,
      country: a.country ?? null,
      windowStart: a.windowStart ?? null,
      windowEnd: a.windowEnd ?? null,
      condition: a.condition ?? null,
      source: a.source,
    })
  return info.changes > 0
}

/** Every recorded route for one card, oldest window first, unsourced ones last. */
export function acquisitionsFor(cardId: string): Acquisition[] {
  const rows = db
    .prepare(
      `SELECT card_id AS cardId, printing, route, place, country,
              window_start AS windowStart, window_end AS windowEnd, condition, source
       FROM card_acquisition WHERE card_id = ?
       ORDER BY COALESCE(window_start, '9999') ASC, place ASC`,
    )
    .all(cardId) as Acquisition[]
  return rows
}

// ---------------------------------------------------------------------------
// Seeds — only what a source states
// ---------------------------------------------------------------------------

const SVP_SOURCE = 'https://bulbapedia.bulbagarden.net/wiki/Scarlet_%26_Violet_Black_Star_Promos'
const SV_MERCH = 'https://bulbapedia.bulbagarden.net/wiki/Scarlet_%26_Violet_TCG_Series_merchandise'

/**
 * Every Elite Trainer Box promo sealed-evidence.ts already names.
 *
 * That table answers "which promo was sealed inside this set's box" for 16 sets,
 * from Bulbapedia's Scarlet & Violet merchandise page, and the box itself is
 * named after the set — Black Bolt's box is the Black Bolt Elite Trainer Box.
 * The two SVP promos this build seeds itself (catalog/promo-cards.ts) are in the
 * table like any other, so they are described here once rather than twice.
 */
const ETB_SOURCE = `${SV_MERCH} · ${SVP_SOURCE}`

let done = false

/**
 * Idempotent: seeded rows are written once and never overwritten.
 *
 * `registerAcquisition` already refuses a card the catalogue does not hold (its
 * INSERT is guarded by an existence check), so the seeder does not repeat that
 * query per row — it counts what was written and what was already there.
 */
export function seedAcquisitions(): { written: number; alreadyThere: number } {
  if (done) return { written: 0, alreadyThere: 0 }
  const counts = { written: 0, alreadyThere: 0 }
  const attempt = (row: Acquisition) => {
    if (registerAcquisition(row)) counts.written++
    else counts.alreadyThere++
  }
  const plain = { printing: 'plain', country: null, windowStart: null, windowEnd: null, condition: null }

  // Set names come from the save, so a box is named the way its set is rather
  // than from a second list that could drift.
  for (const [setId, cardIds] of Object.entries(ETB_PROMO_IDS)) {
    const set = db.prepare('SELECT name FROM sets WHERE id = ?').get(setId) as { name: string } | undefined
    if (!set) continue
    for (const cardId of cardIds) {
      attempt({ ...plain, cardId, route: 'etb', place: `${set.name} Elite Trainer Box`, source: ETB_SOURCE })
    }
  }

  // General Mills cereal-box prints: the Sequin Holofoil copies exist only as
  // that promotion, and printing-db already carries the product name and the
  // Bulbapedia table each one comes from. The route is the same for all of them;
  // the place is the mini-pack line the row belongs to.
  for (const s of SEQUIN_PRINTINGS) {
    attempt({
      ...plain,
      cardId: s.cardId,
      printing: 'sequin',
      route: 'gift-with-purchase',
      place: s.product,
      country: 'US',
      source: s.source,
    })
  }

  if (counts.written > 0) {
    console.log(`[acquisition] ${counts.written} card route(s) recorded, ${counts.alreadyThere} already known`)
  }
  done = true
  return counts
}
