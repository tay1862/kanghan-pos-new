import { type MenuPage, type MenuProduct, submitOrderInput } from '@kanghan/contracts';
import { OrderIssue } from './gateway';

export type Line = {
  id: number;
  product: MenuProduct;
  quantity: number;
  note: string;
  previousPrice?: number;
};
export type Basket = { version: number; lines: Line[] };
export const empty = (): Basket => ({ version: 0, lines: [] });
export const count = (cart: Basket) => cart.lines.reduce((n, row) => n + row.quantity, 0);
export function amount(cart: Basket) {
  const sum = cart.lines.reduce((n, row) => n + row.quantity * row.product.priceLak, 0);
  if (!Number.isSafeInteger(sum)) throw new OrderIssue('INVALID_TOTAL');
  return sum;
}
export function orderable(p: MenuProduct) {
  return p.available === 1 && p.orderable && Boolean(p.destinationStationId);
}
export function makeBody(cart: Basket, expectedVersion: number, queued = false) {
  if (!cart.lines.length || cart.lines.some((line) => !orderable(line.product)))
    throw new OrderIssue('PRODUCT_UNAVAILABLE');
  amount(cart);
  return submitOrderInput.parse({
    catalogVersion: cart.version,
    expectedVersion,
    ...(queued ? { queued: true } : {}),
    items: cart.lines.map(({ product, quantity, note }) => ({ productId: product.id, quantity, note })),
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
export function add(cart: Basket, version: number, product: MenuProduct, separate = false): Basket {
  if (!orderable(product)) throw new OrderIssue('PRODUCT_UNAVAILABLE');
  if (cart.lines.length && cart.version !== version) throw new OrderIssue('PRICE_CHANGED');
  const index = separate
    ? -1
    : cart.lines.findIndex((line) => line.product.id === product.id && !line.note.trim());
  if (index >= 0) return edit(cart, index, cart.lines[index].quantity + 1);
  const id = Math.max(0, ...cart.lines.map((l) => l.id)) + 1;
  return edit(
    { version, lines: [...cart.lines, { id, product, quantity: 1, note: '' }] },
    cart.lines.length,
    1,
  );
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
    return {
      ...line,
      product,
      previousPrice: product.priceLak === line.product.priceLak ? undefined : line.product.priceLak,
    };
  });
  const next = { version: latest.catalogVersion, lines };
  amount(next);
  return next;
}
