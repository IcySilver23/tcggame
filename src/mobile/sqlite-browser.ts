// better-sqlite3-shaped adapter over sql.js for the on-phone server.
// The database is one in-memory SQLite image; the worker persists its exported
// bytes to IndexedDB. Snapshots/restores use the same small virtual filesystem
// the server's file helpers see, so the existing backup code still runs.

import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic, type Statement as SqlJsStatement } from 'sql.js'
import { normalizePath, vfsRead, vfsWrite, vfsExists, vfsMkdir } from './shims/vfs'

const SAVE_NAME = '/data/tcglife.db'
let SQL_STATIC: SqlJsStatic | null = null

export let activeDb: BrowserDatabase | null = null

export async function initBrowserSqlite(wasmBinary: Uint8Array): Promise<void> {
  if (SQL_STATIC) return
  const copy = wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) as ArrayBuffer
  SQL_STATIC = await initSqlJs({ wasmBinary: copy })
}

function normalizeValue(v: unknown): unknown {
  if (v === undefined) return null
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'bigint') return Number(v)
  if (v instanceof Date) return v.toISOString()
  return v
}

function bindObject(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    const nv = normalizeValue(v)
    out[k] = nv
    // sql.js matches the placeholder prefix; the server uses @name.
    if (!k.startsWith('@') && !k.startsWith(':') && !k.startsWith('$')) {
      out[`@${k}`] = nv
      out[`:${k}`] = nv
      out[`$${k}`] = nv
    }
  }
  return out
}

class BrowserStatement {
  private stmt: SqlJsStatement | null = null
  constructor(private db: BrowserDatabase, readonly source: string) {}

  private ensure(): SqlJsStatement {
    if (!this.stmt) this.stmt = this.db.inner.prepare(this.source)
    return this.stmt
  }

  private bindArgs(args: unknown[]): SqlJsStatement {
    const s = this.ensure()
    s.reset()
    if (args.length === 0) return s
    if (args.length === 1 && args[0] !== null && typeof args[0] === 'object'
      && !(args[0] instanceof Uint8Array) && !(args[0] instanceof ArrayBuffer) && !ArrayBuffer.isView(args[0])) {
      s.bind(bindObject(args[0] as Record<string, unknown>) as never)
    } else {
      s.bind(args.map(normalizeValue) as never)
    }
    return s
  }

  get(...args: unknown[]): unknown {
    const s = this.bindArgs(args)
    if (!s.step()) return undefined
    const row = s.getAsObject()
    s.reset()
    return row
  }

  all(...args: unknown[]): unknown[] {
    const s = this.bindArgs(args)
    const rows: unknown[] = []
    while (s.step()) rows.push(s.getAsObject())
    s.reset()
    return rows
  }

  run(...args: unknown[]): { changes: number; lastInsertRowid: number } {
    const s = this.bindArgs(args)
    s.step()
    s.reset()
    const changes = this.db.inner.getRowsModified()
    let lastInsertRowid = 0
    try {
      const res = this.db.inner.exec('SELECT last_insert_rowid() AS id')
      lastInsertRowid = Number(res[0]?.values?.[0]?.[0] ?? 0)
    } catch { /* not a write */ }
    if (!/^\s*(SELECT|PRAGMA|EXPLAIN|WITH)\b/i.test(this.source)) this.db.markDirty()
    return { changes, lastInsertRowid }
  }

  iterate(...args: unknown[]): IterableIterator<unknown> {
    return this.all(...args)[Symbol.iterator]() as IterableIterator<unknown>
  }

  pluck() { return this }
  raw() { return this }
  expand() { return this }
  safeIntegers() { return this }
  bind(..._args: unknown[]) { return this }

  free(): void {
    try { this.stmt?.free() } catch { /* already gone */ }
    this.stmt = null
  }
}

export class BrowserDatabase {
  inner: SqlJsDatabase
  name: string
  private statements = new Map<string, BrowserStatement>()
  private txDepth = 0
  dirty = false
  revision = 0

  constructor(filePath = ':memory:', _options?: unknown) {
    if (!SQL_STATIC) throw new Error('SQLite was not initialized before opening the save')
    const n = filePath === ':memory:' ? filePath : normalizePath(filePath)
    this.name = n
    let bytes: Uint8Array | undefined
    if (n === SAVE_NAME && (globalThis as { __TCGLIFE_DB_BYTES__?: Uint8Array }).__TCGLIFE_DB_BYTES__) {
      bytes = (globalThis as { __TCGLIFE_DB_BYTES__?: Uint8Array }).__TCGLIFE_DB_BYTES__
    } else if (n !== ':memory:' && vfsExists(n)) {
      bytes = vfsRead(n) ?? undefined
    }
    this.inner = bytes ? new SQL_STATIC.Database(bytes) : new SQL_STATIC.Database()
    if (n === SAVE_NAME) activeDb = this
  }

  prepare(sql: string): BrowserStatement {
    let st = this.statements.get(sql)
    if (!st) {
      st = new BrowserStatement(this, sql)
      this.statements.set(sql, st)
    }
    return st
  }

  exec(sql: string): this {
    this.inner.exec(sql)
    if (/(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE)\b/i.test(sql)) this.markDirty()
    return this
  }

  pragma(sql: string): unknown {
    try {
      const res = this.inner.exec(`PRAGMA ${sql}`)
      return res
    } catch {
      // In-memory SQLite has no WAL/locking mode; those pragmas are no-ops here.
      return undefined
    }
  }

  transaction<T extends (...args: never[]) => unknown>(fn: T): T {
    const self = this
    return function (this: unknown, ...args: never[]) {
      const nested = self.txDepth > 0
      const sp = `tcglife_sp_${self.txDepth}`
      self.inner.exec(nested ? `SAVEPOINT ${sp}` : 'BEGIN')
      self.txDepth++
      try {
        const result = fn.apply(this, args)
        if (result && typeof (result as { then?: unknown }).then === 'function') {
          throw new Error('Async transactions are not supported in the phone build')
        }
        self.inner.exec(nested ? `RELEASE ${sp}` : 'COMMIT')
        self.txDepth--
        self.markDirty()
        return result
      } catch (err) {
        self.txDepth--
        try {
          if (nested) self.inner.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`)
          else self.inner.exec('ROLLBACK')
        } catch { /* transaction may already be closed */ }
        throw err
      }
    } as T
  }

  async backup(target: string, _opts?: unknown): Promise<void> {
    const n = normalizePath(target)
    const bytes = this.inner.export()
    vfsWrite(n, bytes)
    // Restoring a snapshot back onto the live save: reload the live connection
    // in place so every imported service keeps using the restored world.
    if (activeDb && activeDb !== this && activeDb.name === n) {
      activeDb.reload(bytes)
    }
  }

  reload(bytes: Uint8Array): void {
    for (const st of this.statements.values()) st.free()
    this.statements.clear()
    try { this.inner.close() } catch { /* already closed */ }
    this.inner = new SQL_STATIC!.Database(bytes)
    this.markDirty()
  }

  exportBytes(): Uint8Array {
    return this.inner.export()
  }

  markDirty(): void {
    this.dirty = true
    this.revision++
  }

  takeDirtyExport(): Uint8Array | null {
    if (!this.dirty) return null
    this.dirty = false
    return this.inner.export()
  }

  close(): void {
    for (const st of this.statements.values()) st.free()
    this.statements.clear()
    try { this.inner.close() } catch { /* already closed */ }
    if (activeDb === this) activeDb = null
  }

  static loadSnapshot(path: string): BrowserDatabase {
    return new BrowserDatabase(path)
  }
}

// The worker installs this before importing the server.
export function installBrowserSqliteFactory(): void {
  ;(globalThis as { __TCGLIFE_SQLITE_FACTORY__?: () => unknown }).__TCGLIFE_SQLITE_FACTORY__ = () => BrowserDatabase
}

export function ensureVirtualDir(p: string): void {
  vfsMkdir(normalizePath(p))
}
