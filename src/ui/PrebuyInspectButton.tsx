import { useState } from 'react'
import { FakeInspectGame } from './FakeInspectGame'
import { Icon } from './icons'

const AUTH_THRESHOLD = 75

/** Optional free hand check for a visible card offer worth $75+ before buying. */
export function PrebuyInspectButton({
  venue,
  id,
  value,
  label = 'Inspect for fakes',
  className = '',
}: {
  venue: string
  id: number | string
  value?: number | null
  label?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  if (value != null && value < AUTH_THRESHOLD) return null
  return (
    <span className={`pbi-wrap ${className}`} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="pbi-btn"
        title="Free hand inspection — catches fakes, never certifies genuine"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setOpen(true)
        }}
      >
        <Icon name="search" size={12} /> {label}
      </button>
      {open && (
        <FakeInspectGame
          key={`${venue}:${id}`}
          prebuy={{ venue, id }}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  )
}
