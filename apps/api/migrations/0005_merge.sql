CREATE TABLE ticket_merges (
  location_id TEXT NOT NULL, source_id TEXT NOT NULL, target_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES user(id), created_at TEXT NOT NULL,
  PRIMARY KEY(location_id,source_id), FOREIGN KEY(location_id,source_id) REFERENCES tickets(location_id,id),
  FOREIGN KEY(location_id,target_id) REFERENCES tickets(location_id,id), CHECK(source_id<>target_id)
);
