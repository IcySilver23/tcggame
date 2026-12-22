// The TCG Life game server, running inside the phone browser as a worker.
// It loads the card catalogue once, keeps the save in IndexedDB, and answers
// the same /api requests the desktop server answers.

import { activeDb, initBrowserSqlite, installBrowserSqliteFactory } from './sqlite-browser'

declare const __MOBILE_SCHEMA_SQL__: string
declare const __MOBILE_WASM_BASE64__: string

function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

type WorkerRequest = {
  id: number
  type: 'request'
  path: string
  method: string
  headers: Record<string, string>
  body?: string | ArrayBuffer | null
}

type WorkerMessage = WorkerRequest | { type: 'flush' }

const scope = self as unknown as {
  postMessage: (message: unknown, transfer?: Transferable[]) => void
  onmessage: ((event: MessageEvent) => void) | null
}
const DB_NAME = 'tcglife-mobile'
const STORE = 'files'
const SAVE_KEY = 'save'
const SEED_URL = new URL('catalog-seed.bin', (self as unknown as { location: { href: string } }).location.href).href

let appFetch: ((req: Request) => Response | Promise<Response>) | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let saving: Promise<void> | null = null
let lastSavedRevision = -1

function postProgress(label: string) {
  scope.postMessage({ type: 'progress', label })
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Could not open phone storage'))
  })
}

async function idbGet(key: string): Promise<Uint8Array | null> {
  const db = await openIdb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => {
        const v = req.result
        if (v instanceof Uint8Array) resolve(v)
        else if (v instanceof ArrayBuffer) resolve(new Uint8Array(v))
        else resolve(null)
      }
      req.onerror = () => reject(req.error ?? new Error('Could not read phone save'))
    })
  } finally {
    db.close()
  }
}

async function idbSet(key: string, value: Uint8Array): Promise<void> {
  const db = await openIdb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(value, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Could not write phone save'))
      tx.onabort = () => reject(tx.error ?? new Error('Phone storage is full'))
    })
  } finally {
    db.close()
  }
}

async function saveNow(): Promise<void> {
  if (saving) {
    await saving
    return saveNow()
  }
  const db = activeDb
  if (!db) return
  if (db.revision === lastSavedRevision) return
  const bytes = db.takeDirtyExport()
  if (!bytes) return
  const rev = db.revision
  lastSavedRevision = rev
  saving = idbSet(SAVE_KEY, bytes).finally(() => { saving = null })
  await saving
  // If a write arrived while the export was being stored, schedule another pass.
  if (activeDb && activeDb.dirty) scheduleSave(400)
}

function scheduleSave(delay = 900) {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    void saveNow().catch((err) => console.error('[mobile] save failed:', err))
  }, delay)
}

async function loadInitialBytes(): Promise<Uint8Array | null> {
  const saved = await idbGet(SAVE_KEY).catch(() => null)
  if (saved && saved.length > 4096) return saved
  postProgress('Downloading the card catalogue (first run only)…')
  const res = await fetch(SEED_URL, { cache: 'force-cache' })
  if (!res.ok) throw new Error(`Could not load the card catalogue (HTTP ${res.status})`)
  const raw = new Uint8Array(await res.arrayBuffer())
  if (raw.length < 1024) throw new Error('The card catalogue is empty')
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser is too old to open the card catalogue. Update your browser and try again.')
  }
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  if (bytes.length < 4096) throw new Error('The card catalogue is empty')
  return bytes
}

function installProcessShim() {
  const g = globalThis as unknown as { process?: Record<string, unknown> }
  if (g.process) return
  g.process = {
    env: { TCGLIFE_MOBILE: '1', NODE_ENV: 'production' },
    argv: ['node', '/app/server/index.js'],
    execPath: '/app/TCG-Life',
    pid: 1,
    platform: 'browser',
    version: 'v22.0.0',
    versions: {},
    cwd: () => '/',
    exit: () => { throw new Error('The phone build cannot exit the game process') },
    kill: () => { throw new Error('No child processes on this device') },
    nextTick: (fn: (...args: unknown[]) => void, ...args: unknown[]) => setTimeout(() => fn(...args), 0),
  }
}

async function boot() {
  postProgress('Starting TCG Life on this device…')
  installProcessShim()
  await initBrowserSqlite(base64Bytes(__MOBILE_WASM_BASE64__))
  installBrowserSqliteFactory()

  const bytes = await loadInitialBytes()
  ;(globalThis as { __TCGLIFE_DB_BYTES__?: Uint8Array }).__TCGLIFE_DB_BYTES__ = bytes ?? undefined
  ;(globalThis as { __TCGLIFE_SCHEMA__?: string }).__TCGLIFE_SCHEMA__ = __MOBILE_SCHEMA_SQL__

  postProgress('Preparing cards, packs and your save…')
  await import('../../server/index')
  appFetch = (globalThis as { __TCGLIFE_APP_FETCH__?: typeof appFetch }).__TCGLIFE_APP_FETCH__ ?? null
  if (!appFetch) throw new Error('The game server did not start')

  // Persist the initial/migrated database before announcing readiness so the
  // next launch starts straight from the user's own save.
  await saveNow()
  const db = activeDb
  if (db) {
    try { db.pragma('foreign_keys = ON') } catch { /* already on */ }
  }
  postProgress('Ready')
  scope.postMessage({ type: 'ready' })

  setInterval(() => {
    if (activeDb?.dirty) scheduleSave(50)
  }, 2000)
}

async function handleRequest(msg: WorkerRequest) {
  try {
    if (!appFetch) throw new Error('The game is still starting')
    const headers = new Headers(msg.headers)
    const hasBody = msg.body !== undefined && msg.body !== null && msg.method !== 'GET' && msg.method !== 'HEAD'
    const req = new Request(`https://tcglife.local${msg.path}`, {
      method: msg.method,
      headers,
      body: hasBody ? msg.body : undefined,
    })
    const res = await appFetch(req)
    const buffer = res.status === 204 || res.status === 304 ? new ArrayBuffer(0) : await res.arrayBuffer()
    const outHeaders: [string, string][] = []
    res.headers.forEach((v, k) => outHeaders.push([k, v]))
    scope.postMessage({
      id: msg.id,
      type: 'response',
      ok: true,
      status: res.status,
      statusText: res.statusText,
      headers: outHeaders,
      body: buffer,
    }, [buffer])
    if (activeDb?.dirty) scheduleSave(700)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[mobile] request failed:', msg.path, message)
    const body = new TextEncoder().encode(JSON.stringify({ error: message })).buffer
    scope.postMessage({
      id: msg.id,
      type: 'response',
      ok: false,
      status: 500,
      statusText: 'Phone server error',
      headers: [['content-type', 'application/json']],
      body,
    }, [body])
  }
}

scope.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const msg = event.data
  if (!msg) return
  if (msg.type === 'flush') {
    void saveNow().then(() => scope.postMessage({ type: 'flushed' })).catch(() => {})
    return
  }
  if (msg.type === 'request') {
    void handleRequest(msg)
  }
}

boot().catch((err) => {
  const message = err instanceof Error ? err.message : String(err)
  console.error('[mobile] boot failed:', err)
  scope.postMessage({ type: 'boot-error', message })
})
