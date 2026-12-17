# Playable TCG — mini roadmap

This is the working plan for a real card battle mode: decks built from the binder,
ranked play, TCG tournaments, and links into the systems the game already has.

It is too large for one release. The plan below splits it into shippable slices.
Each slice must leave the game honest: no invented moves, no invented cards, and no
reward that cannot be obtained another way.

## Decision in writing

**Build battle-lite first.** A full Pokémon TCG engine (evolution, trainers, status,
prizes, deck-out) is a multi-release project. Battle-lite uses real card text and real
HP, and ships sooner:

- one Active Pokémon per side;
- real attacks, energy costs, damage and attack text;
- real Weakness and Resistance;
- real Retreat cost;
- energy attached once per turn;
- no Trainers, evolution, status conditions, prizes or deck-out in the first release.

The engine must be upgradeable. The rules layer must not assume battle-lite forever.

## Data honesty

- Combat data comes from a named source and stores the source URL and fetch date.
- A card with no sourced combat data is **not playable**. It is listed as missing, not
  approximated.
- `pokemontcg.io` is the existing catalogue source, but it returned HTTP 502 on
  2026-12-17. TCGdex was reachable on the same date and carries attacks, Weakness,
  Resistance, Retreat, HP, types and stage. Use TCGdex for the first import, and keep
  the importer source-agnostic.
- Card ids must map to the local catalogue by set and collector number. A failed map
  is reported, not guessed.
- A battle records its seed, rules version and card data version, so a result can be
  replayed and checked.

## Slices

### Slice 0 — Combat data and legality

**Size:** M

- Add `card_combat` (or `card_moves` plus `card_battle_stats`) with HP, types, stage,
  evolves-from, Weakness, Resistance, Retreat, attacks, source and fetched date.
- Add an importer for one modern set first. Expand set by set only when the map is
  verified.
- Add `check:moves` to name every card in scope that has no combat data.
- Add a legality helper: a card is playable only when its combat data is present and
  its set is in the chosen format.

**Done when:** one modern set has complete combat data, `check:moves` names every
missing card, and a card without data cannot enter a deck.

**Built:** `card_combat` table, TCGdex importer for `sv1` (TCGdex set `sv01`),
`npm run check:moves`, and `cardLegality` in `server/services/tcgcombat.ts`. Run `npm run import:tcgdex-combat -- --set sv1` to fill
a save; the importer stores 258/258 cards and `check:moves` names any card left without
data. A card with no combat row, or a set not legal in the chosen format, is not
playable.

### Slice 1 — Battle-lite engine

**Size:** L

- Server-side deterministic engine with a recorded seed.
- Turn flow: draw, attach one Energy, attack or retreat, pass.
- Real attack cost, damage, Weakness, Resistance and Retreat.
- AI opponent that uses the same rules and does not see hidden information.
- Battle result record with seed, rules version and card data version.

**Done when:** a check plays the same seed twice and gets the same result, and a
battle can finish without a Trainers, evolution, status, prize or deck-out rule.

**Built:** `server/services/tcgbattle.ts` with `createBattle`, `applyAction`,
`autoBattle`, `calculateDamage`, `aiView`, `chooseAiAction` and `saveBattleResult`;
`tcg_battles` records the seed, rules version, card data version and log; `npm run
check:battle` replays one seed twice. Battle-lite uses fixed printed damage only and
refuses attacks with effect text. Because battle-lite has no Bench, Retreat pays the
printed Retreat Cost in Energy, returns the Active and its remaining Energy to hand,
and swaps in a Basic Pokémon from hand.

### Slice 2 — Deck builder from the binder

**Size:** M

- A legal deck is 60 cards the player owns.
- The builder refuses copies the player does not own.
- A battle consumes nothing: no ante, no burn, no card loss.
- Save named decks and pick one before a battle.
- Show why a deck is illegal: wrong count, missing combat data, format ban.

**Done when:** a deck can be built from the binder, saved, and used in a battle
without changing inventory quantities.

**Built:** `server/services/tcgdecks.ts` with `ownedCards`, `validateDeck`,
`saveDeck`, `listDecks`, `getDeck`, `deleteDeck` and `createBattleFromDeck`;
`tcg_decks` stores named decks. `npm run check:decks` proves 60 owned cards are
required, unowned copies, missing combat data and format bans are named, a saved
deck can start a battle, and inventory quantities do not change.

### Slice 3 — Battle screen and Pack Battles hub

**Size:** L

- New **TCG Battle** tab beside Versus and Tournament in Pack Battles.
- Board shows Active Pokémon, HP, energy, Weakness, Resistance, Retreat and log.
- Reuse the existing card art, foil and card detail surfaces.
- Add links from Home, Calendar and Events.
- Add an Academy step and at least one achievement for a first battle and a first win.

**Done when:** a player can start a battle from the hub, finish it, and see the
result in activity and battle history.

**Built:** `src/views/TcgBattle.tsx` adds the TCG Battle tab beside Versus and
Tournament, with a deck builder from owned cards, saved-deck picking, the battle
board (Active Pokémon, HP, Energy, Weakness, Resistance, Retreat, hand, attacks
and log), battle history and a result panel. `server/services/tcgbattlehub.ts`
keeps the hidden opponent hand and draws on the server, runs the AI turn, saves
finished battles to `tcg_battles`, writes the activity row and checks the First
Duel and First Victory achievements. Home, Calendar and Events link to the tab;
the Academy Showbiz chapter has a TCG Battle step. `npm run check:tcg` proves the
flow.

### Slice 4 — Ranked ladder

**Size:** M

- Rating and division per season.
- Matchmaking against AI tiers first; no real-time multiplayer in this slice.
- Ranked record, streak and season best.
- Rewards in cash, packs or existing promo routes only. Never an exclusive card.
- Season reset rule stated in the UI.

**Done when:** ranked battles change rating, a season can be viewed, and rewards
come from existing obtainable items.

**Built:** `server/services/tcgranked.ts` adds 28-day seasons that start on Monday
at 00:00 UTC, rating from 1000 with a floor of 800, six divisions (Bronze, Silver,
Gold, Platinum, Diamond, Master), three legal AI tiers (Rookie, Veteran, Champion),
record, streak, season best and four season rewards. Rewards are cash or existing
Scarlet & Violet Pack Shop products; no reward is an exclusive card. `tcg_ranked_seasons`
stores one row per season, and `tcg_battles` records mode, opponent tier and rating
change. The TCG Battle tab shows the current season, reset rule, rewards and past
seasons. `npm run check:tcg-ranked` proves the season clock, AI decks, rating change,
season view, reward claims and unchanged card inventory.

### Slice 5 — TCG tournaments

**Size:** L

- Separate TCG tournament brackets from the existing pack-rip tournaments.
- Entry fee, single-elimination rounds, deck lock, round timer and prizes.
- Calendar windows for TCG nights, beside the existing pack-rip windows.
- Reuse the existing tournament UI shape where it fits, but keep the two records
  separate so a pack-rip bracket is never mistaken for a card battle.

**Done when:** a player can enter a TCG bracket, play every round with a saved deck,
and receive a prize that is recorded in activity and inventory.

**Built:** `server/services/tcgtournaments.ts` adds separate `tcg_tournaments`
records for 4-player TCG Night ($10 entry, two rounds, Thursday 20:00–00:00 UTC)
and 8-player TCG Championship ($20 entry, three rounds, Saturday 19:00–23:00 UTC).
Entry snapshots the saved deck's name, format and 60 cards; the bracket uses that
snapshot even if the deck is edited or deleted. Each round has a 30-minute timer;
an expired round eliminates the player. Opponents reuse the ranked AI decks and NPC
matches run through the battle-lite engine; live multiplayer is not in this slice.
Winning the Final adds an existing Pack Shop product to sealed stock (Scarlet &
Violet Booster Bundle or Elite Trainer Box), never an exclusive card. The TCG
Tournament tab in Pack Battles shows the lobby, locked deck, bracket, timer and
battle board; Calendar lists TCG nights beside pack-rip windows; Home and Events
link to the tab. `tcg_battles` records the tournament, round and opponent name;
activity and the Bracket Breaker achievement record the result. `npm run
check:tcg-tournaments` proves the flow.

### Slice 6 — Full TCG extension

**Size:** XL

- Evolution, Trainers, status conditions, prizes and deck-out.
- Format legality and banned-card lists.
- More sets and complete combat data coverage.
- Replay viewer from the recorded seed.

**Done when:** the rules layer supports the full game without changing the battle-lite
contract for cards that only need the simpler path.

## Integration map

| Existing system | What the playable TCG adds |
|---|---|
| Pack Battles | New TCG Battle tab; pack-rip Versus and Tournament stay |
| Calendar | TCG tournament nights and ranked season windows |
| Events hub | Links to TCG nights and ranked play |
| Home | Battle card and next ranked match |
| Inventory / Binder | Deck source; owned copies are checked, never consumed |
| Achievements | First battle, first win, ranked division, tournament win |
| Academy | How to build a deck and play a turn |
| Activity log | Battle result, ranked change, tournament result |
| Shop / Packs | Rewards use existing cash, packs and promo routes only |
| Notifications | Ranked season end and tournament start |

## Order and size

| Slice | Size | Depends on |
|---|---|---|
| 0 Combat data and legality | M | none |
| 1 Battle-lite engine | L | 0 |
| 2 Deck builder from binder | M | 0, 1 |
| 3 Battle screen and hub | L | 1, 2 |
| 4 Ranked ladder | M | 3 |
| 5 TCG tournaments | L | 3, 4 |
| 6 Full TCG extension | XL | 1–5 |

**First release:** Slice 0 + Slice 1. That proves the data and the engine before any
screen promises a mode that cannot finish a game.

## Open decisions

- **Data source:** TCGdex first; revisit pokemontcg.io when it is healthy.
- **First set:** one modern set with a verified id map; expand only after the map is
  checked.
- **Ranked cadence:** season length and reset rule.
- **Tournament format:** 4-player and 8-player brackets first; entry and prize table.
- **AI tiers:** how many tiers, and whether ranked uses the same AI as casual play.
