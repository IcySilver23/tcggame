// Tiny in-memory filesystem for the browser build of the server.
// The save itself lives in IndexedDB through the SQLite adapter; this only
// satisfies incidental file reads/writes (backups, CSV group cache, updater).

export type VFile = { data: Uint8Array; mtime: Date }

const files = new Map<string, VFile>()
const dirs = new Set<string>(['/', '/app', '/data', '/data/backups', '/tmp', '/home'])

export function normalizePath(input: string): string {
  let s = String(input ?? '').replace(/\\/g, '/')
  if (!s.startsWith('/')) s = `/${s}`
  const parts: string[] = []
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return `/${parts.join('/')}`
}

export function parentOf(p: string): string {
  const n = normalizePath(p)
  if (n === '/') return '/'
  const i = n.lastIndexOf('/')
  return i <= 0 ? '/' : n.slice(0, i)
}

export function vfsExists(p: string): boolean {
  const n = normalizePath(p)
  return files.has(n) || dirs.has(n)
}

export function vfsIsDir(p: string): boolean {
  return dirs.has(normalizePath(p))
}

export function vfsMkdir(p: string): void {
  let cur = normalizePath(p)
  while (cur !== '/') {
    dirs.add(cur)
    cur = parentOf(cur)
  }
  dirs.add('/')
}

export function vfsRead(p: string): Uint8Array | null {
  return files.get(normalizePath(p))?.data ?? null
}

export function vfsWrite(p: string, data: Uint8Array, mtime = new Date()): void {
  const n = normalizePath(p)
  vfsMkdir(parentOf(n))
  // Copy the bytes so a caller reusing its buffer cannot mutate the file.
  files.set(n, { data: data.slice(), mtime })
}

export function vfsStat(p: string): VFile & { dir: boolean } | null {
  const n = normalizePath(p)
  const f = files.get(n)
  if (f) return { ...f, dir: false }
  if (dirs.has(n)) return { data: new Uint8Array(0), mtime: new Date(0), dir: true }
  return null
}

export function vfsReaddir(p: string): string[] {
  const n = normalizePath(p)
  const prefix = n === '/' ? '/' : `${n}/`
  const out = new Set<string>()
  for (const k of [...files.keys(), ...dirs]) {
    if (!k.startsWith(prefix) || k === n) continue
    const rest = k.slice(prefix.length)
    if (!rest) continue
    out.add(rest.split('/')[0])
  }
  return [...out]
}

export function vfsUnlink(p: string): void {
  files.delete(normalizePath(p))
}

export function vfsRemove(p: string): void {
  const n = normalizePath(p)
  files.delete(n)
  if (n === '/') return
  const prefix = `${n}/`
  for (const k of [...files.keys()]) if (k.startsWith(prefix)) files.delete(k)
  for (const d of [...dirs]) if (d === n || d.startsWith(prefix)) dirs.delete(d)
}

export function vfsRename(from: string, to: string): void {
  const a = normalizePath(from)
  const b = normalizePath(to)
  const f = files.get(a)
  if (f) {
    files.delete(a)
    files.set(b, f)
    return
  }
  if (dirs.has(a)) {
    vfsMkdir(b)
    const prefix = `${a}/`
    for (const [k, v] of [...files]) {
      if (!k.startsWith(prefix)) continue
      files.delete(k)
      files.set(`${b}/${k.slice(prefix.length)}`, v)
    }
  }
}
