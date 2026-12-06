export type Lak = number & { readonly __unit: 'LAK' };
export function lak(input: number): Lak {
  if (!Number.isSafeInteger(input) || input < 0) throw new RangeError('LAK must be a non-negative safe integer');
  return input as Lak;
}
export function sumLak(values: readonly Lak[]): Lak {
  return values.reduce((total, amount) => lak(total + amount), lak(0));
}
