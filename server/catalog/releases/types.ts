// The shape of a release file (roadmap 2.0, phase 0.2).
//
// These types live beside the files rather than in the loader because three
// modules read release data now — the loader, the pack-odds service and the
// audit — and a type owned by one of them makes the others depend on it.

export type ReleaseSourceKind = 'page' | 'list' | 'scan' | 'spec-sheet' | 'market' | 'image' | 'internal'

/**
 * One claim, with where it was read (roadmap 2.0, phase 0.3).
 *
 * The note at the top of a release file is a paragraph, and a paragraph cannot be
 * audited: it says "the 21 scans came from Bulbapedia through the Wayback
 * Machine" once, and nothing checks that a particular one of them did. A source
 * row is the same claim at the size a row needs it — a card, a product, a whole
 * set cites the id, and the file carries the url, the date and the one sentence
 * that says what the page establishes.
 *
 * `url` is null where the build read a printed sheet or a market figure and kept
 * no link — the ratio tables transcribed from the back of a box, a price relayed
 * by an aggregator. Null is recorded rather than filled with a plausible-looking
 * page, and `proves` then has to say where the figure came from.
 *
 * `internal` is the bucket for a claim that is neither: an absence this build
 * established (the API had no row for the set), an image match it made, a box
 * count read from a retailer listing nobody kept. It exists so that "no page" is
 * a stated kind of claim rather than a page-shaped hole — `page`, `list`, `scan`
 * and `image` all have to carry a url, and this one may not pretend to.
 */
export type ReleaseSource = {
  id: string
  kind: ReleaseSourceKind
  url: string | null
  /** ISO date the page or sheet was read. */
  fetched: string
  /** The one claim this source carries, in a sentence. */
  proves: string
}

export type LocalSet = {
  id: string
  name: string
  series: string
  printed_total: number
  total: number
  ptcgo_code: string | null
  release_date: string
  symbol_url: string | null
  logo_url: string | null
  /** 'zh-CN', 'ja', … — omitted means the set's language is not stated here. */
  language?: string | null
  /** 'CN', 'JP', … — where the product was sold, not what language it is in. */
  region?: string | null
  /** Source ids for this set's identity, its print run and its pack, in the file's registry. */
  sources?: string[]
}

export type LocalCard = {
  id: string
  /** Printed tier (Gem C/U/R/RR/RRR), used only to weight the pull table. */
  tier?: string
  set_id: string
  name: string
  supertype: string
  subtypes: string[] | null
  number: string
  position: number
  rarity: string | null
  types: string[] | null
  hp: number | null
  artist: string | null
  dex_numbers: number[] | null
  image_small: string | null
  image_large: string | null
  regulation_mark: string | null
  price: { market: number; variant: string } | null
  /**
   * Source ids this card needs beyond its set's. Only where the card's evidence
   * is its own: a China-only illustration scanned from that one card's page.
   */
  sources?: string[]
}

export type LocalProduct = {
  id: string
  set_id: string
  name: string
  kind: string
  msrp: number
  packs: number
  cards_per_pack: number
  release_date: string
  description: string | null
  /** A published picture of the product itself, when one exists (Gem Pack wrappers). */
  image_url?: string | null
  /** Source ids for the product's contents and price, beyond its set's. */
  sources?: string[]
}

/**
 * One group of a published ladder. `reuse` lets a group hold cards another slot already
 * lists, which is how a set whose foil band is a second finish of its body cards (the
 * ball-pattern prints of Terastal Gathering's commons, uncommons and rares) deals that
 * band without inventing rows the catalogue does not carry: one row per printed number,
 * drawn in either slot.
 */
export type LadderGroup = { slot: string; share: number; rarities?: string[]; tiers?: string[]; reuse?: boolean }

export type LocalReleases = {
  release: string
  note?: string
  /** Every claim these rows rest on, by id. */
  sources?: ReleaseSource[]
  /**
   * Sources every card in the file leans on, on top of its own and its set's.
   * The price anchor and the art policy hold for the whole line, so they are
   * stated once rather than repeated on 2,590 rows.
   */
  cardSources?: string[]
  sets: LocalSet[]
  cards: LocalCard[]
  products: LocalProduct[]
  /**
   * A pack whose slots are filled from rarity groups at published rates, rather
   * than one pool or an era template. Black Bolt and White Flare's spec sheet
   * prints each group's share of all cards dealt — 13.23% Poké Ball holos and
   * Rares, 6.04% RR/AR/Master Ball, 0.73% SR/SAR/BWR, with C and U making up the
   * other 80% — so the group shares ARE the weights once each is divided by the
   * cards it holds. Keyed by set id, in the order the slots are filled.
   */
  ladderPacks?: Record<string, LadderGroup[]>
}
