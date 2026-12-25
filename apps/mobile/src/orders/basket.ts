import { type MenuPage, type MenuProduct, type ModifierSelection, type ModifierSnapshot, modifiedPrice, resolveModifiers, submitOrderInput } from '@kanghan/contracts';
import { OrderIssue } from './gateway';

export type Line = {
  id: number;
  product: MenuProduct;
  quantity: number;
  note: string;
  previousPrice?: number;
  modifiers?: ModifierSelection;
  modifierSnapshot?: ModifierSnapshot;
};
export type Basket = { version: number; lines: Line[] };
export const empty = (): Basket => ({ version: 0, lines: [] });
export const count = (cart: Basket) => cart.lines.reduce((n, row) => n + row.quantity, 0);
export function amount(cart: Basket) {
  const sum = cart.lines.reduce((n, row) => n + row.quantity * linePrice(row), 0);
  if (!Number.isSafeInteger(sum)) throw new OrderIssue('INVALID_TOTAL');
  return sum;
}
// The old snapshot is shown while a withdrawn option awaits review, but it cannot be submitted.
export function linePrice(line: Line) {
  const current = resolveModifiers(line.product.modifierGroups ?? [], line.modifiers ?? []);
  const price = modifiedPrice(line.product.priceLak, current ?? line.modifierSnapshot ?? []);
  if (price === null) throw new OrderIssue('INVALID_TOTAL');
  return price;
}
export function canSendLine(line: Line) {
  const resolved = resolveModifiers(line.product.modifierGroups ?? [], line.modifiers ?? []);
  return orderable(line.product) && resolved !== null && modifiedPrice(line.product.priceLak, resolved) !== null;
}
export function orderable(p: MenuProduct) {
  return p.available === 1 && p.orderable && Boolean(p.destinationStationId);
}
export function makeBody(cart: Basket, expectedVersion: number, queued = false) {
  if (!cart.lines.length || cart.lines.some((line) => !canSendLine(line)))
    throw new OrderIssue('PRODUCT_UNAVAILABLE');
  amount(cart);
  return submitOrderInput.parse({
    catalogVersion: cart.version,
    expectedVersion,
    ...(queued ? { queued: true } : {}),
    items: cart.lines.map(({ product, quantity, note, modifiers }) => ({ productId: product.id, quantity, note, ...(modifiers?.length ? { modifiers } : {}) })),
  });
}
export function edit(cart: Basket, index: number, quantity: number, note?: string): Basket {
  const line = cart.lines[index];
  if (!line || !Number.isInteger(quantity) || quantity < 0) throw new OrderIssue('INVALID_INPUT');
  const lines = cart.lines.slice();
  if (quantity === 0) lines.splice(index, 1);
  else lines[index] = { ...line, quantity, note: note ?? line.note };
  const next = lines.length ? { ...cart, lines } : empty();
  if (count(next) > 30 || lines.length > 12) throw new OrderIssue('LIMIT');
  amount(next);
  return next;
}
export function add(cart: Basket, version: number, product: MenuProduct, separate = false, modifiers: ModifierSelection = []): Basket {
  if (!orderable(product)) throw new OrderIssue('PRODUCT_UNAVAILABLE');
  if (cart.lines.length && cart.version !== version) throw new OrderIssue('PRICE_CHANGED');
  const snapshot = resolveModifiers(product.modifierGroups ?? [], modifiers);
  if (snapshot === null) throw new OrderIssue('INVALID_INPUT');
  const index = separate
    ? -1
    : cart.lines.findIndex((line) => line.product.id === product.id && !line.note.trim()
      && JSON.stringify(line.modifierSnapshot ?? []) === JSON.stringify(snapshot));
  if (index >= 0) return edit(cart, index, cart.lines[index].quantity + 1);
  const id = Math.max(0, ...cart.lines.map((l) => l.id)) + 1;
  return edit(
    { version, lines: [...cart.lines, { id, product, quantity: 1, note: '', ...(snapshot.length ? { modifiers, modifierSnapshot: snapshot } : {}) }] },
    cart.lines.length,
    1,
  );
}
export function editModifiers(cart: Basket, index: number, modifiers: ModifierSelection): Basket {
  const line = cart.lines[index];
  if (!line) throw new OrderIssue('INVALID_INPUT');
  const snapshot = resolveModifiers(line.product.modifierGroups ?? [], modifiers);
  if (!snapshot) throw new OrderIssue('INVALID_INPUT');
  const next = { ...cart, lines: cart.lines.map((row, i) => i === index
    ? { ...row, modifiers: modifiers.length ? modifiers : undefined, modifierSnapshot: snapshot.length ? snapshot : undefined }
    : row) };
  amount(next);
  return next;
}
export function splitOne(cart: Basket, id: number): { cart: Basket; id: number } {
  const index = cart.lines.findIndex((line) => line.id === id);
  const group = cart.lines[index];
  if (!group || group.quantity < 2) throw new OrderIssue('INVALID_INPUT');
  if (cart.lines.length >= 12) throw new OrderIssue('LIMIT');
  const single = { ...group, id: Math.max(...cart.lines.map((line) => line.id)) + 1, quantity: 1 };
  const lines = cart.lines.slice();
  lines.splice(index, 1, single, { ...group, quantity: group.quantity - 1 });
  return { cart: { ...cart, lines }, id: single.id };
}
// A catalog refresh must not silently remove a portion or send it to a replacement product.
export function reprice(cart: Basket, latest: MenuPage): Basket {
  const lines = cart.lines.map((line) => {
    const product = latest.products.find((p) => p.id === line.product.id);
    if (!product) return { ...line, product: { ...line.product, orderable: false } };
    const current = resolveModifiers(product.modifierGroups ?? [], line.modifiers ?? []);
    const priced = { ...line, product, modifierSnapshot: current === null ? line.modifierSnapshot : current.length ? current : undefined };
    return {
      ...priced,
      previousPrice: linePrice(priced) === linePrice(line) ? undefined : linePrice(line),
    };
  });
  const next = { version: latest.catalogVersion, lines };
  amount(next);
  return next;
}
