import { lak, sumLak } from './money';

type Mode = { mode: 'FIXED'; amountLak: number } | { mode: 'PERCENT'; basisPoints: number };
export function discountTotal(gross: number, input: Mode) {
  const base = BigInt(lak(gross));
  if (input.mode === 'FIXED') {
    if (lak(input.amountLak) > gross) throw new RangeError('discount_exceeds_total');
    return input.amountLak;
  }
  const rate = lak(input.basisPoints);
  if (rate > 10000) throw new RangeError('invalid_percent');
  // Half-up to a whole kip; all multiplication happens in integer arithmetic.
  return Number((base * BigInt(rate) + 5000n) / 10000n);
}
export function allocateDiscount(units: readonly { unitId: string; baseLak: number }[], total: number) {
  const gross = sumLak(units.map((u) => lak(u.baseLak)));
  if (new Set(units.map((u) => u.unitId)).size !== units.length || lak(total) > gross)
    throw new RangeError('invalid_discount');
  if (!gross) return units.map((u) => ({ ...u, discountLak: 0 }));
  // Allocate floor shares, then distribute remaining kip by stable unit ID. Every split reuses the
  // same immutable amounts; the ticket total is never rounded a second time.
  const denominator = BigInt(gross);
  const rows = units.map((u) => {
    const scaled = BigInt(u.baseLak) * BigInt(total);
    return { ...u, discountLak: Number(scaled / denominator) };
  });
  const remaining = total - rows.reduce((n, u) => n + u.discountLak, 0);
  rows.sort((a, b) => a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0);
  for (const u of rows.filter((row) => row.discountLak < row.baseLak).slice(0, remaining)) u.discountLak++;
  return rows.map(({ unitId, baseLak, discountLak }) => ({ unitId, baseLak, discountLak }));
}
