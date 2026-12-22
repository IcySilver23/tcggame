// Preconstructed decks that ship inside deck products (Battle Decks, Theme
// Decks, Rival Battle Decks, Trainer Kits, V Battle Decks, Battle Academy
// and League Battle Decks).
//
// Deck lists come from the Hidden Temple Collectibles deck pages for each
// product, resolved card by card to catalogue ids. Opening one of these
// products adds every listed card to the collection and saves the deck(s) in
// tcg_decks, so the deck is ready to play in TCG Battle.
//
// Products not listed here keep the old promo-only behaviour. The Sun & Moon
// Trainer Kit ships as two 30-card half decks; they are combined into one
// 60-card deck because TCG Battle uses 60-card decks. Pokémon GO Mewtwo vs.
// Melmetal also includes its 11 additional Trainer cards. Where a source
// notes unlisted bonus cards for a bundle, those bonus cards are not invented.

export type PreconDeck = { name: string; cards: string[]; source: string }

export type PreconProduct = {
  decks: PreconDeck[]
  /** Extra cards in the box that are not part of a saved deck. */
  extras: string[]
  description: string
}

const PRECON_BY_NAME: Record<string, PreconProduct> = {
  "Ampharos ex Battle Deck": {
    decks: [
      {
        name: "Ampharos ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-ampharos-lucario",
        cards: ["svp-16","svp-15","svp-15","sv1-66","sv1-66","sv1-66","sv1-79","sv1-79","sv1-79","sv1-77","sv1-77","sv1-77","sv1-150","sv1-149","sv1-149","sv1-148","sv1-148","sv1-148","sv1-80","sv1-69","sv1-69","sv1-165","sv1-180","sv1-180","sv1-180","sv1-180","sv1-198","sv1-198","sv1-198","sv1-198","sv1-175","sv1-171","sv1-171","sv1-181","sv1-181","sv1-188","sv1-188","sv1-194","sv1-194","sv1-196","sv1-196","sv1-186","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4"],
      },
    ],
    extras: [],
    description: "60-card Ampharos ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Lucario ex Battle Deck": {
    decks: [
      {
        name: "Lucario ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-ampharos-lucario",
        cards: ["svp-17","sv1-112","sv1-112","sv1-112","sv1-157","sv1-157","sv1-155","sv1-155","sv1-109","sv1-108","sv1-108","sv1-107","sv1-107","sv1-107","sv1-111","sv1-110","sv1-110","sv1-124","sv1-162","sv1-162","sv1-162","sv1-164","sv1-180","sv1-180","sv1-180","sv1-180","sv1-198","sv1-198","sv1-198","sv1-198","sv1-175","sv1-171","sv1-171","sv1-181","sv1-181","sv1-188","sv1-188","sv1-194","sv1-194","sv1-196","sv1-196","sv1-186","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6","sve-6"],
      },
    ],
    extras: [],
    description: "60-card Lucario ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Chien-Pao ex Battle Deck": {
    decks: [
      {
        name: "Chien-Pao ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-chien-pao-tinkaton",
        cards: ["svp-30","sv2-60","sv2-60","sv2-59","sv2-59","sv2-59","sv2-58","sv2-58","sv2-58","sv1-47","sv1-47","sv1-46","sv1-46","sv1-46","sv2-45","sv2-45","sv2-44","sv2-44","sv2-44","sv2-46","sv2-46","sv1-51","sv1-180","sv1-180","sv1-180","sv1-180","sv1-198","sv1-198","sv1-175","sv2-183","sv2-183","sv2-183","sv2-183","sv1-171","sv1-171","sv1-181","sv1-181","sv1-186","sv1-186","sv1-194","sv1-194","sv1-182","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3"],
      },
    ],
    extras: [],
    description: "60-card Chien-Pao ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Tinkaton ex Battle Deck": {
    decks: [
      {
        name: "Tinkaton ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-chien-pao-tinkaton",
        cards: ["svp-31","sv2-103","sv2-103","sv2-103","sv2-100","sv2-100","sv2-100","sv2-100","sv1-90","sv1-90","sv1-90","sv1-89","sv1-89","sv1-89","sv1-89","sv1-103","sv1-103","sv1-103","sv1-101","sv1-101","sv1-101","sv1-162","sv1-180","sv1-180","sv1-180","sv1-180","sv1-198","sv1-198","sv1-175","sv2-183","sv2-183","sv2-183","sv2-183","sv1-181","sv1-181","sv1-182","sv1-182","sv1-186","sv1-186","sv1-194","sv1-194","sv1-171","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5","sve-5"],
      },
    ],
    extras: [],
    description: "60-card Tinkaton ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Greninja ex Battle Deck": {
    decks: [
      {
        name: "Greninja ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-greninja-kangaskhan",
        cards: ["svp-54","sv3-57","sv3-57","sv3-56","sv3-56","sv3-56","sv1-54","sv1-54","sv1-53","sv1-53","sv1-52","sv1-52","sv1-52","sv3-59","sv3-59","sv3-58","sv3-58","sv3-58","sv3-45","sv3-45","sv2-46","sv2-46","sv1-180","sv1-180","sv1-180","sv1-180","sv1-175","sv1-175","sv1-198","sv1-198","sv2-177","sv2-183","sv2-183","sv2-183","sv2-183","sv1-181","sv1-181","sv1-194","sv1-194","sv1-171","sv1-186","sv1-188","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3"],
      },
    ],
    extras: [],
    description: "60-card Greninja ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Kangaskhan ex Battle Deck": {
    decks: [
      {
        name: "Kangaskhan ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-greninja-kangaskhan",
        cards: ["svp-55","sv1-23","sv1-22","sv1-22","sv1-22","sv1-21","sv1-21","sv1-21","sv1-21","sv1-4","sv1-4","sv1-3","sv1-3","sv1-3","sv3-5","sv3-5","sv3-168","sv3-167","sv3-167","sv3-174","sv3-174","sv1-180","sv1-180","sv1-180","sv1-180","sv1-198","sv1-198","sv1-198","sv2-172","sv1-175","sv3-194","sv2-183","sv2-183","sv2-183","sv2-183","sv1-181","sv1-181","sv1-194","sv1-194","sv1-186","sv1-182","sv1-188","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1"],
      },
    ],
    extras: [],
    description: "60-card Kangaskhan ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Houndoom ex Battle Deck": {
    decks: [
      {
        name: "Houndoom ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-houndoom-melmetal",
        cards: ["svp-103","sv3-133","sv3-133","sv3-131","sv3-131","sv3-131","sv3-130","sv3-130","sv3-166","sv3-166","sv3-166","sv4-122","sv4-122","sv4-13","sv4-13","sv4-13","sv2-137","sv2-137","sv4-121","sv4-121","sv4pt5-82","sv4pt5-82","sv4pt5-82","sv4pt5-82","sv4-172","sv4-172","sv4-173","sv4-173","sv1-198","sv1-198","sv1-175","sv2-183","sv2-183","sv2-183","sv2-183","sv3pt5-159","sv3pt5-159","sv1-181","sv1-181","sv1-188","sv1-188","sv1-194","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7"],
      },
    ],
    extras: [],
    description: "60-card Houndoom ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Melmetal ex Battle Deck": {
    decks: [
      {
        name: "Melmetal ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-houndoom-melmetal",
        cards: ["svp-104","sv3-152","sv3-152","sv3-152","sv1-142","sv1-142","sv1-142","sv3-154","sv3-154","sv3-154","sv3-154","sv2-151","sv2-151","sv4-136","sv4-136","sv3-145","sv3-145","sv3-144","sv3-144","sv4pt5-82","sv4pt5-82","sv4pt5-82","sv4-173","sv4-173","sv4-173","sv1-198","sv1-198","sv1-175","sv4-172","sv2-183","sv2-183","sv2-183","sv2-183","sv1-194","sv1-194","sv1-194","sv3pt5-159","sv3pt5-159","sv1-181","sv1-181","sv1-188","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8"],
      },
    ],
    extras: [],
    description: "60-card Melmetal ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Victini ex Battle Deck": {
    decks: [
      {
        name: "Victini ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-victini-miraidon",
        cards: ["svp-142","sv4pt5-10","sv4pt5-10","sv4pt5-10","sv4pt5-9","sv4pt5-9","sv4pt5-9","sv1-38","sv1-38","sv2-36","sv2-36","sv2-36","sv2-34","sv2-34","sv2-34","sv2-34","sv2-28","sv2-28","sv1-164","sv1-164","sv1-180","sv1-180","sv1-180","sv1-180","sv1-198","sv1-198","sv1-198","sv4-172","sv4-172","sv1-175","sv2-183","sv2-183","sv2-183","sv2-183","sv1-181","sv1-181","sv1-181","sv1-194","sv1-194","sv1-194","sv3pt5-159","sv3pt5-159","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2"],
      },
    ],
    extras: [],
    description: "60-card Victini ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Miraidon ex Battle Deck": {
    decks: [
      {
        name: "Miraidon ex Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-ex-battle-decks-victini-miraidon",
        cards: ["svp-143","sv2-67","sv2-67","sv2-67","sv2-66","sv2-66","sv2-66","sv2-66","sv4pt5-19","sv4pt5-19","sv3pt5-25","sv3pt5-25","sv3pt5-25","sv1-79","sv1-79","sv1-77","sv1-77","sv1-77","sv1-164","sv1-164","sv1-180","sv1-180","sv1-180","sv1-180","sv1-198","sv1-198","sv1-198","sv4-172","sv4-172","sv1-175","sv2-183","sv2-183","sv2-183","sv2-183","sv1-181","sv1-181","sv1-181","sv1-194","sv1-194","sv1-194","sv1-170","sv1-170","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4"],
      },
    ],
    extras: [],
    description: "60-card Miraidon ex Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Mega Diancie ex Mega Battle Deck": {
    decks: [
      {
        name: "Mega Diancie ex Mega Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-mega-diancie-ex-mega-battle-deck",
        cards: ["me2-41","me2-41","me2-40","mep-026","me1-63","me1-63","me1-62","me1-62","me2-44","me2-44","me2-43","me2-43","me2-42","me2-42","me2-39","me2-45","me1-119","me1-119","me1-119","me1-119","sv3-186","sv3-186","me1-114","me1-114","sv4pt5-80","zsv10pt5-85","me1-132","me2-94","me2-94","me2-94","me2-94","sv4pt5-84","sv4pt5-84","sv4pt5-84","sv5-144","sv5-144","sv6pt5-61","sv6pt5-61","me1-130","me1-130","me1-131","me1-131","zsv10pt5-79","zsv10pt5-79","me1-122","me1-122","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207"],
      },
    ],
    extras: [],
    description: "60-card Mega Diancie ex Mega Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Mega Gengar ex Mega Battle Deck": {
    decks: [
      {
        name: "Mega Gengar ex Mega Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-mega-gengar-ex-mega-battle-deck",
        cards: ["me2-56","me2-56","me2-55","mep-027","me2-54","me2-54","me2-54","me2-54","me2-68","me2-68","me2-67","me2-67","me2-59","me2-59","me2-62","me2-62","me2-69","me1-119","me1-119","me1-119","me1-119","sv3-186","sv3-186","me1-114","me1-114","me2-87","me2-90","sv4pt5-80","sv4pt5-84","sv4pt5-84","sv4pt5-84","sv5-144","sv5-144","sv6pt5-61","sv6pt5-61","me1-125","me1-125","me1-130","me1-130","me1-131","me1-131","zsv10pt5-84","me1-121","me2-92","me2-92","me1-127","me1-127","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98"],
      },
    ],
    extras: [],
    description: "60-card Mega Gengar ex Mega Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Espeon ex 30th Celebration Battle Deck": {
    decks: [
      {
        name: "Espeon ex 30th Celebration Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-espeon-ex-30th-celebration-battle-deck",
        cards: ["me55-70","me55-70","me55-117","me55-117","me55-117","me4-13","me4-13","me4-12","me4-12","me4-11","me4-11","me4-11","me55-114","mep-102","me2-45","me2-14","me1-119","me1-119","me1-119","me1-119","me2pt5-183","me2pt5-183","me2pt5-183","me2-87","me2-87","sv9-149","sv9-149","me3-84","me3-84","me55-126","me55-126","me55-126","me55-126","me55-128","me55-128","me55-128","me2pt5-184","me2pt5-184","me2pt5-196","me2pt5-196","zsv10pt5-84","zsv10pt5-84","me1-125","me1-125","me55-127","me55-127","zsv10pt5-79","zsv10pt5-79","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-5","sve-5","sve-5","sve-5"],
      },
    ],
    extras: [],
    description: "60-card Espeon ex 30th Celebration Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Umbreon ex 30th Celebration Battle Deck": {
    decks: [
      {
        name: "Umbreon ex 30th Celebration Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-umbreon-ex-30th-celebration-battle-deck",
        cards: ["me55-92","me55-92","me55-118","me55-118","me55-118","me2-68","me2-68","me2-67","me2-67","me2-67","mep-103","me55-57","me55-57","me5-59","me5-59","me1-88","me4-30","me1-119","me1-119","me1-119","me1-119","me2pt5-183","me2pt5-183","me2pt5-183","rsv10pt5-84","rsv10pt5-84","sv9-149","sv9-149","sv9-146","me55-126","me55-126","me55-126","me55-126","me55-128","me55-128","me55-128","me55-128","me2pt5-184","me2pt5-184","me2pt5-196","me2pt5-196","zsv10pt5-84","zsv10pt5-84","me55-127","me55-127","zsv10pt5-79","zsv10pt5-79","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-4","sve-4","sve-4","me5-84","me5-84"],
      },
    ],
    extras: [],
    description: "60-card Umbreon ex 30th Celebration Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Marnie Rival Battle Deck": {
    decks: [
      {
        name: "Marnie Rival Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-marnie-rival-battle-deck",
        cards: ["sv10-130","sv10-130","sv10-131","sv10-131","sv10-132","sv10-132","sv10-133","sv10-134","sv10-134","sv10-134","sv10-134","sv10-135","sv10-135","sv10-135","sv10-136","sv10-136","sv10-137","svp-206","sv5-144","sv5-144","sv5-144","sv10-164","sv1-174","sv4pt5-89","sv4pt5-89","sv4pt5-89","sv2-188","sv1-194","sv1-194","sv4pt5-91","sv4pt5-91","sv4pt5-91","sv4pt5-91","sv2-172","sv2-172","sv8-174","sv8-174","sv8-174","sv2-185","sv2-185","sv9-155","sv9-155","sv9-155","sv9-155","sv10-169","sv10-169","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98"],
      },
    ],
    extras: [],
    description: "60-card Marnie Rival Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Steven Rival Battle Deck": {
    decks: [
      {
        name: "Steven Rival Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-steven-rival-battle-deck",
        cards: ["sv10-83","sv10-83","sv10-84","sv10-84","sv10-86","sv10-142","sv10-142","sv10-143","sv10-143","sv10-143","svp-207","sv10-144","sv10-144","sv10-144","sv10-145","sv10-145","sv5-144","sv5-144","sv5-144","sv10-164","sv1-174","sv1-191","sv1-191","sv1-191","sv2-188","sv1-194","sv1-194","sv1-194","sv1-196","sv1-196","sv1-196","sv1-196","sv2-172","sv2-172","sv8-174","sv8-174","sv8-174","sv2-185","sv2-185","sv1-190","sv1-190","sv1-190","sv1-190","sv10-166","sv10-166","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99"],
      },
    ],
    extras: [],
    description: "60-card Steven Rival Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Pikachu & Zekrom-GX League Battle Deck": {
    decks: [
      {
        name: "Pikachu & Zekrom-GX League Battle Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-pikachu-zekrom-gx-league-battle-deck",
        cards: ["sm9-33","sm9-33","sm11-54","sm9-51","sm9-99","sm9-99","sm9-99","sm9-99","sm11-140","smp-SM244","sm11-66","sm9-40","sm12-198","sm12-198","swsh1-174","swsh1-174","swsh1-174","swsh1-174","swsh1-178","swsh1-178","swsh1-178","swsh1-171","swsh1-171","swsh1-179","swsh1-179","swsh1-183","swsh1-183","swsh1-183","swsh1-183","swsh1-185","swsh1-185","swsh1-162","swsh1-162","swsh1-169","swsh1-169","swsh1-156","swsh1-181","sm11-206","sm11-206","sm10-169","sm10-169","sm10-169","sm9-152","sm9-152","sm9-152","sm11-209","sm11-209","sm9-140","sm9-140","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257"],
      },
    ],
    extras: [],
    description: "60-card Pikachu & Zekrom-GX League Battle Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Let's Play, Eevee! Theme Deck": {
    decks: [
      {
        name: "Let's Play, Eevee! Theme Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-let-s-play-eevee",
        cards: ["sm8-155","sm8-155","sm5-104","sm5-104","smp-SM186","smp-SM186","sm75-3","sm75-3","sm3-19","sm3-19","sm3-18","sm3-18","sm3-18","sm3-23","sm3-23","sm3-22","sm3-22","sm3-22","sm75-55","sm75-55","sm5-102","sm5-102","sm8-38","sm8-38","sm5-119","sm1-119","sm1-119","sm7-132","sm7-132","sm7-132","sm7-132","sm1-126","sm5-133","sm5-133","sm1-127","sm1-128","sm7-147","sm7-147","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2"],
      },
    ],
    extras: [],
    description: "60-card Let's Play, Eevee! Theme Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Sun & Moon Trainer Kit: Alolan Sandslash & Alolan Ninetales": {
    decks: [
      {
        name: "Sun & Moon Trainer Kit: Alolan Sandslash & Alolan Ninetales",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-sun-moon-trainer-kit-alolan-sandslash-alolan-ninetales",
        cards: ["sm3-106","sve-3","sve-3","sve-3","sve-3","sve-3","sve-3","sm4-82","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sve-8","sm5-32","sm3-110","sm5-33","sm2-19","sm2-19","sm4-81","smp-SM127","smp-SM127","sm4-65","sm1-120","sm1-120","sm1-119","sm1-119","sm4-83","sm1-114","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sm4-87","sm3-5","g1-83","g1-83","g1-83","g1-83","g1-83","g1-83","g1-83","sm3-4","sm4-10","sm2-21","sm2-21","sm1-127","sm2-107","smp-SM128","smp-SM128","sm4-88","sm1-120","sm1-120","sm1-119","sm1-119","sm4-71","sm5-104"],
      },
    ],
    extras: [],
    description: "Two 30-card half decks, combined into one 60-card deck for TCG Battle. Opening it adds all 60 cards to your collection and saves the deck. Deck list: Hidden Temple Collectibles.",
  },
  "Pokémon GO V Battle Deck—Mewtwo vs. Melmetal": {
    decks: [
      {
        name: "Mewtwo V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-pok-mon-go-v-battle-deck-mewtwo-vs-melmetal",
        cards: ["swshp-SWSH223","swsh6-73","swsh6-73","swsh6-72","swsh6-72","swsh6-72","swsh6-71","swsh6-71","swsh6-71","swsh9-55","swsh9-55","swsh9-30","swsh9-30","swsh9-30","swsh9-125","swsh1-146","swsh1-146","pgo-34","pgo-34","swsh45-56","swsh45-56","swsh9-130","swsh9-130","swsh9-130","swsh9-130","swsh8-226","swsh8-226","pgo-66","pgo-66","swsh1-162","swsh1-163","swsh1-163","swsh1-164","swsh1-164","swsh1-164","swsh1-164","pgo-67","pgo-67","pgo-67","swsh8-240","swsh8-240","swsh1-183","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207"],
      },
      {
        name: "Melmetal V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-pok-mon-go-v-battle-deck-mewtwo-vs-melmetal",
        cards: ["swshp-SWSH224","swsh8-181","swsh8-181","swsh8-181","swsh8-180","swsh8-180","swsh8-180","swsh8-180","pgo-63","pgo-63","pgo-62","pgo-62","pgo-62","pgo-61","pgo-61","pgo-61","swsh6-114","swsh6-114","swsh6-114","swsh4-128","swsh4-128","swsh9-130","swsh9-130","swsh9-130","swsh9-130","swsh8-226","swsh8-226","pgo-66","pgo-66","swsh1-163","swsh1-163","swsh1-164","swsh1-164","swsh1-164","swsh1-164","pgo-67","pgo-67","pgo-67","swsh1-170","swsh8-240","swsh8-240","swsh1-183","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99"],
      },
    ],
    extras: ["swsh2-154","swsh2-154","swshp-SWSH178","swshp-SWSH178","swshp-SWSH178","pgo-66","pgo-66","pgo-67","pgo-67","pgo-69","pgo-69"],
    description: "Two 60-card decks, Mewtwo V Deck and Melmetal V Deck, plus 11 additional Trainer cards. Opening it adds all 131 cards to your collection and saves both decks for TCG Battle. Deck lists: Hidden Temple Collectibles.",
  },
  "V Battle Deck—Lycanroc vs. Corviknight": {
    decks: [
      {
        name: "Lycanroc V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-lycanroc-vs-corviknight",
        cards: ["swshp-SWSH199","swsh6-77","swsh6-77","swsh6-77","swsh6-76","swsh6-76","swsh6-76","swsh6-76","swsh2-95","swsh2-95","swsh2-95","swsh2-94","swsh2-94","swsh2-94","swsh2-94","swsh8-139","swsh8-139","swsh8-138","swsh8-138","swsh1-100","swsh1-100","swsh8-226","swsh8-226","swsh8-228","swsh5-125","swsh5-125","swsh1-163","swsh1-163","swsh1-164","swsh1-164","swsh1-164","swsh1-164","swsh45-59","swsh45-59","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh1-177","swsh8-240","swsh8-240","swsh2-167","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258","sv1-258"],
      },
      {
        name: "Corviknight V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-lycanroc-vs-corviknight",
        cards: ["swshp-SWSH200","swsh2-127","swsh2-127","swsh2-127","swsh4-112","swsh4-112","swsh4-112","swsh4-112","swsh1-131","swsh1-131","swsh1-131","swsh1-130","swsh1-130","swsh1-130","swsh1-130","swsh4-121","swsh4-121","swsh8-186","swsh8-186","swsh6-114","swsh6-114","swsh8-226","swsh8-226","swsh8-228","swsh5-125","swsh5-125","swsh1-163","swsh1-163","swsh1-164","swsh1-164","swsh1-164","swsh1-164","swsh45-59","swsh45-59","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh1-177","swsh8-240","swsh8-240","swsh2-167","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99","sv6pt5-99"],
      },
    ],
    extras: [],
    description: "Two 60-card decks: Lycanroc V Deck and Corviknight V Deck. Opening it adds all 120 cards to your collection and saves both decks for TCG Battle. Deck lists: Hidden Temple Collectibles.",
  },
  "V Battle Deck—Rayquaza vs. Noivern": {
    decks: [
      {
        name: "Rayquaza V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-rayquaza-vs-noivern",
        cards: ["swshp-SWSH147","swsh7-53","swsh7-53","swsh7-52","swsh7-52","swsh7-52","swsh6-24","swsh6-24","swsh6-23","swsh6-23","swsh6-23","swsh6-52","swsh6-52","swsh4-52","swsh4-51","swsh4-51","swsh3-27","swsh3-27","swsh3-26","swsh3-26","swsh3-26","swsh2-158","swsh2-158","swsh1-160","swsh1-161","swsh1-161","swsh5-125","swsh5-125","swsh1-163","swsh1-163","swsh7-149","swsh1-164","swsh1-164","swsh1-164","swsh1-164","swsh45-59","swsh45-59","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh1-177","swsh1-177","swsh2-167","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257"],
      },
      {
        name: "Noivern V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-rayquaza-vs-noivern",
        cards: ["swshp-SWSH148","swsh3-140","swsh3-140","swsh2-77","swsh2-77","swsh2-76","swsh2-76","swsh2-76","swsh5-91","swsh5-91","swsh5-90","swsh5-90","swsh5-90","swsh5-89","swsh5-89","swsh5-89","swsh2-87","swsh2-87","swsh2-86","swsh2-86","swsh2-86","swsh7-143","swsh7-143","swsh7-143","swsh7-143","swsh2-158","swsh1-161","swsh1-161","swsh5-125","swsh5-125","swsh1-163","swsh1-163","swsh7-149","swsh1-164","swsh1-164","swsh1-164","swsh1-164","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh1-177","swsh1-177","swsh2-167","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv6pt5-98","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207"],
      },
    ],
    extras: [],
    description: "Two 60-card decks: Rayquaza V Deck and Noivern V Deck. Opening it adds all 120 cards to your collection and saves both decks for TCG Battle. Deck lists: Hidden Temple Collectibles.",
  },
  "V Battle Deck—Venusaur vs. Blastoise": {
    decks: [
      {
        name: "Venusaur V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-venusaur-vs-blastoise",
        cards: ["swshp-SWSH100","swsh45-2","swsh45-2","swsh45-1","swsh45-1","swsh45-1","swsh4-18","swsh4-18","swsh4-17","swsh4-17","swsh4-17","swsh45-15","swsh45-14","swsh45-14","swsh1-8","swsh1-8","swsh1-8","swsh2-6","swsh2-6","swsh45-56","swsh45-56","swsh1-157","swsh1-157","swsh2-158","swsh2-158","swsh2-158","swsh2-158","swsh1-163","swsh1-164","swsh1-164","swsh45-59","swsh45-59","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh1-175","swsh1-177","swsh1-177","swsh2-167","swsh1-183","swsh1-183","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1","sve-1"],
      },
      {
        name: "Blastoise V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-venusaur-vs-blastoise",
        cards: ["swshp-SWSH101","swsh1-61","swsh1-61","swsh45-26","swsh45-26","swsh45-26","swsh35-12","swsh35-12","swsh35-11","swsh35-11","swsh35-11","swsh35-11","swsh2-53","swsh2-52","swsh2-52","swsh45-25","swsh45-25","swsh45-28","swsh45-28","swsh3-50","swsh3-50","swsh1-157","swsh1-157","swsh2-156","swsh2-156","swsh2-158","swsh2-158","swsh2-158","swsh2-158","swsh1-160","swsh1-163","swsh1-164","swsh1-164","swsh45-59","swsh45-59","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh2-167","swsh1-183","swsh1-183","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11","sve-11"],
      },
    ],
    extras: [],
    description: "Two 60-card decks: Venusaur V Deck and Blastoise V Deck. Opening it adds all 120 cards to your collection and saves both decks for TCG Battle. Deck lists: Hidden Temple Collectibles.",
  },
  "V Battle Deck—Victini vs. Gardevoir": {
    decks: [
      {
        name: "Victini V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-victini-vs-gardevoir",
        cards: ["swshp-SWSH104","swsh1-34","swsh1-34","swsh1-32","swsh1-32","swsh1-32","swsh1-30","swsh1-30","swsh1-30","swsh1-23","swsh1-23","swsh1-22","swsh1-22","swsh1-22","swsh1-29","swsh1-147","swsh1-146","swsh1-146","swsh4-139","swsh4-139","swsh1-157","swsh1-157","swsh2-158","swsh2-158","swsh1-163","swsh1-164","swsh1-164","swsh45-59","swsh45-59","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh5-129","swsh5-129","swsh2-161","swsh2-161","swsh45-60","swsh45-60","swsh2-167","swsh1-183","swsh1-183","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230","sv3-230"],
      },
      {
        name: "Gardevoir V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-victini-vs-gardevoir",
        cards: ["swshp-SWSH105","swsh3-71","swsh3-71","swsh3-70","swsh3-70","swsh3-70","swsh4-64","swsh4-64","swsh4-63","swsh4-63","swsh2-91","swsh2-91","swsh2-90","swsh2-90","swsh2-90","swsh2-89","swsh2-89","swsh2-89","swsh2-148","swsh2-148","swsh1-157","swsh2-158","swsh2-158","swsh1-163","swsh1-163","swsh1-164","swsh1-164","swsh45-59","swsh45-59","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh5-129","swsh5-129","swsh1-177","swsh45-60","swsh45-60","swsh2-167","swsh1-183","swsh1-183","swsh35-66","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207"],
      },
    ],
    extras: [],
    description: "Two 60-card decks: Victini V Deck and Gardevoir V Deck. Opening it adds all 120 cards to your collection and saves both decks for TCG Battle. Deck lists: Hidden Temple Collectibles.",
  },
  "V Battle Deck—Zeraora vs. Deoxys": {
    decks: [
      {
        name: "Zeraora V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-zeraora-vs-deoxys",
        cards: ["swshp-SWSH263","swsh2-62","swsh2-62","swsh8-92","swsh8-92","swsh8-92","swsh8-91","swsh8-91","swsh8-91","swsh8-91","swsh8-99","swsh8-99","swsh8-98","swsh8-98","swsh8-98","swsh1-76","swsh1-76","swsh1-74","swsh1-74","swsh1-74","swsh6-52","swsh8-226","swsh8-226","swsh5-125","swsh5-125","swsh1-163","swsh1-163","swsh1-164","swsh1-164","swsh1-164","swsh1-164","swsh45-59","swsh45-59","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh11-159","swsh1-177","swsh8-240","swsh8-240","swsh2-167","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257","sv1-257"],
      },
      {
        name: "Deoxys V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-v-battle-deck-zeraora-vs-deoxys",
        cards: ["swshp-SWSH266","swsh6-61","swsh6-61","swsh10-61","swsh10-61","swsh10-61","swsh10-60","swsh10-60","swsh10-60","swsh10-60","swsh9-59","swsh9-59","swsh9-58","swsh9-58","swsh9-58","swsh10-64","swsh10-64","swsh10-63","swsh10-63","swsh10-63","swsh6-64","swsh8-226","swsh8-226","swsh8-228","swsh1-163","swsh1-163","swsh1-164","swsh1-164","swsh1-164","swsh1-164","swsh45-59","swsh45-59","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh7-150","swsh8-240","swsh8-240","swsh2-167","swsh10-154","swsh10-154","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207","sv3pt5-207"],
      },
    ],
    extras: [],
    description: "Two 60-card decks: Zeraora V Deck and Deoxys V Deck. Opening it adds all 120 cards to your collection and saves both decks for TCG Battle. Deck lists: Hidden Temple Collectibles.",
  },
  "Battle Academy 2022 [Eevee Deck stamp]": {
    decks: [
      {
        name: "Eevee V Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-battle-academy-2022",
        cards: ["swshp-SWSH065","swsh8-167","swsh8-167","swsh8-162","swsh8-162","swsh8-162","swsh8-163","swsh8-163","swsh8-170","swsh8-170","swsh8-170","swsh8-171","swsh8-171","swsh35-35","swsh35-35","swsh35-35","swsh35-35","swsh35-36","swsh35-36","swsh35-36","swshp-SWSH193","swshp-SWSH193","swsh1-183","swsh1-183","swsh1-164","swsh1-164","swsh1-164","swsh1-164","swsh1-165","swsh1-165","swsh1-165","swsh1-165","swsh8-240","swsh8-240","swsh8-240","swsh8-226","swsh8-226","swsh8-226","swsh8-226","swsh2-167","swsh3-165","swsh8-228","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7"],
      },
    ],
    extras: [],
    description: "60-card Eevee V Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Battle Academy 2024: Armarouge Deck": {
    decks: [
      {
        name: "Armarouge ex Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-battle-academy-2024",
        cards: ["sv4-23","sv4-23","sv4-23","sv4-23","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sve-2","sv1-35","sv1-35","sv1-33","sv1-33","sv1-33","sv2-39","sv2-39","sv2-39","sv2-36","sv2-36","sv2-36","sv1-198","sv1-198","sv1-198","sv1-34","sv1-34","sv1-188","sv1-188","sv1-180","sv1-180","sv1-180","sv1-180","sv3-40","sv3-40","sv2-183","sv2-183","sv2-183","sv2-183","svp-114","svp-114","sv1-38","sv1-194","sv1-194","sv1-181","sv3-41","sv1-175","sv4-167","svp-105"],
      },
    ],
    extras: [],
    description: "60-card Armarouge ex Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Battle Academy 2024: Darkrai Deck": {
    decks: [
      {
        name: "Darkrai ex Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-battle-academy-2024",
        cards: ["svp-110","sv3-139","sv3-139","sv3-139","sv3-139","sv3-140","sv3-140","sv3-140","svp-111","svp-111","svp-111","svp-111","svp-112","svp-112","svp-112","svp-113","svp-113","sv2-137","sv2-137","sv4-118","sv4-118","sv1-164","sv2-183","sv2-183","sv2-183","sv2-183","sv1-194","sv1-194","sv1-188","sv1-188","sv1-181","sv1-180","sv1-180","sv1-180","sv1-180","sv1-198","sv1-198","sv1-198","svp-114","svp-114","sv1-175","sv2-172","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7","sve-7"],
      },
    ],
    extras: [],
    description: "60-card Darkrai ex Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
  "Battle Academy 2024: Pikachu Deck": {
    decks: [
      {
        name: "Pikachu ex Deck",
        source: "https://www.hiddentemplecollectibles.com/pages/tcg-battle-academy-2024",
        cards: ["sv2-66","sv2-66","sv2-66","sv2-66","svp-107","svp-107","svp-107","svp-107","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","sve-4","svp-108","svp-108","svp-108","sv2-67","sv2-67","sv2-67","sv1-180","sv1-180","sv1-180","sv1-180","sv1-69","sv1-188","sv1-188","sv1-77","sv1-77","sv1-198","sv1-198","sv1-198","svp-148","svp-114","svp-114","svp-109","svp-109","sv2-183","sv2-183","sv2-183","sv2-183","sv1-170","sv1-194","sv1-194","sv2-82","sv1-181","sv1-175","svp-106"],
      },
    ],
    extras: [],
    description: "60-card Pikachu ex Deck. Opening it adds all 60 cards to your collection and saves the deck for TCG Battle. Deck list: Hidden Temple Collectibles.",
  },
}

const normalize = (name: string): string => name.trim().toLowerCase()
const BY_KEY = new Map(Object.entries(PRECON_BY_NAME).map(([name, value]) => [normalize(name), value]))

export function preconProductFor(name: string): PreconProduct | null {
  return BY_KEY.get(normalize(name)) ?? null
}

export function hasPreconDeck(name: string): boolean {
  return BY_KEY.has(normalize(name))
}
