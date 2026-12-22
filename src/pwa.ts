// Web-app plumbing shared by the browser and the installed home-screen app.

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferredPrompt: InstallPromptEvent | null = null
let appInstalled = false
const listeners = new Set<() => void>()

function notify() {
  for (const fn of listeners) fn()
}

export function isStandalone() {
  if (typeof window === 'undefined') return false
  const nav = navigator as Navigator & { standalone?: boolean }
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true
}

export function isIosDevice() {
  if (typeof navigator === 'undefined') return false
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export function isIpadDevice() {
  if (typeof navigator === 'undefined') return false
  return /ipad/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export function isAndroidDevice() {
  return typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent)
}

/** Safari on iPhone/iPad, where Add to Home Screen lives in the Share sheet. */
export function isIosSafari() {
  if (!isIosDevice() || typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  return /safari/i.test(ua) && !/(crios|fxios|edgios|opios|duckduckgo|gsa)/i.test(ua)
}

/** Phones and tablets where the home-screen install makes sense. */
export function isHandheldDevice() {
  if (typeof navigator === 'undefined') return false
  if (/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)) return true
  return isIosDevice() || (navigator.maxTouchPoints > 1 && window.matchMedia('(pointer: coarse)').matches)
}

/** True inside the Android APK wrapper (Capacitor), where no install step is needed. */
export function isNativeApp() {
  if (typeof window === 'undefined') return false
  return Boolean((window as Window & { Capacitor?: unknown }).Capacitor)
}

export function getPwaInstallState() {
  const native = isNativeApp()
  return {
    canInstall: Boolean(deferredPrompt) && !isStandalone() && !native,
    standalone: isStandalone() || appInstalled || native,
    ios: isIosDevice(),
  }
}

export function subscribePwaInstall(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export async function promptPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const prompt = deferredPrompt
  if (!prompt) return 'unavailable'
  deferredPrompt = null
  notify()
  await prompt.prompt()
  const choice = await prompt.userChoice.catch(() => ({ outcome: 'dismissed' as const }))
  return choice.outcome
}

/** Clears old app files and reloads so the iPhone home-screen app picks up a
 *  new release in one tap. The save lives in local storage and is not touched. */
export async function reloadToLatestApp(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations()
      await Promise.all(regs.map(async (reg) => {
        try { await reg.update() } catch { /* offline */ }
        await reg.unregister()
      }))
    }
    if ('caches' in window) {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k.startsWith('tcglife-')).map((k) => caches.delete(k)))
    }
  } catch { /* reload anyway */ }
  const url = new URL(window.location.href)
  url.searchParams.set('v', String(Date.now()))
  window.location.replace(url.toString())
}

export function initPwa() {
  if (typeof window === 'undefined') return

  if (isStandalone() && navigator.storage?.persist) {
    navigator.storage.persist().catch(() => { /* browser may decline */ })
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredPrompt = event as InstallPromptEvent
    notify()
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    appInstalled = true
    notify()
  })

  const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (theme) theme.content = '#101217'

  if ('serviceWorker' in navigator && import.meta.env.PROD && !isNativeApp()) {
    window.addEventListener('load', () => {
      const base = import.meta.env.BASE_URL
      navigator.serviceWorker.register(`${base}sw.js`, { scope: base, updateViaCache: 'none' }).then((reg) => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {})
        })
      }).catch((err) => {
        console.warn('[pwa] service worker registration failed:', err)
      })
    })
  }
}
