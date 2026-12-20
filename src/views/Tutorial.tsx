import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { useStore } from '../store'
import { Icon, type IconName } from '../ui/icons'

/**
 * The starting tutorial — an eight-step welcome walkthrough for brand-new
 * saves, rebuilt for the 1.0 layout and its new screens. Gated server-side:
 * only saves with no play history (no sales, no inventory) are offered it,
 * veterans never see it, and finishing (or skipping) flips the `tut:start`
 * flag so it never nags again. Settings can replay it any time. Step position
 * survives a reload via localStorage, but the "seen" state is per-save server
 * truth, like every other tutorial flag.
 */

type Step = {
  icon: IconName
  title: string
  body: ReactNode
}

const STEPS: Step[] = [
  {
    icon: 'sparkles',
    title: 'Welcome to TCG Life 1.0',
    body: (
      <>
        <p>
          You start with <b>$1,000</b> and a hobby. Every card and sealed product in the game is
          tied to <b>real market prices</b>, from a junk common to a grail slab.
        </p>
        <p className="faint">
          Eight quick stops. About a minute. Then the town is yours.
        </p>
      </>
    ),
  },
  {
    icon: 'home',
    title: 'Home and the new layout',
    body: (
      <>
        <p>
          Your <b>Home</b> is a collector room. Click the <b>Desk</b> for the Pack Shop, the{' '}
          <b>Computer</b> for the Marketplace, the <b>Shelves</b> for your inventory and sealed
          stock, the <b>Mail</b> for deliveries and grading returns, and the <b>Calendar</b> for
          events. The panel beside it shows what is happening today.
        </p>
        <p>
          On desktop, the left rail opens the seven main doors: <b>Home, Town, Collection, Market,
          Business, Play</b> and <b>Profile</b>. On a phone, the same doors sit along the bottom.
          The top bar keeps your cash, net worth, game day clock, notifications, theme, sound and
          settings in reach.
        </p>
      </>
    ),
  },
  {
    icon: 'store',
    title: 'Market opens at the Pack Shop',
    body: (
      <>
        <p>
          <b>Market</b> opens on the <b>Pack Shop</b> first. Every purchase is sealed and rings up
          at the shelf price. On a shelf tag, <b>TYP</b> is the typical (median) rip as a share of
          the price; <b>QUOTE</b> is a published market price, and <b>MODEL</b> is estimated from the
          packs inside. Daily deals and the till gift sit above the shelves.
        </p>
        <p>
          Open what you buy from <b>Collection → Inventory → Sealed</b>. The rest of the Market menu
          is one click away: <b>Marketplace</b> for singles, <b>Auction House</b> for lots,{' '}
          <b>Buylist</b> for selling dupes, <b>Deals</b> for the bargain venues, <b>Trading Post</b>{' '}
          and <b>Community</b>.
        </p>
      </>
    ),
  },
  {
    icon: 'layers',
    title: 'Collection: packs become a collection',
    body: (
      <>
        <p>
          Opened cards land in <b>Collection</b>. Its menu holds <b>Cards</b> (grouped into stacks
          and tiles), <b>Binders</b>, <b>Sets</b>, <b>Wishlist</b> and <b>Portfolio</b>.
        </p>
        <p>
          Click a card for its full details, or hover the art for a quick look. Use{' '}
          <b>Wishlist</b> to set a target price and let an agent watch the market for you.
        </p>
      </>
    ),
  },
  {
    icon: 'scale',
    title: 'Grade the right copy',
    body: (
      <>
        <p>
          Two "NM" copies are never the same card. Use the eye button to <b>inspect</b> a copy and
          read its hidden tells — centering, whitening, edges and corners. Then take the good ones
          to <b>Business → Grading</b> and submit to <b>PSA, BGS or CGC</b>.
        </p>
        <p>
          Grading costs a real fee and takes game days. CGC's <b>Pristine 10</b> is the gold label,
          so inspect first and do not grade cheap cards. The copy's own traits decide its odds.
        </p>
      </>
    ),
  },
  {
    icon: 'briefcase',
    title: 'Business: sell, flip and grow',
    body: (
      <>
        <p>
          <b>Collection → Inventory</b> is your stockroom: raw cards, listings, grading, incoming
          mail, supplies, authentication and sealed stock. <b>Business</b> holds <b>Grading</b>,{' '}
          <b>Storage & Auctions</b> for lockers and space, <b>My Card Shop</b>, <b>Resale Desk</b> and{' '}
          <b>Stream</b>. Sell singles in the <b>Marketplace</b>, dump bulk at the <b>Buylist</b>, or
          flip lots at the <b>Resale Desk</b>.
        </p>
        <p>
          Your first three sales unlock <b>Deals</b> — Pawn Shop, Yard Sales, Local Deals, Flea
          Markets, BidBay, Estate Buyouts and Live Shopping. Later, lease <b>My Card Shop</b> and
          run your own <b>Stream</b>.
        </p>
      </>
    ),
  },
  {
    icon: 'gamepad',
    title: 'Play, trade and explore town',
    body: (
      <>
        <p>
          <b>Play</b> has <b>TCG Battle</b>, <b>TCG Events</b>, <b>Tournament</b>, <b>Pack Battles</b>{' '}
          and the <b>Event Calendar</b>, with <b>Conventions</b> and <b>Card Shows</b> when your
          collection is ready. <b>Town</b> gives you another way into those places.
        </p>
        <p>
          Swap cards at the <b>Trading Post</b>, talk shop in <b>Community</b>, and check{' '}
          <b>Profile</b> for achievements, pull history, the optional <b>Academy</b> course and
          Settings. You can replay this tour from Settings at any time.
        </p>
      </>
    ),
  },
  {
    icon: 'zap',
    title: 'Your first moves',
    body: (
      <>
        <p>
          Buy a pack at the <b>Pack Shop</b>, then open it in <b>Collection → Inventory → Sealed</b>.
          Sell your dupes at the <b>Buylist</b> — the first three sales unlock <b>Deals</b>.
        </p>
        <p>
          Browse the <b>Marketplace</b> and <b>Auction House</b> for a bargain, put a grail on your{' '}
          <b>Wishlist</b>, and check the <b>Calendar</b> for what is happening this week.
        </p>
        <p className="faint">Everything else waits for you. Welcome to the hobby.</p>
      </>
    ),
  },
]

const STEP_KEY = 'tcglife.tutorialStep'

export function StartingTutorial() {
  const { state, refreshState, toast } = useStore()
  const [step, setStep] = useState(() => {
    const v = Number(localStorage.getItem(STEP_KEY) ?? '0')
    return Number.isFinite(v) && v >= 0 && v < STEPS.length ? v : 0
  })

  useEffect(() => {
    localStorage.setItem(STEP_KEY, String(step))
  }, [step])

  const finish = async (completed: boolean) => {
    localStorage.removeItem(STEP_KEY)
    await api.tutorialDone()
    await refreshState()
    toast(
      completed
        ? "Welcome in — Market opens at the Pack Shop. Buy a pack, open it in Collection → Inventory → Sealed, then take what you don't keep to the Buylist."
        : 'Tutorial skipped — Settings can replay it any time',
      completed ? 'good' : 'info',
    )
  }

  if (!state || state.tutorials.start || !state.tutorialEligible) return null

  const s = STEPS[step]
  const last = step === STEPS.length - 1

  return (
    <div className="tut-backdrop">
      <div className="tut-card" role="dialog" aria-modal="true" aria-labelledby="tut-title">
        <div className="tut-tag"><Icon name={s.icon} size={30} /></div>
        <div className="tut-kicker">Step {step + 1} of {STEPS.length}</div>
        <h2 id="tut-title">{s.title}</h2>
        <div className="tut-body">{s.body}</div>
        <div className="tut-dots">
          {STEPS.map((dot, i) => (
            <button
              key={i}
              className={i === step ? 'dot on' : 'dot'}
              aria-label={`Step ${i + 1}: ${dot.title}`}
              aria-current={i === step ? 'step' : undefined}
              title={dot.title}
              onClick={() => setStep(i)}
            />
          ))}
        </div>
        <div className="tut-actions">
          <button className="ghost" onClick={() => finish(false)}>Skip</button>
          <div className="row" style={{ gap: 8 }}>
            {step > 0 && (
              <button className="ghost" onClick={() => setStep(step - 1)}>← Back</button>
            )}
            {last ? (
              <button className="primary icon-label" onClick={() => finish(true)}>Let's go <Icon name="zap" size={14} /></button>
            ) : (
              <button className="primary" onClick={() => setStep(step + 1)}>Next →</button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
