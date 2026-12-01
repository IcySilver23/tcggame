#!/usr/bin/env bash
# The source gate (roadmap 2.0, phase 0.3).
#
# Every row a release file seeds has to name what it was read from, and every
# claim it names has to exist, be dated and say what it proves. This is the check
# that stops the registry becoming another paragraph: it fails on a seeded set,
# card or product with no source, on a citation that names a claim the file does
# not carry, and on a claim no row rests on.
#
# Static: it reads server/catalog/releases/*.json and opens no save.
#
#   bash scripts/check-sources.sh
set -euo pipefail
cd "$(dirname "$0")/.."

npm run --silent check:sources
