ALTER TABLE business_locations ADD COLUMN catalog_version INTEGER NOT NULL DEFAULT 1;
CREATE TABLE categories (
  location_id TEXT NOT NULL REFERENCES business_locations(id), id TEXT NOT NULL, name TEXT NOT NULL,
  default_station_id TEXT, PRIMARY KEY(location_id,id),
  FOREIGN KEY(location_id,default_station_id) REFERENCES stations(location_id,id)
);
CREATE TABLE products (
  location_id TEXT NOT NULL, id TEXT NOT NULL, category_id TEXT NOT NULL, primary_station_id TEXT,
  name TEXT NOT NULL, price_lak INTEGER NOT NULL CHECK(price_lak BETWEEN 0 AND 9007199254740991),
  available INTEGER NOT NULL DEFAULT 1 CHECK(available IN (0,1)),
  PRIMARY KEY(location_id,id), FOREIGN KEY(location_id,category_id) REFERENCES categories(location_id,id),
  FOREIGN KEY(location_id,primary_station_id) REFERENCES stations(location_id,id)
);
CREATE TABLE routing_rules (
  location_id TEXT NOT NULL, product_id TEXT NOT NULL, station_id TEXT NOT NULL, priority INTEGER NOT NULL,
  PRIMARY KEY(location_id,product_id,priority), UNIQUE(location_id,product_id,station_id),
  FOREIGN KEY(location_id,product_id) REFERENCES products(location_id,id),
  FOREIGN KEY(location_id,station_id) REFERENCES stations(location_id,id)
);
CREATE TRIGGER products_catalog_INSERT AFTER INSERT ON products BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=NEW.location_id; END;
CREATE TRIGGER products_catalog_UPDATE AFTER UPDATE ON products BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=NEW.location_id; END;
CREATE TRIGGER products_catalog_DELETE AFTER DELETE ON products BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=OLD.location_id; END;
CREATE TRIGGER categories_catalog_INSERT AFTER INSERT ON categories BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=NEW.location_id; END;
CREATE TRIGGER categories_catalog_UPDATE AFTER UPDATE ON categories BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=NEW.location_id; END;
CREATE TRIGGER categories_catalog_DELETE AFTER DELETE ON categories BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=OLD.location_id; END;
CREATE TRIGGER stations_catalog_INSERT AFTER INSERT ON stations BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=NEW.location_id; END;
CREATE TRIGGER stations_catalog_UPDATE AFTER UPDATE ON stations BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=NEW.location_id; END;
CREATE TRIGGER stations_catalog_DELETE AFTER DELETE ON stations BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=OLD.location_id; END;
CREATE TRIGGER routing_rules_catalog_INSERT AFTER INSERT ON routing_rules BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=NEW.location_id; END;
CREATE TRIGGER routing_rules_catalog_UPDATE AFTER UPDATE ON routing_rules BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=NEW.location_id; END;
CREATE TRIGGER routing_rules_catalog_DELETE AFTER DELETE ON routing_rules BEGIN UPDATE business_locations SET catalog_version=catalog_version+1 WHERE id=OLD.location_id; END;
CREATE TABLE order_batches (
  location_id TEXT NOT NULL, id TEXT NOT NULL, ticket_id TEXT NOT NULL, original_ticket_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES user(id), command_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(location_id,id), UNIQUE(location_id,actor_id,command_id),
  FOREIGN KEY(location_id,ticket_id) REFERENCES tickets(location_id,id),
  FOREIGN KEY(location_id,original_ticket_id) REFERENCES tickets(location_id,id)
);
CREATE INDEX order_batches_ticket ON order_batches(location_id,ticket_id,created_at);
CREATE TABLE order_items (
  location_id TEXT NOT NULL, id TEXT NOT NULL, batch_id TEXT NOT NULL, product_id TEXT NOT NULL,
  name_snapshot TEXT NOT NULL, qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 30),
  unit_price_lak INTEGER NOT NULL CHECK(unit_price_lak BETWEEN 0 AND 9007199254740991),
  note TEXT NOT NULL CHECK(length(note)<=250), station_snapshot TEXT NOT NULL, station_name_snapshot TEXT NOT NULL,
  PRIMARY KEY(location_id,id), FOREIGN KEY(location_id,batch_id) REFERENCES order_batches(location_id,id),
  FOREIGN KEY(location_id,product_id) REFERENCES products(location_id,id),
  FOREIGN KEY(location_id,station_snapshot) REFERENCES stations(location_id,id)
);
CREATE TABLE production_units (
  location_id TEXT NOT NULL, id TEXT NOT NULL, item_id TEXT NOT NULL, station_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PREPARING','READY','CANCELLED')),
  version INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(location_id,id), UNIQUE(location_id,item_id,ordinal),
  FOREIGN KEY(location_id,item_id) REFERENCES order_items(location_id,id),
  FOREIGN KEY(location_id,station_id) REFERENCES stations(location_id,id)
);
CREATE INDEX production_queue ON production_units(location_id,station_id,status);
CREATE TABLE production_events (
  location_id TEXT NOT NULL, unit_id TEXT NOT NULL, version INTEGER NOT NULL,
  actor_id TEXT NOT NULL REFERENCES user(id), prior_status TEXT NOT NULL, next_status TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(location_id,unit_id,version), FOREIGN KEY(location_id,unit_id) REFERENCES production_units(location_id,id)
);
CREATE TABLE bills (
  location_id TEXT NOT NULL, id TEXT NOT NULL, ticket_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','SUPERSEDED','PAID','CANCELLED')),
  PRIMARY KEY(location_id,id), FOREIGN KEY(location_id,ticket_id) REFERENCES tickets(location_id,id)
);
CREATE UNIQUE INDEX one_open_bill_per_ticket ON bills(location_id,ticket_id) WHERE status='OPEN';
CREATE TABLE bill_allocations (
  location_id TEXT NOT NULL, bill_id TEXT NOT NULL, unit_id TEXT NOT NULL,
  base_lak INTEGER NOT NULL CHECK(base_lak BETWEEN 0 AND 9007199254740991), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  PRIMARY KEY(location_id,bill_id,unit_id),
  FOREIGN KEY(location_id,bill_id) REFERENCES bills(location_id,id),
  FOREIGN KEY(location_id,unit_id) REFERENCES production_units(location_id,id)
);
CREATE UNIQUE INDEX bill_active_unit ON bill_allocations(location_id,unit_id) WHERE active=1;
ALTER TABLE production_events ADD COLUMN reason TEXT;
