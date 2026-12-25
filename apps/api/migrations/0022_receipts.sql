-- Freeze the original receipt at the same commit as the financial closing.
-- Later payments/refund history, catalog changes and branch renames cannot
-- rewrite it. A legacy paid ticket without a close audit is not fabricated.
CREATE TABLE sale_receipts (
  location_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  receipt_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)
    AND json_extract(snapshot_json,'$.receiptId') IS receipt_id
    AND json_extract(snapshot_json,'$.ticketId') IS ticket_id),
  PRIMARY KEY(location_id,ticket_id), UNIQUE(location_id,receipt_id),
  FOREIGN KEY(location_id,ticket_id) REFERENCES tickets(location_id,id),
  FOREIGN KEY(receipt_id) REFERENCES audit_logs(id)
);
CREATE TRIGGER sale_receipt_no_replace BEFORE INSERT ON sale_receipts
WHEN EXISTS(SELECT 1 FROM sale_receipts WHERE location_id=NEW.location_id
  AND (ticket_id=NEW.ticket_id OR receipt_id=NEW.receipt_id))
BEGIN SELECT RAISE(ABORT,'immutable_sale_receipt'); END;
CREATE TRIGGER sale_receipt_no_update BEFORE UPDATE ON sale_receipts
BEGIN SELECT RAISE(ABORT,'immutable_sale_receipt'); END;
CREATE TRIGGER sale_receipt_no_delete BEFORE DELETE ON sale_receipts
BEGIN SELECT RAISE(ABORT,'immutable_sale_receipt'); END;

-- Allocation is the sold portion set, independent of later kitchen progress.
-- Prepared as a separate view for later additions to the immutable item catalog
-- (e.g. paid modifiers); the persisted receipt never consults the live menu.
CREATE VIEW receipt_snapshot_lines AS
SELECT b.location_id,b.ticket_id,b.id AS bill_id,i.id AS item_id,i.name_snapshot AS name,
  COALESCE(h.names_json,'{}') AS names_json,COUNT(*) AS quantity,i.unit_price_lak AS unit_price_lak,
  '[]' AS modifiers_json
FROM bills b
JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id AND a.active=1
JOIN production_units u ON u.location_id=a.location_id AND u.id=a.unit_id
JOIN order_items i ON i.location_id=u.location_id AND i.id=u.item_id
LEFT JOIN order_item_catalog h ON h.location_id=i.location_id AND h.item_id=i.id
WHERE b.status='PAID' GROUP BY b.location_id,b.ticket_id,b.id,i.id;

-- The close audit supplies the exact sale revision and issuance time. It is
-- inserted after the settlement writes, so all quoted rows are available.
CREATE VIEW receipt_snapshot_source AS
WITH base AS (
  SELECT a.id AS receipt_id,a.entity_id AS ticket_id,a.location_id,
    a.created_at AS issued_at,d.business_date AS business_date,
    t.ticket_no,t.position,l.name AS location_name,
    CAST(json_extract(a.after_json,'$.version') AS INTEGER) AS close_version,
    CAST(json_extract(a.after_json,'$.totalLak') AS INTEGER) AS total_lak
  FROM audit_logs a
  JOIN tickets t ON t.location_id=a.location_id AND t.id=a.entity_id AND t.status='CLOSED'
  JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
  JOIN business_locations l ON l.id=t.location_id
  WHERE a.action='billing.close'
), money AS (
  SELECT x.*,
    COALESCE((SELECT SUM(r.quantity*r.unit_price_lak) FROM receipt_snapshot_lines r
      WHERE r.location_id=x.location_id AND r.ticket_id=x.ticket_id),0) AS gross_lak,
    COALESCE((SELECT SUM(p.cash_lak) FROM payment_entries p WHERE p.location_id=x.location_id
      AND p.ticket_id=x.ticket_id AND p.ticket_version<x.close_version AND p.kind='PAYMENT'),0) AS cash_lak,
    COALESCE((SELECT SUM(p.transfer_lak) FROM payment_entries p WHERE p.location_id=x.location_id
      AND p.ticket_id=x.ticket_id AND p.ticket_version<x.close_version AND p.kind='PAYMENT'),0) AS transfer_lak,
    COALESCE((SELECT SUM(p.tendered_lak) FROM payment_entries p WHERE p.location_id=x.location_id
      AND p.ticket_id=x.ticket_id AND p.ticket_version<x.close_version AND p.kind='PAYMENT'),0) AS tendered_lak,
    COALESCE((SELECT SUM(p.cash_lak+p.transfer_lak) FROM payment_entries p WHERE p.location_id=x.location_id
      AND p.ticket_id=x.ticket_id AND p.ticket_version<x.close_version AND p.kind='REFUND'),0) AS prior_refund_lak
  FROM base x
)
SELECT location_id,ticket_id,receipt_id,
  json_object('receiptId',receipt_id,'ticketId',ticket_id,'ticketNo',ticket_no,'position',position,
    'locationName',location_name,'businessDate',business_date,'issuedAt',issued_at,
    'grossLak',gross_lak,'discountLak',gross_lak-total_lak,'totalLak',total_lak,
    'cashLak',cash_lak,'transferLak',transfer_lak,'tenderedLak',tendered_lak,
    'changeLak',tendered_lak-cash_lak,'priorRefundLak',prior_refund_lak,
    'lines',json((SELECT json_group_array(json_object('name',r.name,'names',json(r.names_json),
      'quantity',r.quantity,'unitPriceLak',r.unit_price_lak,'modifiers',json(r.modifiers_json))
      ORDER BY r.bill_id,r.item_id)
      FROM receipt_snapshot_lines r WHERE r.location_id=x.location_id AND r.ticket_id=x.ticket_id))) AS snapshot_json
FROM money x
WHERE total_lak BETWEEN 0 AND gross_lak AND total_lak=cash_lak+transfer_lak-prior_refund_lak
  AND tendered_lak>=cash_lak AND close_version>=2;

-- Reject a fabricated snapshot even if an external insert uses a valid audit ID.
CREATE TRIGGER sale_receipt_validate BEFORE INSERT ON sale_receipts
WHEN NOT EXISTS(SELECT 1 FROM receipt_snapshot_source x WHERE x.location_id=NEW.location_id
  AND x.ticket_id=NEW.ticket_id AND x.receipt_id=NEW.receipt_id AND x.snapshot_json=NEW.snapshot_json)
BEGIN SELECT RAISE(ABORT,'invalid_sale_receipt'); END;

-- Existing, genuine closed sales carry immutable payment/item history and
-- an issuance audit. Use it; if no issuance evidence exists, do not invent it.
INSERT INTO sale_receipts(location_id,ticket_id,receipt_id,snapshot_json)
SELECT location_id,ticket_id,receipt_id,snapshot_json FROM receipt_snapshot_source;

CREATE TRIGGER receipt_issue_at_close AFTER INSERT ON audit_logs WHEN NEW.action='billing.close'
BEGIN
  INSERT INTO sale_receipts(location_id,ticket_id,receipt_id,snapshot_json)
  SELECT location_id,ticket_id,receipt_id,snapshot_json FROM receipt_snapshot_source
  WHERE location_id=NEW.location_id AND receipt_id=NEW.id; SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'receipt_snapshot_incomplete') END; END;

-- Print requests are new COPY records, not sale/payment commands. A system
-- print dialog cannot attest that physical paper was actually produced.
CREATE TABLE receipt_print_attempts (
  location_id TEXT NOT NULL,
  receipt_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  command_id TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome='UNKNOWN'),
  PRIMARY KEY(location_id,actor_id,command_id),
  FOREIGN KEY(location_id,receipt_id) REFERENCES sale_receipts(location_id,receipt_id),
  FOREIGN KEY(location_id,actor_id,command_id) REFERENCES command_receipts(location_id,actor_id,command_id)
);
CREATE TRIGGER receipt_print_no_replace BEFORE INSERT ON receipt_print_attempts
WHEN EXISTS(SELECT 1 FROM receipt_print_attempts WHERE location_id=NEW.location_id
  AND actor_id=NEW.actor_id AND command_id=NEW.command_id)
BEGIN SELECT RAISE(ABORT,'immutable_receipt_print'); END;
CREATE TRIGGER receipt_print_no_update BEFORE UPDATE ON receipt_print_attempts
BEGIN SELECT RAISE(ABORT,'immutable_receipt_print'); END;
CREATE TRIGGER receipt_print_no_delete BEFORE DELETE ON receipt_print_attempts
BEGIN SELECT RAISE(ABORT,'immutable_receipt_print'); END;
