import { db } from '../lib/db'
import * as local from './local'
import * as auctions from './auctions'
import * as ebay from './ebay'
import * as buylist from './buylist'
import * as floor from './floor'
import * as conventions from './conventions'
import * as resale from './resale'
import * as liveshopping from './liveshopping'
import * as forum from './forum'
import * as estatebuyout from './estatebuyout'
import * as estate from './estate'

/** Resolve one visible card offer to an optional pre-buy hand inspection. */
export async function prebuyStart(venue: string, rawId: string | number) {
  const id = String(rawId)
  switch (venue) {
    case 'local':
      return local.prebuyInspect(Number(id))
    case 'auction':
      return auctions.prebuyInspect(Number(id))
    case 'ebay':
      return ebay.prebuyInspectMarket(Number(id))
    case 'ebaynpcauc':
      return ebay.prebuyInspectNpcAuction(Number(id))
    case 'market': {
      const listing = db
        .prepare(`SELECT id, card_id, variant, condition FROM listings WHERE id = ?`)
        .get(id) as { id: string; card_id: string; variant: string; condition: string } | undefined
      if (!listing) return { ok: false as const, error: 'Listing gone — another buyer got it.' }
      const auth = await import('./auth')
      return auth.prebuyInspectStart(`market:${listing.id}`, {
        cardId: listing.card_id,
        variant: listing.variant,
        condition: listing.condition,
        via: 'market',
      })
    }
    case 'shelf': {
      const [shopId, rowId] = id.split(':').map(Number)
      return buylist.prebuyInspectShelf(shopId, rowId)
    }
    case 'floor':
      return floor.prebuyInspect(Number(id))
    case 'convention':
      return conventions.prebuyInspect(Number(id))
    case 'resale': {
      const [dealId, position] = id.split(':').map(Number)
      return resale.prebuyInspect(dealId, position)
    }
    case 'live':
      return liveshopping.prebuyInspect(Number(id))
    case 'forum':
      return forum.prebuyInspect(id)
    case 'estatebuy': {
      const [saleId, rid] = id.split(':').map(Number)
      return estatebuyout.prebuyInspect(saleId, rid)
    }
    case 'estatelot': {
      const [lotId, cardId, condition] = id.split('|')
      return estate.prebuyInspect(Number(lotId), cardId ?? '', condition ?? '')
    }
    default:
      return { ok: false as const, error: 'Unknown offer.' }
  }
}
