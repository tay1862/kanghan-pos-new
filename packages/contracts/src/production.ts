import { z } from 'zod';

const stationId = z.string().min(1).max(80).refine(value => !/[\p{Cc}/]/u.test(value) && value.trim() === value);
const version = z.number().int().positive();
const expectedVersion = version.max(Number.MAX_SAFE_INTEGER - 1);
const unitId = z.uuid();
const stamp = z.iso.datetime({ precision: 3 });
const phase = z.enum(['PENDING', 'PREPARING', 'READY', 'CANCELLED']);
const action = z.enum(['START', 'READY']);
const target = z.strictObject({ id: unitId, expectedVersion });
const targets = z.array(target).min(1).max(25)
  .refine(rows => new Set(rows.map(row => row.id)).size === rows.length)
  .describe('One to 25 distinct portions with their exact current versions.');
const reason = z.string().trim().min(1).refine(value =>
  [...value].length <= 250 && !/\p{Cc}/u.test(value) && /[^\p{Z}\p{Cf}]/u.test(value))
  .meta({ maxLength: 250, description: 'A specific reason, up to 250 Unicode code points without control characters.' });

export const transitionInput = z.strictObject({ expectedVersion });
export const bulkTransitionInput = z.strictObject({ action, units: targets });
export const voidInput = z.strictObject({ units: targets, reason });
export const ownerVoidInput = voidInput.extend({ ticketId: z.uuid(), expectedTicketVersion: expectedVersion });
export const rerouteInput = z.strictObject({ targetStation: stationId, reason, expectedVersion });

const pageCursor = z.string().max(61).refine(value => {
  if (unitId.safeParse(value).success) return true;
  const parts = value.split('|');
  return parts.length === 2 && stamp.safeParse(parts[0]).success && unitId.safeParse(parts[1]).success;
}).describe('Use nextCursor from the previous page with the same filters.');
export const stationQuery = z.strictObject({
  status: phase.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
  search: z.string().trim().max(80).refine(value => !/\p{Cc}/u.test(value)).default(''),
  after: pageCursor.optional(),
  window: z.enum(['all', '24h', '7d']).default('all'),
});
const station = z.strictObject({ id: stationId, name: z.string() });
const unit = z.strictObject({ id: unitId, stationId, status: phase, version });
export const stationQueue = z.strictObject({
  station, asOf: z.number().int().nonnegative(),
  counts: z.strictObject({ pending: z.number().int().nonnegative(), preparing: z.number().int().nonnegative() }),
  units: z.array(unit.omit({ stationId: true }).extend({
    ordinal: version, itemId: z.uuid(), batchId: z.uuid(), name: z.string(), note: z.string(),
    ticketId: z.uuid(), ticketNo: version, position: z.string(),
    submittedAt: stamp, startedAt: stamp.nullable(), finishedAt: stamp.nullable(),
  })).max(100),
  nextCursor: pageCursor.nullable(),
});

export const routeOptions = z.strictObject({ id: unitId, version, stationId, stations: z.array(station) });
export const reroutedUnit = unit.extend({ status: z.literal('PENDING'), fromStationId: stationId });
export const transitionedUnit = unit.extend({ status: z.enum(['PREPARING', 'READY']) });
// Older bulk and void receipts did not include stationId or the ticket totals.
const receiptUnit = unit.extend({ stationId: stationId.optional() });
export const bulkTransitioned = z.strictObject({
  units: z.array(receiptUnit.extend({ status: z.enum(['PREPARING', 'READY']) })).min(1).max(25),
});
export const voidedUnits = z.strictObject({
  itemId: z.uuid(), ticketId: z.uuid(), ticketVersion: version.optional(),
  units: z.array(receiptUnit.extend({ status: z.literal('CANCELLED') })).min(1).max(25),
  voidedLak: z.number().int().nonnegative().optional(), itemSubtotalLak: z.number().int().nonnegative().optional(),
});
export const unitHistory = z.strictObject({
  unit, events: z.array(z.strictObject({
    version, actorId: z.string(), priorStatus: phase, nextStatus: phase, createdAt: stamp,
    kind: z.enum(['START', 'READY', 'VOID', 'OWNER_VOID', 'REROUTE']).nullable(),
    fromStationId: stationId.nullable(), toStationId: stationId.nullable(), reason: z.string().nullable(),
  })),
});
export type ProductionTarget = z.infer<typeof target>;
export type ProductionAction = z.infer<typeof action>;
export type ProductionPhase = z.infer<typeof phase>;
export type VoidRequest = z.infer<typeof voidInput> | z.infer<typeof ownerVoidInput>;
