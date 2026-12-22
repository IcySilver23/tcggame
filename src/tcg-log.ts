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
  const whose = entry.side === 'player' ? 'Your' : `${opponentName}'s`
  switch (entry.type) {
    case 'setup': {
      const mulligans = Number(entry.mulligans ?? 0)
      return `${who} set ${cardName(cards, entry.active)} as Active${mulligans > 0 ? ` after ${mulligans} mulligan${mulligans === 1 ? '' : 's'}` : ''}.`
    }
    case 'setup-coin': {
      const caller = entry.caller === 'player' ? 'You' : opponentName
      const call = textValue(entry.call) === 'heads' ? 'heads' : 'tails'
      const result = textValue(entry.result) === 'heads' ? 'Heads' : 'Tails'
      const winner = entry.winner === 'player' ? 'You' : opponentName
      return `${caller} chose ${call}. The coin landed ${result}. ${winner} won the flip.`
    }
    case 'setup-ai-first':
      return `${opponentName} won the flip and chose to go ${textValue(entry.startingSide) === 'player' ? 'second.' : 'first.'}`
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
      if (entry.passive) return `${whose} ${textValue(entry.name)} is active.`
      return `${who} used ${textValue(entry.name)}${entry.target ? ` on ${cardName(cards, entry.target)}` : ''}.`
    case 'ability-passive':
      return `${whose} ${textValue(entry.name)} is active.`
    case 'trainer':
    case 'stadium':
      return `${who} played ${textValue(entry.name) || cardName(cards, entry.cardId)}.`
    case 'trainer-effect':
      return `${who} resolved ${textValue(entry.name) || cardName(cards, entry.cardId)}.`
    case 'stadium-replaced':
      return `${whose} Stadium was replaced.`
    case 'stadium-discarded':
      return `${who} discarded the Stadium in play.`
    case 'discard-bench':
      return `${who} discarded ${textValue(entry.name) || cardName(cards, entry.cardId)} from the Bench.`
    case 'attack': {
      const weakness = entry.weakness ? ' Weakness applied.' : ''
      const resistance = entry.resistance ? ' Resistance applied.' : ''
      const coins = entry.coins != null ? ` (${textValue(entry.coins)} heads)` : ''
      return `${whose} ${textValue(entry.attacker) || cardName(cards, entry.attackerId)} used ${textValue(entry.attack)} for ${textValue(entry.damage)} damage${coins}.${weakness}${resistance}`
    }
    case 'coin':
      return `${who} flipped ${textValue(entry.reason) || 'a coin'}: ${entry.heads ? 'Heads' : 'Tails'}.`
    case 'knockout':
      return `${entry.side === 'player' ? 'Your' : `${opponentName}'s`} ${cardName(cards, entry.knockout)} was Knocked Out.`
    case 'prize': {
      const remaining = entry.remaining != null ? ` (${textValue(entry.remaining)} Prizes left)` : ''
      if (entry.hidden || entry.cardId == null) return `${who} took a Prize card${remaining}.`
      return `${who} took ${cardName(cards, entry.cardId)} as a Prize${remaining}.`
    }
    case 'promote':
      return `${who} sent out ${textValue(entry.name) || cardName(cards, entry.cardId)} as the new Active Pokémon.`
    case 'switch': {
      const reason = textValue(entry.reason)
      const from = cardName(cards, entry.from)
      const to = cardName(cards, entry.to)
      if (entry.side === 'player') {
        if (!reason || reason === 'Switch') return `You switched your Active from ${from} to ${to}.`
        return `${reason} switched your Active from ${from} to ${to}.`
      }
      if (!reason || reason === 'Switch') return `${opponentName} switched their Active from ${from} to ${to}.`
      return `${reason} switched ${opponentName}'s Active from ${from} to ${to}.`
    }
    case 'first-turn-draw-skip':
      return `${who} went first and skipped the first draw.`
    case 'deckout':
      return `${who} had no cards left in the deck.`
    case 'discard-hand': {
      const count = Number(entry.count ?? (Array.isArray(entry.cardIds) ? entry.cardIds.length : 0))
      return `${who} discarded ${count} card${count === 1 ? '' : 's'} from hand.`
    }
    case 'discard-energy': {
      const pokemon = cardName(cards, entry.pokemon)
      const energy = typeof entry.energy === 'string' && entry.energy ? entry.energy : null
      if (entry.reason === 'end-of-turn') return `${energy ?? 'Energy'} was discarded from ${pokemon} at the end of the turn.`
      const count = Number(entry.count ?? (energy ? 1 : 0))
      if (energy && entry.count == null) return `${who} discarded ${energy} from ${pokemon}.`
      const type = textValue(entry.energyType)
      return `${who} discarded ${count} ${type ? `${type} ` : ''}Energy from ${pokemon}.`
    }
    case 'attach-energy':
      return `${who} attached ${cardName(cards, entry.energyId)} to ${cardName(cards, entry.pokemon)}${entry.source ? ` with ${textValue(entry.source)}` : ''}.`
    case 'attach-search':
    case 'attach-discard': {
      const type = textValue(entry.energyType)
      const count = Number(entry.count ?? (entry.energyId ? 1 : 0))
      const target = cardName(cards, entry.pokemon ?? entry.target)
      const from = entry.type === 'attach-discard' ? 'from the discard pile' : 'from the deck'
      if (entry.energyId) return `${who} attached ${cardName(cards, entry.energyId)} from the ${entry.type === 'attach-discard' ? 'discard pile' : 'deck'} to ${target}.`
      return `${who} attached ${count} ${type ? `${type} ` : ''}Energy ${from} to ${target}.`
    }
    case 'ability-attach':
      return `${who} used ${textValue(entry.name)} to attach ${cardName(cards, entry.energyId)} to ${cardName(cards, entry.target)}.`
    case 'ability-damage':
      return `${whose} ${textValue(entry.source)} did ${textValue(entry.damage)} damage to ${cardName(cards, entry.target)}.`
    case 'ability-heal':
      return `${whose} ${textValue(entry.source)} healed ${textValue(entry.amount)} damage from ${cardName(cards, entry.target)}.`
    case 'heal': {
      const source = textValue(entry.source)
      return `${who} healed ${textValue(entry.amount)} damage from ${cardName(cards, entry.target)}${source ? ` with ${source}` : ''}.`
    }
    case 'energy-hp': {
      const delta = Number(entry.delta ?? 0)
      return `${cardName(cards, entry.pokemon)} ${delta >= 0 ? 'gained' : 'lost'} ${Math.abs(delta)} HP.`
    }
    case 'energy-effect': {
      const name = textValue(entry.name) || 'Energy'
      const target = cardName(cards, entry.target)
      if (entry.drawn != null) return `${whose} ${name} made ${target} draw ${textValue(entry.drawn)} cards.`
      if (entry.hp != null) return `${whose} ${name} healed ${textValue(entry.hp)} damage from ${target}.`
      if (entry.cured) return `${whose} ${name} cured ${target}.`
      if (Array.isArray(entry.benched)) return `${whose} ${name} moved ${target} to the Bench.`
      return `${whose} ${name} affected ${target}.`
    }
    case 'energy-return': {
      const energy = typeof entry.energyId === 'string' && entry.energyId ? cardName(cards, entry.energyId) : 'an Energy'
      return `${who} returned ${energy} from ${cardName(cards, entry.pokemon)} to hand${entry.name ? ` with ${textValue(entry.name)}` : ''}.`
    }
    case 'search': {
      const count = Number(entry.count ?? (Array.isArray(entry.cardIds) ? entry.cardIds.length : 0))
      const names = Array.isArray(entry.cardIds) && entry.cardIds.length > 0
        ? entry.cardIds.slice(0, 3).map((id) => cardName(cards, id)).join(', ')
        : ''
      if (names) return `${who} found ${names} in the deck.`
      return `${who} searched the deck and found ${count} card${count === 1 ? '' : 's'}.`
    }
    case 'search-hand': {
      if (entry.cardId) return `${who} put ${cardName(cards, entry.cardId)} into hand.`
      const count = Number(entry.count ?? 0)
      return `${who} put ${count} card${count === 1 ? '' : 's'} into hand${entry.source ? ` with ${textValue(entry.source)}` : ''}.`
    }
    case 'search-bench': {
      if (entry.cardId) return `${who} put ${cardName(cards, entry.cardId)} onto the Bench.`
      const count = Number(entry.count ?? 0)
      return `${who} put ${count} Pokémon onto the Bench${entry.source ? ` with ${textValue(entry.source)}` : ''}.`
    }
    case 'shuffle-discard': {
      const count = Number(entry.count ?? 0)
      return `${who} shuffled ${count} card${count === 1 ? '' : 's'} from the discard pile into the deck.`
    }
    case 'shuffle-hand-into-deck': {
      const target = textValue(entry.targetSide)
      if (!target || target === entry.side) return `${who} shuffled their hand into their deck.`
      const owner = target === 'player' ? 'your' : `${opponentName}'s`
      return `${who} shuffled ${owner} hand into ${owner} deck.`
    }
    case 'opponent-supporter-bottom':
      return `${who} put ${cardName(cards, entry.cardId)} on the bottom of the opponent's deck.`
    case 'return-pokemon':
      return `${who} returned ${cardName(cards, entry.cardId)} to hand${entry.source ? ` with ${textValue(entry.source)}` : ''}.`
    case 'lock-attack':
      return `${who} locked ${cardName(cards, entry.target)}'s ${textValue(entry.attack)} attack.`
    case 'legacy-energy':
      return `${cardName(cards, entry.pokemon)}'s Legacy Energy reduced the Prize take by 1.`
    case 'exp-share-move':
      return `Exp. Share moved Energy.`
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
    case 'recover': {
      const ids = Array.isArray(entry.cardIds) ? entry.cardIds : entry.cardId ? [entry.cardId] : []
      const names = ids.map((id) => cardName(cards, id)).join(', ')
      return `${who} returned ${names || 'a card'} from the discard pile to hand.`
    }
    case 'discard-tools':
      return `All Pokémon Tools on ${cardName(cards, entry.target)} were discarded.`
    case 'mill': {
      const target = textValue(entry.targetSide)
      const owner = target === 'player' ? 'your' : target === 'opponent' ? `${opponentName}'s` : 'the'
      return `${who} discarded ${entry.cardId ? cardName(cards, entry.cardId) : `${textValue(entry.heads ?? 1)} card(s)`} from ${owner} deck.`
    }
    case 'shuffle-into-deck':
      return `${textValue(entry.targetSide) === 'player' ? 'Your' : `${opponentName}'s`} ${cardName(cards, entry.pokemon)} and all attached cards were shuffled into the deck.`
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
      return `${whose} ${textValue(entry.ability)} ended the turn.`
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
