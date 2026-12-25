import { expect, test } from 'bun:test';
import { discountInput } from './discount';
test('strict discount validates owner-intended whole kip or basis points with reason and observed version', () => {
  const base = { expectedVersion: 3, reason: 'QA' };
  expect(discountInput.safeParse({ ...base, mode: 'FIXED', amountLak: 0 }).success).toBe(true);
  expect(discountInput.safeParse({ ...base, mode: 'PERCENT', basisPoints: 1250 }).success).toBe(true);
  for (const bad of [
    { ...base, mode: 'FIXED', amountLak: 0.1 },
    { ...base, mode: 'PERCENT', basisPoints: 10001 },
    { ...base, mode: 'FIXED', amountLak: -1 },
    { ...base, mode: 'FIXED', amountLak: 1, reason: '  ' },
    { ...base, mode: 'PERCENT', basisPoints: 1250, amountLak: 10 },
    { ...base, mode: 'FIXED', amountLak: 1, expectedVersion: 0 },
  ]) expect(discountInput.safeParse(bad).success).toBe(false);
});
