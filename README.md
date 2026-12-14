# Kanghan POS

A mobile-first restaurant POS under development. This repository currently contains a React Native/Expo role and language preview, a Hono development API with username sessions, tickets, order submission and station queues, pure restaurant domain rules, and local Cloudflare probes. It does not yet accept real restaurant orders or payments.

## Scope of this recovery branch

This branch starts at `dd66152` (T05). It reconstructs order submission and the command, menu and ticket code it needs. The original local T06–T10 commits were unavailable. The mobile preview and authentication baseline come from T05. Compare any recovered migrations against this branch before combining them. Migration number 0006 remains reserved. Run the checks on synthetic local databases only.

## Development

Use Node 24.22.3 from [.node-version](.node-version) and Bun 1.4.5. Shared lint and TypeScript rules live at the workspace root.

| Workspace | Responsibility |
| --- | --- |
| `apps/mobile` | Expo app |
| `apps/api` | Hono Worker, D1 migrations and API integration tests |
| `packages/contracts` | Shared API schemas and types |
| `packages/domain` | Platform-independent restaurant rules |

Run the same checks as the [Foundation checks workflow](.github/workflows/checks.yml) from a fresh checkout.

```sh
bun install --frozen-lockfile
bun run check
bun run --cwd apps/api check:bundle
bun run --cwd apps/api check:environments
bun run --cwd apps/api check:local-api
EXPO_OFFLINE=1 bun run --cwd apps/mobile check:deps
bun run --cwd apps/mobile export:smoke
```

Worker bundle checks use `--dry-run`. The environment check migrates two separate local D1 databases and verifies their isolation. CI checks mobile dependencies against the compatibility catalog shipped with the locked Expo SDK. Run `bun run --cwd apps/mobile check:deps` with network access when reviewing new Expo patch recommendations. Mobile export produces iOS and Android JavaScript bundles. Local proofs for D1 and reconnect live in [spikes/t01](spikes/t01/README.md). See [task status](TASKS.md) for verified scope and dependencies.

## Worker environments

| Profile | D1 and configuration |
| --- | --- |
| Default | Unbound Worker for the bundle check |
| `development` | Local `DB` and a loopback auth origin |
| `staging` | Separate `DB` placeholder and a blank auth origin until staging is provisioned |

From `apps/api`, copy `.env.example` to `.dev.vars.development` and fill `BETTER_AUTH_SECRET` with a unique development value. Use `http://localhost:8787` as the API origin.

```sh
bunx --no-install wrangler d1 migrations apply DB --env development --local
bunx --no-install wrangler dev --env development --env-file .dev.vars.development --local --ip 127.0.0.1 --port 8787
```

For a local staging run, supply its own `.dev.vars.staging` with `--env-file .dev.vars.staging`. The checked-in Worker config uses reserved D1 IDs and disables public preview URLs. When staging is approved, set its own hosted D1 ID, HTTPS auth origin and Cloudflare `BETTER_AUTH_SECRET` binding. Keep local variable files and signing credentials outside Git.

GitHub Actions runs validation jobs with read-only access. A production release requires Owner approval of the commit and target at G5, with backup and rollback verified. Configure deployment through manual dispatch and a protected `production` environment with a required reviewer before adding production credentials.

## Local restaurant workflow

The integration probe bundles the actual API plus a separate loopback-only fixture entry point. It creates a disposable D1 database, applies every migration, generates test credentials at runtime and calls the API as Owner, Staff and Production. It never reaches a hosted Worker, external database, real accounts or payments. The default Worker profile has no database binding, public Worker URL or secrets.

The local API supports Owner opening day with floating cash, free-label LAK tickets, duplicate warning and confirmation, moving or merging same-day unpaid tickets, requesting a bill, catalog reads, concurrent order append, one active allocation per portion, and station-scoped start/ready/bulk with pending cancellation. Item subtotal is not a final payable amount; tax, discount, payment, receipt and daily close are not implemented. Outbox records are durable locally but no notifications are sent.

Repeat a mutation with the original UUID idempotency key and same normalized body. A different command with the same key returns a conflict. An unknown outcome can be checked by the original actor and location at `GET /api/v1/commands/:key`. Do not deploy or use for shop orders until the remaining release gates are met.

## Ticket and order API

Generate the eight OpenAPI 3.1 operations with `bun run --cwd apps/api openapi:tickets > tickets.openapi.json`. The [generator](apps/api/scripts/openapi-tickets.ts) uses the shared [ticket](packages/contracts/src/tickets.ts) and [order](packages/contracts/src/orders.ts) schemas.

After the Owner opens a business day, load `GET /api/v1/tickets`. Save the open day ID with a new ticket draft and send it as `businessDayId`. Use a stable `clientTicketId` UUID. A duplicate position returns the first matching ticket ID and number. Open that ticket or confirm a separate group with `confirmDuplicate` and a new command key.

Use the current `catalogVersion` from `GET /api/v1/products`. Send only new lines to `POST /api/v1/tickets/:id/orders`, with a UUID `Idempotency-Key` and `X-Location-Id`. The request accepts 1–12 lines and up to 30 portions in total. Keep separate notes on separate lines.

```json
{
  "catalogVersion": 12,
  "expectedVersion": 1,
  "items": [
    { "productId": "fish", "quantity": 1, "note": "ບໍ່ເຜັດ" },
    { "productId": "beer", "quantity": 2 },
    { "productId": "coffee", "quantity": 1, "note": "ຫວານໜ້ອຍ" }
  ]
}
```

Independent appends may share the same observed `expectedVersion`. It is optional for older clients. A future version is rejected. Each write rechecks the session, role, ticket status, open day and catalog version at commit. The server picks the product's primary station or the category default. If the station is inactive it tries explicit product fallbacks in priority order. A new order clears a pending bill request.

HTTP 201 returns the batch subtotal in LAK, committed ticket version, station IDs and portion IDs. A product or route failure returns HTTP 422 with the zero-based `error.details.itemIndex`. Keep the entire draft for review. On `PRICE_CHANGED`, reload the menu and confirm the revised draft with a fresh key. For a lost response, look up the original command or retry with its original key and body first.

The [order probe](spikes/t01/worker/probes/orders.mjs) checks simultaneous submissions, exact replay and rollback after silent omissions and thrown errors. To check the upgrade from T05, build the local fixture Worker in a separate checkout of `dd66152` with `bun run --cwd apps/api check:local-api`. Run the same check on this branch, then pass the absolute path of the old `apps/api/dist/local/local-test-worker.js` to `node spikes/t01/worker/probes/orders-upgrade.mjs`. The probe creates a temporary local D1 shared by the two Worker versions.

## Moving and merging tickets

Owner and Staff can move or merge eligible tickets within the selected location and open business day. Send the current versions and a fresh UUID command key. On an uncertain result, look up or repeat the original command before changing the draft.

| Endpoint under `/api/v1` | Request | Effect |
|---|---|---|
| `POST /tickets/:id/move` | `expectedVersion`, `position`, optional `confirmDuplicate` | Changes the position and appends a history entry. The ticket number, pending bill request and production IDs stay intact. |
| `POST /tickets/merge` | `sourceId`, `targetId`, `sourceVersion`, `targetVersion` | Moves batches and active allocations into the selected target. The source becomes MERGED. The target keeps its position and returns to OPEN. |
| `GET /tickets/:id` | Ticket ID | Includes `moveHistory` when present, the original ticket ID of each portion, and the final `mergedInto` and `mergeTarget` for a merged source. |

If a position is occupied, `DUPLICATE_POSITION` identifies the existing group. Confirm a separate group with `confirmDuplicate: true` and a new key. If a source was merged, `TICKET_MERGED` identifies the destination. Retrieve it and review the intended action with the user. The server never forwards a write automatically.

Migration `0011` protects the move history, merge edges and original order ownership. The Worker checks the current CHECKOUT state and rejects a ticket with multiple bills or any bill outside OPEN. The [transfer probe](spikes/t01/worker/probes/transfers.mjs) uses a PAID bill and a SUPERSEDED parent alongside an open bill to exercise those restrictions. T15 and T16 must integrate financial locks, split history and payment records when those workflows exist.

To test the migration, build the local fixture Worker in a clean checkout of `c486925` (T11) using `bun run --cwd apps/api check:local-api`. Build the current branch the same way and pass the absolute path of the T11 fixture bundle to `node spikes/t01/worker/probes/transfers-upgrade.mjs`. Both Workers use a private synthetic D1.
