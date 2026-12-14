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
export const ticketQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: z.coerce.number().int().nonnegative().default(0),
  search: z.string().trim().refine(value => [...value].length <= 80 && !/\p{Cc}/u.test(value)).default(''),
  status: z.enum(['OPEN', 'BILL_REQUESTED', 'CHECKOUT', 'READY']).optional(),
});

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
export const ticketDetail = summary.extend({
  mergedInto: identifier.nullable(),
  portions: z.array(z.object({
    batchId: identifier, submittedAt: z.iso.datetime(), itemId: identifier, productId: identifier,
    name: z.string(), names: z.record(z.string(), z.string()), quantity: z.number().int().positive(),
    categoryId: identifier.nullable(), categoryName: z.string().nullable(), unitPriceLak: wholeKip, note: z.string(),
    unitId: identifier, ordinal: z.number().int().positive(), stationId: identifier,
    destinationStationId: identifier, destinationStationName: z.string(),
    status: z.enum(['PENDING', 'PREPARING', 'READY', 'CANCELLED']), version,
  })),
});
export const billRequested = z.object({
  id: identifier, position: ticketPosition, status: z.literal('BILL_REQUESTED'), version,
});
