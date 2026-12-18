// Slice 4 check — ranked TCG ladder: season clock, AI tiers, rating change,
// season view, rewards from existing cash and Pack Shop stock, and unchanged
// card inventory.
//
//   npm run check:tcg-ranked
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'

const HOME = path.resolve('tmp/tcg-ranked-home')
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

function basicIndex(battle: import('../src/api').TcgBattleView): number {
  return battle.player.hand.findIndex((id) => {
    const c = battle.cards[id]
    return Boolean(c && c.supertype === 'Pokémon' && c.stage === 'Basic')
  })
}

function finishSetup(
  hub: typeof import('../server/services/tcgbattlehub'),
  initial: import('../src/api').TcgBattleView,
): import('../src/api').TcgBattleView {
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

async function main() {
  const { db } = await import('../server/lib/db')
  const decks = await import('../server/services/tcgdecks')
  const hub = await import('../server/services/tcgbattlehub')
  const ranked = await import('../server/services/tcgranked')
  const engine = await import('../server/services/tcgbattle')
  const achievements = await import('../server/services/achievements')

  // Season clock: 28 days, Monday start, reset rule stated.
  const fixed = new Date('2026-12-17T12:00:00.000Z')
  const season = ranked.seasonFor(fixed)
  check(new Date(season.start).getUTCDay() === 1, 'a season starts on Monday UTC')
  check(new Date(season.end).getTime() - new Date(season.start).getTime() === 28 * 86400000, 'a season lasts 28 days')
  check(season.daysLeft > 0 && season.daysLeft <= 28, 'the season reports days left')
  check(ranked.RANKED_RESET_RULE.includes('28 days') && ranked.RANKED_RESET_RULE.includes('1000'), 'the reset rule names 28 days and rating 1000')

  // AI tiers: three legal 60-card decks, chosen by rating.
  check(ranked.RANKED_AI_TIERS.length === 3, 'the ladder has three AI tiers')
  for (const tier of ranked.RANKED_AI_TIERS) {
    const legal = engine.validateBattleDeck(tier.deck, 'expanded')
    check(tier.deck.length === 60 && legal.ok, `${tier.name} has a legal 60-card deck`)
  }
  check(ranked.opponentForRating(1000).id === 'rookie', 'Bronze rating meets Rookie AI')
  check(ranked.opponentForRating(1400).id === 'veteran', 'Gold rating meets Veteran AI')
  check(ranked.opponentForRating(1800).id === 'champion', 'Diamond rating meets Champion AI')

  // Seed a legal player deck in the scratch save.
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
  const cashBefore = (db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }).cash
  const packBefore = (db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = 'sv1-booster'`).get() as { n: number }).n

  const saved = decks.saveDeck('Ranked Test', playerDeck)
  check(saved.ok, 'saved a legal deck for ranked play')
  if (!saved.ok) return

  const initial = ranked.getRankedState()
  check(initial.rating === 1000 && initial.division.name === 'Bronze', 'a new season starts at 1000 rating in Bronze')
  check(initial.opponent.id === 'rookie' && !('deck' in initial.opponent), 'the public ladder hides the AI deck')
  check(initial.rewards.length === 4 && initial.rewards.every((r) => r.kind === 'cash' || r.kind === 'pack'), 'rewards are cash or packs only')
  check(initial.seasons.some((s) => s.current && s.key === initial.season.key), 'the current season is listed')

  // Start and finish one ranked battle.
  const started = hub.startBattle(saved.deck.id, 'ranked')
  check(started.ok, 'startBattle starts a ranked battle')
  if (!started.ok) return
  check(started.battle.setup?.phase === 'first' && started.battle.setup.startingSide === null, 'a ranked battle starts in the pre-battle setup')
  let battle = finishSetup(hub, started.battle)
  check(battle.mode === 'ranked' && battle.opponentTier === 'rookie', 'the ranked battle uses the Rookie AI tier')
  check(battle.ratingBefore === 1000 && battle.ratingAfter === null, 'the battle records the rating before play')
  check(battle.opponent.hand.length === 0 && battle.opponent.handCount > 0, 'the ranked opponent hand stays hidden')

  let steps = 0
  while (!battle.finished && steps++ < 500) {
    const active = battle.player.active
    const card = active ? battle.cards[active.cardId] : null
    let action: import('../src/api').TcgBattleAction = { type: 'pass' }
    if (battle.pending) {
      const option = battle.pending.options.find((entry) => entry.kind !== 'skip' && entry.kind !== 'no') ?? battle.pending.options[battle.pending.options.length - 1]
      action = { type: 'choose', optionId: option.id }
    } else {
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
    }
    const result = hub.act(action)
    if (!result.ok) throw new Error(`action failed: ${result.error}`)
    battle = result.battle
  }
  check(battle.finished && battle.winner === 'player', 'the ranked test battle finishes with a win')
  check(battle.ratingBefore === 1000 && battle.ratingAfter === 1025 && battle.ratingDelta === 25, 'a ranked win adds 25 rating')
  check(battle.divisionBefore === 'Bronze' && battle.divisionAfter === 'Bronze', 'the result records the division')

  const afterWin = ranked.getRankedState()
  check(afterWin.rating === 1025 && afterWin.wins === 1 && afterWin.losses === 0, 'the season record updates')
  check(afterWin.streak === 1 && afterWin.bestStreak === 1 && afterWin.peakRating === 1025, 'streak and season best update')

  const history = hub.battleHistory()
  check(history[0].mode === 'ranked' && history[0].opponentTier === 'rookie', 'battle history marks the ranked tier')
  check(history[0].ratingDelta === 25 && history[0].ratingAfter === 1025, 'battle history keeps the rating change')
  const activity = db
    .prepare(`SELECT message, href FROM activity_log WHERE kind = 'tcg_battle' ORDER BY id DESC LIMIT 1`)
    .get() as { message: string; href: string | null } | undefined
  check(Boolean(activity && activity.message.includes('Ranked TCG Battle') && activity.message.includes('1000 → 1025 (+25)')), 'the activity feed records the ranked change')
  check(activity?.href === '#/tcg', 'the ranked activity row links back to the TCG screen')

  // Claim the first-win cash reward.
  const claimCash = ranked.claimRankedReward('wins_1')
  check(claimCash.ok, 'the 1-win cash reward can be claimed')
  const cashAfter = (db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }).cash
  check(Math.abs(cashAfter - cashBefore - 10) < 0.001, 'the cash reward adds $10')
  const duplicate = ranked.claimRankedReward('wins_1')
  check(!duplicate.ok, 'a claimed reward cannot be claimed twice')
  const unknown = ranked.claimRankedReward('not-a-reward')
  check(!unknown.ok, 'an unknown reward is refused')
  const locked = ranked.claimRankedReward('wins_5')
  check(!locked.ok, 'a locked reward is refused')

  // Two more wins unlock the 3-win pack reward.
  ranked.applyRankedResult(afterWin.season.key, true)
  ranked.applyRankedResult(afterWin.season.key, true)
  const threeWins = ranked.getRankedState()
  check(threeWins.wins === 3 && threeWins.rating === 1075, 'three ranked wins update the season')
  const packReward = threeWins.rewards.find((r) => r.id === 'wins_3')
  check(Boolean(packReward && packReward.eligible && !packReward.claimed), 'the 3-win pack reward unlocks')
  const claimPack = ranked.claimRankedReward('wins_3')
  check(claimPack.ok, 'the 3-win pack reward can be claimed')
  const packAfter = (db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = 'sv1-booster'`).get() as { n: number }).n
  check(packAfter === packBefore + 1, 'the pack reward adds one existing Scarlet & Violet Booster Pack to sealed stock')
  const product = db.prepare(`SELECT id, name FROM pack_products WHERE id = 'sv1-booster'`).get() as { id: string; name: string } | undefined
  check(Boolean(product && product.name === 'Scarlet & Violet Booster Pack'), 'the pack reward is an existing Pack Shop product')
  const gold = ranked.claimRankedReward('gold')
  check(!gold.ok, 'the Gold division reward stays locked below 1400')

  // A loss removes 15 rating and resets the current streak; a past season stays viewable.
  const pastKey = '2026-11-09'
  ranked.applyRankedResult(pastKey, true)
  const pastLoss = ranked.applyRankedResult(pastKey, false)
  check(pastLoss.before === 1025 && pastLoss.after === 1010 && pastLoss.delta === -15, 'a loss removes 15 rating after a win')
  check(pastLoss.streak === 0 && pastLoss.losses === 1 && pastLoss.bestStreak === 1, 'a loss resets the streak and keeps the best streak')
  const viewed = ranked.getRankedState()
  const past = viewed.seasons.find((s) => s.key === pastKey)
  check(Boolean(past && !past.current && past.rating === 1010 && past.wins === 1 && past.losses === 1), 'a past season can be viewed with its final record')
  check(viewed.seasons.some((s) => s.current && s.key === viewed.season.key), 'the current season stays current')

  check(achievements.DEFS.some((d) => d.id === 'ranked_gold'), 'the Gold Rank achievement exists')

  const inventoryAfter = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )
  check(inventoryAfter === inventoryBefore, 'ranked battles and rewards do not change card inventory quantities')

  hub.clearActiveBattle()
  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exit(1)
})
