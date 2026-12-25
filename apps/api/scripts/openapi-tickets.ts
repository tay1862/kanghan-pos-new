import {
  productionStations, availabilityInput, availabilityQuery, availabilityPage, availabilityChanged,
  adminAck, adminChange, adminPage, adminQuery, adminReceipt,
  catalogQuery, menuPage, mobileAck, mobileSignIn, mobileIdentity, venueRole, signedSession,
  closeDayInput, closedDay, dayBook, salesReport, salesReportDimension,
  closeTicketInput, paymentHistory, paymentInput, paymentQuote, paymentRecorded, refundInput, refundRecorded, settlement, settlementWithPortions, ticketClosed,
  billSummary, checkoutInput, discountInput, splitInput, splitPreview,
  deviceInput, deviceRevoked, deviceSaved, inboxPage, inboxQuery, noticeDetail, noticeRead,
  replayFrame, replayQuery, socketGrant, syncSnapshot,
  billRequested, createTicketInput, mergeTicketsInput, moveTicketInput, openedDay, openDayInput, orderSubmitted,
  bulkTransitioned, bulkTransitionInput, ownerVoidInput, reroutedUnit, rerouteInput, routeOptions, stationQuery, stationQueue,
  transitionedUnit, transitionInput, unitHistory, voidedUnits, voidInput,
  requestBillInput, submitOrderInput, ticketCreated, ticketDetail, ticketList, ticketMoved, ticketQuery, ticketsMerged, receiptCopyInput, receiptCopyRecorded,
} from '@kanghan/contracts';
import { z } from 'zod';

const day = { id: '50000000-0000-4000-8000-000000000001', date: '2026-12-14', status: 'OPEN' };
const dayTotals = {
  id: day.id, date: day.date, openingFloatLak: 100000, cashPaidLak: 50000, cashRefundedLak: 0,
  transferPaidLak: 25000, transferRefundedLak: 0, expectedCashLak: 150000, closedTickets: 2,
};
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

function failure(description: string, code: string, details?: { ticketId: string; ticketNo: number } | { itemIndex: number } | {pendingCount:number;pendingConfirmation:string}) {
  const error = z.object({
    code: z.string(),
    details: z.union([
      z.object({ ticketId: z.string(), ticketNo: z.number().int().positive() }),
      z.object({pendingCount:z.number().int().positive(),pendingConfirmation:z.string().regex(/^[a-f0-9]{64}$/)}),
      z.object({ itemIndex: z.number().int().nonnegative().describe('Zero-based index in the submitted items.') }),
    ]).optional(),
  });
  return { description, content: content(z.object({ requestId: z.uuid(), error }), { requestId, error: { code, details } }) };
}

const responses = {
  InvalidInput: failure('Check the input, location header and mutation key.', 'INVALID_INPUT'),
  Unauthenticated: failure('Sign in to continue.', 'UNAUTHENTICATED'),
  Forbidden: failure('Role, membership or origin denied.', 'FORBIDDEN'),
  NotFound: failure('The requested resource is unavailable in the selected location.', 'NOT_FOUND'),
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
const portion = { id: '53000000-0000-4000-8000-000000000001', stationId: 'kitchen', status: 'PENDING', version: 1 };
const selected = { id: portion.id, expectedVersion: 1 };
const item = '52000000-0000-4000-8000-000000000001';
const unitId = { ...ticketId, example: portion.id };
const itemId = { ...ticketId, example: item };
const unitRead = [location, unitId];
const unitWrite = [...mutationHeaders, unitId];
const productionRead = { ...common, 404: reference('NotFound') };
const productionErrors = {
  ...writeErrors, 404: reference('NotFound'),
  409: failure('STATE_CONFLICT, DAY_CLOSED, ROUTE_UNAVAILABLE or IDEMPOTENCY_MISMATCH.', 'STATE_CONFLICT'),
};
const voidErrors = {
  ...productionErrors,
  409: failure('STATE_CONFLICT, DAY_CLOSED, TICKET_LOCKED, TICKET_CONFLICT, BILL_PROTECTED, ALLOCATION_CONFLICT or IDEMPOTENCY_MISMATCH.',
    'TICKET_CONFLICT'),
};
const preparing = { ...portion, status: 'PREPARING', version: 2 };
const voidResult = {
  ticketId: ticket.id, itemId: item, ticketVersion: 3, voidedLak: 95000, itemSubtotalLak: 85000,
  units: [{ ...portion, status: 'CANCELLED', version: 2 }],
};
const stationParam = { name: 'id', in: 'path', required: true, schema: { type: 'string', maxLength: 80 }, example: 'kitchen' };
const selectedRole = { name: 'X-Kanghan-Role', in: 'header', required: false, schema: z.toJSONSchema(venueRole),
  description: 'Restrict the call to this granted role. Mobile always supplies it.' };
const taskContext = { ticketId: ticket.id, stationId: 'kitchen' };
const productionPaths = {
  '/production/stations': {
    get: {
      operationId: 'productionStations', summary: 'List active stations for this role and location',
      parameters: [location, selectedRole],
      responses: { ...common, 200: success('Assigned stations or all active stations for Owner.', productionStations,
        [{ id: 'kitchen', name: 'ຄົວ' }]) },
    },
  },
  '/stations/{id}/availability': {
    get: {
      operationId: 'stationMenu', summary: 'Search products belonging to this primary station',
      parameters: [location, selectedRole, stationParam, ...Object.entries(availabilityQuery.shape).map(([name, schema]) => ({
        name, in: 'query', required: false, schema: z.toJSONSchema(schema, {io: 'input'}),
      }))],
      responses: { ...productionRead, 200: success('Includes sold out products. No prices or reasons.', availabilityPage, {
        stationId: 'kitchen', catalogVersion: 12, products: [{ id: 'rice', name: 'ເຂົ້າ', names: { en: 'Rice' }, available: true }],
        nextCursor: null,
      }) },
    },
  },
  '/products/{id}/availability': {
    patch: {
      operationId: 'changeAvailability', summary: 'Set availability for new orders at the selected location',
      description: 'Owner or an operator assigned to the active primary station. Supply a reason for both changes. A fallback route grants no control. Retry only with identical body and key.',
      parameters: [...mutationHeaders, selectedRole, { ...stationParam, example: 'rice' }],
      requestBody: body(availabilityInput, { stationId: 'kitchen', expectedCatalogVersion: 12, available: false, reason: 'ເຂົ້າໝົດ' }),
      responses: { ...productionErrors, 409: failure('Refresh the station menu and review the change.', 'AVAILABILITY_CONFLICT'),
        200: success('Availability and audit committed.', availabilityChanged,
          { productId: 'rice', stationId: 'kitchen', available: false, catalogVersion: 13 }) },
    },
  },
  '/stations/{id}/tasks': {
    get: {
      operationId: 'stationQueue', summary: 'Read an assigned station queue or its completion history',
      description: 'Open-day pending and preparing portions are oldest first. Choose READY or CANCELLED for newest first history and optional window. Search position or ticket number. Use the returned cursor with the same query.',
      parameters: [location, selectedRole, stationParam,
        ...Object.entries(stationQuery.shape).map(([name, schema]) => ({
          name, in: 'query', required: false, schema: z.toJSONSchema(schema),
        }))],
      responses: {
        ...productionRead, 200: success('Station totals and filtered tasks without financial fields.', stationQueue, {
          station: { id: 'kitchen', name: 'ຄົວ' }, counts: { pending: 1, preparing: 0 }, nextCursor: null, asOf: Date.parse(ticket.createdAt),
          units: [{ id: portion.id, status: 'PENDING', ordinal: 1, version: 1, itemId: item, name: 'ປາ', note: 'ບໍ່ເຜັດ',
            batchId: '51000000-0000-4000-8000-000000000001', ticketId: ticket.id, ticketNo: 42, position: ticket.position,
            submittedAt: ticket.createdAt, startedAt: null, finishedAt: null }],
        }),
      },
    },
  },
  '/production/units/{id}/start': {
    post: {
      operationId: 'startUnit', summary: 'Start one pending portion as Owner or assigned Production',
      parameters: [...unitWrite, selectedRole], requestBody: body(transitionInput, { context: taskContext, expectedVersion: 1 }),
      responses: { ...productionErrors, 200: success('Preparation started.', transitionedUnit, preparing) },
    },
  },
  '/production/units/{id}/ready': {
    post: {
      operationId: 'readyUnit', summary: 'Mark one preparing portion ready as Owner or assigned Production',
      parameters: [...unitWrite, selectedRole], requestBody: body(transitionInput, { context: taskContext, expectedVersion: 2 }),
      responses: { ...productionErrors, 200: success('Portion ready.', transitionedUnit, { ...portion, status: 'READY', version: 3 }) },
    },
  },
  '/production/units/bulk': {
    post: {
      operationId: 'transitionUnits', summary: 'Start or mark ready up to 25 authorized portions atomically',
      description: 'Mobile binds the reviewed station and ticket via context. Any mismatched or stale portion aborts the whole batch.',
      parameters: [...mutationHeaders, selectedRole], requestBody: body(bulkTransitionInput, { context: taskContext, action: 'START', units: [selected] }),
      responses: { ...productionErrors, 200: success('Every selected portion changed.', bulkTransitioned, { units: [preparing] }) },
    },
  },
  '/production/units/{id}/history': {
    get: {
      operationId: 'unitHistory', summary: 'Owner reads a portion and its immutable history in version order',
      parameters: unitRead, responses: {
        ...productionRead, 200: success('Actor and reason are private. Older events may lack station and kind.', unitHistory, {
          unit: preparing, events: [{ version: 2, kind: 'START', actorId: 'cook-a', priorStatus: 'PENDING', nextStatus: 'PREPARING',
            createdAt: '2026-12-14T04:32:00.000Z', fromStationId: 'kitchen', toStationId: 'kitchen', reason: null }],
        }),
      },
    },
  },
  '/production/units/{id}/reroute-options': {
    get: {
      operationId: 'rerouteOptions', summary: 'Owner reads active configured alternatives for a pending portion',
      parameters: unitRead, responses: {
        ...productionRead, 200: success('The current station is excluded.', routeOptions, {
          id: portion.id, stationId: 'kitchen', version: 1, stations: [{ id: 'bar', name: 'ບາ' }],
        }),
      },
    },
  },
  '/production/units/{id}/reroute': {
    post: {
      operationId: 'rerouteUnit', summary: 'Owner routes a pending portion to another configured station',
      parameters: unitWrite, requestBody: body(rerouteInput, { targetStation: 'bar', expectedVersion: 1, reason: 'ຍ້າຍໄປບາ' }),
      responses: { ...productionErrors, 200: success('The same portion is still pending at its new station.', reroutedUnit,
        { ...portion, fromStationId: 'kitchen', stationId: 'bar', version: 2 }) },
    },
  },
  '/order-items/{id}/void': {
    post: {
      operationId: 'voidPending', summary: 'Staff or Owner cancels pending portions of one unpaid line',
      parameters: [...mutationHeaders, itemId], requestBody: body(voidInput, { units: [selected], reason: 'ລູກຄ້າປ່ຽນເມນູ' }),
      responses: { ...voidErrors, 200: success('The selected charges are inactive.', voidedUnits, voidResult) },
    },
  },
  '/order-items/{id}/owner-void': {
    post: {
      operationId: 'ownerVoid', summary: 'Owner explicitly cancels preparing or ready portions of one unpaid line',
      description: 'Confirm the current ticket ID, its version and the exact version of each portion. Checkout, paid or split history prevents this operation.',
      parameters: [...mutationHeaders, itemId], requestBody: body(ownerVoidInput, {
        ticketId: ticket.id, expectedTicketVersion: 2, units: [{ ...selected, expectedVersion: 2 }], reason: 'ລູກຄ້າຂໍຍົກເລີກ',
      }),
      responses: { ...voidErrors, 200: success('Late cancellation and adjusted subtotal in LAK.', voidedUnits, {
        ...voidResult, units: [{ ...portion, status: 'CANCELLED', version: 3 }],
      }) },
    },
  },
};
const noticeId = '54000000-0000-4000-8000-000000000001';
const deviceId = '55000000-0000-4000-8000-000000000001';
const at = '2026-12-15T00:17:00.000Z';
const exampleNotice = { id: noticeId, sequence: 12, occurredAt: at, type: 'production.ready', readAt: null };
const privateId = { ...ticketId, example: noticeId };
const sessionHeaders = mutationHeaders.slice(0, 2);
const protectedRead = { ...common, 404: reference('NotFound') };
const queryParameters = (schema: z.ZodObject) => [location, ...Object.entries(schema.shape).map(([name, value]) => ({
  name, in: 'query', required: false, schema: z.toJSONSchema(value as z.ZodType, { io: 'input' }),
}))];
const notificationPaths = {
  '/sync/snapshot': {
    get: {
      operationId: 'syncSnapshot', summary: 'Read active work, unread count and a consistent replay cursor',
      description: 'At most 50 tickets and 50 portions. Use the ticket and station endpoints for complete lists.',
      parameters: [location, {
        name: 'X-Kanghan-Role', in: 'header', required: false, schema: z.toJSONSchema(venueRole),
        description: 'Narrow to one current assignment before truncation. Unread count belongs to the account at this location.',
      }], responses: { ...common, 200: success('Current authorized work.', syncSnapshot, {
        watermark: 12, unreadCount: 1, ticketsTruncated: false, unitsTruncated: false,
        tickets: [{ id: ticket.id, ticketNo: ticket.ticketNo, position: ticket.position, status: 'OPEN', version: 2 }],
        units: [],
      }) },
    },
  },
  '/sync/events': {
    get: {
      operationId: 'replayEvents', summary: 'Recover authorized events after a location cursor',
      description: 'Read nextCursor even on an empty page. Continue while hasMore. On resyncRequired reload the snapshot and inbox. Limit is 1 to 100, default 50.',
      parameters: [...queryParameters(replayQuery), selectedRole], responses: { ...common, 200: success('Allowlisted event metadata.', replayFrame, {
        events: [{ eventId: noticeId, schemaVersion: 1, type: 'production.ready', sequence: 12, locationId: 'restaurant', occurredAt: at }],
        nextCursor: 12, watermark: 12, hasMore: false, resyncRequired: false,
      }) },
    },
  },
  '/notifications': {
    get: {
      operationId: 'listNotifications', summary: 'Read the signed-in recipient inbox, newest first',
      description: 'Pass the previous nextCursor as before. Use unread=1 to filter. Limit is 1 to 100, default 25.',
      parameters: [...queryParameters(inboxQuery), selectedRole], responses: { ...common, 200: success('Recipient inbox.', inboxPage, {
        notifications: [exampleNotice], unreadCount: 1, nextCursor: null,
      }) },
    },
  },
  '/notifications/{id}': {
    get: {
      operationId: 'readNotification', summary: 'Read notification context within current station and ticket permissions',
      parameters: [location, privateId, selectedRole], responses: { ...protectedRead, 200: success('Authorized ticket context.', noticeDetail, {
        ...exampleNotice, tickets: [{ ticketNo: 42, ticketId: null, position: ticket.position, stationNames: ['ຄົວ'] }],
      }) },
    },
  },
  '/notifications/{id}/read': {
    patch: {
      operationId: 'acknowledgeNotification', summary: 'Mark the recipient copy read and retain its first read time',
      parameters: [...sessionHeaders, privateId, selectedRole],
      responses: { ...protectedRead, 200: success('First acknowledgement.', noticeRead, { id: noticeId, readAt: at }) },
    },
  },
  '/realtime/grant': {
    post: {
      operationId: 'issueSocketGrant', summary: 'Get a one-use 30 second grant scoped to session and location',
      description: 'Replaces a previous unused grant. Keep it in memory only and request a new one on reconnect.',
      parameters: sessionHeaders, responses: { ...common, 201: success('Temporary grant.', socketGrant, {
        protocol: 'kanghan.realtime.v1', grant: '0'.repeat(64), expiresAt: Date.parse(at) + 30000,
      }) },
    },
  },
  '/realtime': {
    get: {
      operationId: 'openRealtime', summary: 'Upgrade to the WebSocket refresh channel',
      description: 'Offer kanghan.realtime.v1 and grant.<value> in Sec-WebSocket-Protocol. No URL parameters. A refresh hint requests HTTP replay. A revoked hint or close code 4003 ends this session.',
      security: [{ socketProtocol: [] }],
      parameters: [{ name: 'Upgrade', in: 'header', required: true, schema: { type: 'string', enum: ['websocket'] } }],
      responses: { ...common, 101: { description: 'Switch to the selected kanghan.realtime.v1 protocol.' },
        429: { description: 'Too many connections for this session or location.' } },
    },
  },
  '/devices': {
    post: {
      operationId: 'savePushDevice', summary: 'Register an opted-in Expo installation for the signed-in session',
      parameters: sessionHeaders, requestBody: body(deviceInput, {
        installationId: '55000000-0000-4000-8000-000000000002', platform: 'android', locale: 'lo', token: 'ExpoPushToken[fixture_only_abcd]',
      }),
      responses: { ...writeErrors, 201: success('Installation registered.', deviceSaved, { id: deviceId, version: 1 }),
        409: failure('Registration is unavailable or revoked.', 'DEVICE_REGISTRATION_DENIED') },
    },
  },
  '/devices/{id}': {
    delete: {
      operationId: 'revokePushDevice', summary: 'Remove a session device or revoke it as Owner in the same location',
      parameters: [...sessionHeaders, { ...ticketId, example: deviceId }],
      responses: { ...protectedRead, 200: success('Device disabled.', deviceRevoked, { id: deviceId, revoked: true }) },
    },
  },
};
const parentId = '56000000-0000-4000-8000-000000000001';
const splitGroups = [[portion.id], ['53000000-0000-4000-8000-000000000002']];
const partition = {expectedVersion:2,billId:parentId,groups:splitGroups};
const totals = {ticketId:ticket.id,version:2,itemSubtotalLak:50000};
const groupQuotes = splitGroups.map((unitIds,i)=>({position:i+1,unitIds,subtotalLak:25000}));
const single = {...totals,status:'OPEN',parentBillId:null,bills:[
  {billId:parentId,position:1,unitIds:splitGroups.flat(),subtotalLak:50000},
]};
const billingErrors = {
  ...protectedRead,
  409: failure('Stale version, protected or inconsistent bill, closed day, empty or ineligible ticket, or a reused key.', 'TICKET_CONFLICT'),
};
const billingWrite = {...billingErrors,413:reference('TooLarge')};
const invalidSplit = failure('Assign every active portion to exactly one group.', 'INVALID_SPLIT');
const billingPaths = {
  '/tickets/{id}/bills': {
    get: {
      operationId: 'ticketBills', summary: 'Owner reads the current unpaid bills and portion IDs',
      parameters: [location,ticketId,selectedRole], responses: {...billingErrors,200:success('Current bills',billSummary,single)},
    },
  },
  '/tickets/{id}/checkout': {
    post: {
      operationId: 'lockCheckout', summary: 'Owner locks a single unpaid bill without collecting payment',
      parameters: [...mutationHeaders,ticketId,selectedRole],requestBody:body(checkoutInput,{expectedVersion:2}),
      responses: {...billingWrite,200:success('Locked',billSummary,{...single,version:3,status:'CHECKOUT'})},
    },
  },
  '/tickets/{id}/discount': {
    post: {
      operationId: 'ticketDiscount', summary: 'Owner sets or removes a ticket-wide discount before any payment',
      description: 'Whole LAK or basis points (1250 = 12.5%). Reason and current checkout version required. Amount is allocated to immutable portion prices in stable unit-ID order; reopening requires a new review.',
      parameters: [...mutationHeaders,ticketId,selectedRole],requestBody:body(discountInput,{expectedVersion:3,mode:'PERCENT',basisPoints:1250,reason:'QA promotion'}),
      responses: {...billingWrite,422:failure('Discount exceeds gross subtotal.', 'INVALID_DISCOUNT'),200:success('Saved discounted bills',billSummary,{...single,version:4,status:'CHECKOUT',discountLak:6250,bills:[{...single.bills[0],grossLak:50000,discountLak:6250,subtotalLak:43750}]})},
    },
  },
  '/tickets/{id}/split/preview': {
    post: {
      operationId: 'previewBillSplit', summary: 'Owner checks a complete portion partition without a write or reservation',
      parameters: [...sessionHeaders,ticketId,selectedRole],requestBody:body(splitInput,partition),
      responses: {...billingWrite,422:invalidSplit,200:success('Read-only quote',splitPreview,{...totals,billId:parentId,groups:groupQuotes})},
    },
  },
  '/tickets/{id}/split': {
    post: {
      operationId: 'splitBill', summary: 'Owner locks the ticket and creates one child bill per group',
      description: 'Use the original bill ID, current ticket version and a complete partition of active unit IDs. Supports an unsplit OPEN, BILL_REQUESTED or CHECKOUT ticket. Amounts come from the stored allocations.',
      parameters: [...mutationHeaders,ticketId,selectedRole],requestBody:body(splitInput,partition),
      responses: {...billingWrite,422:invalidSplit,200:success('Split in checkout',billSummary,{
        ...totals,status:'CHECKOUT',version:3,parentBillId:parentId,
        bills:groupQuotes.map((part,i)=>({...part,billId:`56000000-0000-4000-8000-00000000000${i+2}`}))
      })},
    },
  },
  '/tickets/{id}/reopen': {
    post: {
      operationId: 'reopenCheckout', summary: 'Owner reopens an unpaid checkout and reunites its active portions',
      parameters: [...mutationHeaders,ticketId,selectedRole],requestBody:body(checkoutInput,{expectedVersion:3}),
      responses: {...billingWrite,200:success('Unpaid root restored',billSummary,{...single,version:4})},
    },
  },
};

const paymentId = '57000000-0000-4000-8000-000000000001';
const entryId = '57000000-0000-4000-8000-000000000002';
const billId = parentId;
const samplePayment = {
  expectedVersion: 3, billId, tenders: [
    { method: 'TRANSFER', verifiedByOwner: true, reference: 'TX-2026-001', amountLak: 35000 },
    { method: 'CASH', tenderedLak: 20000 },
  ],
};
const charges = { ticketId: ticket.id, billId, appliedLak: 50000, transferLak: 35000, appliedCashLak: 15000,
  tenderedLak: 20000, changeLak: 5000, remainingLak: 0, ticketDueLak: 0, settled: true };
const initialBalance = { paidLak: 0, refundedLak: 0, netLak: 0, dueLak: 50000 };
const paymentErrors = {
  ...billingWrite,
  409: failure('Current version, open day, eligible bill, unique confirmed transfer and command scope required.', 'TICKET_CONFLICT'),
  422: failure('Use one cash tender, one verified transfer, or both. Transfers may not exceed the balance.', 'INVALID_TENDER'),
};
const paymentPaths = {
  '/tickets/{id}/settlement': {
    get: {
      operationId: 'ticketSettlement', summary: 'Owner reads locked or closed balances by bill',
      parameters: [location,ticketId,selectedRole,{name:'portions',in:'query',required:false,
        description:'Set to 1 to include unitIds on each bill, even after payment or close.',schema:{type:'string',enum:['1']}}],
      responses: {...billingErrors,200:success('Settlement',z.union([settlement,settlementWithPortions]),{
        ...totals,version:3,status:'CHECKOUT',pendingCount:2,...initialBalance,
        bills:[{billId,position:1,subtotalLak:50000,...initialBalance}],
      })},
    },
  },
  '/tickets/{id}/payments/preview': {
    post: {
      operationId: 'paymentPreview', summary: 'Owner checks credit, change and remaining amounts without a write or reservation',
      parameters: [...sessionHeaders,ticketId,selectedRole], requestBody:body(paymentInput,samplePayment),
      responses:{...paymentErrors,200:success('Preview only',paymentQuote,{...charges,version:3})},
    },
  },
  '/tickets/{id}/payments': {
    post: {
      operationId:'takePayment',summary:'Owner records an applied cash payment, confirmed transfer or mixed tender',
      description:'A transfer requires explicit manual verification and a unique reference at the location. This records the result and does not contact a bank.',
      parameters:[...mutationHeaders,ticketId,selectedRole],requestBody:body(paymentInput,samplePayment),
      responses:{...paymentErrors,200:success('Payment recorded',paymentRecorded,{...charges,version:4,entryId:paymentId})},
    },
    get: {
      operationId:'ticketPayments',summary:'Owner pages newest payments and refunds with remaining credit by method',
      parameters:[location,ticketId,selectedRole,{name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:50,default:20}},
        {name:'beforeVersion',in:'query',schema:{type:'integer',minimum:1}}],
      responses:{...protectedRead,200:success('History',paymentHistory,{ticketId:ticket.id,nextBeforeVersion:null,
        entries:[{billId,entryId:paymentId,kind:'PAYMENT',version:4,cashLak:15000,tenderedLak:20000,transferLak:35000,
          changeLak:5000,paymentId:null,reason:null,refundableCashLak:15000,refundableTransferLak:35000,
          actorId:'example-owner',createdAt:at}]})},
    },
  },
  '/tickets/{id}/refunds': {
    post: {
      operationId:'refundPayment',summary:'Owner records one full refund of an original closed bill',
      description:'Cash and transfer are derived from original applied tenders. No amount or method override. One refund per paid closed bill; current open business day receives the outflow, original sale stays closed. Transfer requires a unique manually verified reference.',
      parameters:[...mutationHeaders,ticketId,selectedRole],
      requestBody:body(refundInput,{expectedVersion:5,billId,reference:'REFUND-2026',verifiedByOwner:true,reason:'ຄືນຄ່າອາຫານ'}),
      responses:{...paymentErrors,422:failure('Transfer refund requires manual verification.','VERIFY'),
        200:success('Refund recorded',refundRecorded,{ticketId:ticket.id,billId,entryId,version:6,status:'CLOSED',
          cashLak:15000,transferLak:35000,amountLak:50000,postingBusinessDayId:ticket.businessDayId,billDueLak:0,ticketDueLak:0})},
    },
  },
  '/tickets/{id}/close': {
    post: {
      operationId:'closeTicket',summary:'Owner closes a fully settled ticket and preserves remaining production work',
      description:'If production is pending, inspect the 409 warning and confirm with the returned pendingConfirmation. A changed revision requires another review.',
      parameters:[...mutationHeaders,ticketId,selectedRole],requestBody:body(closeTicketInput,{expectedVersion:4}),
      responses:{...billingWrite,409:failure('Warning required, outstanding amount, stale confirmation or state conflict.',
        'CONFIRM_PENDING_PRODUCTION',{pendingCount:2,pendingConfirmation:'a'.repeat(64)}),
        200:success('Ticket closed',ticketClosed,{ticketId:ticket.id,version:5,status:'CLOSED',totalLak:50000,acknowledgedPending:0})},
    },
  },
};

const mobileHeaders = [
  mutationHeaders[1],
  { name:'X-Kanghan-Client', in:'header', required:true, schema:{ type:'string', const:'mobile' } },
];
const mobileErrors = { ...writeErrors, 429:failure('Wait before trying again.', 'RATE_LIMITED') };
const adminExample = { id: 'kitchen', action: 'station.save', version: 13 } as const;
const adminPaths = {
  '/admin/entries': {
    get: {
      operationId: 'listOwnerRecords', summary: 'List branch catalog and managed staff as Owner',
      description: 'Choose one kind. Use nextCursor as after with the same search. Combine catalog pages at the same catalogVersion.',
      parameters: [...queryParameters(adminQuery), selectedRole].map((parameter) =>
        parameter.name === 'kind' ? { ...parameter, required: true } : parameter),
      responses: { ...common, 200: success('Scoped management records.', adminPage, {
        kind: 'station', catalogVersion: 12, nextCursor: null,
        entries: [{ kind: 'station', id: 'kitchen', name: 'ຄົວ', code: 'kitchen', version: 1, active: true }],
      }) },
    },
  },
  '/admin/changes': {
    post: {
      operationId: 'changeOwnerRecord', summary: 'Apply one reviewed administration change as Owner',
      description: 'Catalog changes require the exact catalog version and a reason. Staff changes require the exact account version. A credential change can be confirmed through its receipt. Never replay a password change after an uncertain response.',
      parameters: [...mutationHeaders, selectedRole],
      requestBody: body(adminChange, { action: 'station.save', id: 'kitchen', code: 'kitchen',
        name: 'ຄົວຫຼັກ', active: true, expectedCatalogVersion: 12, reason: 'Update the station label' }),
      responses: { ...writeErrors, 200: success('Committed administration change.', adminAck, adminExample),
        409: failure('CATALOG_CONFLICT, STAFF_CONFLICT, IDEMPOTENCY_MISMATCH or RECEIPT_REQUIRED.', 'CATALOG_CONFLICT'),
        422: failure('Invalid route or station assignment, category with products or station with unfinished work.', 'STATION_HAS_WORK'),
      },
    },
  },
  '/admin/commands/{key}': {
    get: {
      operationId: 'getOwnerReceipt', summary: 'Read the current Owner’s administration receipt for this branch',
      parameters: [location, selectedRole, { ...ticketId, name: 'key', example: requestId }],
      responses: { ...common, 404: reference('NotFound'),
        200: success('Confirmed administration change.', adminReceipt, { state: 'COMMITTED', result: adminExample }),
      },
    },
  },
};
const mobilePaths = {
  '/commands/{key}': {
    get: {
      operationId: 'getCommandReceipt', summary: 'Look up a committed command for this account and location',
      description: 'Read only. Use the Owner receipt route for administration. Check that an order receipt matches the original request before clearing that order.',
      parameters: [location, selectedRole, { ...ticketId, name: 'key', example: requestId }],
      responses: { ...common, 404: reference('NotFound'),
        200: success('Persisted command receipt', z.object({state:z.literal('COMMITTED'), result:z.record(z.string(),z.unknown())}), {
          state:'COMMITTED', result: {ticketId:ticket.id,batchId:'51000000-0000-4000-8000-000000000001',
            ticketVersion:2,totalLak:25000,items:[{id:'52000000-0000-4000-8000-000000000001',quantity:1,stationId:'kitchen',
              unitIds:['53000000-0000-4000-8000-000000000001']}]},
        }),
      },
    },
  },
  '/products': {
    get: {
      operationId: 'listMenuProducts', summary: 'Browse the active menu for one location as Owner or Staff',
      description: 'Search the original or localized names. Use nextCursor as after. For cart review, ids is a JSON array of 1–12 IDs. Pages can only be combined at the same catalogVersion.',
      parameters: [...queryParameters(catalogQuery), {
        name: 'X-Kanghan-Role', in: 'header', required: false, schema: z.toJSONSchema(venueRole),
        description: 'Constrain the session to one assigned role, as on other location-scoped requests.',
      }],
      responses: { ...common, 200: success('Menu and available destination for each item.', menuPage, {
        catalogVersion: 12, categories: [{ id: 'food', name: 'ອາຫານ' }], nextCursor: null,
        products: [{ id: 'rice', name: 'ເຂົ້າຜັດ', names: { en: 'Fried rice' }, version: 1,
          categoryId: 'food', categoryName: 'ອາຫານ', priceLak: 25000, available: 1, orderable: true,
          primaryStationId: 'kitchen', fallbackStationIds: [], destinationStationId: 'kitchen', destinationStationName: 'ຄົວ' }],
      }) },
    },
  },
  '/auth/sign-in/username': {
    post: {
      operationId:'mobileSignIn', summary:'Sign in on a mobile device over HTTPS', security:[],
      description:'This operation documents the native variant. Send no cookies. The independent browser flow uses cookies.',
      parameters:mobileHeaders,
      requestBody:body(mobileSignIn, { username:'team.example', password:'<enter at runtime>' }),
      responses:{ ...mobileErrors, 200:{
        ...success('Read the signed session from the response header only.', mobileAck, { ok:true }),
        headers:{ 'set-auth-token':{ required:true, schema:z.toJSONSchema(signedSession),
          description:'Treat as a secret. Store only in the device secure store.' } },
      } },
    },
  },
  '/auth/sign-out': {
    post: {
      operationId:'mobileSignOut', summary:'Revoke a signed mobile session', security:[{signedSession:[]}],
      parameters:mobileHeaders, responses:{...mobileErrors, 200:success('Session ended.',mobileAck,{ok:true})},
    },
  },
  '/me': {
    get:{
      operationId:'currentUser', summary:'Read current active roles and production stations',
      responses:{...common,200:success('Account and grants. Empty roles prohibit entry.',mobileIdentity,{
        userId:'example',displayName:'ດາວ',roles:[{locationId:'restaurant',locationName:'ສວນ',role:'PRODUCTION'}],
        stations:[{locationId:'restaurant',stationId:'kitchen',stationName:'ຄົວ'}],
      })},
    },
  },
};

const api = {
  openapi: '3.1.0',
  info: { title: 'Kanghan POS · Mobile sessions, orders, production, billing and administration', version: '1.12.0' },
  servers: [{ url: '/api/v1' }],
  security: [{ session: [] }, { signedSession: [] }],
  components: { securitySchemes: { session: {
    type: 'apiKey', in: 'cookie', name: 'better-auth.session_token',
    description: 'Local username session. The HTTPS deployment uses the secure cookie prefix.',
  }, signedSession: {
    type: 'http', scheme: 'bearer', bearerFormat: 'Better Auth signed session',
  }, socketProtocol: {
    type: 'apiKey', in: 'header', name: 'Sec-WebSocket-Protocol',
    description: 'Offer kanghan.realtime.v1 and the one-use grant as separate subprotocols.',
  } }, responses },
  paths: {
    ...mobilePaths,
    ...adminPaths,
    ...paymentPaths,
    ...billingPaths,
    ...notificationPaths,
    ...productionPaths,
    '/business-days/open': {
      post: {
        operationId: 'openDay', summary: 'Owner opens a business day', parameters: mutationHeaders,
        requestBody: body(openDayInput, { openingFloatLak: 100000 }),
        responses: { ...writeErrors, 201: success('Day opened.', openedDay, { ...day, openingFloatLak: 100000 }),
          409: failure('Day already opened or command changed.', 'BUSINESS_DAY_CONFLICT') },
      },
    },
    '/reports/sales': {
      get: {
        operationId: 'salesReport', summary: 'Owner sales and receipt totals by original and posting business day',
        description: 'Scope is selected location or current-session Owner locations in the selected organization. Historical closing figures use saved immutable snapshots. Business date range is inclusive and limited to 31 days.',
        parameters: [location, selectedRole,
          {name:'from',in:'query',required:true,schema:{type:'string',format:'date'}},
          {name:'to',in:'query',required:true,schema:{type:'string',format:'date'}},
          {name:'scope',in:'query',schema:{type:'string',enum:['LOCATION','AUTHORIZED'],default:'LOCATION'}},
          {name:'dimension',in:'query',schema:z.toJSONSchema(salesReportDimension)},
        ],
        responses: { ...common, 200: success('Owner-only distinct sales, payments, refunds and balance summaries.',salesReport,{
          from:day.date,to:day.date,scope:'LOCATION',dimension:'PRODUCT',taxStatus:'NOT_CONFIGURED',
          totals:{grossSalesLak:0,discountLak:0,netSalesLak:0,cashPaidLak:0,cashRefundedLak:0,transferPaidLak:0,
            transferRefundedLak:0,closedTickets:0,settledBills:0,paymentEntries:0,refundEntries:0,outstandingLak:0},
          locations:[],days:[],breakdown:[],breakdownTruncated:false,
        }), 409: failure('Amounts exceed the report safe integer range.', 'REPORT_AMOUNT_OUT_OF_RANGE')},
      },
    },
    '/business-days/closing': {
      get: {
        operationId: 'reviewDayClose', summary: 'Review the open day and recent closures', parameters: [location, selectedRole],
        responses: { ...common, 200: success('Owner business day totals and the last seven closures.', dayBook, {
          today: day.date, current: { ...dayTotals, revision: 6, openTickets: 0, emptyTickets: 0, pendingPortions: 0 }, recent: [],
        }) },
      },
    },
    '/business-days/close': {
      post: {
        operationId: 'closeDay', summary: 'Owner closes a reconciled business day', parameters: [...mutationHeaders, selectedRole],
        description: 'All served tickets must be settled and kitchen work complete. Empty tickets are cancelled. Supply a reason for any difference in the counted cash.',
        requestBody: body(closeDayInput, { id: day.id, expectedRevision: 6, countedCashLak: 150000, queuesReconciled: true }),
        responses: { ...writeErrors, 200: success('Day totals and audit committed.', closedDay, {
          ...dayTotals, closedAt: '2026-12-14T14:00:00.000Z', countedCashLak: 150000, varianceLak: 0, cancelledTickets: 0,
        }), 409: failure('The day changed or has open work.', 'DAY_CLOSING_CHANGED'),
        422: failure('Cash differences require a reason.', 'CASH_VARIANCE_REASON') },
      },
    },
    '/tickets': {
      get: {
        operationId: 'listTickets', summary: 'List active tickets by position, number or status',
        description: 'Only an Owner may request status=CLOSED across historical business days. Optionally filter by date and search by issued ticket receipt, bill receipt or refund credit ID, position or ticket number.',
        parameters: [location, selectedRole, ...Object.entries(ticketQuery.shape).map(([name, schema]) => ({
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
        description: 'The Owner receives immutable original ticket and bill receipts and separately posted refund credit notes on closed tickets. Staff receive operational detail only.',
        parameters: [location, ticketId, {
          name: 'ordinals', in: 'query', required: false, schema: { const: '1' },
          description: 'Include stable portion numbers within each submitted round.',
        }],
        responses: {
          ...common, 404: reference('NotFound'),
          200: success('Portions retain their original ticket. Move history is in commit order. A merged source links to the final destination.', ticketDetail,
            { ...card, status: 'MERGED', version: 3, mergedInto: target.ticketId, mergeTarget: { ...target, position: 'ສາລາ 7' },
              moveHistory: [{ from: 'ສວນ 5', to: card.position, actorId: 'staff-a', movedAt: '2026-12-14T04:45:00.000Z' }], portions: [] }),
        },
      },
    },
    '/tickets/{id}/receipt-copy': {
      post: {
        operationId: 'recordReceiptCopy', summary: 'Owner records a ticket, bill or credit-note print COPY attempt (including past days)',
        description: 'The original issued receipt is immutable. The system print dialog cannot confirm physical paper, so the outcome is UNKNOWN.',
        parameters: [...mutationHeaders, ticketId, selectedRole],
        requestBody: body(receiptCopyInput, { receiptId: requestId }),
        responses: { ...writeErrors, 404: reference('NotFound'),
          200: success('Copy request recorded; no payment mutation.', receiptCopyRecorded,
            { receiptId: requestId, jobId: ticket.id, outcome: 'UNKNOWN', requestedAt: ticket.createdAt }) },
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
        description: 'Use the current catalogVersion. Independent online appends can share an earlier expectedVersion. With queued=true, expectedVersion is mandatory and must still match exactly at commit. The server rechecks membership, open day, eligible ticket state and catalog at commit. It determines each price and station. Retry a lost response with the same key and body. A changed draft requires review and a new key.',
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
