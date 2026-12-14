-- Pre-upgrade events retain their stored status, time, actor and reason.
-- A NULL command or station on those rows means the original event did not record it.
ALTER TABLE production_events ADD COLUMN event_kind TEXT;
ALTER TABLE production_events ADD COLUMN from_station_id TEXT;
ALTER TABLE production_events ADD COLUMN to_station_id TEXT;
ALTER TABLE production_events ADD COLUMN command_id TEXT;
CREATE INDEX production_command ON production_events(location_id,actor_id,command_id);

CREATE TRIGGER production_unit_initial BEFORE INSERT ON production_units
WHEN NEW.status<>'PENDING' OR NEW.version<>1
BEGIN SELECT RAISE(ABORT,'invalid_initial_state'); END;

CREATE VIEW production_work AS
SELECT u.location_id,u.id,u.station_id,u.item_id,u.ordinal,u.status,u.version,
  i.product_id,i.name_snapshot,i.note,i.unit_price_lak,b.id AS batch_id,b.created_at AS submitted_at,
  t.id AS ticket_id,t.ticket_no,t.position,t.status AS ticket_status,t.version AS ticket_version,
  d.status AS day_status,(s.active=1 AND s.archived_at IS NULL) AS station_active
FROM production_units u
JOIN order_items i ON i.location_id=u.location_id AND i.id=u.item_id
JOIN order_batches b ON b.location_id=i.location_id AND b.id=i.batch_id
JOIN tickets t ON t.location_id=b.location_id AND t.id=b.ticket_id
JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
JOIN stations s ON s.location_id=u.location_id AND s.id=u.station_id;

-- A pending portion can be rescued even when its original station is offline.
CREATE VIEW production_destinations AS
SELECT DISTINCT w.location_id,w.id AS unit_id,s.id AS station_id,s.name
FROM production_work w
JOIN product_stations ps ON ps.location_id=w.location_id AND ps.product_id=w.product_id
JOIN stations s ON s.location_id=ps.location_id AND s.id=ps.station_id
WHERE w.status='PENDING' AND w.day_status='OPEN' AND w.ticket_status NOT IN ('CANCELLED','MERGED')
  AND s.id<>w.station_id AND s.active=1 AND s.archived_at IS NULL;

CREATE TRIGGER production_event_no_update BEFORE UPDATE ON production_events
BEGIN SELECT RAISE(ABORT,'immutable_production_event'); END;
CREATE TRIGGER production_event_no_delete BEFORE DELETE ON production_events
BEGIN SELECT RAISE(ABORT,'immutable_production_event'); END;
CREATE TRIGGER production_event_no_replace BEFORE INSERT ON production_events
WHEN EXISTS (SELECT 1 FROM production_events WHERE location_id=NEW.location_id AND unit_id=NEW.unit_id AND version=NEW.version)
BEGIN SELECT RAISE(ABORT,'immutable_production_event'); END;

-- Each write names its precise predecessor. A late void always uses the Owner path.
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
          AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.location_id=w.location_id AND b.ticket_id=w.ticket_id AND b.status<>'OPEN')
          AND ((NEW.event_kind='VOID' AND w.status='PENDING' AND r.role IN ('OWNER','STAFF'))
            OR (NEW.event_kind='OWNER_VOID' AND w.status IN ('PREPARING','READY') AND r.role='OWNER')))
      )
  )
BEGIN SELECT RAISE(ABORT,'invalid_production_event'); END;

-- Apply each event to exactly its own portion. The API checks every resulting row in the batch.
CREATE TRIGGER production_event_apply AFTER INSERT ON production_events
BEGIN UPDATE production_units SET status=NEW.next_status,station_id=NEW.to_station_id,version=NEW.version
  WHERE location_id=NEW.location_id AND id=NEW.unit_id; END;
CREATE TRIGGER production_unit_requires_event BEFORE UPDATE OF status,station_id,version ON production_units
WHEN NEW.version<>OLD.version+1 OR NOT EXISTS (
  SELECT 1 FROM production_events e WHERE e.location_id=OLD.location_id AND e.unit_id=OLD.id
    AND e.version=NEW.version AND e.prior_status=OLD.status AND e.next_status=NEW.status
    AND e.from_station_id=OLD.station_id AND e.to_station_id=NEW.station_id
)
BEGIN SELECT RAISE(ABORT,'production_event_required'); END;
CREATE TRIGGER production_unit_no_delete BEFORE DELETE ON production_units
BEGIN SELECT RAISE(ABORT,'immutable_unit_identity'); END;
