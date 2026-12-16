import { creditAfterRefund } from './settlement';
import type { Lak } from './money';
import { lak, sumLak } from './money';

export type Tender = Readonly<
  { method: 'CASH'; tenderedLak: number } | { method: 'TRANSFER'; amountLak: number; verifiedByOwner: boolean }
>;
export function quoteTender(dueInput: number, tenders: readonly Tender[]) {
  // Quote calculation only: confirmation, authorization and balance belong to a guarded ledger command.
  const due = lak(dueInput);
  if (
    tenders.length < 1 ||
    tenders.length > 2 ||
    new Set(tenders.map((x) => x.method)).size !== tenders.length ||
    due === 0
  )
    throw new RangeError('invalid_tender');
  const transfer = tenders.find((x) => x.method === 'TRANSFER');
  const cash = tenders.find((x) => x.method === 'CASH');
  const transferred = lak(transfer?.amountLak ?? 0);
  const tendered = lak(cash?.tenderedLak ?? 0);
  if (transfer && (!transfer.verifiedByOwner || transferred === 0)) throw new RangeError('unverified_transfer');
  if (transferred > due) throw new RangeError('payment_exceeds_due');
  const appliedCash = lak(Math.min(tendered, due - transferred));
  if (cash && appliedCash === 0) throw new RangeError('invalid_cash');
  const applied = sumLak([transferred, appliedCash]);
  return {
    appliedLak: applied,
    transferLak: transferred,
    appliedCashLak: appliedCash,
    tenderedLak: tendered,
    changeLak: lak(tendered - appliedCash),
    remainingLak: lak(due - applied),
    settled: applied === due,
  };
}

type Base = Readonly<{ id: string; baseLak: number }>;
/** Distribute a whole-Kip amount by largest fractional remainder, tie-broken by stable ASCII unit ID. */
export function allocateProportionally(
  input: number,
  units: readonly Base[],
  boundedByBase: boolean,
): ReadonlyMap<string, Lak> {
  const amount = BigInt(lak(input));
  if (
    units.length === 0 ||
    units.some((u) => !/^[a-zA-Z0-9_-]{1,128}$/.test(u.id)) ||
    new Set(units.map((x) => x.id)).size !== units.length
  )
    throw new RangeError('invalid_units');
  const weights = units.map((u) => ({ id: u.id, weight: BigInt(lak(u.baseLak)) }));
  const total = weights.reduce((sum, u) => sum + u.weight, 0n);
  if ((amount > 0n && total === 0n) || (boundedByBase && amount > total))
    throw new RangeError('allocation_exceeds_base');
  if (total === 0n) return new Map(weights.map((u) => [u.id, lak(0)]));
  const pieces = weights.map((u) => ({
    id: u.id,
    share: (amount * u.weight) / total,
    remainder: (amount * u.weight) % total,
  }));
  let left = amount - pieces.reduce((sum, p) => sum + p.share, 0n);
  pieces.sort((a, b) =>
    a.remainder === b.remainder ? (a.id < b.id ? -1 : 1) : a.remainder > b.remainder ? -1 : 1,
  );
  for (const p of pieces) {
    if (left === 0n) break;
    p.share++;
    left--;
  }
  return new Map(pieces.map((p) => [p.id, lak(Number(p.share))]));
}

export function refundable(payment: number, prior: readonly number[], next: number) {
  return creditAfterRefund(payment, sumLak(prior.map((x) => lak(x))), next);
}
