import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  api,
  type TcgBattleAction,
  type TcgBattleCard,
  type TcgBattleHistoryRow,
  type TcgBattleLogEntry,
  type TcgBattlePokemon,
  type TcgBattleTarget,
  type TcgBattleView,
  type TcgDeckValidation,
  type TcgDecksResponse,
  type TcgFormat,
  type TcgOwnedCard,
  type TcgRankedState,
  type TcgSavedDeck,
} from '../api'
import { CardImg, LoadFailure, SearchInput, fmtDate, matchesQuery } from '../components'
import { EmptyState as UiEmpty } from '../ui/components'
import { Icon, type IconName } from '../ui/icons'
import { describeBattleLog } from '../tcg-log'
import { EnergyIcon } from '../energy-icon'
import cardBack from '../assets/card-back.png'
import { useStore } from '../store'

// ---------------------------------------------------------------------------
// TCG Battle — the playable card game inside the top-level TCG screen.
//
// The deck builder reads owned collection copies, validates through the server
// and saves named decks. A battle is played one action at a time against the
// Rival Trainer or an AI tier; the server keeps hidden hands, prizes and deck
// order, runs the AI turn, saves the finished result and writes the activity.
// ---------------------------------------------------------------------------

const OPPONENT_NAME = 'Rival Trainer'
const TIER_NAMES: Record<string, string> = {
  rookie: 'Rookie AI',
  veteran: 'Veteran AI',
  champion: 'Champion AI',
}
const REPEATABLE_ABILITIES = ['Fire Off', 'Strange Behavior', 'Psychic Embrace', 'Solar Transfer', 'Adrena-Brain']
const PASSIVE_ABILITIES = [
  'Counterattack Quills', 'Adaptive Evolution', 'Trap Territory', 'Enriching Oil',
  'Electricity Pouches', 'Blooming Garden', 'Mischievous Lock', 'Well-Baked Body',
  'Flying Entry', 'Exoskeleton', 'Poison Sacs', 'Leadership', 'Skyliner',
  'Psychic Draw', 'Punk Up',
]
const TARGET_TRAINERS = ['Switch', 'Potion', 'Penny', 'Rare Candy', 'Energy Switch']

function tierName(id: string | null): string {
  return id ? TIER_NAMES[id] ?? id : 'AI'
}

const DIVISION_ICONS: Record<string, IconName> = {
  bronze: 'medal',
  silver: 'medal',
  gold: 'medal',
  platinum: 'sparkles',
  diamond: 'sparkles',
  master: 'crown',
}
const divisionIcon = (id: string): IconName => DIVISION_ICONS[id] ?? 'medal'

// Server avatars are still emoji labels; map them to typed icons for display.
const AVATAR_ICONS: Record<string, IconName> = {
  '\u{1F393}': 'academy',
  '\u{1F451}': 'crown',
  '\u{1F9E2}': 'user',
  '\u{1F916}': 'bot',
  '\u2B50': 'star',
  '\u{1F50E}': 'search',
  '\u{1F3C6}': 'trophy',
}
const avatarIcon = (avatar: string | undefined): IconName => (avatar ? AVATAR_ICONS[avatar] ?? 'user' : 'user')

function fmtSeasonDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
}

function isBasicPokemon(card: TcgBattleCard): boolean {
  if (card.supertype === 'Pokémon' && card.stage === 'Basic') return true
  return card.supertype === 'Trainer' && card.stage === 'Basic' && /as if it were a (?:Colorless )?Basic Pok[eé]mon/i.test(card.effect ?? '')
}

function cardHasActivatedStadiumEffect(card: TcgBattleCard | null | undefined): boolean {
  return Boolean(card && /(?:Once during each player's turn|Once during your turn|As often as you like during your turn)/i.test(card.effect ?? ''))
}

function attacksForPokemonView(pokemon: TcgBattlePokemon | null, card: TcgBattleCard | null, cards: Record<string, TcgBattleCard>): TcgBattleCard['attacks'] {
  const attacks = card ? [...card.attacks] : []
  if (!pokemon) return attacks
  for (const toolId of pokemon.tools) {
    const tool = cards[toolId]
    if (tool?.attacks?.length) attacks.push(...tool.attacks)
  }
  return attacks
}

function isBasicEnergy(card: TcgBattleCard): boolean {
  return card.supertype === 'Energy' && (!card.effect || !card.effect.trim()) && card.types.length === 1
}

function isEnergy(card: TcgBattleCard): boolean {
  return card.supertype === 'Energy'
}

const ALL_ENERGY_TYPES = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal', 'Dragon', 'Fairy', 'Colorless']

function isEvolutionCard(card: TcgBattleCard | null): boolean {
  return Boolean(card && (card.stage === 'Stage1' || card.stage === 'Stage2'))
}

function energyUnits(card: TcgBattleCard | undefined, holder: TcgBattleCard | null): string[][] {
  if (!card || card.supertype !== 'Energy') return []
  if (isBasicEnergy(card)) return [[card.types[0] ?? 'Colorless']]
  switch (card.name) {
    case 'Telepathic Psychic Energy': return [['Psychic']]
    case 'Boomerang Energy':
    case 'Spiky Energy':
    case 'Mist Energy':
    case 'Enriching Energy': return [['Colorless']]
    case 'Growing Grass Energy': return [['Grass']]
    case 'Legacy Energy': return [ALL_ENERGY_TYPES]
    case "Team Rocket's Energy": return [['Psychic', 'Darkness'], ['Psychic', 'Darkness']]
    case 'Ignition Energy': return isEvolutionCard(holder) ? [['Colorless'], ['Colorless'], ['Colorless']] : [['Colorless']]
    case 'Rocky Fighting Energy': return [['Fighting']]
    case 'Neo Upper Energy': return holder?.stage === 'Stage2' ? [ALL_ENERGY_TYPES, ALL_ENERGY_TYPES] : [['Colorless']]
    case 'Bubbly Water Energy': return [['Water']]
    default: return [[card.types[0] ?? 'Colorless']]
  }
}

function canPayUnits(cost: string[], units: string[][]): boolean {
  if (cost.length === 0) return true
  if (units.length < cost.length) return false
  const needs = [...cost].sort((a, b) => (a === 'Colorless' ? 1 : 0) - (b === 'Colorless' ? 1 : 0))
  const used = new Array(units.length).fill(false)
  const match = (needIndex: number): boolean => {
    if (needIndex >= needs.length) return true
    const need = needs[needIndex]
    for (let i = 0; i < units.length; i++) {
      if (used[i]) continue
      // Colorless is paid by any Energy unit. A colored cost needs that type.
      if (need !== 'Colorless' && !units[i].includes(need)) continue
      used[i] = true
      if (match(needIndex + 1)) return true
      used[i] = false
    }
    return false
  }
  return match(0)
}

function canPay(active: TcgBattleView['player']['active'], activeCard: TcgBattleCard | null, cost: string[], cards: Record<string, TcgBattleCard>): boolean {
  if (!active) return false
  const units = active.energy.flatMap((id) => energyUnits(cards[id], activeCard))
  return canPayUnits(cost, units)
}

function isTrainer(card: TcgBattleCard): boolean {
  return card.supertype === 'Trainer'
}

function trainerKind(card: TcgBattleCard): string {
  if (!isTrainer(card)) return ''
  if (card.subtypes.includes('Supporter')) return 'Supporter'
  if (card.subtypes.includes('Stadium')) return 'Stadium'
  if (card.subtypes.some((sub) => /tool|technical machine/i.test(sub))) return 'Pokémon Tool'
  if (card.subtypes.includes('Item')) return 'Item'
  if (/attach this card to 1 of your Pok[eé]mon|the Pok[eé]mon this card is attached to/i.test(card.effect ?? '')) return 'Pokémon Tool'
  return 'Item'
}

function needsOwnTarget(card: TcgBattleCard): boolean {
  if (!isTrainer(card)) return false
  return trainerKind(card) === 'Pokémon Tool' || TARGET_TRAINERS.includes(card.name)
}


function EnergyChips({ energy, cards }: { energy: string[]; cards: Record<string, TcgBattleCard> }) {
  if (energy.length === 0) return null
  return (
    <div className="tcg-energy">
      {energy.map((id, index) => {
        const card = cards[id]
        const type = card?.types[0] ?? 'Colorless'
        const label = card && !isBasicEnergy(card) && card.name ? card.name : `${type} Energy`
        return (
          <span className={`tcg-energy-chip type-${type.toLowerCase()}`} key={`${id}-${index}`} title={label}>
            <EnergyIcon type={type} size="100%" />
          </span>
        )
      })}
    </div>
  )
}

function AttackCost({ cost }: { cost: string[] }) {
  if (cost.length === 0) return <span className="tcg-attack-free">Free</span>
  return (
    <span className="tcg-attack-cost">
      {cost.map((type, index) => (
        <EnergyIcon key={`${type}-${index}`} type={type} size={14} title={`${type} Energy`} />
      ))}
    </span>
  )
}

// Battle animations. The server log says what happened; this picks one card
// or table effect to play for the newest action.
type FxKind = 'attack' | 'attach' | 'play' | 'evolve' | 'draw' | 'ko' | 'prize' | 'retreat' | 'trainer' | 'ability'

type BattleFx = {
  seq: number
  kind: FxKind
  side: 'player' | 'opponent'
  text?: string
  damage?: number
  cardId?: string
  targetInstance?: string
}

const FX_RANK: Record<string, number> = {
  attack: 1,
  'mimic-attack': 1,
  knockout: 2,
  evolve: 3,
  attach: 4,
  'attach-energy': 4,
  'ability-attach': 4,
  trainer: 5,
  stadium: 5,
  tool: 5,
  basic: 6,
  promote: 7,
  retreat: 8,
  switch: 8,
  ability: 9,
  prize: 10,
  draw: 11,
  'draw-many': 11,
  'mulligan-bonus': 11,
}

function findInstanceId(battle: TcgBattleView, side: 'player' | 'opponent', cardId: unknown, activeOnly = false): string | undefined {
  if (typeof cardId !== 'string' || !cardId) return undefined
  const sideView = side === 'player' ? battle.player : battle.opponent
  if (activeOnly) return sideView.active?.cardId === cardId ? sideView.active.instanceId : sideView.active?.instanceId
  const all = [...(sideView.active ? [sideView.active] : []), ...sideView.bench]
  return all.find((pokemon) => pokemon.cardId === cardId)?.instanceId ?? all[all.length - 1]?.instanceId
}

function fxForEntries(entries: TcgBattleLogEntry[], battle: TcgBattleView): Omit<BattleFx, 'seq'> | null {
  let best: { rank: number; entry: TcgBattleLogEntry } | null = null
  for (const entry of entries) {
    const rank = FX_RANK[entry.type]
    if (!rank) continue
    if (!best || rank <= best.rank) best = { rank, entry }
  }
  if (!best) return null
  const entry = best.entry
  const side: 'player' | 'opponent' = entry.side === 'opponent' ? 'opponent' : 'player'
  const textOf = (value: unknown) => (typeof value === 'string' ? value : undefined)
  const idOf = (value: unknown) => (typeof value === 'string' ? value : undefined)
  const numOf = (value: unknown) => (typeof value === 'number' ? value : Number(value) || 0)
  switch (entry.type) {
    case 'attack':
    case 'mimic-attack':
      return {
        kind: 'attack',
        side,
        text: textOf(entry.attack),
        damage: numOf(entry.damage),
        cardId: idOf(entry.defenderId),
      }
    case 'knockout':
      return { kind: 'ko', side, text: textOf(entry.name), cardId: idOf(entry.knockout) }
    case 'evolve':
      return { kind: 'evolve', side, cardId: idOf(entry.toId), targetInstance: findInstanceId(battle, side, entry.toId) }
    case 'attach':
    case 'attach-energy':
    case 'ability-attach':
      return {
        kind: 'attach',
        side,
        cardId: idOf(entry.cardId),
        targetInstance: idOf(entry.targetInstance) ?? findInstanceId(battle, side, entry.target ?? entry.pokemon ?? entry.cardId),
      }
    case 'trainer':
    case 'stadium':
    case 'tool':
      return { kind: 'trainer', side, cardId: idOf(entry.cardId) ?? idOf(entry.supporter), text: textOf(entry.name) }
    case 'basic':
      return {
        kind: 'play',
        side,
        cardId: idOf(entry.cardId),
        targetInstance: idOf(entry.targetInstance) ?? findInstanceId(battle, side, entry.cardId),
      }
    case 'promote':
      return { kind: 'play', side, cardId: idOf(entry.cardId), targetInstance: findInstanceId(battle, side, entry.cardId, true) }
    case 'retreat':
    case 'switch':
      return { kind: 'retreat', side }
    case 'ability':
      return { kind: 'ability', side, text: textOf(entry.name), targetInstance: findInstanceId(battle, side, entry.target) }
    case 'prize':
      return { kind: 'prize', side }
    default:
      return { kind: 'draw', side }
  }
}

function Pile({
  count,
  onClick,
  variant,
  title,
  topCard,
}: {
  count: number
  onClick?: () => void
  variant?: 'deck' | 'discard' | 'prize'
  title?: string
  topCard?: TcgBattleCard | null
}) {
  const content = (
    <>
      {variant === 'prize' ? (
        <span className="tcg-prize-fan" aria-hidden>
          {Array.from({ length: Math.max(0, count) }).map((_, index) => (
            <img key={index} className="tcg-back-img" src={cardBack} alt="" draggable={false} style={{ '--i': index } as React.CSSProperties} />
          ))}
        </span>
      ) : variant === 'discard' && topCard?.imageSmall ? (
        <span className="tcg-pile-topcard">
          <CardImg src={topCard.imageSmall} alt={topCard.name} cardId={topCard.id} rarity={topCard.rarity} noZoom />
        </span>
      ) : variant === 'discard' ? (
        <span className="tcg-pile-empty" aria-hidden><span /></span>
      ) : (
        <span className={`tcg-pile-art ${variant ?? ''}`} aria-hidden>
          <img className="tcg-back-img" src={cardBack} alt="" draggable={false} />
        </span>
      )}
      {!(variant === 'prize' && count === 0) && <b className="tcg-pile-count">{count}</b>}
    </>
  )
  if (!onClick) return <div className="tcg-pile" title={title}>{content}</div>
  return (
    <button className="tcg-pile clickable" title={title} onClick={onClick}>
      {content}
    </button>
  )
}

function PokemonSlot({
  pokemon,
  card,
  cards,
  active,
  own,
  label,
  onClick,
  targetable,
  highlight,
  emptyHint,
  onHoverCard,
  hidden,
  dropZone,
  fxKind,
  onInspect,
}: {
  pokemon: TcgBattlePokemon | null
  card: TcgBattleCard | null
  cards: Record<string, TcgBattleCard>
  active: boolean
  own: boolean
  label: string
  onClick?: () => void
  targetable?: boolean
  highlight?: boolean
  emptyHint?: string
  onHoverCard?: (card: TcgBattleCard | null) => void
  hidden?: boolean
  dropZone?: string
  fxKind?: string | null
  onInspect?: (card: TcgBattleCard) => void
}) {
  const openCard = useStore((s) => s.openCard)
  if (!pokemon || !card) {
    return (
      <div
        className={`tcg-slot empty${active ? ' active' : ''}${targetable ? ' targetable' : ''}${highlight ? ' highlight' : ''}${onClick ? ' clickable' : ''}`}
        data-drop-zone={dropZone}
        onClick={onClick}
        title={emptyHint ?? label}
      >
        <span className="tcg-slot-empty-label">{label}</span>
        {emptyHint && <span className="tcg-slot-empty-hint">{emptyHint}</span>}
      </div>
    )
  }
  const damage = Math.max(0, pokemon.maxHp - pokemon.hp)
  const click = (event: React.MouseEvent) => {
    event.stopPropagation()
    if (onClick) onClick()
    else if (onInspect) onInspect(card)
    else void openCard(card.id)
  }
  if (hidden) {
    return (
      <div
        className={`tcg-slot has-mon hidden-card${active ? ' active' : ''}${own ? ' own' : ' opp'}`}
        data-drop-zone={dropZone}
        title="Face-down card"
      >
        <div className="tcg-mon-img">
          <img className="tcg-hidden-card-img" src={cardBack} alt="Face-down card" draggable={false} />
        </div>
      </div>
    )
  }
  return (
    <div
      className={`tcg-slot has-mon${active ? ' active' : ''}${targetable ? ' targetable' : ''}${highlight ? ' highlight' : ''}${own ? ' own' : ' opp'}${fxKind ? ` fx-${fxKind}` : ''}`}
      data-drop-zone={dropZone}
      onMouseEnter={() => onHoverCard?.(card)}
      onMouseLeave={() => onHoverCard?.(null)}
    >
      <div className="tcg-mon-img">
        <CardImg
          src={card.imageSmall}
          alt={card.name}
          cardId={card.id}
          rarity={card.rarity}
          noZoom
          wrapProps={{ onClick: click }}
        />
        <span className="tcg-hp-pill" title={`${pokemon.hp} / ${pokemon.maxHp} HP`}><b>{pokemon.hp}</b><EnergyIcon type={card.types[0] ?? 'Colorless'} size={13} title={`${card.types[0] ?? 'Colorless'} type`} /></span>
        {damage > 0 && <span className="tcg-damage-badge" title={`${damage} damage`}>{damage}</span>}
        {pokemon.under.length > 0 && (
          <span className="tcg-evo-badge" title={`Evolved from ${pokemon.under.map((id) => cards[id]?.name ?? id).join(' → ')}`}>
            +{pokemon.under.length}
          </span>
        )}
      </div>
      <div className="tcg-mon-energy"><EnergyChips energy={pokemon.energy} cards={cards} /></div>
    </div>
  )
}

function HandBacks({ count }: { count: number }) {
  const shown = Math.min(count, 8)
  return (
    <div className="tcg-hand-backs" title={`${count} card${count === 1 ? '' : 's'} in hand`}>
      {Array.from({ length: shown }).map((_, index) => <img key={index} className="tcg-card-back mini" src={cardBack} alt="" draggable={false} />)}
    </div>
  )
}

export function BattleBoard({
  battle,
  busy,
  onAction,
  onBattleUpdate,
  onClear,
  onRematch,
  clearLabel,
}: {
  battle: TcgBattleView
  busy: boolean
  onAction: (action: TcgBattleAction) => void
  onBattleUpdate: (battle: TcgBattleView) => void
  onClear: () => void
  onRematch?: () => void
  clearLabel?: string
}) {
  const toast = useStore((s) => s.toast)
  const finishClearLabel = clearLabel ?? 'Back to decks'
  const cards = battle.cards
  const player = battle.player
  const opponent = battle.opponent
  const setup = battle.setup
  const setupPhase = setup?.phase ?? null
  const isSetup = Boolean(setup)
  const playerTurn = battle.current === 'player' && !battle.finished && !battle.pending && !isSetup
  const canInteract = !battle.finished && !busy && (isSetup ? setupPhase !== 'first' : playerTurn)
  const [selectedHand, setSelectedHand] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ handIndex: number; cardId: string; x: number; y: number; dropZone: string | null } | null>(null)
  const suppressClick = useRef(false)
  const [retreatMode, setRetreatMode] = useState(false)
  const [pileView, setPileView] = useState<{ side: 'player' | 'opponent'; kind: 'discard' } | null>(null)
  const [hoverCard, setHoverCard] = useState<TcgBattleCard | null>(null)
  const [inspectCard, setInspectCard] = useState<{ card: TcgBattleCard; ownTarget: TcgBattleTarget | null } | null>(null)
  const [choicePick, setChoicePick] = useState<string | null>(null)
  const [logOpen, setLogOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [banner, setBanner] = useState('')
  const [bannerQueue, setBannerQueue] = useState<string[]>([])
  const [fx, setFx] = useState<BattleFx | null>(null)
  const fxSeqRef = useRef(0)
  const fxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const setupCoin = setup?.coin ?? null
  const coinKey = setupCoin ? `${battle.sessionId}:${setupCoin.caller}:${setupCoin.call}:${setupCoin.result}` : ''
  const [coinStage, setCoinStage] = useState<'flip' | 'result' | 'done'>(setupCoin && setupPhase === 'first' ? 'flip' : 'done')
  const coinAnimatedRef = useRef('')
  const coinAutoResolvedRef = useRef('')
  const shownCoinStage = setupCoin && setupPhase === 'first' && coinAnimatedRef.current !== coinKey ? 'flip' : coinStage
  const lastLogLen = useRef(battle.log.length)
  const lastTurnKey = useRef('')
  const onBattleUpdateRef = useRef(onBattleUpdate)
  onBattleUpdateRef.current = onBattleUpdate
  const onActionRef = useRef(onAction)
  onActionRef.current = onAction
  const toastRef = useRef(toast)
  toastRef.current = toast

  // Clear the previous effect first, then set the new one on the next frame so
  // repeating the same action restarts its CSS animation.
  const showFx = (next: Omit<BattleFx, 'seq'>) => {
    if (fxTimerRef.current) clearTimeout(fxTimerRef.current)
    setFx(null)
    const seq = ++fxSeqRef.current
    window.setTimeout(() => {
      setFx({ ...next, seq })
      fxTimerRef.current = setTimeout(() => setFx(null), 1300)
    }, 16)
  }

  useEffect(() => () => { if (fxTimerRef.current) clearTimeout(fxTimerRef.current) }, [])

  useEffect(() => {
    setSelectedHand(null)
    setDrag(null)
    setRetreatMode(false)
    setHoverCard(null)
    setChoicePick(null)
  }, [battle.turn, battle.current, battle.finished, battle.pending?.id, setupPhase])

  // Play the pre-battle coin flip once when the setup opens, then let the
  // winner choose who goes first. If the AI wins, it sends its choice after the
  // result is shown.
  useEffect(() => {
    if (!setupCoin || setupPhase !== 'first') {
      setCoinStage('done')
      return
    }
    if (coinAnimatedRef.current !== coinKey) {
      coinAnimatedRef.current = coinKey
      setCoinStage('flip')
    }
    const resultTimer = setTimeout(() => setCoinStage('result'), 1500)
    const doneTimer = setTimeout(() => setCoinStage('done'), 2700)
    return () => { clearTimeout(resultTimer); clearTimeout(doneTimer) }
  }, [coinKey, setupPhase])

  useEffect(() => {
    if (!setupCoin || setupPhase !== 'first' || shownCoinStage !== 'done' || setupCoin.winner !== 'opponent') return
    if (coinAutoResolvedRef.current === coinKey) return
    coinAutoResolvedRef.current = coinKey
    onActionRef.current({ type: 'setup-first', yes: true })
  }, [coinKey, shownCoinStage, setupCoin, setupPhase])

  // Append new action lines before the next turn banner so the banner reads in
  // order: what happened, then whose turn it is now.
  useEffect(() => {
    const len = battle.log.length
    if (len <= lastLogLen.current) {
      lastLogLen.current = len
      return
    }
    const fresh = battle.log.slice(lastLogLen.current)
    lastLogLen.current = len
    if (battle.finished) return
    const noisy = new Set(['setup', 'setup-coin', 'setup-ai-first', 'mulligan', 'mulligan-bonus', 'first-turn-draw-skip'])
    const texts = fresh
      .filter((entry) => !noisy.has(entry.type))
      .map((entry) => describeBattleLog(entry, cards, battle.opponentName || OPPONENT_NAME))
      .filter(Boolean)
    if (texts.length > 0) setBannerQueue((prev) => [...prev, ...texts])
    const nextFx = fxForEntries(fresh, battle)
    if (nextFx) showFx(nextFx)
  }, [battle.log.length])

  useEffect(() => {
    if (battle.finished) return
    if (battle.setup) {
      if (battle.setup.phase === 'active' && battle.setup.startingSide) {
        const text = battle.setup.startingSide === 'player' ? 'You will go first.' : 'Your opponent will go first.'
        setBannerQueue((prev) => (prev[prev.length - 1] === text ? prev : [...prev, text]))
      }
      return
    }
    const key = `${battle.turn}:${battle.current}`
    if (lastTurnKey.current === key) return
    lastTurnKey.current = key
    setBannerQueue((prev) => [...prev, battle.current === 'player' ? 'Your turn' : `${battle.opponentName}'s turn`])
  }, [battle.turn, battle.current, battle.finished, battle.opponentName, battle.setup?.phase, battle.setup?.startingSide])

  useEffect(() => {
    if (bannerQueue.length === 0) {
      setBanner('')
      return
    }
    setBanner(bannerQueue[0])
    const timer = setTimeout(() => setBannerQueue((prev) => prev.slice(1)), 950)
    return () => clearTimeout(timer)
  }, [bannerQueue])

  // Resolve the opponent turn one action at a time. The API route keeps the
  // opponent turn open after the player's action; this loop pauses between
  // steps long enough for the banner and feed to show what the AI did.
  useEffect(() => {
    if (battle.finished || battle.pending || battle.setup) return
    if (battle.current !== 'opponent') return
    let cancelled = false
    const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })
    const run = async () => {
      let current = battle
      let delay = 1000
      let guard = 0
      try {
        while (!cancelled && !current.finished && !current.pending && !current.setup && current.current === 'opponent' && guard++ < 200) {
          await sleep(delay)
          if (cancelled) return
          const res = await api.tcgBattleAiStep()
          if (cancelled) return
          if (!res.ok) {
            if (!/No active battle|already finished|Finish setup|choice is waiting|not your opponent/i.test(res.error)) {
              toastRef.current(res.error, 'bad')
            }
            break
          }
          const before = current.log.length
          current = res.battle
          onBattleUpdateRef.current(current)
          const added = Math.max(1, current.log.length - before)
          delay = Math.min(3600, Math.max(900, added * 900 + 200))
        }
      } catch (error) {
        if (!cancelled) toastRef.current(error instanceof Error ? error.message : 'Opponent turn failed.', 'bad')
      }
    }
    void run()
    return () => { cancelled = true }
  }, [battle.sessionId, battle.current, battle.turn, battle.pending?.id, battle.finished, battle.setup?.phase])

  const selectedCard = selectedHand != null ? cards[player.hand[selectedHand]] ?? null : null
  const dragCard = drag ? cards[drag.cardId] ?? null : null
  const selectionCard = selectedCard ?? dragCard
  const selectionIndex = selectedHand ?? drag?.handIndex ?? null
  const energySelected = Boolean(selectionCard && isEnergy(selectionCard) && selectionCard.supported !== false)
  const basicSelected = Boolean(selectionCard && isBasicPokemon(selectionCard))
  const evoSelected = Boolean(selectionCard && (selectionCard.stage === 'Stage1' || selectionCard.stage === 'Stage2'))
  const trainerSelected = Boolean(selectionCard && isTrainer(selectionCard) && !isBasicPokemon(selectionCard))
  const trainerWantsTarget = Boolean(selectionCard && needsOwnTarget(selectionCard))
  const playerActiveCard = player.active ? cards[player.active.cardId] ?? null : null
  const playerActive = player.active
  const areaZeroStadium = Boolean(battle.stadium && cards[battle.stadium.cardId]?.name === 'Area Zero Underdepths')
  const benchLimitFor = (active: TcgBattlePokemon | null, bench: TcgBattlePokemon[]): number => {
    if (!areaZeroStadium) return 5
    const hasTera = [active, ...bench].some((pokemon) => {
      if (!pokemon) return false
      return Boolean(cards[pokemon.cardId]?.subtypes?.some((subtype) => /^Tera$/i.test(subtype)))
    })
    return hasTera ? 8 : 5
  }
  const playerBenchLimit = benchLimitFor(player.active, player.bench)
  const opponentBenchLimit = benchLimitFor(opponent.active, opponent.bench)
  const playerBenchSlots = Math.max(5, playerBenchLimit, player.bench.length)
  const opponentBenchSlots = Math.max(5, opponentBenchLimit, opponent.bench.length)
  const feedLines = useMemo(() => {
    if (isSetup || battle.finished) return []
    const noisy = new Set(['setup', 'setup-coin', 'setup-ai-first', 'mulligan', 'mulligan-bonus', 'first-turn-draw-skip', 'draw'])
    const recent = battle.log.filter((entry) => !noisy.has(entry.type)).slice(-4)
    return recent.map((entry, index) => ({
      key: `${battle.log.length}-${index}-${entry.type}`,
      side: entry.side,
      latest: index === recent.length - 1,
      text: describeBattleLog(entry, cards, battle.opponentName || OPPONENT_NAME),
    }))
  }, [battle.log, battle.finished, battle.opponentName, cards, isSetup])

  const send = (action: TcgBattleAction) => {
    setSelectedHand(null)
    setDrag(null)
    setRetreatMode(false)
    onAction(action)
  }

  const clickHand = (index: number) => {
    if (suppressClick.current || !canInteract || busy) return
    setRetreatMode(false)
    setSelectedHand((cur) => (cur === index ? null : index))
  }

  const isPlayableHandCard = (card: TcgBattleCard): boolean => {
    if (!canInteract) return false
    if (isSetup) {
      if (setupPhase === 'active') return isBasicPokemon(card)
      if (setupPhase === 'bench') return isBasicPokemon(card) && player.bench.length < 5
      return false
    }
    if (!playerTurn || battle.pending) return false
    const ownPokemon = [player.active, ...player.bench].filter(Boolean) as TcgBattlePokemon[]
    if (isEnergy(card)) {
      if (card.supported === false || battle.flags.attached) return false
      return Boolean(player.active || player.bench.length > 0)
    }
    if (isBasicPokemon(card)) return player.bench.length < playerBenchLimit
    if (isEvolutionCard(card)) {
      if (battle.turn <= 1) return false
      return ownPokemon.some((pokemon) => {
        const inPlay = cards[pokemon.cardId]
        return Boolean(inPlay && inPlay.name === card.evolvesFrom && pokemon.playedTurn < battle.turn && pokemon.evolvedTurn !== battle.turn)
      })
    }
    if (isTrainer(card)) {
      const kind = trainerKind(card)
      if (kind === 'Supporter' && (battle.flags.supporterUsed || battle.turn === 1)) return false
      if (kind === 'Stadium' && battle.flags.stadiumPlayed) return false
      if (kind === 'Pokémon Tool') return Boolean(player.active || player.bench.length > 0)
      if (needsOwnTarget(card)) {
        if (card.name === 'Switch') return player.bench.length > 0
        if (card.name === 'Rare Candy') {
          return battle.turn > 1 && ownPokemon.some((pokemon) => cards[pokemon.cardId]?.stage === 'Basic' && pokemon.playedTurn < battle.turn && pokemon.evolvedTurn !== battle.turn)
        }
        return Boolean(player.active || player.bench.length > 0)
      }
      if (card.name === 'Gutsy Pickaxe') return player.bench.length > 0
      return true
    }
    return false
  }

  const handGroups = useMemo(() => {
    const order: string[] = []
    const map = new Map<string, { cardId: string; handIndex: number; count: number }>()
    player.hand.forEach((id, index) => {
      const existing = map.get(id)
      if (existing) existing.count++
      else {
        map.set(id, { cardId: id, handIndex: index, count: 1 })
        order.push(id)
      }
    })
    return order.map((id) => map.get(id) as { cardId: string; handIndex: number; count: number })
  }, [player.hand])

  const handleHandDrop = (handIndex: number, card: TcgBattleCard, zone: string) => {
    if (!canInteract || busy || !zone) return
    if (isSetup) {
      if (setupPhase === 'active' && (zone === 'active' || zone === 'field' || zone.startsWith('bench-'))) {
        if (isBasicPokemon(card)) send({ type: 'setup-active', handIndex })
        else toast('Drag a Basic Pokémon to your Active Spot.', 'bad')
        return
      }
      if (setupPhase === 'bench' && (zone.startsWith('bench-') || zone === 'field')) {
        if (isBasicPokemon(card)) send({ type: 'setup-bench', handIndex })
        else toast('Only Basic Pokémon can go on the Bench.', 'bad')
        return
      }
      return
    }
    if (!playerTurn) return
    const target: TcgBattleTarget | null = zone === 'active'
      ? { zone: 'active' }
      : zone.startsWith('bench-')
        ? (() => { const index = Number(zone.slice(6)); return Number.isInteger(index) && index >= 0 && index < 8 ? { zone: 'bench' as const, index } : null })()
        : null
    const targetPokemon = target ? (target.zone === 'active' ? player.active : player.bench[target.index] ?? null) : null
    const targetCard = targetPokemon ? cards[targetPokemon.cardId] ?? null : null
    if (isBasicPokemon(card)) {
      if (zone === 'field' || zone.startsWith('bench-') || (zone === 'active' && !player.active)) send({ type: 'play-basic', handIndex })
      else toast('Drop a Basic Pokémon on an empty Bench spot.', 'bad')
      return
    }
    if (isEnergy(card)) {
      if (card.supported === false) { toast('This Energy card is not supported in this build.', 'bad'); return }
      if (battle.flags.attached) { toast('You already attached an Energy this turn.', 'bad'); return }
      if (!player.active && player.bench.length === 0) { toast('No Pokémon in play to attach Energy to.', 'bad'); return }
      const attachTarget = target && targetPokemon ? target : { zone: 'active' as const }
      send({ type: 'attach', handIndex, target: attachTarget })
      return
    }
    if (isEvolutionCard(card)) {
      if (!target || !targetPokemon || !targetCard) { toast(`Drop ${card.name} on a ${card.evolvesFrom ?? 'matching Pokémon'}.`, 'bad'); return }
      if (targetCard.name !== card.evolvesFrom) { toast(`Drop ${card.name} on a ${card.evolvesFrom ?? 'matching Pokémon'}.`, 'bad'); return }
      send({ type: 'evolve', handIndex, target })
      return
    }
    if (isTrainer(card)) {
      const kind = trainerKind(card)
      if (kind === 'Supporter' && (battle.flags.supporterUsed || battle.turn === 1)) {
        toast(battle.flags.supporterUsed ? 'One Supporter per turn.' : 'A Supporter cannot be played on your first turn.', 'bad')
        return
      }
      if (kind === 'Stadium' && battle.flags.stadiumPlayed) { toast('A Stadium is already in play or was played this turn.', 'bad'); return }
      if (card.name === 'Gutsy Pickaxe' && player.bench.length === 0) { toast('Gutsy Pickaxe needs a Benched Pokémon.', 'bad'); return }
      const wantsTarget = kind === 'Pokémon Tool' || TARGET_TRAINERS.includes(card.name)
      if (wantsTarget) {
        if (!target || !targetPokemon || !targetCard) { toast('Drop this card on one of your Pokémon.', 'bad'); return }
        if (kind === 'Pokémon Tool' && targetPokemon.tools.length > 0) { toast(`${targetCard.name} already has a Pokémon Tool attached.`, 'bad'); return }
        if (card.name === 'Switch' && target.zone !== 'bench') { toast('Drop Switch on a Benched Pokémon.', 'bad'); return }
        if (card.name === 'Rare Candy' && targetCard.stage !== 'Basic') { toast('Rare Candy evolves a Basic Pokémon in play.', 'bad'); return }
        send({ type: 'play-trainer', handIndex, target })
        return
      }
      if (!zone) return
      send({ type: 'play-trainer', handIndex })
      return
    }
  }

  const dropZoneAt = (x: number, y: number): string | null => {
    // Walk the whole stack so a fixed prompt or banner over a drop target does not swallow the drop.
    for (const hit of document.elementsFromPoint(x, y)) {
      const zoneEl = hit.closest('[data-drop-zone]') as HTMLElement | null
      if (zoneEl?.dataset.dropZone) return zoneEl.dataset.dropZone
    }
    return null
  }

  const startHandDrag = (event: React.PointerEvent<HTMLButtonElement>, index: number, card: TcgBattleCard) => {
    if (!canInteract || busy) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const startX = event.clientX
    const startY = event.clientY
    const pointerId = event.pointerId
    let moved = false
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 8) return
      if (!moved) {
        moved = true
        setRetreatMode(false)
        setSelectedHand(null)
        setHoverCard(null)
      }
      if (ev.cancelable) ev.preventDefault()
      setDrag({ handIndex: index, cardId: card.id, x: ev.clientX, y: ev.clientY, dropZone: dropZoneAt(ev.clientX, ev.clientY) })
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      cleanup()
      setDrag(null)
      if (!moved) return
      suppressClick.current = true
      window.setTimeout(() => { suppressClick.current = false }, 60)
      handleHandDrop(index, card, dropZoneAt(ev.clientX, ev.clientY) ?? '')
    }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const handleOwnPokemon = (target: TcgBattleTarget, pokemon: TcgBattlePokemon) => {
    if (!canInteract || busy) return
    const clickedCard = cards[pokemon.cardId]
    if (isSetup) {
      if (setupPhase === 'bench' && basicSelected && selectionIndex != null && target.zone === 'bench') {
        send({ type: 'setup-bench', handIndex: selectionIndex })
        return
      }
      if (clickedCard) setInspectCard({ card: clickedCard, ownTarget: null })
      return
    }
    if (!playerTurn) return
    if (retreatMode && target.zone === 'bench') {
      send({ type: 'retreat', benchIndex: target.index })
      return
    }
    if ((selectedHand == null || !selectedCard) && !retreatMode) {
      if (clickedCard) setInspectCard({ card: clickedCard, ownTarget: target })
      return
    }
    if (selectedHand == null || !selectedCard || !clickedCard) return
    if (energySelected) {
      send({ type: 'attach', handIndex: selectedHand, target })
      return
    }
    if (evoSelected) {
      if (selectedCard.evolvesFrom !== clickedCard.name) {
        toast(`Evolve a ${selectedCard.evolvesFrom ?? 'matching Pokémon'} instead.`, 'bad')
        return
      }
      send({ type: 'evolve', handIndex: selectedHand, target })
      return
    }
    if (trainerSelected) {
      if (trainerKind(selectedCard) === 'Pokémon Tool') {
        send({ type: 'play-trainer', handIndex: selectedHand, target })
        return
      }
      if (selectedCard.name === 'Switch') {
        if (target.zone !== 'bench') {
          toast('Choose a Benched Pokémon to switch in.', 'bad')
          return
        }
        send({ type: 'play-trainer', handIndex: selectedHand, target })
        return
      }
      if (selectedCard.name === 'Rare Candy' && clickedCard.stage !== 'Basic') {
        toast('Rare Candy evolves a Basic Pokémon in play.', 'bad')
        return
      }
      if (TARGET_TRAINERS.includes(selectedCard.name)) {
        send({ type: 'play-trainer', handIndex: selectedHand, target })
        return
      }
    }
    toast('Select a hand card first, then choose its action.', 'info')
  }

  const isTargetableOwn = (target: TcgBattleTarget, pokemon: TcgBattlePokemon | null, active: boolean): boolean => {
    if ((!playerTurn && !isSetup) || busy || !pokemon) return false
    if (isSetup) return false
    if (retreatMode) return !active
    if (!selectionCard) return false
    const clicked = cards[pokemon.cardId]
    if (!clicked) return false
    if (energySelected) return true
    if (evoSelected) return selectionCard.evolvesFrom === clicked.name
    if (trainerSelected) {
      if (trainerKind(selectionCard) === 'Pokémon Tool') return pokemon.tools.length === 0
      if (selectionCard.name === 'Switch') return !active
      if (selectionCard.name === 'Rare Candy') return clicked.stage === 'Basic'
      if (TARGET_TRAINERS.includes(selectionCard.name)) return true
    }
    return false
  }

  const abilityState = (pokemon: TcgBattlePokemon, card: TcgBattleCard, index: number): { usable: boolean; reason: string } => {
    const ability = card.abilities[index]
    if (!ability) return { usable: false, reason: 'No ability.' }
    if (ability.active === false || PASSIVE_ABILITIES.includes(ability.name)) return { usable: false, reason: 'Passive or triggered — runs automatically.' }
    if (ability.supported === false) return { usable: false, reason: 'Not supported in this battle yet.' }
    if (!playerTurn) return { usable: false, reason: 'Not your turn.' }
    if (isSetup) return { usable: false, reason: 'Not during setup.' }
    if (busy) return { usable: false, reason: 'Wait for the action to finish.' }
    if (battle.finished) return { usable: false, reason: 'Battle finished.' }
    const key = `${pokemon.instanceId}:${ability.name}`
    if (battle.flags.abilityUsed.includes(key) && !(ability.repeatable || REPEATABLE_ABILITIES.includes(ability.name))) {
      return { usable: false, reason: 'Already used this turn.' }
    }
    return { usable: true, reason: 'Use this ability.' }
  }

  const useAbility = (target: TcgBattleTarget, abilityIndex: number) => {
    if (!playerTurn || isSetup || busy) return
    send({ type: 'use-ability', target, abilityIndex })
  }

  const retreatCost = playerActiveCard
    ? Math.max(0, (playerActiveCard.retreat ?? 0) - (battle.stadium?.cardId === 'sv1-167' ? 1 : 0))
    : 0
  const playerActiveUnits = playerActive && playerActiveCard
    ? playerActive.energy.flatMap((id) => energyUnits(cards[id], playerActiveCard)).length
    : 0
  const canRetreat =
    playerTurn &&
    !busy &&
    !battle.flags.retreated &&
    Boolean(playerActive && playerActiveCard && player.bench.length > 0 && !playerActive.retreatLockNext && playerActiveUnits >= retreatCost)
  const cannotAttackReason = (): string | null => {
    if (!playerTurn) return 'Not your turn.'
    if (battle.finished) return 'Battle finished.'
    if (!playerActive) return 'No Active Pokémon.'
    if (battle.flags.attacked) return 'You already attacked this turn.'
    if (battle.turn === 1) return 'The starting player cannot attack on turn 1.'
    if (playerActive.playedTurn === battle.turn) return 'A Pokémon played this turn cannot attack.'
    if (playerActive.noAttackTurn === battle.turn) return 'This Pokémon cannot attack this turn.'
    if (playerActive.status.asleep) return 'This Pokémon is Asleep and cannot attack.'
    if (playerActive.status.paralyzed) return 'This Pokémon is Paralyzed and cannot attack.'
    return null
  }

  const selectedTrainerKind = selectedCard ? trainerKind(selectedCard) : ''
  const selectedSupporterBlocked = selectedTrainerKind === 'Supporter' && (battle.flags.supporterUsed || battle.turn === 1)
  const selectedStadiumBlocked = selectedTrainerKind === 'Stadium' && battle.flags.stadiumPlayed
  const selectedGutsyBlocked = Boolean(selectedCard && selectedCard.name === 'Gutsy Pickaxe' && player.bench.length === 0)
  const playerDiscardCards = pileView?.side === 'player' ? player.discard : pileView?.side === 'opponent' ? opponent.discard : []

  const activeTarget: TcgBattleTarget = { zone: 'active' }
  const previewCard = hoverCard ?? selectedCard
  const slotFx = (instanceId?: string) => (fx && fx.targetInstance && instanceId === fx.targetInstance ? fx.kind : null)
  const setupActivePlace = isSetup && setupPhase === 'active' && !player.active
  const setupBenchPrompt = player.hand.some((id) => {
    const c = cards[id]
    return Boolean(c && isBasicPokemon(c))
  }) && player.bench.length < 5
    ? 'Drag Basic Pokémon to the Bench, or tap Done to continue.'
    : 'Tap Done when you are ready to continue.'

  return (
    <div className="tcg-board-wrap">
      {battle.pending && !battle.finished && battle.pending.source === 'Prize' && (
        <div className="tcg-choice-overlay tcg-prize-overlay" role="dialog" aria-modal="true" aria-label="Choose a Prize card">
          <div className="tcg-choice-top">
            <span className="tcg-choice-filter">Prize</span>
            <b>CHOOSE YOUR PRIZE</b>
            <span>{battle.pending.options.length} card{battle.pending.options.length === 1 ? '' : 's'}</span>
          </div>
          <div className="tcg-prize-row">
            {battle.pending.options.map((option) => (
              <button
                key={option.id}
                className="tcg-prize-card"
                disabled={busy}
                title="Take this Prize card"
                onClick={() => { setChoicePick(null); send({ type: 'choose', optionId: option.id }) }}
              >
                <img src={cardBack} alt="Face-down Prize card" draggable={false} />
              </button>
            ))}
          </div>
          <div className="tcg-prize-prompt">{battle.pending.prompt}</div>
        </div>
      )}
      {battle.pending && !battle.finished && battle.pending.source !== 'Prize' && (() => {
        const picked = battle.pending.options.find((option) => option.id === choicePick) ?? null
        const pickedCard = picked?.cardId ? cards[picked.cardId] ?? null : null
        return (
          <div className="tcg-choice-overlay" role="dialog" aria-modal="true" aria-label="Card choice">
            <div className="tcg-choice-top">
              <span className="tcg-choice-filter">{battle.pending.source === 'Knock Out' ? 'New Active' : 'Filters'}</span>
              <b>CHOOSE</b>
              <span>{battle.pending.options.length} option{battle.pending.options.length === 1 ? '' : 's'}</span>
            </div>
            <div className="tcg-choice-body">
              <div className="tcg-choice-row">
                {battle.pending.options.map((option) => {
                  const optionCard = option.cardId ? cards[option.cardId] ?? null : null
                  const on = choicePick === option.id
                  return (
                    <button
                      key={option.id}
                      className={`tcg-choice-option${on ? ' on' : ''} kind-${option.kind ?? 'option'}`}
                      disabled={busy}
                      onClick={() => setChoicePick(option.id)}
                    >
                      {optionCard && (
                        <CardImg
                          src={optionCard.imageSmall}
                          alt={optionCard.name}
                          cardId={optionCard.id}
                          rarity={optionCard.rarity}
                          noZoom
                        />
                      )}
                      <span>{option.label}</span>
                    </button>
                  )
                })}
              </div>
              <div className="tcg-choice-preview">
                {pickedCard ? (
                  <CardImg src={pickedCard.imageSmall} alt={pickedCard.name} cardId={pickedCard.id} rarity={pickedCard.rarity} noZoom />
                ) : (
                  <div className="tcg-choice-preview-empty">
                    <b>{picked ? picked.label : 'Pick an option'}</b>
                    <span>{picked?.detail ?? 'Select a card to inspect it here.'}</span>
                  </div>
                )}
              </div>
            </div>
            <div className="tcg-choice-bar">
              <div className="tcg-choice-bar-text">
                <span>{battle.pending.source}</span>
                <b>{battle.pending.prompt}</b>
              </div>
              <button
                className="tcg-done-btn"
                disabled={!choicePick || busy}
                onClick={() => {
                  if (choicePick) {
                    setChoicePick(null)
                    send({ type: 'choose', optionId: choicePick })
                  }
                }}
              >
                SELECT
              </button>
            </div>
          </div>
        )
      })()}

      {battle.finished && (
        <div className={`panel tcg-result ${battle.winner === 'player' ? 'win' : 'lose'}`}>
          <div className="tcg-result-title">
            <Icon name={battle.winner === 'player' ? 'trophy' : 'x-circle'} size={22} />
            {battle.winner === 'player' ? 'You win!' : 'You lose'}
          </div>
          {battle.mode === 'ranked' && battle.ratingBefore != null && battle.ratingAfter != null && (
            <div className="tcg-ranked-result small">
              Rating {battle.ratingBefore} → {battle.ratingAfter} ({battle.ratingDelta != null && battle.ratingDelta >= 0 ? '+' : ''}{battle.ratingDelta ?? 0})
              {battle.divisionBefore && battle.divisionAfter && battle.divisionBefore !== battle.divisionAfter
                ? ` · ${battle.divisionBefore} → ${battle.divisionAfter}`
                : ''}
            </div>
          )}
          {battle.mode === 'event' && (
            <div className="tcg-event-result small">
              <Icon name="target" size={14} /> {battle.eventTitle ?? 'TCG Event'}
              {battle.winner === 'player'
                ? battle.eventRewardGranted
                  ? ` cleared — reward: ${battle.eventRewardLabel ?? 'claimed'}.`
                  : ' won — the reward could not be granted.'
                : ` — win to claim ${battle.eventRewardLabel ?? 'the event reward'}. You can retry this week.`}
            </div>
          )}
          <div className="small">
            The result is saved to battle history{battle.savedBattleId ? ` (#${battle.savedBattleId})` : ''} and the activity feed.
            {battle.mode === 'ranked' ? ' The ranked ladder is updated.' : ''}
            {battle.mode === 'tournament' ? ' The tournament bracket is updated.' : ''}
            {battle.mode === 'event' ? ' The event reward is added to your account.' : ''}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            {onRematch && <button className="primary small" disabled={busy} onClick={onRematch}>Rematch</button>}
            <button className="small" disabled={busy} onClick={onClear}>{finishClearLabel}</button>
            <button className="small ghost" onClick={() => { window.location.hash = '#/home' }}>See activity →</button>
          </div>
        </div>
      )}

      <div className={`tcg-stage${playerTurn ? ' turn-player' : ' turn-opponent'}${isSetup ? ' is-setup' : ''}${selectedCard ? ' has-selection' : ''}${fx ? ` fx-${fx.kind} fx-side-${fx.side}` : ''}`}>
        <div className="tcg-arena">
          <div className="tcg-stage-head">
            <span className="tcg-stage-name">{battle.deckName}</span>
            <span className="tcg-stage-vs">vs {battle.opponentName}</span>
          </div>
          <button className="tcg-gear" title="Battle menu" aria-label="Battle menu" onClick={() => setMenuOpen((v) => !v)}><Icon name="settings" size={19} /></button>
          <div className="tcg-edge-buttons">
            <button className="tcg-edge-hex" title="Battle log" aria-label="Battle log" onClick={() => setLogOpen(true)}><Icon name="message-circle" size={16} /></button>
          </div>
          <div className="tcg-table-metal" data-drop-zone="field" aria-hidden />
          <div className="tcg-pokeball-bg" aria-hidden />
          <span className="tcg-turn-rail left" aria-hidden />
          <span className="tcg-turn-rail right" aria-hidden />
          <div className="tcg-opp-hand-wrap">
            <HandBacks count={opponent.handCount} />
            {opponent.handCount > 0 && <span className="tcg-hand-count">{opponent.handCount}</span>}
          </div>
          <div className="tcg-hud">
            <div className={`tcg-hud-side opp${battle.current === 'opponent' && !battle.finished ? ' on' : ''}`}><span>PRIZES</span><b>{opponent.prizesRemaining}</b></div>
            <div className="tcg-hud-vs">VS</div>
            <div className={`tcg-hud-side ply${playerTurn ? ' on' : ''}`}><span>PRIZES</span><b>{player.prizesRemaining}</b></div>
          </div>
          <div className={`tcg-banner${banner ? ' show' : ''}`} aria-live="polite">{banner || (!playerTurn && !isSetup && !battle.finished ? `${battle.opponentName}'s turn` : '')}</div>
          {!isSetup && !battle.finished && (
            <div className={`tcg-log-feed${playerTurn ? ' player' : ' opponent'}`} aria-live="polite" aria-label="Recent actions">
              <div className="tcg-log-feed-head">
                <span className="tcg-log-feed-dot" aria-hidden />
                {playerTurn ? 'Your turn' : `${battle.opponentName}'s turn`}
              </div>
              {feedLines.length === 0 ? (
                <div className="tcg-log-feed-line empty">No actions yet.</div>
              ) : feedLines.map((line) => (
                <div key={line.key} className={`tcg-log-feed-line side-${line.side}${line.latest ? ' latest' : ''}`}>{line.text}</div>
              ))}
            </div>
          )}
          {setup && setupPhase !== 'first' && (
            <div className="tcg-setup-prompt" role="status">
              <span>{setupPhase === 'active' ? 'Drag a Basic Pokémon to your Active Spot.' : setupBenchPrompt}</span>
              {setupPhase === 'bench' && (
                <button className="tcg-setup-done" disabled={busy} onClick={() => send({ type: 'setup-ready' })}>DONE</button>
              )}
            </div>
          )}
          <div key={fx ? `fx-${fx.seq}` : 'fx'} className={`tcg-fx-layer${fx ? ` fx-${fx.kind} fx-side-${fx.side}` : ''}`} aria-hidden />
          {fx && fx.kind === 'attack' && (
            <div key={`attack-${fx.seq}`} className={`tcg-fx-attack fx-side-${fx.side}`} aria-hidden>
              <span className="tcg-fx-slash" />
              {fx.text && <span className="tcg-fx-attack-name">{fx.text}</span>}
              {fx.damage ? <span className={`tcg-fx-damage to-${fx.side === 'player' ? 'opponent' : 'player'}`}>-{fx.damage}</span> : null}
            </div>
          )}
          {fx && fx.kind === 'ko' && fx.text && (
            <div key={`ko-${fx.seq}`} className="tcg-fx-ko" aria-hidden>{fx.text} Knocked Out!</div>
          )}
          {fx && fx.kind === 'trainer' && fx.cardId && cards[fx.cardId]?.imageSmall && (
            <div key={`trainer-${fx.seq}`} className={`tcg-fx-playcard side-${fx.side}`} aria-hidden>
              <CardImg src={cards[fx.cardId].imageSmall} alt="" cardId={fx.cardId} rarity={cards[fx.cardId].rarity} noZoom />
            </div>
          )}
          <button
            className="tcg-end-turn"
            disabled={busy || !playerTurn}
            title={playerTurn ? 'End your turn' : 'Wait for your turn'}
            onClick={() => send({ type: 'pass' })}
          >
            <span>END</span>
            <span>TURN</span>
          </button>

          <section className={`tcg-half opponent${battle.current === 'opponent' && !battle.finished ? ' turn-active' : ''}`}>
            <div className="tcg-field-grid">
              <div className="tcg-piles tcg-piles-prizes">
                <Pile count={opponent.prizesRemaining} variant="prize" title={`Opponent has ${opponent.prizesRemaining} Prize cards left`} />
              </div>
              <div className="tcg-field-center">
                <div className={`tcg-bench-row${opponentBenchSlots > 5 ? ' wide' : ''}`}>
                  {Array.from({ length: opponentBenchSlots }).map((_, index) => {
                    const pokemon = opponent.bench[index] ?? null
                    return (
                      <PokemonSlot
                        key={index}
                        pokemon={pokemon}
                        card={pokemon ? cards[pokemon.cardId] ?? null : null}
                        cards={cards}
                        active={false}
                        own={false}
                        hidden={isSetup}
                        label={`Bench ${index + 1}`}
                        onHoverCard={setHoverCard}
                        onInspect={(c) => setInspectCard({ card: c, ownTarget: null })}
                        fxKind={slotFx(pokemon?.instanceId)}
                      />
                    )
                  })}
                </div>
                <div className="tcg-active-row">
                  <PokemonSlot
                    pokemon={opponent.active}
                    card={opponent.active ? cards[opponent.active.cardId] ?? null : null}
                    cards={cards}
                    active
                    own={false}
                    hidden={isSetup}
                    label="Active Spot"
                    onHoverCard={setHoverCard}
                    onInspect={(c) => setInspectCard({ card: c, ownTarget: null })}
                    fxKind={slotFx(opponent.active?.instanceId)}
                  />
                </div>
              </div>
              <div className="tcg-piles tcg-piles-deck">
                <Pile count={opponent.discard.length} variant="discard" topCard={opponent.discard.length > 0 ? cards[opponent.discard[opponent.discard.length - 1]] ?? null : null} onClick={() => setPileView({ side: 'opponent', kind: 'discard' })} title="View opponent's discard pile" />
                <Pile count={opponent.deckCount} variant="deck" />
              </div>
            </div>
          </section>

          <div className={`tcg-stadium-strip${battle.stadium ? '' : ' empty'}`}>
            {battle.stadium && (() => {
              const stadiumCard = cards[battle.stadium.cardId] ?? null
              return (
                <>
                  {stadiumCard?.imageSmall && (
                    <div className="tcg-stadium-card">
                      <CardImg src={stadiumCard.imageSmall} alt={stadiumCard.name} cardId={stadiumCard.id} rarity={stadiumCard.rarity} noZoom />
                    </div>
                  )}
                  <div className="tcg-stadium-info">
                    <span className="tcg-stadium-label">STADIUM</span>
                    <b>{stadiumCard?.name ?? battle.stadium.cardId}</b>
                    {cardHasActivatedStadiumEffect(stadiumCard) && playerTurn && !battle.flags.stadiumUsed && (
                      <button className="small primary" disabled={busy} onClick={() => send({ type: 'use-stadium' })}>
                        Use {stadiumCard?.name ?? 'Stadium'}
                      </button>
                    )}
                  </div>
                </>
              )
            })()}
          </div>

          <section className={`tcg-half player${playerTurn ? ' turn-active' : ''}`}>
            <div className="tcg-field-grid">
              <div className="tcg-piles tcg-piles-prizes">
                <Pile count={player.prizesRemaining} variant="prize" title={`You have ${player.prizesRemaining} Prize cards left`} />
              </div>
              <div className="tcg-field-center">
                <div className="tcg-active-row">
                  <PokemonSlot
                    pokemon={player.active}
                    card={playerActiveCard}
                    cards={cards}
                    active
                    own
                    label="Active Spot"
                    dropZone="active"
                    fxKind={slotFx(player.active?.instanceId)}
                    emptyHint={setupActivePlace ? 'Drag a Basic Pokémon here' : undefined}
                    targetable={player.active ? isTargetableOwn(activeTarget, player.active, true) : Boolean(setupActivePlace && basicSelected)}
                    onClick={
                      player.active
                        ? () => handleOwnPokemon(activeTarget, player.active!)
                        : setupActivePlace && basicSelected && selectionIndex != null
                          ? () => send({ type: 'setup-active', handIndex: selectionIndex })
                          : undefined
                    }
                    onHoverCard={setHoverCard}
                  />
                </div>
                <div className={`tcg-bench-row${playerBenchSlots > 5 ? ' wide' : ''}`}>
                  {Array.from({ length: playerBenchSlots }).map((_, index) => {
                    const pokemon = player.bench[index] ?? null
                    const target: TcgBattleTarget = { zone: 'bench', index }
                    const canPlayBasicHere = basicSelected && !pokemon && player.bench.length < playerBenchLimit && (playerTurn || setupPhase === 'bench')
                    return (
                      <PokemonSlot
                        key={index}
                        pokemon={pokemon}
                        card={pokemon ? cards[pokemon.cardId] ?? null : null}
                        cards={cards}
                        active={false}
                        own
                        dropZone={`bench-${index}`}
                        fxKind={slotFx(pokemon?.instanceId)}
                        label={pokemon ? `Bench ${index + 1}` : canPlayBasicHere ? `Play ${selectionCard?.name ?? 'Basic'} here` : `Bench ${index + 1}`}
                        emptyHint={canPlayBasicHere ? 'Click to play' : undefined}
                        targetable={
                          pokemon
                            ? isTargetableOwn(target, pokemon, false)
                            : Boolean(canPlayBasicHere)
                        }
                        onClick={
                          pokemon
                            ? () => handleOwnPokemon(target, pokemon)
                            : canPlayBasicHere && selectionIndex != null
                              ? () => send(setupPhase === 'bench' ? { type: 'setup-bench', handIndex: selectionIndex } : { type: 'play-basic', handIndex: selectionIndex })
                              : undefined
                        }
                        onHoverCard={setHoverCard}
                      />
                    )
                  })}
                </div>
              </div>
              <div className="tcg-piles tcg-piles-deck">
                <Pile count={player.discard.length} variant="discard" topCard={player.discard.length > 0 ? cards[player.discard[player.discard.length - 1]] ?? null : null} onClick={() => setPileView({ side: 'player', kind: 'discard' })} title="View your discard pile" />
                <Pile count={player.deckCount} variant="deck" />
              </div>
            </div>
            <div className="tcg-hand-area">
              {player.hand.length === 0 ? (
                isSetup ? null : <div className="home-mini">Your hand is empty.</div>
              ) : (
                <div className={`tcg-hand-fan${handGroups.length > 9 ? ' many' : ''}`}>
                  {handGroups.map(({ cardId, handIndex, count }) => {
                    const card = cards[cardId]
                    if (!card) return null
                    const selected = selectedHand === handIndex
                    const playable = isPlayableHandCard(card)
                    return (
                      <button
                        key={cardId}
                        className={`tcg-hand-card${selected ? ' on' : ''}${playable ? ' playable' : ' unplayable'}${drag?.handIndex === handIndex ? ' dragging' : ''}`}
                        disabled={!canInteract || busy}
                        title={`${card.name}${card.stage ? ` · ${card.stage}` : ''}${playable ? ' · Playable now' : ''}`}
                        onPointerDown={(event) => startHandDrag(event, handIndex, card)}
                        onDragStart={(event) => event.preventDefault()}
                        onMouseEnter={() => { if (!drag) setHoverCard(card) }}
                        onMouseLeave={() => setHoverCard(null)}
                        onClick={() => clickHand(handIndex)}
                      >
                        <CardImg
                          src={card.imageSmall}
                          alt={card.name}
                          cardId={card.id}
                          rarity={card.rarity}
                          noZoom
                        />
                        {count > 1 && <span className="tcg-hand-count-badge">{count}</span>}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </section>
          {selectedCard && selectedHand != null && (
            <div className="tcg-selected-bar">
              <div className="tcg-selected-bar-head">
                <b>{selectedCard.name}</b>
                <span>{selectedCard.supertype}{selectedCard.stage ? ` · ${selectedCard.stage}` : ''}</span>
              </div>
              {(selectedCard.effect?.trim() || selectedCard.rulesNote) && (
                <div className="tcg-card-rules">
                  {selectedCard.rulesNote && <b>{selectedCard.rulesNote}</b>}
                  {selectedCard.effect?.trim() && <span>{selectedCard.effect}</span>}
                </div>
              )}
              {selectedCard.supertype === 'Pokémon' && selectedCard.abilities.length > 0 && (
                <div className="tcg-card-abilities">
                  {selectedCard.abilities.map((ability, index) => (
                    <div className="tcg-card-ability" key={index}>
                      <div className="tcg-card-ability-head">
                        <span className="tcg-card-ability-tag">{ability.active === false ? 'Passive' : 'Ability'}</span>
                        <b>{ability.name}</b>
                      </div>
                      <span className="tcg-card-ability-effect">{ability.effect}</span>
                    </div>
                  ))}
                </div>
              )}
              {selectedCard.supertype === 'Pokémon' && selectedCard.attacks.length > 0 && (
                <div className="tcg-card-attacks">
                  {selectedCard.attacks.map((attack) => (
                    <div className="tcg-card-attack" key={attack.index}>
                      <div className="tcg-card-attack-head">
                        <AttackCost cost={attack.cost} />
                        <b>{attack.name}</b>
                        <span className="tcg-card-attack-dmg">{attack.baseDamage ?? '—'}</span>
                      </div>
                      {attack.effect && <span className="tcg-card-attack-effect">{attack.effect}</span>}
                    </div>
                  ))}
                </div>
              )}
              <div className="tcg-selected-bar-actions">
                {energySelected && (
                  <button className="small primary" disabled={busy || !playerTurn || battle.flags.attached} onClick={() => send({ type: 'attach', handIndex: selectedHand })}>
                    Attach to Active
                  </button>
                )}
                {isBasicPokemon(selectedCard) && (
                  <button className="small primary" disabled={busy || !playerTurn || player.bench.length >= playerBenchLimit} onClick={() => send({ type: 'play-basic', handIndex: selectedHand })}>
                    {player.bench.length >= playerBenchLimit ? 'Bench is full' : 'Play to Bench'}
                  </button>
                )}
                {evoSelected && (
                  <button
                    className="small primary"
                    disabled={busy || !playerTurn || !playerActiveCard || selectedCard.evolvesFrom !== playerActiveCard.name}
                    title={selectedCard.evolvesFrom === playerActiveCard?.name ? `Evolve ${playerActiveCard.name}` : `Click the ${selectedCard.evolvesFrom ?? 'matching'} Pokémon in play`}
                    onClick={() => send({ type: 'evolve', handIndex: selectedHand, target: activeTarget })}
                  >
                    Evolve Active
                  </button>
                )}
                {trainerSelected && selectedTrainerKind !== 'Pokémon Tool' && (
                  <button
                    className="small primary"
                    disabled={busy || !playerTurn || selectedSupporterBlocked || selectedStadiumBlocked || selectedGutsyBlocked}
                    title={
                      selectedSupporterBlocked
                        ? battle.flags.supporterUsed ? 'One Supporter per turn.' : 'A Supporter cannot be played on your first turn.'
                        : selectedStadiumBlocked
                          ? 'A Stadium is already in play or was played this turn.'
                          : selectedGutsyBlocked
                            ? 'Gutsy Pickaxe needs a Benched Pokémon.'
                            : `Play ${selectedCard.name}`
                    }
                    onClick={() => send({ type: 'play-trainer', handIndex: selectedHand })}
                  >
                    {selectedStadiumBlocked ? 'Stadium unavailable' : selectedSupporterBlocked ? 'Supporter unavailable' : selectedGutsyBlocked ? 'Needs Bench' : `Play ${selectedTrainerKind === 'Stadium' ? 'Stadium' : selectedTrainerKind === 'Supporter' ? 'Supporter' : 'Trainer'}`}
                  </button>
                )}
                <button className="small ghost" onClick={() => setSelectedHand(null)}>Close</button>
              </div>
              {(energySelected || evoSelected || trainerWantsTarget) && (
                <span className="tcg-selected-hint">
                  {energySelected
                    ? 'Or click one of your Pokémon in play to attach there.'
                    : evoSelected
                      ? `Or click the ${selectedCard.evolvesFrom ?? 'matching'} Pokémon in play to evolve it.`
                      : trainerKind(selectedCard) === 'Pokémon Tool'
                        ? 'Click one of your Pokémon in play to attach this Tool.'
                        : selectedCard.name === 'Switch'
                          ? 'Click a Benched Pokémon to switch it into the Active Spot.'
                          : selectedCard.name === 'Rare Candy'
                            ? 'Click a Basic Pokémon in play to evolve it.'
                            : 'Click a target in play, or use Play above for the automatic choice.'}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {pileView && (
        <div className="tcg-pile-popup panel">
          <div className="home-sec-head">
            <b className="small">{pileView.side === 'player' ? 'Your' : `${battle.opponentName}'s`} discard pile</b>
            <button className="small ghost" onClick={() => setPileView(null)}>Close</button>
          </div>
          {playerDiscardCards.length === 0 ? (
            <div className="home-mini">Empty.</div>
          ) : (
            <div className="tcg-pile-cards">
              {playerDiscardCards.map((id, index) => {
                const card = cards[id]
                if (!card) return null
                return (
                  <div className="tcg-pile-card" key={`${id}-${index}`}>
                    <CardImg src={card.imageSmall} alt={card.name} cardId={card.id} rarity={card.rarity} />
                    <span className="small">{card.name}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
      {previewCard && !inspectCard && !battle.pending && !menuOpen && !logOpen && !drag && (
        <div className={`tcg-hover-preview${selectedCard && previewCard.id === selectedCard.id ? ' selected' : ''}`} aria-hidden>
          <CardImg src={previewCard.imageSmall} alt={previewCard.name} cardId={previewCard.id} rarity={previewCard.rarity} noZoom />
        </div>
      )}
      {drag && dragCard && (
        <div className="tcg-drag-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden>
          <CardImg src={dragCard.imageSmall} alt={dragCard.name} cardId={dragCard.id} rarity={dragCard.rarity} noZoom />
        </div>
      )}
      {setupCoin && setupPhase === 'first' && shownCoinStage !== 'done' && (
        <div className={`tcg-coin-overlay${shownCoinStage === 'result' ? ' result' : ''}`} role="dialog" aria-modal="true" aria-label="Coin flip">
          <div className={`tcg-coin ${shownCoinStage === 'result' ? 'settled' : 'flipping'} ${setupCoin.result}`} aria-hidden>
            <div className="tcg-coin-face heads"><Icon name="flame" size="56%" /></div>
            <div className="tcg-coin-face tails"><img src={cardBack} alt="" draggable={false} /></div>
          </div>
          {shownCoinStage === 'result' && (
            <div className={`tcg-coin-pill ${setupCoin.result}`}>{setupCoin.result === 'heads' ? 'HEADS' : 'TAILS'}</div>
          )}
          <div className="tcg-coin-caption" aria-live="assertive">
            {shownCoinStage === 'flip'
              ? `${setupCoin.caller === 'player' ? 'You' : battle.opponentName || OPPONENT_NAME} chose ${setupCoin.call}. Flipping the coin...`
              : `${setupCoin.result === 'heads' ? 'Heads' : 'Tails'}! ${setupCoin.winner === 'player' ? 'You' : battle.opponentName || OPPONENT_NAME} won the flip.`}
          </div>
          <div className="tcg-coin-footer">Flipping 1 coin</div>
        </div>
      )}
      {setupPhase === 'first' && (!setupCoin || (shownCoinStage === 'done' && setupCoin.winner === 'player')) && (
        <div className="tcg-setup-first-backdrop">
          <div className="tcg-setup-first" role="dialog" aria-modal="true" aria-label="Go first">
            {setupCoin && <div className="tcg-setup-first-coin">You won the coin flip — {setupCoin.result}.</div>}
            <div className="tcg-setup-first-title">Do you want to go first?</div>
            <div className="tcg-setup-first-actions">
              <button className="tcg-setup-yes" disabled={busy} onClick={() => send({ type: 'setup-first', yes: true })}>YES</button>
              <button className="tcg-setup-no" disabled={busy} onClick={() => send({ type: 'setup-first', yes: false })}>NO</button>
            </div>
          </div>
        </div>
      )}
      {inspectCard && (() => {
        const card = inspectCard.card
        const ownTarget = inspectCard.ownTarget
        const ownPokemon = ownTarget ? (ownTarget.zone === 'active' ? player.active : player.bench[ownTarget.index] ?? null) : null
        const ownActive = Boolean(ownTarget && ownTarget.zone === 'active' && playerActive && playerActiveCard && ownPokemon && ownPokemon.instanceId === playerActive.instanceId)
        const blocked = ownActive ? cannotAttackReason() : 'Not your Active Pokémon.'
        return (
          <div className="tcg-inspect-overlay" role="dialog" aria-modal="true" aria-label={card.name} onClick={() => setInspectCard(null)}>
            <div className={`tcg-inspect-card${card.supertype === 'Pokémon' ? ' with-attacks' : ''}`} onClick={(event) => event.stopPropagation()}>
              <CardImg src={card.imageSmall} alt={card.name} cardId={card.id} rarity={card.rarity} noZoom />
              {card.supertype === 'Pokémon' ? (
                <div className="tcg-inspect-attacks">
                  {card.abilities.length > 0 && (
                    <div className="tcg-inspect-abilities">
                      {card.abilities.map((ability, abilityIndex) => {
                        const passive = ability.active === false || PASSIVE_ABILITIES.includes(ability.name)
                        const status = ownTarget && ownPokemon
                          ? abilityState(ownPokemon, card, abilityIndex)
                          : { usable: false, reason: '' }
                        return (
                          <button
                            type="button"
                            key={`ability-${abilityIndex}`}
                            className={`tcg-inspect-ability${status.usable ? ' is-usable' : ownTarget ? ' is-blocked' : ''}`}
                            disabled={!status.usable}
                            aria-label={status.usable ? `Use ability ${ability.name}` : `${ability.name} ability`}
                            onClick={() => {
                              if (!ownTarget || !status.usable) return
                              setInspectCard(null)
                              useAbility(ownTarget, abilityIndex)
                            }}
                          >
                            <span className="tcg-inspect-ability-head">
                              <Icon name="sparkles" size={12} />
                              <span className="tcg-inspect-ability-tag">{passive ? 'Passive' : 'Ability'}</span>
                              <b>{ability.name}</b>
                            </span>
                            <span className="tcg-inspect-ability-effect">{ability.effect}</span>
                            {ownTarget && !status.usable && status.reason && (
                              <span className="tcg-inspect-ability-hint">{status.reason}</span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  )}
                  {(() => {
                    const attackList = ownActive && ownTarget && ownPokemon && playerActive === ownPokemon ? attacksForPokemonView(ownPokemon, card, cards) : card.attacks
                    if (attackList.length === 0) return <div className="tcg-inspect-noattack">No attacks.</div>
                    return attackList.map((attack, attackIndex) => {
                    const locked = Boolean(playerActive && playerActive.lockedAttackName === attack.name && playerActive.lockedAttackTurn === battle.turn)
                    const payable = ownActive && canPay(playerActive, playerActiveCard, attack.cost, cards)
                    const usable = ownActive && !busy && !blocked && !locked && payable
                    const reason = blocked ?? (locked ? `${attack.name} cannot be used this turn.` : !payable ? 'Not enough attached Energy.' : 'Use this attack.')
                    return (
                      <button
                        type="button"
                        key={`${attack.name}-${attackIndex}`}
                        className={`tcg-inspect-attack${usable ? ' is-usable' : ownTarget ? ' is-blocked' : ''}`}
                        disabled={!usable}
                        aria-label={usable ? `Use ${attack.name}` : attack.name}
                        onClick={() => { setInspectCard(null); send({ type: 'attack', attackIndex }) }}
                      >
                        <span className="tcg-inspect-attack-head">
                          <AttackCost cost={attack.cost} />
                          <b>{attack.name}</b>
                          <span className="tcg-inspect-attack-dmg">{attack.baseDamage ?? '—'}</span>
                        </span>
                        {attack.effect && <span className="tcg-inspect-attack-effect">{attack.effect}</span>}
                        {ownTarget && !usable && <span className="tcg-inspect-attack-hint">{reason}</span>}
                      </button>
                    )
                    })
                  })()}
                  <div className="tcg-inspect-stats">
                    <span>
                      weakness{' '}
                      {card.weaknesses.length === 0
                        ? '—'
                        : card.weaknesses.map((weak, index) => (
                          <span key={index} className="tcg-stat"><EnergyIcon type={weak.type} size={13} /> {weak.value}</span>
                        ))}
                    </span>
                    <span>
                      resistance{' '}
                      {card.resistances.length === 0
                        ? '—'
                        : card.resistances.map((resist, index) => (
                          <span key={index} className="tcg-stat"><EnergyIcon type={resist.type} size={13} /> {resist.value}</span>
                        ))}
                    </span>
                    <span>
                      retreat{' '}
                      {(card.retreat ?? 0) === 0
                        ? '—'
                        : <AttackCost cost={Array.from({ length: Math.max(0, card.retreat ?? 0) }, () => 'Colorless')} />}
                    </span>
                  </div>
                  {!isSetup && ownActive && ownTarget && ownPokemon && playerActiveCard && (
                    <div className="tcg-inspect-actions">
                      <button
                        type="button"
                        className={`tcg-inspect-btn${retreatMode ? ' on' : ''}`}
                        disabled={!canRetreat || busy}
                        title={
                          canRetreat
                            ? `Retreat cost ${retreatCost}. Choose a Benched Pokémon to send out.`
                            : battle.flags.retreated
                              ? 'Already retreated this turn.'
                              : player.bench.length === 0
                                ? 'No Benched Pokémon to send out.'
                                : playerActive?.retreatLockNext
                                  ? 'This Pokémon cannot retreat this turn.'
                                  : `Needs ${retreatCost} attached Energy to retreat.`
                        }
                        onClick={() => { setInspectCard(null); setSelectedHand(null); setRetreatMode(true) }}
                      >
                        {retreatMode ? 'Choose Bench…' : `Retreat (${retreatCost})`}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                (card.effect?.trim() || card.rulesNote) && (
                  <div className="tcg-inspect-rules">
                    {card.rulesNote && <b>{card.rulesNote}</b>}
                    {card.effect?.trim() && <span>{card.effect}</span>}
                  </div>
                )
              )}
              <button className="tcg-inspect-close" onClick={() => setInspectCard(null)} title="Close card preview" aria-label="Close card preview"><Icon name="x" size={16} /></button>
            </div>
          </div>
        )
      })()}
      {logOpen && (
        <div className="tcg-drawer-backdrop" onClick={() => setLogOpen(false)}>
          <div className="tcg-drawer tcg-log-drawer" role="dialog" aria-label="Battle log" onClick={(event) => event.stopPropagation()}>
            <div className="tcg-drawer-head"><b>Battle log</b><button className="tcg-drawer-close" aria-label="Close battle log" onClick={() => setLogOpen(false)}><Icon name="x" size={15} /></button></div>
            <div className="tcg-log">
              {battle.log.slice(-80).map((entry, index) => (
                <div className={`tcg-log-line side-${entry.side}`} key={index}>{describeBattleLog(entry, cards, battle.opponentName || OPPONENT_NAME)}</div>
              ))}
            </div>
          </div>
        </div>
      )}
      {menuOpen && (
        <div className="tcg-drawer-backdrop" onClick={() => setMenuOpen(false)}>
          <div className="tcg-menu-panel" role="dialog" aria-label="Battle menu" onClick={(event) => event.stopPropagation()}>
            <div className="tcg-drawer-head"><b>{battle.deckName} vs {battle.opponentName}</b><button className="tcg-drawer-close" aria-label="Close battle menu" onClick={() => setMenuOpen(false)}><Icon name="x" size={15} /></button></div>
            <div className="tcg-menu-meta">Turn {battle.turn} · {battle.finished ? 'Battle finished' : playerTurn ? 'Your turn' : `${battle.opponentName}'s turn`}{battle.mode === 'ranked' && battle.opponentTier ? ` · ${tierName(battle.opponentTier)}` : ''}</div>
            <div className="tcg-menu-flags">
              <span className={battle.flags.attached ? 'on' : ''}>Energy {battle.flags.attached ? 'attached' : 'available'}</span>
              <span className={battle.flags.attacked ? 'on' : ''}>Attack {battle.flags.attacked ? 'used' : 'available'}</span>
              <span className={battle.flags.supporterUsed ? 'on' : ''}>Supporter {battle.flags.supporterUsed ? 'used' : 'available'}</span>
              <span className={battle.flags.retreated ? 'on' : ''}>Retreat {battle.flags.retreated ? 'used' : 'available'}</span>
            </div>
            <div className="tcg-menu-actions">
              <button className="small ghost" onClick={() => { setMenuOpen(false); setLogOpen(true) }}>Battle log</button>
              <button className="small" disabled={busy} onClick={() => { setMenuOpen(false); onClear() }}>{battle.finished ? finishClearLabel : 'Concede'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function BattleHistory({ history }: { history: TcgBattleHistoryRow[] }) {
  return (
    <div className="panel tcg-history">
      <div className="home-sec-head">
        <b className="small"><Icon name="scroll" size={15} /> Battle history</b>
        <span className="faint small">{history.length} saved battle{history.length === 1 ? '' : 's'}</span>
      </div>
      {history.length === 0 ? (
        <div className="home-mini">No finished battles yet. Start one from a legal saved deck.</div>
      ) : (
        <div className="stack">
          {history.map((row) => (
            <div className="row" key={row.id} style={{ gap: 10 }}>
              <span className={`tcg-hist-ico${row.winner === 'player' ? ' win' : ''}`} aria-hidden><Icon name={row.winner === 'player' ? 'trophy' : 'x-circle'} size={15} /></span>
              <span className="grow small">
                {row.winner === 'player' ? 'Win' : 'Loss'} ·{' '}
                {row.mode === 'ranked'
                  ? `Ranked vs ${row.opponentName ?? tierName(row.opponentTier)}`
                  : row.mode === 'tournament'
                    ? `Tournament vs ${row.opponentName ?? 'Opponent'}`
                    : row.mode === 'event'
                      ? `Event vs ${row.opponentName ?? 'Opponent'}`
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
        <b className="small"><Icon name="medal" size={15} /> Ranked ladder</b>
        <span className="faint small">
          Season {season.number} · {fmtSeasonDate(season.start)} → {fmtSeasonDate(season.end)} ·{' '}
          {season.daysLeft === 0 ? 'ends today' : `${season.daysLeft} day${season.daysLeft === 1 ? '' : 's'} left`}
        </span>
      </div>
      <div className="tcg-ranked-top">
        <div className="tcg-ranked-rating">
          <span className="faint small">Rating</span>
          <b>{ranked.rating}</b>
          <span className="badge"><Icon name={divisionIcon(division.id)} size={12} /> {division.name}</span>
        </div>
        <div className="tcg-ranked-meta">
          <div><span className="faint small">Record</span><b>{ranked.wins}–{ranked.losses}</b></div>
          <div><span className="faint small">Streak</span><b>{ranked.streak > 0 ? <><Icon name="flame" size={13} /> {ranked.streak}</> : '—'}</b></div>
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
        <b>Next opponent:</b> <Icon name={avatarIcon(ranked.opponent.avatar)} size={13} /> {ranked.opponent.name} · {ranked.opponent.rating} rating. Ranked matches use AI tiers; live multiplayer is not in this slice.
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
                <span className="badge"><Icon name={divisionIcon(entry.division.id)} size={12} /> {entry.division.name}</span>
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
  const { toast, refreshState, openCard, detailCardId } = useStore()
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
  const [deckFormat, setDeckFormat] = useState<TcgFormat>('unlimited')
  const [validation, setValidation] = useState<TcgDeckValidation | null>(null)
  const [validating, setValidating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [cardQuery, setCardQuery] = useState('')
  const [playableOnly, setPlayableOnly] = useState(true)
  const [importText, setImportText] = useState('')
  const [importing, setImporting] = useState(false)
  const [importMessage, setImportMessage] = useState<{ kind: 'good' | 'bad' | 'info'; text: string } | null>(null)
  const [importUnresolved, setImportUnresolved] = useState<string[]>([])
  const [extraCards, setExtraCards] = useState<Record<string, TcgOwnedCard>>({})
  const detailWasOpen = useRef(false)

  const load = useCallback(async () => {
    try {
      const [decksRes, hist, activeRes, rankedRes] = await Promise.all([
        api.tcgDecks(),
        api.tcgBattleHistory(),
        api.tcgActiveBattle(),
        api.tcgRanked(),
      ])
      setData(decksRes)
      setExtraCards((prev) => ({ ...prev, ...(decksRes.cardInfo ?? {}) }))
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

  // A purchase in the card detail modal changes owned copies. Reload the
  // builder data after the modal closes so gray missing cards update.
  useEffect(() => {
    if (detailCardId) {
      detailWasOpen.current = true
      return
    }
    if (detailWasOpen.current) {
      detailWasOpen.current = false
      void load()
    }
  }, [detailCardId, load])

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
  }, [builderOpen, deckCards, deckFormat, data])

  const owned = data?.owned ?? []
  const cardInfoById = useMemo(() => {
    const map = new Map<string, TcgOwnedCard>()
    for (const [cardId, card] of Object.entries(extraCards)) map.set(cardId, card)
    for (const card of owned) map.set(card.cardId, card)
    return map
  }, [extraCards, owned])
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
    return [...counts.entries()].map(([cardId, count]) => {
      const card = cardInfoById.get(cardId) ?? null
      const ownedCopies = card?.owned ?? 0
      return { cardId, count, card, ownedCopies, missing: Math.max(0, count - ownedCopies) }
    })
  }, [deckCards, cardInfoById])

  const startBattle = async (deckId: number, mode: 'casual' | 'ranked' = 'casual') => {
    setBusy(true)
    try {
      const res = await api.tcgStartBattle(deckId, mode)
      if (res.ok) {
        setBattle(res.battle)
        setBuilderOpen(false)
        await refreshHistory()
        refreshState()
        toast(mode === 'ranked' ? 'Ranked battle started.' : `Casual duel started vs ${res.battle.opponentName}.`, 'good')
      } else {
        toast(res.error, 'bad')
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not start the battle.', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const applyBattle = useCallback((next: TcgBattleView) => {
    setBattle(next)
    if (next.finished) {
      void refreshHistory()
      void refreshRanked()
      refreshState()
    }
  }, [refreshHistory, refreshRanked, refreshState])

  const act = async (action: TcgBattleAction) => {
    if (!battle || busy) return
    setBusy(true)
    try {
      const res = await api.tcgBattleAction(action)
      if (res.ok) {
        applyBattle(res.battle)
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
    if (battle && (battle.mode === 'casual' || battle.mode === 'ranked')) await startBattle(battle.deckId, battle.mode)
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
    setImportMessage(null)
    setImportUnresolved([])
    setBuilderOpen(true)
  }

  const newDeck = () => {
    setDeckName('')
    setDeckCards([])
    setDeckFormat('unlimited')
    setValidation(null)
    setImportMessage(null)
    setImportUnresolved([])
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

  const importDeck = async () => {
    const text = importText.trim()
    if (!text) {
      toast('Paste a deck list or a Limitless TCG deck link first.', 'bad')
      return
    }
    setImporting(true)
    setImportMessage(null)
    setImportUnresolved([])
    try {
      const res = await api.tcgImportDeck(text)
      if (!res.ok) {
        const message = res.error ?? 'Could not import that deck list.'
        setImportMessage({ kind: 'bad', text: message })
        toast(message, 'bad')
        return
      }
      setExtraCards((prev) => ({ ...prev, ...res.cardInfo }))
      if (res.cards.length > 0) setDeckCards(res.cards)
      if (res.name) setDeckName(res.name)
      else if (!deckName.trim()) setDeckName('Imported Deck')
      setImportUnresolved(res.unresolved)
      const sourceNote = res.sourceUrl ? ' from Limitless TCG' : ''
      const unresolvedNote = res.unresolved.length > 0
        ? ` ${res.unresolved.length} line${res.unresolved.length === 1 ? '' : 's'} could not be matched.`
        : ''
      const message = `Imported ${res.cards.length} card${res.cards.length === 1 ? '' : 's'}${sourceNote}.${unresolvedNote}`
      setImportMessage({ kind: res.unresolved.length > 0 ? 'info' : 'good', text: message })
      toast(message, res.unresolved.length > 0 ? 'info' : 'good')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not import that deck list.'
      setImportMessage({ kind: 'bad', text: message })
      toast(message, 'bad')
    } finally {
      setImporting(false)
    }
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
        if (res.reasons.some((reason) => reason !== 'deck name is required')) {
          setValidation({ ok: false, saveOk: false, reasons: res.reasons, count: deckCards.length, format: deckFormat })
        }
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
    return <LoadFailure what="the TCG hub" sub="The local server did not answer. No battle was started." onRetry={() => { setStatus('loading'); load() }} />
  }
  if (status === 'loading' || !data) {
    return <UiEmpty icon="swords" title="Opening TCG…" text="Reading your saved decks, owned cards and battle history." />
  }

  const playableOwned = owned.filter((card) => card.hasCombat).length

  return (
    <div className="tcg-hub tcg-battle-tab">
      {battle && battle.mode === 'tournament' ? (
        <div className="panel">
          <div className="home-sec-head">
            <b className="small"><Icon name="trophy" size={15} /> TCG Tournament battle in progress</b>
          </div>
          <div className="small">You have an active TCG tournament battle. Open the TCG Tournament tab to continue it.</div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="small primary" onClick={() => { window.location.hash = '#/tcg/tournament' }}>Open TCG Tournament →</button>
          </div>
        </div>
      ) : battle && battle.mode === 'event' ? (
        <div className="panel">
          <div className="home-sec-head">
            <b className="small"><Icon name="target" size={15} /> TCG Event battle in progress</b>
          </div>
          <div className="small">You have an active weekly event battle. Open the TCG Events tab to continue it.</div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="small primary" onClick={() => { window.location.hash = '#/tcg/events' }}>Open TCG Events →</button>
          </div>
        </div>
      ) : battle ? (
        <BattleBoard battle={battle} busy={busy} onAction={act} onBattleUpdate={applyBattle} onClear={clearBattle} onRematch={rematch} />
      ) : (
        <>
          <div className="panel tcg-hub-head">
            <div>
              <div className="home-kicker">TCG Battle</div>
              <div className="small" style={{ marginTop: 4 }}>
                Build a 60-card deck from cards you own, queue for a casual duel or ranked battle, play a weekly event or climb the ranked ladder. Cards are never consumed.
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
                <b className="small"><Icon name="wrench" size={15} /> Build a deck</b>
                <span className="faint small">
                  {validating ? 'Checking deck…' : validation?.ok ? 'Legal deck' : validation?.saveOk ? 'Missing cards' : 'Not legal yet'}
                </span>
              </div>
              <div className="tcg-builder-top">
                <label className="tcg-field">
                  <span className="faint small">Deck name</span>
                  <input value={deckName} onChange={(e) => setDeckName(e.target.value)} placeholder="Deck name" />
                </label>
                <label className="tcg-field">
                  <span className="faint small">Format</span>
                  <select value={deckFormat} onChange={(e) => setDeckFormat(e.target.value === 'standard' ? 'standard' : e.target.value === 'expanded' ? 'expanded' : 'unlimited')}>
                    <option value="unlimited">Unlimited</option>
                    <option value="expanded">Expanded</option>
                    <option value="standard">Standard</option>
                  </select>
                </label>
                <div className="tcg-count"><span className="faint small">Cards</span><b>{deckCards.length} / 60</b></div>
                <button className="primary small" disabled={saving || validating || !(validation?.saveOk ?? validation?.ok)} onClick={saveDeck}>
                  {saving ? 'Saving…' : 'Save deck'}
                </button>
              </div>

              <div className="tcg-import">
                <b className="small"><Icon name="file-text" size={15} /> Import a deck</b>
                <div className="faint small" style={{ marginTop: 2 }}>
                  Paste a Limitless TCG deck link, or copy a deck list from Limitless TCG, Pokémon TCG Live or another card site.
                </div>
                <textarea
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder={'https://limitlesstcg.com/decks/list/30015\nor\n4 Riolu SVI 112\n4 Dreepy TWM 128'}
                  aria-label="Deck list or Limitless TCG link"
                />
                <div className="tcg-import-actions">
                  <button className="small primary" disabled={importing || !importText.trim()} onClick={importDeck}>
                    {importing ? 'Importing…' : 'Import deck'}
                  </button>
                  <span className="faint small">Cards you do not own appear gray. Click one to open its card page and buy it.</span>
                </div>
                {importMessage && (
                  <div className={`tcg-import-msg ${importMessage.kind}`}>
                    {importMessage.text}
                    {importUnresolved.length > 0 && (
                      <ul className="tcg-import-unresolved">
                        {importUnresolved.map((line, index) => <li key={`${line}-${index}`}>{line}</li>)}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {validation && (
                validation.ok ? (
                  <div className="tcg-ok"><Icon name="circle-check" size={14} /> Legal deck — ready to battle.</div>
                ) : validation.saveOk ? (
                  <div className="tcg-reasons">
                    <b className="small">Cards you are missing</b>
                    <ul>
                      {validation.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                    </ul>
                    <div className="faint small" style={{ marginTop: 5 }}>
                      Click a gray card in the deck list to open it and buy it. You can save this deck and finish buying later.
                    </div>
                  </div>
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
                    <UiEmpty
                      icon="boxes"
                      title={playableOwned === 0 ? 'No owned cards with combat data' : 'No owned cards match'}
                      text={playableOwned === 0 ? 'Open Scarlet & Violet packs to find playable cards. The deck builder only uses cards you own.' : 'Try another search or show all owned cards.'}
                      action={playableOwned === 0 ? <button className="small primary" onClick={() => { window.location.hash = '#/packs' }}>Pack Shop</button> : undefined}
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
                      {deckGroups.map(({ cardId, card, count, ownedCopies, missing }) => {
                        const name = card?.name ?? cardId
                        const meta = `${card?.setId ? `${card.setId.toUpperCase()} ` : ''}${card?.number ?? ''}`.trim()
                        const status = missing > 0
                          ? ownedCopies === 0
                            ? `You do not own this · need ${missing} · click to buy`
                            : `You own ${ownedCopies} · need ${missing} more · click to buy`
                          : meta || 'Owned'
                        return (
                          <div
                            className={`tcg-deck-item${missing > 0 ? (ownedCopies === 0 ? ' missing' : ' short') : ''}`}
                            key={cardId}
                          >
                            <button
                              type="button"
                              className="tcg-deck-open"
                              title={missing > 0 ? `Open ${name} to buy it` : `Open ${name}`}
                              onClick={() => void openCard(cardId)}
                            >
                              <span className="tcg-deck-art">
                                <CardImg
                                  src={card?.imageSmall}
                                  alt={name}
                                  cardId={cardId}
                                  rarity={card?.rarity}
                                  noZoom
                                />
                              </span>
                              <span className="tcg-deck-text">
                                <span className="small"><b>{name}</b> <span className="faint">× {count}</span></span>
                                <span className="faint small">{status}</span>
                              </span>
                            </button>
                            <button className="small ghost" onClick={() => removeCard(cardId)} aria-label={`Remove one ${name}`}>−</button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="panel tcg-decks">
              <div className="home-sec-head">
                <b className="small"><Icon name="layers" size={15} /> Your decks</b>
                <span className="faint small">Pick a legal deck and queue for a random casual AI or ranked battle</span>
              </div>
              {data.starterDeck && (
                <div className="panel" style={{ marginBottom: 10 }}>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div className="grow" style={{ minWidth: 180 }}>
                      <b className="small"><Icon name="gift" size={15} /> {data.starterDeck.name}</b>
                      <div className="faint small">{data.starterDeck.description}</div>
                    </div>
                    <button
                      className="small primary"
                      disabled={busy}
                      title="Queue for a casual duel against a random AI deck with the free loaner deck."
                      onClick={() => startBattle(0, 'casual')}
                    >
                      Casual with loaner
                    </button>
                    <button
                      className="small"
                      disabled={busy}
                      title="Start a ranked battle with the free loaner deck."
                      onClick={() => startBattle(0, 'ranked')}
                    >
                      Ranked with loaner
                    </button>
                  </div>
                </div>
              )}
              {data.decks.length === 0 ? (
                <UiEmpty
                  icon="layers"
                  title="No saved decks yet"
                  text="Build a 60-card deck from cards you own, or start a casual duel with the free Starter Loaner Deck above."
                  action={<button className="small primary" onClick={newDeck}>Build a deck</button>}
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
                            <div className="small tcg-legal"><Icon name="circle-check" size={13} /> Legal — ready to battle</div>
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
                            title={legal ? 'Queue for a casual duel against a random AI deck.' : 'Fix the deck before battle.'}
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
