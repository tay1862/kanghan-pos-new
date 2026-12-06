# Kanghan POS

A mobile-first restaurant POS under development. This repository currently contains a React Native/Expo preview and an authenticated mobile shell, a Hono development API with username sessions, scoped staff management, tickets, order submission and station queues, pure restaurant domain rules, and local Cloudflare probes. It does not yet accept real restaurant orders or payments.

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

The local API supports Owner opening day with floating cash, free-label LAK tickets, duplicate warning and confirmation, moving or merging same-day unpaid tickets, requesting a bill, catalog reads, concurrent order append, one active allocation per portion, and station-scoped start/ready/bulk with pending cancellation. Item subtotal is not a final payable amount; tax, discount, payment, receipt and daily close are not implemented. Outbox records are durable locally. Scoped HTTP replay sends allowlisted event metadata, never the raw payload. Mobile development builds poll in the foreground, resume from a scoped SQLite cursor, and display a server-backed per-account inbox. There is no provider or native background push yet.

Repeat a mutation with the original UUID idempotency key and same normalized body. A different command with the same key returns a conflict. An unknown outcome can be checked by the original actor and location at `GET /api/v1/commands/:key`. Do not deploy or use for shop orders until the remaining release gates are met.

## Mobile and staff development

Without configuration, the Expo app opens a static preview. Compile a development build for a trusted synthetic HTTPS API by setting `EXPO_PUBLIC_KANGHAN_API_ORIGIN` to a bare origin, with no path or query. It is public build configuration, not a secret. The API endpoint must not redirect. The app reads locations and roles from the server, uses native SecureStore for the signed session, and can display open tickets, details, products and assigned production queues. Ticket search and paging, creation/move/merge, bill request, order review/submit, Pending-portion void, and station history, bulk Start/Ready and availability controls are wired to the API contract. Catalog revision protects price and availability; a sold-out item cannot be routed through a fallback. One unconfirmed nonfinancial mutation per account/location is retained in app-local SQLite; reconfirming uses the server receipt or the exact original command. Move, merge, void and availability require fresh review if no receipt exists. Offline drafts, general offline availability and native recovery behavior are not yet accepted. No native device install or restaurant acceptance has been performed.

Staff administration is scoped to the selected location and requires an Owner session. A managed account is tied to its provisioning location, can hold Staff and Production roles, and cannot obtain Owner privileges through these routes. Managed accounts use non-deliverable internal identifiers; the app does not send email. Passwords are hashed by the pinned Better Auth password implementation, and auth and control records are committed together through D1. The local probe verifies sign-in, station scope, reset and deactivation revocation, and rollback. Production Owner bootstrap, recovery and MFA are separate release requirements.

Provision and reset requests are idempotent. Passwords are never included in command receipts, fingerprints, audit logs or outbox. Retrying a credential command with the same key returns the first committed outcome without applying a different password; always use a new command key and current version for a deliberate reset.


### Local notification contract

- `GET /api/v1/sync/snapshot`: authenticated per-location watermark, unread count and role-filtered ticket and active unit summaries (50 of each, with truncation flags). Summaries and watermark are read atomically; ordinary page endpoints remain authoritative for complete details.
- `GET /api/v1/sync/events?after=...`: bounded replay from the watermark; hidden rows do not stall the cursor.
- `GET /api/v1/notifications?before=...&limit=...&unread=1`: own records, newest first; `unread` is optional. Ready reaches all active members; new orders reach assigned production and bill requests reach Owner. Membership and current role/station visibility are checked on reads and acknowledgement.
- `PATCH /api/v1/notifications/:id/read`: idempotently sets the current user's read timestamp; it never updates the order or production status.
- Migration 0007 creates inbox recipients in the same transaction as new events. It does not backfill older synthetic events or infer old memberships. No automatic event pruning or DO/provider delivery is configured. Ready position/source cards, grouped alerts, deep links, background delivery and physical-device acceptance are not yet implemented or verified.

### Local drafts and cached reads

Unsent orders for an existing ticket are stored separately by API origin, signed-in account, location and ticket. While signed in, previously loaded ticket and catalog pages may be shown on a network failure for up to 24 hours with a timestamp. An unsent draft is never shown as delivered. Review current catalog items before sending, and recover uncertain submissions by their original command receipt. Native airplane-mode, cold-start, revocation and relaunch acceptance are still pending.
