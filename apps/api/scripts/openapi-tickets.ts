import {
  billRequested, createTicketInput, mergeTicketsInput, moveTicketInput, openedDay, openDayInput, orderSubmitted,
  requestBillInput, submitOrderInput, ticketCreated, ticketDetail, ticketList, ticketMoved, ticketQuery, ticketsMerged,
} from '@kanghan/contracts';
import { z } from 'zod';

const day = { id: '50000000-0000-4000-8000-000000000001', date: '2026-12-14', status: 'OPEN' };
const ticket = {
  id: '50000000-0000-4000-8000-000000000002', ticketNo: 42, position: 'ລິມສະ 12', guestCount: 3,
  guestName: 'ກຸ່ມ A', note: '', status: 'OPEN', version: 1, businessDayId: day.id, createdAt: '2026-12-14T04:30:00.000Z',
};
const card = { ...ticket, itemSubtotalLak: 0, samePositionCount: 1, portionCount: 0, readyCount: 0 };
const target = { ticketId: '50000000-0000-4000-8000-000000000005', ticketNo: 43 };
const requestId = '50000000-0000-4000-8000-000000000003';
const location = { name: 'X-Location-Id', in: 'header', required: true, schema: { type: 'string', maxLength: 80 }, example: 'restaurant' };
const ticketId = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' }, example: ticket.id };
const mutationHeaders = [
  location,
  { name: 'Origin', in: 'header', required: true, schema: { type: 'string', format: 'uri' }, description: 'Configured auth origin.' },
  { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', format: 'uuid' },
    description: 'Reuse the same UUID only for an identical retry by the same account in this location.' },
];

function content(schema: z.ZodType, data: unknown) {
  return { 'application/json': { schema: z.toJSONSchema(schema), example: schema.parse(data) } };
}

function body(schema: z.ZodType, example: unknown) {
  schema.parse(example);
  return { required: true, content: { 'application/json': { schema: z.toJSONSchema(schema, { io: 'input' }), example } } };
}

function success(description: string, schema: z.ZodType, data: unknown) {
  return { description, content: content(z.object({ requestId: z.uuid(), data: schema }), { requestId, data }) };
}

function failure(description: string, code: string, details?: { ticketId: string; ticketNo: number } | { itemIndex: number }) {
  const error = z.object({
    code: z.string(),
    details: z.union([
      z.object({ ticketId: z.string(), ticketNo: z.number().int().positive() }),
      z.object({ itemIndex: z.number().int().nonnegative().describe('Zero-based index in the submitted items.') }),
    ]).optional(),
  });
  return { description, content: content(z.object({ requestId: z.uuid(), error }), { requestId, error: { code, details } }) };
}

const responses = {
  InvalidInput: failure('Check the input, location header and mutation key.', 'INVALID_INPUT'),
  Unauthenticated: failure('Sign in to continue.', 'UNAUTHENTICATED'),
  Forbidden: failure('Role, membership or origin denied.', 'FORBIDDEN'),
  NotFound: failure('The ticket is unavailable in the selected location.', 'NOT_FOUND'),
  Unavailable: failure('A dependency is unavailable. Check the command receipt before retrying.', 'DEPENDENCY_UNAVAILABLE'),
  TooLarge: {
    description: 'The request body exceeds 65,536 bytes.',
    content: content(z.object({ error: z.object({ code: z.literal('BODY_TOO_LARGE') }) }), { error: { code: 'BODY_TOO_LARGE' } }),
  },
};
const reference = (key: keyof typeof responses) => ({ $ref: `#/components/responses/${key}` });
const common = {
  400: reference('InvalidInput'), 401: reference('Unauthenticated'),
  403: reference('Forbidden'), 503: reference('Unavailable'),
};
const writeErrors = { ...common, 413: reference('TooLarge') };
const api = {
  openapi: '3.1.0',
  info: { title: 'Kanghan POS · Tickets and orders', version: '1.0.0' },
  servers: [{ url: '/api/v1' }],
  security: [{ session: [] }],
  components: { securitySchemes: { session: {
    type: 'apiKey', in: 'cookie', name: 'better-auth.session_token',
    description: 'Local username session. The HTTPS deployment uses the secure cookie prefix.',
  } }, responses },
  paths: {
    '/business-days/open': {
      post: {
        operationId: 'openDay', summary: 'Owner opens a business day', parameters: mutationHeaders,
        requestBody: body(openDayInput, { openingFloatLak: 100000 }),
        responses: { ...writeErrors, 201: success('Day opened.', openedDay, { ...day, openingFloatLak: 100000 }),
          409: failure('Day already opened or command changed.', 'BUSINESS_DAY_CONFLICT') },
      },
    },
    '/tickets': {
      get: {
        operationId: 'listTickets', summary: 'List active tickets by position, number or status',
        parameters: [location, ...Object.entries(ticketQuery.shape).map(([name, schema]) => ({
          name, in: 'query', required: false, schema: z.toJSONSchema(schema),
        }))],
        responses: { ...common, 200: success('Page of tickets.', ticketList,
          { businessDay: { ...day, openedAt: '2026-12-14T03:00:00.000Z' }, tickets: [card], nextCursor: null }) },
      },
      post: {
        operationId: 'createTicket', summary: 'Create a group at a free-text position', parameters: mutationHeaders,
        requestBody: body(createTicketInput, {
          clientTicketId: ticket.id, businessDayId: day.id, position: ticket.position, guestCount: ticket.guestCount, guestName: ticket.guestName,
        }),
        responses: {
          ...writeErrors, 201: success('Ticket and display number committed.', ticketCreated, ticket),
          409: failure('DUPLICATE_POSITION, DAY_CLOSED, TICKET_CONFLICT or IDEMPOTENCY_MISMATCH.',
            'DUPLICATE_POSITION', { ticketId: '50000000-0000-4000-8000-000000000004', ticketNo: 41 }),
        },
      },
    },
    '/tickets/{id}': {
      get: {
        operationId: 'readTicket', summary: 'Read the batch timeline and active item subtotal in LAK',
        parameters: [location, ticketId],
        responses: {
          ...common, 404: reference('NotFound'),
          200: success('Portions retain their original ticket. Move history is in commit order. A merged source links to the final destination.', ticketDetail,
            { ...card, status: 'MERGED', version: 3, mergedInto: target.ticketId, mergeTarget: { ...target, position: 'ສາລາ 7' },
              moveHistory: [{ from: 'ສວນ 5', to: card.position, actorId: 'staff-a', movedAt: '2026-12-14T04:45:00.000Z' }], portions: [] }),
        },
      },
    },
    '/tickets/{id}/move': {
      post: {
        operationId: 'moveTicket', summary: 'Owner or Staff changes the position of one active ticket',
        description: 'Use the exact current version. A duplicate position requires explicit confirmation with confirmDuplicate and a new key. Groups remain separate. A pending bill request is preserved.',
        parameters: [...mutationHeaders, ticketId],
        requestBody: body(moveTicketInput, { expectedVersion: 1, position: 'ສາລາ 7' }),
        responses: {
          ...writeErrors, 404: reference('NotFound'),
          200: success('Position and history committed.', ticketMoved,
            { id: ticket.id, position: 'ສາລາ 7', status: 'OPEN', version: 2 }),
          409: failure('DUPLICATE_POSITION, TICKET_CONFLICT, TICKET_LOCKED, BILL_PROTECTED, DAY_CLOSED, TICKET_MERGED or IDEMPOTENCY_MISMATCH.',
            'DUPLICATE_POSITION', target),
          422: failure('The trimmed position is already assigned to this ticket.', 'POSITION_UNCHANGED'),
        },
      },
    },
    '/tickets/merge': {
      post: {
        operationId: 'mergeTickets', summary: 'Owner or Staff combines two eligible groups into the selected target',
        description: 'Submit both current versions in the same location and open day. Checkout, paid and split history block the operation. The target keeps its position and returns to OPEN. A merged ticket must be reviewed at the returned destination before a new command.',
        parameters: mutationHeaders,
        requestBody: body(mergeTicketsInput, { sourceId: ticket.id, targetId: target.ticketId, sourceVersion: 3, targetVersion: 2 }),
        responses: {
          ...writeErrors, 404: reference('NotFound'),
          200: success('Merged ticket IDs, new versions, active portions and item subtotal in LAK.', ticketsMerged,
            { sourceId: ticket.id, targetId: target.ticketId, sourceVersion: 4, targetVersion: 3, targetTicketNo: target.ticketNo,
              portionCount: 3, itemSubtotalLak: 145000 }),
          409: failure('TICKET_CONFLICT, TICKET_LOCKED, BILL_PROTECTED, ALLOCATION_CONFLICT, DAY_CLOSED, TICKET_MERGED or IDEMPOTENCY_MISMATCH.',
            'TICKET_MERGED', target),
          422: failure('The combined subtotal exceeds the safe integer LAK limit.', 'INVALID_TOTAL'),
        },
      },
    },
    '/tickets/{id}/orders': {
      post: {
        operationId: 'submitOrder', summary: 'Owner or Staff appends a batch to an active ticket',
        description: 'Use the current catalogVersion. Independent appends can share an earlier expectedVersion. The server rechecks membership, open day, eligible ticket state and catalog at commit. It determines each price and station. Retry a lost response with the same key and body. A changed draft requires review and a new key.',
        parameters: [...mutationHeaders, ticketId],
        requestBody: body(submitOrderInput, {
          catalogVersion: 12, expectedVersion: 1,
          items: [
            { productId: 'fish', quantity: 1, note: 'ບໍ່ເຜັດ' },
            { productId: 'beer', quantity: 2 },
            { productId: 'coffee', quantity: 1, note: 'ຫວານໜ້ອຍ' },
          ],
        }),
        responses: {
          ...writeErrors, 404: reference('NotFound'),
          201: success('Committed batch, ticket version after append and batch subtotal in LAK.', orderSubmitted, {
            ticketId: ticket.id, batchId: '51000000-0000-4000-8000-000000000001', ticketVersion: 2, totalLak: 180000,
            items: [
              { id: '52000000-0000-4000-8000-000000000001', quantity: 1, stationId: 'kitchen',
                unitIds: ['53000000-0000-4000-8000-000000000001'] },
              { id: '52000000-0000-4000-8000-000000000002', quantity: 2, stationId: 'bar',
                unitIds: ['53000000-0000-4000-8000-000000000002', '53000000-0000-4000-8000-000000000003'] },
              { id: '52000000-0000-4000-8000-000000000003', quantity: 1, stationId: 'cafe',
                unitIds: ['53000000-0000-4000-8000-000000000004'] },
            ],
          }),
          409: failure('PRICE_CHANGED, TICKET_CONFLICT, TICKET_MERGED, DAY_CLOSED or IDEMPOTENCY_MISMATCH.', 'PRICE_CHANGED'),
          422: failure('PRODUCT_UNAVAILABLE, ROUTE_UNAVAILABLE or INVALID_TOTAL. The whole batch was rejected.',
            'PRODUCT_UNAVAILABLE', { itemIndex: 1 }),
        },
      },
    },
    '/tickets/{id}/request-bill': {
      post: {
        operationId: 'requestBill', summary: 'Owner or Staff requests the bill for an open ticket',
        description: 'Records one Owner event. A new order returns the ticket to OPEN.',
        parameters: [...mutationHeaders, ticketId],
        requestBody: body(requestBillInput, { expectedVersion: 1 }),
        responses: {
          ...writeErrors, 404: reference('NotFound'),
          200: success('Bill requested.', billRequested, { id: ticket.id, position: ticket.position, status: 'BILL_REQUESTED', version: 2 }),
          409: failure('Ticket version or state changed, the day closed or the key was reused for a different command.', 'TICKET_CONFLICT'),
        },
      },
    },
  },
};

console.log(JSON.stringify(api, null, 2));
