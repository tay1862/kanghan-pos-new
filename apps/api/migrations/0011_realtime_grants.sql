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
