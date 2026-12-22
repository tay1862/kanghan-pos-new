// Older receipts can lack an item list. Use the original batch and immutable item IDs for those
// labels. In current batches the stored receipt supplies the submitted order of all portions.
export function batchOrdinal(location: string, batch: string, item: string, ordinal: string) {
  return `(${ordinal}-1+COALESCE(
    (SELECT 1+COALESCE(SUM(previous.value->>'quantity'),0)
      FROM order_batches ob
      JOIN command_receipts receipt ON receipt.location_id=ob.location_id
        AND receipt.actor_id=ob.actor_id AND receipt.command_id=ob.command_id
      JOIN json_each(receipt.result_json,'$.items') line ON line.value->>'id'=${item}
      LEFT JOIN json_each(receipt.result_json,'$.items') previous ON previous.key<line.key
      WHERE ob.location_id=${location} AND ob.id=${batch} GROUP BY line.key),
    (SELECT 1+COALESCE(SUM(other.qty),0) FROM order_items other
      WHERE other.location_id=${location} AND other.batch_id=${batch} AND other.id<${item})))`;
}
