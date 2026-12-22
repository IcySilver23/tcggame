// Shared text parsing for Trainer, Stadium, Tool and Ability rules.
// The catalogue stores printed card text; these helpers turn it into
// executable vocabulary without inventing effects the card never printed.

const SYMBOL_TYPES: Record<string, string> = {
  R: 'Fire',
  W: 'Water',
  G: 'Grass',
  L: 'Lightning',
  P: 'Psychic',
  F: 'Fighting',
  D: 'Darkness',
  M: 'Metal',
  C: 'Colorless',
  Y: 'Fairy',
  N: 'Dragon',
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
}

export function normalizeRuleText(text: string | null | undefined): string {
  return String(text ?? '')
    .replace(/\r/g, '')
    .replace(/[\u2018\u2019\u02bc`]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00a0/g, ' ')
    .replace(/\{([A-Z])\}/g, (_, symbol: string) => `{${SYMBOL_TYPES[symbol] ?? symbol}}`)
    .replace(/\bhis or her\b/gi, 'their')
    .replace(/\bhe or she\b/gi, 'they')
    .replace(/\bPoke-POWER\b/gi, 'Poké-POWER')
    .replace(/[ \t]+/g, ' ')
    .trim()
}

export function energyTypeFromText(text: string): string | null {
  const direct = /\{([A-Za-z]+)\}/.exec(text)
  if (direct) {
    const value = direct[1]
    const mapped = SYMBOL_TYPES[value] ?? value
    return /^(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy|Dragon|Colorless)$/i.test(mapped)
      ? mapped[0].toUpperCase() + mapped.slice(1).toLowerCase()
      : null
  }
  const named = /\b(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy|Dragon|Colorless)\b/.exec(text)
  if (named) return named[1][0].toUpperCase() + named[1].slice(1).toLowerCase()
  if (/\bWater\b/.test(text)) return 'Water'
  return null
}

export function numberFromText(raw: string | undefined | null, fallback = 1): number {
  if (!raw) return fallback
  const cleaned = raw.trim().toLowerCase()
  if (/^\d+$/.test(cleaned)) return Number(cleaned)
  if (cleaned === 'any number' || cleaned === 'as many' || cleaned === 'as many as') return 99
  if (NUMBER_WORDS[cleaned] != null) return NUMBER_WORDS[cleaned]
  const found = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)\b/.exec(cleaned)
  return found ? Number(NUMBER_WORDS[found[1]] ?? found[1]) : fallback
}

export function abilityIsRepeatableText(text: string | null | undefined): boolean {
  const t = normalizeRuleText(text)
  return /as often as you (?:like|would like)/i.test(t) || /any number of times during your turn/i.test(t)
}

export function abilityIsActiveText(text: string | null | undefined): boolean {
  const raw = normalizeRuleText(text)
  if (!raw) return false
  // Abilities with a printed use cost put the cost first (Kirlia, Radiant
  // Greninja and similar cards): check the timing sentence that follows.
  const t = raw.replace(/^You must [^.]*? in order to use this Ability\.\s*/i, '').trim() || raw
  // Triggered abilities that happen on play, evolve, attach or damage are not
  // clickable even when they also say "Once during your turn".
  if (/^(?:Once during your (?:first )?turn[^.]*?,\s*)?(?:when|whenever) (?:you play this Pok[eé]mon from your hand|this Pok[eé]mon (?:is|would be|moves|retreats)|you attach|an Energy|you evolve|this Pok[eé]mon evolves)/i.test(t)) return false
  // Triggered and always-on rules run from their hooks, not a click.
  if (/^(?:When|Whenever|If this Pokémon is|If any damage|Any damage done|Prevent all|As long as|Your |Each |The |This Pokémon (?:takes|can't|is not|has no)|Damage done|Attacks used|Benched|All )/i.test(t)) {
    if (!/^(?:Once|As often as|At any time|During your turn)/i.test(t)) return false
  }
  if (/^(?:Once during your (?:first )?turn|As often as you (?:like|would like) during your turn|At any time during your turn|During your turn, you may|Once during your turn \(before your attack\)|Once during your turn, (?:if|when)|Once during your turn, you may)/i.test(t)) {
    return true
  }
  // Pokémon Powers that work from the Bench or Active Spot on your turn.
  if (/^(?:Once during your turn|As often as|At any time during your turn|During your turn)/i.test(t)) return true
  return false
}

export function trainerTextSupported(card: { supertype: string | null; effect: string | null; subtypes: string[]; name: string }): boolean {
  if (card.supertype !== 'Trainer') return false
  const kind = card.subtypes.find((s) => s === 'Supporter' || s === 'Stadium' || s === 'Pokémon Tool' || s === 'Item')
  if (card.subtypes.includes('Stadium')) return true
  if (card.subtypes.some((s) => /Tool|Technical Machine|Machine/i.test(s))) return true
  if (card.effect && card.effect.trim()) return true
  return Boolean(fallbackTrainerText(card))
}

// A handful of rows have a name but no combat effect text in the save.
// Their printed rules are restored here so the card is never a silent no-op.
const EMPTY_TRAINER_TEXT: Record<string, string> = {
  Switch: 'Switch your Active Pokémon with 1 of your Benched Pokémon.',
  'Pokemon Catcher': 'Flip a coin. If heads, switch in 1 of your opponent\'s Benched Pokémon to the Active Spot.',
  'Ultra Ball': 'Discard 2 other cards from your hand. Search your deck for a Pokémon, reveal it, and put it into your hand. Then, shuffle your deck.',
  'Counter Catcher': 'You can use this card only if you have more Prize cards remaining than your opponent.\nSwitch in 1 of your opponent\'s Benched Pokémon to the Active Spot.',
  'Custom Vest': 'The Pokémon this card is attached to gets +30 HP.',
  'Mega Rayquaza Cap': 'The Pokémon this card is attached to gets +10 HP and takes 10 less damage from attacks (after applying Weakness and Resistance).',
  'Championship Arena': 'Once during each player\'s turn, if that player has 6 Pokémon in play, they may draw 2 cards.',
  'Tasty Rice Ball': 'Heal 30 damage from 1 of your Pokémon.',
  'Adventure Lantern': 'Look at the top 2 cards of your deck. Put 1 of them into your hand and discard the other.',
  'Tropical Wind': 'Flip a coin. If heads, draw 3 cards.',
  'Tropical Tidal Wave': 'Flip a coin. If heads, discard your hand and draw 5 cards.',
  'Legendary Pyroduct': 'Once during each player\'s turn, that player may discard an Energy from their hand. If they do, they draw 2 cards.',
  'Legendary Summit': 'Once during each player\'s turn, that player may search their deck for a Basic Energy card, reveal it, and put it into their hand. Then, that player shuffles their deck.',
  'Legendary Trench': 'Once during each player\'s turn, that player may put a Basic Pokémon from their discard pile onto their Bench.',
  Aarune: 'Search your deck for a Pokémon with Team Aqua in its name and put it onto your Bench. Then, shuffle your deck.',
  "Emcee's Hype": 'Draw 2 cards. If you have a Supporter card in your discard pile, draw 2 more cards.',
  Grisham: 'Draw 3 cards.',
  "Tate & Liza's Training": 'Search your deck for up to 2 Pokémon, reveal them, and put them into your hand. Then, shuffle your deck.',
  "Zinnia's Trust": 'You can use this card only if you have more Prize cards remaining than your opponent. Search your deck for up to 3 cards and put them into your hand. Then, shuffle your deck.',
}

export function fallbackTrainerText(card: { name?: string; effect?: string | null }): string {
  if (card.effect && card.effect.trim()) return normalizeRuleText(card.effect)
  return EMPTY_TRAINER_TEXT[card.name ?? ''] ?? ''
}

export function stadiumOnPlayText(text: string | null | undefined): string {
  const t = normalizeRuleText(text)
  if (!t) return ''
  const withoutBoilerplate = t
    .replace(/This card stays in play when you play it\.[^.]*(?:\.|$)/gi, '')
    .replace(/Discard this card if another Stadium card comes into play\.[^.]*(?:\.|$)/gi, '')
    .replace(/If another card with the same name is in play, you can't play this card\.?/gi, '')
    .replace(/Once during each player's turn[\s\S]*$/i, '')
    .trim()
  if (/^(?:When|Whenever|Upon playing|If you play)/i.test(withoutBoilerplate)) return withoutBoilerplate
  return ''
}

export function stadiumHasActivatedEffect(text: string | null | undefined): boolean {
  const t = normalizeRuleText(text)
  return /(?:Once during each player's turn|Once during your turn|As often as you like during your turn)/i.test(t)
}

export function stadiumActivatedText(text: string | null | undefined): string {
  const t = normalizeRuleText(text)
  const match = /Once during each player's turn[\s\S]*$/i.exec(t)
  return match ? match[0] : t
}

export function splitClauses(text: string): string[] {
  const protectedText = normalizeRuleText(text)
    // Protect abbreviations that contain a full stop before splitting sentences.
    .replace(/\bMr\./g, 'Mr\u0001')
    .replace(/\bMrs\./g, 'Mrs\u0001')
    .replace(/\bDr\./g, 'Dr\u0001')
    .replace(/\bSt\./g, 'St\u0001')
    .replace(/\bNo\./g, 'No\u0001')
    .replace(/\bvs\./g, 'vs\u0001')
    .replace(/\bPok[eé]mon-EX\./g, 'Pok\u00e9mon-EX\u0001')
  const parts = protectedText
    .split(/\n+|(?<=[.!?])\s+/)
    .map((part) => part.replace(/\u0001/g, '.').trim())
    .filter(Boolean)
  return parts
}

export function stripReminder(text: string): string {
  return normalizeRuleText(text)
    // Printed parentheses are reminder text for timing, Weakness or Rule Boxes.
    .replace(/\([^()]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim()
}

export function isBoilerplateClause(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  if (/^You can play only one Supporter card each turn\.?$/i.test(t)) return true
  if (/^You may play only 1 Supporter card during your turn/i.test(t)) return true
  if (/^When you play this card, put it next to your Active Pokémon/i.test(t)) return true
  if (/^When your turn ends, discard this card/i.test(t)) return true
  if (/^This card stays in play when you play it/i.test(t)) return true
  if (/^Discard this card if another Stadium card comes into play/i.test(t)) return true
  if (/^If another card with the same name is in play, you can't play this card/i.test(t)) return true
  if (/^Attach this card to 1 of your Pokémon in play/i.test(t)) return true
  if (/^If that Pokémon is Knocked Out, discard this card/i.test(t)) return true
  if (/^Reveal your hand\.?$/i.test(t)) return true
  if (/^Then, shuffle your deck\.?$/i.test(t)) return true
  if (/^If you do, shuffle your deck\.?$/i.test(t)) return true
  return false
}

export function parseCoinFlip(clause: string): { heads?: string; tails?: string } | null {
  const text = clause.trim()
  if (!/^Flip a coin/i.test(text)) return null
  const heads = /If heads,\s*([\s\S]*?)(?=\s*If tails,|$)/i.exec(text)
  const tails = /If tails,\s*([\s\S]*)$/i.exec(text)
  const after = /^Flip a coin\.\s*([\s\S]*)$/i.exec(text)?.[1] ?? ''
  return {
    heads: heads ? heads[1].trim() : after.trim(),
    tails: tails ? tails[1].trim() : undefined,
  }
}

export function parseChooseOptions(text: string): { prompt: string; options: string[]; both: boolean } | null {
  const t = normalizeRuleText(text)
  if (!/^Choose 1/i.test(t) && !/^Choose 1:/i.test(t)) return null
  const bullets = t.split(/•/).slice(1).map((part) => part.trim()).filter(Boolean)
  if (bullets.length === 0) return null
  return {
    prompt: /Choose 1 or both/i.test(t) ? 'Choose 1 or both' : 'Choose 1',
    options: bullets,
    both: /Choose 1 or both/i.test(t),
  }
}
