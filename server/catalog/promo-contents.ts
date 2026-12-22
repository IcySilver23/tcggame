// Contents of sealed products that the acquisition table knows only as promo
// carriers. Each row is a real product whose published contents list is known:
// how many booster packs it holds, whether every recorded promo is inside or
// only one of a set of variants, and any extra promo cards the source records
// under a different product name (for example Eevee V in the Eevee Evolutions
// Premium Collection, or Professor Burnet in the V-UNION collections).
//
// The promo products themselves stay built from the sourced acquisition rows;
// this file only fills in the sealed contents around those promos. Products
// that are not listed keep the conservative default: one recorded promo and no
// invented packs. Blisters and single-set tins whose expansion is named in the
// product name use the era pack count from the matching row below.

import { PROMO_PACK_PLANS, PROMO_PACK_PLANS_BY_ID } from './promo-pack-plans'

export type PromoPackMix = { setId: string; packs: number; cardsPerPack?: number }

export type PromoContents = {
  packs?: number
  cardsPerPack?: number
  setId?: string
  mix?: PromoPackMix[]
  promoPolicy: 'all' | 'one-of' | 'draw'
  drawPromos?: number
  extraPromoIds?: string[]
  description?: string
}

export type ResolvedPromoContents = PromoContents & {
  packs: number
  cardsPerPack: number
  packSetId: string | null
}

const SWSH_STANDARD = 10
const SV_STANDARD = 10

// Explicit contents keyed by the source product name in lower case.
export const PROMO_CONTENTS: Record<string, PromoContents> = {
  'eevee evolutions premium collection': {
    packs: 9,
    mix: [
      { setId: 'swsh7', packs: 2 },
      { setId: 'swsh8', packs: 1 },
      { setId: 'swsh9', packs: 2 },
      { setId: 'swsh10', packs: 2 },
      { setId: 'swsh11', packs: 2 },
    ],
    promoPolicy: 'all',
    extraPromoIds: ['swshp-SWSH065'],
    description: 'Nine Sword & Shield Series booster packs and nine foil promo cards: Eevee V plus all eight Eeveelution V and VMAX promos. The pack mix is modelled from the sets on shelves when the box shipped.',
  },
  'celebrations premium playmat collection—pikachu v-union': {
    packs: 9,
    mix: [
      { setId: 'cel25', packs: 6, cardsPerPack: 4 },
      { setId: 'swsh6', packs: 1 },
      { setId: 'swsh7', packs: 1 },
      { setId: 'swsh5', packs: 1 },
    ],
    promoPolicy: 'all',
    extraPromoIds: ['swshp-SWSH167'],
    description: 'Six Celebrations four-card packs, three Sword & Shield Series boosters, the four Pikachu V-UNION cards and the Professor Burnet promo. The three standard boosters are modelled as Chilling Reign, Evolving Skies and Battle Styles.',
  },
  'celebrations prime collection': {
    packs: 13,
    mix: [
      { setId: 'cel25', packs: 9, cardsPerPack: 4 },
      { setId: 'swsh6', packs: 1 },
      { setId: 'swsh7', packs: 1 },
      { setId: 'swsh5', packs: 1 },
      { setId: 'swsh4', packs: 1 },
    ],
    promoPolicy: 'all',
    extraPromoIds: ['swshp-SWSH136', 'swshp-SWSH137', 'swshp-SWSH138'],
    description: 'Nine Celebrations four-card packs, four Sword & Shield Series boosters, and four foil promo cards: Dragapult Prime, Mimikyu δ, Light Toxtricity and Hydreigon C. The standard boosters are modelled as Chilling Reign, Evolving Skies, Battle Styles and Vivid Voltage.',
  },
  'celebrations collector chest': {
    packs: 8,
    mix: [
      { setId: 'cel25', packs: 6, cardsPerPack: 4 },
      { setId: 'swsh6', packs: 1 },
      { setId: 'swsh7', packs: 1 },
    ],
    promoPolicy: 'all',
    description: 'Six Celebrations four-card packs, two Sword & Shield Series boosters, and the three Collector Chest promos: Mimikyu δ, Light Toxtricity and Hydreigon C. The two standard boosters are modelled as Chilling Reign and Evolving Skies.',
  },
  'celebrations collection—dark sylveon v': {
    packs: 6,
    mix: [
      { setId: 'cel25', packs: 4, cardsPerPack: 4 },
      { setId: 'swsh6', packs: 1 },
      { setId: 'swsh7', packs: 1 },
    ],
    promoPolicy: 'all',
    description: 'Four Celebrations four-card packs, two Sword & Shield Series boosters and the Dark Sylveon V promo. The two standard boosters are modelled as Chilling Reign and Evolving Skies.',
  },
  "celebrations collection—lance's charizard v": {
    packs: 6,
    mix: [
      { setId: 'cel25', packs: 4, cardsPerPack: 4 },
      { setId: 'swsh6', packs: 1 },
      { setId: 'swsh7', packs: 1 },
    ],
    promoPolicy: 'all',
    description: "Four Celebrations four-card packs, two Sword & Shield Series boosters and Lance's Charizard V promo. The two standard boosters are modelled as Chilling Reign and Evolving Skies.",
  },
  'celebrations collection—v memories': {
    packs: 8,
    mix: [
      { setId: 'cel25', packs: 6, cardsPerPack: 4 },
      { setId: 'swsh6', packs: 1 },
      { setId: 'swsh7', packs: 1 },
    ],
    promoPolicy: 'all',
    description: 'Six Celebrations four-card packs, two Sword & Shield Series boosters and both V Memories promos. The two standard boosters are modelled as Chilling Reign and Evolving Skies.',
  },
  'celebrations collection—dragapult prime': {
    packs: 3,
    mix: [
      { setId: 'cel25', packs: 2, cardsPerPack: 4 },
      { setId: 'swsh6', packs: 1 },
    ],
    promoPolicy: 'all',
    description: 'Two Celebrations four-card packs, one Chilling Reign booster and the Dragapult Prime promo.',
  },
  'greninja v-union special collection': {
    packs: 4,
    setId: 'swsh7',
    promoPolicy: 'all',
    extraPromoIds: ['swshp-SWSH167'],
    description: 'Four Evolving Skies boosters, all four Greninja V-UNION cards and the Professor Burnet promo.',
  },
  'mewtwo v-union special collection': {
    packs: 4,
    setId: 'swsh7',
    promoPolicy: 'all',
    extraPromoIds: ['swshp-SWSH167'],
    description: 'Four Evolving Skies boosters, all four Mewtwo V-UNION cards and the Professor Burnet promo.',
  },
  'zacian v-union special collection': {
    packs: 4,
    setId: 'swsh7',
    promoPolicy: 'all',
    extraPromoIds: ['swshp-SWSH167'],
    description: 'Four Evolving Skies boosters, all four Zacian V-UNION cards and the Professor Burnet promo.',
  },
  'morpeko v-union special collection': {
    packs: 4,
    setId: 'swsh9',
    promoPolicy: 'all',
    extraPromoIds: ['swshp-SWSH167'],
    description: 'Four Brilliant Stars boosters, all four Morpeko V-UNION cards and the Professor Burnet promo.',
  },
  'paldea adventure chest': {
    packs: 6,
    mix: [
      { setId: 'sv1', packs: 2 },
      { setId: 'sv2', packs: 2 },
      { setId: 'sv3', packs: 2 },
    ],
    promoPolicy: 'all',
    description: 'Six Scarlet & Violet Series boosters and all seven foil promos: Pikachu, Sprigatito ex, Pawmi, Pawmo, Pawmot ex, Tandemaus and Maushold ex. The boosters are modelled as two each of Scarlet & Violet, Paldea Evolved and Obsidian Flames; the catalogue does not hold the Pawmi, Pawmo, Pawmot ex, Tandemaus and Maushold ex promos, so they are described only.',
  },
  'first partner illustration collection series 1': {
    packs: 2,
    mix: [
      { setId: 'me2', packs: 1 },
      { setId: 'me2pt5', packs: 1 },
    ],
    promoPolicy: 'draw',
    drawPromos: 3,
    description: 'A promo booster with 3 of the 9 Series 1 first partner promos, plus two assorted Mega Evolution Series boosters (modelled as Phantasmal Flames and Ascended Heroes) and a sticker sheet.',
  },
  'first partner illustration collection series 2': {
    packs: 2,
    mix: [
      { setId: 'me3', packs: 1 },
      { setId: 'me4', packs: 1 },
    ],
    promoPolicy: 'draw',
    drawPromos: 3,
    description: 'A promo booster with 3 of the 9 Series 2 first partner promos, plus two assorted Mega Evolution Series boosters (modelled as Perfect Order and Chaos Rising) and a sticker sheet.',
  },
  'first partner illustration collection series 3': {
    packs: 2,
    mix: [
      { setId: 'me4', packs: 1 },
      { setId: 'me5', packs: 1 },
    ],
    promoPolicy: 'draw',
    drawPromos: 3,
    description: 'A promo booster with 3 of the 9 Series 3 first partner promos, plus two assorted Mega Evolution Series boosters (modelled as Chaos Rising and Pitch Black) and a sticker sheet.',
  },
  '151 collection—alakazam ex': {
    packs: 4,
    setId: 'sv3pt5',
    promoPolicy: 'all',
    description: 'Four 151 boosters and the Alakazam ex promo. Its Kadabra and Abra promos are not in the catalogue, so they are described only.',
  },
  '151 collection—zapdos ex': {
    packs: 4,
    setId: 'sv3pt5',
    promoPolicy: 'all',
    description: 'Four 151 boosters and the Zapdos ex promo. Its Electabuzz promo is not in the catalogue, so it is described only.',
  },
  'paldean fates meowscarada ex premium collection': {
    packs: 8,
    setId: 'sv4pt5',
    promoPolicy: 'all',
    description: 'Eight Paldean Fates boosters and all three foil promos: Meowscarada ex, Floragato and Sprigatito.',
  },
  'paldean fates quaquaval ex premium collection': {
    packs: 8,
    setId: 'sv4pt5',
    promoPolicy: 'all',
    description: 'Eight Paldean Fates boosters and all three foil promos: Quaquaval ex, Quaxwell and Quaxly.',
  },
  'paldean fates skeledirge ex premium collection': {
    packs: 8,
    setId: 'sv4pt5',
    promoPolicy: 'all',
    description: 'Eight Paldean Fates boosters and all three foil promos: Skeledirge ex, Crocalor and Fuecoco.',
  },
  'paldean fates tins': {
    packs: 5,
    setId: 'sv4pt5',
    promoPolicy: 'one-of',
    description: 'Five Paldean Fates boosters and one of the three Shiny Pokémon ex promos: Tera Charizard ex, Great Tusk ex or Iron Treads ex.',
  },
  'prismatic evolutions tech sticker collection': {
    packs: 3,
    setId: 'sv8pt5',
    promoPolicy: 'one-of',
    description: 'Three Prismatic Evolutions boosters, one of the three eeveelution promos and a tech sticker sheet.',
  },
  'eevee evolutions tins': {
    packs: 4,
    mix: [
      { setId: 'swsh7', packs: 2 },
      { setId: 'swsh6', packs: 1 },
      { setId: 'swsh5', packs: 1 },
    ],
    promoPolicy: 'one-of',
    description: 'Four Sword & Shield Series boosters (modelled as two Evolving Skies, one Chilling Reign and one Battle Styles) and one of the three Eeveelution V promos.',
  },
  'temporal forces elite trainer box': {
    packs: 9,
    setId: 'sv5',
    promoPolicy: 'all',
    description: 'Nine Temporal Forces boosters, the Temporal Forces promo cards and the usual ETB accessories.',
  },
  'paradox rift elite trainer box': {
    packs: 9,
    setId: 'sv4',
    promoPolicy: 'all',
    description: 'Nine Paradox Rift boosters, the Paradox Rift promo cards and the usual ETB accessories.',
  },
  'sword & shield elite trainer box plus—zacian': {
    packs: 12,
    setId: 'swsh1',
    promoPolicy: 'all',
    description: 'Twelve Sword & Shield boosters, the Zacian promo cards and the Elite Trainer Box Plus accessories.',
  },
  'sword & shield elite trainer box plus—zamazenta': {
    packs: 12,
    setId: 'swsh1',
    promoPolicy: 'all',
    description: 'Twelve Sword & Shield boosters, the Zamazenta promo cards and the Elite Trainer Box Plus accessories.',
  },
  'crown zenith tins': {
    packs: 5,
    setId: 'swsh12pt5',
    promoPolicy: 'one-of',
    description: 'Five Crown Zenith boosters and one of the tin promos.',
  },
}

// Mixed pack order for boxes whose packs come from more than one expansion.
// Single-set products read their expansion from pack_products.set_id instead.
export const PROMO_PACK_MIX: Record<string, PromoPackMix[]> = {
  'promo-eevee-evolutions-premium-collection': PROMO_CONTENTS['eevee evolutions premium collection'].mix!,
  'promo-celebrations-premium-playmat-collection-pikachu-v-union': PROMO_CONTENTS['celebrations premium playmat collection—pikachu v-union'].mix!,
  'promo-celebrations-prime-collection': PROMO_CONTENTS['celebrations prime collection'].mix!,
  'promo-celebrations-collector-chest': PROMO_CONTENTS['celebrations collector chest'].mix!,
  'promo-celebrations-collection-dark-sylveon-v': PROMO_CONTENTS['celebrations collection—dark sylveon v'].mix!,
  "promo-celebrations-collection-lance-s-charizard-v": PROMO_CONTENTS["celebrations collection—lance's charizard v"].mix!,
  'promo-celebrations-collection-v-memories': PROMO_CONTENTS['celebrations collection—v memories'].mix!,
  'promo-celebrations-collection-dragapult-prime': PROMO_CONTENTS['celebrations collection—dragapult prime'].mix!,
  'promo-paldea-adventure-chest': PROMO_CONTENTS['paldea adventure chest'].mix!,
  'promo-first-partner-illustration-collection-series-1': PROMO_CONTENTS['first partner illustration collection series 1'].mix!,
  'promo-first-partner-illustration-collection-series-2': PROMO_CONTENTS['first partner illustration collection series 2'].mix!,
  'promo-first-partner-illustration-collection-series-3': PROMO_CONTENTS['first partner illustration collection series 3'].mix!,
  'promo-eevee-evolutions-tins': PROMO_CONTENTS['eevee evolutions tins'].mix!,
}

export function promoPackMix(productId: string): PromoPackMix[] | null {
  return PROMO_PACK_MIX[productId] ?? PROMO_PACK_PLANS_BY_ID[productId] ?? null
}

const BLISTER_PACKS: Record<string, number> = {
  'single pack blister': 1,
  'single pack blisters': 1,
  'three pack blister': 3,
  'three pack blisters': 3,
  'triple pack blister': 3,
  'triple pack blisters': 3,
  'two pack blister': 2,
  'two pack blisters': 2,
  'booster two-pack': 2,
  'booster two-packs': 2,
  'stage 1 blister': 1,
  'stage 1 blisters': 1,
  'stage 2 blister': 1,
  'stage 2 blisters': 1,
  blister: 1,
  blisters: 1,
}

function defaultPolicy(name: string): PromoContents['promoPolicy'] {
  // A tin, blister, deck or multi-box pack normally carries one of several
  // variant promos; everything else recorded as one box hands over its promos.
  return /\b(tins?|blisters?|premium collections|battle decks?|theme decks?|trainer kits?|league battle decks?)\b/i.test(name)
    ? 'one-of'
    : 'all'
}

/**
 * Resolve the sealed contents for a promo product name. `lookupSetId` resolves
 * an expansion display name (for example "Chilling Reign") to its set id.
 */
export function promoContentsFor(
  name: string,
  lookupSetId?: (setName: string) => string | null,
): ResolvedPromoContents {
  const key = name.trim().toLowerCase()
  const explicit = PROMO_CONTENTS[key]
  if (explicit) return finish(explicit)
  const planned = PROMO_PACK_PLANS[key]
  if (planned) return finish(planned)

  const trimmed = name.trim().replace(/\*+$/, '')

  // Single-set blisters whose product name starts with the expansion name:
  // "Astral Radiance Single Pack Blister", "151 Three Pack Blister*".
  const blister = trimmed.match(/^(.+?)\s+(Single Pack Blisters?|Three Pack Blisters?|Triple Pack Blisters?|Two Pack Blisters?|Stage 1 Blisters?|Stage 2 Blisters?|Blisters?|booster two-packs?)$/i)
  if (blister && lookupSetId) {
    const setId = lookupSetId(blister[1].trim())
    const packs = BLISTER_PACKS[blister[2].toLowerCase()] ?? 1
    if (setId) {
      return finish({
        packs,
        setId,
        promoPolicy: 'one-of',
        description: `${packs} ${blister[1].trim()} booster pack${packs === 1 ? '' : 's'} and one of the promo cards recorded for this blister.`,
      })
    }
    return finish({ promoPolicy: 'one-of' })
  }

  // Single-set tins named after an expansion: "Ascended Heroes Tins". The
  // special four-card Celebrations set is not a standard tin booster.
  const tin = trimmed.match(/^(.+?)\s+Tins?$/i)
  if (tin && lookupSetId) {
    const setId = lookupSetId(tin[1].trim())
    if (setId && setId !== 'cel25') {
      return finish({
        packs: 4,
        setId,
        promoPolicy: 'one-of',
        description: `Four ${tin[1].trim()} booster packs and one of the promo cards recorded for these tins.`,
      })
    }
  }

  return finish({ promoPolicy: defaultPolicy(name) })

  function finish(c: PromoContents): ResolvedPromoContents {
    const packs = c.packs ?? 0
    const packSetId = c.setId ?? c.mix?.[0]?.setId ?? null
    const cardsPerPack = c.cardsPerPack ?? (packs > 0 ? 10 : 0)
    return { ...c, packs, cardsPerPack, packSetId }
  }
}
