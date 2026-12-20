import { useStore } from '../store'
import { fmtUsd } from '../format'
import { DEAL_VENUE_ICON, DEAL_VENUE_META, type DealVenueId } from '../route-meta'
import { Icon, type IconName } from '../ui/icons'
import { Badge, LoadingState, ProgressBar } from '../ui/components'

// ---------------------------------------------------------------------------
// Town — Phase 6 illustrated directory. Every card opens the existing screen
// or route; venues keep their sales gates and the Deals hub keeps its order.
// ---------------------------------------------------------------------------

type Location = {
  id: string
  name: string
  icon: IconName
  hash: string
  view?: 'shop' | 'resale'
  desc: string
}

const PLACES: Location[] = [
  { id: 'home', name: 'Your Home', icon: 'home', hash: '#/home', desc: 'Your collection, binders and personal desk.' },
  { id: 'cardshop', name: 'Local Card Shop', icon: 'bag', hash: '#/packs', desc: 'Browse sealed products, boosters and bundles on the shelf.' },
  { id: 'storage', name: 'Storage Facility', icon: 'warehouse', hash: '#/inventory/storage', desc: 'Lockers, shelves, vault space and overflow rules.' },
  { id: 'auction', name: 'Auction House', icon: 'gavel', hash: '#/market/auctions', desc: 'Bid on lots with escrow, or consign your own cards.' },
]

const EVENTS: Location[] = [
  { id: 'conventions', name: 'Convention Center', icon: 'tent', hash: '#/events/conventions', desc: 'Walk the floor, browse vendor tables and haggle across the aisle.' },
  { id: 'shows', name: 'Card Shows', icon: 'trophy', hash: '#/events/shows', desc: 'Book a hall and run your own show with dealer tables.' },
  { id: 'calendar', name: 'Events Calendar', icon: 'calendar', hash: '#/events/calendar', desc: 'Conventions, tournament nights and show windows on one clock.' },
]

const VENUE_DESC: Record<DealVenueId, string> = {
  pawn: 'Hock a card for quick cash, or take a loan you have to service.',
  yard: 'Read a driveway table from a quick peek and haggle.',
  local: 'Meet a seller in person — cheap and risky, or inspected and clean.',
  flea: 'Dig flat-price bins while other pickers drain them beside you.',
  bidbay: 'Shop and sell online against snipers watching the feed.',
  estate: 'Buy a whole collection sight unseen and see what you got.',
  live: 'Join a live room and pounce before the clock runs out.',
}

const VENUES = DEAL_VENUE_META.map((v) => ({
  id: v.id,
  name: v.label,
  icon: DEAL_VENUE_ICON[v.id],
  hash: `#/deals/${v.id}`,
  desc: VENUE_DESC[v.id] ?? v.verb,
  gate: v.gate,
  hint: v.hint,
}))

function MapArt() {
  return (
    <div className="tw-map" aria-hidden="true">
      <svg className="tw-map-roads" viewBox="0 0 280 176" preserveAspectRatio="none">
        <path d="M8 142 C58 128 68 76 124 94 S190 118 272 34" />
        <path d="M34 22 C78 32 106 64 154 68 S224 78 276 146" />
        <path d="M132 8 C126 58 142 112 168 170" />
      </svg>
      <span className="tw-map-pin tw-map-pin-home"><Icon name="home" size={16} /></span>
      <span className="tw-map-pin tw-map-pin-shop"><Icon name="bag" size={16} /></span>
      <span className="tw-map-pin tw-map-pin-hall"><Icon name="tent" size={16} /></span>
      <span className="tw-map-pin tw-map-pin-gavel"><Icon name="gavel" size={16} /></span>
      <span className="tw-map-label"><Icon name="pin" size={12} /> Town square</span>
    </div>
  )
}

export function TownView() {
  const state = useStore((s) => s.state)

  if (!state) return <LoadingState text="Opening the town map…" />

  const sales = state.progress.salesCount
  const cash = state.cash
  const shopLocked = !(state.progress.hasShop || cash >= 500)
  const resaleLocked = !(state.progress.hasResale || cash >= 400)
  const openVenues = VENUES.filter((v) => sales >= v.gate).length

  // Locked doors open their own requirements page, so the card is a real link
  // rather than a toast that goes nowhere.
  const open = (loc: Location) => {
    window.location.hash = loc.view ? `#/${loc.view}` : loc.hash
  }

  return (
    <div className="tw">
      <section className="tw-hero">
        <div className="tw-hero-main">
          <span className="tw-kicker"><Icon name="map" size={13} /> Town square</span>
          <h1>Where will you go today?</h1>
          <p>Shops, venues and local sellers, all in one place. Every location opens the same system you already know.</p>
          <div className="tw-hero-meta">
            <span className="tw-chip"><Icon name="calendar" size={14} /> Day {state.day.number}</span>
            <span className="tw-chip"><Icon name="wallet" size={14} /> {fmtUsd(cash)} cash</span>
            <span className="tw-chip"><Icon name="handshake" size={14} /> {sales} sale{sales === 1 ? '' : 's'}</span>
            <span className="tw-chip"><Icon name="star" size={14} /> {state.progress.cardsOwned.toLocaleString()} cards owned</span>
          </div>
        </div>
        <MapArt />
      </section>

      <section className="tw-section" aria-labelledby="tw-sec-places">
        <div className="tw-sec-head">
          <span className="tw-sec-ico"><Icon name="home" size={16} /></span>
          <div className="tw-sec-title">
            <h2 id="tw-sec-places">Your corner of town</h2>
            <p>Home, shops and storage</p>
          </div>
          <span className="tw-sec-count">{PLACES.length} places</span>
        </div>
        <div className="tw-grid tw-grid-5">
          {PLACES.map((loc) => (
            <button key={loc.id} type="button" className="tw-card" onClick={() => open(loc)}>
              <span className="tw-card-top">
                <span className="tw-card-ico"><Icon name={loc.icon} size={19} /></span>
                <Badge tone="positive">Open</Badge>
              </span>
              <span className="tw-card-name">{loc.name}</span>
              <span className="tw-card-desc">{loc.desc}</span>
              <span className="tw-card-foot">
                <span className="tw-card-go">Visit <Icon name="arrow-right" size={14} /></span>
              </span>
            </button>
          ))}
          <button
            type="button"
            className={`tw-card${shopLocked ? ' is-locked' : ''}`}
            onClick={() => open({ id: 'yourshop', name: 'My Card Shop', icon: 'store', hash: '#/shop', view: 'shop', desc: 'Lease your own storefront, fill cases and serve walk-ins.' })}
          >
            <span className="tw-card-top">
              <span className="tw-card-ico"><Icon name={shopLocked ? 'lock' : 'store'} size={19} /></span>
              {shopLocked ? <Badge>Locked</Badge> : <Badge tone="accent">Yours</Badge>}
            </span>
            <span className="tw-card-name">My Card Shop</span>
            <span className="tw-card-desc">Lease your own storefront, fill cases and serve walk-ins.</span>
            <span className="tw-card-foot">
              {shopLocked ? (
                <span className="tw-card-req">
                  <ProgressBar value={cash} max={500} label="Progress to My Card Shop" />
                  <span>Save {fmtUsd(500)} · lease {fmtUsd(250)} · {fmtUsd(Math.min(cash, 500))}/{fmtUsd(500)}</span>
                </span>
              ) : (
                <span className="tw-card-go">Open shop <Icon name="arrow-right" size={14} /></span>
              )}
            </span>
          </button>
        </div>
      </section>

      <section className="tw-section" aria-labelledby="tw-sec-deals">
        <div className="tw-sec-head">
          <span className="tw-sec-ico"><Icon name="handshake" size={16} /></span>
          <div className="tw-sec-title">
            <h2 id="tw-sec-deals">Deals on the street and online</h2>
            <p>Each venue opens as you make more sales</p>
          </div>
          <span className="tw-sec-count">{openVenues}/{VENUES.length} open</span>
        </div>
        <div className="tw-grid tw-grid-4">
          {VENUES.map((v) => {
            const locked = sales < v.gate
            return (
              <button
                key={v.id}
                type="button"
                className={`tw-card${locked ? ' is-locked' : ''}`}
                onClick={() => { window.location.hash = v.hash }}
              >
                <span className="tw-card-top">
                  <span className="tw-card-ico"><Icon name={locked ? 'lock' : v.icon} size={19} /></span>
                  {locked ? <Badge>Locked</Badge> : <Badge tone="positive">Open</Badge>}
                </span>
                <span className="tw-card-name">{v.name}</span>
                <span className="tw-card-desc">{v.desc}</span>
                <span className="tw-card-foot">
                  {locked ? (
                    <span className="tw-card-req">
                      <ProgressBar value={sales} max={v.gate} label={`Progress to ${v.name}`} />
                      <span>{v.hint} · {sales}/{v.gate}</span>
                    </span>
                  ) : (
                    <span className="tw-card-go">Visit <Icon name="arrow-right" size={14} /></span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      <section className="tw-section" aria-labelledby="tw-sec-events">
        <div className="tw-sec-head">
          <span className="tw-sec-ico"><Icon name="calendar" size={16} /></span>
          <div className="tw-sec-title">
            <h2 id="tw-sec-events">Events and venues</h2>
            <p>Conventions, hosted shows and the calendar</p>
          </div>
          <span className="tw-sec-count">{EVENTS.length} places</span>
        </div>
        <div className="tw-grid tw-grid-3">
          {EVENTS.map((loc) => (
            <button key={loc.id} type="button" className="tw-card" onClick={() => open(loc)}>
              <span className="tw-card-top">
                <span className="tw-card-ico"><Icon name={loc.icon} size={19} /></span>
                <Badge tone="accent">Venue</Badge>
              </span>
              <span className="tw-card-name">{loc.name}</span>
              <span className="tw-card-desc">{loc.desc}</span>
              <span className="tw-card-foot">
                <span className="tw-card-go">Open <Icon name="arrow-right" size={14} /></span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="tw-section" aria-labelledby="tw-sec-business">
        <div className="tw-sec-head">
          <span className="tw-sec-ico"><Icon name="briefcase" size={16} /></span>
          <div className="tw-sec-title">
            <h2 id="tw-sec-business">Your business</h2>
            <p>Extra ways to earn once you have some cash</p>
          </div>
          <span className="tw-sec-count">2 places</span>
        </div>
        <div className="tw-grid tw-grid-2">
          <button
            type="button"
            className={`tw-card${resaleLocked ? ' is-locked' : ''}`}
            onClick={() => open({ id: 'resale', name: 'Resale Desk', icon: 'briefcase', hash: '#/resale', view: 'resale', desc: 'Buy seller lots priced under market, then flip the cards.' })}
          >
            <span className="tw-card-top">
              <span className="tw-card-ico"><Icon name={resaleLocked ? 'lock' : 'briefcase'} size={19} /></span>
              {resaleLocked ? <Badge>Locked</Badge> : <Badge tone="positive">Open</Badge>}
            </span>
            <span className="tw-card-name">Resale Desk</span>
            <span className="tw-card-desc">Buy seller lots priced under market, then flip the cards.</span>
            <span className="tw-card-foot">
              {resaleLocked ? (
                <span className="tw-card-req">
                  <ProgressBar value={cash} max={400} label="Progress to Resale Desk" />
                  <span>Save {fmtUsd(400)} · {fmtUsd(Math.min(cash, 400))}/{fmtUsd(400)}</span>
                </span>
              ) : (
                <span className="tw-card-go">Open desk <Icon name="arrow-right" size={14} /></span>
              )}
            </span>
          </button>
          <button type="button" className="tw-card" onClick={() => { window.location.hash = '#/deals/bidbay' }}>
            <span className="tw-card-top">
              <span className="tw-card-ico"><Icon name="truck" size={19} /></span>
              <Badge>Post Office</Badge>
            </span>
            <span className="tw-card-name">Post Office</span>
            <span className="tw-card-desc">Shipping labels, packing supplies and delivery disputes live with BidBay.</span>
            <span className="tw-card-foot">
              <span className="tw-card-go">Open shipping <Icon name="arrow-right" size={14} /></span>
            </span>
          </button>
        </div>
      </section>
    </div>
  )
}
