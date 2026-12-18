// Deck import check — pasted deck lists resolve local card ids, keep unowned
// copies for gray display/purchase, and save without allowing a battle yet.
//
//   npx tsx tmp/check-tcg-import.ts
//
// Runs on a scratch copy of data/tcglife.db.
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'

const HOME = path.resolve('tmp/tcg-import-home')
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
copySave('data/tcglife.db', path.join(HOME, 'data/tcglife.db'))
process.env.TCGLIFE_HOME = HOME

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

async function main() {
  const { db } = await import('../server/lib/db')
  const decks = await import('../server/services/tcgdecks')
  const importer = await import('../server/services/tcgdeckimport')
  const engine = await import('../server/services/tcgbattle')
  const hub = await import('../server/services/tcgbattlehub')
  const limitless = await import('../server/services/tcglimitless')

  const sample = limitless.LIMITLESS_DECKS.find((deck) => deck.archetype === 'Dragapult') ?? limitless.LIMITLESS_DECKS[0]
  const rows = db.prepare(
    `SELECT c.id AS id, c.name AS name, c.number AS number, s.ptcgo_code AS code
     FROM cards c JOIN sets s ON s.id = c.set_id WHERE c.id = ?`,
  )
  const energyLines: Record<string, string> = {
    'sve-2': '3 Fire Energy MEE 10',
    'sve-5': '3 Psychic Energy MEE 13',
    'sve-7': '3 Darkness Energy MEE 15',
  }
  const lines: string[] = []
  for (const entry of sample.cards) {
    if (energyLines[entry.id]) {
      lines.push(energyLines[entry.id])
      continue
    }
    const card = rows.get(entry.id) as { id: string; name: string; number: string; code: string | null } | undefined
    if (!card) throw new Error(`missing card ${entry.id}`)
    lines.push(`${entry.count} ${card.name} ${card.code ?? card.id.toUpperCase()} ${card.number}`)
  }
  const text = `Pokémon: 20\n${lines.slice(0, 8).join('\n')}\nTrainer: 32\n${lines.slice(8, 20).join('\n')}\nEnergy: 8\n${lines.slice(20).join('\n')}\nTotal Cards: 60`

  const imported = await importer.importDeckList(text)
  check(imported.ok && imported.unresolved.length === 0, 'a pasted Limitless/PTCGL-style list imports completely')
  const left = [...imported.cards].sort().join(',')
  const right = [...sample.deck].sort().join(',')
  check(left === right, 'MEE basic Energy and set codes map to the same local card ids')
  check(imported.cards.length === 60, 'the imported list keeps all 60 copies')
  const first = imported.cards[0]
  check(Boolean(imported.cardInfo[first]?.name && imported.cardInfo[first]?.imageSmall !== undefined), 'imported card metadata is returned for the builder')
  check(imported.cardInfo[first]?.owned === 0, 'an unowned card reports zero owned copies')

  const validation = decks.validateDeck(imported.cards, 'standard')
  check(!validation.ok && validation.reasons.some((reason) => reason.includes('you own 0')), 'ownership is reported as a missing-card reason')
  check(validation.saveOk, 'an unowned imported deck is still saveable')
  check(engine.validateBattleDeck(imported.cards, 'standard').ok, 'the imported list is structurally legal')
  const saved = decks.saveDeck('Imported Dragapult', imported.cards, 'standard')
  check(saved.ok, 'an imported deck with unowned cards saves')
  if (saved.ok) {
    const listed = decks.listDecks()
    check(listed.some((deck) => deck.id === saved.deck.id && deck.cards.length === 60), 'the imported deck is listed')
    const info = decks.cardInfo(saved.deck.cards)
    check(info[imported.cards[0]]?.name === imported.cardInfo[imported.cards[0]]?.name, 'saved-deck card metadata covers unowned cards')
    const start = hub.startBattle(saved.deck.id, 'casual')
    check(!start.ok && start.error.includes('legal'), 'a battle still refuses a deck with missing cards')
  }

  const direct = await importer.importDeckList('4 sv1-112\n2 Riolu\n2 Missing Card SVI 999')
  const rioluIds = direct.cards.slice(4)
  check(
    direct.ok &&
      direct.cards.slice(0, 4).every((id) => id === 'sv1-112') &&
      rioluIds.length === 2 &&
      rioluIds.every((id) => direct.cardInfo[id]?.name === 'Riolu'),
    'direct ids and name-only lines resolve',
  )
  check(direct.unresolved.length === 1 && direct.unresolved[0].includes('Missing Card'), 'unknown lines are reported')
  const none = await importer.importDeckList('2 Not A Real Card SVI 999')
  check(!none.ok && none.unresolved.length === 1, 'a list with no matching cards is refused')
  const otherUrl = await importer.importDeckList('https://example.com/decks/list/1')
  check(!otherUrl.ok && Boolean(otherUrl.error), 'non-Limitless URLs are refused without fetching')

  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exit(1)
})
