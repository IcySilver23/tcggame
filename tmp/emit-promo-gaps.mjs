// Merges the promo cards the upstream API lacks into server/catalog/releases/en.json.
//
// Owns: new sets miscp (Ancient Mew), mcd23 and mcd24 (McDonald's Collections), and
// the missing numbered cards in swshp (SWSH299-301) and svp (Espeon ex 175, Umbreon ex 176,
// Pikachu 190, Sprigatito 191, Fuecoco 192, Cynthia's Garchomp ex 204, Team Rocket's
// Mewtwo ex 205, Victini 208 and 211-225). Every row cites tmp/promo-gaps/cards.json,
// fetched from TCGdex on 2026-12-16. Other sets, cards and products are left untouched.
import fs from 'node:fs'
import { readRelease, writeRelease } from './release-file.mjs'

const FILE = 'server/catalog/releases/en.json'
const SOURCE = JSON.parse(fs.readFileSync('tmp/promo-gaps/cards.json', 'utf8'))
const data = readRelease(FILE)

const OWNED_SETS = new Set(['miscp', 'mcd23', 'mcd24'])
const OWNED_IDS = new Set(SOURCE.cards.map((c) => c.id))

const sources = [
  {
    id: 'tcgdex-svp-gaps',
    kind: 'page',
    url: 'https://api.tcgdex.net/v2/en/sets/svp',
    fetched: '2026-12-16',
    proves: 'The Scarlet & Violet Black Star Promos card list: the 23 numbered cards missing from the upstream API, with names, numbers, types, HP, artists, rarity and artwork ids.',
  },
  {
    id: 'tcgdex-swshp-gaps',
    kind: 'page',
    url: 'https://api.tcgdex.net/v2/en/sets/swshp',
    fetched: '2026-12-16',
    proves: 'The Sword & Shield Black Star Promos card list: SWSH299 Jirachi V, SWSH300 Unown V and SWSH301 Lugia V, the three cards missing from the upstream API.',
  },
  {
    id: 'tcgdex-mcd23',
    kind: 'page',
    url: 'https://api.tcgdex.net/v2/en/sets/2023sv',
    fetched: '2026-12-16',
    proves: "McDonald's Collection 2023's 15-card list, numbering, names, artists, types, HP and artwork.",
  },
  {
    id: 'tcgdex-mcd24',
    kind: 'page',
    url: 'https://api.tcgdex.net/v2/en/sets/2024sv',
    fetched: '2026-12-16',
    proves: "McDonald's Collection 2024's 15-card list, numbering, names, artists, types, HP and artwork.",
  },
  {
    id: 'tcgdex-miscp',
    kind: 'page',
    url: 'https://api.tcgdex.net/v2/en/sets/miscp',
    fetched: '2026-12-16',
    proves: 'Miscellaneous Promos holds one card, miscp-001 Ancient Mew: its name, 30 HP, Psychic type, attack and rarity.',
  },
  {
    id: 'tcgdex-gap-prices',
    kind: 'market',
    url: null,
    fetched: '2026-12-16',
    proves: 'TCGplayer USD market prices as TCGdex publishes them for the 26 added cards that have a TCGplayer listing; the other added cards carry no price here.',
  },
  {
    id: 'bulba-mcd23',
    kind: 'page',
    url: 'https://bulbapedia.bulbagarden.net/wiki/McDonald%27s_Collection_2023_(TCG)',
    fetched: '2026-12-16',
    proves: "McDonald's Collection 2023: 15 cards from July 27, 2023 in Germany and Austria, August 23 in the UK, September 12 in the US and October 7 in Poland, a four-card Happy Meal pack with one Confetti Holofoil card.",
  },
  {
    id: 'bulba-mcd24',
    kind: 'page',
    url: 'https://bulbapedia.bulbagarden.net/wiki/McDonald%27s_Collection_2024_(TCG)',
    fetched: '2026-12-16',
    proves: "McDonald's Collection 2024: 15 cards from December 4, 2024 in France, January 21, 2025 in the US, January 23 in Australia, April 23 in Poland and May 14 to June 17 in the UK, a four-card Happy Meal pack.",
  },
  {
    id: 'bulba-ancient-mew',
    kind: 'page',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Ancient_Mew_(The_Power_of_One_promo)',
    fetched: '2026-12-16',
    proves: 'Ancient Mew was given out with a ticket to The Power of One during its first week of theatrical release in 2000, from July 21 in the United States.',
  },
]

const sets = [
  {
    id: 'miscp',
    name: 'Miscellaneous Promos',
    series: 'Other',
    printed_total: 1,
    total: 1,
    ptcgo_code: null,
    release_date: '2000/07/21',
    symbol_url: null,
    logo_url: null,
    sources: ['tcgdex-miscp', 'bulba-ancient-mew', 'scrydex-art'],
  },
  {
    id: 'mcd23',
    name: "McDonald's Collection 2023",
    series: 'Other',
    printed_total: 15,
    total: 15,
    ptcgo_code: null,
    release_date: '2023/07/27',
    symbol_url: null,
    logo_url: null,
    sources: ['tcgdex-mcd23', 'bulba-mcd23'],
  },
  {
    id: 'mcd24',
    name: "McDonald's Collection 2024",
    series: 'Other',
    printed_total: 15,
    total: 15,
    ptcgo_code: null,
    release_date: '2024/12/04',
    symbol_url: null,
    logo_url: null,
    sources: ['tcgdex-mcd24', 'bulba-mcd24'],
  },
]

const setSource = (setId) => {
  if (setId === 'miscp') return ['tcgdex-miscp', 'scrydex-art']
  if (setId === 'mcd23') return ['tcgdex-mcd23']
  if (setId === 'mcd24') return ['tcgdex-mcd24']
  if (setId === 'svp') return ['tcgdex-svp-gaps']
  return ['tcgdex-swshp-gaps']
}
const cards = SOURCE.cards.map((c) => ({ ...c, sources: setSource(c.set_id) }))

const baseSources = data.sources ?? []
const keep = baseSources.filter((s) => !sources.some((x) => x.id === s.id))
data.sources = [...keep, ...sources]
data.cardSources = [...new Set([...(data.cardSources ?? []), 'tcgdex-gap-prices'])]

data.sets = [...data.sets.filter((s) => !OWNED_SETS.has(s.id)), ...sets]
data.cards = [...data.cards.filter((c) => !OWNED_IDS.has(c.id) && !OWNED_SETS.has(c.set_id)), ...cards]

if (!data.release.includes(' + promo gaps')) data.release = `${data.release} + promo gaps`
const gapNote =
  'The missing promo cards are added from TCGdex (read 16 December 2026): SWSH299-301, the 23 missing numbered SVP promos (175-176, 190-192, 204-205, 208 and 211-225), MEP 115 Spritzee and MEP 116 Seel, Ancient Mew in its own Miscellaneous Promos set, and the 2023 and 2024 McDonald\'s Collections. Prices are TCGdex\'s TCGplayer USD market fields where a listing exists. SVP 500 Terapagos & Friends is an unnumbered jumbo card listed by TCGdex but absent from Bulbapedia\'s SVP promo table, so it is not added yet; MEP 118 and 119 have no published card row on TCGdex and are not added; Ancient Mew\'s artwork comes from the image service under the unpadded id miscp-1.'
if (!data.note.includes('The missing promo cards are added from TCGdex')) {
  data.note = `${data.note} ${gapNote}`
}

writeRelease(FILE, data)
console.log(`promo gaps: sets ${data.sets.length}, cards ${data.cards.length}, sources ${data.sources.length}`)
