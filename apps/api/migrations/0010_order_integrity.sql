-- SQLite integer affinity alone permits fractional quantities and prices.
CREATE TRIGGER order_item_integers BEFORE INSERT ON order_items
WHEN typeof(NEW.qty)<>'integer' OR typeof(NEW.unit_price_lak)<>'integer'
BEGIN SELECT RAISE(ABORT,'invalid_order_integer'); END;

-- Cancellations and reroutes affect production units. The original sale stays intact.
CREATE TRIGGER order_item_snapshot_fixed BEFORE UPDATE ON order_items
BEGIN SELECT RAISE(ABORT,'immutable_order_item'); END;

-- REPLACE can bypass an UPDATE trigger by deleting and reinserting the row.
CREATE TRIGGER order_item_no_replace BEFORE INSERT ON order_items
WHEN EXISTS (SELECT 1 FROM order_items WHERE location_id=NEW.location_id AND id=NEW.id)
BEGIN SELECT RAISE(ABORT,'immutable_order_item'); END;

CREATE TRIGGER order_catalog_snapshot_fixed BEFORE UPDATE ON order_item_catalog
BEGIN SELECT RAISE(ABORT,'immutable_order_catalog'); END;

CREATE TRIGGER order_catalog_no_replace BEFORE INSERT ON order_item_catalog
WHEN EXISTS (SELECT 1 FROM order_item_catalog WHERE location_id=NEW.location_id AND item_id=NEW.item_id)
BEGIN SELECT RAISE(ABORT,'immutable_order_catalog'); END;

CREATE TRIGGER order_catalog_no_delete BEFORE DELETE ON order_item_catalog
BEGIN SELECT RAISE(ABORT,'immutable_order_catalog'); END;

CREATE TRIGGER production_unit_origin BEFORE INSERT ON production_units
WHEN typeof(NEW.ordinal)<>'integer' OR NOT EXISTS (
  SELECT 1 FROM order_items i WHERE i.location_id=NEW.location_id AND i.id=NEW.item_id
    AND NEW.ordinal BETWEEN 1 AND i.qty AND NEW.station_id=i.station_snapshot
)
BEGIN SELECT RAISE(ABORT,'invalid_unit_origin'); END;

CREATE TRIGGER production_unit_no_replace BEFORE INSERT ON production_units
WHEN EXISTS (SELECT 1 FROM production_units WHERE location_id=NEW.location_id AND id=NEW.id)
  OR EXISTS (SELECT 1 FROM production_units WHERE location_id=NEW.location_id AND item_id=NEW.item_id AND ordinal=NEW.ordinal)
BEGIN SELECT RAISE(ABORT,'immutable_unit_identity'); END;

CREATE TRIGGER production_unit_identity BEFORE UPDATE OF location_id,id,item_id,ordinal ON production_units
WHEN NEW.location_id IS NOT OLD.location_id OR NEW.id IS NOT OLD.id
  OR NEW.item_id IS NOT OLD.item_id OR NEW.ordinal IS NOT OLD.ordinal
BEGIN SELECT RAISE(ABORT,'immutable_unit_identity'); END;

CREATE TRIGGER allocation_integer_insert BEFORE INSERT ON bill_allocations
WHEN typeof(NEW.base_lak)<>'integer'
BEGIN SELECT RAISE(ABORT,'invalid_allocation_amount'); END;

CREATE TRIGGER allocation_integer_update BEFORE UPDATE OF base_lak ON bill_allocations
WHEN typeof(NEW.base_lak)<>'integer'
BEGIN SELECT RAISE(ABORT,'invalid_allocation_amount'); END;
