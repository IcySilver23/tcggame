// Weekly TCG events + casual opponent picker check — selectable casual
// opponents, three weekly event duels, once-per-week cash and sealed-pack
// rewards, activity, history, achievement, weekly reset, and unchanged card
// inventory.
//
//   npm run check:tcg-events
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'
import type { TcgBattleAction, TcgBattleView } from '../src/api'

const HOME = path.resolve('tmp/tcg-events-home')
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

function basicIndex(battle: TcgBattleView): number {
  return battle.player.hand.findIndex((id) => {
    const c = battle.cards[id]
    return Boolean(c && c.supertype === 'Pokémon' && c.stage === 'Basic')
  })
}

function finishSetup(
  hub: typeof import('../server/services/tcgbattlehub'),
  initial: TcgBattleView,
): TcgBattleView {
  let battle = initial
  if (!battle.setup) return battle
  let result = hub.act({ type: 'setup-first', yes: true })
  if (!result.ok) throw new Error(`setup-first failed: ${result.error}`)
  battle = result.battle
  if (battle.setup?.phase === 'active') {
    result = hub.act({ type: 'setup-active', handIndex: basicIndex(battle) })
    if (!result.ok) throw new Error(`setup-active failed: ${result.error}`)
    battle = result.battle
  }
  if (battle.setup?.phase === 'bench') {
    for (let i = 0; i < 5; i++) {
      const index = basicIndex(battle)
      if (index < 0) break
      const benchResult = hub.act({ type: 'setup-bench', handIndex: index })
      if (!benchResult.ok) break
      battle = benchResult.battle
    }
    result = hub.act({ type: 'setup-ready' })
    if (!result.ok) throw new Error(`setup-ready failed: ${result.error}`)
    battle = result.battle
  }
  return battle
}

function playOut(
  hub: typeof import('../server/services/tcgbattlehub'),
  initial: TcgBattleView,
  mode: 'win' | 'lose',
): TcgBattleView {
  let battle = finishSetup(hub, initial)
  let steps = 0
  while (!battle.finished && steps++ < 800) {
    let action: TcgBattleAction = { type: 'pass' }
    if (battle.pending) {
      const option = battle.pending.options.find((entry) => entry.kind !== 'skip' && entry.kind !== 'no') ?? battle.pending.options[battle.pending.options.length - 1]
      action = { type: 'choose', optionId: option.id }
    } else if (mode === 'win') {
      if (battle.player.bench.length < 5) {
        const basicIndex = battle.player.hand.findIndex((id) => {
          const c = battle.cards[id]
          return Boolean(c && c.supertype === 'Pokémon' && c.stage === 'Basic')
        })
        if (basicIndex >= 0) action = { type: 'play-basic', handIndex: basicIndex }
      }
      const active = battle.player.active
      const card = active ? battle.cards[active.cardId] : null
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
    }
    const result = hub.act(action)
    if (!result.ok) throw new Error(`action failed: ${result.error}`)
    battle = result.battle
  }
  if (!battle.finished) throw new Error('battle did not finish')
  return battle
}

function winEvent(
  hub: typeof import('../server/services/tcgbattlehub'),
  deckId: number,
  eventId: string,
): TcgBattleView {
  let last: TcgBattleView | null = null
  for (let attempt = 0; attempt < 4; attempt++) {
    const started = hub.startEventBattle(deckId, eventId)
    if (!started.ok) throw new Error(`event start failed: ${started.error}`)
    const battle = playOut(hub, started.battle, 'win')
    if (battle.winner === 'player') return battle
    last = battle
    hub.clearActiveBattle()
  }
  throw new Error(`could not win event ${eventId}; last winner ${last?.winner}`)
}

async function main() {
  const { db } = await import('../server/lib/db')
  const decks = await import('../server/services/tcgdecks')
  const hub = await import('../server/services/tcgbattlehub')
  const events = await import('../server/services/tcgevents')
  const schedule = await import('../server/services/schedule')
  const achievements = await import('../server/services/achievements')

  schedule.debugSetClock('2026-12-17T12:00:00.000Z')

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

  const saved = decks.saveDeck('Event Deck', playerDeck)
  check(saved.ok, 'saved a legal deck for events')
  if (!saved.ok) return

  const cashOf = () => (db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }).cash
  const sealedOf = (productId: string) =>
    (db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = ?`).get(productId) as { n: number }).n
  const packProduct = db.prepare(`SELECT id, name FROM pack_products WHERE id = 'sv1-booster'`).get() as
    | { id: string; name: string }
    | undefined
  const bundleProduct = db.prepare(`SELECT id, name FROM pack_products WHERE id = 'sv1-bundle'`).get() as
    | { id: string; name: string }
    | undefined
  check(Boolean(packProduct && bundleProduct), 'the event reward packs are existing Pack Shop products')

  // Casual queue picks a random AI deck; the player does not choose an opponent.
  const opponents = hub.casualOpponents()
  check(opponents.length >= 3 && opponents.every((o) => o.id && o.name && o.avatar), 'casual opponents list the named starter choices plus Limitless decks')
  check(opponents.slice(0, 3).map((o) => o.id).join(',') === 'rival,veteran,champion', 'the three starter casual opponents stay first for old checks')
  check(opponents.every((o) => !('deck' in o)), 'the public casual opponent list hides the AI deck')
  const limitlessOpponents = opponents.filter((o) => o.source === 'limitless' && o.sourceUrl?.startsWith('https://limitlesstcg.com/decks/list/'))
  check(limitlessOpponents.length >= 20, 'the casual pool includes real Limitless TCG tournament decks with source links')
  const originalRandom = Math.random
  try {
    Math.random = () => 0
    const firstCasual = hub.startBattle(saved.deck.id, 'casual')
    check(firstCasual.ok && firstCasual.battle.mode === 'casual' && firstCasual.battle.opponentTier === opponents[0].id, 'casual queue picks the first random opponent')
    if (firstCasual.ok) hub.clearActiveBattle()
    Math.random = () => 0.999999
    const lastOpponent = opponents[opponents.length - 1]
    const lastCasual = hub.startBattle(saved.deck.id, 'casual')
    check(lastCasual.ok && lastCasual.battle.opponentTier === lastOpponent.id && lastCasual.battle.opponentName === lastOpponent.name, 'casual queue picks the last random opponent')
    if (lastCasual.ok) check(lastCasual.battle.eventId === null, 'casual battle records no event')
    if (lastCasual.ok) hub.clearActiveBattle()
  } finally {
    Math.random = originalRandom
  }

  // Weekly event definitions, labels and UTC week window.
  const week = events.eventStatus()
  check(week.weekKey === '2026-12-14' && week.weekEnd === '2026-12-21T00:00:00.000Z', 'the weekly event resets on Monday 00:00 UTC')
  check(week.events.length === 3 && week.events.every((e) => !e.cleared), 'three weekly events are available at the start of the week')
  const rookie = week.events.find((e) => e.id === 'rookie_rush')
  const veteran = week.events.find((e) => e.id === 'veteran_trial')
  const champion = week.events.find((e) => e.id === 'champion_challenge')
  check(Boolean(rookie && rookie.reward.kind === 'cash' && rookie.reward.label === '$10 cash'), 'Rookie Rush pays $10 cash')
  check(Boolean(veteran && veteran.reward.kind === 'pack' && veteran.reward.productId === 'sv1-booster' && veteran.reward.label.includes(packProduct?.name ?? '')), 'Veteran Trial pays an existing booster pack')
  check(Boolean(champion && champion.reward.kind === 'pack' && champion.reward.productId === 'sv1-bundle' && champion.reward.label.includes(bundleProduct?.name ?? '')), "Champion's Challenge pays an existing booster bundle")
  check(rookie?.opponent.name === 'Rookie AI' && veteran?.opponent.name === 'Veteran AI' && champion?.opponent.name === 'Champion AI', 'each event names its AI opponent')
  check(typeof week.resetsInMs === 'number' && week.resetsInMs > 0 && week.resetsInMs <= 7 * 86400000, 'the event status reports the time until reset')

  // Cash event: win once, reward granted, cleared, history and activity.
  const cashBefore = cashOf()
  const started = hub.startEventBattle(saved.deck.id, 'rookie_rush')
  check(started.ok, 'the Rookie Rush event duel starts')
  if (!started.ok) return
  check(started.battle.mode === 'event' && started.battle.eventId === 'rookie_rush' && started.battle.eventTitle === 'Rookie Rush', 'the event battle records its event id and title')
  check(started.battle.eventRewardLabel === '$10 cash' && started.battle.eventRewardGranted === false, 'the event battle shows the reward before it is won')
  const blocked = hub.startBattle(saved.deck.id, 'casual')
  check(!blocked.ok && /current TCG battle/i.test(blocked.error), 'an active event duel blocks another battle')
  const won = playOut(hub, started.battle, 'win')
  check(won.finished && won.winner === 'player', 'the player wins Rookie Rush')
  check(won.eventRewardGranted === true && won.eventRewardLabel === '$10 cash', 'the won event battle reports the granted reward')
  check(Math.abs(cashOf() - cashBefore - 10) < 0.001, 'winning Rookie Rush adds $10 cash')
  const afterCash = events.eventStatus()
  const cashCleared = afterCash.events.find((e) => e.id === 'rookie_rush')
  check(Boolean(cashCleared?.cleared && cashCleared.clearedAt), 'Rookie Rush shows as cleared this week')
  check(afterCash.events.filter((e) => e.cleared).length === 1, 'the other events stay available')
  const history = hub.battleHistory()
  check(history[0].mode === 'event' && history[0].opponentName === 'Rookie AI', 'battle history records the event mode and opponent')
  const cashActivity = db
    .prepare(`SELECT message, amount, href FROM activity_log WHERE kind = 'tcg_event' ORDER BY id DESC LIMIT 1`)
    .get() as { message: string; amount: number | null; href: string | null } | undefined
  check(Boolean(cashActivity && cashActivity.message.includes('cleared Rookie Rush') && cashActivity.message.includes('$10 cash')), 'the activity feed records the cleared event and reward')
  check(cashActivity?.amount === 10 && cashActivity?.href === '#/tcg/events', 'the event activity row has the cash amount and events link')
  const achievement = achievements.DEFS.find((entry) => entry.id === 'tcg_event_clear')
  check(Boolean(achievement), 'the Event Contender achievement exists')
  check(achievement ? achievement.progress().pct === 1 : false, 'clearing an event completes Event Contender')

  hub.clearActiveBattle()
  const repeat = hub.startEventBattle(saved.deck.id, 'rookie_rush')
  check(!repeat.ok && /already cleared/i.test(repeat.error), 'a cleared event cannot be replayed this week')

  // Pack event: a loss does not clear or grant; a win adds a fresh sealed pack.
  const boosterBefore = sealedOf('sv1-booster')
  const loseStart = hub.startEventBattle(saved.deck.id, 'veteran_trial')
  check(loseStart.ok, 'the Veteran Trial event duel starts')
  if (!loseStart.ok) return
  const lost = playOut(hub, loseStart.battle, 'lose')
  check(lost.finished && lost.winner === 'opponent' && lost.eventRewardGranted === false, 'a lost event duel grants no reward')
  hub.clearActiveBattle()
  check(!events.eventStatus().events.find((e) => e.id === 'veteran_trial')?.cleared, 'a lost event stays available')
  check(sealedOf('sv1-booster') === boosterBefore, 'a lost event adds no pack')
  const veteranWon = winEvent(hub, saved.deck.id, 'veteran_trial')
  check(veteranWon.finished && veteranWon.winner === 'player' && veteranWon.eventRewardGranted === true, 'winning Veteran Trial grants its reward')
  check(sealedOf('sv1-booster') === boosterBefore + 1, 'winning Veteran Trial adds one existing booster pack to sealed stock')
  const packRow = db
    .prepare(`SELECT quantity, cost, condition FROM sealed_inventory WHERE product_id = 'sv1-booster' ORDER BY id DESC LIMIT 1`)
    .get() as { quantity: number; cost: number; condition: string } | undefined
  check(Boolean(packRow && packRow.quantity === 1 && packRow.cost === 0 && packRow.condition === 'fresh'), 'the event pack is a fresh sealed product with zero cost')
  const packActivity = db
    .prepare(`SELECT message, href FROM activity_log WHERE kind = 'tcg_event' ORDER BY id DESC LIMIT 1`)
    .get() as { message: string; href: string | null } | undefined
  check(Boolean(packActivity && packActivity.message.includes('cleared Veteran Trial') && packActivity.message.includes(packProduct?.name ?? '')), 'the activity feed records the pack event reward')
  check(packActivity?.href === '#/tcg/events', 'the pack event activity row links to TCG Events')
  check(!events.completeEvent(week.weekKey, 'veteran_trial').ok, 'a cleared event reward cannot be granted twice in one week')
  hub.clearActiveBattle()

  // Champion event starts with the Champion AI deck; conceding leaves it available.
  const championStart = hub.startEventBattle(saved.deck.id, 'champion_challenge')
  check(championStart.ok, "Champion's Challenge starts")
  if (championStart.ok) {
    check(championStart.battle.opponentName === 'Champion AI' && championStart.battle.eventRewardLabel?.includes(bundleProduct?.name ?? '') === true, "Champion's Challenge uses Champion AI and shows the bundle reward")
    hub.clearActiveBattle()
  }
  check(!events.eventStatus().events.find((e) => e.id === 'champion_challenge')?.cleared, 'leaving an event duel does not clear it')

  // Next UTC week: all events reset and can be played again.
  schedule.debugSetClock('2026-12-21T00:00:00.000Z')
  const nextWeek = events.eventStatus()
  check(nextWeek.weekKey === '2026-12-21' && nextWeek.events.every((e) => !e.cleared), 'Monday 00:00 UTC resets every weekly event')
  check(nextWeek.resetsInMs === 7 * 86400000, 'the reset countdown starts a fresh seven days')
  const replayed = hub.startEventBattle(saved.deck.id, 'rookie_rush')
  check(replayed.ok && replayed.battle.mode === 'event', 'a cleared event can be played again in the next week')
  hub.clearActiveBattle()

  const inventoryAfter = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )
  check(inventoryAfter === inventoryBefore, 'event and casual play never change card inventory')

  console.log(failed === 0 ? '\nAll TCG event checks passed.' : `\n${failed} check(s) failed.`)
  process.exitCode = failed === 0 ? 0 : 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
