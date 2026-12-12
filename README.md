# Kanghan POS

A mobile-first restaurant POS under development. This repository currently contains a React Native/Expo role and language preview, a Hono development API with username sessions, tickets, order submission and station queues, pure restaurant domain rules, and local Cloudflare probes. It does not yet accept real restaurant orders or payments.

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
