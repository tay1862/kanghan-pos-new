#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bunx --no-install wrangler deploy --dry-run --config tests/wrangler.jsonc --outdir "$PWD/dist/local"
bun run openapi:tickets > dist/local/tickets.openapi.json
cd ../../spikes/t01/worker
bun install --frozen-lockfile
node probes/api.mjs
node probes/orders.mjs
node probes/transfers.mjs
node probes/production.mjs
