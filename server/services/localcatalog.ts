import { RELEASE_LINES, releaseLine, type LocalReleases, type ReleaseLine } from '../catalog/releases'
import { db, getMeta, setMeta, nowIso, logActivity } from '../lib/db'
import { markCatalogChanged } from '../lib/derived-cache'
import * as packs from './packs'
import * as sealed from './sealed'

// ---------------------------------------------------------------------------
// Releases the upstream catalog does not carry yet.
//
// pokemontcg.io is the catalog, but it publishes on its own schedule: the 30th
// Celebration Wave 4 products and Delta Reign (ME6) went on sale on 2026-11-06
// while the API's newest set was still me55 from September. Waiting for the API
// would mean a game where a released set cannot be opened, bought or priced, so
// the release ships beside the code in catalog/releases/en.json and this
// loader upserts it through the same tables the API sync writes: sets, cards,
// prices, sealed products, then the set's pull table.
//
// It is additive and idempotent — it inserts what is missing, refreshes the
// fields it owns, and never deletes or renames a synced row. Once the API
// publishes the same set, its rows simply win on the next sync, because the
// sync's retrieved_at is later and its card fields overwrite these.
// ---------------------------------------------------------------------------


/**
 * Rewrite a set's booster table from the tiers the wrapper is printed with.
 *
 * The generated table sorts cards into commons, uncommons, holos, hits and the
 * two parallel slots, which is the right shape for a pack that prints those
 * tiers. A product where every card is the same finish has no tiers to sort, and
 * a plan asking for a slot the set cannot fill deals a short pack — this is what
 * stops a four-card Gem Pack from arriving with three cards in it.
 *
 * Weighting is how the ladder stays a ladder. Drawing all 196 cards evenly made
 * an art rare turn up in almost every other Gem Pack and priced a ¥10 wrapper at
 * $9.71, because 28 of the set's cards are art rares. The publisher prints the
 * share of the run each tier makes up, so a card of tier t carries weight
 * `share(t) / count(t)`: every other weight in the table is then a number a
 * reader can check against that table and the set's own card counts.
 *
 * A group names either the catalog's own `rarities` or, where several printed
 * tiers share one rarity in the catalog (`tiers`, which the Gem Packs do — ●, ◆,
 * ★ and ★★ are all Rare Holo), the printed tier. Two groups may carry the same
 * slot and different shares: that is how a hit slot's ★/★★/★★★ shares divide it.
 */
function flattenLadder(
  setId: string,
  groups: { slot: string; share: number; rarities?: string[]; tiers?: string[]; reuse?: boolean }[],
  tiers?: Map<string, string>,
) {
  const pid = `${setId}-booster`
  const cards = db.prepare('SELECT id, rarity FROM cards WHERE set_id = ?').all(setId) as { id: string; rarity: string | null }[]
  if (cards.length === 0) return
  const taken = new Set<string>()
  const rows: { id: string; slot: string; weight: number }[] = []
  for (const g of groups) {
    const inGroup = (c: { id: string; rarity: string | null }) =>
      g.tiers && tiers ? g.tiers.includes(tiers.get(c.id) ?? '') : (g.rarities ?? []).includes(c.rarity ?? '')
    // A `reuse` group may hold cards an earlier slot already lists. That is the one case
    // where the same printed number is dealt in two places: the card's ball-pattern
    // printing is a different finish, not a different row, so a pack can draw it in the
    // body and again as its foil. Every other group claims its cards so no card is dealt
    // in two slots of a ladder that partitions the set.
    const ids = cards.filter((c) => (g.reuse || !taken.has(c.id)) && inGroup(c))
    if (!g.reuse) for (const c of ids) taken.add(c.id)
    const weight = Math.round((g.share / Math.max(1, ids.length)) * 1e6) / 1e6
    for (const c of ids) rows.push({ id: c.id, slot: g.slot, weight: Math.max(0.000001, weight) })
  }
  // A rarity the sheet does not name would otherwise be undrawable: the card is
  // real and in the set, so it goes in the last group's slot rather than vanish.
  const left = cards.filter((c) => !taken.has(c.id))
  if (left.length > 0) {
    const last = groups[groups.length - 1]
    console.warn(`[catalog] ${setId}: ${left.length} card(s) outside the published rate table, added to ${last.slot}`)
    for (const c of left) rows.push({ id: c.id, slot: last.slot, weight: 0.000001 })
  }
  const clear = db.prepare('DELETE FROM pack_product_cards WHERE pack_product_id = ?')
  const insert = db.prepare('INSERT OR IGNORE INTO pack_product_cards (pack_product_id, card_id, slot, weight) VALUES (?, ?, ?, ?)')
  db.transaction(() => {
    clear.run(pid)
    for (const r of rows) insert.run(pid, r.id, r.slot, r.weight)
  })()
}

/** The printed tier each of a set's cards is distributed as, for a ladder that names tiers. */
function tiersFor(data: LocalReleases, setId: string): Map<string, string> {
  return new Map(data.cards.filter((c) => c.set_id === setId && c.tier).map((c) => [c.id, c.tier as string] as const))
}

/** Whether a set has the wrapper its pull table hangs off. */
function hasBooster(setId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM pack_products WHERE id = ?').get(`${setId}-booster`))
}

/**
 * Build one set's pull table, with its published ladder on top when it has one.
 *
 * `buildPullTable` regroups the set by rarity, which is the right shape for the
 * ten-card English wrapper and the wrong one for a Chinese wrapper whose table is
 * printed: the ladder is what the shop deals, so a table built without it is not
 * this set's table.
 */
function buildSetTable(data: LocalReleases, setId: string): void {
  packs.buildPullTable(setId)
  const ladder = data.ladderPacks?.[setId]
  if (ladder) flattenLadder(setId, ladder, tiersFor(data, setId))
}

/** A set with its wrapper on the shelf but no pull table behind it — a save that needs healing. */
function tableMissing(setId: string): boolean {
  if (!hasBooster(setId)) return false
  const rows = db.prepare('SELECT COUNT(*) AS n FROM pack_product_cards WHERE pack_product_id = ?').get(
    `${setId}-booster`,
  ) as { n: number }
  return rows.n === 0
}

export type LocalReleaseResult = {
  applied: boolean
  release: string | null
  sets: number
  cards: number
  prices: number
  products: number
  rebuilt: string[]
  reason?: string
}

const cardUpsert = db.prepare(`
  INSERT INTO cards (id, set_id, name, supertype, subtypes, number, position, rarity, types, hp,
                     artist, dex_numbers, image_small, image_large, regulation_mark, updated_at)
  VALUES (@id, @set_id, @name, @supertype, @subtypes, @number, @position, @rarity, @types, @hp,
          @artist, @dex_numbers, @image_small, @image_large, @regulation_mark, @updated_at)
  ON CONFLICT(id) DO UPDATE SET
    name=excluded.name, supertype=excluded.supertype, subtypes=excluded.subtypes,
    number=excluded.number, position=excluded.position, rarity=excluded.rarity,
    types=excluded.types, hp=excluded.hp, artist=excluded.artist, dex_numbers=excluded.dex_numbers,
    image_small=excluded.image_small, image_large=excluded.image_large,
    regulation_mark=excluded.regulation_mark, updated_at=excluded.updated_at
`)

const setUpsert = db.prepare(`
  INSERT INTO sets (id, name, series, printed_total, total, ptcgo_code, release_date, symbol_url, logo_url, language, region)
  VALUES (@id, @name, @series, @printed_total, @total, @ptcgo_code, @release_date, @symbol_url, @logo_url,
          COALESCE(@language, 'en'), COALESCE(@region, 'US'))
  ON CONFLICT(id) DO UPDATE SET
    name=excluded.name, series=excluded.series, printed_total=excluded.printed_total,
    total=excluded.total, ptcgo_code=excluded.ptcgo_code, release_date=excluded.release_date,
    -- This file is the authority for its own sets: no catalog API has a row for
    -- them, so a mark shipped here (the Gem Packs' published logos and symbols)
    -- must be able to replace an earlier placeholder rather than only fill a gap.
    -- A null in the file still leaves whatever is there alone.
    symbol_url=COALESCE(excluded.symbol_url, sets.symbol_url),
    logo_url=COALESCE(excluded.logo_url, sets.logo_url),
    -- A file that does not state a language leaves the row's own answer alone:
    -- the sync's 178 English sets all read 'en' and must stay that way.
    language=COALESCE(@language, sets.language),
    region=COALESCE(@region, sets.region)
`)

// A price is only ever seeded where none exists: a later sync (or the daily
// refresh) is the authority, and re-inserting here every boot would keep this
// build's opening-day market in front of real market data forever.
const priceInsert = db.prepare(`
  INSERT INTO price_records (card_id, kind, variant, low, mid, high, market, direct_low, avg1, avg7, avg30, retrieved_at)
  SELECT @card_id, 'tcgplayer', @variant, NULL, NULL, NULL, @market, NULL, NULL, NULL, NULL, @retrieved_at
  WHERE NOT EXISTS (
    SELECT 1 FROM price_records WHERE card_id = @card_id AND kind = 'tcgplayer' AND variant = @variant
  )
`)

const productUpsert = db.prepare(`
  INSERT INTO pack_products (id, set_id, name, kind, msrp, market_price, packs, cards_per_pack, release_date, description)
  VALUES (@id, @set_id, @name, @kind, @msrp, NULL, @packs, @cards_per_pack, @release_date, @description)
  ON CONFLICT(id) DO UPDATE SET
    name=excluded.name, kind=excluded.kind, msrp=excluded.msrp, packs=excluded.packs,
    cards_per_pack=excluded.cards_per_pack, release_date=excluded.release_date,
    description=excluded.description
`)

// Product art is a separate, additive write: the generic seeder and the API both
// own `pack_products.image_url`, so this file only ever fills the gap. The Gem
// Packs are the case that needs it — their wrappers are published pictures of the
// product itself and no CDN carries them.
const productArt = db.prepare(
  "UPDATE pack_products SET image_url = ? WHERE id = ? AND (image_url IS NULL OR image_url = '')",
)

/**
 * Apply every release line. Each has its own file, its own revision and its own
 * marker, so a save can hold the English line without the Chinese one, and a line
 * that lands later costs only its own rows.
 */
export function applyReleaseLines(): { line: string; result: LocalReleaseResult }[] {
  return RELEASE_LINES.map((line) => {
    migrateLineMarker(line)
    return { line: line.id, result: applyRelease(line) }
  })
}

/** Apply one line by id — for probes and tools that only care about one file. */
export function applyReleaseLine(id: string): LocalReleaseResult | null {
  const line = releaseLine(id)
  if (!line) return null
  migrateLineMarker(line)
  return applyRelease(line)
}

/**
 * A save from before the registry marked its lines `catalog:localReleases` and
 * `catalog:regionalReleases`. When that key already holds this file's revision the
 * rows are in the save, so the marker is copied across: without this every old
 * save would re-walk 2,590 Chinese rows on the next boot to reach the state it is
 * already in.
 */
function migrateLineMarker(line: ReleaseLine): void {
  if (getMeta(line.marker) !== null || !line.legacyMarker) return
  if (getMeta(line.legacyMarker) === line.data.release) setMeta(line.marker, line.data.release)
}

/**
 * Put the released ladders back on top of a freshly rebuilt pull table.
 *
 * `buildPullTable` regroups a set by rarity, which is right for the ten-card
 * English shape and wrong for any wrapper whose table is a published ladder — a
 * Gem Pack becomes a one-slot pool of 196 cards, and a first install (which
 * rebuilds every table after seeding the catalog) dealt exactly that while an
 * updated save kept the ladder. So every global rebuild calls this afterwards;
 * with `setIds` it only touches the sets that rebuild named.
 */
export function reapplyLadderTables(setIds?: string[]): number {
  let rebuilt = 0
  for (const { data } of RELEASE_LINES) {
    for (const [setId, ladder] of Object.entries(data.ladderPacks ?? {})) {
      if (setIds && !setIds.includes(setId)) continue
      if (!hasBooster(setId)) continue
      flattenLadder(setId, ladder, tiersFor(data, setId))
      rebuilt++
    }
  }
  return rebuilt
}

/**
 * Read a set's language back out of its series name and write it to its own
 * column (roadmap 2.0, phase 0.1).
 *
 * Before the columns existed, "was this printed in English?" could only be
 * answered by matching `(Simplified Chinese)` inside `series`, which is a label,
 * not a fact. This is a one-way backfill for saves that already hold those rows,
 * and it is idempotent: a set whose language is already stated is never touched,
 * so a later release file with an explicit `language` wins.
 */
export function backfillSetRegions(): number {
  const LANGS: [RegExp, string, string][] = [
    [/\(Simplified Chinese\)|\(Chinese\)/i, 'zh-CN', 'CN'],
    [/\(Traditional Chinese\)/i, 'zh-TW', 'TW'],
    [/\(Japanese\)/i, 'ja', 'JP'],
    [/\(Korean\)/i, 'ko', 'KR'],
  ]
  const rows = db.prepare(`SELECT id, series, language, region FROM sets`).all() as {
    id: string
    series: string
    language: string
    region: string
  }[]
  const update = db.prepare('UPDATE sets SET language = ?, region = ? WHERE id = ?')
  let changed = 0
  for (const row of rows) {
    // Only fill in the default. A row that already says something else was set
    // deliberately — by a release file, or by an earlier run — and a label in
    // `series` does not outrank a stated fact.
    if (row.language !== 'en' || row.region !== 'US') continue
    for (const [pattern, language, region] of LANGS) {
      if (!pattern.test(row.series)) continue
      update.run(language, region, row.id)
      changed++
      break
    }
  }
  if (changed > 0) {
    markCatalogChanged()
    logActivity('release', `${changed} set(s) now carry their own language and region instead of spelling it into the series name`)
  }
  return changed
}

function applyRelease(line: ReleaseLine): LocalReleaseResult {
  const data = line.data
  const metaKey = line.marker
  if (!data) return { applied: false, release: null, sets: 0, cards: 0, prices: 0, products: 0, rebuilt: [], reason: 'no release file' }

  const now = nowIso()

  // Count real insertions, not statement churn: an upsert reports a changed row
  // on every boot, which would claim a fresh release forever.
  const priceCount = () =>
    (db.prepare('SELECT COUNT(*) AS n FROM price_records WHERE card_id IN (SELECT id FROM cards WHERE set_id IN (' + data.sets.map(() => '?').join(',') + '))').get(...data.sets.map((s) => s.id)) as { n: number }).n
  const productCount = () =>
    (db.prepare('SELECT COUNT(*) AS n FROM pack_products WHERE id IN (' + data.products.map(() => '?').join(',') + ')').get(...data.products.map((p) => p.id)) as { n: number }).n
  const pricesBefore = priceCount()
  const productsBefore = productCount()

  // Products can belong to a set this save does not have yet (the 30th
  // Celebration wave rides on me55, which arrives from the seed or the API).
  // Inserting it anyway violates pack_products.set_id's foreign key, so leave
  // it out until its set exists; the next boot picks it up.
  const setExists = db.prepare('SELECT 1 FROM sets WHERE id = ?')
  let skippedProducts = 0

  const tx = db.transaction(() => {
    for (const s of data.sets) setUpsert.run({ ...s, language: s.language ?? null, region: s.region ?? null })
    for (const c of data.cards) {
      cardUpsert.run({
        ...c,
        subtypes: c.subtypes ? JSON.stringify(c.subtypes) : null,
        types: c.types ? JSON.stringify(c.types) : null,
        dex_numbers: c.dex_numbers ? JSON.stringify(c.dex_numbers) : null,
        updated_at: now,
      })
      if (c.price) priceInsert.run({ card_id: c.id, variant: c.price.variant, market: c.price.market, retrieved_at: now })
    }
    // Products are rebuilt on top of whatever the generic catalog seeded, so a
    // published MSRP replaces the era default (Delta Reign's ETB is $49.99, not
    // the $54.99 the generic 2020s line would charge).
    for (const p of data.products) {
      if (!setExists.get(p.set_id)) { skippedProducts++; continue }
      productUpsert.run(p)
      if (p.image_url) productArt.run(p.image_url, p.id)
    }
  })
  tx()

  const prices = priceCount() - pricesBefore
  const products = productCount() - productsBefore

  // A new set also needs its generic sealed line (booster, bundle, ETB,
  // display) before the explicit products above can be overrides — call the
  // same seeder the sync does, then ensure this set has a pull table.
  sealed.ensureFullCatalog()

  // The seeder above has just written this file's products over with the era
  // template: a Simplified Chinese pack holds four cards and costs ¥10, not the
  // ten cards and $4.49 an English 2026 booster deals, and the box holds fifteen
  // packs rather than thirty-six. This file's rows are the authority, so they are
  // written once more after the seeder. (Products whose set is missing stay
  // skipped, exactly as above.)
  const reapplyProducts = db.transaction(() => {
    for (const p of data.products) {
      if (!setExists.get(p.set_id)) continue
      productUpsert.run(p)
      if (p.image_url) productArt.run(p.image_url, p.id)
    }
  })
  reapplyProducts()

  // These sets exist here because the catalogue API has no rows for them, and
  // the full sync walks every set in the database. Marking them done stops it
  // retrying an upstream that cannot answer on every launch; the weekly delta
  // still refreshes them if the API publishes the same set later.
  try {
    const done = new Set<string>(JSON.parse(getMeta('sync:doneIds') || '[]') as string[])
    const before = done.size
    for (const s of data.sets) done.add(s.id)
    if (done.size !== before) setMeta('sync:doneIds', JSON.stringify([...done]))
  } catch {
    /* a corrupt checkpoint is repaired by the sync itself */
  }

  const previously = getMeta(metaKey)
  const firstTime = previously !== data.release
  if (prices > 0 || products > 0 || firstTime) markCatalogChanged()
  const rebuilt: string[] = []
  if (firstTime) {
    for (const s of data.sets) {
      if (!hasBooster(s.id)) continue
      buildSetTable(data, s.id)
      rebuilt.push(s.id)
    }
    // The subset wrapper a box holds (the 30th UPC's Classic Collection pack)
    // has no product row, so the loop above skips it.
    packs.buildInBoxSubsetTables()
    setMeta(metaKey, data.release)
    logActivity('release', `New release: ${data.sets.map((s) => s.name).join(', ')} — ${data.cards.length} card${data.cards.length === 1 ? '' : 's'} added to the catalog`, undefined, `#/set/${data.sets[0]?.id ?? ''}`)
    const wave = data.products.filter((p) => p.kind === 'special')
    if (wave.length > 0) {
      logActivity('release', `New on the shelves: ${wave.map((p) => p.name).join(', ')}`)
    }
    console.log(`[catalog] release line ${line.id} applied — ${data.sets.length} set(s), ${data.cards.length} card(s), ${prices} price(s), ${products} product(s), rebuilt ${rebuilt.join(', ') || 'nothing'}${skippedProducts > 0 ? ` (${skippedProducts} product(s) waiting on a set the save does not have yet)` : ''}`)
  } else {
    // The marker says this line is already in the save, but a set can still be
    // missing its pull table: a run that applied the line while the set's
    // products were being written, or a table cleared afterwards. The table is
    // built from the file — with the published ladder, which is the part a
    // generic rebuild cannot reproduce — so the save heals instead of dealing
    // an English template over a Chinese wrapper.
    for (const s of data.sets) {
      if (!tableMissing(s.id)) continue
      buildSetTable(data, s.id)
      // A set with no cards has nothing to rebuild; only count a table that came
      // back, so every boot does not claim a repair it did not make.
      if (!tableMissing(s.id)) rebuilt.push(s.id)
    }
    if (rebuilt.length > 0) {
      markCatalogChanged()
      console.log(`[catalog] release line ${line.id} healed — rebuilt ${rebuilt.join(', ')}`)
    }
  }

  return { applied: true, release: data.release, sets: data.sets.length, cards: data.cards.length, prices, products, rebuilt }
}

/** What the running save knows about each line, for the settings/status screens. */
export function releaseStatuses(): { line: string; label: string; release: string; applied: boolean }[] {
  return RELEASE_LINES.map((line) => ({
    line: line.id,
    label: line.label,
    release: line.data.release,
    applied: getMeta(line.marker) === line.data.release,
  }))
}
