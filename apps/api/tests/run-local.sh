#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bunx --no-install wrangler deploy --dry-run --config tests/wrangler.jsonc --outdir "$PWD/dist/local"
bun run openapi:tickets > dist/local/tickets.openapi.json
bun build src/notifications/push-dispatch.ts --target=node --outfile=dist/local/dispatch.mjs
bun build ../mobile/src/api.ts --target=node --outfile=dist/local/mobile.mjs
bun build ../mobile/tests/local-client.ts --target=node --outfile=dist/local/local-client.mjs
cd ../../spikes/t01/worker
bun install --frozen-lockfile
node probes/api.mjs
node probes/orders.mjs
node probes/transfers.mjs
node probes/production.mjs
node probes/notifications.mjs
node probes/realtime.mjs
node probes/push.mjs
node probes/billing.mjs
node probes/payments.mjs
node probes/mobile.mjs
node probes/mobile.mjs --orders
node probes/mobile.mjs --kitchen
node probes/mobile.mjs --inbox
node probes/mobile.mjs --checkout
node probes/mobile.mjs --drafts
node probes/mobile.mjs --queue

node probes/admin.mjs
node probes/pilot.mjs
node probes/day-close.mjs
node probes/discount.mjs
node probes/discount-refund-history.mjs
node probes/sales-report.mjs
node probes/receipts.mjs
node probes/modifiers.mjs
node probes/bill-receipts.mjs
node probes/financial-readiness.mjs
