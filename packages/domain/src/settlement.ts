import { lak, sumLak } from './money';

// A refund during checkout reverses a credit. After close it is a return
// against the completed sale, and must never create a new debt.
export function billBalance(subtotalLak: number, paidLak: number, refundedLak: number, closed: boolean) {
  const subtotal = lak(subtotalLak);
  const netLak = lak(lak(paidLak) - lak(refundedLak));
  const remaining = lak(subtotal - netLak);
  if (closed && paidLak < subtotal) throw new RangeError('incomplete_settlement');
  return { paidLak, refundedLak, netLak, dueLak: closed ? lak(0) : remaining };
}

export function creditAfterRefund(applied: number, previous: number, amount: number) {
  const credit = lak(lak(applied) - lak(previous));
  if (!lak(amount) || amount > credit) throw new RangeError('refund_exceeds_balance');
  return lak(credit - amount);
}

export function settlementTotals(rows: readonly ReturnType<typeof billBalance>[]) {
  return {
    paidLak: sumLak(rows.map((b) => lak(b.paidLak))),
    refundedLak: sumLak(rows.map((b) => lak(b.refundedLak))),
    netLak: sumLak(rows.map((b) => b.netLak)),
    dueLak: sumLak(rows.map((b) => b.dueLak)),
  };
}
