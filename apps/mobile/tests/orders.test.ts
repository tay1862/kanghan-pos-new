import { expect, test } from 'bun:test';
import { ClientError } from '../src/api';
import { testSession } from './fixtures/session';
import { add, amount, count, edit, empty, makeBody, reprice, splitOne } from '../src/orders/basket';
import { Desk } from '../src/orders/desk';
import { type Change, OrderIssue, type Receipt } from '../src/orders/gateway';
import { SampleRestaurant, sampleId } from './fixtures/orders';

const fixture = () => new SampleRestaurant(true, sampleId);
async function ready() {
  const db = fixture();
  const desk = new Desk(
    db,
    sampleId,
    () => {},
    () => {},
    false,
  );
  const ticket = (await db.tickets({})).tickets[1];
  await desk.detail(ticket.id, true);
  const product = desk.snapshot().menu?.products[0];
  if (!product) throw new Error('Missing product');
  return { db, desk, ticket, product };
}
test('same dish, independent Lao notes, quantity edits, stable line identities and exact whole kip', async () => {
  const { product } = await ready();
  let basket = add(empty(), 1, product);
  basket = add(basket, 1, product);
  basket = edit(basket, 0, 2, ' ບໍ່ເຜັດ ');
  basket = add(basket, 1, product, true);
  basket = edit(basket, 1, 1, 'ເຜັດ');
  expect(makeBody(basket, 2)).toEqual({
    catalogVersion: 1,
    expectedVersion: 2,
    items: [
      { productId: 'rice', quantity: 2, note: 'ບໍ່ເຜັດ' },
      { productId: 'rice', quantity: 1, note: 'ເຜັດ' },
    ],
  });
  expect(amount(basket)).toBe(135000);
  const id = basket.lines[1].id;
  expect(edit(basket, 0, 0).lines[0].id).toBe(id);
  expect(edit(edit(basket, 0, 0), 0, 0)).toEqual(empty());
});
test('split one portion keeps the original group, price and count and accepts just one note', async () => {
  const { desk, product } = await ready();
  desk.add(product);
  desk.add(product);
  desk.add(product);
  const before = desk.snapshot().cart;
  const original = before.lines[0].id;
  const selected = desk.splitPortion(original);
  if (selected === undefined) throw new Error('Portion was not split');
  const divided = desk.snapshot().cart;
  expect(divided.lines.map((line) => [line.id, line.quantity])).toEqual([[selected, 1], [original, 2]]);
  expect(count(divided)).toBe(3);
  expect(amount(divided)).toBe(amount(before));
  desk.edit(0, 1, ' ບໍ່ເຜັດ ');
  expect(makeBody(desk.snapshot().cart, 2).items).toEqual([
    { productId: product.id, quantity: 1, note: 'ບໍ່ເຜັດ' },
    { productId: product.id, quantity: 2, note: '' },
  ]);
  expect(() => splitOne(divided, divided.lines[0].id)).toThrow(OrderIssue);
  expect(before.lines).toHaveLength(1);
  expect(before.lines[0].quantity).toBe(3);
});

test('12 lines and 30 portions are inclusive limits and unavailable or unsafe items cannot be sold', async () => {
  const { product } = await ready();
  let b = add(empty(), 1, product);
  for (let i = 1; i < 12; i++) b = add(b, 1, product, true);
  expect(() => add(b, 1, product, true)).toThrow();
  b = edit(b, 0, 19);
  expect(() => splitOne(b, b.lines[0].id)).toThrow(OrderIssue);
  expect(count(b)).toBe(30);
  expect(makeBody(b, 1).items).toHaveLength(12);
  expect(() => edit(b, 0, 20)).toThrow();
  expect(() => add(empty(), 1, { ...product, destinationStationId: null })).toThrow();
  expect(() => add(empty(), 1, { ...product, available: 0 })).toThrow();
  expect(() => edit(add(empty(), 1, { ...product, priceLak: Number.MAX_SAFE_INTEGER }), 0, 2)).toThrow();
});
test('paging, category and search preserve ticket cart. A catalog version change requires explicit review', async () => {
  const { db, desk, product } = await ready();
  desk.add(product);
  await desk.menu({}, true);
  expect(desk.snapshot().menu?.products.length).toBe(14);
  await desk.menu({ category: 'drink', search: 'lime' });
  expect(desk.snapshot().menu?.products.map((p) => p.id)).toEqual(['tea', 'lemon']);
  const initial = desk.snapshot().cart;
  const latest = await db.menu({ ids: [product.id] });
  db.menu = async () => ({ ...latest, catalogVersion: 2, products: [{ ...product, priceLak: 47000 }] });
  await desk.menu();
  expect(desk.snapshot()).toMatchObject({ problem: 'PRICE_CHANGED', needsReview: true });
  expect(desk.snapshot().cart).toEqual(initial);
  desk.preview('send');
  expect(desk.snapshot().page).toBe('menu');
  await desk.review();
  expect(desk.snapshot().cart.lines[0].previousPrice).toBe(45000);
  expect(amount(desk.snapshot().cart)).toBe(47000);
  expect(() => add(initial, 2, product)).toThrow();
  const missing = reprice(initial, { ...latest, products: [], catalogVersion: 3 });
  expect(count(missing)).toBe(1);
  expect(() => makeBody(missing, 1)).toThrow();
});
test('late price conflict never silently resends and the draft survives rejected submission', async () => {
  const { desk, db, product } = await ready();
  let writes = 0;
  db.commit = async () => {
    writes++;
    throw new OrderIssue('PRICE_CHANGED');
  };
  desk.add(product);
  desk.preview('send');
  await desk.confirm();
  await desk.confirm();
  expect(writes).toBe(1);
  expect(desk.snapshot()).toMatchObject({ page: 'cart', needsReview: true });
  expect(count(desk.snapshot().cart)).toBe(1);
});
test('guard concurrent taps, keep key and payload immutable if the response is lost, retry once without duplicates', async () => {
  const { db, desk, ticket, product } = await ready();
  const commit = db.commit.bind(db);
  const calls: { change: Change; key: string }[] = [];
  const received = Promise.withResolvers<void>();
  db.commit = async (change, key) => {
    calls.push({ change, key });
    const value = await commit(change, key);
    if (calls.length === 1) {
      await received.promise;
      throw new ClientError('offline');
    }
    return value;
  };
  desk.add(product);
  desk.preview('send');
  const write = desk.confirm();
  await desk.confirm();
  desk.edit(0, 8);
  received.resolve();
  await write;
  expect(calls).toHaveLength(1);
  desk.back();
  desk.home();
  desk.edit(0, 0);
  desk.add(product);
  expect(count(desk.snapshot().cart)).toBe(1);
  expect(desk.snapshot().page).toBe('confirm');
  await desk.retry();
  expect(calls[0]).toEqual(calls[1]);
  expect((await db.detail(ticket.id)).portionCount).toBe(2);
  expect(desk.snapshot().page).toBe('success');
  expect(count(desk.snapshot().cart)).toBe(0);
});
test('duplicate requires opt-in with a new key but retains the original ticket identity', async () => {
  const { db, desk } = await ready();
  const calls: { change: Change; key: string }[] = [];
  const commit = db.commit.bind(db);
  db.commit = (change, key) => {
    calls.push({ change, key });
    return commit(change, key);
  };
  await desk.tickets();
  desk.create();
  await desk.savePosition('', '0', '', '');
  expect(calls).toHaveLength(0);
  await desk.savePosition('ສວນ 5', '4', 'ດາວ', '');
  expect(desk.snapshot().duplicate).toBe(42);
  await desk.duplicate();
  expect(calls).toHaveLength(2);
  expect(calls[0].key).not.toBe(calls[1].key);
  expect(calls[1].change.body).toEqual({ ...calls[0].change.body, confirmDuplicate: true });
  expect((await db.tickets({ search: 'ສວນ 5' })).tickets).toHaveLength(2);
});
test('cancel only pending portions with a reason and merge only editable tickets', async () => {
  const { db, desk, ticket } = await ready();
  desk.back();
  const u = desk.snapshot().ticket?.portions[0];
  desk.show('void', u);
  desk.preview('void', undefined, ' ');
  expect(desk.snapshot().problem).toBe('INVALID_INPUT');
  desk.preview('void', undefined, 'ສັ່ງຜິດ');
  await desk.confirm();
  expect((await db.detail(ticket.id)).itemSubtotalLak).toBe(0);
  await desk.follow();
  const rows = (await db.tickets({})).tickets;
  desk.preview('merge', rows[2]);
  expect(desk.snapshot().page).toBe('detail');
  desk.preview('merge', rows[3]);
  expect(desk.snapshot().page).toBe('confirm');
  await desk.confirm();
  expect((await db.detail(ticket.id)).mergedInto).toBe(rows[3].id);
});
test('explicit discard, cancel discard and preserve cart on app revalidation, kitchen cannot enter order flow', async () => {
  const session = testSession();
  await session.start();
  await session.login('staff.test', '');
  const desk = session.ordering;
  if (!desk) throw new Error('Missing desk');
  await desk.tickets();
  await desk.detail(desk.snapshot().list?.tickets[0].id ?? '', true);
  const p = desk.snapshot().menu?.products[0];
  if (!p) throw new Error('Missing product');
  desk.add(p);
  desk.back();
  expect(desk.snapshot().page).toBe('discard');
  desk.back();
  await session.refresh();
  expect(count(session.ordering?.snapshot().cart ?? empty())).toBe(1);
  desk.back();
  await desk.discard();
  expect(count(desk.snapshot().cart)).toBe(0);
  desk.add(p);
  await session.logout();
  expect(desk.snapshot().page).toBe('home');
  await session.login('kitchen.test', '');
  expect(session.ordering).toBeUndefined();
});
test('disposed desk ignores old receipts and role loss erases UI', async () => {
  const { db, desk, product } = await ready();
  const lost = Promise.withResolvers<Receipt>();
  db.commit = () => lost.promise;
  desk.add(product);
  desk.preview('send');
  const pending = desk.confirm();
  desk.dispose();
  lost.resolve({ amount: 45000 });
  await pending;
  expect(desk.snapshot()).toMatchObject({ page: 'home', cart: empty() });
  let problem = '';
  const fresh = new Desk(
    db,
    sampleId,
    () => {},
    (e) => {
      problem = e;
    },
    false,
  );
  db.tickets = async () => {
    throw new ClientError('denied');
  };
  await fresh.tickets();
  expect(problem).toBe('denied');
});
