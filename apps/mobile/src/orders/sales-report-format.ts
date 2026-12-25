import type { SalesReport } from '@kanghan/contracts';

// Spreadsheet formula injection protection applies only to untrusted labels;
// numeric amounts keep their signed integer values. Each location remains
// separate even when the exported report was requested in aggregate mode.
const csv = (value: string | number | null | undefined) => {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') return String(value);
  const safe = /^[\s]*[=+@-]/.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
};
export function salesCsv(report: SalesReport) {
  const rows: (string | number | null | undefined)[][] = [
    [
      'location',
      'location_id',
      'business_date',
      'status',
      'source',
      'gross_sales_lak',
      'discount_lak',
      'net_sales_lak',
      'cash_paid_lak',
      'transfer_paid_lak',
      'cash_refunds_lak',
      'transfer_refunds_lak',
      'net_collected_lak',
      'net_sales_after_posted_refunds_lak',
      'opening_float_lak',
      'expected_cash_lak',
      'counted_cash_lak',
      'variance_lak',
      'closed_tickets',
      'settled_bills',
      'payment_entries',
      'refund_entries',
      'outstanding_lak',
      'tax_status',
      'closure_ledger_matches',
    ],
  ];
  for (const day of report.days) {
    const paid = day.cashPaidLak + day.transferPaidLak;
    const refunded = day.cashRefundedLak + day.transferRefundedLak;
    rows.push([
      report.locations.find((l) => l.locationId === day.locationId)?.locationName,
      day.locationId,
      day.date,
      day.status,
      day.source,
      day.grossSalesLak,
      day.discountLak,
      day.netSalesLak,
      day.cashPaidLak,
      day.transferPaidLak,
      day.cashRefundedLak,
      day.transferRefundedLak,
      paid - refunded,
      day.netSalesLak - refunded,
      day.openingFloatLak,
      day.expectedCashLak,
      day.countedCashLak,
      day.varianceLak,
      day.closedTickets,
      day.settledBills,
      day.paymentEntries,
      day.refundEntries,
      day.outstandingLak,
      report.taxStatus,
      day.ledgerMatchesClosure === null ? '' : String(day.ledgerMatchesClosure),
    ]);
  }
  return `\uFEFF${rows.map((row) => row.map(csv).join(',')).join('\r\n')}\r\n`;
}
