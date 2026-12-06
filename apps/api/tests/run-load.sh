#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bunx --no-install wrangler deploy --dry-run --config tests/wrangler.jsonc --outdir "$PWD/dist/local"
cd ../../spikes/t01/worker
bun install --frozen-lockfile
node probes/load-kds.mjs "$@"
