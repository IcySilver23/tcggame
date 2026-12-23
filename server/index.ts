import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { markCatalogChanged } from './lib/derived-cache'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { variantTag } from '../src/variant-label'
import { db, getMeta, setMeta, getSetting, setSetting, logActivity, nowIso } from './lib/db'
import { gameDayMs, gameDayStart, gameDayEnd, gameDayNumber, gameDayHours, resetGameDayCache } from './lib/gameday'
import { clockOffsetMs, installClock } from './lib/clock'
import * as sync from './services/sync'
import * as acquisitions from './services/acquisitions'
import * as promoevents from './services/promoevents'
import * as promoproducts from './services/promoproducts'
import * as market from './services/market'
import * as daypass from './services/daypass'
import * as deliveries from './services/deliveries'
import { portfolio } from './services/portfolio'
import { marketMoves } from './services/price-moves'
import { refreshBenchmarkCache, benchmarkStatus } from './services/benchmark'
import * as packs from './services/packs'
import * as productManifest from './services/product-manifest'
import * as gmpacks from './services/gmpacks'
import * as binders from './services/binders'
import * as pricesources from './services/pricesources'
import * as grading from './services/grading'
import * as auth from './services/auth'
import * as prebuy from './services/prebuy'
import * as substats from './services/substats'
import * as trading from './services/trading'
import * as conventions from './services/conventions'
import * as vendor from './services/vendor'
import * as shows from './services/shows'
import * as franchise from './services/franchise'
import * as loyalty from './services/loyalty'
import * as rival from './services/rival'
import * as achievements from './services/achievements'
import * as pricingintel from './services/pricingintel'
import * as shop from './services/shop'
import * as finance from './services/finance'
import * as staff from './services/staff'
import * as bulk from './services/bulk'
import * as grabbags from './services/grabbags'
import * as repacks from './services/repacks'
import * as lending from './services/lending'
import * as pnl from './services/pnl'
import * as shopstats from './services/shopstats'
import * as polish from './services/polish'
import * as tax from './services/tax'
import * as accountant from './services/accountant'
import * as salesTax from './services/salestax'
import * as auctions from './services/auctions'
import * as estate from './services/estate'
import * as storage from './services/storage'
import * as vault from './services/vault'
import * as buylist from './services/buylist'
import * as autosell from './services/autosell'
import * as pawn from './services/pawn'
import * as yardsale from './services/yardsale'
import * as estatebuyout from './services/estatebuyout'
import { applyReleaseLines, backfillSetRegions, reapplyLadderTables } from './services/localcatalog'
import { removeLegacyChineseSets } from './services/chineseSetRemoval'
import * as forum from './services/forum'
import * as wishlistAgents from './services/wishlistagents'
import * as psarush from './services/psarush'
import * as liveshopping from './services/liveshopping'
import { conventionSummary, backfillAcquiredRefs } from './services/convention-summary'
import { netWorthSeries, backfillNetWorthHistory, recordSnapshot } from './services/networth'
import { collectorStats } from './services/collector-stats'
import * as packbattles from './services/packbattles'
import * as tcgdecks from './services/tcgdecks'
import * as tcgdeckimport from './services/tcgdeckimport'
import * as tcgbattlehub from './services/tcgbattlehub'
import * as tcgranked from './services/tcgranked'
import * as tcgtournaments from './services/tcgtournaments'
import * as tcgevents from './services/tcgevents'
import * as tournaments from './services/tournaments'
import * as streaming from './services/streaming'
import * as stacks from './services/stacks'
import * as tcgcsv from './services/tcgcsv'
import * as sponsors from './services/sponsors'
import * as resale from './services/resale'
import * as sellroutes from './services/sellroutes'
import { deckGuardCard } from './services/deckguard'
import * as ebay from './services/ebay'
import * as shipping from './services/shipping'
import * as schedule from './services/schedule'
import * as sealed from './services/sealed'
import * as dailydeals from './services/dailydeals'
import * as shelfEv from './services/shelf-ev'
import * as tillgift from './services/tillgift'
import { PROMO_SET_SQL, PROMO_SETLIST_ID, isPromoSetId } from './catalog/promo-sets'
import * as shopCatalog from './services/shop-catalog'
import * as shopShelf from './services/shop-shelf-cache'
import * as sealedfutures from './services/sealedfutures'
import * as supplies from './services/supplies'
import * as insurance from './services/insurance'
import * as floor from './services/floor'
import * as local from './services/local'
import * as regimes from './services/regimes'
import * as seasonal from './services/seasonal'
import * as demographics from './services/demographics'
import * as breaks from './services/breaks'
import * as savebackup from './services/savebackup'
import * as savereset from './services/savereset'
import * as academy from './services/academy'
import * as releaseGift from './services/releaseGift'
import * as advent from './services/advent'
import * as updater from './services/updater'
import * as fleamarket from './services/fleamarket'
import * as today from './services/today'
import { resolvePrice, gradedPrices, round2, CONDITION_MULT } from './services/market'
import type { Condition } from './services/market'

// The save's clock (lib/clock) is installed before anything is served: it
// carries any game-days a paid day pass has skipped, and every service's day
// key, deadline and timestamp reads it through Date.
installClock()

const app = new Hono()
const PORT = Number(process.env.TCGLIFE_PORT || 8787) // ignore ambient PORT (dev proxies expect 8787)

// App version — injected at SEA build time by esbuild --define (see
// scripts/build-exe.sh). Dev runs via tsx have no define, so fall back to the
// package.json version, which tracks the same source the build scripts use.
declare const __TCGLIFE_VERSION__: string | undefined
import pkg from '../package.json'
import * as notify from './services/notify'
const APP_VERSION: string = typeof __TCGLIFE_VERSION__ !== 'undefined' ? __TCGLIFE_VERSION__ : (pkg as { version: string }).version
const MOBILE = process.env.TCGLIFE_MOBILE === '1'

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

app.post('/api/settings/day-length', async (c) => {
  const body = await c.req.json<{ hours?: number }>().catch(() => ({}) as { hours?: number })
  const hours = Number(body?.hours)
  if (hours !== 2 && hours !== 12 && hours !== 24) return c.json({ error: 'Day length must be 2, 12 or 24 hours' }, 400)
  setSetting('dayLengthHours', String(hours))
  resetGameDayCache()
  // Switching length changes the day-key format, so gates stamped under the old
  // length simply do not match and re-roll once at the next boundary. Nothing
  // else is stored per-length.
  logActivity('system', hours === 2
    ? '📅 Game days now run 2 real hours — the daily heartbeat (rent, wear, snapshots, grading) fires twelve times per real day.'
    : hours === 12
      ? '📅 Game days now run 12 real hours — the daily heartbeat fires twice per real day.'
      : '📅 Game days now run 24 real hours — the daily heartbeat is back to one pass per real day.')
  return c.json({ ok: true, hours })
})

function ensureGameState() {
  const row = db.prepare('SELECT id FROM game_state WHERE id = 1').get()
  if (!row) {
    db.prepare('INSERT INTO game_state (id, cash, created_at, last_tick_at) VALUES (1, 1000, ?, ?)').run(nowIso(), nowIso())
    logActivity('system', 'Welcome to TCG Life. $1,000 starting cash. The market is waiting.')
  }
}

// One-time rebalance for the 12h game-day clock (v0.5.61): wages and loan
// rates stored before the switch were per 24h-day; halve them so REAL-day
// cost pressure stays where it was tuned. Flag-guarded, so it runs once per
// save and is a no-op on saves born after the switch.
function migratePerDayCostsTo12hClock() {
  if (getMeta('econ:12hDay') === '1') return
  db.transaction(() => {
    db.prepare('UPDATE shop_employees SET wage = wage / 2').run()
    db.prepare('UPDATE franchise SET manager_wage = manager_wage / 2').run()
    if ((db.prepare("SELECT COUNT(*) AS n FROM meta WHERE key = 'chain:districtManager'").get() as { n: number }).n > 0) {
      const dm = JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'chain:districtManager'").get() as { value: string }).value) as { wage: number }
      dm.wage = round2(dm.wage / 2)
      db.prepare("UPDATE meta SET value = ? WHERE key = 'chain:districtManager'").run(JSON.stringify(dm))
    }
    db.prepare('UPDATE regional_managers SET wage = wage / 2').run()
    db.prepare('UPDATE loans SET rate_daily = rate_daily / 2').run()
    db.prepare('UPDATE pawn_loans SET rate_daily = rate_daily / 2').run()
    setMeta('econ:12hDay', '1')
  })()
  logActivity('system', '📅 The clock now runs on 12-hour game-days — per-day wages, rents, and interest rebalanced to match.')
}

function ensurePackCatalog() {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO pack_products (id, set_id, name, kind, msrp, market_price, packs, cards_per_pack, release_date, description)
     SELECT @id, @setId, @name, @kind, @msrp, @market, @packs, @cpp, s.release_date, NULL FROM sets s WHERE s.id = @setId`,
  )
  const before = (db.prepare('SELECT COUNT(*) AS n FROM pack_products').get() as { n: number }).n
  const tx = db.transaction(() => {
    for (const p of packs.PRODUCTS) {
      insert.run({
        id: `${p.setId}-${p.kind}`,
        setId: p.setId,
        name: p.name,
        kind: p.kind,
        msrp: p.msrp,
        market: p.kind === 'booster' ? p.msrp : null, // sealed premiums estimated at purchase time
        packs: p.packs,
        cpp: p.cardsPerPack,
      })
    }
  })
  tx()
  const minis = gmpacks.ensureMiniPacks()
  const after = (db.prepare('SELECT COUNT(*) AS n FROM pack_products').get() as { n: number }).n
  if (after > before) markCatalogChanged()
  console.log('[server] pack catalog seeded:', packs.PRODUCTS.length, 'products +', minis, 'General Mills mini packs')
}

// The catalog ships the three 30th Celebration RGB Mews mistagged as Common.
// They are the set's undocumented phantom secret rares — no set symbol,
// collector numbers R/G/B, ~$3.2k–$4.7k each at ~1 in 12,000 packs per colour.
// Treated as Commons they price like bulk and deal like bulk, so every boot
// repairs the rarity and rebuilds that set's pull table to match. Idempotent.
function repairPhantomRarities() {
  const updated = db
    .prepare(
      `UPDATE cards SET rarity = 'RGB Rare'
       WHERE id IN ('me55-R', 'me55-G', 'me55-B') AND (rarity IS NULL OR rarity <> 'RGB Rare')`,
    )
    .run().changes
  if (updated > 0) {
    packs.buildPullTable('me55', 10)
    console.log('[server] repaired', updated, 'phantom rarity row(s); rebuilt the me55 pull table')
  }
}

// The rarity ladder and pack blueprints changed shape, so tables built by
// older code are wrong: 30C Pikachus sat in the common pool, Trainer Gallery
// and LEGEND cards dealt like Commons, and no set produced Trainers or Energy
// at all. Rebuild every booster table once per save.
// 6: Scarlet & Violet's Illustration and Special Illustration Rares moved from
//    the rare pool to the second reverse slot, so a table built by 5 would deal
//    them from the wrong slot (and leave the new pool empty).
// 7: the nine subset-only products and Celebrations got their own pack
//    blueprints; a table built by 6 files those cards as hits and would deal a
//    single-card pack.
// 8: the bonus subsets moved into their host sets' packs, so host tables built
//    by 7 lack the subset pool and would never show those cards.
// 9: WotC packs stopped reserving an Energy slot their set never printed and a
//    reverse slot the era never dealt; McDonald's 2021/22, Detective Pikachu
//    and Dragon Vault got their real four/five-card shapes, and Dragon Vault's
//    whole set is filed as foil.
// 10: Prismatic Evolutions, Black Bolt and White Flare moved onto their own
//    measured tier ladders, so tables built by 9 still deal the era's rates.
// 11: the 30th Celebration UPC now opens its Classic Collection wrapper too, so
//    the subset needs the three-card table nothing else built for it.
// 12: Celebrations deals its Classic Collection reprint in the third slot and its
//    measured V/VMAX/full-art/secret ladder, so a table built by 11 has no subset
//    pool (no Celebrations wrapper could produce a reprint) and files the gold
//    secret Mew in the plain holo pool.
// 13: every hit tier is resolved through `tierOddsSource`, which matches labels
//    ignoring case and separators, and the tiers that were falling through to the
//    legacy table now have researched figures: EX-era ex cards 1 in 18 (was 1 in
//    17 on the table plus Power Keepers filed under DP), ACE SPEC 1 in 18-24
//    (was 1 in 50), BREAK 1 in 11 (was 1 in 33), Shining Legends' Shining 1 in
//    11.3 and its whole ladder, Crown Zenith's full rare-slot ladder, Amazing
//    Rare 1 in 17.5 and Ascended Heroes' Mega Attack Rare, which arrived labelled
//    MEGA_ATTACK_RARE and so never matched its 1-in-29 override.
// 14: Amazing Rare has a row of its own per set (Vivid Voltage 1 in 17.5,
//    Shining Fates 1 in 17.4) instead of the era profile handing one set the
//    other's count.
// 15: Shining Fates' remaining rare-slot rows are its own counts (V 1 in 9.2
//    against the era's 1 in 5.3, VMAX 1 in 18.4, full art 1 in 30.8, rainbow 1
//    in 84), so its table no longer deals Sword & Shield's ladder.
function migratePullTableRarities() {
  const VERSION = '15'
  if (getMeta('packs:tableVersion') === VERSION) return
  sealed.ensureFullCatalog()
  const ids = db
    .prepare(`SELECT s.id FROM sets s WHERE EXISTS (SELECT 1 FROM pack_products p WHERE p.id = s.id || '-booster')`)
    .all() as { id: string }[]
  let n = 0
  for (const { id } of ids) {
    try {
      packs.buildPullTable(id, 10)
      n++
    } catch (err) {
      console.warn('[packs] pull table rebuild failed for', id, err instanceof Error ? err.message : err)
    }
  }
  packs.buildInBoxSubsetTables()
  setMeta('packs:tableVersion', VERSION)
  console.log(`[packs] rebuilt ${n} pull table(s) on the real rarity ladder`)
}

function rebuildPullTables() {
  // Products must exist before pull tables (FK constraint) — every synced set
  // gets era-appropriate products, then a booster pull table. Rebuild ALL
  // booster tables, not just missing ones — classifier fixes must be able to
  // repair tables built by older code.
  sealed.ensureFullCatalog()
  const setIds = db.prepare(`
    SELECT DISTINCT c.set_id AS id FROM cards c
    JOIN pack_products pp ON pp.id = c.set_id || '-booster'
  `).all() as { id: string }[]
  for (const { id } of setIds) {
    try { packs.buildPullTable(id) } catch (e) { console.error('[packs] pull table failed for', id, e) }
  }
  // The subset wrappers a box holds have no product row, so the query above
  // never reaches them; build those tables explicitly.
  packs.buildInBoxSubsetTables()
  setMeta('pullTablesBuiltAt', nowIso())
}

/**
 * A set can have its cards, a booster row, and no table of its own: the table was
 * built before `ensureFullCatalog` grew that row, and `rebuildPullTables` only
 * runs again when the cards sync — which for a finished set is never. Every box
 * of it then sat on the shelf, priced, and answered "Pull table missing" on the
 * rip, which is what Generations, Double Crisis, Dragon Vault and the 30th
 * Celebration UPC looked like on a played save. `rollPack` now builds a table at
 * the moment a rip needs one; this heals the same hole for everything that reads
 * the table without rolling it — the shelf's estimates, the odds and the battle
 * pools — so a box is priced off its real packs from the first boot.
 */
function buildMissingPullTables() {
  sealed.ensureFullCatalog()
  const missing = db.prepare(`
    SELECT DISTINCT pp.set_id AS setId FROM pack_products pp
    WHERE EXISTS (SELECT 1 FROM cards c WHERE c.set_id = pp.set_id)
      AND EXISTS (SELECT 1 FROM pack_products b WHERE b.id = pp.set_id || '-booster')
      AND NOT EXISTS (SELECT 1 FROM pack_product_cards pc WHERE pc.pack_product_id = pp.set_id || '-booster')
  `).all() as { setId: string }[]
  for (const { setId } of missing) {
    try {
      packs.buildPullTable(setId)
      console.log(`[packs] built the missing pull table for ${setId}`)
    } catch (e) {
      console.error('[packs] missing pull table failed for', setId, e)
    }
  }
}

function maybeRebuildPullTables() {
  const builtAt = getMeta('pullTablesBuiltAt')
  const cardsSynced = getMeta('cardsLastSyncedAt')
  if (!builtAt || (cardsSynced && cardsSynced > builtAt)) rebuildPullTables()
  buildMissingPullTables()
  // Rebuilding a table regroups it by rarity, which is not how a wrapper with a
  // published ladder is collated. The released ladders go back on top every boot,
  // so a first install and an updated save deal the same packs.
  reapplyLadderTables()
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function jsonRows<T>(rows: T[]) { return rows }

function cardWithPrices(row: Record<string, unknown>): Record<string, unknown> {
  const cardId = row.id as string
  const price = resolvePrice(cardId)
  return { ...row, price }
}

// ---------------------------------------------------------------------------
// Game state / sync
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// What's New — the in-game changelog. Versions ship in CHANGELOG.json (bundled
// at build time); the save remembers which version it last caught up to.
import changelogData from '../CHANGELOG.json'
type ChangelogEntry = { version: string; date: string; title: string; highlights?: string[]; categories?: { name: string; items: string[] }[]; features: string[] }
const CHANGELOG = (changelogData as { entries: ChangelogEntry[] }).entries

// Card art on the app's own origin, for anything that has to READ the pixels.
//
// images.pokemontcg.io sends no Access-Control-Allow-Origin, so a browser can
// display a card but cannot copy it into a canvas from another origin — which is
// exactly what the foil renderer and the dev holofoil inspector must do. Without
// this, the overlay silently degrades to "no foil" and the inspector has nothing
// to inspect. Read-only, path-restricted, one upstream image per request.
app.get('/api/art/:setId/:file', async (c) => {
  const setId = c.req.param('setId')
  const file = c.req.param('file')
  if (!/^[a-z0-9]+$/i.test(setId) || !/^[a-z0-9_]+(\.png)?$/i.test(file)) return c.text('bad request', 400)
  const name = file.endsWith('.png') ? file : `${file}.png`
  const upstream = await fetch(`https://images.pokemontcg.io/${setId}/${name}`).catch(() => null)
  if (upstream && upstream.ok) {
    const bytes = new Uint8Array(await upstream.arrayBuffer())
    return c.body(bytes, 200, {
      'content-type': upstream.headers.get('content-type') ?? 'image/png',
      'cache-control': 'public, max-age=86400',
    })
  }
  // Not every card is hosted there. The locally-seeded releases (Delta Reign, the
  // 30th Celebration products) and anything else synced from another source keep
  // their artwork on a different CDN, and a 404 here is not a cosmetic miss: the
  // overlay cannot read a cross-origin image, so it draws nothing and that card
  // loses its foil. Serve whatever image the card row actually points at.
  const cardId = `${setId}-${file.replace(/\.png$/i, '')}`
  const row = db
    .prepare('SELECT image_large, image_small FROM cards WHERE id = ?')
    .get(cardId) as { image_large: string | null; image_small: string | null } | undefined
  const source = row?.image_large ?? row?.image_small ?? null
  if (!source) return c.text('not found', 404)
  // Some rows point at artwork shipped with the build (`/catalog-art/...`, the
  // Simplified Chinese scans and Gem Pack wrappers no CDN hosts). Those are files
  // on this machine, not a URL this process can fetch: in dev the browser loads
  // them from Vite, and the API is a separate origin.
  if (source.startsWith('/')) {
    const rel = source.replace(/^\/+/, '')
    if (rel.includes('..')) return c.text('bad request', 400)
    const roots = [process.cwd(), APP_ROOT].flatMap((root) => [
      path.join(root, 'public', rel),
      path.join(root, 'dist', rel),
    ])
    const file = roots.find((p) => fs.existsSync(p))
    if (!file) return c.text('not found', 404)
    const ext = path.extname(file).toLowerCase()
    const type = ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png'
    return c.body(fs.readFileSync(file), 200, { 'content-type': type, 'cache-control': 'public, max-age=86400' })
  }
  const image = await fetch(source).catch(() => null)
  if (!image || !image.ok) return c.text('not found', 404)
  const bytes = new Uint8Array(await image.arrayBuffer())
  return c.body(bytes, 200, {
    'content-type': image.headers.get('content-type') ?? 'image/png',
    'cache-control': 'public, max-age=86400',
  })
})

// Sealed-product art on the app's own origin, for the same reason as card art:
// something has to READ the pixels.
//
// TCGplayer normalises a wrapper photo onto a padded canvas — a Celestial Storm
// booster arrives as 356×400 with the pack itself only at x 86–270, y 34–368, so
// 24% of the width is white margin down each side. The tear screen used to size
// itself to that photo, which drew the pack as a small island in a white card and
// left the SWIPE handle sitting on the margin instead of the crimped edge. The
// CDN sends no Access-Control-Allow-Origin, so the browser can show the image but
// cannot measure the printed edge; through here it can. Read-only, one upstream
// image per request, restricted to the CDN that serves every product photo.
app.get('/api/packart', async (c) => {
  const raw = c.req.query('u')
  if (!raw) return c.text('bad request', 400)
  let url: URL
  try { url = new URL(raw) } catch { return c.text('bad request', 400) }
  if (url.protocol !== 'https:' || url.hostname !== 'tcgplayer-cdn.tcgplayer.com') return c.text('host not allowed', 403)
  const image = await fetch(url.toString()).catch(() => null)
  if (!image || !image.ok) return c.text('not found', 404)
  const bytes = new Uint8Array(await image.arrayBuffer())
  return c.body(bytes, 200, {
    'content-type': image.headers.get('content-type') ?? 'image/jpeg',
    'cache-control': 'public, max-age=86400',
  })
})

app.get('/api/changelog', (c) => c.json({ current: APP_VERSION, entries: CHANGELOG }))

// Tells the page whether a desktop server is present. On a phone-only install
// this route answers with the app shell, so the page starts its local worker.
app.get('/api/ping', (c) => c.json({ ok: true, runtime: 'tcg-life-server', mobile: MOBILE }))

// In-place updates from the GitHub release page (or a newer setup in
// Downloads). The check is read-only and cached; apply downloads the release's
// installer, launches a detached helper and then exits so the setup can replace
// this exe. The next launch reads the marker in %LOCALAPPDATA%\TCGLife and opens
// What's New by itself.
app.get('/api/update', async (c) => {
  if (MOBILE) return c.json({ currentVersion: APP_VERSION, available: false, justUpdated: null, canSelfUpdate: false })
  return c.json(await updater.checkForUpdate(APP_VERSION))
})

app.post('/api/update/apply', async (c) => {
  const body = await c.req.json<{ version?: string }>().catch(() => ({}) as { version?: string })
  try {
    const result = await updater.beginUpdate(APP_VERSION, String(body?.version ?? ''))
    // Answer first, then let go of the exe. The host watchdog closes the window
    // and the updater helper waits for that before running Inno Setup.
    setTimeout(() => process.exit(0), 1200)
    return c.json({ ok: true, ...result })
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : 'Update failed' }, 400)
  }
})

app.post('/api/update/seen', (c) => {
  updater.clearAppliedUpdate()
  return c.json({ ok: true })
})

// A portable copy cannot replace its own exe, so the offer opens the release
// page instead of promising an install.
app.post('/api/update/open-release', async (c) => {
  const body = await c.req.json<{ url?: string }>().catch(() => ({}) as { url?: string })
  return c.json({ ok: true, url: updater.openReleasePage(body?.url) })
})

// The sidebar badge only compares versions — it does not need every feature
// paragraph. The full log stays for the What's New panel.
app.get('/api/changelog/summary', (c) =>
  c.json({ current: APP_VERSION, versions: CHANGELOG.map((e) => e.version) }),
)

// Notifications — the header bell. A short list, newest first, with read state.
app.get('/api/notifications', (c) => {
  notify.prune()
  return c.json(notify.list(40))
})

app.post('/api/notifications/read', async (c) => {
  const body = await c.req.json<{ id?: number }>().catch(() => ({}) as { id?: number })
  if (body && typeof body.id === 'number') notify.markRead(body.id)
  return c.json({ ok: true, unread: notify.unreadCount() })
})

app.post('/api/notifications/read-all', (c) => {
  notify.markAllRead()
  return c.json({ ok: true, unread: 0 })
})

app.get('/api/changelog/seen', (c) => {
  // A save with play history that never opened the changelog is a RETURNING
  // player — the badge invites them in. A fresh save stays quiet.
  const veteran =
    (db.prepare('SELECT COUNT(*) n FROM sale_history').get() as { n: number }).n > 0 ||
    (db.prepare('SELECT COUNT(*) n FROM inventory').get() as { n: number }).n > 0
  return c.json({ seen: getMeta('changelog:seenVersion') || null, current: APP_VERSION, veteran })
})

app.post('/api/changelog/seen', async (c) => {
  const body = await c.req.json<{ version?: string }>().catch(() => ({}) as { version?: string })
  const version = body && typeof body === 'object' && body.version ? String(body.version) : APP_VERSION
  setMeta('changelog:seenVersion', version)
  return c.json({ ok: true, seen: version })
})

app.get('/api/state', (c) => {
  ensureGameState()
  maybeRebuildPullTables()
  market.tick()
  resale.resaleTick()
  schedule.calendarTick()
  try { autosell.sweep() } catch (e) { console.error('[autosell] sweep failed:', e) }
  maybeRecordNetWorthSnapshot()
  const state = market.getGameState()
  // collection is priced per-card in JS (price lookup is per-card)
  const invRows = db.prepare(`SELECT card_id, variant, condition, quantity, graded_grade FROM inventory WHERE status IN ('collection','grading')`).all() as { card_id: string; variant: string; condition: string; quantity: number; graded_grade: string | null }[]
  let collectionTotal = 0
  for (const r of invRows) collectionTotal += r.quantity * (r.graded_grade ? market.gradedPriceOf(r.card_id, r.graded_grade).usd : market.valueOf(r.card_id, r.variant, (r.condition as market.Condition) || 'NM'))

  const sealedRows = db.prepare(`SELECT product_id, quantity, cost, condition FROM sealed_inventory WHERE COALESCE(is_fake, 0) = 0
    UNION ALL SELECT product_id, quantity, cost, condition FROM shop_case_sealed`).all() as { product_id: string; quantity: number; cost: number; condition: string }[]
  let sealedValue = 0
  for (const r of sealedRows) {
    const cond = r.condition === 'worn' ? sealedfutures.conditionMultiplier(sealed.priceDetail(r.product_id).oopMonths, 'worn') : sealedfutures.conditionMultiplier(sealed.priceDetail(r.product_id).oopMonths, 'fresh')
    sealedValue += r.quantity * (sealed.priceOf(r.product_id).market || r.cost) * cond // market value at condition — sealed appreciates
  }

  const listedRows = db.prepare(`SELECT card_id, variant, condition, quantity, listing_price FROM inventory WHERE status = 'listed'`).all() as { card_id: string; variant: string; condition: string; quantity: number; listing_price: number | null }[]
  const listedValue = listedRows.reduce((a, r) => a + r.quantity * (r.listing_price ?? market.valueOf(r.card_id, r.variant, (r.condition as market.Condition) || 'NM')), 0)

  // Debt is a negative asset — net worth nets out every outstanding loan,
  // bank line and sealed-desk ticket alike.
  const debt = (db.prepare(`SELECT COALESCE(SUM(balance),0) AS n FROM loans WHERE status = 'active'`).get() as { n: number }).n
    + (db.prepare(`SELECT COALESCE(SUM(balance),0) AS n FROM sealed_loans WHERE status = 'active'`).get() as { n: number }).n
  // …and a building you own is a positive one (v0.5.97). The mortgage is
  // already inside debt, so buying nets to ~zero and paying it off gains.
  const building = (db.prepare(`SELECT COALESCE(MAX(deed_price),0) AS n FROM shop`).get() as { n: number }).n

  const syncP = sync.getSyncProgress()
  const cardCount = (db.prepare('SELECT COUNT(*) AS n FROM cards').get() as { n: number }).n
  const setCount = (db.prepare('SELECT COUNT(*) AS n FROM sets').get() as { n: number }).n
  const binderStats = binders.getStats()
  // Play-history counters that drive the nav's progressive unlocks — a fresh
  // save sees a short sidebar; each system appears as the save earns it.
  const progress = {
    cardsOwned: (db.prepare(`SELECT COALESCE(SUM(quantity),0) AS n FROM inventory WHERE status IN ('collection','grading','listed')`).get() as { n: number }).n,
    salesCount: (db.prepare('SELECT COUNT(*) AS n FROM sale_history').get() as { n: number }).n,
    followers: (db.prepare('SELECT COALESCE((SELECT followers FROM stream_stats LIMIT 1), 0) AS n').get() as { n: number }).n,
    hasShop: !!db.prepare('SELECT id FROM shop WHERE id = 1').get(),
    // Set by the first lot bought off the Resale Desk (resale.ts). The desk's
    // cash gate is a save-up, not a condition you keep after spending it.
    hasResale: getMeta('resale:boughtIn') === '1',
  }
  // The starting tutorial watches real save counts so each guided task ticks
  // itself after the player does the work. Read-only: nothing here writes.
  const tutorialLoop = {
    sealed: (db.prepare(`SELECT (SELECT COALESCE(SUM(quantity),0) FROM sealed_inventory WHERE COALESCE(is_fake, 0) = 0) + (SELECT COALESCE(SUM(quantity),0) FROM shop_case_sealed) AS n`).get() as { n: number }).n,
    openedPacks: (db.prepare("SELECT COUNT(DISTINCT session_id) AS n FROM pull_history WHERE owner = 'player'").get() as { n: number }).n,
    sales: progress.salesCount,
  }

  // The in-game day clock: a game-day is 2 real hours by default (the length is
  // a setting — see lib/gameday), and rent, wear, disasters, save snapshots and
  // the rest of the daily heartbeat all gate on its key. Progress = how far
  // through the CURRENT game-day we are, so the HUD bar fills toward the next
  // rent day / snapshot / wear pass.
  const now = new Date()
  const dayStart = gameDayStart(now)
  const dayProgress = (now.getTime() - dayStart.getTime()) / gameDayMs()
  const dayNumber = gameDayNumber(state.created_at || now.toISOString(), now)

  // Waiting-verdict counters: arrived auth tickets and finished grading jobs
  // the player hasn't seen yet. The sidebar's Inventory row and the view's tab
  // chips badge these so lab results are never missed now that reveals don't
  // auto-pop mid-session.
  const counters = {
    authVerdicts: (db.prepare(`SELECT COUNT(*) AS n FROM auth_tickets WHERE status = 'arrived'`).get() as { n: number }).n,
    gradingReady: (db.prepare(`SELECT COUNT(*) AS n FROM inventory WHERE status = 'grading' AND graded_grade IS NOT NULL`).get() as { n: number }).n,
  }

  return c.json({
    cash: round2(state.cash),
    collectionValue: round2(collectionTotal),
    inventoryValue: round2(listedValue + sealedValue),
    netWorth: round2(state.cash + collectionTotal + listedValue + sealedValue - debt + building),
    day: {
      number: dayNumber,
      progress: Math.min(1, Math.max(0, dayProgress)),
      resetsAt: gameDayEnd(now).toISOString(),
      lengthHours: gameDayHours(),
      // A paid day pass moves this save's clock; the page adopts the same shift
      // so its countdowns measure the server's "now". The ticket is flat, and
      // what a skipped day's claim owes rides in the deal rows themselves.
      skipFee: daypass.dayPassFee(),
      offsetMs: clockOffsetMs(),
    },
    sync: { ...syncP, cardCount, setCount, lastSnapshotAt: getMeta('lastSnapshotAt'), delta: sync.catalogDeltaStatus() },
    binders: binderStats,
    // The trade screen caps its picker at this before the server ever sees the
    // offer, so the limit comes from the one place that enforces it.
    trade: { maxOfferCards: trading.MAX_OFFER_CARDS },
    progress,
    tutorialLoop,
    counters,
    // Claimable Academy rewards, so the sidebar can badge the row from any
    // screen instead of leaving a finished chapter unpaid and unnoticed.
    academyReady: academy.academyReadyCount(),
    apiConfigured: Boolean(process.env.POKEMONTCG_API_KEY || getSetting('pokemontcgApiKey')),
    haggledOnce: getMeta('haggledOnce') === '1',
    // The starting tutorial only offers itself to saves with no play history
    // yet — veterans upgrading the app never get a welcome popup. A save that
    // reset itself back to fresh will see it again (a fresh start is a fresh
    // start), and Settings can always replay it on demand.
    tutorialEligible:
      (db.prepare('SELECT COUNT(*) n FROM sale_history').get() as { n: number }).n === 0 &&
      (db.prepare('SELECT COUNT(*) n FROM inventory').get() as { n: number }).n === 0,
    // Settings → Tutorial arms a replay even on a save with play history.
    tutorialReplayPending: getMeta('tut:startReplay') === '1',
    // A tour in progress survives the first pack opening, which ends eligibility.
    tutorialActive: getMeta('tut:startActive') === '1',
    tutorials: {
      start: getMeta('tut:start') === '1',
      local: getMeta('tut:local') === '1',
      auction: getMeta('tut:auction') === '1',
      storage: getMeta('tut:storage') === '1',
      resale: getMeta('tut:resale') === '1',
      convention: getMeta('tut:convention') === '1',
      ebay: getMeta('tut:ebay') === '1',
      buylist: getMeta('tut:buylist') === '1',
      pawn: getMeta('tut:pawn') === '1',
      yard: getMeta('tut:yard') === '1',
      live: getMeta('tut:live') === '1',
      shipping: getMeta('tut:shipping') === '1',
      estate: getMeta('tut:estate') === '1',
      auth: getMeta('tut:auth') === '1',
      futures: getMeta('tut:futures') === '1',
    },
  })
})

app.get('/api/sync/progress', (c) => c.json(sync.getSyncProgress()))

// Starting-tutorial completion — flipped when the player finishes (or skips)
// the welcome walkthrough, so it never re-appears on this save.
app.post('/api/tutorials/start/begin', (c) => {
  setMeta('tut:startActive', '1')
  return c.json({ ok: true })
})

app.post('/api/tutorials/start/done', (c) => {
  setMeta('tut:start', '1')
  setMeta('tut:startReplay', '')
  setMeta('tut:startActive', '')
  return c.json({ ok: true })
})

// Replay the welcome walkthrough — clears the done flag and arms a replay so
// it opens on any save, including one with play history. (The per-surface
// first-use tips are server-side usage flags and deliberately not reset.)
app.post('/api/tutorials/start/replay', (c) => {
  setMeta('tut:start', '')
  setMeta('tut:startReplay', '1')
  setMeta('tut:startActive', '')
  return c.json({ ok: true })
})

// The one-time 1.0 beta thank-you gift. GET reports whether this save has
// claimed it; POST pays the cash and writes the claim flag in one transaction.
app.get('/api/release-gift', (c) => c.json(releaseGift.releaseGiftState()))
app.post('/api/release-gift/claim', (c) => {
  const r = releaseGift.claimReleaseGift()
  if (!r.ok) return c.json(r, 400)
  return c.json(r)
})

// The Advent Calendar — 24 December doors, one per real-world day, each paying
// once per calendar year on this save.
app.get('/api/advent', (c) => c.json(advent.state()))
app.post('/api/advent/claim', async (c) => {
  const body = await c.req.json<{ door?: number }>().catch(() => ({ door: 0 }))
  const r = advent.claimDoor(Number(body.door))
  if (!r.ok) return c.json(r, 400)
  return c.json(r)
})

// The Collector's Academy — the optional advanced course, now a checklist of
// real work per chapter. The state is per save; a chapter pays its reward once,
// and the graduation bonus is paid when the tenth lands. Replaying pays nothing
// extra.
app.get('/api/academy', (c) => c.json(academy.academyState()))
app.post('/api/academy/chapter', async (c) => {
  const body = await c.req.json<{ id?: string }>().catch(() => ({ id: '' }))
  const r = academy.completeChapter(String(body.id || ''))
  if (!r.ok) return c.json(r, 400)
  return c.json(r)
})
// One question per chapter. The choice goes up, the verdict comes back; the
// answer itself never reaches the browser.
app.post('/api/academy/answer', async (c) => {
  const body = await c.req
    .json<{ chapter?: string; step?: string; choice?: number }>()
    .catch(() => ({ chapter: '', step: '', choice: -1 }))
  const r = academy.answerStep(String(body.chapter || ''), String(body.step || ''), Number(body.choice))
  if (!r.ok) return c.json(r, 400)
  return c.json(r)
})
// "I already know this." A skip pays nothing and counts for nothing; it only
// stops the page asking. Reversible.
app.post('/api/academy/skip', async (c) => {
  const body = await c.req.json<{ id?: string; skipped?: boolean }>().catch(() => ({ id: '', skipped: true }))
  const r = academy.setChapterSkipped(String(body.id || ''), body.skipped !== false)
  if (!r.ok) return c.json(r, 400)
  return c.json(r)
})
app.post('/api/academy/reset', (c) => c.json(academy.resetAcademy()))

app.post('/api/sync/restart', (c) => {
  setMeta('sync:set', '') // reset checkpoint
  sync.startSyncLoop()
  return c.json({ ok: true })
})

// Weekly catalog delta-sync — status + manual "check for new sets now" trigger.
app.get('/api/sync/delta', (c) => c.json(sync.catalogDeltaStatus()))
app.post('/api/sync/delta', async (c) => {
  const r = await sync.runCatalogDelta()
  return c.json(r, r.ran ? 200 : 400)
})

app.get('/api/activity', (c) => {
  const rows = db.prepare('SELECT * FROM activity_log ORDER BY id DESC LIMIT 50').all() as (Record<string, unknown> & { href?: string | null })[]
  return c.json(rows)
})

// ---------------------------------------------------------------------------
// Sets & cards
// ---------------------------------------------------------------------------

app.get('/api/sets', (c) => {
  // A language filter is how the Simplified Chinese line becomes a line rather
  // than 16 rows you scroll past (roadmap 2.0, phase 0.1).
  const language = c.req.query('language') || null
  // One pass for owned counts rather than a correlated subquery per set: the
  // gallery needs a completion bar on every row, and it needs to be cheap
  // enough to refetch on every visit. Same statuses the set page counts
  // (collection + in-grading), distinct by card so a playset counts once.
  const rows = db.prepare(`
    WITH owned AS (
      SELECT c.set_id, COUNT(DISTINCT i.card_id) AS n
      FROM inventory i JOIN cards c ON c.id = i.card_id
      WHERE i.status IN ('collection','grading')
      GROUP BY c.set_id
    )
    SELECT s.*, COUNT(c.id) AS cards_synced, COALESCE(o.n, 0) AS owned
    FROM sets s
    LEFT JOIN cards c ON c.set_id = s.id
    LEFT JOIN owned o ON o.set_id = s.id
    ${language ? 'WHERE s.language = ?' : ''}
    GROUP BY s.id ORDER BY s.release_date DESC
  `).all(...(language ? [language] : [])) as (Record<string, unknown> & {
    id: string
    cards_synced?: number
    owned?: number
  })[]
  // The promo-only sets are one setlist in the gallery and the collection
  // filter. Their cards keep their real set ids; a direct set page still works.
  const promoRows = rows.filter((r) => isPromoSetId(r.id))
  const base = rows.filter((r) => !isPromoSetId(r.id))
  if (language && language !== 'en') return c.json(jsonRows(base))
  const cards = promoRows.reduce((a, r) => a + (Number(r.cards_synced) || 0), 0)
  const owned = promoRows.reduce((a, r) => a + (Number(r.owned) || 0), 0)
  return c.json(jsonRows([
    ...base,
    {
      id: PROMO_SETLIST_ID,
      name: 'Promos',
      series: 'Promo',
      language: 'en',
      region: 'US',
      cards_synced: cards,
      owned,
      total: cards,
      printed_total: cards,
      release_date: null,
      symbol_url: null,
      logo_url: null,
      ptcgo_code: null,
    },
  ]))
})

app.get('/api/sets/:id', (c) => {
  const setId = c.req.param('id')
  const setRow = db.prepare('SELECT * FROM sets WHERE id = ?').get(setId) as Record<string, unknown> | undefined
  const isPromos = setId === PROMO_SETLIST_ID
  if (!setRow && !isPromos) return c.json({ error: 'Set not found' }, 404)
  const rawCards = (isPromos
    ? db.prepare(`SELECT * FROM cards WHERE set_id IN ${PROMO_SET_SQL} ORDER BY set_id ASC, position ASC`).all()
    : db.prepare('SELECT * FROM cards WHERE set_id = ? ORDER BY position ASC').all(setId)) as Record<string, unknown>[]
  const set = isPromos
    ? {
        id: PROMO_SETLIST_ID,
        name: 'Promos',
        series: 'Promo',
        total: rawCards.length,
        printed_total: rawCards.length,
        release_date: null,
        symbol_url: null,
        logo_url: null,
        ptcgo_code: null,
        language: 'en',
        region: 'US',
      }
    : setRow
  const cards = rawCards.map(cardWithPrices)
  const owned = db.prepare(`SELECT card_id, SUM(quantity) AS qty, condition, variant, status FROM inventory WHERE status IN ('collection','grading') GROUP BY card_id`).all() as { card_id: string; qty: number }[]
  const ownedMap = new Map(owned.map((o) => [o.card_id, o.qty]))
  const withOwned = cards.map((card) => ({
    ...card,
    ownedQty: ownedMap.get(card.id as string) ?? 0,
  })) as unknown as { id: string; price: { usd: number | null }; ownedQty: number; [k: string]: unknown }[]
  const ownedCount = withOwned.filter((x) => x.ownedQty > 0).length
  const total = cards.length
  const missingValue = withOwned.filter((x) => x.ownedQty === 0).reduce((a, x) => a + (x.price.usd ?? 0), 0)
  const totalValue = withOwned.reduce((a, x) => a + (x.price.usd ?? 0) * (x.ownedQty || 0), 0)
  return c.json({
    set,
    cards: withOwned,
    completion: { owned: ownedCount, total, pct: total > 0 ? Math.round((ownedCount / total) * 100) : 0, missingValue: round2(missingValue), collectionValue: round2(totalValue) },
  })
})

app.get('/api/cards/search', (c) => {
  const q = (c.req.query('q') || '').trim()
  const setId = c.req.query('setId')
  const rarity = c.req.query('rarity')
  const type = c.req.query('type')
  const ownedOnly = c.req.query('owned') === '1'
  const promoEventOnly = c.req.query('promoEvent') === '1'
  const sort = c.req.query('sort') || 'price_desc'
  const limit = Math.min(Number(c.req.query('limit') || 60), 250)
  const offset = Number(c.req.query('offset') || 0)

  const where: string[] = []
  const params: unknown[] = []
  if (q) { where.push(`(c.name LIKE ? OR c.number = ? OR s.name LIKE ?)`); params.push(`%${q}%`, q, `%${q}%`) }
  if (setId) {
    if (setId === PROMO_SETLIST_ID) where.push(`c.set_id IN ${PROMO_SET_SQL}`)
    else { where.push('c.set_id = ?'); params.push(setId) }
  }
  if (rarity) { where.push('c.rarity = ?'); params.push(rarity) }
  if (type) { where.push(`c.types LIKE ?`); params.push(`%"${type}"%`) }
  if (ownedOnly) { where.push(`EXISTS (SELECT 1 FROM inventory i WHERE i.card_id = c.id AND i.status IN ('collection','grading'))`) }
  if (promoEventOnly) { where.push(acquisitions.promoEventCardSql('c.id')) }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''

  // Sort on the raw TCGplayer quote as a fast ordering key. The price carried in
  // the response is always the resolved price below, so lists and card sheets
  // cannot show two different values for one card.
  const rawMarketPriceSql = `(SELECT market FROM price_records pr WHERE pr.card_id = c.id AND pr.kind = 'tcgplayer' AND pr.market IS NOT NULL ORDER BY pr.retrieved_at DESC LIMIT 1)`
  const orderSql: Record<string, string> = {
    price_desc: `${rawMarketPriceSql} DESC`, price_asc: `${rawMarketPriceSql} ASC`, name_asc: 'c.name COLLATE NOCASE ASC',
    set_desc: 's.release_date DESC', number_asc: 's.release_date DESC, c.position ASC',
  }
  const sql = `
    SELECT c.*, s.name AS set_name, s.series AS set_series
    FROM cards c JOIN sets s ON s.id = c.set_id
    ${whereSql}
    ORDER BY ${orderSql[sort] ?? orderSql.price_desc} NULLS LAST
    LIMIT ? OFFSET ?`
  const rows = db.prepare(sql).all(...params, limit, offset) as Record<string, unknown>[]
  const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM cards c JOIN sets s ON s.id = c.set_id ${whereSql}`).get(...params) as { n: number }
  // Attach owned quantities for the cards on this page
  const ownedMap = new Map<string, number>()
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id as string)
    const owned = db.prepare(
      `SELECT card_id, SUM(quantity) AS qty FROM inventory WHERE status IN ('collection','grading') AND card_id IN (${ids.map(() => '?').join(',')}) GROUP BY card_id`,
    ).all(...ids) as { card_id: string; qty: number }[]
    for (const o of owned) ownedMap.set(o.card_id, o.qty)
  }
  // Which PRINTINGS the player holds, for the binder's label. A plain copy needs
  // no tag, so only labelled variants (a stamped reverse, the Sequin copy)
  // survive — that keeps the payload small and the label means something.
  const variantMap = new Map<string, { variant: string; label: string; qty: number }[]>()
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id as string)
    const held = db.prepare(
      `SELECT card_id, variant, SUM(quantity) AS qty FROM inventory
       WHERE status IN ('collection','grading') AND card_id IN (${ids.map(() => '?').join(',')})
       GROUP BY card_id, variant`,
    ).all(...ids) as { card_id: string; variant: string; qty: number }[]
    for (const h of held) {
      const label = variantTag(h.variant)
      if (!label) continue
      const list = variantMap.get(h.card_id) ?? []
      list.push({ variant: h.variant, label, qty: h.qty })
      variantMap.set(h.card_id, list)
    }
  }
  const priced = rows.map(cardWithPrices).map((r) => ({
    ...r,
    ownedQty: ownedMap.get(r.id as string) ?? 0,
    ownedVariants: variantMap.get(r.id as string) ?? [],
  }))
  // Real 7-day move from stored quotes (no simulated prices). Null when the
  // card has no quote a week old or no fresh quote to compare with.
  const ids = rows.map((r) => String(r.id))
  const moves = marketMoves(ids)
  const cards = priced.map((r, i) => ({ ...r, change7d: moves.get(ids[i])?.changePct ?? null }))
  return c.json({ total: totalRow.n, cards })
})

// Rarity/set for a batch of card ids. The client uses it to decide which foil a
// thumbnail wears: asking per tile would be one request per card, so surfaces
// send one batch and cache the answers for the session.
app.get('/api/cards/meta', (c) => {
  const ids = (c.req.query('ids') ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 300)
  if (ids.length === 0) return c.json([])
  const rows = db
    .prepare('SELECT id, rarity, set_id, types, supertype FROM cards WHERE id IN (' + ids.map(() => '?').join(',') + ')')
    .all(...ids) as { id: string; rarity: string | null; set_id: string; types: string | null; supertype: string | null }[]
  return c.json(rows)
})

app.get('/api/cards/facets', (c) => {
  const rarities = db.prepare(`SELECT rarity, COUNT(*) AS n FROM cards WHERE rarity IS NOT NULL GROUP BY rarity ORDER BY n DESC`).all()
  const types = db.prepare(`SELECT types FROM cards WHERE types IS NOT NULL`).all() as { types: string }[]
  const typeSet = new Set<string>()
  for (const t of types) for (const x of JSON.parse(t.types) as string[]) typeSet.add(x)
  return c.json({ rarities, types: [...typeSet].sort() })
})

app.get('/api/cards/:id', (c) => {
  const id = c.req.param('id')
  const card = db.prepare(`
    SELECT c.*, s.name AS set_name, s.series AS set_series, s.release_date AS set_release_date,
           s.symbol_url AS set_symbol_url, s.printed_total AS set_printed_total, s.total AS set_total
    FROM cards c JOIN sets s ON s.id = c.set_id WHERE c.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!card) return c.json({ error: 'Card not found' }, 404)

  const priceRows = db.prepare(`
    SELECT kind, variant, low, mid, high, market, direct_low, avg1, avg7, avg30, retrieved_at
    FROM price_records WHERE card_id = ? ORDER BY retrieved_at DESC LIMIT 40
  `).all(id)

  // Latest tcgplayer per variant + history for the primary variant
  const latest: Record<string, unknown>[] = []
  const seen = new Set<string>()
  for (const r of priceRows as Record<string, unknown>[]) {
    const v = r.variant as string
    if (r.kind === 'tcgplayer' && !seen.has(v)) { seen.add(v); latest.push(r) }
  }
  const primary = resolvePrice(id)
  const historyVariant = primary.variant
  const history = market.priceHistory(id, historyVariant).slice(-90)
  const graded = gradedPrices(id)

  const owned = db.prepare(`SELECT id, condition, variant, quantity, status, listing_price, graded_grade, cost_basis, acquired_at, favorite FROM inventory WHERE card_id = ? AND status != 'sold' ORDER BY acquired_at DESC`).all(id) as { id: number; condition: string; variant: string; quantity: number; graded_grade: string | null; status: string }[]
  const wishlisted = Boolean(db.prepare('SELECT 1 FROM wishlist WHERE card_id = ?').get(id))

  // Best-ROI rung: only meaningful for a raw copy you own (the "should I
  // grade it?" decision). Uses the copy's sub-stats when there's exactly
  // one — the same sharpening the Grading view shows.
  const rawRef = owned.find((o) => !o.graded_grade && o.status === 'collection')
  const bestRoi = rawRef ? grading.bestRoiRung(id, rawRef.condition, rawRef.id) : null

  // CONDITION WARS: decorate each owned raw single with its copy-grade comps
  // (band vs this-copy value + the published read) for the detail panel. Slabs
  // also carry the exact value the rest of the game uses (including regime and
  // rush premiums), so CardDetail never has to reconstruct it from a fallback
  // comp — a CGC Pristine with no exact quote is worth its honest estimate, not
  // the CGC 10 rung.
  const ownedDecorated = owned.map((o) => {
    const slabValue = o.graded_grade ? market.gradedPriceOf(id, o.graded_grade) : null
    if (o.graded_grade) return { ...o, copy: null, seen: null, slabValue }
    if ((o.quantity ?? 1) !== 1) return { ...o, copy: null, seen: null, slabValue }
    const known = substats.readFor(o.id) != null
    return {
      ...o,
      slabValue,
      copy: market.resolvePriceCopy(id, o.variant || 'normal', (o.condition as market.Condition) || 'NM', o.id, known),
      seen: substats.readFor(o.id),
    }
  })

  return c.json({
    card: { ...card, price: primary },
    priceRows: latest,
    history: history.map((h) => ({ value: h.market, at: h.retrieved_at })),
    // The ladder's anchor can be a raw comp, but the value a sale actually pays
    // is gradedPriceOf (regime + rush included). Carry both so CardDetail's
    // rungs line up with the certifier and inventory.
    gradedPrices: graded.map((g) => ({ ...g, value: market.gradedPriceOf(id, g.grade).usd })),
    bestRoi,
    owned: ownedDecorated,
    wishlisted,
    // Recorded routes only: a card with no row shows nothing rather than a
    // guessed "probably a booster".
    acquisitions: acquisitions.acquisitionsFor(id).map((a) => ({ ...a, label: acquisitions.routeLabel(a.route) })),
  })
})

// ---------------------------------------------------------------------------
// Marketplace
// ---------------------------------------------------------------------------

app.get('/api/market/listings', (c) => {
  market.ensureMarketFeed()
  const cardId = c.req.query('cardId')
  const q = (c.req.query('q') || '').trim().toLowerCase()
  let rows
  if (cardId) {
    rows = db.prepare(`
      SELECT l.*, c.name, c.image_small, c.rarity, s.name AS set_name
      FROM listings l JOIN cards c ON c.id = l.card_id JOIN sets s ON s.id = c.set_id
      WHERE l.card_id = ? ORDER BY (l.price + l.shipping) ASC LIMIT 60
    `).all(cardId)
  } else if (q) {
    rows = db.prepare(`
      SELECT l.*, c.name, c.image_small, c.rarity, s.name AS set_name
      FROM listings l JOIN cards c ON c.id = l.card_id JOIN sets s ON s.id = c.set_id
      WHERE LOWER(c.name) LIKE ? ORDER BY l.listed_at DESC LIMIT 80
    `).all(`%${q}%`)
  } else {
    rows = db.prepare(`
      SELECT l.*, c.name, c.image_small, c.rarity, s.name AS set_name
      FROM listings l JOIN cards c ON c.id = l.card_id JOIN sets s ON s.id = c.set_id
      ORDER BY l.listed_at DESC LIMIT 80
    `).all()
  }
  // Attach market anchors — condition-aware, matching how listings are
  // PRICED at spawn (LP 0.8×, MP 0.65×, HP 0.5× of NM). Anchoring a fairly
  // priced LP listing against an NM price made every discounted condition
  // read "BELOW MARKET": the badges lied, and the lie compounded on BidBay
  // (deal-hunters were chasing condition discounts, not real deals).
  const out = (rows as Record<string, unknown>[]).map((r) => {
    const row = r as { card_id: string; variant: string; condition: string; graded_grade: string | null }
    const cond = ((row.condition as Condition) || 'NM')
    const price = row.graded_grade
      ? { usd: market.gradedPriceOf(row.card_id, row.graded_grade).usd, source: 'live' as const, retrievedAt: null, kind: 'pc-graded', variant: row.graded_grade, low: null, high: null }
      : resolvePrice(row.card_id, (r.variant as string) || 'normal', cond)
    const total = (r.price as number) + (r.shipping as number)
    const anchor = price.usd ?? 0
    return { ...r, market: price, total, delta: anchor > 0 ? total / anchor - 1 : 0, condMult: CONDITION_MULT[cond] ?? 1 }
  })
  return c.json(out)
})

app.post('/api/market/buy/:listingId', (c) => {
  const id = c.req.param('listingId')
  const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(id) as { id: string; card_id: string; variant: string; condition: string; price: number; shipping: number; seller_name: string; eta_days: number } | undefined
  if (!listing) return c.json({ error: 'Listing gone — another buyer got it.' }, 404)
  const total = round2(listing.price + listing.shipping)
  const state = market.getGameState()
  if (state.cash < total) return c.json({ error: 'Not enough cash' }, 400)
  // Storage & the vault: full shelf refuses the delivery (or auto-scrap per policy).
  const admit = vault.admitRawFor(1, 'Market buy')
  if (!admit.ok) return c.json({ error: admit.error }, 400)
  db.prepare('UPDATE game_state SET cash = cash - ? WHERE id = 1').run(total)
  db.prepare('DELETE FROM listings WHERE id = ?').run(id)
  // The ETA on the listing is real: the card is on the road for eta_days
  // game-days and lands in the vault when the parcel is due.
  deliveries.schedule({ cardId: listing.card_id, variant: listing.variant, condition: listing.condition, costBasis: total, via: 'market', seller: listing.seller_name, etaDays: listing.eta_days, prebuyKey: `market:${listing.id}` })
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(listing.card_id) as { name: string }).name
  logActivity('buy', `Bought ${name} (${listing.condition}) for $${total.toFixed(2)} incl. shipping — ETA ${listing.eta_days} game-day${listing.eta_days === 1 ? '' : 's'}`, -total)
  return c.json({ ok: true, total, message: `${name} purchased for $${total.toFixed(2)} — arriving in ${listing.eta_days} game-day${listing.eta_days === 1 ? '' : 's'}` })
})

app.get('/api/market/incoming', (c) => {
  return c.json({ incoming: deliveries.pending() })
})
app.post('/api/market/deliver-due', (c) => {
  return c.json({ arrived: deliveries.deliverDue() })
})
app.post('/api/market/buy-direct', async (c) => {
  const body = await c.req.json<{ cardId: string; condition?: string }>()
  const price = resolvePrice(body.cardId, 'normal', 'NM')
  if (price.usd == null) return c.json({ error: 'No market price yet — sync this set first' }, 400)
  const total = round2(price.usd)
  const state = market.getGameState()
  if (state.cash < total) return c.json({ error: `Not enough cash (need $${total.toFixed(2)})` }, 400)
  // Storage & the vault: full shelf refuses the delivery (or auto-scrap per policy).
  const admit = vault.admitRawFor(1, 'Market buy')
  if (!admit.ok) return c.json({ error: admit.error }, 400)
  db.prepare('UPDATE game_state SET cash = cash - ? WHERE id = 1').run(total)
  // Direct buys ship from the distributor: one game-day on the truck.
  deliveries.schedule({ cardId: body.cardId, costBasis: total, via: 'distributor', etaDays: 1 })
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(body.cardId) as { name: string }).name
  logActivity('buy', `Bought ${name} (NM) at market for $${total.toFixed(2)} — arriving next game-day`, -total)
  return c.json({ ok: true, total, message: `${name} purchased at market for $${total.toFixed(2)} — arriving in 1 game-day` })
})

// ---------------------------------------------------------------------------
// Inventory & selling
// ---------------------------------------------------------------------------

app.get('/api/inventory', (c) => {
  try { autosell.sweep({ force: true }) } catch (e) { console.error('[autosell] sweep failed:', e) }
  grading.resolveGrading()
  const rows = db.prepare(`
    SELECT i.*, c.name, c.image_small, c.image_large, c.rarity, c.number, s.name AS set_name
    FROM inventory i JOIN cards c ON c.id = i.card_id JOIN sets s ON s.id = c.set_id
    WHERE i.status != 'sold'
    ORDER BY i.acquired_at DESC
  `).all() as Record<string, unknown>[]
  const out = rows.map((r) => {
    const inv = r as { card_id: string; variant: string; condition: string; graded_grade: string | null; id: number; quantity: number }
    const rawSingle = !inv.graded_grade && (inv.quantity as number) === 1
    const gradingHint = rawSingle ? grading.gradingAdviceFor(inv.card_id, inv.condition, inv.id) : null
    // Sub-stat whisper: outliers flag even when the sub-stats KILLED the hint
    // (a rough copy isn't worth grading — that's exactly what the player must
    // learn to see), plus a shine on exceptional copies that do grade well.
    const substat = rawSingle ? substats.trueStats(inv.id) : null
    const substatNote = !substat
      ? null
      : substat.adjustment <= -1
        ? (gradingHint ? ' rough copy (inspect before grading)' : ' rough copy — not worth grading')
        : substat.adjustment >= 0.5
          ? (gradingHint ? ' gem candidate' : ' gem candidate — grading may pay')
          : null
    // CONDITION WARS: every raw single shows its copy-grade comps — the band
    // value, the copy's drift once its read is public, and what the market
    // pays for this exact card. The read itself only appears after a look.
    // Resolve the band once and hand it to the copy and value calculations.
    // Before this each row looked the same price up three times (source, copy,
    // value) plus a fourth time just to decide the auth badge.
    const source = market.resolvePrice(inv.card_id, inv.variant || 'normal', (inv.condition as market.Condition) || 'NM')
    const copy = rawSingle
      ? market.resolvePriceCopy(inv.card_id, inv.variant || 'normal', (inv.condition as market.Condition) || 'NM', inv.id, substats.readFor(inv.id) != null, source)
      : null
    const seen = rawSingle ? substats.readFor(inv.id) : null
    // AUTH META: the sellable value carries the fake/uncertainty treatment;
    // read-only fields tell the client what to show without leaking state.
    const value = market.valueOfRow({ ...inv, fake_revealed: (inv as any).fake_revealed, auth_status: (inv as any).auth_status }, source.usd ?? 0)
    const authBadge = (((inv as any).fake_revealed || (inv as any).is_fake)
      ? 'fake'
      : (inv as any).auth_status === 'authenticated'
        ? 'authenticated'
        : (source.usd ?? 0) >= auth.AUTH_THRESHOLD
          ? 'unvetted'
          : null) as 'fake' | 'authenticated' | 'unvetted' | null
    const outRow: Record<string, unknown> = { ...r, value, gradingHint, substatNote, authBadge, deskReading: auth.deskReadingFor(inv.id), source, copy, seen }
    // The hidden die never ships: fake_flag is the pre-reveal counterfeit
    // roll, and fake_revealed is server-side bookkeeping — the client gets
    // the public face (authBadge / is_fake / auth_status) and nothing else.
    delete outRow.fake_flag
    delete outRow.fake_revealed
    return outRow
  })
  return c.json(out)
})

// Pickers (auction consignment, BidBay lots, forum trades, local listings) only
// need to choose a card. The full endpoint computes grading advice, copy drift,
// sub-stats and desk reads for every row — 562KB on a 484-card save. This is the
// same collection with just the picker fields; the Inventory screen keeps full.
app.get('/api/inventory/light', (c) => {
  const rows = db.prepare(`
    SELECT i.id, i.card_id, i.variant, i.condition, i.quantity, i.graded_grade, i.status,
           i.favorite, i.cost_basis, i.is_fake, i.fake_revealed, i.auth_status,
           c.name, c.image_small, s.name AS set_name
    FROM inventory i JOIN cards c ON c.id = i.card_id JOIN sets s ON s.id = c.set_id
    WHERE i.status = 'collection'
    ORDER BY i.acquired_at DESC
  `).all() as Record<string, unknown>[]
  // One TCGplayer price query for the whole batch; valuesOfRows keeps the
  // per-row auth/graded rules and falls back per card only when needed.
  const values = market.valuesOfRows(rows as market.InventoryValueRow[])
  return c.json(rows.map((r, i) => {
    const out = { ...r }
    // Same hidden state the full endpoint strips; the picker gets the public row.
    delete out.fake_revealed
    delete out.auth_status
    return { ...out, value: values[i] }
  }))
})

// Auto-sell for spare raw cards under a dollar limit — one saved rule, swept
// on inventory loads and state polls, with an explicit switch for the panel.
app.get('/api/inventory/auto-sell', (c) => c.json(autosell.autoSellState()))
app.post('/api/inventory/auto-sell', async (c) => {
  const body = await c.req.json<{ enabled?: boolean; threshold?: number }>().catch(() => ({ enabled: false, threshold: 0 }))
  const r = autosell.setAutoSell(body.enabled === true, Number(body.threshold))
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Supplies & condition wear (Phase 5) — protection stock, wear telemetry,
// and per-card protect/unprotect actions.
// ---------------------------------------------------------------------------

app.get('/api/supplies', (c) => c.json({ stock: supplies.stockLevels(), wear: supplies.wearRisk() }))

// ---------------------------------------------------------------------------
// Facebook Marketplace & Craigslist — the wild west.
// ---------------------------------------------------------------------------

app.get('/api/local', (c) => c.json(local.feed()))
app.get('/api/local/mine', (c) => c.json({ listings: local.myListings(), sold: local.mineSales() }))
app.post('/api/local/meet', async (c) => {
  const body = await c.req.json<{ id: number; offer?: number }>()
  return c.json(local.meet(Number(body.id), body.offer != null ? Number(body.offer) : undefined))
})
app.post('/api/local/list', async (c) => {
  const body = await c.req.json<{ inventoryId: number; ask: number }>()
  const r = local.listMine(Number(body.inventoryId), Number(body.ask))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/local/list-sealed', async (c) => {
  const body = await c.req.json<{ productId: string; ask: number }>()
  const r = local.listSealed(String(body.productId), Number(body.ask))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/local/list-bundle', async (c) => {
  const body = await c.req.json<{ inventoryIds: number[]; ask: number }>()
  const r = local.listBundle((body.inventoryIds ?? []).map(Number), Number(body.ask))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/local/cancel', async (c) => {
  const body = await c.req.json<{ id: number }>()
  return c.json(local.cancelMine(Number(body.id)))
})
app.post('/api/local/accept', async (c) => {
  const body = await c.req.json<{ id: number; buyer: string; amount?: number }>()
  return c.json(local.acceptOffer(Number(body.id), String(body.buyer), body.amount != null ? Number(body.amount) : null))
})
app.post('/api/local/sell-fake', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  return c.json(local.sellFakeToBuylist(Number(body.inventoryId)))
})
app.post('/api/local/inspect', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  return c.json(local.inspectForFake(Number(body.inventoryId)))
})

// ---------------------------------------------------------------------------
// The authentication meta — USPA desk, verdicts, and the burn.
// ---------------------------------------------------------------------------

app.get('/api/auth', (c) => c.json({ ...auth.section(), ...auth.accusationSection() }))
app.get('/api/auth/services', (c) => c.json(auth.listServices()))
app.post('/api/auth/survey', async (c) => {
  const body = await c.req.json<{ inventoryId?: number }>().catch(() => ({}) as { inventoryId?: number })
  return c.json(auth.survey(body?.inventoryId))
})
app.post('/api/auth/tools', async (c) => {
  const body = await c.req.json<{ toolId: string }>()
  return c.json(auth.buyTool(String(body.toolId)))
})
app.post('/api/auth/desk-eligibility', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  return c.json(auth.deskReviewEligibility(Number(body.inventoryId)))
})
app.post('/api/auth/inspect-start', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  return c.json(auth.inspectStart(Number(body.inventoryId)))
})
app.post('/api/auth/inspect-prebuy', async (c) => {
  const body = await c.req.json<{ venue?: string; id?: string | number }>()
  return c.json(await prebuy.prebuyStart(String(body.venue ?? ''), body.id ?? ''))
})
app.post('/api/auth/inspect-zone', async (c) => {
  const body = await c.req.json<{ session?: string; inventoryId?: number; zone: string }>()
  return c.json(auth.inspectZone(body.session ?? Number(body.inventoryId), String(body.zone)))
})
app.post('/api/auth/inspect-report', async (c) => {
  const body = await c.req.json<{ session?: string; inventoryId?: number; zones?: unknown }>()
  return c.json(auth.inspectReport(body.session ?? Number(body.inventoryId), body.zones))
})
app.post('/api/auth/submit', async (c) => {
  const body = await c.req.json<{ inventoryId: number; serviceId: string }>()
  return c.json(auth.submitForAuth(Number(body.inventoryId), String(body.serviceId)), 200)
})
app.post('/api/auth/reveal', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  return c.json(auth.authReveal(Number(body.inventoryId)))
})
app.post('/api/auth/sell-fake', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  return c.json(auth.sellFakeToBuylist(Number(body.inventoryId)))
})

// ---------------------------------------------------------------------------
// The Floor — card shows as an attendee: browse, haggle, sell, grade-and-go.
// ---------------------------------------------------------------------------

app.get('/api/convention/floor', (c) => c.json(floor.floorStatus()))
// NOTE: static paths must be registered before the '/:id' route below, or Hono
// serves the param route first and 'stockable' parses as NaN (a real bug that
// silently broke booth stocking for months).
app.get('/api/convention/table/stockable', (c) => c.json(vendor.stockableInventory()))
app.get('/api/convention/table/:id', (c) => c.json(floor.tableStock(Number(c.req.param('id')))))
app.post('/api/convention/floor/haggle', async (c) => {
  const body = await c.req.json<{ itemId: number; offer: number }>()
  return c.json(floor.haggle(Number(body.itemId), Number(body.offer)))
})
app.post('/api/convention/floor/buy', async (c) => {
  const body = await c.req.json<{ itemId: number }>()
  return c.json(floor.buyAtAsk(Number(body.itemId)))
})
app.get('/api/convention/floor/:id/offers', (c) => c.json(floor.sellOffers(Number(c.req.param('id')))))
app.post('/api/convention/floor/sell', async (c) => {
  const body = await c.req.json<{ boothId: number; inventoryId: number; mode: 'cash' | 'credit' | 'haggle' }>()
  return c.json(floor.sellToDealer(Number(body.boothId), Number(body.inventoryId), body.mode))
})
app.post('/api/convention/floor/credit-buy', async (c) => {
  const body = await c.req.json<{ boothId: number; itemId: number }>()
  return c.json(floor.buyWithCredit(Number(body.boothId), Number(body.itemId)))
})
app.post('/api/convention/floor/grade-and-go', async (c) => {
  const body = await c.req.json<{ boothId: number; inventoryId: number }>()
  return c.json(floor.gradeAndGo(Number(body.boothId), Number(body.inventoryId)))
})

// ---------------------------------------------------------------------------
// Insurance — bind, cancel, inspect the policy, the appraisal, and claims.
// ---------------------------------------------------------------------------

app.get('/api/insurance', (c) => c.json(insurance.status()))

app.post('/api/insurance/bind', async (c) => {
  const body = await c.req.json<{ tier: string }>()
  const r = insurance.bind(body.tier as insurance.TierId)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/insurance/cancel', (c) => {
  const r = insurance.cancel()
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/supplies/buy', async (c) => {
  const body = await c.req.json<{ kind: string; packs?: number }>()
  const r = supplies.buy(body.kind, body.packs ? Number(body.packs) : 1)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/inventory/protect', async (c) => {
  const body = await c.req.json<{ id: number; kind: string }>()
  const r = supplies.protect(Number(body.id), String(body.kind || ''))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/inventory/protect-bulk', async (c) => {
  const body = await c.req.json<{ ids: number[]; kind: string }>()
  const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isFinite) : []
  const r = supplies.bulkProtect(ids, String(body.kind || ''))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/inventory/unprotect', async (c) => {
  const body = await c.req.json<{ id: number }>()
  const r = supplies.unprotect(Number(body.id))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/inventory/list', async (c) => {
  const body = await c.req.json<{ id: number; price: number }>()
  const row = db.prepare(`SELECT * FROM inventory WHERE id = ? AND status = 'collection'`).get(body.id) as { id: number; card_id: string; quantity: number } | undefined
  if (!row) return c.json({ error: 'Item not available to list' }, 400)
  const deckErr = deckGuardCard(row.card_id)
  if (deckErr) return c.json({ error: deckErr }, 400)
  const onBlock = db.prepare(`SELECT COUNT(*) AS n FROM ebay_auctions WHERE inventory_id = ? AND status = 'live'`).get(body.id) as { n: number }
  if (onBlock.n > 0) return c.json({ error: 'That card is on the BidBay auction block — pull the lot or wait for the hammer' }, 400)
  if (!body.price || body.price <= 0) return c.json({ error: 'Invalid price' }, 400)
  // CONDITION WARS: listing a single copy publishes its condition read — the
  // sub-grade becomes public knowledge and buyers pay for THIS copy.
  if ((row.quantity ?? 1) === 1) substats.revealWithRead(body.id)
  db.prepare(`UPDATE inventory SET status = 'listed', listing_price = ?, listed_at = ? WHERE id = ?`).run(round2(body.price), nowIso(), body.id)
  binders.cleanupSlotsForInventory([body.id]) // listing a slotted card frees its pocket
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(row.card_id) as { name: string }).name
  logActivity('listing', `Listed ${name} for $${body.price.toFixed(2)}`)
  return c.json({ ok: true })
})

// BULK REPRICING: nudge every picked listing's ask by a percentage. Only rows
// that are actually marketplace-listed ('listed', not local listings, cases,
// consignments, or live auctions) move — one UPDATE, one feed line.
app.post('/api/inventory/reprice-bulk', async (c) => {
  const body = await c.req.json<{ ids: number[]; pct: number }>()
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n) => Number.isFinite(n))
  const pct = Number(body.pct)
  if (ids.length === 0) return c.json({ error: 'Nothing picked' }, 400)
  if (!Number.isFinite(pct) || pct < -50 || pct > 50) return c.json({ error: 'Percentage must be between -50% and +50%' }, 400)
  const ph = ids.map(() => '?').join(',')
  const rows = db.prepare(`SELECT id, listing_price, cost_basis, quantity, status FROM inventory WHERE id IN (${ph}) AND status = 'listed'`).all(...ids) as { id: number; listing_price: number | null; cost_basis: number; quantity: number }[]
  const skipped = ids.length - rows.length
  if (rows.length === 0) return c.json({ error: 'None of the picked cards are marketplace-listed (local posts, shop cases, and auction lots reprice on their own surfaces)' }, 400)
  let moved = 0
  let before = 0
  let after = 0
  const tx = db.transaction(() => {
    for (const r of rows) {
      const old = r.listing_price
      if (!old || !(old > 0)) continue // listed at market without a stamped ask — nothing to nudge
      const next = Math.max(0.01, Math.round(old * (1 + pct / 100) * 100) / 100)
      if (next === old) continue
      db.prepare(`UPDATE inventory SET listing_price = ? WHERE id = ?`).run(next, r.id)
      moved++
      before += old * (r.quantity || 1)
      after += next * (r.quantity || 1)
    }
  })
  tx()
  if (moved === 0) return c.json({ error: 'Every picked listing already sits at its target price' }, 400)
  const word = pct > 0 ? `up ${pct}%` : pct < 0 ? `down ${Math.abs(pct)}%` : 'flat'
  logActivity('listing', `Repriced ${moved} listing${moved === 1 ? '' : 's'} ${word} — asking ${fmtUsd2(after)} total (was ${fmtUsd2(before)}).${skipped > 0 ? ` ${skipped} picked card${skipped === 1 ? '' : 's'} skipped (not marketplace-listed).` : ''}`)
  return c.json({ ok: true, moved, skipped, before: round2(before), after: round2(after) })
})

function fmtUsd2(n: number): string {
  const value = Math.round(n * 100) / 100
  return `${value < 0 ? '-' : ''}$${Math.abs(value).toFixed(2)}`
}

app.post('/api/inventory/cancel', (c) => {
  const id = Number(c.req.query('id'))
  db.prepare(`UPDATE inventory SET status = 'collection', listing_price = NULL, listed_at = NULL WHERE id = ? AND status = 'listed'
    AND id NOT IN (SELECT inventory_id FROM auctions WHERE status = 'live' AND inventory_id IS NOT NULL)`).run(id)
  return c.json({ ok: true })
})

app.post('/api/inventory/favorite', async (c) => {
  const body = await c.req.json<{ id: number }>()
  db.prepare('UPDATE inventory SET favorite = 1 - favorite WHERE id = ?').run(body.id)
  return c.json({ ok: true })
})

app.get('/api/sales', (c) => {
  return c.json(db.prepare(`
    SELECT sh.*, c.name, c.image_small FROM sale_history sh JOIN cards c ON c.id = sh.card_id
    ORDER BY sh.id DESC LIMIT 100
  `).all())
})

// ---------------------------------------------------------------------------
// Pack shop
// ---------------------------------------------------------------------------

// Shelf rows are catalogue-wide and only change when prices, catalogue rows,
// the daily-deal board or a save-level event move. Reusing the last built
// payload avoids re-querying 532 catalogue rows and their deal terms every time
// the player tabs back to the Shop; keying it on those inputs means no TTL
// window can serve a stale row after a sync, claim, restore or reset. The
// expensive price/EV/slot half lives in the detail endpoint.
app.get('/api/shop/products', (c) => {
  const cached = shopShelf.cachedShopRows()
  if (cached) return c.json(cached)
  ensurePackCatalog() // sets may have finished syncing after boot
  sealed.ensureFullCatalog() // every set gets era-appropriate products
  const out = shopCatalog.listProducts()
  shopShelf.cacheShopRows(out)
  return c.json(out)
})

// The expensive half of a shelf row: price, EV, Sequin odds and slot plan for
// one product. The Shop asks for the selected product and for bays as they
// scroll into view, so the first paint never waits for 500 pack models.
/**
 * True for a product row a player is allowed to see. The catalogue keeps a few
 * pull-table hosts that no shelf carried (the 30th UPC's Classic Collection
 * wrapper among them); they exist for the opener only, so every shop-facing
 * endpoint answers "unknown" for them rather than pricing or describing them.
 */
function hiddenFromPlayer(productId: string): boolean {
  const row = db.prepare('SELECT set_id FROM pack_products WHERE id = ?').get(productId) as { set_id: string } | undefined
  return !row || !sealed.sellsProduct(productId, row.set_id)
}

app.get('/api/shop/products/:productId/detail', (c) => {
  const productId = c.req.param('productId')
  if (hiddenFromPlayer(productId)) return c.json({ error: 'Unknown product' }, 404)
  const detail = shopCatalog.productDetail(productId)
  if (!detail) return c.json({ error: 'Unknown product' }, 404)
  return c.json(detail)
})

// Batch detail for an explicit price/EV sort. The ordinary shelf never calls
// this; it exists so choosing "Best typical rip" can weigh the visible set.
app.post('/api/shop/products/details', async (c) => {
  const body = await c.req.json<{ ids?: unknown }>().catch(() => ({}) as { ids?: unknown })
  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.filter((id): id is string => typeof id === 'string' && id.length <= 120))]
        .filter((id) => !hiddenFromPlayer(id))
        .slice(0, 600)
    : []
  return c.json(shopCatalog.productDetails(ids))
})

// A short, read-only record of the boards that have already rolled over.
// The current board is not in here; it is the live daily-deals payload.
app.get('/api/shop/daily-deals/history', (c) => c.json(dailydeals.historyForPlayer()))

// Today's gift-with-purchase counter: the card, its recorded promotion and
// source, and whether this game day's gift has been claimed yet.
app.get('/api/shop/till-gift', (c) => c.json(tillgift.status()))

// The sourced manifest behind one product. It is read-only and deliberately
// separate from the shop row: a generic ETB can be purchased while its promo
// remains explicitly unverified.
app.get('/api/shop/products/:productId/manifest', (c) => {
  ensurePackCatalog()
  sealed.ensureFullCatalog()
  const productId = c.req.param('productId')
  if (hiddenFromPlayer(productId)) return c.json({ error: 'Unknown product' }, 404)
  const manifest = productManifest.productManifest(productId)
  if (!manifest) return c.json({ error: 'Unknown product' }, 404)
  return c.json(manifest)
})

app.post('/api/shop/buy/:productId', async (c) => {
  const body = await c.req.json<{ qty?: number }>()
  const qty = Math.max(1, Math.min(body.qty ?? 1, 36))
  try {
    // A purchase is always a sealed purchase. Opening is a separate action in
    // Inventory, so no request can buy a product and rip it in one step.
    const result = packs.buySealed(c.req.param('productId'), qty)
    // A daily-deal claim changes the next shelf key through today's claims;
    // ordinary purchases do not change a shelf row.
    return c.json({ ok: true, ...result })
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Purchase failed' }, 400)
  }
})

app.post('/api/packs/open', async (c) => {
  const body = await c.req.json<{ productId: string; fake?: boolean }>()
  try {
    const result = packs.openSealed(body.productId, body.fake === true)
    return c.json(result)
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Open failed' }, 400)
  }
})

// Several of the same sealed product in one action: each unit is a normal rip,
// the response is one session so the ceremony reveals the lot together.
// What a rip would cost the shelf, asked BEFORE the cards are dealt. A full
// shelf silently loses pulls (or auto-scraps spares), and the ceremony never
// said so until the activity line afterwards.
app.get('/api/packs/rip-preview', (c) => {
  const productId = c.req.query('productId') ?? ''
  const units = Math.max(1, Math.floor(Number(c.req.query('units') ?? 1) || 1))
  const packsRaw = Number(c.req.query('packs') ?? NaN)
  const preview = packs.ripPreview(productId, { units, packs: Number.isFinite(packsRaw) ? packsRaw : undefined })
  return preview ? c.json(preview) : c.json({ error: 'Unknown product' }, 404)
})

app.post('/api/packs/open-many', async (c) => {
  const body = await c.req.json<{ productId: string; qty?: number; fake?: boolean }>()
  const qty = Math.max(2, Math.min(Math.floor(body.qty ?? 2), 36))
  try {
    return c.json(packs.openSealedMany(body.productId, qty, body.fake === true))
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Open failed' }, 400)
  }
})

// Boxes open one wrapper at a time: start it (the promo lands in the binder
// first), then keep asking for the next pack until packsLeft hits zero.
app.get('/api/packs/boxes', (c) => c.json(packs.openBoxes()))

app.post('/api/packs/box', async (c) => {
  const body = await c.req.json<{ productId: string; fake?: boolean }>()
  try {
    return c.json(packs.beginBox(body.productId, body.fake === true))
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Open failed' }, 400)
  }
})

app.post('/api/packs/box/next', async (c) => {
  const body = await c.req.json<{ boxId: number }>()
  try {
    return c.json(packs.openBoxNext(Number(body.boxId)))
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Open failed' }, 400)
  }
})

// The summary's skip button: open every wrapper left in one request.
app.post('/api/packs/box/rest', async (c) => {
  const body = await c.req.json<{ boxId: number }>()
  try {
    return c.json(packs.openBoxRest(Number(body.boxId)))
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Open failed' }, 400)
  }
})

app.get('/api/pulls', (c) => {
  // Player-attributed rips only: the live wing's host rips, battle opponents,
  // and tournament NPC matches share this table as a world log (owner='other')
  // and must never appear in the player's history.
  const q = (c.req.query('q') || '').trim()
  const hitsOnly = c.req.query('hits') === '1'
  const sort = c.req.query('sort') || 'recent'
  const rawLimit = Math.floor(Number(c.req.query('limit') || 400))
  const limit = Math.min(Math.max(Number.isFinite(rawLimit) ? rawLimit : 400, 1), 400)
  const rawOffset = Math.floor(Number(c.req.query('offset') || 0))
  const offset = Math.max(Number.isFinite(rawOffset) ? rawOffset : 0, 0)

  const where = [`ph.owner = 'player'`]
  const params: unknown[] = []
  if (q) {
    where.push(`(c.name LIKE ? OR s.name LIKE ? OR ph.rarity LIKE ?)`)
    params.push(`%${q}%`, `%${q}%`, `%${q}%`)
  }
  if (hitsOnly) where.push('ph.is_hit = 1')
  const whereSql = `WHERE ${where.join(' AND ')}`
  const orderSql = new Map<string, string>([
    ['recent', 'ph.opened_at DESC, ph.id DESC'],
    ['oldest', 'ph.opened_at ASC, ph.id ASC'],
    ['value_desc', 'ph.value DESC, ph.id DESC'],
    ['value_asc', 'ph.value ASC, ph.id ASC'],
    ['name_asc', 'c.name COLLATE NOCASE ASC, ph.id DESC'],
  ])
  const pulls = db.prepare(`
    SELECT ph.id, ph.value, ph.rarity, ph.is_hit, ph.opened_at, c.name, s.name AS set_name
    FROM pull_history ph JOIN cards c ON c.id = ph.card_id JOIN sets s ON s.id = c.set_id
    ${whereSql}
    ORDER BY ${orderSql.get(sort) ?? 'ph.opened_at DESC, ph.id DESC'}
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset)
  const total = db.prepare(`
    SELECT COUNT(*) AS n
    FROM pull_history ph JOIN cards c ON c.id = ph.card_id JOIN sets s ON s.id = c.set_id
    ${whereSql}
  `).get(...params) as { n: number }
  const all = db.prepare(`
    SELECT COUNT(*) AS n
    FROM pull_history ph JOIN cards c ON c.id = ph.card_id JOIN sets s ON s.id = c.set_id
    WHERE ph.owner = 'player'
  `).get() as { n: number }
  return c.json({ pulls, total: total.n, allTotal: all.n, offset, limit })
})

app.get('/api/pulls/best', (c) => {
  // ?exclude=<session_id> answers "what was the record BEFORE this rip?" for
  // rips the server opens itself (Inventory → Sealed, a resumed box): their
  // pulls are already written when the ceremony mounts, so an unfiltered read
  // would hand the client its own session as the bar to beat — a record that
  // can never fall. Statuses and the record endpoint are unchanged without it.
  const exclude = (c.req.query('exclude') ?? '').slice(0, 120)
  const row = db.prepare(`
    SELECT ph.card_id, ph.value, ph.is_hit, ph.opened_at, c.name, c.image_small, s.name AS set_name, ph.rarity
    FROM pull_history ph JOIN cards c ON c.id = ph.card_id JOIN sets s ON s.id = c.set_id
    WHERE ph.owner = 'player' AND ph.session_id <> ?
    ORDER BY ph.value DESC LIMIT 1
  `).get(exclude) as { card_id: string; value: number; is_hit: number; opened_at: string; name: string; image_small: string | null; set_name: string; rarity: string | null } | undefined
  // Second chase: the best SINGLE-PACK total. Sessions are one pack on the
  // main ceremony and Live paths; battles roll one session id per pack, so a
  // straight GROUP BY never mixes two packs into one "pack".
  const pack = db.prepare(`
    SELECT session_id, SUM(value) AS total
    FROM pull_history
    WHERE owner = 'player' AND session_id <> ?
    GROUP BY session_id
    ORDER BY total DESC
    LIMIT 1
  `).get(exclude) as { session_id: string; total: number } | undefined
  if (!row && !pack) return c.json({ cardId: null, value: 0, bestPackTotal: 0 })
  return c.json({
    cardId: row?.card_id ?? null,
    value: row?.value ?? 0,
    name: row?.name,
    image: row?.image_small,
    setName: row?.set_name,
    rarity: row?.rarity,
    isHit: row?.is_hit === 1,
    openedAt: row?.opened_at,
    bestPackTotal: pack?.total ?? 0,
  })
})

app.get('/api/pulls/summary', (c) => {
  const rows = db.prepare(`
    SELECT session_id, SUM(value) AS total_value, COUNT(*) AS card_count, MAX(opened_at) AS opened_at,
           SUM(is_hit) AS hits
    FROM pull_history WHERE owner = 'player' GROUP BY session_id ORDER BY opened_at DESC LIMIT 30
  `).all() as { session_id: string; total_value: number; card_count: number; opened_at: string; hits: number }[]
  const spent = db.prepare(`SELECT product_id, quantity, cost, condition, escrow_loan, COALESCE(is_fake, 0) AS is_fake FROM sealed_inventory WHERE quantity > 0`).all() as { product_id: string; quantity: number; cost: number; condition: string; escrow_loan: number | null; is_fake: number }[]
  // Aggregate per product and kind (a product can hold fresh AND worn lots,
  // escrowed collateral, and counterfeit stock kept apart from genuine stock)
  // with live market value + OOP info + futures-desk condition pricing.
  const agg = new Map<string, { productId: string; isFake: boolean; qty: number; value: number; basis: number; wornQty: number; escrowed: number }>()
  for (const s of spent) {
    const d = sealed.priceDetail(s.product_id)
    const isFake = !!s.is_fake
    const key = `${s.product_id}:${isFake ? 1 : 0}`
    const condMult = sealedfutures.conditionMultiplier(d.oopMonths, s.condition === 'worn' ? 'worn' : 'fresh')
    let a = agg.get(key)
    if (!a) {
      a = { productId: s.product_id, isFake, qty: 0, value: 0, basis: 0, wornQty: 0, escrowed: 0 }
      agg.set(key, a)
    }
    a.qty += s.quantity
    if (!isFake) a.value += s.quantity * ((d.market || s.cost) * condMult)
    a.basis += s.quantity * s.cost
    if (s.condition === 'worn') a.wornQty += s.quantity
    if (s.escrow_loan != null) a.escrowed += s.quantity
  }
  const sealedEnriched = [...agg.entries()].map(([, a]) => {
    const productId = a.productId
    const d = sealed.priceDetail(productId)
    // Wrapper art rides along, with the set logo and symbol as fallbacks, so
    // Inventory can show the box you own rather than a name in a table.
    const product = db
      .prepare(
        `SELECT p.name, p.kind, p.packs, p.image_url, s.logo_url AS set_logo, s.symbol_url AS set_symbol
         FROM pack_products p LEFT JOIN sets s ON s.id = p.set_id WHERE p.id = ?`,
      )
      .get(productId) as { name: string; kind: string; packs: number | null; image_url: string | null; set_logo: string | null; set_symbol: string | null } | undefined
    const marketValue = a.isFake ? 0 : round2(a.value)
    const basis = round2(a.basis)
    // Boxes carry their pack count so the OPEN button can promise what the
    // rip delivers ("6 packs inside"). Boosters are one pack by definition.
    const packsInBox = product && product.kind !== 'booster' && product.packs ? Math.max(1, product.packs) : 1
    const isTillPack = productId === tillgift.TILL_PACK_PRODUCT
    return {
      product_id: productId,
      name: product?.name ?? productId,
      quantity: a.qty,
      cost: a.qty > 0 ? round2(a.basis / a.qty) : 0,
      market_price: a.isFake ? 0 : a.qty > 0 ? round2(a.value / a.qty) : 0,
      is_fake: a.isFake ? 1 : 0,
      source: a.isFake ? 'estimated' : d.source,
      oop: d.oop,
      oop_months: d.oopMonths,
      status: d.status,
      market_value: marketValue,
      basis,
      unrealized: round2(marketValue - basis),
      packs: packsInBox,
      image_url: isTillPack ? null : (product?.image_url ?? null),
      set_logo: isTillPack ? null : (product?.set_logo ?? null),
      set_symbol: isTillPack ? null : (product?.set_symbol ?? null),
      tillGift: isTillPack,
      freshQty: a.qty - a.wornQty,
      wornQty: a.wornQty,
      escrowed: a.escrowed,
    }
  })
  return c.json({ sessions: rows, sealedInStock: sealedEnriched })
})

// ---------------------------------------------------------------------------
// Binders (Phase 2)
// ---------------------------------------------------------------------------

app.get('/api/binders/available', (c) => {
  return c.json(binders.availableCards(c.req.query('q') || ''))
})

app.get('/api/binders', (c) => c.json(binders.listBinders()))

// Registered before /api/binders/:id, or the parameter route would swallow it.
app.get('/api/binders/covers', (c) =>
  c.json({ covers: binders.BINDER_COVERS, slotted: binders.slottedTotal() }),
)

app.post('/api/binders', async (c) => {
  const body = await c.req.json<{ name: string; accent?: string; cover?: string }>()
  try {
    return c.json(binders.createBinder(body.name ?? 'New Binder', body.accent ?? 'yellow', body.cover ?? 'vinyl'))
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Could not create the binder' }, 400)
  }
})

app.get('/api/binders/:id', (c) => {
  const detail = binders.getBinderDetail(Number(c.req.param('id')))
  if (!detail) return c.json({ error: 'Binder not found' }, 404)
  return c.json(detail)
})

app.patch('/api/binders/:id', async (c) => {
  const body = await c.req.json<{ name?: string; accent?: string; cover?: string }>()
  const r = binders.updateBinder(Number(c.req.param('id')), body)
  if (!r.ok) return c.json({ error: r.error ?? 'Could not update the binder' }, 400)
  return c.json({ ok: true })
})

app.delete('/api/binders/:id', (c) => {
  binders.deleteBinder(Number(c.req.param('id')))
  return c.json({ ok: true })
})

app.post('/api/binders/:id/place', async (c) => {
  const body = await c.req.json<{ inventoryId: number; page?: number; slot?: number }>()
  try {
    const pos = binders.placeCard(Number(c.req.param('id')), body.inventoryId, body.page, body.slot)
    return c.json({ ok: true, ...pos })
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Placement failed' }, 400)
  }
})

app.post('/api/binders/:id/move', async (c) => {
  const body = await c.req.json<{ from: { page: number; slot: number }; to: { page: number; slot: number } }>()
  try {
    const res = binders.moveCard(Number(c.req.param('id')), body.from, body.to)
    return c.json({ ok: true, ...res })
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Move failed' }, 400)
  }
})

app.post('/api/binders/:id/remove', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  binders.removeCard(Number(c.req.param('id')), body.inventoryId)
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// NPC Trading (Phase 2)
// ---------------------------------------------------------------------------

app.get('/api/traders', (c) => c.json(trading.listTraders()))

app.get('/api/trades/pending', (c) => c.json(trading.pendingOffers()))

app.get('/api/trades/history', (c) => c.json(trading.tradeHistory()))

app.post('/api/trade/propose', async (c) => {
  // A trade can hold several of your cards: `inventoryIds` is the real shape,
  // and the single `inventoryId` stays for the card-detail quick panel.
  const body = await c.req.json<{ traderId: number; inventoryId?: number; inventoryIds?: number[]; cash: number }>()
  const ids = Array.isArray(body.inventoryIds)
    ? body.inventoryIds
    : body.inventoryId != null ? [body.inventoryId] : []
  const res = trading.proposeTrade(body.traderId, ids, Math.max(0, round2(body.cash || 0)))
  return c.json(res, res.ok ? 200 : 400)
})

app.post('/api/trade/accept-incoming/:id', (c) => {
  const res = trading.acceptIncoming(Number(c.req.param('id')))
  return c.json(res, res.ok ? 200 : 400)
})

app.post('/api/trade/reject-incoming/:id', (c) => {
  const res = trading.rejectIncoming(Number(c.req.param('id')))
  return c.json(res, res.ok ? 200 : 400)
})

app.post('/api/trade/accept-counter/:id', (c) => {
  const res = trading.acceptCounter(Number(c.req.param('id')))
  return c.json(res, res.ok ? 200 : 400)
})

app.post('/api/trade/decline-counter/:id', (c) => {
  const res = trading.declineCounter(Number(c.req.param('id')))
  return c.json(res, res.ok ? 200 : 400)
})

app.post('/api/trade/haggle-counter/:id', async (c) => {
  const body = await c.req.json<{ cashToYou?: number }>().catch(() => ({}) as { cashToYou?: number })
  if (typeof body.cashToYou !== 'number' || !Number.isFinite(body.cashToYou)) return c.json({ ok: false, error: 'cashToYou must be a number' }, 400)
  const res = trading.offerHaggle(Number(c.req.param('id')), body.cashToYou)
  return c.json(res, res.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Conventions (Phase 3) — pop-up card shows with vendor booths
// ---------------------------------------------------------------------------

app.get('/api/convention', (c) => c.json(conventions.showStatus()))

// ---------------------------------------------------------------------------
// Hosted card shows (Phase 5 — Empire): venues, booking, dealer rosters,
// show-day results. See server/services/shows.ts.
// ---------------------------------------------------------------------------

app.get('/api/shows', (c) => c.json(shows.status()))
app.post('/api/shows/book', async (c) => {
  const body = await c.req.json<{ venue: string; gate?: number; tablePrice?: number; guests?: string[] }>()
  const r = shows.bookShow(String(body.venue || ''), Number(body.gate ?? 5), Number(body.tablePrice ?? 25), Array.isArray(body.guests) ? body.guests : [])
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/shows/guests', async (c) => {
  const body = await c.req.json<{ guests?: string[] }>()
  const show = shows.upcomingShow()
  if (!show) return c.json({ ok: false, error: 'No upcoming show' }, 400)
  const r = shows.setGuests(show.id, Array.isArray(body.guests) ? body.guests : [])
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/shows/pricing', async (c) => {
  const body = await c.req.json<{ id?: number; gate?: number; tablePrice?: number }>()
  const show = shows.upcomingShow()
  if (!show) return c.json({ ok: false, error: 'No upcoming show' }, 400)
  const r = shows.setPricing(show.id, Number(body.gate ?? show.gate), Number(body.tablePrice ?? show.table_price))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/shows/cancel', async (c) => {
  const show = shows.upcomingShow()
  if (!show) return c.json({ ok: false, error: 'No upcoming show' }, 400)
  const r = shows.cancelShow(show.id)
  return c.json(r, r.ok ? 200 : 400)
})

// The host's own booth at their own show — claim a slot, then stock/sell
// through the normal vendor-table flow.
app.post('/api/shows/booth/claim', (c) => {
  const r = vendor.claimHostBooth()
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/convention/enter', (c) => {
  const r = conventions.buyEntry()
  return c.json(r, r.ok ? 200 : 400)
})

app.get('/api/convention/booth/:id', (c) => {
  const r = conventions.boothStock(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/convention/buy/:itemId', (c) => {
  const r = conventions.buyConventionItem(Number(c.req.param('itemId')))
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Vendor tables (Phase 4) — rent a spot and sell your own cards
// ---------------------------------------------------------------------------

app.get('/api/convention/table', (c) => c.json(vendor.status()))

app.post('/api/convention/table/rent', async (c) => {
  const body = await c.req.json<{ location: string }>()
  const r = vendor.rent(body.location)
  return c.json(r, r.ok ? 200 : 400)
})

// (stockable is registered with the floor routes above — it must precede '/:id')

app.post('/api/convention/table/stock', async (c) => {
  const body = await c.req.json<{ inventoryId: number; ask: number }>()
  const r = vendor.stock(body.inventoryId, body.ask)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/convention/table/unstock', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  const r = vendor.unstock(body.inventoryId)
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// The Card Shop (Phase 4) — permanent storefront with cases and walk-ins
// ---------------------------------------------------------------------------

app.get('/api/shop', (c) => c.json(shop.status()))

// ---------------------------------------------------------------------------
// The Franchise (Phase 5): a second storefront run by a hired manager.
// ---------------------------------------------------------------------------

app.get('/api/franchise', (c) => c.json(franchise.status()))

// The rival across the street.
app.get('/api/rival', (c) => c.json(rival.status()))
app.get('/api/achievements', (c) => c.json(achievements.status()))
app.post('/api/rival/buyout', async (c) => {
  const body = await c.req.json<{ amount?: number }>()
  return c.json(rival.offerBuyout(Number(body.amount ?? 0)))
})
app.post('/api/rival/match', (c) => c.json(rival.matchPrices()))
app.post('/api/franchise/open', async (c) => {
  const body = await c.req.json<{ name?: string; tier?: string; managerName?: string; managerQuality?: number; managerWage?: number; store?: number }>()
  const r = franchise.open(String(body.name || ''), String(body.tier || 'hole-in-the-wall') as 'hole-in-the-wall' | 'storefront' | 'flagship', Number(body.managerQuality ?? 3), Number(body.managerWage ?? 15), String(body.managerName || 'Manager'), Number(body.store ?? 1))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/franchise/close', async (c) => {
  const body = await c.req.json<{ store?: number }>().catch(() => ({ store: undefined }))
  const r = franchise.close(Number(body.store ?? 1))
  return c.json(r, r.ok ? 200 : 400)
})
app.get('/api/franchise/internal', (c) => c.json({ ok: true as const, candidates: franchise.promotionCandidates() }))
app.post('/api/franchise/promote', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  const r = franchise.promoteOpen(Number(body.employeeId), String(body.name || ''), String(body.tier || 'hole-in-the-wall') as 'hole-in-the-wall' | 'storefront' | 'flagship', Number(body.store ?? 1))
  if (!r.ok) return c.json(r, 400)
  return c.json(r)
})
app.post('/api/franchise/stock', async (c) => {
  const body = await c.req.json<{ inventoryId?: number; ask?: number; store?: number }>()
  const r = franchise.stock(Number(body.inventoryId), Number(body.ask), Number(body.store ?? 1))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/franchise/unstock', async (c) => {
  const body = await c.req.json<{ inventoryId?: number }>()
  const r = franchise.unstock(Number(body.inventoryId))
  return c.json(r, r.ok ? 200 : 400)
})
app.get('/api/franchise/stockable', (c) => c.json(franchise.stockableInventory()))
app.post('/api/franchise/audit', async (c) => {
  const body = await c.req.json<{ store?: number }>().catch(() => ({ store: undefined }))
  const r = franchise.audit(Number(body.store ?? 1))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/franchise/move', async (c) => {
  const body = await c.req.json<{ inventoryId?: number; ask?: number; store?: number }>()
  const r = franchise.stock(Number(body.inventoryId), Number(body.ask), Number(body.store ?? 1))
  return c.json(r, r.ok ? 200 : 400)
})
app.get('/api/franchise/dm', (c) => c.json({ ok: true as const, dm: franchise.districtRow(), candidates: franchise.dmCandidates(), internal: franchise.promotionCandidates().filter((c) => c.salesLift >= 20) }))
app.post('/api/franchise/dm/hire', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  const r = 'employeeId' in body ? franchise.hireDm({ employeeId: Number(body.employeeId) }) : franchise.hireDm({ name: String(body.name || ''), quality: Number(body.quality ?? 0), wage: Number(body.wage ?? 0) })
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/franchise/dm/fire', (c) => c.json(franchise.fireDm()))

// The region — regional manager above the DM; unlocks store #3.
app.get('/api/franchise/regional', (c) => c.json({ ok: true as const, regional: franchise.regionalRow(), candidates: franchise.regionalRow() ? [] : franchise.regionalCandidates() }))
app.post('/api/franchise/regional/hire', async (c) => {
  const body = await c.req.json<{ name?: string; quality?: number; wage?: number }>()
  return c.json(franchise.hireRegional(String(body.name ?? ''), Number(body.quality ?? 0), Number(body.wage ?? 0)))
})
app.post('/api/franchise/regional/fire', (c) => c.json(franchise.fireRegional()))
app.post('/api/franchise/loyalty/resolve', async (c) => {
  const body = await c.req.json<{ store?: number; dm?: boolean; regional?: boolean; action?: string }>()
  const action = body.action === 'refuse' ? 'refuse' : 'grant'
  if (body.regional) return c.json(loyalty.resolveRegionalDemand(action))
  if (body.dm) return c.json(loyalty.resolveDmDemand(action))
  return c.json(loyalty.resolveDemand(Number(body.store ?? 0), action))
})

// Manager loyalty & ambition — raise demands, grant/refuse, interim rehire.
app.post('/api/franchise/loyalty/rehire', async (c) => {
  const body = await c.req.json<{ store?: number; name?: string; quality?: number; wage?: number }>()
  return c.json(loyalty.replaceManager(Number(body.store ?? 0), String(body.name ?? ''), Number(body.quality ?? 0), Number(body.wage ?? 0)))
})

// ---------------------------------------------------------------------------
// Chain pricing intel — the advisory that routes stock between storefronts.
// ---------------------------------------------------------------------------

app.get('/api/franchise/intel', (c) => {
  const main = shop.getShop()
  if (!main) return c.json({ ok: false as const, error: 'Lease your first shop before routing stock' }, 400)
  return c.json(pricingintel.status())
})
app.post('/api/franchise/intel/transfer', async (c) => {
  const body = await c.req.json<{ inventoryId?: number; toKind?: string; toStore?: number }>()
  const r = pricingintel.transfer(Number(body.inventoryId), body.toKind === 'flagship' ? 'flagship' : 'satellite', Number(body.toStore ?? 0))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/lease', async (c) => {
  const body = await c.req.json<{ name: string; tier: string }>()
  const r = shop.lease(body.name, body.tier as import('./services/shop').ShopTier)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/close', (c) => c.json(shop.closeShop()))

app.post('/api/shop/cases/buy', async (c) => {
  const body = await c.req.json<{ caseId: number }>()
  const r = shop.buyCase(body.caseId)
  return c.json(r, r.ok ? 200 : 400)
})

// RENT VS BUY (v0.5.97) — buy the building out from under the landlord.
app.post('/api/shop/buy', (c) => {
  const r = shop.buyBuilding()
  return c.json(r, r.ok ? 200 : 400)
})

app.get('/api/shop/stockable', (c) => {
  const r = shop.stockableInventory()
  // The stock picker shows a name, set, condition, count and two prices — it
  // never renders card art or uses the card/variant ids. Keep those server-side.
  return c.json({
    ...r,
    rows: r.rows.map((x) => ({ id: x.id, name: x.name, set_name: x.set_name, condition: x.condition, rarity: x.rarity, quantity: x.quantity, anchor: x.anchor, suggestedAsk: x.suggestedAsk })),
  })
})

// Consignment counter
app.post('/api/shop/consignment/accept', async (c) => {
  const body = await c.req.json<{ id: number; ask: number }>()
  const r = shop.acceptConsignment(Number(body.id), Number(body.ask))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/shop/consignment/decline', async (c) => {
  const body = await c.req.json<{ id: number }>()
  const r = shop.declineConsignment(Number(body.id))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/shop/consignment/return', async (c) => {
  const body = await c.req.json<{ id: number }>()
  const r = shop.returnConsignment(Number(body.id))
  return c.json(r, r.ok ? 200 : 400)
})
app.get('/api/shop/consignment', (c) => c.json(shop.consignmentStatus()))

app.post('/api/shop/stock', async (c) => {
  const body = await c.req.json<{ caseId: number; inventoryId: number; ask: number }>()
  const r = shop.stock(body.caseId, body.inventoryId, body.ask)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/unstock', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  const r = shop.unstock(body.inventoryId)
  return c.json(r, r.ok ? 200 : 400)
})

app.get('/api/shop/stockable-sealed', (c) => {
  const r = shop.stockableSealed()
  return c.json({
    ok: true as const,
    rows: r.rows.map((x) => ({ id: x.id, name: x.name, set_name: x.set_name, condition: x.condition, quantity: x.quantity, anchor: x.anchor, suggestedAsk: x.suggestedAsk })),
  })
})

app.post('/api/shop/stock-sealed', async (c) => {
  const body = await c.req.json<{ caseId: number; sealedId: number; ask: number }>()
  const r = shop.stockSealed(Number(body.caseId), Number(body.sealedId), Number(body.ask))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/unstock-sealed', async (c) => {
  const body = await c.req.json<{ id: number }>()
  const r = shop.unstockSealed(Number(body.id))
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Advanced finance (Phase 4) — credit line, loans, overdrafts
// ---------------------------------------------------------------------------

app.get('/api/finance', (c) => c.json(finance.status()))

app.post('/api/finance/borrow', async (c) => {
  const body = await c.req.json<{ amount: number }>()
  const r = finance.borrow(body.amount)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/finance/repay', async (c) => {
  const body = await c.req.json<{ loanId: number; amount?: number }>()
  const r = finance.repay(body.loanId, body.amount)
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Shop staff (Phase 4) — hire specialists, pay them, let them work
// ---------------------------------------------------------------------------

app.get('/api/shop/staff', (c) => c.json(staff.status()))

app.post('/api/shop/staff/hire', async (c) => {
  const body = await c.req.json<{ name: string; role: string; quality: number; wage: number }>()
  const r = staff.hire(body.name, body.role as import('./services/staff').StaffRole, body.quality, body.wage)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/staff/fire', async (c) => {
  const body = await c.req.json<{ id: number }>()
  const r = staff.fire(body.id)
  return c.json(r, r.ok ? 200 : 400)
})

// Employees with lives — the three conversations: a day off, a rival offer,
// and the one huff you get to defuse before someone walks.

app.post('/api/shop/staff/dayoff', async (c) => {
  const body = await c.req.json<{ id: number; action: 'grant' | 'refuse' }>()
  const r = staff.resolveDayOff(body.id, body.action)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/staff/poach', async (c) => {
  const body = await c.req.json<{ id: number; action: 'match' | 'letgo' }>()
  const r = staff.resolvePoach(body.id, body.action)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/staff/huff', async (c) => {
  const body = await c.req.json<{ id: number; action: 'grant' | 'refuse' }>()
  const r = staff.resolveHuff(body.id, body.action)
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Bulk boxes (Phase 4) — the dollar bin
// ---------------------------------------------------------------------------

app.get('/api/shop/bulk/stockable', (c) => {
  const price = Number(c.req.query('price') ?? '1')
  c.header('X-Box-Price', String(price))
  const r = bulk.boxStockable(price)
  // The dollar-bin fill list only prints name, set, condition, market and cost.
  return c.json({
    ...r,
    rows: r.rows.map((x) => ({ id: x.id, name: x.name, set_name: x.set_name, condition: x.condition, rarity: x.rarity, anchor: x.anchor, cost_basis: x.cost_basis })),
  })
})

app.post('/api/shop/bulk/buy', async (c) => {
  const body = await c.req.json<{ label: string; pricePerCard: number; capacity: number }>()
  const r = bulk.buyBox(body.label, body.pricePerCard, body.capacity)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/bulk/fill', async (c) => {
  const body = await c.req.json<{ boxId: number; inventoryIds: number[] }>()
  const r = bulk.fill(body.boxId, body.inventoryIds)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/bulk/remove', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  const r = bulk.removeFromBox(body.inventoryId)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/bulk/empty', async (c) => {
  const body = await c.req.json<{ boxId: number }>()
  const r = bulk.emptyBox(body.boxId)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/bulk/sell', async (c) => {
  const body = await c.req.json<{ boxId: number }>()
  const r = bulk.sellBox(body.boxId)
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Mystery grab bags (Phase 4) — sealed 10-card packs with a guaranteed hit
// ---------------------------------------------------------------------------

app.get('/api/shop/bags', (c) => c.json(grabbags.status()))

app.get('/api/shop/bags/stockable', (c) => {
  const price = Number(c.req.query('price') ?? '5')
  const r = grabbags.stockable(price)
  // The bag assembler only needs the label, market value and its two tiers.
  return c.json({
    ...r,
    rows: r.rows.map((x) => ({ id: x.id, name: x.name, set_name: x.set_name, condition: x.condition, rarity: x.rarity, anchor: x.anchor, isHitTier: x.isHitTier, isJunkTier: x.isJunkTier })),
  })
})

app.post('/api/shop/bags/assemble', async (c) => {
  const body = await c.req.json<{ price: number; junkIds: number[]; hitId: number }>()
  const r = grabbags.assemble(body.price, body.junkIds, body.hitId)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/bags/buy', async (c) => {
  const body = await c.req.json<{ bagId: number }>()
  const r = grabbags.buyBag(body.bagId)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/bags/open', async (c) => {
  const body = await c.req.json<{ bagId: number }>()
  const r = grabbags.openBag(body.bagId)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/bags/stock-back', async (c) => {
  const body = await c.req.json<{ bagId: number }>()
  const r = grabbags.stockBack(body.bagId)
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// 🏦 The lending desk — the other side of the pawn counter. The town borrows
// from you against a card; you set the rate, and either take the interest or
// the collateral.
// ---------------------------------------------------------------------------

app.get('/api/lending', (c) => c.json(lending.desk()))

app.post('/api/lending/lend', async (c) => {
  const body = await c.req.json<{ offerId: number; rate: number }>()
  const r = lending.lend(body.offerId, body.rate)
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// 🎁 Your own repacks — a product line you design from bulk. The printed odds
// are a claim: advertise better than the truth and it sells fast until the
// complaints land.
// ---------------------------------------------------------------------------

app.get('/api/shop/repacks', (c) => c.json(repacks.status()))

app.get('/api/shop/repacks/stockable', (c) => c.json(repacks.stockable()))

app.post('/api/shop/repacks/assemble', async (c) => {
  const body = await c.req.json<{ price: number; chaseInventoryId: number; publishedOdds: number }>()
  const r = repacks.assemble(body)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/repacks/buy', async (c) => {
  const body = await c.req.json<{ repackId: number }>()
  const r = repacks.buyOwn(body.repackId)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/shop/repacks/stock-back', async (c) => {
  const body = await c.req.json<{ repackId: number }>()
  const r = repacks.stockBack(body.repackId)
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// 📦 BidBay (Phase 5) — the online storefront: list from the binder, NPC
// snipers hunt underpriced listings, 13% fees, shipping payouts, feedback,
// and channel conflict with the walk-in shop.
// ---------------------------------------------------------------------------

try { db.exec(`ALTER TABLE ebay_listings ADD COLUMN promoted_ticks INTEGER NOT NULL DEFAULT 0`) } catch { /* exists */ }

app.get('/api/ebay', (c) => c.json(ebay.status()))

// --- Shipping & condition disputes -----------------------------------------
app.get('/api/shipments', (c) => c.json({ toShip: shipping.toShip(), inFlight: shipping.inFlight(), history: shipping.history(), methods: shipping.SHIP_METHODS, packs: shipping.PACK_LEVELS }))
app.post('/api/shipments/ship', async (c) => {
  const body = await c.req.json<{ kind: string; id: number; method: string; pack: string; photos: boolean }>()
  return c.json(shipping.ship({ kind: body.kind as 'fixed' | 'auction', id: Number(body.id) }, body.method as shipping.ShipMethod, body.pack as shipping.PackLevel, !!body.photos))
})
app.post('/api/shipments/dispute', async (c) => {
  const body = await c.req.json<{ kind: string; id: number }>()
  const r = shipping.resolveDispute({ kind: body.kind as 'fixed' | 'auction', id: Number(body.id) })
  if (r.ok && r.outcome === 'lost') {
    // The sting lands in the feedback rating — a 1★ from the refunded buyer.
    const sh = shipping.history().find((s: import('./services/shipping').ShipmentRow) => s.outcome === 'refund' && s.kind === body.kind && s.ref_id === Number(body.id))
    if (sh) shipping.disputeFeedback(sh)
  }
  return c.json(r)
})

app.post('/api/ebay/list', async (c) => {
  const body = await c.req.json<{ id: number; ask: number }>()
  const r = ebay.list(Number(body.id), Number(body.ask))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/ebay/cancel/:id', (c) => {
  const r = ebay.cancel(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/ebay/promote/:id', (c) => {
  const r = ebay.promote(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

app.get('/api/ebay/market', (c) => c.json(ebay.marketFeed()))

app.post('/api/ebay/watch', async (c) => {
  const body = await c.req.json<{ card_id: string; max_price?: number | null }>()
  const r = ebay.watch(String(body.card_id), body.max_price == null ? null : Number(body.max_price))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/ebay/unwatch/:cardId', (c) => c.json(ebay.unwatch(c.req.param('cardId'))))

app.post('/api/ebay/market/buy/:id', (c) => {
  const r = ebay.buyMarket(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

app.get('/api/ebay/auctions', (c) => c.json(ebay.listEbayAuctions()))

app.get('/api/ebay/npc-auctions', (c) => c.json(ebay.listNpcAuctions()))

app.post('/api/ebay/npc-auctions/bid/:id', async (c) => {
  const body = await c.req.json<{ max: number }>()
  const r = ebay.bidNpcAuction(Number(c.req.param('id')), Number(body.max))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/ebay/auctions/start', async (c) => {
  const body = await c.req.json<{ id: number; startBid?: number }>()
  const r = ebay.startAuction(Number(body.id), body.startBid != null ? Number(body.startBid) : undefined)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/ebay/auctions/cancel/:id', (c) => {
  const r = ebay.cancelEbayAuction(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Shop P&L (Phase 4) — weekly statement across product lines and overhead
// ---------------------------------------------------------------------------

app.get('/api/shop/pnl', (c) => {
  const week = c.req.query('week')
  return c.json({
    current: pnl.weekStatement(week || undefined),
    history: pnl.history(6),
    protection: insurance.protectionCosts(),
  })
})

app.get('/api/shop/stats', (c) => c.json(shopstats.stats()))

// ---------------------------------------------------------------------------
// Polish — wishlist price alerts + weekly market-mover digest
// ---------------------------------------------------------------------------

app.post('/api/wishlist/alert', async (c) => {
  const body = await c.req.json<{ cardId: string; target: number | null }>()
  const r = polish.setAlert(body.cardId, body.target)
  return c.json(r, r.ok ? 200 : 400)
})

app.get('/api/market/digest', (c) => c.json(polish.currentDigest()))

// Market regimes — the phase banner and live reprint shocks
app.get('/api/market/regimes', (c) => c.json(regimes.status()))

// Seasonal events — the hobby calendar's holiday spikes and lulls
app.get('/api/market/seasonal', (c) => c.json(seasonal.status()))

// Population & meta drift — era tastes, live meta-booms, set demand profiles
app.get('/api/market/scene', (c) => c.json(demographics.status()))

// Tax season — business license, quarterly estimates, and true-up returns
app.get('/api/tax', (c) => {
  const q = c.req.query('quarter')
  return c.json({
    current: tax.preview(q ? undefined : undefined),
    lastQuarter: q ? tax.preview(q) : undefined,
    estimate: tax.estimate(),
    license: tax.license(),
    licenseFee: tax.LICENSE_FEE,
    nonprofit: tax.isNonprofit(),
    nonprofitCharterFee: tax.NONPROFIT_CHARTER_FEE,
    roundUpsEnabled: tax.roundUpsEnabled(),
    filings: tax.filings(12),
    strategy: tax.currentStrategy(),
    pendingAudits: tax.pendingAuditCount(),
    auditFindings: tax.auditFindings(),
  })
})
app.post('/api/tax/strategy', async (c) => {
  const body = await c.req.json<{ strategy: 'honest' | 'aggressive' }>()
  const r = tax.setStrategy(body.strategy)
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/tax/file', async (c) => {
  const body = await c.req.json<{ quarter?: string }>().catch(() => ({ quarter: undefined }))
  const r = tax.fileQuarter(body.quarter || undefined)
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/tax/estimate', async (c) => {
  const body = await c.req.json<{ amount: number }>().catch(() => ({ amount: 0 }))
  const r = tax.payEstimate(Number(body.amount) || 0)
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/tax/license', (c) => {
  const r = tax.renewLicense()
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/tax/license/renewal', (c) => {
  const r = tax.payQuarterlyRenewal()
  return c.json(r, r.ok ? 200 : 400)
})

// Nonprofit charter — exempt from income and sales tax, thinner margins
app.post('/api/tax/nonprofit', async (c) => {
  const body = await c.req.json<{ revoke?: boolean }>().catch(() => ({ revoke: false }))
  const r = body.revoke ? tax.revokeNonprofit() : tax.adoptNonprofit()
  return c.json(r, r.ok ? 200 : 400)
})

// Suggested-donation round-ups at the nonprofit register (opt-out)
app.post('/api/tax/roundups', async (c) => {
  const body = await c.req.json<{ enabled: boolean }>().catch(() => ({ enabled: true }))
  return c.json(tax.setRoundUps(!!body.enabled))
})

// The accountant — retained bookkeeper, weekly report, waste flags
app.get('/api/accountant', (c) => c.json(accountant.status()))
app.post('/api/accountant/hire', async (c) => {
  const body = await c.req.json<{ name: string; quality: number }>().catch(() => ({ name: '', quality: 3 }))
  if (!body.name) return c.json({ ok: false, error: 'Pick an applicant' }, 400)
  return c.json(accountant.hire(String(body.name).slice(0, 40), Number(body.quality) || 3))
})
app.post('/api/accountant/fire', (c) => c.json(accountant.fire()))

// Audit findings — pay the penalty or bribe the auditor
app.post('/api/tax/audit/pay', async (c) => {
  const body = await c.req.json<{ id: number }>()
  const r = tax.payAuditPenalty(Number(body.id))
  return c.json(r, r.ok ? 200 : 400)
})
app.post('/api/tax/audit/bribe', async (c) => {
  const body = await c.req.json<{ id: number }>()
  const r = tax.bribeAuditor(Number(body.id))
  return c.json(r, r.ok ? 200 : 400)
})

// Sales tax — register collections and city remittance
app.get('/api/shop/salestax', (c) => c.json(salesTax.status()))
app.post('/api/shop/salestax/remit', (c) => {
  const remitted = salesTax.remit()
  return c.json({ ok: true as const, remitted })
})

// ---------------------------------------------------------------------------
// Estate lots (Phase 3) — mystery bundles at conventions
// ---------------------------------------------------------------------------

app.get('/api/convention/estate', (c) => c.json(estate.estateSection()))

// ---------------------------------------------------------------------------
// Storage unit auctions — the locker gamble
// ---------------------------------------------------------------------------

app.get('/api/storage/units', (c) => c.json(storage.unitsSection()))

// Storage & the vault — capacity, lockers, and the graded-slab rider
app.get('/api/storage/capacity', (c) => c.json(vault.capacity()))
app.post('/api/storage/lockers/rent', async (c) => {
  const body = await c.req.json<{ tier: string }>()
  return c.json(vault.rentLocker(String(body.tier ?? '')))
})
app.post('/api/storage/lockers/close', async (c) => {
  const body = await c.req.json<{ id: number }>()
  return c.json(vault.closeLocker(Number(body.id)))
})
app.post('/api/storage/vault/subscribe', (c) => c.json(vault.subscribeVault()))
app.post('/api/storage/vault/cancel', (c) => c.json(vault.cancelVault()))
app.post('/api/storage/overflow', async (c) => {
  const body = await c.req.json<{ policy: string }>()
  return c.json(vault.setOverflowPolicy(String(body.policy ?? '')))
})
// Pre-flight: what would an n-card buy have to scrap? (read-only)
app.get('/api/storage/overflow-preview', (c) => c.json(vault.overflowPreview(Math.max(1, Number(c.req.query('count') ?? 1)))))
app.post('/api/storage/scrap-floor', async (c) => {
  const body = await c.req.json<{ value: number }>()
  return c.json(vault.setScrapFloor(Number(body.value)))
})
app.post('/api/storage/bid/:unitId', async (c) => {
  const body = await c.req.json<{ amount: number }>()
  return c.json(storage.placeBid(Number(c.req.param('unitId')), Number(body.amount)), 200)
})
app.post('/api/storage/open/:unitId', (c) => c.json(storage.openUnit(Number(c.req.param('unitId')))))
app.post('/api/storage/sort/:unitId', async (c) => {
  const body = await c.req.json<{ keep: string[] }>()
  return c.json(storage.sortHaul(Number(c.req.param('unitId')), body.keep ?? []))
})

// ---------------------------------------------------------------------------
// Buylist — NPC shops buying outright at 55–75%, rotating wants, store credit
// ---------------------------------------------------------------------------
app.get('/api/buylist', (c) => c.json(buylist.section()))
app.get('/api/buylist/offers/:shopId', (c) => c.json(buylist.offersFor(Number(c.req.param('shopId')))))
app.get('/api/buylist/shelf/:shopId', (c) => c.json(buylist.shelfSection(Number(c.req.param('shopId')))))

// ---------------------------------------------------------------------------
// Pawn shop — fire-sale quotes, collateral loans, brutal terms
// ---------------------------------------------------------------------------
app.get('/api/pawn', (c) => c.json(pawn.section()))
app.post('/api/pawn/sell/:inventoryId', (c) => c.json(pawn.sellOutright(Number(c.req.param('inventoryId')))))
app.post('/api/pawn/hock/:inventoryId', async (c) => {
  const body = await c.req.json<{ amount?: number }>().catch(() => ({ amount: undefined }))
  return c.json(pawn.hock(Number(c.req.param('inventoryId')), body.amount == null ? undefined : Number(body.amount)))
})
app.post('/api/pawn/payoff/:loanId', (c) => c.json(pawn.payoff(Number(c.req.param('loanId')))))
app.post('/api/pawn/buyback/:shelfId', (c) => c.json(pawn.buyBack(Number(c.req.param('shelfId')))))

// ---------------------------------------------------------------------------
// Yard sales — weekend driveways, vibes pricing, haggling, mystery boxes
// ---------------------------------------------------------------------------
app.get('/api/yard', (c) => c.json(yardsale.section()))

// Estate & collection buyouts — sight-unseen whole collections with heir haggling
app.get('/api/estate-sales', (c) => c.json(estatebuyout.section()))

// ---------------------------------------------------------------------------
// The community scene — the local collector forum and its standing perks.
// ---------------------------------------------------------------------------
app.get('/api/forum', (c) => c.json(forum.section()))
app.post('/api/forum/pull', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  return c.json(forum.postPull(Number(body.inventoryId)), 200)
})
app.post('/api/forum/reply', (c) => c.json(forum.answerNewbie()))
app.post('/api/forum/guide', (c) => c.json(forum.writeGuide()))
app.post('/api/forum/groupbuy', async (c) => {
  const body = await c.req.json<{ cardId: string }>()
  return c.json(forum.startGroupBuy(String(body.cardId)), 200)
})
app.post('/api/estate-sales/offer/:id', async (c) => {
  const body = await c.req.json<{ offer: number }>().catch(() => ({ offer: 0 }))
  return c.json(estatebuyout.negotiate(Number(c.req.param('id')), Number(body.offer)))
})
app.post('/api/estate-sales/apologize/:id', (c) => c.json(estatebuyout.apologize(Number(c.req.param('id')))))
app.post('/api/estate-sales/buy/:id', (c) => c.json(estatebuyout.buy(Number(c.req.param('id')))))
app.post('/api/estate-sales/debug-spawn', (c) => c.json({ ok: estatebuyout.debugSpawnSale() }))
app.post('/api/yard/offer/:rowId', async (c) => {
  const body = await c.req.json<{ offer: number }>().catch(() => ({ offer: 0 }))
  return c.json(yardsale.negotiate(Number(c.req.param('rowId')), Number(body.offer) || 0))
})
app.post('/api/yard/buy/:rowId', (c) => c.json(yardsale.buyAtAsk(Number(c.req.param('rowId')))))
app.post('/api/yard/box/:saleId', (c) => c.json(yardsale.revealBox(Number(c.req.param('saleId')))))
app.post('/api/buylist/sell', async (c) => {
  const body = await c.req.json<{ shopId: number; inventoryIds: number[]; creditSplit: number; expectedCash?: number }>()
  return c.json(buylist.sell(Number(body.shopId), (body.inventoryIds ?? []).map(Number), Number(body.creditSplit ?? 0), body), 200)
})
app.post('/api/buylist/shelf/:shopId', async (c) => {
  const body = await c.req.json<{ rowId: number; payCredit: boolean }>()
  return c.json(buylist.buyFromShelf(Number(c.req.param('shopId')), Number(body.rowId), Boolean(body.payCredit)), 200)
})

app.get('/api/convention/summary', (c) => c.json(conventionSummary()))

// NPC live shopping — channels, live room, bids, drops, mystery reveals
app.get('/api/live', (c) => {
  const sid = Number(c.req.query('showId') || 0)
  return c.json(liveshopping.section(sid > 0 ? sid : undefined))
})
app.post('/api/live/snipe/:itemId', (c) => c.json(liveshopping.snipe(Number(c.req.param('itemId')))))
app.post('/api/live/bid/:itemId', async (c) => {
  const body = await c.req.json<{ amount: number }>().catch(() => ({ amount: 0 }))
  return c.json(liveshopping.bid(Number(c.req.param('itemId')), Number(body.amount) || 0))
})
app.post('/api/live/bin/:itemId', (c) => c.json(liveshopping.buyBin(Number(c.req.param('itemId')))))
app.post('/api/live/mystery/:itemId', (c) => c.json(liveshopping.buyMystery(Number(c.req.param('itemId')))))
app.post('/api/live/spot/:itemId/:spotId', (c) => c.json(liveshopping.claimTeamSpot(Number(c.req.param('itemId')), Number(c.req.param('spotId')))))
app.post('/api/live/ripship/:itemId/:choice', (c) => {
  const choice = c.req.param('choice') === 'ship' ? 'ship' : 'rip'
  return c.json(liveshopping.ripshipChoose(Number(c.req.param('itemId')), choice))
})

// ---------------------------------------------------------------------------
// Net worth history (Phase 3) — weekly chart on the dashboard
// ---------------------------------------------------------------------------

app.get('/api/networth/history', (c) => c.json(netWorthSeries()))

app.get('/api/collector/stats', (c) => c.json(collectorStats()))
app.get('/api/portfolio', (c) => c.json(portfolio()))

// ---------------------------------------------------------------------------
// Pack Battles (Phase 3) — head-to-head pack openings vs NPC rivals
// ---------------------------------------------------------------------------

app.get('/api/battles/rivals', (c) => c.json(packbattles.listRivals()))

app.get('/api/battles/products', (c) => c.json(packbattles.listBattlableProducts()))

app.get('/api/battles/record', (c) => c.json(packbattles.battleRecord()))

app.post('/api/battles/duck/:opponentId', (c) => {
  const r = packbattles.duckRematch(c.req.param('opponentId'))
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// TCG Battle (PLAYABLE-TCG-ROADMAP.md, Slice 3) — deck builder and battle-lite
// ---------------------------------------------------------------------------

app.get('/api/tcg/decks', (c) => {
  const decks = tcgdecks.listDecks().map((deck) => ({
    ...deck,
    validation: tcgdecks.validateDeck(deck.cards, deck.format),
  }))
  const cardInfo = tcgdecks.cardInfo(decks.flatMap((deck) => deck.cards))
  return c.json({ decks, owned: tcgdecks.ownedCards(), cardInfo, casualOpponents: tcgbattlehub.casualOpponents(), starterDeck: tcgdecks.starterDeckInfo() })
})

app.post('/api/tcg/decks/import', async (c) => {
  const body = await c.req.json<{ text?: unknown }>().catch(() => ({}) as { text?: unknown })
  const text = typeof body.text === 'string' ? body.text : ''
  const result = await tcgdeckimport.importDeckList(text)
  return c.json(result, result.ok ? 200 : 400)
})

app.post('/api/tcg/decks/validate', async (c) => {
  const body = await c.req.json<{ cards?: unknown; format?: unknown }>().catch(() => ({}) as { cards?: unknown; format?: unknown })
  const cards = Array.isArray(body.cards) ? body.cards.filter((id): id is string => typeof id === 'string') : []
  const format = body.format === 'standard' ? 'standard' : body.format === 'expanded' ? 'expanded' : 'unlimited'
  return c.json(tcgdecks.validateDeck(cards, format))
})

app.post('/api/tcg/decks', async (c) => {
  const body = await c.req
    .json<{ name?: unknown; cards?: unknown; format?: unknown }>()
    .catch(() => ({}) as { name?: unknown; cards?: unknown; format?: unknown })
  const cards = Array.isArray(body.cards) ? body.cards.filter((id): id is string => typeof id === 'string') : []
  const format = body.format === 'standard' ? 'standard' : body.format === 'expanded' ? 'expanded' : 'unlimited'
  return c.json(tcgdecks.saveDeck(String(body.name ?? ''), cards, format))
})

app.delete('/api/tcg/decks/:id', (c) => {
  return c.json({ ok: tcgdecks.deleteDeck(Number(c.req.param('id'))) })
})

app.get('/api/tcg/battles/active', (c) => c.json({ battle: tcgbattlehub.getActiveBattle() }))
app.get('/api/tcg/battles/history', (c) => c.json(tcgbattlehub.battleHistory()))
app.get('/api/tcg/ranked', (c) => c.json(tcgranked.getRankedState()))

app.post('/api/tcg/ranked/claim', async (c) => {
  const body = await c.req.json<{ rewardId?: unknown }>().catch(() => ({}) as { rewardId?: unknown })
  return c.json(tcgranked.claimRankedReward(String(body.rewardId ?? '')))
})

app.post('/api/tcg/battles/start', async (c) => {
  const body = await c.req
    .json<{ deckId?: unknown; mode?: unknown }>()
    .catch(() => ({}) as { deckId?: unknown; mode?: unknown })
  const deckId = Number(body.deckId)
  if (!Number.isInteger(deckId)) return c.json({ ok: false, error: 'Choose a saved deck.' })
  const mode = body.mode === 'ranked' ? 'ranked' : 'casual'
  return c.json(tcgbattlehub.startBattle(deckId, mode))
})

app.post('/api/tcg/battles/action', async (c) => {
  const body = await c.req.json<{ action?: unknown }>().catch(() => ({}) as { action?: unknown })
  return c.json(tcgbattlehub.act(body.action, { autoAi: false }))
})

app.post('/api/tcg/battles/ai-step', (c) => c.json(tcgbattlehub.aiStep()))

app.post('/api/tcg/battles/clear', (c) => c.json(tcgbattlehub.clearActiveBattle()))

// Weekly TCG events — one reward per event per UTC week.
app.get('/api/tcg/events', (c) => c.json(tcgevents.eventStatus()))

app.post('/api/tcg/events/start', async (c) => {
  const body = await c.req
    .json<{ deckId?: unknown; eventId?: unknown }>()
    .catch(() => ({}) as { deckId?: unknown; eventId?: unknown })
  const deckId = Number(body.deckId)
  const eventId = typeof body.eventId === 'string' ? body.eventId : ''
  if (!Number.isInteger(deckId) || !eventId) return c.json({ ok: false, error: 'Choose an event and a saved deck.' })
  return c.json(tcgbattlehub.startEventBattle(deckId, eventId))
})

// TCG tournaments (PLAYABLE-TCG-ROADMAP.md, Slice 5) — separate card brackets.
app.get('/api/tcg/tournaments', (c) => c.json(tcgtournaments.tournamentStatus()))

app.post('/api/tcg/tournaments/join', async (c) => {
  const body = await c.req
    .json<{ size?: unknown; deckId?: unknown }>()
    .catch(() => ({}) as { size?: unknown; deckId?: unknown })
  const size = Number(body.size)
  const deckId = Number(body.deckId)
  if (!Number.isInteger(size) || !Number.isInteger(deckId)) {
    return c.json({ ok: false, error: 'Choose a bracket and a saved deck.' })
  }
  return c.json(tcgtournaments.joinTournament(size, deckId))
})

app.post('/api/tcg/tournaments/play', (c) => c.json(tcgbattlehub.startTournamentBattle()))
app.post('/api/tcg/tournaments/abandon', (c) => c.json(tcgtournaments.abandonTournament()))

// ---------------------------------------------------------------------------
// Tournaments (Phase 3) — brackets with escalating rounds
// ---------------------------------------------------------------------------

app.get('/api/tournaments', (c) => c.json(tournaments.tournamentStatus()))

// ------------------------- Event calendar -------------------------

app.get('/api/calendar', (c) => {
  // The month grid pages either side of today, so the window is a query param
  // (clamped — these expand weekly slots, they aren't stored rows).
  const weeks = Math.min(Math.max(Number(c.req.query('weeks') ?? 3) || 3, 1), 16)
  const events = schedule.upcoming(weeks).map((e) => promoevents.enrich(e))
  return c.json({
    events,
    live: events.find((e) => e.now) ?? null,
    next: events.find((e) => new Date(e.start).getTime() > schedule.nowMs()) ?? null,
    serverNow: new Date(schedule.nowMs()).toISOString(),
    clockShifted: schedule.clockOffset() !== 0,
  })
})

// League and store event promo hand-outs (roadmap 2.0, phase 3.5).
app.get('/api/promoevents', (c) => c.json({ events: promoevents.listPromoEvents(2), attended: promoevents.attendedPromos() }))
app.post('/api/promoevents/attend', async (c) => {
  const body = await c.req.json<{ eventId?: string }>()
  try {
    const card = promoevents.attendPromoEvent(String(body.eventId ?? ''))
    return c.json({ ok: true, card })
  } catch (e) {
    return c.json({ ok: false, error: e instanceof Error ? e.message : 'Could not attend that event' }, 400)
  }
})

// Dev: shift the world to a calendar instant for verification.
app.post('/api/calendar/dev-set', async (c) => {
  const body = await c.req.json<{ iso?: string; reset?: boolean }>()
  if (body.reset) schedule.debugResetClock()
  else if (body.iso) schedule.debugSetClock(body.iso)
  return c.json({ ok: true, serverNow: new Date(schedule.nowMs()).toISOString() })
})

// $1 sudden death runs on its own 2.5s heartbeat — 6–10 second lots need NPC
// snipes and hard hammers resolved in real time, not on the ~20s game tick.
setInterval(() => {
  try { liveshopping.sdMicroTick() } catch (e) { console.error('[live] sd micro-tick:', e instanceof Error ? e.message : e) }
  // The stream's live lot runs on the same heartbeat: bids land, the hammer falls.
  try { streaming.streamLotTick() } catch (e) { console.error('[stream] lot tick:', e instanceof Error ? e.message : e) }
  // Storage lockers: snipers strike in the final seconds and the hammer falls.
  try { storage.storageMicroTick() } catch (e) { console.error('[storage] micro-tick:', e instanceof Error ? e.message : e) }
}, 2_500).unref?.()

app.post('/api/tournaments/join', async (c) => {
  const body = await c.req.json<{ size: number }>()
  const r = tournaments.joinTournament(body.size)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/tournaments/play', (c) => {
  const r = tournaments.playRound()
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/tournaments/abandon', (c) => c.json(tournaments.abandonTournament()))

// ------------------------- Streaming room -------------------------

app.get('/api/stream/channel', (c) => c.json(streaming.channel()))

// Selling on stream: put a binder card on the block. The room may not reach the
// reserve, in which case the card comes back — a sale is never guaranteed.
app.post('/api/stream/lot', async (c) => {
  const body = await c.req.json<{ inventoryId?: number; start?: number | null; reserve?: number | null }>().catch(() => ({}) as { inventoryId?: number; start?: number | null; reserve?: number | null })
  const r = streaming.listStreamLot(Number(body.inventoryId), body.start ?? null, body.reserve ?? null)
  return c.json(r, r.ok ? 200 : 400)
})
// Fill a stack from the whole cheap pool rather than the picker's current page.
app.get('/api/stream/stack/fill', (c) => {
  const r = streaming.stackFill(Number(c.req.query('count') ?? 20), Number(c.req.query('max') ?? 2))
  return c.json(r, r.ok ? 200 : 400)
})
// A stack goes up as one lot: the same block, one ask, many copies.
app.post('/api/stream/stack', async (c) => {
  const body = await c.req.json<{ inventoryIds?: number[]; start?: number | null; reserve?: number | null }>().catch(() => ({}) as { inventoryIds?: number[]; start?: number | null; reserve?: number | null })
  const r = streaming.listStreamStack(Array.isArray(body.inventoryIds) ? body.inventoryIds : [], body.start ?? null, body.reserve ?? null)
  return c.json(r, r.ok ? 200 : 400)
})
// A stack quote: what a pile of junk might clear on camera, banded, with the
// buylist's instant offer beside it. Quoting never reserves or charges anything.
app.post('/api/stream/stack/quote', async (c) => {
  const body = await c.req.json<{ inventoryIds?: number[] }>().catch(() => ({}) as { inventoryIds?: number[] })
  return c.json(stacks.quoteStack(Array.isArray(body.inventoryIds) ? body.inventoryIds : [], streaming.liveStream()?.peak_viewers ?? 0))
})
// Search the whole binder, not a slice of it: `q` narrows by card name, set or
// card id, and the page is capped rather than the population.
app.get('/api/stream/sellable', (c) => {
  const q = c.req.query('q') ?? ''
  const limit = Number(c.req.query('limit') ?? 100)
  // `max` asks for the cheap end (a stack is built from it) instead of the top.
  const max = Number(c.req.query('max') ?? 0)
  return c.json(streaming.sellableCards({ q, limit, max }))
})
app.get('/api/stream/products', (c) =>
  // The stream setup only picks a product and shows its price. Sending the
  // battle product's art, set, pool and release date doubles this payload.
  // `packs` is what is inside one box (bundle 6, ETB 9, half display 18, display
  // 36): the setup panels buy boxes and queue that many packs, so the number has
  // to reach the client or the panel can only call a display "1 pack".
  c.json(streaming.listStreamProducts().map((p) => ({ id: p.id, name: p.name, market_price: p.market_price, msrp: p.msrp, packs: p.packs }))),
)

app.post('/api/stream/live', async (c) => {
  const body = await c.req.json<{ productId: string; packs: number }>()
  // The queue is written from the break row here, so an old row gets its plan
  // repaired at the moment it would otherwise cost the host seventeen packs.
  breaks.healLegacyBreakPlans()
  const r = streaming.goLive(body.productId, body.packs)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/stream/rip', (c) => {
  const r = streaming.ripOnStream()
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/stream/end', (c) => {
  const r = streaming.endStream()
  return c.json(r, r.ok ? 200 : 400)
})

app.get('/api/stream/history', (c) => c.json(streaming.streamHistory()))
app.get('/api/stream/analytics', (c) => c.json(streaming.streamAnalytics()))

// Case breaks — sell rip spots on the channel; pulls go to spot-holders
app.get('/api/stream/break', (c) => c.json(breaks.breakForStream(streaming.liveStream()?.id ?? 0)))
app.post('/api/stream/breaks', async (c) => {
  const body = await c.req.json<{ productId: string; spots: number; spotPrice?: number | null; packs?: number | null }>()
  return c.json(breaks.createBreak(body.productId, body.spots, body.spotPrice ?? null, body.packs ?? null))
})
app.post('/api/stream/breaks/:id/cancel', (c) => c.json(breaks.cancelBreak(Number(c.req.param('id')))))
app.post('/api/stream/breaks/:id/buy', async (c) => {
  const body = await c.req.json<{ team: string }>()
  return c.json(breaks.buySpot(Number(c.req.param('id')), body.team))
})
// Set the ask before going live, or cut it once the break is on air. The
// room's ceiling still decides whether a spot sells.
app.post('/api/stream/breaks/:id/price', async (c) => {
  const body = await c.req.json<{ price: number }>()
  return c.json(breaks.setSpotPrice(Number(c.req.param('id')), Number(body.price)))
})
app.post('/api/stream/break/rip', (c) => c.json(breaks.ripBreak()))

app.get('/api/sealed/status', (c) => {
  const real = (db.prepare(`SELECT COUNT(*) AS n FROM sealed_prices`).get() as { n: number }).n
  const products = (db.prepare(`SELECT COUNT(*) AS n FROM pack_products`).get() as { n: number }).n
  return c.json({ ...sealed.backfillStatus(), real, products })
})

app.post('/api/sealed/backfill', (c) => {
  sealed.startSealedBackfill()
  return c.json({ ok: true, status: sealed.backfillStatus() })
})

app.post('/api/sealed/sell/:productId', async (c) => {
  const body = await c.req.json<{ qty?: number; cond?: 'fresh' | 'worn' }>().catch(() => ({ qty: 1 }) as { qty?: number; cond?: 'fresh' | 'worn' })
  // Futures-desk sale: condition-priced (fresh premium / worn discount) and
  // escrow-aware — loan collateral is untouchable.
  const r = sealedfutures.sellSealed(c.req.param('productId'), body.qty ?? 1, body.cond)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/sealed/refresh/:productId', async (c) => {
  const r = await sealed.refreshSealedPrice(c.req.param('productId'))
  return c.json({ ok: r === 'pricecharting', result: r })
})

// ------------------------- Sealed futures desk -------------------------

app.get('/api/sealed/futures', (c) => c.json(sealedfutures.section()))

app.post('/api/sealed/sell-cond/:productId', async (c) => {
  const body = await c.req.json<{ qty?: number; cond?: 'fresh' | 'worn' }>().catch(() => ({ qty: 1 }) as { qty?: number; cond?: 'fresh' | 'worn' })
  const r = sealedfutures.sellSealed(c.req.param('productId'), body.qty ?? 1, body.cond)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/sealed/rewrap/:productId', async (c) => {
  const body = await c.req.json<{ qty?: number }>().catch(() => ({ qty: 1 }))
  const r = sealedfutures.rewrap(c.req.param('productId'), body.qty ?? 1)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/sealed/dump/:productId', async (c) => {
  const body = await c.req.json<{ qty?: number }>().catch(() => ({ qty: 1 }))
  const r = sealedfutures.dumpWorn(c.req.param('productId'), body.qty ?? 1)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/sealed/loans', async (c) => {
  const body = await c.req.json<{ productId: string; qty?: number; amount?: number }>()
  const r = sealedfutures.borrow(body.productId, body.qty ?? 1, body.amount)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/sealed/loans/:id/redeem', async (c) => {
  const body = await c.req.json<{ units?: number }>().catch(() => ({ units: 1 }))
  const r = sealedfutures.redeem(Number(c.req.param('id')), body.units ?? 1)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/sealed/loans/:id/settle', (c) => {
  const r = sealedfutures.settle(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/sealed/loans/:id/forfeit', (c) => {
  const r = sealedfutures.forfeit(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/sealed/loans/:id/collateral', async (c) => {
  const body = await c.req.json<{ productId: string; qty?: number }>()
  const r = sealedfutures.addCollateral(Number(c.req.param('id')), body.productId, body.qty ?? 1)
  return c.json(r, r.ok ? 200 : 400)
})

// ------------------------- Sponsors -------------------------

app.get('/api/sponsors/offers', (c) => c.json(sponsors.listOffers()))

app.post('/api/sponsors/accept/:id', (c) => {
  const r = sponsors.acceptOffer(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/sponsors/decline/:id', (c) => c.json(sponsors.declineOffer(Number(c.req.param('id')))))

app.get('/api/sponsors/contract', (c) => c.json(sponsors.currentContract()))

// ------------------------- Reselling (Phase 4) -------------------------

app.get('/api/resale/inbox', (c) => c.json(resale.inbox()))

app.post('/api/resale/deals/:id/haggle', (c) => {
  const r = resale.haggleDeal(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/resale/deals/:id/buy', (c) => {
  const r = resale.buyDeal(Number(c.req.param('id')))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/resale/deals/:id/walk', (c) => c.json(resale.walkDeal(Number(c.req.param('id')))))

app.get('/api/resale/stock', (c) => c.json(resale.flipStock()))

app.post('/api/resale/instant/:inventoryId', (c) => {
  const r = resale.instantSell(Number(c.req.param('inventoryId')))
  return c.json(r, r.ok ? 200 : 400)
})

app.get('/api/resale/ledger', (c) => c.json(resale.ledger()))

// Which door pays most — every sell route priced for one card, from the same
// services that pay them.
app.get('/api/sell-routes/:inventoryId', (c) => {
  return c.json(sellroutes.forCard(Number(c.req.param('inventoryId'))))
})

// Every door in that comparison is a real action. The row sends its route id
// and the server re-checks the gate before it pays, so a locked counter cannot
// be reached with a hand-rolled request and a moved quote is refused instead of
// quietly paying something else.
app.post('/api/sell-routes/:inventoryId/:routeId', (c) => {
  const id = Number(c.req.param('inventoryId'))
  const routeId = c.req.param('routeId')
  const row = db
    .prepare(`SELECT id, card_id, variant, condition, quantity, graded_grade FROM inventory WHERE id = ? AND status = 'collection'`)
    .get(id) as { id: number; card_id: string; variant: string; condition: string; quantity: number; graded_grade: string | null } | undefined
  if (!row) return c.json({ ok: false, error: 'That card is no longer in your collection.' })
  const deckErr = deckGuardCard(row.card_id)
  if (deckErr) return c.json({ ok: false, error: deckErr })
  const name = (db.prepare('SELECT name FROM cards WHERE id = ?').get(row.card_id) as { name: string } | undefined)?.name ?? row.card_id
  const cash = market.getGameState().cash
  const sales = (db.prepare('SELECT COUNT(*) AS n FROM sale_history').get() as { n: number }).n

  if (routeId === 'dealer' && cash < 400) {
    return c.json({ ok: false, error: 'Resale Desk opens at $400 cash — the Instant dealer is not taking walk-ins yet.' })
  }
  if (routeId === 'pawn' && sales < 3) {
    return c.json({ ok: false, error: 'Pawn Shop opens after 3 sales — the gold exchange is not buying from a brand-new binder.' })
  }

  if (routeId === 'market') {
    const onBlock = db.prepare(`SELECT COUNT(*) AS n FROM ebay_auctions WHERE inventory_id = ? AND status = 'live'`).get(id) as { n: number }
    if (onBlock.n > 0) return c.json({ ok: false, error: 'That card is on the BidBay auction block — pull the lot or wait for the hammer.' })
    const price = round2(market.valueOfRow(row))
    if (!price || price <= 0) return c.json({ ok: false, error: 'No price data to list against yet.' })
    if ((row.quantity ?? 1) === 1) substats.revealWithRead(id)
    db.prepare(`UPDATE inventory SET status = 'listed', listing_price = ?, listed_at = ? WHERE id = ?`).run(price, nowIso(), id)
    binders.cleanupSlotsForInventory([id])
    logActivity('listing', `Listed ${name} for $${price.toFixed(2)}`)
    return c.json({ ok: true, paid: 0, listed: price, message: `Listed ${name} at $${price.toFixed(2)} — it sells when a buyer bites.` })
  }

  if (routeId === 'buylist') {
    let best: { shopId: number; shopName: string; cash: number } | null = null
    for (const s of buylist.SHOPS) {
      const offer = buylist.collectionOffer(s.id).offers.find((o) => o.inventoryId === id)
      if (offer && offer.payoutCash > (best?.cash ?? 0)) best = { shopId: s.id, shopName: s.name, cash: offer.payoutCash }
    }
    if (!best) return c.json({ ok: false, error: 'No buylist counter wants that card right now.' })
    const r = buylist.sell(best.shopId, [id], 0, { expectedCash: best.cash })
    if (!r.ok) return c.json(r)
    return c.json({ ok: true, paid: r.cash, message: `${best.shopName} paid $${r.cash.toFixed(2)} cash for ${name}.` })
  }

  if (routeId === 'dealer') {
    const r = resale.instantSell(id)
    if (!r.ok) return c.json(r)
    return c.json({ ok: true, paid: r.proceeds, message: `Instant dealer paid $${r.proceeds.toFixed(2)} for ${name}.` })
  }

  if (routeId === 'pawn') {
    const r = pawn.sellOutright(id)
    if (!r.ok) return c.json(r)
    return c.json({ ok: true, paid: r.paid, message: `Gold exchange paid $${r.paid.toFixed(2)} for ${name} — no questions asked.` })
  }

  return c.json({ ok: false, error: 'Unknown sell route.' })
})

app.post('/api/battles/start', async (c) => {
  const body = await c.req.json<{ productId: string; opponentId: string }>()
  const r = packbattles.startBattle(body.productId, body.opponentId)
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/convention/estate/buy/:lotId', (c) => {
  const r = estate.buyEstateLot(Number(c.req.param('lotId')))
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Auction house (Phase 3) — timed lots, NPC wars, consignment
// ---------------------------------------------------------------------------

app.get('/api/auctions', (c) => c.json(auctions.listLots()))

app.post('/api/auctions/bid/:id', async (c) => {
  const body = await c.req.json<{ maxBid: number }>()
  const r = auctions.placeBid(Number(c.req.param('id')), round2(body.maxBid || 0))
  return c.json(r, r.ok ? 200 : 400)
})

app.post('/api/auctions/consign', async (c) => {
  const body = await c.req.json<{ inventoryId: number }>()
  const r = auctions.consignCard(body.inventoryId)
  return c.json(r, r.ok ? 200 : 400)
})

// ---------------------------------------------------------------------------
// Grading (Phase 3) — real PriceCharting grade prices
// ---------------------------------------------------------------------------

app.get('/api/grading/services', (c) => c.json(grading.listServices()))
app.get('/api/grading/rush', (c) => c.json(psarush.section()))

// Sub-stats — your imperfect eye reads a raw copy's centering/whitening/corners
// ---------------------------------------------------------------------------
// Flea markets — weekend junk-bin hunts (flat-price bins, NPC pickers, FOMO)
// ---------------------------------------------------------------------------

app.get('/api/flea', (c) => c.json(fleamarket.section()))

// TODAY panel — everything that rolls at the next UTC midnight.
app.get('/api/today', (c) => c.json(today.todayRolls()))

// DAY PASS — pay a per-hour rate to skip the wait to the next game-day boundary;
// the ticket scales with the day length, so a 2h day costs a sixth of a 12h one.
app.post('/api/day/skip', (c) => {
  const r = daypass.skipToNextDay()
  if (!r.ok) return c.json(r, 400)
  // The new day's rolls fire now instead of waiting for the next poll's tick.
  market.tick()
  return c.json(r)
})
app.post('/api/flea/dig/:binId', (c) => c.json(fleamarket.dig(Number(c.req.param('binId')))))
app.post('/api/flea/debug-spawn', (c) => { fleamarket.debugSpawnMarket(); return c.json({ ok: true }) })

app.post('/api/substats/inspect/:inventoryId', (c) => {
  const r = substats.inspect(Number(c.req.param('inventoryId')))
  // Note: EyeRead also carries an `error` (the ± read noise), so the failure
  // shape is detected by the ABSENCE of stats, not the presence of error.
  if (!('stats' in r)) return c.json({ error_msg: (r as { error: string }).error }, 400)
  return c.json(r)
})

// CONDITION WARS — eye skill + published-read comp comparable lines. Comps are
// the market's recent sales of this card's condition band, drifted ±8% by the
// hidden copy quality when the copy's read is public.
app.get('/api/substats/eye', (c) => {
  const skill = Math.round(substats.eyeSkillPublic() * 100)
  const looks = Number(getMeta('eye:looks') ?? '0')
  const graded = (db.prepare('SELECT COUNT(*) AS n FROM inventory WHERE graded_grade IS NOT NULL').get() as { n: number }).n
  // Points of eye progress: each look is 1, each grade 2, mastery at 90.
  const progress = Math.min(90, looks + 2 * graded)
  const remaining = 90 - progress
  return c.json({ skill, looks, graded, remaining, hint: `~${remaining} more point${remaining === 1 ? '' : 's'} of practice sharpens the eye — every grade result teaches double` })
})

app.get('/api/substats/comps/:inventoryId', (c) => {
  const id = Number(c.req.param('inventoryId'))
  const inv = db.prepare('SELECT id, card_id, variant, condition, graded_grade, quantity, fake_revealed, auth_status FROM inventory WHERE id = ?').get(id) as { id: number; card_id: string; variant: string; condition: string; graded_grade: string | null; quantity: number; fake_revealed: number; auth_status: string | null } | undefined
  if (!inv || inv.graded_grade || (inv.quantity ?? 1) !== 1) return c.json({ error: 'Comps are for raw single copies' }, 400)
  const known = substats.readFor(id) != null
  const band = market.valueOf(inv.card_id, inv.variant || 'normal', (inv.condition as market.Condition) || 'NM')
  const r = market.resolvePriceCopy(inv.card_id, inv.variant || 'normal', (inv.condition as market.Condition) || 'NM', id, known)
  const read = substats.readFor(id)
  // Comparable "sales": the card's own low/high window drifted by copy quality —
  // an honest stand-in for the scattered real comp data a price app would show.
  const low = r.low ?? (r.usd != null ? Math.round(r.usd * 0.85 * 100) / 100 : null)
  const high = r.high ?? (r.usd != null ? Math.round(r.usd * 1.2 * 100) / 100 : null)
  return c.json({
    band: round2(band),
    copyValue: r.usd,
    copyKnown: known,
    copyFactor: r.copyFactor,
    low,
    high,
    read,
  })
})

app.get('/api/grading/stats', (c) => c.json(grading.gradingStats(grading.gradingCandidates())))

app.get('/api/grading/pending', (c) => {
  const revealed = grading
    .resolveGrading()
    .map((id) => grading.revealResult(id))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
  return c.json({ pending: grading.pendingGrading(), revealed })
})

app.post('/api/grading/submit', async (c) => {
  const body = await c.req.json<{ inventoryId: number; serviceId: string }>()
  try {
    const res = grading.submitForGrading(body.inventoryId, body.serviceId)
    return c.json({ ok: true, ...res })
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Submit failed' }, 400)
  }
})

app.get('/api/grading/reveal/:inventoryId', (c) => {
  const res = grading.revealResult(Number(c.req.param('inventoryId')))
  if (!res) return c.json({ error: 'Nothing to reveal' }, 404)
  return c.json(res)
})

// ---------------------------------------------------------------------------
// Wishlist & settings
// ---------------------------------------------------------------------------

app.post('/api/wishlist/toggle', async (c) => {
  const body = await c.req.json<{ cardId: string }>()
  const exists = db.prepare('SELECT 1 FROM wishlist WHERE card_id = ?').get(body.cardId)
  if (exists) db.prepare('DELETE FROM wishlist WHERE card_id = ?').run(body.cardId)
  else db.prepare('INSERT INTO wishlist (card_id, added_at) VALUES (?, ?)').run(body.cardId, nowIso())
  return c.json({ ok: true, wishlisted: !exists })
})

// ---------------------------------------------------------------------------
// Wishlist agents — standing auto-buys with a per-order cash cap.
// ---------------------------------------------------------------------------
app.get('/api/wishlist/agents', (c) => c.json(wishlistAgents.section()))
app.post('/api/wishlist/agents/cap', async (c) => {
  const body = await c.req.json<{ cap: number }>()
  return c.json(wishlistAgents.setOrderCap(Number(body.cap)))
})
app.post('/api/wishlist/agents/run', (c) => c.json(wishlistAgents.runAgents()))
app.post('/api/wishlist/agents/set', async (c) => {
  const body = await c.req.json<{ cardId: string; enabled: boolean; maxPrice?: number | null; condition?: string }>()
  return c.json(wishlistAgents.setAgent(String(body.cardId), !!body.enabled, body.maxPrice != null ? Number(body.maxPrice) : null, body.condition ?? 'NM'))
})

app.get('/api/wishlist', (c) => {
  const rows = db.prepare(`
    SELECT w.card_id, w.target_price, w.added_at, w.agent_enabled, w.agent_max_price, w.agent_condition, c.name, c.image_small, c.rarity, s.name AS set_name
    FROM wishlist w JOIN cards c ON c.id = w.card_id JOIN sets s ON s.id = c.set_id
    ORDER BY w.added_at DESC
  `).all() as Record<string, unknown>[]
  const out = rows.map((r) => ({ ...r, price: resolvePrice(r.card_id as string) }))
  return c.json(out)
})

app.post('/api/settings/api-key', async (c) => {
  const body = await c.req.json<{ key: string }>()
  setSetting('pokemontcgApiKey', body.key.trim() || '')
  return c.json({ ok: true })
})

app.post('/api/settings/price-sources', async (c) => {
  const body = await c.req.json<{ pricechartingToken?: string; ebayClientId?: string; ebayClientSecret?: string; eurUsdRate?: number }>()
  let fxAccepted = true
  if (body.eurUsdRate !== undefined) {
    const v = Number(body.eurUsdRate)
    if (!market.setEurUsdRate(v)) fxAccepted = false // invalid — keep the previous rate
  }
  if (body.pricechartingToken !== undefined) {
    setSetting('pricechartingToken', body.pricechartingToken.trim())
    pricesources.resetPcAuthFailure() // a fresh token clears any earlier "rejected token" abort
  }
  if (body.ebayClientId !== undefined) {
    setSetting('ebayClientId', body.ebayClientId.trim())
    pricesources.resetEbayAuthFailure() // fresh credentials clear any earlier rejection
  }
  if (body.ebayClientSecret !== undefined) {
    setSetting('ebayClientSecret', body.ebayClientSecret.trim())
    pricesources.resetEbayAuthFailure()
  }
  const cfg = pricesources.sourcesConfigured()
  if (body.pricechartingToken !== undefined || body.ebayClientId !== undefined || body.ebayClientSecret !== undefined) {
    // Credentials changed — re-check unpriced cards against the new source(s).
    if (cfg.pricecharting || cfg.ebay || cfg.tcgcsv) pricesources.startPriceBackfill(true)
  }
  // A PriceCharting token also unlocks REAL sealed prices — kick that backfill too.
  if (cfg.pricecharting) sealed.startSealedBackfill()
  return c.json({
    ok: fxAccepted,
    sources: cfg,
    eurUsdRate: market.eurUsdRate(),
    ...(fxAccepted ? {} : { error: 'EUR→USD rate must be a number between 0.5 and 3 — the previous rate was kept' }),
  })
})

app.post('/api/prices/backfill', (c) => {
  // Always 200 — a "not started" reply carries its reason in the body for the Settings UI.
  return c.json(pricesources.startPriceBackfill(true))
})

app.get('/api/prices/backfill', (c) => c.json(pricesources.getBackfillProgress()))

// Manual trigger for the free TCGplayer mirror (no key, no quota — tcgcsv.com).
app.post('/api/prices/tcgcsv-sync', async (c) => {
  const r = await tcgcsv.syncAllTcgcsv(true)
  return c.json(r)
})

// Daily quota budget + simulated-market status for the Settings UI.
app.get('/api/prices/quota', (c) => c.json(market.refreshSimulatedMarket()))

app.get('/api/settings', (c) => {
  return c.json({
    apiKeySet: Boolean(getSetting('pokemontcgApiKey')),
    pricechartingTokenSet: Boolean(pricesources.pricechartingToken()),
    ebayClientIdSet: Boolean(pricesources.ebayConfig()),
    eurUsdRate: market.eurUsdRate(),
    backfill: pricesources.getBackfillProgress(),
    setsSyncedAt: getMeta('setsLastSyncedAt'),
    cardsSyncedAt: getMeta('cardsLastSyncedAt'),
    lastSnapshotAt: getMeta('lastSnapshotAt'),
    cardCount: (db.prepare('SELECT COUNT(*) AS n FROM cards').get() as { n: number }).n,
    priceRecordCount: (db.prepare('SELECT COUNT(*) AS n FROM price_records').get() as { n: number }).n,
    unpricedCount: pricesources.countUnpriced(),
    delta: sync.catalogDeltaStatus(),
    quota: market.refreshSimulatedMarket().quota,
    tcgcsv: tcgcsv.tcgcsvStatus(),
    benchmark: benchmarkStatus(),
    mobile: { urls: mobileAccessUrls() },
    dataSources: [
      { name: 'pokemontcg.io API v2', role: 'Card identity, sets, images, TCGplayer & Cardmarket prices', url: 'https://pokemontcg.io' },
      { name: 'TCGplayer', role: 'USD market prices (via pokemontcg.io)', url: 'https://tcgplayer.com' },
      { name: 'PriceCharting', role: pricesources.pricechartingToken()
        ? 'Raw card prices + graded comps + REAL sealed product prices (API token set — sealed backfill pricing the catalog at ~1/sec)'
        : 'Raw card prices + graded comps + REAL sealed product prices (optional API token — NOT set, sealed prices are model estimates until you add one in Settings)', url: 'https://pricecharting.com' },
      { name: 'eBay', role: 'Median active fixed-price listings as a second fallback (optional API credentials)', url: 'https://ebay.com' },
      { name: 'TCGcsv (tcgcsv.com)', role: 'Free daily mirror of TCGplayer prices — used to price sets the main API has no data for yet', url: 'https://tcgcsv.com' },
      { name: 'Cardmarket', role: 'EUR prices & sale averages (via pokemontcg.io)', url: 'https://cardmarket.com' },
    ],
  })
})

app.post('/api/debug/reset-save', (c) => {
  // The wipe (child-before-parent, one transaction) lives in savereset.ts so
  // it can be regression-tested against a trap save. A failure now surfaces
  // as the exact statement that broke instead of a silent rollback — the old
  // endpoint 500ed with a bare FK error and the client had nothing to show.
  try {
    savereset.resetSave()
    tcgbattlehub.clearActiveBattle()
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error(`[reset-save] ${msg}`)
    return c.json({ error: `${msg} — nothing was changed` }, 500)
  }
  shopShelf.invalidateAfterSaveChange()
  logActivity('system', 'Save reset. Fresh start with $1,000.')
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// Rolling save backups — one snapshot per game day (last 3 kept), listed and
// restorable from Settings. A restore copies a snapshot over the live save
// via sqlite's online backup API (no locks, no restart) after parking a
// pre-restore safety copy of the current world.
// ---------------------------------------------------------------------------

app.get('/api/saves/backups', (c) => {
  return c.json({
    backups: savebackup.listBackups(),
    daily: savebackup.saveBackupStatus(),
  })
})

app.post('/api/saves/backup', async (c) => {
  const row = await savebackup.snapshot('manual')
  if (!row) return c.json({ error: 'Snapshot failed — see the server log' }, 500)
  return c.json({ ok: true, backup: row })
})

app.post('/api/saves/restore', async (c) => {
  const body = await c.req.json<{ file?: string }>().catch(() => ({}) as { file?: string })
  if (!body?.file) return c.json({ error: 'No snapshot named' }, 400)
  const r = await savebackup.restoreBackup(String(body.file))
  if (!r.ok) return c.json({ error: r.error || 'Restore failed' }, 400)
  // The restored snapshot brings its own meta, including any day-pass clock
  // offset it was saved with — the running clock has to read that back, exactly
  // as a boot would, or the save is played a day out of step with itself.
  installClock()
  shopShelf.invalidateAfterSaveChange()
  return c.json({ ok: true, safety: r.safety })
})

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function ensureDefaultBinder() {
  const n = (db.prepare('SELECT COUNT(*) AS n FROM binders').get() as { n: number }).n
  if (n === 0) {
    db.prepare('INSERT INTO binders (name, accent, created_at) VALUES (?, ?, ?)').run('Main Collection', 'yellow', nowIso())
    logActivity('system', 'You organized your first binder: Main Collection.')
  }
}

// Window-host watchdog: when packaged behind TCG-Life.exe (the WebView2 host),
// exit as soon as the parent window dies so no orphaned server lingers with
// the save locked. In dev (browser mode) TCGLIFE_PARENT_PID is unset — no-op.
if (process.env.TCGLIFE_PARENT_PID) {
  const parentPid = Number(process.env.TCGLIFE_PARENT_PID)
  setInterval(() => {
    try {
      process.kill(parentPid, 0)
    } catch {
      console.log('[server] parent window gone — exiting')
      process.exit(0)
    }
  }, 4000).unref?.()
}

ensureGameState()
migratePerDayCostsTo12hClock()
ensureDefaultBinder()
// The catalogue is English-only; clean any leftover Chinese sets, cards and
// products from an older save before the catalog builders inspect the sets.
const chineseSetsRemoved = removeLegacyChineseSets()
if (chineseSetsRemoved > 0) console.log(`[boot] removed ${chineseSetsRemoved} legacy Chinese set(s)`)
// Products must exist before any boot repair rebuilds a pull table. A seed
// catalogue can hold a set's cards without its pack_products rows, and the
// repair's inserts would fail the foreign key on `<set>-booster`. The full
// catalogue builder is the one that creates a product for every set with
// cards, so it runs before the repairs rather than only later in the boot.
sealed.ensureFullCatalog()
ensurePackCatalog()
repairPhantomRarities()
// Black Bolt 171 and White Flare 172 arrived labelled plain "Rare", which filed
// two ~$700 Black White Rares into the 1-in-18 rare pool and priced each pack at
// roughly $105. Relabel them and rebuild those two tables before the catalog loads.
import { repairBlackWhiteRarities, repairCelebrationsSecrets } from './catalog/rarity-repairs'
repairBlackWhiteRarities()
// Celebrations 025/025 Mew is that set's one secret rare (TCGplayer sells it as
// "Mew (Secret)"), and it shipped labelled "Rare Holo", so a four-card
// Celebrations wrapper dealt a 1-in-150 card from its holo pool three times per
// pack. Relabel it before the pack tables are built.
repairCelebrationsSecrets()
import { applyPromoCards } from './catalog/promo-cards'
import { repairPromoImages } from './catalog/promo-image-repairs'
// Every release line, each with its own file and applied marker: the English
// line upstream has not published, and the Simplified Chinese line the English
// catalogue never carries. Additive and idempotent.
applyReleaseLines()
// Two SVP promos the upstream catalogue has not published yet: without rows the
// Black Bolt and White Flare ETB rows cannot resolve the card that was inside.
applyPromoCards()
// 50 promo cards pointed at pokemontcg.io art URLs that return 404. Point them
// at Scrydex, where every one of them has art.
repairPromoImages()
// A set's language and region are columns now, not a suffix inside `series`
// (roadmap 2.0, phase 0.1). Idempotent, and it runs after the releases so the
// rows it reads are the ones they just wrote.
backfillSetRegions()
// How a card got into a binder, recorded instead of described in a comment
// (roadmap 2.0, phase 0.4). Seeds only rows a source states; idempotent.
acquisitions.seedAcquisitions()
// Put every recorded product-route promo into its product, adding a promo
// product for a named product the shop does not carry yet.
promoproducts.syncPromoProducts()
migratePullTableRarities()
backfillAcquiredRefs()
backfillNetWorthHistory()
// A break row written before 0.94.12 stores its BOX count as the pack plan, so
// heal it before anything reads the queue: a pending half display would otherwise
// still rip one pack of the eighteen its host paid for.
breaks.healLegacyBreakPlans()
streaming.recoverOrphanStreams()
breaks.settleOrphanBreaks()
streaming.backfillFollowersGain()
sealed.ensureSealedTable()
if (!MOBILE) sealed.startSealedBackfill()
// VIS-6: rebuild the trade-offer bell from live pending offers and clear old
// stacked trade notices before the UI reads the list.
notify.syncTradeOffers()
// Verify the shelf EV rule once at boot; later price syncs, catalogue changes
// and daily deal boards schedule the same check.
shelfEv.scheduleShelfEvCheck('boot')
// Real pack wrapper art: match TCGplayer's sealed catalog to our generated
// pack_products (one fetch per unmatched set — after that, only new sets).
if (!MOBILE) setTimeout(() => {
  tcgcsv.syncPackArt()
    .then((r) => { if (r.matched > 0) console.log(`[tcgcsv] pack art: ${r.matched} product image(s) matched`) })
    .catch((e) => console.warn('[tcgcsv] pack art sync failed:', e instanceof Error ? e.message : e))
}, 22_000)

// Refresh this week's net-worth point whenever the dashboard's live totals change.
function maybeRecordNetWorthSnapshot() {
  const last = getMeta('lastNetworthSnapAt')
  if (last && Date.now() - new Date(last).getTime() < 5 * 60_000) return
  recordSnapshot()
  setMeta('lastNetworthSnapAt', nowIso())
}

// Price history, real quotes and the simulated market all advance once per
// GAME DAY now, driven by market.tick → services/pricetick.ts. The old jobs
// here ran on 24-hour wall-clock gaps, so a 12-hour game day could turn twice
// with no quote moving at all. This boot kick just seeds the first day.
setTimeout(() => market.tick(), 4_000)

// Owned/wishlist re-pricing lives in services/pricetick.ts now: it runs on
// the first tick of each game day (and retries after 30 minutes if the
// upstream is down), so your portfolio is never a day stale.

// The S&P 500 close cache: tops up twice a day once it covers the save span,
// retries every five minutes after a failed fetch (boot-time outages catch up
// without hammering — see services/benchmark.ts). The portfolio's benchmark
// chart and what-if panel read this cache; real closes first, the labeled
// ~10%/yr model when the feed is dry.
if (!MOBILE) {
  setTimeout(() => refreshBenchmarkCache().then((r) => console.log(String.raw`[benchmark] boot refresh: ${r.fetched} closes, covered=${r.covered}`)).catch((e) => console.error(String.raw`[benchmark] boot refresh failed:`, e instanceof Error ? e.message : e)), 14_000)
  setInterval(() => refreshBenchmarkCache().catch((e) => console.error('[benchmark] refresh failed:', e instanceof Error ? e.message : e)), 6 * 3600_000)
}

// Weekly catalog delta-sync: pull new sets + cards from pokemontcg.io so the
// catalog stays current as releases drop. The weekly check runs shortly after
// boot; the job itself skips if a run happened recently, so restarts never
// double-fire, and it catches up on the first boot after a week away.
async function maybeWeeklyCatalogDelta() {
  const last = getMeta('catalogDeltaLastRunAt')
  if (last && Date.now() - new Date(last).getTime() < 7 * 24 * 3600_000) return
  try {
    await sync.runCatalogDelta()
  } catch (err) {
    console.error('[sync] weekly catalog delta failed (will retry next interval):', err instanceof Error ? err.message : err)
  }
}
if (!MOBILE) {
  setTimeout(maybeWeeklyCatalogDelta, 30_000)
  setInterval(maybeWeeklyCatalogDelta, 24 * 3600_000)
}

// External price backfill: re-price unpriced cards from the free TCGplayer
// mirror, then PriceCharting/eBay within their daily quotas — shortly after
// boot. When the quotas are out, unpriced cards get clearly-labeled simulated
// market prices until the quotas reset.
if (!MOBILE) setTimeout(() => pricesources.autoStartPriceBackfill(), 12_000)

// The simulated market (the fallback tier for cards with no live quote) drifts
// once per game day from services/pricetick.ts — real rows always outrank
// simulated ones in resolvePrice, so a fresh day never blanks the market.

if (!MOBILE) sync.startSyncLoop()


// ---------------------------------------------------------------------------
// Packaged/single-exe mode: when a built SPA (dist/) sits next to the app root,
// serve it from this process so the game is one double-click. In dev, Vite
// owns the frontend and this stays API-only (proxied at :5199).
// ---------------------------------------------------------------------------
// SEA-safe app root: the folder the packaged exe lives in — dist/, data/ and
// schema.sql all sit beside it (release/ and the installer's {app} both).
// In dev (tsx), __filename is server/index.ts whose folder has no dist/, so
// packaged mode stays off and Vite owns the frontend (proxied at :5199).
const APP_ROOT = process.env.TCGLIFE_HOME
  || (typeof __filename !== 'undefined'
    ? path.dirname(__filename)
    : (process.argv[1] && fs.existsSync(process.argv[1]) ? path.dirname(path.resolve(process.argv[1])) : process.cwd()))
const DIST_DIR = path.join(APP_ROOT, 'dist')
const INDEX_HTML = path.join(DIST_DIR, 'index.html')
const HAS_SPA = fs.existsSync(INDEX_HTML)

// Addresses a phone on the same Wi-Fi can open. The server listens on all
// interfaces so the game is reachable from Android and iPhone browsers.
function mobileAccessUrls(): string[] {
  const ips = new Set<string>()
  for (const list of Object.values(os.networkInterfaces())) {
    for (const addr of list ?? []) {
      if (!addr.internal && (addr.family === 'IPv4' || String(addr.family) === '4')) ips.add(addr.address)
    }
  }
  return [...ips].map((ip) => `http://${ip}:${PORT}/`)
}

if (HAS_SPA) {
  const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2',
  }
  app.get('*', (c) => {
    const url = new URL(c.req.url)
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
    const file = path.join(DIST_DIR, rel)
    if (file.startsWith(DIST_DIR) && rel && fs.existsSync(file) && fs.statSync(file).isFile()) {
      const ext = path.extname(file).toLowerCase()
      return c.body(fs.readFileSync(file), 200, {
        'Content-Type': MIME[ext] ?? 'application/octet-stream',
        ...(rel === 'sw.js' || rel === 'manifest.webmanifest' || ext === '.html' ? { 'Cache-Control': 'no-cache' } : {}),
      })
    }
    return c.body(fs.readFileSync(INDEX_HTML), 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' })
  })
}

function openBrowser(url: string) {
  if (process.env.TCGLIFE_NO_OPEN) return
  import('node:child_process').then(({ exec }) => {
    const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`
    exec(cmd, { shell: process.platform === 'win32' ? undefined : '/bin/bash' }, () => {})
  })
}

serve({ fetch: app.fetch, port: PORT, hostname: process.env.TCGLIFE_HOST || '0.0.0.0' }, (info: { port: number }) => {
  console.log(`[server] TCG Life API listening on http://localhost:${info.port} (v${APP_VERSION})`)
  if (HAS_SPA) {
    const url = `http://localhost:${info.port}/`
    console.log(`[server] Game UI: ${url}`)
    const phoneUrls = mobileAccessUrls()
    if (phoneUrls.length > 0) console.log(`[server] On your phone (same Wi-Fi): ${phoneUrls.join(', ')}`)
    // Auto-open the browser in packaged mode.
    openBrowser(url)
  }
}).on('error', (err: NodeJS.ErrnoException) => {
  // Double-clicking the exe twice (or dev API + exe at once): the port is
  // already a running TCG Life — just open the browser to it.
  if (err.code === 'EADDRINUSE') {
    console.log(`[server] Port ${PORT} busy — another TCG Life is already running; opening it.`)
    if (HAS_SPA) openBrowser(`http://localhost:${PORT}/`)
    setTimeout(() => process.exit(0), 800)
  } else throw err
})
