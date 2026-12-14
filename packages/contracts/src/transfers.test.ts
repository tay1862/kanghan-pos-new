import { expect, test } from 'bun:test';
import { mergeTicketsInput, moveTicketInput, ticketsMerged } from './tickets';

const sourceId = '50000000-0000-4000-8000-000000000001';
const targetId = '50000000-0000-4000-8000-000000000002';

test('move input preserves old hash order and admits a deliberate separate group', () => {
  const data = moveTicketInput.parse({ position: '  ສາລາ 7  ', expectedVersion: 3 });
  expect(JSON.stringify(data)).toBe('{"expectedVersion":3,"position":"ສາລາ 7"}');
  expect(moveTicketInput.parse({ ...data, confirmDuplicate: true }).confirmDuplicate).toBe(true);
  expect(moveTicketInput.safeParse({ ...data, confirmDuplicate: 'true' }).success).toBe(false);
  expect(moveTicketInput.safeParse({ ...data, expectedVersion: 0 }).success).toBe(false);
});

test('merge requires two distinct tickets and exact versions and rejects supplied financial values', () => {
  const command = { sourceId, targetId, sourceVersion: 3, targetVersion: 2 };
  expect(mergeTicketsInput.parse(command)).toEqual(command);
  for (const fields of [{ sourceId: targetId }, { sourceVersion: -1 }, { targetVersion: 2.5 },
    { sourceVersion: Number.MAX_SAFE_INTEGER + 1 }, { itemSubtotalLak: 12 }, { ownerOverride: true }]) {
    expect(mergeTicketsInput.safeParse({ ...command, ...fields }).success).toBe(false);
  }
});

test('receipts support pre-upgrade merges and whole LAK on newer results', () => {
  const prior = { sourceId, targetId, targetVersion: 3 };
  expect(ticketsMerged.parse(prior)).toEqual(prior);
  expect(ticketsMerged.safeParse({ ...prior, itemSubtotalLak: 12.5 }).success).toBe(false);
});
