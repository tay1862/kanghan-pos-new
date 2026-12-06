ALTER TABLE production_events ADD COLUMN from_station_id TEXT;
ALTER TABLE production_events ADD COLUMN to_station_id TEXT;
CREATE TRIGGER notify_production_reroute AFTER INSERT ON outbox_events
WHEN NEW.event_type='production.rerouted'
BEGIN
  INSERT INTO notifications(location_id,recipient_id,event_id)
    SELECT NEW.location_id,r.user_id,NEW.id FROM active_roles r
    WHERE r.location_id=NEW.location_id AND (r.role='OWNER' OR (r.role='PRODUCTION' AND EXISTS (
      SELECT 1 FROM production_events p JOIN station_assignments a ON a.location_id=p.location_id
        AND a.station_id IN (p.from_station_id,p.to_station_id) AND a.user_id=r.user_id
      WHERE p.location_id=NEW.location_id AND p.unit_id=NEW.entity_id AND p.version=NEW.entity_version
    )))
    GROUP BY r.user_id;
END;
