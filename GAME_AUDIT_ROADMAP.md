# TCG Life — Game Audit & Roadmap

Audit date: 2026-12-19 (evening UTC) · Version 0.124.0 · Branch `share` (working tree, not committed)

## What this is

This is a full walk-through of the game as it plays today. It lists economy-breaking
problems, functional bugs, visual problems, accessibility gaps, performance problems and
smaller improvements. ECO-1 is fixed in 0.124.1, ECO-2 in 0.124.2, ECO-3 in 0.124.3,
ECO-4 in 0.124.4, ECO-5 in 0.124.5, BUG-1 in 0.124.6, BUG-2 in 0.124.7, BUG-3 in
0.124.8, BUG-4 in 0.124.9, BUG-5 in 0.124.10, BUG-6 in 0.124.11, BUG-7 in
0.124.12, IMP-2 in 0.124.13, VIS-1 in 0.124.14, VIS-2 in 0.124.15, VIS-3 in 0.124.16, VIS-4 in 0.124.17,
VIS-5 in 0.124.18, VIS-6 in 0.124.19, IMP-1 in 0.124.20, ECO-6 in 0.124.21, ECO-7 in 0.124.22, BUG-8 in 0.124.23, BUG-9 in 0.124.24, BUG-10 in 0.124.25, BUG-11 in 0.124.26, VIS-7 in 0.124.27, IMP-5 in 0.124.28, IMP-3 in 0.124.29, IMP-4 in 0.124.30 and the final walk-through in 0.124.31. All of these ship together in the 1.0.0 release; the 0.124.x numbers were working versions; the rest of this file is still open.
Use it as the queue.

### How it was checked

- Opened 39 routes in the local browser at 1440×900 and at 390×844, plus the Base set
  sheet, a card sheet and the card-detail dialog from Home.
- Read the page text, layout widths, scroll heights, image counts and console output.
- Read the running server's API responses and the save read-only. No purchases, sales,
  openings, claims or settings were changed on the main save.
- No console errors appeared on the pages checked, and every image loaded.
- Save at audit time: cash `$443.62`, Day 489, 200 cards owned, 95 stacks, 11 sales,
  40 unread notifications, 3 pending trade offers.

### Follow-up pass (same evening, on a save copy)

The flows listed as not checked in the first pass were exercised on a throwaway copy
(`tmp/audit2-home`, separate server on `127.0.0.1:8899`), so the main save stayed
read-only. Synthetic setup was used only in the copy: forced show open/close and debug
clock times, added 60 starter cards to own a legal deck, and ran 60 shop ticks from a
one-off script to get walk-ins. Results:

- **Full TCG duel (casual loaner vs Dhelmise AI):** setup, attaching Energy, passing,
  attack UI and the win screen worked. The duel ran 42 turns with no knockouts and ended
  by opponent deck-out. The AI passed 20 times, attacked 0 times and attached only 3
  Energy in 21 turns; the loaner Sandile/Riolu attacks dealt 0 damage into Latias ex
  because of resistance. See BUG-9. In a separate tournament duel, Rookie AI did attack
  and won by turn 6.
- **Pack Battle round:** worked end to end. A Vivid Voltage booster ($3.83) beat
  Pack-Fresh Pri; pulls were $2.35 vs $1.83, pot +$3.83; cash and card count updated and
  the record showed 1 win, 0 losses, net $3.83.
- **Card show hosting:** booking, Dealer/Guest tabs, locked booth until doors open,
  booth setup, stocking and resolution all worked. Found ECO-6 ($75 overstated profit).
  Guest purchase and live booth selling were not exercised.
- **Convention floor:** entry, floor, booth offer dialog, buying a card, renting a table,
  pricing and stocking a card all worked. Haggling rounds and live table sales /
  settlement were not waited on. Copy slips are in VIS-7.
- **Resale Desk:** bought a partial lot and sold one card; shelf mechanics and the sale
  worked. Found BUG-10 (no warning when the shelf is nearly full). Haggling was not
  exercised.
- **Stream:** went live with 6 packs, ripped 1, then ended early. The result screen and
  channel stats worked. Found ECO-7 (5 paid packs lost). Live selling and lot auctions
  were not exercised.
- **Authentication:** submit, ticket countdown, verdict arrival, the genuine reveal
  ceremony and Close worked. The free scan showed the existing toolkit readings and
  opened the $8 desk review. Buying tools, the fake/counterfeit path, desk review submit
  and accusations were not exercised. See IMP-5.
- **Owned Card Shop:** opened a hole-in-the-wall lease ($250 deposit), bought a Wall
  pegboard ($25), stocked two cards and saw 2 walk-in sales for $0.65 and $0.32 (gross
  $0.97, $0.06 sales tax, cash +$0.91). Products and Money tabs rendered. A $60
  unlicensed-trading fine fired after opening (expected game rule). Product boxes, grab
  bags, repacks, rent review and buying the building were not exercised.
- **TCG weekly Events and Tournament:** saved a legal 60-card deck, entered the 8-player
  TCG Championship ($20), played and lost the Quarterfinal; the bracket showed
  ELIMINATED with the last result. Rookie Rush started and was cleared without a
  reward. Winning a round, the full bracket/prize and event rewards were not exercised.
- **All 10 themes:** every swatch set `data-theme`, updated pressed state and persisted
  across reload. A text-contrast scan of the Settings page found failures only in Sakura
  (4.42:1) and Parchment (4.31:1); the other 8 themes had none on that page. See IMP-3.
  Other routes were not scanned in every theme.
- **Sound and updater:** Mute/Unmute persisted (`tcglife.sound`), and Test sound created
  2 oscillators and 2 gains; audible output could not be heard in the headless browser.
  `GET /api/update` returned current 0.124.0, `available: false`, latest release page
  v0.113.4; no update was offered, so the install/offer path was not exercised.
- **Save size/age and timing:** a manual snapshot worked and wrote a 48,008 KB file.
  The automatic-snapshot label showed Invalid Date (BUG-11). The day-length API switched
  2h (day 489) → 12h (day 82) → 24h (day 41) → 2h with skip fees scaling; the browser
  tool could not accept the native confirm dialog, so the button path was tested only
  through the API. Restore, reset save, fresh/old save migration and a wider collection
  were not tested.

### Still not checked

- Card-show guest purchase and live booth selling; convention haggling rounds and live
  table settlement; stream live selling and lot auctions; Resale Desk haggling.
- Card Shop products (boxes, grab bags, repacks), rent reviews, buying the building and
  the Tax panel.
- Winning a tournament round through to the Final and prize grant; weekly event win
  rewards.
- Authentication tool purchase, desk review submit, counterfeit/accusation flow.
- Update offer/install path; actual audible sound.
- Backup restore, reset save, first-run/old-save migration and very large collections.
- Full-page visual and contrast review of every route in all 10 themes and at mobile widths.

### Labels and priority

| Label | Meaning |
|---|---|
| `[ECONOMY]` | Changes money, value, prices or accounting; can break progression. |
| `[BUG]` | Behaviour or output is wrong. |
| `[VISUAL]` | Layout, copy, naming or consistency problem. |
| `[A11Y]` | Accessibility or semantic structure problem. |
| `[PERF]` | Large render or load cost. |
| `[IMPROVEMENT]` | Not broken, but worth doing. |

**P0** = fix first; **P1** = high impact; **P2** = medium; **P3** = polish.

---

## 1. Economy-breaking and core-number problems

### ECO-1 · [ECONOMY] [P0] — Market weather moves the whole board ~30% in minutes

**Where:** `server/services/regimes.ts` (`regimeTick`), `server/services/market.ts` (`tick`).
Seen on Home, Portfolio, Marketplace and card sheets.

**What I saw:**
- The market phase changed to **BULL** at 19:55 UTC. By 20:13 UTC the stored phase was
  `{"phase":"bull","drift":1.23687,"since":"19:55:11","until":"2026-12-21T09:55"}`.
- A bull phase starts at drift 1.02 (code). The cap is 1.35. The drift reached 1.237 in
  about 18 minutes.
- Mega Rayquaza ex has one unchanged TCGplayer quote all day: **$349.35**. Its displayed
  value went from about **$470** to **$572** in that window.
- Home net worth rose from **$6,788.06** to **$8,205.97** in about 16 minutes with the
  same cash and the same holdings.
- The code comment says the regime tick is “throttled to ~1/10 min”, but `market.tick()`
  runs at most every 20 seconds and calls `regimeTick()`. Each call can add `0.012` of
  drift. That can hit the cap in roughly 10 minutes, not over days.

**Why it matters:** the phase is meant to last 10–24 game days, but most of its move
happens in minutes. Values, net worth, asking prices and buylist quotes all swing by
tens of percent between two page refreshes, and players can time buys and sales around
the phase switch.

**Suggested fix:** advance drift once per game day or scale the step by elapsed real
time. Keep the daily move small. Add a test that 100 ticks on the same day move drift by
a few percent at most, and that the band edge is not reached in minutes.

**Done when:** a full game day in a bull or bear phase changes the board by a few
percent, not tens of percent, and the phase stays meaningful for its listed life.

**Fixed in 0.124.1:** `regimeTick()` now stamps `driftDay` with the current game-day key
and moves drift at most once per game day; existing saves without a stamp move once and
are stamped. The bear clamps also had their limits reversed (min 0.88, max 0.72), so the
old clamp always landed at 0.72; bear now uses its intended 0.72–0.88 band and starts at
0.88. `tmp/check-regime-pace.ts` passes 17 checks: 100 ticks in one day move drift once
and by at most 2%, 10 days in each phase stay inside the band and within 2% per day, and
phase transitions reset the band and stamp. Reproduced on a fresh temp home, not the main
save.

---

### ECO-2 · [ECONOMY] [P0] — Many packs have positive average return (a repeatable money loop)

**Where:** Pack Shop estimates (`/api/shop/products/details`), `server/services/packs.ts`.
Measured using the server's own `est.avg` (chase-weighted average return) and `est.p50`
(typical/median return), against the shelf price, on 819 products.

**What I saw:**
- **84 of 819 products** have an estimated average return above their price: 43 of 131
  booster packs, 1 bundle, 4 displays and 36 special products.
- **10 products** have a **median** return above their price (TYP above 100%): the
  McDonald's Collection 2021, 2023 and 2024 booster packs (108%, 125%, 125%), and seven
  Mythical Pokémon Collection boxes (116% each).
- The clearest low-cost case is **General Mills Sun & Moon Mini Pack**: price **$3.99**,
  average return **$11.72** (2.94×), median $3.32. It gives one Sequin Holofoil card per
  pack from an 8-card pool; one card is Pikachu at $54.02 (1 in 8).
- **General Mills Let's Go, Kanto! Mini Pack**: price **$3.29**, average return **$7.27**
  (2.21×).
- **Hidden Fates Booster Pack**: price **$18.38**, average return **$25.18** (1.37×).
- The Sun & Moon pack still returns about **$6.45** on a $3.99 pack if every card is
  dumped at the lowest 55% buylist rate, before other costs.

**Why it matters:** a player can buy and open these packs in a loop. With $443 cash the
account can buy 36 packs at once and repeat. That makes money without risk and breaks
the intended cost of collecting.

**Suggested fix:** reprice packs against average return, not only the median, or fix the
odds/value of the Sequin slots. Set a rule such as “average return must stay under 100%
of the shelf price after expected selling costs”. Run that rule after every price sync
and on daily deals, and add a test that fails when any shelf product clears it.

**Done when:** no shelf product offers an average return above its price, or every
exception is temporary, explicit and limited to one purchase per day.

**Fixed in 0.124.2:** `server/services/sealed.ts` now floors every shelf product with
packs at its full expected average return (`atLeastPackEv` no longer applies the 92%
realization haircut, and quoted bundles, blisters, ETBs and collections take the same
floor as boosters and displays). General Mills mini packs price from their own
three-card average return in `priceDetail` (currently $13.22 / $8.22 / $23.29), not a
fixed cereal sticker. `server/services/shelf-ev.ts` adds the automated check:
`assertShelfEv()` fails when any sellable product sells below its average return, and a
debounced hook runs it after every price/catalogue change (`markPricesChanged` /
`markCatalogChanged`) and when the daily deal board is recorded. Daily deals are the
explicit temporary exception: they end at the game-day boundary and `buySealed` /
`claimDealToday` limit each one to one purchase per game day. On the audit save, the
92 products with average return above price (44 boosters, 3 bundles, 7 displays and 38
specials) dropped to 0; only one daily deal remains as a reported one-per-day exception.
`tmp/check-shelf-ev.ts` passes 22 checks, including a forced low shelf price that must
fail the check. `tmp/check-sealed-products.ts` and `tmp/check-sealed-evidence.ts` were
updated to the full-return rule and pass on a save copy.

---

### ECO-3 · [ECONOMY] [P0] — Opening a pack records a second cash outflow and corrupts net-worth history

**Where:** `server/services/packs.ts` (`buySealed`, `openSealed`), `server/services/networth.ts`
(`reconstructWeeks`), Home → Finances → Week by week.

**What I saw:**
- `buySealed` logs a `buy` activity with `-cost`, which is correct.
- `openSealed` logs the opening with `-row.cost` again, although opening stock does not
  move cash. The log line is the only place that amount is used, but the net-worth
  backfill adds every `activity_log.amount` to a starting $1,000 to rebuild past cash.
- This save has 93 pack-opening rows totalling **-$45,416.09**. The 2026-12-07 snapshot
  shows cash **-$44,275.10** and net worth **-$39,538.32**. That cash figure is exactly
  `1000 + SUM(activity_log.amount)` up to that week. Real cash never went negative from
  these opens.
- Home shows the result as **“low $-39,538.32”**, next to a net worth of about $7k–$8k.
  The live 2026-12-14 snapshot is healthy ($443.62 cash), so only backfilled weeks are
  damaged.

**Why it matters:** the wealth chart lies, the “since you started” figure is inflated,
and any feature that reads historical cash will be wrong.

**Suggested fix:** record opening as a non-cash event (`amount: 0`), and add a separate
field only if “value opened” is needed. Recompute/repair affected `networth_history`
rows on load or with a migration. Add a guard that reconstructed cash at the latest cut
matches the live cash snapshot.

**Done when:** opening stock never changes cash in the activity trail, and a backfilled
week equals the live cash for that week.

**Fixed in 0.124.3:** `server/services/packs.ts` now logs all three opening paths
(`openTillPack`, `openSealed`, `ripNextPack`) with `amount: 0`; the `buySealed`
purchase keeps its negative cash row. On boot, `server/lib/db.ts` zeroes legacy
pack-opening cash rows and marks old reconstructed rows as `backfilled = 1`
(`networth_history.backfilled`; rows whose snapshot time is after their week closed).
`server/services/networth.ts` rebuilds backfilled weeks from the corrected activity
trail anchored to the nearest later live snapshot (or current live cash), never
overwriting live snapshots. `netWorthBackfillGuard()` checks that no pack opening
carries negative cash, that backfilled weeks match reconstruction, and that the stored
latest completed backfilled week reconciles to live cash; `backfillNetWorthHistory()`
logs any failure. `tmp/check-eco3.ts` passes 37 checks on a save copy:
- 70 legacy negative pack-opening rows totalling **-$45,416.09** were zeroed; all 93
  pack rows now carry $0, and five live net-worth snapshots stayed unchanged.
- The backfilled 2026-12-07 row moved from cash **-$44,275.10** / net worth
  **-$39,538.32** to cash **$550.88** / net worth **$5,167.30**, matching the
  live-anchored reconstruction.
- The guard reads the stored backfilled row at the latest cut (`2026-12-14T00:00Z`):
  $550.88 + -$107.26 post-cut activity = **$443.62**, equal to the live snapshot cash
  (difference $0).
- Opening a booster (`openSealed`) and a box pack (`beginBox` → `ripNextPack`) on the
  copy logged `amount: 0`, added no negative cash activity, and did not reduce live
  cash. The guard failed on a synthetic negative pack row and on stale backfilled cash,
  then the backfill repaired the stale row.

---

### ECO-4 · [ECONOMY] [P1] — Portfolio headline return and “income” do not match the rest of the page

**Where:** `server/services/portfolio.ts`, `src/views/Portfolio.tsx`.

**What I saw:**
- The headline said **TOTAL RETURN -102.0%** (later API returned -1.12, rendered as
  -113.0%) while the same page showed **-49.2% unrealized** on paper value, and the
  index comparison was **-3.0%**.
- The total return is a Modified Dietz figure over six weekly snapshots, with every
  inventory acquisition and sale counted as a flow. Most spending happened near the end
  of the window, so the denominator is small and the loss shows as worse than -100% on a
  long-only collection.
- The S&P “same money” line uses total deployed capital over 41 days, while “your total
  return” uses the snapshot window with timed flows. The two numbers are not comparable.
- **Income while holding** lists `cases  -$135.00` under a heading called income. Those
  are storage rent and vault-rider charges from `shop_ledger`, not income.

**Why it matters:** the main number on the investment screen contradicts the paper
value, and a player cannot tell whether the collection is down 49% or 113%.

**Suggested fix:** use one clear headline measure. With no withdrawals, show return on
cost (paper value + sale proceeds vs deployed capital). Keep money-weighted return as a
smaller secondary figure, or fix its flow timing. Compare the index over the same dates
and capital. Split income from holding costs, or rename the block to “Income and holding
costs”.

**Done when:** headline, paper value and index comparison agree in direction and rough
size, and costs are not displayed as income.

**Fixed in 0.124.4:** `server/services/portfolio.ts` now makes the headline return on
cost: `(paper value + sale proceeds) / (held cost + sold cost) - 1`. Deployed capital
includes sold cost bases (`inventory` sold rows keep no quantity, so the sold side comes
from `sale_history`), and the S&P same-money line uses that same capital over the save's
span; the weekly chart rebases the index to 100 on the first snapshot so both lines start
together. Money-weighted return stays as a labelled secondary figure on weekly snapshots,
with sold cost bases added to its flows. `src/views/Portfolio.tsx` shows the new headline,
the secondary money-weighted note, and an **Income and holding costs** panel: income lists
only positive revenue lines, while storage rent and vault rider fees appear under
**Holding costs**. On a save copy, `tmp/check-eco4.ts` passes 29 checks:
- Headline moved from **-83.0%** money-weighted to **-38.5%** return on cost, next to
  **-39.6%** paper-value return; index is **-3.3%** over **$14,417.91** deployed
  (held $14,213.50 + sold $204.41), agreeing with the same-money line, so the page says
  “behind the index”.
- Income changed from `cases -$135.00` to **$0.00**, with storage rent (-$75.00) and
  vault rider (-$60.00) under **Holding costs** totaling **-$135.00**.
- Synthetic positive bookings showed $290.00 income; a negative shelf buy and show
  deposit stayed out of income and holding costs.

---

### ECO-5 · [ECONOMY] [P1] — Pack-cost allocation creates misleading 80,000% “gainers”

**Where:** `openSealed` allocates `row.cost / cards.length` to every card;
`collector-stats.ts` and Portfolio call that the card’s cost basis. Shown in Home →
Opportunities, Home → Records → Biggest gainers, and Portfolio → Best performer.

**What I saw:**
- Mega Rayquaza ex has a cost basis of **$0.59** on a card worth $479–$572. That shows
  as **“up 79,615%”**, **“up 90,795%”**, **“up 96,919%”** and **“+81,149%”** in
  different places.
- Its raw TCGplayer quote was unchanged at **$349.35** all day. The huge figure is
  return on the allocated pack cost, not a market move.
- First Ticket came from a $1,995.90 Dragon Vault blister and carries a $133.06 basis
  per copy; it shows **-99.2%** as the worst performer.

**Why it matters:** “X is up 96,919%” reads as a market spike, and the best-performer
list is dominated by one lucky pack hit rather than card performance. It also hides the
real result of the pack (a $5.90 pack that returned a $350+ card).

**Suggested fix:** separate **market move** from **return on cost basis**. Home’s
Opportunity line should use price change (or label “your copy is up … on cost”). For
pack pulls, show the absolute gain and call it “pack hit” or “return on pack-cost share”.
Cap or round absurd percentages in lists.

**Done when:** “is up” describes a price change, and ROI labels state what they are
measuring.

**Fixed in 0.124.5.** `collector-stats.ts` and `portfolio.ts` now call a shared 7-day
price-move helper built from stored real quotes and keep that move separate from return
on cost. Pack pulls are marked by `acquired_via = 'pack'`. Home → Opportunities says a
card “is up” only for a price move; a pack hit shows its dollar gain and pack-cost share,
and other held cards label their return on cost. Home → Records now shows **Biggest
paper gains**, ranked by dollars gained, with pack-hit rows showing dollar gain and
pack-cost share, and other ROI labels saying “on cost”; Best flip says “ROI on cost”.
Portfolio → Best & worst labels the best pick as **BEST PACK HIT** or **BEST RETURN ON
COST** and the worst as **LOWEST RETURN ON COST**, shows the pack-cost share and 7-day
market move separately, and caps list ROI at **+999%+**. Inventory sort labels now say paper gains and paper losses. On a save copy,
`tmp/check-eco5.ts` passes 36 checks:
- Gengar leads paper gains at **+$635.23** (auction, $180.83 cost), then Mega Rayquaza ex
  at **+$633.27** on a **$0.59** pack-cost share. Its 7-day market move is **0.00%**
  against about **107,000%** return on cost, so it is called a pack hit in dollars, not
  “is up”.
- Portfolio best is Mega Rayquaza ex as a **pack hit** (+$633.27 on $0.59, 7-day market
  0.00%); worst is First Ticket at **-98.9%** on a **$266.12** pack-cost share for two
  copies (7-day market 0.00%).
- `fmtRoiPct` caps list returns at **+999%+**. Market moves read stored real quotes; a
  card without a week of quote history shows no 7-day move.

---

## 2. Functional bugs

### BUG-1 · [BUG] [P1] — Negative money renders as `$-135.00`

**Where:** `src/format.ts` — `fmtUsd` returns `` `$${n.toLocaleString(...)}` `` for
negative numbers. Many callers pass negative values.

**What I saw:** `$-39,538.32` on Home → Finances (low), `$-317.30`, `$-119.94` etc. in
the Inventory P&L list, `$-135.00` in Portfolio → Income while holding. The sign lands
before the dollar sign.

**Suggested fix:** format negatives as `-$39,538.32`. One change in `fmtUsd` covers most
screens; check callers that add their own sign so nothing becomes `--$5`.

**Done when:** no route shows `$-` at desktop or mobile widths.

**Fixed in 0.124.6.** `src/format.ts` now puts the minus sign before the dollar sign for
normal and compact values: `fmtUsd(-39538.32)` returns **-$39,538.32**, and compact large
losses read **-$39.5k**. Callers that add their own sign now avoid double signs,
including Home best flip, Convention best rip, Grading edge, Inventory expected profit
and Portfolio signed totals. Server money helpers and signed activity messages now put
the minus sign before the dollar too. On a save copy, `tmp/check-bug1.ts` passes 23
checks: the audit values format as **-$39,538.32**, **-$317.30**, **-$119.94** and
**-$135.00**; Portfolio holding costs show **-$135.00**; cash stays **$443.62**; and no
existing activity row contains `$-`.

---

### BUG-2 · [BUG] [P1] — The same card shows two different prices

**Where:** Home → Market ledger watchlist row vs the card sheet it opens. The watchlist
shows `market_price`; the card sheet shows the weather-adjusted resolved price.

**What I saw:** Mewtwo ★ (Holon Phantoms, 103/111) showed **$9,200.00** in the Home
Market list. Clicking it opened a card sheet with **$13,050.26**, labelled
“MARKET PRICE (NEAR MINT) · LIVE · TCGPLAYER”. The gap is much larger than a normal
condition spread and follows the market weather factor.

**Suggested fix:** use one resolver for every price surface. If both a raw quote and a
game-adjusted price are useful, show them together with labels.

**Done when:** list price and card-sheet price match for every card.

**Fixed in 0.124.7.** `/api/cards/search` now returns only the resolved `price` from
`resolvePrice` for each row and no longer sends the raw `market_price` or `market_at`
fields. Home → Market Watch, its side-panel line and its move indicator now read that
resolved price, the same value the card sheet, Collection tiles, tooltips and set pages
use. Search price sorting still uses the raw quote as a fast ordering key, so the API
page cutoff is approximate around weather swings; Home Market Watch sorts its returned
rows by resolved price, and every displayed price matches the card sheet.
On a save copy, `tmp/check-bug2.ts` passes 65 checks against the live isolated server:
the top 10 Market Watch rows match their card sheets in price, source and kind; Mewtwo ★
(ex13-103) resolves to **$14,176.66** from a raw quote of **$9,200** and matches its card
sheet and set list; and no search row carries raw `market_price` or `market_at`. In the
browser, Home → Market Watch and the card sheet both showed **$14,176.66** for
Mewtwo ★.

---

### BUG-3 · [BUG] [P1] — Pull History is capped at 400 rows and says “400 of 400”

**Where:** `GET /api/pulls` has `LIMIT 400`; `src/views/PullHistory.tsx` says
“400 of 400 pulls”.

**What I saw:** the save has **3,160 player pulls across 346 sessions**. The page shows
only the newest 400 cards, labelled “400 of 400 pulls”, while the intro says “Every pack
you’ve ripped”. 2,760 pulls cannot be reached.

**Suggested fix:** return a real total and add paging, “load more”, or a range control
(e.g. “1–400 of 3,160”). Keep the all-time-best endpoint separate as it is now.

**Done when:** the count is the real player total and older pulls can be viewed.

**Fixed in 0.124.8.** `GET /api/pulls` now returns `{ pulls, total, allTotal, offset, limit }` with server-side search (`q`), Hits only (`hits=1`), sort modes (`recent`, `oldest`, `value_desc`, `value_asc`, `name_asc`) and 400-row paging (limit clamped to 1–400, offset clamped to 0 or more). `src/views/PullHistory.tsx` shows the real range, such as “1–400 of 3,160 pulls”, with Previous and Next buttons, and resets to page one when search, filter or sort changes. Search, Hits only and sort run on the server across every player pull. `/api/pulls/best` and `/api/pulls/summary` stay separate and unchanged.
On a save copy, `tmp/check-bug3.ts` passes 93 checks against the live isolated server: the real total is **3,160 player pulls across 346 sessions** (with owner='other' pulls hidden); all 3,160 player pulls are reachable across 8 pages with no duplicates and no other-owner rows; the oldest pull (Grookey, id 329617) is on the last page and found by search; all 97 hits are reachable with Hits only; all five sort modes match the snapshot; search + Hits + sort combined matches; and the all-time best card and best pack total match the snapshot, including `exclude`.
In the browser, Pull History showed **1–400 of 3,160 pulls**; Next reached **2,801–3,160 of 3,160 pulls** (360 rows) with the oldest Grookey pull visible and Next disabled. Searching “Grookey” from the last page showed **1–13 of 13 matching pulls (3,160 total)**, and Hits only showed **1–97 of 97 matching pulls (3,160 total)** with all 97 rows marked HIT.

---

### BUG-4 · [BUG] [P1] — Direct links to locked views render Home under the wrong URL with no message

**Where:** `src/App.tsx` — `viewLocked` renders `<HomePage />` while the hash stays
`#/shop`; only the `nav()` path shows a toast and changes the hash.

**What I saw:** opening `#/shop` directly showed the Home collector room, left the URL
at `#/shop`, and showed no toast or explanation. The business entry “Card Shop” is
locked at $500 cash / no shop. A menu click through `nav()` shows the lock toast, but a
bookmark, reload or hand-typed link does not. The same path applies to any other locked
view (for example Resale Desk when cash is below $400).

**Suggested fix:** send locked deep links to `#/home` and show the reason, or give each
locked view its own gate screen like Deals does.

**Done when:** `#/shop` at $443.62 cash either explains the $500/$250 requirement or
redirects to `#/home` with the toast; the URL and content agree.

**Fixed in 0.124.9.** `src/App.tsx` now redirects any locked view except self-gated Deals to `#/home` from a direct link, bookmark, reload or lapsed unlock, and shows the same shared lock message the menu uses. The redirect replaces the locked history entry, so Back does not bounce through it. Unlocked screens still open directly, unknown or incomplete links keep their existing messages, and Deals keeps its gate page.
On a locked save copy ($443.62 cash, no shop), opening `#/shop` directly moved to `#/home`, showed the Home collector room and the toast **“Locked — Save $500 · lease $250”**. At $443.62, Resale Desk is already unlocked (gate $400), so `#/resale` stayed on Resale Desk. On a second locked copy ($350 cash, no shop, no resale flag, no sales), direct `#/resale` moved to `#/home` with **“Locked — Save $400”**, and direct `#/deals` stayed on `#/deals` with its own gate screen (0 of 7 venues open). Each redirect added one history entry instead of leaving the locked URL in Back. On an unlocked copy ($600 cash), direct `#/shop` stayed on `#/shop` and showed the Card Shop screen with no lock toast.

---

### BUG-5 · [BUG] [P2] — Weekly market digest has been empty for weeks and blames “young” history

**Where:** `server/services/polish.ts` (`computeMovers`, `digestTick`); Home → Market →
Weekly digest; `/api/market/digest`.

**What I saw:** the digests for 2026-11-23, 2026-11-30 and 2026-12-14 all have
`gainers: []` and `losers: []`; the current one shows `sampled: 4000`. Home says:
“No movers to show yet. A card needs a week of quotes…” and “the history is still
young”. At the same time the save has six weekly net-worth snapshots, price records
since 2026-11-09, and 36,702 TCGplayer price rows. The query also applies `LIMIT 4000`
with no order over a 20,751-card table, so it checks an arbitrary subset.

**Suggested fix:** decide what the digest measures, remove the arbitrary cap or pre-sort
before limiting, and check it against a card the daily repricing moved. Fix the copy so
it only says history is young when there really are fewer than two weeks of quotes.

**Done when:** a digest can find a known weekly mover, and its empty-state text matches
the data on this save.

**Fixed in 0.124.10.** `server/services/polish.ts` now measures one card's move as its
anchor quote (TCGplayer first, normal then holofoil then any printing) a week ago
against the same source and printing now. It compares every card with both quotes —
the arbitrary `LIMIT 4000` is gone — keeps gainers and drops on their own sides,
ignores simulated rows, and sends `historyDays` (days of real quotes on the save).
The Home digest card now always renders, shows “week of … · N compared”, and its
empty state says prices held steady when cards were compared; it calls history young
only when the save has fewer than two weeks of real quotes. A digest saved in the old
empty format is rebuilt on read and updated in place on the next market tick, with a
corrected feed line. On a save copy, `tmp/check-bug5.ts` passes 41 checks: the
untouched save compares **60** eligible cards out of **20,886** priced cards (69 have
a week-old and fresh quote; 60 clear the $0.50 floor), finds no movers, reports **40
days** of real quote history since 2026-11-09, and the feed line says no card moved
more than 3%. On a second copy with injected quote moves, the digest finds the +25%
gainer and −20% drop, keeps a +1% move, a +400% sibling-printing jump and a simulated
move out of the lists, and rebuilds the legacy current-week row. A third copy with
only a gainer checks that the feed line names the top mover and does not claim prices
held steady. No stored card printing on this save has ever changed quote value, so
no natural weekly quote mover existed to check; the moves were injected on the check
copy. In a review pass the feed summary was fixed to report a one-sided mover, the
stored digest parser was shared, the unused `digestHistory` helper was removed, the
header hides the compared count when zero, and the young-history copy no longer
claims a week of quotes is not enough. In the browser on a save copy, Home → Market →
Weekly digest read “week of 2026-12-14 · 60 compared” and “Prices held steady over
the last 7 days. 60 cards had a real quote a week ago and now, and none moved more
than 3%.”; a copy with the week-old quotes removed showed “week of 2026-12-14”
with no compared count and “No movers to show yet. Price history is only 2 days
old, so the digest is still filling in.” No console errors appeared.

---

### BUG-6 · [BUG] [P2] — Home → Market watch shows 0.0% for every row on load

**Where:** `src/views/Home.tsx` — `setPrev` is seeded with the same prices it just
fetched, so `deltaFor` compares the price with itself.

**What I saw:** all eight visible watchlist rows showed **0.0%** beside cards priced
from $2,400 to $9,200. The number only starts moving after the page has been open and a
later poll returns a different price.

**Suggested fix:** show a real 24h/7d/30d change from price history, or hide the change
chip until there is an earlier quote.

**Done when:** a fresh page load shows a real move or no percentage, never a column of
identical 0.0%s.

**Fixed in 0.124.11.** `/api/cards/search` now attaches `change7d` to every returned
row, from `marketMoves`: the card's real 7-day quote move from stored quotes (no
simulated prices). `server/services/price-moves.ts` now compares a card with itself —
same marketplace and printing, TCGplayer and normal/holofoil preferred — so a
Cardmarket row or a reverse-holo quote can no longer read as a move; the existing
`tmp/check-eco5.ts` still passes 36 checks with the stricter helper. Home drops the
seeded `prev` map and the self-compare; Market Watch shows a `Delta` chip only for a
real move above 0.1%, with the title “7-day price move”. Rows with no week-old quote
or a flat price show their price only. On a save copy, `tmp/check-bug6.ts` passes 31
checks: the untouched save's top 10 rows all have `change7d: null` (none has a
week-old quote) and never a fabricated 0; an owned flat-quote card returns a real 0;
on a copy with week-old quotes injected, Mewtwo ★ reports **+15%** from its own
TCGplayer holofoil quote (not the Cardmarket normal quote), Groudon ★ reports
**−20%**, and Latias & Latios-GX reports 0; search prices still match the card sheet,
and a limit-250 search carries `change7d` on every row. In the browser on the mover
copy, Home → Market → Market Watch showed Mewtwo ★ **+15.0%** and Groudon ★
**−20.0%**; Latias & Latios-GX (flat) and the other rows showed a price with no
percentage chip, and no row showed 0.0%. No console errors appeared.

---

### BUG-7 · [BUG] [P2] — Pack names repeat their pack count in the Activity feed

**Where:** `server/services/packs.ts` — the opener appends `(${packsInBox} packs)` even
when the product name already contains it.

**What I saw:** 22 activity rows read **“Opened Dragon Vault Blister (3 packs) (3 packs)”**
or **“Opened Double Crisis Blister (4 packs) (4 packs)”** (10 and 12 rows).

**Suggested fix:** append the count only when the name does not already include it.

**Done when:** no activity row repeats the pack count.

**Fixed in 0.124.12.** `server/services/packs.ts` now appends `(N packs)` only when the
product name does not already state that count. Double Crisis Blister and Dragon Vault
Blister log “Opened Double Crisis Blister (4 packs) — …” once, while a name such as
Mega Evolution Booster Bundle still gets “(6 packs)” added. `server/lib/db.ts` repairs
existing saves on boot: old pack rows with the repeated count drop the second copy and
keep the rest of the message. On the audit save, 22 rows were repaired and no other
activity row changed. `tmp/check-bug7.ts` passes 13 checks on a save copy: all 22 old
rows keep their text with one count (row 30632 becomes “Opened Double Crisis Blister
(4 packs) — 28 cards, value ≈ $190.86”), no activity row repeats a count, opening a
Double Crisis Blister logs one “(4 packs)”, and opening a Mega Evolution Booster
Bundle still logs “(6 packs)” once.

---

## 3. Visual, layout and consistency problems

### VIS-1 · [VISUAL] [P1] — Mobile pages scroll sideways

**Where:** 390×844 viewport, three routes:

| Route | Main client width | Main scroll width | Cause seen |
|---|---:|---:|---|
| Home (`#/home`) | 380 | 415 | Hotspot tooltips (`.ui-tip`) are wider than their 177px slots (up to 222px) inside `.room-hotspots`. |
| Settings (`#/settings`) | 380 | 479 | The Database status table grows to 450px; a cell ends at 479px. |
| Pull History (`#/pulls-history`) | 380 | 444 | The pull table is 415px wide and ends at 444px; no scroll wrapper. |

**Suggested fix:** keep tooltips inside the viewport (or hide them on touch), and put
data tables in an `overflow-x: auto` wrapper or switch them to stacked cards on narrow
screens.

**Done when:** `scrollWidth === clientWidth` on every route at 390px.

**Fixed in 0.124.14.** The three routes listed here no longer scroll sideways at 390px.
In the single-column Home layout (up to 1120px wide) the room cards hide their floating
tooltip bubble (`.room-hotspots .ui-tip::after`), so the cards stay inside the screen;
the review found the old phone-only rule still let the tips widen Home at 761px (799 vs
751) and 820px (826 vs 810). At 1121px the tooltips return and the page stays 1025px
wide. The
four Settings tables and the Pull History pull table now sit in a shared horizontal
scroll wrapper (`.table-scroll`, a focusable labelled region), so a wide table scrolls
inside its panel instead of widening the page. On a save copy at 390×844,
`main.scrollWidth === main.clientWidth` on all three routes (380px): Home went from
415 to 380, Settings from 399 to 380, and Pull History from 444 to 380. The pull table
(416px) scrolls inside its 323px wrapper; Settings' game pace table (370px) and save
backups table (329px) scroll inside 323px wrappers. The page stayed 390px wide on all
three routes and no console errors appeared. On desktop at 1440×900 no wrapper
overflowed and the tables stayed full width. A later check after the CSS move at 390, 761, 820 and 1121px confirmed the fix: Home measured 380/380, 751/751 and 810/810 with the room tooltips hidden, and 1025/1025 at 1121px with the tooltips shown.

---

### VIS-2 · [VISUAL] [P1] + [PERF] — Several pages render thousands of rows at once

**Where:** Pack Shop, Pull History, Marketplace, Inventory, Buylist.

**What I saw:**

| Page | Desktop scroll height | Mobile scroll height | Other |
|---|---:|---:|---|
| Pack Shop (`#/packs`) | 39,424px | 86,394px | 819 products, 8,917 DOM nodes, 822 images |
| Pull History | 15,914px | 30,202px | 400 rows |
| Marketplace | 9,330px | 23,460px | 74 images |
| Inventory | 5,328px | 20,362px | 95 stacks in one column on mobile |
| Buylist | 10,426px | — | 200 rows, 226 buttons |

**Why it matters:** Pack Shop alone puts 822 images and ~9k elements in the page; the
mobile page is 86k pixels tall. Scrolling and filtering feel heavy on a phone, and it is
hard to find a product again after scrolling.

**Suggested fix:** paginate or virtualize the shelf and lists, and/or collapse aisles
and use “show more”. On mobile, default Inventory to compact rows or a two-column mini
card, and cap Marketplace/Pull History with paging.

**Done when:** the initial page holds a bounded number of cards (for example 40–60) and
more load on request, without changing filters or stored data.

**Fixed in 0.124.15.** Each page now opens with a bounded slice and loads more on
request, with search, filters, sorting and stored data unchanged. On a save copy:
- Pack Shop opens with 8 products per aisle (48 across six aisles) and a “Show 8 more
  per aisle” button; headers show the visible count out of the aisle total. First paint
  dropped from 819 products, 8,917 DOM nodes and 822 images to 48 products, 1,059 nodes
  and 51 images; height fell from 39,424 to 4,176px on desktop and from 86,394 to
  7,838px at 390px. Show more loaded 96 products (16 per aisle) and an aisle filter reset
  the slice to its first 8.
- Pull History now pages 50 pulls at a time through the existing Previous/Next controls;
  the first page reads “1–50 of 3,160 pulls”, Next showed “51–100 of 3,160 pulls”, and
  height fell from 15,914 to 2,578px on desktop and from 30,202 to 4,753px at 390px.
- Marketplace opens with 40 quotes and a “Show 40 more quotes” button (“Showing 40 of 77
  quotes”); Show more reached all 77. It mounts 40 quote images at first instead of 74,
  and height fell from 9,330 to 5,498px on desktop and from 23,460 to 11,745px at 390px.
- Inventory only: on phones (up to 640px) it now defaults to compact one-line rows
  unless a density is already stored; other card grids keep their usual default. Only
  visible rows mount. At 390px the list was one 360px column inside the 380px main
  area, 15 rows mounted, no cell overflowed, and height fell from 20,362 to 14,288px.
  Desktop still opened on grouped stack cards.
- Buylist opens with 40 rows and a “Show 40 more” button (“Showing 40 of 200 cards”);
  Show more reached 80 rows, bucket selection still covered the full sheet, and height
  fell from 10,426 to 2,691px on desktop (buttons 226 to 64) and is 4,826px at 390px.
Search, filters, aisle, sort and shop changes reset the visible slice to its first page.
No console errors appeared, and every route stayed 390px wide at phone width.

---

### VIS-3 · [VISUAL] [P2] — The Buylist repeats every copy as its own row

**Where:** Market → Buylist → “Dump cards”.

**What I saw:** 200 individual rows, including dozens of identical copies (for example
many separate rows of “Kyurem NM · $132.76 → $93.60 · 71%”). The page becomes a stack of
the same line, and selecting many copies takes repeated clicks.

**Suggested fix:** group by card + condition, show quantity and a stepper, and allow
“sell all” or partial quantity. Keep the flat receipt total.

**Done when:** one stack is one row, and the total payout still matches the expanded
calculation.

**Fixed in 0.124.16.** Dump cards now groups offers that share the same card, printing,
condition and quote into one stack row, with a quantity badge, − / + stepper, an All
button and a checkbox that marks a partial pick. The receipt still sums the picked
inventory rows and the server sell call is unchanged. On a save copy the 200 offers
became 92 rows with 30 multi-copy stacks; the largest was Kyurem NM at 22 copies
($169.40 market / $119.43 cash each). Selecting 2 copies gave “Picked 2 cards”, $338.80
market and $238.86 cash — matching two single offers (2 × $169.40 and 2 × $119.43).
Cashing out those 2 copies raised cash from $443.62 to $682.48, showed “Sold 2 cards —
$238.86 cash.”, and left a 20-copy Kyurem row. Selecting All 22 showed $3,726.80 market
and $2,627.46 cash. The Everything bucket still picked all 200 cards, Show 40 more went
from 40 to 80 of 92 stacks, and at 390px main was 380/380 with 32px stepper buttons and
no sideways scroll. No console errors appeared.

---

### VIS-4 · [VISUAL] [P2] + [A11Y] — Page titles, labels and names disagree

**Where / what I saw:**
- No `<h1>` on `#/events/calendar`, `#/deals/local`, `#/deals/flea` or `#/deals/live`.
- `#/deals/bidbay` has the h1 “Bid, buy, and sell from anywhere.” while every other
  venue names itself.
- `#/tcg/events` and `#/tcg/tournament` both use the same h1 “TCG”; only the tab
  changes.
- Local Deals shows the eyebrow **“LocalDeals”** (no space) and “the old Kmart parking
  lot” starts lowercase under “FLEA GROUNDS”.
- Names collide: Business → **Card Shop** is the shop you own; Town → **Local Card
  Shop** opens the **Pack Shop**; Market also has **Pack Shop**. A player can easily
  open the wrong one.

**Suggested fix:** give every route one descriptive h1, make venue h1s match the tab
name, fix the “LocalDeals”/lowercase copy, and rename the owned-shop entry (for example
“Run Your Card Shop” or “My Card Shop”).

**Done when:** every route has one correct h1, and the three shop entries can be told
apart without opening them.

**Fixed in 0.124.17.** Every checked route now has one h1. On a save copy the Event
Calendar shows “Event Calendar”; Local Deals uses “Local Deals” with a space as its
heading; Flea Markets has a “Flea Markets” heading above the grounds and capitalizes
ground names (“The drive-in flea”, “The old Kmart parking lot”); Live Shopping shows
“Live Shopping” in its home view and keeps it in a room; BidBay uses “BidBay” instead
of the slogan, which moved into the first paragraph; and Pawn Shop uses “Pawn Shop”
while keeping The Gold Exchange as its counter name. The TCG heading follows the tab
(“TCG Battle”, “TCG Events”, “TCG Tournament”) and the breadcrumb matches; clicking
the three tabs and using browser Back kept both in agreement. Loading and locked
states keep a hidden heading as well. On a second copy at $600 cash and 13 sales,
unlocked #/shop showed one heading (“Open a Card Shop”) and Live Shopping showed one
“Live Shopping” heading on the room list and in a room. The event
calendar, flea, local deals and TCG pages at 390px measured document 390 and main
380 with no sideways scroll and no console errors. Locked views also show their
heading: at $443.62 cash the locked shop page reads “My Card Shop opens at $500.00
cash”, “$56.38 more unlocks My Card Shop” and $443.62/$500.00. Business, the Town
card, the breadcrumb and the lock page now call the owned shop “My Card Shop”; Town
keeps “Local Card Shop” and Market keeps “Pack Shop” for the Pack Shop. On a second
copy with 13 sales, Live Shopping unlocked and showed one “Live Shopping” heading in
both the room list and an entered room. No gameplay, gate, price or save data changed.

---

### VIS-5 · [VISUAL] [P2] — Emoji are still mixed into an icon-based interface

**Where:** Settings page header still shows the gear emoji (`⚙️`) while the rest of the
app uses the SVG icon set. Pull History and Home → Records show `👑` for best pull.
Activity feed and notifications still carry emoji in the server text: `🤝`, `🔨`, `💹`,
`📰`, `😳`, `🛒`, `🔔`.

**Suggested fix:** use the existing icon components for the Settings header and the
crown; move feed/notification icons into data (`kind`) and render the icon on the
client, or strip them from text.

**Done when:** a text scan of the main screens finds no decorative emoji outside card
names or user content.

**Fixed in 0.124.18.** The Settings header and loading state now use the shared settings
icon; Pull History and Home → Records use the crown icon for the best pull. Server
activity, notification and live-chat text is stripped of decorative emoji at the
source, and existing rows are cleaned on load and after a save restore; the feed and
bell take their icons from the entry type. Other decorative emoji on the main screens —
trophy icons, pack art fallbacks, the eye meter, the storage strip, the density
control, the Today panel label, trader avatars, live room chat, the PSA Special
service name and the What's New header — were replaced with icons or removed. On save copies the checked main routes, the notification panel, Home Records
and Activity, Settings and Pull History showed no decorative emoji in page text; the
390px checks kept document width at 390 with no console errors, and a second copy at
$600 cash and 13 sales also showed none in the unlocked shop page and an entered Live
Shopping room.

---

### VIS-6 · [VISUAL] [P2] — Trade notifications pile up after offers expire

**Where:** top-bar bell, Home → Offers & Mail, notification panel.

**What I saw:** **40 unread** notifications, almost all titled “New trade offer”, while
only **3 trade offers** were pending. Many entries say “expires if you sit on it” and
are hours old. The badge stays at 40 and the same offers fill the panel.

**Suggested fix:** expire or collapse notifications when the offer expires/is answered,
group repeats by trader, and give the panel a clear “mark all read” action.

**Done when:** the unread count reflects offers the player can still act on, or a
single grouped line per trader.

**Fixed in 0.124.19.** Trade notices are now generated from live pending incoming
offers, with one grouped line per trader (for example “2 trade offers from Luis
Okafor”) and removed when the offer is answered or expires. Old saves clear their
stacked trade notices on load and after a save restore; the bell, Home unread badge
and Mailbox show only live offers plus other notices. The shared header button now
reads “Mark all read (N)” and clears every unread notice in the bell and Mailbox. On
save copies the 199 old stacked trade rows were cleared, 4 pending offers across 2
traders showed 2 grouped lines, rejecting one offer rewrote that trader's line, and
after all offers expired only the delivery notice remained with 0 unread. On the UI
copy with 3 unread notices, the bell badge read 3 and Home showed 3 unread; clicking
“Mark all read (3)” cleared both badges right away and the Mailbox listed the same
notices.

---

## 4. Improvements and guardrails

### IMP-1 · [IMPROVEMENT] [P2] — Add a guard for very expensive low-return products

**Where:** Pack Shop. Dragon Vault Blister costs **$1,995.90** and has a typical (TYP)
return of **25.6%**; Double Crisis Blister costs **$1,715.52** and TYP is **9.2%**.
Both sit in the same shelf flow as $4 packs, and the save has repeated opens of each.

**Suggested fix:** require a confirmation for purchases over a threshold (for example
$250 or $500) that repeats price, TYP and the test result count. Consider an explicit
“low typical return” warning label.

**Done when:** a player cannot spend four figures on one low-TYP product with a single
click and no confirmation.

**Fixed in 0.124.20.** The Pack Shop now opens a confirmation dialog for any purchase of
$250 or more, from the shelf button, the till button or the Buy 10 sealed packs menu.
The dialog repeats the product, price and quantity total, the typical return (TYP) as a
share and in dollars, and the pack test count (300 simulated packs), and shows a Low
typical return warning when TYP is below 50%. Shelf items priced $250 or more with a
typical return below 50% show a LOW TYP badge. Product estimates now include `runs`
(300) so the confirmation reads the real test count. On a save copy with $12,000 cash,
Double Crisis Blister ($1,715.52, TYP 9%) showed the LOW TYP badge; opening the dialog
and cancelling left cash at $12,000, confirming bought one copy and lowered cash to
$10,284.48, quantity 2 showed “× 2 = $3,431.04” and $324.00 typical return, and a $6.63
Scarlet & Violet Booster Pack bought without a dialog. No console errors appeared.

---

### IMP-2 · [IMPROVEMENT] [P2] — Let locked views explain themselves

Deals already has a self-gated screen that says how to unlock it. Card Shop and Resale
Desk do not. Use the same pattern for all locked views (which also fixes BUG-4):
show the requirement, progress and next step instead of bouncing to Home.

**Done when:** opening a locked Card Shop, Resale Desk or any future gated view shows
its own requirements page, matching Deals.

**Fixed in 0.124.13.** Locked views now show their own requirements page instead of
bouncing to Home. This replaces the BUG-4 redirect for Card Shop and Resale Desk;
Deals keeps its own hub gate. `src/App.tsx` renders one shared gate for any locked
menu entry: Card Shop at $500 cash and Resale Desk at $400 cash show the gate title,
exact cash to the cent, how much is left, what the door needs and a progress bar, with
a Back to Home button. Direct links, menu links and Town cards open the page in place,
unknown routes still go Home with their message, and a locked view does not mount or
load its own data until it unlocks. On a locked save copy ($443.62 cash, no shop),
direct `#/shop`, the Town Card Shop card and the Business sub-nav all stayed on
`#/shop` and showed “Card Shop opens at $500.00 cash”, “You have $443.62 cash.
$56.38 more unlocks the Card Shop…”, requirement “Save $500 · lease $250 — $6/day
while stocked — fill a case and walk-ins buy.” and progress `$443.62/$500.00`. On a
second locked copy ($350 cash, no shop, no resale flag, no sales), direct `#/resale`
and the Town Resale Desk card showed “Resale Desk opens at $400.00 cash”, `$350.00/$400.00`
and “$50.00 more unlocks the Resale Desk”; the page made no `/api/resale` request, and
Deals still showed its own gate (“0 of 7 venues open”). On an unlocked copy ($600
cash), direct `#/shop` showed the Card Shop lease screen with no gate; at $443.62,
`#/resale` opened the desk screen directly. An unknown link still went Home, and the
fresh loads showed no console errors. Both gate pages were checked at 1440×900.

---

### IMP-3 · [IMPROVEMENT] [P3] — Check contrast across all 10 themes after the layout fixes

Midnight and Daylight look legible in the screenshots, but the audit only looked at
those two. Pay attention to small orange-on-pale chips in Daylight (for example the
“40 unread” pill) and 9–10px labels in the top bar. Run a contrast check as part of the
theme pass.

**Done when:** every theme passes normal-text contrast checks on its key labels, or any
exceptions are documented design choices.

**Follow-up result (Settings page at 1440×900):** all 10 swatches set `data-theme` and
persisted across reload. An automated text-contrast scan found no failures in Midnight,
Daylight, Ember, Tide, Forest, Nebula, Graphite and Frost; Sakura had 21 low-contrast
small labels (lowest 4.42:1, `rgb(154,106,128)` on white) and Parchment had 29 (lowest
4.31:1, `rgb(141,117,80)` on cream), mostly `faint small` labels and table headings
below 4.5:1. Other routes were not scanned in every theme, so the full pass is still open.

**Fixed in 0.124.29.** The full pass scanned 32 routes in all 10 themes at 1440×900 on a save copy, checking every visible text element against its effective background at 4.5:1 for normal text and 3:1 for large text. The scan found bright yellow accent text on pale panels in the four light themes (1.3–1.5:1), faint small labels below 4.5:1 in Daylight, Sakura, Frost and Parchment (lowest 3.6:1) and in Midnight/Tide (3.99/4.34:1), white button text on the old dark-theme danger button (4.01:1), the Home hot-spot count (2.2–2.8:1), Pack Shop NEW/OOP flags (2.4–2.9:1) and the Grading “Edge” label (4.30–4.49:1).

Theme accent text now uses a separate ink token (`--ds-accent-ink`, mapped to `--gold`) while accent fills stay bright; faint labels, light-theme semantic colours and button fills were darkened or lightened as needed; the hot-spot badge, Pack Shop flags and Grading “Edge” label received direct fixes. After the fixes, the same sweep reported zero failures on all 32 routes in all 10 themes. Horizontal overflow was checked on those 32 routes at 320px and 390px wide: page width equalled viewport width in all 64 checks, with no unclipped content outside the viewport. Limits: the sweep measures visible text on solid or alpha backgrounds, not text over photographs/gradients or dialog-only states, and the mobile check covers horizontal overflow only, not tap-target size.

---

### IMP-4 · [IMPROVEMENT] [P3] — Make the two day counts self-explanatory

Home shows **Day 489** in the header and **“Days played 21 · since Nov 8, 2026”** in the
ledger. They measure different things (game day-of-save vs. active days), which is easy
to read as a contradiction. Label them explicitly, for example “Game day 489” and
“21 active days”.

**Done when:** both numbers have a short label a new player can tell apart.

**Fixed in 0.124.30.** The top-bar day clock now reads “Game day” before the number (for example “GAME DAY 500”), matching the existing hover card and aria label. Home’s room chip and side-panel heading use “Game day 500” / “Today · Game day 500”. The ledger’s “Days played” tile is now “Active days” with the same count and “since …” note.

On a save copy at 1440×900, the top bar showed “GAME DAY 500”, the room chip showed “Game day 500”, the side-panel heading showed “TODAY · GAME DAY 500”, and the ledger tile showed “ACTIVE DAYS 22 since Nov 8, 2026”, with no “Days played” or bare “Day 500” label left on Home and no console errors. At 320px and 390px the HUD fit and the page had no horizontal overflow. Active days count distinct UTC dates with activity in the activity log; game days count the in-game clock, whose length is set in Settings → Game pace. Counts, calculation and save data are unchanged. The final-hour “Rolls in” state was not re-checked in the browser.

---

## 5. Findings from the follow-up pass

### ECO-6 · [ECONOMY] [P1] — Card-show profit adds the refunded deposit as income

**Where:** `server/services/shows.ts` (`showProfit()`).

**What I saw:** Hosted a Community Rec Center show: gate $35, table revenue $275, refund
$75, venue rent $150, deposit $75. Booking took $225 (rent + deposit). Resolution returned
the $75 deposit, so the true net from booking through resolution is +$160
(35 + 275 + 75 − 150 − 75). The API `recent[0].profit` reported **$235**, overstating
profit by $75. The function computes `gate + table + refund − rent − (refund ? 0 : deposit) − guestFees`,
so a returned deposit is added as income but the deposit paid at booking is never
subtracted.

**Why it matters:** Every show with a returned deposit reports $75–$500 more profit than
the cash actually gained, and any summary built on `profit` repeats the error.

**Suggested fix:** Always subtract the deposit, then add the refund only when returned:
`gate + table + refund − rent − deposit − guestFees`. Alternatively derive net from the
recorded booking and resolution cash flows.

**Done when:** recent show profit equals the cash delta from booking through resolution
for both a refunded and a forfeited deposit.

**Fixed in 0.124.21.** `showProfit()` now always subtracts the venue deposit and adds
back only the refund (`gate + table + refund − rent − deposit − guest fees`). On save
copies: a delivered Community Rec Center show ($35 gate, $300 table rent, $75 refund)
reported **$185** profit against a **$185** cash change from booking through resolution
(the old formula gave $260); a show that missed its floor ($60 gate) reported **-$165**
against **-$165**; and a cancelled Airport Hotel Ballroom booking ($450 rent, $200
deposit, $100 refund) reported **-$550** against **-$550**. Old saved rows recompute
from their stored figures, and booking charges, show-day cash and P&L entries are
unchanged.

---

### ECO-7 · [ECONOMY] [P2] — Ending a stream early keeps payment for unopened packs

**Where:** `server/services/streaming.ts` (`goLive`, `endStream`).

**What I saw:** Went live with 6× General Mills Let's Go, Kanto! Mini Pack at $3.29
($19.74 charged; cash $570.29 → $550.55). Ripped 1 pack, then ended the stream. The
`streams` row stored `packs_opened=1`, `packs_planned=6`, `status='ended'`. No refund was
issued, and `sealed_inventory` had no `gm-letsgo-mini` row. The 5 unopened packs
($16.45) vanished. `endStream()` has a guard only for sold case-break spots, not for
normal stream packs.

**Why it matters:** A player can lose most of a stream's cost by ending early, and
starting/ending repeatedly burns cash with nothing to show for it.

**Suggested fix:** On end, refund unopened packs, return them to sealed stock, or require
an explicit confirmation that remaining packs are forfeited.

**Done when:** ending early reconciles payment with packs opened, returned or refunded.

**Fixed in 0.124.22.** `goLive()` now records what it charged (`streams.cost_paid`), and
`endStream()` refunds the unopened share of that cost to cash when a normal stream wraps
early. Break streams are unchanged (their packs are paid for when the break opens), and
old live rows derive their cost from the stored price and the product's packs per box.
The result carries `unopenedPacks` and `refund`, the end screen shows the refund line,
and the End stream button says how many packs will be refunded. On save copies: 6 General
Mills Let's Go, Kanto! mini packs at $7.96 each ($47.76 for 6 packs), 1 ripped and 5
unopened, refunded **$39.80** (cash $968.69 → $1,012.48 including $3.99 tips); a 3×2-pack
tin stream ($71.01, 6 packs) with 2 ripped refunded **$47.34** for 4 unopened; a full
stream refunded **$0**; an old live row with no stored cost refunded **$16.45** for 5 of 6
packs; and a second end call was refused with no extra refund. The activity line includes
the refund, and the browser end screen showed “Unopened packs refunded — 5 packs went
back to cash · $39.80”.

---

### BUG-8 · [BUG] [P2] — Grading totals show −1 slabs held and “no results back yet”

**Where:** `src/views/Grading.tsx` (hero totals, lines ~126, 157 and 173); grading stats
from the server.

**What I saw:** On `#/grading`: **NET $42.38** with subtext “no results back yet”,
**REALIZED $42.38 · 1 slabs sold**, and **HELD $0.00 · -1 slabs on the shelf**. The view
computes `held = (totals.returned ?? 0) - (totals.soldCount ?? 0)` without clamping, so
one sold slab with `returned = 0` gives −1. `gemRate` is null despite a sold slab, which
produces the contradictory “no results back yet”.

**Why it matters:** Negative physical counts and a “no results” line next to a realized
sale look broken and hide whether the result was a gem or a miss.

**Suggested fix:** Define `returned` and `held` consistently, clamp `held` at 0, and
compute the gem rate from available results (or show “no results back yet” only when no
results exist).

**Done when:** a save with one sold slab shows 0 held slabs and either a gem rate or an
accurate empty-state line.

**Fixed in 0.124.23.** `gradingStats()` now counts every inventory row with a grade in
submitted/returned (even with no service or fee recorded), returns a separate `heldCount`
for graded slabs still in the collection or listed, and the service rollups use the same
filter. The Grading view shows `heldCount` instead of `returned − soldCount`, and the hero
only says “no results back yet” when nothing was sold; a sold slab with no grade on file
reads “N slabs sold · no grade on file”. On save copies with one sold PSA 9 slab: totals
read returned 1, gems 0, gem rate 0%, held 0, sold 1, submitted 1, spent $0.00; browser
showed “gem rate 0%”, “0 slabs on the shelf” and “1 slab sold”, and the service row read
“1 submitted · 1 sold · 0% gem (0/1)”. Adding one held PSA 10 slab (PSA, $25 fee) gave
held 1, returned 2, gems 1, gem rate 50%, with its unrealized value; the PSA row read
“1 submitted · 0 sold · 100% gem (1/1)”. Clearing the sold row's grade showed “1 slab
sold · no grade on file” and held 0. No console errors appeared.

---

### BUG-9 · [BUG] [P2] — Casual AI stalled for 42 turns with zero attacks

**Where:** TCG AI step for casual duels (observed vs Dhelmise AI with the loaner deck).

**What I saw:** A 42-turn casual duel with the starter loaner ended by opponent deck-out
with no knockouts. Over 21 opponent turns the AI passed 20 times, attacked 0 times,
attached 3 Energy, evolved 2 Pokémon, played 3 Basics and used 15 Trainer/effect lines.
The player made two attacks with Sandile/Riolu, both for 0 damage because Latias ex
resists. In a separate tournament duel, Rookie AI attacked and won by turn 6, so the
stall is matchup- or deck-specific rather than every AI battle.

**Why it matters:** The casual duel is the first TCG experience for many players, and a
42-turn no-attack game teaches nothing about the battle system.

**Suggested fix:** Trace the AI's energy attachment and attack choice against Pokémon
with resistance/ex immunity; verify it can find a legal attack or retreat plan. Add a
regression check that runs the loaner against each casual opponent and reports max turns
and attack count.

**Done when:** casual AI attacks regularly and a loaner duel ends by knockouts in a
normal number of turns (or a documented, intentional stall case).

**Fixed in 0.124.24.** `chooseAiAction` now values Energy by the types it really
provides for the holder through `energyUnitsFor` (Telepathic Psychic Energy counts
as Psychic, Legacy Energy as every type, and Ignition Energy as three Energy of any
type on an Evolution Pokémon), and it no longer puts Energy on a target whose attacks
cannot use it. When the Active Pokémon cannot attack or leave the Active Spot and
will not be Knocked Out next turn, Bench targets are de-prioritized so Energy is not
stranded there; Energy that pays a Retreat cost is still allowed. Ignition Energy is
held until it can pay an attack that turn and, from the Bench, until the Active can be
switched. The AI no longer discards Energy for card costs when another card is
available, and deck searches prefer a Basic that completes an evolution line in hand.
The engine and AI now support Explorer's Guidance and Prime Catcher.

`tmp/check-bug9.ts` runs the Starter Loaner Deck against every casual opponent and
reports max turns and attack counts. On a save copy with five seeds per opponent (135
duels), every duel finished and every opponent attacked on average; 2 of 135 seeds
were rare deck bricks with 0 attacks (one Talonflame Dusknoir seed with only 4 Ignition
Energy and one Munkidori/Yveltal seed). Dhelmise (`limitless-32045`) went from 27.3
average turns with one 0-attack duel in 40 before the fix to 20.1 average turns with
0 0-attack duels in 40 after; over five seeds its games ran 10–16 turns with 2–5
attacks. `limitless-32077` (Talonflame Dusknoir AI) is the documented long deck (only
4 Ignition Energy, discarded each turn); it can reach the 80-turn check limit while
still attacking.

---

### BUG-10 · [BUG] [P2] — Resale partial lot charges less and delivers fewer cards with no warning

**Where:** `server/services/resale.ts` (`buyDeal`), Resale Desk UI.

**What I saw:** At `#/resale` with storage at 209/200, an 11-card lot from Marcus T. showed
a **Buy $8.12** button. Clicking it bought only 1 of 11 cards and charged **$0.74**. The
activity line read “Bought 1 of 11 cards from Marcus T. for 0.74 — 10 stayed with the
seller, no shelf room.” There was no pre-purchase warning that only 1 copy fit. The one
card then sold for $0.46 (loss $0.28).

**Why it matters:** The displayed price does not match the charge, and a player can
believe they bought a full lot while most of it stayed with the seller.

**Suggested fix:** Before confirming, show how many cards the shelf can admit and the
actual charge, or disable the button until room exists. Use `fmtUsd` and correct
singular/plural copy in the activity line.

**Done when:** a partial lot states admitted count and actual cost before purchase, and the button price matches the charge.

**Fixed in 0.124.25.** `inbox()` and `inspectDeal()` now return how many cards of each lot fit, how many stay with the seller, the actual charge and the shelf counts, using a non-mutating `vault.roomPlan()` that mirrors `makeRoomFor()`. `buyDeal()` checks cash against that real charge, charges the exact ask for a full lot and the rounded share of the ask for a partial lot, records the amount paid on the deal so the statement counts real capital deployed, and splits the cost basis across the admitted cards. The Resale Desk note warns when only part of a lot fits, opens a confirmation dialog with the admitted count, cards left with the seller and actual charge, shows the actual charge on the Buy button, and disables the button when no card fits. The activity line and purchase toast now use `$` amounts and correct singular/plural wording.

On save copies, `tmp/check-bug10.ts` passes 37 checks: with overflow policy `refuse` at 199/200, an 11-card Marcus T. lot at $8.12 previewed 1 admitted card and a $0.74 charge, charged $0.74, added $0.74 to capital deployed and wrote “Bought 1 of 11 cards from Marcus T. for $0.74 — 10 stayed with the seller, no shelf room.” At 200/200 the preview showed 0 admitted and $0, buying was refused and nothing changed. A full 11-card lot at 180/200 charged the exact $8.12 ask; a single-card lot wrote “Bought 1 card from Priya S. for $3.00 (est. $6.00 value).”; a scrap-policy copy at 210/200 previewed and bought 1 of 11 for $0.74 and returned to 200 cards; and a full 24-card scrap-policy lot charged its exact $34.82 ask.

---

### BUG-11 · [BUG] [P3] — Settings says “Last automatic snapshot: Invalid Date (game day)”

**Where:** `src/views/Settings.tsx` line ~636; meta `saves:lastBackupDay` stores a game-day
key such as `2026-12-19-20`.

**What I saw:** After taking a snapshot, Settings → Save backups read “Last automatic
snapshot: **Invalid Date** (game day)”. The backup itself was created correctly
(48,008 KB).

**Suggested fix:** Format the day key explicitly or label it as a game-day key instead of
passing it to `fmtDate`.

**Done when:** the automatic-snapshot line shows a valid date or a readable game-day
label.

**Fixed in 0.124.26.** `fmtGameDayKey` in `src/format.ts` now formats the game-day key
explicitly instead of passing it to `fmtDate`: a plain date shows the date, `-am`/`-pm`
shows 12:00 AM or 12:00 PM UTC, and `-HH` shows that hour UTC. Settings uses it for both
the automatic-snapshot line and the game-pace table row. Invalid keys show their stored
text instead of a guessed date, so “Invalid Date” cannot come back.

On a save copy, `tmp/check-bug11.ts` passes 29 checks across 2-hour, 12-hour, 24-hour and
invalid keys; the live save key `2026-12-20-18` reads “Dec 20, 2026 · 6:00 PM UTC”. In the
Settings page on a save copy, the Save backups line read “Last automatic snapshot: Dec 20,
2026 · 6:00 PM UTC (game day)” with no “Invalid Date”.

---

### VIS-7 · [VISUAL] [P3] — Copy slips from the follow-up flows

**Where:** `src/tcg-log.ts` line ~76 (`${who}'s`), convention table, Resale Desk activity,
shop sales log.

**What I saw:**
- Battle log: “**You's** Sandile used Ram for 0 damage. Resistance applied.” (“You”
  needs “Your”).
- Convention table: “1 **units** out” for a single card.
- Resale Desk activity: “for **0.74**” without a `$` sign.
- Inventory sales log and shop-sale activity: “Profit **$-0.28**” and “**$-0.01**” — the
  same negative-currency formatting bug as BUG-1.

**Suggested fix:** Use “Your” in the battle log, `unit` when the count is 1, and `fmtUsd`
for all activity/sales amounts.

**Done when:** these lines read grammatically and all money values use `fmtUsd`.

**Fixed in 0.124.27.** `src/tcg-log.ts` now keeps a `whose` form ("Your" for the player, "Name's" for the opponent) and uses it for every possessive line: abilities, Stadium, attacks, Ability damage/heal, energy effects and turn-ending abilities. The convention table header shows `unit` when `unitsOnTable` is 1 and `units` otherwise. Resale Desk's haggle reply and instant-sale activity, and the shop's sale-activity and closing lines, now use `fmtUsd` or a signed helper so negative money reads `-$0.01`, not `$-0.01`. The Inventory sales log already uses `fmtUsd`.

On save copies, `tmp/check-vis7.ts` passes 45 checks: 16 battle-log cases covered every possessive line with no “You's”; a resale loss sale wrote “Loss $…” and a profit sale wrote “Profit $6.23”; a shop sale at a loss wrote “Shop sale: Tranquill → Kyle for $0.51 (-$9.49 vs cost — word of mouth building)” and closing the shop wrote “(-$9.49 net of goods)”. The Inventory Sales log on a save copy showed negative rows as “-$0.20” and “-$0.68”, and the Convention page showed “1 unit out” for one card on the table.

---

### IMP-5 · [IMPROVEMENT] [P3] — Authentication tab disappears when the lab is empty

**Where:** `src/views/Inventory.tsx` line ~1295: the tab renders only when
`tickets.length > 0 || fakes.length > 0 || stats.burned`.

**What I saw:** Raw cards showed no Authentication tab. After submitting Mega Rayquaza ex
the tab appeared (“Authentication 1”). After the genuine verdict and Close, the ticket
cleared and the tab disappeared again, taking the toolkit and stats with it. A new player
without a ticket cannot browse the toolkit or history from the tab before submitting a
card.

**Suggested fix:** Keep the tab visible once authentication is available (or once tools/history
exist), using the existing “Nothing at the lab” empty state.

**Done when:** the tab is reachable before the first submission and after a verdict.

**Fixed in 0.124.28.** `src/views/Inventory.tsx` now renders the Authentication tab whenever the authentication section has loaded, without requiring a ticket, a confirmed fake or a burn. With an empty lab, the existing “In the lab” section shows “Nothing at the lab” and the toolkit remains available to browse.

On save copies, an empty-lab copy (no tickets, no fakes, no authentication history) showed the Authentication tab on Inventory with no count; opening it showed “Nothing at the lab” and the toolkit with the $40 and $60 tools. A second copy with one arrived genuine ticket for Tranquill showed the “GENUINE” verdict modal; after Close, the tab was still present, and opening it showed “Nothing at the lab” with the owned tools marked “in kit”. Both pages had no browser console errors.

---

### Final walk-through — [VERIFICATION] — Re-check all routes after Phases A–C

**Done in 0.124.31.** Opened the 31 main screens and all seven Deals venues (`#/deals/pawn` through `#/deals/live`) on a save copy at 1440×900 and at 390×844, plus the Base set sheet (`#/set/base1`), the card inspection sheet on that set and the card-detail dialog from Home. Checked each route’s heading and page text, broken images, console and page errors, and page width.

- Every route loaded a heading and content with no “undefined”, “NaN”, “Invalid Date”, “$-” money format or “You's” text. No broken images appeared.
- At 390×844 the page width matched the screen width on every route, and the main pane did not scroll sideways.
- On the exact copy (cash $443.62, 11 sales), My Card Shop showed its locked explanation (“My Card Shop opens at $500.00 cash”), Live Shopping showed 11/12 sales, and Resale Desk was already open. On a second copy with cash set to $2,000 and 12 sales, Shop showed “Open a Card Shop” lease options, Live Shopping showed “7 of 7 venues open” with Top sellers and Recent shows, and Resale Desk showed its inbox and shelf.
- The Base set sheet loaded, the Alakazam inspection sheet opened and closed, and the Mewtwo ★ card-detail dialog opened from Home Market, loaded its image and closed.
- No page errors or unhandled rejections appeared while pages were open. One console message was `ERR_CONNECTION_REFUSED` while the test server was stopped to prepare the second copy; it was not a page error.
- Limits: this was a light walk-through of pages and sheets. Full buying, selling, duels, tournaments and streams were not repeated; those flows were checked in their own audit items. Prices, rules, counts and save data were unchanged.

---

## Suggested order (use as the roadmap)

### Phase A — Protect the economy (P0, do first)

- [x] **ECO-1** Slow regime drift to a per-game-day move; test band limits. (Fixed in 0.124.1.)
- [x] **ECO-2** Reprice or cap every positive-return pack; add an automated shelf EV
  check. (Fixed in 0.124.2.)
- [x] **ECO-3** Stop logging opening cost as cash; repair backfilled net-worth rows.
  (Fixed in 0.124.3.)

### Phase B — Fix the high-impact numbers and links (P1)

- [x] **ECO-4** Portfolio headline uses return on cost; split holding costs from income.
  (Fixed in 0.124.4.)
- [x] **ECO-5** Separate market move from return on cost basis; relabel gainers.
  (Fixed in 0.124.5.)
- [x] **BUG-1** Fix negative currency in `fmtUsd`. (Fixed in 0.124.6.)
- [x] **BUG-2** Use one price resolver on list and card sheet. (Fixed in 0.124.7.)
- [x] **BUG-3** Show the real pull total and add paging. (Fixed in 0.124.8.)
- [x] **BUG-4** Redirect locked deep links to Home with the lock reason. (Fixed in 0.124.9.)
- [x] **IMP-2** Let locked Card Shop and Resale Desk explain themselves on their own page. (Fixed in 0.124.13.)
- [x] **VIS-1** Remove mobile horizontal overflow on Home, Settings and Pull History. (Fixed in 0.124.14.)
- [x] **VIS-2** Paginate or virtualize Pack Shop, Pull History, Marketplace and Buylist; add a
  compact mobile Inventory view. (Fixed in 0.124.15.)

### Phase C — Clear the medium items (P2)

- [x] **BUG-5** Make the weekly digest find real movers and fix its copy. (Fixed in 0.124.10.)
- [x] **BUG-6** Show real price change on Home Market watch. (Fixed in 0.124.11.)
- [x] **BUG-7** Remove the duplicated pack count from activity wording. (Fixed in 0.124.12.)
- [x] **VIS-3** Group identical Buylist copies into quantity rows. (Fixed in 0.124.16.)
- [x] **VIS-4** Add/fix h1s, heading names and the “Card Shop” naming clash. (Fixed in 0.124.17.)
- [x] **VIS-5** Finish emoji cleanup (Settings, crowns, activity, notifications). (Fixed in 0.124.18.)
- [x] **VIS-6** Group or expire trade-offer notifications. (Fixed in 0.124.19.)
- [x] **IMP-1** Add a high-price confirmation to Pack Shop purchases. (Fixed in 0.124.20.)
- [x] **ECO-6** Stop adding refunded show deposits twice. (Fixed in 0.124.21.)
- [x] **ECO-7** Refund or return unripped stream packs on early end. (Fixed in 0.124.22.)
- [x] **BUG-8** Clamp grading held slabs and fix the empty-verdict copy. (Fixed in 0.124.23.)
- [x] **BUG-9** Fix casual AI stalling / zero-attack duels. (Fixed in 0.124.24.)
- [x] **BUG-10** Warn or reprice Resale partial lots. (Fixed in 0.124.25.)

### Phase D — Polish and verify (P3)

- [x] **IMP-3** Theme-by-theme contrast pass and mobile check at 320px/390px. (Fixed in 0.124.29.)
- [x] **IMP-4** Clarify “Game day” vs “active days”. (Fixed in 0.124.30.)
- [x] **BUG-11** Fix the “Invalid Date” automatic-snapshot label. (Fixed in 0.124.26.)
- [x] **VIS-7** Fix “You's”, “1 units out” and missing `$` in activity copy. (Fixed in 0.124.27.)
- [x] **IMP-5** Keep the Authentication tab reachable. (Fixed in 0.124.28.)
- [x] Re-run a light walk-through on all routes after Phases A–C and keep this file
  updated. (Done in 0.124.31.)

---

## Quick wins (small edits, clear payoff)

1. Fix `fmtUsd` for negatives (**BUG-1**).
2. ~~Stop appending a second pack count in the activity text (**BUG-7**).~~ Fixed in 0.124.12.
3. Fix the “LocalDeals”/lowercase copy and missing headings (**VIS-4**).
4. ~~Redirect locked deep links instead of showing Home under `#/shop` (**BUG-4**).~~ Fixed in 0.124.9.
5. ~~Change Pull History’s “400 of 400” to a real total or “latest 400” (**BUG-3**).~~ Fixed in 0.124.8.
6. Clear the Settings header emoji and crown emoji for consistency (**VIS-5**).
7. ~~Always subtract the show deposit in `showProfit` (**ECO-6**).~~ Fixed in 0.124.21.
8. ~~Fix “You's” → “Your” and the “Invalid Date” snapshot label (**VIS-7**, **BUG-11**).~~ Fixed in 0.124.27.
9. ~~Refund or return unripped stream packs when a stream ends early (**ECO-7**).~~ Fixed in 0.124.22.
10. ~~Clamp negative held-slab counts on the Grading hero (**BUG-8**).~~ Fixed in 0.124.23.
