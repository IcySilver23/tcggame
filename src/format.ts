// Formatting helpers the app shell needs. They live apart from components.tsx
// on purpose: components pulls the card image + foil renderer, and importing it
// from App would put that whole system back in the entry chunk (roadmap 16.0).

export function fmtUsd(n: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (n == null) return '—'
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  if (opts.compact && abs >= 10000) {
    return `${sign}$${(abs / 1000).toFixed(1)}k`
  }
  return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Signed money for values that can go both ways: +$12.00, -$12.00, or $0.00. */
export function fmtSignedUsd(n: number | null | undefined): string {
  if (n == null) return '—'
  const text = fmtUsd(n)
  return n > 0 ? `+${text}` : text
}

/**
 * Format a game-day key as a readable UTC label. Keys are `YYYY-MM-DD` for
 * 24-hour days, `YYYY-MM-DD-am`/`-pm` for 12-hour days and `YYYY-MM-DD-HH` for
 * 2-hour days; a plain date is accepted too. Invalid keys fall back to the
 * raw text instead of rendering "Invalid Date".
 */
export function fmtGameDayKey(key: string | null | undefined): string {
  if (!key) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:-(am|pm|\d{1,2}))?$/.exec(key)
  if (!m) return key
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const date = new Date(Date.UTC(y, mo - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return key
  const dateLabel = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  const tail = m[4]
  if (!tail) return dateLabel
  const hour = tail === 'am' ? 0 : tail === 'pm' ? 12 : Number(tail)
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return dateLabel
  const time = new Date(Date.UTC(y, mo - 1, d, hour)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
  return `${dateLabel} · ${time} UTC`
}

/** Return-on-cost percent for lists: one decimal, capped at +999%+ for huge cost-share returns. */
export function fmtRoiPct(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return '—'
  if (n > 9.99) return '+999%+'
  return `${n > 0 ? '+' : ''}${(n * 100).toFixed(1)}%`
}
