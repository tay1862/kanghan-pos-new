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
  expectedCashLak: kip,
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
  reason: reason.optional(),
});

export const closedDay = z.strictObject({
  ...totals,
  closedAt: z.iso.datetime(),
  countedCashLak: kip,
  varianceLak: z.number().int(),
  cancelledTickets: kip,
  reason: reason.optional(),
});

export const dayBook = z.strictObject({
  today: z.iso.date(),
  current: dayReview.nullable(),
  recent: z.array(closedDay).max(7),
});

export type DayBook = z.infer<typeof dayBook>;
export type ClosedDay = z.infer<typeof closedDay>;
