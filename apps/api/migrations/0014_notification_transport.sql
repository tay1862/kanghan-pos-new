CREATE TABLE realtime_grants (
  digest TEXT PRIMARY KEY NOT NULL CHECK(length(digest)=64),
  location_id TEXT NOT NULL REFERENCES business_locations(id),
  actor_id TEXT NOT NULL REFERENCES user(id),
  session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  UNIQUE(location_id,session_id)
);
CREATE INDEX realtime_grant_expiry ON realtime_grants(expires_at);
CREATE INDEX realtime_grant_session ON realtime_grants(session_id);

CREATE TABLE push_devices (
  id TEXT PRIMARY KEY NOT NULL,
  location_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  installation_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK(platform IN ('ios','android')),
  locale TEXT NOT NULL CHECK(locale IN ('lo','th','en')),
  token_digest TEXT NOT NULL CHECK(length(token_digest)=64),
  token_cipher TEXT,
  device_version INTEGER NOT NULL DEFAULT 1 CHECK(device_version BETWEEN 1 AND 9007199254740991),
  touched_at INTEGER NOT NULL,
  revoked_by_owner INTEGER NOT NULL DEFAULT 0 CHECK(revoked_by_owner IN (0,1)),
  provider_invalid INTEGER NOT NULL DEFAULT 0 CHECK(provider_invalid IN (0,1)),
  CHECK((revoked_by_owner=0 AND provider_invalid=0 AND token_cipher IS NOT NULL)
    OR ((revoked_by_owner=1 OR provider_invalid=1) AND token_cipher IS NULL)),
  UNIQUE(location_id,session_id,installation_id),
  UNIQUE(location_id,token_digest),
  FOREIGN KEY(location_id,actor_id) REFERENCES memberships(location_id,user_id) ON DELETE CASCADE
);
CREATE INDEX push_device_session ON push_devices(session_id);
CREATE INDEX push_device_actor ON push_devices(location_id,actor_id);
CREATE INDEX push_device_digest ON push_devices(token_digest);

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
CREATE VIEW notification_devices AS
SELECT n.location_id,n.recipient_id,n.event_id,e.event_type,d.id AS device_id,d.device_version,
  CAST(strftime('%s',e.created_at) AS INTEGER)*1000 AS created_at
FROM notifications n JOIN outbox_events e ON e.location_id=n.location_id AND e.id=n.event_id
JOIN push_devices d ON d.location_id=n.location_id AND d.actor_id=n.recipient_id
JOIN session s ON s.id=d.session_id AND s.user_id=d.actor_id
WHERE d.revoked_by_owner=0 AND d.provider_invalid=0 AND d.token_cipher IS NOT NULL
  AND s.expires_at>CAST(strftime('%s',e.created_at) AS INTEGER)*1000;

CREATE TRIGGER enqueue_push_notice AFTER INSERT ON notifications
BEGIN INSERT INTO push_delivery_jobs(location_id,actor_id,event_id,event_type,device_id,device_version,created_at,next_at)
  SELECT location_id,recipient_id,event_id,event_type,device_id,device_version,created_at,created_at
  FROM notification_devices
  WHERE location_id=NEW.location_id AND event_id=NEW.event_id AND recipient_id=NEW.recipient_id; INSERT INTO notification_guard(assertion)
  SELECT 0 WHERE EXISTS (
    SELECT device_id,device_version FROM notification_devices WHERE location_id=NEW.location_id
      AND event_id=NEW.event_id AND recipient_id=NEW.recipient_id
    EXCEPT SELECT device_id,device_version FROM push_delivery_jobs WHERE location_id=NEW.location_id
      AND event_id=NEW.event_id AND actor_id=NEW.recipient_id
  ); END;
