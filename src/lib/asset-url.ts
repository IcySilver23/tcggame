/** Resolve a public asset path against the app base (`/` or `/tcggame/`). */
export function assetUrl(url: string | null | undefined): string | null {
  if (!url) return null
  if (!url.startsWith('/') || url.startsWith('//')) return url
  const base = import.meta.env.BASE_URL || '/'
  return `${base.replace(/\/$/, '')}${url}`
}
