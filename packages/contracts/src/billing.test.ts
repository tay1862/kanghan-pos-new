import { expect, test } from 'bun:test';
import { checkoutInput, splitInput } from './billing';

const group = {
  expectedVersion: 3,
  billId: crypto.randomUUID(),
  groups: [[crypto.randomUUID()], [crypto.randomUUID()]],
};
test('billing commands accept only an observed version, bill and explicit units', () => {
  expect(splitInput.parse(group)).toEqual(group);
  for (const patch of [
    { groups: [] },
    { groups: [[]] },
    { groups: [[], group.groups[1]] },
    { groups: [['rice'], ['drink']] },
    { groups: Array(1000).fill(group.groups[0]) },
    { billId: 'other' },
    { actorId: 'owner' },
    { discountLak: 1 },
    { taxLak: 1 },
    { itemSubtotalLak: 1 },
    { expectedVersion: 0 },
    { expectedVersion: 1.5 },
    { expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    expect(splitInput.safeParse({ ...group, ...patch }).success).toBe(false);
  }
  expect(checkoutInput.safeParse({ expectedVersion: 2, paid: true }).success).toBe(false);
});
