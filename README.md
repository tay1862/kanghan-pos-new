# Kanghan POS

A mobile-first restaurant POS under development. This repository currently contains a React Native/Expo role and language preview, a Hono development API with username sessions, tickets, order submission and station queues, pure restaurant domain rules, and local Cloudflare probes. It does not yet accept real restaurant orders or payments.

## Development

Use Node 24 and Bun 1.4.5.

```sh
bun install --frozen-lockfile
bun run check
bun run --cwd apps/api check:bundle
bun run --cwd apps/api check:local-api
bun run --cwd apps/mobile check:deps
bun run --cwd apps/mobile export:smoke
```

`check:bundle` is a dry run, and mobile export produces JavaScript bundles, not APK/IPA files. Local proofs for D1 and reconnect live in [spikes/t01](spikes/t01/README.md). See [task status](TASKS.md) for verified scope and dependencies. Do not deploy the probe configuration.

## Local restaurant workflow

The integration probe bundles the actual API plus a separate loopback-only fixture entry point. It creates a disposable D1 database, applies every migration, generates test credentials at runtime and calls the API as Owner, Staff and Production. It never reaches a hosted Worker, external database, real accounts or payments. The default Worker configuration has no database binding, no public worker URL, and no secrets.

The local API supports Owner opening day with floating cash, free-label LAK tickets, duplicate warning and confirmation, moving or merging same-day unpaid tickets, requesting a bill, catalog reads, concurrent order append, one active allocation per portion, and station-scoped start/ready/bulk with pending cancellation. Item subtotal is not a final payable amount; tax, discount, payment, receipt and daily close are not implemented. Outbox records are durable locally but no notifications are sent.

Repeat a mutation with the original UUID idempotency key and same normalized body. A different command with the same key returns a conflict. An unknown outcome can be checked by the original actor and location at `GET /api/v1/commands/:key`. Do not deploy or use for shop orders until the remaining release gates are met.
