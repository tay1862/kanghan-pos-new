import { z } from 'zod';

const fields = {
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(1).max(250).refine((value) => !/\p{Cc}/u.test(value), 'Single-line reason required'),
};
// Basis points (12.5% = 1250) avoid floating-point financial input.
export const discountInput = z.discriminatedUnion('mode', [
  z.strictObject({ ...fields, mode: z.literal('FIXED'), amountLak: z.number().int().nonnegative() }),
  z.strictObject({ ...fields, mode: z.literal('PERCENT'), basisPoints: z.number().int().min(0).max(10000) }),
]);
export type DiscountInput = z.infer<typeof discountInput>;
