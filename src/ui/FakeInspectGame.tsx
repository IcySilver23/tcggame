import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import type { FakeInspectStart } from '../api'
import { fmtUsd } from '../components'
import cardBack from '../assets/card-back.png'
import { Icon } from './icons'

// Optional hand-inspection mini-game for cards in fake territory ($75+ raw).
// The server holds the hidden fake flag and the tell areas; this screen only
// turns the card all around and shows what each inspection area reveals.

type ZoneResult = { observation: string; tell: boolean }
type View = { rx: number; ry: number; zoom: number }

const ZONE_VIEWS: Record<string, View> = {
  front: { rx: -4, ry: 0, zoom: 1 },
  text: { rx: 0, ry: -16, zoom: 1.28 },
  edges: { rx: 6, ry: -42, zoom: 1.14 },
  corners: { rx: -12, ry: -28, zoom: 1.3 },
  back: { rx: 4, ry: 180, zoom: 1 },
  surface: { rx: -26, ry: 22, zoom: 1.18 },
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

export function FakeInspectGame({
  inventoryId,
  prebuy,
  onClose,
  onCaught,
}: {
  inventoryId?: number
  prebuy?: { venue: string; id: number | string }
  onClose: () => void
  onCaught?: () => void
}) {
  const prebuyVenue = prebuy?.venue
  const prebuyId = prebuy?.id
  const [start, setStart] = useState<Extract<FakeInspectStart, { ok: true }> | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [zoneResults, setZoneResults] = useState<Record<string, ZoneResult>>({})
  const [activeZone, setActiveZone] = useState('front')
  const [busyZone, setBusyZone] = useState<string | null>(null)
  const [rx, setRx] = useState(-4)
  const [ry, setRy] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ x: number; y: number; rx: number; ry: number } | null>(null)
  const inflight = useRef(new Set<string>())
  const [reporting, setReporting] = useState(false)
  const [result, setResult] = useState<{ caught: boolean; message: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [imgFailed, setImgFailed] = useState(false)

  useEffect(() => {
    let alive = true
    const request = prebuyVenue != null
      ? api.fakeInspectPrebuy(prebuyVenue, prebuyId ?? '')
      : api.fakeInspectStart(Number(inventoryId))
    request
      .then((r) => {
        if (!alive) return
        if (r.ok) setStart(r)
        else setLoadError(r.error)
      })
      .catch((e) => { if (alive) setLoadError(e instanceof Error ? e.message : 'Could not set up the inspection.') })
    return () => { alive = false }
  }, [inventoryId, prebuyVenue, prebuyId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const zones = useMemo(() => (start?.ok ? start.zones : []), [start])
  const leftZones = zones.filter((_, i) => i % 2 === 0)
  const rightZones = zones.filter((_, i) => i % 2 === 1)
  const inspectedCount = zones.filter((z) => zoneResults[z.id]).length
  const allInspected = zones.length > 0 && inspectedCount === zones.length
  const tellsFound = zones.filter((z) => zoneResults[z.id]?.tell).length
  const activeMeta = zones.find((z) => z.id === activeZone) ?? null
  const activeResult = zoneResults[activeZone] ?? null

  function viewZone(zoneId: string) {
    setActiveZone(zoneId)
    const v = ZONE_VIEWS[zoneId]
    if (!v) return
    setRx(v.rx)
    setRy(v.ry)
    setZoom(v.zoom)
  }

  async function inspectZone(zoneId: string) {
    viewZone(zoneId)
    if (zoneResults[zoneId] || inflight.current.has(zoneId)) return
    inflight.current.add(zoneId)
    setBusyZone(zoneId)
    setError(null)
    try {
      if (!start?.ok) return
      const r = await api.fakeInspectZone(start.session, zoneId)
      if (r.ok) setZoneResults((prev) => ({ ...prev, [zoneId]: { observation: r.observation, tell: r.tell } }))
      else setError(r.error)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not inspect that area.')
    } finally {
      inflight.current.delete(zoneId)
      setBusyZone((cur) => (cur === zoneId ? null : cur))
    }
  }

  function flipCard() {
    const norm = ((ry % 360) + 360) % 360
    setRy(norm >= 90 && norm <= 270 ? 0 : 180)
    setRx(0)
    setZoom(1)
  }

  function resetView() {
    setRx(-4)
    setRy(0)
    setZoom(1)
  }

  async function report() {
    if (!allInspected || reporting) return
    setReporting(true)
    setError(null)
    try {
      if (!start?.ok) return
      const r = await api.fakeInspectReport(start.session, zones.map((z) => z.id))
      if (r.ok) {
        setResult({ caught: r.caught, message: r.message })
        if (r.caught) onCaught?.()
      } else {
        setError(r.error)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not file the inspection.')
    } finally {
      setReporting(false)
    }
  }

  function zoneButton(z: { id: string; label: string }) {
    const done = zoneResults[z.id]
    const busy = busyZone === z.id
    return (
      <button
        key={z.id}
        type="button"
        className={`fi-zone${activeZone === z.id ? ' is-active' : ''}${done ? ' is-done' : ''}${done?.tell ? ' is-tell' : ''}`}
        onClick={() => void inspectZone(z.id)}
        disabled={reporting || !!result}
      >
        <span className="fi-zone-mark">
          {done?.tell ? <Icon name="alert-circle" size={13} /> : done ? <Icon name="check" size={13} /> : busy ? <span className="fi-spin" /> : null}
        </span>
        <span className="fi-zone-text">
          <b>{z.label}</b>
          <small>{done ? (done.tell ? 'tell found' : 'checked') : busy ? 'looking…' : 'inspect'}</small>
        </span>
      </button>
    )
  }

  if (!start) {
    return createPortal(
      <div className="fi-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
        <div className="fi-dialog fi-small" role="dialog" aria-modal="true" aria-label="Hand inspection">
          {loadError ? (
            <>
              <div className="fi-kicker"><Icon name="search" size={13} /> Hand inspection</div>
              <h2>Cannot inspect this card</h2>
              <p className="fi-loading">{loadError}</p>
              <div className="fi-actions"><button type="button" className="primary" onClick={onClose}>Close</button></div>
            </>
          ) : (
            <p className="fi-loading">Setting up the light box…</p>
          )}
        </div>
      </div>,
      document.body,
    )
  }

  const frontSrc = !imgFailed ? (start.imageLarge || start.image) : null

  return createPortal(
    <div className="fi-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="fi-dialog" role="dialog" aria-modal="true" aria-label={`Hand inspect ${start.name}`}>
        <header className="fi-head">
          <div>
            <div className="fi-kicker"><Icon name="search" size={13} /> Hand inspection · optional</div>
            <h2>{start.name}</h2>
            <div className="fi-sub">
              {start.setName || 'Card'} · {start.condition} · raw {fmtUsd(start.value)} · for cards ${start.threshold}+
            </div>
          </div>
          <button type="button" className="fi-close" aria-label="Close hand inspection" onClick={onClose}>
            <Icon name="x" size={17} />
          </button>
        </header>

        <div className="fi-body">
          <div className="fi-stage-col">
            <div className="fi-workbench">
              <div className="fi-zones fi-zones-left">{leftZones.map(zoneButton)}</div>

              <div className="fi-stage-wrap">
                <div
                  className="fi-stage"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture?.(e.pointerId)
                    dragRef.current = { x: e.clientX, y: e.clientY, rx, ry }
                    setDragging(true)
                  }}
                  onPointerMove={(e) => {
                    const d = dragRef.current
                    if (!d) return
                    const dx = e.clientX - d.x
                    const dy = e.clientY - d.y
                    setRy(d.ry + dx * 0.6)
                    setRx(clamp(d.rx - dy * 0.45, -58, 58))
                  }}
                  onPointerUp={(e) => {
                    dragRef.current = null
                    setDragging(false)
                    try { e.currentTarget.releasePointerCapture?.(e.pointerId) } catch { /* not captured */ }
                  }}
                  onPointerCancel={() => { dragRef.current = null; setDragging(false) }}
                >
                  <div className="fi-glow" aria-hidden />
                  <div
                    className={`fi-card${dragging ? ' is-dragging' : ''}`}
                    style={{ transform: `rotateX(${rx}deg) rotateY(${ry}deg) scale(${zoom})` }}
                  >
                    <div className="fi-face fi-face-front">
                      {frontSrc ? (
                        <img src={frontSrc} alt={start.name} draggable={false} onError={() => setImgFailed(true)} />
                      ) : (
                        <div className="fi-noart">{start.name}</div>
                      )}
                      <span className="fi-shine" aria-hidden />
                    </div>
                    <div className="fi-face fi-face-back">
                      <img src={cardBack} alt="" draggable={false} />
                      <span className="fi-shine" aria-hidden />
                    </div>
                  </div>
                </div>

                <div className="fi-tools">
                  <button type="button" className="fi-tool" onClick={flipCard} disabled={!!result}>
                    <Icon name="repeat" size={14} /> Flip card
                  </button>
                  <button type="button" className="fi-tool" onClick={resetView} disabled={!!result}>
                    <Icon name="reset" size={14} /> Reset view
                  </button>
                  <label className="fi-zoom">
                    <Icon name="search" size={13} /> Zoom
                    <input
                      type="range"
                      min={1}
                      max={1.8}
                      step={0.02}
                      value={zoom}
                      onChange={(e) => setZoom(Number(e.target.value))}
                      disabled={!!result}
                    />
                  </label>
                </div>
                <p className="fi-hint">Drag the card to turn it all around, or pick an area beside it.</p>
              </div>

              <div className="fi-zones fi-zones-right">{rightZones.map(zoneButton)}</div>
            </div>
          </div>

          <aside className="fi-side">
            <div className="fi-progress">
              <div className="fi-progress-top">
                <span>Inspected</span>
                <b>{inspectedCount} / {zones.length}</b>
              </div>
              <div className="fi-progress-bar"><span style={{ width: `${zones.length ? (inspectedCount / zones.length) * 100 : 0}%` }} /></div>
            </div>

            <div className="fi-checks">
              {zones.map((z) => {
                const done = zoneResults[z.id]
                return (
                  <span key={z.id} className={`fi-check${done ? ' is-done' : ''}${done?.tell ? ' is-tell' : ''}`}>
                    {done?.tell ? 'counterfeit tell' : done ? 'checked' : z.label}
                  </span>
                )
              })}
            </div>

            <div className="fi-readout">
              {activeMeta && activeResult ? (
                <>
                  <div className={`fi-readout-head${activeResult.tell ? ' is-tell' : ''}`}>
                    <Icon name={activeResult.tell ? 'alert-circle' : 'check-circle'} size={15} />
                    {activeMeta.label}
                    <span>{activeResult.tell ? 'counterfeit tell' : 'looks clean'}</span>
                  </div>
                  <p>{activeResult.observation}</p>
                </>
              ) : activeMeta ? (
                <>
                  <div className="fi-readout-head"><Icon name="search" size={15} /> {activeMeta.label}</div>
                  <p>{activeMeta.hint}</p>
                  <p className="fi-readout-hint">Click this area to look closely.</p>
                </>
              ) : null}
            </div>

            {error && <div className="fi-error">{error}</div>}

            {result && (
              <div className={`fi-result ${result.caught ? 'is-fake' : 'is-clean'}`}>
                <b>{result.caught ? 'Counterfeit confirmed' : 'No tells found'}</b>
                <p>{result.message}</p>
              </div>
            )}

            <div className="fi-actions">
              {result ? (
                <button type="button" className="primary" onClick={onClose}>Close</button>
              ) : (
                <>
                  <button
                    type="button"
                    className="primary"
                    disabled={!allInspected || reporting}
                    onClick={() => void report()}
                  >
                    {reporting ? 'Checking…' : tellsFound > 0 ? 'Report counterfeit' : 'Finish inspection'}
                  </button>
                  <button type="button" className="ghost" onClick={onClose}>Close</button>
                </>
              )}
            </div>
            {!result && !allInspected && (
              <p className="fi-note">Inspect every area before you make the call.</p>
            )}
            <p className="fi-note">
              {start.prebuy
                ? 'Optional hand check before you buy. It can catch a fake with a visible tell, but a clean look never proves the card is genuine.'
                : 'Optional hand check. It can catch a fake with a visible tell, but it never gives a card an authentication jacket — only the paid USPA lab can do that.'}
            </p>
          </aside>
        </div>
      </div>
    </div>,
    document.body,
  )
}
