// Build server/catalog/limitless-decks.json from Limitless TCG.
//
// Reads the current top archetypes at https://limitlesstcg.com/decks, takes
// each archetype's latest 60-card deck list that resolves in this catalogue,
// and writes the compressed deck library plus every source URL and card
// substitution. Run with: npm run import:limitless
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'

const DB_PATH = path.resolve('data/tcglife.db')
const OUT_PATH = path.resolve('server/catalog/limitless-decks.json')
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
const SOURCE = 'https://limitlesstcg.com/decks'

// Limitless prints current basic Energy under the Mega Evolution Energies set
// (MEE). The catalogue does not carry that set, so these map to the same basic
// Energy card already catalogued under Scarlet & Violet Energies (SVE).
const ENERGY_FALLBACK: Record<string, string> = {
  'Grass Energy': 'sve-1',
  'Fire Energy': 'sve-2',
  'Water Energy': 'sve-3',
  'Lightning Energy': 'sve-4',
  'Psychic Energy': 'sve-5',
  'Fighting Energy': 'sve-6',
  'Darkness Energy': 'sve-7',
  'Metal Energy': 'sve-8',
}

type LimitlessCard = { code: string; number: string; count: number; name: string }
type ResolvedCard = { id: string; count: number; name: string; substitute?: { from: string; to: string; reason: string } }
type ListMeta = { listId: string; title: string; player: string; event: string; placement: string; eventUrl: string | null; playerUrl: string | null }

function decode(text: string): string {
  return text
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
}

function textOf(html: string): string {
  return decode(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
}

async function get(url: string): Promise<string> {
  const res = await fetch(url, { headers: UA })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.text()
}

function parseListCards(html: string): LimitlessCard[] {
  return [...html.matchAll(/<div class="decklist-card" data-id="\d+" data-set="([^"]+)" data-number="([^"]+)"[\s\S]*?<span class="card-count">(\d+)<\/span>\s*<span class="card-name">([^<]+)<\/span>/g)]
    .map((m) => ({ code: m[1], number: m[2], count: Number(m[3]), name: decode(m[4]) }))
}

function parseListMeta(html: string, listId: string): ListMeta {
  const title = decode((/<div class="decklist" data-id="1" data-title="([^"]*)"/.exec(html)?.[1] ?? '').trim())
  const label = decode((/data-label="([^"]*)"/.exec(html)?.[1] ?? '').trim())
  const [labelPlayer = '', labelEvent = ''] = label.split(/,\s*/, 2)
  const resultsBlock = /<div class="decklist-results">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ''
  const first = /<li>([\s\S]*?)<\/li>/.exec(resultsBlock)?.[1] ?? ''
  const placement = textOf(/^[\s\S]*?((?:\d+(?:st|nd|rd|th)|Top \d+)[^<]*)<\/?/.exec(first)?.[1] ?? '').split(' Place')[0]?.trim() ?? ''
  const eventMatch = /<a href="(\/tournaments\/\d+[^"]*)">([^<]+)<\/a>/.exec(first)
  const playerMatch = /<a href="(\/players\/\d+)">([^<]+)<\/a>/.exec(first)
  return {
    listId,
    title: title || decode((/<title>([\s\S]*?)<\/title>/.exec(html)?.[1] ?? '').replace(/\s+–\s+Limitless\s*$/, '').trim()),
    player: decode(playerMatch?.[2] ?? labelPlayer),
    event: decode(eventMatch?.[2] ?? labelEvent),
    placement: placement ? `${placement}${placement.includes('Place') ? '' : ' Place'}` : '',
    eventUrl: eventMatch ? `https://limitlesstcg.com${eventMatch[1]}` : null,
    playerUrl: playerMatch ? `https://limitlesstcg.com${playerMatch[1]}` : null,
  }
}

function main() {
  const db = new Database(DB_PATH, { readonly: true })
  const cardById = db.prepare(
    `SELECT c.id AS id, c.name AS name, c.supertype AS supertype, c.subtypes AS subtypes,
            cc.card_id AS combat, cc.legal_standard AS legalStandard,
            cc.legal_expanded AS legalExpanded
     FROM cards c LEFT JOIN card_combat cc ON cc.card_id = c.id WHERE c.id = ?`,
  )
  const cardBySetNumber = db.prepare(
    `SELECT c.id AS id, c.name AS name, c.supertype AS supertype, c.subtypes AS subtypes,
            cc.card_id AS combat, cc.legal_standard AS legalStandard,
            cc.legal_expanded AS legalExpanded
     FROM cards c JOIN sets s ON s.id = c.set_id
     LEFT JOIN card_combat cc ON cc.card_id = c.id
     WHERE s.ptcgo_code = ? AND c.number = ?`,
  )
  const legalStandardByName = db.prepare(
    `SELECT c.id AS id, c.name AS name, c.supertype AS supertype, c.subtypes AS subtypes,
            cc.card_id AS combat, cc.legal_standard AS legalStandard,
            cc.legal_expanded AS legalExpanded
     FROM cards c JOIN card_combat cc ON cc.card_id = c.id
     WHERE c.name = ? AND cc.legal_standard = 1
     ORDER BY c.id DESC LIMIT 1`,
  )
  const legalityById = db.prepare(
    `SELECT c.supertype AS supertype, cc.card_id AS combat, cc.source AS source,
            cc.source_id AS sourceId, cc.source_url AS sourceUrl, cc.fetched_at AS fetchedAt,
            cc.stage AS stage, cc.evolves_from AS evolvesFrom, cc.hp AS hp, cc.types AS types,
            cc.weaknesses AS weaknesses, cc.resistances AS resistances, cc.retreat AS retreat,
            cc.attacks AS attacks, cc.effect AS effect
     FROM cards c LEFT JOIN card_combat cc ON cc.card_id = c.id WHERE c.id = ?`,
  )
  const jsonArray = (value: unknown): unknown[] | null => {
    if (typeof value !== 'string') return null
    try {
      const parsed = JSON.parse(value) as unknown
      return Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  const combatPlayable = (cardId: string): boolean => {
    const row = legalityById.get(cardId) as {
      supertype: string | null
      combat: string | null
      source: string | null
      sourceId: string | null
      sourceUrl: string | null
      fetchedAt: string | null
      stage: string | null
      evolvesFrom: string | null
      hp: number | null
      types: string | null
      weaknesses: string | null
      resistances: string | null
      retreat: number | null
      attacks: string | null
      effect: string | null
    } | undefined
    if (!row?.combat) return false
    if (!row.source || !row.sourceId || !row.sourceUrl || !row.fetchedAt) return false
    if (row.supertype === 'Pokémon') {
      if (row.hp == null) return false
      const types = jsonArray(row.types)
      if (!types || types.length === 0) return false
      if (!row.stage) return false
      const attacks = jsonArray(row.attacks)
      if (!attacks || attacks.length === 0) return false
      if (!jsonArray(row.weaknesses) || !jsonArray(row.resistances)) return false
      if (row.retreat == null) return false
      if (row.stage !== 'Basic' && !row.evolvesFrom) return false
    } else if (row.supertype === 'Trainer') {
      if (!row.effect || !row.effect.trim()) return false
    } else if (row.supertype === 'Energy') {
      const types = jsonArray(row.types)
      if ((!types || types.length === 0) && (!row.effect || !row.effect.trim())) return false
    }
    return true
  }

  function resolveCard(card: LimitlessCard): ResolvedCard | { missing: string } {
    const rows = cardBySetNumber.all(card.code, card.number) as {
      id: string
      name: string
      supertype: string | null
      subtypes: string | null
      combat: string | null
      legalStandard: number | null
      legalExpanded: number | null
    }[]
    const row = rows.find((entry) => entry.name === card.name && entry.combat) ?? rows.find((entry) => entry.combat)
    if (row) {
      // Limitless lists a current Standard deck, but can name a rotated print
      // of a card that was reprinted in a legal set (for example Pokégear 3.0
      // SVI 186). Use the legal Standard print of the same card name instead.
      if (row.legalStandard !== 1) {
        const reprint = legalStandardByName.get(card.name) as typeof row | undefined
        if (reprint?.combat) {
          return {
            id: reprint.id,
            count: card.count,
            name: reprint.name,
            substitute: {
              from: `${card.code} ${card.number} ${card.name}`,
              to: reprint.id,
              reason: 'The listed print is not marked Standard in this catalogue; the same card name from a Standard-legal print is used.',
            },
          }
        }
      }
      return { id: row.id, count: card.count, name: row.name }
    }
    if (card.code === 'MEE' && ENERGY_FALLBACK[card.name]) {
      const fallback = cardById.get(ENERGY_FALLBACK[card.name]) as typeof rows[number] | undefined
      if (fallback?.combat) {
        return {
          id: fallback.id,
          count: card.count,
          name: fallback.name,
          substitute: {
            from: `${card.code} ${card.number} ${card.name}`,
            to: fallback.id,
            reason: 'The MEE basic Energy print is not in the catalogue; the same basic Energy type from Scarlet & Violet Energies (SVE) is used.',
          },
        }
      }
    }
    return { missing: `${card.count}x ${card.name} (${card.code} ${card.number})` }
  }

  async function run() {
    const indexHtml = await get(SOURCE)
    const archetypeIds = [...new Set([...indexHtml.matchAll(/href="\/decks\/(\d+)"/g)].map((m) => m[1]))]
    const decks: unknown[] = []
    const skipped: { archetype: string; reason: string }[] = []
    for (const archetypeId of archetypeIds) {
      const page = await get(`https://limitlesstcg.com/decks/${archetypeId}`)
      const archetype = decode((/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(page)?.[1] ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())
      const listIds = [...new Set([...page.matchAll(/(?:https:\/\/limitlesstcg\.com)?\/decks\/list\/(\d+)/g)].map((m) => m[1]))].slice(0, 12)
      let found = false
      for (const listId of listIds) {
        const listHtml = await get(`https://limitlesstcg.com/decks/list/${listId}`)
        const rawCards = parseListCards(listHtml)
        const total = rawCards.reduce((sum, card) => sum + card.count, 0)
        if (rawCards.length === 0 || total !== 60) continue
        const resolved: ResolvedCard[] = []
        const missing: string[] = []
        for (const card of rawCards) {
          const result = resolveCard(card)
          if ('missing' in result) missing.push(result.missing)
          else resolved.push(result)
        }
        if (missing.length > 0) continue

        // Validate the mapped deck with the same rules the battle engine uses,
        // including the same combat-data completeness check.
        const names = new Map<string, number>()
        let basics = 0
        let legalStandard = true
        let legalExpanded = true
        for (const entry of resolved) {
          const card = cardById.get(entry.id) as {
            id: string
            name: string
            supertype: string | null
            subtypes: string | null
            combat: string | null
            legalStandard: number | null
            legalExpanded: number | null
          } | undefined
          if (!card?.combat) { missing.push(`${entry.id}: missing combat data`); break }
          if (!combatPlayable(entry.id)) { missing.push(`${entry.id}: incomplete combat data`); break }
          const subtypes = JSON.parse(card.subtypes ?? '[]') as string[]
          const isBasicEnergy = card.supertype === 'Energy' && subtypes.includes('Basic') && !/Special/.test(subtypes.join(' '))
          if (card.supertype === 'Pokémon' && subtypes.includes('Basic')) basics += entry.count
          if (!isBasicEnergy) names.set(card.name, (names.get(card.name) ?? 0) + entry.count)
          if (card.legalStandard !== 1) legalStandard = false
          if (card.legalExpanded !== 1) legalExpanded = false
        }
        const tooMany = [...names.entries()].filter(([, n]) => n > 4)
        if (missing.length > 0 || basics === 0 || tooMany.length > 0) continue

        const meta = parseListMeta(listHtml, listId)
        const substitutes = resolved.filter((entry): entry is ResolvedCard & { substitute: NonNullable<ResolvedCard['substitute']> } => Boolean(entry.substitute))
          .map((entry) => ({ ...entry.substitute, count: entry.count }))
        decks.push({
          id: `limitless-${listId}`,
          archetype,
          archetypeUrl: `https://limitlesstcg.com/decks/${archetypeId}`,
          sourceUrl: `https://limitlesstcg.com/decks/list/${listId}`,
          listId: Number(listId),
          title: meta.title,
          player: meta.player,
          event: meta.event,
          placement: meta.placement,
          playerUrl: meta.playerUrl,
          eventUrl: meta.eventUrl,
          format: legalStandard ? 'standard' : legalExpanded ? 'expanded' : 'unlimited',
          cards: resolved.map((entry) => ({ id: entry.id, count: entry.count })),
          substitutes,
        })
        found = true
        break
      }
      if (!found) skipped.push({ archetype, reason: 'no recent 60-card list resolved in this catalogue' })
      console.log(`${found ? 'ok  ' : 'skip'} ${archetype}`)
    }
    const output = {
      source: 'Limitless TCG',
      sourceUrl: SOURCE,
      format: indexHtml.includes('TEF-DLR') ? 'TEF-DLR' : null,
      fetchedAt: new Date().toISOString(),
      note: 'Deck lists copied from Limitless TCG tournament results and mapped to local card ids by set code and collector number. Basic Energy prints missing from the catalogue (MEE) use the same basic Energy type from SVE; every substitution is recorded per deck.',
      decks,
      skipped,
    }
    fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true })
    fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 1) + '\n')
    console.log(`wrote ${decks.length} decks to ${path.relative(process.cwd(), OUT_PATH)} (${skipped.length} skipped)`)
  }

  run().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}

main()
