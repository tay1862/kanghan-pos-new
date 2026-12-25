import { z } from 'zod';

const uuid = z.uuid();
const positive = z.number().int().positive();
const kip = z.number().int().nonnegative();
export const checkoutInput = z.strictObject({ expectedVersion: positive });
export const splitInput = checkoutInput.extend({
  billId: uuid,
  groups: z.array(z.array(uuid).min(1)).min(2).max(999),
});
export type SplitInput = z.infer<typeof splitInput>;

const group = z.strictObject({
  position: positive,
  unitIds: z.array(uuid).min(1),
  subtotalLak: kip,
  grossLak: kip.optional(),
  discountLak: kip.optional(),
});
export const splitPreview = z.strictObject({
  ticketId: uuid,
  version: positive,
  billId: uuid,
  itemSubtotalLak: kip,
  discountLak: kip.optional(),
  groups: z.array(group).min(2),
});
export const billSummary = z.strictObject({
  ticketId: uuid,
  version: positive,
  status: z.enum(['OPEN', 'BILL_REQUESTED', 'CHECKOUT']),
  parentBillId: uuid.nullable(),
  itemSubtotalLak: kip,
  discountLak: kip.optional(),
  bills: z.array(group.extend({ billId: uuid })).min(1),
});
export type BillSummary = z.infer<typeof billSummary>;
