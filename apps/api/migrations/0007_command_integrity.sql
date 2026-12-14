-- Preserve older events with a NULL command_actor_id. New events link to the scoped receipt.
ALTER TABLE outbox_events ADD COLUMN command_actor_id TEXT REFERENCES user(id);

CREATE INDEX outbox_command_scope ON outbox_events(location_id, command_actor_id, correlation_id)
WHERE command_actor_id IS NOT NULL;

CREATE TRIGGER outbox_require_receipt BEFORE INSERT ON outbox_events
WHEN NEW.command_actor_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM command_receipts
  WHERE location_id=NEW.location_id AND actor_id=NEW.command_actor_id AND command_id=NEW.correlation_id
)
BEGIN SELECT RAISE(ABORT,'outbox_receipt_required'); END;

CREATE TRIGGER outbox_scope_immutable BEFORE UPDATE OF location_id, command_actor_id, correlation_id ON outbox_events
WHEN NEW.location_id IS NOT OLD.location_id OR NEW.command_actor_id IS NOT OLD.command_actor_id
  OR NEW.correlation_id IS NOT OLD.correlation_id
BEGIN SELECT RAISE(ABORT,'immutable_outbox_scope'); END;

CREATE TRIGGER command_receipt_no_update BEFORE UPDATE ON command_receipts
BEGIN SELECT RAISE(ABORT,'immutable_command_receipt'); END;

CREATE TRIGGER command_receipt_no_replace BEFORE INSERT ON command_receipts
WHEN EXISTS (
  SELECT 1 FROM command_receipts
  WHERE location_id=NEW.location_id AND actor_id=NEW.actor_id AND command_id=NEW.command_id
)
BEGIN SELECT RAISE(ABORT,'duplicate_command_receipt'); END;

CREATE TRIGGER command_receipt_outbox_reference BEFORE DELETE ON command_receipts
WHEN EXISTS (
  SELECT 1 FROM outbox_events
  WHERE location_id=OLD.location_id AND command_actor_id=OLD.actor_id AND correlation_id=OLD.command_id
)
BEGIN SELECT RAISE(ABORT,'outbox_receipt_required'); END;

CREATE TRIGGER audit_no_replace BEFORE INSERT ON audit_logs
WHEN EXISTS (SELECT 1 FROM audit_logs WHERE id=NEW.id)
BEGIN SELECT RAISE(ABORT,'immutable_audit'); END;

CREATE TRIGGER business_day_integer_insert BEFORE INSERT ON business_days
WHEN typeof(NEW.opening_float_lak)<>'integer'
BEGIN SELECT RAISE(ABORT,'opening_float_must_be_integer'); END;

CREATE TRIGGER business_day_integer_update BEFORE UPDATE OF opening_float_lak ON business_days
WHEN typeof(NEW.opening_float_lak)<>'integer'
BEGIN SELECT RAISE(ABORT,'opening_float_must_be_integer'); END;

CREATE TRIGGER counter_integer_insert BEFORE INSERT ON counters
WHEN typeof(NEW.value)<>'integer'
BEGIN SELECT RAISE(ABORT,'counter_must_be_integer'); END;

CREATE TRIGGER counter_integer_update BEFORE UPDATE OF value ON counters
WHEN typeof(NEW.value)<>'integer'
BEGIN SELECT RAISE(ABORT,'counter_must_be_integer'); END;
