import { useEffect, useState } from 'react'
import { TcgBattleTab } from './TcgBattle'
import { TcgEventsTab } from './TcgEvents'
import { TcgTournamentTab } from './TcgTournament'

// ---------------------------------------------------------------------------
// TCG — its own top-level screen, separate from Pack Battles.
//
// Battle mode holds the deck builder, casual/ranked battles and the ranked
// ladder. Events mode holds the weekly event duels. Tournament mode holds the
// TCG bracket. All three share the same full-rules battle board.
// ---------------------------------------------------------------------------

type TcgTab = 'battle' | 'events' | 'tournament'

const TAB_HASH: Record<TcgTab, string> = {
  battle: '#/tcg',
  events: '#/tcg/events',
  tournament: '#/tcg/tournament',
}

export function TcgView({ initialTab }: { initialTab?: TcgTab } = {}) {
  const [tab, setTab] = useState<TcgTab>(initialTab ?? 'battle')

  useEffect(() => {
    if (initialTab) setTab(initialTab)
  }, [initialTab])

  const pickTab = (next: TcgTab) => {
    setTab(next)
    if (window.location.hash !== TAB_HASH[next]) window.location.hash = TAB_HASH[next]
  }

  return (
    <div className="tcg-screen">
      <div className="page-head desk">
        <div className="ph-id">
          <span className="ph-mark" aria-hidden>🃏</span>
          <div style={{ minWidth: 0 }}>
            <h1>TCG</h1>
            <div className="sub">
              Build a 60-card deck from the cards you own or use the free Starter Loaner Deck and play the Trading
              Card Game — Active Spot, Bench, Prizes, evolution, Trainers, abilities, Special Energy and Special
              Conditions. Cards whose effects are not yet handled by the battle engine are marked as not supported.
              Casual, ranked, weekly events and tournament play all live here.
            </div>
          </div>
        </div>
      </div>

      <div className="seg-bar" role="tablist" aria-label="TCG modes">
        <button
          role="tab"
          aria-selected={tab === 'battle'}
          className={`seg-item${tab === 'battle' ? ' on' : ''}`}
          title="Build a deck and play casual or ranked TCG battles"
          onClick={() => pickTab('battle')}
        >
          ⚔️ Battle
        </button>
        <button
          role="tab"
          aria-selected={tab === 'events'}
          className={`seg-item${tab === 'events' ? ' on' : ''}`}
          title="Weekly TCG event duels with special rewards"
          onClick={() => pickTab('events')}
        >
          🎯 Events
        </button>
        <button
          role="tab"
          aria-selected={tab === 'tournament'}
          className={`seg-item${tab === 'tournament' ? ' on' : ''}`}
          title="Single-elimination TCG bracket with a locked deck and round timer"
          onClick={() => pickTab('tournament')}
        >
          🏆 Tournament
        </button>
      </div>

      {tab === 'tournament' ? <TcgTournamentTab /> : tab === 'events' ? <TcgEventsTab /> : <TcgBattleTab />}
    </div>
  )
}
