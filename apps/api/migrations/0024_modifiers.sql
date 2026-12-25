-- Dish-specific modifier definitions are catalog data. Existing products remain unchanged;
-- every submitted line keeps its own selected names and prices in the immutable item snapshot.
ALTER TABLE products ADD COLUMN modifier_groups_json TEXT NOT NULL DEFAULT '[]'
  CHECK(json_valid(modifier_groups_json) AND json_type(modifier_groups_json)='array');
ALTER TABLE order_items ADD COLUMN modifier_snapshot TEXT NOT NULL DEFAULT '[]'
  CHECK(json_valid(modifier_snapshot) AND json_type(modifier_snapshot)='array');
-- The existing immutable order_item UPDATE/REPLACE triggers cover this new column too.
