import { modifierSnapshot } from './modifiers.ts';
import { z } from 'zod';

const wholeKip = z.number().int().nonnegative();
const version = z.number().int().positive();
const identifier = z.string().min(1).max(80);
const status = z.enum(['OPEN', 'BILL_REQUESTED', 'CHECKOUT', 'CLOSED', 'MERGED', 'CANCELLED']);
const guestCount = z.number().int().min(1).max(999);
const label = z.string().trim().min(1)
  .refine(value => [...value].length <= 80 && !/\p{Cc}/u.test(value))
  .meta({ maxLength: 80, description: 'Trimmed text, up to 80 Unicode code points without control characters.' });

export const ticketPosition = label;
export const openDayInput = z.strictObject({ openingFloatLak: wholeKip });
export const createTicketInput = z.strictObject({
  clientTicketId: z.uuid(),
  position: ticketPosition,
  guestCount: guestCount.optional(),
  guestName: label.optional(),
  note: z.string().trim().max(250).optional(),
  confirmDuplicate: z.boolean().optional(),
  businessDayId: identifier.optional(),
});
export const requestBillInput = z.strictObject({ expectedVersion: version });
// Keep the existing field order for commands saved before confirmDuplicate was available.
export const moveTicketInput = requestBillInput.extend({
  position: ticketPosition,
  confirmDuplicate: z.boolean().optional(),
});
export const mergeTicketsInput = z.strictObject({
  sourceId: z.uuid(), targetId: z.uuid(), sourceVersion: version, targetVersion: version,
}).refine(data => data.sourceId !== data.targetId, { message: 'Choose two distinct tickets.' });
export type MergeTicketsInput = z.infer<typeof mergeTicketsInput>;

export const ticketMoved = z.strictObject({
  id: z.uuid(), position: ticketPosition, status: z.enum(['OPEN', 'BILL_REQUESTED']), version,
});
export const ticketsMerged = z.strictObject({
  sourceId: z.uuid(), targetId: z.uuid(), targetVersion: version,
  // Receipts issued before T12 contain only the three fields above.
  sourceVersion: version.optional(), targetTicketNo: version.optional(),
  itemSubtotalLak: wholeKip.optional(), portionCount: z.number().int().nonnegative().optional(),
});
export const ticketQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: z.coerce.number().int().nonnegative().default(0),
  search: z.string().trim().refine(value => [...value].length <= 80 && !/\p{Cc}/u.test(value)).default(''),
  status: z.enum(['OPEN', 'BILL_REQUESTED', 'CHECKOUT', 'READY', 'CLOSED']).optional(),
  date: z.iso.date().optional(),
}).refine(q => !q.date || q.status === 'CLOSED', { message: 'A business date is available only for closed-ticket history.' });

const day = z.object({ id: identifier, date: z.iso.date(), status: z.literal('OPEN') });
export const openedDay = day.extend({ openingFloatLak: wholeKip });
export const ticketCreated = z.object({
  id: identifier,
  ticketNo: z.number().int().positive(),
  position: ticketPosition,
  status,
  version,
  guestCount: guestCount.nullable(),
  note: z.string(),
  businessDayId: identifier,
  guestName: z.string().nullable().optional(),
  createdAt: z.iso.datetime().optional(),
});
const summary = ticketCreated.extend({
  guestName: z.string().nullable(),
  businessDate: z.iso.date().optional(),
  createdAt: z.iso.datetime(),
  itemSubtotalLak: wholeKip,
  samePositionCount: z.number().int().nonnegative(),
  portionCount: z.number().int().nonnegative(),
  readyCount: z.number().int().nonnegative(),
});
export const ticketList = z.object({
  businessDay: day.extend({ openedAt: z.iso.datetime() }).nullable(),
  tickets: z.array(summary),
  nextCursor: z.number().int().positive().nullable(),
});
// Original settled sale receipt; later refund totals never change this document.
export const originalSaleReceipt = z.object({
  receiptId: z.uuid(), ticketId: identifier, ticketNo: version, position: ticketPosition,
  locationName: z.string(), businessDate: z.iso.date(), issuedAt: z.iso.datetime(),
  grossLak: wholeKip, discountLak: wholeKip, totalLak: wholeKip,
  cashLak: wholeKip, transferLak: wholeKip, tenderedLak: wholeKip,
  changeLak: wholeKip, priorRefundLak: wholeKip,
  lines: z.array(z.object({
    name: z.string(), names: z.record(z.string(), z.string()),
    quantity: z.number().int().positive(), unitPriceLak: wholeKip,
    modifiers: z.array(z.object({
      groupId: identifier, groupName: z.string(), optionId: identifier,
      optionName: z.string(), priceLak: wholeKip,
    })).default([]),
  })).min(1),
}).refine(r => {
  // BigInt avoids unsafe floating-point sums when guarding large integer kip values.
  const sum = r.lines.reduce((n, row) => n + BigInt(row.quantity) * BigInt(row.unitPriceLak), 0n);
  return sum === BigInt(r.grossLak) &&
    BigInt(r.grossLak) - BigInt(r.discountLak) === BigInt(r.totalLak) &&
    BigInt(r.cashLak) + BigInt(r.transferLak) - BigInt(r.priorRefundLak) === BigInt(r.totalLak) &&
    BigInt(r.tenderedLak) - BigInt(r.cashLak) === BigInt(r.changeLak);
}, { message: 'Receipt sums do not reconcile.' });
export type OriginalSaleReceipt = z.infer<typeof originalSaleReceipt>;
export const originalBillReceipt = originalSaleReceipt.safeExtend({ billId: identifier, billPosition: version });
export type OriginalBillReceipt = z.infer<typeof originalBillReceipt>;
export const refundCreditReceipt = z.object({
  receiptId: z.uuid(), originalReceiptId: z.uuid(), billId: identifier, billPosition: version,
  ticketId: identifier, ticketNo: version, position: ticketPosition, locationName: z.string(),
  businessDate: z.iso.date(), originalBusinessDate: z.iso.date(), issuedAt: z.iso.datetime(),
  cashLak: wholeKip, transferLak: wholeKip, totalLak: wholeKip, reason: z.string().min(1).max(250),
}).refine(r => r.totalLak > 0 && BigInt(r.totalLak) === BigInt(r.cashLak) + BigInt(r.transferLak));
export type RefundCreditReceipt = z.infer<typeof refundCreditReceipt>;
export const receiptCopyInput = z.strictObject({ receiptId: z.uuid() });
export const receiptCopyRecorded = receiptCopyInput.extend({
  jobId: z.uuid(), outcome: z.literal('UNKNOWN'), requestedAt: z.iso.datetime(),
});
export const ticketDetail = summary.extend({
  originalReceipt: originalSaleReceipt.optional(),
  billReceipts: z.array(originalBillReceipt).optional(),
  creditReceipts: z.array(refundCreditReceipt).optional(),
  mergedInto: identifier.nullable(),
  mergeTarget: z.object({ ticketId: identifier, ticketNo: version, position: ticketPosition }).optional(),
  moveHistory: z.array(z.object({
    from: ticketPosition, to: ticketPosition, actorId: identifier, movedAt: z.iso.datetime(),
  })).optional(),
  portions: z.array(z.object({
    originalTicketId: identifier,
    batchId: identifier, submittedAt: z.iso.datetime(), itemId: identifier, productId: identifier,
    name: z.string(), names: z.record(z.string(), z.string()), quantity: z.number().int().positive(),
    categoryId: identifier.nullable(), categoryName: z.string().nullable(), unitPriceLak: wholeKip, note: z.string(), modifiers: modifierSnapshot.optional(),
    unitId: identifier, ordinal: z.number().int().positive(), batchOrdinal: z.number().int().positive().optional(), stationId: identifier,
    destinationStationId: identifier, destinationStationName: z.string(),
    status: z.enum(['PENDING', 'PREPARING', 'READY', 'CANCELLED']), version,
  })),
});
export const billRequested = z.object({
  id: identifier, position: ticketPosition, status: z.literal('BILL_REQUESTED'), version,
});
