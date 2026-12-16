-- A payment may contain cash and one verified transfer. A refund credits
-- exactly one original method. Change never becomes refundable cash.
CREATE TABLE payment_entries (
  location_id TEXT NOT NULL,
  id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  business_day_id TEXT NOT NULL,
  bill_id TEXT NOT NULL,
  ticket_version INTEGER NOT NULL CHECK(typeof(ticket_version)='integer' AND ticket_version BETWEEN 2 AND 9007199254740991),
  kind TEXT NOT NULL CHECK(kind IN ('PAYMENT','REFUND')),
  cash_lak INTEGER NOT NULL CHECK(typeof(cash_lak)='integer' AND cash_lak BETWEEN 0 AND 9007199254740991),
  transfer_lak INTEGER NOT NULL CHECK(typeof(transfer_lak)='integer' AND transfer_lak BETWEEN 0 AND 9007199254740991),
  tendered_lak INTEGER NOT NULL CHECK(typeof(tendered_lak)='integer' AND tendered_lak BETWEEN 0 AND 9007199254740991),
  transfer_digest TEXT,
  refund_of TEXT,
  reason TEXT,
  actor_id TEXT NOT NULL,
  command_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(location_id,id),
  UNIQUE(location_id,actor_id,command_id),
  UNIQUE(location_id,ticket_id,ticket_version),
  UNIQUE(location_id,transfer_digest),
  FOREIGN KEY(location_id,ticket_id) REFERENCES tickets(location_id,id),
  FOREIGN KEY(location_id,business_day_id) REFERENCES business_days(location_id,id),
  FOREIGN KEY(location_id,bill_id) REFERENCES bills(location_id,id),
  FOREIGN KEY(location_id,refund_of) REFERENCES payment_entries(location_id,id),
  FOREIGN KEY(location_id,actor_id,command_id) REFERENCES command_receipts(location_id,actor_id,command_id),
  CHECK(cash_lak+transfer_lak BETWEEN 1 AND 9007199254740991),
  CHECK((transfer_lak=0 AND transfer_digest IS NULL) OR
    (transfer_lak>0 AND transfer_digest IS NOT NULL AND length(transfer_digest)=64
      AND transfer_digest NOT GLOB '*[^0-9a-f]*')),
  CHECK((kind='PAYMENT' AND refund_of IS NULL AND reason IS NULL AND tendered_lak>=cash_lak
          AND (cash_lak>0 OR tendered_lak=0))
    OR (kind='REFUND' AND refund_of IS NOT NULL AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 250
          AND tendered_lak=0 AND (cash_lak=0 OR transfer_lak=0)))
);
CREATE INDEX payment_bill ON payment_entries(location_id,bill_id);
CREATE INDEX payment_source ON payment_entries(location_id,refund_of);
CREATE INDEX payment_day ON payment_entries(location_id,business_day_id,kind);

CREATE TRIGGER payment_no_update BEFORE UPDATE ON payment_entries
BEGIN SELECT RAISE(ABORT,'immutable_payment'); END;
CREATE TRIGGER payment_no_delete BEFORE DELETE ON payment_entries
BEGIN SELECT RAISE(ABORT,'immutable_payment'); END;

CREATE VIEW payment_credit AS
SELECT p.*,
  p.cash_lak-COALESCE((SELECT SUM(r.cash_lak) FROM payment_entries r
    WHERE r.location_id=p.location_id AND r.refund_of=p.id),0) AS cash_credit,
  p.transfer_lak-COALESCE((SELECT SUM(r.transfer_lak) FROM payment_entries r
    WHERE r.location_id=p.location_id AND r.refund_of=p.id),0) AS transfer_credit
FROM payment_entries p WHERE p.kind='PAYMENT';

CREATE VIEW bill_balances AS
SELECT b.location_id,b.ticket_id,b.id AS bill_id,b.status,b.part_number,
  (SELECT COALESCE(SUM(a.base_lak),0) FROM bill_allocations a
    WHERE a.location_id=b.location_id AND a.bill_id=b.id AND a.active=1) AS subtotal,
  (SELECT COALESCE(SUM(e.cash_lak+e.transfer_lak),0) FROM payment_entries e
    WHERE e.location_id=b.location_id AND e.bill_id=b.id AND e.kind='PAYMENT') AS paid,
  (SELECT COALESCE(SUM(e.cash_lak+e.transfer_lak),0) FROM payment_entries e
    WHERE e.location_id=b.location_id AND e.bill_id=b.id AND e.kind='REFUND') AS refunded
FROM current_bills b WHERE b.status IN ('OPEN','PAID');

-- The command receipt, audit and outbox are written in the same D1 batch
-- before the ledger row. A missing write causes the entire batch to fail.
CREATE TRIGGER payment_validate BEFORE INSERT ON payment_entries
WHEN EXISTS (SELECT 1 FROM payment_entries p WHERE p.location_id=NEW.location_id AND
  (p.id=NEW.id OR (p.actor_id=NEW.actor_id AND p.command_id=NEW.command_id)
    OR (p.ticket_id=NEW.ticket_id AND p.ticket_version=NEW.ticket_version)
    OR p.transfer_digest=NEW.transfer_digest))
 OR NOT EXISTS (
   SELECT 1 FROM bill_balances b
   JOIN tickets t ON t.location_id=b.location_id AND t.id=b.ticket_id
   JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
   JOIN active_roles r ON r.location_id=t.location_id AND r.user_id=NEW.actor_id AND r.role='OWNER'
   JOIN audit_logs a ON a.location_id=t.location_id AND a.actor_id=NEW.actor_id AND a.command_id=NEW.command_id
   WHERE b.location_id=NEW.location_id AND b.bill_id=NEW.bill_id AND b.ticket_id=NEW.ticket_id
     AND t.version=NEW.ticket_version AND d.id=NEW.business_day_id AND d.status='OPEN'
     AND a.entity_id=t.id AND a.action=CASE NEW.kind WHEN 'PAYMENT' THEN 'billing.payment' ELSE 'billing.refund' END
     AND json_extract(a.after_json,'$.entryId')=NEW.id
     AND json_extract(a.after_json,'$.billId')=b.bill_id
     AND json_extract(a.after_json,'$.version')=NEW.ticket_version
     AND ((NEW.kind='PAYMENT'
           AND json_extract(a.after_json,'$.appliedCashLak')=NEW.cash_lak
           AND json_extract(a.after_json,'$.transferLak')=NEW.transfer_lak
           AND json_extract(a.after_json,'$.tenderedLak')=NEW.tendered_lak
           AND json_extract(a.after_json,'$.changeLak')=NEW.tendered_lak-NEW.cash_lak)
       OR (NEW.kind='REFUND' AND a.reason=NEW.reason
           AND json_extract(a.after_json,'$.paymentId')=NEW.refund_of
           AND json_extract(a.after_json,'$.amountLak')=NEW.cash_lak+NEW.transfer_lak
           AND json_extract(a.after_json,'$.method')=CASE WHEN NEW.cash_lak>0 THEN 'CASH' ELSE 'TRANSFER' END))
     AND ((t.status='CHECKOUT' AND b.status='OPEN') OR
       (NEW.kind='REFUND' AND t.status='CLOSED' AND b.status='PAID'))
     AND ((NEW.kind='PAYMENT' AND NEW.cash_lak+NEW.transfer_lak<=b.subtotal-(b.paid-b.refunded))
       OR (NEW.kind='REFUND' AND EXISTS (
         SELECT 1 FROM payment_credit p
         WHERE p.location_id=NEW.location_id AND p.id=NEW.refund_of AND p.ticket_id=t.id AND p.bill_id=b.bill_id
           AND p.cash_credit>=NEW.cash_lak AND p.transfer_credit>=NEW.transfer_lak))))
BEGIN SELECT RAISE(ABORT,'invalid_payment_entry'); END;

-- Even a wholly refunded payment is financial history. Freeze the sale
-- and its original quantities. Kitchen Start/Ready can still proceed.
CREATE TRIGGER payment_ticket_lock BEFORE UPDATE ON tickets
WHEN EXISTS (SELECT 1 FROM payment_entries p WHERE p.location_id=OLD.location_id AND p.ticket_id=OLD.id)
 AND (NEW.business_day_id<>OLD.business_day_id OR NEW.status NOT IN ('CHECKOUT','CLOSED')
   OR (OLD.status='CLOSED' AND NEW.status<>'CLOSED'))
BEGIN SELECT RAISE(ABORT,'settlement_locked'); END;
CREATE TRIGGER payment_bill_lock BEFORE UPDATE OF status ON bills
WHEN NEW.status<>OLD.status
 AND EXISTS (SELECT 1 FROM payment_entries p WHERE p.location_id=OLD.location_id AND p.ticket_id=OLD.ticket_id)
 AND NOT (OLD.status='OPEN' AND NEW.status='PAID' AND EXISTS (
   SELECT 1 FROM bill_balances b WHERE b.location_id=OLD.location_id AND b.bill_id=OLD.id
     AND b.subtotal=b.paid-b.refunded))
BEGIN SELECT RAISE(ABORT,'settlement_locked'); END;
CREATE TRIGGER payment_allocation_lock BEFORE UPDATE ON bill_allocations
WHEN EXISTS (SELECT 1 FROM bills b JOIN payment_entries p ON p.location_id=b.location_id AND p.ticket_id=b.ticket_id
  WHERE b.location_id=OLD.location_id AND b.id=OLD.bill_id)
BEGIN SELECT RAISE(ABORT,'settlement_locked'); END;
CREATE TRIGGER payment_allocation_keep BEFORE DELETE ON bill_allocations
WHEN EXISTS (SELECT 1 FROM bills b JOIN payment_entries p ON p.location_id=b.location_id AND p.ticket_id=b.ticket_id
  WHERE b.location_id=OLD.location_id AND b.id=OLD.bill_id)
BEGIN SELECT RAISE(ABORT,'settlement_locked'); END;
CREATE TRIGGER payment_allocation_insert BEFORE INSERT ON bill_allocations
WHEN EXISTS (SELECT 1 FROM bills b JOIN payment_entries p ON p.location_id=b.location_id AND p.ticket_id=b.ticket_id
  WHERE b.location_id=NEW.location_id AND b.id=NEW.bill_id)
BEGIN SELECT RAISE(ABORT,'settlement_locked'); END;

CREATE TRIGGER settlement_close_guard BEFORE UPDATE OF status ON tickets
WHEN OLD.status<>'CLOSED' AND NEW.status='CLOSED' AND (
  OLD.status<>'CHECKOUT' OR NOT EXISTS (SELECT 1 FROM bill_balances b WHERE b.location_id=OLD.location_id AND b.ticket_id=OLD.id)
  OR EXISTS (SELECT 1 FROM bill_balances b WHERE b.location_id=OLD.location_id AND b.ticket_id=OLD.id
    AND (b.status<>'PAID' OR b.subtotal<>b.paid-b.refunded)))
BEGIN SELECT RAISE(ABORT,'settlement_incomplete'); END;

-- Compare the ordered portion mapping, each bill's credit and the revision
-- of pending production independently. A kitchen update need not touch t.version.
CREATE VIEW ticket_settlement AS
SELECT t.*,
  COALESCE((SELECT MIN(p.ticket_version)-1 FROM payment_entries p
    WHERE p.location_id=t.location_id AND p.ticket_id=t.id),
    t.version-CASE t.status WHEN 'CLOSED' THEN 1 ELSE 0 END) AS original_version,
  (SELECT json_group_array(json_object('billId',b.bill_id,'paidLak',b.paid,'refundedLak',b.refunded)
      ORDER BY COALESCE(b.part_number,0),b.bill_id)
    FROM bill_balances b WHERE b.location_id=t.location_id AND b.ticket_id=t.id) AS balances,
  (SELECT json_group_array(json_array(w.id,w.version) ORDER BY w.id)
    FROM production_work w WHERE w.location_id=t.location_id AND w.ticket_id=t.id
      AND w.status IN ('PENDING','PREPARING')) AS pending,
  NOT EXISTS (SELECT 1 FROM production_work w
    LEFT JOIN bill_allocations a ON a.location_id=w.location_id AND a.unit_id=w.id AND a.active=1
    LEFT JOIN bills b ON b.location_id=a.location_id AND b.id=a.bill_id
    WHERE w.location_id=t.location_id AND w.ticket_id=t.id AND (
      (w.status='CANCELLED' AND a.bill_id IS NOT NULL)
      OR (w.status<>'CANCELLED' AND (a.bill_id IS NULL OR b.ticket_id<>t.id OR a.base_lak<>w.unit_price_lak))
    )) AS prices_match
FROM ticket_billing_state t;
