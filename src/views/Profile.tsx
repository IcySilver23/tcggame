import { useStore, THEMES, type ThemeInfo } from '../store'
import { fmtUsd } from '../format'
import { Icon, type IconName } from '../ui/icons'
import { Badge, LoadingState, StatTile } from '../ui/components'

// ---------------------------------------------------------------------------
// Profile — primary destination for the collector's identity, shortcuts and
// appearance. It links to the existing system screens instead of duplicating
// them, and gives every theme a quick place to switch.
// ---------------------------------------------------------------------------

type Shortcut = {
  id: string
  label: string
  desc: string
  icon: IconName
  hash?: string
  badge?: number
  action?: 'whats-new'
}

function collectorTitle(netWorth: number, cards: number): string {
  if (netWorth >= 250_000) return 'TCG Legend'
  if (netWorth >= 50_000) return 'Master Collector'
  if (cards >= 500 && netWorth >= 5_000) return 'Serious Collector'
  if (netWorth >= 10_000) return 'Deal Hunter'
  if (netWorth >= 1_000) return 'Local Trader'
  return 'Rookie Collector'
}

export function ProfileView({ onOpenChangelog, whatsNewCount = 0 }: { onOpenChangelog: () => void; whatsNewCount?: number }) {
  const state = useStore((s) => s.state)
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)

  if (!state) return <LoadingState text="Loading your profile…" />

  const go = (hash: string) => { window.location.hash = hash }
  const shortcuts: Shortcut[] = [
    { id: 'settings', label: 'Settings', desc: 'Theme, game pace, sound, accessibility and save tools.', icon: 'settings', hash: '#/settings' },
    { id: 'achievements', label: 'Achievements', desc: 'Every goal you have reached and what comes next.', icon: 'trophy', hash: '#/achievements' },
    { id: 'pulls', label: 'Pull History', desc: 'Every pack you have opened and what came out.', icon: 'clock', hash: '#/pulls-history' },
    { id: 'academy', label: "Collector's Academy", desc: 'Short lessons that pay out when each chapter is done.', icon: 'academy', hash: '#/academy', badge: state.academyReady },
    { id: 'whats-new', label: "What's New", desc: 'Recent updates and the full changelog.', icon: 'sparkles', badge: whatsNewCount, action: 'whats-new' },
  ]

  return (
    <div className="profile-page">
      <section className="profile-hero">
        <div className="profile-avatar" aria-hidden>{(state.progress.cardsOwned % 1000).toString().padStart(2, '0')}</div>
        <div className="profile-id">
          <h1>Collector Profile</h1>
          <div className="profile-title">{collectorTitle(state.netWorth, state.progress.cardsOwned)}</div>
          <p>Day {state.day.number} · {state.progress.cardsOwned.toLocaleString()} cards owned · {state.progress.salesCount} sales · {state.progress.followers} followers</p>
        </div>
        <Badge tone="accent">{state.progress.hasShop ? 'Card shop owner' : 'Building up'}</Badge>
      </section>

      <section className="profile-stats" aria-label="Collector statistics">
        <StatTile label="Cash" value={fmtUsd(state.cash)} icon="wallet" tone="accent" />
        <StatTile label="Net worth" value={fmtUsd(state.netWorth)} icon="trending" tone="positive" />
        <StatTile label="Collection value" value={fmtUsd(state.collectionValue)} icon="library" />
        <StatTile label="Inventory value" value={fmtUsd(state.inventoryValue)} icon="boxes" />
        <StatTile label="Cards owned" value={state.progress.cardsOwned.toLocaleString()} icon="layers" />
        <StatTile label="Sales made" value={state.progress.salesCount} icon="handshake" />
        <StatTile label="Followers" value={state.progress.followers} icon="users" />
        <StatTile label="Binders" value={state.binders.count} icon="book" note={`${state.binders.slotted} cards slotted`} />
      </section>

      <div className="profile-cols">
        <section className="profile-section">
          <h2>Shortcuts</h2>
          <div className="profile-links">
            {shortcuts.map((s) => (
              <button
                key={s.id}
                type="button"
                className="profile-link"
                onClick={() => {
                  if (s.action === 'whats-new') onOpenChangelog()
                  else if (s.hash) go(s.hash)
                }}
              >
                <span className="profile-link-icon"><Icon name={s.icon} size={17} /></span>
                <span className="profile-link-text">
                  <b>{s.label}</b>
                  <span>{s.desc}</span>
                </span>
                {s.badge != null && s.badge > 0 && <span className="profile-link-badge">{s.badge}</span>}
                <Icon name="chevron-right" size={16} />
              </button>
            ))}
          </div>
        </section>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <section className="profile-section">
            <h2>Appearance</h2>
            <div className="profile-theme-grid" role="group" aria-label="Theme">
              {THEMES.map((t: ThemeInfo) => (
                <button
                  key={t.id}
                  type="button"
                  className={`profile-theme-chip${theme === t.id ? ' is-active' : ''}`}
                  title={t.blurb}
                  aria-pressed={theme === t.id}
                  onClick={() => setTheme(t.id)}
                >
                  <span className="profile-theme-swatches" aria-hidden>
                    {t.swatch.map((c, i) => <i key={i} style={{ background: c }} />)}
                  </span>
                  {t.label}
                </button>
              ))}
            </div>
            <p className="profile-note">All ten themes are kept. The theme you pick is saved with your settings.</p>
          </section>

          <section className="profile-section">
            <h2>Collector's log</h2>
            <div className="profile-links">
              <button type="button" className="profile-link" onClick={() => go('#/settings')}>
                <span className="profile-link-icon"><Icon name="settings" size={17} /></span>
                <span className="profile-link-text">
                  <b>Game settings</b>
                  <span>Game day length, sound, motion and save management.</span>
                </span>
                <Icon name="chevron-right" size={16} />
              </button>
              <button type="button" className="profile-link" onClick={() => go('#/town')}>
                <span className="profile-link-icon"><Icon name="map" size={17} /></span>
                <span className="profile-link-text">
                  <b>Town map</b>
                  <span>Open shops, venues, events and local sellers.</span>
                </span>
                <Icon name="chevron-right" size={16} />
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
