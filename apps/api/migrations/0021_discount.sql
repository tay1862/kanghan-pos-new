-- Discount snapshots are append-only and apply to current ticket portions,
-- not today's catalog prices. A later unpaid reopen invalidates the snapshot;
-- the Owner must explicitly review and set the discount again.
CREATE TABLE ticket_discounts (
  location_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  ticket_version INTEGER NOT NULL CHECK(typeof(ticket_version)='integer' AND ticket_version BETWEEN 2 AND 9007199254740991),
  mode TEXT NOT NULL CHECK(mode IN ('FIXED','PERCENT')),
  input_value INTEGER NOT NULL CHECK(typeof(input_value)='integer' AND input_value>=0 AND input_value<=9007199254740991),
  gross_lak INTEGER NOT NULL CHECK(typeof(gross_lak)='integer' AND gross_lak>=0 AND gross_lak<=9007199254740991),
  discount_lak INTEGER NOT NULL CHECK(typeof(discount_lak)='integer' AND discount_lak BETWEEN 0 AND gross_lak),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 250),
  actor_id TEXT NOT NULL,
  command_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(location_id,ticket_id,ticket_version),
  UNIQUE(location_id,actor_id,command_id),
  FOREIGN KEY(location_id,ticket_id) REFERENCES tickets(location_id,id),
  FOREIGN KEY(location_id,actor_id,command_id) REFERENCES command_receipts(location_id,actor_id,command_id),
  CHECK((mode='FIXED' AND input_value=discount_lak) OR (mode='PERCENT' AND input_value<=10000))
);
CREATE TABLE ticket_discount_units (
  location_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  ticket_version INTEGER NOT NULL,
  unit_id TEXT NOT NULL,
  gross_lak INTEGER NOT NULL CHECK(typeof(gross_lak)='integer' AND gross_lak>=0 AND gross_lak<=9007199254740991),
  discount_lak INTEGER NOT NULL CHECK(typeof(discount_lak)='integer' AND discount_lak BETWEEN 0 AND gross_lak),
  PRIMARY KEY(location_id,ticket_id,ticket_version,unit_id),
  FOREIGN KEY(location_id,ticket_id,ticket_version) REFERENCES ticket_discounts(location_id,ticket_id,ticket_version),
  FOREIGN KEY(location_id,unit_id) REFERENCES production_units(location_id,id)
);
CREATE TRIGGER ticket_discount_guard BEFORE INSERT ON ticket_discounts
WHEN EXISTS (SELECT 1 FROM ticket_discounts x WHERE x.location_id=NEW.location_id AND
  ((x.ticket_id=NEW.ticket_id AND x.ticket_version=NEW.ticket_version)
   OR (x.actor_id=NEW.actor_id AND x.command_id=NEW.command_id)))
 OR NOT EXISTS (
  SELECT 1 FROM ticket_billing_state t
  JOIN active_roles r ON r.location_id=t.location_id AND r.user_id=NEW.actor_id AND r.role='OWNER'
  JOIN audit_logs a ON a.location_id=t.location_id AND a.actor_id=NEW.actor_id AND a.command_id=NEW.command_id
  WHERE t.location_id=NEW.location_id AND t.id=NEW.ticket_id AND t.version=NEW.ticket_version
    AND t.status='CHECKOUT' AND t.day_status='OPEN' AND t.units_balanced
    AND t.live_count=t.allocation_count AND t.subtotal_lak=NEW.gross_lak
    AND NOT EXISTS(SELECT 1 FROM payment_entries p WHERE p.location_id=t.location_id AND p.ticket_id=t.id)
    AND a.action='billing.discount' AND a.entity_id=t.id AND a.reason=NEW.reason
    AND json_extract(a.after_json,'$.version')=NEW.ticket_version
    AND json_extract(a.after_json,'$.itemSubtotalLak')=NEW.gross_lak
    AND COALESCE(json_extract(a.after_json,'$.discountLak'),0)=NEW.discount_lak
 )
BEGIN SELECT RAISE(ABORT,'invalid_discount_snapshot'); END;
CREATE TRIGGER ticket_discount_no_update BEFORE UPDATE ON ticket_discounts
BEGIN SELECT RAISE(ABORT,'immutable_discount'); END;
CREATE TRIGGER ticket_discount_no_delete BEFORE DELETE ON ticket_discounts
BEGIN SELECT RAISE(ABORT,'immutable_discount'); END;
CREATE TRIGGER discount_unit_guard BEFORE INSERT ON ticket_discount_units
WHEN EXISTS (SELECT 1 FROM ticket_discount_units x WHERE x.location_id=NEW.location_id
 AND x.ticket_id=NEW.ticket_id AND x.ticket_version=NEW.ticket_version AND x.unit_id=NEW.unit_id)
 OR NOT EXISTS (
  SELECT 1 FROM ticket_discounts d
  JOIN tickets t ON t.location_id=d.location_id AND t.id=d.ticket_id AND t.version=d.ticket_version
  JOIN bills b ON b.location_id=t.location_id AND b.ticket_id=t.id AND b.status='OPEN'
  JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id AND a.active=1
  WHERE d.location_id=NEW.location_id AND d.ticket_id=NEW.ticket_id AND d.ticket_version=NEW.ticket_version
    AND t.status='CHECKOUT' AND a.unit_id=NEW.unit_id AND a.base_lak=NEW.gross_lak
    AND NOT EXISTS (SELECT 1 FROM payment_entries p WHERE p.location_id=t.location_id AND p.ticket_id=t.id)
 )
BEGIN SELECT RAISE(ABORT,'invalid_discount_unit'); END;
CREATE TRIGGER discount_unit_no_update BEFORE UPDATE ON ticket_discount_units
BEGIN SELECT RAISE(ABORT,'immutable_discount_unit'); END;
CREATE TRIGGER discount_unit_no_delete BEFORE DELETE ON ticket_discount_units
BEGIN SELECT RAISE(ABORT,'immutable_discount_unit'); END;

CREATE VIEW active_ticket_discount AS
SELECT d.*
FROM ticket_discounts d
JOIN tickets t ON t.location_id=d.location_id AND t.id=d.ticket_id AND t.status IN ('CHECKOUT','CLOSED')
WHERE d.ticket_version=(SELECT MAX(x.ticket_version) FROM ticket_discounts x
  WHERE x.location_id=d.location_id AND x.ticket_id=d.ticket_id)
  AND NOT EXISTS (SELECT 1 FROM audit_logs a
    WHERE a.location_id=d.location_id AND a.entity_id=d.ticket_id AND a.action='billing.reopen'
      AND json_extract(a.after_json,'$.version')>d.ticket_version);

CREATE VIEW active_discount_units AS
SELECT u.* FROM ticket_discount_units u JOIN active_ticket_discount d
 ON d.location_id=u.location_id AND d.ticket_id=u.ticket_id AND d.ticket_version=u.ticket_version;

-- 0020 defines the combined ledger in the refund branch. This fallback makes
-- 0021 independently runnable for an isolated QA branch only.
CREATE VIEW IF NOT EXISTS payment_ledger AS SELECT * FROM payment_entries;

-- All financial guards and tender limits use net bill amounts, while the
-- ticket and production views retain immutable gross item prices.
DROP VIEW bill_balances;
CREATE VIEW bill_balances AS
SELECT b.location_id,b.ticket_id,b.id AS bill_id,b.status,b.part_number,
  (SELECT COALESCE(SUM(a.base_lak-COALESCE(d.discount_lak,0)),0) FROM bill_allocations a
    LEFT JOIN active_discount_units d ON d.location_id=a.location_id AND d.ticket_id=b.ticket_id AND d.unit_id=a.unit_id
    WHERE a.location_id=b.location_id AND a.bill_id=b.id AND a.active=1) AS subtotal,
  (SELECT COALESCE(SUM(e.cash_lak+e.transfer_lak),0) FROM payment_ledger e
    WHERE e.location_id=b.location_id AND e.bill_id=b.id AND e.kind='PAYMENT') AS paid,
  (SELECT COALESCE(SUM(e.cash_lak+e.transfer_lak),0) FROM payment_ledger e
    WHERE e.location_id=b.location_id AND e.bill_id=b.id AND e.kind='REFUND') AS refunded
FROM current_bills b WHERE b.status IN ('OPEN','PAID');
