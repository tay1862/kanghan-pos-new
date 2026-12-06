CREATE TABLE route_alerts (
  id TEXT PRIMARY KEY NOT NULL,
  location_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  window INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(location_id,product_id,window),
  FOREIGN KEY(location_id,ticket_id) REFERENCES tickets(location_id,id),
  FOREIGN KEY(location_id,product_id) REFERENCES products(location_id,id)
);
CREATE TRIGGER owner_route_alert AFTER INSERT ON route_alerts
BEGIN
  INSERT INTO outbox_events(id,location_id,event_type,entity_id,entity_version,correlation_id,payload_json,created_at)
    VALUES(NEW.id,NEW.location_id,'routing.unavailable',NEW.id,1,NEW.id,'{}',NEW.created_at);
  INSERT INTO notifications(location_id,recipient_id,event_id)
    SELECT NEW.location_id,r.user_id,NEW.id FROM active_roles r WHERE r.location_id=NEW.location_id AND r.role='OWNER';
END;
