# Kanghan POS — pre-production acceptance and low-traffic restaurant rollout

Application candidate: `9aadcf6eff5024f96f49d5afd9656674dd17dc46` (0.4.0), draft PR #1. This runbook is intentionally separate from the deployed source and does not authorize financial cutover.

## Evidence already collected (25 Dec)

The exact candidate was deployed to an isolated Cloudflare QA Worker and D1; all 24 migrations and all 27 empty-database counters passed before seeding. The hosted QA used 2 synthetic locations and independent Owner, Staff, Production sessions. Order/void/move/merge, modifiers, fixed and percentage discounts, split/mixed tender/change, full bill reversal, immutable original/bill/credit receipts, audited COPY, authorized location reports, shift closure, staff session revocation passed. 150 source tests, 2,140 assertions and 159 disposable Worker/D1 checks passed. The new hosted login screen rendered. Native JS exports and Lao/Thai fonts verified; a signed APK, iPhone hardware, and physical thermal receipt are distinct pending gates. No real funds moved.

## Empty pre-production provisioning

- Create a new Worker + D1 in the shop's Cloudflare account; free workers.dev HTTPS origin; new independent auth secret; no QA fixtures, demo data, known test accounts, or copied financial records.
- Apply the checked migrations through 0026; obtain the 27 empty-area counts via SQL command; verify expected empty schema. Provision only the shop Owner; never copy sessions, staff, balances, QA data, or tokens. If preserving the Owner's authorized existing identity, move only the selected credential record inside the shop's own private database workflow, never expose credentials or secret in Git/logs/messages.
- Verify HTTPS root, health, manifest, current Worker version, unauthenticated forbidden endpoints, and Owner-only identity. Keep day CLOSED until catalog/roster are approved. No public registration. Do not reset old pilot or QA database.
- Record Worker version, deployed source SHA, D1 migration level, binding, and recovery bookmark in a private deployment record. Keep repository free of secrets.

## Catalog and staff gate (pending actual menu)

Owner supplies actual current menu (name, Lao/Thai/English where applicable, LAK price, category, station); compare with Loyverse export, verify duplicates/price variants, required option choices, add-ons and route. No invented menu or prices. Import only after Owner reviews exceptions, test product availability and locked historical line prices. Create individual staff logins, not shared Owner. Assign Staff/Production roles and kitchen, bar/water, café access as actually used. Verify each account against roster and revoke unused access.

## iPhone, Android, and physical printer gates

- Same deployed app, Safari → Share → Add to Home Screen on iPhone. Verify session, Lao fonts, touch targets, keyboard, receipt preview, real Wi-Fi reconnect, independent staff phones. Not a native IPA claim.
- Android use exact candidate and PREPROD HTTPS origin. Reuse shop-owned signing identity if one exists, verify certificate, package `org.kanghan.pos`, version and origin. Expo EAS pilot is internal APK; Expo/Android signing ownership belongs to shop, never commit passwords/keystore. Source bundle export is not an installable APK. Signed APK + installation and hardware acceptance are separate.
- DPDA M804: on real Android Print Service supported path, inspect actual 80mm paper, Lao glyphs and combining marks, width, order/receipt totals, reconnect and one COPY log. Screen preview or OS print handoff is not physical success. If service unsupported, printer integration is a blocker; keep paper/Loyverse fallback.

## Quiet-shift rollout

Before using on guests, complete one no-money rehearsal with realistic ticket, repeated order, two locations/roles, dish note/modifier, kitchen start/ready, void/move/merge/split, percent/fixed discount, simulated pay/change, full refund, receipt preview and close. Run on actual devices. Perform offline/reconnect on existing ticket, verify one committed order after retry, no duplicated current kitchen items; verify native background/push and all staff devices' queues. Document build, ticket/time and staff observation.
 
Once menu/roles/device gates passed, owner can choose a single low-traffic operational shift on real restaurant orders with paper fallback, without financial cutover. Keep Loyverse sole real-money ledger/receipt and no duplicate kitchen dispatch; POS financial endpoints exist and have no deployment-time payment-off switch. Do not use them for actual payment or post a simulated tender against real customer data until accounting acceptance; agree how to retire shadow tickets before opening an operating day. If a true orders-only workflow is required, implement and test explicit server-side financial fence and documented operational ticket retirement; do not improvise. Continue with Loyverse if the network or device fails.

## Financial cutover — NO GO until signed off

Owner approval: VAT/legal receipt requirements, whole-kip percentage rounding, discount and refund rules, tender and partial receipt, actual bank verification. Reconcile each paid bill and shift cash/transfer on actual devices, including cash shortage reason and next-day full refund. Verify immutable history and original closure. Seven days of reconciled controlled operation prior to full replacement. A screenshot or test count alone cannot approve real money.

## Recoverability

Before first live operation, prove backup/restore to a separate database with equivalent schema and counts, authorization, immutable receipts, no duplicates; save recovery bookmark and known-good Worker deployment version. A Worker rollback alone does not restore D1. Do not modify active store database on troubleshooting. In incident stop new input, keep paper and Loyverse, reconcile unconfirmed transactions and device queues, then revert only via approved recovery plan. Never put owner or employee credentials in Git or a public issue.
