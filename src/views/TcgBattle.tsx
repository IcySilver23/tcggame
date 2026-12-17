import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  api,
  type TcgBattleAction,
  type TcgBattleCard,
  type TcgBattleHistoryRow,
  type TcgBattleLogEntry,
  type TcgBattleView,
  type TcgDeckValidation,
  type TcgDecksResponse,
  type TcgFormat,
  type TcgOwnedCard,
  type TcgRankedState,
  type TcgSavedDeck,
} from '../api'
import { CardImg, EmptyState, LoadFailure, SearchInput, fmtDate, matchesQuery } from '../components'
import { useStore } from '../store'

// ---------------------------------------------------------------------------
// TCG Battle — the playable card game tab inside Pack Battles.
//
// The deck builder reads owned collection copies, validates through the server
// and saves named decks. A battle is played one action at a time against the
// Rival Trainer; the server keeps the hidden hand and deck order, runs the AI
// turn, saves the finished result and writes the activity line.
// ---------------------------------------------------------------------------

const OPPONENT_NAME = 'Rival Trainer'
const TIER_NAMES: Record<string, string> = {
  rookie: 'Rookie AI',
  veteran: 'Veteran AI',
  champion: 'Champion AI',
}

function tierName(id: string | null): string {
  return id ? TIER_NAMES[id] ?? id : 'AI'
}

function fmtSeasonDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
}

const TYPE_ICON: Record<string, string> = {
  Lightning: '⚡',
  Fighting: '🥊',
  Fire: '🔥',
  Water: '💧',
  Grass: '🌿',
  Psychic: '🔮',
  Darkness: '🌑',
  Metal: '⚙️',
  Dragon: '🐉',
  Fairy: '✨',
  Colorless: '⭐',
}

function typeText(type: string): string {
  return `${TYPE_ICON[type] ?? '•'} ${type}`
}

function isBasicPokemon(card: TcgBattleCard): boolean {
  return card.supertype === 'Pokémon' && card.stage === 'Basic'
}

function isBasicEnergy(card: TcgBattleCard): boolean {
  return card.supertype === 'Energy' && (!card.effect || !card.effect.trim()) && card.types.length === 1
}

function canPay(active: TcgBattleView['player']['active'], cost: string[], cards: Record<string, TcgBattleCard>): boolean {
  if (!active) return false
  const available = new Map<string, number>()
  for (const id of active.energy) {
    const type = cards[id]?.types[0]
    if (type) available.set(type, (available.get(type) ?? 0) + 1)
  }
  let colorless = 0
  for (const need of cost) {
    if (need === 'Colorless') {
      colorless++
      continue
    }
    const count = available.get(need) ?? 0
    if (count <= 0) return false
    available.set(need, count - 1)
  }
  let left = 0
  for (const count of available.values()) left += count
  return left >= colorless
}

function cardName(cards: Record<string, TcgBattleCard>, value: unknown): string {
  return typeof value === 'string' ? cards[value]?.name ?? value : '?'
}

function describeLog(entry: TcgBattleLogEntry, cards: Record<string, TcgBattleCard>): string {
  const who = entry.side === 'player' ? 'You' : 'Rival'
  const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
  switch (entry.type) {
    case 'setup': {
      const mulligans = Number(entry.mulligans ?? 0)
      return `${who} set ${cardName(cards, entry.active)} as Active${mulligans > 0 ? ` after ${mulligans} mulligan${mulligans === 1 ? '' : 's'}` : ''}.`
    }
    case 'mulligan':
      return `${who} mulligan (${text(entry.mulligans)}).`
    case 'draw':
      return entry.hidden ? `${who} drew a card.` : `${who} drew ${cardName(cards, entry.cardId)}.`
    case 'draw-skip':
      return `${who} had no card to draw.`
    case 'attach':
      return `${who} attached ${cardName(cards, entry.cardId)} to ${cardName(cards, entry.target)}.`
    case 'attack': {
      const weakness = entry.weakness ? ' Weakness applied.' : ''
      const resistance = entry.resistance ? ' Resistance applied.' : ''
      return `${who}'s ${cardName(cards, entry.attackerId)} used ${text(entry.attack)} for ${text(entry.damage)} damage.${weakness}${resistance}`
    }
    case 'knockout':
      return `${cardName(cards, entry.knockout)} was knocked out. ${entry.winner === 'player' ? 'You win!' : 'Rival wins.'}`
    case 'retreat':
      return `${who} retreated ${cardName(cards, entry.fromCardId)} and sent out ${cardName(cards, entry.toCardId)}.`
    case 'pass':
      return `${who} passed.`
    default:
      return `${who}: ${entry.type}`
  }
}

function HpBar({ hp, maxHp }: { hp: number; maxHp: number }) {
  const pct = maxHp > 0 ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0
  const color = pct > 50 ? 'var(--green)' : pct > 20 ? 'var(--yellow)' : 'var(--red)'
  return (
    <div className="tcg-hp">
      <div className="tcg-hp-label"><span>HP</span><b>{hp} / {maxHp}</b></div>
      <div className="tcg-hp-bar"><span style={{ width: `${pct}%`, background: color }} /></div>
    </div>
  )
}

function ActivePanel({
  label,
  active,
  card,
  cards,
  player,
  busy,
  canAct,
  canAttack,
  onAction,
}: {
  label: string
  active: TcgBattleView['player']['active']
  card: TcgBattleCard | null
  cards: Record<string, TcgBattleCard>
  player: boolean
  busy: boolean
  canAct: boolean
  canAttack: boolean
  onAction: (action: TcgBattleAction) => void
}) {
  if (!active || !card) {
    return (
      <div className="tcg-side">
        <div className="tcg-side-head"><b>{label}</b></div>
        <div className="home-mini">No Active Pokémon.</div>
      </div>
    )
  }
  return (
    <div className="tcg-side">
      <div className="tcg-side-head">
        <b>{label}</b>
        <span className="faint small">{card.supertype}{card.stage ? ` · ${card.stage}` : ''}</span>
      </div>
      <div className="tcg-active">
        <div className="tcg-active-art">
          <CardImg src={card.imageSmall} alt={card.name} cardId={card.id} rarity={card.rarity} />
        </div>
        <div className="tcg-active-info">
          <div className="tcg-active-name">{card.name}</div>
          <div className="faint small">{card.types.map(typeText).join(' · ') || 'No type'}</div>
          <HpBar hp={active.hp} maxHp={active.maxHp} />
          <div className="tcg-energy">
            {active.energy.length === 0 ? (
              <span className="faint small">No attached Energy</span>
            ) : (
              active.energy.map((id, i) => {
                const energy = cards[id]
                return (
                  <span className="tcg-energy-chip" key={`${id}-${i}`} title={energy?.name ?? id}>
                    {TYPE_ICON[energy?.types[0] ?? ''] ?? '•'} {energy?.types[0] ?? 'Energy'}
                  </span>
                )
              })
            )}
          </div>
          <div className="tcg-stats">
            <div className="tcg-stat"><span>Weakness</span><b>{card.weaknesses.map((w) => `${w.type} ${w.value}`).join(', ') || '—'}</b></div>
            <div className="tcg-stat"><span>Resistance</span><b>{card.resistances.map((r) => `${r.type} ${r.value}`).join(', ') || '—'}</b></div>
            <div className="tcg-stat"><span>Retreat</span><b>{card.retreat ?? '—'}</b></div>
          </div>
          <div className="tcg-attacks">
            {card.attacks.length === 0 && <span className="faint small">No attacks.</span>}
            {card.attacks.map((attack) => {
              const supported = attack.supported && attack.baseDamage != null
              const payable = canPay(active, attack.cost, cards)
              const disabled = !player || busy || !canAct || !canAttack || !supported || !payable
              const reason = !supported
                ? 'Battle-lite does not apply attack effects or variable damage.'
                : !payable
                  ? 'Not enough attached Energy.'
                  : !canAttack
                    ? 'Already attacked this turn.'
                    : !canAct
                      ? 'Not your turn.'
                      : 'Use this attack.'
              return (
                <div className="tcg-attack" key={attack.index}>
                  <div className="grow">
                    <div className="small"><b>{attack.name}</b> <span className="faint">· {attack.cost.map(typeText).join(' + ') || 'Free'} · {attack.baseDamage ?? '—'} damage</span></div>
                    {attack.effect && <div className="faint small">{attack.effect}</div>}
                    {!supported && <div className="faint small">Not supported in battle-lite.</div>}
                  </div>
                  {player && (
                    <button
                      className="small primary"
                      disabled={disabled}
                      title={reason}
                      onClick={() => onAction({ type: 'attack', attackIndex: attack.index })}
                    >
                      Attack
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

export function BattleBoard({
  battle,
  busy,
  onAction,
  onClear,
  onRematch,
  clearLabel,
}: {
  battle: TcgBattleView
  busy: boolean
  onAction: (action: TcgBattleAction) => void
  onClear: () => void
  onRematch?: () => void
  clearLabel?: string
}) {
  const finishedClearLabel = clearLabel ?? 'Back to decks'
  const cards = battle.cards
  const playerActive = battle.player.active
  const opponentActive = battle.opponent.active
  const playerCard = playerActive ? cards[playerActive.cardId] ?? null : null
  const opponentCard = opponentActive ? cards[opponentActive.cardId] ?? null : null
  const playerTurn = battle.current === 'player' && !battle.finished
  const canAttach = playerTurn && !battle.flags.attached
  const canRetreat =
    playerTurn &&
    !battle.flags.retreated &&
    Boolean(playerActive && playerCard && playerCard.retreat != null && playerActive.energy.length >= playerCard.retreat)
  const canAttack = playerTurn && !battle.flags.attacked

  return (
    <div className="tcg-board-wrap">
      <div className="panel tcg-board-head">
        <div>
          <div className="home-kicker">
            {battle.mode === 'ranked' ? 'Ranked TCG Battle' : battle.mode === 'tournament' ? 'TCG Tournament' : 'TCG Battle'}
          </div>
          <h2 style={{ margin: '2px 0 0', padding: 0, border: 0 }}>{battle.deckName} <span className="faint">vs</span> {battle.opponentName}</h2>
          <div className="faint small">
            Turn {battle.turn} · {battle.finished ? 'Battle finished' : battle.current === 'player' ? 'Your turn' : 'Rival turn'}
            {battle.mode === 'ranked' && battle.opponentTier ? ` · ${tierName(battle.opponentTier)}` : ''}
          </div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {battle.mode === 'ranked' && <span className="badge">Ranked</span>}
          {battle.mode === 'tournament' && <span className="badge">Tournament</span>}
          <span className="badge">Deck {battle.player.deckCount}</span>
          <span className="badge">Hand {battle.player.handCount}</span>
          <button className="small ghost" disabled={busy} onClick={onClear}>{battle.finished ? finishedClearLabel : 'Concede'}</button>
        </div>
      </div>

      {battle.finished && (
        <div className={`panel tcg-result ${battle.winner === 'player' ? 'win' : 'lose'}`}>
          <div className="tcg-result-title">{battle.winner === 'player' ? '🏆 You win!' : '💀 You lose'}</div>
          {battle.mode === 'ranked' && battle.ratingBefore != null && battle.ratingAfter != null && (
            <div className="tcg-ranked-result small">
              Rating {battle.ratingBefore} → {battle.ratingAfter} ({battle.ratingDelta != null && battle.ratingDelta >= 0 ? '+' : ''}{battle.ratingDelta ?? 0})
              {battle.divisionBefore && battle.divisionAfter && battle.divisionBefore !== battle.divisionAfter
                ? ` · ${battle.divisionBefore} → ${battle.divisionAfter}`
                : ''}
            </div>
          )}
          <div className="small">
            The result is saved to battle history{battle.savedBattleId ? ` (#${battle.savedBattleId})` : ''} and the activity feed.
            {battle.mode === 'ranked' ? ' The ranked ladder is updated.' : ''}
            {battle.mode === 'tournament' ? ' The tournament bracket is updated.' : ''}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            {onRematch && <button className="primary small" disabled={busy} onClick={onRematch}>Rematch</button>}
            <button className="small" disabled={busy} onClick={onClear}>{finishedClearLabel}</button>
            <button className="small ghost" onClick={() => { window.location.hash = '#/home' }}>See activity →</button>
          </div>
        </div>
      )}

      <div className="tcg-board">
        <ActivePanel
          label={`${battle.opponentAvatar} ${battle.opponentName}`}
          active={opponentActive}
          card={opponentCard}
          cards={cards}
          player={false}
          busy={busy}
          canAct={false}
          canAttack={false}
          onAction={onAction}
        />
        <ActivePanel
          label="You"
          active={playerActive}
          card={playerCard}
          cards={cards}
          player
          busy={busy}
          canAct={playerTurn}
          canAttack={canAttack}
          onAction={onAction}
        />
      </div>

      <div className="panel tcg-hand-panel">
        <div className="home-sec-head">
          <b className="small">🖐 Your hand</b>
          <span className="faint small">{battle.player.handCount} card{battle.player.handCount === 1 ? '' : 's'} · {battle.player.deckCount} in deck</span>
        </div>
        {battle.player.hand.length === 0 ? (
          <div className="home-mini">Your hand is empty.</div>
        ) : (
          <div className="tcg-hand">
            {battle.player.hand.map((id, index) => {
              const card = cards[id]
              if (!card) return null
              const energy = isBasicEnergy(card)
              const basic = isBasicPokemon(card)
              return (
                <div className="tcg-hand-card" key={`${id}-${index}`}>
                  <CardImg src={card.imageSmall} alt={card.name} cardId={card.id} rarity={card.rarity} />
                  <div className="small"><b>{card.name}</b></div>
                  <div className="faint small">{card.supertype}{card.types[0] ? ` · ${typeText(card.types[0])}` : ''}</div>
                  {energy && (
                    <button
                      className="small primary"
                      disabled={busy || !canAttach}
                      title={canAttach ? 'Attach this Energy to your Active Pokémon.' : battle.flags.attached ? 'You already attached Energy this turn.' : 'Not your turn.'}
                      onClick={() => onAction({ type: 'attach', handIndex: index })}
                    >
                      Attach Energy
                    </button>
                  )}
                  {basic && (
                    <button
                      className="small"
                      disabled={busy || !canRetreat}
                      title={canRetreat ? 'Retreat your Active Pokémon. Battle-lite has no Bench: the old Active returns to hand.' : 'Retreat needs enough attached Energy and a Basic Pokémon in hand.'}
                      onClick={() => onAction({ type: 'retreat', handIndex: index })}
                    >
                      Retreat to this
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
        <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <button className="small" disabled={busy || !playerTurn} onClick={() => onAction({ type: 'pass' })}>Pass turn</button>
          <span className="faint small">
            {battle.flags.attached ? 'Energy attached.' : 'You may attach one Energy.'} {battle.flags.attacked ? 'Attack used.' : 'You may attack once.'}
          </span>
        </div>
      </div>

      <div className="panel tcg-log-panel">
        <div className="home-sec-head">
          <b className="small">📜 Battle log</b>
          <span className="faint small">{battle.log.length} events</span>
        </div>
        <div className="tcg-log">
          {battle.log.slice(-60).map((entry, i) => (
            <div className="tcg-log-line" key={i}>{describeLog(entry, cards)}</div>
          ))}
        </div>
      </div>
    </div>
  )
}

function BattleHistory({ history }: { history: TcgBattleHistoryRow[] }) {
  return (
    <div className="panel tcg-history">
      <div className="home-sec-head">
        <b className="small">📜 Battle history</b>
        <span className="faint small">{history.length} saved battle{history.length === 1 ? '' : 's'}</span>
      </div>
      {history.length === 0 ? (
        <div className="home-mini">No finished battles yet. Start one from a legal saved deck.</div>
      ) : (
        <div className="stack">
          {history.map((row) => (
            <div className="row" key={row.id} style={{ gap: 10 }}>
              <span>{row.winner === 'player' ? '🏆' : '💀'}</span>
              <span className="grow small">
                {row.winner === 'player' ? 'Win' : 'Loss'} ·{' '}
                {row.mode === 'ranked'
                  ? `Ranked vs ${row.opponentName ?? tierName(row.opponentTier)}`
                  : row.mode === 'tournament'
                    ? `Tournament vs ${row.opponentName ?? 'Opponent'}`
                    : `Casual vs ${row.opponentName ?? OPPONENT_NAME}`} · {row.turns} turn{row.turns === 1 ? '' : 's'} · {row.format}
                {row.mode === 'ranked' && row.ratingDelta != null && (
                  <span className="faint"> · rating {row.ratingDelta >= 0 ? '+' : ''}{row.ratingDelta}{row.ratingAfter != null ? ` → ${row.ratingAfter}` : ''}</span>
                )}
              </span>
              <span className="faint small" title={row.createdAt}>{fmtDate(row.createdAt)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function RankedPanel({
  ranked,
  busy,
  onClaim,
}: {
  ranked: TcgRankedState
  busy: boolean
  onClaim: (rewardId: string) => void
}) {
  const { season, division, rewards, seasons } = ranked
  const nextAt = division.nextAt
  const progress = nextAt
    ? Math.max(0, Math.min(100, ((ranked.rating - division.minRating) / (nextAt - division.minRating)) * 100))
    : 100
  const past = seasons.filter((entry) => !entry.current).slice(0, 6)
  return (
    <div className="panel tcg-ranked">
      <div className="home-sec-head">
        <b className="small">🏅 Ranked ladder</b>
        <span className="faint small">
          Season {season.number} · {fmtSeasonDate(season.start)} → {fmtSeasonDate(season.end)} ·{' '}
          {season.daysLeft === 0 ? 'ends today' : `${season.daysLeft} day${season.daysLeft === 1 ? '' : 's'} left`}
        </span>
      </div>
      <div className="tcg-ranked-top">
        <div className="tcg-ranked-rating">
          <span className="faint small">Rating</span>
          <b>{ranked.rating}</b>
          <span className="badge">{division.icon} {division.name}</span>
        </div>
        <div className="tcg-ranked-meta">
          <div><span className="faint small">Record</span><b>{ranked.wins}–{ranked.losses}</b></div>
          <div><span className="faint small">Streak</span><b>{ranked.streak > 0 ? `🔥 ${ranked.streak}` : '—'}</b></div>
          <div><span className="faint small">Season best</span><b>{ranked.peakRating}</b></div>
          <div><span className="faint small">Best streak</span><b>{ranked.bestStreak}</b></div>
        </div>
      </div>
      {nextAt ? (
        <div className="tcg-ranked-progress">
          <div className="tcg-hp-label"><span>Next division</span><b>{nextAt} rating</b></div>
          <div className="tcg-hp-bar"><span style={{ width: `${progress}%`, background: 'var(--yellow)' }} /></div>
        </div>
      ) : (
        <div className="faint small" style={{ marginTop: 8 }}>Top division reached.</div>
      )}
      <div className="tcg-ranked-next small">
        <b>Next opponent:</b> {ranked.opponent.avatar} {ranked.opponent.name} · {ranked.opponent.rating} rating. Ranked matches use AI tiers; live multiplayer is not in this slice.
      </div>
      <div className="tcg-ranked-rule faint small">{ranked.resetRule}</div>
      <div className="tcg-ranked-rewards">
        <b className="small">Season rewards</b>
        <div className="faint small">Cash or existing Pack Shop products only. No exclusive cards.</div>
        <div className="tcg-ranked-reward-list">
          {rewards.map((reward) => (
            <div className={`tcg-ranked-reward${reward.claimed ? ' claimed' : reward.eligible ? ' ready' : ''}`} key={reward.id}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="small"><b>{reward.label}</b></div>
                <div className="faint small">{reward.description}</div>
              </div>
              {reward.claimed ? (
                <span className="badge">Claimed</span>
              ) : (
                <button
                  className="small primary"
                  disabled={busy || !reward.eligible}
                  title={reward.eligible ? 'Claim this reward.' : 'Not unlocked yet.'}
                  onClick={() => onClaim(reward.id)}
                >
                  Claim
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
      {past.length > 0 && (
        <div className="tcg-ranked-past">
          <b className="small">Past seasons</b>
          <div className="stack" style={{ marginTop: 6 }}>
            {past.map((entry) => (
              <div className="row" key={entry.key} style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className="grow small">Season {entry.number} · {fmtSeasonDate(entry.start)} → {fmtSeasonDate(entry.end)}</span>
                <span className="badge">{entry.division.icon} {entry.division.name}</span>
                <span className="small">{entry.rating} rating · {entry.wins}–{entry.losses} · best {entry.peakRating}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function TcgBattleTab() {
  const { toast, refreshState } = useStore()
  const [data, setData] = useState<TcgDecksResponse | null>(null)
  const [history, setHistory] = useState<TcgBattleHistoryRow[]>([])
  const [ranked, setRanked] = useState<TcgRankedState | null>(null)
  const [battle, setBattle] = useState<TcgBattleView | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [busy, setBusy] = useState(false)
  const [selectedDeckId, setSelectedDeckId] = useState<number | null>(null)
  const [builderOpen, setBuilderOpen] = useState(false)
  const [deckName, setDeckName] = useState('')
  const [deckCards, setDeckCards] = useState<string[]>([])
  const [deckFormat, setDeckFormat] = useState<TcgFormat>('expanded')
  const [validation, setValidation] = useState<TcgDeckValidation | null>(null)
  const [validating, setValidating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [cardQuery, setCardQuery] = useState('')
  const [playableOnly, setPlayableOnly] = useState(true)

  const load = useCallback(async () => {
    try {
      const [decksRes, hist, activeRes, rankedRes] = await Promise.all([
        api.tcgDecks(),
        api.tcgBattleHistory(),
        api.tcgActiveBattle(),
        api.tcgRanked(),
      ])
      setData(decksRes)
      setHistory(hist)
      setRanked(rankedRes)
      setBattle(activeRes.battle)
      setStatus('ready')
      setSelectedDeckId((cur) => cur ?? decksRes.decks.find((deck) => deck.validation?.ok)?.id ?? decksRes.decks[0]?.id ?? null)
    } catch {
      setStatus('error')
    }
  }, [])

  useEffect(() => { load() }, [load])

  const refreshHistory = useCallback(async () => {
    try { setHistory(await api.tcgBattleHistory()) } catch { /* keep the old list */ }
  }, [])

  const refreshRanked = useCallback(async () => {
    try { setRanked(await api.tcgRanked()) } catch { /* keep the old ladder */ }
  }, [])

  useEffect(() => {
    if (!builderOpen) return
    let cancelled = false
    setValidating(true)
    const timer = setTimeout(() => {
      api.tcgValidateDeck(deckCards, deckFormat)
        .then((next) => { if (!cancelled) setValidation(next) })
        .catch(() => {
          if (!cancelled) setValidation({ ok: false, reasons: ['Could not validate the deck.'], count: deckCards.length, format: deckFormat })
        })
        .finally(() => { if (!cancelled) setValidating(false) })
    }, 120)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [builderOpen, deckCards, deckFormat])

  const owned = data?.owned ?? []
  const ownedById = useMemo(() => new Map(owned.map((card) => [card.cardId, card])), [owned])
  const deckCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const id of deckCards) counts.set(id, (counts.get(id) ?? 0) + 1)
    return counts
  }, [deckCards])
  const shownOwned = useMemo(
    () =>
      owned.filter((card) => {
        if (playableOnly && !card.hasCombat) return false
        return matchesQuery(card, cardQuery, (c) => [c.name, c.setId, c.number])
      }),
    [owned, cardQuery, playableOnly],
  )
  const deckGroups = useMemo(() => {
    const counts = new Map<string, number>()
    for (const id of deckCards) counts.set(id, (counts.get(id) ?? 0) + 1)
    return [...counts.entries()].map(([cardId, count]) => ({
      cardId,
      count,
      card: ownedById.get(cardId) ?? null,
    }))
  }, [deckCards, ownedById])

  const startBattle = async (deckId: number, mode: 'casual' | 'ranked' = 'casual') => {
    setBusy(true)
    try {
      const res = await api.tcgStartBattle(deckId, mode)
      if (res.ok) {
        setBattle(res.battle)
        setBuilderOpen(false)
        await refreshHistory()
        refreshState()
        toast(mode === 'ranked' ? 'Ranked battle started.' : 'Battle started.', 'good')
      } else {
        toast(res.error, 'bad')
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not start the battle.', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const act = async (action: TcgBattleAction) => {
    if (!battle || busy) return
    setBusy(true)
    try {
      const res = await api.tcgBattleAction(action)
      if (res.ok) {
        setBattle(res.battle)
        if (res.battle.finished) {
          await refreshHistory()
          await refreshRanked()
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
    if (battle && !battle.finished && !window.confirm('Leave this battle? It will not be saved.')) return
    setBusy(true)
    try {
      await api.tcgClearBattle()
      setBattle(null)
      await refreshHistory()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not close the battle.', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const rematch = async () => {
    if (battle && battle.mode !== 'tournament') await startBattle(battle.deckId, battle.mode)
  }

  const claimReward = async (rewardId: string) => {
    setBusy(true)
    try {
      const res = await api.tcgClaimRankedReward(rewardId)
      if (res.ok) {
        setRanked(res.state)
        refreshState()
        toast('Ranked reward claimed.', 'good')
      } else {
        toast(res.error, 'bad')
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not claim the reward.', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const editDeck = (deck: TcgSavedDeck) => {
    setDeckName(deck.name)
    setDeckCards([...deck.cards])
    setDeckFormat(deck.format)
    setValidation(deck.validation ?? null)
    setSelectedDeckId(deck.id)
    setBuilderOpen(true)
  }

  const newDeck = () => {
    setDeckName('')
    setDeckCards([])
    setDeckFormat('expanded')
    setValidation(null)
    setBuilderOpen(true)
  }

  const addCard = (card: TcgOwnedCard) => {
    setDeckCards((prev) => {
      if (prev.length >= 60) return prev
      const count = prev.filter((id) => id === card.cardId).length
      if (count >= card.owned) return prev
      return [...prev, card.cardId]
    })
  }

  const removeCard = (cardId: string) => {
    setDeckCards((prev) => {
      const index = prev.lastIndexOf(cardId)
      if (index < 0) return prev
      return [...prev.slice(0, index), ...prev.slice(index + 1)]
    })
  }

  const saveDeck = async () => {
    setSaving(true)
    try {
      const res = await api.tcgSaveDeck(deckName, deckCards, deckFormat)
      if (res.ok) {
        toast(`Saved ${res.deck.name}.`, 'good')
        setSelectedDeckId(res.deck.id)
        setBuilderOpen(false)
        await load()
      } else {
        setValidation({ ok: false, reasons: res.reasons, count: deckCards.length, format: deckFormat })
        toast(res.reasons[0] ?? 'Deck is not legal.', 'bad')
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save the deck.', 'bad')
    } finally {
      setSaving(false)
    }
  }

  const deleteDeck = async (deck: TcgSavedDeck) => {
    if (!window.confirm(`Delete "${deck.name}"?`)) return
    try {
      await api.tcgDeleteDeck(deck.id)
      if (selectedDeckId === deck.id) setSelectedDeckId(null)
      await load()
      toast(`Deleted ${deck.name}.`, 'info')
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not delete the deck.', 'bad')
    }
  }

  if (status === 'error') {
    return <LoadFailure what="the TCG Battle hub" sub="The local server did not answer. No battle was started." onRetry={() => { setStatus('loading'); load() }} />
  }
  if (status === 'loading' || !data) {
    return <EmptyState icon="⚔️" text="Opening TCG Battle…" sub="Reading your saved decks, owned cards and battle history." />
  }

  const playableOwned = owned.filter((card) => card.hasCombat).length

  return (
    <div className="tcg-hub">
      {battle && battle.mode === 'tournament' ? (
        <div className="panel">
          <div className="home-sec-head">
            <b className="small">🏆 TCG Tournament battle in progress</b>
          </div>
          <div className="small">You have an active TCG tournament battle. Open the TCG Tournament tab to continue it.</div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="small primary" onClick={() => { window.location.hash = '#/battles/tcg-tournament' }}>Open TCG Tournament →</button>
          </div>
        </div>
      ) : battle ? (
        <BattleBoard battle={battle} busy={busy} onAction={act} onClear={clearBattle} onRematch={rematch} />
      ) : (
        <>
          <div className="panel tcg-hub-head">
            <div>
              <div className="home-kicker">TCG Battle</div>
              <div className="small" style={{ marginTop: 4 }}>
                Build a 60-card deck from cards you own, then battle the Rival Trainer or climb the ranked ladder. Cards are never consumed.
              </div>
              <div className="faint small" style={{ marginTop: 4 }}>
                {playableOwned} owned card{playableOwned === 1 ? '' : 's'} with combat data · {data.decks.length} saved deck{data.decks.length === 1 ? '' : 's'}
              </div>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="primary small" onClick={newDeck}>Build a deck</button>
              {builderOpen && <button className="small ghost" onClick={() => setBuilderOpen(false)}>Close builder</button>}
            </div>
          </div>

          {!builderOpen && ranked && <RankedPanel ranked={ranked} busy={busy} onClaim={claimReward} />}

          {builderOpen ? (
            <div className="panel tcg-builder">
              <div className="home-sec-head">
                <b className="small">🛠 Build a deck</b>
                <span className="faint small">{validating ? 'Checking deck…' : validation?.ok ? 'Legal deck' : 'Not legal yet'}</span>
              </div>
              <div className="tcg-builder-top">
                <label className="tcg-field">
                  <span className="faint small">Deck name</span>
                  <input value={deckName} onChange={(e) => setDeckName(e.target.value)} placeholder="Deck name" />
                </label>
                <label className="tcg-field">
                  <span className="faint small">Format</span>
                  <select value={deckFormat} onChange={(e) => setDeckFormat(e.target.value === 'standard' ? 'standard' : 'expanded')}>
                    <option value="expanded">Expanded</option>
                    <option value="standard">Standard</option>
                  </select>
                </label>
                <div className="tcg-count"><span className="faint small">Cards</span><b>{deckCards.length} / 60</b></div>
                <button className="primary small" disabled={saving || validating || !validation?.ok} onClick={saveDeck}>
                  {saving ? 'Saving…' : 'Save deck'}
                </button>
              </div>

              {validation && (
                validation.ok ? (
                  <div className="tcg-ok">✓ Legal deck — ready to battle.</div>
                ) : (
                  <div className="tcg-reasons">
                    <b className="small">Why this deck is illegal</b>
                    <ul>
                      {validation.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                    </ul>
                  </div>
                )
              )}

              <div className="tcg-builder-cols">
                <div>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    <b className="small">Owned cards</b>
                    <div className="grow" style={{ minWidth: 160 }}>
                      <SearchInput value={cardQuery} onChange={setCardQuery} placeholder="Find an owned card…" />
                    </div>
                    <label className="row small" style={{ gap: 5, cursor: 'pointer' }}>
                      <input type="checkbox" checked={playableOnly} onChange={(e) => setPlayableOnly(e.target.checked)} />
                      Playable only
                    </label>
                  </div>
                  {shownOwned.length === 0 ? (
                    <EmptyState
                      icon="🃏"
                      text={playableOwned === 0 ? 'No owned cards with combat data' : 'No owned cards match'}
                      sub={playableOwned === 0 ? 'Open Scarlet & Violet packs to find playable cards. The deck builder only uses cards you own.' : 'Try another search or show all owned cards.'}
                      action={playableOwned === 0 ? { label: 'Pack Shop', onClick: () => { window.location.hash = '#/packs' } } : undefined}
                    />
                  ) : (
                    <div className="tcg-owned">
                      {shownOwned.map((card) => {
                        const inDeck = deckCounts.get(card.cardId) ?? 0
                        return (
                          <div className="tcg-owned-card" key={card.cardId}>
                            <div className="tcg-owned-art">
                              <CardImg src={card.imageSmall} alt={card.name} cardId={card.cardId} rarity={card.rarity} />
                            </div>
                            <div className="grow" style={{ minWidth: 0 }}>
                              <div className="small"><b>{card.name}</b></div>
                              <div className="faint small">{card.setId} · {card.number} · owned {card.owned}{!card.hasCombat ? ' · no combat data' : ''}</div>
                              <div className="row" style={{ gap: 6, marginTop: 5 }}>
                                <button className="small" disabled={inDeck <= 0} onClick={() => removeCard(card.cardId)} aria-label={`Remove ${card.name}`}>−</button>
                                <span className="small" style={{ minWidth: 18, textAlign: 'center' }}>{inDeck}</span>
                                <button className="small" disabled={inDeck >= card.owned || deckCards.length >= 60} onClick={() => addCard(card)} aria-label={`Add ${card.name}`}>+</button>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
                <div>
                  <b className="small">Deck ({deckCards.length} / 60)</b>
                  {deckGroups.length === 0 ? (
                    <div className="home-mini" style={{ marginTop: 6 }}>Add cards from your binder.</div>
                  ) : (
                    <div className="tcg-deck-list">
                      {deckGroups.map(({ cardId, count, card }) => (
                        <div className="row" key={cardId} style={{ gap: 8 }}>
                          <span className="grow small">{card?.name ?? cardId} <span className="faint">× {count}</span></span>
                          <button className="small ghost" onClick={() => removeCard(cardId)} aria-label={`Remove one ${card?.name ?? cardId}`}>−</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="panel tcg-decks">
              <div className="home-sec-head">
                <b className="small">🗂 Your decks</b>
                <span className="faint small">Pick a legal deck to start a battle</span>
              </div>
              {data.decks.length === 0 ? (
                <EmptyState
                  icon="🗂"
                  text="No saved decks yet"
                  sub="Build a 60-card deck from cards you own. The builder shows why a deck is illegal."
                  action={{ label: 'Build a deck', onClick: newDeck }}
                />
              ) : (
                <div className="stack">
                  {data.decks.map((deck) => {
                    const legal = Boolean(deck.validation?.ok)
                    return (
                      <div
                        key={deck.id}
                        className={`tcg-deck-row${selectedDeckId === deck.id ? ' on' : ''}`}
                        onClick={() => setSelectedDeckId(deck.id)}
                      >
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="small">
                            <b>{deck.name}</b>{' '}
                            <span className="badge">{deck.format}</span>{' '}
                            <span className="faint">{deck.cards.length} / 60</span>
                          </div>
                          {legal ? (
                            <div className="small" style={{ color: 'var(--green)' }}>✓ Legal — ready to battle</div>
                          ) : (
                            <div className="small" style={{ color: 'var(--red)' }}>
                              {deck.validation?.reasons.join(' · ') || 'Not validated'}
                            </div>
                          )}
                        </div>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <button
                            className="small primary"
                            disabled={busy || !legal}
                            title={legal ? 'Start a ranked battle with this deck.' : 'Fix the deck before battle.'}
                            onClick={(e) => { e.stopPropagation(); startBattle(deck.id, 'ranked') }}
                          >
                            Ranked
                          </button>
                          <button
                            className="small"
                            disabled={busy || !legal}
                            title={legal ? 'Start a casual battle with this deck.' : 'Fix the deck before battle.'}
                            onClick={(e) => { e.stopPropagation(); startBattle(deck.id, 'casual') }}
                          >
                            Casual
                          </button>
                          <button className="small ghost" onClick={(e) => { e.stopPropagation(); editDeck(deck) }}>Edit</button>
                          <button className="small ghost" onClick={(e) => { e.stopPropagation(); deleteDeck(deck) }}>Delete</button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}
      <BattleHistory history={history} />
    </div>
  )
}
