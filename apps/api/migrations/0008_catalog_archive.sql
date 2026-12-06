ALTER TABLE categories ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order BETWEEN 0 AND 9999);
ALTER TABLE categories ADD COLUMN archived_at TEXT;
ALTER TABLE products ADD COLUMN archived_at TEXT;
CREATE INDEX categories_live_page ON categories(location_id,archived_at,id);
CREATE INDEX products_live_page ON products(location_id,archived_at,id);
