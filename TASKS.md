# Kanghan POS task status

Statuses describe evidence, not owner acceptance. The original requirements, decisions, task reports and test sheets remain outside the public repo.

This recovery branch starts at T05. Earlier local work on T06–T10 could not be checked out. Their rows describe the baseline on this branch. T11 includes the supporting backend changes needed to test local submission. Full integration with the original T09 and T10 commits remains unverified.

| Task | State | Evidence and gap |
| --- | --- | --- |
| T00 | Ready for review | Requirements and repository baseline documented privately. |
| T01 | Ready for review | Expo 58.1.2 pinned. Frozen install, dependency checks, Hermes exports, native project generation, and local Worker username and D1 checks passed. Signed installation and store distribution remain pending. |
| T02 | Blocked | Offline 512- and 576-dot Lao/Thai receipts and raster round-trip verified. M804 transport and Android/iPhone print runs need the device. |
| T03 | Ready for review | Local D1 verified zero-row behavior, CHECK preconditions, concurrent production and payment, original receipt replay and complete rollback. Hosted validation remains pending. |
| T04 | Blocked | Loopback WSS delivery, forced reconnect, cursor replay and dedup verified. Station Wi-Fi/cellular coverage and native push await field tests. |
| T05 | In progress | Frozen Bun workspace and read-only CI workflow. Development and staging Worker bundles, D1 migrations and database isolation verified locally. Hosted CI for this branch is pending. |
| T06 | In progress | Localized mobile preview; all 25 screens and physical accessibility acceptance incomplete. |
| T07 | In progress | Actual Worker username sessions, public signup disabled, location/role guards, active membership lookup and logout verified locally; Owner provisioning/reset/recovery not production-ready. |
| T08 | In progress | Auth/core/order migrations applied to disposable D1. Command receipt, audit and outbox atomic; injected failure rolled back. Hosted migrations and recovery not tested. |
| T09 | In progress | Catalog reads, server price, availability and explicit station fallback in local order API. Station availability is covered by T19. Owner catalog editing remains incomplete. |
| T10 | In progress | Owner opens day; ticket list, detail, concurrent numbers, free-text duplicate confirmation and bill request verified. Bill request persists without delivery. |
| T11 | Ready for review (local recovery) | U02/U03/U04 API cases, scoped receipts, concurrent Staff appends, order snapshots, per-portion allocation, rollback and a populated upgrade from T05 passed on local D1. Hosted and physical UAT remain pending. |
| T12 | Ready for review (local recovery) | U07/U08 API cases verified on local D1. Moves retain history. Merges conserve amounts and jobs, resolve chained redirects and roll back on faults. Paid, split and checkout blocks used database fixtures. End-to-end finance and device UAT remain pending. |
| T13 | Ready for review (local recovery) | Station queues, atomic Start/Ready, pending and Owner-only late cancellation, configured rerouting, immutable history, races, rollback and a populated T12 upgrade verified on local D1. Real payments, hosted validation and device UAT remain pending. |
| T14 | Ready for review (local recovery) | Transactional inbox, scoped snapshots, replay, WSS revocation and reconnect, device jobs, simulated provider and mobile sync controller verified locally. T20 connects the foreground UI. Live provider, hosted checks and field tests remain pending. |
| T15 | Ready for review (local recovery) | Owner checkout, portion preview, atomic split and unpaid reopen checked on local D1 with concurrent edits, rollback and a populated T14 upgrade. Standalone trilingual demo. T16 adds ledger checks and T21 connects the mobile UI. Device UAT pending. |
| T16 | Ready for review (local recovery) | Owner cash, verified transfers, mixed and partial payments, per-method refunds, explicit close and pending kitchen warnings. Local D1 concurrency, rollback, T15 upgrade and trilingual browser demo verified. T21 connects the mobile UI. Bank integration, policy approval and device UAT pending. |
| T17 | Ready for review (local recovery) | Mobile HTTPS sign-in, signed sessions, SecureStore adapter, verified roles and read-only location home. Local TLS Worker and populated T16 data checks, trilingual demo, preview project generation and both JS exports. Hosted and on-device behavior pending. |
| T18 | Ready for review (local recovery) | Mobile ticket list, free positions, menu, line notes, cart, order retry, pending void, move, merge and bill request. Local HTTPS, D1 and trilingual Web demo verified. T23 adds queued submission for existing tickets. Physical UAT remains pending. |
| T19 | Ready for review (local recovery) | Mobile kitchen and bar queues, station history, guarded single and same-ticket bulk actions, stock changes with reasons and trilingual preview. Local HTTPS, races, rollback and populated T18 upgrade tested. Native field acceptance, background delivery and durable offline commands pending. |
| T20 | Ready for review (local recovery) | Trilingual inbox, ticket and queue navigation, selected role checks, read receipts and scoped SQLite replay cursors. Local signed HTTPS, WSS, offline demo and populated T19 upgrade verified. Device storage, background push and physical UAT pending. |
| T21 | Ready for review (local recovery) | Owner checkout, split by portion, partial and mixed payments, change, confirmation retry, closure and method-specific refunds integrated in three languages. Local HTTPS, synthetic D1 upgrade and offline demo tested. Bank operations, physical UAT, receipt printing and policy approval pending. |
| T22 | Ready for review (local recovery) | SQLite order drafts, 24-hour ticket and menu snapshots, scoped reads and live price review, explicit receipt recovery. File reopen, local signed HTTPS, populated T21 upgrade and three-language demo tested. T23 adds foreground dispatch. Phone and tablet validation and disconnected sign-in are pending. |
| T23 | Ready for review (local recovery) | Reviewed orders on existing tickets, durable SQLite queue, foreground dispatch, server receipt lookup and conflict review. Signed loopback, T22 data, price and ticket races and a three-language demo verified. Physical UAT, offline ticket creation and offline kitchen writes pending. |
| T24 | Ready for review (local recovery) | Owner-only trilingual product, category, station and staff administration. Audited catalog changes, archived history, access and password management, receipt recovery and populated T23 migration verified locally. Device UAT and Owner sign-off pending. |
| Mobile pilot UI | Local release candidate | Compact screens in Lao, Thai and English. Configured HTTPS sessions, pinned cart, individual portion notes, kitchen labels, menu photos and first Owner provisioning. Dedicated pilot deployment and physical device acceptance pending. |
| T25–T28 | Partial | Owner day close, cash variance reconciliation and seven recent closing reports. Receipt printing, cross-day refunds and field acceptance remain pending. |
| T29–T32 | Not started | Full control, reliability, recovery, performance, localization and accessibility acceptance. |
| T33–T37 | Not started | Signed builds, store distribution, staff UAT, pilot and production handoff. |

Reproduce software evidence: `bun run check` and `bun run --cwd apps/api check:local-api`. No live deployment or store/device acceptance.
