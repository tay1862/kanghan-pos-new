import { expect, test } from 'bun:test';
import { lak } from './index';
import { previewPortionSplit } from './split-snapshot';
const row = (unitId: string, grossLak = 25000, discountLak = 0, taxLak = 0, netLak = grossLak) => ({
  unitId,
  grossLak,
  discountLak,
  taxLak,
  netLak,
});
const totals = (gross: number, discount: number, tax: number, net: number) => ({
  grossLak: lak(gross),
  discountLak: lak(discount),
  taxLak: lak(tax),
  netLak: lak(net),
});
test('two of four identical portions move by stable identity and every kip is preserved', () => {
  const original = ['a', 'b', 'c', 'd'].map((id) => row(id));
  const preview = previewPortionSplit(original, [
    ['b', 'd'],
    ['a', 'c'],
  ]);
  expect(preview.groups.map((group) => group.rows.map((r) => r.unitId))).toEqual([
    ['b', 'd'],
    ['a', 'c'],
  ]);
  expect(preview.groups.map((group) => group.totals.netLak)).toEqual([lak(50000), lak(50000)]);
  expect(preview.original).toEqual(totals(100000, 0, 0, 100000));
});
test('existing inclusive or exclusive synthetic snapshots are preserved without choosing a VAT mode', () => {
  const inclusive = [row('inc-a', 11000, 1, 999, 10999), row('inc-b', 11000, 2, 998, 10998)];
  const exclusive = [row('exc-a', 10000, 1, 999, 10998), row('exc-b', 10000, 2, 998, 10996)];
  const preview = previewPortionSplit(inclusive, [['inc-b'], ['inc-a']]);
  expect(preview.original).toEqual(totals(22000, 3, 1997, 21997));
  expect(preview.groups[1].rows).toEqual([inclusive[0]]);
  expect(previewPortionSplit(exclusive, [['exc-a'], ['exc-b']]).original).toEqual(
    totals(20000, 3, 1997, 21994),
  );
});
test('duplicates, missing units, unknown units and amount overflow are rejected', () => {
  const rows = [row('a'), row('b'), row('c')];
  expect(() => previewPortionSplit(rows, [['a'], ['a', 'b', 'c']])).toThrow('invalid_split_partition');
  expect(() => previewPortionSplit(rows, [['a'], ['b']])).toThrow('incomplete_split_partition');
  expect(() => previewPortionSplit(rows, [['a'], ['b', 'foreign']])).toThrow('invalid_split_partition');
  expect(() => previewPortionSplit(rows, [[], ['a', 'b', 'c']])).toThrow('invalid_split_groups');
  expect(() => previewPortionSplit([row('a'), row('a')], [['a'], ['b']])).toThrow('invalid_split_snapshot');
  expect(() => previewPortionSplit([row('a', 10, 11), row('b')], [['a'], ['b']])).toThrow(
    'invalid_split_snapshot',
  );
  expect(() => previewPortionSplit([row('a', Number.MAX_SAFE_INTEGER), row('b', 1)], [['a'], ['b']])).toThrow(
    RangeError,
  );
});

test('partition respects zero-priced units, odd kip, arbitrary ordering and input ownership', () => {
  const original = [row('a', 0), row('b', 25001), row('c', 24999)];
  const result = previewPortionSplit(original, [['b'], ['a', 'c']]);
  expect(result.groups.map((g) => g.totals.netLak)).toEqual([lak(25001), lak(24999)]);
  expect(result.original).toEqual(totals(50000, 0, 0, 50000));
  expect(result.groups[0].rows[0]).not.toBe(original[1]);
  expect(() => previewPortionSplit(original, [['a', 'b', 'c']])).toThrow('invalid_split_groups');
  for (const price of [0.25, -1, NaN, Infinity]) {
    expect(() => previewPortionSplit([row('a', price), row('b')], [['a'], ['b']])).toThrow(RangeError);
  }
});

test('all quantities from 2 through 120 conserve each stored component', () => {
  for (let n = 2; n <= 120; n++) {
    const rows = Array.from({ length: n }, (_, i) =>
      row(`id-${i}`, 25001 + i, i % 3, i % 5, 25001 + i - (i % 3) + (i % 5)),
    );
    const groups = Array.from({ length: Math.min(n, 7) }, () => [] as string[]);
    for (const [i, unit] of rows.entries()) groups[i % groups.length].push(unit.unitId);
    const split = previewPortionSplit(rows, groups.reverse());
    for (const key of ['grossLak', 'discountLak', 'taxLak', 'netLak'] as const) {
      expect(split.groups.reduce((sum, g) => sum + g.totals[key], 0)).toBe(
        rows.reduce((sum, x) => sum + x[key], 0),
      );
    }
  }
});
