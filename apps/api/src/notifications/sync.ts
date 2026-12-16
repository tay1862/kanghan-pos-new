import { type ReplayEvent, replayQuery, venueRole } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, statement } from '../commands';
import { type Env, json } from '../http';
import { registerInbox } from './inbox';
import { canReadTickets, floor, isOwner, scope, scoped, unread, watermark } from './scope';

// Sync events are only refresh hints. Never project request keys, device IDs or business payloads.
const visibility = `CASE
  WHEN e.event_type IN ('business_day.opened','product.updated') THEN 1
  WHEN e.event_type IN ('ticket.bill_requested','production.ready','production.rerouted')
    THEN EXISTS(SELECT 1 FROM inbox WHERE event_id=e.id)
  WHEN e.event_type IN ('payment.recorded','payment.refunded') THEN ${isOwner}
  WHEN e.event_type IN ('ticket.created','ticket.closed','ticket.checkout_locked','bill.split','ticket.reopened') THEN ${canReadTickets}
  WHEN e.event_type IN ('ticket.moved','ticket.merged') THEN ${canReadTickets}
    OR EXISTS(SELECT 1 FROM production_work w WHERE w.location_id=?1 AND w.ticket_id=e.entity_id
      AND w.station_id IN (SELECT station_id FROM assigned))
  WHEN e.event_type='order.submitted' THEN ${canReadTickets} OR EXISTS(SELECT 1 FROM inbox WHERE event_id=e.id)
  WHEN e.event_type IN ('production.started','order.item_voided') THEN ${canReadTickets}
    OR EXISTS(SELECT 1 FROM production_events p WHERE p.location_id=?1 AND p.actor_id=e.command_actor_id
      AND p.command_id=e.correlation_id AND p.to_station_id IN (SELECT station_id FROM assigned))
  ELSE 0 END`;

export function registerSyncRoutes(app: Hono<Env>) {
  registerInbox(app);
  app.get('/api/v1/sync/snapshot', async (c) => {
    const role = c.req.header('X-Kanghan-Role');
    if (role !== undefined && !venueRole.safeParse(role).success) throw new ApiError('INVALID_INPUT', 400);
    // Restrict the selected view before pagination. The active role is verified again inside this read.
    // Return a consistent starting cursor with bounded work and unread counts.
    const row = await statement(
      c.get('db'),
      `WITH ${scoped},
      tickets_page AS (
        SELECT t.id,t.ticket_no,t.position,t.status,t.version FROM tickets t JOIN business_days d
          ON d.location_id=t.location_id AND d.id=t.business_day_id
        WHERE t.location_id=?1 AND d.status='OPEN' AND t.status IN ('OPEN','BILL_REQUESTED','CHECKOUT')
          AND (?5 IS NULL OR ?5 IN ('OWNER','STAFF')) AND ${canReadTickets} ORDER BY t.ticket_no LIMIT 51
      ), units_page AS (
        SELECT id,ticket_id,position,station_id,status,version,submitted_at FROM production_work
        WHERE location_id=?1 AND day_status='OPEN' AND ticket_status NOT IN ('CANCELLED','MERGED')
          AND status IN ('PENDING','PREPARING') AND (
            ((?5 IS NULL OR ?5='OWNER') AND ${isOwner})
            OR ((?5 IS NULL OR ?5='PRODUCTION') AND station_id IN (SELECT station_id FROM assigned)))
        ORDER BY submitted_at,id LIMIT 51
      )
      SELECT ${watermark} AS watermark,${unread} AS unreadCount,
        (SELECT json_group_array(json_object('id',id,'ticketNo',ticket_no,'position',position,'status',status,
          'version',version) ORDER BY ticket_no) FROM tickets_page) AS tickets,
        (SELECT json_group_array(json_object('id',id,'ticketId',ticket_id,'position',position,'stationId',station_id,
          'status',status,'version',version) ORDER BY submitted_at,id) FROM units_page) AS units
      WHERE EXISTS(SELECT 1 FROM scoped WHERE ?5 IS NULL OR role=?5)`,
      ...scope(c),
      role ?? null,
    ).first<{ watermark: number; unreadCount: number; tickets: string; units: string }>();
    if (!row) throw new ApiError('FORBIDDEN', 403);
    const tickets = JSON.parse(row.tickets) as unknown[];
    const units = JSON.parse(row.units) as unknown[];
    return json(c, {
      watermark: row.watermark,
      unreadCount: row.unreadCount,
      tickets: tickets.slice(0, 50),
      units: units.slice(0, 50),
      ticketsTruncated: tickets.length > 50,
      unitsTruncated: units.length > 50,
    });
  });

  app.get('/api/v1/sync/events', async (c) => {
    const query = replayQuery.safeParse(c.req.query());
    if (!query.success) throw new ApiError('INVALID_INPUT', 400);
    const { after = 0, limit = 50 } = query.data;
    const page = await statement(
      c.get('db'),
      `WITH ${scoped},
      scanned AS (SELECT id,sequence,event_type,created_at,entity_id,command_actor_id,correlation_id
        FROM outbox_events WHERE location_id=?1 AND sequence>?5 ORDER BY sequence LIMIT ?6)
      SELECT ${floor} AS floor,${watermark} AS watermark,
        (SELECT json_group_array(json_object('sequence',e.sequence,'eventId',e.id,'type',e.event_type,
          'occurredAt',e.created_at,'visible',${visibility}) ORDER BY e.sequence) FROM scanned e) AS records
      WHERE EXISTS(SELECT 1 FROM scoped)`,
      ...scope(c),
      after,
      limit + 1,
    ).first<{ floor: number; watermark: number; records: string }>();
    if (!page) throw new ApiError('FORBIDDEN', 403);
    if (after < page.floor || after > page.watermark) {
      return json(c, {
        events: [],
        nextCursor: page.watermark,
        watermark: page.watermark,
        hasMore: false,
        resyncRequired: true,
      });
    }
    const raw = JSON.parse(page.records) as (Pick<ReplayEvent, 'eventId' | 'type' | 'occurredAt' | 'sequence'> & {
      visible: number;
    })[];
    const hasMore = raw.length > limit;
    const window = raw.slice(0, limit);
    // Advance over hidden rows. An empty, full window can still have more pages.
    const events = window
      .filter((e) => e.visible)
      .map(({ eventId, type, sequence, occurredAt }) => ({
        eventId,
        type,
        sequence,
        occurredAt,
        schemaVersion: 1,
        locationId: c.get('location'),
      }));
    return json(c, {
      events,
      nextCursor: hasMore ? window[limit - 1].sequence : page.watermark,
      watermark: page.watermark,
      hasMore,
      resyncRequired: false,
    });
  });
}
