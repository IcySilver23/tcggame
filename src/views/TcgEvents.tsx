import { useCallback, useEffect, useState } from 'react'
import {
  api,
  type TcgBattleAction,
  type TcgBattleView,
  type TcgDecksResponse,
  type TcgEventInfo,
  type TcgEventStatus,
} from '../api'
import { EmptyState, LoadFailure } from '../components'
import { useStore } from '../store'
import { BattleBoard } from './TcgBattle'

// ---------------------------------------------------------------------------
// Weekly TCG events — three free event duels against existing AI decks.
//
// Each event clears once per UTC week and grants cash or an existing Pack Shop
// product added to sealed stock. The event battle uses the shared BattleBoard.
// ---------------------------------------------------------------------------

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
    <div className={`panel tcg-event-card${event.cleared ? ' cleared' : ''}`}>
      <div className="home-sec-head">
        <b className="small">🎯 {event.title}</b>
        <span className={`badge${event.cleared ? '' : ' live'}`}>
          {event.cleared ? 'Cleared this week' : 'Reward available'}
        </span>
      </div>
      <div className="small">{event.blurb}</div>
      <div className="tcg-event-meta">
        <div>
          <span className="faint small">Opponent</span>
          <b>{event.opponent.avatar} {event.opponent.name}</b>
        </div>
        <div>
          <span className="faint small">Reward</span>
          <b>{event.reward.label}</b>
        </div>
        <div>
          <span className="faint small">Status</span>
          <b>{event.cleared ? `Cleared ${event.clearedAt ? new Date(event.clearedAt).toLocaleDateString() : 'this week'}` : 'One win this week'}</b>
        </div>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <button
          className="primary small"
          disabled={busy || !canPlay || event.cleared}
          onClick={onStart}
        >
          {event.cleared ? 'Cleared ✓' : busy ? 'Starting…' : `Duel ${event.opponent.name}`}
        </button>
      </div>
    </div>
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
      <LoadFailure
        what="weekly TCG events"
        sub="The local server did not answer. No event duel was started."
        onRetry={() => { setLoadState('loading'); load() }}
      />
    )
  }
  if (loadState === 'loading' || !status || !decks) {
    return (
      <EmptyState
        icon="🎯"
        text="Opening weekly TCG events…"
        sub="Reading this week's challenges, rewards and saved decks."
      />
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
    const openLabel = battle.mode === 'tournament' ? 'Open TCG Tournament →' : 'Open TCG Battle →'
    return (
      <div className="tcg-hub">
        <div className="panel">
          <div className="home-sec-head"><b className="small">⚔️ Another TCG battle is active</b></div>
          <div className="small">
            Finish or clear your current {battle.mode} TCG battle before you start a weekly event duel.
          </div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="small primary" onClick={() => { window.location.hash = openHash }}>{openLabel}</button>
          </div>
        </div>
      </div>
    )
  }

  const legalDecks = decks.decks.filter((deck) => deck.validation?.ok)

  return (
    <div className="tcg-hub">
      <div className="panel tcg-event-head">
        <div className="home-sec-head">
          <b className="small">🎯 Weekly TCG events</b>
          <span className="faint small">Resets Monday 00:00 UTC · {fmtReset(remainingMs)} left</span>
        </div>
        <div className="small">
          Three free event duels each week, one win per event. Rewards are cash or existing Pack Shop products added
          to sealed stock — no exclusive cards. Each event resets every Monday 00:00 UTC.
        </div>
        <div className="tcg-tournament-decks">
          <b className="small">Your deck</b>
          {legalDecks.length === 0 ? (
            <EmptyState
              icon="🗂"
              text="No legal saved deck"
              sub="Build a legal 60-card deck on the TCG Battle tab before you enter an event duel."
              action={{ label: 'Open TCG Battle', onClick: () => { window.location.hash = '#/tcg' } }}
            />
          ) : (
            <div className="stack" style={{ marginTop: 6 }}>
              {legalDecks.map((deck) => (
                <div
                  key={deck.id}
                  className={`tcg-deck-row${selectedDeckId === deck.id ? ' on' : ''}`}
                  onClick={() => setSelectedDeckId(deck.id)}
                >
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="small">
                      <b>{deck.name}</b> <span className="badge">{deck.format}</span>{' '}
                      <span className="faint">{deck.cards.length} / 60</span>
                    </div>
                    <div className="small" style={{ color: 'var(--green)' }}>✓ Legal — ready for an event duel</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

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
