ALTER TABLE tickets ADD COLUMN guest_name TEXT CHECK(guest_name IS NULL OR length(trim(guest_name)) BETWEEN 1 AND 80);

CREATE INDEX ticket_active_position ON tickets(location_id,business_day_id,position COLLATE NOCASE,ticket_no)
WHERE status IN ('OPEN','BILL_REQUESTED','CHECKOUT');

CREATE INDEX ticket_active_day ON tickets(location_id,business_day_id,ticket_no)
WHERE status IN ('OPEN','BILL_REQUESTED','CHECKOUT');
CREATE INDEX bills_ticket_lookup ON bills(location_id,ticket_id,id);

-- The composite foreign key still rejects a missing day or a day in another location.
CREATE TRIGGER ticket_open_day BEFORE INSERT ON tickets
WHEN EXISTS (
  SELECT 1 FROM business_days WHERE location_id=NEW.location_id AND id=NEW.business_day_id AND status='CLOSED'
)
BEGIN SELECT RAISE(ABORT,'ticket_day_closed'); END;
