-- Preserve the historical payment ledger byte-for-byte. Full refunds are
-- separate immutable documents, each linked to exactly one originally paid bill.
CREATE TABLE full_bill_refunds (
  location_id TEXT NOT NULL,
  id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  business_day_id TEXT NOT NULL,
  bill_id TEXT NOT NULL,
  ticket_version INTEGER NOT NULL CHECK(typeof(ticket_version)='integer' AND ticket_version BETWEEN 2 AND 9007199254740991),
  cash_lak INTEGER NOT NULL CHECK(typeof(cash_lak)='integer' AND cash_lak BETWEEN 0 AND 9007199254740991),
  transfer_lak INTEGER NOT NULL CHECK(typeof(transfer_lak)='integer' AND transfer_lak BETWEEN 0 AND 9007199254740991),
  transfer_digest TEXT,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 250),
  actor_id TEXT NOT NULL,
  command_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(location_id,id),
  UNIQUE(location_id,bill_id),
  UNIQUE(location_id,actor_id,command_id),
  UNIQUE(location_id,ticket_id,ticket_version),
  UNIQUE(location_id,transfer_digest),
  FOREIGN KEY(location_id,ticket_id) REFERENCES tickets(location_id,id),
  FOREIGN KEY(location_id,business_day_id) REFERENCES business_days(location_id,id),
  FOREIGN KEY(location_id,bill_id) REFERENCES bills(location_id,id),
  FOREIGN KEY(location_id,actor_id,command_id) REFERENCES command_receipts(location_id,actor_id,command_id),
  CHECK(cash_lak+transfer_lak BETWEEN 1 AND 9007199254740991),
  CHECK((transfer_lak=0 AND transfer_digest IS NULL) OR
    (transfer_lak>0 AND transfer_digest IS NOT NULL AND length(transfer_digest)=64
      AND transfer_digest NOT GLOB '*[^0-9a-f]*'))
);
CREATE INDEX full_refund_day ON full_bill_refunds(location_id,business_day_id);
CREATE INDEX full_refund_ticket ON full_bill_refunds(location_id,ticket_id,ticket_version);
CREATE TRIGGER full_refund_no_update BEFORE UPDATE ON full_bill_refunds
BEGIN SELECT RAISE(ABORT,'immutable_full_refund'); END;
CREATE TRIGGER full_refund_no_delete BEFORE DELETE ON full_bill_refunds
BEGIN SELECT RAISE(ABORT,'immutable_full_refund'); END;

-- Same projection as the original ledger, without rewriting existing rows.
CREATE VIEW payment_ledger AS
SELECT * FROM payment_entries
UNION ALL
SELECT location_id,id,ticket_id,business_day_id,bill_id,ticket_version,
  'REFUND' AS kind,cash_lak,transfer_lak,0 AS tendered_lak,transfer_digest,
  NULL AS refund_of,reason,actor_id,command_id,created_at
FROM full_bill_refunds;

DROP VIEW bill_balances;
CREATE VIEW bill_balances AS
SELECT b.location_id,b.ticket_id,b.id AS bill_id,b.status,b.part_number,
  (SELECT COALESCE(SUM(a.base_lak),0) FROM bill_allocations a
    WHERE a.location_id=b.location_id AND a.bill_id=b.id AND a.active=1) AS subtotal,
  (SELECT COALESCE(SUM(e.cash_lak+e.transfer_lak),0) FROM payment_ledger e
    WHERE e.location_id=b.location_id AND e.bill_id=b.id AND e.kind='PAYMENT') AS paid,
  (SELECT COALESCE(SUM(e.cash_lak+e.transfer_lak),0) FROM payment_ledger e
    WHERE e.location_id=b.location_id AND e.bill_id=b.id AND e.kind='REFUND') AS refunded
FROM current_bills b WHERE b.status IN ('OPEN','PAID');

DROP VIEW payment_credit;
CREATE VIEW payment_credit AS
SELECT p.*,
  CASE WHEN EXISTS(SELECT 1 FROM full_bill_refunds f WHERE f.location_id=p.location_id AND f.bill_id=p.bill_id)
    THEN 0 ELSE p.cash_lak-COALESCE((SELECT SUM(r.cash_lak) FROM payment_entries r
      WHERE r.location_id=p.location_id AND r.refund_of=p.id),0) END AS cash_credit,
  CASE WHEN EXISTS(SELECT 1 FROM full_bill_refunds f WHERE f.location_id=p.location_id AND f.bill_id=p.bill_id)
    THEN 0 ELSE p.transfer_lak-COALESCE((SELECT SUM(r.transfer_lak) FROM payment_entries r
      WHERE r.location_id=p.location_id AND r.refund_of=p.id),0) END AS transfer_credit
FROM payment_entries p WHERE p.kind='PAYMENT';

-- Legacy partial refund mutations are forbidden, even if an old client calls
-- the endpoint or code attempts direct insertion. Transfer references remain unique.
CREATE TRIGGER payment_full_refund_only BEFORE INSERT ON payment_entries
WHEN NEW.kind='REFUND' OR EXISTS(SELECT 1 FROM full_bill_refunds f
  WHERE f.location_id=NEW.location_id AND (f.id=NEW.id OR f.transfer_digest=NEW.transfer_digest
    OR (f.actor_id=NEW.actor_id AND f.command_id=NEW.command_id)
    OR (f.ticket_id=NEW.ticket_id AND f.ticket_version=NEW.ticket_version)))
BEGIN SELECT RAISE(ABORT,'invalid_payment_entry'); END;

-- All original applied tender is reversed in one atomic command and one row.
-- The posting day is the currently open business day, not the sale day.
CREATE TRIGGER full_refund_validate BEFORE INSERT ON full_bill_refunds
WHEN EXISTS(SELECT 1 FROM payment_ledger e WHERE e.location_id=NEW.location_id AND
  (e.id=NEW.id OR (e.actor_id=NEW.actor_id AND e.command_id=NEW.command_id)
   OR (e.ticket_id=NEW.ticket_id AND e.ticket_version=NEW.ticket_version)
   OR e.transfer_digest=NEW.transfer_digest OR (e.bill_id=NEW.bill_id AND e.kind='REFUND')))
 OR NOT EXISTS(
   SELECT 1 FROM bill_balances b
   JOIN tickets t ON t.location_id=b.location_id AND t.id=b.ticket_id
   JOIN business_days d ON d.location_id=t.location_id AND d.id=NEW.business_day_id
   JOIN active_roles r ON r.location_id=t.location_id AND r.user_id=NEW.actor_id AND r.role='OWNER'
   JOIN audit_logs a ON a.location_id=t.location_id AND a.actor_id=NEW.actor_id AND a.command_id=NEW.command_id
   WHERE b.location_id=NEW.location_id AND b.bill_id=NEW.bill_id AND b.ticket_id=NEW.ticket_id
     AND b.status='PAID' AND t.status='CLOSED' AND t.version=NEW.ticket_version AND d.status='OPEN'
     AND b.paid=b.subtotal AND b.refunded=0 AND b.paid>0
     AND b.paid=NEW.cash_lak+NEW.transfer_lak
     AND NEW.cash_lak=(SELECT COALESCE(SUM(p.cash_lak),0) FROM payment_entries p
       WHERE p.location_id=b.location_id AND p.bill_id=b.bill_id AND p.kind='PAYMENT')
     AND NEW.transfer_lak=(SELECT COALESCE(SUM(p.transfer_lak),0) FROM payment_entries p
       WHERE p.location_id=b.location_id AND p.bill_id=b.bill_id AND p.kind='PAYMENT')
     AND a.entity_id=t.id AND a.action='billing.refund' AND a.reason=NEW.reason
     AND json_extract(a.after_json,'$.entryId')=NEW.id
     AND json_extract(a.after_json,'$.billId')=NEW.bill_id
     AND json_extract(a.after_json,'$.version')=NEW.ticket_version
     AND json_extract(a.after_json,'$.cashLak')=NEW.cash_lak
     AND json_extract(a.after_json,'$.transferLak')=NEW.transfer_lak
     AND json_extract(a.after_json,'$.amountLak')=b.paid
     AND json_extract(a.after_json,'$.postingBusinessDayId')=NEW.business_day_id)
BEGIN SELECT RAISE(ABORT,'invalid_full_refund'); END;
