import { normalizePath } from './vfs'

function join(...parts: string[]): string {
  const filtered = parts.filter((p) => p !== '')
  return normalizePath(filtered.join('/'))
}

const pathShim = {
  sep: '/',
  delimiter: ':',
  normalize: normalizePath,
  join,
  resolve(...parts: string[]): string {
    let base = ''
    const rest: string[] = []
    for (let i = parts.length - 1; i >= 0; i--) {
      if (!parts[i]) continue
      if (parts[i].startsWith('/')) {
        base = parts[i]
        break
      }
      rest.unshift(parts[i])
    }
    return base ? normalizePath([base, ...rest].join('/')) : normalizePath(rest.join('/'))
  },
  dirname(p: string): string {
    const n = normalizePath(p)
    if (n === '/') return '/'
    const i = n.lastIndexOf('/')
    return i <= 0 ? '/' : n.slice(0, i)
  },
  basename(p: string, ext?: string): string {
    const n = normalizePath(p)
    let b = n === '/' ? '' : n.slice(n.lastIndexOf('/') + 1)
    if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length)
    return b
  },
  extname(p: string): string {
    const b = pathShim.basename(p)
    const i = b.lastIndexOf('.')
    return i > 0 ? b.slice(i) : ''
  },
  isAbsolute(p: string): boolean {
    return typeof p === 'string' && (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p))
  },
  relative(from: string, to: string): string {
    const a = normalizePath(from)
    const b = normalizePath(to)
    if (a === b) return ''
    const ap = a.split('/').filter(Boolean)
    const bp = b.split('/').filter(Boolean)
    let i = 0
    while (i < ap.length && i < bp.length && ap[i] === bp[i]) i++
    return [...ap.slice(i).map(() => '..'), ...bp.slice(i)].join('/')
  },
}

export default pathShim
export { join }
export const { normalize, resolve, dirname, basename, extname, isAbsolute, relative } = pathShim
