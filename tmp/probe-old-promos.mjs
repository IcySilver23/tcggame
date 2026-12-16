// Probe the saved older English promo pages: rows, coverage of the catalogue set,
// and the distinct promotion lines the page prints.
import fs from 'node:fs'
import Database from 'better-sqlite3'

const PAGES = [
  { setId: 'svp', saved: 'tmp/svp.html', norm: (s) => s.replace(/^0+(?=\d)/, '') },
  { setId: 'basep', saved: 'tmp/wizp.html', norm: (s) => s },
  { setId: 'np', saved: 'tmp/np.html', norm: (s) => s.replace(/^0+(?=\d)/, '') },
  { setId: 'dpp', saved: 'tmp/dpp.html', norm: (s) => s },
  { setId: 'hsp', saved: 'tmp/hgssp.html', norm: (s) => s },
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
  const table = [...html.matchAll(/<table[\s\S]*?<\/table>/g)]
    .map((m) => m[0])
    .find((x) => /Promotion/.test(x))
  console.log(`\n== ${p.setId} ==`)
  if (!table) {
    console.log('no promotion table')
    continue
  }
  const seen = []
  const promos = new Map()
  const skipped = []
  for (const rowHtml of [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0])) {
    const cells = [...rowHtml.matchAll(/<td[\s\S]*?<\/td>/g)].map((m) => m[0])
    if (cells.length < 3) continue
    const raw = strip(cells[0])
    if (!raw || raw === 'No.' || !/\d/.test(raw)) continue
    const number = p.norm(raw)
    const cell = cells[cells.length - 1]
    if (!cell) continue
    seen.push({ raw, number })
    const lines = [...new Set(cell.split(/<br\s*\/?>/i).map(strip).filter(Boolean))]
    for (const l of lines) promos.set(l, (promos.get(l) ?? 0) + 1)
  }
  const inDb = db.prepare('SELECT number FROM cards WHERE set_id = ?').all(p.setId)
  const dbNums = new Set(inDb.map((r) => r.number))
  const pageNums = new Set(seen.map((r) => r.number))
  console.log(`rows ${seen.length}, cards in catalogue ${inDb.length}`)
  console.log(`page raw sample: ${seen.slice(0, 5).map((r) => r.raw).join(', ')}`)
  console.log(`page not in catalogue (${[...pageNums].filter((n) => !dbNums.has(n)).length}):`, [...pageNums].filter((n) => !dbNums.has(n)).join(', '))
  console.log(`catalogue not on page (${[...dbNums].filter((n) => !pageNums.has(n)).length}):`, [...dbNums].filter((n) => !pageNums.has(n)).join(', '))
  console.log(`distinct promotion lines: ${promos.size}`)
  for (const [line, n] of [...promos.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`  ${String(n).padStart(3)}  ${line}`)
  }
}
db.close()
