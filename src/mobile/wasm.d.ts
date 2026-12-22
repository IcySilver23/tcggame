import 'vite/client'

declare global {
  // Values set by the phone worker before server modules are imported.
  // eslint-disable-next-line no-var
  var __TCGLIFE_SQLITE_FACTORY__: (() => unknown) | undefined
  // eslint-disable-next-line no-var
  var __TCGLIFE_DB_BYTES__: Uint8Array | undefined
  // eslint-disable-next-line no-var
  var __TCGLIFE_SCHEMA__: string | undefined
  // eslint-disable-next-line no-var
  var __TCGLIFE_APP_FETCH__: ((req: Request) => Response | Promise<Response>) | undefined
}

export {}
