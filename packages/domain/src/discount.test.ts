import { expect, test } from 'bun:test';
import { allocateDiscount, discountTotal } from './discount';

test('whole-kip discount is exact for decimal percentages, fixed and boundaries', () => {
  expect(discountTotal(92000, { mode: 'PERCENT', basisPoints: 1250 })).toBe(11500);
  expect(discountTotal(1, { mode: 'PERCENT', basisPoints: 5000 })).toBe(1);
  expect(discountTotal(3, { mode: 'FIXED', amountLak: 3 })).toBe(3);
  expect(discountTotal(Number.MAX_SAFE_INTEGER, { mode: 'PERCENT', basisPoints: 10000 })).toBe(Number.MAX_SAFE_INTEGER);
  expect(() => discountTotal(3, { mode: 'FIXED', amountLak: 4 })).toThrow();
  expect(() => discountTotal(3, { mode: 'PERCENT', basisPoints: 10001 })).toThrow();
});
test('stable-ID remainder allocations are stable across input order, conserve kip and never exceed price', () => {
  const units = ['z','a','m'].map((unitId) => ({ unitId, baseLak: 3 }));
  const result = allocateDiscount(units, 2);
  expect(result).toEqual(allocateDiscount([...units].reverse(), 2));
  expect(result).toEqual([
    { unitId: 'a', baseLak: 3, discountLak: 1 },
    { unitId: 'm', baseLak: 3, discountLak: 1 },
    { unitId: 'z', baseLak: 3, discountLak: 0 },
  ]);
  expect(() => allocateDiscount(units, 10)).toThrow();
  expect(() => allocateDiscount([units[0], units[0]], 1)).toThrow();
});
