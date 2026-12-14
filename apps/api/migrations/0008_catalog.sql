-- Keep existing product, station and category identifiers, prices and sellability.
ALTER TABLE stations ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version>0);
ALTER TABLE stations ADD COLUMN archived_at TEXT;
ALTER TABLE categories ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version>0);
ALTER TABLE categories ADD COLUMN archived_at TEXT;
ALTER TABLE categories ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version>0);
ALTER TABLE products ADD COLUMN archived_at TEXT;
ALTER TABLE products ADD COLUMN names_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(names_json));

CREATE TRIGGER product_integer_insert BEFORE INSERT ON products
WHEN typeof(NEW.price_lak)<>'integer'
BEGIN SELECT RAISE(ABORT,'invalid_product_price'); END;
CREATE TRIGGER product_integer_update BEFORE UPDATE OF price_lak ON products
WHEN typeof(NEW.price_lak)<>'integer'
BEGIN SELECT RAISE(ABORT,'invalid_product_price'); END;

CREATE INDEX order_items_batch ON order_items(location_id,batch_id);
CREATE INDEX products_category ON products(location_id,category_id,id);

-- Only the effective primary and explicit product fallbacks confer station scope.
CREATE VIEW product_stations AS
SELECT p.location_id,p.id AS product_id,COALESCE(p.primary_station_id,c.default_station_id) AS station_id,
  1 AS is_primary,0 AS priority
FROM products p JOIN categories c ON c.location_id=p.location_id AND c.id=p.category_id
WHERE COALESCE(p.primary_station_id,c.default_station_id) IS NOT NULL
UNION ALL
SELECT location_id,product_id,station_id,0,priority FROM routing_rules;

CREATE TABLE product_availability (
  location_id TEXT NOT NULL, product_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
  station_id TEXT NOT NULL, available INTEGER NOT NULL CHECK(available IN (0,1)),
  reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 250),
  changed_by TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(location_id,product_id,version),
  FOREIGN KEY(location_id,product_id) REFERENCES products(location_id,id),
  FOREIGN KEY(location_id,station_id) REFERENCES stations(location_id,id),
  FOREIGN KEY(location_id,changed_by) REFERENCES memberships(location_id,user_id)
);

-- Pre-upgrade items already hold the original name, price and destination.
-- Never backfill their historical labels from a later catalog.
CREATE TABLE order_item_catalog (
  location_id TEXT NOT NULL, item_id TEXT NOT NULL, category_id TEXT NOT NULL,
  category_name TEXT NOT NULL, names_json TEXT NOT NULL CHECK(json_valid(names_json)),
  PRIMARY KEY(location_id,item_id),
  FOREIGN KEY(location_id,item_id) REFERENCES order_items(location_id,id),
  FOREIGN KEY(location_id,category_id) REFERENCES categories(location_id,id)
);
