import { modifierSelection } from './modifiers.ts';
import { z } from 'zod';

const count = z.number().int().min(1).max(30);
const version = z.number().int().positive();
const line = z.strictObject({
  productId: z.string().min(1).max(80),
  quantity: count,
  note: z.string().trim().max(250).default(''),
  modifiers: modifierSelection.optional(),
});

export const submitOrderInput = z.strictObject({
  catalogVersion: version,
  items: z.array(line).min(1).max(12).refine(items => items.reduce((sum, item) => sum + item.quantity, 0) <= 30)
    .describe('Up to 12 lines and 30 portions in the batch. Preserve separate lines for different notes.'),
  expectedVersion: version.optional().describe('Observed ticket version. Independent appends may share an earlier version.'),
  queued: z.literal(true).optional().describe('A reviewed offline order. Requires the exact expectedVersion at commit.'),
}).refine(order => !order.queued || order.expectedVersion !== undefined);

const submittedItem = z.strictObject({
  id: z.uuid(),
  quantity: count,
  stationId: z.string().min(1).max(80),
  unitIds: z.array(z.uuid()).min(1).max(30),
}).refine(item => item.unitIds.length === item.quantity);

export const orderSubmitted = z.strictObject({
  ticketId: z.uuid(),
  batchId: z.uuid(),
  ticketVersion: version,
  totalLak: z.number().int().nonnegative(),
  items: z.array(submittedItem).min(1).max(12),
}).refine(batch => {
  const units = batch.items.flatMap(item => item.unitIds);
  return units.length <= 30 && units.length === new Set(units).size
    && new Set(batch.items.map(item => item.id)).size === batch.items.length;
});

export type SubmitOrder = z.infer<typeof submitOrderInput>;
