import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/outfit/500.css'
import '@fontsource/outfit/600.css'
import '@fontsource/outfit/700.css'
import App from './App'
import { initPwa } from './pwa'
import { initAnalytics } from './analytics'
import { initBackend, onMobileBootProgress } from './mobile/backend'
import './styles.css'
import './styles/ui.css'
import './styles/home.css'
import './styles/home-christmas.css'
import './styles/collection.css'
import './styles/packs.css'
import './styles/grading.css'
import './styles/trade.css'
import './styles/town.css'
import './styles/venues.css'
import './styles/local.css'
import './styles/bidbay.css'
import './styles/live.css'
import './styles/market.css'
import './styles/forum.css'
import './styles/events.css'
import './styles/convention.css'
import './styles/shows.css'
import './styles/inventory.css'
import './styles/shop.css'
import './styles/storage.css'
import './styles/fake-inspect.css'
import './styles/resale.css'
import './styles/shipping.css'
import './styles/tcg.css'
import './styles/tcg-battle.css'
import './styles/pack-battles.css'
import './styles/stream.css'
import './styles/release-gift.css'
import './styles/advent.css'
import './styles/festive.css'

const BOOT_STYLE: React.CSSProperties = {
  minHeight: '100dvh',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 14,
  padding: 24,
  textAlign: 'center',
  background: '#101217',
  color: '#f3f0e9',
  fontFamily: '"Inter", system-ui, sans-serif',
}
let setBootMessage: ((message: string) => void) | null = null

function BootScreen() {
  const [message, setMessage] = React.useState('Starting TCG Life…')
  React.useEffect(() => {
    setBootMessage = setMessage
    onMobileBootProgress((label) => setMessage(label))
    return () => { setBootMessage = null }
  }, [])
  return (
    <div style={BOOT_STYLE} role="status" aria-live="polite">
      <div style={{ width: 42, height: 42, borderRadius: 12, display: 'grid', placeItems: 'center', background: '#1b1f27', color: '#e8b86d', fontWeight: 700, fontSize: 20 }}>TCG</div>
      <div style={{ fontFamily: '"Outfit", "Inter", sans-serif', fontSize: 20, fontWeight: 600 }}>TCG Life</div>
      <div style={{ fontSize: 13, color: '#b9bdc6', maxWidth: 340, lineHeight: 1.5 }}>{message}</div>
    </div>
  )
}

function BootError({ message }: { message: string }) {
  return (
    <div style={BOOT_STYLE} role="alert">
      <div style={{ fontFamily: '"Outfit", "Inter", sans-serif', fontSize: 20, fontWeight: 600 }}>TCG Life could not start</div>
      <div style={{ fontSize: 13, color: '#ff9d9d', maxWidth: 380, lineHeight: 1.5 }}>{message}</div>
      <button
        type="button"
        onClick={() => window.location.reload()}
        style={{ padding: '10px 16px', borderRadius: 10, border: 'none', background: '#e8b86d', color: '#1a1408', fontWeight: 700, cursor: 'pointer' }}
      >Try again</button>
    </div>
  )
}

initPwa()
initAnalytics()

const root = ReactDOM.createRoot(document.getElementById('root')!)
root.render(<BootScreen />)

initBackend()
  .then(() => { root.render(<App />) })
  .catch((err) => {
    const message = err instanceof Error ? err.message : String(err)
    root.render(<BootError message={message} />)
  })
