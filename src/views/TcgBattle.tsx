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
import { CardImg, EmptyState, LoadFailure, SearchInput, fmtDate, matchesQuery } from '../components'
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
const TARGET_TRAINERS = ['Switch', 'Potion', 'Penny', 'Rare Candy', 'Energy Switch']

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
      if (used[i] || !units[i].includes(need)) continue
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
  if (card.subtypes.some((sub) => sub.toLowerCase().includes('tool'))) return 'Pokémon Tool'
  return 'Item'
}

function needsOwnTarget(card: TcgBattleCard): boolean {
  if (!isTrainer(card)) return false
  return trainerKind(card) === 'Pokémon Tool' || TARGET_TRAINERS.includes(card.name)
}


function cardName(cards: Record<string, TcgBattleCard>, value: unknown): string {
  return typeof value === 'string' ? cards[value]?.name ?? value : '?'
}

function textValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function describeLog(entry: TcgBattleLogEntry, cards: Record<string, TcgBattleCard>, opponentName: string): string {
  const who = entry.side === 'player' ? 'You' : opponentName
  const field = (key: string) => entry[key]
  switch (entry.type) {
    case 'setup': {
      const mulligans = Number(entry.mulligans ?? 0)
      return `${who} set ${cardName(cards, entry.active)} as Active${mulligans > 0 ? ` after ${mulligans} mulligan${mulligans === 1 ? '' : 's'}` : ''}.`
    }
    case 'mulligan':
      return `${who} took mulligan ${textValue(entry.mulligans)}.`
    case 'mulligan-bonus': {
      const count = Number(entry.count ?? 1)
      return `${who} drew ${count} extra card${count === 1 ? '' : 's'} after a mulligan.`
    }
    case 'draw':
      return entry.hidden ? `${who} drew a card.` : `${who} drew ${cardName(cards, entry.cardId)}.`
    case 'draw-many': {
      const count = Number(entry.count ?? (Array.isArray(entry.cardIds) ? entry.cardIds.length : 0))
      return `${who} drew ${count} card${count === 1 ? '' : 's'}.`
    }
    case 'draw-skip':
      return `${who} had no card to draw.`
    case 'attach':
      return `${who} attached ${cardName(cards, entry.cardId)} to ${cardName(cards, entry.target)}.`
    case 'basic':
      return `${who} put ${cardName(cards, entry.cardId)} onto the Bench.`
    case 'evolve':
      return `${who} evolved ${textValue(entry.from) || cardName(cards, entry.fromId)} into ${textValue(entry.to) || cardName(cards, entry.toId)}${entry.rareCandy ? ' with Rare Candy' : ''}.`
    case 'tool':
      return `${who} attached ${textValue(entry.name) || cardName(cards, entry.cardId)} to ${cardName(cards, entry.target)}.`
    case 'ability':
      if (entry.passive) return `${who}'s ${textValue(entry.name)} is active.`
      return `${who} used ${textValue(entry.name)}${entry.target ? ` on ${cardName(cards, entry.target)}` : ''}.`
    case 'ability-passive':
      return `${who}'s ${textValue(entry.name)} is active.`
    case 'trainer':
    case 'stadium':
      return `${who} played ${textValue(entry.name) || cardName(cards, entry.cardId)}.`
    case 'trainer-effect':
      return `${who} resolved ${textValue(entry.name) || cardName(cards, entry.cardId)}.`
    case 'stadium-replaced':
      return `${who}'s Stadium was replaced.`
    case 'stadium-discarded':
      return `${who} discarded the Stadium in play.`
    case 'attack': {
      const weakness = entry.weakness ? ' Weakness applied.' : ''
      const resistance = entry.resistance ? ' Resistance applied.' : ''
      const coins = entry.coins != null ? ` (${textValue(entry.coins)} heads)` : ''
      return `${who}'s ${textValue(entry.attacker) || cardName(cards, entry.attackerId)} used ${textValue(entry.attack)} for ${textValue(entry.damage)} damage${coins}.${weakness}${resistance}`
    }
    case 'coin':
      return `${who} flipped ${textValue(entry.reason) || 'a coin'}: ${entry.heads ? 'Heads' : 'Tails'}.`
    case 'knockout':
      return `${cardName(cards, entry.knockout)} was Knocked Out.`
    case 'prize': {
      const remaining = entry.remaining != null ? ` (${textValue(entry.remaining)} Prizes left)` : ''
      if (entry.hidden || entry.cardId == null) return `${who} took a Prize card${remaining}.`
      return `${who} took ${cardName(cards, entry.cardId)} as a Prize${remaining}.`
    }
    case 'promote':
      return `${who} sent out ${textValue(entry.name) || cardName(cards, entry.cardId)}.`
    case 'retreat':
      return `${who} retreated ${cardName(cards, entry.fromCardId)} and sent out ${cardName(cards, entry.toCardId)}.`
    case 'self-damage':
      return `${cardName(cards, entry.pokemon)} did ${textValue(entry.damage)} damage to itself.`
    case 'bench-damage':
      return `${cardName(cards, entry.pokemon)} took ${textValue(entry.damage)} damage on the Bench.`
    case 'confusion-hit':
      return `${cardName(cards, entry.pokemon)} hit itself in confusion for ${textValue(entry.damage)} damage.`
    case 'condition-cure':
      return `${cardName(cards, entry.pokemon)} recovered from ${textValue(entry.condition) || 'its Special Condition'}.`
    case 'recover':
      return `${who} returned ${cardName(cards, entry.cardId)} from the discard pile.`
    case 'discard-tools':
      return `All Pokémon Tools on ${cardName(cards, entry.target)} were discarded.`
    case 'mill':
      return `${who} discarded ${entry.cardId ? cardName(cards, entry.cardId) : `${textValue(entry.heads ?? 1)} card(s)`} from the deck.`
    case 'shuffle-into-deck':
      return `${cardName(cards, entry.pokemon)} and all attached cards were shuffled into the deck.`
    case 'return-energy':
      return `${who} returned ${cardName(cards, entry.energyId)} to their hand.`
    case 'move-energy':
      return `${who} moved Energy from ${cardName(cards, entry.from)} to ${cardName(cards, entry.to)}.`
    case 'exp-share':
      return `Exp. Share moved Energy to ${cardName(cards, entry.to)}.`
    case 'mimic-attack':
      return `${who} copied ${textValue(entry.attack)} for ${textValue(entry.damage)} damage.`
    case 'turn-end-by-ability':
      return `${who}'s ${textValue(entry.ability)} ended the turn.`
    case 'pass':
      return `${who} passed the turn.`
    case 'ai-skip':
      return `${who} could not act (${textValue(entry.reason)}).`
    case 'battle-end': {
      const winner = entry.winner === 'player' ? 'You win' : `${opponentName} wins`
      return `${winner}! (${textValue(entry.reason)})`
    }
    default:
      return `${who}: ${entry.type}`
  }
}

function EnergyChips({ energy, cards }: { energy: string[]; cards: Record<string, TcgBattleCard> }) {
  if (energy.length === 0) return null
  return (
    <div className="tcg-energy">
      {energy.map((id, index) => {
        const type = cards[id]?.types[0] ?? 'Colorless'
        return (
          <span className={`tcg-energy-chip type-${type.toLowerCase()}`} key={`${id}-${index}`} title={`${type} Energy`}>
            {TYPE_ICON[type] ?? '•'}
          </span>
        )
      })}
    </div>
  )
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
      <b className="tcg-pile-count">{count}</b>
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
}) {
  const openCard = useStore((s) => s.openCard)
  if (!pokemon || !card) {
    return (
      <div
        className={`tcg-slot empty${active ? ' active' : ''}${targetable ? ' targetable' : ''}${highlight ? ' highlight' : ''}${onClick ? ' clickable' : ''}`}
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
    else void openCard(card.id)
  }
  return (
    <div
      className={`tcg-slot has-mon${active ? ' active' : ''}${targetable ? ' targetable' : ''}${highlight ? ' highlight' : ''}${own ? ' own' : ' opp'}`}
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
        <span className="tcg-hp-pill" title={`${pokemon.hp} / ${pokemon.maxHp} HP`}><b>{pokemon.hp}</b><i>{TYPE_ICON[card.types[0]] ?? '•'}</i></span>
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
  const toast = useStore((s) => s.toast)
  const finishClearLabel = clearLabel ?? 'Back to decks'
  const cards = battle.cards
  const player = battle.player
  const opponent = battle.opponent
  const playerTurn = battle.current === 'player' && !battle.finished && !battle.pending
  const [selectedHand, setSelectedHand] = useState<number | null>(null)
  const [retreatMode, setRetreatMode] = useState(false)
  const [pileView, setPileView] = useState<{ side: 'player' | 'opponent'; kind: 'discard' } | null>(null)
  const [hoverCard, setHoverCard] = useState<TcgBattleCard | null>(null)
  const [inspectCard, setInspectCard] = useState<TcgBattleCard | null>(null)
  const [choicePick, setChoicePick] = useState<string | null>(null)
  const [logOpen, setLogOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [banner, setBanner] = useState('')
  const [fx, setFx] = useState('')
  const lastLogLen = useRef(battle.log.length)
  const lastFxAt = useRef(0)

  useEffect(() => {
    setSelectedHand(null)
    setRetreatMode(false)
    setHoverCard(null)
    setChoicePick(null)
  }, [battle.turn, battle.current, battle.finished, battle.pending?.id])

  useEffect(() => {
    if (battle.finished) return
    setBanner(battle.current === 'player' ? 'Your turn' : `${battle.opponentName}'s turn`)
    const timer = setTimeout(() => setBanner(''), 1900)
    return () => clearTimeout(timer)
  }, [battle.turn, battle.current, battle.finished, battle.opponentName])

  useEffect(() => {
    if (battle.log.length <= lastLogLen.current) {
      lastLogLen.current = battle.log.length
      return
    }
    lastLogLen.current = battle.log.length
    const entry = battle.log[battle.log.length - 1]
    if (!entry || battle.finished) return
    const text = describeLog(entry, cards, battle.opponentName || OPPONENT_NAME)
    setBanner(text)
    const now = Date.now()
    if (now - lastFxAt.current > 250) {
      lastFxAt.current = now
      if (entry.type === 'attack' || entry.type === 'mimic-attack') setFx('attack')
      else if (entry.type === 'attach') setFx('attach')
      else if (entry.type === 'knockout' || entry.type === 'prize') setFx('prize')
    }
    const bannerTimer = setTimeout(() => setBanner(''), 2600)
    const fxTimer = setTimeout(() => setFx(''), 1050)
    return () => { clearTimeout(bannerTimer); clearTimeout(fxTimer) }
  }, [battle.log.length])

  const selectedCard = selectedHand != null ? cards[player.hand[selectedHand]] ?? null : null
  const energySelected = Boolean(selectedCard && isEnergy(selectedCard) && selectedCard.supported !== false)
  const basicSelected = Boolean(selectedCard && isBasicPokemon(selectedCard))
  const evoSelected = Boolean(selectedCard && (selectedCard.stage === 'Stage1' || selectedCard.stage === 'Stage2'))
  const trainerSelected = Boolean(selectedCard && isTrainer(selectedCard))
  const trainerWantsTarget = Boolean(selectedCard && needsOwnTarget(selectedCard))
  const playerActiveCard = player.active ? cards[player.active.cardId] ?? null : null
  const playerActive = player.active

  const send = (action: TcgBattleAction) => {
    setSelectedHand(null)
    setRetreatMode(false)
    onAction(action)
  }

  const clickHand = (index: number) => {
    if (!playerTurn || busy) return
    setRetreatMode(false)
    setSelectedHand((cur) => (cur === index ? null : index))
  }

  const handleOwnPokemon = (target: TcgBattleTarget, pokemon: TcgBattlePokemon) => {
    if (!playerTurn || busy) return
    const clickedCard = cards[pokemon.cardId]
    if (retreatMode && target.zone === 'bench') {
      send({ type: 'retreat', benchIndex: target.index })
      return
    }
    if ((selectedHand == null || !selectedCard) && !retreatMode) {
      if (clickedCard) setInspectCard(clickedCard)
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
    if (!playerTurn || busy || !pokemon) return false
    if (retreatMode) return !active
    if (!selectedCard) return false
    const clicked = cards[pokemon.cardId]
    if (!clicked) return false
    if (energySelected) return true
    if (evoSelected) return selectedCard.evolvesFrom === clicked.name
    if (trainerSelected) {
      if (trainerKind(selectedCard) === 'Pokémon Tool') return pokemon.tools.length === 0
      if (selectedCard.name === 'Switch') return !active
      if (selectedCard.name === 'Rare Candy') return clicked.stage === 'Basic'
      if (TARGET_TRAINERS.includes(selectedCard.name)) return true
    }
    return false
  }

  const abilityDisabled = (pokemon: TcgBattlePokemon, card: TcgBattleCard, index: number): boolean => {
    if (!playerTurn || busy) return true
    const ability = card.abilities[index]
    if (!ability || ability.supported === false) return true
    const key = `${pokemon.instanceId}:${ability.name}`
    if (battle.flags.abilityUsed.includes(key) && !REPEATABLE_ABILITIES.includes(ability.name)) return true
    return false
  }

  const useAbility = (target: TcgBattleTarget, abilityIndex: number) => {
    if (!playerTurn || busy) return
    send({ type: 'use-ability', target, abilityIndex })
  }

  const retreatCost = playerActiveCard
    ? Math.max(0, (playerActiveCard.retreat ?? 0) - (battle.stadium?.cardId === 'sv1-167' ? 1 : 0))
    : 0
  const canRetreat =
    playerTurn &&
    !busy &&
    !battle.flags.retreated &&
    Boolean(playerActive && playerActiveCard && player.bench.length > 0 && !playerActive.retreatLockNext && playerActive.energy.length >= retreatCost)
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
  const selectedUnsupported = Boolean(selectedCard && isTrainer(selectedCard) && selectedCard.supported === false)
  const selectedSupporterBlocked = selectedUnsupported || (selectedTrainerKind === 'Supporter' && (battle.flags.supporterUsed || battle.turn === 1))
  const selectedStadiumBlocked = selectedTrainerKind === 'Stadium' && battle.flags.stadiumPlayed
  const playerDiscardCards = pileView?.side === 'player' ? player.discard : pileView?.side === 'opponent' ? opponent.discard : []

  const activeTarget: TcgBattleTarget = { zone: 'active' }
  const previewCard = hoverCard ?? selectedCard

  return (
    <div className="tcg-board-wrap">
      {battle.pending && !battle.finished && (() => {
        const picked = battle.pending.options.find((option) => option.id === choicePick) ?? null
        const pickedCard = picked?.cardId ? cards[picked.cardId] ?? null : null
        return (
          <div className="tcg-choice-overlay" role="dialog" aria-modal="true" aria-label="Card choice">
            <div className="tcg-choice-top">
              <span className="tcg-choice-filter">Filters</span>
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
          <div className="tcg-result-title">{battle.winner === 'player' ? '🏆 You win!' : '💀 You lose'}</div>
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
              🎯 {battle.eventTitle ?? 'TCG Event'}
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

      <div className={`tcg-stage${playerTurn ? ' turn-player' : ' turn-opponent'}${selectedCard ? ' has-selection' : ''}${fx ? ` fx-${fx}` : ''}`}>
        <div className="tcg-arena">
          <div className="tcg-stage-head">
            <span className="tcg-stage-name">{battle.deckName}</span>
            <span className="tcg-stage-vs">vs {battle.opponentName}</span>
          </div>
          <button className="tcg-gear" title="Battle menu" onClick={() => setMenuOpen((v) => !v)}>⚙</button>
          <div className="tcg-edge-buttons">
            <button className="tcg-edge-hex" title="Battle log" onClick={() => setLogOpen(true)}>💬</button>
          </div>
          <div className="tcg-table-metal" aria-hidden />
          <div className="tcg-pokeball-bg" aria-hidden />
          <span className="tcg-turn-rail left" aria-hidden />
          <span className="tcg-turn-rail right" aria-hidden />
          <div className="tcg-opp-hand-wrap">
            <HandBacks count={opponent.handCount} />
            <span className="tcg-hand-count">{opponent.handCount}</span>
          </div>
          <div className="tcg-hud">
            <div className={`tcg-hud-side opp${battle.current === 'opponent' && !battle.finished ? ' on' : ''}`}><span>PRIZES</span><b>{opponent.prizesRemaining}</b></div>
            <div className="tcg-hud-vs">VS</div>
            <div className={`tcg-hud-side ply${playerTurn ? ' on' : ''}`}><span>PRIZES</span><b>{player.prizesRemaining}</b></div>
          </div>
          <div className={`tcg-banner${banner ? ' show' : ''}`}>{banner || (!playerTurn && !battle.finished ? `${battle.opponentName}'s turn` : '')}</div>
          <div className={`tcg-fx-layer${fx ? ` fx-${fx}` : ''}`} aria-hidden />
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
                <div className="tcg-bench-row">
                  {Array.from({ length: 5 }).map((_, index) => {
                    const pokemon = opponent.bench[index] ?? null
                    return (
                      <PokemonSlot
                        key={index}
                        pokemon={pokemon}
                        card={pokemon ? cards[pokemon.cardId] ?? null : null}
                        cards={cards}
                        active={false}
                        own={false}
                        label={`Bench ${index + 1}`}
                        onHoverCard={setHoverCard}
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
                    label="Active Spot"
                    onHoverCard={setHoverCard}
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
                    {battle.stadium.cardId === 'sv1-178' && playerTurn && !battle.flags.stadiumUsed && (
                      <button className="small primary" disabled={busy} onClick={() => send({ type: 'use-stadium' })}>
                        Use Mesagoza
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
                    targetable={isTargetableOwn(activeTarget, player.active, true)}
                    onClick={player.active ? () => handleOwnPokemon(activeTarget, player.active!) : undefined}
                    onHoverCard={setHoverCard}
                  />
                  <div className="tcg-active-controls">
                    {playerActive && playerActiveCard ? (
                      <>
                        <div className="tcg-active-title">
                          <b>{playerActiveCard.name}</b>
                          <span className="faint small">{playerActiveCard.types.map(typeText).join(' · ') || 'No type'}</span>
                        </div>
                        <div className="tcg-attacks">
                          {playerActiveCard.attacks.length === 0 && <span className="faint small">No attacks.</span>}
                          {playerActiveCard.attacks.map((attack) => {
                            const payable = canPay(playerActive, playerActiveCard, attack.cost, cards)
                            const blocked = cannotAttackReason()
                            const locked = playerActive.lockedAttackName === attack.name && playerActive.lockedAttackTurn === battle.turn
                            const disabled = busy || Boolean(blocked) || locked || !payable
                            const reason = blocked
                              ?? (locked ? `${attack.name} cannot be used this turn.` : !payable ? 'Not enough attached Energy.' : 'Use this attack.')
                            return (
                              <div className="tcg-attack" key={attack.index}>
                                <div className="grow">
                                  <div className="small">
                                    <b>{attack.name}</b>{' '}
                                    <span className="faint">· {attack.cost.map(typeText).join(' + ') || 'Free'} · {attack.baseDamage ?? '—'} damage</span>
                                  </div>
                                  {attack.effect && <div className="faint small">{attack.effect}</div>}
                                </div>
                                <button
                                  className="small primary"
                                  disabled={disabled}
                                  title={reason}
                                  onClick={() => send({ type: 'attack', attackIndex: attack.index })}
                                >
                                  Attack
                                </button>
                              </div>
                            )
                          })}
                        </div>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                          <button
                            className={`small${retreatMode ? ' primary' : ''}`}
                            disabled={!canRetreat || busy}
                            title={
                              canRetreat
                                ? `Retreat cost ${retreatCost}. Choose a Benched Pokémon to send out.`
                                : battle.flags.retreated
                                  ? 'Already retreated this turn.'
                                  : player.bench.length === 0
                                    ? 'No Benched Pokémon to send out.'
                                    : playerActive.retreatLockNext
                                      ? 'This Pokémon cannot retreat this turn.'
                                      : `Needs ${retreatCost} attached Energy to retreat.`
                            }
                            onClick={() => { setSelectedHand(null); setRetreatMode((cur) => !cur) }}
                          >
                            {retreatMode ? 'Choose Bench…' : `Retreat (${retreatCost})`}
                          </button>
                        </div>
                        <div className="tcg-ability-bar">
                          {[
                            { target: activeTarget, pokemon: player.active, label: 'Active' },
                            ...player.bench.map((pokemon, index) => ({ target: { zone: 'bench' as const, index }, pokemon, label: `Bench ${index + 1}` })),
                          ].flatMap(({ target, pokemon, label }) => {
                            if (!pokemon) return []
                            const card = cards[pokemon.cardId]
                            if (!card) return []
                            return card.abilities.map((ability, abilityIndex) => (
                              <button
                                key={`${pokemon.instanceId}-${abilityIndex}`}
                                className="small tcg-action-ability"
                                disabled={abilityDisabled(pokemon, card, abilityIndex)}
                                title={`${ability.name}: ${ability.effect}${ability.supported === false ? ' (not supported in this build)' : ''}`}
                                onClick={() => useAbility(target, abilityIndex)}
                              >
                                ✨ {ability.name}{label === 'Active' ? '' : ` · ${label}`}
                              </button>
                            ))
                          })}
                        </div>
                      </>
                    ) : (
                      <div className="home-mini">No Active Pokémon.</div>
                    )}
                  </div>
                </div>
                <div className="tcg-bench-row">
                  {Array.from({ length: 5 }).map((_, index) => {
                    const pokemon = player.bench[index] ?? null
                    const target: TcgBattleTarget = { zone: 'bench', index }
                    const canPlayBasicHere = basicSelected && !pokemon && player.bench.length < 5
                    return (
                      <PokemonSlot
                        key={index}
                        pokemon={pokemon}
                        card={pokemon ? cards[pokemon.cardId] ?? null : null}
                        cards={cards}
                        active={false}
                        own
                        label={pokemon ? `Bench ${index + 1}` : canPlayBasicHere ? `Play ${selectedCard?.name ?? 'Basic'} here` : `Bench ${index + 1}`}
                        emptyHint={canPlayBasicHere ? 'Click to play' : undefined}
                        targetable={
                          pokemon
                            ? isTargetableOwn(target, pokemon, false)
                            : Boolean(canPlayBasicHere)
                        }
                        onClick={
                          pokemon
                            ? () => handleOwnPokemon(target, pokemon)
                            : canPlayBasicHere && selectedHand != null
                              ? () => send({ type: 'play-basic', handIndex: selectedHand })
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
                <div className="home-mini">Your hand is empty.</div>
              ) : (
                <div className={`tcg-hand-fan${player.hand.length > 9 ? ' many' : ''}`}>
                  {player.hand.map((id, index) => {
                    const card = cards[id]
                    if (!card) return null
                    const selected = selectedHand === index
                    return (
                      <button
                        key={`${id}-${index}`}
                        className={`tcg-hand-card${selected ? ' on' : ''}`}
                        disabled={!playerTurn || busy}
                        title={`${card.name}${card.stage ? ` · ${card.stage}` : ''}`}
                        onMouseEnter={() => setHoverCard(card)}
                        onMouseLeave={() => setHoverCard(null)}
                        onClick={() => clickHand(index)}
                      >
                        <CardImg
                          src={card.imageSmall}
                          alt={card.name}
                          cardId={card.id}
                          rarity={card.rarity}
                          noZoom
                        />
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
              <div className="tcg-selected-bar-actions">
                {energySelected && (
                  <button className="small primary" disabled={busy || !playerTurn || battle.flags.attached} onClick={() => send({ type: 'attach', handIndex: selectedHand })}>
                    Attach to Active
                  </button>
                )}
                {isBasicPokemon(selectedCard) && (
                  <button className="small primary" disabled={busy || !playerTurn || player.bench.length >= 5} onClick={() => send({ type: 'play-basic', handIndex: selectedHand })}>
                    {player.bench.length >= 5 ? 'Bench is full' : 'Play to Bench'}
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
                    disabled={busy || !playerTurn || selectedSupporterBlocked || selectedStadiumBlocked}
                    title={
                      selectedUnsupported
                        ? 'This card text is not supported in the battle engine yet.'
                        : selectedSupporterBlocked
                        ? battle.flags.supporterUsed ? 'One Supporter per turn.' : 'A Supporter cannot be played on your first turn.'
                        : selectedStadiumBlocked
                          ? 'A Stadium is already in play or was played this turn.'
                          : `Play ${selectedCard.name}`
                    }
                    onClick={() => send({ type: 'play-trainer', handIndex: selectedHand })}
                  >
                    {selectedUnsupported ? 'Not supported' : selectedStadiumBlocked ? 'Stadium unavailable' : selectedSupporterBlocked ? 'Supporter unavailable' : `Play ${selectedTrainerKind === 'Stadium' ? 'Stadium' : selectedTrainerKind === 'Supporter' ? 'Supporter' : 'Trainer'}`}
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
      {previewCard && !inspectCard && !battle.pending && !menuOpen && !logOpen && (
        <div className={`tcg-hover-preview${selectedCard && previewCard.id === selectedCard.id ? ' selected' : ''}`} aria-hidden>
          <CardImg src={previewCard.imageSmall} alt={previewCard.name} cardId={previewCard.id} rarity={previewCard.rarity} noZoom />
        </div>
      )}
      {inspectCard && (
        <div className="tcg-inspect-overlay" role="dialog" aria-modal="true" aria-label={inspectCard.name} onClick={() => setInspectCard(null)}>
          <div className="tcg-inspect-card" onClick={(event) => event.stopPropagation()}>
            <CardImg src={inspectCard.imageSmall} alt={inspectCard.name} cardId={inspectCard.id} rarity={inspectCard.rarity} noZoom />
            {(inspectCard.effect?.trim() || inspectCard.rulesNote) && (
              <div className="tcg-inspect-rules">
                {inspectCard.rulesNote && <b>{inspectCard.rulesNote}</b>}
                {inspectCard.effect?.trim() && <span>{inspectCard.effect}</span>}
              </div>
            )}
            <button className="tcg-inspect-close" onClick={() => setInspectCard(null)} title="Close card preview">✕</button>
          </div>
        </div>
      )}
      {logOpen && (
        <div className="tcg-drawer-backdrop" onClick={() => setLogOpen(false)}>
          <div className="tcg-drawer tcg-log-drawer" role="dialog" aria-label="Battle log" onClick={(event) => event.stopPropagation()}>
            <div className="tcg-drawer-head"><b>Battle log</b><button className="tcg-drawer-close" onClick={() => setLogOpen(false)}>✕</button></div>
            <div className="tcg-log">
              {battle.log.slice(-80).map((entry, index) => (
                <div className={`tcg-log-line side-${entry.side}`} key={index}>{describeLog(entry, cards, battle.opponentName || OPPONENT_NAME)}</div>
              ))}
            </div>
          </div>
        </div>
      )}
      {menuOpen && (
        <div className="tcg-drawer-backdrop" onClick={() => setMenuOpen(false)}>
          <div className="tcg-menu-panel" role="dialog" aria-label="Battle menu" onClick={(event) => event.stopPropagation()}>
            <div className="tcg-drawer-head"><b>{battle.deckName} vs {battle.opponentName}</b><button className="tcg-drawer-close" onClick={() => setMenuOpen(false)}>✕</button></div>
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
  const { toast, refreshState, openCard, detailCardId } = useStore()
  const [data, setData] = useState<TcgDecksResponse | null>(null)
  const [history, setHistory] = useState<TcgBattleHistoryRow[]>([])
  const [ranked, setRanked] = useState<TcgRankedState | null>(null)
  const [battle, setBattle] = useState<TcgBattleView | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [busy, setBusy] = useState(false)
  const [selectedDeckId, setSelectedDeckId] = useState<number | null>(null)
  const [casualOpponentId, setCasualOpponentId] = useState<string | null>(null)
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
      setCasualOpponentId((cur) => cur ?? decksRes.casualOpponents?.[0]?.id ?? 'rival')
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

  const startBattle = async (deckId: number, mode: 'casual' | 'ranked' = 'casual', opponentId?: string) => {
    setBusy(true)
    try {
      const res = await api.tcgStartBattle(deckId, mode, mode === 'casual' ? opponentId ?? casualOpponentId : undefined)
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
    return <EmptyState icon="⚔️" text="Opening TCG…" sub="Reading your saved decks, owned cards and battle history." />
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
            <button className="small primary" onClick={() => { window.location.hash = '#/tcg/tournament' }}>Open TCG Tournament →</button>
          </div>
        </div>
      ) : battle && battle.mode === 'event' ? (
        <div className="panel">
          <div className="home-sec-head">
            <b className="small">🎯 TCG Event battle in progress</b>
          </div>
          <div className="small">You have an active weekly event battle. Open the TCG Events tab to continue it.</div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="small primary" onClick={() => { window.location.hash = '#/tcg/events' }}>Open TCG Events →</button>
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
                Build a 60-card deck from cards you own, pick a casual opponent, play a weekly event or climb the ranked ladder. Cards are never consumed.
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
                <b className="small">⬇️ Import a deck</b>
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
                  <div className="tcg-ok">✓ Legal deck — ready to battle.</div>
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
                <b className="small">🗂 Your decks</b>
                <span className="faint small">Pick a legal deck to start a battle</span>
              </div>
              {data.casualOpponents?.length > 0 && (
                <div className="tcg-casual-pick">
                  <b className="small">⚔️ Casual duel opponent</b>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {data.casualOpponents.filter((opponent) => !opponent.source).map((opponent) => (
                      <button
                        key={opponent.id}
                        className={`small${casualOpponentId === opponent.id ? ' primary' : ''}`}
                        aria-pressed={casualOpponentId === opponent.id}
                        title={`Face ${opponent.name} in casual duels.`}
                        onClick={() => setCasualOpponentId(opponent.id)}
                      >
                        {opponent.avatar} {opponent.name}
                      </button>
                    ))}
                  </div>
                  {data.casualOpponents.some((opponent) => opponent.source === 'limitless') && (
                    <div style={{ marginTop: 8 }}>
                      <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span>🤖 Limitless TCG deck</span>
                        <select
                          aria-label="Limitless TCG deck opponent"
                          value={data.casualOpponents.some((opponent) => opponent.id === casualOpponentId && opponent.source === 'limitless') ? casualOpponentId ?? '' : ''}
                          onChange={(event) => { if (event.target.value) setCasualOpponentId(event.target.value) }}
                        >
                          <option value="">Pick a tournament deck…</option>
                          {data.casualOpponents.filter((opponent) => opponent.source === 'limitless').map((opponent) => (
                            <option key={opponent.id} value={opponent.id}>
                              {opponent.name}{opponent.deckNote ? ` — ${opponent.deckNote}` : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="faint small" style={{ marginTop: 4 }}>
                        Decks from{' '}
                        <a href="https://limitlesstcg.com/decks" target="_blank" rel="noreferrer">limitlesstcg.com/decks</a>.
                        {data.casualOpponents.find((opponent) => opponent.id === casualOpponentId)?.sourceUrl && (
                          <>
                            {' '}Selected: <a href={data.casualOpponents.find((opponent) => opponent.id === casualOpponentId)?.sourceUrl} target="_blank" rel="noreferrer">
                              {data.casualOpponents.find((opponent) => opponent.id === casualOpponentId)?.deckNote || 'deck list'}
                            </a>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {data.starterDeck && (
                <div className="panel" style={{ marginBottom: 10 }}>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div className="grow" style={{ minWidth: 180 }}>
                      <b className="small">🎁 {data.starterDeck.name}</b>
                      <div className="faint small">{data.starterDeck.description}</div>
                    </div>
                    <button
                      className="small primary"
                      disabled={busy}
                      title="Start a casual duel with the free loaner deck."
                      onClick={() => startBattle(0, 'casual', casualOpponentId ?? undefined)}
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
                <EmptyState
                  icon="🗂"
                  text="No saved decks yet"
                  sub="Build a 60-card deck from cards you own, or start a casual duel with the free Starter Loaner Deck above."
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
                            title={legal ? `Start a casual duel vs ${data.casualOpponents?.find((o) => o.id === casualOpponentId)?.name ?? OPPONENT_NAME} with this deck.` : 'Fix the deck before battle.'}
                            onClick={(e) => { e.stopPropagation(); startBattle(deck.id, 'casual', casualOpponentId ?? undefined) }}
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
