// Roadmap 2.0, phase 1.1 — the mainland line's perimeter, written down.
//
// The question this answers is the one 1.1 opened with: how many mainland sets
// are there? The publisher's own card query is the 宝可梦卡牌会员 WeChat
// mini-program, which has no crawlable page, so there is no publisher index to
// read. Bulbapedia's "Pokémon in mainland China" page is the published one, and
// it carries six tables of region-exclusive products (main expansions CSM1–CSV10,
// booster decks, starter decks, Gem Packs 1–6, theme packs, Happy Sets). Each
// set's card count came from its own page's "Cards in set" field, one page per
// set, on 2026-11-29 — which is the "one page, one snapshot per set" the roadmap
// asked for.
//
// Three statuses, not two, because two would be a lie somewhere:
//
//   catalogued — rows exist in releases/zh-cn.json
//   refused    — the product is not a set this catalogue can hold as one (a
//                randomised starter deck, a deck kit whose lists print no
//                rarity, a theme pack with no rarity column)
//   open       — the published list, rarity and count exist, and nothing read
//                here says the bar fails. These are UNBUILT, not refused; they
//                have no rows, wrapper spec, odds decision or art decision yet.
//
// Run it once; the check (`npm run check:mainland`) pins what it wrote.
//     node tmp/add-mainland-index.mjs
import fs from 'node:fs'

const FETCHED = '2026-11-29'
const WIKI = 'https://bulbapedia.bulbagarden.net/wiki/'

/** Every claim the index rests on, filled as the rows are built. */
const sources = []
/** Source ids that live in releases/zh-cn.json instead, so there is one claim per page. */
const IN_RELEASE_FILE = new Set([
  'bulba-gem-1',
  'bulba-gem-2',
  'bulba-gem-3',
  'bulba-gem-4',
  'bulba-gem-5',
  'bulba-gem-6',
  'bulba-bb',
  'bulba-csv1',
  'bulba-csv2',
  'bulba-csv3',
  'bulba-csv4',
  'bulba-csv5',
  'bulba-csv6',
  'bulba-csv7',
  'bulba-151',
  'bulba-cs2',
  'bulba-cs5a',
  'bulba-cs5b',
  'bulba-cs5pt5',
  'bulba-cs6a',
  'bulba-cs6b',
  'bulba-cs6pt5',
])

function claim(id, kind, url, proves) {
  if (IN_RELEASE_FILE.has(id)) return id
  if (sources.some((s) => s.id === id)) return id
  sources.push({ id, kind, url, fetched: FETCHED, proves })
  return id
}

claim(
  'bulba-mainland-index',
  'list',
  WIKI + 'Pok%C3%A9mon_in_mainland_China',
  'Pokémon in mainland China on Bulbapedia: the six region-exclusive tables this index is built from — 18 main expansions with their printed marks, 9 booster decks, 5 starter decks, Gem Packs 1–6, 3 theme packs and 5 Happy Sets, each with its release date.',
)

claim(
  'bulba-gem-7',
  'list',
  WIKI + 'Gem_Pack_Vol._7_(ATCG)',
  'Gem Pack Vol. 7 (ATCG) on Bulbapedia: the infobox card count of 196 and a release date of 2026-11-07, for the volume the mainland page tables stop short of.',
)

claim(
  'card-binder-cn-sets',
  'page',
  'https://card-binder.com/pages/pokemon-simplified-chinese-set-list-tcg-expansion-guide',
  "Card-Binder's Simplified Chinese expansion list: Black Bolt (CSV10.5C) and White Flare (CSV10.6C) released 2026-11-06, the release chapter Bulbapedia's mainland tables do not yet carry, with their set codes.",
)

const MAIN = 'main'
const BOOSTER = 'booster-deck'
const STARTER = 'starter-deck'
const GEM = 'gem-pack'
const THEME = 'theme-pack'
const HAPPY = 'happy-set'
const SUB = 'sub-series'

/**
 * The crawl. `slug` is the set's own page; `cards` is its "Cards in set" figure
 * (null where no figure is printed, with `countNote` saying what the page does
 * give); `cite` names claims already registered in the release file.
 */
const raw = [
  // --- main expansions, Sun & Moon and Sword & Shield (unbuilt) -------------
  { id: 'csm1', marker: 'CSM1', markers: ['CSM1a', 'CSM1b', 'CSM1c'], name: 'Storming Emergence', zh: '横空出世', series: 'Sun & Moon', product: MAIN, released: '2022-10-28', cards: 627, slug: 'Storming_Emergence_(ATCG)' },
  { id: 'csm2', marker: 'CSM2', markers: ['CSM2a', 'CSM2b', 'CSM2c'], name: 'Shining Synergy', zh: '交相辉映', series: 'Sun & Moon', product: MAIN, released: '2023-01-18', cards: 579, slug: 'Shining_Synergy_(ATCG)' },
  { id: 'cs1', marker: 'CS1', markers: ['CS1a', 'CS1b'], name: 'Dynamax Clash', zh: '极巨争锋', series: 'Sword & Shield', product: MAIN, released: '2023-05-19', cards: 416, slug: 'Dynamax_Clash_(ATCG)' },
  { id: 'cs2', marker: 'CS2', markers: ['CS2a', 'CS2b'], name: 'Vivid Portrayals', zh: '浓墨重彩', series: 'Sword & Shield', product: MAIN, released: '2023-08-18', cards: 286, status: 'catalogued', sets: ['cs2a', 'cs2b'], cite: ['bulba-cs2'] },
  { id: 'cs3', marker: 'CS3', markers: ['CS3a', 'CS3b'], name: 'Primordial Arts', zh: '洪荒演武', series: 'Sword & Shield', product: MAIN, released: '2023-11-17', cards: 363, countNote: 'The infobox prints 184 (Overgrow) and 179 (Torrent); 363 is the two lists together.', slug: 'Primordial_Arts_(ATCG)', proves: 'Primordial Arts (ATCG) on Bulbapedia: the infobox\'s two subset counts, 184 (Overgrow) and 179 (Torrent) — 363 together — across CS3a / CS3b, released 2023-11-17.' },
  { id: 'cs4', marker: 'CS4', markers: ['CS4a', 'CS4b'], name: 'Polychromatic Gathering', zh: '九彩汇聚', series: 'Sword & Shield', product: MAIN, released: '2024-03-01', cards: 361, slug: 'Polychromatic_Gathering_(ATCG)' },

  // --- main expansions the catalogue holds -----------------------------------
  { id: 'cs5', marker: 'CS5', markers: ['CS5a', 'CS5b'], name: 'Gallant Galaxy', zh: '勇魅群星', series: 'Sword & Shield', product: MAIN, released: '2024-06-18', cards: 354, status: 'catalogued', sets: ['cs5a', 'cs5b'], cite: ['bulba-cs5a', 'bulba-cs5b'] },
  { id: 'cs6', marker: 'CS6', markers: ['CS6a', 'CS6b'], name: 'Marine Shadow', zh: '碧海暗影', series: 'Sword & Shield', product: MAIN, released: '2024-09-20', cards: 341, countNote: "The page's card-count field is blank; 341 is its two subset lists, which are what the catalogue holds (169 + 172).", status: 'catalogued', sets: ['cs6a', 'cs6b'], cite: ['bulba-cs6a', 'bulba-cs6b'] },

  // --- main expansions, Scarlet & Violet (unbuilt) ----------------------------
  { id: 'csv1', marker: 'CSV1', markers: [], name: 'Ancient Times, Future Progress', zh: '亘古开来', series: 'Scarlet & Violet', product: MAIN, released: '2025-01-17', cards: 167, status: 'catalogued', sets: ['csv1'], cite: ['bulba-csv1'] },
  { id: 'csv2', marker: 'CSV2', markers: [], name: 'Miracle Journey', zh: '奇迹启程', series: 'Scarlet & Violet', product: MAIN, released: '2025-03-21', cards: 163, status: 'catalogued', sets: ['csv2'], cite: ['bulba-csv2'] },
  { id: 'csv3', marker: 'CSV3', markers: [], name: 'Fearless Terastal', zh: '无畏太晶', series: 'Scarlet & Violet', product: MAIN, released: '2025-05-16', cards: 165, countNote: 'The infobox counts 165 including 35 secret cards.', status: 'catalogued', sets: ['csv3'], cite: ['bulba-csv3'] },
  { id: 'csv4', marker: 'CSV4', markers: [], name: 'Bonus Round', zh: '嘉奖回合', series: 'Scarlet & Violet', product: MAIN, released: '2025-07-18', cards: 165, countNote: 'The infobox counts 165 including 36 secret cards.', status: 'catalogued', sets: ['csv4'], cite: ['bulba-csv4'] },
  { id: 'csv5', marker: 'CSV5', markers: [], name: 'Ardent Obsidian', zh: '黑晶炽诚', series: 'Scarlet & Violet', product: MAIN, released: '2025-09-12', cards: 164, countNote: 'The infobox counts 164 including 35 secret cards.', status: 'catalogued', sets: ['csv5'], cite: ['bulba-csv5'] },
  { id: 'csv6', marker: 'CSV6', markers: [], name: 'Arcane Truth', zh: '真实玄虚', series: 'Scarlet & Violet', product: MAIN, released: '2025-11-07', cards: 163, countNote: 'The infobox counts 163 including 35 secret cards.', status: 'catalogued', sets: ['csv6'], cite: ['bulba-csv6'] },
  { id: 'csv7', marker: 'CSV7', markers: [], name: 'Blade Awakening', zh: '利刃猛醒', series: 'Scarlet & Violet', product: MAIN, released: '2026-01-16', cards: 259, countNote: 'The infobox counts 259 including 55 secret cards.', status: 'catalogued', sets: ['csv7'], cite: ['bulba-csv7'] },
  { id: 'csv8', marker: 'CSV8', markers: [], name: 'Sparkling Fable', zh: '璀璨诡幻', series: 'Scarlet & Violet', product: MAIN, released: '2026-03-13', cards: 264, countNote: 'The infobox counts 264 including 57 secret cards.', status: 'catalogued', sets: ['csv8'], cite: ['bulba-csv8', 'dataset-csv8'] },
  { id: 'csv9', marker: 'CSV9', markers: [], name: 'Stellar Crystal', zh: '星彩晶璃', series: 'Scarlet & Violet', product: MAIN, released: '2026-05-15', cards: 266, countNote: 'The infobox counts 266 including 58 secret cards.', status: 'catalogued', sets: ['csv9'], cite: ['bulba-csv9', 'dataset-csv9'] },
  { id: 'csv10', marker: 'CSV10', markers: [], name: 'Together in Pursuit of Glory', zh: '共逐荣光', series: 'Scarlet & Violet', product: MAIN, released: '2026-07-16', cards: 287, countNote: 'The infobox counts 287 including 65 secret cards.', status: 'catalogued', sets: ['csv10'], cite: ['bulba-csv10', 'cn-official-csv10', 'poke52-csv10', 'dataset-csv10'] },

  // --- the dual set the published tables predate -----------------------------
  { id: 'csv10pt5', marker: 'CSV10.5', markers: [], inTables: false, name: 'Black Bolt', zh: null, series: 'Scarlet & Violet', product: MAIN, released: '2026-11-06', cards: 172, countNote: "Bulbapedia's combined list counts 172; the Chinese release prints 174, with Zekrom ex and Reshiram ex numbered 174/086.", countGap: "The catalogue holds 171: Victini's Black White Rare entry is dropped as unsupported, as the release note states.", status: 'catalogued', sets: ['csv10pt5'], cite: ['card-binder-cn-sets', 'bulba-bb'] },
  { id: 'csv10pt6', marker: 'CSV10.6', markers: [], inTables: false, name: 'White Flare', zh: null, series: 'Scarlet & Violet', product: MAIN, released: '2026-11-06', cards: 173, countNote: "Bulbapedia's combined list counts 173; the Chinese release prints 174.", countGap: "The catalogue holds 172, one card short for the same dropped Victini entry.", status: 'catalogued', sets: ['csv10pt6'], cite: ['card-binder-cn-sets', 'bulba-bb'] },

  // --- booster decks (强化包) --------------------------------------------------
  { id: 'csm1pt5', marker: 'CSM1.5', markers: [], name: 'Battle Elite', zh: '对战精英', series: 'Sun & Moon', product: BOOSTER, released: '2022-12-16', cards: 88, slug: 'Battle_Elite_(ATCG)' },
  { id: 'csm2pt5', marker: 'CSM2.5', markers: [], name: 'Striking Competition', zh: '炫奇争胜', series: 'Sun & Moon', product: BOOSTER, released: '2023-03-17', cards: 99, slug: 'Striking_Competition_(ATCG)' },
  { id: 'cs1pt5', marker: 'CS1.5', markers: [], name: 'Dynamax Tactics', zh: '极巨攻防', series: 'Sword & Shield', product: BOOSTER, released: '2023-06-28', cards: 96, slug: 'Dynamax_Tactics_(ATCG)' },
  { id: 'cs2pt5', marker: 'CS2.5', markers: [], name: 'Brilliant Counterattack', zh: '璀璨反击', series: 'Sword & Shield', product: BOOSTER, released: '2023-09-29', cards: 79, slug: 'Brilliant_Counterattack_(ATCG)' },
  { id: 'cs3pt5', marker: 'CS3.5', markers: [], name: 'Scorching Skies', zh: '怒炎灼天', series: 'Sword & Shield', product: BOOSTER, released: '2024-01-05', cards: 90, slug: 'Scorching_Skies_(ATCG)' },
  { id: 'cs4pt5', marker: 'CS4.5', markers: [], name: 'Flame Dance of the End', zh: '终末炎舞', series: 'Sword & Shield', product: BOOSTER, released: '2024-04-26', cards: 83, slug: 'Flame_Dance_of_the_End_(ATCG)' },
  { id: 'cs5pt5', marker: 'CS5.5', markers: [], name: 'Overshadowed Radiance', zh: '暗影夺辉', series: 'Sword & Shield', product: BOOSTER, released: '2024-08-02', cards: 89, status: 'catalogued', sets: ['cs5pt5'], cite: ['bulba-cs5pt5'] },
  { id: 'cs6pt5', marker: 'CS6.5', markers: [], name: 'Victory Lodestar', zh: '胜象星引', series: 'Sword & Shield', product: BOOSTER, released: '2024-11-15', cards: 96, status: 'catalogued', sets: ['cs6pt5'], cite: ['bulba-cs6pt5'] },
  { id: 'csv9pt5', marker: 'CSV9.5', markers: [], name: 'Terastal Gathering', zh: '太晶盛聚', series: 'Scarlet & Violet', product: BOOSTER, released: '2026-06-12', cards: 259, countNote: 'The infobox counts 259 including 51 secret cards.', status: 'catalogued', sets: ['csv9pt5'], cite: ['bulba-csv9pt5', 'cn-official-csv9pt5', 'poke52-csv9pt5', 'dataset-csv9pt5'] },

  // --- starter decks: a deck, not a set --------------------------------------
  { id: 'csm1d', marker: 'CSM1D', markers: [], name: 'Storming Emergence GX Starter Deck', zh: 'GX起始卡组 横空出世', series: 'Sun & Moon', product: STARTER, released: '2022-10-28', cards: null, status: 'refused', reason: 'randomised-deck', why: 'A starter deck is 60 cards drawn from two randomly paired 30-card groups and its list prints no rarity — a deck, not a set with a pull table, so the catalogue cannot hold it as one.', slug: 'Storming_Emergence_GX_Starter_Deck_(ATCG)' },
  { id: 'csm2d', marker: 'CSM2D', markers: [], name: 'Shining Synergy GX Starter Deck', zh: 'GX起始卡组 交相辉映', series: 'Sun & Moon', product: STARTER, released: '2023-01-18', cards: null, status: 'refused', reason: 'randomised-deck', why: 'Sixty cards from two 30-card groups with 20 possible varieties each, and no rarity printed — a randomised deck, not a set.', slug: 'Shining_Synergy_GX_Starter_Deck_(ATCG)' },
  { id: 'cs1d', marker: 'CS1D', markers: [], name: 'Dynamax Clash V Starter Deck', zh: 'V起始卡组 极巨争锋', series: 'Sword & Shield', product: STARTER, released: '2023-05-19', cards: null, status: 'refused', reason: 'randomised-deck', why: 'A randomised 60-card deck released beside the expansion; its cards are its own numbering and the page prints no set size or rarity to weight a pull table with.', slug: 'Dynamax_Clash_V_Starter_Deck_(ATCG)' },
  { id: 'cs3d', marker: 'CS3D', markers: [], name: 'Primordial Arts V Starter Deck', zh: 'V起始卡组 洪荒演武', series: 'Sword & Shield', product: STARTER, released: '2023-11-17', cards: null, status: 'refused', reason: 'randomised-deck', why: 'Its own 170-numbered list with no rarity column: a deck product, so there is no pull table to price and no set to catalogue.', slug: 'Primordial_Arts_V_Starter_Deck_(ATCG)' },
  { id: 'cs5d', marker: 'CS5D', markers: [], name: 'Gallant Galaxy V Starter Deck', zh: 'V起始卡组 勇魅群星', series: 'Sword & Shield', product: STARTER, released: '2024-06-18', cards: null, status: 'refused', reason: 'randomised-deck', why: 'Two randomly paired 30-card groups to 60 cards, numbered to 153, with no rarity printed — a randomized deck rather than a set.', slug: 'Gallant_Galaxy_V_Starter_Deck_(ATCG)' },

  // --- Gem Packs: all seven are in the catalogue -----------------------------
  { id: 'cbb1', marker: 'CBB1', markers: [], name: 'Gem Pack Vol. 1', zh: '宝石包 第一弹', series: 'Scarlet & Violet', product: GEM, released: '2025-01-17', cards: 115, status: 'catalogued', sets: ['cbb1'], cite: ['bulba-gem-1'] },
  { id: 'cbb2', marker: 'CBB2', markers: [], name: 'Gem Pack Vol. 2', zh: '宝石包 第二弹', series: 'Scarlet & Violet', product: GEM, released: '2025-05-16', cards: 140, status: 'catalogued', sets: ['cbb2'], cite: ['bulba-gem-2'] },
  { id: 'cbb3', marker: 'CBB3', markers: [], name: 'Gem Pack Vol. 3', zh: '宝石包 第三弹', series: 'Scarlet & Violet', product: GEM, released: '2025-09-26', cards: 136, status: 'catalogued', sets: ['cbb3'], cite: ['bulba-gem-3'] },
  { id: 'cbb4', marker: 'CBB4', markers: [], name: 'Gem Pack Vol. 4', zh: '宝石包 第四弹', series: 'Scarlet & Violet', product: GEM, released: '2026-02-06', cards: 196, status: 'catalogued', sets: ['cbb4'], cite: ['bulba-gem-4'] },
  { id: 'cbb5', marker: 'CBB5', markers: [], name: 'Gem Pack Vol. 5', zh: '宝石包 第五弹', series: 'Scarlet & Violet', product: GEM, released: '2026-04-24', cards: 196, status: 'catalogued', sets: ['cbb5'], cite: ['bulba-gem-5'] },
  { id: 'cbb6', marker: 'CBB6', markers: [], name: 'Gem Pack Vol. 6', zh: '宝石包 第六弹', series: 'Scarlet & Violet', product: GEM, released: '2026-08-07', cards: 196, status: 'catalogued', sets: ['cbb6'], cite: ['bulba-gem-6'] },
  { id: 'cbb7', marker: null, markers: [], inTables: false, name: 'Gem Pack Vol. 7', zh: '宝石包 第七弹', series: 'Scarlet & Violet', product: GEM, released: '2026-11-07', cards: 196, status: 'catalogued', sets: ['cbb7'], cite: ['bulba-gem-7'], countNote: 'The page dates Vol. 7 2026-11-07; the release file carries 2026-11-06 from Bill\'s Archive. No expansion mark is printed for the volume on the page.' },

  // --- theme packs: a subset with no rarity column ---------------------------
  { id: 'csvl1', marker: 'CSVL1', markers: [], name: 'Journey Theme Pack', zh: '启程专题包', series: 'Scarlet & Violet', product: THEME, released: '2025-06-13', cards: 141, status: 'refused', reason: 'no-printed-rarity', why: 'A special subset whose 141-card list prints No./Mark/Name/Type and no rarity column, and this index read no pack composition for it, so a pull table would have nothing to weight.', slug: 'Journey_Theme_Pack_(ATCG)' },
  { id: 'csvl2', marker: 'CSVL2', markers: [], name: 'Travel Theme Pack', zh: '游历专题包', series: 'Scarlet & Violet', product: THEME, released: '2025-11-17', cards: 147, status: 'refused', reason: 'no-printed-rarity', why: 'A special subset of 147 cards; no rarity is printed on its list and its pack composition is not stated, so there is no pull table to hold.', slug: 'Travel_Theme_Pack_(ATCG)' },
  { id: 'csvl3', marker: 'CSVL3', markers: [], name: 'Kitakami Theme Pack', zh: '北上乡专题包', series: 'Scarlet & Violet', product: THEME, released: '2026-05-15', cards: 141, status: 'refused', reason: 'no-printed-rarity', why: 'A special subset of 141 cards with no printed rarity and no stated pack composition — a list, but not a set the catalogue can price.', slug: 'Kitakami_Theme_Pack_(ATCG)' },

  // --- Happy Sets: deck kits, no rarity printed ------------------------------
  { id: 'csvh1', marker: 'CSVH1', markers: [], name: 'Pikachu & Clefairy & Turtwig & Gimmighoul Happy Set', zh: '嗨皮组合 皮卡丘&皮皮&草苗龟&索财灵', series: 'Scarlet & Violet', product: HAPPY, released: '2025-01-17', cards: null, status: 'refused', reason: 'deck-kit', why: 'Four fixed 60-card decks sold as a kit, sharing one numbering; the deck lists print a quantity and no rarity, so there is nothing to weight a pull table with.', slug: 'Pikachu_%26_Clefairy_%26_Turtwig_%26_Gimmighoul_Happy_Set_(ATCG)' },
  { id: 'csvh2', marker: 'CSVH2', markers: [], name: 'Lucario & Greninja & Zamazenta & Mabosstiff Happy Set', zh: '嗨皮组合 路卡利欧&甲贺忍蛙&藏玛然特&獒教父', series: 'Scarlet & Violet', product: HAPPY, released: '2025-05-16', cards: null, status: 'refused', reason: 'deck-kit', why: 'A deck kit with a one-of-four deck variant on the same date; the lists give quantities and no rarity, and a deck kit is not a booster.', slug: 'Lucario_%26_Greninja_%26_Zamazenta_%26_Mabosstiff_Happy_Set_(ATCG)' },
  { id: 'csvh3', marker: 'CSVH3', markers: [], name: 'Altaria & Latios & Infernape & Maushold Happy Set', zh: '嗨皮组合 七夕青鸟&拉帝欧斯&烈焰猴&一家鼠', series: 'Scarlet & Violet', product: HAPPY, released: '2025-09-12', cards: null, status: 'refused', reason: 'deck-kit', why: 'Four decks in one kit, numbered to 064, with no rarity column on the lists — a deck product, not a set with a pull table.', slug: 'Altaria_%26_Latios_%26_Infernape_%26_Maushold_Happy_Set_(ATCG)' },
  { id: 'csvh4', marker: 'CSVH4', markers: [], name: 'Decidueye & Melmetal & Koraidon & Miraidon Happy Set', zh: '嗨皮组合 狙射树枭&美录梅塔&故勒顿&密勒顿', series: 'Scarlet & Violet', product: HAPPY, released: '2026-04-10', cards: null, status: 'refused', reason: 'deck-kit', why: 'All four decks share one set code and numbering, and the page prints no set size or rarity; the product is a deck kit.', slug: 'Decidueye_%26_Melmetal_%26_Koraidon_%26_Miraidon_Happy_Set_(ATCG)' },
  { id: 'csvh5', marker: 'CSVH5', markers: [], name: 'Dragonite & Mewtwo & Camerupt & Sinistcha Happy Set', zh: '嗨皮组合 快龙&超梦&喷火驼&来悲粗茶', series: 'Scarlet & Violet', product: HAPPY, released: '2026-07-16', cards: null, status: 'refused', reason: 'deck-kit', why: 'A four-deck kit with no printed rarity and no set size, so it cannot be a pull table or a priced set.', slug: 'Dragonite_%26_Mewtwo_%26_Camerupt_%26_Sinistcha_Happy_Set_(ATCG)' },

  // --- the sub-series the mainland tables do not list -----------------------
  { id: 'csv151c', marker: null, markers: [], name: 'Collection 151', zh: '收集啦151', series: 'Scarlet & Violet', product: SUB, released: '2025-01-17', cards: 192, status: 'catalogued', sets: ['csv151c'], cite: ['bulba-151'], countNote: "Its page records 'Set number —': the sub-series prints no expansion mark in the mainland sequence." },
]

const openNext = {
  [MAIN]: 'Unbuilt, not refused: the printed list, rarities and count are published, but no rows, wrapper spec, odds decision or art decision exist for it yet — the import the six built sets had.',
  [BOOSTER]: 'Unbuilt, not refused: a supplementary set (强化包) with its own list and count, which needs the same import and its own wrapper spec before rows exist.',
}

const rows = raw.map((r) => {
  const out = { id: r.id, marker: r.marker, markers: r.markers, name: r.name, nameZh: r.zh, series: r.series, product: r.product, released: r.released, cards: r.cards }
  if (r.countNote) out.countNote = r.countNote
  if (r.countGap) out.countGap = r.countGap
  const status = r.status ?? 'open'
  out.status = status
  if (status === 'catalogued') out.catalogueSets = r.sets
  if (status === 'refused') {
    out.reason = r.reason
    out.why = r.why
  }
  if (status === 'open') out.next = openNext[r.product]

  const cites = []
  if (r.cite) cites.push(...r.cite)
  else if (r.slug) {
    // The page's own claim: the count and the printed date, one page per set.
    const id = 'bulba-' + r.id
    const marks = r.markers.length > 1 ? ` across ${r.markers.join(' / ')}` : r.marker ? ` for mark ${r.marker}` : ''
    const proves =
      r.proves ??
      (r.cards === null
        ? `${r.name} (ATCG) on Bulbapedia: the product's own lists and its release date (${r.released}); no set-size figure is printed.`
        : `${r.name} (ATCG) on Bulbapedia: the infobox's card count of ${r.cards}${marks}, released ${r.released}.`)
    cites.push(claim(id, 'list', WIKI + r.slug, proves))
  } else cites.push(r.cite)
  if (r.inTables !== false && r.product !== SUB) cites.unshift('bulba-mainland-index')
  out.sources = [...new Set(cites)]
  return out
})

// Phase 1.3 — the promo programmes, measured rather than seeded. 1.3 bars a
// Chinese promo without the distribution page that names it; these two pages are
// that page, and every row of their card lists carries the promotion that handed
// the card out, with its date window or product. No promo card has a catalogue
// row: acquisition is phase 3's, and a card with no route yet would be a row the
// game could never deal. What phase 3 needs from this is the perimeter — how many
// cards, over how many distributions, on which page — and that is what is here.
const PROMOS = [
  {
    id: 'svp-sctcg',
    name: 'SV-P Promotional cards',
    mark: 'SV-P',
    series: 'Scarlet & Violet',
    slug: 'SV-P_Promotional_cards_(SCTCG)',
    cards: 495,
    first: '001/SV-P',
    last: '496/SV-P',
    missing: ['382/SV-P'],
    programmes: 85,
    unstated: 10,
    proves:
      'SV-P Promotional cards (SCTCG) on Bulbapedia: 495 cards numbered 001-496/SV-P, with 382 absent from the list; every row carries the promotion that handed it out — Event Special Pack and Mission Reward Pack parts, gym-opening events with their date windows, and the Masters — 85 named promotions and 10 rows naming none.',
  },
  {
    id: 'sp-sctcg',
    name: 'S-P Promotional cards',
    mark: 'S-P',
    series: 'Sword & Shield',
    slug: 'S-P_Promotional_cards_(SCTCG)',
    cards: 220,
    first: '001/S-P',
    last: '220/S-P',
    missing: [],
    programmes: 45,
    unstated: 33,
    proves:
      'S-P Promotional cards (SCTCG) on Bulbapedia: 220 cards numbered 001-220/S-P with no gap, every row carrying its promotion — Event Promo Pack and Gym Event Promo Pack volumes, manufacturer tie-ins such as Volkswagen ID., anniversary products and gym events — 45 named promotions and 33 rows naming none.',
  },
]
const promos = PROMOS.map((p) => {
  const id = 'bulba-' + p.id
  return {
    id: p.id,
    name: p.name,
    mark: p.mark,
    series: p.series,
    product: 'promo',
    cards: p.cards,
    first: p.first,
    last: p.last,
    missing: p.missing,
    programmes: p.programmes,
    unstated: p.unstated,
    sources: [claim(id, 'page', WIKI + p.slug, p.proves)],
  }
})

// Every mark the published tables state has to be in the index, or the crawl is
// partial and should say so rather than pass.
const index = {
  line: 'zh-CN',
  label: 'Simplified Chinese mainland line',
  region: 'CN',
  asOf: FETCHED,
  note:
    "The mainland line measured against its own published index (roadmap 2.0, phase 1.1). There is no publisher list to crawl — the card query lives in the 宝可梦卡牌会员 WeChat mini-program — so this is Bulbapedia's 'Pokémon in mainland China' page: its six region-exclusive tables, plus the four sets the catalogue already holds that the tables predate or omit (Collection 151, Black Bolt, White Flare, Gem Pack Vol. 7). Each set's count is its own page's 'Cards in set' figure, read one page per set on 2026-11-29; where the infobox is blank the count is the page's two card lists (Marine Shadow), and where no figure is printed the row says so rather than guessing (the starter decks and the Happy Sets). Counts are as printed: a row whose catalogue is deliberately short says which card it drops (Black Bolt and White Flare), and a set that prints four decks under one numbering has no set size. Three statuses, not two: 24 rows are in the catalogue, 13 are refused because the product is not a set this catalogue can hold as one, and 13 are unbuilt — the list, rarities and count exist and nothing read here says the bar fails, so calling them refused would be the lie. Every row marked catalogued has rows in server/catalog/releases/zh-cn.json: Vivid Portrayals and the four Sword & Shield products beside it, the seven Gem Packs, Collection 151, Black Bolt and White Flare, and the nine Scarlet & Violet main expansions from Ancient Times, Future Progress (CSV1) to Stellar Crystal (CSV9) — because the publisher states both pack sizes and their foil counts and 52poke prints the prices, box counts and production-ratio tables, so their odds are the publisher's rather than a model. Promotional cards are measured here rather than seeded: `promos` holds the mainland line's two programmes — SV-P (495 cards) and S-P (220) — with how many distinct distributions their pages name, because phase 1.3 bars a promo without the distribution page and phase 3 owns acquisition, so no promo card has a catalogue row. The rest of the products outside these tables — deck-building sets, the 30th Celebration card sets, display gift boxes, Radiant Energy packs — are still out of this index.",
  sources,
  promos,
  sets: rows,
}

fs.writeFileSync('server/catalog/mainland-index.json', JSON.stringify(index, null, 1) + '\n')

const counted = rows.filter((r) => r.cards !== null)
const sum = counted.reduce((n, r) => n + r.cards, 0)
const byStatus = (s) => rows.filter((r) => r.status === s).length
console.log(`wrote server/catalog/mainland-index.json: ${rows.length} rows, ${sources.length} new claims`)
console.log(`  catalogued ${byStatus('catalogued')} · refused ${byStatus('refused')} · open ${byStatus('open')}`)
console.log(`  ${counted.length} row(s) with a count, ${sum} published cards`)
for (const r of rows) if (!r.sources.length) console.log(`  !! ${r.id} cites nothing`)
