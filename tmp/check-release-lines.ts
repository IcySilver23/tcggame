// Roadmap 2.0, phase 0.2 — the release pipeline is one code path over many line
// files, and this is what audits them.
//
// Four things have to hold for a line to be addable without touching code:
//
//  1. every file in the registry is well formed on its own (ids unique, cards
//     inside their own sets, ladders naming real sets, a stated revision and
//     source note);
//  2. each line applies under its OWN marker, so a save that already holds the
//     Chinese line does not re-walk 2,590 rows to take a new one;
//  3. a line this build has never seen lands on that save and rebuilds only its
//     own rows — proved by registering a synthetic Japanese line in this process;
//  4. a save from before the registry — the `catalog:localReleases` /
//     `catalog:regionalReleases` keys — is migrated, not re-applied;
//  5. a set whose pull table went missing on a save whose marker already matches
//     is healed from the file, published ladder included — not from the era
//     template a generic rebuild would deal over a Chinese wrapper.
//
//   npx tsx tmp/check-release-lines.ts
import fs from 'node:fs'
import path from 'node:path'

const HOME = path.resolve('tmp/release-lines-home')
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
for (const suffix of ['', '-wal', '-shm']) {
  const src = path.join('data', `tcglife.db${suffix}`)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(HOME, 'data', `tcglife.db${suffix}`))
}
process.env.TCGLIFE_HOME = HOME

/**
 * The Japanese case, as a line that is never shipped.
 *
 * No `ja` file exists in server/catalog/releases — nothing here is a claim about
 * a real Japanese set. This is the shape a JP file will have (a set with its own
 * language and region, cards with prices, one booster, one published ladder) and
 * it is registered through the same `registerReleaseLineForAudit` the registry
 * exposes, so it takes the same code path a real third line would take.
 */
const JP_AUDIT = {
  line: 'ja-audit',
  label: 'Synthetic Japanese line (audit fixture, never shipped)',
  release: 'Audit fixture for one Japanese line — not a release',
  note:
    'Built by tmp/check-release-lines.ts, never shipped. It exists to answer one question about the release registry: when a save already holds the English and Chinese lines, does a third line land on its own — its own marker, its own pack table, its own rows — without rebuilding the other two? The rows are invented, which is the point: nothing about the answer depends on a real Japanese set, only on the shape a release file has.',
  sets: [
    {
      id: 'ja-audit1',
      name: 'Audit Fixture (Japanese)',
      series: 'Synthetic (Japanese)',
      printed_total: 2,
      total: 2,
      ptcgo_code: 'AUDIT1',
      release_date: '2026/11/27',
      symbol_url: null,
      logo_url: null,
      language: 'ja',
      region: 'JP',
    },
  ],
  cards: [
    {
      id: 'ja-audit1-1',
      set_id: 'ja-audit1',
      name: 'Fixture Common',
      supertype: 'Pokémon',
      subtypes: null,
      number: '1',
      position: 1,
      rarity: 'Common',
      types: ['Colorless'],
      hp: 60,
      artist: null,
      dex_numbers: null,
      image_small: null,
      image_large: null,
      regulation_mark: null,
      price: { market: 0.02, variant: 'normal' },
    },
    {
      id: 'ja-audit1-2',
      set_id: 'ja-audit1',
      name: 'Fixture Holo',
      supertype: 'Pokémon',
      subtypes: null,
      number: '2',
      position: 2,
      rarity: 'Rare Holo',
      types: ['Colorless'],
      hp: 120,
      artist: null,
      dex_numbers: null,
      image_small: null,
      image_large: null,
      regulation_mark: null,
      price: { market: 0.4, variant: 'holofoil' },
    },
  ],
  products: [
    {
      id: 'ja-audit1-booster',
      set_id: 'ja-audit1',
      name: 'Audit Fixture Booster',
      kind: 'booster',
      msrp: 4.5,
      packs: 1,
      cards_per_pack: 5,
      release_date: '2026/11/27',
      description: null,
    },
  ],
  // A ladder, because that is what a real line carries: the probe checks the
  // fixture's own table is rebuilt from it rather than from the era template.
  ladderPacks: {
    'ja-audit1': [
      { slot: 'body', share: 0.75, rarities: ['Common'] },
      { slot: 'hit', share: 0.25, rarities: ['Rare Holo'] },
    ],
  },
}

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

async function main() {
  const { db, getMeta, setMeta } = await import('../server/lib/db')
  const localcatalog = await import('../server/services/localcatalog')
  const { RELEASE_LINES, registerReleaseLineForAudit } = await import('../server/catalog/releases')
  // Bring the copied save to boot state first, so the perimeter pin below measures
  // a line re-applying on a save that already holds its rows.
  localcatalog.applyReleaseLines()

  const count = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n

  const zhLanguage = () => db.prepare(`SELECT id, language FROM sets WHERE language <> 'en'`).all() as { id: string; language: string }[]

  console.log('\n1. every registered line is a well-formed release file')
  check(RELEASE_LINES.length >= 1, `${RELEASE_LINES.length} line(s) registered`)
  check(new Set(RELEASE_LINES.map((l) => l.id)).size === RELEASE_LINES.length, 'line ids are unique')
  check(new Set(RELEASE_LINES.map((l) => l.marker)).size === RELEASE_LINES.length, 'applied markers are unique')
  for (const line of RELEASE_LINES) {
    const d = line.data
    const setIds = new Set(d.sets.map((s) => s.id))
    const cardIds = new Set(d.cards.map((c) => c.id))
    // Gap cards can fill an upstream set the line does not carry (swshp, svp);
    // the rule is the same as for products: in this file, or already in the save.
    const outsideCards = d.cards.filter(
      (c) => !setIds.has(c.set_id) && !db.prepare('SELECT 1 FROM sets WHERE id = ?').get(c.set_id),
    )
    // A product may ride on a host set the line does not carry (the 30th
    // Celebration wave sits on me55, which arrives from the seed or the API), so
    // the rule is: in this file, or already in the save. Nothing else.
    const outsideProducts = d.products.filter(
      (p) => !setIds.has(p.set_id) && !db.prepare('SELECT 1 FROM sets WHERE id = ?').get(p.set_id),
    )
    const ladderKeys = Object.keys(d.ladderPacks ?? {})
    const badLadders = ladderKeys.filter((k) => !setIds.has(k))
    const tag = `[${line.id}]`
    check(line.marker === `catalog:release:${line.id}`, `${tag} marker derived from the line id (${line.marker})`)
    check(Boolean(line.label) && line.label !== line.id, `${tag} has a name for the logs (${line.label})`)
    check(typeof d.release === 'string' && d.release.length > 10, `${tag} states a revision`)
    check(typeof d.note === 'string' && d.note.length > 200, `${tag} carries its source note (${d.note?.length ?? 0} chars)`)
    check(d.sets.length > 0 && d.cards.length > 0, `${tag} ${d.sets.length} set(s) / ${d.cards.length} card(s) / ${d.products.length} product(s)`)
    check(setIds.size === d.sets.length, `${tag} set ids unique`)
    check(cardIds.size === d.cards.length, `${tag} card ids unique`)
    check(outsideCards.length === 0, `${tag} every card belongs to one of its own sets${outsideCards.length ? ` (${outsideCards.length} outside)` : ''}`)
    check(
      outsideProducts.length === 0,
      `${tag} every product's set is in the file or already in the save${outsideProducts.length ? ` (${outsideProducts.map((p) => p.set_id).join(', ')})` : ''}`,
    )
    check(badLadders.length === 0, `${tag} every ladder names a set in the file${badLadders.length ? ` (${badLadders.join(', ')})` : ''}`)
    check(d.cards.every((c) => c.number && c.position >= 0 && c.name), `${tag} every card has a number and a position`)
  }

  console.log('\n2. each line applies under its own marker')
  const before = { sets: count('SELECT COUNT(*) n FROM sets'), cards: count('SELECT COUNT(*) n FROM cards') }
  // Perimeter pin: bump it with every import, so a line cannot add or drop rows
  // without the gate saying so. 181 after Ancient Mew and the 2023/2024 McDonald's sets.
  check(before.sets === 181, `${before.sets} sets before any line is cleared`)
  // Force a real apply: both the line's marker and the pre-registry key it
  // migrates from, otherwise the migration would put the marker back and the
  // line would (correctly) skip.
  const clearLine = (line: { marker: string; legacyMarker: string | null }) => {
    db.prepare('DELETE FROM meta WHERE key = ?').run(line.marker)
    if (line.legacyMarker) db.prepare('DELETE FROM meta WHERE key = ?').run(line.legacyMarker)
  }
  for (const line of RELEASE_LINES) clearLine(line)
  const results = localcatalog.applyReleaseLines()
  for (const { line, result } of results) {
    check(result.rebuilt.length > 0, `[${line}] applied and rebuilt ${result.rebuilt.length} table(s)`)
  }
  check(results.length === RELEASE_LINES.length, 'every line ran once')
  const setsAfter = count('SELECT COUNT(*) n FROM sets')
  check(setsAfter === 181, `no sets added or dropped (expected 181, got ${setsAfter})`)
  check(count('SELECT COUNT(*) n FROM cards') === before.cards, `${count('SELECT COUNT(*) n FROM cards')} cards, unchanged`)
  for (const line of RELEASE_LINES) check(getMeta(line.marker) === line.data.release, `[${line.id}] marker written`)

  console.log('\n3. a third line lands and rebuilds only its own rows')
  // What a Japanese file will do on a save that already has the other two lines.
  const shipped = new Map(RELEASE_LINES.map((l) => [l.id, getMeta(l.marker)]))
  const setsBefore = count('SELECT COUNT(*) n FROM sets')
  const cardsBefore = count('SELECT COUNT(*) n FROM cards')
  const jp = registerReleaseLineForAudit(JP_AUDIT)
  check(jp.marker === 'catalog:release:ja-audit', `the fixture's marker is derived from its line (${jp.marker})`)
  check(!shipped.has(jp.id), 'the fixture is not one of the shipped lines')
  let refused = false
  try {
    registerReleaseLineForAudit(JP_AUDIT)
  } catch {
    refused = true
  }
  check(refused, 'the registry refuses the same line id twice')

  const landed = localcatalog.applyReleaseLines()
  const jpResult = landed.find((r) => r.line === jp.id)?.result
  check(
    jpResult?.rebuilt.length === 1 && jpResult.rebuilt[0] === 'ja-audit1',
    `[${jp.id}] rebuilt only its own pack table (${jpResult?.rebuilt.join(', ') || 'none'})`,
  )
  check(getMeta(jp.marker) === JP_AUDIT.release, `[${jp.id}] wrote its own marker`)
  const untouched = landed.filter((r) => r.line !== jp.id)
  check(untouched.length === shipped.size, `the ${shipped.size} shipped lines ran alongside it`)
  for (const { line, result } of untouched) {
    check(result.rebuilt.length === 0, `[${line}] rebuilt nothing — its rows were already in the save`)
    check(getMeta(RELEASE_LINES.find((l) => l.id === line)!.marker) === shipped.get(line), `[${line}] marker untouched`)
  }
  check(count('SELECT COUNT(*) n FROM sets') === setsBefore + 1, `one new set (${setsBefore} -> ${setsBefore + 1})`)
  check(count('SELECT COUNT(*) n FROM cards') === cardsBefore + 2, `its own two cards (${cardsBefore} -> ${cardsBefore + 2})`)
  check(count('SELECT COUNT(*) n FROM cards WHERE set_id = ?', 'ja-audit1') === 2, 'the fixture cards are in its own set')
  const jpRow = db.prepare('SELECT language, region FROM sets WHERE id = ?').get('ja-audit1') as
    | { language: string; region: string }
    | undefined
  check(jpRow?.language === 'ja' && jpRow?.region === 'JP', `the fixture set reads ${jpRow?.language}/${jpRow?.region}`)
  check(
    count('SELECT COUNT(*) n FROM pack_product_cards WHERE pack_product_id = ?', 'ja-audit1-booster') === 2,
    "the fixture's ladder priced its own two cards",
  )
  const again = localcatalog.applyReleaseLines()
  check(again.every((r) => r.result.rebuilt.length === 0), 'a second apply rebuilds nothing')

  console.log('\n4. a save from before the registry is migrated, not re-applied')
  // Only the lines that existed before the registry have an old key to migrate;
  // the fixture is not one of them and must be left alone.
  const legacy = RELEASE_LINES.filter((l) => l.legacyMarker !== null)
  check(legacy.length === shipped.size, `every shipped line carries its pre-registry key (${legacy.length})`)
  for (const line of legacy) {
    db.prepare('DELETE FROM meta WHERE key = ?').run(line.marker)
    setMeta(line.legacyMarker!, line.data.release)
  }
  const migrated = localcatalog.applyReleaseLines()
  check(migrated.every((m) => m.result.rebuilt.length === 0), 'no line re-applied on a save whose old markers already matched')
  for (const line of legacy) check(getMeta(line.marker) === line.data.release, `[${line.id}] old marker copied to ${line.marker}`)
  check(getMeta(jp.marker) === JP_AUDIT.release, `[${jp.id}] has no old key and was not treated as one`)

  console.log('\n5. a set whose pull table went missing heals from the file, not the era template')
  // The marker matching is exactly the case where a table can be gone anyway: a run
  // that applied the line while a set's products were being written, or a table
  // cleared afterwards. The heal has to put back the ladder the file publishes, so
  // the proof is that the rows come back slot for slot — a rarity regroup would
  // return the same cards with different slots and flat weights.
  const tableRows = (setId: string) =>
    db
      .prepare('SELECT card_id, slot, weight FROM pack_product_cards WHERE pack_product_id = ? ORDER BY card_id')
      .all(`${setId}-booster`) as { card_id: string; slot: string; weight: number }[]
  const host = RELEASE_LINES.flatMap((line) => Object.keys(line.data.ladderPacks ?? {}).map((setId) => ({ line, setId }))).find(
    ({ setId }) => tableRows(setId).length > 0,
  )
  check(Boolean(host), 'a shipped ladder set to lose its table for the test')
  if (host) {
    const published = tableRows(host.setId)
    db.prepare('DELETE FROM pack_product_cards WHERE pack_product_id = ?').run(`${host.setId}-booster`)
    check(tableRows(host.setId).length === 0, `[${host.setId}] its ${published.length} rows cleared, its wrapper still on the shelf`)
    const healed = localcatalog.applyReleaseLines()
    const result = healed.find((r) => r.line === host.line.id)!.result
    check(
      result.rebuilt.length === 1 && result.rebuilt[0] === host.setId,
      `[${host.line.id}] healed only the set that lost its table (${result.rebuilt.join(', ') || 'none'})`,
    )
    check(
      healed.filter((r) => r.line !== host.line.id).every((r) => r.result.rebuilt.length === 0),
      'every other line rebuilt nothing',
    )
    const restored = tableRows(host.setId)
    check(
      restored.length === published.length && JSON.stringify(restored) === JSON.stringify(published),
      `${restored.length} rows restored from the file, slot for slot`,
    )
    check(restored.some((r) => r.weight !== 1), 'the restored weights are the published shares, not a flat pool')
    check(getMeta(host.line.marker) === host.line.data.release, 'the marker still says applied, so nothing was re-walked')
    check(localcatalog.applyReleaseLines().every((r) => r.result.rebuilt.length === 0), 'a second boot heals nothing')
  }

  console.log('\n6. status reports each line, and a cleared marker reads unapplied')
  const statuses = localcatalog.releaseStatuses()
  check(statuses.length === RELEASE_LINES.length, `${statuses.length} status row(s)`)
  check(statuses.every((s) => s.applied), 'every line reads as applied')
  db.prepare('DELETE FROM meta WHERE key = ?').run(RELEASE_LINES[0].marker)
  const stale = localcatalog.releaseStatuses().find((s) => s.line === RELEASE_LINES[0].id)
  check(stale?.applied === false, `[${stale?.line}] reads unapplied once its marker is gone`)

  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  db.close()
  fs.rmSync(HOME, { recursive: true, force: true })
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
