import {
  normalizePath,
  vfsExists,
  vfsMkdir,
  vfsRead,
  vfsRead as readVirtualBytes,
  vfsReaddir,
  vfsRemove,
  vfsRename,
  vfsStat,
  vfsUnlink,
  vfsWrite,
} from './vfs'

const enc = new TextEncoder()
const dec = new TextDecoder()

function errno(code: string, p: string): Error {
  const e = new Error(`${code}: ${p}`) as Error & { code?: string }
  e.code = code
  return e
}

function encodingOf(options: unknown): string | null {
  if (typeof options === 'string') return options
  if (options && typeof options === 'object' && 'encoding' in options) {
    return String((options as { encoding?: unknown }).encoding ?? '')
  }
  return null
}

function toBytes(data: unknown, options?: unknown): Uint8Array {
  if (typeof data === 'string') return enc.encode(data)
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  const e = encodingOf(options)
  return enc.encode(String(data ?? (e ? '' : '')))
}

const openFds = new Map<number, Uint8Array>()
let nextFd = 3

const fsShim = {
  existsSync(p: string): boolean { return vfsExists(String(p)) },
  mkdirSync(p: string, _opts?: unknown): void { vfsMkdir(String(p)) },
  readFileSync(p: string, options?: unknown): string | Uint8Array {
    const bytes = vfsRead(String(p))
    if (!bytes) throw errno('ENOENT', String(p))
    return encodingOf(options) ? dec.decode(bytes) : bytes.slice()
  },
  writeFileSync(p: string, data: unknown, options?: unknown): void {
    vfsWrite(String(p), toBytes(data, options))
  },
  appendFileSync(p: string, data: unknown, options?: unknown): void {
    const prev = vfsRead(String(p)) ?? new Uint8Array(0)
    const next = toBytes(data, options)
    const merged = new Uint8Array(prev.length + next.length)
    merged.set(prev)
    merged.set(next, prev.length)
    vfsWrite(String(p), merged)
  },
  readdirSync(p: string): string[] {
    if (!vfsExists(String(p))) throw errno('ENOENT', String(p))
    return vfsReaddir(String(p))
  },
  statSync(p: string) {
    const st = vfsStat(String(p))
    if (!st) throw errno('ENOENT', String(p))
    return {
      size: st.data.length,
      mtime: st.mtime,
      mtimeMs: st.mtime.getTime(),
      isFile: () => !st.dir,
      isDirectory: () => st.dir,
      isSymbolicLink: () => false,
    }
  },
  unlinkSync(p: string): void {
    if (!vfsExists(String(p))) throw errno('ENOENT', String(p))
    vfsUnlink(String(p))
  },
  rmSync(p: string, opts?: { recursive?: boolean; force?: boolean }): void {
    if (!vfsExists(String(p))) {
      if (opts?.force) return
      throw errno('ENOENT', String(p))
    }
    vfsRemove(String(p))
  },
  renameSync(from: string, to: string): void {
    if (!vfsExists(String(from))) throw errno('ENOENT', String(from))
    vfsRename(String(from), String(to))
  },
  copyFileSync(from: string, to: string): void {
    const bytes = vfsRead(String(from))
    if (!bytes) throw errno('ENOENT', String(from))
    vfsWrite(String(to), bytes)
  },
  openSync(p: string): number {
    const bytes = vfsRead(String(p))
    if (!bytes) throw errno('ENOENT', String(p))
    const fd = nextFd++
    openFds.set(fd, bytes)
    return fd
  },
  readSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number): number {
    const bytes = openFds.get(fd)
    if (!bytes) return 0
    const part = bytes.slice(position, position + length)
    buffer.set(part, offset)
    return part.length
  },
  closeSync(fd: number): void { openFds.delete(fd) },
  promises: {
    readFile: async (p: string, options?: unknown) => fsShim.readFileSync(p, options),
    writeFile: async (p: string, data: unknown, options?: unknown) => fsShim.writeFileSync(p, data, options),
  },
  readVirtualBytes,
  normalizePath,
}

export default fsShim
export const {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  rmSync,
  renameSync,
  copyFileSync,
  openSync,
  readSync,
  closeSync,
  promises,
} = fsShim
