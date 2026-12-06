-- Owner-managed draft only. Fiscal receipts must snapshot separately after policy sign-off.
CREATE TABLE receipt_branding_drafts (
  location_id TEXT PRIMARY KEY NOT NULL REFERENCES business_locations(id),
  version INTEGER NOT NULL CHECK(version BETWEEN 2 AND 9007199254740991),
  header TEXT NOT NULL CHECK(length(header)<=80),
  footer TEXT NOT NULL CHECK(length(footer)<=120)
);
