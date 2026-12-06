# Task status

| Task | State | Scope and evidence |
| --- | --- | --- |
| T00 | Ready for review | Requirements and repository baseline; internal source documents are not included in the public repository. |
| T01 | Blocked | Native JS export, Workers dry-run, and local D1/username-plugin smoke passed. Actual staff authentication, signed device builds and distribution are not verified. |
| T02 | Blocked | DPDA M804 proof requires a real printer and Android/iPhone; no hardware result claimed. |
| T03 | Ready for review | Local Miniflare D1 verified parallel start/void, payment concurrency, idempotent replay and rollback of command/ledger/audit/outbox; hosted D1 is not tested. |
| T04 | Blocked | Synthetic WebSocket disconnect/reconnect and dedup passed. No shop Wi-Fi coverage or native push evidence. |
| T05 | In progress | Bun monorepo, lint, typecheck, unit tests, health API and bundle checks. GitHub Actions verification and gate review tracked separately. |
| T06 | In progress | Lao, Thai, English role preview, color scheme and 48 dp buttons. Full 25-screen design and device accessibility verification pending. |
| T07–T08 | Not started | Real account provisioning, server authentication and core migrations remain gated. |
| T09–T13 | Exploratory rules only | Pure tests cover station resolution, position label, per-portion plan and Start/Ready/cancel. No production API, persistence or merge implementation. |
| T14–T37 | Not started | Notifications, tills, native print, reports, signed UAT and release work remain. |

Production deployment and store release remain gated. No actual payment, signed APK/IPA, hardware pass or sales claim.
