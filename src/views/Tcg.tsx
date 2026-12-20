import { useEffect, useState } from 'react'
import { tcgHeading } from '../route-meta'
import { Tabs } from '../ui/components'
import { Icon } from '../ui/icons'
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

const TCG_TABS: { id: TcgTab; label: string; icon: 'swords' | 'target' | 'trophy'; title: string }[] = [
  { id: 'battle', label: 'Battle', icon: 'swords', title: 'Build a deck and play casual or ranked TCG battles' },
  { id: 'events', label: 'Events', icon: 'target', title: 'Weekly TCG event duels with special rewards' },
  { id: 'tournament', label: 'Tournament', icon: 'trophy', title: 'Single-elimination TCG bracket with a locked deck and round timer' },
]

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
      <header className="tcg-hero">
        <span className="tcg-hero-mark" aria-hidden><Icon name="swords" size={25} /></span>
        <div className="tcg-hero-main">
          <div className="tcg-kicker"><Icon name="gamepad" size={13} /> Play · Trading Card Game</div>
          <h1>{tcgHeading(tab)}</h1>
          <p>
            Build a 60-card deck from the cards you own or use the free Starter Loaner Deck and play the Trading
            Card Game — Active Spot, Bench, Prizes, evolution, Trainers, abilities, Special Energy and Special
            Conditions. Cards whose effects are not yet handled by the battle engine are marked as not supported.
            Casual, ranked, weekly events and tournament play all live here.
          </p>
        </div>
        <div className="tcg-hero-side" aria-label="TCG highlights">
          <span className="tcg-chip"><Icon name="book" size={14} /> Full rules</span>
          <span className="tcg-chip"><Icon name="layers" size={14} /> Starter loaner</span>
          <span className="tcg-chip"><Icon name="trophy" size={14} /> Weekly events</span>
        </div>
      </header>

      <div className="tcg-mode-bar">
        <span className="tcg-mode-mark">
          <Icon name="swords" size={15} />
          <span>Arena</span>
        </span>
        <Tabs<TcgTab>
          items={TCG_TABS}
          value={tab}
          onChange={pickTab}
          ariaLabel="TCG modes"
          className="tcg-mode-tabs"
        />
      </div>

      {tab === 'tournament' ? <TcgTournamentTab /> : tab === 'events' ? <TcgEventsTab /> : <TcgBattleTab />}
    </div>
  )
}
