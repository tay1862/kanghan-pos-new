import { expect, test } from 'bun:test';
import { inputScript, localScript, textScriptRuns } from '../src/typography';

test('keeps Lao and Thai bases, marks and joining controls in their native runs', () => {
  const text = 'QA #07 · ນ້ຳປັ່ນ\u200d / น้ำแข็ง ₭50,000';
  const runs = textScriptRuns(text);
  expect(runs.map((x) => x.script)).toEqual(['system', 'lao', 'system', 'thai', 'system']);
  expect(runs[1]?.value).toBe('ນ້ຳປັ່ນ\u200d');
  expect(runs[3]?.value).toBe('น้ำแข็ง');
  expect(runs.map((x) => x.value).join('')).toBe(text);
  expect(textScriptRuns('ເຂົ້າผัด😀').map((x) => x.value)).toEqual(['ເຂົ້າ', 'ผัด', '😀']);
});
test('uses input or placeholder script without applying it to credentials or Latin', () => {
  expect(localScript('Table #12 ₭')).toBeUndefined();
  expect(inputScript('', 'ໂຕະ', false)).toBe('lao');
  expect(inputScript('โต๊ะ 12', 'ໂຕະ', false)).toBe('thai');
  expect(inputScript('Table 12', 'ໂຕະ', false)).toBeUndefined();
  expect(inputScript('', 'ລະຫັດ', true)).toBeUndefined();
});
