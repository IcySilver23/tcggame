import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, type AdventAward, type AdventDoor, type AdventState } from '../api'
import { fmtUsd } from '../format'
import { useStore } from '../store'
import { Button } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { FestiveLights, FestiveSnow } from '../ui/Festive'

// The Advent Calendar — a December event. One door opens per local calendar
// day from December 1 to 24; missed doors stay claimable through December 31.
// The server owns the clock, the claim rows and the rewards, so a refresh or
// double-click cannot pay twice, and sealed prizes land in sealed stock.

const AWARD_ICON: Record<AdventAward['kind'], IconName> = {
  cash: 'coins',
  pack: 'package',
  etb: 'box',
  display: 'boxes',
  card: 'star',
}

const DOOR_COUNT = 24

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function untilLabel(iso: string | null, now: number): string | null {
  if (!iso) return null
  const ms = new Date(iso).getTime() - now
  if (!Number.isFinite(ms)) return null
  if (ms <= 0) return 'now'
  const totalMin = Math.ceil(ms / 60_000)
  const days = Math.floor(totalMin / 1440)
  const hours = Math.floor((totalMin % 1440) / 60)
  const mins = totalMin % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m`
}

function shortAward(award: AdventAward): string {
  if (award.kind === 'cash') return fmtUsd(award.cash).replace(/\.00$/, '')
  if (award.cash > 0) return 'Grand prize'
  if (award.kind === 'display') return 'Booster box'
  if (award.kind === 'etb') return award.qty > 1 ? `${award.qty}× ETB` : 'ETB'
  if (award.kind === 'card') return award.label.replace(/ \((?:Illustration Rare|Ultra Rare|Special Illustration Rare)\)$/, '')
  return `${award.qty}× pack${award.qty === 1 ? '' : 's'}`
}

function awardNote(award: AdventAward): string {
  const hasCard = Boolean(award.cardId)
  const hasSealed = Boolean(award.productId)
  if (award.kind === 'cash') return 'Added to your cash balance.'
  if (award.cash > 0 && hasCard && hasSealed) return 'Cash added to your balance, and the card and sealed prize added to your collection.'
  if (award.cash > 0 && hasCard) return 'Cash added to your balance and the card added to Collection → Cards.'
  if (award.cash > 0 && hasSealed) return 'Cash added to your balance and the sealed prize added to your stock.'
  if (hasCard && hasSealed) return 'Added to Collection → Cards and Collection → Inventory → Sealed.'
  if (hasCard) return 'Added to Collection → Cards.'
  return 'Added to Collection → Inventory → Sealed.'
}

function doorClass(door: AdventDoor, busyDoor: number | null): string {
  const states = ['adv-door']
  if (door.door === 24) states.push('is-grand')
  if (door.claimed) states.push('is-claimed')
  else if (door.unlocked) states.push('is-ready')
  else states.push('is-locked')
  if (busyDoor === door.door) states.push('is-busy')
  return states.join(' ')
}

export function AdventView() {
  const [data, setData] = useState<AdventState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyDoor, setBusyDoor] = useState<number | null>(null)
  const [openingAll, setOpeningAll] = useState(false)
  const [lastAward, setLastAward] = useState<{ door: number; award: AdventAward } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const refreshState = useStore((s) => s.refreshState)
  const toast = useStore((s) => s.toast)

  const load = useCallback(async () => {
    try {
      setLoadError(null)
      setData(await api.advent())
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load the Advent Calendar.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  const readyDoors = useMemo(
    () => (data?.doors ?? []).filter((d) => d.unlocked && !d.claimed).map((d) => d.door),
    [data],
  )
  const busy = busyDoor !== null || openingAll

  const openDoor = async (door: number) => {
    if (busy) return
    setBusyDoor(door)
    setActionError(null)
    try {
      const r = await api.claimAdventDoor(door)
      setData(r.state)
      setLastAward({ door, award: r.award })
      toast(`Door ${door}: ${r.award.label}`, 'good')
      window.dispatchEvent(new Event('tcglife:advent-changed'))
      await refreshState()
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not open that door.'
      setActionError(msg)
      toast(msg, 'bad')
      // Refresh so a double-click or stale tab shows the saved claims.
      void load()
    } finally {
      setBusyDoor(null)
    }
  }

  const openAll = async () => {
    if (busy || readyDoors.length === 0) return
    setOpeningAll(true)
    setActionError(null)
    let opened = 0
    let last: { door: number; award: AdventAward } | null = null
    let latest: AdventState | null = null
    try {
      for (const door of readyDoors) {
        try {
          const r = await api.claimAdventDoor(door)
          opened++
          last = { door, award: r.award }
          latest = r.state
        } catch (e) {
          setActionError(e instanceof Error ? e.message : `Could not open door ${door}.`)
          break
        }
      }
      if (latest) setData(latest)
      if (last) setLastAward(last)
      if (opened > 0) {
        toast(`Opened ${opened} door${opened === 1 ? '' : 's'} — rewards added.`, 'good')
        window.dispatchEvent(new Event('tcglife:advent-changed'))
        await refreshState()
      }
      if (opened < readyDoors.length) void load()
    } finally {
      setOpeningAll(false)
    }
  }

  if (!data) {
    return (
      <div className="adv">
        <div className="adv-hero">
          <div className="adv-hero-copy">
            <div className="adv-kicker"><Icon name="gift" size={13} /> TCG Life · Christmas event</div>
            <h1>Advent Calendar</h1>
          </div>
        </div>
        {loadError ? (
          <div className="adv-error" role="alert">
            <span>{loadError}</span>
            <Button size="sm" variant="secondary" icon="reset" onClick={() => void load()}>Try again</Button>
          </div>
        ) : (
          <div className="adv-loading"><span className="spinner" /> Opening the calendar…</div>
        )}
      </div>
    )
  }

  const nextIn = untilLabel(data.nextUnlockAt, now)
  const remaining = DOOR_COUNT - data.opened

  let lead: string
  if (!data.inSeason) {
          lead = 'The Advent Calendar returns on December 1. Every day from December 1 to 24 opens one door with cash, cards and sealed prizes, and door 24 holds the grand prize.'
  } else if (data.unlockedThrough >= DOOR_COUNT) {
    lead = 'All 24 doors are open. The calendar stays claimable through December 31 — catch up on any doors you missed.'
  } else {
    lead = data.unlockedThrough > 0
      ? `Doors 1–${data.unlockedThrough} are open. ${readyDoors.length > 0 ? 'Open today’s door or catch up on any you missed.' : 'You are all caught up — come back tomorrow for the next door.'}`
      : 'The first door opens on December 1.'
  }

  const countdownNote = !data.inSeason
    ? nextIn ? `Next season opens in ${nextIn}.` : null
    : data.nextUnlockAt && data.unlockedThrough < DOOR_COUNT
      ? `Door ${data.unlockedThrough + 1} opens in ${nextIn}.`
      : data.nextUnlockAt
        ? `Next season opens in ${nextIn}.`
        : 'All doors are open for this season.'

  return (
    <div className="adv">
      <FestiveSnow className="is-viewport" count={28} />
      <header className="adv-hero">
        <FestiveLights className="adv-lights" count={18} />
        <span className="adv-hero-ornament" aria-hidden />
        <div className="adv-hero-copy">
          <div className="adv-kicker"><Icon name="gift" size={13} /> TCG Life · Christmas event</div>
          <h1>Advent Calendar</h1>
          <p className="adv-lead">{lead}</p>
        </div>
        <div className="adv-progress" aria-label={`${data.opened} of ${DOOR_COUNT} doors opened`}>
          <span className="adv-progress-label">Doors opened</span>
          <strong>{data.opened}<span> / {DOOR_COUNT}</span></strong>
          <div className="adv-progress-bar" aria-hidden>
            <span style={{ width: `${(data.opened / DOOR_COUNT) * 100}%` }} />
          </div>
          <span className="adv-progress-note">
            {remaining === 0 ? 'Every door is open.' : `${remaining} door${remaining === 1 ? '' : 's'} still closed`}
          </span>
        </div>
      </header>

      {lastAward && (
        <div className="adv-reveal" role="status">
          <span className="adv-reveal-icon" aria-hidden>
            <Icon name={AWARD_ICON[lastAward.award.kind]} size={22} />
          </span>
          <div className="adv-reveal-copy">
            <span className="adv-reveal-kicker">Door {lastAward.door} opened</span>
            <strong>{lastAward.award.label}</strong>
            <span className="adv-reveal-note">{awardNote(lastAward.award)}</span>
          </div>
          <button type="button" className="adv-reveal-close" onClick={() => setLastAward(null)} aria-label="Dismiss reward">
            <Icon name="x" size={15} />
          </button>
        </div>
      )}

      {actionError && (
        <div className="adv-error" role="alert">
          <Icon name="alert-circle" size={15} />
          <span>{actionError}</span>
        </div>
      )}

      <div className="adv-toolbar">
        <span className="adv-countdown">
          <Icon name="calendar" size={14} />
          {countdownNote}
        </span>
        {readyDoors.length > 1 && (
          <Button
            variant="primary"
            size="sm"
            icon="gift"
            disabled={busy}
            onClick={() => void openAll()}
          >
            {openingAll ? 'Opening…' : `Open ${readyDoors.length} ready doors`}
          </Button>
        )}
      </div>

      <div className="adv-grid" role="list" aria-label="Advent Calendar doors">
        {data.doors.map((door) => {
          const claimed = door.claimed && door.award
          const title = claimed
            ? `Door ${door.door}: ${door.award!.label}`
            : door.unlocked
              ? `Open door ${door.door}`
              : `Door ${door.door} opens on December ${door.door}`
          return (
            <button
              key={door.door}
              type="button"
              role="listitem"
              className={doorClass(door, busyDoor)}
              disabled={!door.unlocked || door.claimed || busy}
              onClick={() => void openDoor(door.door)}
              title={title}
              aria-label={title}
            >
              <span className="adv-door-top">
                <span className="adv-door-no">{pad2(door.door)}</span>
                <span className="adv-door-mark" aria-hidden>
                  {claimed
                    ? <Icon name="check-circle" size={16} />
                    : door.unlocked
                      ? <Icon name="gift" size={16} />
                      : <Icon name="lock" size={14} />}
                </span>
              </span>
              <span className="adv-door-state">
                {claimed
                  ? shortAward(door.award!)
                  : busyDoor === door.door
                    ? 'Opening…'
                    : door.unlocked
                      ? 'Open'
                      : 'Locked'}
              </span>
              {door.door === 24 && <span className="adv-door-ribbon">Grand</span>}
            </button>
          )
        })}
      </div>

      <p className="adv-foot">
        <Icon name="info" size={14} />
        <span>
          Doors unlock on the real-world day. Cash goes to your balance; cards go to Collection → Cards; booster packs,
          Elite Trainer Boxes and boxes go to Collection → Inventory → Sealed. Each door pays once per calendar year on this save.
        </span>
      </p>
    </div>
  )
}
