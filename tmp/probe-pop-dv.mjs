// Probe the saved POP Series and Dragon Vault pages: every table with a Promotion
// column, the card numbers it prints, and the distinct promotion lines.
import fs from 'node:fs'
import Database from 'better-sqlite3'

const PAGES = [
  ...Array.from({ length: 9 }, (_, i) => ({ setId: `pop${i + 1}`, saved: `tmp/pop${i + 1}.html` })),
  { setId: 'dv1', saved: 'tmp/dv1.html' },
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
const allPromos = new Map()
for (const p of PAGES) {
  const html = fs.readFileSync(p.saved, 'utf8')
  const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/g)]
    .map((m) => m[0])
    .filter((t) => /Promotion/.test(t))
  const seen = new Set()
  let rows = 0
  for (const t of tables) {
    for (const rowHtml of [...t.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0])) {
      const cells = [...rowHtml.matchAll(/<td[\s\S]*?<\/td>/g)].map((m) => m[0])
      if (cells.length < 4) continue
      const raw = strip(cells[0])
      const m = raw.match(/^(\d+)(?:\/\d+)?$/)
      if (!m) continue
      rows++
      seen.add(m[1])
      const cell = cells[cells.length - 1]
      const lines = [...new Set(cell.split(/<br\s*\/?>/i).map(strip).filter(Boolean))]
      for (const l of lines) {
        const key = l
        if (!allPromos.has(key)) allPromos.set(key, `${p.setId} ${m[1]}`)
      }
    }
  }
  const dbNums = new Set(db.prepare('SELECT number FROM cards WHERE set_id = ?').all(p.setId).map((r) => r.number))
  console.log(
    `${p.setId}: promo tables ${tables.length}, rows ${rows}, distinct cards ${seen.size}/${dbNums.size}, missing from page: ${[...dbNums].filter((n) => !seen.has(n)).join(',') || 'none'}`,
  )
}
console.log(`\ndistinct promotion lines: ${allPromos.size}`)
for (const [line, where] of [...allPromos.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  console.log(`  ${where.padEnd(10)} ${line}`)
}
db.close()
