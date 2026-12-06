CREATE TABLE tickets (
  location_id TEXT NOT NULL, id TEXT NOT NULL, business_day_id TEXT NOT NULL,
  ticket_no INTEGER NOT NULL CHECK(ticket_no BETWEEN 1 AND 9007199254740991),
  position TEXT NOT NULL CHECK(length(position) BETWEEN 1 AND 80),
  guest_count INTEGER CHECK(guest_count BETWEEN 1 AND 999), note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=250),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','BILL_REQUESTED','CHECKOUT','CLOSED','MERGED','CANCELLED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  created_by TEXT NOT NULL REFERENCES user(id), created_at TEXT NOT NULL,
  PRIMARY KEY(location_id,id), UNIQUE(location_id,ticket_no),
  FOREIGN KEY(location_id,business_day_id) REFERENCES business_days(location_id,id)
);
CREATE INDEX ticket_position ON tickets(location_id,business_day_id,position,status);
CREATE TABLE ticket_location_history (
  id TEXT PRIMARY KEY NOT NULL, location_id TEXT NOT NULL, ticket_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES user(id), old_position TEXT NOT NULL, new_position TEXT NOT NULL, created_at TEXT NOT NULL,
  FOREIGN KEY(location_id,ticket_id) REFERENCES tickets(location_id,id)
);
