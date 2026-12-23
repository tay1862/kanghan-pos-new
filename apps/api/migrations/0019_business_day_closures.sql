CREATE TABLE business_day_closures (
  location_id TEXT NOT NULL,
  business_day_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  command_id TEXT NOT NULL,
  report_json TEXT NOT NULL CHECK(json_valid(report_json) AND json_extract(report_json,'$.id') IS business_day_id),
  PRIMARY KEY(location_id,business_day_id),
  UNIQUE(location_id,actor_id,command_id),
  FOREIGN KEY(location_id,business_day_id) REFERENCES business_days(location_id,id),
  FOREIGN KEY(location_id,actor_id,command_id) REFERENCES command_receipts(location_id,actor_id,command_id)
);
CREATE TRIGGER day_closure_no_replace BEFORE INSERT ON business_day_closures
WHEN EXISTS(SELECT 1 FROM business_day_closures WHERE location_id=NEW.location_id AND
  (business_day_id=NEW.business_day_id OR (actor_id=NEW.actor_id AND command_id=NEW.command_id)))
BEGIN SELECT RAISE(ABORT,'immutable_day_closure'); END;
CREATE TRIGGER day_closure_no_update BEFORE UPDATE ON business_day_closures
BEGIN SELECT RAISE(ABORT,'immutable_day_closure'); END;
CREATE TRIGGER day_closure_no_delete BEFORE DELETE ON business_day_closures
BEGIN SELECT RAISE(ABORT,'immutable_day_closure'); END;
