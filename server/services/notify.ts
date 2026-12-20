import { db, nowIso, stripEmoji } from '../lib/db'

// ---------------------------------------------------------------------------
// Notifications — the things you need to be told, not the things that scroll by.
//
// The activity feed is a diary: it records everything and forgets nothing, so a
// parcel landing or a trade offer expiring can slide past while you are in
// another screen. This is the other half — a short, dismissible list of events
// that want an answer, with an unread count the header can badge.
//
// Every event carries a dedupe key so a re-run of the tick that produced it
// cannot stack duplicates, and the table is pruned to the newest few hundred.
// ---------------------------------------------------------------------------

export type NotifyKind = 'delivery' | 'trade' | 'sale' | 'system'

export type NotificationRow = {
  id: number
  kind: NotifyKind
  title: string
  body: string | null
  href: string | null
  read_at: string | null
  created_at: string
}

let ensured = false

function ensure(): void {
  if (ensured) return
  db.exec(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT,
    href TEXT,
    dedupe_key TEXT,
    read_at TEXT,
    created_at TEXT NOT NULL
  )`)
  db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications (created_at DESC)')
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications (dedupe_key) WHERE dedupe_key IS NOT NULL')
  ensured = true
}

/**
 * Raise a notification. `dedupeKey` makes the call idempotent: the same parcel
 * or the same offer never badges twice, and an unread copy gets its copy
 * refreshed instead of duplicated.
 */
export function push(
  kind: NotifyKind,
  title: string,
  body: string | null = null,
  href: string | null = null,
  dedupeKey: string | null = null,
): void {
  const cleanTitle = stripEmoji(title)
  const cleanBody = body == null ? null : stripEmoji(body)
  try {
    ensure()
    const r = db
      .prepare('INSERT OR IGNORE INTO notifications (kind, title, body, href, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(kind, cleanTitle, cleanBody, href, dedupeKey, nowIso())
    if (r.changes === 0 && dedupeKey) {
      db.prepare('UPDATE notifications SET title = ?, body = ?, href = ? WHERE dedupe_key = ? AND read_at IS NULL')
        .run(cleanTitle, cleanBody, href, dedupeKey)
    }
  } catch (err) {
    // A notification must never take a game action down with it.
    console.warn('[notify] push failed:', err instanceof Error ? err.message : err)
  }
}

/**
 * VIS-6: trade-offer notices are a read model of the offers you can still act
 * on — one grouped line per trader, removed when the offer is answered or
 * expires. Legacy ungrouped trade rows are cleared on the same pass.
 */
export function syncTradeOffers(): void {
  try {
    ensure()
    const hasTables = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name IN ('trade_offers', 'traders')").get()
    if (!hasTables) return
    const offers = db
      .prepare(
        `SELECT o.id, o.trader_id, o.their_cards, o.their_cash, o.created_at, t.name AS trader_name
         FROM trade_offers o JOIN traders t ON t.id = o.trader_id
         WHERE o.status = 'pending' AND o.direction = 'incoming' AND o.expires_at > ?
         ORDER BY o.created_at DESC, o.id DESC`,
      )
      .all(nowIso()) as {
      id: number
      trader_id: number
      their_cards: string
      their_cash: number
      created_at: string
      trader_name: string
    }[]
    const byTrader = new Map<number, typeof offers>()
    for (const o of offers) {
      const list = byTrader.get(o.trader_id)
      if (list) list.push(o)
      else byTrader.set(o.trader_id, [o])
    }
    const desired = new Map<string, { title: string; body: string; createdAt: string }>()
    for (const [traderId, list] of byTrader) {
      const latest = list[0]
      let cards: { name?: string }[] = []
      try {
        const parsed = JSON.parse(latest.their_cards) as unknown
        if (Array.isArray(parsed)) cards = parsed as { name?: string }[]
      } catch { /* keep the generic card label */ }
      const lead = cards[0]?.name ?? 'a card'
      const more = cards.length > 1 ? ` + ${cards.length - 1} more` : ''
      const cash = latest.their_cash > 0 ? ` with $${latest.their_cash.toFixed(2)}` : ''
      const title = list.length === 1
        ? `New trade offer from ${latest.trader_name}`
        : `${list.length} trade offers from ${latest.trader_name}`
      const body = list.length === 1
        ? `${lead}${more} on the table${cash} — it expires if you sit on it.`
        : `Latest: ${lead}${more}${cash}. They expire if you sit on them.`
      desired.set(`trade:trader:${traderId}`, {
        title: stripEmoji(title),
        body: stripEmoji(body),
        createdAt: latest.created_at,
      })
    }
    db.transaction(() => {
      const existing = db
        .prepare("SELECT id, dedupe_key, title, body, read_at, created_at FROM notifications WHERE kind = 'trade'")
        .all() as { id: number; dedupe_key: string | null; title: string; body: string | null; read_at: string | null; created_at: string }[]
      const byKey = new Map(existing.filter((r) => r.dedupe_key).map((r) => [r.dedupe_key as string, r]))
      const insert = db.prepare(
        "INSERT INTO notifications (kind, title, body, href, dedupe_key, created_at) VALUES ('trade', ?, ?, '#/trade', ?, ?)",
      )
      const update = db.prepare('UPDATE notifications SET title = ?, body = ?, href = ?, read_at = NULL, created_at = ? WHERE id = ?')
      for (const [key, d] of desired) {
        const row = byKey.get(key)
        if (!row) {
          insert.run(d.title, d.body, key, d.createdAt)
        } else if (row.title !== d.title || row.body !== d.body) {
          update.run(d.title, d.body, '#/trade', d.createdAt, row.id)
        }
      }
      const del = db.prepare('DELETE FROM notifications WHERE id = ?')
      for (const row of existing) {
        if (!row.dedupe_key || !desired.has(row.dedupe_key)) del.run(row.id)
      }
    })()
  } catch (err) {
    console.warn('[notify] trade sync failed:', err instanceof Error ? err.message : err)
  }
}

export function list(limit = 40): NotificationRow[] {
  ensure()
  syncTradeOffers()
  return db
    .prepare('SELECT id, kind, title, body, href, read_at, created_at FROM notifications ORDER BY id DESC LIMIT ?')
    .all(limit) as NotificationRow[]
}

export function unreadCount(): number {
  ensure()
  return (db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL').get() as { n: number }).n
}

export function markRead(id: number): void {
  ensure()
  db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND read_at IS NULL').run(nowIso(), id)
}

export function markAllRead(): void {
  ensure()
  db.prepare('UPDATE notifications SET read_at = ? WHERE read_at IS NULL').run(nowIso())
}

/** Keep the list short enough to read — newest 200 survive. */
export function prune(keep = 200): void {
  ensure()
  db.prepare('DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY id DESC LIMIT ?)').run(keep)
}
