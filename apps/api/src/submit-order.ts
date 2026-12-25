import { type SubmitOrder, submitOrderInput, resolveModifiers, modifiedPrice } from '@kanghan/contracts';
import { orderProducts } from './catalog/read';
import { ApiError, type Command, type CommandPlan, execute, guard, statement } from './commands';
import { type C, command, input, json, requireRole, uuid } from './http';
import { ticketRoles } from './tickets/read';
import { mergedTicketError } from './tickets/redirect';

type TicketState = { status: string; dayStatus: string; version: number; catalogVersion: number };

function ticketState(cmd: Command, id: string) {
  return statement(cmd.db, `SELECT t.status,t.version,d.status AS dayStatus,l.catalog_version AS catalogVersion
    FROM tickets t JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
    JOIN business_locations l ON l.id=t.location_id WHERE t.location_id=? AND t.id=?`,
    cmd.location, id).first<TicketState>();
}

async function eligibilityError(cmd: Command, id: string, ticket: TicketState | null, expectedVersion?: number, queued = false) {
  if (!ticket) return new ApiError('NOT_FOUND', 404);
  if (ticket.dayStatus !== 'OPEN') return new ApiError('DAY_CLOSED', 409);
  if (ticket.status === 'MERGED') return mergedTicketError(cmd, id);
  if (ticket.status !== 'OPEN' && ticket.status !== 'BILL_REQUESTED') return new ApiError('TICKET_CONFLICT', 409);
  if (ticket.version >= Number.MAX_SAFE_INTEGER || (expectedVersion && expectedVersion > ticket.version) || (queued && expectedVersion !== ticket.version)) {
    return new ApiError('TICKET_CONFLICT', 409);
  }
}

async function prepareLines(cmd: Command, items: SubmitOrder['items'], catalogChanged = false) {
  const ids = [...new Set(items.map(item => item.productId))];
  const products = await orderProducts(cmd.db, cmd.location, ids);
  return items.map((item, itemIndex) => {
    const record = products.get(item.productId);
    if (!record?.product.available) throw new ApiError('PRODUCT_UNAVAILABLE', 422, { itemIndex });
    const { product, destination } = record;
    if (!destination) throw new ApiError('ROUTE_UNAVAILABLE', 422, { itemIndex });
    const modifiers = resolveModifiers(product.modifierGroups ?? [], item.modifiers ?? []);
    if (!modifiers) {
      // Retain existing sold-out/routing precedence, but distinguish outdated options from malformed choices.
      throw catalogChanged ? new ApiError('PRICE_CHANGED', 409) : new ApiError('INVALID_INPUT', 400, { itemIndex });
    }
    const unitPriceLak = modifiedPrice(product.priceLak, modifiers);
    if (unitPriceLak === null) throw new ApiError('INVALID_TOTAL', 422, { itemIndex });
    return {
      ...item, id: crypto.randomUUID(), name: product.name, unitPriceLak, modifierSnapshot: modifiers,
      stationId: destination.id, stationName: destination.name,
      unitIds: Array.from({ length: item.quantity }, () => crypto.randomUUID()),
    };
  });
}

const activeSubtotal = `SELECT COALESCE(SUM(a.base_lak),0) FROM bills b
  JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id
  WHERE b.location_id=? AND b.ticket_id=? AND a.active=1`;

async function prepareBatch(cmd: Command, ticketId: string, order: SubmitOrder) {
  const ticket = await ticketState(cmd, ticketId);
  const error = await eligibilityError(cmd, ticketId, ticket, order.expectedVersion, order.queued);
  if (error) throw error;
  const catalogChanged = ticket?.catalogVersion !== order.catalogVersion;
  const lines = await prepareLines(cmd, order.items, catalogChanged);
  if (catalogChanged) throw new ApiError('PRICE_CHANGED', 409);

  const totalLak = lines.reduce((total, line) => total + line.unitPriceLak * line.quantity, 0);
  if (!Number.isSafeInteger(totalLak)) throw new ApiError('INVALID_TOTAL', 422);
  return { lines, totalLak };
}

function orderPlan(cmd: Command, ticketId: string, order: SubmitOrder, batch: Awaited<ReturnType<typeof prepareBatch>>): CommandPlan {
  const { db, location } = cmd;
  const { lines, totalLak } = batch;
  const portionCount = lines.reduce((sum, line) => sum + line.quantity, 0);
  const batchId = crypto.randomUUID();
  const snapshot = JSON.stringify(lines);
  const items = lines.map(({ id, quantity, stationId, unitIds }) => ({ id, quantity, stationId, unitIds }));
  const response = JSON.stringify({ ticketId, batchId, totalLak, items });

  return {
    writes: [
      // A queued order must still target the reviewed ticket revision, even if another write races this batch.
      guard(cmd, `EXISTS (SELECT 1 FROM tickets t JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
        JOIN business_locations l ON l.id=t.location_id WHERE t.location_id=? AND t.id=?
        AND t.status IN ('OPEN','BILL_REQUESTED') AND d.status='OPEN' AND l.catalog_version=?
        AND t.version${order.queued ? '=' : '>='}? AND t.version<?)`,
        location, ticketId, order.catalogVersion, order.expectedVersion ?? 1, Number.MAX_SAFE_INTEGER),
      guard(cmd, `(${activeSubtotal})<=?`, location, ticketId, Number.MAX_SAFE_INTEGER - totalLak),
      statement(db, "UPDATE tickets SET version=version+1,status='OPEN' WHERE location_id=? AND id=?", location, ticketId),
      guard(cmd, 'changes()=1'),
      statement(db, `INSERT INTO order_batches(location_id,id,ticket_id,original_ticket_id,actor_id,command_id,created_at)
        VALUES (?,?,?,?,?,?,?)`, location, batchId, ticketId, ticketId, cmd.actor, cmd.key, cmd.time),
      statement(db, `INSERT INTO order_items(location_id,id,batch_id,product_id,name_snapshot,qty,unit_price_lak,
          note,station_snapshot,station_name_snapshot,modifier_snapshot)
        SELECT ?,value->>'id',?,value->>'productId',value->>'name',value->>'quantity',value->>'unitPriceLak',
          value->>'note',value->>'stationId',value->>'stationName',value->'modifierSnapshot' FROM json_each(?)`, location, batchId, snapshot),
      statement(db, `INSERT INTO order_item_catalog(location_id,item_id,category_id,category_name,names_json)
        SELECT i.location_id,i.id,c.id,c.name,p.names_json FROM order_items i
        JOIN products p ON p.location_id=i.location_id AND p.id=i.product_id
        JOIN categories c ON c.location_id=p.location_id AND c.id=p.category_id
        WHERE i.location_id=? AND i.batch_id=?`, location, batchId),
      statement(db, `INSERT INTO production_units(location_id,id,item_id,station_id,ordinal)
        SELECT ?,u.value,line.value->>'id',line.value->>'stationId',u.key+1
        FROM json_each(?) line CROSS JOIN json_each(line.value,'$.unitIds') u`, location, snapshot),
      statement(db, `INSERT INTO bills(location_id,id,ticket_id)
        SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM bills WHERE location_id=? AND ticket_id=? AND status='OPEN')`,
        location, crypto.randomUUID(), ticketId, location, ticketId),
      statement(db, `INSERT INTO bill_allocations(location_id,bill_id,unit_id,base_lak)
        SELECT i.location_id,b.id,u.id,i.unit_price_lak FROM order_items i
        JOIN production_units u ON u.location_id=i.location_id AND u.item_id=i.id
        JOIN bills b ON b.location_id=i.location_id AND b.ticket_id=? AND b.status='OPEN'
        WHERE i.location_id=? AND i.batch_id=?`, ticketId, location, batchId),
      // An INSERT ... SELECT can succeed with missing rows. Match each planned unit to its one active allocation.
      guard(cmd, `(SELECT COUNT(*) FROM json_each(?) line CROSS JOIN json_each(line.value,'$.unitIds') expected
        JOIN order_items i ON i.location_id=? AND i.id=line.value->>'id' AND i.batch_id=?
        JOIN order_item_catalog h ON h.location_id=i.location_id AND h.item_id=i.id
        JOIN production_units u ON u.location_id=i.location_id AND u.item_id=i.id AND u.id=expected.value
        JOIN bill_allocations a ON a.location_id=u.location_id AND a.unit_id=u.id AND a.active=1
        JOIN bills b ON b.location_id=a.location_id AND b.id=a.bill_id AND b.ticket_id=? AND b.status='OPEN'
        WHERE u.ordinal=expected.key+1 AND u.status='PENDING' AND u.station_id=line.value->>'stationId'
          AND i.qty=line.value->>'quantity' AND i.unit_price_lak=line.value->>'unitPriceLak'
          AND i.product_id=line.value->>'productId' AND i.station_snapshot=u.station_id
          AND json(i.modifier_snapshot)=json(line.value->'modifierSnapshot')
          AND a.base_lak=i.unit_price_lak)=?`, snapshot, location, batchId, ticketId, portionCount),
    ],
    event: {
      action: 'order.submit', eventType: 'order.submitted', entity: batchId, version: 1,
      body: { ticketId, batchId, catalogVersion: order.catalogVersion, stationIds: [...new Set(items.map(item => item.stationId))] },
    },
    result: {
      sql: `(SELECT json_set(?,'$.ticketVersion',version) FROM tickets WHERE location_id=? AND id=?)`,
      args: [response, location, ticketId],
    },
  };
}

export async function submitOrder(c: C) {
  requireRole(c, ...ticketRoles);
  const parsed = uuid.safeParse(c.req.param('id'));
  if (!parsed.success) throw new ApiError('NOT_FOUND', 404);
  const ticketId = parsed.data;
  const order = await input(c, submitOrderInput);
  const cmd = command(c);
  let batchTotal = 0;
  const result = await execute(cmd, ticketRoles, ['order.submit', ticketId, order], async () => {
    const batch = await prepareBatch(cmd, ticketId, order);
    batchTotal = batch.totalLak;
    return orderPlan(cmd, ticketId, order, batch);
  }, async () => {
    const ticket = await ticketState(cmd, ticketId);
    const conflict = await eligibilityError(cmd, ticketId, ticket, order.expectedVersion, order.queued);
    if (conflict) return conflict;
    if (ticket?.catalogVersion !== order.catalogVersion) return new ApiError('PRICE_CHANGED', 409);
    const overflow = await statement(cmd.db, `SELECT 1 WHERE (${activeSubtotal})>?`,
      cmd.location, ticketId, Number.MAX_SAFE_INTEGER - batchTotal).first();
    if (overflow) return new ApiError('INVALID_TOTAL', 422);
    return new ApiError('DEPENDENCY_UNAVAILABLE', 503);
  });
  return json(c, result, 201);
}
