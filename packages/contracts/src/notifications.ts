import { z } from 'zod';

const sequence = z.number().int().nonnegative();
const version = z.number().int().positive();
const stamp = z.iso.datetime();
const id = z.uuid();
const key = z.string().min(1).max(80);
const cursor = z
  .string()
  .regex(/^(0|[1-9]\d{0,15})$/)
  .transform(Number)
  .pipe(sequence);
const limit = cursor.pipe(z.number().int().min(1).max(100));
export const inboxQuery = z.strictObject({
  before: cursor.optional(),
  unread: z.enum(['0', '1']).optional(),
  limit: limit.optional(),
});
export const replayQuery = z.strictObject({ after: cursor.optional(), limit: limit.optional() });
export const noticeKind = z.enum([
  'order.submitted',
  'production.ready',
  'ticket.bill_requested',
  'production.rerouted',
]);
const notice = z.strictObject({ id, sequence, type: noticeKind, occurredAt: stamp, readAt: stamp.nullable() });
export const inboxPage = z.strictObject({
  notifications: z.array(notice).max(100),
  unreadCount: sequence,
  nextCursor: sequence.nullable(),
});
export const noticeDetail = notice.extend({
  tickets: z.array(
    z.strictObject({
      ticketId: id.nullable(),
      ticketNo: version,
      position: z.string(),
      stationNames: z.array(z.string()),
    }),
  ),
});
export const noticeRead = z.strictObject({ id, readAt: stamp });
export const syncSnapshot = z.strictObject({
  watermark: sequence,
  unreadCount: sequence,
  ticketsTruncated: z.boolean(),
  unitsTruncated: z.boolean(),
  tickets: z
    .array(
      z.strictObject({
        id,
        ticketNo: version,
        position: z.string(),
        status: z.enum(['OPEN', 'BILL_REQUESTED', 'CHECKOUT']),
        version,
      }),
    )
    .max(50),
  units: z
    .array(
      z.strictObject({
        id,
        stationId: key,
        ticketId: id,
        position: z.string(),
        status: z.enum(['PENDING', 'PREPARING']),
        version,
      }),
    )
    .max(50),
});
const event = z.strictObject({
  eventId: id,
  sequence: version,
  locationId: key,
  schemaVersion: z.literal(1),
  occurredAt: stamp,
  type: z.enum([
    ...noticeKind.options,
    'business_day.opened',
    'ticket.created',
    'ticket.checkout_locked',
    'bill.split',
    'bill.discounted',
    'ticket.reopened',
    'payment.recorded',
    'payment.refunded',
    'ticket.closed',
    'ticket.moved',
    'ticket.merged',
    'order.item_voided',
    'production.started',
    'product.updated',
  ]),
});
export const replayFrame = z.strictObject({
  events: z.array(event).max(100),
  nextCursor: sequence,
  watermark: sequence,
  hasMore: z.boolean(),
  resyncRequired: z.boolean(),
});
export const socketGrant = z.strictObject({
  protocol: z.literal('kanghan.realtime.v1'),
  grant: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: version,
});
export const deviceInput = z.strictObject({
  installationId: id,
  platform: z.enum(['ios', 'android']),
  locale: z.enum(['lo', 'th', 'en']),
  token: z.string().regex(/^(?:ExpoPushToken|ExponentPushToken)\[[a-zA-Z0-9_-]{16,200}\]$/),
});
export const deviceSaved = z.strictObject({ id, version });
export const deviceRevoked = z.strictObject({ id, revoked: z.literal(true) });
export type ReplayFrame = z.infer<typeof replayFrame>;
export type ReplayEvent = z.infer<typeof event>;
