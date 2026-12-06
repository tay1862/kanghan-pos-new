CREATE TABLE push_delivery_jobs (
  id INTEGER PRIMARY KEY NOT NULL,
  location_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK(event_type IN ('production.ready','order.submitted','ticket.bill_requested','production.rerouted')),
  device_id TEXT NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
  device_version INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'QUEUED' CHECK(state IN ('QUEUED','ACCEPTED','PROVIDER_ACK','DROPPED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  receipt_checks INTEGER NOT NULL DEFAULT 0,
  provider_ticket TEXT,
  failure_code TEXT,
  created_at INTEGER NOT NULL,
  next_at INTEGER NOT NULL,
  lease_id TEXT,
  lease_until INTEGER,
  UNIQUE(location_id,event_id,device_id,device_version),
  FOREIGN KEY(location_id,actor_id,event_id) REFERENCES notifications(location_id,recipient_id,event_id)
);
CREATE INDEX push_delivery_device ON push_delivery_jobs(device_id);
CREATE INDEX push_delivery_due ON push_delivery_jobs(state,next_at);
CREATE INDEX push_delivery_notice ON push_delivery_jobs(location_id,actor_id,event_id);
CREATE TRIGGER enqueue_push_notice AFTER INSERT ON notifications
BEGIN
  INSERT INTO push_delivery_jobs(location_id,actor_id,event_id,event_type,device_id,device_version,created_at,next_at)
    SELECT NEW.location_id,NEW.recipient_id,NEW.event_id,e.event_type,d.id,d.device_version,
      CAST(strftime('%s',e.created_at) AS INTEGER)*1000,CAST(strftime('%s',e.created_at) AS INTEGER)*1000
    FROM outbox_events e JOIN push_devices d ON d.location_id=e.location_id AND d.actor_id=NEW.recipient_id
    JOIN session s ON s.id=d.session_id AND s.user_id=d.actor_id
    WHERE e.location_id=NEW.location_id AND e.id=NEW.event_id
      AND d.revoked_by_owner=0 AND d.provider_invalid=0 AND d.token_cipher IS NOT NULL
      AND s.expires_at>CAST(strftime('%s',e.created_at) AS INTEGER)*1000
      AND e.event_type IN ('production.ready','order.submitted','ticket.bill_requested','production.rerouted');
END;
