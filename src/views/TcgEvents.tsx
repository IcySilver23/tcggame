import { useCallback, useEffect, useState } from 'react'
import {
  api,
  type TcgBattleAction,
  type TcgBattleView,
  type TcgDecksResponse,
  type TcgEventInfo,
  type TcgEventStatus,
} from '../api'
import { LoadFailure } from '../components'
import { useStore } from '../store'
import { Button, EmptyState as UiEmpty } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { BattleBoard } from './TcgBattle'

// ---------------------------------------------------------------------------
// Weekly TCG events — three free event duels against existing AI decks.
//
// Each event clears once per UTC week and grants cash or an existing Pack Shop
// product added to sealed stock. The event battle uses the shared BattleBoard.
// ---------------------------------------------------------------------------

// Opponent tiers carry an id; render a typed icon instead of the server's
// avatar emoji so the lobby stays consistent with the icon set.
const OPPONENT_ICON: Record<string, IconName> = {
  rookie: 'user',
  veteran: 'academy',
  champion: 'crown',
  ace: 'star',
  scout: 'search',
  rival: 'user',
  master: 'trophy',
}
const opponentIcon = (id?: string | null): IconName => OPPONENT_ICON[id ?? ''] ?? 'bot'

function fmtReset(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const d = Math.floor(total / 86400)
  const h = Math.floor((total % 86400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  if (d > 0) return `${d}d ${h}h ${m}m`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m ${total % 60}s`
}

function EventCard({
  event,
  busy,
  canPlay,
  onStart,
}: {
  event: TcgEventInfo
  busy: boolean
  canPlay: boolean
  onStart: () => void
}) {
  return (
    <article className={`panel tcg-event-card${event.cleared ? ' cleared' : ''}`}>
      <div className="tcg-event-card-head">
        <span className="tcg-event-mark" aria-hidden>
          <Icon name={event.cleared ? 'circle-check' : 'target'} size={17} />
        </span>
        <h2 className="tcg-event-title">{event.title}</h2>
        <span className={`badge${event.cleared ? '' : ' live'}`}>
          {event.cleared ? 'Cleared this week' : 'Reward available'}
        </span>
      </div>
      <p className="tcg-event-blurb">{event.blurb}</p>
      <div className="tcg-event-meta">
        <div>
          <span className="tcg-meta-label"><Icon name="user" size={12} /> Opponent</span>
          <b>
            <span className="tcg-avatar" aria-hidden><Icon name={opponentIcon(event.opponent.id)} size={13} /></span>
            {event.opponent.name}
          </b>
        </div>
        <div>
          <span className="tcg-meta-label"><Icon name={event.reward.kind === 'cash' ? 'banknote' : 'package'} size={12} /> Reward</span>
          <b>{event.reward.label}</b>
        </div>
        <div>
          <span className="tcg-meta-label"><Icon name={event.cleared ? 'circle-check' : 'timer'} size={12} /> Status</span>
          <b>{event.cleared ? `Cleared ${event.clearedAt ? new Date(event.clearedAt).toLocaleDateString() : 'this week'}` : 'One win this week'}</b>
        </div>
      </div>
      <div className="tcg-event-card-foot">
        <Button
          variant="primary"
          size="sm"
          icon={event.cleared ? 'check' : 'swords'}
          disabled={busy || !canPlay || event.cleared}
          onClick={onStart}
        >
          {event.cleared ? 'Cleared' : busy ? 'Starting…' : `Duel ${event.opponent.name}`}
        </Button>
      </div>
    </article>
  )
}

export function TcgEventsTab() {
  const { toast, refreshState } = useStore()
  const [status, setStatus] = useState<TcgEventStatus | null>(null)
  const [decks, setDecks] = useState<TcgDecksResponse | null>(null)
  const [battle, setBattle] = useState<TcgBattleView | null>(null)
  const [selectedDeckId, setSelectedDeckId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [now, setNow] = useState(Date.now())
  const [clockOffset, setClockOffset] = useState(0)

  const load = useCallback(async () => {
    try {
      const [nextStatus, nextDecks, active] = await Promise.all([
        api.tcgEvents(),
        api.tcgDecks(),
        api.tcgActiveBattle(),
      ])
      setStatus(nextStatus)
      setDecks(nextDecks)
      setBattle(active.battle)
      setClockOffset(Date.parse(nextStatus.serverNow) - Date.now())
      setSelectedDeckId((cur) => cur ?? nextDecks.decks.find((deck) => deck.validation?.ok)?.id ?? nextDecks.decks[0]?.id ?? null)
      setLoadState('ready')
    } catch {
      setLoadState('error')
    }
  }, [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const remainingMs = status ? Math.max(0, Date.parse(status.weekEnd) - (now + clockOffset)) : 0

  const startEvent = async (eventId: string) => {
    if (!selectedDeckId) {
      toast('Choose a legal saved deck first.', 'bad')
      return
    }
    setBusy(true)
    try {
      const res = await api.tcgEventStart(selectedDeckId, eventId)
      if (res.ok) {
        setBattle(res.battle)
        await load()
      } else {
        toast(res.error, 'bad')
        await load()
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not start the event duel.', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const applyBattle = useCallback((next: TcgBattleView) => {
    setBattle(next)
    if (next.finished) {
      void load()
      refreshState()
    }
  }, [load, refreshState])

  const act = async (action: TcgBattleAction) => {
    if (!battle || busy) return
    setBusy(true)
    try {
      const res = await api.tcgBattleAction(action)
      if (res.ok) {
        applyBattle(res.battle)
        if (res.battle.finished) {
          await load()
          refreshState()
        }
      } else {
        toast(res.error, 'bad')
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Battle action failed.', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const clearBattle = async () => {
    if (battle && !battle.finished && !window.confirm('Leave this event duel? It will not be saved and you can retry this week.')) return
    setBusy(true)
    try {
      await api.tcgClearBattle()
      setBattle(null)
      refreshState()
      await load()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not close the battle.', 'bad')
    } finally {
      setBusy(false)
    }
  }

  if (loadState === 'error') {
    return (
      <div className="tcg-hub tcg-state-wrap">
        <LoadFailure
          what="weekly TCG events"
          sub="The local server did not answer. No event duel was started."
          onRetry={() => { setLoadState('loading'); load() }}
        />
      </div>
    )
  }
  if (loadState === 'loading' || !status || !decks) {
    return (
      <div className="tcg-hub tcg-state-wrap">
        <UiEmpty
          icon="target"
          title="Opening weekly TCG events…"
          text="Reading this week's challenges, rewards and saved decks."
        />
      </div>
    )
  }

  if (battle && battle.mode === 'event') {
    return (
      <div className="tcg-hub">
        <BattleBoard
          battle={battle}
          busy={busy}
          onAction={act}
          onBattleUpdate={applyBattle}
          onClear={clearBattle}
          clearLabel="Back to events"
        />
      </div>
    )
  }

  if (battle) {
    const openHash = battle.mode === 'tournament' ? '#/tcg/tournament' : '#/tcg'
    const openLabel = battle.mode === 'tournament' ? 'Open TCG Tournament' : 'Open TCG Battle'
    return (
      <div className="tcg-hub">
        <div className="panel tcg-notice">
          <span className="tcg-notice-mark" aria-hidden><Icon name="swords" size={18} /></span>
          <div className="tcg-notice-main">
            <b>Another TCG battle is active</b>
            <div className="small">
              Finish or clear your current {battle.mode} TCG battle before you start a weekly event duel.
            </div>
          </div>
          <Button
            variant="primary"
            size="sm"
            iconRight="arrow-right"
            onClick={() => { window.location.hash = openHash }}
          >
            {openLabel}
          </Button>
        </div>
      </div>
    )
  }

  const legalDecks = decks.decks.filter((deck) => deck.validation?.ok)

  return (
    <div className="tcg-hub">
      <section className="panel tcg-event-head" aria-label="Weekly TCG events">
        <div className="tcg-panel-head">
          <div className="tcg-panel-title">
            <span className="tcg-panel-mark" aria-hidden><Icon name="target" size={19} /></span>
            <div>
              <div className="tcg-kicker">Weekly duels</div>
              <h2>Weekly TCG events</h2>
            </div>
          </div>
          <span className="tcg-reset-chip">
            <Icon name="timer" size={14} />
            <span>Resets Monday 00:00 UTC · <b>{fmtReset(remainingMs)} left</b></span>
          </span>
        </div>
        <p className="tcg-panel-copy">
          Three free event duels each week, one win per event. Rewards are cash or existing Pack Shop products added
          to sealed stock — no exclusive cards. Each event resets every Monday 00:00 UTC.
        </p>
        <div className="tcg-tournament-decks">
          <div className="tcg-subhead"><Icon name="layers" size={15} /> Your deck</div>
          {legalDecks.length === 0 ? (
            <UiEmpty
              icon="library"
              title="No legal saved deck"
              text="Build a legal 60-card deck on the TCG Battle tab before you enter an event duel."
              action={
                <Button variant="primary" size="sm" icon="swords" onClick={() => { window.location.hash = '#/tcg' }}>
                  Open TCG Battle
                </Button>
              }
            />
          ) : (
            <div className="tcg-deck-choices" role="group" aria-label="Saved decks">
              {legalDecks.map((deck) => (
                <button
                  type="button"
                  key={deck.id}
                  className={`tcg-deck-row${selectedDeckId === deck.id ? ' on' : ''}`}
                  aria-pressed={selectedDeckId === deck.id}
                  onClick={() => setSelectedDeckId(deck.id)}
                >
                  <span className="tcg-deck-icon" aria-hidden>
                    <Icon name={selectedDeckId === deck.id ? 'circle-check' : 'layers'} size={17} />
                  </span>
                  <span className="tcg-deck-info">
                    <span className="tcg-deck-name">
                      <b>{deck.name}</b> <span className="badge">{deck.format}</span>{' '}
                      <span className="faint small">{deck.cards.length} / 60</span>
                    </span>
                    <span className="tcg-deck-note"><Icon name="circle-check" size={13} /> Legal — ready for an event duel</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="tcg-event-grid">
        {status.events.map((event) => (
          <EventCard
            key={event.id}
            event={event}
            busy={busy}
            canPlay={Boolean(selectedDeckId && legalDecks.length > 0)}
            onStart={() => startEvent(event.id)}
          />
        ))}
      </div>
    </div>
  )
}
