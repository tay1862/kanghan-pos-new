# Discount QA design (P09 / D16)

This branch implements the Owner-approved **non-sale rehearsal** fixed LAK and
percentage modes. It is a candidate for QA only, not approval of real-sale
discount rounding or VAT. No tax setting is added or legal claim made.

- Entry point: Owner locks checkout, then selects Discount, amount or percent,
  and enters a reason before reviewing and confirming. Enter 0 with a reason
  to remove. Percentage accepts up to 2 decimal places and uses integer basis
  points; proposed QA policy rounds half-up once to a whole kip.
- Backend validates current version, exact gross, open business day, Owner
  role and no payment history. It computes every discount from immutable
  order portion prices, including eligible add-ons stored in those prices.
- For deterministic P09 allocation, each portion receives the floor of its
  proportional share, then remaining whole kip go to stable unit-ID order
  without exceeding that portion's gross. Split reuses those snapshots.
- No adjustment after any payment; applying a new discount while unpaid
  replaces the active snapshot and increments the version. Reopening clears
  the active discount (explicitly visible in UI); historical discount/reason
  and unit snapshots are retained. New orders therefore need fresh review.
- Migration 0021 adds append-only ticket_discounts and ticket_discount_units.
  The active view is discount revision valid for CHECKOUT/CLOSED, not later
  reopened. The bill_balances view retains gross discounts separately and
  exposes net due while ticket/KDS price remains gross. The original receipt
  stores gross, discount and payable net separately. The combined refund
  migration's payment_ledger is used when available.
- API: POST /api/v1/tickets/:id/discount with expectedVersion, mode FIXED and
  amountLak, or mode PERCENT and basisPoints, and nonempty reason. Actor/role,
  location, idempotency and version are server-authoritative.
- Negative conditions and retry, split, zero/100%, race, rollback, subsequent
  catalog edit, tender and close are exercised with disposable local D1.
  Expo-exported Chromium probe checks the UI through the existing Worker
  route. Native devices, DPDA printer and hosted deployment are unverified.
