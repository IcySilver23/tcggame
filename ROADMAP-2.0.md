# TCG Life → 2.0

**Goal: a collection that is actually the whole hobby, a UI that stops feeling like a
dashboard, and a reason to open a pack that isn't the spread.**

`ROADMAP-1.0.md` is about the venues we already built: same-shaped screens, shallow
decisions, too much text. This document is about the three things that weren't in the
game at all yet — the promo shelf, a battle, and Pokémon itself — plus the finish pass
that has to happen after them. Where the two overlap (the UI work), 1.0's venue-by-venue
notes stay the spec and this file only adds the parts that are missing.

**Written 2026-11-26 at 0.94.37.** Every number from that date was measured against that
save; numbers changed by later work are restated where they are used.

**Scope, revised 2026-12-17 by the owner:**

1. **The catalogue is English only. Japan is not planned.** No Japanese sets and no
   Japanese promo set are imported. The Simplified Chinese line was removed in 0.95.0,
   and the Japanese phase (Phase 2) was dropped on 2026-12-17. `reports/jp-source-of-record.md`
   is kept as a record of what was measured, not as a plan.
2. **Promos are their own sets, earned and not pulled.** The English promo sets are the
   promo programmes' own catalogue, and their cards are obtained through products,
   gameplay or events — never by pulling a promo out of an ordinary booster pack on the
   shop shelf. Phase 3 is the acquisition model that makes this real.

---

## 1. Where the catalogue actually stands

| | Now |
|---|---|
| Sets | **194** — 1999-01-09 (Base) to 2026-11-06 (Delta Reign) |
| Cards | **23,491** |
| Languages | **English only** — the Simplified Chinese line was removed in 0.95.0 |
| English promo sets | **33 sets, 1,742 cards** (2026-12-17) — 10 Black Star sets 1,393 · POP Series 1–9 153 · Dragon Vault 21 · Best of Game 9 · McDonald's Collections 2011–2024 166 |
| Japanese sets | **not planned** — dropped 2026-12-17 |
| Sealed products | 149 special · 146 booster · 140 display · 139 ETB · 39 bundle · 3 pack |
| Attack data | **none** — the `cards` table carries name, types, HP, subtype, rarity, artist, dex and art, and no move, ability, weakness or retreat |
| Foil resolution | `printing-db.ts` catalogues **`en` only**; a non-English card makes no paper claim |

Two consequences shaped the plan, and one is now fixed:

1. **Language and region are columns.** The 0.1 work added `sets.language` and
   `sets.region`, so an English-only catalogue states that instead of implying it. It
   stays ready for any future line, but no regional line is planned.
2. **Nothing in the game knew how a card was obtained.** SVP 202 existed as a set, and
   no row anywhere said "Elite Trainer Box", "movie pre-order", "Play! Pokémon prize
   pack", "Toys R Us stamp". The acquisition table built in 0.4 now carries 2,285 route
   rows over 1,765 cards (2026-12-17); how players can reach those cards is Phase 3's
   question.

---

## 2. What each request needs, mechanically

| The ask | It is really | Prerequisite |
|---|---|---|
| Regional lines (Chinese or Japanese) | **not planned** | closed by the scope rule above |
| Event-only promos | an acquisition model plus a distribution surface | promo schema (0.4) + Events hub |
| All English promos and how you got them | the acquisition model at scale, plus stamped printings as variants | inventory variants (already exist), per-card evidence |
| UI: fluid, uncluttered, Pokémon | one shared surface kit and a hard nav cut | none — it can start any time |
| Card battling | a rules engine plus the combat data this catalogue does not hold | attack/ability data, deck legality |
| Slim everything down | a cut list with a number behind it | the UI kit, so cuts don't just move code |

---

## 3. Phase 0 — Foundations

Nothing in phases 1–3 works twice without these. Small, unglamorous, and they are what
keeps 2.0 from becoming sixteen more JSON files with a naming convention.

**0.1 Language and region on sets and cards.** Add `sets.language` (`en`, `zh-CN`, `ja`,
`ko`…) and `sets.region`, backfill from the existing data, and expose it in `/api/sets`
and the binder. A card's language is its set's language, with a per-card override for
printings that differ inside one set, if a future line ever needs one.
*Done when:* a line can be filtered as a line rather than matched on a series string,
and the old rows still resolve.

**Built in 0.94.38.** `sets.language` and `sets.region` exist (schema + try/catch
migration), `localcatalog.backfillSetRegions()` reads the line back out of the series
once and never overwrites a stated value, `/api/sets?language=` filters, and the gallery
has a language chip row plus a badge on any set English never printed. Measured: 178
`en` / 16 `zh-CN` at the time (the 16 were removed with the Chinese line in 0.95.0), probe
`tmp/check-set-language.ts` (11 checks). Per-card art overrides are not needed while the
catalogue is English-only.

**0.2 One release pipeline, many lines.** `regional-releases.json` + `applyRegionalReleases`
already prove the shape: sets, cards, products, `ladderPacks`, one revision string that
gates re-application. Generalise it to a `line` field and a directory of release files
(`server/catalog/releases/*.json`), each with its own revision marker, so a regional line
and a promo wave can land independently and re-apply independently.
*Done when:* a save that already applied one line can take a new line without
re-walking the others, and `check:release` audits every file in the directory.

**Built in 0.94.40.** `server/catalog/releases/{en,zh-cn}.json`, each stating its own `line`,
`label`, revision and (for the two that existed) legacy marker; `server/catalog/releases/index.ts`
is the registry, with static imports because the packaged build is CJS inside a Node single
executable where a runtime readdir is not available. `applyReleaseLines()` walks it, pack odds
read ladders through `allLadderPacks()` instead of importing the Chinese file, and old
`catalog:localReleases` / `catalog:regionalReleases` keys are copied onto the new per-line
markers instead of re-applying. `npm run check:release` audits every file and proves the
independence claim by clearing one marker at a time; it is the gate's 10th step. What it
proved at the time was a save taking a *cleared* line without re-walking the others, because
no second line file existed — a stand-in for the case, not the case. 0.94.41 replaced it
with a synthetic third line, registered for that run only, which is the real shape.

**0.3 A source registry per release file.** Every release row already carries a note
saying what is modelled. Promote that to data: `{ url, fetched, proves }` per claim, in
the file itself, so the catalogue can answer "why is this here?" without a paragraph of
prose. `scripts/check-sources.sh` fails when a seeded card, price or product has no
source row.
*Done when:* the six Chinese sets read their 21 scans and their odds model from that
registry instead of a free-text note.

**Built in 0.94.41.** Both release files carry `sources: [{ id, kind, url, fetched, proves }]`
plus `cardSources`; sets, cards and products cite ids, and a card resolves its own claims, its
set's and the line-wide ones, so the price anchor and the art policy are stated once instead
of on 2,590 rows. The Chinese line's 21 China-only drawings each cite their own scan (19
through the Wayback Machine, 2 from the KrystalKollektz card lists that captured the prints
Bulbapedia never did), every set that publishes a ladder cites the table it was priced from,
and the 44 claims split 35 linked to 9 that say plainly no link was kept. `kind: 'internal'`
is that "no link" bucket, so a page, list, scan or image cannot be left as a page-shaped hole.
`npm run check:sources` (behind `scripts/check-sources.sh`) is the gate's 11th step and fails
on a seeded set, card or product with no source, a citation naming a claim the file does not
carry, and a claim no row rests on; it reads the JSON only, so it costs nothing.

**The emitters carry it (0.94.41).** A registry in a generated file is only as good
as the next regeneration: six scripts write these files, three of them build the whole
object, and the first round-trip attempt lost every claim on five of the seven passes.
They now write through `tmp/release-file.mjs`, which keeps `sources`, `cardSources`,
`line`, `label` and the pre-registry `marker` when an emitter does not set them, gives a
rebuilt row back the citations its id had, and owns the file's shape (indent 1 — Collection
151 used to write indent 2). Two passes that rebuilt the whole file now keep the rows they
do not own, so the order the passes run in no longer matters. `npm run check:emitters` runs
all seven emitters for real with `RELEASE_OUT` pointed at a scratch copy, asserts the copy
has the same sets, cards and products by id and the same registry claim for claim, then runs
`check:sources` against the copy — and asserts the shipped file was not touched. It is the
gate's 12th step wherever a dev save exists, because it needs a catalogue to anchor prices
against.
*Still open:* the registry covers what a release file seeds — the 23,231 cards the API sync
writes keep their provenance in the sync's `retrieved_at`, not here — and the free-text note
stays, because it carries the reasoning (why a figure is an upper bound, what a source does
not print) that a row of claims is the wrong shape for.

**0.4 The acquisition schema.** A `card_acquisition` table:

```
card_id · printing (plain/stamped/variant) · route · place · country · window_start · window_end · condition · source
```

with `route` an enum of the ways a card actually reached a hand — `booster`, `etb`,
`bundle`, `display`, `blister`, `promo-pack`, `league`, `prerelease`, `tournament`,
`store-stamp`, `movie`, `magazine`, `redemption-code`, `mail-in`, `gift-with-purchase`.
A row is a claim, and like every other claim in this build it needs a source or it stays
out. This table is what Phase 3 is built on and what the UI later shows as "how you got
this one".
*Done when:* the two seeded SVP cards can be described by a row instead of a comment,
and the binder can show the route on a card.

**Built in 0.94.39.** Table, 14-route closed list, `services/acquisitions.ts` with a
refusing writer (`registerAcquisition` throws on an unknown route or a blank source and
writes nothing for a card the catalogue lacks), indexed reader, `/api/cards/:id` carries
the rows with their labels, and the card sheet shows them. Seeded 38 rows, all sourced:
every Elite Trainer Box promo `sealed-evidence.ts` names — 19 promos across 16 boxes, the
two seeded SVP cards among them — as `etb`, and the 19 Sequin Holofoil prints as
`gift-with-purchase`. The box name is built from the set's own name, so no second list can
drift. Probe `tmp/check-acquisition.ts` (37 checks). `promo-pack` is the one route in the list above
that did not survive: no source describes a promo the way that word implies, so it was
dropped rather than left as a tempting catch-all.

---

## 4. Phase 1 — The Chinese line, finished

**Closed:** the Simplified Chinese line was removed in 0.95.0. This phase is history;
nothing here is planned.

**1.1 Rest of the mainland catalogue.** The Chinese release schedule is not something
this repo has measured — no crawl of the publisher's own set index exists yet, so
"how many mainland sets are there" is an open question, not a known number. Start by
crawling the set index (one page, one snapshot per set), then apply the same bar the six
sets met: a card list, a printed rarity, a wrapper spec, and art the build is allowed to
show.
*Done when:* the mainland line has a set index with counts, and every set is either in
the catalogue or recorded as refused with a reason.

**The bar, decided 2026-12-03 and answered the same day: none of the 11 carries one.**
Each row's own page was read for an exclusive-card statement, then its printed list was
compared name for name with the English catalogue. Five of the pages say outright that
their cards are "sourced from ... Japanese sets" — Storming Emergence, Shining Synergy,
Dynamax Clash and Primordial Arts name the Japanese range, and Polychromatic Gathering
states the catch-up sentence without a list. 1,903 of the 2,881 list rows were read
— every row of the six 強化包, and 212/627, 194/579, 415/416, 363/363 and 184/361 of the
five mains — and every flagged name resolved: 82 are English cards whose printed suffix
(-GX, V, a type, a ◇) the Chinese list draws as an icon, two are English prints written
with the character in brackets (Boss's Orders [Giovanni], Professor's Research [Professor
Magnolia]), and seven were opened on their own pages — Fairy Charm L is the English
Unbroken Bonds card, Rainbow Flower is Japanese SM-P 388/SM-P, Chefairy is Clefairy first
printed in Japanese Rebellion Crash, Heat R / Speed L / Horror P Energy are Japanese
Rebellion Crash, Shiny Star V and VMAX Climax prints, and Aromatic G / Coating M Energy
were each "included in the Vivid Voltage expansion". The absence of an "Exclusive cards" section is a weak signal on its own:
CS5a and CS5b, whose 21 redrawn Pokémon GO cards *are* exclusive, carry no such section
either — so the page statements, not the missing section, are the evidence. Each row now
carries `exclusive` — the answer, the date, the rows it was measured on and the gap
resolved — and no import is planned for any of them.

They stay `open` rather than `refused`, because refused in this index means the product
is not a set the catalogue can hold (a randomised deck, a list with no rarity column).
These could be held; the rule is a scope decision, not a shape failure.

**Built in 0.94.41 (index and audit) and 0.94.42 (first import).** There is no publisher
index to crawl: the card query lives in the 宝可梦卡牌会员 WeChat mini-program, which has no
page. `server/catalog/mainland-index.json` is therefore Bulbapedia's "Pokémon in mainland
China" page — its six region-exclusive tables — plus the four sets the catalogue already
holds that those tables predate or omit (Collection 151, Black Bolt, White Flare, Gem Pack
Vol. 7), each set's card count read from its own page's infobox on 2026-11-29. Measured
when the index landed: **50 published sets and products, 8,510 published cards, 2,590 in
the catalogue — 30.4%**; after the first import, **2,876 — 33.8%**.
The index needed **three** statuses, not the two this phase imagined: **26** rows are in the
catalogue, **13 are refused** because the product is not a set this catalogue can hold (five
randomised starter decks, five deck kits whose lists print no rarity, three theme packs
with no rarity column), and **11 are open**. Open is not a queue: all eleven are declined by
the exclusives rule above, so each row says the rule declines it and names no import it is
waiting for. Recording them as refused would still have been the lie — they are sets this
catalogue could hold — but nothing is planned against them. Two counts are stated rather than
smoothed: Marine Shadow's infobox leaves its card-count field blank (341 is its two
lists, which is what the catalogue holds), and Black Bolt and White Flare are one card
short each of the published 172/173 because Victini's unsupported print is dropped, as
their release note already said. Ten rows print no count at all: every starter deck and
Happy Set, whose pages give a deck's own numbering and no set size.
`npm run check:mainland` is the gate's 13th step. It audits the claims, resolves every
citation (the release file still owns the claims for the sets it builds, so a page is
stated once in the repo), requires each status to say its own thing, checks the coverage
both ways — every catalogue set in the index, the index's counts equal to the release
file's 2,876 cards — and pins the perimeter so a set cannot enter or leave the line
unnoticed.

**First import — Vivid Portrayals, 0.94.42.** The 22 unbuilt rows were ranked by what their
own pages state, and this is the only one that states its wrapper, so it could be recorded
rather than modelled. Two halves (Obsidian and Indigo, 143 cards each: 115 printed plus 28
secrets), ¥10 a five-card pack and the thirty-pack box the page gives — priced at the pack
sticker × 30 because no Chinese box sticker exists. The set's other product, a 25-card pack
with one guaranteed Pokémon V, is documented and **not stocked**: a plan for it needs a
V-only slot whose other twenty-four cards this build has no weight for. The release note
carries the detail.
- **Odds:** the wrapper names a category, not a ratio table, so the foil card draws from the
  set's own ladder at the era-typical per-pack figures (`TIER_ODDS`), normalised onto that one
  card; the reverse-holo half of the guarantee is not modelled, because the line makes no
  Chinese reverse paper claim.
- **Art, prices:** no China-only drawings and no symbol the wiki's media host will serve, so
  all 286 cards wear another printing of the same card and each anchors to its English twin
  (cheapest plain listing, an upper bound), scaled to 85% of the ¥10 sticker — ×0.108 Obsidian,
  ×0.341 Indigo, a $1.20 pack.
- **Two page errors corrected, not propagated:** Wash Water Energy prints as 115/115 on an
  article calling it Indigo 114, and "Hero's Metal" is the set's second Hero's Medal.
- **What it taught the build:** the pack-versus-box screen divided a box by 36 whatever it
  held, so a thirty-pack box made every wrapper on its line read 17% cheap — a quote 10% past
  the band was accepted. It now divides by the box's own pack count, and the half-box cap looks
  up the fullest box a set sells by that count instead of by its id. `tmp/check-sealed-band.ts`
  pins the CS2 case both ways.

*Still open, and now countable:* the index carries **11 open rows and 2,881 cards** — five
main expansions from Storming Emergence (627) through Shining Synergy (579), Dynamax Clash
(416), Primordial Arts (363) and Polychromatic Gathering (361), plus six 強化包
supplements (535 together) — and none of the eleven meets the exclusives bar, so the
remaining work on Phase 1.1 is not import at all. Products outside these tables — promotional cards, deck-building
sets, the 30th Celebration card sets, display gift boxes, Radiant Energy packs — are
deliberately not in the index; the promos are measured in 1.3, the rest belong to Phase 3.

**Products audited 2026-12-03: every documented product of every catalogued set is stocked.**
Pack and box for each main set — 15 packs for the Scarlet & Violet line and Black Bolt / White
Flare, 18 for Gem Packs Vols 4–7 and 15 for Vols 1–3, 30 for the four CS5/CS6 halves and both
Vivid Portrayals halves, a 10-card pack for Terastal Gathering. The eight products not on the
shelf are the four held sets' (CSV1, CSV2, both Vivid Portrayals halves), and that is the shelf
rule, not a gap. Nothing read here documents a **bundle**, a gift box, or a promo card packed
into a box: the "Gift Box" string on these pages is a navigation template shared by every set,
and "Promotion" is the mark column of the card list, not a product. A bundle is added only
when a page puts a name, a pack count and (where claimed) a promo pool beside it.

**1.5 The gift-box line — real, documented, and not in the catalogue.** The publisher's own
product pages document boxes we hold nothing for: 莉莉艾的声援专属礼盒 (2022-11-11, five cards
printed only in that box plus six booster packs), 伙伴们的欢聚 专属礼盒 (2024-11-15, ¥1,111, four
cards plus eighteen booster packs — 2 each of 极巨争锋/浓墨重彩/洪荒演武 and 4 each of 九彩汇聚/勇魅群星/
碧海暗影 — plus two of every 强化包 and three 辉耀能量 Vol. 3 packs), 璀璨晶耀 皮卡丘专属礼盒 (2026-12-04, ¥999,
one 皮卡丘ex special-illustration holo plus twenty-one packs across seven sets), 30周年庆典 收藏展示
礼盒 (¥390, two cards plus fifteen six-card packs), 琉琪亚的闪耀专属礼盒 (¥780) and the ¥88
宝可梦卡牌展示组合. Each box's cards exist only inside it, so they are the first promos under
the box-promos rule in Phase 3 — the box is what delivers them. A gift box also hands over
**packs**, and sometimes a **random pool** (辉耀能量专题包 is two cards, one of four by stated
ratio), so opening one is not a pull table: the product needs a contents model — fixed cards,
named packs, optional pool — and the open path has to grant each part. `reports/cn-gift-boxes.md`
holds the measured list and the publisher's quotes; the index's own footer says there are about
160 products in the line, so this is a phase, not a patch.

The same contents model covers the smaller **徽章套装** and **硬币套装**: three packs plus one
random holo, and a badge or coin that is not a card (the Gem Pack wrappers print the badge tiers
— 45 common, 6 hidden, 4 event-limited of 52). The publisher's pages settle the pack source, and it is
not the pouch's name: **宝石包徽章套装 第一弹** (2026-01-16, ¥39) is one pack each of 宝石包 VOL.1, VOL.2
and VOL.3 plus one 套装专属闪卡 of three and a badge of 47 (43/3/1, production 193:6:1), while
**第二弹** (2026-11-06, ¥39) is one pack each of VOL.4, VOL.5 and VOL.6 plus a badge of 52 (45/6/1,
191:8:1) and **no card at all**. A pouch bound to the volume in its name gets five of six packs
wrong, and "a badge pouch carries a promo" is false for 第二弹. The coin sets are the other way:
they name their set. So a product needs a **contents list** — several named pack products, optional
cards, optional pool, optional cosmetic — not a count against its own set. Their wrappers state
the contents, but a row should cite the publisher page for the card pool behind "精选随机闪卡", so
they are recorded in `reports/cn-gift-boxes.md` and not stocked yet. `packs.openSealed` deals one
set's pool and one pack count today, so the work is a contents model on the product and a grant
path in `openSealed`, not another release-file row.

**Second import — Ancient Times, Future Progress (CSV1), 0.94.45.** The 21 remaining rows
were ranked by what their own pages publish, and this is the only unbuilt main expansion
whose whole specification is documented rather than modelled: the publisher's product page
states both pack sizes and their foil counts (5 cards with 1 foil at ¥10, 20 cards with 6 at
¥50), 52poke's set page prints the box counts (15 and 6) and a **production-ratio table per
pack size** (80.00/14.53/4.74/0.73 and 70.00/22.99/6.01/1.00 — each summing to its wrapper,
which is how the rows were read: four plain cards are 80% of five, the foil is the other
20%), Bulbapedia carries the 167-card list with printed rarities whose counts equal
52poke's own 种类 row, and TCG Collector lists the Chinese cards as "Eternal Birth" with one
picture per printed number. So this is the first Chinese set in the game whose **odds are
the publisher's rather than a model**.
- **Stated honestly, and deliberately short in two places:** only the 5-card pack is stocked,
  because a set carries one pull ladder in the release file and the two packs publish
  different tables — dealing both would mean one of them contradicting its own spec sheet;
  and the 14.53% Poké Ball pattern band (and the Master Ball pattern inside it) is
  documented and not dealt, because the line makes no reverse paper claim here, so packs
  deal fewer foils than the real wrapper. The 20-card pack is recorded in the release note
  with its own numbers rather than averaged into a third wrapper nobody printed.
- **Prices** remain the modelled figure: English twins, an upper bound, scaled to 85% of the
  ¥10 sticker; the box is the pack × 15 because no box sticker exists.
- **Art:** own scans, 167 at 260px, 3.3 MB.

**Third import — Miracle Journey (CSV2), 0.94.46.** The next row with the same bar met: 163
cards over a printed 128 (128 + 35 secrets), released 2025-03-21. Its wrapper is stated by the
publisher (5 cards, ¥10, one foil; 20 cards, ¥50, six), by 52poke (15 and 6 to a box, plus a
production-ratio row per size) and by Bulbapedia in its own words, which also notes that all 115
C/U/R cards were printed with Poké Ball and Master Ball reverse motifs. So the wrapper, the odds
and the list are all published; the same two decisions follow — only the five-card pack is stocked,
and the 14.53% Poké Ball band is documented and not dealt.

**Fourth import — Fearless Terastal (CSV3), 0.94.48.** The third Scarlet & Violet expansion of the
line, 165 cards over a printed 130 (130 + 35 secrets), released 2025-05-16, and the first one run
through the parameterized pipeline end to end: a single config row in `tmp/cn-sets.mjs` (page, count,
52poke's 品种 row, TCG Collector id, note), then `crawl` / `emit` / `reprice` / `check` by set id.
The specification is as published as the two before it — the publisher states both pack sizes and
their foil counts, 52poke prints the prices, the box counts and a ratio row per size, Bulbapedia
lists every card with its rarity — and its ratio row is the same 80.00 / 14.53 / 4.74 / 0.73, so the
same two decisions follow. Two things the import reads past instead of copying, both recorded in the
config and the set's note: Bulbapedia's card list prints U for Jumpluff 003/130 and Glimmora 079/130
where its own card pages say Rare (52poke's count row and TCG Collector agree), and the list's
English spelling of Flaaffy, Houndour and Flamigo is one letter off — TCG Collector's card URLs for
the same numbers give the catalogue names, so those three rows anchor instead of sitting unpriced.
Its one China-only illustration (Arcanine ex SAR, 155/130) anchors to another printing of the same
card, because there is no English twin of that art.

**Eighth import — Blade Awakening (CSV7), 0.94.52.** 259 cards over a printed /204 (204 + 55
secrets), released 2026-01-16 — the widest set of the line. It broke two assumptions the six sets
before it had let the pipeline make. Its ratio row is not theirs: 52poke prints 80.00 / 13.82 / 5.45
/ 0.73 and 70.00 / 22.11 / 6.89 / 1.00, so the config now carries each set's published row and the
emitter deals whatever row it finds, 88.19 / 11.81 here where the earlier sets deal 86.65 / 13.35.
And it prints ACE SPEC cards — nine of them — a grade the crawl and the emitter did not know; both
learned it, and the crawl now reads the ACE image alt rather than throwing on it. Bulbapedia's 176/204 row does carry the grade — as an image alt
saying ACE — so the crawl threw on its own allowlist, not on a silent source, and the fix was to teach it the
grade rather than to correct the page. The smoke fixture was repaired in the same pass: its cards
were $5, which made every modern box in the miniature rip-positive, and its subset audit demanded
pools from hosts a ten-card save does not have.

**Tenth import — Stellar Crystal (CSV9), 0.94.55.** 266 cards over a printed /208 (208 + 58), released
2026-05-15. It prints Blade Awakening's ratio row again, so the config's `odds` entry is the whole change and
the emitter deals 88.19 / 11.81 without code — the parameterisation held on its third set. Its rarities
matched 52poke on the first crawl (92/65/20/22/6/9/27/16/9), so there is no `rarityFixes` row, and one card is
China-only: Lisia's Appeal's special illustration rare at 257/208, drawn by En Morikura where the English set's
SAR of the same card is by Nobusawa and Mochipuyo. The mainland index moves to 24 catalogued / 13 refused /
13 open, and its note drops the stale "19 rows / 18 unbuilt" prose it had drifted into.

The import also exposed the one place the pricing loop could still leak: the release loader seeds a
price only once, so a save that booted the line while a set was mid-solve keeps the earlier, higher tier
forever — Stellar Crystal's pack read above its $1.41 sticker with the file already saying $1.20. The
reprice now lands its solve in the save (`tmp/refresh-set-prices.ts <id...>` is the repair, `--dry`
first), and the per-set check compares every stored row against the release file, so the gate fails on a
stale save instead of the shop quietly paying out. The other eight imports were stale the same way and
were refreshed from their files in the same pass.

**Ninth import — Sparkling Fable (CSV8), 0.94.54.** 264 cards over a printed /207 (207 + 57), released
2026-03-13 and the widest set of the line. It prints Blade Awakening's ratio row rather than the first six
sets', so the config's `odds` carries it and the emitter deals 88.19 / 11.81 without a code change — the
parameterisation held on its second set. Nine ACE SPEC cards continue the grade, and one card is China-only:
Carmine's special illustration rare at 255/207. Two tables disagree about one rarity (Caretaker 194/207: U on
Bulbapedia, C on 52poke's table and count row and in the PTCG-CHS-Datasets mirror of the official Chinese
database), so `rarityFixes` corrects it and the set's note says so. The import also exposed a real gap: the
printing database's `ZH_SETS` named eighteen Chinese sets and none of csv1–csv8, so 4,386 Chinese cards could
resolve through English era rules; all eight are listed now and `tmp/check-zh-foil.ts` is green at 26 sets.
(Stellar Crystal, the ninth, joined the list with its own import; the check is green at 27.)

**The shelf's rule — 0.94.53.** A regional set earns its shelf with at least one card nobody else has. Four
of the twenty-five imports fail that test on their own pages: CSV1 (167) and CSV2 (163) have no Exclusive
cards section, and Vivid Portrayals states that no card in it is China-only (286 across two halves). They are
held, not deleted: `NO_EXCLUSIVE_SETS` makes the shelf, the daily board, shows and battles skip them, opening
does not consult it so owned packs still rip, the prune skips them, and the sealed audit fails if their rows
disappear or one becomes offerable again. Gem Pack Vol. 1–7 (1,175) were the open question and pass: each volume's page carries its own
Exclusive cards section (Vol 1 three starter full arts, Vol 2 four Eeveelutions, Vol 3 five, Vol 4 Ponyta's
Fire Horse illustration rare, Vol 5 Captain Pikachu and three middle stages, Vol 6 Applin, Vol 7 Misty's
Psyduck), so each volume holds at least one card printed only in Simplified Chinese. That closes the
shelf audit at 25 Chinese sets, and each set imported since — Sparkling Fable and Stellar Crystal the latest — is checked
for a China-only card before it is stocked. Nothing Japanese is imported: a Japanese
main expansion is the source of the English set, so the qualifying material there is promos and decks, a
pipeline keyed to per-card distribution evidence rather than a set file.

**Seventh import — Arcane Truth (CSV6), 0.94.51.** 163 cards over a printed /128 (128 + 35
secrets), released 2025-11-07 and drawn mostly from Ancient Roar and Future Flash, which is where
the line's Ancient and Future cards arrive. Its rarities matched 52poke on the first pass, and its
shape is the one place the line moves: thirteen Rare and thirteen Double Rare. Its two China-only
cards are an Iron Hands ex special illustration rare at 152/128 and a Pal Pad hyper rare at 163/128.
The import also paid a debt the note had been running up: each set's block had restated the line's
wrapper, odds and pricing, so the shared note held five copies of the same three rules and two
paragraphs duplicated outright. Those rules are now stated once, ahead of the sets, with each set
keeping only what its page says — 35 paragraphs and 25,839 characters became 25 and 15,604 — and the
emitter inserts the shared block once, so the next import cannot add another copy.

**Sixth import — Ardent Obsidian (CSV5), 0.94.50.** 164 cards over a printed /129 (129 + 35
secrets), released 2025-09-12, and the first set of the line whose rarities matched 52poke's count
row on the first pass — 61/41/13/14/8/15/8/4, no correction needed, which is what the crawl prints
each time it runs. The set is published under three names (黑晶炽诚 at the publisher and on 52poke,
Ardent Obsidian as Bulbapedia's translation, Dark Crystal Blaze at TCG Collector), and all three are
cited rather than one being silently chosen. Its two China-only cards are a Larry special illustration
rare at 157/129 and a Defiance Band hyper rare at 164/129. The import itself got smaller: the art
fetch lost its own table of TCG Collector ids, the note block is found by the set's name instead of a
field that always repeated it, and the sticker is read from the config instead of being typed into
the check — three copies of things that already existed elsewhere.

**Fifth import — Bonus Round (CSV4), 0.94.49.** The fourth Scarlet & Violet expansion of the line,
165 cards over a printed 129 (129 + 36 secrets), released 2025-07-18, and a config row and four
commands end to end. Its published specification is the same shape as the three before it and its
ratio row is the same 80.00 / 14.53 / 4.74 / 0.73, so the same two decisions follow. Two rarities
are corrected rather than copied — Bulbapedia's card list prints U for Parasol Lady 124/129 and
Boss's Orders 125/129 where its own card pages, 52poke's count row and TCG Collector's card pages
print Common and Rare — and the correction lives in the config with its evidence. Three cards are
China-only illustrations (Gholdengo ex HR 162, Maushold ex SAR 158, Rika SAR 159), so they anchor to
another printing of the same card. The same release added the gate's fourteenth step: the gate now
opens every imported Chinese set in turn, from the same config, which is what makes a release-file
rebuild that resets solved prices fail instead of shipping.

**What the "rip estimate reads 1.26× above the stored prices" actually was.** Not the estimator and
not a property of this set: `market.valueOf()` returns the stored price × `regimes.factor(cardId)`,
the market weather (phase drift × a ±6% per-card wobble × seasonal × the set's scene). On the day
CSV1 shipped its cards read ×1.24–×1.57, mean ×1.37, while a sealed pack is priced from `msrp` and
does not ride the weather — so every pack's rip drifts against its own sticker, in both directions,
for every set in the game. A single constant could not represent that, and baking one would have
been wrong the next week. The pipeline now does two honest things instead: the emitter scales card
prices to 85% of the sticker against their researched anchor, and `tmp/reprice-release.ts` solves
the stored prices once against the shop's own `estimatePackValue` so the pack reads that share at
the weather it shipped in (`tmp/check-cn-set.ts <id>` pins the composition per set, including the
weather range). A second, smaller cause was measured and is now fixed rather than merely recorded:
`estimatePackValue` used to cap the hit pool's summed weights at `chance = 0.85` and price the
remaining 15% as a plain rare, which a five-card wrapper never prints — so its displayed rip read
~15% low. The cap is now 1: a pool's weights ARE the per-pack probability, and a sum above 1 can
only be a ratio table, which means the slot always draws from the pool (0.94.47). To keep the
release file's convention honest the imported sets' ladders now carry probabilities (the dealt
bands normalise to 86.65 / 13.35), so every Chinese ladder in the file sums to 1. What that costs
in fidelity is stated in each set's note: with the Poké Ball band refused, a premium foil is about
3.7× as likely as the print run.

The line stands at **4,386 of 8,510 published cards, 51.5%**, 23 rows catalogued and 14 open — 22 of
those catalogued sets are stocked, the other four held back for carrying no card of their own.

**1.2 The odd twenty-second card.** 22 Pokémon GO cards were folded into mainland sets
and 21 were redrawn; the 22nd kept its original art, which is why it is not in the
"exclusive" bucket. It is still the reason the set exists. Find where it landed and
give it its Chinese printing, so the story in the release note is complete rather than
"21 of 22".

**Settled, as a record rather than a change.** The 22nd is **Ditto, at
Overshadowed Radiance 55**, and it did not keep the Pokémon GO drawing — it took a
drawing that already existed, **KIYOTAKA OSHIYAMA's Crown Zenith print**. That is why
folio.fyi's census stops at 21: the Chinese Ditto is a Chinese print of a drawing sold
elsewhere, not a drawing of its own. Two sources say it independently: the folio census
names the card, its set and that drawing, and Bulbapedia's `Ditto (Overshadowed
Radiance 55)` is a redirect to `Ditto (Pokémon GO 53)`, whose infobox for the Chinese
print shows `DittoCrownZenith107.jpg`. The catalogue was already showing exactly that
pairing at `cs5pt5-055` — the Crown Zenith art and that artist — but only because
borrowed art takes the newest English print of a name at its rarity, so the pairing
rested on a release-date tie-break. It is now pinned by id in `tmp/emit-csgo.mjs`
(`KEPT_ART`), cited by `check:sources` (the art, the artist, and that the card is the
one the note calls the twenty-second), and the six-set note says so instead of counting
21 and stopping. No card, price or pull table changed, so there is no changelog entry:
the catalogue already showed the right printing, and this is the record catching up
to it.

**1.3 Chinese promos.** The mainland line has its own store and event promos. They are
exactly what Phase 3's acquisition model is for — route, place, window — and they are not
small: the perimeter is **715 cards**, not the handful this item assumed. Do not seed a
Chinese promo without the distribution page that names it, and there is one page per
programme that does exactly that.

**Measured, not seeded.** Bulbapedia keeps a list for each programme in which
every row names the promotion that handed the card out, with its date window or product:
**SV-P** (495 cards, 001–496/SV-P with 382 absent from the list) and **S-P** (220,
001–220/S-P, no gap). That is **130 named distributions plus 43 rows that name none** —
Event Special Pack and Mission Reward Pack parts, Event Promo Pack and Gym Event Promo
Pack volumes, gym-opening events dated city by city (Beijing, Hangzhou, Qingdao …), the
Masters, and manufacturer tie-ins such as Volkswagen ID. The routes Phase 3 needs are
therefore stated **per card**, which is the one thing this line has that the English promo
programmes had to be reconstructed from price catalogues.
Neither programme has a catalogue row, and that is the decision this item asked for: a
promo seeded without a route is a card the game can never hand out, and a shop that sells
it would be selling a distribution that never happened. `server/catalog/mainland-index.json`
carries them as `promos` — counts, number ranges, how many named promotions and how many
rows name none — and `npm run check:mainland` pins all of it, including that neither id is
a catalogue set. What Phase 3 inherits is measured, sourced and empty of guesswork;
what it still needs to decide is whether attendance is a dated window or an always-open
shelf (the open question in §12).

**1.4 Art and paper honesty.** Both halves are settled: the paper shipped in 0.94.43
and the art in 0.94.44, finished for the last five sets in 0.94.57. A Chinese card now either makes its own claim about its foil or
makes none, and the six Sword & Shield sets show their own printed cards rather than
another language's illustration of the same Pokémon.
- **Paper — settled in 0.94.43.** The language axis is in `printing-db.ts`: a card's
  language comes from its set (`ZH_SETS`, 18 sets, pinned to the save's own
  `sets.language` by `tmp/check-zh-foil.ts`), so a Chinese card can no longer resolve
  through an English era rule. Two claims are made, and both are a source's words.
  The six Sword & Shield sets claim their documented reverse print — their pages say
  the set "includes Reverse Type Holofoil prints of all Common, Uncommon and Rare
  cards, which are exclusive to Simplified Chinese sets" — as 615 cards on the tile
  reverse paper, `inferred` because the pages name the finish and not a separate
  Chinese design. Everything else is an `unresolved` record: 1,279 Chinese cards at a
  standard holo rarity are foil (the printed R symbol is holofoil, per Bulbapedia)
  whose paper no source read here names, so they render plain foil instead of the
  Mirage sheet the era heuristic was handing them. The two enhancement subsets state
  no reverse print, so they make no reverse claim; the Gem Packs, Black Bolt / White
  Flare and Collection 151 have not been read for their own reverse papers.
- **Art — settled in 0.94.44: the six Sword & Shield sets carry their own scans,
  all 880 of them.** The earlier note said "no image service hosts this line"; that is
  true of the English-language services and false of TCG Collector, which publishes a
  Simplified Chinese card list per set — `Brave Stars (Charm)` and `(Brave)`,
  `Shadow of Glory`, `Shadow of the Blue Sea (Roar)` and `(Banish)`, `Victory Star
  Guide` — and whose counts match this catalogue's exactly: 176, 178, 89, 169, 172 and
  96. Each grid image's title carries the card's printed number ("Charmander (Brave
  Stars (Charm) 001/127)"), so the page supplies the number-to-picture mapping itself,
  and the pictures are the Chinese cards (the printed number and the Chinese text are
  legible at full size). `tmp/cs-art-tcc.py` reads those six pages and ships one
  scan per card at 260px WebP, the size and setting the 21 already used: 18.5 MB
  measured, against the 16 MB of Gem Pack scans already in the repo. The 21 China-only
  drawings keep their Bulbapedia files — a wiki file is the stronger citation for an
  illustration that exists nowhere else — and every other card wears its own print
  instead of another language's. **Finished in 0.94.57 for the last five sets:**
  Vivid Portrayals' two halves (143 and 143) and Black Bolt (171), White Flare (172) and
  Collection 151 (192) now carry their own Chinese scans too, so no card in the line
  shows another printing's illustration. Their pages came from the same site's
  Simplified Chinese index (`https://www.tcgcollector.com/sets/cn`), which names a page
  per set: `11725/vivid-portrayals-obsidian`, `11726/vivid-portrayals-indigo`,
  `111251/black-bolt`, `111252/white-flare` and `11768/collect-151`. The script now
  shoots the release file's own card ids rather than every row on the page, because
  Black Bolt's page pictures three cards and White Flare's two that the catalogue
  deliberately does not hold — a page row the catalogue cannot hold is reported, never
  filed against an id. 15.4 MB for the 821 scans, and the four China-only drawings that
  had no English twin (N's Plan and Hilda at 173/086, Collection 151's four Pikachu art
  rares) now show themselves.

---

## 5. Phase 2 — Japan (dropped 2026-12-17)

**Dropped by the owner on 2026-12-17.** No Japanese set is imported, no Japanese promo
set is seeded, and nothing in this roadmap depends on a second language. The catalogue is
English only; the Simplified Chinese line was removed earlier, in 0.95.0. The English
promo programmes in Phase 3 are the whole promo story now.

What the 2.x investigation measured — that Japanese main expansions are the source of the
English sets, that High Class Packs compile existing cards, and which sources publish JP
card records — stays in `reports/jp-source-of-record.md` as a record. It is not a queue.

---

## 6. Phase 3 — Promos as their own sets, earned through play

**Shape, revised 2026-12-17:** promos are not a corner of the set catalogue. The English
promo sets are the promo programmes' own catalogue — 33 sets and 1,742 cards as of
2026-12-17 — and each card is obtained through a product, an event or another play path,
never by pulling it from an ordinary booster pack. 3.1–3.3 are the evidence and inventory
machinery; 3.5–3.8 are the paths that make a promo something a player can actually reach.

**The gap, measured 2026-12-17 after the release line and promo seed run:** of the 1,742
promo cards, **939 can be obtained today** and **803 cannot**:
- **613** have a product route whose promo product is one of **327 of the 597 recorded
  promo products with no TCGplayer quote** (boxed-set 375, blister 145, prerelease 72,
  and 21 in both a boxed set and a blister). Those products are hidden from the shelf
  since 0.97.0, because the build does not price a product from its cards' average value.
- **173** have only a hand-out route: gift-with-purchase 109 (96 of them the eight old
  McDonald's collections, 2011–2019, which have no stocked product), tournament 40, movie
  19, magazine 7 (two shared with tournament).
- **17** have no recorded route at all (SWSH 12, BW 2, DP 2, SVP 1) and are not claimed.

Today's two obtainable paths are: **sold products** — every product the shop stocks hands
over the promo cards its sources record, including 270 quoted promo products — and the
**two weekly hand-out events** (League Night, 145 candidates; Local Store Promo Day, 8).
What follows is the plan for the remaining 803.

**Order of work, decided 2026-12-03: box promos come first.** A promo that a product hands
over is the one kind this game can already deliver end to end — the Black Bolt / White Flare
pair is the worked example. So **every box promo must exist before any non-box promo is
started**: no event, stamped, mail-in or store distribution is opened while a product's own
promo is missing from the catalogue. The test is per product and per card — a box qualifies a
promo only when a source puts that card in that box, so "the set has a promo line" is not
evidence that a box carries one, and a product with no such source gets no promo.

**3.1 Complete the English shelf — built in 0.94–0.98.** The shelf now holds 33 promo
sets and 1,742 cards: the Black Star programmes, POP Series, Dragon Vault, Best of Game
and the McDonald's Collections 2011–2024, with the missing SWSH, SVP, MEP, Best of Game,
Ancient Mew and McDonald's cards added in 0.98.0. Stamped printings remain 3.3's work.

**3.2 Acquisition as first-class data — built in 0.94–0.98.** Phase 0.4's table is filled
per card: 2,285 source-cited route rows over 1,765 cards (2026-12-17). The bar holds: a
promo is not called a movie promo, a store promo or a stamped promo unless a
distribution record names that card and that route. A marketplace listing is evidence
of a *printing*, never of a *distribution*.

**3.3 Stamped printings are variants, not new cards.** The build already has the
precedent twice over: POP's named holo versions and General Mills' `sequinHolofoil`
both resolve only when the caller asks for that inventory token, and both are priced at
the ordinary anchor when no source measures a premium. A Pokémon Center stamp, a
pre-release stamp or a tournament stamp follows the same rule: a variant token, a label
in the binder, an anchor price, and a premium only where a source gives one.

**3.4 Japanese promos — dropped 2026-12-17.** Not planned. See Phase 2.

**3.5 Make the shelf playable — built in 0.96.0.** The Calendar has a weekly League Night
(Tuesdays) and Local Store Promo Day (Thursdays). Attending while an occurrence is live
writes the attendance row and puts the plain promo card into the binder, marked with the
occurrence; the card sheet shows the recorded route, place and source. A card is a
candidate only when it has a plain, unconditional, sourced league or store-event route
and no recorded sold-product route (145 + 8 candidates on 2026-12-17).

**3.6 The rest of the hand-out calendar — built in 0.99.0.** The same mechanism, one
slot per remaining hand-out route, each candidate filtered the way League Night's is:
- **Movie Night** (movie) — Mondays 19:00 UTC, 3 hours; 20 recorded movie candidates
  pass the filter.
- **Newsstand** (magazine) — Tuesdays 10:00 UTC, 3 hours; 9 magazine candidates.
- **Tournament prize** (tournament) — the existing Mini Invitational (Wednesday) and
  Grand Slam (Friday) night windows; 44 plain, sourced tournament candidates. The
  recorded place ("first place prize", "World Championships") stays on the card.
- **Prerelease Night** (prerelease) — Wednesdays 12:00 UTC, 4 hours; 103 plain cards
  whose condition is empty. This route is classed as a sold-product route, so it uses
  its own candidate rule instead of `promoEventCardSql`; rows with a condition (147
  staff and 65 participation rows) stay out.
Done: `tmp/check-promoevents.ts` pins all six kinds' candidate counts and attends every
weekly promo slot, and the event picks keep their recorded route, place and source.

**3.7 The Promos setlist and the till pack — built in 0.100.0, changed in 0.101.0.** The
promo-only sets are grouped in one Promos setlist in the set gallery and collection filter;
each card keeps its real set and routes. The Pack Shop hands one sealed Promos Pack for
every 10 products bought in a single purchase, like the Premier Ball bonus: 9 products give
none, 10 give one pack, 20 give two, and there is no daily limit. A pack deals 5 cards from
the Promos setlist pool: plain, unconditional, sourced gift-with-purchase cards with a
non-empty place, no recorded sold-product route, and no stocked product that already gives
them (pack tables, promo product rows and General Mills mini-pack pools). That keeps out
event-only and other product-only promos and keeps in the old McDonald's collections and
store-campaign gifts. The counter shows the pack, its size, the next pack's cards and how
many unopened packs wait in Inventory → Sealed; opening uses the normal pack ceremony.
Done: `tmp/check-tillgift.ts` pins the setlist and custom pack, excludes every
stocked-product card, and buys 9, 10 and 20 products to prove the 10-product rule, the
five-card deal and the multi-pack count.

**3.8 Hidden promo products — the 613.** These are product promos, not hand-outs: the
tin or box is the place the source names, and the build has no quote for 327 of the 597
promo products. The honest ways out are, in order: (a) match more of those product names
to a real TCGplayer listing (the 0.97.0 bar stays — no card-average price), or (b) leave
them as catalogue-only cards. A calendar event must not hand out a tin promo as if it
were an event hand-out, and a prize wall must not turn a $25 bracket into a vintage-box
payout. No new mechanic is planned for this bucket until the quote coverage is measured.
Done when: the count of hidden promo products and the cards behind them is a check, and
every one either has a real quote or is deliberately left out.

**3.9 Stamped printings** stay 3.3's work: a variant token, not a new card, and only
where a source gives a premium.

---

## 7. Phase 4 — The UI pass

1.0 already named the disease (every screen is header → chips → rows → modal) and gave
each deal venue a verb. 2.0 adds the missing half: a shared kit, so 40 views stop
hand-rolling their own everything, and Pokémon as the visual language.

**Measured starting point:** 40 views, **26,647 lines**. Shop 3,081 · Inventory 1,805 ·
Stream 1,365 · Local Deals 1,333 · Convention 1,245 · Pack Opening 1,210 · BidBay 1,107 ·
Packs 980 · Pack Battles 916 · Live Shopping 865 · Home 775.

**4.1 One surface kit.** Three primitives end the sameness: `Panel` (a titled surface
with one verb), `Row` (one object, one action, one number) and `Verb` (the button that
is the screen's point). Motion tokens in two speeds only — 150 ms for state, 220 ms for
arrival — and a 4/8/12/16/24 spacing scale. Then a lint rule: a view may not define its
own card chrome.
*Done when:* two venues are rebuilt on the kit and the diff is smaller than what they
replaced.

**4.2 Navigation cut.** The sidebar is still the whole game. The hubs already exist
(DEALS, EVENTS, COLLECTION, MARKET, INVENTORY); finish collapsing to six top-level
rows and make every legacy hash keep working, as `EventsHub` already does.

**4.3 Pokémon, not decoration.** The catalogue already holds `dex_numbers` on 23,491
cards — that is a species index for free. Use it:
- a sprite per species (type icon, dex chip, set header, card backs) sourced from a
  sprite repository and cached under `public/sprites/` with attribution; no sprite
  invented for a species we don't have;
- type colours as the one colour system — every chip, bar and border reads type;
- rarity as pips, not words, everywhere a card is listed;
- the card shape as the tile: a list of cards should look like cards in a binder, not
  like a table.
*Done when:* a screen can be identified from across the room, and no view prints a
raw rarity string in a table cell.

**4.4 Fluid means instant.** The only place theatre belongs is the rip. Everything else
gets a skeleton, then content — no spinners over empty layouts, no blocking modal for a
number.

**4.5 Screenshots for the overhaul go in `screenshots/`** (standing convention), one
before/after pair per view touched.

---

## 8. Phase 5 — Battling

**Mini roadmap:** see `PLAYABLE-TCG-ROADMAP.md` for the slice plan, integration map and
open decisions. The summary below is the original Phase 5 sketch.

**What exists:** `PackBattles` (both sides rip, best total wins) and `build-battle.ts`
(which is a box product, not a fight). A real battle is new, and the catalogue is not
ready for it: **there is no attack, ability, weakness, resistance or retreat data in the
database at all.** That is the first ticket, not the last.

**5.1 Combat data.** Pull moves and abilities into a `card_moves` table from a source
that carries rules text, keyed by card id, with the build's usual honesty: a card whose
move data is missing is not playable rather than approximated. Rough shape: name, cost
(types + count), damage, text, and the flags the engine needs.
*Done when:* every card in one modern set has its moves, and `check:moves` names the
cards that don't.

**Built:** `card_combat`, the TCGdex importer for `sv1` (`npm run import:tcgdex-combat --
--set sv1`), `npm run check:moves`, and the `cardLegality` helper.
The importer stores all 258 cards; the check names every card with no usable row; a
card without data or outside the chosen format is not playable.

**5.2 Rules scope, decided in writing before building.** Full TCG (energy, evolution,
trainers, status, prizes, deck-out) is a multi-release engine. A **battle-lite** —
active Pokémon only, type weakness, energy ramp, attacks and retreat — is a two-release
engine that is honest, fast, and upgradeable. **Decided 2026-12-17:** build battle-lite
on real card text and real HP first, ship it, then extend. The slice plan is in
`PLAYABLE-TCG-ROADMAP.md`.

**Built:** `server/services/tcgbattle.ts` with deterministic seeded battles, real
attack costs and fixed printed damage, Weakness, Resistance, Retreat, a hidden-info AI,
and `tcg_battles` result rows. `npm run check:battle` replays one seed twice. Attacks
with effect text are refused until effects are implemented; Retreat pays the printed
Retreat Cost and swaps with a Basic from hand because battle-lite has no Bench.

**5.3 The deck comes from the binder.** A legal deck is 60 cards you own; the deck
builder refuses copies you don't own, and a battle consumes nothing (no ante, no burn).
This is what connects the battle to the collection instead of sitting beside it.

**Built:** `server/services/tcgdecks.ts` and `tcg_decks`. `npm run check:decks`
proves the 60-card owned rule, names wrong count, unowned copies, missing combat
data and format bans, saves and loads named decks, starts a battle from a saved deck,
and confirms inventory quantities do not change.

**Built (Slice 3):** the TCG Battle tab in Pack Battles, with the deck builder,
battle board, battle history and result panel. `server/services/tcgbattlehub.ts`
keeps the opponent hand hidden, runs the AI turn, saves finished battles, writes
the activity row and unlocks First Duel and First Victory. Home, Calendar and
Events link to the tab; the Academy Showbiz chapter has a TCG Battle step.
`npm run check:tcg` proves the flow.

**Built (Slice 4):** the ranked ladder in `server/services/tcgranked.ts` and the
TCG Battle tab: 28-day Monday seasons, rating, six divisions, three AI tiers,
record, streak, season best, past seasons and four season rewards in cash or
existing Scarlet & Violet Pack Shop products. `tcg_ranked_seasons` stores each
season; `tcg_battles` records mode, tier and rating change. `npm run
check:tcg-ranked` proves the flow.

**Built (Slice 5):** `server/services/tcgtournaments.ts` and the TCG Tournament
tab in Pack Battles: separate `tcg_tournaments` brackets for 4-player TCG Night
($10, two rounds, Thursday 20:00 UTC) and 8-player TCG Championship ($20, three
rounds, Saturday 19:00 UTC), locked deck snapshots, 30-minute round timers, AI
opponents from the ranked decks, and prizes of existing Pack Shop products in
sealed stock. Calendar lists TCG nights beside pack-rip windows; `tcg_battles`
history, activity and the Bracket Breaker achievement record results. `npm run
check:tcg-tournaments` proves the flow.

**5.4 Pacing and reward.** Turn timer, one AI opponent per tier, stakes in in-game cash
only, and a first-win reward that is a promo or a pack — never a card that can't be
obtained otherwise, or the game invents its own exclusives.

**5.5 Determinism.** Server-side RNG with a recorded seed per battle, so a result is
replayable and a check can assert the same seed gives the same game.

---

## 9. Phase 6 — Slimming

The cut is only safe once 4.1 exists, or the removed code comes back as a different
shape.

**6.1 A cut list with numbers.** Start from the 26,647 lines and the venue inventory:
which of the 40 views are duplicates of a hub mode, which venues have one decision and
eight screens of explanation, which modals are a page that never got built.

**6.2 Copy budget.** Every screen gets one "How this works" drawer and no more than ~80
words of standing explanation outside it. The 1.0 diagnosis ("too much text, too little
to do") is a measurement: pick three screens, count the words, cut by half, then hold
the line.

**6.3 One settings surface.** Appearance, sound, difficulty and data all live in
Settings; nothing in the game should ask a preference it could remember.

**6.4 Kill the dead weight.** Old hashes, superseded venues, unshipped flags, and any
report script that no gate reads. A smaller repo is part of "slimmer".

---

## 10. Ordering, and how big each is

Weights, not dates. S ≈ one focused session, M ≈ a few, L ≈ a release or two, XL ≈ a
project.

| Phase | Size | Why it is here |
|---|---|---|
| 0 Foundations | M | everything else multiplies without it |
| 1 Chinese line | M | **removed** — the Chinese line was removed in 0.95.0 |
| 2 Japan | — | **dropped 2026-12-17** |
| 3 Promos + acquisition | L | **in progress** — 3.1, 3.2 and 3.5 built; 3.6–3.8 are the next promo work |
| 4 UI kit + nav | L | can start before 0 and should, because it is the thing the user sees |
| 5 Battling | XL | needs combat data that does not exist |
| 6 Slimming | M | last, or the cuts are guesses |

**If only one thing ships next:** Phase 3.6 — the rest of the hand-out calendar. It
reuses the League Night path that already works and reaches the hand-out-only cards,
including every movie and magazine promo, without inventing a price or a route.

**If only one thing ships this month:** 4.1 + 4.2, because a UI that reads like Pokémon
makes every later phase cheaper to show.

---

## 11. Evidence bars (the rules this roadmap will not break)

1. **A card list is not a set.** A set lands with its printed rarity, its wrapper spec,
   its odds decision and its art decision — or it lands as refused, with the reason.
2. **A printing is not a distribution.** A promo's route needs a distribution record,
   not a marketplace listing.
3. **A modelled number says so.** Odds, prices and masks that are this build's choice
   appear in the changelog and in the catalogue note, in the same words.
4. **Unknown stays unknown.** A card with no sourced paper makes no foil claim. A
   country we cannot date makes no window claim. A promo with no recorded route is not
   handed out.
5. **Every player-visible change ships with its changelog entry and version bump** in
   the same piece of work (`AGENTS.md`), and passes `check:release`.

---

## 12. Open questions to settle in writing

- **Battle depth:** answered 2026-12-17 — battle-lite first; full engine later. See
  `PLAYABLE-TCG-ROADMAP.md`.
- **Sprites:** which repository, and what attribution goes in the app? (Phase 4.3)
- **Hidden promo products:** which second source can quote the 327 products TCGplayer
  does not list, and is leaving them catalogue-only acceptable? (Phase 3.8)

**Answered:** the events question (Phase 3.5) — a dated window the player can miss, not
an always-open shelf: League Night and Local Promo Day recur weekly and only pay while the
occurrence is live. **Answered:** Japan (Phase 2) — dropped on 2026-12-17. **Answered:**
the art budget — the six Sword & Shield Chinese sets got their own scans (Phase 1.4,
0.94.44); those sets were later removed with the Chinese line in 0.95.0.

---

## 13. Definition of done for 2.0

- The catalogue speaks about language, region and acquisition as fields, not as words
  inside a series name, and it is English-only as a stated fact.
- Every English promo card either has a recorded route and a play path, or is counted
  with the reason it has neither (no route, or a product with no real quote).
- A promo can be obtained by attending something the calendar lists and by opening its
  product, and the binder says where each copy came from.
- Six top-level rows, one surface kit, sprites and type colour throughout; no view over
  ~600 lines without a reason written next to it.
- A battle you can play from the binder, with a deterministic seed and an AI that
  doesn't cheat.
- Every release in the sweep has its changelog entry, and every number in this document
  is either measured or labelled as a choice.
