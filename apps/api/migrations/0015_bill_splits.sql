-- A split keeps the original bill and allocations. A later reopen retires the
-- children and reuses that root. No historical rows need to be rewritten.
CREATE TABLE bill_split_parts (
  location_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  split_version INTEGER NOT NULL CHECK(typeof(split_version)='integer' AND split_version>1),
  position INTEGER NOT NULL CHECK(typeof(position)='integer' AND position BETWEEN 1 AND 999),
  parent_id TEXT NOT NULL,
  bill_id TEXT NOT NULL CHECK(parent_id<>bill_id),
  PRIMARY KEY(location_id,bill_id),
  UNIQUE(location_id,ticket_id,split_version,position),
  FOREIGN KEY(location_id,ticket_id) REFERENCES tickets(location_id,id),
  FOREIGN KEY(location_id,parent_id) REFERENCES bills(location_id,id),
  FOREIGN KEY(location_id,bill_id) REFERENCES bills(location_id,id)
);
CREATE INDEX ticket_bills ON bills(location_id,ticket_id,status);
CREATE INDEX billing_audit_command ON audit_logs(location_id,actor_id,command_id);

-- Only retired children of a known split are history. A legacy cancelled
-- bill or an unknown superseded bill must still block financial operations.
CREATE VIEW current_bills AS
SELECT b.*,p.parent_id,p.split_version,p.position AS part_number
FROM bills b LEFT JOIN bill_split_parts p ON p.location_id=b.location_id AND p.bill_id=b.id
WHERE b.status<>'CANCELLED' OR p.bill_id IS NULL;

CREATE TRIGGER split_part_validate BEFORE INSERT ON bill_split_parts
WHEN EXISTS (SELECT 1 FROM bill_split_parts WHERE location_id=NEW.location_id AND
      (bill_id=NEW.bill_id OR (ticket_id=NEW.ticket_id AND split_version=NEW.split_version AND position=NEW.position)))
  OR NOT EXISTS (
    SELECT 1 FROM tickets t JOIN current_bills b ON b.location_id=t.location_id AND b.ticket_id=t.id
      JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
    WHERE t.location_id=NEW.location_id AND t.id=NEW.ticket_id AND t.status='CHECKOUT'
      AND t.version=NEW.split_version AND d.status='OPEN' AND b.id=NEW.parent_id
      AND b.status='SUPERSEDED' AND b.parent_id IS NULL)
BEGIN SELECT RAISE(ABORT,'invalid_split_part'); END;
CREATE TRIGGER split_part_no_update BEFORE UPDATE ON bill_split_parts
BEGIN SELECT RAISE(ABORT,'immutable_split_part'); END;
CREATE TRIGGER split_part_no_delete BEFORE DELETE ON bill_split_parts
BEGIN SELECT RAISE(ABORT,'immutable_split_part'); END;

-- The FK to the child is checked at statement end, after this trigger.
CREATE TRIGGER create_child_bill AFTER INSERT ON bill_split_parts
BEGIN INSERT INTO bills(location_id,id,ticket_id) VALUES(NEW.location_id,NEW.bill_id,NEW.ticket_id); END;

-- Replace the single-open-bill index with the same rule for roots and a
-- narrow exception for children registered by the current checkout.
DROP INDEX one_open_bill_per_ticket;
CREATE TRIGGER bill_open_guard BEFORE INSERT ON bills
WHEN EXISTS (SELECT 1 FROM bills WHERE location_id=NEW.location_id AND id=NEW.id)
 OR (NEW.status='OPEN' AND EXISTS (
    SELECT 1 FROM current_bills WHERE location_id=NEW.location_id AND ticket_id=NEW.ticket_id
  ) AND NOT EXISTS (
    SELECT 1 FROM bill_split_parts p JOIN tickets t ON t.location_id=p.location_id AND t.id=p.ticket_id
    WHERE p.location_id=NEW.location_id AND p.bill_id=NEW.id AND p.ticket_id=NEW.ticket_id
      AND t.status='CHECKOUT' AND t.version=p.split_version
  ))
BEGIN SELECT RAISE(ABORT,'invalid_open_bill'); END;

CREATE TRIGGER bill_identity_fixed BEFORE UPDATE OF location_id,id,ticket_id ON bills
WHEN NEW.location_id<>OLD.location_id OR NEW.id<>OLD.id OR NEW.ticket_id<>OLD.ticket_id
BEGIN SELECT RAISE(ABORT,'immutable_bill'); END;
CREATE TRIGGER bill_reopen_guard BEFORE UPDATE OF status ON bills
WHEN NEW.status='OPEN' AND OLD.status<>'OPEN' AND (
  EXISTS (SELECT 1 FROM bill_split_parts WHERE location_id=NEW.location_id AND bill_id=NEW.id)
  OR EXISTS (SELECT 1 FROM current_bills WHERE location_id=NEW.location_id AND ticket_id=NEW.ticket_id AND id<>NEW.id))
BEGIN SELECT RAISE(ABORT,'invalid_bill_reopen'); END;

CREATE TRIGGER split_allocation_history BEFORE UPDATE ON bill_allocations
WHEN EXISTS (SELECT 1 FROM bill_split_parts WHERE location_id=OLD.location_id AND bill_id=OLD.bill_id)
  AND (NEW.location_id<>OLD.location_id OR NEW.bill_id<>OLD.bill_id OR NEW.unit_id<>OLD.unit_id
    OR NEW.base_lak<>OLD.base_lak OR NEW.active>OLD.active)
BEGIN SELECT RAISE(ABORT,'immutable_split_amount'); END;
CREATE TRIGGER split_allocation_no_delete BEFORE DELETE ON bill_allocations
WHEN EXISTS (SELECT 1 FROM bill_split_parts WHERE location_id=OLD.location_id AND bill_id=OLD.bill_id)
BEGIN SELECT RAISE(ABORT,'immutable_split_amount'); END;
CREATE TRIGGER split_allocation_origin BEFORE INSERT ON bill_allocations
WHEN EXISTS (SELECT 1 FROM bill_split_parts WHERE location_id=NEW.location_id AND bill_id=NEW.bill_id)
 AND (NEW.active<>1 OR EXISTS (
     SELECT 1 FROM bill_allocations WHERE location_id=NEW.location_id AND bill_id=NEW.bill_id AND unit_id=NEW.unit_id)
   OR NOT EXISTS (
     SELECT 1 FROM bill_split_parts p JOIN tickets t ON t.location_id=p.location_id AND t.id=p.ticket_id
     JOIN bills b ON b.location_id=p.location_id AND b.id=p.bill_id
     JOIN bill_allocations a ON a.location_id=p.location_id AND a.bill_id=p.parent_id
     WHERE p.location_id=NEW.location_id AND p.bill_id=NEW.bill_id AND t.status='CHECKOUT'
       AND t.version=p.split_version AND b.status='OPEN' AND a.active=0
       AND a.unit_id=NEW.unit_id AND a.base_lak=NEW.base_lak))
BEGIN SELECT RAISE(ABORT,'invalid_split_allocation'); END;

-- Avoid ambiguous order routing even if imported data has a stale ticket status.
CREATE TRIGGER order_bill_guard BEFORE INSERT ON order_batches
WHEN EXISTS (SELECT 1 FROM current_bills WHERE location_id=NEW.location_id AND ticket_id=NEW.ticket_id
  AND (status<>'OPEN' OR parent_id IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'protected_order_bill'); END;

-- Keep T12 balance checks over ALL active allocations. Only bill_count and
-- protected_bill exclude children explicitly retired by an unpaid reopen.
DROP VIEW ticket_transfer_state;
CREATE VIEW ticket_transfer_state AS
SELECT t.location_id,t.id,t.ticket_no,t.position,t.version,t.status,t.business_day_id,d.status AS day_status,
  (SELECT COUNT(*) FROM current_bills b WHERE b.location_id=t.location_id AND b.ticket_id=t.id) AS bill_count,
  EXISTS(SELECT 1 FROM current_bills b WHERE b.location_id=t.location_id AND b.ticket_id=t.id AND b.status<>'OPEN') AS protected_bill,
  (SELECT COUNT(*) FROM order_batches o WHERE o.location_id=t.location_id AND o.ticket_id=t.id) AS batch_count,
  (SELECT COUNT(*) FROM order_batches o JOIN order_items i ON i.location_id=o.location_id AND i.batch_id=o.id
    JOIN production_units u ON u.location_id=i.location_id AND u.item_id=i.id
    WHERE o.location_id=t.location_id AND o.ticket_id=t.id AND u.status<>'CANCELLED') AS live_count,
  (SELECT COUNT(*) FROM bills b JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id
    WHERE b.location_id=t.location_id AND b.ticket_id=t.id AND a.active=1) AS allocation_count,
  (SELECT COALESCE(SUM(a.base_lak),0) FROM bills b JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id
    WHERE b.location_id=t.location_id AND b.ticket_id=t.id AND a.active=1) AS subtotal_lak,
  NOT EXISTS (
    SELECT 1 FROM order_batches o JOIN order_items i ON i.location_id=o.location_id AND i.batch_id=o.id
    WHERE o.location_id=t.location_id AND o.ticket_id=t.id AND i.qty<>(
      SELECT COUNT(*) FROM production_units u
      LEFT JOIN bill_allocations a ON a.location_id=u.location_id AND a.unit_id=u.id AND a.active=1
      LEFT JOIN bills b ON b.location_id=a.location_id AND b.id=a.bill_id
      WHERE u.location_id=i.location_id AND u.item_id=i.id AND (
        (u.status='CANCELLED' AND a.bill_id IS NULL) OR
        (u.status<>'CANCELLED' AND b.ticket_id=t.id AND b.status='OPEN' AND a.base_lak=i.unit_price_lak)
      )
    )
  ) AS units_balanced
FROM tickets t JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id;

-- Fixed ordering makes the complete mapping comparable inside the write
-- transaction, including changes that do not increment the ticket version.
CREATE VIEW ticket_billing_state AS
SELECT t.*,
  (SELECT json_group_array(json_object(
      'billId',b.id,'status',b.status,'parentId',b.parent_id,'splitVersion',b.split_version,
      'position',COALESCE(b.part_number,0),'units',(
        SELECT json_group_array(json_object('unitId',a.unit_id,'baseLak',a.base_lak) ORDER BY a.unit_id)
        FROM bill_allocations a WHERE a.location_id=b.location_id AND a.bill_id=b.id AND a.active=1
      )) ORDER BY COALESCE(b.part_number,0),b.id)
    FROM current_bills b WHERE b.location_id=t.location_id AND b.ticket_id=t.id) AS bill_snapshot
FROM ticket_transfer_state t;

-- T13 cancellations must use the same current-bill filter as the T12 balance view.
DROP TRIGGER production_event_valid;
CREATE TRIGGER production_event_valid BEFORE INSERT ON production_events
WHEN NEW.command_id IS NULL OR typeof(NEW.version)<>'integer' OR NEW.version NOT BETWEEN 2 AND 9007199254740991
  OR NOT EXISTS (
    SELECT 1 FROM production_work w JOIN active_roles r ON r.location_id=w.location_id AND r.user_id=NEW.actor_id
    WHERE w.location_id=NEW.location_id AND w.id=NEW.unit_id AND w.version=NEW.version-1
      AND w.status=NEW.prior_status AND w.station_id=NEW.from_station_id
      AND w.day_status='OPEN' AND w.ticket_status NOT IN ('MERGED','CANCELLED')
      AND (
        (NEW.event_kind IN ('START','READY') AND NEW.to_station_id=w.station_id AND NEW.reason IS NULL
          AND ((NEW.event_kind='START' AND w.status='PENDING' AND NEW.next_status='PREPARING' AND w.station_active)
            OR (NEW.event_kind='READY' AND w.status='PREPARING' AND NEW.next_status='READY'))
          AND (r.role='OWNER' OR (r.role='PRODUCTION' AND w.station_active AND EXISTS (
            SELECT 1 FROM station_assignments a WHERE a.location_id=w.location_id
              AND a.user_id=r.user_id AND a.station_id=w.station_id))))
        OR (NEW.event_kind='REROUTE' AND r.role='OWNER' AND NEW.next_status='PENDING'
          AND length(trim(NEW.reason)) BETWEEN 1 AND 250 AND EXISTS (
            SELECT 1 FROM production_destinations dst WHERE dst.location_id=w.location_id
              AND dst.unit_id=w.id AND dst.station_id=NEW.to_station_id))
        OR (NEW.next_status='CANCELLED' AND NEW.to_station_id=w.station_id
          AND length(trim(NEW.reason)) BETWEEN 1 AND 250 AND w.ticket_status IN ('OPEN','BILL_REQUESTED')
          AND EXISTS (SELECT 1 FROM bill_allocations a JOIN bills b
            ON b.location_id=a.location_id AND b.id=a.bill_id
            WHERE a.location_id=w.location_id AND a.unit_id=w.id AND a.active=1 AND a.base_lak=w.unit_price_lak
              AND b.ticket_id=w.ticket_id AND b.status='OPEN')
          AND NOT EXISTS (SELECT 1 FROM current_bills b WHERE b.location_id=w.location_id AND b.ticket_id=w.ticket_id AND b.status<>'OPEN')
          AND ((NEW.event_kind='VOID' AND w.status='PENDING' AND r.role IN ('OWNER','STAFF'))
            OR (NEW.event_kind='OWNER_VOID' AND w.status IN ('PREPARING','READY') AND r.role='OWNER')))
      )
  )
BEGIN SELECT RAISE(ABORT,'invalid_production_event'); END;
