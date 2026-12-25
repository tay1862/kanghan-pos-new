import { z } from 'zod';

const kip = z.number().int().nonnegative();
const reason = z
  .string()
  .trim()
  .min(1)
  .max(250)
  .refine((value) => !/\p{Cc}/u.test(value));
const totals = {
  id: z.string().min(1).max(80),
  date: z.iso.date(),
  openingFloatLak: kip,
  cashPaidLak: kip,
  cashRefundedLak: kip,
  transferPaidLak: kip,
  transferRefundedLak: kip,
  // Cross-day cash reversals can exceed the opening float and current receipts.
  expectedCashLak: z.number().int(),
  closedTickets: kip,
};

export const dayReview = z.strictObject({
  ...totals,
  revision: z.number().int().nonnegative(),
  openTickets: kip,
  emptyTickets: kip,
  pendingPortions: kip,
});

export const closeDayInput = z.strictObject({
  id: z.string().min(1).max(80),
  expectedRevision: z.number().int().nonnegative(),
  countedCashLak: kip,
  queuesReconciled: z.literal(true),
  reason: reason.optional(),
});

export const closedDay = z.strictObject({
  ...totals,
  closedAt: z.iso.datetime(),
  countedCashLak: kip,
  varianceLak: z.number().int(),
  cancelledTickets: kip,
  // Legacy immutable snapshots predate the manual D14 acknowledgement.
  queuesReconciled: z.literal(true).optional(),
  reason: reason.optional(),
});

export const dayBook = z.strictObject({
  today: z.iso.date(),
  current: dayReview.nullable(),
  recent: z.array(closedDay).max(7),
});

export type DayBook = z.infer<typeof dayBook>;
export type ClosedDay = z.infer<typeof closedDay>;

// P11/S21: reports distinguish earned, settled sales from tender collections on
// their posting business day. Scope "authorized" is constrained by the server.
export const salesReportDimension = z.enum(['PRODUCT', 'CATEGORY', 'STATION']);
export const salesReportQuery = z
  .strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    scope: z.enum(['LOCATION', 'AUTHORIZED']).default('LOCATION'),
    dimension: salesReportDimension.default('PRODUCT'),
  })
  .refine(({ from, to }) => {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    return Number.isInteger(days) && days >= 0 && days <= 30;
  }, 'Choose up to 31 consecutive business dates');

export const salesAmounts = z.strictObject({
  grossSalesLak: kip,
  discountLak: kip,
  netSalesLak: kip,
  cashPaidLak: kip,
  cashRefundedLak: kip,
  transferPaidLak: kip,
  transferRefundedLak: kip,
  closedTickets: kip,
  settledBills: kip,
  paymentEntries: kip,
  refundEntries: kip,
  outstandingLak: kip,
});

const reportLocation = z.strictObject({
  locationId: z.string().min(1).max(80),
  locationName: z.string().min(1),
});
const reportDay = salesAmounts.extend({
  locationId: reportLocation.shape.locationId,
  id: totals.id,
  date: totals.date,
  status: z.enum(['OPEN', 'CLOSED']),
  openingFloatLak: kip,
  expectedCashLak: z.number().int(),
  countedCashLak: kip.nullable(),
  varianceLak: z.number().int().nullable(),
  closedAt: z.iso.datetime().nullable(),
  reason: reason.optional(),
  source: z.enum(['SAVED_CLOSE', 'POSTED_LEDGER']),
  ledgerMatchesClosure: z.boolean().nullable(),
});
export const salesReport = z.strictObject({
  from: salesReportQuery.shape.from,
  to: salesReportQuery.shape.to,
  scope: z.enum(['LOCATION', 'AUTHORIZED']),
  dimension: salesReportDimension,
  taxStatus: z.literal('NOT_CONFIGURED'),
  totals: salesAmounts,
  locations: z.array(reportLocation.extend({ totals: salesAmounts })).max(50),
  days: z.array(reportDay).max(1550),
  breakdown: z
    .array(
      z.strictObject({
        locationId: reportLocation.shape.locationId,
        key: z.string(),
        label: z.string(),
        quantity: kip,
        grossSalesLak: kip,
        discountLak: kip,
        netSalesLak: kip,
      }),
    )
    .max(500),
  breakdownTruncated: z.boolean(),
});
export type SalesReportQuery = z.input<typeof salesReportQuery>;
export type SalesReport = z.infer<typeof salesReport>;
export type SalesAmounts = z.infer<typeof salesAmounts>;
