// The mainland Scarlet & Violet sets this catalogue imports, and everything the
// parameterized crawl, emitter and check need to know about each one.
//
//   node tmp/crawl-cn-set.mjs csv1
//   node tmp/emit-cn-set.mjs csv1
//   npx tsx tmp/reprice-release.ts csv1 1.41 0.85
//   npx tsx tmp/check-cn-set.ts csv1
//
// `histogram` is 52poke's own 种类 row, which the crawl must reproduce: a column read
// wrongly then shows up as a mismatch instead of quiet bad data.

// The ratio row the line's first six sets print. A set that publishes a different one
// carries it as `odds`; the emitter deals whichever row applies and the per-set check
// measures the roller against the same one, so the row is stated once here.
export const LINE_ODDS = { plain: 80.0, ball: 14.53, rband: 4.74, premium: 0.73 }

export const CN_SETS = {
  csv1: {
    id: 'csv1',
    name: 'Ancient Times, Future Progress',
    zh: '亘古开来',
    code: 'CSV1C',
    released: '2025/01/17',
    printedTotal: 127,
    cardCount: 167,
    ordinal: 'the first Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Ancient_Times,_Future_Progress_(ATCG)',
    crawlFile: 'tmp/csv/crawl.json',
    crawlHtml: 'tmp/csv/csv1.html',
    tcc: '11767/eternal-birth',
    stickerUsd: 1.41,
    histogram: { Common: 55, Uncommon: 43, Rare: 15, 'Double Rare': 14, 'Illustration Rare': 8, 'Ultra Rare': 17, 'Special Illustration Rare': 11, 'Hyper Rare': 4 },
    note: [
      'Ancient Times, Future Progress (亘古开来, CSV1) is the first Scarlet & Violet expansion of the mainland line, released 2025-01-17 with 167 cards over a printed /127 — 127 cards and forty secrets. It is the first unbuilt main expansion this catalogue imported, and it was picked because its whole specification is published rather than modelled.',
      'Two things are this set’s own. TCG Collector files it as “Eternal Birth”, and its 167 pictures are the Chinese prints. Its display is the one that does not line up: the pack’s cards weigh $1.20 against the $1.41 sticker, but this build’s rip estimate reads $1.51, because the estimate prices the hit slot at a holo finish while the set stores one price per card — a Double Rare or a full art is printed foil and only foil, so there is no second printing to price. Nothing pays out at that estimate; the shelf price stays the sticker rather than being raised to flatter a model. Cards whose printed name drops the “ex” were matched to their English full name, so the ex cards are priced as ex cards.',
    ],
  },
  csv2: {
    id: 'csv2',
    name: 'Miracle Journey',
    zh: '奇迹启程',
    code: 'CSV2C',
    released: '2025/03/21',
    printedTotal: 128,
    cardCount: 163,
    ordinal: 'the second Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Miracle_Journey_(ATCG)',
    crawlFile: 'tmp/csv2/crawl.json',
    crawlHtml: 'tmp/csv2/csv2.html',
    tcc: '11775/miracle-journey',
    stickerUsd: 1.41,
    histogram: { Common: 57, Uncommon: 47, Rare: 11, 'Double Rare': 13, 'Illustration Rare': 8, 'Ultra Rare': 15, 'Special Illustration Rare': 8, 'Hyper Rare': 4 },
    note: [
      'Miracle Journey (奇迹启程, CSV2) is the second Scarlet & Violet expansion of the mainland line, released 2025-03-21 with 163 cards over a printed /128 — 128 cards and thirty-five secrets. It is the set whose two published descriptions of the wrapper agree, which is where the line’s wrapper paragraph above comes from, and its 115 common, uncommon and rare cards are the ones Bulbapedia counts the two reverse motifs on.',
      'Its own detail is naming: cards whose Chinese name drops the “ex” were matched to their English full name, so an ex card is priced as one.',
    ],
  },
  csv3: {
    id: 'csv3',
    name: 'Fearless Terastal',
    zh: '无畏太晶',
    code: 'CSV3C',
    released: '2025/05/16',
    printedTotal: 130,
    cardCount: 165,
    ordinal: 'the third Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Fearless_Terastal_(ATCG)',
    crawlFile: 'tmp/csv3/crawl.json',
    crawlHtml: 'tmp/csv3/csv3.html',
    tcc: '11776/fearless-terastal',
    stickerUsd: 1.41,
    histogram: { Common: 56, Uncommon: 47, Rare: 13, 'Double Rare': 14, 'Illustration Rare': 8, 'Ultra Rare': 15, 'Special Illustration Rare': 8, 'Hyper Rare': 4 },
    // Bulbapedia's card list prints U for these two; its own card pages for both name
    // Rare, 52poke's 種類 row counts them as R (47 U / 13 R) and TCG Collector
    // files them Rare, so the list is corrected and the set's note says so.
    rarityFixes: { '003': 'R', '079': 'R' },
    // The Chinese list's English spelling for three cards is one letter off the
    // catalogue's; TCG Collector's card URLs for the same numbers read
    // /flaaffy-…049-130, /houndour-…083-130 and /flamigo-…114-130.
    nameFixes: { '049': 'Flaaffy', '083': 'Houndour', '114': 'Flamigo' },
    note: [
      'Fearless Terastal (无畏太晶, CSV3) is the third Scarlet & Violet expansion of the mainland line, released 2025-05-16 with 165 cards over a printed /130 — 130 cards and thirty-five secrets.',
      'One card is a Simplified Chinese exclusive rather than a translation: the Arcanine ex special illustration rare at 155/130, which Bulbapedia names as the set’s one China-only card, so its price anchors to another printing of the same card instead of the same art. Three names are read past the list’s own spelling, one letter off the catalogue’s — Flaffy, Houndoor and Flamingo are Flaaffy 049/130, Houndour 083/130 and Flamigo 114/130 — so they anchor to those cards rather than sitting unpriced. Two rarities are corrected rather than copied: Bulbapedia’s card list prints U for Jumpluff 003/130 and Glimmora 079/130, where its own card pages, 52poke’s count row and TCG Collector all print R. Serebii counts this set’s secrets as forty-one to Bulbapedia’s and TCG Collector’s thirty-five; the list read here is the one with a rarity on every row.',
    ],
  },
  csv4: {
    id: 'csv4',
    name: 'Bonus Round',
    zh: '嘉奖回合',
    code: 'CSV4C',
    released: '2025/07/18',
    printedTotal: 129,
    cardCount: 165,
    ordinal: 'the fourth Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Bonus_Round_(ATCG)',
    crawlFile: 'tmp/csv4/crawl.json',
    crawlHtml: 'tmp/csv4/csv4.html',
    tcc: '11782/bonus-round',
    stickerUsd: 1.41,
    histogram: { Common: 57, Uncommon: 44, Rare: 14, 'Double Rare': 14, 'Illustration Rare': 8, 'Ultra Rare': 15, 'Special Illustration Rare': 9, 'Hyper Rare': 4 },
    // Bulbapedia's card list prints U for both; its own card pages, 52poke's 種類 row
    // (57 C / 44 U / 14 R) and TCG Collector's card pages all disagree with it — 124 is
    // Common and 125 is Rare — so the list is corrected and the set's note says so.
    rarityFixes: { '124': 'C', '125': 'R' },
    note: [
      'Bonus Round (嘉奖回合, CSV4) is the fourth Scarlet & Violet expansion of the mainland line, released 2025-07-18 with 165 cards over a printed /129 — 129 cards and thirty-six secrets.',
      'Three cards are Simplified Chinese exclusives rather than translations, and Bulbapedia names all three: Gholdengo ex at 162/129 in hyper rare, and special illustration rare prints of Maushold ex at 158/129 and Rika at 159/129. Each anchors its price to another printing of the same card, because no English printing of that art exists. Two rarities are corrected rather than copied: Bulbapedia’s card list prints U for Parasol Lady 124/129 and Boss’s Orders 125/129, where its own card pages, 52poke’s count row and TCG Collector all print C and R.',
    ],
  },
  csv5: {
    id: 'csv5',
    name: 'Ardent Obsidian',
    zh: '黑晶炽诚',
    code: 'CSV5C',
    released: '2025/09/12',
    printedTotal: 129,
    cardCount: 164,
    ordinal: 'the fifth Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Ardent_Obsidian_(ATCG)',
    crawlFile: 'tmp/csv5/crawl.json',
    crawlHtml: 'tmp/csv5/csv5.html',
    tcc: '11785/dark-crystal-blaze',
    stickerUsd: 1.41,
    histogram: { Common: 61, Uncommon: 41, Rare: 13, 'Double Rare': 14, 'Illustration Rare': 8, 'Ultra Rare': 15, 'Special Illustration Rare': 8, 'Hyper Rare': 4 },
    note: [
      'Ardent Obsidian (黑晶炽诚, CSV5) is the fifth Scarlet & Violet expansion of the mainland line, released 2025-09-12 with 164 cards over a printed /129 — 129 cards and thirty-five secrets. Like the rest of the line it carries more than one name — TCG Collector files it as Dark Crystal Blaze and the publisher as 黑晶炽诚 — and the set here takes Bulbapedia’s.',
      'Two cards are Simplified Chinese exclusives rather than translations, and Bulbapedia names both: a special illustration rare print of Larry at 157/129 and a hyper rare print of Defiance Band at 164/129. Each anchors its price to another printing of the same card, because no English printing of that art exists.',
    ],
  },
  csv6: {
    id: 'csv6',
    name: 'Arcane Truth',
    zh: '真实玄虚',
    code: 'CSV6C',
    released: '2025/11/07',
    printedTotal: 128,
    cardCount: 163,
    ordinal: 'the sixth Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Arcane_Truth_(ATCG)',
    crawlFile: 'tmp/csv6/crawl.json',
    crawlHtml: 'tmp/csv6/csv6.html',
    tcc: '11790/true-mystery',
    stickerUsd: 1.41,
    histogram: { Common: 61, Uncommon: 41, Rare: 13, 'Double Rare': 13, 'Illustration Rare': 8, 'Ultra Rare': 15, 'Special Illustration Rare': 8, 'Hyper Rare': 4 },
    note: [
      'Arcane Truth (真实玄虚, CSV6) is the sixth Scarlet & Violet expansion of the mainland line, released 2025-11-07 with 163 cards over a printed /128 — 128 cards and thirty-five secrets. Most of its cards come from the Japanese Ancient Roar and Future Flash sets, and it is the expansion that brings their Ancient and Future cards into the line. TCG Collector files it as “True Mystery”.',
      'Its rare counts are the one place the line’s shape moves: 61 common, 41 uncommon, 13 rare, 13 double rare, 8 illustration rare, 15 super rare, 8 special illustration rare and 4 hyper rare, where the sets before it print fourteen of one of the two rares. Two cards are Simplified Chinese exclusives rather than translations, and Bulbapedia names both: a special illustration rare print of Iron Hands ex at 152/128 and a hyper rare print of Pal Pad at 163/128. Each anchors its price to another printing of the same card, because no English printing of that art exists.',
    ],
  },
  csv7: {
    id: 'csv7',
    name: 'Blade Awakening',
    zh: '利刃猛醒',
    code: 'CSV7C',
    released: '2026/01/16',
    printedTotal: 204,
    cardCount: 259,
    ordinal: 'the seventh Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Blade_Awakening_(ATCG)',
    crawlFile: 'tmp/csv7/crawl.json',
    crawlHtml: 'tmp/csv7/csv7.html',
    tcc: '11792/blade-awakening',
    stickerUsd: 1.41,
    // The first set of the line whose printed ratio row is not 80.00 / 14.53 / 4.74 / 0.73.
    odds: { plain: 80.0, ball: 13.82, rband: 5.45, premium: 0.73, box: [70.0, 22.11, 6.89, 1.0] },
    histogram: { Common: 90, Uncommon: 63, Rare: 20, 'Double Rare': 22, 'Illustration Rare': 6, 'ACE SPEC Rare': 9, 'Ultra Rare': 26, 'Special Illustration Rare': 14, 'Hyper Rare': 9 },
    note: [
      'Blade Awakening (利刃猛醒, CSV7) is the seventh Scarlet & Violet expansion of the mainland line, released 2026-01-16 with 259 cards over a printed /204 — 204 cards and fifty-five secrets, the widest set of the line so far. It is also the first whose ratio row is not the six sets’ 80.00 / 14.53 / 4.74 / 0.73: 52poke prints 80.00 / 13.82 / 5.45 / 0.73 for the five-card pack and 70.00 / 22.11 / 6.89 / 1.00 for the twenty-card one, and the odds above deal that row rather than the line’s earlier one.',
      'It is the first set of the line to print ACE SPEC cards — nine of them, at the grade the catalogue calls ACE SPEC Rare, dealt inside the R band beside Rare, Double Rare and Illustration Rare. One card is a Simplified Chinese exclusive rather than a translation, and Bulbapedia names it: a special illustration rare print of Ciphermaniac’s Codebreaking at 245/204, which anchors its price to another printing of the same card because no English printing of that art exists.',
    ],
  },
  csv8: {
    id: 'csv8',
    name: 'Sparkling Fable',
    zh: '璀璨诡幻',
    code: 'CSV8C',
    released: '2026/03/13',
    printedTotal: 207,
    cardCount: 264,
    ordinal: 'the eighth Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Sparkling_Fable_(ATCG)',
    crawlFile: 'tmp/csv8/crawl.json',
    crawlHtml: 'tmp/csv8/csv8.html',
    tcc: '11802/brilliant-illusions',
    stickerUsd: 1.41,
    // The same row Blade Awakening prints: 52poke's two tables, five-card and twenty.
    odds: { plain: 80.0, ball: 13.82, rband: 5.45, premium: 0.73, box: [70.0, 22.11, 6.89, 1.0] },
    histogram: { Common: 93, Uncommon: 61, Rare: 22, 'Double Rare': 22, 'Illustration Rare': 6, 'ACE SPEC Rare': 9, 'Ultra Rare': 28, 'Special Illustration Rare': 14, 'Hyper Rare': 9 },
    // Bulbapedia's list prints U for Caretaker 194/207; 52poke's table (which its own
    // C93 / U61 count row agrees with) and the PTCG-CHS-Datasets mirror of the official
    // Chinese card database both print C. The list is corrected and the note says so.
    rarityFixes: { '194': 'C' },
    note: [
      'Sparkling Fable (璀璨诡幻, CSV8) is the eighth Scarlet & Violet expansion of the mainland line, released 2026-03-13 with 264 cards over a printed /207 — 207 cards and fifty-seven secrets, the widest set of the line so far. Most of it comes from the Japanese Transformation Mask and Night Wanderer sets, with a few cards from Crimson Haze, Stellar Miracle, Paradise Dragona and Super Electric Breaker, and it prints the same ratio row as Blade Awakening, so the dealt odds above are that row rather than the first six sets’ one.',
      'Its own detail is one China-only card, and Bulbapedia names it: a special illustration rare print of Carmine at 255/207, drawn by OKACHEKE, priced against another printing of the same card because no English printing of that art exists. Nine ACE SPEC cards sit among the 207, the second set of the line to print the grade, and the set is built around Ogerpon’s four masks, the Loyal Three and Pecharunt. One rarity is corrected rather than copied: Bulbapedia’s list prints U for Caretaker 194/207, where 52poke’s own table and its C93 / U61 count row print C, and the PTCG-CHS-Datasets mirror of the official Chinese card database agrees.',
    ],
  },
  csv9: {
    id: 'csv9',
    name: 'Stellar Crystal',
    zh: '星彩晶璃',
    code: 'CSV9C',
    released: '2026/05/15',
    printedTotal: 208,
    cardCount: 266,
    ordinal: 'the ninth Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Stellar_Crystal_(ATCG)',
    crawlFile: 'tmp/csv9/crawl.json',
    crawlHtml: 'tmp/csv9/csv9.html',
    tcc: '11812/stellar-crystal',
    stickerUsd: 1.41,
    // Blade Awakening's row again: 52poke prints the same two production tables.
    odds: { plain: 80.0, ball: 13.82, rband: 5.45, premium: 0.73, box: [70.0, 22.11, 6.89, 1.0] },
    histogram: { Common: 92, Uncommon: 65, Rare: 20, 'Double Rare': 22, 'Illustration Rare': 6, 'ACE SPEC Rare': 9, 'Ultra Rare': 27, 'Special Illustration Rare': 16, 'Hyper Rare': 9 },
    note: [
      'Stellar Crystal (星彩晶璃, CSV9) is the ninth Scarlet & Violet expansion of the mainland line, released 2026-05-15 with 266 cards over a printed /208 — 208 cards and fifty-eight secrets. Most of its cards come from the Japanese Stellar Miracle and Super Electric Breaker sets, and it is the expansion that brings the Stellar Tera Pokémon ex into the line, with Terapagos, Archaludon, Briar, Lacey and Crispin. It prints the same ratio row as the two sets before it, so the dealt odds above are that row rather than the first six sets’ one.',
      'Its own detail is one China-only card, and Bulbapedia names it: a special illustration rare print of Lisia’s Appeal at 257/208, drawn by En Morikura. The English set’s special illustration rare of the same card is by Nobusawa and Mochipuyo, so this is another artist’s picture of it and the price anchors to that other printing rather than to the same art. Nine ACE SPEC cards sit among the 208, the third set of the line to print the grade.',
    ],
  },
  // CSV9.5 — the line's first ten-card wrapper, and the first set whose printed ratio row
  // is a foil-position mix rather than the line's 80/14.53/4.74/0.73.
  csv9pt5: {
    id: 'csv9pt5',
    name: 'Terastal Gathering',
    zh: '太晶盛聚',
    code: 'CSV9.5C',
    released: '2026/06/12',
    printedTotal: 208,
    cardCount: 259,
    ordinal: 'the second Scarlet & Violet subset in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Terastal_Gathering_(ATCG)',
    crawlFile: 'tmp/csv9pt5/crawl.json',
    crawlHtml: 'tmp/csv9pt5/csv9pt5.html',
    tcc: '11817/terastal-gathering',
    stickerUsd: 4.23,
    // This set's own wrapper and its own deal. The nine expansions before it are ¥10 for
    // five cards with one foil; this one is ¥30 for ten cards, seven plain and three foil
    // (“每包含有7张平卡+3张闪卡，或6张平卡+4张闪卡” on the publisher's product page).
    pack: {
      cards: 10,
      plain: 7,
      foil: 3,
      rmb: 30,
      usd: 4.23,
      // The seven plain cards are C, U and R — 171 of the 259 — which is the band 52poke's
      // row calls 85.60%.
      bodyRarities: ['Common', 'Uncommon', 'Rare'],
      // The three printed bands, as the foil position's mix. The first is DEALT here,
      // unlike the five-card line's Poké Ball band, because on this set it IS the C/U/R
      // cards: the footnote under the table says the ball-pattern prints are the C, U and R
      // cards themselves — “内容相同，加工不同” — and this catalogue holds one row per
      // printed number, so that band's outcome is one of those rows.
      bands: [
        { share: 85.6, rarities: ['Common', 'Uncommon', 'Rare'], reuse: true },
        { share: 13.0, rarities: ['Double Rare', 'ACE SPEC Rare'] },
        { share: 1.4, rarities: ['Ultra Rare', 'Special Illustration Rare', 'Hyper Rare'] },
      ],
      // No box count is published for this set — the product page gives the wrapper and its
      // sticker and nothing about a box — so none is stocked rather than inventing the
      // fifteen the other sets' own spec sheet prints.
      boxPacks: null,
    },
    // 52poke's 种类 row: 61 C / 66 U / 44 R / 29 RR / 8 ACE / 28 Pokémon SAR / 12 SR /
    // 6 trainer SAR / 5 UR = 259. Its two ball-pattern columns (171 each) are the C/U/R
    // cards reprinted, not extra cards, and are not counted.
    histogram: { Common: 61, Uncommon: 66, Rare: 44, 'Double Rare': 29, 'ACE SPEC Rare': 8, 'Ultra Rare': 12, 'Special Illustration Rare': 34, 'Hyper Rare': 5 },
    // Bulbapedia's card list prints R for these two; its own pages do not say, but the
    // PTCG-CHS-Datasets mirror of the official Chinese card database files both Uncommon,
    // and 52poke's 种类 row (61/66/44) only adds up that way — the list's figures give
    // 46 Rares against its own 44. So the list is corrected and the note says so.
    rarityFixes: { '067': 'U', '103': 'U' },
    note: [
      'Terastal Gathering (太晶盛聚, CSV9.5) is the second Scarlet & Violet subset of the mainland line — the .5 series beside the main expansions — released 2026-06-12 with 259 cards over a printed /208: 208 cards and fifty-one secrets. Its own page says it follows the Japanese Terastal Fest ex subset for 231 of its cards and the Generations Start Decks for 28 more, and that it keeps that theme: Eevee and its Evolutions as Stellar Tera Pokémon ex, with reprinted cards and a wide set of new secret prints.',
      'One card is a Simplified Chinese exclusive rather than a translation: the Sylveon ex special illustration rare at 234/208, which the page names as the set’s one China-only card and which the publisher’s own product copy announces separately — “特别收录了仙子伊布ex的另一张特别插画闪卡”. No English printing of that art exists, so its price anchors to another printing of the same card rather than to the same illustration.',
      'The wrapper is this set’s own, and it is not the line’s: the publisher’s product page prints 建议零售价 10张装：30元/包 — ¥30 a pack, ten cards, seven plain and three foil, or six and four — where the nine expansions before it are ¥10 for five cards with one foil. The pack stocked here is the seven-and-three one the page prints first; the six-and-four variant is recorded and not dealt, because a set carries one pull ladder in this file. No box count is published for it, so no box is stocked: the fifteen-pack box the other sets carry is their own spec sheet’s figure.',
      'The odds are the set’s printed row, not the line’s: 52poke prints 85.60% / 13.00% / 1.40% for the foil position, and the footnote under it says the Poké Ball and Master Ball pattern prints are the C, U and R cards themselves — 171 of them, “内容相同，加工不同”. Those 171 are the same catalogue rows as the plain cards, so the bands are dealt against the rows that exist: seven plain cards from those 171, and three foil slots weighted 85.60 : 13.00 : 1.40 across the 171, the 37 double-rare and ACE SPEC cards and the 51 premium ones. What that cannot show is a finish: this build makes no Chinese reverse-paper claim, so a ball-pattern pull is the card’s own row and not a second printing.',
      'Its rarity scale is the line’s, with one shape of its own: 61 common, 66 uncommon, 44 rare, 29 double rare, 8 ACE SPEC, 12 super rare, 34 special illustration rare (28 Pokémon and 6 trainers) and 5 hyper rare. It prints no illustration-rare band at all, where every main expansion of the line prints one. Two rarities are corrected rather than copied: Bulbapedia’s list prints R for Espeon 067/208 and Umbreon 103/208, where the PTCG-CHS-Datasets mirror of the official Chinese card database files both Uncommon and 52poke’s own 61 C / 66 U / 44 R row only adds up that way.',
    ],
  },
  // CSV10 — the ten-card wrapper's neighbour: a five-card set again, with a ratio row of
  // its own between the line's first six and Blade Awakening's.
  csv10: {
    id: 'csv10',
    name: 'Together in Pursuit of Glory',
    zh: '共逐荣光',
    code: 'CSV10C',
    released: '2026/07/16',
    printedTotal: 222,
    cardCount: 287,
    ordinal: 'the tenth Scarlet & Violet expansion in the line',
    bulba: 'https://bulbapedia.bulbagarden.net/wiki/Together_in_Pursuit_of_Glory_(ATCG)',
    crawlFile: 'tmp/csv10/crawl.json',
    crawlHtml: 'tmp/csv10/csv10.html',
    tcc: '11933/chasing-glory',
    stickerUsd: 1.41,
    // 52poke prints this set's own row for both pack sizes: 80.00% plain, 14.01% Poké Ball
    // pattern, 5.26% R-band holo, 0.73% premium for the five-card pack, and 70.00 / 22.35 /
    // 6.65 / 1.00 for the twenty-card one. The colspan puts the 14.01 with the ball column
    // and 5.26 with RR, AR and the Master Ball pattern — the same shape as Stellar Crystal's.
    odds: { plain: 80.0, ball: 14.01, rband: 5.26, premium: 0.73, box: [70.0, 22.35, 6.65, 1.0] },
    // 52poke's 种类 row: 98 C / 71 U / 29 R / 24 RR / 6 AR / 33 SR / 18 SAR / 8 UR = 287.
    // Its two ball-pattern columns (198 each) are the C/U/R cards reprinted, not extra
    // cards, and are not counted.
    histogram: { Common: 98, Uncommon: 71, Rare: 29, 'Double Rare': 24, 'Illustration Rare': 6, 'Ultra Rare': 33, 'Special Illustration Rare': 18, 'Hyper Rare': 8 },
    // The one China-only print has no English special illustration rare to anchor to, and
    // the name-only fallback would value a collector card at the cheapest print of the same
    // name — an $0.11 uncommon. It is pinned to the English set's full-art Ultra Rare of the
    // same card instead, which is the nearest collector-tier print that exists.
    anchorIds: { '276': 'sv9-179' },
    note: [
      'Together in Pursuit of Glory (共逐荣光, CSV10) is the tenth Scarlet & Violet expansion this catalogue counts on the mainland line — Bulbapedia files it as the series’ twelfth and as the line’s nineteenth release — published 2026-07-16 with 287 cards over a printed /222: 222 cards and sixty-five secrets. It is the set that brings 训练家的宝可梦, Trainer’s Pokémon, into the Chinese game, amalgamating the Japanese Battle Partners (94 cards), Hot Wind Arena (72) and Glory of the Rocket Gang (100), with eighteen more from the two ex Starter Sets and two from the SV-P promos, so it leans on Team Rocket and on Arven, Cynthia, Ethan, Hop, Iono, Lillie, Marnie, Misty, N and Steven Stone.',
      'One card is a Simplified Chinese exclusive rather than a translation: the Brock’s Scouting special illustration rare at 276/222, which its page names as the set’s one China-only card. Its uncommon (207/222) and super rare (255/222) prints exist in the English release, but no special illustration rare does, so the SAR is valued off that set’s full-art Ultra Rare print of the same card — the nearest collector-tier print there is — rather than off the same illustration, or off the ordinary uncommon the name-only fallback would otherwise have reached.',
      'The wrapper is the line’s, and this set publishes both sizes: the publisher’s product page prints 5张装：10元/包（包含1张闪卡） and 20张装：50元/包（包含6张闪卡）. The five-card pack stocked here is $1.41 (¥10 at the line’s dollar rate), and 52poke’s spec sheet prints fifteen of them to a box — so the box is stocked at fifteen times its pack, where Terastal Gathering’s is not, because that set publishes no box count at all. The twenty-card table is recorded and not stocked, as on every set of the line: one pull ladder per set.',
      'The odds are this set’s own printed row, not the line’s: 80.00% / 14.01% / 5.26% / 0.73% for the five-card pack, with 70.00 / 22.35 / 6.65 / 1.00 for the twenty-card one. Read as the table is laid out — the colspan groups the columns — the 80.00% is the four plain cards, the 14.01% is the Poké Ball pattern beside R, the 5.26% is RR and AR with the Master Ball pattern, and the 0.73% is SR, SAR and UR. As on every five-card set here, the ball band and the Master Ball pattern inside it are recorded and deliberately not dealt, because this build makes no Chinese reverse paper claim and will not invent a foil it cannot name; the dealt foil slot is therefore the printed 5.26 : 0.73 split over the 100 R-or-better cards, which brings a premium foil up about 3.3 times as often as the print run.',
      'Its rarity scale is the line’s, with no ACE SPEC band: 98 common, 71 uncommon, 29 rare, 24 double rare, 6 illustration rare, 33 super rare, 18 special illustration rare and 8 hyper rare. Six illustration rares is the fewest any set of this line prints, and the thirty-three super rares are the most.',
      'One card carries no price at all. The English release this set is mostly built from, Destined Rivals, printed Team Rocket’s Chingling at 85/182 and never a Team Rocket’s Chimecho, and no other English card of that name exists in the catalogue, so 089/222 has nothing to anchor to and sits at the catalogue’s one-cent floor rather than at a researched price. It is a common, and the pack still reads 85% of its sticker with that card left at the floor.',
    ],
  },
}

// The rules every set on this line shares, stated once. The emitter inserts this block
// ahead of the sets' own paragraphs, so a per-set note carries only what its page says.
export const LINE_NOTE = [
  'The line’s wrapper and odds are published, not modelled, and every set carries its own printed row. The publisher’s product pages give the wrapper: five cards for ¥10 including one foil, twenty cards for ¥50 including six. 52poke’s spec sheet adds fifteen five-card packs and six twenty-card packs to a box, and prints a ratio row for each size. The first six print 80.00% plain, 14.53% Poké Ball pattern, 4.74% R-band holo and 0.73% premium for the five-card pack, with 70.00 / 22.99 / 6.01 / 1.00 for the twenty-card one; Blade Awakening and Sparkling Fable print 80.00 / 13.82 / 5.45 / 0.73 and 70.00 / 22.11 / 6.89 / 1.00, Together in Pursuit of Glory prints 80.00 / 14.01 / 5.26 / 0.73 and 70.00 / 22.35 / 6.65 / 1.00, and the dealt odds below follow whichever row the set publishes. Terastal Gathering is the line’s ten-card wrapper — ¥30, seven plain cards and three foil — and its own note states it.',
  'The foil slot deals the set’s printed R-band : premium split — 4.74 : 0.73 where that row is printed, 5.45 : 0.73 on Blade Awakening and Sparkling Fable, 5.26 : 0.73 on Together in Pursuit of Glory — each band split across its rarities by card count and normalised to a probability of 1 over the slot, so the dealt bands read 86.65% and 13.35% (88.19% and 11.81% on Blade Awakening, 87.81% and 12.19% on Together in Pursuit of Glory). The Poké Ball band (14.53%, or 13.82% on Blade Awakening and Sparkling Fable) and the Master Ball band inside it are documented and deliberately not dealt, because this build makes no Chinese reverse paper claim and will not invent a foil it cannot name — and what that costs is stated: a premium foil comes up about 3.2 to 3.7 times as often as the print run, depending on the row. The twenty-card table is recorded and not stocked, because a set carries one pull ladder in this release file and the two sizes publish different tables; averaging them would produce a wrapper nobody printed. Bulbapedia states the same guarantee in its own words — “one card is either Reverse Holofoil or have a rarity of R or higher” — and names the two reverse motifs the common, uncommon and rare cards were printed with, a Poké Ball pattern and a rarer Master Ball one.',
  'Prices are the one modelled number. No Chinese copy of any of these sets has a recorded sale, so each card anchors to the same card’s English printing — the cheapest plain listing, an upper bound — and each set is scaled to 85% of its sticker (¥10 on the five-card wrapper, ¥30 on Terastal Gathering’s ten-card one), then solved once against the shop’s own rip estimate so the pack reads that share at the market weather it shipped in: every price in the game is read through that weather, while a sealed pack keeps its sticker. Each set’s box follows its pack at fifteen times its sticker, where a box count is published at all.',
  'Every card wears its own Simplified Chinese scan: TCG Collector’s per-card picture for its printed number, shipped at 260px, so a Chinese card shows the Chinese print with its own number and set mark rather than another language’s illustration.',
]
