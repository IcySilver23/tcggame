// Slice 3 check — TCG Battle hub: start from a saved deck, hide the opponent's
// hand, finish a battle, save history, write activity and unlock achievements.
//
//   npm run check:tcg
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'

const HOME = path.resolve('tmp/tcg-hub-home')
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true })
copySave('data/tcglife.db', path.join(HOME, 'data/tcglife.db'))
process.env.TCGLIFE_HOME = HOME

let failed = 0
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

function deck(entries: [string, number][]): string[] {
  const out: string[] = []
  for (const [id, count] of entries) for (let i = 0; i < count; i++) out.push(id)
  return out
}

function canPay(active: { energy: string[] } | null, cost: string[], cards: Record<string, { types: string[] }>): boolean {
  if (!active) return false
  const available = new Map<string, number>()
  for (const id of active.energy) {
    const type = cards[id]?.types[0]
    if (type) available.set(type, (available.get(type) ?? 0) + 1)
  }
  let colorless = 0
  for (const need of cost) {
    if (need === 'Colorless') { colorless++; continue }
    const count = available.get(need) ?? 0
    if (count <= 0) return false
    available.set(need, count - 1)
  }
  let left = 0
  for (const count of available.values()) left += count
  return left >= colorless
}

async function main() {
  const { db } = await import('../server/lib/db')
  const decks = await import('../server/services/tcgdecks')
  const hub = await import('../server/services/tcgbattlehub')

  const playerDeck = deck([
    ['sv1-121', 4],
    ['sv1-258', 56],
  ])
  const stamp = '2026-12-17T00:00:00.000Z'
  const insert = db.prepare(
    `INSERT INTO inventory (card_id, quantity, status, acquired_via, acquired_at)
     VALUES (?, ?, 'collection', 'pack', ?)`,
  )
  insert.run('sv1-121', 4, stamp)
  insert.run('sv1-258', 56, stamp)
  const inventoryBefore = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )

  const saved = decks.saveDeck('Hub Test', playerDeck)
  check(saved.ok, 'saved a legal deck for the hub')
  if (!saved.ok) return

  const originalRandom = Math.random
  Math.random = () => 0
  const started = hub.startBattle(saved.deck.id)
  Math.random = originalRandom
  check(started.ok, 'startBattle starts from a saved deck')
  if (!started.ok) return
  let battle = started.battle
  check(battle.deckName === 'Hub Test', 'the battle uses the saved deck name')
  check(battle.opponent.hand.length === 0 && battle.opponent.handCount > 0, 'the opponent hand is hidden')
  check(
    battle.log.every((entry) => !(entry.side === 'opponent' && entry.type === 'setup' && 'hand' in entry)),
    'the opponent opening hand is hidden in the public log',
  )

  let steps = 0
  while (!battle.finished && steps++ < 500) {
    const active = battle.player.active
    const card = active ? battle.cards[active.cardId] : null
    let action: import('../src/api').TcgBattleAction = { type: 'pass' }
    if (battle.player.bench.length < 5) {
      const basicIndex = battle.player.hand.findIndex((id) => {
        const c = battle.cards[id]
        return Boolean(c && c.supertype === 'Pokémon' && c.stage === 'Basic')
      })
      if (basicIndex >= 0) action = { type: 'play-basic', handIndex: basicIndex }
    }
    if (action.type === 'pass' && active && card) {
      if (!battle.flags.attached) {
        const index = battle.player.hand.findIndex((id) => {
          const c = battle.cards[id]
          return Boolean(c && c.supertype === 'Energy' && (!c.effect || !c.effect.trim()) && c.types.length === 1)
        })
        if (index >= 0) action = { type: 'attach', handIndex: index }
      }
      if (action.type === 'pass' && !battle.flags.attacked) {
        const attack = card.attacks.find(
          (entry) => entry.supported && entry.baseDamage != null && canPay(active, entry.cost, battle.cards),
        )
        if (attack) action = { type: 'attack', attackIndex: attack.index }
      }
    }
    const result = hub.act(action)
    if (!result.ok) throw new Error(`action failed: ${result.error}`)
    battle = result.battle
  }
  check(battle.finished, 'the battle finishes')
  check(
    battle.log.some((entry) => entry.side === 'opponent' && entry.type === 'draw' && entry.hidden === true && !('cardId' in entry)),
    'opponent draws are hidden in the public log',
  )
  check(battle.winner === 'player', 'the Stonjourner deck wins the test battle')
  check(typeof battle.savedBattleId === 'number', 'the finished battle is saved')

  const history = hub.battleHistory()
  check(history.length >= 1 && history[0].id === battle.savedBattleId, 'the result appears in battle history')
  check(history[0].winner === battle.winner && history[0].turns === battle.turn, 'history keeps the winner and turn count')

  const activity = db
    .prepare(`SELECT message, href FROM activity_log WHERE kind = 'tcg_battle' ORDER BY id DESC LIMIT 1`)
    .get() as { message: string; href: string | null } | undefined
  check(Boolean(activity && activity.message.includes('TCG Battle')), 'the result appears in the activity feed')
  check(activity?.href === '#/tcg', 'the activity row links back to the TCG screen')

  const unlocked = new Set(
    (db.prepare(`SELECT id FROM achievements WHERE id IN ('first_battle', 'first_win')`).all() as { id: string }[]).map((row) => row.id),
  )
  check(unlocked.has('first_battle'), 'the first-battle achievement unlocks')
  check(unlocked.has('first_win'), 'the first-win achievement unlocks')

  const inventoryAfter = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )
  check(inventoryAfter === inventoryBefore, 'battle and deck use do not change inventory quantities')

  hub.clearActiveBattle()
  check(hub.getActiveBattle() === null, 'clearing the active battle returns to the deck hub')
  check(hub.battleHistory().length >= 1, 'battle history stays after clearing the active battle')

  // A fresh player can battle with the free starter loaner deck and the active
  // battle is persisted between requests/restarts.
  const starterStart = hub.startBattle(0, 'casual')
  check(starterStart.ok && starterStart.battle.deckName === 'Starter Loaner Deck', 'the free starter loaner deck starts a battle')
  const snapshot = db.prepare('SELECT data FROM tcg_active_battles WHERE id = 1').get() as { data: string } | undefined
  const parsedSnapshot = snapshot ? JSON.parse(snapshot.data) as { state?: { players?: { player?: { active?: unknown } } } } : null
  check(Boolean(parsedSnapshot?.state?.players?.player?.active), 'the active battle is persisted to the database')
  const inventoryAfterStarter = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )
  check(inventoryAfterStarter === inventoryBefore, 'the starter loaner deck does not change inventory quantities')
  hub.clearActiveBattle()
  const clearedSnapshot = db.prepare('SELECT data FROM tcg_active_battles WHERE id = 1').get()
  check(!clearedSnapshot, 'clearing the battle removes the persisted snapshot')

  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exit(1)
})
