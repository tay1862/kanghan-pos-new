import { inboxQuery } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, statement } from '../commands';
import { type C, type Env, json, uuid } from '../http';
import { canReadTickets, scope, scoped, unread } from './scope';

function noticeId(c: C) {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) throw new ApiError('NOT_FOUND', 404);
  return id.data;
}

export function registerInbox(app: Hono<Env>) {
  app.get('/api/v1/notifications', async (c) => {
    const parsed = inboxQuery.safeParse(c.req.query());
    if (!parsed.success) throw new ApiError('INVALID_INPUT', 400);
    const { before, unread: unreadOnly, limit = 25 } = parsed.data;
    const row = await statement(
      c.get('db'),
      `WITH ${scoped},
      page AS (SELECT * FROM inbox WHERE (?5 IS NULL OR sequence<?5) AND (?6=0 OR read_at IS NULL)
        ORDER BY sequence DESC LIMIT ?7)
      SELECT ${unread} AS unreadCount,
        (SELECT json_group_array(json_object('id',event_id,'sequence',sequence,'type',event_type,
          'occurredAt',created_at,'readAt',read_at) ORDER BY sequence DESC) FROM page) AS records
      WHERE EXISTS(SELECT 1 FROM scoped)`,
      ...scope(c),
      before ?? null,
      Number(unreadOnly === '1'),
      limit + 1,
    ).first<{ unreadCount: number; records: string }>();
    if (!row) throw new ApiError('FORBIDDEN', 403);
    const records = JSON.parse(row.records) as { sequence: number }[];
    const notifications = records.slice(0, limit);
    return json(c, {
      notifications,
      unreadCount: row.unreadCount,
      nextCursor: records.length > limit ? notifications[limit - 1].sequence : null,
    });
  });

  app.get('/api/v1/notifications/:id', async (c) => {
    // A Ready notice is broadcast, but only authorized stations can see ticket context.
    // The command scope identifies every unit of a bulk command without reading its raw payload.
    const row = await statement(
      c.get('db'),
      `WITH ${scoped},
      chosen AS (SELECT * FROM inbox WHERE event_id=?5),
      relevant AS (
        SELECT w.ticket_id,p.to_station_id AS station_id
        FROM chosen n JOIN production_events p ON p.location_id=?1 AND p.command_id=n.correlation_id AND p.actor_id=n.command_actor_id
        JOIN production_work w ON w.location_id=p.location_id AND w.id=p.unit_id
        WHERE n.event_type IN ('production.ready','production.rerouted')
        UNION
        SELECT w.ticket_id,p.from_station_id FROM chosen n JOIN production_events p
          ON p.location_id=?1 AND p.command_id=n.correlation_id AND p.actor_id=n.command_actor_id
        JOIN production_work w ON w.location_id=p.location_id AND w.id=p.unit_id
        WHERE n.event_type='production.rerouted'
        UNION
        SELECT b.ticket_id,i.station_snapshot FROM chosen n JOIN order_batches b ON b.location_id=?1 AND b.id=n.entity_id
        JOIN order_items i ON i.location_id=b.location_id AND i.batch_id=b.id WHERE n.event_type='order.submitted'
        UNION
        SELECT entity_id,NULL FROM chosen WHERE event_type='ticket.bill_requested'
      ), allowed AS (
        SELECT * FROM relevant WHERE ${canReadTickets} OR station_id IN (SELECT station_id FROM assigned)
      )
      SELECT n.event_id AS id,n.sequence,n.event_type AS type,n.created_at AS occurredAt,n.read_at AS readAt,
        (SELECT json_group_array(json_object('ticketNo',t.ticket_no,'position',t.position,
          'ticketId',CASE WHEN ${canReadTickets} THEN t.id END,
          'stationNames',json((SELECT json_group_array(s.name ORDER BY s.name) FROM stations s WHERE s.location_id=?1
            AND s.id IN (SELECT a.station_id FROM allowed a WHERE a.ticket_id=t.id)))) ORDER BY t.ticket_no)
         FROM tickets t WHERE t.location_id=?1 AND t.id IN (SELECT ticket_id FROM allowed)) AS tickets
      FROM chosen n`,
      ...scope(c),
      noticeId(c),
    ).first<{ tickets: string }>();
    if (!row) throw new ApiError('NOT_FOUND', 404);
    return json(c, { ...row, tickets: JSON.parse(row.tickets) as unknown[] });
  });

  app.patch('/api/v1/notifications/:id/read', async (c) => {
    const values = scope(c);
    const result = await statement(
      c.get('db'),
      `WITH ${scoped}
      UPDATE notifications SET read_at=COALESCE(read_at,?6)
      WHERE location_id=?1 AND recipient_id=?2 AND event_id=?5 AND EXISTS(SELECT 1 FROM inbox WHERE event_id=?5)
      RETURNING event_id AS id,read_at AS readAt`,
      ...values,
      noticeId(c),
      new Date(values[3]).toISOString(),
    ).first();
    if (!result) throw new ApiError('NOT_FOUND', 404);
    return json(c, result);
  });
}
