// Probe the saved XY and SM Bulbapedia pages: how many rows, what the promotion
// cells say, and which lines the current route rules cannot place.
import fs from 'node:fs'
import Database from 'better-sqlite3'

const PAGES = [
  { name: 'xyp', saved: 'tmp/xyp.html', re: /^XY\d{2,3}[a-z]?$/, prefix: /XY\d{2}/ },
  { name: 'smp', saved: 'tmp/sm-promos.html', re: /^SM\d{2,3}[a-z]?$/, prefix: /SM\d{2}/ },
]

const strip = (s) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()

const db = new Database('data/tcglife.db', { readonly: true })
for (const p of PAGES) {
  const html = fs.readFileSync(p.saved, 'utf8')
  const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => m[0])
  const table = tables.find((x) => /Promotion/.test(x) && p.prefix.test(x))
  console.log(`\n== ${p.name} ==`)
  if (!table) {
    console.log('no promotion table')
    continue
  }
  const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0])
  const seen = []
  const promos = new Map()
  let cellsSeen = 0
  for (const rowHtml of rows) {
    const cells = [...rowHtml.matchAll(/<td[\s\S]*?<\/td>/g)].map((m) => m[0])
    if (cells.length < 4) continue
    const number = strip(cells[0])
    if (!p.re.test(number)) continue
    const cell = cells[cells.length - 1]
    cellsSeen++
    seen.push(number)
    const lines = [...new Set(cell.split(/<br\s*\/?>/i).map(strip).filter(Boolean))]
    for (const l of lines) promos.set(l, (promos.get(l) ?? 0) + 1)
  }
  const inDb = db.prepare(`SELECT number, id FROM cards WHERE set_id = ?`).all(p.name)
  const dbNums = new Set(inDb.map((r) => r.number))
  const pageNums = new Set(seen)
  console.log(`rows ${seen.length}, cards in catalogue ${inDb.length}`)
  console.log(`on page not in catalogue:`, [...pageNums].filter((n) => !dbNums.has(n)).join(', '))
  console.log(`in catalogue not on page:`, [...dbNums].filter((n) => !pageNums.has(n)).join(', '))
  const unreleased = seen.length
  console.log(`distinct promotion lines: ${promos.size}`)
  const sorted = [...promos.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  for (const [line, n] of sorted) console.log(`  ${String(n).padStart(3)}  ${line}`)
}
db.close()
