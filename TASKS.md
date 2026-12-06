# Kanghan POS task status

Statuses describe evidence, not owner acceptance. The original requirements, decisions, task reports and test sheets remain outside the public repo.

| Task | State | Evidence and gap |
| --- | --- | --- |
| T00 | Ready for review | Requirements and repository baseline documented privately. |
| T01 | Blocked for release | JS exports, Worker dry-run and local username compatibility verified; signed install/distribution not verified. |
| T02 | Blocked | Physical DPDA M804 + representative Android/iPhone unavailable for paper, cut and recovery tests. |
| T03 | Ready for review | D1 emulator checked concurrent commands, replay, conflict and rollback; not hosted D1. |
| T04 | Blocked | Local reconnect/dedup spike passed. Shop Wi-Fi and native push not tested. |
| T05 | In progress | Frozen Bun workspace, lint, typecheck, units, bundle and local integration. [GitHub CI passed for the catalog and scoped replay checkpoint](https://github.com/tay1862/kanghan-pos-new/actions/runs/47635960824); [GitHub CI also passed the inbox/snapshot checkpoint](https://github.com/tay1862/kanghan-pos-new/actions/runs/47644130209). |
| T06 | In progress | Localized mobile preview; all 25 screens and physical accessibility acceptance incomplete. |
| T07 | In progress | Local D1 tests cover Owner staff provisioning/listing, versioned role and station changes, activation, reset, session revocation and signed mobile authentication. No public signup. Production Owner bootstrap, MFA and recovery pending. |
| T08 | In progress | Auth/core/order/staff migrations applied to disposable D1. Command receipt, audit and outbox atomic; injected failure rolled back. Hosted migrations and recovery not tested. |
| T09 | In progress | Local D1 verifies catalog paging/search, guarded station-menu availability with reason and audit, conflict/retry, and no fallback for sold-out items. Owner catalog and station CRUD remain incomplete. |
| T10 | In progress | Owner opens day; ticket list, detail, concurrent numbers, free-text duplicate confirmation and bill request verified. Bill request persists without delivery. |
| T11 | In progress | Concurrent order append, snapshots, per-portion allocation, stale catalog, invalid order, replay and rollback verified locally. Finance/tax flow is not implemented. |
| T12 | In progress | Move and same-day unpaid merge, stale-version conflict, source redirect and amount conservation verified locally. Financial lock/payment integration still pending. |
| T13 | In progress | Scoped queue, Start/Ready, bulk validation, pending void, race and preserved history verified locally. Owner override/reroute incomplete. |
| T14 | In progress | Atomic role-scoped snapshot and event watermark; durable per-recipient Ready, assigned production order, and Owner bill-request inbox; tested own read acknowledgements, isolation and resync. Dispatcher, authenticated WSS, push and retention recovery remain pending. |
| T15–T16 | Exploratory rules only | Whole-Kip split allocation, mixed tender, partial and refund cap unit tests. No checkout, payment or refund API or ledger.  |
| T17 | In progress | HTTPS username login, signed session and SecureStore integration with an actual API-backed role shell; transport unit tests and JS exports pass. Native install and on-device session behavior not verified. |
| T18–T19 | In progress | Mobile ticket and catalog search/paging, cart across same-version pages, merge confirmation, Pending portion void with reason, and station queue/history, same-ticket bulk controls and availability are wired. Contracts and disposable D1 verified, not native UI/device E2E. Owner catalog administration and realtime pending. V1 uses item notes, not modifiers, per the requirements. |
| T20 | In progress | Foreground snapshot/replay with SQLite cursor scoped to origin, account and location, localized inbox, unread count and read acknowledgement. No native device validation, deep links, Ready grouping or background push yet. |
| T21 | Not started | Finance UI. |
| T22 | In progress | Existing-ticket order drafts reopen from SQLite; cached ticket/catalog reads show age and never authorize submission. Stale drafts require fresh catalog review. Cold start while disconnected and physical U17/U29 are not verified. |
| T23 | In progress | Offline outbox core tested in SQLite and local D1: separate work lanes, create-before-order dependencies, leased retries, conflict holds and receipt-first recovery after a lost response without duplicate portions or clearing later draft edits. The native database opens both queues with an atomic safety gate. Session transport rejects replies from a signed-out account. Foreground dispatch UI and on-device acceptance remain pending. |
| T24 | Not started | Full Owner administration UI. |
| T25–T28 | Not started | Receipt, hardware print, reconciliation, reporting and daily close. |
| T29–T32 | Not started | Full control, reliability, recovery, performance, localization and accessibility acceptance. |
| T33–T37 | Not started | Signed builds, store distribution, staff UAT, pilot and production handoff. |

Reproduce software evidence: `bun run check` and `bun run --cwd apps/api check:local-api`. No live deployment or store/device acceptance.
