import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  api,
  type BattleCard,
  type BattleProduct,
  type BattleRecord,
  type BattleRival,
  type BattleResult,
  type BracketSlot,
  type TournamentPlayResult,
  type TournamentStatus,
} from '../api'
import { useStore } from '../store'
import { byNum, CardImg, fmtUsd, LoadFailure, matchesQuery, TearPack, RecordMoment, glowClass } from '../components'
import { EmptyState as UiEmpty, StatTile, Tabs } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { hitStinger } from '../audio'

// ---------------------------------------------------------------------------
// Pack Battles — pick a rival, pick a product, both sides rip, best total wins.
// Tournaments: single-elimination brackets with escalating rounds.
// ---------------------------------------------------------------------------

const AVATAR_ICONS: Record<string, IconName> = {
  holon: 'user',
  '🧢': 'user',
  vintage: 'scroll',
  '📜': 'scroll',
  math: 'chart',
  '🧮': 'chart',
  kid: 'sparkles',
  '🍬': 'sparkles',
  whale: 'crown',
  '🐋': 'crown',
  grader: 'star',
  '💎': 'star',
  flipper: 'trending',
  '📈': 'trending',
  '🎤': 'mic',
  '💬': 'message-circle',
  __you__: 'user',
}
const AVATAR_FALLBACK: IconName[] = ['bot', 'gamepad', 'swords', 'trophy', 'star', 'flame', 'zap', 'sparkles']

function avatarIcon(key?: string | null, seed = ''): IconName {
  if (key) {
    if (AVATAR_ICONS[key]) return AVATAR_ICONS[key]
    for (const [token, icon] of Object.entries(AVATAR_ICONS)) {
      if (token.charCodeAt(0) > 127 && key.includes(token)) return icon
    }
  }
  const s = `${key ?? ''}${seed}`
  let hash = 0
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0
  return AVATAR_FALLBACK[hash % AVATAR_FALLBACK.length]
}

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu
function stripEmoji(value: string): string {
  return value.replace(EMOJI_RE, '').replace(/\s+/g, ' ').trim()
}

function signedUsd(value: number): string {
  return `${value >= 0 ? '+' : '−'}${fmtUsd(Math.abs(value))}`
}

export function PackBattlesView({ initialTab }: { initialTab?: 'versus' | 'tournament' } = {}) {
  const { toast, refreshState, openCard, state } = useStore()
  const [tab, setTab] = useState<'versus' | 'tournament'>(initialTab ?? 'versus')
  const [rivals, setRivals] = useState<BattleRival[]>([])
  const [record, setRecord] = useState<BattleRecord | null>(null)
  const [reloading, setReloading] = useState(false)
  const [products, setProducts] = useState<BattleProduct[]>([])
  const [rivalId, setRivalId] = useState<string | null>(null)
  const [productId, setProductId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BattleResult | null>(null)
  // The rip comes first now: both packs land on screen — you tear yours, the
  // rival's rips itself open right after, then the duel resolves.
  const [pendingBattle, setPendingBattle] = useState<BattleResult | null>(null)
  // The record chase: prevBest is the all-time single-card best BEFORE this
  // battle ripped; a bigger pull in my cards lights the whole stage up.
  const [prevBest, setPrevBest] = useState(0)
  const [prevBestPack, setPrevBestPack] = useState(0)
  const [rivalQ, setRivalQ] = useState('')
  const [productQ, setProductQ] = useState('')
  const [productKind, setProductKind] = useState('all')
  const [productSort, setProductSort] = useState('price_asc')
  // The affordability chip: hide products whose stake is more cash than you hold.
  const [affordableOnly, setAffordableOnly] = useState(false)
  const cash = state?.cash ?? null
  // Three silent fetches used to leave an empty rival roster and an empty
  // product list looking like the game had no opponents and nothing to buy.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  const load = () => {
    Promise.allSettled([
      api.battleRivals().then(setRivals),
      api.battleProducts().then(setProducts),
      api.battleRecord().then(setRecord),
    ]).then((settled) =>
      setStatus(settled.some((r) => r.status === 'fulfilled') ? 'ready' : 'error'),
    )
  }

  const duck = async (id: string) => {
    setReloading(true)
    try {
      const res = await api.battleDuck(id)
      toast(res.ok ? res.message ?? 'You walked away.' : res.error ?? 'Failed', res.ok ? 'bad' : 'bad')
      if (res.ok) load()
    } finally {
      setReloading(false)
    }
  }
  useEffect(() => { load() }, [])
  useEffect(() => { if (initialTab) setTab(initialTab) }, [initialTab])

  const pickTab = (next: 'versus' | 'tournament') => {
    setTab(next)
    const hash = next === 'tournament' ? '#/battles/tournament' : '#/battles'
    if (window.location.hash !== hash) window.location.hash = hash
  }

  const rival = rivals.find((r) => r.id === rivalId) ?? null
  const product = products.find((p) => p.id === productId) ?? null
  // The stake is the whole box — a battle opens every pack in it (1/6/9/36),
  // so you pay for exactly the cardboard that hits the table.
  const stake = product ? product.stake ?? product.market_price ?? product.msrp : 0

  const shownRivals = rivals
    .filter((r) => matchesQuery(r, rivalQ, (x) => [x.name, x.style, x.blurb]))
    .sort((a, b) => Number(b.grudgeMatch) - Number(a.grudgeMatch) || b.grudge - a.grudge || a.name.localeCompare(b.name))
  const shownProducts = useMemo(() => {
    const out = products.filter((p) => {
      if (!matchesQuery(p, productQ, (x) => [x.name, x.kind])) return false
      if (productKind !== 'all' && p.kind !== productKind) return false
      if (affordableOnly && cash != null && (p.stake ?? p.market_price ?? p.msrp) > cash) return false
      return true
    })
    // Sort by the number the picker actually displays and charges — the stake
    // (the whole box) — so "Stake low→high" leads with the affordable modern
    // product and the five-figure out-of-print boxes sort to the bottom.
    return [...out].sort(byNum((p) => p.stake ?? p.market_price ?? p.msrp, productSort === 'price_desc' ? 'desc' : 'asc'))
  }, [products, productQ, productKind, productSort, affordableOnly, cash])
  const battleKinds = useMemo(() => [...new Set(products.map((p) => p.kind))].sort(), [products])

  const fight = async () => {
    if (!rival || !product) return
    setBusy(true)
    try {
      // Read the all-time record BEFORE the battle rips — the server writes
      // these pulls into pull_history during battleStart, so any later fetch
      // would compare the battle against itself.
      const best = await api.pullsBest().catch(() => ({ value: 0, bestPackTotal: 0 }))
      const res = await api.battleStart(product.id, rival.id)
      if (res.ok) {
        setPrevBest(best.value)
        setPrevBestPack(best.bestPackTotal ?? 0)
        setPendingBattle(res)
        refreshState()
        load()
      } else {
        toast(res.error ?? 'Battle failed', 'bad')
        load()
      }
    } finally {
      setBusy(false)
    }
  }

  if (pendingBattle) {
    const recordCard = prevBest > 0 ? (pendingBattle.mine ?? []).find((c) => c.value > prevBest) : undefined
    // Second chase: the best SINGLE pack of the duel (myBestPack is already
    // per-pack on the server, so bundles can't smuggle a two-pack sum in).
    const packRecord = prevBestPack > 0 && (pendingBattle.myBestPack ?? 0) > prevBestPack
    return (
      <div className={glowClass(!!recordCard, packRecord)}>
        <RecordMoment active={!!recordCard} value={recordCard?.value} />
        <RecordMoment active={packRecord} value={packRecord ? pendingBattle.myBestPack : null} variant="pack" />
        <DuelTearStage
          label={pendingBattle.product?.name ?? product?.name ?? 'Booster pack'}
          symbol={product?.symbol_url ?? null}
          image={product?.image_url ?? null}
          opponent={pendingBattle.opponent}
          myTotal={pendingBattle.myTotal}
          hasHit={(pendingBattle.mine ?? []).some((c) => c.isHit)}
          onDone={() => { setResult(pendingBattle); setPendingBattle(null) }}
        />
      </div>
    )
  }

  if (result) return <div className="pb-page"><BattleCeremony result={result} onDone={() => { setResult(null) }} onOpenCard={openCard} /></div>

  if (status === 'error') {
    return <div className="pb-page"><LoadFailure what="the battle board" sub="The local server did not answer. Nothing was staked." onRetry={() => { setStatus('loading'); load() }} /></div>
  }
  if (status === 'loading') {
    return (
      <div className="pb-page">
        <UiEmpty icon="swords" title="Opening the arena…" text="Reading the rival roster, the products you can stake and your record." />
      </div>
    )
  }

  return (
    <div className="pb-page">
      <header className="pb-hero">
        <span className="pb-hero-mark" aria-hidden><Icon name="swords" size={24} /></span>
        <div className="pb-hero-main">
          <div className="pb-kicker">Play · Pack Battles</div>
          <h1 className="pb-title">Pack Battles</h1>
          <p className="pb-sub">Both sides rip the same sealed product — best total pull value takes the pot. Everyone keeps their pulls. Card battles live in the TCG screen.</p>
        </div>
        <div className="pb-hero-side">
          <span className="pb-hero-chip"><Icon name="package" size={14} /> Everyone keeps their pulls</span>
        </div>
      </header>

      <div className="pb-tabbar">
        <Tabs<'versus' | 'tournament'>
          items={[
            { id: 'versus', label: 'Versus', icon: 'swords', title: 'Pick a rival and a box, rip them head to head' },
            { id: 'tournament', label: 'Tournament', icon: 'trophy', title: 'Single-elimination bracket — escalating rounds' },
          ]}
          value={tab}
          onChange={pickTab}
          ariaLabel="Battle modes"
          className="pb-tabs"
        />
      </div>

      {tab === 'tournament' ? (
        <TournamentTab onOpenCard={openCard} />
      ) : (
        <div className="pb-versus">
          <div className="pb-stats">
            <StatTile icon="swords" label="Record" value={record ? `${record.wins}–${record.losses}` : '—'} note={record ? `${record.wins + record.losses} duels fought` : 'no duels yet'} />
            <StatTile
              icon="trending"
              label="Net"
              value={record ? signedUsd(record.net) : '—'}
              tone={record && record.net > 0.5 ? 'positive' : record && record.net < -0.5 ? 'negative' : 'default'}
              note="pot minus stake"
            />
            <StatTile
              icon="users"
              label="Rivals"
              value={rivals.length}
              note={rivals.filter((r) => r.grudgeMatch).length > 0 ? `${rivals.filter((r) => r.grudgeMatch).length} demanding a rematch` : 'nobody grudge-matching'}
            />
            <StatTile icon="wallet" label="Cash" value={fmtUsd(cash ?? 0)} note="staked whole-box" />
          </div>

          <div className="pb-steps">
            <section className="pb-step" aria-labelledby="pb-step-rival">
              <header className="pb-step-head">
                <span className="pb-step-n" aria-hidden>1</span>
                <h2 id="pb-step-rival">Pick your rival</h2>
                <span className="pb-step-count">{shownRivals.length} in town</span>
              </header>
              {rivals.length === 0 && <UiEmpty icon="users" title="No challengers around" text="New rivals will show up as the scene grows." />}
              {rivals.length > 4 && (
                <label className="pb-search">
                  <Icon name="search" size={15} />
                  <input
                    className="pb-input"
                    type="search"
                    value={rivalQ}
                    onChange={(e) => setRivalQ(e.target.value)}
                    placeholder="Find a rival…"
                    aria-label="Find a rival"
                  />
                </label>
              )}
              <div className="pb-rival-list">
                {shownRivals.length === 0 && rivals.length > 0 && (
                  <div className="pb-empty-note">No rivals match that name.</div>
                )}
                {shownRivals.map((r) => {
                  const known = r.wins + r.losses > 0
                  return (
                    <div
                      key={r.id}
                      className={`pb-rival${rivalId === r.id ? ' is-on' : ''}${r.grudgeMatch ? ' is-grudge' : ''}`}
                    >
                      <button
                        type="button"
                        className="pb-rival-pick"
                        aria-pressed={rivalId === r.id}
                        onClick={() => setRivalId(r.id)}
                      >
                        <span className="pb-avatar" aria-hidden><Icon name={avatarIcon(r.avatar, r.id)} size={20} /></span>
                        <span className="pb-rival-main">
                          <span className="pb-rival-name">
                            <b>{r.name}</b>
                            {r.grudgeMatch && (
                              <span className="pb-tag is-grudge"><Icon name="flame" size={11} /> grudge {r.grudge.toFixed(1)}</span>
                            )}
                          </span>
                          <span className="pb-rival-meta">{r.style} · nerve {r.nerve}/10</span>
                          <span className="pb-rival-blurb">
                            {r.grudgeMatch && r.pendingProduct
                              ? `demands a rematch: ${r.pendingProduct}`
                              : r.salty ? `still salty about ${r.salty}` : r.blurb}
                          </span>
                        </span>
                        <span className="pb-rival-nums">
                          <b>{known ? `${r.wins}–${r.losses}` : 'new'}</b>
                          <span>{known ? 'vs you' : 'blood'}</span>
                        </span>
                        {rivalId === r.id && (
                          <span className="pb-rival-check" aria-hidden><Icon name="check" size={12} /></span>
                        )}
                      </button>
                      {r.pendingProduct && !r.grudgeMatch && (
                        <button
                          type="button"
                          className="pb-duck"
                          disabled={reloading}
                          onClick={() => duck(r.id)}
                        >
                          <Icon name="door" size={13} /> Duck
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="pb-step" aria-labelledby="pb-step-product">
              <header className="pb-step-head">
                <span className="pb-step-n" aria-hidden>2</span>
                <h2 id="pb-step-product">Pick the product</h2>
                <span className="pb-step-count">{shownProducts.length} of {products.length}</span>
              </header>
              <div className="pb-filters">
                <label className="pb-search">
                  <Icon name="search" size={15} />
                  <input
                    className="pb-input"
                    type="search"
                    value={productQ}
                    onChange={(e) => setProductQ(e.target.value)}
                    placeholder="Search battle products…"
                    aria-label="Search battle products"
                  />
                </label>
                <select
                  className="pb-select"
                  value={productSort}
                  onChange={(e) => setProductSort(e.target.value)}
                  aria-label="Sort products"
                >
                  <option value="price_asc">Stake low→high</option>
                  <option value="price_desc">Stake high→low</option>
                </select>
              </div>
              <div className="pb-chip-row" role="group" aria-label="Product filters">
                <button
                  type="button"
                  className={`pb-chip${productKind === 'all' ? ' is-on' : ''}`}
                  aria-pressed={productKind === 'all'}
                  onClick={() => setProductKind('all')}
                >All</button>
                {battleKinds.map((k) => (
                  <button
                    type="button"
                    key={k}
                    className={`pb-chip${productKind === k ? ' is-on' : ''}`}
                    aria-pressed={productKind === k}
                    onClick={() => setProductKind(productKind === k ? 'all' : k)}
                  >{k}</button>
                ))}
                <button
                  type="button"
                  className={`pb-chip${affordableOnly ? ' is-on' : ''}`}
                  aria-pressed={affordableOnly}
                  onClick={() => {
                    const next = !affordableOnly
                    setAffordableOnly(next)
                    // A product hidden by the chip shouldn't stay selected and armed.
                    if (next && product && cash != null && (product.stake ?? product.market_price ?? product.msrp) > cash) setProductId(null)
                  }}
                >
                  <Icon name="banknote" size={13} /> Affordable{cash != null ? ` · ${fmtUsd(cash)}` : ''}
                </button>
              </div>
              <div className="pb-prod-list">
                {shownProducts.length === 0 && (
                  <div className="pb-empty-note">
                    {affordableOnly && cash != null
                      ? `Nothing you can afford under ${fmtUsd(cash)} — flip the chip off to browse the full catalog.`
                      : 'No products match.'}
                  </div>
                )}
                {shownProducts.map((p) => {
                  const price = p.stake ?? p.market_price ?? p.msrp
                  const short = cash != null && price > cash
                  return (
                    <button
                      type="button"
                      key={p.id}
                      className={`pb-prod${productId === p.id ? ' is-on' : ''}`}
                      aria-pressed={productId === p.id}
                      onClick={() => setProductId(p.id)}
                    >
                      <span className="pb-prod-main">
                        <b className="pb-prod-name">{p.name}</b>
                        <span className="pb-prod-meta">
                          <Icon name="package" size={12} /> {p.kind.toUpperCase()} · {p.packs} pack{p.packs === 1 ? '' : 's'} a side{short ? ` · short ${fmtUsd(price - (cash ?? 0))}` : ''}
                        </span>
                      </span>
                      <span className="pb-prod-nums">
                        <b style={{ color: short ? 'var(--red)' : undefined }}>{fmtUsd(price)}</b>
                        <span>stake</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>
          </div>

          <section className={`pb-slip${rival && product ? ' is-ready' : ''}${rival?.grudgeMatch ? ' is-grudge' : ''}`} aria-label="Duel slip">
            {rival && product ? (
              <>
                <div className="pb-slip-top">
                  <span className="pb-slip-tag"><Icon name="swords" size={13} /> Duel slip</span>
                  <span className="pb-slip-pot"><Icon name="trophy" size={13} /> Pot {fmtUsd(stake * 2)}</span>
                </div>
                <div className="pb-duel-title">
                  <span className="pb-avatar" aria-hidden><Icon name={avatarIcon(rival.avatar, rival.id)} size={18} /></span>
                  {rival.name} <span className="pb-vs">vs</span> you
                </div>
                {rival.grudgeMatch && (
                  <div className="pb-grudge-note"><Icon name="flame" size={13} /> GRUDGE MATCH — stakes doubled, no nerve roll, pride on the line</div>
                )}
                <div className="pb-duel-facts">
                  <div><span>Product</span><b>{product.name}</b></div>
                  <div><span>Stake each</span><b>{fmtUsd(stake)}</b></div>
                  <div><span>Pot</span><b>{fmtUsd(stake * 2)}</b></div>
                </div>
                <button className="primary pb-fight" disabled={busy} onClick={fight}>
                  {busy ? 'Ripping…' : (
                    <><Icon name={rival.grudgeMatch ? 'flame' : 'swords'} size={16} /> {rival.grudgeMatch ? 'Settle it' : 'Battle'}</>
                  )}
                </button>
                <div className="pb-slip-note">Pulls are kept win or lose.</div>
              </>
            ) : (
              <div className="pb-slip-pending">
                <div className="pb-pending-title"><Icon name="swords" size={15} /> Set the table</div>
                <div className={`pb-slot${rival ? ' is-done' : ''}`}>
                  <span className="pb-slot-n" aria-hidden>{rival ? <Icon name="check" size={12} /> : '1'}</span>
                  <span>{rival ? <><Icon name={avatarIcon(rival.avatar, rival.id)} size={14} /> {rival.name}</> : 'Pick a rival'}</span>
                </div>
                <div className={`pb-slot${product ? ' is-done' : ''}`}>
                  <span className="pb-slot-n" aria-hidden>{product ? <Icon name="check" size={12} /> : '2'}</span>
                  <span>{product ? <><Icon name="package" size={14} /> {product.name}</> : 'Pick a product'}</span>
                </div>
              </div>
            )}
          </section>

          {record && record.history.length > 0 && (
            <section className="pb-history" aria-label="Recent duels">
              <header className="pb-sec-head">
                <h2><Icon name="history" size={15} /> Recent duels</h2>
                <span>newest first</span>
              </header>
              <div className="pb-history-list">
                {record.history.slice(0, 6).map((h) => {
                  const won = h.winner === 'player'
                  const name = stripEmoji(h.opponent)
                  return (
                    <div className="pb-history-row" key={h.id}>
                      <span className={`pb-wl${won ? ' is-win' : ' is-loss'}`} aria-label={won ? 'Win' : 'Loss'}>{won ? 'W' : 'L'}</span>
                      <div className="pb-history-main">
                        <b><Icon name={avatarIcon(h.opponent, name)} size={13} /> {name}</b>
                        <div className="pb-history-meta">
                          {h.productName} · {fmtUsd(h.stake)} stake{h.tiebreak ? ' · tiebreak' : ''}
                          {h.bestPull ? ` · best ${h.bestPull.name}` : ''}
                        </div>
                      </div>
                      <div className="pb-history-nums">
                        <b className={h.net >= 0 ? 'is-pos' : 'is-neg'}>{signedUsd(h.net)}</b>
                        <div>{fmtUsd(h.playerTotal)} vs {fmtUsd(h.opponentTotal)}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Tournament tab
// ---------------------------------------------------------------------------

function TournamentTab({ onOpenCard }: { onOpenCard: (id: string) => void }) {
  const { toast, refreshState } = useStore()
  const [status, setStatus] = useState<TournamentStatus | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<TournamentPlayResult | null>(null)
  const [pendingRound, setPendingRound] = useState<TournamentPlayResult | null>(null)
  const [prevBestRound, setPrevBestRound] = useState(0)
  const [prevBestRoundPack, setPrevBestRoundPack] = useState(0)
  const [symbols, setSymbols] = useState<Record<string, string | null>>({})
  const [arts, setArts] = useState<Record<string, string | null>>({})
  useEffect(() => {
    api.battleProducts().then((ps) => {
      setSymbols(Object.fromEntries(ps.map((p) => [p.id, p.symbol_url ?? null])))
      setArts(Object.fromEntries(ps.map((p) => [p.id, p.image_url ?? null])))
    }).catch(() => {})
  }, [])

  const load = () => api.tournamentStatus().then(setStatus).catch(() => {})
  useEffect(() => {
    load()
    api.battleRivals().then((rs) => {
      const m: Record<string, string> = { __you__: 'You' }
      for (const r of rs) m[r.id] = r.name
      setNames(m)
    }).catch(() => {})
  }, [])

  const join = async (size: number) => {
    setBusy(true)
    try {
      const res = await api.tournamentJoin(size)
      if (res.ok) {
        toast(`You're in the ${res.title} — ${size} players, ${fmtUsd(res.prize ?? 0)} to the champion`, 'good')
        refreshState()
        load()
      } else {
        toast(res.error ?? 'Join failed', 'bad')
      }
    } finally {
      setBusy(false)
    }
  }

  const play = async () => {
    setBusy(true)
    try {
      // Same record chase as versus: read the bar before the round rips.
      const best = await api.pullsBest().catch(() => ({ value: 0, bestPackTotal: 0 }))
      const res = await api.tournamentPlay()
      if (res.ok) {
        setPrevBestRound(best.value)
        setPrevBestRoundPack(best.bestPackTotal ?? 0)
        setPendingRound(res)
        refreshState()
      } else {
        toast(res.error ?? 'Round failed', 'bad')
        load()
      }
    } finally {
      setBusy(false)
    }
  }

  const withdraw = async () => {
    setBusy(true)
    try {
      await api.tournamentAbandon()
      toast('You withdrew — entry forfeited.', 'bad')
      refreshState()
      load()
    } finally {
      setBusy(false)
    }
  }

  if (pendingRound) {
    const recordCard = prevBestRound > 0 ? (pendingRound.mine ?? []).find((c) => c.value > prevBestRound) : undefined
    const packRecord = prevBestRoundPack > 0 && (pendingRound.myBestPack ?? 0) > prevBestRoundPack
    return (
      <div className={`pb-ceremony-page ${glowClass(!!recordCard, packRecord)}`}>
        <RecordMoment active={!!recordCard} value={recordCard?.value} />
        <RecordMoment active={packRecord} value={packRecord ? pendingRound.myBestPack : null} variant="pack" />
        <DuelTearStage
          label={pendingRound.product?.name ?? 'Booster pack'}
          symbol={symbols[pendingRound.product?.id ?? ''] ?? null}
          image={arts[pendingRound.product?.id ?? ''] ?? null}
          opponent={pendingRound.opponent}
          myTotal={pendingRound.myTotal}
          hasHit={(pendingRound.mine ?? []).some((c) => c.isHit)}
          onDone={() => { setResult(pendingRound); setPendingRound(null) }}
        />
      </div>
    )
  }

  if (result) return <TournamentCeremony result={result} onDone={() => { setResult(null); load() }} onOpenCard={onOpenCard} />

  if (!status) {
    return <UiEmpty icon="trophy" title="Setting up the bracket…" text="Reading active rounds, prizes and your rivals." />
  }

  if (!status.active) {
    const brackets: { icon: IconName; name: string; size: number; rounds: string; entry: number; prize: number; label: string }[] = [
      { icon: 'medal', name: 'Mini Invitational', size: 4, rounds: '2 rounds · booster rip → final bundle', entry: status.mini?.entry ?? 0, prize: status.mini?.prize ?? 0, label: 'four players' },
      { icon: 'trophy', name: 'Grand Slam', size: 8, rounds: '3 rounds · booster → bundle → ETB final', entry: status.grand?.entry ?? 0, prize: status.grand?.prize ?? 0, label: 'eight players' },
    ]
    return (
      <div className="pb-tournament">
        <div className="pb-tourn-list">
          {brackets.map((b) => (
            <article className="pb-tourn" key={b.name}>
              <span className="pb-tourn-icon" aria-hidden><Icon name={b.icon} size={22} /></span>
              <div className="pb-tourn-main">
                <b className="pb-tourn-name">{b.name}</b>
                <div className="pb-tourn-meta">{b.label} · {b.rounds}</div>
                <div className="pb-tourn-facts">
                  <span>entry <b>{fmtUsd(b.entry)}</b></span>
                  <span>champion <b className="pb-gold">{fmtUsd(b.prize)}</b></span>
                </div>
              </div>
              <button className="primary small pb-tourn-enter" disabled={busy} onClick={() => join(b.size)}>
                <Icon name="play" size={14} /> Enter
              </button>
            </article>
          ))}
        </div>
        <p className="pb-tourn-note">
          Single elimination — you rip every round, and whoever totals more keeps the pot. Your pulls stay yours either way.
        </p>
      </div>
    )
  }

  const nextMatch = status.bracket[status.round]?.find((s) => !s.winner && (s.a === '__you__' || s.b === '__you__'))
  const nextOpponentId = nextMatch ? (nextMatch.a === '__you__' ? nextMatch.b : nextMatch.a) : null
  const roundLabel = status.rounds[status.round]?.label ?? 'Final'

  return (
    <div className="pb-tournament">
      <section className="pb-slip is-ready" aria-label="Active tournament">
        <div className="pb-slip-top">
          <span className="pb-slip-tag"><Icon name="trophy" size={13} /> Active bracket</span>
          <span className="pb-slip-pot"><Icon name="users" size={13} /> {status.size} players</span>
        </div>
        <div className="pb-duel-title">
          <span className="pb-avatar" aria-hidden><Icon name="trophy" size={18} /></span>
          {status.title}
        </div>
        <div className="pb-duel-facts">
          <div><span>Round</span><b>{roundLabel}</b></div>
          <div><span>Prize</span><b className="pb-gold">{fmtUsd(status.prize)}</b></div>
          <div><span>Paid in</span><b>{fmtUsd(status.entry)}</b></div>
        </div>
        {nextOpponentId ? (
          <>
            <div className="pb-next-up">
              Next up: <b><Icon name={avatarIcon(nextOpponentId, names[nextOpponentId])} size={14} /> {names[nextOpponentId] ?? nextOpponentId}</b>
            </div>
            <div className="pb-actions">
              <button className="primary" disabled={busy} onClick={play}>
                {busy ? 'Ripping…' : <><Icon name="swords" size={16} /> Play the round</>}
              </button>
              <button className="small ghost" disabled={busy} onClick={withdraw}><Icon name="x" size={14} /> Withdraw</button>
            </div>
          </>
        ) : (
          <>
            <div className="pb-slip-note">Bracket complete.</div>
            <div className="pb-actions">
              <button className="small ghost" disabled={busy} onClick={withdraw}><Icon name="x" size={14} /> Withdraw</button>
            </div>
          </>
        )}
      </section>

      <BracketView bracket={status.bracket} names={names} />
    </div>
  )
}

function BracketView({ bracket, names }: { bracket: BracketSlot[][]; names: Record<string, string> }) {
  return (
    <div className="pb-bracket">
      {bracket.map((round, ri) => (
        <div key={ri} className="pb-bracket-round">
          <div className="pb-bracket-round-name">{ri === bracket.length - 1 ? 'Final' : `Round ${ri + 1}`}</div>
          <div className="pb-bracket-slots">
            {round.map((s, si) => {
              const live = s.a === '__you__' || s.b === '__you__'
              return (
                <div key={si} className={`pb-bracket-slot${live && !s.winner ? ' is-live' : ''}`}>
                  {(['a', 'b'] as const).map((side) => {
                    const out = s.winner && s.winner !== s[side]
                    const won = s.winner === s[side]
                    const label = stripEmoji(names[s[side]] ?? s[side] ?? '—')
                    return (
                      <div key={side} className={`pb-bracket-line${won ? ' is-won' : ''}${out ? ' is-out' : ''}`}>
                        <span className="pb-bracket-who">
                          <Icon name={avatarIcon(s[side], label)} size={12} />
                          <span>{label}</span>
                          {won && <Icon name="check" size={11} />}
                        </span>
                        <span className="pb-bracket-total">{side === 'a' ? (s.aTotal != null ? fmtUsd(s.aTotal) : '—') : (s.bTotal != null ? fmtUsd(s.bTotal) : '—')}</span>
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

function TournamentCeremony({ result, onDone, onOpenCard }: { result: TournamentPlayResult; onDone: () => void; onOpenCard: (id: string) => void }) {
  const mine = result.mine ?? []
  const theirs = result.theirs ?? []
  const chat = result.chat ?? []
  const steps = Math.max(mine.length, theirs.length) * 2
  const reduceMotion = useStore((s) => s.reduceMotion)
  const [revealed, setRevealed] = useState(reduceMotion ? steps : 0)
  const [finished, setFinished] = useState(reduceMotion)
  const [showVerdict, setShowVerdict] = useState(reduceMotion)
  const chatBoxRef = useRef<HTMLDivElement | null>(null)
  // One card per beat, alternating sides — a display now rips 360 cards a side,
  // so the beat compresses to keep a whole-box rip near a minute (booster duels
  // keep their original 1.1s cadence; Skip is always one click away).
  const beat = Math.max(110, Math.min(1100, Math.round(55000 / Math.max(1, steps))))

  useEffect(() => {
    if (reduceMotion) { setRevealed(steps); setFinished(true); setShowVerdict(true); return }
    if (revealed >= steps) { setFinished(true); return }
    const t = setTimeout(() => setRevealed((n) => Math.min(n + 1, steps)), revealed === 0 ? 900 : beat)
    return () => clearTimeout(t)
  }, [revealed, steps, beat, reduceMotion])

  useEffect(() => {
    if (finished && !showVerdict) {
      const t = setTimeout(() => setShowVerdict(true), 1600)
      return () => clearTimeout(t)
    }
  }, [finished, showVerdict])

  useEffect(() => { chatBoxRef.current?.scrollTo({ top: 999999, behavior: reduceMotion ? 'auto' : 'smooth' }) }, [revealed, finished, reduceMotion])

  const skip = () => { setRevealed(steps); setFinished(true); setShowVerdict(true) }

  const myShown = mine.filter((_, i) => 2 * i < revealed)
  const theirShown = theirs.filter((_, i) => 2 * i + 1 < revealed)
  const myTotal = Math.round(myShown.reduce((a, c) => a + c.value, 0) * 100) / 100
  const theirTotal = Math.round(theirShown.reduce((a, c) => a + c.value, 0) * 100) / 100
  const visibleChat = finished ? chat : chat.filter((l) => l.at < revealed)
  const opp = result.opponent
  const won = result.winner === 'player'

  return (
    <div className="pb-ceremony-page">
      <header className="pb-ceremony-head">
        <div className="pb-ceremony-head-main">
          <div className="pb-kicker">Pack Battles · Tournament</div>
          <h1 className="pb-title pb-ceremony-title">
            <Icon name={showVerdict ? (result.champion ? 'trophy' : won ? 'check-circle' : 'x-circle') : 'swords'} size={24} />
            {showVerdict ? (result.champion ? 'Champion!' : won ? 'Through!' : 'Eliminated') : 'Ripping…'}
          </h1>
          <div className="pb-sub">
            {result.roundLabel} vs <Icon name={avatarIcon(opp?.avatar, opp?.id)} size={14} /> {opp?.name}
          </div>
        </div>
        <div className="pb-ceremony-actions">
          {!finished && <button className="small pb-skip" onClick={skip}><Icon name="chevron-right" size={14} /> Skip reveal</button>}
        </div>
      </header>

      <section className="pb-ceremony-score" aria-label="Tournament totals">
        <div className="pb-score-main">
          <div className="pb-score-side">
            <span>Your rip</span>
            <b>{fmtUsd(myTotal)}</b>
          </div>
          <span className="pb-score-vs" aria-hidden><Icon name="swords" size={18} /></span>
          <div className="pb-score-side">
            <span>{opp?.name ?? 'Rival'}'s rip</span>
            <b>{fmtUsd(theirTotal)}</b>
          </div>
          {showVerdict && result.champion && (
            <div className="pb-score-side is-prize">
              <span>Prize</span>
              <b>+{fmtUsd(result.prizePaid ?? 0)}</b>
            </div>
          )}
        </div>
      </section>

      <div className="pb-ceremony-body">
        <section className="pb-pulls" aria-label="Your pulls">
          <h2 className="pb-pulls-title"><Icon name="package" size={15} /> Your pulls (kept)</h2>
          <div className="pb-pull-grid">
            {myShown.map((c, i) => (
              <button
                type="button"
                key={i}
                className="pb-pull"
                onClick={() => onOpenCard(c.cardId)}
                title={`${c.name} — ${fmtUsd(c.value)}`}
              >
                <CardImgById cardId={c.cardId} name={c.name} />
                <span className="pb-pull-meta">
                  <span className={`pb-pull-hit${c.isHit ? ' is-hit' : ''}`}>{c.isHit ? 'HIT' : '—'}</span>
                  <span>{fmtUsd(c.value)}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
        <aside className="pb-chat" aria-label="Crowd chat">
          <h2 className="pb-chat-title"><Icon name="message-circle" size={15} /> Crowd</h2>
          <div className="pb-chat-box" ref={chatBoxRef}>
            {visibleChat.map((l, i) => (
              <div key={i} className="pb-chat-line">
                <span className="pb-chat-avatar" aria-hidden><Icon name={avatarIcon(l.avatar, l.who)} size={14} /></span>
                <div className="pb-chat-text"><b>{l.who}</b> <span>{stripEmoji(l.text)}</span></div>
              </div>
            ))}
            {visibleChat.length === 0 && <div className="pb-chat-empty">chat is warming up…</div>}
          </div>
        </aside>
      </div>

      {showVerdict && (
        <div className="pb-ceremony-foot">
          <button className="primary" onClick={onDone}><Icon name="chevron-left" size={16} /> Back to the bracket</button>
        </div>
      )}
    </div>
  )
}

function BattleCeremony({ result, onDone, onOpenCard }: { result: BattleResult; onDone: () => void; onOpenCard: (id: string) => void }) {
  const mine = result.mine ?? []
  const theirs = result.theirs ?? []
  const chat = result.chat ?? []
  const steps = Math.max(mine.length, theirs.length) * 2
  const reduceMotion = useStore((s) => s.reduceMotion)
  const [revealed, setRevealed] = useState(reduceMotion ? steps : 0)
  const [finished, setFinished] = useState(reduceMotion)
  const [showVerdict, setShowVerdict] = useState(reduceMotion)
  const chatBoxRef = useRef<HTMLDivElement | null>(null)

  // Auto-play the rip cadence, alternating sides. The beat compresses for
  // big boxes (see `beat`) so a 36-pack display doesn't run 13 minutes of reveal.
  const beat = Math.max(110, Math.min(1100, Math.round(55000 / Math.max(1, steps))))

  useEffect(() => {
    if (reduceMotion) { setRevealed(steps); setFinished(true); setShowVerdict(true); return }
    if (revealed >= steps) { setFinished(true); return }
    const t = setTimeout(() => setRevealed((n) => Math.min(n + 1, steps)), revealed === 0 ? 900 : beat)
    return () => clearTimeout(t)
  }, [revealed, steps, beat, reduceMotion])

  // Let the finale chat land before the verdict stamps in.
  useEffect(() => {
    if (finished && !showVerdict) {
      const t = setTimeout(() => setShowVerdict(true), 1600)
      return () => clearTimeout(t)
    }
  }, [finished, showVerdict])

  useEffect(() => { chatBoxRef.current?.scrollTo({ top: 999999, behavior: reduceMotion ? 'auto' : 'smooth' }) }, [revealed, finished, reduceMotion])

  const skip = () => { setRevealed(steps); setFinished(true); setShowVerdict(true) }

  const myShown = mine.filter((_, i) => 2 * i < revealed)
  const theirShown = theirs.filter((_, i) => 2 * i + 1 < revealed)
  const myTotal = Math.round(myShown.reduce((a, c) => a + c.value, 0) * 100) / 100
  const theirTotal = Math.round(theirShown.reduce((a, c) => a + c.value, 0) * 100) / 100
  const visibleChat = finished ? chat : chat.filter((l) => l.at < revealed)
  const opp = result.opponent
  const won = result.winner === 'player'
  const turnLabel = finished
    ? 'Final totals'
    : revealed % 2 === 0 ? 'You rip…' : `${opp?.name ?? 'Rival'} rips…`

  const CardColumn = ({ title, cards, total, highlight }: { title: string; cards: BattleCard[]; total: number; highlight: boolean }) => (
    <section className="pb-pulls">
      <div className="pb-pulls-head">
        <h2 className="pb-pulls-title"><Icon name="package" size={15} /> {title}</h2>
        <span className={`pb-pulls-total${highlight && finished ? ' is-winner' : ''}`}>{fmtUsd(total)}</span>
      </div>
      <div className="pb-pull-grid">
        {cards.map((c, i) => (
          <button
            type="button"
            key={i}
            className="pb-pull"
            onClick={() => onOpenCard(c.cardId)}
            title={`${c.name} — ${fmtUsd(c.value)}`}
          >
            <CardImgById cardId={c.cardId} name={c.name} />
            <span className="pb-pull-meta">
              <span className={`pb-pull-hit${c.isHit ? ' is-hit' : ''}`}>{c.isHit ? 'HIT' : '—'}</span>
              <span>{fmtUsd(c.value)}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )

  return (
    <div className="pb-ceremony-page">
      <header className="pb-ceremony-head">
        <div className="pb-ceremony-head-main">
          <div className="pb-kicker">Pack battle · {result.grudgeMatch ? 'Grudge match' : 'Versus'}</div>
          <h1 className="pb-title pb-ceremony-title">
            <Icon name={showVerdict ? (won ? 'trophy' : 'x-circle') : 'swords'} size={24} />
            {showVerdict ? (won ? 'Victory!' : 'Defeat') : 'Ripping…'}
          </h1>
          <div className="pb-sub">
            {result.grudgeMatch && (
              <span className="pb-grudge-inline"><Icon name="flame" size={13} /> GRUDGE MATCH — stakes doubled · </span>
            )}
            {result.product?.name} vs <Icon name={avatarIcon(opp?.avatar, opp?.id)} size={14} /> {opp?.name}
            {showVerdict && result.tiebreak && ' — decided on best single card'}
          </div>
        </div>
        <div className="pb-ceremony-actions">
          {!finished && <button className="small pb-skip" onClick={skip}><Icon name="chevron-right" size={14} /> Skip reveal</button>}
        </div>
      </header>

      <section className="pb-ceremony-score" aria-label="Duel totals">
        <div className="pb-turn-line"><Icon name={finished ? 'circle-check' : 'play'} size={14} /> {turnLabel}</div>
        <div className="pb-score-main">
          <div className="pb-score-side">
            <span>Your rip</span>
            <b>{fmtUsd(myTotal)}</b>
          </div>
          <span className="pb-score-vs" aria-hidden><Icon name="swords" size={18} /></span>
          <div className="pb-score-side">
            <span>{opp?.name ?? 'Rival'}'s rip</span>
            <b>{fmtUsd(theirTotal)}</b>
          </div>
          {showVerdict && (
            <div className={`pb-score-side ${won ? 'is-prize' : 'is-loss'}`}>
              <span>{won ? 'Pot won' : 'Stake lost'}</span>
              <b>{signedUsd(result.net ?? 0)}</b>
            </div>
          )}
        </div>
      </section>

      <div className="pb-ceremony-body is-duel">
        {CardColumn({ title: 'Your pulls (kept)', cards: myShown, total: myTotal, highlight: won })}
        {CardColumn({ title: `${opp?.name ?? 'Rival'}'s pulls (theirs to keep)`, cards: theirShown, total: theirTotal, highlight: !won })}
        <aside className="pb-chat" aria-label="Spectator chat">
          <h2 className="pb-chat-title"><Icon name="message-circle" size={15} /> Spectators</h2>
          <div className="pb-chat-box" ref={chatBoxRef}>
            {visibleChat.map((l, i) => (
              <div key={i} className="pb-chat-line">
                <span className="pb-chat-avatar" aria-hidden><Icon name={avatarIcon(l.avatar, l.who)} size={14} /></span>
                <div className="pb-chat-text"><b>{l.who}</b> <span>{stripEmoji(l.text)}</span></div>
              </div>
            ))}
            {visibleChat.length === 0 && <div className="pb-chat-empty">chat is warming up…</div>}
          </div>
        </aside>
      </div>

      {showVerdict && (
        <div className="pb-ceremony-foot">
          <button className="primary" onClick={onDone}><Icon name="chevron-left" size={16} /> Back to the lobby</button>
        </div>
      )}
    </div>
  )
}

function CardImgById({ cardId, name }: { cardId: string; name: string }) {
  const [src, setSrc] = useState<string | null>(imgCache.get(cardId) ?? null)
  useEffect(() => {
    if (imgCache.has(cardId)) { setSrc(imgCache.get(cardId) ?? null); return }
    if (imgPending.has(cardId)) return
    imgPending.add(cardId)
    api.cardDetail(cardId)
      .then((d) => { imgCache.set(cardId, d.card.image_small); imgWaiters.forEach((n) => n()); imgPending.delete(cardId) })
      .catch(() => { imgCache.set(cardId, null); imgPending.delete(cardId) })
  }, [cardId])
  useEffect(() => {
    const notify = () => setSrc(imgCache.get(cardId) ?? null)
    imgWaiters.add(notify)
    return () => { imgWaiters.delete(notify) }
  }, [cardId])
  return <CardImg src={src} alt={name} cardId={cardId} />
}

const imgCache = new Map<string, string | null>()
const imgPending = new Set<string>()
const imgWaiters = new Set<() => void>()

// ---------------------------------------------------------------------------
// DuelTearStage — both packs on the table before the duel resolves. You tear
// yours (pointer or keyboard); the rival's rips itself a beat later. Skippers
// (Space on the stage) rip everything at once.
// ---------------------------------------------------------------------------

function DuelTearStage({ label, symbol, image, opponent, onDone, myTotal = 0, hasHit = false }: { label: string; symbol: string | null; image: string | null; opponent?: { id: string; name: string; avatar: string; style: string }; onDone: () => void; myTotal?: number; hasHit?: boolean }) {
  const [mineTorn, setMineTorn] = useState(false)
  const [theirsTorn, setTheirsTorn] = useState(false)
  const [count, setCount] = useState(0)

  // Choreography: your rip → 400ms beat → the rival's auto-rip → 620ms → resolve.
  useEffect(() => {
    if (!mineTorn) return
    const t = setTimeout(() => setTheirsTorn(true), 400)
    return () => clearTimeout(t)
  }, [mineTorn])
  useEffect(() => {
    if (!theirsTorn) return
    const t = setTimeout(onDone, 620)
    return () => clearTimeout(t)
  }, [theirsTorn, onDone])

  // The resolution stinger: scaled to YOUR total, win or lose — the duel's
  // price of admission deserves a note, big pulls deserve the fanfare.
  useEffect(() => {
    if (!mineTorn || !theirsTorn) return
    hitStinger(myTotal, hasHit)
  }, [mineTorn, theirsTorn, myTotal, hasHit])

  const skipAll = useCallback(() => { setMineTorn(true); setTheirsTorn(true); setCount((c) => c + 1000) }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === ' ' && !mineTorn) { e.preventDefault(); skipAll() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mineTorn, skipAll])

  const opp = opponent
  return (
    <div className="po-stage pb-tear" onDoubleClick={skipAll} title="Double-click to skip the tear">
      <div className="pb-tear-row">
        <div className="pb-tear-side">
          <div className="pb-tear-label"><Icon name="user" size={13} /> Your rip</div>
          <TearPack
            symbolUrl={symbol}
            imageUrl={image}
            name={label}
            sub="tear it yourself"
            ariaLabel={`Tear open your ${label} — press Enter or Space`}
            onTorn={() => setMineTorn(true)}
            globalEnter
          />
          {mineTorn && (
            <div className="pb-ripped"><Icon name="check" size={13} /> ripped</div>
          )}
        </div>
        <div className="pb-tear-vs" aria-hidden><Icon name="swords" size={26} /></div>
        <div className="pb-tear-side">
          <div className="pb-tear-label">
            <Icon name={avatarIcon(opp?.avatar, opp?.id)} size={13} />
            {opp?.name ? `${opp.name}'s rip` : 'Rival\'s rip'}
          </div>
          <TearPack
            key={`rival-${count}`}
            symbolUrl={symbol}
            imageUrl={image}
            name={label}
            sub={`${opp?.name ?? 'rival'} is ripping…`}
            ariaLabel={`${opp?.name ?? 'Rival'} is tearing their ${label}`}
            onTorn={() => {}}
            autoRip={mineTorn}
          />
        </div>
      </div>
      <div className="pb-tear-hint">
        <Icon name="info" size={13} />
        {mineTorn ? 'The duel resolves…' : 'Tear your pack — double-click (or Space) to skip'}
      </div>
    </div>
  )
}
