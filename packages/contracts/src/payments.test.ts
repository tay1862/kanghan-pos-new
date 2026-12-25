import { expect, test } from 'bun:test';
import { paymentInput, refundInput, closeTicketInput, historyQuery } from './payments';

const base = { billId: crypto.randomUUID(), expectedVersion: 3 };
const transfer = { method: 'TRANSFER', verifiedByOwner: true, reference: ' test-B.1 ', amountLak: 25001 };
const cash = { method: 'CASH', tenderedLak: 50000 };

test('payments require positive whole kip, strict inputs and explicit verified transfer references', () => {
  const valid = { ...base, tenders: [transfer, cash] };
  expect(paymentInput.parse(valid).tenders[0]).toMatchObject({ reference: 'TEST-B.1' });
  for (const tenders of [
    [],
    [cash, cash, cash],
    [{ ...cash, tenderedLak: 0 }],
    [{ ...cash, tenderedLak: 1.1 }],
    [{ ...cash, tenderedLak: Number.MAX_SAFE_INTEGER + 1 }],
    [{ ...transfer, reference: ' ' }],
    [{ ...transfer, reference: 'X Y' }],
    [{ ...transfer, verifiedByOwner: false }],
    [{ ...transfer, amountLak: -1 }],
    [{ ...cash, changeLak: 1 }],
    [{ method: 'CARD', amountLak: 20 }],
  ])
    expect(paymentInput.safeParse({ ...base, tenders }).success).toBe(false);
  for (const patch of [
    { expectedVersion: 0 },
    { billId: 'other' },
    { locationId: 'venue' },
    { actorId: 'test' },
    { amountLak: 1 },
    { settled: true },
  ]) {
    expect(paymentInput.safeParse({ ...valid, ...patch }).success).toBe(false);
  }
});

test('refund accepts bill and reason but no amount/method override. Close requires a server warning token when supplied', () => {
  const refund = {
    expectedVersion: 5,
    billId: crypto.randomUUID(),
    reason: '  ທົດສອບ  ',
  };
  expect(refundInput.parse(refund).reason).toBe('ທົດສອບ');
  expect(refundInput.safeParse({ ...refund, reference:'ABC-1', verifiedByOwner:true }).success).toBe(true);
  for (const patch of [
    { method: 'TRANSFER' },
    { reason: ' ' },
    { reason: 'a\nb' },
    { reason: 'a'.repeat(251) },
    { amountLak: 0 },
    { reference: '123' },
    { paymentId: crypto.randomUUID() },
    { billId:'bad' },
  ]) {
    expect(refundInput.safeParse({ ...refund, ...patch }).success).toBe(false);
  }
  expect(closeTicketInput.safeParse({ expectedVersion: 5, pendingConfirmation: true }).success).toBe(false);
  expect(closeTicketInput.safeParse({ expectedVersion: 5, pendingConfirmation: 'c'.repeat(64) }).success).toBe(
    true,
  );
  expect(historyQuery.parse({ beforeVersion: '9' })).toEqual({ beforeVersion: 9, limit: 20 });
  expect(historyQuery.safeParse({ limit: 51 }).success).toBe(false);
});
