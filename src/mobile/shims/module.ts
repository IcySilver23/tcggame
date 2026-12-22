export function createRequire(_base?: string | URL) {
  return function require(id: string): never {
    throw new Error(`Module "${id}" is not available in the phone build`)
  }
}

export default { createRequire }
