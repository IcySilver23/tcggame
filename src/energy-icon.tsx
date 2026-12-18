// Energy symbols for the TCG Battle screen.
// Each energy type gets its own small inline SVG logo (flame, drop, leaf, ...)
// so attached Energy, attack costs and HP pills read like the card game instead
// of showing an emoji or a plain colored dot.
import type { ReactNode } from 'react'

const TYPE_FILL: Record<string, string> = {
  Grass: '#2e9e48',
  Fire: '#e4532b',
  Water: '#2b8fe0',
  Lightning: '#f2c517',
  Psychic: '#8c4bd8',
  Fighting: '#c25a1e',
  Darkness: '#34425e',
  Metal: '#c3ccd8',
  Dragon: '#b58d24',
  Fairy: '#e05aa4',
  Colorless: '#eef2f8',
}

function glyph(type: string): ReactNode {
  switch (type) {
    case 'Fire':
      return <path d="M33 6c2 11 15 16 15 31a16 16 0 0 1-32 0c0-8 6-11 7-19 2 6 5 8 8 9-1-7 1-14 2-21z" fill="#fff" />
    case 'Water':
      return <path d="M32 6C22 21 15 30 15 39a17 17 0 0 0 34 0c0-9-7-18-17-33z" fill="#fff" />
    case 'Grass':
      return (
        <>
          <path d="M49 9C25 9 11 23 11 45c0 4 3 8 7 8 22 0 31-17 31-44z" fill="#fff" />
          <path d="M21 46c7-12 15-19 23-23" fill="none" stroke="#2e9e48" strokeWidth="4" strokeLinecap="round" />
        </>
      )
    case 'Lightning':
      return <path d="M38 3L12 35h17l-4 26 28-36H36l6-22z" fill="#2c2406" />
    case 'Psychic':
      return (
        <>
          <path d="M6 32c9-15 43-15 52 0-9 15-43 15-52 0z" fill="none" stroke="#fff" strokeWidth="5" strokeLinejoin="round" />
          <circle cx="32" cy="32" r="7" fill="#fff" />
        </>
      )
    case 'Fighting':
      return (
        <g fill="#fff">
          <rect x="19" y="27" width="28" height="24" rx="7" />
          <circle cx="21" cy="24" r="6" />
          <circle cx="29.5" cy="21" r="6.5" />
          <circle cx="38.5" cy="21" r="6.5" />
          <circle cx="46" cy="24" r="6" />
          <circle cx="15" cy="38" r="6.5" />
        </g>
      )
    case 'Darkness':
      return <path d="M41 7a25 25 0 1 0 14 39A22 22 0 0 1 41 7z" fill="#fff" />
    case 'Metal':
      return (
        <path
          fillRule="evenodd"
          d="M32 5l24 14v26L32 59 8 45V19L32 5zm0 19a8 8 0 1 0 0 16 8 8 0 0 0 0-16z"
          fill="#253041"
        />
      )
    case 'Dragon':
      return <path d="M22 55L14 13M32 56V9M42 55l8-42" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
    case 'Fairy':
      return <path d="M32 5c2 16 9 23 25 27-16 4-23 11-25 27-2-16-9-23-25-27 16-4 23-11 25-27z" fill="#fff" />
    default:
      return <path d="M32 5L38.8 22.7 57.7 23.7 42.9 35.6 47.9 53.8 32 43.5 16.1 53.8 21.1 35.6 6.3 23.7 25.2 22.7Z" fill="#253041" />
  }
}

export function EnergyIcon({
  type,
  size = 16,
  className,
  title,
}: {
  type: string
  size?: number | string
  className?: string
  title?: string
}) {
  const kind = Object.prototype.hasOwnProperty.call(TYPE_FILL, type) ? type : 'Colorless'
  return (
    <svg
      className={`energy-icon${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title && <title>{title}</title>}
      <circle cx="32" cy="32" r="30" fill={TYPE_FILL[kind]} stroke="rgba(10,16,28,.55)" strokeWidth="3" />
      <ellipse cx="24" cy="18" rx="16" ry="9" fill="rgba(255,255,255,.16)" />
      {glyph(kind)}
    </svg>
  )
}
