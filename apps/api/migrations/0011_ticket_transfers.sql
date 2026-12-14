-- Ticket status and bill history are the financial facts available before checkout is implemented.
-- Retain every original edge, even when its target is later merged into another ticket.
CREATE INDEX ticket_moves_by_ticket ON ticket_location_history(location_id,ticket_id);
CREATE INDEX ticket_merges_by_target ON ticket_merges(location_id,target_id);

CREATE TRIGGER ticket_move_no_update BEFORE UPDATE ON ticket_location_history
BEGIN SELECT RAISE(ABORT,'immutable_ticket_move'); END;
CREATE TRIGGER ticket_move_no_delete BEFORE DELETE ON ticket_location_history
BEGIN SELECT RAISE(ABORT,'immutable_ticket_move'); END;
CREATE TRIGGER ticket_move_no_replace BEFORE INSERT ON ticket_location_history
WHEN EXISTS (SELECT 1 FROM ticket_location_history WHERE id=NEW.id)
BEGIN SELECT RAISE(ABORT,'immutable_ticket_move'); END;

CREATE TRIGGER ticket_merge_no_update BEFORE UPDATE ON ticket_merges
BEGIN SELECT RAISE(ABORT,'immutable_ticket_merge'); END;
CREATE TRIGGER ticket_merge_no_delete BEFORE DELETE ON ticket_merges
BEGIN SELECT RAISE(ABORT,'immutable_ticket_merge'); END;
CREATE TRIGGER ticket_merge_valid_edge BEFORE INSERT ON ticket_merges
WHEN EXISTS (SELECT 1 FROM ticket_merges WHERE location_id=NEW.location_id AND source_id=NEW.source_id)
  OR NOT EXISTS (
    SELECT 1 FROM tickets s JOIN tickets t ON t.location_id=s.location_id AND t.business_day_id=s.business_day_id
    JOIN business_days d ON d.location_id=s.location_id AND d.id=s.business_day_id
    WHERE s.location_id=NEW.location_id AND s.id=NEW.source_id AND t.id=NEW.target_id
      AND s.status='MERGED' AND t.status='OPEN' AND d.status='OPEN'
  )
BEGIN SELECT RAISE(ABORT,'invalid_ticket_merge'); END;

CREATE TRIGGER merged_ticket_terminal BEFORE UPDATE ON tickets
WHEN OLD.status='MERGED'
BEGIN SELECT RAISE(ABORT,'merged_ticket_terminal'); END;
CREATE TRIGGER order_batch_origin_fixed BEFORE UPDATE OF location_id,id,original_ticket_id ON order_batches
WHEN NEW.location_id IS NOT OLD.location_id OR NEW.id IS NOT OLD.id OR NEW.original_ticket_id IS NOT OLD.original_ticket_id
BEGIN SELECT RAISE(ABORT,'immutable_batch_origin'); END;

-- Select by (location_id,id). SQLite evaluates only the requested columns during a position move.
CREATE VIEW ticket_transfer_state AS
SELECT t.location_id,t.id,t.ticket_no,t.position,t.version,t.status,t.business_day_id,d.status AS day_status,
  (SELECT COUNT(*) FROM bills b WHERE b.location_id=t.location_id AND b.ticket_id=t.id) AS bill_count,
  EXISTS(SELECT 1 FROM bills b WHERE b.location_id=t.location_id AND b.ticket_id=t.id AND b.status<>'OPEN') AS protected_bill,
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
