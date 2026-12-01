#!/usr/bin/env bash
# The release gate: the checks that must be green before an installer or a
# portable zip is allowed to exist.
#
#   npm run check:sealed        sealed audit + hit odds + daily deals + failure path
#   npm run check:odds          hit odds on their own (no rarity on the generic weight)
#   npm run check:changelog     the ✨ What's New rules
#   npm run check:promo-badge   the shelf's promo tag: no clipping, no price collision
#   tmp/check-academy-steps.ts  every Academy step, plus the legacy-waiver edge
#   tmp/check-generations.ts    the fifteen Generations boxes: packs, promos, art, price
#   tmp/check-hit-ladders.ts    every set's hit ladder against the pull table it deals
#   tmp/check-rare-rate.ts      the rare slot is the era's holo rate, and the boxes it feeds
#   tmp/check-bulk.ts           quantity buys and bulk rips, wrapper by wrapper
#   tmp/check-release-lines.ts  every release line audited, applied under its own
#                               marker, a third (synthetic) line landed on a save that
#                               already holds the other two, and a set whose table was
#                               cleared healed back from the file's own ladder
#   tmp/check-release-sources.ts every seeded row's claim, its url and its date, and
#                               no claim that no row rests on (scripts/check-sources.sh)
#   tmp/check-mainland-index.ts the Chinese line's published perimeter: every set or
#                               product with its count, and every catalogue set in it
#   tmp/check-cn-art.ts         every Chinese card shows its own Simplified Chinese
#                               scan: a local file named after the card, present on
#                               disk, so no emitter can quietly borrow art again
#   tmp/check-zh-foil.ts        the language axis: the save's Chinese sets are the list
#                               printing-db.ts names, no holo borrows an English era
#                               paper, and only the sets that state a reverse claim one
#   tmp/check-cn-set.ts <id>    each imported Chinese set on its own: the printed counts,
#                               its own scans, the wrapper the pull table deals, the
#                               shop's rip at 85% of the sticker, and the save's stored
#                               prices against the release file. One set per config row
#                               in tmp/cn-sets.mjs, so a new import joins the gate by
#                               being added there rather than to this script.
#   tmp/check-cs-packs.ts       the six Sword & Shield sets holding the redrawn Pokémon
#                               GO cards: five cards one foil per pack, every card its own
#                               scan, and the shelf at the ¥10 sticker with a rip at 85%
#                               of it — the floor rule that prices a ¥10 pack at a US
#                               booster's $2.50 had these packs reading 61–72%
#
# Called by scripts/build-installer.sh BEFORE anything is built, so a red check
# costs a minute instead of a seven-minute build and a public download. 0.90.0
# shipped a display that paid out 32% on every rip because the sealed audit had
# not been run since the bulk code landed; this is what stops that being a
# memory exercise.
#
#   bash scripts/check-release.sh
#
# The player's save is never touched. The sealed audit resolves its own isolated
# copy; the Academy and bulk checks each get a scratch copy of that home, because
# one deletes the save's academy:* meta and the other buys and rips stock.
set -euo pipefail
cd "$(dirname "$0")/.."

TMP=tmp/release-check
rm -rf "$TMP"
mkdir -p "$TMP/reports"

step() { echo; echo "==> $1"; }

# 1. Static and instant: fail here before a single save is copied.
step "release gate 1/16: changelog rules"
npm run --silent check:changelog

# 2. Also static: a three-promo shelf tag must show every name and stay clear of
#    the price label. It reads src/styles.css and src/views/Packs.tsx.
step "release gate 2/16: promo badge layout"
npm run --silent check:promo-badge

# 3. The sealed audit resolves its own isolated home (a copy of data/tcglife.db,
#    a prepared snapshot, or a catalogue seeded from data/catalog-seed.db), brings
#    that copy to boot state — stale release lines applied, missing pull tables
#    built — and runs the hit-odds and daily-deal checks underneath the audit.
#    Its reports go to tmp/ as well: refreshing the tracked reports/ copies stays
#    a deliberate act (`npm run check:sealed` by hand), so a release build never
#    leaves the working tree dirty mid-release.
step "release gate 3/16: sealed audit"
SEALED_AUDIT_REPORT_DIR="$PWD/$TMP/reports" npm run --silent check:sealed

# 4. Whatever that just resolved is what the remaining checks copy: already
#    isolated from the player's save, and on a checkout with no dev save it is
#    the freshly seeded catalogue.
SAVE=""
for home in tmp/sealed-audit-home tmp/audit-home; do
  if [ -f "$home/data/tcglife.db" ]; then SAVE="$home/data/tcglife.db"; break; fi
done
if [ -z "$SAVE" ] && [ -f data/tcglife.db ]; then SAVE="data/tcglife.db"; fi
if [ -z "$SAVE" ]; then
  echo "!! the sealed audit left no save to copy for the Academy and bulk checks"
  exit 1
fi
SOURCE_HOME=$(dirname "$(dirname "$SAVE")")
echo "gate save: $SAVE"

# 5. The hit-odds check on its own name, against that save. Its report goes to
#    tmp/ so a release build never rewrites the tracked reports/ copies.
step "release gate 4/16: hit odds"
TCGLIFE_HOME="$SOURCE_HOME" HIT_ODDS_REPORT_DIR="$PWD/$TMP/reports" npm run --silent check:odds

# A scratch home: the save plus the schema the services expect to find beside it.
# The save is taken by SQLite (tmp/save-copy.mjs, VACUUM INTO), never by copying the
# main file and its sidecars: a running dev server writes and checkpoints while the
# gate runs, and a main file copied against a WAL from another moment is a state the
# game never wrote. That is what once turned the Academy step red on a clean save.
scratch() {
  local dir="$TMP/$1"
  mkdir -p "$dir/data"
  node tmp/save-copy.mjs "$SAVE" "$dir/data/tcglife.db" >&2 || {
    echo "!! could not take a SQLite snapshot of $SAVE for $dir" >&2
    exit 1
  }
  if [ -f "$SOURCE_HOME/schema.sql" ]; then cp "$SOURCE_HOME/schema.sql" "$dir/schema.sql"
  else cp server/schema.sql "$dir/schema.sql"; fi
  echo "$dir"
}

ACADEMY=$(scratch academy)
BULK=$(scratch bulk)

# Generations runs on a FACTORY-FRESH catalogue rather than a copy of the dev
# save. 0.91.1 first went out with boxes that could not be opened on a new
# machine — the wrapper row they deal from was only ever seeded into saves that
# predated it — and a check against a played save cannot see that shape at all.
# So this home starts from the seed and schema and grows everything the way a
# first boot does.
GENERATIONS="$TMP/generations"
if [ -f data/catalog-seed.db ]; then
  rm -rf "$GENERATIONS"
  mkdir -p "$GENERATIONS/data"
  cp data/catalog-seed.db "$GENERATIONS/data/catalog-seed.db"
  cp server/schema.sql "$GENERATIONS/schema.sql"
else
  GENERATIONS=$(scratch generations)
fi

# The bulk check buys a few boosters, so a dev save that has been spent down
# would fail it for the wrong reason. The COPY is topped up; the real save is
# never opened.
node -e 'const db=require("better-sqlite3")(process.argv[1]);const r=db.prepare("SELECT cash FROM game_state WHERE id=1").get();if(r&&r.cash<200){db.prepare("UPDATE game_state SET cash=200 WHERE id=1").run();console.log("gate: scratch cash",r.cash,"-> 200")}db.close()' "$BULK/data/tcglife.db"

# 5-10. The proofs that live in tmp/ rather than in package.json.
TSX=./node_modules/tsx/dist/cli.mjs

# The ladder is what the panels quote and the pull table is what the roller
# deals; nothing compared them until 0.94.10 got the first one wrong.
step "release gate 5/16: hit ladders"
TCGLIFE_HOME="$SOURCE_HOME" node "$TSX" tmp/check-hit-ladders.ts | tail -3

step "release gate 6/16: Academy steps"
TCGLIFE_HOME="$ACADEMY" node "$TSX" tmp/check-academy-steps.ts | tail -3

step "release gate 7/16: Generations boxes"
TCGLIFE_HOME="$GENERATIONS" node "$TSX" tmp/check-generations.ts | tail -3

# The rare slot is priced at its era's holo rate (1 in 3 for the Wizards and EX
# years) rather than as one flat pool, and that rate feeds every pre-2011 pack's
# EV, which feeds the boxes those packs sit in. A flat average would raise the
# slot and push modelled boxes off their sold medians, so the figure is checked
# on every build instead of being watched by hand.
step "release gate 8/16: rare slot rate"
TCGLIFE_HOME="$SOURCE_HOME" node "$TSX" tmp/check-rare-rate.ts | tail -4

step "release gate 9/16: bulk buy and rip"
TCGLIFE_HOME="$BULK" node "$TSX" tmp/check-bulk.ts | tail -4

# This one clears each shipped line's marker and re-applies it, then registers a
# synthetic third line for the run and takes it on the same save. That is the JP
# case: a line this build has never seen rebuilding only its own pack table while
# the English and Chinese lines do nothing.
step "release gate 10/16: release lines"
node "$TSX" tmp/check-release-lines.ts | tail -4

# The registry every seeded row cites (roadmap 2.0, phase 0.3). Static: it reads
# the release files, not a save.
step "release gate 11/17: release sources"
bash scripts/check-sources.sh

# Every release file is written by a script in tmp/, and the registry lives in the
# same file as the rows those scripts rebuild. This runs each emitter for real
# into a scratch copy and fails if the copy lost a claim, a citation or a row it
# does not own. It needs a catalogue to anchor prices against, so a checkout with
# no dev save skips it; `check:sources` above still audits the shipped file.
if [ -f data/tcglife.db ]; then
  step "release gate 12/17: emitter round-trip"
  npm run --silent check:emitters | tail -4
else
  echo
  echo "==> release gate 12/17: emitter round-trip skipped — no data/tcglife.db to anchor prices against"
fi

# The line's own index (roadmap 2.0, phase 1.1). Static: it reads the index and
# the release file, never a save. It pins how many mainland sets and products the
# published tables carry, how many are in the catalogue, and that the coverage
# runs both ways — so a set cannot enter or leave the line unnoticed.
step "release gate 13/17: mainland index"
npm run --silent check:mainland | tail -4

# The line's pictures. Every Chinese card must point at a shipped scan of its own —
# under /catalog-art/, on disk, and named after the card id — so an emitter that calls
# `assignArt` and forgets `applyCnScans` fails here instead of shipping an English
# printing of the same Pokémon. It reads the release file and the disk, never a save,
# so it runs in every checkout, and it needs no catalogue: a borrowed URL, a missing
# file and a scan filed under the wrong card are all the same failure.
step "release gate 14/17: Chinese card art"
npm run --silent check:cn-art | tail -4

# The language axis the foil sits on (roadmap 2.0, phase 1.4). Reads the save, never
# writes it: every Simplified Chinese set in it is the same list printing-db.ts names, no
# standard holo in the line resolves through an English era paper, and only the six sets
# that state a reverse print claim one. Without this step a new import can join the
# catalogue and leave ZH_SETS behind — which is how the eight CSV expansions once wore
# English era papers on their Chinese cards.
if [ -f data/tcglife.db ]; then
  step "release gate 15/17: Chinese foil papers"
  node "$TSX" tmp/check-zh-foil.ts | tail -4
else
  echo
  echo "==> release gate 15/17: Chinese foil papers skipped — no data/tcglife.db to read"
fi

# The imported Chinese sets, one at a time. Each check copies the save, clears that set,
# applies the release line and proves the printed counts, the scans, the wrapper and the
# shop's own rip estimate. This is the step that catches a release-file rebuild which
# resets solved prices to their researched scale: the pack then reads above its sticker
# and rip-positive, which is exactly what 0.94.47 shipped without noticing. It also reads
# the dev save itself: the loader seeds a price once and never overwrites it, so a save
# that booted a set before the reprice solved it keeps the earlier tier and stays
# rip-positive forever unless the solved numbers are landed in it (0.94.55's Stellar
# Crystal did exactly that). Any stored row that disagrees with the file now fails here.
if [ -f data/tcglife.db ]; then
  step "release gate 16/17: Chinese per-set imports"
  for id in $(node -e "import('./tmp/cn-sets.mjs').then((m) => console.log(Object.keys(m.CN_SETS).join(' ')))"); do
    echo "  -- $id"
    node "$TSX" tmp/check-cn-set.ts "$id" | tail -2
  done
else
  echo
  echo "==> release gate 16/17: Chinese per-set imports skipped — no data/tcglife.db to copy"
fi

# The six Sword & Shield sets that carry the redrawn Pokémon GO cards. Their wrapper is
# ¥10 like the rest of the mainland line, so $1.41 is what the shelf charges: a US
# booster's $2.50 floor once priced them 78% above their own sticker, and every pack
# read 61–72% of a price nobody had paid. This step holds both halves of that fix — the
# shelf at the sticker, and a rip at 85% of it — so neither can drift back. The band is
# the same 80–90% the per-set checks use, because the estimate rides the market weather
# the prices were solved at; a season that moves it further means re-solve, not re-band.
if [ -f data/tcglife.db ]; then
  step "release gate 17/17: Chinese Sword & Shield shelves"
  node "$TSX" tmp/check-cs-packs.ts | tail -3
else
  echo
  echo "==> release gate 17/17: Chinese Sword & Shield shelves skipped — no data/tcglife.db to copy"
fi

echo
echo "release gate passed: changelog, promo badge, sealed audit, hit odds, hit ladders, Academy steps, Generations boxes, rare slot rate, bulk rip, release lines, release sources, emitter round-trip, mainland index, Chinese card art, Chinese foil papers, Chinese per-set imports, Chinese Sword & Shield shelves"
