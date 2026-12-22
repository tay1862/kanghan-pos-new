# Kanghan POS

A mobile-first restaurant POS under development. This repository currently contains a trilingual React Native/Expo app with sign-in, role home, staff ordering with local drafts and a foreground order queue, kitchen/bar work, a foreground inbox and Owner checkout, a Hono development API with username sessions, tickets, order submission, station queues, notifications, unpaid bill splitting and a local settlement ledger, pure restaurant domain rules, and local Cloudflare probes. It does not yet accept real restaurant orders or payments.

## Scope of this recovery branch

This branch starts at `dd66152` (T05). It reconstructs order submission and the command, menu and ticket code it needs. The original local T06–T10 commits were unavailable. T17 through T23 extend the mobile and authentication baseline from T05. Compare any recovered migrations against this branch before combining them. Migration number 0006 remains reserved. Run the checks on synthetic local databases only.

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

The local API supports opening a day with floating cash, free-label LAK tickets, duplicate warnings and confirmation, moving or merging same-day unpaid tickets, requesting a bill, catalog reads, concurrent orders and one active charge per portion. Station queues support individual or bulk preparation, cancellation with a reason and Owner rerouting. Item subtotals exclude tax and discounts. Owners can record synthetic payments and refunds. Live payment integration, printed receipts and daily close remain pending. Local tests exercise per-account inboxes, WSS refresh, HTTP replay and simulated push delivery.

Repeat a mutation with the original UUID idempotency key and same normalized body. A different command with the same key returns a conflict. An unknown outcome can be checked by the original actor and location at `GET /api/v1/commands/:key`. Do not deploy or use for shop orders until the remaining release gates are met.

## Ticket and order API

Generate the 37 OpenAPI 3.1 operations with `bun run --cwd apps/api openapi:tickets > tickets.openapi.json`. The [generator](apps/api/scripts/openapi-tickets.ts) uses shared [ticket](packages/contracts/src/tickets.ts), [order](packages/contracts/src/orders.ts), [production](packages/contracts/src/production.ts), [notification](packages/contracts/src/notifications.ts), [billing](packages/contracts/src/billing.ts) and [payment](packages/contracts/src/payments.ts) schemas.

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

Migration `0011` protects the move history, merge edges and original order ownership. The Worker checks the current CHECKOUT state and rejects a ticket with multiple current bills or any current bill outside OPEN. The [transfer probe](spikes/t01/worker/probes/transfers.mjs) uses a PAID bill and a SUPERSEDED parent alongside an open bill to exercise those restrictions. Migration 0015 also handles a reopened checkout by excluding retired split children. The T16 ledger keeps a ticket locked after the first payment.

To test the migration, build the local fixture Worker in a clean checkout of `c486925` (T11) using `bun run --cwd apps/api check:local-api`. Build the current branch the same way and pass the absolute path of the T11 fixture bundle to `node spikes/t01/worker/probes/transfers-upgrade.mjs`. Both Workers use a private synthetic D1.

## Station queues and production

Use the same session, location and command headers as the ticket API. Paths below are relative to `/api/v1`. A unit is one portion of an order line. Each command uses the exact version of every selected portion.

| Endpoint | Who | Effect |
| --- | --- | --- |
| `GET /stations/:id/tasks` | Owner or assigned Production | Returns active work oldest first with ticket position, portion, item note, timing and station counts. Choose `status=READY` or `status=CANCELLED` for newest first history. |
| `POST /production/units/:id/start` or `/ready` | Owner or assigned Production | Send `expectedVersion`. A pending portion must enter PREPARING before READY. |
| `POST /production/units/bulk` | Owner or assigned Production | Send `action` as START or READY and 1–25 distinct `units` with `id` and `expectedVersion`. Every portion must qualify. |
| `POST /order-items/:id/void` | Staff or Owner | Send `units` from one pending line and a `reason`. A mixed selection containing a started portion fails together. |
| `POST /order-items/:id/owner-void` | Owner | Review the latest ticket first. Send its `ticketId` and `expectedTicketVersion` with the selected PREPARING or READY units and a reason. |
| `GET /production/units/:id/reroute-options` | Owner | Lists active configured alternatives for a pending portion, including when its original station is offline. |
| `POST /production/units/:id/reroute` | Owner | Send `targetStation`, `expectedVersion` and `reason`. The portion keeps its identity, original order snapshot and charge. |
| `GET /production/units/:id/history` | Owner | Returns the current portion and events in version order, including reasons, station changes and operator IDs. |

Filter a queue with `search` for a position or ticket number, `limit` from 1 to 100 and the URL-encoded `nextCursor` as `after`. Keep the same filters between pages. Choose `window=24h` or `window=7d` for completed or cancelled history. Live counts cover the entire station. The queue omits prices, guest identities, operator IDs and cancellation reasons.

Both cancellation paths require a single open bill on an active ticket and an open business day. A cancellation deactivates the selected charges and advances the ticket version. Checkout, protected bills or a balance mismatch block it. Production work may continue after billing while the business day remains open. An inactive station cannot start new work. The Owner can finish an already started portion there.

Migration [0012](apps/api/migrations/0012_production_history.sql) retains earlier events. A missing historical station or event kind stays null. A new event checks the predecessor and applies a versioned change. The [Worker](apps/api/src/production/events.ts) verifies the resulting units, events and financial updates in the same D1 batch as the command receipt, audit and outbox. On a conflict, reload the ticket and queue before confirming a new command.

The [production probe](spikes/t01/worker/probes/production.mjs) runs in `check:local-api`. To verify an upgrade, run that script on this branch and in a clean T12 checkout of `cd90583`, then run `node spikes/t01/worker/probes/production-upgrade.mjs /absolute/path/to/t12/apps/api/dist/local/local-test-worker.js` from this branch. The probe builds a disposable D1 from actual T12 orders and checks saved receipts after migration.

## Notification delivery and recovery

Each command commits the business change, receipt, audit, outbox event and recipient records in one D1 batch. An eligible registered device also gets a delivery job. Recipients are resolved at commit and checked against current permissions before reading or sending. The unique inbox key covers location, account and event, including people with multiple roles or stations.

| Event | Inbox recipients in the current location |
| --- | --- |
| `order.submitted` | Production accounts assigned to an active destination in the batch |
| `production.ready` | Every active account, once per command, including a bulk Ready |
| `ticket.bill_requested` | Owners |
| `production.rerouted` | Owners and active Production accounts assigned to the original or new station |

The following routes use the existing `/api/v1` prefix. Use session and location headers plus Origin on writes. These endpoints do not take the business command key.

1. Read `GET /sync/snapshot` for a consistent watermark, unread count and up to 50 active tickets and 50 portions. Use the ticket and queue routes to load truncated lists.
2. Read `GET /notifications` for the recipient inbox. Use `unread=1`, `limit` and `before` for pagination. Read authorized context at `GET /notifications/{id}`. Use `PATCH /notifications/{id}/read` to keep the first read time for this account.
3. Request `POST /realtime/grant` using the current session. The grant expires in 30 seconds and is consumed once. Open `wss://<approved-host>/api/v1/realtime` with the subprotocols `kanghan.realtime.v1` and `grant.<value>`. Keep the grant out of logs, storage and URLs. A new grant replaces any unused one for that session and location.
4. On open, reconnect or a refresh hint, read `GET /sync/events?after=<cursor>&limit=100`. Keep paging with `nextCursor` while `hasMore`, even if a page is empty. Hidden events advance the cursor. A cursor outside the retained range requires a new snapshot and inbox. Keep cursor state isolated by location and user. The socket transmits refresh and revocation hints only. Stop on revocation or close code 4003.

The [mobile sync controller](apps/mobile/notification-sync.ts) serializes refreshes, retries with backoff, polls in the foreground and commits its cursor after the inbox update. It uses a session-bound adapter. The signed-in app uses this controller in T20. Durable offline commands and physical device tests remain pending.

### Push delivery

Registration at `POST /devices` requires a consenting installation and a server-side `PUSH_TOKEN_KEY` containing 32 random bytes encoded as hexadecimal. The API encrypts the token with AES-GCM bound to the location, account, session and installation. `DELETE /devices/{id}` removes the current session's device or lets a local Owner revoke a registration. Sign-out clears its device jobs. The notification inbox survives.

The [scheduled handler](apps/api/src/worker.ts) stays inactive without `PUSH_SEND_ENABLED=true`, the encryption key and an `EXPO_PUSH_ACCESS_TOKEN`. The checked-in profiles have no production schedule or provider credentials. Local tests inject a simulated transport. Each invocation claims up to eight jobs with 30-second leases. Send attempts are bounded at four within ten minutes. Provider receipts are checked separately. A provider acknowledgement does not prove physical delivery. An interrupted provider request can be retried, so use the notice ID for deduplication and fetch current context before showing details.

### Local verification

`check:local-api` runs [recipient and rollback checks](spikes/t01/worker/probes/notifications.mjs), [TLS loopback WebSockets](spikes/t01/worker/probes/realtime.mjs) and the [simulated provider](spikes/t01/worker/probes/push.mjs). The WSS probe uses OpenSSL to mint a temporary loopback certificate and pins it on the test client. It checks the revocation frame and close code independently of a two-second client limit for TLS teardown.

To compare a populated T13 database, run `check:local-api` in a clean `2e1aa1f` checkout and on this branch. Run `node spikes/t01/worker/probes/notifications-upgrade.mjs /absolute/path/to/t13/apps/api/dist/local/local-test-worker.js` here. Migration 0013 preserves historical events without fabricating recipients. Migration 0014 adds one-use grants, protected device registrations and delivery jobs.

## Unpaid checkout and portion splits

An Owner at the current location can use the following [billing routes](apps/api/src/billing/routes.ts) under `/api/v1/tickets/:id`. Use the current session and `X-Location-Id`. POST requires the configured `Origin`. Supply a fresh UUID `Idempotency-Key` on each new write. Preserve that key and body on retries.

| Method and suffix | Request | Effect |
| --- | --- | --- |
| `GET /bills` | None | Return the ticket version, unpaid bills, active portion IDs and item subtotals in LAK. |
| `POST /checkout` | `expectedVersion` | Lock one unpaid bill for checkout. Kitchen work can continue. |
| `POST /split/preview` | `expectedVersion`, `billId`, `groups` | Quote the groups with no write, reservation or command key. |
| `POST /split` | Same as preview | Recheck the original bill and version, enter checkout and issue a child bill per group in one D1 batch. |
| `POST /reopen` | `expectedVersion` | Return an unpaid checkout to OPEN, retire any children and restore the original active portions. |

For four dishes, pass two arrays of two unit UUIDs in `groups` to assign two dishes to each bill. Use every active unit exactly once in 2–999 nonempty groups within the 65,536-byte request limit. An incomplete, repeated or foreign unit returns `422 INVALID_SPLIT`. A conflicting write returns 409. Reload the current bills and review a fresh preview before issuing a new command.

A single root on an open day may split from OPEN, BILL_REQUESTED or CHECKOUT. Reopen to change an unpaid split. During checkout, adding, cancelling, moving and merging are blocked. [Migration 0015](apps/api/migrations/0015_bill_splits.sql) keeps the original bill and every split generation. The [command plan](apps/api/src/billing/plan.ts) checks the exact portion mapping and amounts before and after each write. Owner and Staff sync clients receive a refresh hint without the bill breakdown. After the first financial entry, consult the settlement routes below. An unpaid reopen requires no prior payments.

The [calculator](packages/domain/src/split-snapshot.ts) groups stored portion amounts. Existing order data supplies the original base price, including zero. Current item subtotals exclude tax and discounts. Equal monetary shares, partial portions and nested splits are outside this workflow.

### Reproduce the demo and checks

Run `bun spikes/t15/build.ts /tmp/kanghan-t15.html` to build a standalone Lao, Thai and English sample. It uses the same calculator on four synthetic portions, supports two to four bills and keeps state in memory. It sends no orders or payments. With Python Playwright and Chromium available, run `python3 spikes/t15/check_demo.py /tmp/kanghan-t15.html /tmp/kanghan-t15-screens` to exercise the HTML in memory at seven widths.

`check:local-api` runs the [billing probe](spikes/t01/worker/probes/billing.mjs). To verify migration from a populated T14 database, build the local fixture Worker with that command in a separate checkout of `5227123` and on this branch. Run `node spikes/t01/worker/probes/billing-upgrade.mjs /absolute/path/to/t14/apps/api/dist/local/local-test-worker.js` here.

## Owner payment and refund ledger

The local [settlement API](apps/api/src/payments/routes.ts) records synthetic whole-kip entries. It does not contact a bank, verify a bank statement or move funds. The test amount is the saved item subtotal. Tax, discounts, customer receipts, reconciliation, live credentials, native mobile checkout and day close remain pending.

All routes below use `/api/v1/tickets/:id`, an authenticated Owner session and `X-Location-Id`. POST requires the configured Origin. Every mutation also needs a UUID `Idempotency-Key` and the exact current `expectedVersion`. Keep the original key and body to recover a lost response. A new command after 409 requires a fresh read. A transfer reference is required for both incoming and returned transfers. It is trimmed, uppercased, hashed and unique per location. Enter a local test reference only.

| Method and suffix | Use |
| --- | --- |
| `GET /settlement` | Read CHECKOUT or CLOSED balances, active bill IDs, ticket version and pending production count. |
| `POST /payments/preview` | Check the proposed tenders against the current bill. No key, write or reservation. |
| `POST /payments` | Apply the preview input to one bill. Use at most one CASH and one TRANSFER entry. |
| `GET /payments` | Read scoped history and remaining refundable credit by original method. Page backwards with `beforeVersion` and `limit` up to 50. |
| `POST /close` | Finalize all bills once fully covered. A zero-priced order needs no payment. |
| `POST /refunds` | Return credit to one original method using `paymentId`, `amountLak`, `method`, a reason and the current version. A transfer return also requires its own reference and Owner verification. |

Start with the existing checkout or split command. Read the current bill and version. For a 50,000 LAK balance, this sample applies 35,000 by transfer and 15,000 in cash, returning 5,000 in change.

```json
{
  "expectedVersion": 3,
  "billId": "56000000-0000-4000-8000-000000000001",
  "tenders": [
    { "method": "TRANSFER", "verifiedByOwner": true, "reference": "DEMO-001", "amountLak": 35000 },
    { "method": "CASH", "tenderedLak": 20000 }
  ]
}
```

### Settlement rules under review

- The [calculator](packages/domain/src/tenders.ts) applies the verified transfer first. Excess transfers fail. Cash may be partial. Cash credited plus change always equals cash tendered. Only the amount actually applied is refundable.
- Use `/settlement` after the first payment. One ticket version covers all children. Partial payments and full reversals both protect the original allocations and prevent split or reopen. Bill balances reflect credit immediately. The database moves current bills from OPEN to PAID together at explicit close.
- During checkout a refund increases the balance due. Once closed it reduces net receipts and leaves zero due. The original business day must still be open to post any entry. No cross-day adjustments are implemented.
- A close with work in progress returns 409 `CONFIRM_PENDING_PRODUCTION`. Show the pending count to the Owner. After acknowledgement, submit `pendingConfirmation` from the warning with the observed version and a fresh command key. This proof binds the session, actor, location, ticket, version and pending unit revisions. Recheck a changed warning. Closure preserves kitchen work.
- [Migration 0016](apps/api/migrations/0016_payment_ledger.sql) keeps an append-only ledger, matched to the scoped command receipt and audit. The [write plan](apps/api/src/payments/ledger.ts) checks allocations, balances and versions before and after the D1 batch. Financial sync hints are Owner-only. Staff see a close hint. Neither hint includes payment amounts.

### Reproduce the local checks

The [payment probe](spikes/t01/worker/probes/payments.mjs) runs in `check:local-api`. For the populated upgrade, build that fixture Worker here and in a separate checkout of T15 `faaa2be`. Run `node spikes/t01/worker/probes/payments-upgrade.mjs /absolute/path/to/t15/apps/api/dist/local/local-test-worker.js` here.

Build the [standalone demo](spikes/t16/) with `bun spikes/t16/build.ts /tmp/kanghan-t16.html`. It exercises the same arithmetic on three sample tickets in memory. It has no bank or server connection. With Python Playwright and Chromium installed, run `python3 spikes/t16/check_demo.py /tmp/kanghan-t16.html /tmp/kanghan-t16-screens` to verify three languages across seven screen widths.

## T17 · Mobile session and role home

The [Expo entry point](apps/mobile/index.tsx) defaults to a labeled, in-memory demo when `EXPO_PUBLIC_KANGHAN_API_ORIGIN` is absent or empty. The demo has three synthetic account selectors and no editable credentials. A nonempty invalid value blocks sign-in. For the [API client](apps/mobile/src/api.ts), supply one bare HTTPS origin at bundle time matching the Worker's `BETTER_AUTH_URL`. Use a trusted certificate, no path (including `/api/v1`), query, fragment or embedded credentials. Rebuild after switching origins. Public Expo variables are visible to anyone with the bundle. Keep secrets on the Worker.

The native flow takes a username and password. It needs an existing active account with at least one location role. It offers no signup. [Auth handlers](apps/api/src/auth/routes.ts) keep cookies and bearer sessions separate. See the generated OpenAPI document for the native variant.

1. Send `X-Kanghan-Client: mobile` throughout and the matching `Origin` on POST. The client omits cookies and rejects redirects. `POST /api/v1/auth/sign-in/username` returns an acknowledgement and a signed credential in `set-auth-token`. Do not log request bodies or authorization, cookie or token headers.
2. Use `Authorization: Bearer …` for `GET /api/v1/me`. Read names, active location roles and production stations. Request `GET /api/v1/sync/snapshot` with `X-Location-Id` and `X-Kanghan-Role`. The role narrows the authorized work before the 50-row limit. Unread counts belong to this account at this location. No new migration is required on T16.
3. The [controller](apps/mobile/src/session.ts) stores only the signed session in origin-specific SecureStore after both checks pass. It hides the UI while inactive and checks permissions on resume, manual refresh and workspace switch. A failed refresh hides prior data. T17 supports read-only summaries, without continuous updates, ticket editing or offline business data.
4. `POST /api/v1/auth/sign-out` revokes the session. Device erasure runs independently. If the server is unreachable, the app warns that server revocation is unconfirmed. If secure deletion fails, retry before handing the device to another staff member. On iOS, Keychain entries may outlive app removal. Always sign out on a shared device.

### Local verification

The [loopback probe](spikes/t01/worker/probes/mobile.mjs) runs in `check:local-api` with a disposable certificate, temporary accounts and a local Worker/D1. Pass the path to a T16 fixture Worker built at `366b53d` to check an upgrade on existing split bills and partial settlement. The desktop preview renders the same [views](apps/mobile/src/app.tsx) with React Native Web, SVG elements, embedded Noto fonts and a network-blocking content policy.

```sh
node spikes/t01/worker/probes/mobile.mjs /absolute/path/to/t16/apps/api/dist/local/local-test-worker.js
bun run --cwd apps/mobile demo /tmp/kanghan-t17.html
python3 spikes/t17/check_demo.py /tmp/kanghan-t17.html /tmp/kanghan-t17-screens
```

The final command needs Python Playwright and Chromium. Expo exports check the four font assets by digest on both platforms. Native installation, keyboard and lifecycle behavior, protected storage, TLS on a handset and physical UAT still require Android and iOS devices.

## T18 · Mobile tickets and orders

Sign in as Staff or Owner. A location needs an open business day before staff can create a ticket. Enter a free-text position and optionally a guest count, name or note. A shared position requires explicit confirmation. Search existing tickets by position, name or number. Review the source and target before merging. A merge cannot be undone. Staff can cancel a pending portion with a reason or request a bill. Checkout stays locked for staff edits.

The [order workspace](apps/mobile/src/orders/) keeps one basket per active ticket. Search and page through the menu, adjust quantities, or separate a dish to give it another note. Review up to 12 lines and 30 portions before sending. The server prices the order in whole LAK and assigns production stations. If the catalog changes, refresh the cart, check previous and current prices and remove unavailable products before confirming again. Earlier orders retain their recorded prices.

All location-scoped calls honor an optional `X-Kanghan-Role` header. Mobile always supplies the selected role. The Worker checks current grants before narrowing permissions. `GET /api/v1/products` supports `search`, `category`, `after` and `limit`. Cart review sends `ids` as a URL-encoded JSON array of up to 12 product IDs. The client combines pages only when their catalog versions match. The T17 schema needs no new migration.

If a response is lost, the app freezes that command and retries with the same UUID and body. T22 preserves unsent order drafts and the exact request for an uncertain order on configured devices. Other commands remain in memory. Check ticket and production work before re-entering any order whose receipt is unknown. T23 dispatches orders that were separately reviewed and confirmed for the queue.

### Local verification

The [orders probe](spikes/t01/worker/probes/mobile-orders.mjs) runs with disposable accounts as part of `check:local-api`. For the populated upgrade, build a separate T17 fixture Worker from `693e487`. The standalone browser demo uses fictional dishes, prices, illustrations and accounts. Opening the file needs no server. Reloading resets demo data.

```sh
node spikes/t01/worker/probes/mobile.mjs --orders /absolute/path/to/t17/apps/api/dist/local/local-test-worker.js
bun run --cwd apps/mobile demo /tmp/kanghan-t18.html
python3 spikes/t18/check_demo.py /tmp/kanghan-t18.html /tmp/kanghan-t18-screens
```

## T19 · Mobile kitchen and bar queues

Sign in as Production or Owner, then open the kitchen and bar queue. Owners can switch between active stations. Production accounts can access only active assignments. A narrow screen stacks the two work states. Wider screens show waiting and preparing columns. Cards group portions by ticket, submission batch and state. The number next to each dish identifies its portion within that line. Timers use the server time and either submission or preparation start. Update and history clocks display Vientiane time (UTC+7).

- Find a position or ticket number such as `#0046`. Station counts include work outside the search results. Refresh returns to the first page. The first queue page polls every 15 seconds while visible. Paging, a pending write, selection, an error, a history view or a menu edit pauses polling.
- Tap Start on a waiting portion, then Ready when finished. For a group, use the selection icon and check the portions before confirming. Up to 25 units can share the action when they belong to the same ticket, station and current state. History shows completed or cancelled portions over 24 hours, seven days or all time.
- Open Menu and record a reason to mark an item sold out or restore it. Changes affect new orders across this location. Existing portions and charges retain their original data. A fallback destination cannot change the primary station's menu.

The [mobile client](apps/mobile/src/kitchen/) uses `GET /api/v1/production/stations`, the existing station task endpoints, `GET /api/v1/stations/:id/availability` and `PATCH /api/v1/products/:id/availability`. Start and Ready now include a reviewed ticket and station in `context`. Older clients without context retain their prior receipt fingerprints. Stock writes atomically compare the catalog version, verify the active station and role, update the product and append a reason, receipt, audit and outbox event. They use the existing T18 schema and the existing `product.updated` refresh hint.

If confirmation is lost, retry with the frozen request and key while the app stays open. If the app has exited, inspect the queue, history or menu before repeating the action. The device has no persistent kitchen command queue. Ready events create server inbox entries. T20 covers the mobile inbox. No signed deployment or physical device acceptance has taken place.

### Local verification

The [HTTPS probe](spikes/t01/worker/probes/mobile-kitchen.mjs) runs in `check:local-api`. The populated upgrade takes a T18 fixture Worker built in a separate checkout of `7035adc`. The [browser test](spikes/t19/check_demo.py) needs Python Playwright and Chromium and runs on embedded demo data.

```sh
node spikes/t01/worker/probes/mobile.mjs --kitchen /absolute/path/to/t18/apps/api/dist/local/local-test-worker.js
bun run --cwd apps/mobile demo /tmp/kanghan-t19.html
python3 spikes/t19/check_demo.py /tmp/kanghan-t19.html /tmp/kanghan-t19-screens
```

## T20 · Mobile notifications

Open the bell on the dashboard or an unlocked station queue. Use All or Unread, choose an entry and select Mark as read. The app keeps the first server acknowledgement for this account. Selecting a notice alone leaves it unread. Owner and Staff can follow an authorized ticket from the dashboard inbox. Production can return to its queue and receives only the ticket context allowed at its stations.

An account can have several roles. Mobile sends `X-Kanghan-Role` on scoped calls. Snapshot counts, replay hints, pages, detail and acknowledgements all check this selection inside the database statement. A person working as Staff cannot use that view for Owner bill requests. A Ready notice is shared across that person's roles, so acknowledging it in one view also marks it read in another. Existing clients that omit the header keep the account-wide view.

The [inbox](apps/mobile/src/inbox/) uses foreground WebSocket hints and a 15-second HTTP poll. On resumption the app verifies the session and reads a snapshot before showing business data. The native SQLite table stores only origin, account, location, role and sequence. A stale sequence falls back to a full snapshot. A storage error leaves in-memory recovery available. Changing roles, changing branches, signing out or suspending the app disposes the current feed. A bulk Ready creates one notice per eligible account. Separate commands remain distinct.

The standalone demo uses only in-memory fixtures. It does not call a provider. Device push, system notification links, real device checks and production rollout remain pending.

### Local verification

Run `bun run check` and `bun run --cwd apps/api check:local-api`. The [signed inbox probe](spikes/t01/worker/probes/mobile-inbox.mjs) runs against a disposable local Worker and D1 with TLS and a Durable Object. The optional upgrade command below needs the previous local test Worker from a separate checkout of `4e7b241`. The [offline browser test](spikes/t20/check_demo.py) uses Python Playwright and Chromium.

```sh
node spikes/t01/worker/probes/mobile.mjs --inbox /absolute/path/to/t19/apps/api/dist/local/local-test-worker.js
bun run --cwd apps/mobile demo /tmp/kanghan-t20.html
python3 spikes/t20/check_demo.py /tmp/kanghan-t20.html /tmp/kanghan-t20-screens
```

## T21 · Owner checkout

Choose the Owner role, open a ticket with live portions and select Checkout. Lock a single bill or assign individual portions to two or more bills. Preview the split and check the totals before saving. Reopening an unpaid ticket returns it to ordering with a single bill. A recorded payment blocks restructuring.

Select a bill, enter cash, a transfer or both, and review the server quote. Use whole kip. Cash can cover part of the balance or generate change. Verify a bank transfer independently before recording its reference. Editing an amount or reference clears the verification. The app records ledger entries only. It cannot move funds or check a bank account.

After the final payment, close the ticket separately. Pending kitchen work requires an explicit second decision tied to the current portions. Closing keeps that work in the queue. Under Closed, the Owner can find closed tickets from the open business day. Refunds require a reason and are limited to the available credit on the original payment and method. A refund before close increases the amount due. A refund after close reduces the net amount and leaves the ticket closed.

If a confirmation is lost, leave the session open and retry the original request. It uses the same idempotency key and body. After an app exit or sign-out, check the ledger before taking any further payment. No financial command is queued on disk. Receipt printing, bank services, production deployment and on-device verification remain pending.

The [mobile checkout](apps/mobile/src/checkout/) uses the existing billing and payments endpoints. Owner reads can request `GET /tickets?status=CLOSED` and `GET /tickets/{id}/settlement?portions=1`. The standard settlement response remains unchanged. The client checks the ticket version, live portions, bill subtotals, net balances and change before displaying a result. No migration is required.

### Local verification

Run `bun run check` and `bun run --cwd apps/api check:local-api`. The [signed checkout probe](spikes/t01/worker/probes/mobile-checkout.mjs) uses a local TLS Worker and synthetic D1 data. The optional upgrade command below reads a separate T20 test Worker built at `f3d119d`. The [browser test](spikes/t21/check_demo.py) needs Python Playwright and Chromium. The standalone HTML runs entirely in memory.

```sh
node spikes/t01/worker/probes/mobile.mjs --checkout /absolute/path/to/t20/apps/api/dist/local/local-test-worker.js
bun run --cwd apps/mobile demo /tmp/kanghan-t21.html
python3 spikes/t21/check_demo.py /tmp/kanghan-t21.html /tmp/kanghan-t21-screens
```

## T22 · Local order drafts

In the ticket list open an existing ticket and add food. The app saves each change to the basket, including quantities and separate notes for the same dish. Select Save for later to return to the ticket list. Resume from the draft card or by opening the same ticket. A saved draft has no production effect. Review the current prices and confirm before sending.

In the standalone demo, sign in as Staff and open ticket #0043 and its menu. Choose Try offline, add dishes, save the draft and open it again. Choose Reconnect to check the current ticket and prices. The demo uses isolated in-memory storage in one tab. Refreshing the browser resets the example.

### Storage and recovery

- The configured app opens `kanghan-orders-v1.db` through Expo SQLite. [Local storage](apps/mobile/src/offline/) scopes each row to the HTTPS origin, signed-in account, branch and selected role. Each draft uses a ticket ID and carries its business day. The draft contains the position, ticket number and unsent lines with their prices and notes. The SQLite database contains no sign-in credentials. Android automatic backup is disabled. Device encryption and backup behavior still need physical checks.
- While signed in, a network failure can show previously loaded active-ticket lists, details and menu pages less than 24 hours old. Each copy displays its local time and age. Queries and page cursors must match. At most 80 pages per scope are retained. Guest names, ticket notes, portion notes and move history are omitted from the copies. Authentication, role and protocol errors cannot enable fallback. A fresh session still needs a server response.
- Loaded drafts survive sign-out for the same account, branch and role. Leaving a scope clears its cached pages. Discard explicitly removes the selected draft. If saving fails, keep the screen open and retry after addressing the device storage issue.
- Rechecking a draft uses an online ticket detail and a fresh query for all basket products. A moved or changed ticket shows the updated information. A locked, merged or different-day ticket blocks submission. Missing dishes stay visible for removal. Changed prices show the old and new amounts. Cached screens cannot authorize ticket creation, moves, merges, checkout or kitchen submission.
- Before sending an order, the client persists its exact body and idempotency key. If the response is lost, reopen the ticket or draft and retry manually. The server returns the original receipt for an already committed request. A confirmed business rejection unlocks the draft for correction. An uncertain request remains locked until a confirmed result. No background queue dispatch, offline ticket creation, offline payment or offline sign-in is included.

### Verification

Run `bun run check` and `bun run --cwd apps/api check:local-api`. The [local client tests](apps/mobile/tests/offline.test.ts) exercise SQLite, isolation, expiry, failed storage and command recovery. The [signed probe](spikes/t01/worker/probes/mobile-drafts.mjs) uses Node 24 SQLite, a local TLS Worker and a synthetic D1 database. The optional upgrade command requires a T21 test Worker built at `1d58823`. Run the [offline demo check](spikes/t22/check_demo.py) with Python Playwright and Chromium.

```sh
node spikes/t01/worker/probes/mobile.mjs --drafts /absolute/path/to/t21/apps/api/dist/local/local-test-worker.js
bun run --cwd apps/mobile demo /tmp/kanghan-t22.html
python3 spikes/t22/check_demo.py /tmp/kanghan-t22.html /tmp/kanghan-t22-screens
```

## T23 · Foreground order queue

Sign in as Staff or Owner and open an existing active ticket. In the [demo](spikes/t23/check_demo.py), use Staff, #0043, Add food and Try offline. Select dishes, open the cart, choose **Review for queue**, check the position, amounts and notes, then choose **Confirm and queue**. The ticket still shows its previous total. Choose **Reconnect** and wait for the green **Sent from queue** receipt before assuming that production has the order. Open the receipt to check the ticket. Saving an ordinary draft keeps it outside the queue.

### Delivery and recovery

- The [mobile desk](apps/mobile/src/orders/desk.ts) stores one confirmed request per ticket in the existing SQLite draft row. It includes the items, separate notes, catalog revision, ticket revision, command UUID and retry state. The previous manual receipt workflow remains available for ordinary online commands. Existing T22 drafts stay unsent.
- The [worker](apps/mobile/src/offline/queue.ts) runs for the signed-in account, selected role, location and HTTPS origin while the app is active. It pauses during session verification and in the background. After a restart it requires online authentication. Cached reads alone cannot send orders. A cold offline start, offline ticket creation, kitchen changes, payment and refund queues are outside this workflow.
- Eligible jobs are considered oldest first. A business conflict on one ticket leaves other tickets eligible. Before the first attempt the worker reads the live ticket and products, checks the business day, position, availability, destination and prices, and persists the attempt. A saved order remains removable to a draft until the first attempt. A changed ticket or catalog requires fresh review. Original notes and quantities remain available.
- A newly reviewed queue entry expires after 24 hours. If the clock moves behind its creation time it is also held. An untouched entry can return to a draft. A potentially submitted entry needs a receipt. Do not enter a second order when the result is unknown.
- The client schedules receipt checks after 5, 15 and 30 seconds with up to three automatic POST attempts including the first. Connection and rate-limit failures back off to at most 60 seconds. The server must confirm a matching order before the queue entry clears. A missing receipt alone cannot authorize removing a potentially submitted item. After the automatic limit, **Check receipt** only reads. **Retry original request** first looks for the receipt and can replay the identical command while it is still valid. Inconsistent keys or totals remain locked for reconciliation.
- The last five confirmations are temporary notices for the current desk. The committed ticket on the server remains the record. The standalone HTML uses memory and resets on reload.

### API compatibility

OpenAPI 1.10.0 covers the existing `GET /api/v1/commands/{key}` and the optional `queued: true` field on `POST /api/v1/tickets/{id}/orders`. An order marked as queued must supply `expectedVersion`. The [server](apps/api/src/submit-order.ts) enforces exact equality at commit along with its existing catalog and permission checks. This closes the race between online validation and a concurrent move. Existing online orders still allow independent appends. The command key and body are unchanged on retries. There is no database migration. Use the compatible Worker for the new mobile flow.

### Local evidence

[Queue tests](apps/mobile/tests/queue.test.ts) cover timing, receipt recovery, cancellation, denied sessions, malformed input, storage and scope isolation. The [HTTPS probe](spikes/t01/worker/probes/mobile-queue.mjs) uses a temporary D1 database, synthetic accounts and file-backed SQLite on Linux. No handset or production connection is required.

```sh
bun run check
bun run --cwd apps/api check:local-api
bun run --cwd apps/mobile demo /tmp/kanghan-t23.html
python3 spikes/t23/check_demo.py /tmp/kanghan-t23.html /tmp/kanghan-t23-screens
```

For the populated upgrade, run `check:local-api` in a separate T22 checkout at `3c55195`. Keep its `local-client.mjs` beside the previous Worker. From the T23 checkout run the command below with the absolute Worker path.

```sh
node spikes/t01/worker/probes/mobile.mjs --queue /absolute/path/to/t22/apps/api/dist/local/local-test-worker.js
```

## T24 · Owner administration

Sign in as Owner, select the branch and open **Manage restaurant**. The same screen has Products, Categories, Stations and Staff. Search the current list or open a record to edit it. Review the change before saving. The standalone demo uses the same screen against sample data, including the effects of prices and routes on the sample Staff menu.

- Products have whole-kip prices, a main label with optional Thai and English labels, a category, an effective primary station and ordered fallback stations. Archive a product to remove it from the order menu. Open its archived record to restore it with reviewed settings. Order items already on bills retain their original names, prices and destinations.
- Categories can set a default station and display order. Move or archive their live products before archiving the category. Each station has a code, label and active state. Resolve pending or preparing portions before pausing a station. New orders use the first available configured route. A sold-out product stays unavailable even if it has a fallback.
- An Owner can create managed staff in the selected branch, grant order-taking and production access, select stations, disable or reactivate the account and reset its password. Updating a staff account or resetting its password revokes its sessions. The next sign-in loads the current access.
- A short confirmation record is saved by server, branch and Owner in the existing local SQLite database before sending a change. It contains the UUID, operation, record ID when present and version. **Check result** reads the Owner receipt using the original key. Password entry stays in the form and the live request. The database stores the authentication library’s password hash in the credential account.

OpenAPI 1.11.0 documents `GET /admin/entries`, `POST /admin/changes` and `GET /admin/commands/{key}`. The [Worker](apps/api/src/admin/routes.ts) checks Owner authorization and uses versioned D1 transactions with an audit entry and outbox event. The [new migration](apps/api/migrations/0017_managed_staff.sql) adds the relationship for branch-managed accounts. Existing identities and memberships remain available through their current sign-in workflow. New management records are created by Owner provisioning.

```sh
bun run check
bun run --cwd apps/api check:local-api
bun run --cwd apps/mobile demo /tmp/kanghan-t24.html
python3 spikes/t24/check_demo.py /tmp/kanghan-t24.html /tmp/kanghan-t24-screens
```

To run the [populated upgrade probe](spikes/t01/worker/probes/admin.mjs), first generate the local Worker in a separate T23 checkout at `a3bddcf` with `bun run --cwd apps/api check:local-api`. Then run `node spikes/t01/worker/probes/admin.mjs /absolute/path/to/t23/apps/api/dist/local/local-test-worker.js` from T24 after generating the current test Worker. The probe uses a temporary D1 database and synthetic accounts. The browser review and export checks run locally. Device acceptance and Owner sign-off remain pending.
