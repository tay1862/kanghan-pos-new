import { expect, test } from 'bun:test';
import { businessDate } from './write';

test('opening date changes at midnight in Vientiane across year boundaries', () => {
  const midnight = Date.parse('2026-12-31T17:00:00Z');
  expect(businessDate(midnight - 1, 'Asia/Vientiane')).toBe('2026-12-31');
  expect(businessDate(midnight, 'Asia/Vientiane')).toBe('2027-01-01');
});
