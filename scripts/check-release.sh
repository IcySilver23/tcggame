#!/usr/bin/env bash
# The release gate: the checks that must be green before an installer or a
# portable zip is allowed to exist.
#
#   npm run check:sealed        sealed audit + hit odds + daily deals + failure path
#   npm run check:odds          hit odds on their own (no rarity on the generic weight)
#   tmp/check-sealed-evidence.ts the Modern sealed shelf: every quoted product's packs,
#                               promos and price, with each shelf quote pinned as a
#                               literal and its date, so a wrong row in
#                               XY_BOOSTER_SHELF, BW_BOOSTER_SHELF or
#                               BUNDLE_DISPLAY_SHELF fails the gate instead of pricing
#                               from itself
#   npm run check:changelog     the ✨ What's New rules
#   npm run check:promo-badge   the shelf's promo tag: no clipping, no price collision
#   npm run check:moves         every card in the modern set has sourced combat data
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
#
# Called by scripts/build-installer.sh#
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
step "release gate 1/14: changelog rules"
npm run --silent check:changelog

# 2. Also static: a three-promo shelf tag must show every name and stay clear of
#    the price label. It reads src/styles.css and src/views/Packs.tsx.
step "release gate 2/14: promo badge layout"
npm run --silent check:promo-badge

# 3. The sealed audit resolves its own isolated home (a copy of data/tcglife.db,
#    a prepared snapshot, or a catalogue seeded from data/catalog-seed.db), brings
#    that copy to boot state — stale release lines applied, missing pull tables
#    built — and runs the hit-odds and daily-deal checks underneath the audit.
#    Its reports go to tmp/ as well: refreshing the tracked reports/ copies stays
#    a deliberate act (`npm run check:sealed` by hand), so a release build never
#    leaves the working tree dirty mid-release.
step "release gate 3/14: sealed audit"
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
step "release gate 4/14: hit odds"
TCGLIFE_HOME="$SOURCE_HOME" HIT_ODDS_REPORT_DIR="$PWD/$TMP/reports" npm run --silent check:odds

# Slice 0 of the playable TCG: a card with no sourced combat row is not playable.
# The gate save must carry the imported sv1 data, or the release check fails.
step "release gate 5/14: combat data"
TCGLIFE_HOME="$SOURCE_HOME" npm run --silent check:moves | tail -3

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

# 6-14. The proofs that live in tmp/ rather than in package.json.
TSX=./node_modules/tsx/dist/cli.mjs

# The shelf's own quotes. This check stated its expectations as literals with the date
# each was read, precisely because reading them back out of the tables it prices from
# could not fail: a wrong row was both the answer and the thing it was compared to.
# Run by hand it caught $2,707.61 against $2,747.49 for one box, so it belongs here
# rather than in a habit. It opens and rips products, so it gets its own scratch home.
EVIDENCE=$(scratch evidence)
step "release gate 6/14: sealed shelf quotes"
TCGLIFE_HOME="$EVIDENCE" node "$TSX" tmp/check-sealed-evidence.ts | tail -3

# The ladder is what the panels quote and the pull table is what the roller
# deals; nothing compared them until 0.94.10 got the first one wrong.
step "release gate 7/14: hit ladders"
TCGLIFE_HOME="$SOURCE_HOME" node "$TSX" tmp/check-hit-ladders.ts | tail -3

step "release gate 8/14: Academy steps"
TCGLIFE_HOME="$ACADEMY" node "$TSX" tmp/check-academy-steps.ts | tail -3

step "release gate 9/14: Generations boxes"
TCGLIFE_HOME="$GENERATIONS" node "$TSX" tmp/check-generations.ts | tail -3

# The rare slot is priced at its era's holo rate (1 in 3 for the Wizards and EX
# years) rather than as one flat pool, and that rate feeds every pre-2011 pack's
# EV, which feeds the boxes those packs sit in. A flat average would raise the
# slot and push modelled boxes off their sold medians, so the figure is checked
# on every build instead of being watched by hand.
step "release gate 10/14: rare slot rate"
TCGLIFE_HOME="$SOURCE_HOME" node "$TSX" tmp/check-rare-rate.ts | tail -4

step "release gate 11/14: bulk buy and rip"
TCGLIFE_HOME="$BULK" node "$TSX" tmp/check-bulk.ts | tail -4

# This one clears each shipped line's marker and re-applies it, then registers a
# synthetic third line for the run and takes it on the same save. That is the JP
# case: a line this build has never seen rebuilding only its own pack table while
# the English line does nothing.
step "release gate 12/14: release lines"
node "$TSX" tmp/check-release-lines.ts | tail -4

# The registry every seeded row cites (roadmap 2.0, phase 0.3). Static: it reads
# the release files, not a save.
step "release gate 13/14: release sources"
bash scripts/check-sources.sh

# Every release file is written by a script in tmp/, and the registry lives in the
# same file as the rows those scripts rebuild. This runs each emitter for real
# into a scratch copy and fails if the copy lost a claim, a citation or a row it
# does not own. It needs a catalogue to anchor prices against, so a checkout with
# no dev save skips it; `check:sources` above still audits the shipped file.
if [ -f data/tcglife.db ]; then
  step "release gate 14/14: emitter round-trip"
  npm run --silent check:emitters | tail -4
else
  echo
  echo "==> release gate 14/14: emitter round-trip skipped — no data/tcglife.db to anchor prices against"
fi


echo
echo "release gate passed: changelog, promo badge, sealed audit, hit odds, combat data, hit ladders, Academy steps, Generations boxes, rare slot rate, bulk rip, release lines, release sources, emitter round-trip"
