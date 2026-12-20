import { useCallback, useEffect, useState } from 'react'
import {
  api,
  type TcgBattleAction,
  type TcgBattleView,
  type TcgDecksResponse,
  type TcgTournamentBracket,
  type TcgTournamentLast,
  type TcgTournamentOpponent,
  type TcgTournamentStatus,
} from '../api'
import { LoadFailure, fmtUsd } from '../components'
import { useStore } from '../store'
import { Button, EmptyState as UiEmpty } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { BattleBoard } from './TcgBattle'

// ---------------------------------------------------------------------------
// TCG Tournament — the card-battle bracket tab inside the TCG screen.
//
// Separate from the pack-rip tournament tab: this bracket locks a saved deck,
// runs single-elimination rounds against AI opponents, enforces a 30-minute
// round timer, and pays an existing Pack Shop product into sealed stock.
// ---------------------------------------------------------------------------

type ActiveStatus = Extract<TcgTournamentStatus, { active: true }>
type InactiveStatus = Extract<TcgTournamentStatus, { active: false }>

// Opponent rows carry an id; render a typed icon instead of the server's
// avatar emoji so the bracket stays consistent with the icon set.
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

function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function TournamentResult({ last }: { last: TcgTournamentLast }) {
  const won = last.status === 'won'
  const label = won ? 'Champion' : last.status === 'abandoned' ? 'Withdrew' : 'Eliminated'
  return (
    <section className={`panel tcg-tournament-result${won ? ' win' : ''}`} aria-label="Last tournament result">
      <div className="tcg-result-head">
        <span className="tcg-result-mark" aria-hidden>
          <Icon name={won ? 'trophy' : last.status === 'abandoned' ? 'undo' : 'alert-circle'} size={21} />
        </span>
        <div className="tcg-result-title-wrap">
          <div className="tcg-kicker">{label}</div>
          <h2 className="tcg-result-title">{last.title}</h2>
        </div>
        <span className="tcg-result-meta">{last.size} players · locked deck {last.deckName}</span>
      </div>
      <p className="tcg-result-copy">
        {won
          ? `Prize: 1× ${last.prizeName} added to sealed stock.`
          : last.status === 'abandoned'
            ? 'Entry fee forfeited.'
            : `Knocked out in the ${last.roundLabel}.`}
      </p>
    </section>
  )
}

function TcgBracketView({
  bracket,
  opponents,
  roundLabels,
}: {
  bracket: TcgTournamentBracket
  opponents: TcgTournamentOpponent[]
  roundLabels: string[]
}) {
  const renderName = (id: string | null) => {
    if (!id) return <span className="tcg-bracket-empty">—</span>
    if (id === '__you__') {
      return <span className="tcg-bracket-opp is-you"><Icon name="user" size={12} /> You</span>
    }
    const opponent = opponents.find((entry) => entry.id === id)
    if (!opponent) return <span className="tcg-bracket-opp">{id}</span>
    return (
      <span className="tcg-bracket-opp">
        <span className="tcg-mini-avatar" aria-hidden><Icon name={opponentIcon(opponent.id)} size={12} /></span>
        {opponent.name}
      </span>
    )
  }
  return (
    <div className="tcg-bracket" role="group" aria-label="Tournament bracket">
      {bracket.map((round, ri) => (
        <div className="tcg-bracket-round" key={ri}>
          <div className="tcg-bracket-round-name">
            {roundLabels[ri] ?? (ri === bracket.length - 1 ? 'Final' : `Round ${ri + 1}`)}
          </div>
          <div className="tcg-bracket-slots">
            {round.map((slot, si) => {
              const live = (slot.a === '__you__' || slot.b === '__you__') && !slot.winner
              return (
                <div className={`tcg-bracket-slot${live ? ' live' : ''}`} key={si}>
                  {(['a', 'b'] as const).map((side) => {
                    const id = slot[side]
                    const won = slot.winner === id && id != null
                    const out = slot.winner != null && slot.winner !== id
                    return (
                      <div className={`tcg-bracket-line${won ? ' won' : ''}${out ? ' out' : ''}`} key={side}>
                        <span className="tcg-bracket-name">
                          {won && <Icon name="check" size={12} className="tcg-bracket-check" />}
                          {renderName(id)}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

function ActiveTournament({
  status,
  remainingMs,
  busy,
  onPlay,
  onAbandon,
}: {
  status: ActiveStatus
  remainingMs: number | null
  busy: boolean
  onPlay: () => void
  onAbandon: () => void
}) {
  const expired = remainingMs === 0
  const urgent = !expired && remainingMs != null && remainingMs <= 5 * 60_000
  return (
    <section className={`panel tcg-tournament-active${expired ? ' is-expired' : ''}`} aria-label="Active tournament">
      <div className="tcg-panel-head">
        <div className="tcg-panel-title">
          <span className="tcg-panel-mark" aria-hidden><Icon name="trophy" size={19} /></span>
          <div>
            <div className="tcg-kicker">Bracket in progress</div>
            <h2>{status.title}</h2>
          </div>
        </div>
        <div className="tcg-head-facts">
          <span><Icon name="users" size={13} /> {status.size} players</span>
          <span><Icon name="banknote" size={13} /> {fmtUsd(status.entry)} entry</span>
          <span><Icon name="gift" size={13} /> 1× {status.prizeName}</span>
        </div>
      </div>
      <div className="tcg-tournament-facts">
        <div><span><Icon name="swords" size={12} /> Round</span><b>{status.roundLabel}</b></div>
        <div><span><Icon name="lock" size={12} /> Locked deck</span><b>{status.deckName}</b></div>
        <div className={expired ? 'is-expired' : urgent ? 'is-urgent' : ''}>
          <span><Icon name="timer" size={12} /> Round timer</span>
          <b>{remainingMs != null ? fmtCountdown(remainingMs) : '—'}</b>
        </div>
        <div>
          <span><Icon name="target" size={12} /> Next opponent</span>
          <b>
            {status.nextOpponent ? (
              <>
                <span className="tcg-avatar" aria-hidden><Icon name={opponentIcon(status.nextOpponent.id)} size={13} /></span>
                {status.nextOpponent.name}
              </>
            ) : '—'}
          </b>
        </div>
      </div>
      <p className={`tcg-tournament-note${expired ? ' is-expired' : ''}`}>
        {expired
          ? 'The round timer expired. The bracket will close this round as a loss.'
          : status.nextOpponent
            ? 'Your deck is locked for the whole bracket. Win this round to advance.'
            : 'No match is ready in this round.'}
      </p>
      <div className="tcg-actions">
        <Button
          variant="primary"
          size="sm"
          icon="play"
          disabled={busy || !status.nextOpponent || expired}
          onClick={onPlay}
        >
          {busy ? 'Starting…' : `Play ${status.roundLabel}`}
        </Button>
        <Button variant="ghost" size="sm" icon="door" disabled={busy} onClick={onAbandon}>Withdraw</Button>
      </div>
      <TcgBracketView bracket={status.bracket} opponents={status.opponents} roundLabels={status.rounds} />
    </section>
  )
}

function TournamentLobby({
  status,
  decks,
  selectedDeckId,
  onSelectDeck,
  busy,
  onJoin,
}: {
  status: InactiveStatus
  decks: TcgDecksResponse
  selectedDeckId: number | null
  onSelectDeck: (id: number) => void
  busy: boolean
  onJoin: (size: number) => void
}) {
  const legalDecks = decks.decks.filter((deck) => deck.validation?.ok)
  return (
    <section className="panel tcg-tournament-lobby" aria-label="TCG tournaments">
      <div className="tcg-panel-head">
        <div className="tcg-panel-title">
          <span className="tcg-panel-mark" aria-hidden><Icon name="trophy" size={19} /></span>
          <div>
            <div className="tcg-kicker">Single elimination</div>
            <h2>TCG tournaments</h2>
          </div>
        </div>
        <div className="tcg-head-facts">
          <span><Icon name="lock" size={13} /> Locked deck</span>
          <span><Icon name="timer" size={13} /> 30-minute rounds</span>
        </div>
      </div>
      <p className="tcg-panel-copy">
        Choose a legal saved deck. The deck is locked when you enter and cannot change during the bracket.
        Entry is paid in cash; the prize is an existing Pack Shop product added to sealed stock. No exclusive cards.
      </p>
      <div className="tcg-tournament-decks">
        <div className="tcg-subhead"><Icon name="lock" size={15} /> Locked deck</div>
        {legalDecks.length === 0 ? (
          <UiEmpty
            icon="library"
            title="No legal saved deck"
            text="Build a legal 60-card deck on the TCG Battle tab before you enter a tournament."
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
                onClick={() => onSelectDeck(deck.id)}
              >
                <span className="tcg-deck-icon" aria-hidden>
                  <Icon name={selectedDeckId === deck.id ? 'circle-check' : 'layers'} size={17} />
                </span>
                <span className="tcg-deck-info">
                  <span className="tcg-deck-name">
                    <b>{deck.name}</b> <span className="badge">{deck.format}</span>{' '}
                    <span className="faint small">{deck.cards.length} / 60</span>
                  </span>
                  <span className="tcg-deck-note"><Icon name="circle-check" size={13} /> Legal — ready to lock</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="tcg-tournament-formats">
        {status.formats.map((format) => {
          const open = format.windowOpen
          return (
            <article key={format.size} className={`panel tcg-tournament-format${open ? ' is-open' : ' is-closed'}`}>
              <div className="tcg-format-head">
                <h3><Icon name="trophy" size={15} /> {format.title}</h3>
                <span className="badge">{format.size} players</span>
              </div>
              <div className="tcg-format-rounds">{format.rounds.join(' → ')}</div>
              <div className="tcg-format-meta">
                <span><Icon name="banknote" size={13} /> Entry {fmtUsd(format.entry)}</span>
                <span><Icon name="gift" size={13} /> Prize 1× {format.prizeName}</span>
              </div>
              <div className={`tcg-format-window${open ? ' is-open' : ''}`}>
                <Icon name={open ? 'circle-check' : 'lock'} size={13} />
                {open
                  ? `${format.windowLabel} window is open now.`
                  : `${format.windowLabel} window is closed — check the Calendar.`}
              </div>
              <Button
                variant="primary"
                size="sm"
                icon={open ? 'play' : 'lock'}
                disabled={busy || !format.windowOpen || legalDecks.length === 0 || !selectedDeckId}
                onClick={() => onJoin(format.size)}
              >
                {format.windowOpen ? `Enter ${format.title}` : `${format.title} window closed`}
              </Button>
            </article>
          )
        })}
      </div>
    </section>
  )
}

export function TcgTournamentTab() {
  const { toast, refreshState } = useStore()
  const [status, setStatus] = useState<TcgTournamentStatus | null>(null)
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
        api.tcgTournamentStatus(),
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

  const remainingMs =
    status?.active && status.roundDeadline
      ? Math.max(0, Date.parse(status.roundDeadline) - (now + clockOffset))
      : null
  const expired = Boolean(status?.active && remainingMs === 0)

  useEffect(() => {
    if (!status?.active || !expired) return
    const timer = setTimeout(() => { load() }, 800)
    return () => clearTimeout(timer)
  }, [status?.active, expired, load])

  const join = async (size: number) => {
    if (!selectedDeckId) {
      toast('Choose a legal saved deck first.', 'bad')
      return
    }
    setBusy(true)
    try {
      const res = await api.tcgTournamentJoin(size, selectedDeckId)
      if (res.ok) {
        toast(`Entered the ${res.title}. Deck locked.`, 'good')
        refreshState()
        await load()
      } else {
        toast(res.error, 'bad')
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not enter the tournament.', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const play = async () => {
    setBusy(true)
    try {
      const res = await api.tcgTournamentPlay()
      if (res.ok) {
        setBattle(res.battle)
        await load()
      } else {
        toast(res.error, 'bad')
        await load()
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not start the tournament battle.', 'bad')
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
    if (battle.mode === 'tournament' && !status?.active) {
      toast('This tournament round is no longer active.', 'bad')
      return
    }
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
    if (battle && !battle.finished && status?.active && !window.confirm('Concede this tournament round? You will be eliminated.')) return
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

  const abandon = async () => {
    if (!window.confirm('Withdraw from this tournament? The entry fee is forfeited.')) return
    setBusy(true)
    try {
      const res = await api.tcgTournamentAbandon()
      if (res.ok) {
        if (battle) await api.tcgClearBattle()
        setBattle(null)
        toast('You withdrew — entry forfeited.', 'bad')
        refreshState()
        await load()
      } else {
        toast(res.error, 'bad')
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not withdraw.', 'bad')
    } finally {
      setBusy(false)
    }
  }

  if (loadState === 'error') {
    return (
      <div className="tcg-hub tcg-state-wrap">
        <LoadFailure
          what="TCG tournaments"
          sub="The local server did not answer. No entry was paid."
          onRetry={() => { setLoadState('loading'); load() }}
        />
      </div>
    )
  }
  if (loadState === 'loading' || !status || !decks) {
    return (
      <div className="tcg-hub tcg-state-wrap">
        <UiEmpty
          icon="trophy"
          title="Opening TCG tournaments…"
          text="Reading the bracket windows, saved decks and your last result."
        />
      </div>
    )
  }

  if (battle && battle.mode === 'tournament') {
    if (!status.active && !battle.finished) {
      return (
        <div className="tcg-hub">
          <div className="panel tcg-notice is-warn">
            <span className="tcg-notice-mark" aria-hidden><Icon name="timer" size={18} /></span>
            <div className="tcg-notice-main">
              <b>Round timer expired</b>
              <div className="small">This tournament round is no longer active. Close the battle to return to the bracket.</div>
            </div>
            <Button variant="primary" size="sm" disabled={busy} onClick={clearBattle}>Back to bracket</Button>
          </div>
        </div>
      )
    }
    return (
      <div className="tcg-hub">
        <BattleBoard
          battle={battle}
          busy={busy}
          onAction={act}
          onBattleUpdate={applyBattle}
          onClear={clearBattle}
          clearLabel="Back to bracket"
        />
        {!status.active && status.last && <TournamentResult last={status.last} />}
      </div>
    )
  }

  if (battle && battle.mode !== 'tournament') {
    return (
      <div className="tcg-hub">
        <div className="panel tcg-notice">
          <span className="tcg-notice-mark" aria-hidden><Icon name="swords" size={18} /></span>
          <div className="tcg-notice-main">
            <b>Another TCG battle is active</b>
            <div className="small">
              Finish or clear your current {battle.mode} TCG battle before you enter a tournament.
            </div>
          </div>
          <Button
            variant="primary"
            size="sm"
            iconRight="arrow-right"
            onClick={() => { window.location.hash = '#/tcg' }}
          >
            Open TCG Battle
          </Button>
        </div>
      </div>
    )
  }

  if (status.active) {
    return (
      <div className="tcg-hub">
        <ActiveTournament
          status={status}
          remainingMs={remainingMs}
          busy={busy}
          onPlay={play}
          onAbandon={abandon}
        />
      </div>
    )
  }

  return (
    <div className="tcg-hub">
      {status.last && <TournamentResult last={status.last} />}
      <TournamentLobby
        status={status}
        decks={decks}
        selectedDeckId={selectedDeckId}
        onSelectDeck={setSelectedDeckId}
        busy={busy}
        onJoin={join}
      />
    </div>
  )
}
