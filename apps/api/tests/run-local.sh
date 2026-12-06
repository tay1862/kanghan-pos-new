#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bunx --no-install wrangler deploy --dry-run --config tests/wrangler.jsonc --outdir "$PWD/dist/local"
bun build tests/mobile-contract.ts --target node --outdir "$PWD/dist/mobile-contract"
cd ../../spikes/t01/worker
bun install --frozen-lockfile
node probes/api.mjs
