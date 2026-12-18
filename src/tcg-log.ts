// Player-facing battle log text. The server keeps raw log entry types so the
// engine can stay compact; this turns each entry into a sentence for the battle
// log drawer and the transient turn banner.
import type { TcgBattleLogEntry } from './api'

export type BattleLogCardNames = Record<string, { name: string }>

function cardName(cards: BattleLogCardNames, value: unknown): string {
  return typeof value === 'string' ? cards[value]?.name ?? value : '?'
}

function textValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

export function describeBattleLog(
  entry: TcgBattleLogEntry,
  cards: BattleLogCardNames,
  opponentName: string,
): string {
  const who = entry.side === 'player' ? 'You' : opponentName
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
    case 'damage-counters': {
      const target = cardName(cards, entry.target)
      const counters = Number(entry.counters ?? 0)
      const amount = Number.isFinite(counters) && counters > 0 ? counters : 1
      const rawSource = textValue(entry.source).trim()
      const source = rawSource === 'burn' ? 'Burn' : rawSource || 'an attack effect'
      return `${target} took ${amount} damage counter${amount === 1 ? '' : 's'} from ${source}.`
    }
    case 'attack-effect-prevented': {
      const target = cardName(cards, entry.target)
      const source = textValue(entry.source).trim() || 'Mist Energy'
      const attack = textValue(entry.attack).trim() || 'an attack'
      return `${source} on ${target} prevented the effect of ${attack}.`
    }
    case 'delayed-counters': {
      const target = cardName(cards, entry.target)
      const counters = Number(entry.counters ?? 0)
      const amount = Number.isFinite(counters) && counters > 0 ? counters : 1
      const source = textValue(entry.source).trim() || 'an attack effect'
      const owner = entry.side === 'player' ? `${opponentName}'s` : 'your'
      return `${target} will take ${amount} damage counter${amount === 1 ? '' : 's'} from ${source} at the end of ${owner} next turn.`
    }
    case 'shuffle-energy': {
      const count = Number(entry.count ?? 0)
      const energyType = textValue(entry.energyType).trim() || 'Basic'
      const owner = entry.side === 'player' ? 'your' : `${opponentName}'s`
      return `${who} shuffled ${count} Basic ${energyType} Energy into ${owner} deck.`
    }
    case 'return-energy': {
      const energy = typeof entry.energyId === 'string' && entry.energyId
        ? cardName(cards, entry.energyId)
        : 'an Energy'
      const pokemon = cardName(cards, entry.pokemon)
      const targetOwner = entry.side === 'player' ? `${opponentName}'s ${pokemon}` : `your ${pokemon}`
      const deck = Boolean(entry.deck)
      if (deck) {
        const destination = entry.side === 'player' ? `${opponentName}'s deck` : 'your deck'
        return `${who} put ${energy} from ${targetOwner} on top of ${destination}.`
      }
      const destination = entry.side === 'player' ? `${opponentName}'s hand` : 'your hand'
      return `${who} returned ${energy} from ${targetOwner} to ${destination}.`
    }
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
