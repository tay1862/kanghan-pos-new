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
