#!/usr/bin/env sh
set -eu
BASE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
node "$BASE/auction-model-smoke.js"
node "$BASE/auction-log-smoke.js"
node "$BASE/auction-record-smoke.js"
node "$BASE/auction-data-smoke.js"
node "$BASE/auction-history-smoke.js"
echo "All auction smoke tests passed."
