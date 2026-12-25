# Sales reporting — P11 / R20 / S21

This report is an Owner-only, online read. Open **More → Business day → Sales
reports** to choose an inclusive date range (up to 31 days), the selected branch
or all branches where the current account has the Owner role within the selected
organization. Separate branch totals are always shown. Staff/Production and
revoked assignments cannot fetch any totals.

- Gross settled sales come from original active portion prices on CLOSED sale
  tickets. Historic/superseded split allocations never count again. Net sales
  use canonical settled bill subtotals; the discount is gross minus net. Open
  bill balances remain outstanding, not revenue. A fully paid but not yet CLOSED
  ticket is reflected in collections; it is not counted as a settled sale until
  it closes.
- Cash/transfer collections use applied payments, not cash tendered before
  change. Refunds use their own posting business-day ID, including full
  reversals of earlier sales. Net collections and original sale-day totals are
  distinct; subtracting posted refunds from current net sales is explicitly
  labelled as an adjustment, which can be negative.
- Closed-day drawer amounts, count, variance and reason use saved immutable
  closure JSON when present. Historical item/settlement totals are derived from
  preserved allocation and price snapshots. The report flags a mismatch if
  a saved closure's figures differ from that day's posted ledger; previous
  closures are not edited when a refund posts on a subsequent business day.
- Product/category/dispatch-station breakdowns show original gross portions, the exact persisted per-unit discount allocations, and discounted net sales. Legacy un-discounted portions contribute zero discount.
  Product, category and original routed-destination labels use sale snapshots,
  not current catalog names. A rerouted portion retains its original dispatch
  station snapshot in this breakdown. Legacy category snapshot omissions are
  shown as missing historical labels. Breakdown results are bounded to 500
  rows per request, with a visible truncation warning. Overall day/location totals
  remain complete.
- Export generates a UTF-8 CSV of daily/location amounts in the web app and
  uses the native OS share sheet's CSV text fallback on native devices. It
  does not export guest notes, personal data or credentials. Labels are escaped
  against spreadsheet formula injection; signed negative amounts stay numeric.
- Tax status is **NOT_CONFIGURED**. This is not a legal zero-rate determination.
  Separate cash movements, final VAT/fiscal reporting, hardware/UAT and
  operating-effectiveness approval are not established by this source change.

## Verification

`bun test packages/contracts/src/business-day.test.ts apps/mobile/tests/sales-report.test.ts`
checks bounded report inputs, negative drawer reconciliation and CSV escaping.
`node probes/sales-report.mjs` after the local Worker build checks actual HTTP
reads, roles, two locations, split allocation conservation, outstanding balances
and archived sale snapshots. `node probes/day-close.mjs` exercises cross-day
refund posting and immutable original day closure once full-refund migration and
handler are integrated. Both probes operate on disposable Miniflare/D1 only.
