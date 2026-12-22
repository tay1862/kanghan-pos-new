import { ticketQuery } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, statement } from '../commands';
import { type Env, json, requireRole, uuid } from '../http';
import { batchOrdinal } from '../portion-labels';
import { type MergeTarget, destination } from './redirect';

export const ticketRoles = ['OWNER', 'STAFF'] as const;
export const activeStatus = "('OPEN','BILL_REQUESTED','CHECKOUT')";
const units = `FROM order_batches b JOIN order_items i ON i.location_id=b.location_id AND i.batch_id=b.id
  JOIN production_units u ON u.location_id=i.location_id AND u.item_id=i.id`;
const byTicket = 'b.location_id=t.location_id AND b.ticket_id=t.id';
const fields = `t.id,t.ticket_no AS ticketNo,t.position,t.status,t.version,t.guest_count AS guestCount,
  t.note,t.business_day_id AS businessDayId,t.guest_name AS guestName,t.created_at AS createdAt,
  (SELECT COUNT(*) FROM tickets s WHERE s.location_id=t.location_id AND s.business_day_id=t.business_day_id
    AND s.position=t.position COLLATE NOCASE AND s.status IN ${activeStatus}) AS samePositionCount,
  (SELECT COALESCE(SUM(a.base_lak),0) FROM bills b JOIN bill_allocations a
    ON a.location_id=b.location_id AND a.bill_id=b.id WHERE ${byTicket} AND a.active=1) AS itemSubtotalLak,
  (SELECT COUNT(*) ${units} WHERE ${byTicket} AND u.status<>'CANCELLED') AS portionCount,
  (SELECT COUNT(*) ${units} WHERE ${byTicket} AND u.status='READY') AS readyCount`;

export function registerTicketReads(app: Hono<Env>) {
  app.get('/api/v1/tickets', async c => {
    requireRole(c, ...ticketRoles);
    const parsed = ticketQuery.safeParse(c.req.query());
    if (!parsed.success) throw new ApiError('INVALID_INPUT', 400);
    const { limit, after, search, status } = parsed.data;
    if (status === 'CLOSED') requireRole(c, 'OWNER');
    const visible = status === 'CLOSED' ? "('CLOSED')" : activeStatus;
    const db = c.get('db');
    const location = c.get('location');
    const displayNo = /^#?\d+$/.test(search) ? Number(search.replace(/^#/, '')) : 0;
    const [day, page] = await db.batch([
      statement(db, `SELECT id,business_date AS date,status,opened_at AS openedAt
        FROM business_days WHERE location_id=? AND status='OPEN'`, location),
      statement(db, `SELECT ${fields} FROM tickets t JOIN business_days d
        ON d.location_id=t.location_id AND d.id=t.business_day_id
        WHERE t.location_id=? AND d.status='OPEN' AND t.status IN ${visible}
          AND t.ticket_no>? AND (instr(t.position,?)>0 OR t.ticket_no=?)
          AND (?='' OR t.status=? OR (?='READY' AND readyCount>0)) ORDER BY t.ticket_no LIMIT ?`,
        location, after, search, Number.isSafeInteger(displayNo) ? displayNo : 0, status ?? '', status ?? '', status ?? '', limit + 1),
    ]) as [{ results: unknown[] }, { results: { ticketNo: number }[] }];
    return json(c, {
      businessDay: day.results[0] ?? null, tickets: page.results.slice(0, limit),
      nextCursor: page.results.length > limit ? page.results[limit - 1].ticketNo : null,
    });
  });

  app.get('/api/v1/tickets/:id', async c => {
    requireRole(c, ...ticketRoles);
    const id = uuid.safeParse(c.req.param('id'));
    if (!id.success) throw new ApiError('NOT_FOUND', 404);
    const location = c.get('location');
    const db = c.get('db');
    const numbered = c.req.query('ordinals') === '1';
    const label = numbered ? `,${batchOrdinal('b.location_id', 'b.id', 'i.id', 'u.ordinal')} AS batchOrdinal` : '';
    const order = numbered ? 'batchOrdinal' : 'i.id,u.ordinal';
    const [ticket, portions, target, moves] = await db.batch([
      statement(db, `SELECT ${fields} FROM tickets t WHERE t.location_id=? AND t.id=?`, location, id.data),
      statement(db, `SELECT b.id AS batchId,b.original_ticket_id AS originalTicketId,b.created_at AS submittedAt,
        i.id AS itemId,i.product_id AS productId,
        i.name_snapshot AS name,h.names_json AS namesJson,i.qty AS quantity,h.category_id AS categoryId,
        h.category_name AS categoryName,i.unit_price_lak AS unitPriceLak,i.note,
        u.id AS unitId,u.ordinal${label},u.station_id AS stationId,i.station_snapshot AS destinationStationId,
        i.station_name_snapshot AS destinationStationName,u.status,u.version
        ${units} LEFT JOIN order_item_catalog h ON h.location_id=i.location_id AND h.item_id=i.id
        WHERE b.location_id=? AND b.ticket_id=? ORDER BY b.created_at,b.id,${order}`, location, id.data),
      destination(db, location, id.data),
      statement(db, `SELECT old_position AS "from",new_position AS "to",actor_id AS actorId,created_at AS movedAt
        FROM ticket_location_history WHERE location_id=? AND ticket_id=? ORDER BY rowid`, location, id.data),
    ]) as [{ results: object[] }, { results: { namesJson: string | null }[] }, { results: MergeTarget[] }, { results: object[] }];
    if (!ticket.results.length) throw new ApiError('NOT_FOUND', 404);
    return json(c, {
      ...ticket.results[0], mergedInto: target.results[0]?.ticketId ?? null, mergeTarget: target.results[0],
      moveHistory: moves.results.length ? moves.results : undefined,
      portions: portions.results.map(({ namesJson, ...row }) => ({ ...row, names: JSON.parse(namesJson ?? '{}') })),
    });
  });
}
