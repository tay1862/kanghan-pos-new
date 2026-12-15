import { lak, sumLak } from './money';
import type { Lak } from './money';

type Amounts = Readonly<{ grossLak: number; discountLak: number; taxLak: number; netLak: number }>;
export type PortionAllocation = Amounts & Readonly<{ unitId: string }>;
type Totals = Readonly<Record<keyof Amounts, Lak>>;
const fields = ['grossLak', 'discountLak', 'taxLak', 'netLak'] as const;
const identity = (value: string) => /^[a-zA-Z0-9_-]{1,128}$/.test(value);
function totals(rows: readonly PortionAllocation[]): Totals {
  return {
    grossLak: sumLak(rows.map((x) => lak(x.grossLak))),
    discountLak: sumLak(rows.map((x) => lak(x.discountLak))),
    taxLak: sumLak(rows.map((x) => lak(x.taxLak))),
    netLak: sumLak(rows.map((x) => lak(x.netLak))),
  };
}

/**
 * Repartition already-priced portion snapshots without recalculating tax or discounts.
 * This is a calculation only; no checkout state, payment eligibility, rounding, or tax policy is selected here.
 */
export function previewPortionSplit(
  allocations: readonly PortionAllocation[],
  groups: readonly (readonly string[])[],
) {
  if (groups.length < 2 || groups.some((g) => !g.length)) throw new RangeError('invalid_split_groups');
  const snapshots = new Map<string, PortionAllocation>();
  for (const row of allocations) {
    if (!identity(row.unitId) || snapshots.has(row.unitId) || row.discountLak > row.grossLak)
      throw new RangeError('invalid_split_snapshot');
    for (const field of fields) lak(row[field]);
    snapshots.set(row.unitId, row);
  }
  const retained = new Set<string>();
  const portions = groups.map((group) => {
    const rows = group.map((id) => {
      const row = snapshots.get(id);
      if (!row || retained.has(id)) throw new RangeError('invalid_split_partition');
      retained.add(id);
      return { ...row };
    });
    return { rows, totals: totals(rows) };
  });
  if (retained.size !== allocations.length) throw new RangeError('incomplete_split_partition');
  const original = totals(allocations);
  if (fields.some((field) => sumLak(portions.map((x) => x.totals[field])) !== original[field]))
    throw new RangeError('split_amount_mismatch');
  return { original, groups: portions };
}
