-- Split bills have their own immutable receipts; the existing ticket-wide
-- receipt stays intact as an aggregate original sale statement.
CREATE TABLE bill_receipts (
  location_id TEXT NOT NULL, ticket_id TEXT NOT NULL, bill_id TEXT NOT NULL, receipt_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)
    AND json_extract(snapshot_json,'$.receiptId') IS receipt_id
    AND json_extract(snapshot_json,'$.ticketId') IS ticket_id
    AND json_extract(snapshot_json,'$.billId') IS bill_id),
  PRIMARY KEY(location_id,bill_id), UNIQUE(location_id,receipt_id),
  FOREIGN KEY(location_id,ticket_id) REFERENCES sale_receipts(location_id,ticket_id),
  FOREIGN KEY(location_id,bill_id) REFERENCES bills(location_id,id)
);
CREATE VIEW bill_receipt_source AS
WITH base AS (
  SELECT r.location_id,r.ticket_id,b.id AS bill_id,COALESCE(b.part_number,1) AS bill_position,
    r.snapshot_json AS parent_json,
    CAST(json_extract(a.after_json,'$.version') AS INTEGER) AS close_version,
    COALESCE((SELECT SUM(l.quantity*l.unit_price_lak) FROM receipt_snapshot_lines l
      WHERE l.location_id=b.location_id AND l.bill_id=b.id),0) AS gross_lak,
    COALESCE((SELECT SUM(du.discount_lak) FROM bill_allocations ba JOIN active_discount_units du
      ON du.location_id=ba.location_id AND du.ticket_id=b.ticket_id AND du.unit_id=ba.unit_id
      WHERE ba.location_id=b.location_id AND ba.bill_id=b.id AND ba.active=1),0) AS discount_lak
  FROM sale_receipts r
  JOIN current_bills b ON b.location_id=r.location_id AND b.ticket_id=r.ticket_id AND b.status='PAID'
  JOIN audit_logs a ON a.id=r.receipt_id
), money AS (
  SELECT x.*,
    COALESCE((SELECT SUM(p.cash_lak) FROM payment_entries p WHERE p.location_id=x.location_id
      AND p.bill_id=x.bill_id AND p.ticket_version<x.close_version AND p.kind='PAYMENT'),0) AS cash_lak,
    COALESCE((SELECT SUM(p.transfer_lak) FROM payment_entries p WHERE p.location_id=x.location_id
      AND p.bill_id=x.bill_id AND p.ticket_version<x.close_version AND p.kind='PAYMENT'),0) AS transfer_lak,
    COALESCE((SELECT SUM(p.tendered_lak) FROM payment_entries p WHERE p.location_id=x.location_id
      AND p.bill_id=x.bill_id AND p.ticket_version<x.close_version AND p.kind='PAYMENT'),0) AS tendered_lak,
    COALESCE((SELECT SUM(p.cash_lak+p.transfer_lak) FROM payment_entries p WHERE p.location_id=x.location_id
      AND p.bill_id=x.bill_id AND p.ticket_version<x.close_version AND p.kind='REFUND'),0) AS prior_refund_lak
  FROM base x
)
SELECT location_id,ticket_id,bill_id,bill_id AS receipt_id,
  json_object('receiptId',bill_id,'ticketId',ticket_id,'billId',bill_id,'billPosition',bill_position,
    'ticketNo',json_extract(parent_json,'$.ticketNo'),'position',json_extract(parent_json,'$.position'),
    'locationName',json_extract(parent_json,'$.locationName'),'businessDate',json_extract(parent_json,'$.businessDate'),
    'issuedAt',json_extract(parent_json,'$.issuedAt'),'grossLak',gross_lak,'discountLak',discount_lak,
    'totalLak',gross_lak-discount_lak,'cashLak',cash_lak,'transferLak',transfer_lak,'tenderedLak',tendered_lak,
    'changeLak',tendered_lak-cash_lak,'priorRefundLak',prior_refund_lak,
    'lines',json((SELECT json_group_array(json_object('name',l.name,'names',json(l.names_json),
      'quantity',l.quantity,'unitPriceLak',l.unit_price_lak,'modifiers',json(l.modifiers_json)) ORDER BY l.item_id)
      FROM receipt_snapshot_lines l WHERE l.location_id=x.location_id AND l.bill_id=x.bill_id))) AS snapshot_json
FROM money x
WHERE gross_lak>=discount_lak AND gross_lak-discount_lak=cash_lak+transfer_lak-prior_refund_lak
  AND tendered_lak>=cash_lak;
CREATE TRIGGER bill_receipt_validate BEFORE INSERT ON bill_receipts
WHEN EXISTS(SELECT 1 FROM bill_receipts b WHERE b.location_id=NEW.location_id
  AND (b.bill_id=NEW.bill_id OR b.receipt_id=NEW.receipt_id))
 OR NOT EXISTS(SELECT 1 FROM bill_receipt_source x WHERE x.location_id=NEW.location_id
  AND x.bill_id=NEW.bill_id AND x.ticket_id=NEW.ticket_id AND x.receipt_id=NEW.receipt_id AND x.snapshot_json=NEW.snapshot_json)
BEGIN SELECT RAISE(ABORT,'invalid_bill_receipt'); END;
CREATE TRIGGER bill_receipt_no_update BEFORE UPDATE ON bill_receipts
BEGIN SELECT RAISE(ABORT,'immutable_bill_receipt'); END;
CREATE TRIGGER bill_receipt_no_delete BEFORE DELETE ON bill_receipts
BEGIN SELECT RAISE(ABORT,'immutable_bill_receipt'); END;
INSERT INTO bill_receipts(location_id,ticket_id,bill_id,receipt_id,snapshot_json)
SELECT location_id,ticket_id,bill_id,receipt_id,snapshot_json FROM bill_receipt_source;
CREATE TRIGGER bill_receipt_issue AFTER INSERT ON sale_receipts
BEGIN
  INSERT INTO bill_receipts(location_id,ticket_id,bill_id,receipt_id,snapshot_json)
  SELECT location_id,ticket_id,bill_id,receipt_id,snapshot_json FROM bill_receipt_source
  WHERE location_id=NEW.location_id AND ticket_id=NEW.ticket_id; SELECT CASE WHEN changes()<>(SELECT COUNT(*) FROM current_bills WHERE location_id=NEW.location_id AND ticket_id=NEW.ticket_id AND status='PAID') THEN RAISE(ABORT,'bill_receipt_incomplete') END; END;

-- Full-bill refunds create separate linked credit notes on the posting day.
-- Neither the ticket receipt nor the settled original bill receipt is edited.
CREATE TABLE refund_credit_receipts (
  location_id TEXT NOT NULL, ticket_id TEXT NOT NULL, bill_id TEXT NOT NULL,
  receipt_id TEXT NOT NULL, original_receipt_id TEXT NOT NULL, snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)
    AND json_extract(snapshot_json,'$.receiptId') IS receipt_id
    AND json_extract(snapshot_json,'$.originalReceiptId') IS original_receipt_id
    AND json_extract(snapshot_json,'$.billId') IS bill_id),
  PRIMARY KEY(location_id,receipt_id),
  FOREIGN KEY(location_id,receipt_id) REFERENCES full_bill_refunds(location_id,id),
  FOREIGN KEY(location_id,original_receipt_id) REFERENCES bill_receipts(location_id,receipt_id)
);
CREATE VIEW refund_credit_source AS
SELECT f.location_id,f.ticket_id,f.bill_id,f.id AS receipt_id,b.receipt_id AS original_receipt_id,
  json_object('receiptId',f.id,'originalReceiptId',b.receipt_id,'billId',f.bill_id,'ticketId',f.ticket_id,
    'billPosition',json_extract(b.snapshot_json,'$.billPosition'),'ticketNo',json_extract(b.snapshot_json,'$.ticketNo'),
    'position',json_extract(b.snapshot_json,'$.position'),'locationName',json_extract(b.snapshot_json,'$.locationName'),
    'businessDate',d.business_date,'issuedAt',f.created_at,'originalBusinessDate',json_extract(b.snapshot_json,'$.businessDate'),
    'cashLak',f.cash_lak,'transferLak',f.transfer_lak,'totalLak',f.cash_lak+f.transfer_lak,'reason',f.reason) AS snapshot_json
FROM full_bill_refunds f
JOIN bill_receipts b ON b.location_id=f.location_id AND b.bill_id=f.bill_id AND b.ticket_id=f.ticket_id
JOIN business_days d ON d.location_id=f.location_id AND d.id=f.business_day_id
WHERE json_extract(b.snapshot_json,'$.totalLak')=f.cash_lak+f.transfer_lak
  AND json_extract(b.snapshot_json,'$.cashLak')=f.cash_lak AND json_extract(b.snapshot_json,'$.transferLak')=f.transfer_lak;
CREATE TRIGGER refund_credit_validate BEFORE INSERT ON refund_credit_receipts
WHEN EXISTS(SELECT 1 FROM refund_credit_receipts x WHERE x.location_id=NEW.location_id AND x.receipt_id=NEW.receipt_id)
 OR NOT EXISTS(SELECT 1 FROM refund_credit_source x WHERE x.location_id=NEW.location_id AND x.receipt_id=NEW.receipt_id
  AND x.original_receipt_id=NEW.original_receipt_id AND x.ticket_id=NEW.ticket_id
  AND x.bill_id=NEW.bill_id AND x.snapshot_json=NEW.snapshot_json)
BEGIN SELECT RAISE(ABORT,'invalid_refund_credit'); END;
CREATE TRIGGER refund_credit_no_update BEFORE UPDATE ON refund_credit_receipts
BEGIN SELECT RAISE(ABORT,'immutable_refund_credit'); END;
CREATE TRIGGER refund_credit_no_delete BEFORE DELETE ON refund_credit_receipts
BEGIN SELECT RAISE(ABORT,'immutable_refund_credit'); END;
INSERT INTO refund_credit_receipts(location_id,ticket_id,bill_id,receipt_id,original_receipt_id,snapshot_json)
SELECT location_id,ticket_id,bill_id,receipt_id,original_receipt_id,snapshot_json FROM refund_credit_source;
CREATE TRIGGER refund_credit_issue AFTER INSERT ON full_bill_refunds
BEGIN
  INSERT INTO refund_credit_receipts(location_id,ticket_id,bill_id,receipt_id,original_receipt_id,snapshot_json)
  SELECT location_id,ticket_id,bill_id,receipt_id,original_receipt_id,snapshot_json FROM refund_credit_source
  WHERE location_id=NEW.location_id AND receipt_id=NEW.id; SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'refund_credit_incomplete') END; END;

CREATE VIEW receipt_document_index AS
SELECT location_id,ticket_id,receipt_id,'TICKET' AS document_kind FROM sale_receipts
UNION ALL SELECT location_id,ticket_id,receipt_id,'BILL' FROM bill_receipts
UNION ALL SELECT location_id,ticket_id,receipt_id,'CREDIT' FROM refund_credit_receipts;

-- Keep the preexisting ticket COPY log append-only. Child and credit copies
-- have a separate validated log with the same explicitly UNKNOWN outcome.
CREATE TABLE financial_document_print_attempts (
  location_id TEXT NOT NULL, receipt_id TEXT NOT NULL,
  document_kind TEXT NOT NULL CHECK(document_kind IN ('BILL','CREDIT')),
  actor_id TEXT NOT NULL, command_id TEXT NOT NULL, requested_at TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome='UNKNOWN'), PRIMARY KEY(location_id,actor_id,command_id),
  FOREIGN KEY(location_id,actor_id,command_id) REFERENCES command_receipts(location_id,actor_id,command_id)
);
CREATE TRIGGER financial_document_print_validate BEFORE INSERT ON financial_document_print_attempts
WHEN EXISTS(SELECT 1 FROM financial_document_print_attempts x WHERE x.location_id=NEW.location_id
 AND x.actor_id=NEW.actor_id AND x.command_id=NEW.command_id)
 OR NOT EXISTS(SELECT 1 FROM receipt_document_index r JOIN audit_logs a
  ON a.location_id=r.location_id AND a.entity_id=r.ticket_id AND a.actor_id=NEW.actor_id AND a.command_id=NEW.command_id
  WHERE r.location_id=NEW.location_id AND r.receipt_id=NEW.receipt_id AND r.document_kind=NEW.document_kind
  AND a.action='billing.receipt.copy')
BEGIN SELECT RAISE(ABORT,'invalid_financial_document_print'); END;
CREATE TRIGGER financial_document_print_no_update BEFORE UPDATE ON financial_document_print_attempts
BEGIN SELECT RAISE(ABORT,'immutable_financial_document_print'); END;
CREATE TRIGGER financial_document_print_no_delete BEFORE DELETE ON financial_document_print_attempts
BEGIN SELECT RAISE(ABORT,'immutable_financial_document_print'); END;
