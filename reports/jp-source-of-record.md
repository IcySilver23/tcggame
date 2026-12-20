# Japanese source of record — proof on VSTAR Universe (S12a), 2026-12-03

Phase 2.2 asks one question before any importer exists: **for a Japanese set, which source gives
ids we can join on, images we can cache, the printed pack spec, and a printed rarity per card?**
Tested on High Class Pack VSTAR Universe (`S12a`, released 2022-12-02), 262 cards.

## What each candidate answers

| | TCGdex v2 (ja) | Publisher (pokemon-card.com) | Bulbapedia |
|---|---|---|---|
| **ids** | `S12a-001`, `localId` `001`; 258 cards in `/v2/ja/sets/S12a` | card urls carry **global** ids (`/card-search/details.php/card/42127/` is a 098-card deck card, not S12a), so not set-scoped | numbers as printed (`001/172`) on a page that covers both printings |
| **images** | `assets.tcgdex.net/ja/S/S12a/001/high.png` — 373 KB PNG, 85 KB webp, HTTP 200 | none served at useful size on the card page | not served here (the media host 403s this machine) |
| **pack spec** | not stated | **`[希望小売価格] 550円（税込） [内容物] カード10枚入り`** on `/ex/s12a/`; no box count on that page | not stated (the page describes the English product) |
| **rarity** | **absent**: `rarity: "None"` on a common, and `/v2/ja/cards?set=S12a` returns only `id/localId/name/image` | not on the card page (the only image alt is the card name and the set mark) | **per row**: 262 rows, 122 carrying an explicit mark (RR 30, RRR 17, AR 37, SAR 35, UR 3); the rest are commons and uncommons, which the page prints with **no** mark at all |
| **count** | `official 172`, `total 258` | — | `Cards in set English: 230 Japanese: 262` |

Two gaps worth naming rather than smoothing:

- **258 vs 262.** TCGdex's total and Bulbapedia's Japanese count disagree by four. Neither is
  wrong on its own terms — TCGdex counts the cards it holds an image for — so the first import
  must reconcile them card by card, not pick one.
- **commons carry no rarity mark.** A page whose commons are printed blank means "rarity = C"
  is an inference from absence, exactly the kind of claim the catalogue records as `inferred`
  rather than `verified`.

The publisher also exposes a JSON enumeration endpoint — `card-search/resultAPI.php` returns
`cardList[].cardID` with `hitCnt`/`maxPage` — but `?expansion=S12a` does not filter it (it
answered `hitCnt 5971`, the whole standard regulation). The filter parameter is the next thing
to pin; until then the publisher answers specs and per-card pages, not enumeration.

**Verdict:** no single source passes. The workable split is the publisher for the printed spec,
Bulbapedia for rarity, and TCGdex for joinable ids and cacheable art — which is the same
division of labour the Chinese line settled on, with different sources.

## The set fails the bar

Phase 2.1 decided Japanese is "the sets that never had an English printing". The first
candidate does not qualify:

- Bulbapedia's `VSTAR Universe (TCG)` **redirects to `Crown Zenith (TCG)`** — one page for both
  printings, "Cards in set English: 230 Japanese: 262". The Japanese set is the English set's
  source.
- Comparing its 262 rows against the English catalogue: **0 absent**. Every card resolves,
  including the parallel-foil extras, which are a finish on cards already printed.

Two more candidates, same test, to check that this is not one unlucky pick:

| set | rows | absent from English |
|---|---|---|
| VSTAR Universe `S12a` | 262 | **0** |
| Tag All Stars `SM12a` | 226 | **0** |
| VMAX Climax `S8b` | 285 | **0** after normalisation |

Two false positives worth recording, because both would have inflated the count:

- Tag All Stars first read **17 absent** — every one a Prism Star, `♢` on Bulbapedia against
  `◇` in the catalogue. A character, not a card.
- VMAX Climax first read **10 absent** — nine are the letter-suffixed special Energies
  (`Aromatic G`, `Heat R`, `Wash W`, `Speed L`, `Horror P`, `Stone F`, `Hiding D`, `Coating M`,
  `Powerful C`), whose English prints drop the letter; the tenth was a curly apostrophe.

That is structural, not bad luck: a **High Class Pack is a compilation** by construction, so its
cards exist in English sets by definition. The Japanese-exclusive axis is promos, decks and Deck
Build Boxes — the material Phase 2.4 already says is the bulk of the story — which needs
per-card distribution evidence rather than a set file, like the Chinese promos.

## What would start the real import

1. Pick the pilot from the group that can qualify: a Deck Build Box or a promo set, not a main
   expansion or a High Class Pack.
2. Pin the publisher's `resultAPI.php` set filter so a set can be enumerated from the source of
   record rather than from a wiki.
3. Define the commons rarity rule (absence of a mark) as `inferred`, and reconcile TCGdex's 258
   with Bulbapedia's 262 card by card before either becomes a row.
