import type { ComponentType } from 'react'
import { INVENTORY_MODES_META, inventoryModeLabel, isInventoryMode, type InventoryModeId } from '../route-meta'
import { Tabs } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { InventoryView } from './Inventory'
import { StorageUnitsView } from './StorageUnits'

/**
 * The INVENTORY hub (roadmap item 11.0).
 *
 * Storage & Auctions was the last extra door onto the same cards. Inventory
 * already shows the shelf's contents; storage is the capacity and the locker
 * desk behind it. They're two modes of one door now, with the same param-route
 * shape as the DEALS, COLLECTION, MARKET and EVENTS hubs: `#/inventory/storage`,
 * fixed-order tabs, and `#/storage` normalized into the hub by App.
 *
 * Cards keeps the existing sub-tabs (Raw, Listed, Grading, In Transit,
 * Supplies, Authentication, Sealed). Storage keeps the capacity meters, locker
 * rental, overflow policy, vault rider and delinquent-locker auctions.
 */
export type { InventoryModeId }
export { inventoryModeLabel, isInventoryMode }

export type InventoryMode = {
  id: InventoryModeId
  label: string
  icon: IconName
  /** What this mode is for. Hover-only: the tabs stay uncluttered. */
  verb: string
  Component: ComponentType
}

const INVENTORY_COMPONENTS: Record<InventoryModeId, ComponentType> = {
  cards: InventoryView,
  storage: StorageUnitsView,
}

export const INVENTORY_MODES: InventoryMode[] = INVENTORY_MODES_META.map((m) => ({ ...m, Component: INVENTORY_COMPONENTS[m.id] }))

const go = (id: InventoryModeId) => {
  window.location.hash = `#/inventory/${id}`
}

export function InventoryHubView({ mode }: { mode?: string }) {
  const active = INVENTORY_MODES.find((m) => m.id === (mode ?? '').split('?')[0]) ?? INVENTORY_MODES[0]
  const Body = active.Component

  return (
    <div className="inv-hub">
      <div className="inv-bar">
        <span className="inv-bar-mark">
          <Icon name="warehouse" size={16} />
          <span>Stockroom</span>
        </span>
        <Tabs<InventoryModeId>
          items={INVENTORY_MODES.map((m) => ({ id: m.id, label: m.label, icon: m.icon, title: `${m.label} — ${m.verb}` }))}
          value={active.id}
          onChange={go}
          ariaLabel="Inventory modes"
          className="inv-hub-tabs"
        />
      </div>
      <Body />
    </div>
  )
}
