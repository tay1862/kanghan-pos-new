-- Optional public HTTPS image links are display metadata. The menu retains every prior product.
ALTER TABLE products ADD COLUMN image_url TEXT CHECK (
  image_url IS NULL OR (length(image_url) BETWEEN 9 AND 2048 AND substr(image_url, 1, 8) = 'https://')
);
