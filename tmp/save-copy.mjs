// A scratch copy of a save, taken by SQLite instead of by `cp`.
//
// The gate used to copy tcglife.db together with its -wal and -shm sidecars. That is
// not a snapshot: a running dev server checkpoints and writes while the copies run, so
// a step can read a main file from one moment against a WAL from another and fail on a
// state the game never wrote (the Academy step went red exactly that way). `VACUUM INTO`
// runs inside SQLite, so the copy is one consistent state with the WAL already folded in,
// even while a writer is live — and the copy needs no sidecars of its own.
//
// Used by every save copy the release gate makes: tmp/check-sealed-suite.ts (the audit
// home every later step descends from), scripts/check-release.sh's scratch(), and the
// per-set checks in tmp/check-cn-set.ts and tmp/check-cs-packs.ts.
//
//   node tmp/save-copy.mjs <source.db> <destination.db>
import { mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

/**
 * Copy `source` to `destination` as one consistent SQLite snapshot (WAL included).
 * The destination and any stale sidecars are removed first, because `VACUUM INTO`
 * refuses to overwrite a file.
 */
export function copySave(source, destination, busyTimeout = 10000) {
  for (const suffix of ['', '-wal', '-shm']) rmSync(destination + suffix, { force: true })
  mkdirSync(dirname(resolve(destination)), { recursive: true })
  const src = new Database(source, { readonly: true, fileMustExist: true })
  try {
    // A live writer can hold the lock for a moment; wait for it rather than fail the copy.
    src.pragma(`busy_timeout = ${busyTimeout}`)
    // VACUUM INTO takes a path literal, not a bound parameter.
    src.exec(`VACUUM INTO '${destination.replace(/'/g, "''")}'`)
  } finally {
    src.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [source, destination] = process.argv.slice(2)
  if (!source || !destination) {
    console.error('usage: node tmp/save-copy.mjs <source.db> <destination.db>')
    process.exit(2)
  }
  copySave(source, destination)
  console.log(`save copy: ${source} -> ${destination} (VACUUM INTO snapshot)`)
}
