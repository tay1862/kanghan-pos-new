# December 25 QA remediation — Codex review handoff

Base release: `4f6d79c2195b46a0cb3e767864882f1623fd4bba`, `codex/cloudflare-launch` (0.4.0). This is a separate review candidate, NOT a deployment or production-ready declaration.

## Why these changes exist

The 25 December hosted QA used only labeled synthetic records and simulated tenders. It proved the basic order/kitchen/payment/day-close UI, but accepted a 1,000 LAK partial refund on a 150,000 LAK closed split ticket. The user requires one full original bill reversal with Owner reason, no partial or double reversal. The actual checkout had no discount controls. Historical receipt and web printing were inaccessible after closure. These are material, not cosmetic.

## Policy traceability

- **P09 / D16:** fixed LAK and percent discount, Owner reason, pre-payment, integer kip. Proposed QA half-up rounding; remainder distributed by stable unit ID. VAT and live financial rounding still require approval; no bank integration.
- **P10 / D16:** full, fully settled original bill only; tender amounts derive from original applied cash/transfer; exclude change. Legacy partial rows are kept and their bills are blocked from another refund. No reversal may reopen old sale.
- **P11 / D14:** post refunds on current open business day, do not backdate or mutate prior closure; Owner must manually verify all applicable staff devices have no unsent draft/queued order. Server cannot see a device that never connected. Retain old closure bytes. Role/branch-scoped reports, no split/merge double count.
- **R22 / P10:** immutable original sale receipt, COPY print attempt has UNKNOWN physical outcome. Old receipts use original sale-time names and prices. A browser or native OS print dialog does not prove paper was produced.
- **Catalog:** optional dish-specific owner-defined options, separate free-form notes; no fabricated production menu options. Snapshot options and their prices while preserving kitchen notes/route and financial allocation.
- **D06 / D20:** no merge/split after payment; explicit Owner warning for fully paid ticket closure with pending work. Day close still blocks pending work.

## Review gates

1. Run `bun install --frozen-lockfile`, `bun run check`, `bun run --cwd apps/api check:local-api`. The latter uses disposable Worker/D1 only. Validate fresh migrations and populated upgrade from exact 0.4.0. Verify SQLite foreign keys, immutable ledgers, closure audit snapshots, no duplicate writes.
2. Build `bun run --cwd apps/mobile export:web`, exercise authenticated UI using independent Chromium contexts; no native hardware claim. The local `shop-web.mjs` and `modifiers-web.mjs` probes use fixture-generated accounts and a disposable HTTPS Worker. Run iOS/Android bundle smoke tests.
3. Before reviewing any hosted upgrade, inspect and back up the existing QA database. Test all migrations on a disposable clone, reconcile any legacy partial refund, use existing Worker secret/admin auth. Do NOT reset or migrate the shop database just to run this review.
4. Real-device UAT: actual iPhone Safari/Add to Home Screen, signed Android APK, DPDA M804 Bluetooth/USB paper output/width/Lao characters and reconnect; multiple staff phones and background/sound/push, Wi-Fi loss, backup restoration. The Android and iPhone system print interfaces may require a supported print service.
5. Continue to use the existing POS for real money until physical and financial acceptance is signed off. No automatic bank verification, VAT/legal receipt policy, or real money handling is implemented by this QA candidate.

## Notes for reviewer

See the separate documents `full-bill-refunds.md`, `discount-qa.md`, `receipts-history.md`, `sales-report.md`, `modifiers.md`. Each implementation has dedicated API or unit probes and comments near the transactional invariants. Test fixture-only credentials are not actual user credentials. Do not modify the production branch before review. 

## Final local verification, 25 December

- Lint (182 files) and TypeScript passed without lint warnings; 150 tests / 0 failed, 2,140 assertions (style-only final cleanup and new receipt render test).
- Disposable D1/Worker full suite: 159 PASS checks through migration 0026, including mixed-tender full refunds across business days, separate immutable child/credit receipts, current-day reporting, and exact COPY audit/retry. The strengthened final probe combines priced coffee option, discount, split, refund, receipt and report in one transaction sequence (92,000 gross → 80,500 net; first child refund 43,750, sibling 36,750 stays). It passed independently.
- Actual 0.4.0 Worker → 0026 upgrade probe passed on populated disposable D1, retaining the old partial refund and original payment / closure bytes. The legacy bill with partial refund is blocked. Fresh QA database 27 checked operational areas are empty before provisioning.
- Built exported web app and tested actual Chromium UI (two independent roles) including Owner access review, fixed/percent form, full refund, separate child and credit receipt preview and COPY logging, historical print, CSV reports, and dish option selection with KDS notes. Physical printing method was stubbed only after real authenticated print attempt audit; Lao font assets loaded.
- Android and iOS Expo release bundle exports completed with the configured HTTPS origin and all four Lao/Thai font assets verified. These are JS/native bundles, not signed installed APK/IPA or physical acceptance.
- Local load probe completed 1,112 order batches, 4,448 portions and allocations across 96 tickets, 32 concurrent clients at peak, 46 repeated order requests, 8 exact repeated payments, synthetic LAK 105,640,000 balanced. Rush write p95 ~1.72 s on local fixture hardware. Not a Cloudflare capacity guarantee.
- Source/behavior reviewed independently; no newly identified P0 financial integrity defect. Historical pre-upgrade branch names may reflect the name available at migration because old release did not snapshot earlier names. Station reporting represents original routed destination rather than a later reroute. Dedicated partial-payment acknowledgment/legal receipt format and live rounding/VAT remain approval gates. Paid child refund is allowed only after its enclosing ticket is CLOSED (conservative, no pre-close refund).
