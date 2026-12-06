CREATE TABLE organizations (
  id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE business_locations (
  id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL, timezone TEXT NOT NULL DEFAULT 'Asia/Vientiane',
  currency TEXT NOT NULL DEFAULT 'LAK' CHECK(currency='LAK'),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), UNIQUE(organization_id,name)
);
CREATE TABLE memberships (
  user_id TEXT NOT NULL REFERENCES user(id), location_id TEXT NOT NULL REFERENCES business_locations(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), PRIMARY KEY(location_id,user_id)
);
CREATE TABLE user_roles (
  location_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('OWNER','STAFF','PRODUCTION')),
  PRIMARY KEY(location_id,user_id,role), FOREIGN KEY(location_id,user_id) REFERENCES memberships(location_id,user_id)
);
CREATE TABLE stations (
  location_id TEXT NOT NULL REFERENCES business_locations(id), id TEXT NOT NULL, code TEXT NOT NULL,
  name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  PRIMARY KEY(location_id,id), UNIQUE(location_id,code)
);
CREATE TABLE station_assignments (
  location_id TEXT NOT NULL, station_id TEXT NOT NULL, user_id TEXT NOT NULL,
  PRIMARY KEY(location_id,user_id,station_id),
  FOREIGN KEY(location_id,station_id) REFERENCES stations(location_id,id),
  FOREIGN KEY(location_id,user_id) REFERENCES memberships(location_id,user_id)
);
CREATE VIEW active_roles AS
SELECT r.location_id,r.user_id,r.role FROM user_roles r
JOIN memberships m USING(location_id,user_id)
JOIN business_locations l ON l.id=r.location_id
JOIN organizations o ON o.id=l.organization_id
WHERE m.active=1 AND l.active=1 AND o.active=1;
CREATE TABLE business_days (
  location_id TEXT NOT NULL REFERENCES business_locations(id), id TEXT NOT NULL,
  business_date TEXT NOT NULL, opened_at TEXT NOT NULL, opened_by TEXT NOT NULL REFERENCES user(id),
  opening_float_lak INTEGER NOT NULL CHECK(opening_float_lak BETWEEN 0 AND 9007199254740991),
  status TEXT NOT NULL CHECK(status IN ('OPEN','CLOSED')),
  PRIMARY KEY(location_id,id), UNIQUE(location_id,business_date)
);
CREATE UNIQUE INDEX business_day_open ON business_days(location_id) WHERE status='OPEN';
CREATE TABLE counters (
  location_id TEXT NOT NULL REFERENCES business_locations(id), kind TEXT NOT NULL,
  value INTEGER NOT NULL CHECK(value BETWEEN 1 AND 9007199254740991), PRIMARY KEY(location_id,kind)
);
CREATE TABLE command_receipts (
  location_id TEXT NOT NULL REFERENCES business_locations(id), actor_id TEXT NOT NULL REFERENCES user(id),
  command_id TEXT NOT NULL, request_hash TEXT NOT NULL, result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  committed_at TEXT NOT NULL, PRIMARY KEY(location_id,actor_id,command_id)
);
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY NOT NULL, location_id TEXT NOT NULL REFERENCES business_locations(id),
  actor_id TEXT NOT NULL REFERENCES user(id), action TEXT NOT NULL, entity_id TEXT NOT NULL,
  request_id TEXT NOT NULL, command_id TEXT NOT NULL, created_at TEXT NOT NULL,
  before_json TEXT CHECK(before_json IS NULL OR json_valid(before_json)),
  after_json TEXT NOT NULL CHECK(json_valid(after_json)), reason TEXT,
  FOREIGN KEY(location_id,actor_id,command_id) REFERENCES command_receipts(location_id,actor_id,command_id)
);
CREATE INDEX audit_entity ON audit_logs(location_id,entity_id,created_at);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT,'immutable_audit'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT,'immutable_audit'); END;
CREATE TABLE outbox_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
  location_id TEXT NOT NULL REFERENCES business_locations(id), event_type TEXT NOT NULL,
  entity_id TEXT NOT NULL, entity_version INTEGER NOT NULL, correlation_id TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, published_at TEXT
);
CREATE INDEX outbox_cursor ON outbox_events(location_id,sequence);
-- Guard statements insert only on failure; production rows must never exist here.
CREATE TABLE command_guard (assertion INTEGER NOT NULL CHECK(assertion=1));
