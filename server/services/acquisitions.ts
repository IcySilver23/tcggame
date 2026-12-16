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
import { MCD_DISTRIBUTIONS } from '../catalog/mcd-distributions'
import { BWP_DISTRIBUTIONS, BWP_DISTRIBUTION_SOURCE } from '../catalog/bwp-distributions'
import { SWSHP_DISTRIBUTIONS, SWSHP_DISTRIBUTION_SOURCE } from '../catalog/swshp-distributions'
import { XYP_DISTRIBUTIONS, XYP_DISTRIBUTION_SOURCE } from '../catalog/xyp-distributions'
import { SMP_DISTRIBUTIONS, SMP_DISTRIBUTION_SOURCE } from '../catalog/smp-distributions'
import { SVP_DISTRIBUTIONS, SVP_DISTRIBUTION_SOURCE } from '../catalog/svp-distributions'
import { BASEP_DISTRIBUTIONS, BASEP_DISTRIBUTION_SOURCE } from '../catalog/basep-distributions'
import { NP_DISTRIBUTIONS, NP_DISTRIBUTION_SOURCE } from '../catalog/np-distributions'
import { DPP_DISTRIBUTIONS, DPP_DISTRIBUTION_SOURCE } from '../catalog/dpp-distributions'
import { HSP_DISTRIBUTIONS, HSP_DISTRIBUTION_SOURCE } from '../catalog/hsp-distributions'
import { MEP_DISTRIBUTIONS, MEP_DISTRIBUTION_SOURCE } from '../catalog/mep-distributions'
import { POP_DISTRIBUTIONS, POP_DISTRIBUTION_SOURCES } from '../catalog/pop-distributions'
import { DV1_DISTRIBUTIONS, DV1_DISTRIBUTION_SOURCE } from '../catalog/dv1-distributions'
import { BUCKET_DISTRIBUTIONS } from '../catalog/bucket-distributions'
import { ILLUSTRATION_CONTEST_DISTRIBUTIONS } from '../catalog/illustration-contest-distributions'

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
  'gift-box', // inside a boxed product the line sells (a 礼盒 / gift box)
  'store-event', // handed over at a brand's store or test-drive event
  'boxed-set', // inside a tin, a box or a collection sold with the promo in it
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
  'gift-box': 'Gift box',
  'store-event': 'Store event',
  'boxed-set': 'Boxed set',
}

export function routeLabel(route: string): string {
  return ROUTE_LABELS[route as AcquisitionRoute] ?? route
}

/**
 * Routes that put a copy inside something the shop sells: a pack, a box, a tin,
 * a blister or a prerelease kit. The other routes are hand-outs — league and
 * tournament rewards, store events, cinema promotions, magazine inserts, gifts
 * with purchase, store stamps, mail-ins and redemption codes — so those cards
 * were not available inside a sold product.
 */
export const SOLD_PRODUCT_ROUTES = [
  'booster',
  'etb',
  'bundle',
  'display',
  'blister',
  'prerelease',
  'gift-box',
  'boxed-set',
] as const satisfies readonly AcquisitionRoute[]

/** The closed-list routes that are not sold inside a product. */
export const PROMO_EVENT_ROUTES: readonly AcquisitionRoute[] = ACQUISITION_ROUTES.filter(
  (route) => !(SOLD_PRODUCT_ROUTES as readonly string[]).includes(route),
)

/**
 * A promo-event card has at least one recorded route, and no recorded route puts
 * it inside a sold product. A card that came in a tin or a blister as well as at
 * an event is excluded: it was available inside a sold product.
 */
export function isPromoEventRoute(route: string): boolean {
  return isRoute(route) && !(SOLD_PRODUCT_ROUTES as readonly string[]).includes(route)
}

/** SQL condition for the promo-event filter; pass the id column of the outer query. */
export function promoEventCardSql(idColumn = 'cards.id'): string {
  const sold = SOLD_PRODUCT_ROUTES.map((route) => `'${route}'`).join(', ')
  return `(EXISTS (SELECT 1 FROM card_acquisition pe WHERE pe.card_id = ${idColumn}) AND NOT EXISTS (SELECT 1 FROM card_acquisition pp WHERE pp.card_id = ${idColumn} AND pp.route IN (${sold})))`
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

  // The McDonald's Collections: each collection's own page says the cards went out in a
  // Happy Meal, so the route is a gift with purchase and the window is the one the page
  // prints. Like the S-P table this replaces what an earlier build wrote for these rows —
  // only rows naming a McDonald's card on that route are touched — because a re-dated
  // promotion must not leave the old window behind beside the new one.
  db.prepare("DELETE FROM card_acquisition WHERE route = 'gift-with-purchase' AND card_id LIKE 'mcd%'").run()
  for (const d of MCD_DISTRIBUTIONS) {
    attempt({
      ...plain,
      cardId: d.cardId,
      route: d.route,
      place: d.promotion,
      country: d.country,
      windowStart: d.windowStart,
      windowEnd: d.windowEnd,
      source: d.source,
    })
  }

  // The BW Black Star Promos: the first English programme whose own list prints a
  // promotion behind every card, so the route is the page's statement and not a
  // reconstruction. Replaced rather than added to, for the same reason as the S-P
  // table: a re-classified promotion must not leave its old row behind.
  db.prepare('DELETE FROM card_acquisition WHERE source = ? AND card_id LIKE ?').run(BWP_DISTRIBUTION_SOURCE, 'bwp-%')
  for (const d of BWP_DISTRIBUTIONS) {
    attempt({
      ...plain,
      cardId: d.cardId,
      route: d.route,
      place: d.promotion,
      condition: d.condition,
      source: BWP_DISTRIBUTION_SOURCE,
    })
  }

  // The Sword & Shield Black Star Promos: the same kind of page as the BW list, with a
  // Promotion column behind every card, so this is the page's statement too — and the
  // richer one, reaching past shop products into store campaigns, League play and the
  // World Championships. Replaced rather than added to, for the same reason as the BW
  // table: only rows citing this programme's page are touched.
  db.prepare('DELETE FROM card_acquisition WHERE source = ? AND card_id LIKE ?').run(SWSHP_DISTRIBUTION_SOURCE, 'swshp-%')
  for (const d of SWSHP_DISTRIBUTIONS) {
    attempt({
      ...plain,
      cardId: d.cardId,
      route: d.route,
      place: d.promotion,
      condition: d.condition,
      source: SWSHP_DISTRIBUTION_SOURCE,
    })
  }

  // The XY and Sun & Moon Black Star Promos: the same kind of page again, each with a
  // Promotion column behind every card. Replaced rather than added to, for the same
  // reason as the BW and SWSH tables: only rows citing the programme's own page are
  // touched, so a re-classified promotion never leaves its old row behind.
  db.prepare('DELETE FROM card_acquisition WHERE source = ? AND card_id LIKE ?').run(XYP_DISTRIBUTION_SOURCE, 'xyp-%')
  for (const d of XYP_DISTRIBUTIONS) {
    attempt({
      ...plain,
      cardId: d.cardId,
      route: d.route,
      place: d.promotion,
      condition: d.condition,
      source: XYP_DISTRIBUTION_SOURCE,
    })
  }
  db.prepare('DELETE FROM card_acquisition WHERE source = ? AND card_id LIKE ?').run(SMP_DISTRIBUTION_SOURCE, 'smp-%')
  for (const d of SMP_DISTRIBUTIONS) {
    attempt({
      ...plain,
      cardId: d.cardId,
      route: d.route,
      place: d.promotion,
      condition: d.condition,
      source: SMP_DISTRIBUTION_SOURCE,
    })
  }

  // The remaining English programmes — Scarlet & Violet, Wizards, Nintendo, DP and
  // HGSS — print the same Promotion column, so each page is seeded the same way. The
  // SVP table meets the ETB rows seeded above on the retail box; the unique index
  // keeps the first row, so the ETB claim is not stored twice, and the Pokémon Center
  // box the SVP page names is a second ETB row of its own.
  const programmes = [
    { source: SVP_DISTRIBUTION_SOURCE, prefix: 'svp-%', rows: SVP_DISTRIBUTIONS },
    { source: BASEP_DISTRIBUTION_SOURCE, prefix: 'basep-%', rows: BASEP_DISTRIBUTIONS },
    { source: NP_DISTRIBUTION_SOURCE, prefix: 'np-%', rows: NP_DISTRIBUTIONS },
    { source: DPP_DISTRIBUTION_SOURCE, prefix: 'dpp-%', rows: DPP_DISTRIBUTIONS },
    { source: HSP_DISTRIBUTION_SOURCE, prefix: 'hsp-%', rows: HSP_DISTRIBUTIONS },
    { source: MEP_DISTRIBUTION_SOURCE, prefix: 'mep-%', rows: MEP_DISTRIBUTIONS },
  ]
  for (const programme of programmes) {
    db.prepare('DELETE FROM card_acquisition WHERE source = ? AND card_id LIKE ?').run(programme.source, programme.prefix)
    for (const d of programme.rows) {
      attempt({
        ...plain,
        printing: (d as { printing?: string }).printing ?? 'plain',
        cardId: d.cardId,
        route: d.route,
        place: d.promotion,
        condition: d.condition,
        source: programme.source,
      })
    }
  }

  // Illustration Contest promos: the promo pages name only the contest, so the
  // routes come from the cards' own Bulbapedia pages (see the generated file).
  for (const source of new Set(ILLUSTRATION_CONTEST_DISTRIBUTIONS.map((d) => d.source))) {
    db.prepare('DELETE FROM card_acquisition WHERE source = ?').run(source)
  }
  for (const d of ILLUSTRATION_CONTEST_DISTRIBUTIONS) {
    attempt({
      ...plain,
      cardId: d.cardId,
      route: d.route,
      place: d.promotion,
      country: d.country,
      windowStart: d.windowStart,
      windowEnd: d.windowEnd,
      source: d.source,
    })
  }

  // POP Series and Dragon Vault: the base card and its named holographic versions are
  // different printings, so each row carries the printing beside the route. The POP
  // base rows quote each set's own release sentence and the Pokemon Day stamp keeps
  // its whole line; Dragon Vault's base rows are its blisters. Replaced per source
  // page, for the same reason as the Black Star tables.
  for (const source of POP_DISTRIBUTION_SOURCES) {
    db.prepare('DELETE FROM card_acquisition WHERE source = ? AND card_id LIKE ?').run(source, 'pop%')
  }
  for (const d of POP_DISTRIBUTIONS) {
    attempt({
      ...plain,
      cardId: d.cardId,
      printing: d.printing,
      route: d.route,
      place: d.promotion,
      condition: d.condition,
      source: d.source,
    })
  }
  db.prepare('DELETE FROM card_acquisition WHERE source = ? AND card_id LIKE ?').run(DV1_DISTRIBUTION_SOURCE, 'dv1-%')
  for (const d of DV1_DISTRIBUTIONS) {
    attempt({
      ...plain,
      cardId: d.cardId,
      printing: d.printing,
      route: d.route,
      place: d.promotion,
      condition: d.condition,
      source: DV1_DISTRIBUTION_SOURCE,
    })
  }

  // Southern Islands, Pokémon Rumble, Best of Game and Ancient Mew: the four early
  // buckets whose pages name the product or event without a Promotion column.
  for (const d of BUCKET_DISTRIBUTIONS) {
    attempt({
      ...plain,
      printing: d.printing,
      cardId: d.cardId,
      route: d.route,
      place: d.promotion,
      condition: d.condition,
      source: d.source,
    })
  }

  if (counts.written > 0) {
    console.log(`[acquisition] ${counts.written} card route(s) recorded, ${counts.alreadyThere} already known`)
  }
  done = true
  return counts
}
