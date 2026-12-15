import type { C } from '../http';

export const scope = (c: C) => [c.get('location'), c.get('actor'), c.get('session'), Date.now()] as const;

// These four parameters are evaluated inside each statement's own read or write snapshot.
export const scoped = `scoped AS (
  SELECT r.role FROM active_roles r JOIN session s ON s.user_id=r.user_id
  WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4
), assigned AS (
  SELECT station_id FROM active_station_users WHERE location_id=?1 AND user_id=?2
), inbox AS (
  SELECT n.event_id,e.sequence,e.event_type,e.entity_id,e.created_at,n.read_at,e.correlation_id,e.command_actor_id
  FROM visible_notifications n JOIN outbox_events e ON e.location_id=n.location_id AND e.id=n.event_id
  WHERE n.location_id=?1 AND n.recipient_id=?2 AND EXISTS(SELECT 1 FROM scoped)
)`;

export const canReadTickets = "EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF'))";
export const isOwner = "EXISTS(SELECT 1 FROM scoped WHERE role='OWNER')";
export const floor = 'COALESCE((SELECT sequence FROM sync_floors WHERE location_id=?1),0)';
export const watermark = `MAX(${floor},COALESCE((SELECT MAX(sequence) FROM outbox_events WHERE location_id=?1),0))`;
export const unread = '(SELECT COUNT(*) FROM inbox WHERE read_at IS NULL)';
