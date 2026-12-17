import { useEffect, useState } from 'react'
import { TcgBattleTab } from './TcgBattle'
import { TcgTournamentTab } from './TcgTournament'

// ---------------------------------------------------------------------------
// TCG — its own top-level screen, separate from Pack Battles.
//
// Battle mode holds the deck builder, casual/ranked battles and the ranked
// ladder. Tournament mode holds the TCG bracket. Both share the same
// full-rules battle board.
// ---------------------------------------------------------------------------

export function TcgView({ initialTab }: { initialTab?: 'battle' | 'tournament' } = {}) {
  const [tab, setTab] = useState<'battle' | 'tournament'>(initialTab ?? 'battle')

  useEffect(() => {
    if (initialTab) setTab(initialTab)
  }, [initialTab])

  const pickTab = (next: 'battle' | 'tournament') => {
    setTab(next)
    const hash = next === 'tournament' ? '#/tcg/tournament' : '#/tcg'
    if (window.location.hash !== hash) window.location.hash = hash
  }

  return (
    <div className="tcg-screen">
      <div className="page-head desk">
        <div className="ph-id">
          <span className="ph-mark" aria-hidden>🃏</span>
          <div style={{ minWidth: 0 }}>
            <h1>TCG</h1>
            <div className="sub">
              Build a 60-card deck from the cards you own and play the full Trading Card Game — Active Spot,
              Bench, Prizes, evolution, Trainers, abilities and Special Conditions. Casual, ranked and
              tournament play all live here.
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
          aria-selected={tab === 'tournament'}
          className={`seg-item${tab === 'tournament' ? ' on' : ''}`}
          title="Single-elimination TCG bracket with a locked deck and round timer"
          onClick={() => pickTab('tournament')}
        >
          🏆 Tournament
        </button>
      </div>

      {tab === 'tournament' ? <TcgTournamentTab /> : <TcgBattleTab />}
    </div>
  )
}
