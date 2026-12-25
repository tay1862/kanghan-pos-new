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

## Per-bill and refund documents (0026)

Each actually settled child split bill (or unsplit root bill) has its own original
receipt with only that bill's allocated items, integer discount, applied cash,
cash tendered/change and transfer. The immutable aggregate ticket receipt
remains available. The child receipt ID is its existing immutable bill UUID;
the ticket summary receipt retains the original close audit UUID.

A new full reversal issues a distinct refund credit note in the same D1
transaction, with original bill receipt ID, posting date, original business date,
Owner reason and exact original cash/transfer outflow. The original receipt and
its source/payment rows stay unchanged. Historic legacy partial refunds are
retained in payment history, not represented as new invented credit notes.
A pre-upgrade closed sale missing reconciled original issuance evidence requires
manual reconciliation before a new reversal, rather than fabricating a credit.

Owner closed-ticket search accepts document IDs for both bill receipts and
credit notes; after opening checkout, select the respective bill or refund
credit note. All prints are clearly COPY and audit the selected document ID
with UNKNOWN physical outcome. The hardware/real-money acceptance gates above
still apply.
