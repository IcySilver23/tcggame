// Decides where the game server lives: the desktop server when this page is
// opened from it, or the built-in phone worker when the app is hosted alone.

type Pending = {
  resolve: (res: Response) => void
  reject: (err: Error) => void
}

type WorkerReply = {
  id?: number
  type: string
  label?: string
  message?: string
  status?: number
  statusText?: string
  headers?: [string, string][]
  body?: ArrayBuffer
}

const originalFetch = typeof window !== 'undefined' ? window.fetch.bind(window) : null
let worker: Worker | null = null
let localMode = false
let nextId = 1
const pending = new Map<number, Pending>()
let progressHandler: ((label: string) => void) | null = null

function rejectAll(message: string) {
  for (const p of pending.values()) p.reject(new Error(message))
  pending.clear()
}

export function isLocalBackend(): boolean {
  return localMode
}

export function onMobileBootProgress(fn: (label: string) => void): void {
  progressHandler = fn
}

async function desktopServerAvailable(): Promise<boolean> {
  if (!originalFetch) return true
  try {
    const res = await originalFetch('/api/ping', {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return false
    const ct = res.headers.get('content-type') ?? ''
    if (!ct.includes('application/json')) return false
    const data = await res.json() as { ok?: boolean; runtime?: string }
    return data?.ok === true && data?.runtime === 'tcg-life-server'
  } catch {
    return false
  }
}

function mobileFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!originalFetch) return Promise.reject(new Error('No fetch available'))
  const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(rawUrl, window.location.href)
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
    return originalFetch(input, init)
  }
  if (!worker) return Promise.reject(new Error('The phone game server is not ready'))

  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const headers: Record<string, string> = {}
  const srcHeaders = init?.headers ?? (input instanceof Request ? input.headers : undefined)
  if (srcHeaders) new Headers(srcHeaders).forEach((v, k) => { headers[k] = v })

  let body: string | ArrayBuffer | null | undefined
  const rawBody = init?.body
  if (rawBody instanceof ArrayBuffer) body = rawBody
  else if (rawBody instanceof Uint8Array) body = rawBody.buffer.slice(rawBody.byteOffset, rawBody.byteOffset + rawBody.byteLength) as ArrayBuffer
  else if (ArrayBuffer.isView(rawBody)) body = new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength).slice().buffer
  else if (typeof rawBody === 'string') body = rawBody
  else if (rawBody == null) body = null
  else if (rawBody instanceof URLSearchParams) body = rawBody.toString()
  else body = String(rawBody)

  const id = nextId++
  return new Promise<Response>((resolve, reject) => {
    const signal = init?.signal
    if (signal?.aborted) {
      reject(new DOMException('The request was aborted', 'AbortError'))
      return
    }
    const onAbort = () => {
      pending.delete(id)
      reject(new DOMException('The request was aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    pending.set(id, {
      resolve: (res) => {
        signal?.removeEventListener('abort', onAbort)
        resolve(res)
      },
      reject: (err) => {
        signal?.removeEventListener('abort', onAbort)
        reject(err)
      },
    })
    const transfer: Transferable[] = []
    if (body instanceof ArrayBuffer) transfer.push(body)
    worker!.postMessage({
      id,
      type: 'request',
      path: `${url.pathname}${url.search}`,
      method,
      headers,
      body,
    }, transfer)
  })
}

function startWorker(): Promise<void> {
  return new Promise((resolve, reject) => {
    worker = new Worker(`${import.meta.env.BASE_URL}mobile-worker.js`)
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const msg = event.data
      if (!msg) return
      if (msg.type === 'progress') {
        progressHandler?.(msg.label ?? 'Starting…')
        return
      }
      if (msg.type === 'ready') {
        localMode = true
        resolve()
        return
      }
      if (msg.type === 'boot-error') {
        reject(new Error(msg.message || 'The phone game server could not start'))
        return
      }
      if (msg.type === 'response' && typeof msg.id === 'number') {
        const p = pending.get(msg.id)
        if (!p) return
        pending.delete(msg.id)
        const status = msg.status ?? 500
        const headers = new Headers()
        for (const [k, v] of msg.headers ?? []) headers.append(k, v)
        const body = status === 204 || status === 304 || !msg.body || msg.body.byteLength === 0 ? null : msg.body
        p.resolve(new Response(body, { status, statusText: msg.statusText ?? '', headers }))
      }
    }
    worker.onerror = (event) => {
      const message = event.message || 'The phone game server crashed'
      rejectAll(message)
      reject(new Error(message))
    }
    worker.onmessageerror = () => rejectAll('The phone game server sent an unreadable reply')
  })
}

/** Install the phone server when no desktop server answers /api/ping. */
export async function initBackend(): Promise<void> {
  if (await desktopServerAvailable()) return
  if (!originalFetch) throw new Error('This browser cannot run the phone build')
  await startWorker()
  window.fetch = mobileFetch as typeof fetch

  // Persist promptly when the app is backgrounded or closed.
  const flush = () => {
    try { worker?.postMessage({ type: 'flush' }) } catch { /* worker gone */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
  window.addEventListener('pagehide', flush)
}
