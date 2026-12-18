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
import { EmptyState, LoadFailure, fmtUsd } from '../components'
import { useStore } from '../store'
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

function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function TournamentResult({ last }: { last: TcgTournamentLast }) {
  const won = last.status === 'won'
  return (
    <div className={`panel tcg-tournament-result${won ? ' win' : ''}`}>
      <div className="home-sec-head">
        <b className="small">
          {won ? '🏆 Champion — ' : last.status === 'abandoned' ? 'Withdrew — ' : 'Eliminated — '}
          {last.title}
        </b>
        <span className="faint small">{last.size} players · locked deck {last.deckName}</span>
      </div>
      <div className="small">
        {won
          ? `Prize: 1× ${last.prizeName} added to sealed stock.`
          : last.status === 'abandoned'
            ? 'Entry fee forfeited.'
            : `Knocked out in the ${last.roundLabel}.`}
      </div>
    </div>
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
  const nameOf = (id: string | null) => {
    if (!id) return '—'
    if (id === '__you__') return 'You'
    const opponent = opponents.find((entry) => entry.id === id)
    return opponent ? `${opponent.avatar} ${opponent.name}` : id
  }
  return (
    <div className="tcg-bracket">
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
                        <span>{won ? '✓ ' : ''}{nameOf(id)}</span>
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
  return (
    <div className="panel tcg-tournament-active">
      <div className="home-sec-head">
        <b className="small">🏆 {status.title}</b>
        <span className="faint small">
          {status.size} players · {fmtUsd(status.entry)} entry · 1× {status.prizeName} prize
        </span>
      </div>
      <div className="tcg-tournament-facts">
        <div><span className="faint small">Round</span><b>{status.roundLabel}</b></div>
        <div><span className="faint small">Locked deck</span><b>{status.deckName}</b></div>
        <div><span className="faint small">Round timer</span><b>{remainingMs != null ? fmtCountdown(remainingMs) : '—'}</b></div>
        <div>
          <span className="faint small">Next opponent</span>
          <b>{status.nextOpponent ? `${status.nextOpponent.avatar} ${status.nextOpponent.name}` : '—'}</b>
        </div>
      </div>
      <div className="small" style={{ marginTop: 8 }}>
        {expired
          ? 'The round timer expired. The bracket will close this round as a loss.'
          : status.nextOpponent
            ? 'Your deck is locked for the whole bracket. Win this round to advance.'
            : 'No match is ready in this round.'}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <button
          className="primary small"
          disabled={busy || !status.nextOpponent || expired}
          onClick={onPlay}
        >
          {busy ? 'Starting…' : `Play ${status.roundLabel}`}
        </button>
        <button className="small ghost" disabled={busy} onClick={onAbandon}>Withdraw</button>
      </div>
      <TcgBracketView bracket={status.bracket} opponents={status.opponents} roundLabels={status.rounds} />
    </div>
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
    <div className="panel tcg-tournament-lobby">
      <div className="home-sec-head">
        <b className="small">🏆 TCG tournaments</b>
        <span className="faint small">Single elimination · locked deck · 30-minute round timer</span>
      </div>
      <div className="small">
        Choose a legal saved deck. The deck is locked when you enter and cannot change during the bracket.
        Entry is paid in cash; the prize is an existing Pack Shop product added to sealed stock. No exclusive cards.
      </div>
      <div className="tcg-tournament-decks">
        <b className="small">Locked deck</b>
        {legalDecks.length === 0 ? (
          <EmptyState
            icon="🗂"
            text="No legal saved deck"
            sub="Build a legal 60-card deck on the TCG Battle tab before you enter a tournament."
            action={{ label: 'Open TCG Battle', onClick: () => { window.location.hash = '#/tcg' } }}
          />
        ) : (
          <div className="stack" style={{ marginTop: 6 }}>
            {legalDecks.map((deck) => (
              <div
                key={deck.id}
                className={`tcg-deck-row${selectedDeckId === deck.id ? ' on' : ''}`}
                onClick={() => onSelectDeck(deck.id)}
              >
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="small">
                    <b>{deck.name}</b> <span className="badge">{deck.format}</span>{' '}
                    <span className="faint">{deck.cards.length} / 60</span>
                  </div>
                  <div className="small" style={{ color: 'var(--green)' }}>✓ Legal — ready to lock</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="tcg-tournament-formats">
        {status.formats.map((format) => (
          <div className="panel tcg-tournament-format" key={format.size}>
            <div className="home-sec-head">
              <b className="small">{format.title}</b>
              <span className="badge">{format.size} players</span>
            </div>
            <div className="small">{format.rounds.join(' → ')}</div>
            <div className="small">Entry {fmtUsd(format.entry)} · Prize 1× {format.prizeName}</div>
            <div className="faint small">
              {format.windowOpen
                ? `${format.windowLabel} window is open now.`
                : `${format.windowLabel} window is closed — check the Calendar.`}
            </div>
            <button
              className="primary small"
              disabled={busy || !format.windowOpen || legalDecks.length === 0 || !selectedDeckId}
              onClick={() => onJoin(format.size)}
            >
              {format.windowOpen ? `Enter ${format.title}` : `${format.title} window closed`}
            </button>
          </div>
        ))}
      </div>
    </div>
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
      <LoadFailure
        what="TCG tournaments"
        sub="The local server did not answer. No entry was paid."
        onRetry={() => { setLoadState('loading'); load() }}
      />
    )
  }
  if (loadState === 'loading' || !status || !decks) {
    return (
      <EmptyState
        icon="🏆"
        text="Opening TCG tournaments…"
        sub="Reading the bracket windows, saved decks and your last result."
      />
    )
  }

  if (battle && battle.mode === 'tournament') {
    if (!status.active && !battle.finished) {
      return (
        <div className="tcg-hub">
          <div className="panel">
            <div className="home-sec-head"><b className="small">⏱ Round timer expired</b></div>
            <div className="small">This tournament round is no longer active. Close the battle to return to the bracket.</div>
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <button className="small primary" disabled={busy} onClick={clearBattle}>Back to bracket</button>
            </div>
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
        <div className="panel">
          <div className="home-sec-head"><b className="small">⚔️ Another TCG battle is active</b></div>
          <div className="small">
            Finish or clear your current {battle.mode} TCG battle before you enter a tournament.
          </div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="small primary" onClick={() => { window.location.hash = '#/tcg' }}>
              Open TCG Battle →
            </button>
          </div>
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
