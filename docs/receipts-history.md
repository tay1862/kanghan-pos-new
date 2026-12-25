# HISTORY-01 / PRINT-01 — original receipts and historical search

Spec P10, ITAC-08 and S19: issue immutable sale data on a valid settled close,
preserve original gross/net/tender breakdown, mark every paper copy COPY, and
record its attempt separately from any payment. Payment acknowledgement remains
the checkout success screen; the final sale receipt is issued only at close.

- Owner: More → Closed ticket history; optionally enter business date
  (YYYY-MM-DD), table name, ticket number or exact receipt UUID. The current
  open trading day's lifecycle does not hide closed historical sales.
- From the selected closed ticket, open payment history/checkout and choose
  View original receipt. Browser opens an isolated receipt preview (Lao and Thai
  bundled fonts), with a COPY label and Print button. Native Android/iOS use the
  supported Expo system print dialog, not unverified custom Bluetooth pairing.
- A COPY request commits an idempotent Owner-only print-attempt audit before
  the system dialog is invoked. Its recorded outcome is UNKNOWN, never a claim
  that actual paper was produced. Check the real paper before trying again.
  If the network request is uncertain, retry the same key; no charge occurs.
- Migration 0022 snapshots immutable sale quantities and prices, tender/change,
  post-discount total, and original close audit ID and date. Refunds occurring
  later are absent from the original receipt; inspect the separate payment /
  refund history for those changes. Legacy records already closed can be
  backfilled when a genuine billing.close audit and reconciled original ledger
  exist. A historical row without issuance evidence does not produce a
  fabricated receipt. Legacy backfill uses the available location name at
  migration (no prior name snapshot existed).
- Scope remains the currently authorized location and Owner role. No payment
  receipt data is returned to Staff or written into the offline order cache.
  Historical browser/native printing requires connectivity for the COPY audit.
- Before live sales: test actual iPhone Safari/PWA, Android Print Service and
  DPDA M804 paper width/font/connection/10 repeat jobs/paper-out, and applicable
  receipt/tax requirements. Local Chromium renders the template, but cannot
  prove physical hardware, AirPrint support, iOS Bluetooth, or printer success.
