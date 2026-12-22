// Builds the phone-only game server:
//   dist/mobile-worker.js — the existing Hono game server + sql.js, bundled for
//                           a browser worker with browser shims for Node APIs.
//   dist/catalog-seed.bin   — the offline card catalogue, gzip-compressed for download.
//                           The .bin name stops Android's asset packer from
//                           unpacking the gzip and renaming the file.
//
// Run after `vite build` (npm run build does both).

import esbuild from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const root = process.cwd()
const shim = (name) => path.join(root, 'src/mobile/shims', name)
const schemaText = fs.readFileSync(path.join(root, 'server/schema.sql'), 'utf8')
const wasmBase64 = fs.readFileSync(path.join(root, 'node_modules/sql.js/dist/sql-wasm.wasm')).toString('base64')

await esbuild.build({
  entryPoints: [path.join(root, 'src/mobile/worker.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  outfile: path.join(root, 'dist/mobile-worker.js'),
  minify: true,
  legalComments: 'none',
  define: {
    __MOBILE_SCHEMA_SQL__: JSON.stringify(schemaText),
    __MOBILE_WASM_BASE64__: JSON.stringify(wasmBase64),
  },
  alias: {
    'node:fs': shim('fs.ts'),
    'node:path': shim('path.ts'),
    'node:os': shim('os.ts'),
    'node:url': shim('url.ts'),
    'node:module': shim('module.ts'),
    'node:crypto': shim('crypto.ts'),
    'node:child_process': shim('child_process.ts'),
    '@hono/node-server': shim('hono-node-server.ts'),
  },
  logLevel: 'info',
})

const seed = path.join(root, 'data/catalog-seed.db')
if (!fs.existsSync(seed)) throw new Error('data/catalog-seed.db is missing')
const gz = zlib.gzipSync(fs.readFileSync(seed), { level: 9 })
fs.writeFileSync(path.join(root, 'dist/catalog-seed.bin'), gz)
for (const stale of ['catalog-seed.db', 'catalog-seed.db.gz']) {
  fs.rmSync(path.join(root, 'dist', stale), { force: true })
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
// Stamp the service worker cache name per release so the iPhone home-screen app
// installs a fresh worker and replaces its old shell and card catalogue.
const swPath = path.join(root, 'dist/sw.js')
if (fs.existsSync(swPath)) {
  const sw = fs.readFileSync(swPath, 'utf8')
  fs.writeFileSync(swPath, sw.replace(/const CACHE = 'tcglife-shell-[^']*'/, `const CACHE = 'tcglife-shell-v${pkg.version}'`))
}
fs.writeFileSync(
  path.join(root, 'dist/android-latest.json'),
  JSON.stringify({
    version: pkg.version,
    apkUrl: 'https://tcglife-gquy19-preview.freebuff.site/TCG-Life-Android.apk',
  }, null, 2) + '\n',
)
console.log(`phone server ready: dist/mobile-worker.js + dist/catalog-seed.bin (${(gz.length / 1048576).toFixed(1)} MB) + dist/android-latest.json (v${pkg.version})`)
