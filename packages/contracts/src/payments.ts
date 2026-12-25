import { z } from 'zod';

const id = z.uuid();
const positive = z.number().int().positive();
const kip = z.number().int().nonnegative();
const verified = {
  verifiedByOwner: z.literal(true),
  reference: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/)
    .toUpperCase(),
};
export const paymentInput = z.strictObject({
  expectedVersion: positive,
  billId: id,
  tenders: z
    .array(
      z.discriminatedUnion('method', [
        z.strictObject({ method: z.literal('CASH'), tenderedLak: positive }),
        z.strictObject({ method: z.literal('TRANSFER'), amountLak: positive, ...verified }),
      ]),
    )
    .min(1)
    .max(2),
});
const refundFields = {
  expectedVersion: positive,
  billId: id,
  reason: z
    .string()
    .trim()
    .min(1)
    .max(250)
    .refine((value) => !/\p{Cc}/u.test(value), 'Use a single-line reason'),
};
export const refundInput = z.union([
  z.strictObject(refundFields),
  z.strictObject({ ...refundFields, ...verified }),
]);
export const closeTicketInput = z.strictObject({
  expectedVersion: positive,
  pendingConfirmation: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
const balances = {
  paidLak: kip,
  refundedLak: kip,
  netLak: kip,
  dueLak: kip,
};
const identity = { ticketId: id, version: positive };
const status = z.enum(['CHECKOUT', 'CLOSED']);
export const settlement = z.strictObject({
  ...identity,
  status,
  itemSubtotalLak: kip,
  discountLak: kip.optional(),
  pendingCount: kip,
  ...balances,
  bills: z
    .array(
      z.strictObject({
        billId: id,
        position: positive,
        subtotalLak: kip,
        grossLak: kip.optional(),
        discountLak: kip.optional(),
        ...balances,
        originalCashLak: kip.optional(),
        originalTransferLak: kip.optional(),
      }),
    )
    .min(1),
});
// Optional projection for the till. The original settlement response stays unchanged.
export const settlementWithPortions = settlement.extend({
  bills: z.array(settlement.shape.bills.element.extend({ unitIds: z.array(id).min(1) })).min(1),
});
export type SettlementWithPortions = z.infer<typeof settlementWithPortions>;
export const paymentQuote = z.strictObject({
  ...identity,
  billId: id,
  appliedLak: positive,
  appliedCashLak: kip,
  transferLak: kip,
  tenderedLak: kip,
  changeLak: kip,
  remainingLak: kip,
  settled: z.boolean(),
  ticketDueLak: kip,
});
export const paymentRecorded = paymentQuote.extend({ entryId: id });
export const refundRecorded = z.strictObject({
  ...identity,
  status: z.literal('CLOSED'),
  entryId: id,
  billId: id,
  cashLak: kip,
  transferLak: kip,
  amountLak: positive,
  postingBusinessDayId: z.string().min(1).max(80),
  billDueLak: z.literal(0),
  ticketDueLak: z.literal(0),
});
export const ticketClosed = z.strictObject({
  ...identity,
  status: z.literal('CLOSED'),
  totalLak: kip,
  acknowledgedPending: kip,
});
export const historyQuery = z.strictObject({
  beforeVersion: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const paymentHistory = z.strictObject({
  ticketId: id,
  entries: z
    .array(
      z.strictObject({
        entryId: id,
        version: positive,
        billId: id,
        kind: z.enum(['PAYMENT', 'REFUND']),
        cashLak: kip,
        transferLak: kip,
        tenderedLak: kip,
        changeLak: kip,
        paymentId: id.nullable(),
        reason: z.string().nullable(),
        refundableCashLak: kip,
        refundableTransferLak: kip,
        actorId: z.string(),
        createdAt: z.iso.datetime(),
      }),
    )
    .max(50),
  nextBeforeVersion: positive.nullable(),
});
export type PaymentInput = z.infer<typeof paymentInput>;
export type RefundInput = z.infer<typeof refundInput>;
export type CloseTicketInput = z.infer<typeof closeTicketInput>;
export type Settlement = z.infer<typeof settlement>;
export type HistoryQuery = z.infer<typeof historyQuery>;
