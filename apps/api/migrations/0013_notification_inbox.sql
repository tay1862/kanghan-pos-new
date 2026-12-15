-- Rows created before this migration lack an audience snapshot. Never infer past recipients.
CREATE TABLE sync_floors (
  location_id TEXT PRIMARY KEY NOT NULL REFERENCES business_locations(id),
  sequence INTEGER NOT NULL CHECK(sequence>=0)
);
INSERT INTO sync_floors(location_id,sequence)
  SELECT location_id,MAX(sequence) FROM outbox_events GROUP BY location_id;
CREATE TRIGGER advance_sync_floor AFTER DELETE ON outbox_events
BEGIN INSERT INTO sync_floors(location_id,sequence) VALUES(OLD.location_id,OLD.sequence)
  ON CONFLICT(location_id) DO UPDATE SET sequence=MAX(sequence,excluded.sequence); END;

CREATE UNIQUE INDEX outbox_location_event ON outbox_events(location_id,id);
CREATE TABLE notifications (
  location_id TEXT NOT NULL, recipient_id TEXT NOT NULL, event_id TEXT NOT NULL,
  read_at TEXT, PRIMARY KEY(location_id,recipient_id,event_id),
  FOREIGN KEY(location_id,recipient_id) REFERENCES memberships(location_id,user_id),
  FOREIGN KEY(location_id,event_id) REFERENCES outbox_events(location_id,id) ON DELETE RESTRICT
);
CREATE INDEX notification_event ON notifications(location_id,event_id);
CREATE INDEX notification_unread ON notifications(location_id,recipient_id) WHERE read_at IS NULL;

CREATE VIEW active_station_users AS
SELECT a.location_id,a.user_id,a.station_id
FROM station_assignments a JOIN stations s ON s.location_id=a.location_id AND s.id=a.station_id
JOIN active_roles r ON r.location_id=a.location_id AND r.user_id=a.user_id AND r.role='PRODUCTION'
WHERE s.active=1 AND s.archived_at IS NULL;

-- One membership can have multiple roles, assignments or products on the same batch.
-- Evaluate eligibility once at commit and again at read or dispatch time.
CREATE VIEW notification_audience AS
SELECT e.location_id,e.id AS event_id,m.user_id AS recipient_id
FROM outbox_events e JOIN memberships m ON m.location_id=e.location_id
WHERE e.event_type IN ('order.submitted','production.ready','ticket.bill_requested','production.rerouted')
  AND EXISTS (
    SELECT 1 FROM active_roles r WHERE r.location_id=e.location_id AND r.user_id=m.user_id AND (
      e.event_type='production.ready'
      OR (e.event_type IN ('ticket.bill_requested','production.rerouted') AND r.role='OWNER')
      OR (e.event_type='order.submitted' AND r.role='PRODUCTION' AND EXISTS (
        SELECT 1 FROM order_items i JOIN active_station_users a ON a.location_id=i.location_id
          AND a.station_id=i.station_snapshot AND a.user_id=m.user_id
        WHERE i.location_id=e.location_id AND i.batch_id=e.entity_id))
      OR (e.event_type='production.rerouted' AND r.role='PRODUCTION' AND EXISTS (
        SELECT 1 FROM production_events p JOIN active_station_users a ON a.location_id=p.location_id
          AND a.station_id IN (p.from_station_id,p.to_station_id) AND a.user_id=m.user_id
        WHERE p.location_id=e.location_id AND p.unit_id=e.entity_id AND p.version=e.entity_version))
    )
  );

CREATE VIEW visible_notifications AS
SELECT n.* FROM notifications n JOIN notification_audience a USING(location_id,event_id,recipient_id);

-- Validate fan-out in this migration, so earlier database versions do not require future tables.
CREATE TABLE notification_guard (
  assertion INTEGER NOT NULL CONSTRAINT notification_incomplete CHECK(assertion=1)
);
CREATE TRIGGER notify_recipients AFTER INSERT ON outbox_events
WHEN NEW.event_type IN ('order.submitted','production.ready','ticket.bill_requested','production.rerouted')
BEGIN INSERT INTO notifications(location_id,recipient_id,event_id)
  SELECT location_id,recipient_id,event_id FROM notification_audience
  WHERE location_id=NEW.location_id AND event_id=NEW.id; INSERT INTO notification_guard(assertion)
  SELECT 0 WHERE EXISTS (
    SELECT recipient_id FROM notification_audience WHERE location_id=NEW.location_id AND event_id=NEW.id
    EXCEPT SELECT recipient_id FROM notifications WHERE location_id=NEW.location_id AND event_id=NEW.id
  ); END;

CREATE TRIGGER notification_fixed BEFORE UPDATE ON notifications
WHEN NEW.location_id<>OLD.location_id OR NEW.recipient_id<>OLD.recipient_id OR NEW.event_id<>OLD.event_id
  OR (OLD.read_at IS NOT NULL AND NEW.read_at IS NOT OLD.read_at)
BEGIN SELECT RAISE(ABORT,'immutable_notification'); END;
CREATE TRIGGER notification_no_replace BEFORE INSERT ON notifications
WHEN EXISTS(SELECT 1 FROM notifications n WHERE n.location_id=NEW.location_id
  AND n.recipient_id=NEW.recipient_id AND n.event_id=NEW.event_id)
BEGIN SELECT RAISE(ABORT,'immutable_notification'); END;
CREATE TRIGGER notification_no_delete BEFORE DELETE ON notifications
BEGIN SELECT RAISE(ABORT,'immutable_notification'); END;
