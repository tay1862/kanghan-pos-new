-- Global authentication identities can only be managed at the branch that provisioned them.
CREATE TABLE managed_staff (
  user_id TEXT PRIMARY KEY NOT NULL,
  location_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version BETWEEN 1 AND 9007199254740991),
  FOREIGN KEY(location_id,user_id) REFERENCES memberships(location_id,user_id)
);
CREATE INDEX managed_staff_location ON managed_staff(location_id,user_id);
