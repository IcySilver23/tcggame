// Import deck lists copied from card sites (Limitless, Pokémon TCG Live and
// other text exports) or fetched from a Limitless TCG deck list link.
//
// The importer only resolves cards that exist in the local catalogue. It does
// not require the player to own them: the builder shows unowned cards gray so
// the player can open the card detail page and buy them.
import { db } from '../lib/db'
import { cardInfo, type OwnedCard } from './tcgdecks'

export type DeckImportResult = {
  ok: boolean
  cards: string[]
  cardInfo: Record<string, OwnedCard>
  unresolved: string[]
  name?: string
  sourceUrl?: string
  error?: string
}

type CardLookupRow = {
  id: string
  name: string
  number: string
  hasCombat: number
}

type ParsedEntry = {
  count: number
  name: string
  code: string | null
  number: string | null
  cardId: string | null
  raw: string
}

type LimitlessRawCard = {
  code: string
  number: string
  count: number
  name: string
}

const LIMITLESS_HOSTS = new Set(['limitlesstcg.com', 'www.limitlesstcg.com'])

const BASIC_ENERGY_BY_WORD: Record<string, string> = {
  grass: 'sve-1',
  fire: 'sve-2',
  water: 'sve-3',
  lightning: 'sve-4',
  psychic: 'sve-5',
  fighting: 'sve-6',
  darkness: 'sve-7',
  metal: 'sve-8',
}

const BASIC_ENERGY_BY_LETTER: Record<string, string> = {
  g: 'sve-1',
  r: 'sve-2',
  w: 'sve-3',
  l: 'sve-4',
  p: 'sve-5',
  f: 'sve-6',
  d: 'sve-7',
  m: 'sve-8',
}

// PTCGL uses SVP for Scarlet & Violet Black Star Promos; the catalogue stores
// that set under its API id with the PR-SV code.
const SET_CODE_ALIASES: Record<string, string> = {
  SVP: 'svp',
}

let cachedSetCodes: Map<string, string> | null = null
const cachedSetCards = new Map<string, Map<string, CardLookupRow[]>>()

function decodeHtml(text: string): string {
  return text
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
}

function normalizeNumber(value: string): string {
  const first = value.trim().replace(/^#/, '').split('/')[0].trim().toUpperCase()
  return first.replace(/\d+/g, (digits) => String(Number(digits)))
}

function normalizeName(value: string): string {
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function setCodeMap(): Map<string, string> {
  if (cachedSetCodes) return cachedSetCodes
  const map = new Map<string, string>()
  const rows = db.prepare('SELECT id, ptcgo_code FROM sets').all() as { id: string; ptcgo_code: string | null }[]
  for (const row of rows) {
    map.set(row.id.toUpperCase(), row.id)
    if (row.ptcgo_code) map.set(row.ptcgo_code.trim().toUpperCase(), row.id)
  }
  for (const [alias, id] of Object.entries(SET_CODE_ALIASES)) {
    if (!map.has(alias)) map.set(alias, id)
  }
  cachedSetCodes = map
  return map
}

function resolveSetId(code: string | null): string | null {
  if (!code) return null
  return setCodeMap().get(code.trim().toUpperCase()) ?? null
}

function cardsInSet(setId: string): Map<string, CardLookupRow[]> {
  const cached = cachedSetCards.get(setId)
  if (cached) return cached
  const rows = db
    .prepare(
      `SELECT c.id AS id, c.name AS name, c.number AS number,
              CASE WHEN cc.card_id IS NOT NULL THEN 1 ELSE 0 END AS hasCombat
       FROM cards c LEFT JOIN card_combat cc ON cc.card_id = c.id
       WHERE c.set_id = ?
       ORDER BY c.position ASC, c.id ASC`,
    )
    .all(setId) as CardLookupRow[]
  const map = new Map<string, CardLookupRow[]>()
  for (const row of rows) {
    const key = normalizeNumber(row.number)
    const list = map.get(key) ?? []
    list.push(row)
    map.set(key, list)
  }
  cachedSetCards.set(setId, map)
  return map
}

function cardExists(cardId: string): boolean {
  return Boolean(db.prepare('SELECT 1 AS found FROM cards WHERE id = ?').get(cardId))
}

function basicEnergyFallbackId(rawName: string): string | null {
  const name = normalizeName(rawName)
    .replace(/[{}()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!/\benergy$/.test(name)) return null
  const letter = /^(?:basic )?([a-z]) energy$/.exec(name)
  if (letter) {
    const id = BASIC_ENERGY_BY_LETTER[letter[1]]
    return id && cardExists(id) ? id : null
  }
  const word = /^(?:basic )?(grass|fire|water|lightning|psychic|fighting|darkness|metal) energy$/.exec(name)
  if (word) {
    const id = BASIC_ENERGY_BY_WORD[word[1]]
    return id && cardExists(id) ? id : null
  }
  return null
}

function latestCardIdByName(rawName: string): string | null {
  const name = rawName.replace(/\s+/g, ' ').trim()
  if (!name) return null
  const row = db
    .prepare(
      `SELECT c.id AS id
       FROM cards c JOIN sets s ON s.id = c.set_id
       LEFT JOIN card_combat cc ON cc.card_id = c.id
       WHERE c.name = ? COLLATE NOCASE
       ORDER BY CASE WHEN cc.card_id IS NOT NULL THEN 0 ELSE 1 END,
                COALESCE(s.release_date, '') DESC, c.position ASC, c.id ASC
       LIMIT 1`,
    )
    .get(name) as { id: string } | undefined
  return row?.id ?? null
}

function isSetCodeLike(code: string): boolean {
  if (setCodeMap().has(code.toUpperCase())) return true
  return /^[A-Z][A-Z0-9-]{1,7}$/.test(code)
}

function parseCardLine(rawLine: string): ParsedEntry | null {
  let line = rawLine.replace(/\uFEFF/g, '').trim()
  if (!line || /^(#|\/\/)/.test(line)) return null
  if (/^https?:\/\//i.test(line)) return null
  // Some exports mark a card as a foil variant after its number.
  line = line.replace(/\s+\(?PH\)?$/i, '')
  const quantity = /^(\d+)\s*(?:[xX]\s*)?(.+)$/.exec(line)
  if (!quantity) return null
  const count = Number(quantity[1])
  const rest = quantity[2].trim()
  if (!Number.isFinite(count) || count <= 0 || count > 100 || !rest) return null

  // Direct catalogue id: 4 sv1-112
  if (/^[a-z0-9]+-[a-z0-9]+$/i.test(rest) && cardExists(rest)) {
    return { count, name: '', code: null, number: null, cardId: rest, raw: rawLine.trim() }
  }

  const tokens = rest.split(/\s+/)
  if (tokens.length >= 3) {
    const maybeNumber = tokens[tokens.length - 1].replace(/^#/, '')
    const maybeCode = tokens[tokens.length - 2]
    if (
      /\d/.test(maybeNumber) &&
      /^[A-Za-z0-9#/-]+$/.test(maybeNumber) &&
      isSetCodeLike(maybeCode)
    ) {
      const name = tokens.slice(0, -2).join(' ')
      if (name) {
        return {
          count,
          name,
          code: maybeCode.toUpperCase(),
          number: maybeNumber,
          cardId: null,
          raw: rawLine.trim(),
        }
      }
    }
  }

  return { count, name: rest, code: null, number: null, cardId: null, raw: rawLine.trim() }
}

export function parseDeckListText(text: string): ParsedEntry[] {
  const entries: ParsedEntry[] = []
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const entry = parseCardLine(line)
    if (entry) entries.push(entry)
  }
  return entries
}

function resolveEntry(entry: ParsedEntry): string | null {
  if (entry.cardId) return cardExists(entry.cardId) ? entry.cardId : null

  if (entry.code && entry.number) {
    const setId = resolveSetId(entry.code)
    if (setId) {
      const rows = cardsInSet(setId).get(normalizeNumber(entry.number)) ?? []
      if (rows.length > 0) {
        const wanted = normalizeName(entry.name)
        const byName = rows.find((row) => normalizeName(row.name) === wanted)
        const chosen = byName ?? rows.find((row) => row.hasCombat === 1) ?? rows[0]
        return chosen.id
      }
    }
  }

  // Limitless prints current basic Energy as MEE, and PTCGL uses {G}-style
  // names. Those prints map to the same basic Energy in SVE.
  const energyId = basicEnergyFallbackId(entry.name)
  if (energyId) return energyId

  // A name-only line or an unknown set code can still resolve when the card
  // name exists. Prefer the newest print that has combat data.
  return latestCardIdByName(entry.name)
}

function parseLimitlessHtml(html: string): { title: string; entries: ParsedEntry[] } {
  const title = decodeHtml((/<div class="decklist"[^>]*data-title="([^"]*)"/.exec(html)?.[1] ?? '').trim())
  const entries: ParsedEntry[] = []
  const cardPattern =
    /<div[^>]*class="decklist-card"[^>]*data-set="([^"]+)"[^>]*data-number="([^"]+)"[^>]*>[\s\S]*?<span class="card-count">(\d+)<\/span>\s*<span class="card-name">([^<]+)<\/span>/g
  for (const match of html.matchAll(cardPattern)) {
    const code = match[1].trim().toUpperCase()
    const number = match[2].trim()
    const count = Number(match[3])
    const name = decodeHtml(match[4].trim())
    if (!Number.isFinite(count) || count <= 0 || !name) continue
    entries.push({
      count,
      name,
      code,
      number,
      cardId: null,
      raw: `${count} ${name} ${code} ${number}`,
    })
  }
  return { title, entries }
}

async function fetchLimitlessList(url: URL): Promise<{ title: string; entries: ParsedEntry[]; sourceUrl: string }> {
  const listId = /^\/decks\/list\/(\d+)\/?$/.exec(url.pathname)?.[1]
  if (!listId) throw new Error('Use a Limitless TCG deck list link, such as https://limitlesstcg.com/decks/list/30015.')
  const sourceUrl = `https://limitlesstcg.com/decks/list/${listId}`
  let response: Response
  try {
    response = await fetch(sourceUrl, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(12000),
    })
  } catch {
    throw new Error('Could not reach Limitless TCG. Check your connection or paste the deck list text instead.')
  }
  if (!response.ok) throw new Error(`Limitless TCG answered ${response.status}. Try again or paste the deck list text instead.`)
  const html = await response.text()
  const parsed = parseLimitlessHtml(html)
  if (parsed.entries.length === 0) {
    throw new Error('No deck list was found on that Limitless TCG page.')
  }
  return { ...parsed, sourceUrl }
}

function buildResult(
  entries: ParsedEntry[],
  name?: string,
  sourceUrl?: string,
): DeckImportResult {
  const cards: string[] = []
  const unresolved: string[] = []
  for (const entry of entries) {
    const id = resolveEntry(entry)
    if (!id) {
      unresolved.push(entry.raw)
      continue
    }
    for (let i = 0; i < entry.count; i++) cards.push(id)
  }
  if (cards.length === 0) {
    return {
      ok: false,
      cards: [],
      cardInfo: {},
      unresolved,
      name,
      sourceUrl,
      error: unresolved.length > 0
        ? 'Could not match any cards in that deck list.'
        : 'No cards were found in that deck list.',
    }
  }
  return {
    ok: true,
    cards,
    cardInfo: cardInfo([...new Set(cards)]),
    unresolved,
    name,
    sourceUrl,
  }
}

/** Import a pasted deck list or a Limitless TCG deck list link. */
export async function importDeckList(input: string): Promise<DeckImportResult> {
  const text = input.trim()
  if (!text) {
    return { ok: false, cards: [], cardInfo: {}, unresolved: [], error: 'Paste a deck list or a Limitless TCG deck link first.' }
  }
  if (/^https?:\/\//i.test(text)) {
    let url: URL
    try {
      url = new URL(text)
    } catch {
      return { ok: false, cards: [], cardInfo: {}, unresolved: [], error: 'That deck link is not a valid URL.' }
    }
    if (!LIMITLESS_HOSTS.has(url.hostname.toLowerCase())) {
      return {
        ok: false,
        cards: [],
        cardInfo: {},
        unresolved: [],
        error: 'Only Limitless TCG deck list links can be opened directly. Paste the deck list text from other sites.',
      }
    }
    try {
      const fetched = await fetchLimitlessList(url)
      return buildResult(fetched.entries, fetched.title || undefined, fetched.sourceUrl)
    } catch (error) {
      return {
        ok: false,
        cards: [],
        cardInfo: {},
        unresolved: [],
        error: error instanceof Error ? error.message : 'Could not read that Limitless TCG deck list.',
      }
    }
  }

  const entries = parseDeckListText(text)
  return buildResult(entries)
}
