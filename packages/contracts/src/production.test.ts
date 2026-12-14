import { expect, test } from 'bun:test';
import {
  bulkTransitionInput, ownerVoidInput, rerouteInput, stationQuery, transitionInput, voidInput, voidedUnits,
} from './production';

const one = { id: crypto.randomUUID(), expectedVersion: 1 };
const item = { units: [one], reason: ' ລູກຄ້າປ່ຽນເມນູ ' };
const owner = { ...item, ticketId: crypto.randomUUID(), expectedTicketVersion: 3 };

test('production bulk requires distinct versioned units, bounded at 25 and no Served state', () => {
  const units = Array.from({ length: 25 }, () => ({ ...one, id: crypto.randomUUID() }));
  expect(bulkTransitionInput.parse({ action: 'READY', units }).units).toHaveLength(25);
  for (const bad of [[], [one, one], [one, ...units], [{ ...one, expectedVersion: 3.5 }]]) {
    expect(bulkTransitionInput.safeParse({ action: 'START', units: bad }).success).toBe(false);
  }
  expect(bulkTransitionInput.safeParse({ action: 'SERVED', units }).success).toBe(false);
  expect(transitionInput.safeParse({ expectedVersion: Number.MAX_SAFE_INTEGER }).success).toBe(false);
});

test('an Owner void must confirm the ticket and cannot be smuggled into the Staff request', () => {
  expect(ownerVoidInput.parse(owner).reason).toBe(item.reason.trim());
  expect(ownerVoidInput.safeParse(item).success).toBe(false);
  expect(voidInput.safeParse(owner).success).toBe(false);
  for (const patch of [{ ownerOverride: true }, { priceLak: 0 }, { actorId: 'owner' }, { status: 'READY' }]) {
    expect(voidInput.safeParse({ ...item, ...patch }).success).toBe(false);
  }
});

test('rerouting and voiding require an explicit readable reason', () => {
  for (const reason of ['', '    ', '\u200b', 'a\u0000b', 'a\nb', 'ກ'.repeat(251)]) {
    expect(rerouteInput.safeParse({ expectedVersion: 1, targetStation: 'bar', reason }).success).toBe(false);
    expect(ownerVoidInput.safeParse({ ...owner, reason }).success).toBe(false);
  }
  expect(rerouteInput.parse({ expectedVersion: 1, targetStation: 'bar', reason: 'ດ'.repeat(250) }).reason).toHaveLength(250);
});

test('cursor validates both timestamp and unit ID and still accepts T12 UUIDs', () => {
  for (const after of [one.id, `2026-12-14T03:00:00.000Z|${one.id}`]) {
    expect(stationQuery.parse({ after }).after).toBe(after);
  }
  for (const after of ['bad', `2026-02-31T10:01:00.000Z|${one.id}`, `${one.id}|extra`, '00:00|bad']) {
    expect(stationQuery.safeParse({ after }).success).toBe(false);
  }
  expect(stationQuery.safeParse({ status: 'SERVED' }).success).toBe(false);
});

test('historical void receipts can still be parsed without inventing a subtotal', () => {
  const prior = { itemId: crypto.randomUUID(), ticketId: owner.ticketId, units: [{ id: one.id, version: 2, status: 'CANCELLED' as const }] };
  expect(voidedUnits.parse(prior)).toEqual(prior);
});
