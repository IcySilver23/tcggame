import type { ComponentType } from 'react'
import { COLLECTION_MODES_META, type CollectionModeId } from '../route-meta'
import { Tabs } from '../ui/components'
import type { IconName } from '../ui/icons'
import { CollectionView } from './Collection'
import { BindersView } from './Binders'
import { SetsGalleryView } from './SetDetail'
import { WishlistView } from './Wishlist'

/**
 * The COLLECTION hub (roadmap item 8.0).
 *
 * Four sidebar rows — Collection, Binders, Set Completion, Wishlist — were four
 * ways of looking at the same cards. They're one door now, with the modes as
 * tabs. This is the same shape the DEALS hub proved: a param route
 * (`#/collection/sets`), a fixed-order mode bar, and old hashes normalizing into
 * the hub instead of bouncing home.
 *
 * Tab order is fixed forever. Unlike DEALS there are no gates here — everything
 * in this hub is available from the first card you own — so the bar carries
 * nothing but the modes themselves.
 */
const COLLECTION_COMPONENTS: Record<CollectionModeId, ComponentType> = {
  cards: CollectionView,
  binders: BindersView,
  sets: SetsGalleryView,
  wishlist: WishlistView,
}

const MODE_ICONS: Record<CollectionModeId, IconName> = {
  cards: 'grid',
  binders: 'book',
  sets: 'layers',
  wishlist: 'star',
}

const go = (id: CollectionModeId) => {
  window.location.hash = `#/collection/${id}`
}

export function CollectionHubView({ mode }: { mode?: string }) {
  const active = COLLECTION_MODES_META.find((m) => m.id === mode) ?? COLLECTION_MODES_META[0]
  const Body = COLLECTION_COMPONENTS[active.id]

  return (
    <div className="hub cg-hub">
      <div className="cg-hub-bar">
        <Tabs<CollectionModeId>
          ariaLabel="Collection modes"
          value={active.id}
          onChange={go}
          items={COLLECTION_MODES_META.map((m) => ({
            id: m.id,
            label: m.label,
            icon: MODE_ICONS[m.id],
            title: `${m.label} — ${m.verb}`,
          }))}
        />
      </div>
      <Body />
    </div>
  )
}
