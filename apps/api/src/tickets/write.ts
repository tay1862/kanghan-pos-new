import { createTicketInput, openDayInput, requestBillInput, ticketPosition } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, type Command, execute, guard, statement } from '../commands';
import { type Env, command, input, json, requireRole, uuid } from '../http';
import { activeStatus, ticketRoles } from './read';

export function businessDate(epoch: number, timezone: string) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(epoch);
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

const openDay = (cmd: Command) => statement(cmd.db,
  "SELECT id FROM business_days WHERE location_id=? AND status='OPEN'", cmd.location).first<{ id: string }>();

const samePosition = `SELECT id AS ticketId,ticket_no AS ticketNo FROM tickets
  WHERE location_id=? AND business_day_id=? AND position=? COLLATE NOCASE AND status IN ${activeStatus}`;

export function registerTicketWrites(app: Hono<Env>) {
  app.post('/api/v1/business-days/open', async c => {
    requireRole(c, 'OWNER');
    const { openingFloatLak } = await input(c, openDayInput);
    const cmd = command(c);
    const result = await execute(cmd, ['OWNER'], ['day.open', openingFloatLak], async () => {
      const id = crypto.randomUUID();
      const date = businessDate(cmd.now, c.get('timezone'));
      const body = { id, date, status: 'OPEN' };
      return {
        writes: [statement(cmd.db, `INSERT INTO business_days(location_id,id,business_date,opened_at,opened_by,opening_float_lak,status)
          VALUES (?,?,?,?,?,?,'OPEN')`, cmd.location, id, date, cmd.time, cmd.actor, openingFloatLak)],
        event: { action: 'day.open', eventType: 'business_day.opened', entity: id, version: 1, body },
        result: { sql: '?', args: [JSON.stringify({ ...body, openingFloatLak })] },
      };
    }, async () => new ApiError('BUSINESS_DAY_CONFLICT', 409));
    return json(c, result, 201);
  });

  app.post('/api/v1/tickets', async c => {
    requireRole(c, ...ticketRoles);
    const data = await input(c, createTicketInput);
    // Preserve original receipt hashes for drafts created before the optional day and guest fields.
    const normalized = {
      id: data.clientTicketId, position: data.position, guests: data.guestCount ?? null,
      note: data.note ?? '', confirmed: data.confirmDuplicate ?? false, guestName: data.guestName, businessDayId: data.businessDayId,
    };
    const { id, position, guests, note, confirmed, guestName, businessDayId } = normalized;
    const cmd = command(c);
    const { location, db } = cmd;
    let dayId = businessDayId;
    const result = await execute(cmd, ticketRoles, ['ticket.create', normalized], async () => {
      const day = await openDay(cmd);
      if (!day || (dayId && dayId !== day.id)) throw new ApiError('DAY_CLOSED', 409);
      dayId = day.id;
      return {
        writes: [
          guard(cmd, "EXISTS(SELECT 1 FROM business_days WHERE location_id=? AND id=? AND status='OPEN')", location, day.id),
          guard(cmd, `?=1 OR NOT EXISTS(${samePosition})`, Number(confirmed), location, day.id, position),
          statement(db, `INSERT INTO counters(location_id,kind,value) VALUES (?,'ticket',1)
            ON CONFLICT(location_id,kind) DO UPDATE SET value=value+1`, location),
          statement(db, `INSERT INTO tickets(location_id,id,business_day_id,ticket_no,position,guest_count,note,created_by,created_at,guest_name)
            VALUES(?,?,?,(SELECT value FROM counters WHERE location_id=? AND kind='ticket'),?,?,?,?,?,?)`,
            location, id, day.id, location, position, guests, note, cmd.actor, cmd.time, guestName ?? null),
        ],
        event: { action: 'ticket.create', eventType: 'ticket.created', entity: id, version: 1, body: { id, position } },
        result: {
          sql: `(SELECT json_object('id',id,'ticketNo',ticket_no,'position',position,'guestCount',guest_count,
            'note',note,'status',status,'version',version,'businessDayId',business_day_id,'guestName',guest_name,'createdAt',created_at)
            FROM tickets WHERE location_id=? AND id=?)`, args: [location, id],
        },
      };
    }, async () => {
      const day = await openDay(cmd);
      if (!day || day.id !== dayId) return new ApiError('DAY_CLOSED', 409);
      const duplicate = await statement(db, `${samePosition} ORDER BY ticket_no LIMIT 1`, location, day.id, position)
        .first<{ ticketId: string; ticketNo: number }>();
      return duplicate && !confirmed ? new ApiError('DUPLICATE_POSITION', 409, duplicate) : new ApiError('TICKET_CONFLICT', 409);
    });
    return json(c, result, 201);
  });

  app.post('/api/v1/tickets/:id/:action', async c => {
    requireRole(c, ...ticketRoles);
    const id = c.req.param('id');
    const action = c.req.param('action');
    if (!uuid.safeParse(id).success || (action !== 'move' && action !== 'request-bill')) throw new ApiError('NOT_FOUND', 404);
    const data = action === 'move' ? await input(c, requestBillInput.extend({ position: ticketPosition })) : await input(c, requestBillInput);
    const cmd = command(c);
    const { db, location } = cmd;
    const result = await execute(cmd, ticketRoles, [action, id, data], async () => {
      const old = await statement(db, 'SELECT version,status,position FROM tickets WHERE location_id=? AND id=?', location, id)
        .first<{ version: number; position: string; status: string }>();
      if (!old) throw new ApiError('NOT_FOUND', 404);
      const move = action === 'move';
      const position = 'position' in data && typeof data.position === 'string' ? data.position : old.position;
      const status = move ? old.status : 'BILL_REQUESTED';
      const version = data.expectedVersion + 1;
      if (!Number.isSafeInteger(version)) throw new ApiError('TICKET_CONFLICT', 409);
      return {
        writes: [
          guard(cmd, `EXISTS(SELECT 1 FROM tickets t JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
            WHERE t.location_id=? AND t.id=? AND t.version=? AND (t.status='OPEN' OR (?=1 AND t.status='BILL_REQUESTED'))
              AND d.status='OPEN')`, location, id, data.expectedVersion, Number(move)),
          statement(db, 'UPDATE tickets SET position=?,status=?,version=? WHERE location_id=? AND id=?', position, status, version, location, id),
          ...(move ? [statement(db, 'INSERT INTO ticket_location_history VALUES(?,?,?,?,?,?,?)',
            crypto.randomUUID(), location, id, cmd.actor, old.position, position, cmd.time)] : []),
        ],
        event: { action: `ticket.${action}`, eventType: move ? 'ticket.moved' : 'ticket.bill_requested', entity: id, version,
          body: { id, position, status, version }, before: old },
      };
    }, async () => new ApiError('TICKET_CONFLICT', 409));
    return json(c, result);
  });
}
