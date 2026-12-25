import { lak, sumLak } from '@kanghan/domain';
import { ApiError } from '../commands';

type Unit = { unitId: string; baseLak: number };
export const discountSnapshotSql = `COALESCE((SELECT json_object(
  'version',d.ticket_version,'grossLak',d.gross_lak,'discountLak',d.discount_lak,'units',
  (SELECT json_group_array(json_object('unitId',u.unit_id,'baseLak',u.gross_lak,'discountLak',u.discount_lak) ORDER BY u.unit_id)
   FROM active_discount_units u WHERE u.location_id=d.location_id AND u.ticket_id=d.ticket_id))
  FROM active_ticket_discount d WHERE d.location_id=t.location_id AND d.ticket_id=t.id),'null')`;

export type DiscountSnapshot = { version: number; grossLak: number; discountLak: number; units: (Unit & { discountLak: number })[] };

// Read immutable unit allocations in the same SQL snapshot as the bill tree;
// reject corruption or a stale/replaced portion instead of charging it.
export function readDiscount(raw: string, units: readonly Unit[], version: number) {
  const byId = new Map<string, number>();
  const record = JSON.parse(raw) as DiscountSnapshot | null;
  if (!record) return { total: 0, units: byId };
  try {
    const prices = new Map(units.map((u) => [u.unitId, u.baseLak]));
    if (record.version > version || prices.size !== record.units.length || prices.size !== units.length)
      throw new RangeError('discount_units');
    for (const row of record.units) {
      if (prices.get(row.unitId) !== row.baseLak || lak(row.discountLak) > row.baseLak || byId.has(row.unitId))
        throw new RangeError('discount_unit');
      byId.set(row.unitId, row.discountLak);
    }
    if (sumLak(units.map((u) => lak(u.baseLak))) !== record.grossLak ||
      sumLak([...byId.values()].map(lak)) !== record.discountLak || record.discountLak > record.grossLak)
      throw new RangeError('discount_total');
    return { total: record.discountLak, units: byId };
  } catch {
    throw new ApiError('BILL_INCONSISTENT', 409);
  }
}

export function pricedUnits(units: readonly Unit[], discounts: ReadonlyMap<string, number>) {
  const grossLak = sumLak(units.map((unit) => lak(unit.baseLak)));
  const discountLak = sumLak(units.map((unit) => lak(discounts.get(unit.unitId) ?? 0)));
  return { subtotalLak: grossLak - discountLak, ...(discountLak ? { grossLak, discountLak } : {}) };
}
