// One release pipeline, many lines (roadmap 2.0, phase 0.2).
//
// Every release file used to be wired in by hand: a JSON import, a marker
// constant, two wrapper functions and a `loadX()`. Adding the Japanese line would
// have meant a fourth copy of all of it, and every caller had to know which file
// held the thing it needed (packodds imported the Chinese file by name to read
// its ladders). Here a line is a row: the file states its own `line`, gets a
// marker derived from it, and everything downstream iterates the registry.
//
// The imports are static, not a directory scan: the packaged build is CJS inside
// a Node single executable, where `import.meta.url` does not exist and a runtime
// readdir would break the exe. Adding a line is one import and one row in FILES —
// the file itself needs nothing but its `line` field.
import en from './en.json'
import zhCn from './zh-cn.json'
import type { LocalCard, LocalReleases } from './types'

export type { LocalCard, LocalProduct, LocalReleases, LocalSet, LadderGroup } from './types'

/** A release file plus the two facts the registry needs from it. */
export type ReleaseFile = LocalReleases & {
  /** Which printing line this file belongs to: 'en', 'zh-CN', 'ja', … */
  line: string
  /** Human name for logs and status screens. */
  label?: string
  /** The applied-marker key this file used before the registry existed. */
  marker?: string
}

const FILES: ReleaseFile[] = [en as ReleaseFile, zhCn as ReleaseFile]

export type ReleaseLine = {
  id: string
  label: string
  /** Meta key holding the revision this save has applied for this line. */
  marker: string
  /** The old key, migrated once on boot so a save does not re-walk its rows. */
  legacyMarker: string | null
  data: LocalReleases
}

function toLine(f: ReleaseFile): ReleaseLine {
  return {
    id: f.line,
    label: f.label ?? f.line,
    marker: `catalog:release:${f.line}`,
    legacyMarker: f.marker ?? null,
    data: f as LocalReleases,
  }
}

export const RELEASE_LINES: ReleaseLine[] = FILES.map(toLine)

/**
 * Add a line to this process's registry — for audits, not for shipping.
 *
 * `check:release` uses this to land a third line on a scratch save: a Japanese
 * fixture with real set, card and product rows, whose only file is in the probe.
 * That is how the independence claim is tested against a line this build has
 * never seen, instead of inferring it from clearing a marker on one it has. The
 * registry refuses a duplicate id or marker, so a fixture cannot shadow a real
 * line, and nothing persists: the next process starts from FILES again.
 */
export function registerReleaseLineForAudit(file: ReleaseFile): ReleaseLine {
  const line = toLine(file)
  if (RELEASE_LINES.some((l) => l.id === line.id)) throw new Error(`release line ${line.id} is already registered`)
  if (RELEASE_LINES.some((l) => l.marker === line.marker)) throw new Error(`release marker ${line.marker} is already registered`)
  RELEASE_LINES.push(line)
  return line
}

export function releaseLine(id: string): ReleaseLine | undefined {
  return RELEASE_LINES.find((l) => l.id === id)
}

/**
 * Every card every line carries.
 *
 * The pack-odds service needs the printed tiers and the published ladders, and it
 * used to import the Chinese file directly — which meant a Japanese ladder would
 * have been invisible to it. It asks the registry instead, so whichever line
 * declares a ladder is the one that prices it.
 */
export function allReleaseCards(): LocalCard[] {
  return RELEASE_LINES.flatMap((l) => l.data.cards)
}

export function allLadderPacks(): Record<string, NonNullable<LocalReleases['ladderPacks']>[string]> {
  const out: Record<string, NonNullable<LocalReleases['ladderPacks']>[string]> = {}
  for (const line of RELEASE_LINES) Object.assign(out, line.data.ladderPacks ?? {})
  return out
}
