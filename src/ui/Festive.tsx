import type { CSSProperties } from 'react'

// Decorative Christmas lights and falling snow shared by the Advent Calendar
// and the December collector room. Everything here is presentation only:
// pointer-events are off and reduced motion hides or stills the animation.

const BULB_COLORS = ['gold', 'red', 'green', 'ice', 'gold', 'red', 'green', 'ice'] as const

export function FestiveLights({ count = 16, className = '' }: { count?: number; className?: string }) {
  const swags = 4
  const perSwag = Math.max(2, Math.ceil(count / swags))
  const total = swags * perSwag
  const bulbs = Array.from({ length: total }, (_, i) => {
    const swag = Math.floor(i / perSwag)
    const t = ((i % perSwag) + 0.5) / perSwag
    return {
      x: ((swag + t) / swags) * 100,
      y: 4 + 52 * t * (1 - t),
      color: BULB_COLORS[i % BULB_COLORS.length],
      delay: `${(-(i * 0.41) % 3.4).toFixed(2)}s`,
    }
  })
  const wires = Array.from({ length: swags }, (_, s) => {
    const x0 = (s / swags) * 100
    const x1 = ((s + 1) / swags) * 100
    return `M ${x0} 4 Q ${(x0 + x1) / 2} 30 ${x1} 4`
  }).join(' ')

  return (
    <div className={`fest-lights ${className}`.trim()} aria-hidden="true">
      <svg className="fest-lights-wire" viewBox="0 0 100 30" preserveAspectRatio="none">
        <path d={wires} />
      </svg>
      {bulbs.map((b, i) => (
        <span
          key={i}
          className={`fest-bulb is-${b.color}`}
          style={{ left: `${b.x}%`, top: `${b.y}px`, animationDelay: b.delay } as CSSProperties}
        />
      ))}
    </div>
  )
}

function frac(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

const FLAKES = ['❄', '❅', '❆'] as const

export function FestiveSnow({
  count = 24,
  className = '',
  fall,
}: {
  count?: number
  className?: string
  fall?: string
}) {
  const flakes = Array.from({ length: count }, (_, i) => {
    const a = frac(i + 1)
    const b = frac(i + 21.3)
    const c = frac(i + 51.7)
    const d = frac(i + 77.9)
    return {
      left: `${(a * 100).toFixed(1)}%`,
      size: `${(8 + b * 12).toFixed(1)}px`,
      duration: `${(8 + c * 10).toFixed(1)}s`,
      delay: `${(-(d * 16)).toFixed(1)}s`,
      drift: `${Math.round((b - 0.5) * 120)}px`,
      opacity: (0.45 + c * 0.45).toFixed(2),
      glyph: FLAKES[i % FLAKES.length],
    }
  })
  const style = fall ? ({ '--fall': fall } as CSSProperties) : undefined

  return (
    <div className={`fest-snow ${className}`.trim()} style={style} aria-hidden="true">
      {flakes.map((f, i) => (
        <span
          key={i}
          className="fest-flake"
          style={
            {
              left: f.left,
              fontSize: f.size,
              animationDuration: f.duration,
              animationDelay: f.delay,
              '--drift': f.drift,
              '--op': f.opacity,
            } as CSSProperties
          }
        >
          {f.glyph}
        </span>
      ))}
    </div>
  )
}
