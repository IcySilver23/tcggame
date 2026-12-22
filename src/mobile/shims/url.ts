import path from './path'

export function fileURLToPath(input: string | URL): string {
  const url = typeof input === 'string' ? new URL(input) : input
  return decodeURIComponent(path.normalize(url.pathname))
}

export function pathToFileURL(p: string): URL {
  return new URL(`file://${path.resolve(p)}`)
}

export default { fileURLToPath, pathToFileURL, URL }
