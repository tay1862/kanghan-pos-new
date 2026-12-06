import { expect, test } from 'bun:test';
import { lak, sumLak } from './index';
test('adds integer kip exactly', () => {
  expect(sumLak([lak(20000), lak(30000)])).toBe(lak(50000));
});
test('rejects invalid and out-of-range values', () => {
  for (const value of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => lak(value)).toThrow(RangeError);
  }
  expect(() => sumLak([lak(Number.MAX_SAFE_INTEGER), lak(1)])).toThrow(RangeError);
});
