-- Persist one inbox entry per eligible recipient in the originating transaction.
-- Historical outbox rows are not backfilled: past membership cannot safely be inferred.
CREATE UNIQUE INDEX outbox_location_event ON outbox_events(location_id,id);
CREATE TABLE notifications (
  location_id TEXT NOT NULL, recipient_id TEXT NOT NULL, event_id TEXT NOT NULL,
  read_at TEXT, PRIMARY KEY(location_id,recipient_id,event_id),
  FOREIGN KEY(location_id,recipient_id) REFERENCES memberships(location_id,user_id),
  FOREIGN KEY(location_id,event_id) REFERENCES outbox_events(location_id,id) ON DELETE RESTRICT
);
CREATE TRIGGER notify_scoped_event AFTER INSERT ON outbox_events
WHEN NEW.event_type IN ('production.ready','ticket.bill_requested','order.submitted')
BEGIN
  INSERT INTO notifications(location_id,recipient_id,event_id)
    SELECT NEW.location_id,r.user_id,NEW.id FROM active_roles r
    WHERE r.location_id=NEW.location_id AND
      (NEW.event_type='production.ready'
        OR (NEW.event_type='ticket.bill_requested' AND r.role='OWNER')
        OR (NEW.event_type='order.submitted' AND r.role='PRODUCTION' AND EXISTS (
          SELECT 1 FROM order_items i JOIN station_assignments a
            ON a.location_id=i.location_id AND a.station_id=i.station_snapshot AND a.user_id=r.user_id
          WHERE i.location_id=NEW.location_id AND i.batch_id=NEW.entity_id
        )))
    GROUP BY r.user_id;
END;
