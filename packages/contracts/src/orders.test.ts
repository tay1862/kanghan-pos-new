import { expect, test } from 'bun:test';
import { orderSubmitted, submitOrderInput } from './orders';

const line = { productId: 'rice', quantity: 1 };

test('order drafts preserve separate Lao notes and normalize omitted fields for stable receipt hashes', () => {
  const draft = submitOrderInput.parse({ catalogVersion: 1, items: [line, { ...line, note: '  ແຍກກ່ອງ  ' }] });
  expect(draft).toEqual({ catalogVersion: 1, items: [{ ...line, note: '' }, { ...line, note: 'ແຍກກ່ອງ' }] });
  expect(Object.hasOwn(draft, 'expectedVersion')).toBe(false);
});

test('the batch limits include both line count and total portions', () => {
  const valid = (items: unknown[]) => submitOrderInput.safeParse({ catalogVersion: 1, items }).success;
  expect(valid([...Array(11).fill(line), { ...line, quantity: 19 }])).toBe(true);
  expect(valid([...Array(11).fill(line), { ...line, quantity: 20 }])).toBe(false);
  expect(valid(Array(13).fill(line))).toBe(false);
  expect(valid([{ ...line, priceLak: 1 }])).toBe(false);
  expect(valid([{ ...line, stationId: 'kitchen' }])).toBe(false);
  expect(valid([{ ...line, note: 'x'.repeat(251) }])).toBe(false);
});

test('a committed order requires distinct lines and one distinct ID for every portion', () => {
  const item = { id: crypto.randomUUID(), quantity: 1, stationId: 'kitchen', unitIds: [crypto.randomUUID()] };
  const base = { ticketId: crypto.randomUUID(), batchId: crypto.randomUUID(), ticketVersion: 2, totalLak: 0 };
  const valid = (items: unknown[]) => orderSubmitted.safeParse({ ...base, items }).success;
  expect(valid([item])).toBe(true);
  expect(valid([{ ...item, quantity: 2 }])).toBe(false);
  expect(valid([item, { ...item, id: crypto.randomUUID() }])).toBe(false);
  expect(valid([item, { ...item, unitIds: [crypto.randomUUID()] }])).toBe(false);
});
