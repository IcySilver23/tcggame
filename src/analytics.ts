// Lightweight, cookieless site analytics through Umami Cloud.
// Tracking runs only on the hosted web build. Local dev, the Android APK, and
// the hidden #/dev panel are never tracked. Do Not Track is respected.
import { isNativeApp } from './pwa'

const SCRIPT_URL = 'https://cloud.umami.is/script.js'
const WEBSITE_ID = String(import.meta.env.VITE_UMAMI_WEBSITE_ID ?? '').trim()
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/i

export type AnalyticsProps = Record<string, string | number | boolean | null | undefined>

/** Umami's own opt-out key. The tracker checks it before every send. */
const OPT_OUT_KEY = 'umami.disabled'

type UmamiTracker = {
  track: {
    (): Promise<void>
    (name: string, data?: AnalyticsProps): Promise<void>
    (payload: Record<string, unknown> | ((props: Record<string, unknown>) => Record<string, unknown>)): Promise<void>
  }
}

declare global {
  interface Window {
    umami?: UmamiTracker
  }
}

/** True when a website ID is compiled into this build. */
export const analyticsConfigured = Boolean(WEBSITE_ID)

const canCollect =
  analyticsConfigured &&
  import.meta.env.PROD &&
  typeof window !== 'undefined' &&
  !isNativeApp() &&
  !LOCAL_HOST.test(window.location.hostname)

let scriptStarted = false
let ready = false
const queue: Array<() => void> = []
let sessionStartedAt = 0
let lastActiveSent = 0

function isDevPanel(): boolean {
  return window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] === 'dev'
}

/** True when this browser has turned analytics off in Settings. */
export function isAnalyticsOptedOut(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return Boolean(localStorage.getItem(OPT_OUT_KEY))
  } catch {
    return false
  }
}

/**
 * Turn tracking off or on for this browser only. It writes one localStorage
 * key and never touches the save. Umami's tracker reads the same key, so an
 * already-loaded script stops sending at once; a fresh page does not load it
 * while the key is set.
 */
export function setAnalyticsOptedOut(optedOut: boolean) {
  if (typeof window === 'undefined') return
  try {
    if (optedOut) localStorage.setItem(OPT_OUT_KEY, '1')
    else localStorage.removeItem(OPT_OUT_KEY)
  } catch {
    return
  }
  if (optedOut) {
    queue.length = 0
    return
  }
  if (!canCollect) return
  sessionStartedAt = Date.now()
  lastActiveSent = sessionStartedAt
  whenReady(() => trackPageview())
}

/** Current screen name taken from the hash route, e.g. `packs` or `collection/binders`. */
export function currentScreen(): string {
  const screen = window.location.hash.replace(/^#\/?/, '').split('?')[0]
  return screen || 'home'
}

function flushQueue() {
  if (!window.umami) return
  ready = true
  const pending = queue.splice(0)
  for (const fn of pending) fn()
}

function whenReady(fn: () => void) {
  if (!canCollect || isAnalyticsOptedOut()) return
  if (ready && window.umami) {
    fn()
    return
  }
  queue.push(fn)
  if (scriptStarted) return
  scriptStarted = true

  const script = document.createElement('script')
  script.src = SCRIPT_URL
  script.defer = true
  script.dataset.websiteId = WEBSITE_ID
  // Hash routes are tracked manually in trackPageview().
  script.dataset.autoPageview = 'false'
  script.dataset.doNotTrack = 'true'
  script.dataset.performance = 'false'
  script.dataset.domains = window.location.hostname
  script.onload = flushQueue
  script.onerror = () => {
    scriptStarted = false
    queue.length = 0
  }
  document.head.appendChild(script)
}

function clean(data?: AnalyticsProps) {
  if (!data) return undefined
  const out: Record<string, string | number | boolean | null> = {}
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

/** Send one page view for the current hash route. */
export function trackPageview() {
  if (!canCollect || isAnalyticsOptedOut() || isDevPanel()) return
  whenReady(() => {
    void window.umami?.track((props) => ({ ...props, title: document.title }))
  })
}

/** Send one named action event. Data must stay small and free of save contents. */
export function trackEvent(name: string, data?: AnalyticsProps) {
  if (!canCollect || isAnalyticsOptedOut() || isDevPanel()) return
  whenReady(() => {
    void window.umami?.track(name, clean(data))
  })
}

/**
 * Start the tracker and a quiet activity heartbeat. Umami computes visit time
 * from the gap between the first and last event, so a minute-by-minute
 * `session_active` event lets a one-screen session show real time on site.
 */
export function initAnalytics() {
  if (!canCollect) return
  if (!isAnalyticsOptedOut()) whenReady(() => {})

  sessionStartedAt = Date.now()
  lastActiveSent = sessionStartedAt

  const sendActive = (force = false) => {
    if (!force && document.visibilityState !== 'hidden') return
    if (isAnalyticsOptedOut() || isDevPanel()) return
    const now = Date.now()
    const seconds = Math.round((now - sessionStartedAt) / 1000)
    if (seconds < 15 || now - lastActiveSent < 15_000) return
    lastActiveSent = now
    trackEvent('session_active', { screen: currentScreen(), seconds })
  }

  window.setInterval(() => {
    if (document.visibilityState !== 'visible' || isAnalyticsOptedOut() || isDevPanel()) return
    const now = Date.now()
    if (now - lastActiveSent < 60_000) return
    lastActiveSent = now
    trackEvent('session_active', {
      screen: currentScreen(),
      seconds: Math.round((now - sessionStartedAt) / 1000),
    })
  }, 30_000)

  document.addEventListener('visibilitychange', () => sendActive())
  window.addEventListener('pagehide', () => sendActive(true))
}
