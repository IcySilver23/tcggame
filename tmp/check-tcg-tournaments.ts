// Slice 5 check — TCG tournaments: calendar windows, entry fee, locked deck,
// 4-player and 8-player brackets, round timer, prize in sealed stock, activity,
// history, achievement, and unchanged card inventory.
//
//   npm run check:tcg-tournaments
import fs from 'node:fs'
import path from 'node:path'
import { copySave } from './save-copy.mjs'
import type { TcgBattleAction, TcgBattleView } from '../src/api'

const HOME = path.resolve('tmp/tcg-tournament-home')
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

async function main() {
  const { db } = await import('../server/lib/db')
  const decks = await import('../server/services/tcgdecks')
  const hub = await import('../server/services/tcgbattlehub')
  const tournaments = await import('../server/services/tcgtournaments')
  const schedule = await import('../server/services/schedule')
  const achievements = await import('../server/services/achievements')

  // Scratch save: enough cash for several entries and a legal player deck.
  db.prepare('UPDATE game_state SET cash = 1000 WHERE id = 1').run()
  const playerDeck = deck([
    ['me3-47', 4],
    ['sv1-258', 56],
  ])
  const stamp = '2026-12-17T00:00:00.000Z'
  const insert = db.prepare(
    `INSERT INTO inventory (card_id, quantity, status, acquired_via, acquired_at)
     VALUES (?, ?, 'collection', 'pack', ?)`,
  )
  insert.run('me3-47', 4, stamp)
  insert.run('sv1-258', 56, stamp)
  const inventoryBefore = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )
  const packTournamentsBefore = (db.prepare('SELECT COUNT(*) AS n FROM tournaments').get() as { n: number }).n
  const bundleBefore = (
    db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = 'sv1-bundle'`).get() as { n: number }
  ).n
  const etbBefore = (
    db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = 'sv1-etb'`).get() as { n: number }
  ).n
  const bundleProduct = db.prepare(`SELECT id, name FROM pack_products WHERE id = 'sv1-bundle'`).get() as
    | { id: string; name: string }
    | undefined
  const etbProduct = db.prepare(`SELECT id, name FROM pack_products WHERE id = 'sv1-etb'`).get() as
    | { id: string; name: string }
    | undefined
  check(Boolean(bundleProduct && etbProduct), 'the TCG tournament prizes are existing Pack Shop products')

  const saved = decks.saveDeck('Locked Deck', playerDeck)
  check(saved.ok, 'saved a legal deck for tournament play')
  if (!saved.ok) return

  // Calendar windows: Thursday 20:00 UTC is TCG Night; Saturday 19:00 UTC is the Championship.
  schedule.debugSetClock('2026-12-17T20:00:00.000Z')
  check(schedule.tcgTournamentAllowed() === 'night', 'Thursday 20:00 UTC opens the TCG Night window')
  check(schedule.upcoming(1).some((event) => event.kind === 'tcg-tournament' && event.id.startsWith('tcg_night@')), 'the Calendar lists TCG Night')
  check(schedule.upcoming(1).some((event) => event.kind === 'tcg-tournament' && event.id.startsWith('tcg_champ@')), 'the Calendar lists TCG Championship')
  const wrongWindow = tournaments.joinTournament(8, saved.deck.id)
  check(!wrongWindow.ok && /window/i.test(wrongWindow.error), 'the 8-player bracket is refused during the TCG Night window')

  // 4-player TCG Night: entry fee, locked deck, two rounds, prize.
  const cashBefore = (db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }).cash
  const joined = tournaments.joinTournament(4, saved.deck.id)
  check(joined.ok, 'entering the 4-player TCG Night succeeds in its window')
  if (!joined.ok) return
  const cashAfterJoin = (db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }).cash
  check(Math.abs(cashBefore - cashAfterJoin - 10) < 0.001, 'the TCG Night entry fee is $10')
  const entryActivity = db
    .prepare(`SELECT message, amount, href FROM activity_log WHERE kind = 'tcg_tournament' ORDER BY id DESC LIMIT 1`)
    .get() as { message: string; amount: number | null; href: string | null } | undefined
  check(Boolean(entryActivity && entryActivity.message.includes('Entered the TCG Night') && entryActivity.amount === -10), 'the activity feed records the entry fee')
  check(entryActivity?.href === '#/tcg/tournament', 'the entry activity row links to the TCG Tournament tab')

  const active = tournaments.tournamentStatus()
  check(active.active && active.size === 4 && active.rounds.length === 2 && active.bracket.length === 2, 'the 4-player bracket has two rounds')
  check(active.active && active.bracket[0].length === 2 && active.nextOpponent?.id === 'rookie', 'the 4-player bracket starts with a semifinal against Rookie AI')
  check(active.active && active.deckName === 'Locked Deck' && active.prizeName === bundleProduct?.name, 'the active bracket shows the locked deck and existing prize')
  if (!active.active) return

  // Deck lock: delete the saved deck after entry; the bracket still uses its snapshot.
  check(decks.deleteDeck(saved.deck.id), 'the saved deck can be deleted after entry')
  const semiStart = hub.startTournamentBattle()
  check(semiStart.ok, 'the semifinal starts with the locked deck snapshot')
  if (!semiStart.ok) return
  check(semiStart.battle.mode === 'tournament' && semiStart.battle.deckName === 'Locked Deck', 'the battle uses the locked deck name')
  check(semiStart.battle.tournamentId === active.id && semiStart.battle.tournamentRound === 0, 'the battle records the tournament and round')
  check(semiStart.battle.opponentName === 'Rookie AI', 'the semifinal opponent is Rookie AI')
  const semi = playOut(hub, semiStart.battle, 'win')
  check(semi.finished && semi.winner === 'player', 'the player wins the semifinal')
  hub.clearActiveBattle()

  const afterSemi = tournaments.tournamentStatus()
  check(afterSemi.active && afterSemi.round === 1 && afterSemi.roundLabel === 'Final', 'a semifinal win advances to the Final')
  const history = hub.battleHistory()
  check(
    history[0].mode === 'tournament' &&
      history[0].opponentName === 'Rookie AI' &&
      history[0].tournamentId === active.id &&
      history[0].tournamentRound === 0,
    'battle history records the tournament round and opponent',
  )

  const finalStart = hub.startTournamentBattle()
  check(finalStart.ok, 'the Final starts with the locked deck snapshot')
  if (!finalStart.ok) return
  const finalBattle = playOut(hub, finalStart.battle, 'win')
  check(finalBattle.finished && finalBattle.winner === 'player', 'the player wins the Final')
  hub.clearActiveBattle()

  const done = tournaments.tournamentStatus()
  check(!done.active && done.last?.status === 'won' && done.last?.prizeGranted === true, 'winning the Final records a champion result and grants the prize')
  check(done.last?.title === 'TCG Night' && done.last?.deckName === 'Locked Deck', 'the result keeps the title and locked deck name')
  const bundleAfter = (
    db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = 'sv1-bundle'`).get() as { n: number }
  ).n
  check(bundleAfter === bundleBefore + 1, 'the TCG Night prize adds one existing booster bundle to sealed stock')
  const prizeRow = db
    .prepare(`SELECT quantity, cost, condition FROM sealed_inventory WHERE product_id = 'sv1-bundle' ORDER BY id DESC LIMIT 1`)
    .get() as { quantity: number; cost: number; condition: string } | undefined
  check(Boolean(prizeRow && prizeRow.quantity === 1 && prizeRow.cost === 0 && prizeRow.condition === 'fresh'), 'the prize is a fresh sealed product with zero cost')
  const championActivity = db
    .prepare(`SELECT message, href FROM activity_log WHERE kind = 'tcg_tournament' ORDER BY id DESC LIMIT 1`)
    .get() as { message: string; href: string | null } | undefined
  check(Boolean(championActivity && championActivity.message.includes('champion') && championActivity.message.includes(bundleProduct?.name ?? '')), 'the activity feed records the championship and prize')
  check(championActivity?.href === '#/tcg/tournament', 'the championship activity row links to the TCG Tournament tab')

  const achievement = achievements.DEFS.find((entry) => entry.id === 'tcg_tournament_win')
  check(Boolean(achievement), 'the Bracket Breaker achievement exists')
  check(achievement ? achievement.progress().pct === 1 : false, 'winning a TCG tournament completes Bracket Breaker')

  // Elimination: a loss ends the bracket with no prize.
  const saved2 = decks.saveDeck('Locked Deck', playerDeck)
  check(saved2.ok, 'saved the deck again for the next bracket')
  if (!saved2.ok) return
  schedule.debugSetClock('2026-12-17T20:00:00.000Z')
  const joined2 = tournaments.joinTournament(4, saved2.deck.id)
  check(joined2.ok, 'a second TCG Night entry succeeds')
  if (!joined2.ok) return
  const loseStart = hub.startTournamentBattle()
  check(loseStart.ok, 'the elimination test battle starts')
  if (!loseStart.ok) return
  const lost = playOut(hub, loseStart.battle, 'lose')
  check(lost.finished && lost.winner === 'opponent', 'the player loses the semifinal')
  hub.clearActiveBattle()
  const eliminated = tournaments.tournamentStatus()
  check(!eliminated.active && eliminated.last?.status === 'eliminated' && eliminated.last?.prizeGranted === false, 'a loss eliminates the player with no prize')
  const bundleAfterLoss = (
    db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = 'sv1-bundle'`).get() as { n: number }
  ).n
  check(bundleAfterLoss === bundleAfter, 'an eliminated player receives no prize')
  const lossActivity = db
    .prepare(`SELECT message FROM activity_log WHERE kind = 'tcg_tournament' ORDER BY id DESC LIMIT 1`)
    .get() as { message: string } | undefined
  check(Boolean(lossActivity && lossActivity.message.includes('knocked out')), 'the activity feed records the elimination')

  // Round timer: 30 minutes; an expired round eliminates the player.
  schedule.debugSetClock('2026-12-17T20:00:00.000Z')
  const joined3 = tournaments.joinTournament(4, saved2.deck.id)
  check(joined3.ok, 'a third TCG Night entry succeeds')
  if (!joined3.ok) return
  schedule.debugSetClock('2026-12-17T20:31:00.000Z')
  const expired = tournaments.tournamentStatus()
  check(!expired.active && expired.last?.status === 'eliminated', 'a round timer expiry eliminates the player')
  const timerActivity = db
    .prepare(`SELECT message FROM activity_log WHERE kind = 'tcg_tournament' ORDER BY id DESC LIMIT 1`)
    .get() as { message: string } | undefined
  check(Boolean(timerActivity && timerActivity.message.includes('timer expired')), 'the activity feed records the timer expiry')
  const bundleAfterTimer = (
    db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = 'sv1-bundle'`).get() as { n: number }
  ).n
  check(bundleAfterTimer === bundleAfter, 'a timer expiry grants no prize')

  // Withdraw: entry fee is forfeited and the bracket closes.
  schedule.debugSetClock('2026-12-17T20:00:00.000Z')
  const cashBeforeWithdraw = (db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }).cash
  const joined4 = tournaments.joinTournament(4, saved2.deck.id)
  check(joined4.ok, 'a fourth TCG Night entry succeeds')
  if (!joined4.ok) return
  const abandoned = tournaments.abandonTournament()
  check(abandoned.ok, 'withdrawing from an active bracket succeeds')
  const cashAfterWithdraw = (db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }).cash
  check(Math.abs(cashBeforeWithdraw - cashAfterWithdraw - 10) < 0.001, 'withdrawing forfeits the entry fee')
  const withdrawn = tournaments.tournamentStatus()
  check(!withdrawn.active && withdrawn.last?.status === 'abandoned', 'withdrawing closes the bracket as abandoned')
  const withdrawActivity = db
    .prepare(`SELECT message FROM activity_log WHERE kind = 'tcg_tournament' ORDER BY id DESC LIMIT 1`)
    .get() as { message: string } | undefined
  check(Boolean(withdrawActivity && withdrawActivity.message.includes('Withdrew')), 'the activity feed records the withdrawal')

  // 8-player TCG Championship: Saturday window, three rounds, ETB prize.
  schedule.debugSetClock('2026-12-19T19:00:00.000Z')
  check(schedule.tcgTournamentAllowed() === 'championship', 'Saturday 19:00 UTC opens the TCG Championship window')
  const wrong4 = tournaments.joinTournament(4, saved2.deck.id)
  check(!wrong4.ok && /window/i.test(wrong4.error), 'the 4-player bracket is refused during the TCG Championship window')
  const cashBefore8 = (db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }).cash
  const joined8 = tournaments.joinTournament(8, saved2.deck.id)
  check(joined8.ok, 'entering the 8-player TCG Championship succeeds in its window')
  if (!joined8.ok) return
  const cashAfter8 = (db.prepare('SELECT cash FROM game_state WHERE id = 1').get() as { cash: number }).cash
  check(Math.abs(cashBefore8 - cashAfter8 - 20) < 0.001, 'the TCG Championship entry fee is $20')
  const active8 = tournaments.tournamentStatus()
  check(active8.active && active8.size === 8 && active8.rounds.length === 3 && active8.bracket.length === 3, 'the 8-player bracket has three rounds')
  check(active8.active && active8.bracket[0].length === 4 && active8.opponents.length === 7, 'the 8-player bracket has four quarterfinals and seven opponents')
  check(active8.active && active8.prizeName === etbProduct?.name, 'the 8-player prize is the existing Elite Trainer Box')
  if (!active8.active) return

  const qf = tournaments.recordTournamentResult(active8.id, 0, true)
  check(qf.ok && qf.nextRoundLabel === 'Semifinal', 'an 8-player quarterfinal win advances to the Semifinal')
  const round2 = tournaments.tournamentStatus()
  check(round2.active && round2.round === 1 && round2.roundLabel === 'Semifinal', 'the 8-player bracket advances to round 2')
  const sf = tournaments.recordTournamentResult(active8.id, 1, true)
  check(sf.ok && sf.nextRoundLabel === 'Final', 'an 8-player semifinal win advances to the Final')
  const round3 = tournaments.tournamentStatus()
  check(round3.active && round3.round === 2 && round3.roundLabel === 'Final', 'the 8-player bracket advances to round 3')
  const final8 = tournaments.recordTournamentResult(active8.id, 2, true)
  check(final8.ok && final8.champion && final8.prizeGranted, 'an 8-player Final win is a championship')
  const done8 = tournaments.tournamentStatus()
  check(!done8.active && done8.last?.status === 'won' && done8.last?.title === 'TCG Championship', 'the 8-player result is recorded')
  const etbAfter = (
    db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM sealed_inventory WHERE product_id = 'sv1-etb'`).get() as { n: number }
  ).n
  check(etbAfter === etbBefore + 1, 'the TCG Championship prize adds one existing Elite Trainer Box to sealed stock')

  // Separate records and unchanged card inventory.
  const packTournamentsAfter = (db.prepare('SELECT COUNT(*) AS n FROM tournaments').get() as { n: number }).n
  check(packTournamentsAfter === packTournamentsBefore, 'TCG tournaments do not touch the pack-rip tournaments table')
  const inventoryAfter = JSON.stringify(
    db.prepare('SELECT id, card_id, quantity, status FROM inventory ORDER BY id').all(),
  )
  check(inventoryAfter === inventoryBefore, 'TCG tournaments and prizes do not change card inventory quantities')

  schedule.debugResetClock()
  hub.clearActiveBattle()
  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exit(1)
})
