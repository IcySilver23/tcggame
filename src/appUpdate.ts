// App update check for the Android wrapper and the iPhone home-screen app:
// both read a small version file hosted beside the APK.
import { api } from './api'

export const APP_SITE_URL = 'https://tcglife-gquy19-preview.freebuff.site/'
export const ANDROID_APK_DOWNLOAD_URL = `${APP_SITE_URL}TCG-Life-Android.apk`
const MANIFEST_URL = `${APP_SITE_URL}android-latest.json`

export type HostedUpdate = {
  current: string
  latest: string
  apkUrl: string
}

/** True when `latest` is a higher dotted version than `current`. */
export function isNewerVersion(latest: string, current: string): boolean {
  const parse = (v: string) => v.trim().replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0)
  const a = parse(latest)
  const b = parse(current)
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x > y
  }
  return false
}

/** Returns the newer release, or null when this app is current. */
export async function checkForHostedUpdate(): Promise<HostedUpdate | null> {
  const summary = await api.changelogSummary()
  const current = summary.current
  const res = await fetch(`${MANIFEST_URL}?t=${Date.now()}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Update check failed (${res.status})`)
  const data = (await res.json()) as { version?: unknown; apkUrl?: unknown }
  const latest = typeof data.version === 'string' ? data.version.trim() : ''
  if (!latest || !isNewerVersion(latest, current)) return null
  const apkUrl = typeof data.apkUrl === 'string' && /^https:\/\//.test(data.apkUrl)
    ? data.apkUrl
    : ANDROID_APK_DOWNLOAD_URL
  return { current, latest, apkUrl }
}
