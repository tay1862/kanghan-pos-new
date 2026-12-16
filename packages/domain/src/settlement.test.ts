import { expect, test } from 'bun:test';
import { lak } from './money';
import { billBalance, settlementTotals } from './settlement';
import { quoteTender, refundable } from './tenders';

test('a pre-close refund restores debt while a return on a closed sale never does', () => {
  expect(billBalance(50000, 50000, 25000, false)).toEqual({
    paidLak: 50000,
    refundedLak: 25000,
    netLak: lak(25000),
    dueLak: lak(25000),
  });
  expect(billBalance(50000, 50000, 25000, true)).toMatchObject({ netLak: 25000, dueLak: 0 });
  expect(billBalance(50000, 75000, 25000, true)).toMatchObject({ netLak: 50000, dueLak: 0 });
  expect(billBalance(0, 0, 0, true).dueLak).toBe(lak(0));
  expect(() => billBalance(50000, 49999, 0, true)).toThrow('incomplete_settlement');
  expect(() => billBalance(50000, 50000, 50001, false)).toThrow();
  expect(() => billBalance(50000, 50001, 0, false)).toThrow();
});

test('one settled child never covers another and large totals fail safely', () => {
  const rows = [billBalance(15000, 15000, 0, false), billBalance(25000, 5001, 1, false)];
  expect(settlementTotals(rows)).toEqual({
    paidLak: lak(20001),
    refundedLak: lak(1),
    netLak: lak(20000),
    dueLak: lak(20000),
  });
  expect(() =>
    settlementTotals([
      billBalance(1, 1, 0, true),
      billBalance(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 0, true),
    ]),
  ).toThrow();
});

test('cash applied and change conserve every kip after the verified transfer', () => {
  for (let i = 1; i <= 120; i++) {
    const due = i * 1009;
    const transfer = i * 507;
    const tendered = i * 544;
    const result = quoteTender(due, [
      { method: 'CASH', tenderedLak: tendered },
      { method: 'TRANSFER', amountLak: transfer, verifiedByOwner: true },
    ]);
    expect(result.appliedCashLak + result.changeLak).toBe(tendered);
    expect(result.appliedCashLak + result.transferLak).toBe(due);
    expect(result.remainingLak).toBe(lak(0));
    expect(refundable(result.appliedCashLak, [i], result.appliedCashLak - i)).toBe(lak(0));
    expect(() => refundable(result.appliedCashLak, [], result.appliedCashLak + 1)).toThrow(
      'refund_exceeds_balance',
    );
  }
});
