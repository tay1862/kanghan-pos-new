-- New receipts include immutable selected option names and prices from the sold portion.
-- Never rewrite already-issued receipt rows or consult the current menu.
DROP VIEW receipt_snapshot_lines;
CREATE VIEW receipt_snapshot_lines AS
SELECT b.location_id,b.ticket_id,b.id AS bill_id,i.id AS item_id,i.name_snapshot AS name,
  COALESCE(h.names_json,'{}') AS names_json,COUNT(*) AS quantity,i.unit_price_lak AS unit_price_lak,
  i.modifier_snapshot AS modifiers_json
FROM bills b
JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id AND a.active=1
JOIN production_units u ON u.location_id=a.location_id AND u.id=a.unit_id
JOIN order_items i ON i.location_id=u.location_id AND i.id=u.item_id
LEFT JOIN order_item_catalog h ON h.location_id=i.location_id AND h.item_id=i.id
WHERE b.status='PAID' GROUP BY b.location_id,b.ticket_id,b.id,i.id;
