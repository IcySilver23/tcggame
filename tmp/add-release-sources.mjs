// One-off: write the phase 0.3 source registry into the two release files.
//
//   node tmp/add-release-sources.mjs
//
// Every url below was read by this build and is recorded where it was kept: the
// 21 China-only scans come from tmp/cs/art.json (the fetch that shipped them),
// the set pages from the canonicals of the pages tmp/cs, tmp/gems and tmp/c151
// saved, and the API/image urls from the generators. A claim the build holds no
// link to is written with `url: null` and says where it came from — never a
// plausible-looking page.
import fs from 'node:fs'

const art = JSON.parse(fs.readFileSync('tmp/cs/art.json', 'utf8'))

const EN_SOURCES = {
  'serebii-dlr': {
    kind: 'page',
    url: 'https://www.serebii.net/card/deltareign',
    fetched: '2026-11-05',
    proves: "Delta Reign's published card list: the 141 cards' names, numbers, types, HP and rarity.",
  },
  'tcgdex-mep': {
    kind: 'page',
    url: 'https://api.tcgdex.net/v2/en/sets/mep',
    fetched: '2026-11-22',
    proves: "MEP's card list, numbering, rarity, artwork and TCGplayer USD market prices as TCGdex publishes them.",
  },
  'tcgcsv-mep': {
    kind: 'list',
    url: 'https://tcgcsv.com/tcgplayer/3/groups',
    fetched: '2026-11-22',
    proves: 'The TCGplayer mirror tcgcsv: the four Build & Battle promos TCGdex omits (MEP 111-114), which it carries with no illustrator and no Pokédex number.',
  },
  'scrydex-art': {
    kind: 'image',
    url: 'https://images.scrydex.com/pokemon/me6-1/small',
    fetched: '2026-11-05',
    proves: 'The image service the rest of the catalogue uses: me6 artwork resolves as <card id>/small and /large.',
  },
  'en-price': {
    kind: 'market',
    url: null,
    fetched: '2026-11-22',
    proves: 'TCGplayer market as YesTCG relays it for me6 (2026-11-05) and as TCGdex publishes it for MEP: a current listing, not a sale of these printings.',
  },
  'mep-art': {
    kind: 'internal',
    url: null,
    fetched: '2026-11-22',
    proves: "TCGplayer's own product images for the MEP group, matched card by card in tmp/fill-mep-art.mjs, because the image service answers most MEP numbers with a card-back placeholder.",
  },
  'upstream-gap': {
    kind: 'internal',
    url: null,
    fetched: '2026-11-05',
    proves: "The catalogue API's newest set on 2026-11-05 was me55 from September: no me6 row and no 30th Celebration Wave 4 product existed upstream.",
  },
  'wave4-products': {
    kind: 'internal',
    url: null,
    fetched: '2026-11-05',
    proves: 'The 30th Celebration Wave 4 shelf that went on sale 2026-11-06 on me55: day and night UPCs, the Ditto premium and the Mew and Mewtwo figures.',
  },
}

const ZH_SOURCES = {
  ...Object.fromEntries(
    [1, 2, 3, 4, 5, 6].map((n) => [
      `bulba-gem-${n}`,
      {
        kind: 'list',
        url: `https://bulbapedia.bulbagarden.net/wiki/Gem_Pack_Vol._${n}_(ATCG)`,
        fetched: '2026-11-26',
        proves: `Gem Pack Vol. ${n} on Bulbapedia: the printed group/version numbers, names and Gem tier of every card the volume carries.`,
      },
    ]),
  ),
  'bills-gem-7': {
    kind: 'internal',
    url: null,
    fetched: '2026-11-07',
    proves: "Bill's Archive's Gem Pack Vol. 7 article (6 November 2026): 28 Pokémon at seven numbered versions each, 196 cards, four to a pack, ¥10 a wrapper.",
  },
  'bulba-bb': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Black_Bolt_%26_White_Flare_(TCG)',
    fetched: '2026-11-26',
    proves: "The combined Black Bolt & White Flare card list: 171 and 172 cards once Victini's unsupported Black White Rare is dropped, both China-only Special Illustration Rares included.",
  },
  'bulba-151': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Collection_151_(ATCG)',
    fetched: '2026-11-26',
    proves: "Collection 151's card list through the fourth booster, Gather: 192 cards, with the April list's 186 being the set before Scare and Gather.",
  },
  'bulba-cs5a': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Gallant_Galaxy_(ATCG)',
    fetched: '2026-11-26',
    proves: "Gallant Galaxy (ATCG) on Bulbapedia: the set's printed card list, its numbering and its rarity scale, both halves included.",
  },
  'bulba-cs5b': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Gallant_Galaxy_(ATCG)',
    fetched: '2026-11-26',
    proves: "Gallant Galaxy (ATCG) on Bulbapedia: the set's printed card list, its numbering and its rarity scale, both halves included.",
  },
  'bulba-cs5pt5': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Overshadowed_Radiance_(ATCG)',
    fetched: '2026-11-26',
    proves: "Overshadowed Radiance (ATCG) on Bulbapedia: the set's printed card list, its numbering and its rarity scale.",
  },
  'bulba-cs6a': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Marine_Shadow_(ATCG)',
    fetched: '2026-11-26',
    proves: "Marine Shadow (ATCG) on Bulbapedia: the set's printed card list, its numbering and its rarity scale, both halves included.",
  },
  'bulba-cs6b': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Marine_Shadow_(ATCG)',
    fetched: '2026-11-26',
    proves: "Marine Shadow (ATCG) on Bulbapedia: the set's printed card list, its numbering and its rarity scale, both halves included.",
  },
  'bulba-cs6pt5': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Victory_Lodestar_(ATCG)',
    fetched: '2026-11-26',
    proves: "Victory Lodestar (ATCG) on Bulbapedia: the set's printed card list, its numbering and its rarity scale.",
  },
  'folio-census': {
    kind: 'internal',
    url: null,
    fetched: '2026-11-26',
    proves: "folio.fyi's census of artwork printed only in Chinese: the 21 redrawn Pokémon GO illustrations, at the numbers the Chinese cards print them at, and the twenty-second folded card, Ditto, which took KIYOTAKA OSHIYAMA's Crown Zenith drawing and so is counted as no one's exclusive artwork.",
  },
  'gem-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-26',
    proves: 'The ratio table printed on the back of each Gem Pack box: ● 50.00%, ◆ 25.00% and ★ 17.39%, ★★ 5.80%, ★★★ 1.81% for Vols. 4-7, each earlier volume its own. 52poke transcribes all seven; Vol. 7 is also on the publisher page.',
  },
  'bb-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-26',
    proves: "Black Bolt / White Flare's spec sheet: 13.23% Poké Ball holos and Rares, 6.04% RR/AR/Master Ball, 0.73% SR/SAR/BWR of all cards dealt, with C and U the other 80%.",
  },
  'c151-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-26',
    proves: 'A third-party count for Collection 151, labelled as a count because no publisher table was found: 90% commons and uncommons, 8% Rares and Double Rares, 1.5% higher.',
  },
  'cs-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-26',
    proves: "The wrapper is five cards with one foil, which the publisher states. The foil slot's tier ratios are not published for this line, so they are the era-typical per-pack figures the game already uses for English sets, normalised onto that one card.",
  },
  'zh-wrapper': {
    kind: 'internal',
    url: null,
    fetched: '2026-11-26',
    proves: "The wrapper and the box: five cards with one foil at ¥10 a pack, 15 packs to a box for Vols. 1-3 and 18 for Vols. 4-7, from the publisher's and retailers' product listings.",
  },
  'zh-price-anchor': {
    kind: 'market',
    url: null,
    fetched: '2026-11-26',
    proves: "No Chinese card in these lines has a recorded sale: every value is the same card's English printing (the cheapest plain listing), an upper bound, scaled down where a pack would otherwise exceed 85% of its ¥10 sticker.",
  },
  'zh-art-policy': {
    kind: 'internal',
    url: null,
    fetched: '2026-11-29',
    proves: 'Two Chinese lines still show another printing of the same illustration: Black Bolt, White Flare and Collection 151 (533 cards, of which only the 2 China-only Special Illustration Rares have their own scan) and Vivid Portrayals (286). Every Gem Pack card (1,175), every one of the 880 Sword & Shield cards and all 167 of Ancient Times, Future Progress ships a Simplified Chinese scan of its own.',
  },
  // CSV1's three pages. The publisher states the wrapper and the foil counts, 52poke
  // prints the price, the box counts and the production-ratio tables, and TCG
  // Collector supplies one picture per printed number.
  'bulba-csv1': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Ancient_Times,_Future_Progress_(ATCG)',
    fetched: '2026-11-29',
    proves: "Ancient Times, Future Progress (ATCG) on Bulbapedia: the 167-card list over a printed /127 (127 plus 40 secrets), its printed rarity abbreviations, and the set's two booster pack types with the foils each guarantees.",
  },
  'cn-official-csv1': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/15585.html',
    fetched: '2026-11-29',
    proves: 'The publisher\u2019s product page for 亘古开来 (2024-12-22): the wrapper in its own words \u2014 two pack sizes, \u201c5张装内包含1张闪卡，20张装内则包含6张闪卡\u201d \u2014 a five-card pack with one foil and a twenty-card pack with six, plus the Poké Ball and Master Ball pattern foils for C/U/R cards.',
  },
  'poke52-csv1': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/亘古开来（TCG）',
    fetched: '2026-11-29',
    proves: 'The 52poke spec sheet for 亘古开来: ¥10 for the five-card pack and ¥50 for the twenty-card pack, 15 and 6 packs to a box, five or twenty cards a pack, and a 生产配比 row for each pack size (80.00/14.53/4.74/0.73 and 70.00/22.99/6.01/1.00) beside its 种类 counts of 55/43/15/14/8/17/11/4.',
  },
  'bulba-csv2': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Miracle_Journey_(ATCG)',
    fetched: '2026-11-29',
    proves: 'Miracle Journey (ATCG) on Bulbapedia: the 163-card list over a printed /128 (128 plus 35 secrets), its printed rarity abbreviations, the wrapper in the set’s own words — a 5-card pack where one card is Reverse Holofoil or R or higher, a 20-card pack with six — and the note that all 115 common, uncommon and rare cards were printed with Poké Ball and Master Ball reverse motifs.',
  },
  'cn-official-csv2': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/2025022102.html',
    fetched: '2026-11-29',
    proves: 'The publisher’s product page for 奇迹启程: the 商品规格 table — 建议零售价 5张装 10元/包（包含1张闪卡）, 20张装 50元/包（包含6张闪卡）, released 2025-03-21 at 10:00.',
  },
  'poke52-csv2': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/奇迹启程（TCG）',
    fetched: '2026-11-29',
    proves: 'The 52poke spec sheet for 奇迹启程: 128+35 cards, ¥10 for the five-card pack and ¥50 for the twenty-card pack, 15 and 6 packs to a box, five or twenty cards a pack, and a 生产配比 row per pack size (80.00/14.53/4.74/0.73 and 70.00/22.99/6.01/1.00) beside its 种类 counts of 57/47/11/13/8/15/8/4.',
  },
  'csv2-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-29',
    proves: 'The two production-ratio rows on 52poke’s 奇迹启程 page, transcribed: the five-card pack at 80.00 / 14.53 / 4.74 / 0.73 and the twenty-card pack at 70.00 / 22.99 / 6.01 / 1.00, each summing to the wrapper its 规格 section describes.',
  },
  'tcc-csv2': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11775/miracle-journey',
    fetched: '2026-11-29',
    proves: 'TCG Collector’s Miracle Journey (Chinese TCG) list: 163 pictures, each title naming its own printed number, so every card maps to its own Simplified Chinese scan.',
  },
  // CSV3's four pages. Same shape as the two sets before it: the publisher states the
  // wrapper, 52poke prints the price, the box counts and both ratio rows, Bulbapedia
  // lists the cards, and TCG Collector supplies one picture per printed number.
  'bulba-csv3': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Fearless_Terastal_(ATCG)',
    fetched: '2026-11-29',
    proves: "Fearless Terastal (ATCG) on Bulbapedia: 165 cards over a printed /130 (130 plus 35 secrets), its printed rarity abbreviations, the wrapper in the set's own words — a 5-card pack where one card is Reverse Holofoil or R or higher, a 20-card pack with six — and the note that all 130 common, uncommon and rare cards were printed with Poké Ball and Master Ball reverse motifs. Its card list prints U for Jumpluff 003/130 and Glimmora 079/130 where its own card pages name Rare.",
  },
  'cn-official-csv3': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/15514.html',
    fetched: '2026-11-29',
    proves: 'The publisher’s product page for 无畏太晶: the 商品规格 table — 建议零售价 5张装：10元/包（包含1张闪卡）, 20张装：50元/包（包含6张闪卡）, released 2025-05-16 at 10:00 — a five-card pack with one foil and a twenty-card pack with six.',
  },
  'poke52-csv3': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/无畏太晶（TCG）',
    fetched: '2026-11-29',
    proves: 'The 52poke spec sheet for 无畏太晶: 130+35 cards, ¥10 for the five-card pack and ¥50 for the twenty-card pack, 15 and 6 packs to a box, five or twenty cards a pack, and a 生产配比 row per pack size (80.00/14.53/4.74/0.73 and 70.00/22.99/6.01/1.00) beside its 种类 counts of 56/47/13/14/8/15/8/4.',
  },
  'csv3-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-29',
    proves: 'The two production-ratio rows on 52poke’s 无畏太晶 page, transcribed: the five-card pack at 80.00 / 14.53 / 4.74 / 0.73 and the twenty-card pack at 70.00 / 22.99 / 6.01 / 1.00, each summing to the wrapper its 规格 section describes.',
  },
  'tcc-csv3': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11776/fearless-terastal',
    fetched: '2026-11-29',
    proves: "TCG Collector's Fearless Terastal (Chinese TCG) list: 165 pictures, each title naming its own printed number, so the page maps every card to its own Simplified Chinese scan — and its card URLs spell the three names the Chinese list abbreviates (Flaaffy, Houndour, Flamigo).",
  },
  // CSV4's four pages, same shape as the three before it.
  'bulba-csv4': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Bonus_Round_(ATCG)',
    fetched: '2026-11-29',
    proves: "Bonus Round (ATCG) on Bulbapedia: 165 cards over a printed /129 (129 plus 36 secrets), its printed rarity abbreviations, the wrapper in the set's own words — a 5-card pack where one card is Reverse Holofoil or R or higher, a 20-card pack with six — the note that all 129 common, uncommon and rare cards were printed with Poké Ball and Master Ball reverse motifs, and the three Simplified Chinese exclusives (Gholdengo ex 162 HR, Maushold ex 158 SAR, Rika 159 SAR). Its card list prints U for Parasol Lady 124/129 and Boss's Orders 125/129 where its own card pages name Common and Rare.",
  },
  'cn-official-csv4': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/2025060802.html',
    fetched: '2026-11-29',
    proves: 'The publisher’s product page for 嘉奖回合: the 商品规格 table — 建议零售价 5张装：10元/包（包含1张闪卡）, 20张装：50元/包（包含6张闪卡）, released 2025-07-18 — a five-card pack with one foil and a twenty-card pack with six.',
  },
  'poke52-csv4': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/嘉奖回合（TCG）',
    fetched: '2026-11-29',
    proves: 'The 52poke spec sheet for 嘉奖回合: 129+36 cards, ¥10 for the five-card pack and ¥50 for the twenty-card pack, 15 and 6 packs to a box, five or twenty cards a pack, and a 生产配比 row per pack size (80.00/14.53/4.74/0.73 and 70.00/22.99/6.01/1.00) beside its 种类 counts of 57/44/14/14/8/15/9/4.',
  },
  'csv4-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-29',
    proves: 'The two production-ratio rows on 52poke’s 嘉奖回合 page, transcribed: the five-card pack at 80.00 / 14.53 / 4.74 / 0.73 and the twenty-card pack at 70.00 / 22.99 / 6.01 / 1.00, each summing to the wrapper its 规格 section describes.',
  },
  'tcc-csv4': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11782/bonus-round',
    fetched: '2026-11-29',
    proves: "TCG Collector's Bonus Round (Chinese TCG) list: 165 pictures, each title naming its own printed number, so every card maps to its own Simplified Chinese scan — and its card pages give the rarities its list and Bulbapedia's disagree about (124 Common, 125 Rare).",
  },
  // CSV5's four pages. The line carries more than one name here: the publisher and 52poke
  // call it 黑晶炽诚, Bulbapedia translates that as Ardent Obsidian, and TCG Collector files
  // the set as Dark Crystal Blaze — all three are cited so the name is not a choice made here.
  'bulba-csv5': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Ardent_Obsidian_(ATCG)',
    fetched: '2026-11-29',
    proves: "Ardent Obsidian (ATCG) on Bulbapedia: 164 cards over a printed /129 (129 plus 35 secrets), its printed rarity abbreviations, and the two Simplified Chinese exclusives — a special illustration rare print of Larry at 157/129 and a hyper rare print of Defiance Band at 164/129.",
  },
  'cn-official-csv5': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/2025072701.html',
    fetched: '2026-11-29',
    proves: 'The publisher’s product page for 黑晶炽诚: the 商品规格 table — 建议零售价 5张装：10元/包（包含1张闪卡）, 20张装：50元/包（包含6张闪卡）, released 2025-09-12 — a five-card pack with one foil and a twenty-card pack with six.',
  },
  'poke52-csv5': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/黑晶炽诚（TCG）',
    fetched: '2026-11-29',
    proves: 'The 52poke spec sheet for 黑晶炽诚: 129+35 cards, ¥10 for the five-card pack and ¥50 for the twenty-card pack, 15 and 6 packs to a box, five or twenty cards a pack, and a 生产配比 row per pack size (80.00/14.53/4.74/0.73 and 70.00/22.99/6.01/1.00) beside its 种类 counts of 61/41/13/14/8/15/8/4.',
  },
  'csv5-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-29',
    proves: 'The two production-ratio rows on 52poke’s 黑晶炽诚 page, transcribed: the five-card pack at 80.00 / 14.53 / 4.74 / 0.73 and the twenty-card pack at 70.00 / 22.99 / 6.01 / 1.00, each summing to the wrapper its 规格 section describes.',
  },
  'tcc-csv5': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11785/dark-crystal-blaze',
    fetched: '2026-11-29',
    proves: "TCG Collector's Dark Crystal Blaze (Chinese TCG) list — the same set under its own English name, marked CSV5C: 164 pictures, each title naming its own printed number, so every card maps to its own Simplified Chinese scan.",
  },
  // CSV6's four pages. TCG Collector files the set as "True Mystery"; Bulbapedia's
  // translation of 真实玄虚 is Arcane Truth, and both names are cited.
  'bulba-csv6': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Arcane_Truth_(ATCG)',
    fetched: '2026-11-29',
    proves: "Arcane Truth (ATCG) on Bulbapedia: 163 cards over a printed /128 (128 plus 35 secrets), its printed rarity abbreviations, the note that most cards come from Ancient Roar and Future Flash, and the two Simplified Chinese exclusives — a special illustration rare print of Iron Hands ex at 152/128 and a hyper rare print of Pal Pad at 163/128.",
  },
  'cn-official-csv6': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/2025101901.html',
    fetched: '2026-11-29',
    proves: 'The publisher’s product page for 真实玄虚: the 商品规格 table — 建议零售价 5张装：10元/包（包含1张闪卡）, 20张装：50元/包（包含6张闪卡）, released 2025-11-07 — a five-card pack with one foil and a twenty-card pack with six.',
  },
  'poke52-csv6': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/真实玄虚（TCG）',
    fetched: '2026-11-29',
    proves: 'The 52poke spec sheet for 真实玄虚: 128+35 cards, ¥10 for the five-card pack and ¥50 for the twenty-card pack, 15 and 6 packs to a box, five or twenty cards a pack, and a 生产配比 row per pack size (80.00/14.53/4.74/0.73 and 70.00/22.99/6.01/1.00) beside its 种类 counts of 61/41/13/13/8/15/8/4.',
  },
  'csv6-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-29',
    proves: 'The two production-ratio rows on 52poke’s 真实玄虚 page, transcribed: the five-card pack at 80.00 / 14.53 / 4.74 / 0.73 and the twenty-card pack at 70.00 / 22.99 / 6.01 / 1.00, each summing to the wrapper its 规格 section describes.',
  },
  'tcc-csv6': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11790/true-mystery',
    fetched: '2026-11-29',
    proves: "TCG Collector's True Mystery (Chinese TCG) list — the same set under its own English name, marked CSV6C and dated Nov 07, 2025: 163 pictures, each title naming its own printed number, so every card maps to its own Simplified Chinese scan.",
  },
  // CSV7's four pages. Its ratio row is the first of the line that is not the six
  // sets' 80.00 / 14.53 / 4.74 / 0.73, so the spec-sheet claim transcribes that row.
  'bulba-csv7': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Blade_Awakening_(ATCG)',
    fetched: '2026-11-29',
    proves: "Blade Awakening (ATCG) on Bulbapedia: 259 cards over a printed /204 (204 plus 55 secrets), its printed rarity abbreviations, and the one Simplified Chinese exclusive — a special illustration rare print of Ciphermaniac's Codebreaking at 245/204. Its 176/204 row carries the ACE grade as an image alt, the first set of this line to print one.",
  },
  'cn-official-csv7': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/19812.html',
    fetched: '2026-11-29',
    proves: 'The publisher’s product page for 利刃猛醒: the 商品规格 table — 建议零售价 5张装：10元/包（包含1张闪卡）, 20张装：50元/包（包含6张闪卡）, released 2026-01-16 — a five-card pack with one foil and a twenty-card pack with six.',
  },
  'poke52-csv7': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/利刃猛醒（TCG）',
    fetched: '2026-11-29',
    proves: 'The 52poke spec sheet for 利刃猛醒: 204+55 cards, ¥10 for the five-card pack and ¥50 for the twenty-card pack, 15 and 6 packs to a box, five or twenty cards a pack, a 生产配比 row per pack size (80.00/13.82/5.45/0.73 and 70.00/22.11/6.89/1.00), its 种类 counts of 90/63/20/22/6/9/26/14/9, and the nine ACE cards numbered 176, 178, 180, 181, 183, 186, 187, 189 and 203.',
  },
  'csv7-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-29',
    proves: 'The two production-ratio rows on 52poke’s 利刃猛醒 page, transcribed: the five-card pack at 80.00 / 13.82 / 5.45 / 0.73 and the twenty-card pack at 70.00 / 22.11 / 6.89 / 1.00 — the first row of the line that differs from 80.00 / 14.53 / 4.74 / 0.73.',
  },
  'tcc-csv7': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11792/blade-awakening',
    fetched: '2026-11-29',
    proves: "TCG Collector's Blade Awakening (Chinese TCG) list, marked CSV7C and dated January 16, 2026: 259 pictures, each title naming its own printed number, so every card maps to its own Simplified Chinese scan.",
  },
  // CSV8's six pages. It prints Blade Awakening's ratio row, so the spec-sheet claim
  // transcribes the same numbers, and one rarity is corrected from two agreeing tables.
  'bulba-csv8': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Sparkling_Fable_(ATCG)',
    fetched: '2026-11-29',
    proves: "Sparkling Fable (ATCG) on Bulbapedia: 264 cards over a printed /207 (207 plus 57 secrets), its printed rarity abbreviations, the nine ACE SPEC cards, and the one Simplified Chinese exclusive — a special illustration rare print of Carmine at 255/207. Its list prints U for Caretaker 194/207, which two other tables call Common.",
  },
  'cn-official-csv8': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/20627.html',
    fetched: '2026-11-29',
    proves: 'The publisher’s product page for 璀璨诡幻: the 商品规格 table — 建议零售价 5张装：10元/包（包含1张闪卡）, 20张装：50元/包（包含6张闪卡）, released 2026年3月13日10时起 — a five-card pack with one foil and a twenty-card pack with six.',
  },
  'poke52-csv8': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/璀璨诡幻（TCG）',
    fetched: '2026-11-29',
    proves: 'The 52poke spec sheet for 璀璨诡幻: 207+57 cards, ¥10 for the five-card pack and ¥50 for the twenty-card pack, 15 and 6 packs to a box, five or twenty cards a pack, a 生产配比 row per pack size (80.00/13.82/5.45/0.73 and 70.00/22.11/6.89/1.00), its 种类 counts of 93/61/22/22/6/9/28/14/9, and its own card table printing C for 194/207 管理员.',
  },
  'csv8-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-29',
    proves: 'The two production-ratio rows on 52poke’s 璀璨诡幻 page, transcribed: the five-card pack at 80.00 / 13.82 / 5.45 / 0.73 and the twenty-card pack at 70.00 / 22.11 / 6.89 / 1.00 — the same row Blade Awakening prints, not the six earlier sets’ 80.00 / 14.53 / 4.74 / 0.73.',
  },
  'tcc-csv8': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11802/brilliant-illusions',
    fetched: '2026-11-29',
    proves: "TCG Collector's Chinese list for this set, marked CSV8C and dated March 13, 2026 under the name Brilliant Illusions: 264 pictures, each title naming its own printed number, so every card maps to its own Simplified Chinese scan.",
  },
  'dataset-csv8': {
    kind: 'list',
    url: 'https://pokemonlore.com/chinese-tcg-cards/csv8c',
    fetched: '2026-11-29',
    proves: 'The PTCG-CHS-Datasets mirror of the official Simplified Chinese card database: 264 numbered cards and 616 print-and-rarity variants, its per-card rows giving number, Chinese name, rarity and image, and its 194/207 管理员 row reading C.',
  },
  // CSV9's six pages. It prints the same ratio row as the two sets before it, so the
  // spec-sheet claim transcribes that row again — the row is a fact of each set's page.
  'bulba-csv9': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Stellar_Crystal_(ATCG)',
    fetched: '2026-11-29',
    proves: "Stellar Crystal (ATCG) on Bulbapedia: 266 cards over a printed /208 (208 plus 58 secrets), its printed rarity abbreviations, the nine ACE-grade cards, and the one Simplified Chinese exclusive — a special illustration rare print of Lisia's Appeal at 257/208, drawn by En Morikura, where the English set's special illustration rare of the same card is by Nobusawa and Mochipuyo.",
  },
  'cn-official-csv9': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/21383.html',
    fetched: '2026-11-29',
    proves: 'The publisher’s product page for 星彩晶璃: the 商品规格 table — 建议零售价 5张装：10元/包（包含1张闪卡）, 20张装：50元/包（包含6张闪卡）, released 2026年5月15日10时起 — a five-card pack with one foil and a twenty-card pack with six.',
  },
  'poke52-csv9': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/星彩晶璃（TCG）',
    fetched: '2026-11-29',
    proves: 'The 52poke spec sheet for 星彩晶璃: 208+58 cards, ¥10 for the five-card pack and ¥50 for the twenty-card pack, 15 and 6 packs to a box, five or twenty cards a pack, a 生产配比 row per pack size (80.00/13.82/5.45/0.73 and 70.00/22.11/6.89/1.00), and its 种类 counts of 92/65/20/22/6/9/27/16/9.',
  },
  'csv9-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-29',
    proves: 'The two production-ratio rows on 52poke’s 星彩晶璃 page, transcribed: the five-card pack at 80.00 / 13.82 / 5.45 / 0.73 and the twenty-card pack at 70.00 / 22.11 / 6.89 / 1.00 — the same row Blade Awakening and Sparkling Fable print, not the first six sets’ 80.00 / 14.53 / 4.74 / 0.73.',
  },
  'tcc-csv9': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11812/stellar-crystal',
    fetched: '2026-11-29',
    proves: "TCG Collector's Stellar Crystal (Chinese TCG) list, marked CSV9C and dated May 15, 2026: 266 pictures, each title naming its own printed number, so every card maps to its own Simplified Chinese scan.",
  },
  'dataset-csv9': {
    kind: 'list',
    url: 'https://pokemonlore.com/chinese-tcg-cards/csv9c',
    fetched: '2026-11-29',
    proves: 'The PTCG-CHS-Datasets mirror of the official Simplified Chinese card database: 266 numbered cards and 620 print-and-rarity variants, its per-card rows giving number, Chinese name, rarity and image.',
  },
  // CSV9.5's six pages. Its wrapper is not the line's — ten cards for ¥30, seven plain and
  // three foil — so the product page and the spec sheet are the claims that say so.
  'bulba-csv9pt5': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Terastal_Gathering_(ATCG)',
    fetched: '2026-11-30',
    proves: "Terastal Gathering (ATCG) on Bulbapedia: 259 cards over a printed /208 (208 plus 51 secrets), the set's printed rarity abbreviations, its ten-card wrapper with three or four foil cards, the 231 Terastal Fest ex and 28 Generations Start Deck cards it reprints, and the one Simplified Chinese exclusive — a special illustration rare print of Sylveon ex at 234/208.",
  },
  'cn-official-csv9pt5': {
    kind: 'page',
    url: 'https://web.archive.org/web/20260531154603/https://www.pokemon.cn/tcg/product/21997.html',
    fetched: '2026-11-30',
    proves: 'The publisher’s product page for 太晶盛聚 (archived 2026-05-31): the 商品规格 table — 建议零售价 10张装：30元/包（每包含有7张平卡+3张闪卡，或6张平卡+4张闪卡） — a ten-card pack at ¥30 with seven plain cards and three foil, or six and four, released 2026年6月12日10时起, and the note that the set adds 仙子伊布ex的另一张特别插画闪卡.',
  },
  'poke52-csv9pt5': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/太晶盛聚（TCG）',
    fetched: '2026-11-30',
    proves: 'The 52poke spec sheet for 太晶盛聚: 208+51 cards, “每包含有10张卡牌” with 7 plain and 3 foil (or 6 and 4), a 生产配比 row of 85.60/13.00/1.40, its 种类 counts of 61 C / 66 U / 44 R / 29 RR / 8 ACE / 28 Pokémon SAR / 12 SR / 6 trainer SAR / 5 UR, and the footnote that the ball-pattern and Master Ball prints are the C, U and R cards “内容相同，加工不同”.',
  },
  'csv9pt5-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-30',
    proves: 'The production-ratio row on 52poke’s 太晶盛聚 page, transcribed: 85.60% / 13.00% / 1.40% for the foil position, spanning C/U/R, then RR/ACE/ball patterns, then SAR/SR/UR — the set’s own row, not the line’s five-card 80.00/14.53/4.74/0.73.',
  },
  'tcc-csv9pt5': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11817/terastal-gathering',
    fetched: '2026-11-30',
    proves: "TCG Collector's Terastal Gathering (Chinese TCG) list: 259 pictures, each title naming its own printed number, so every card maps to its own Simplified Chinese scan.",
  },
  'dataset-csv9pt5': {
    kind: 'list',
    url: 'https://pokemonlore.com/chinese-tcg-cards/csv9-5c',
    fetched: '2026-11-30',
    proves: 'The PTCG-CHS-Datasets mirror of the official Simplified Chinese card database: 259 numbered cards and 601 print-and-rarity variants, its per-card rows giving number, Chinese name, rarity and image — and its 067/208 and 103/208 rows reading U where Bulbapedia’s list prints R, which is the only reading its 61 C / 66 U / 44 R totals allow.',
  },
  'bulba-csv10': {
    kind: 'list',
    url: 'https://bulbapedia.bulbagarden.net/wiki/Together_in_Pursuit_of_Glory_(ATCG)',
    fetched: '2026-11-30',
    proves: "Together in Pursuit of Glory (ATCG) on Bulbapedia: 287 cards over a printed /222 (222 plus 65 secrets), the set's printed rarity abbreviations, its five-card and twenty-card wrappers with one and six foil cards, the four Japanese releases it amalgamates (94 Battle Partners, 72 Hot Wind Arena, 100 Glory of the Rocket Gang, 18 from two ex Starter Sets, 2 SV-P promos), and the one Simplified Chinese exclusive — a special illustration rare print of Brock's Scouting at 276/222.",
  },
  'cn-official-csv10': {
    kind: 'page',
    url: 'https://www.pokemon.cn/tcg/product/20012.html',
    fetched: '2026-11-30',
    proves: 'The publisher’s product page for 共逐荣光: the 商品规格 table — 建议零售价 5张装：10元/包（包含1张闪卡） 20张装：50元/包（包含6张闪卡） — a five-card pack at ¥10 with one foil and a twenty-card pack at ¥50 with six, released 2026年7月16日10时起, and the coin set that prints the ball-pattern : Master Ball pattern ratio as 99:1.',
  },
  'poke52-csv10': {
    kind: 'page',
    url: 'https://wiki.52poke.com/wiki/共逐荣光（TCG）',
    fetched: '2026-11-30',
    proves: 'The 52poke spec sheet for 共逐荣光: 222+65 cards, 发售价格 5张装 10元 and 20张装 50元, 每盒包数 5张装 15 and 20张装 6, 每包卡数 5 and 20, its 种类 counts of 98 C / 71 U / 29 R / 24 RR / 6 AR / 33 SR / 18 SAR / 8 UR (with the two 198-card ball-pattern columns being those C/U/R cards reprinted), and a 生产配比 row for each pack size.',
  },
  'csv10-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-30',
    proves: 'The two production-ratio rows on 52poke’s 共逐荣光 page, transcribed with their colspans: the five-card pack at 80.00% (C, U), 14.01% (Poké Ball pattern, R), 5.26% (RR, AR, Master Ball pattern) and 0.73% (SR, SAR, UR), and the twenty-card pack at 70.00 / 22.35 / 6.65 / 1.00 over the same column groups.',
  },
  'tcc-csv10': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11933/chasing-glory',
    fetched: '2026-11-30',
    proves: "TCG Collector's Chasing Glory (Chinese TCG) list: 287 pictures, each title naming its own printed number, so every card maps to its own Simplified Chinese scan.",
  },
  'dataset-csv10': {
    kind: 'list',
    url: 'https://pokemonlore.com/chinese-tcg-cards/csv10c',
    fetched: '2026-11-30',
    proves: 'The PTCG-CHS-Datasets mirror of the official Simplified Chinese card database for CSV10C: 287 numbered cards and 683 print-and-rarity variants, its per-card rows giving number, Chinese name, HP, rarity and the ball- and Master-Ball pattern variants of each C, U and R row.',
  },
  'bulba-csv10-art': {
    kind: 'image',
    url: 'https://archives.bulbagarden.net/wiki/File:CSV10_Booster_5_Pack.png',
    fetched: '2026-12-02',
    proves:
      'The five-card 共逐荣光 wrapper as it is sold — the CSV10C packet with 随机封入5张卡牌 printed on it, five cards including one foil — together with the set’s wide logo (CSV10_Logo_SC.png) and its crest (SetSymbolCSV10.png) on the same wiki, re-encoded for the shop. No picture of the fifteen-pack box is published in these files, which is why none is claimed.',
  },
  'csv1-ratios': {
    kind: 'spec-sheet',
    url: null,
    fetched: '2026-11-29',
    proves: 'The two production-ratio rows on 52poke\u2019s 亘古开来 page, transcribed: the five-card pack at 80.00 / 14.53 / 4.74 / 0.73 and the twenty-card pack at 70.00 / 22.99 / 6.01 / 1.00, each beside the same 种类 counts, and each summing to the wrapper its product page states.',
  },
  'tcc-csv1': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11767/eternal-birth',
    fetched: '2026-11-29',
    proves: "TCG Collector's Eternal Birth (Chinese TCG) card list: 167 pictures, each title naming its own printed number (\"Pineco (Eternal Birth 001/127)\"), so the page maps every card to its own Simplified Chinese scan.",
  },
  // The six Sword & Shield sets' own scans. Each page is a Chinese card list whose
  // grid image title carries the card's printed number, which is the mapping the
  // scraper reads (tmp/cs-art-tcc.py) - so the page is the evidence that picture N
  // is card N, not just that N pictures exist.
  'tcc-cs5a': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11747/brave-stars-charm',
    fetched: '2026-11-29',
    proves: "TCG Collector's 'Brave Stars (Charm) card list (Chinese TCG)': 176 cards, each image title naming its own printed number (\"Charmander (Brave Stars (Charm) 001/127)\"), so the page maps every card to a Chinese scan.",
  },
  'tcc-cs5b': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11748/brave-stars-brave',
    fetched: '2026-11-29',
    proves: "TCG Collector's 'Brave Stars (Brave) card list (Chinese TCG)': 178 cards, each image title naming its own printed number, so the page maps every card to a Chinese scan.",
  },
  'tcc-cs5pt5': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11755/shadow-of-glory',
    fetched: '2026-11-29',
    proves: "TCG Collector's 'Shadow of Glory card list (Chinese TCG)' - Overshadowed Radiance, 89 cards: each image title names its own printed number, so the page maps every card to a Chinese scan.",
  },
  'tcc-cs6a': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11756/shadow-of-the-blue-sea-roar',
    fetched: '2026-11-29',
    proves: "TCG Collector's 'Shadow of the Blue Sea (Roar) card list (Chinese TCG)' - Marine Shadow Roar, 169 cards: each image title names its own printed number, so the page maps every card to a Chinese scan.",
  },
  'tcc-cs6b': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11757/shadow-of-the-blue-sea-banish',
    fetched: '2026-11-29',
    proves: "TCG Collector's 'Shadow of the Blue Sea (Banish) card list (Chinese TCG)' - Marine Shadow Banish, 172 cards: each image title names its own printed number, so the page maps every card to a Chinese scan.",
  },
  'tcc-cs6pt5': {
    kind: 'page',
    url: 'https://www.tcgcollector.com/sets/11760/victory-star-guide',
    fetched: '2026-11-29',
    proves: "TCG Collector's 'Victory Star Guide card list (Chinese TCG)' - Victory Lodestar, 96 cards: each image title names its own printed number, so the page maps every card to a Chinese scan.",
  },
}

// The 21 China-only scans. Nineteen shipped from Bulbapedia through the Wayback
// Machine and their urls are in tmp/cs/art.json; two the wiki never captured came
// from KrystalKollektz's card lists, at the pages that were fetched.
const SCANS = Object.fromEntries(
  art.report.map((r) => [
    `scan-${r.cardId}`,
    {
      kind: 'scan',
      url: r.src,
      fetched: '2026-11-26',
      proves: `The China-only ${r.name} illustration as the Chinese ${r.half} card prints it, scanned from that card's Bulbapedia article through the Wayback Machine.`,
    },
  ]),
)
for (const [cardId, name, half, url] of [
  [
    'cs5b-001',
    'Bulbasaur',
    'Gallant Galaxy Brave 1',
    'https://krystalkollectz.com/blogs/cardlists/brave-stars-set-b-pokemon-card-list-simplified-chinese-krystalkollectz',
  ],
  [
    'cs5pt5-015',
    'Radiant Blastoise',
    'Overshadowed Radiance 15',
    'https://krystalkollectz.com/blogs/cardlists/shadowofglorycardlist',
  ],
]) {
  SCANS[`scan-${cardId}`] = {
    kind: 'scan',
    url,
    fetched: '2026-11-26',
    proves: `The China-only ${name} illustration as the Chinese ${half} card prints it, taken from KrystalKollektz's card list because Bulbapedia never captured this print.`,
  }
}

const ZH_SETS = {
  cbb1: ['bulba-gem-1', 'gem-ratios', 'zh-wrapper'],
  cbb2: ['bulba-gem-2', 'gem-ratios', 'zh-wrapper'],
  cbb3: ['bulba-gem-3', 'gem-ratios', 'zh-wrapper'],
  cbb4: ['bulba-gem-4', 'gem-ratios', 'zh-wrapper'],
  cbb5: ['bulba-gem-5', 'gem-ratios', 'zh-wrapper'],
  cbb6: ['bulba-gem-6', 'gem-ratios', 'zh-wrapper'],
  cbb7: ['bills-gem-7', 'gem-ratios', 'zh-wrapper'],
  csv10pt5: ['bulba-bb', 'bb-ratios', 'zh-wrapper'],
  csv10pt6: ['bulba-bb', 'bb-ratios', 'zh-wrapper'],
  csv151c: ['bulba-151', 'c151-ratios', 'zh-wrapper'],
  // Vivid Portrayals is written by its own emitter, but its sources live here: a
  // row with no set source leaves its sets and products resolving no claim.
  cs2a: ['bulba-cs2', 'cs-ratios', 'zh-wrapper', 'zh-art-policy'],
  cs2b: ['bulba-cs2', 'cs-ratios', 'zh-wrapper', 'zh-art-policy'],
  csv1: ['bulba-csv1', 'cn-official-csv1', 'poke52-csv1', 'csv1-ratios', 'tcc-csv1'],
  csv2: ['bulba-csv2', 'cn-official-csv2', 'poke52-csv2', 'csv2-ratios', 'tcc-csv2'],
  csv3: ['bulba-csv3', 'cn-official-csv3', 'poke52-csv3', 'csv3-ratios', 'tcc-csv3'],
  csv4: ['bulba-csv4', 'cn-official-csv4', 'poke52-csv4', 'csv4-ratios', 'tcc-csv4'],
  csv5: ['bulba-csv5', 'cn-official-csv5', 'poke52-csv5', 'csv5-ratios', 'tcc-csv5'],
  csv6: ['bulba-csv6', 'cn-official-csv6', 'poke52-csv6', 'csv6-ratios', 'tcc-csv6'],
  csv7: ['bulba-csv7', 'cn-official-csv7', 'poke52-csv7', 'csv7-ratios', 'tcc-csv7'],
  csv8: ['bulba-csv8', 'cn-official-csv8', 'poke52-csv8', 'csv8-ratios', 'tcc-csv8', 'dataset-csv8'],
  csv9: ['bulba-csv9', 'cn-official-csv9', 'poke52-csv9', 'csv9-ratios', 'tcc-csv9', 'dataset-csv9'],
  csv9pt5: ['bulba-csv9pt5', 'cn-official-csv9pt5', 'poke52-csv9pt5', 'csv9pt5-ratios', 'tcc-csv9pt5', 'dataset-csv9pt5'],
  csv10: ['bulba-csv10', 'cn-official-csv10', 'poke52-csv10', 'csv10-ratios', 'tcc-csv10', 'dataset-csv10', 'bulba-csv10-art'],
  cs5a: ['bulba-cs5a', 'cs-ratios', 'zh-wrapper', 'folio-census', 'tcc-cs5a'],
  cs5b: ['bulba-cs5b', 'cs-ratios', 'zh-wrapper', 'folio-census', 'tcc-cs5b'],
  cs5pt5: ['bulba-cs5pt5', 'cs-ratios', 'zh-wrapper', 'folio-census', 'tcc-cs5pt5'],
  cs6a: ['bulba-cs6a', 'cs-ratios', 'zh-wrapper', 'folio-census', 'tcc-cs6a'],
  cs6b: ['bulba-cs6b', 'cs-ratios', 'zh-wrapper', 'tcc-cs6b'],
  cs6pt5: ['bulba-cs6pt5', 'cs-ratios', 'zh-wrapper', 'folio-census', 'tcc-cs6pt5'],
}

const EN_SETS = {
  me6: ['serebii-dlr', 'upstream-gap', 'scrydex-art'],
  mep: ['tcgdex-mep', 'tcgcsv-mep', 'mep-art'],
}

/** Put `sources` / `cardSources` after the note, so the file still reads top-down. */
function ordered(data, sources, cardSources) {
  const out = {}
  for (const [k, v] of Object.entries(data)) {
    // A re-run must not carry the previous registry across and overwrite the new
    // one; both keys are written below.
    if (k === 'sources' || k === 'cardSources') continue
    out[k] = v
    if (k === 'note') {
      out.sources = Object.entries(sources).map(([id, s]) => ({ id, ...s }))
      out.cardSources = cardSources
    }
  }
  return out
}

function write(file, sources, cardSources, setSources, cardSourcesById, productSources) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  // A claim another emitter registers itself (emit-cs2's bulba-cs2) is not this
  // script's to delete: rewriting the registry must not depend on which emitter ran
  // last, or a rebuild here silently drops the citation the other rows point at.
  const kept = (data.sources ?? []).filter((s) => !(s.id in sources))
  sources = { ...sources, ...Object.fromEntries(kept.map((s) => [s.id, s])) }
  const out = ordered(data, sources, cardSources)
  out.sets = data.sets.map((s) => ({ ...s, sources: setSources[s.id] }))
  out.cards = data.cards.map((c) => (cardSourcesById[c.id] ? { ...c, sources: cardSourcesById[c.id] } : c))
  out.products = data.products.map((p) => (productSources[p.id] ? { ...p, sources: productSources[p.id] } : p))
  fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n')
  console.log(`${file}: ${out.sets.length} set(s), ${out.cards.length} card(s), ${out.products.length} product(s), ${out.sources.length} source(s)`)
}

write(
  'server/catalog/releases/en.json',
  EN_SOURCES,
  ['en-price'],
  EN_SETS,
  {},
  Object.fromEntries(
    JSON.parse(fs.readFileSync('server/catalog/releases/en.json', 'utf8'))
      .products.filter((p) => !['me6', 'mep'].includes(p.set_id))
      .map((p) => [p.id, ['wave4-products']]),
  ),
)

write(
  'server/catalog/releases/zh-cn.json',
  { ...ZH_SOURCES, ...SCANS },
  ['zh-price-anchor', 'zh-art-policy'],
  ZH_SETS,
  Object.fromEntries(Object.keys(SCANS).map((id) => [id.replace(/^scan-/, ''), [id]])),
  {},
)
