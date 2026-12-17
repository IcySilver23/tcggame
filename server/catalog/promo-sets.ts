// The Promos setlist: every English promo-only set the catalogue holds.
//
// These cards never belong to a regular expansion set: the Black Star
// programmes, POP Series, Dragon Vault, Best of Game, the McDonald's
// Collections, Southern Islands and Miscellaneous Promos. The setlist is a
// grouping for the set gallery, card search and the till pack; each card keeps
// its real set_id and its recorded acquisition routes.
export const PROMO_SETLIST_ID = 'promos'

export const PROMO_SET_IDS = [
  'basep',
  'np',
  'dpp',
  'hsp',
  'bwp',
  'xyp',
  'smp',
  'swshp',
  'svp',
  'mep',
  'pop1',
  'pop2',
  'pop3',
  'pop4',
  'pop5',
  'pop6',
  'pop7',
  'pop8',
  'pop9',
  'dv1',
  'bp',
  'mcd11',
  'mcd12',
  'mcd14',
  'mcd15',
  'mcd16',
  'mcd17',
  'mcd18',
  'mcd19',
  'mcd21',
  'mcd22',
  'mcd23',
  'mcd24',
  'si1',
  'miscp',
] as const

export const PROMO_SET_SQL = `(${PROMO_SET_IDS.map((id) => `'${id}'`).join(', ')})`

export function isPromoSetId(id: string): boolean {
  return (PROMO_SET_IDS as readonly string[]).includes(id)
}
