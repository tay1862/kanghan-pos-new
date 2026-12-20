import { venueRole } from '@kanghan/contracts';
import { ApiError } from '../commands';
import type { C } from '../http';

export function scope(c: C) {
  const role = c.req.header('X-Kanghan-Role');
  if (role !== undefined && !venueRole.safeParse(role).success) throw new ApiError('INVALID_INPUT', 400);
  return [c.get('location'), c.get('actor'), c.get('session'), Date.now(), role ?? null] as const;
}

// All five parameters are evaluated inside each statement's own read or write snapshot.
export const scoped = `scoped AS (
  SELECT r.role FROM active_roles r JOIN session s ON s.user_id=r.user_id
  WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4 AND (?5 IS NULL OR r.role=?5)
), assigned AS (
  SELECT station_id FROM active_station_users WHERE location_id=?1 AND user_id=?2
    AND EXISTS(SELECT 1 FROM scoped WHERE role='PRODUCTION')
), inbox AS (
  SELECT n.event_id,e.sequence,e.event_type,e.entity_id,e.created_at,n.read_at,e.correlation_id,e.command_actor_id
  FROM visible_notifications n JOIN outbox_events e ON e.location_id=n.location_id AND e.id=n.event_id
  WHERE n.location_id=?1 AND n.recipient_id=?2 AND EXISTS(SELECT 1 FROM scoped)
    AND (?5 IS NULL OR e.event_type='production.ready'
      OR (?5='OWNER' AND e.event_type IN ('ticket.bill_requested','production.rerouted'))
      OR (?5='PRODUCTION' AND (e.event_type='order.submitted' OR
        (e.event_type='production.rerouted' AND EXISTS (
          SELECT 1 FROM production_events p WHERE p.location_id=?1 AND p.unit_id=e.entity_id
            AND p.version=e.entity_version AND (p.from_station_id IN (SELECT station_id FROM assigned)
              OR p.to_station_id IN (SELECT station_id FROM assigned)))))))
)`;

export const canReadTickets = "EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF'))";
export const isOwner = "EXISTS(SELECT 1 FROM scoped WHERE role='OWNER')";
export const floor = 'COALESCE((SELECT sequence FROM sync_floors WHERE location_id=?1),0)';
export const watermark = `MAX(${floor},COALESCE((SELECT MAX(sequence) FROM outbox_events WHERE location_id=?1),0))`;
export const unread = '(SELECT COUNT(*) FROM inbox WHERE read_at IS NULL)';
