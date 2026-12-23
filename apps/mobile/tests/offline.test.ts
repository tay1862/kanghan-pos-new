import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Assignment } from '@kanghan/contracts';
import { ClientError } from '../src/api';
import { archive, type Shelf } from '../src/offline/archive';
import { OrderReads } from '../src/offline/reads';
import { memoryStorage } from './fixtures/storage';
import { sqliteStorage, maxAge } from '../src/offline/storage';
import { Desk } from '../src/orders/desk';
import { OrderIssue, type OrdersApi } from '../src/orders/gateway';
import { SampleRestaurant, sampleId } from './fixtures/orders';

const role: Assignment = { role: 'STAFF', locationId: 'garden', locationName: 'ສວນ' };
const origin = 'https://shop.invalid';
const local = (db: Database, clock?: () => number) =>
  sqliteStorage(
    async () => ({
      async execAsync(sql) {
        db.exec(sql);
      },
      async getAllAsync<T>(sql: string, ...args: (string | number)[]) {
        return db.query(sql).all(...args) as T[];
      },
      async runAsync(sql, ...args) {
        return db.query(sql).run(...args);
      },
    }),
    clock,
  );
function makeDesk(api: OrdersApi, shelf: Shelf) {
  return new Desk(
    api,
    sampleId,
    () => {},
    () => {},
    false,
    shelf,
  );
}
async function fixture(store = memoryStorage(), clock = Date.now) {
  const restaurant = new SampleRestaurant(true, sampleId);
  const db = archive(store, clock);
  const shelf = db.scope(origin, 'a', role);
  const desk = makeDesk(restaurant, shelf);
  await desk.tickets();
  const ticket = desk.snapshot().list?.tickets[1];
  if (!ticket) throw Error('Missing fixture ticket');
  await desk.detail(ticket.id, true);
  const product = desk.snapshot().menu?.products[0];
  if (!product) throw Error('Missing dish');
  return { restaurant, db, shelf, desk, ticket, product };
}
function disconnect(api: OrdersApi) {
  const unavailable = async () => {
    throw new ClientError('offline');
  };
  api.menu = unavailable;
  api.tickets = unavailable;
  api.detail = unavailable;
}
test('SQLite reopens exact lines and notes, isolates account, location, role and origin, deletes read snapshots only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'drafts-'));
  const file = join(dir, 'orders.db');
  let sql = new Database(file);
  try {
    const { desk, shelf, ticket, product } = await fixture(local(sql));
    desk.add(product);
    desk.edit(0, 2, 'ບໍ່ເຜັດ');
    desk.add(product, true);
    desk.edit(1, 1, 'ເຜັດຫຼາຍ');
    await desk.park();
    const expected = await shelf.draft(ticket.id);
    expect(expected?.cart.lines.map((r) => [r.quantity, r.note])).toEqual([
      [2, 'ບໍ່ເຜັດ'],
      [1, 'ເຜັດຫຼາຍ'],
    ]);
    sql.close();
    sql = new Database(file);
    const restored = archive(local(sql));
    for (const other of [
      restored.scope(origin, 'b', role),
      restored.scope(origin, 'a', { ...role, role: 'OWNER' }),
      restored.scope(origin, 'a', { ...role, locationId: 'other' }),
      restored.scope(`${origin}/b`, 'a', role),
    ]) {
      expect(await other.list()).toEqual([]);
    }
    expect(() => restored.scope(origin, 'a', { ...role, role: 'PRODUCTION' })).toThrow();
    const again = restored.scope(origin, 'a', role);
    await again.clear();
    expect(await again.draft(ticket.id)).toEqual(expected);
    expect(sql.query("select count(*) as n from order_local_v1 where kind='page'").get()).toEqual({ n: 0 });
  } finally {
    sql.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('cached reads expire after 24 hours, reject future timestamps and never extend their own lifetime', async () => {
  const saved = Date.now();
  let now = saved;
  const { restaurant, shelf } = await fixture(memoryStorage(), () => now);
  const pages = new OrderReads(restaurant, shelf);
  disconnect(restaurant);
  now = saved + maxAge - 1;
  expect((await pages.menu({})).cachedAt).toBe(saved);
  await expect(pages.menu({ category: 'rice' })).rejects.toMatchObject({ code: 'offline' });
  await expect(pages.tickets({ search: '5' })).rejects.toMatchObject({ code: 'offline' });
  for (now of [saved - 1000, saved + maxAge, saved + 4 * maxAge]) {
    await expect(pages.menu({})).rejects.toMatchObject({ code: 'offline' });
  }
});
test('server rejections and unexpected payloads never switch to cached data', async () => {
  const { restaurant, shelf } = await fixture();
  const pages = new OrderReads(restaurant, shelf);
  for (const problem of [
    new ClientError('denied'),
    new ClientError('expired'),
    new ClientError('protocol'),
    new ClientError('limited'),
    new OrderIssue('DAY_CLOSED'),
    new Error('malformed'),
  ]) {
    restaurant.menu = async () => {
      throw problem;
    };
    await expect(pages.menu({})).rejects.toBe(problem);
  }
});
test('cached products, ticket, and list permit drafting only, no sale or mutation', async () => {
  const { restaurant, shelf, ticket } = await fixture();
  let writes = 0;
  restaurant.commit = async () => {
    writes++;
    return {};
  };
  disconnect(restaurant);
  const desk = makeDesk(restaurant, shelf);
  await desk.tickets();
  desk.create();
  expect(desk.snapshot().page).toBe('tickets');
  await desk.detail(ticket.id, true);
  const product = desk.snapshot().menu?.products[0];
  if (!product) throw Error('Missing cached page');
  expect(desk.snapshot().cachedAt).toBeDefined();
  desk.add(product);
  desk.preview('send');
  desk.preview('bill');
  desk.show('move');
  await desk.confirm();
  await desk.review();
  expect(desk.snapshot().problem).toBe('offline');
  expect(desk.snapshot().confirm).toBeUndefined();
  expect(writes).toBe(0);
  await desk.park();
  expect(await shelf.list()).toHaveLength(1);
});
test('expired ticket data cannot remove the saved basket, review when connected checks current day and price', async () => {
  let now = Date.now();
  const { restaurant, shelf, ticket, desk, product } = await fixture(memoryStorage(), () => now);
  desk.add(product);
  await desk.park();
  now += maxAge + 1;
  const online = restaurant.detail.bind(restaurant);
  restaurant.detail = async () => {
    throw new ClientError('offline');
  };
  await desk.detail(ticket.id);
  expect(desk.snapshot().ticket).toBeUndefined();
  expect(desk.snapshot().cart.lines).toHaveLength(1);
  desk.edit(0, 0);
  expect(desk.snapshot().cart.lines).toHaveLength(1);
  restaurant.detail = async (id) => ({ ...(await online(id)), businessDayId: sampleId() });
  await desk.review();
  expect(desk.snapshot().problem).toBe('TICKET_CONFLICT');
  restaurant.detail = online;
  const menu = restaurant.menu.bind(restaurant);
  restaurant.menu = async (q) => {
    const page = await menu(q);
    return {
      ...page,
      catalogVersion: page.catalogVersion + 1,
      products: page.products.map((p) => ({ ...p, priceLak: p.priceLak + 1000 })),
    };
  };
  await desk.review();
  expect(desk.snapshot().cart.lines[0]).toMatchObject({
    previousPrice: product.priceLak,
    product: { priceLak: product.priceLak + 1000 },
  });
  expect((await shelf.draft(ticket.id))?.cart.version).toBe(desk.snapshot().cart.version);
  expect(desk.snapshot().confirm).toBeUndefined();
});
test('restoring an unsent basket never sends it and a removed product remains visible and unavailable', async () => {
  const { desk, ticket, product, restaurant } = await fixture();
  desk.add(product);
  await desk.park();
  await desk.detail(ticket.id);
  desk.preview('send');
  expect(desk.snapshot().confirm).toBeUndefined();
  const menu = restaurant.menu.bind(restaurant);
  restaurant.menu = async (q) => ({ ...(await menu(q)), products: [] });
  await desk.review();
  expect(desk.snapshot().cart.lines[0].product.orderable).toBe(false);
  desk.preview('send');
  expect(desk.snapshot().problem).toBe('PRODUCT_UNAVAILABLE');
  expect(desk.snapshot().cart.lines).toHaveLength(1);
});
test('expiry while browsing hides the old data and keeps the unsent lines for revalidation', async () => {
  const { restaurant, shelf, ticket } = await fixture();
  disconnect(restaurant);
  const d = makeDesk(restaurant, shelf);
  await d.detail(ticket.id, true);
  const product = d.snapshot().menu?.products[0];
  const stamp = d.snapshot().cachedAt;
  if (!stamp || !product) throw Error('No cached menu');
  d.add(product);
  d.expirePages(stamp + maxAge - 1);
  expect(d.snapshot().page).toBe('menu');
  d.expirePages(stamp + maxAge);
  expect(d.snapshot().page).toBe('cart');
  expect(d.snapshot().menu).toBeUndefined();
  expect(d.snapshot().ticket).toBeUndefined();
  expect((await shelf.draft(ticket.id))?.cart.lines.length).toBe(1);
  d.preview('send');
  expect(d.snapshot().confirm).toBeUndefined();
});
test('rapid note changes and parking wait for the most recent edit even if SQLite is slow', async () => {
  const storage = memoryStorage();
  const original = storage.write.bind(storage);
  const gate = Promise.withResolvers<void>();
  storage.write = async (...args) => {
    if (args[1] === 'draft') await gate.promise;
    await original(...args);
  };
  const { desk, ticket, product, shelf } = await fixture(storage);
  desk.add(product);
  for (const note of ['a', 'ab', 'abc', 'ບໍ່ໃສ່ຜັກ']) desk.edit(0, 1, note);
  const leaving = desk.park();
  expect(desk.snapshot()).toMatchObject({ busy: true, saving: 'writing' });
  gate.resolve();
  await leaving;
  expect((await shelf.draft(ticket.id))?.cart.lines[0].note).toBe('ບໍ່ໃສ່ຜັກ');
  expect(desk.snapshot().page).toBe('tickets');
});
test('disk full never claims a save or sends an unrecorded command, repair permits manual save', async () => {
  const storage = memoryStorage();
  const write = storage.write.bind(storage);
  const { desk, ticket, product, shelf, restaurant } = await fixture(storage);
  let attempts = 0;
  restaurant.commit = async () => {
    attempts++;
    return {};
  };
  storage.write = async () => {
    throw Error('disk full');
  };
  desk.add(product);
  await desk.park();
  expect(desk.snapshot().saving).toBe('failed');
  expect(desk.snapshot().cart.lines.length).toBe(1);
  desk.preview('send');
  await desk.confirm();
  expect(attempts).toBe(0);
  expect(desk.snapshot().problem).toBe('storage');
  storage.write = write;
  desk.saveAgain();
  await desk.park();
  expect((await shelf.draft(ticket.id))?.cart.lines.length).toBe(1);
});
test('a rejected version unlocks only the matching frozen order and preserves notes for fresh review', async () => {
  const { desk, shelf, product, restaurant, ticket } = await fixture();
  desk.add(product);
  desk.edit(0, 2, 'ແຍກນ້ຳຈິ້ມ');
  desk.preview('send');
  const commit = restaurant.commit.bind(restaurant);
  restaurant.commit = async () => {
    throw new OrderIssue('PRICE_CHANGED');
  };
  await desk.confirm();
  const saved = await shelf.draft(ticket.id);
  expect(saved?.command).toBeUndefined();
  expect(saved?.cart.lines[0].note).toBe('ແຍກນ້ຳຈິ້ມ');
  expect(desk.snapshot()).toMatchObject({ page: 'cart', needsReview: true, checkDraft: true });
  restaurant.commit = commit;
  await desk.review();
  desk.preview('send');
  await desk.confirm();
  expect(desk.snapshot().page).toBe('success');
  expect(await shelf.draft(ticket.id)).toBeUndefined();
});
test('receipt loss across a new desk replays the frozen body once, outstanding commands cannot be deleted or overwritten', async () => {
  const sql = new Database(':memory:');
  try {
    const { desk, shelf, product, restaurant, ticket } = await fixture(local(sql));
    const changes: string[] = [];
    const post = restaurant.commit.bind(restaurant);
    restaurant.commit = async (change, key) => {
      changes.push(JSON.stringify([key, change]));
      const ack = await post(change, key);
      if (changes.length === 1) throw new ClientError('offline');
      return ack;
    };
    desk.add(product);
    desk.preview('send');
    await desk.confirm();
    const saved = await shelf.draft(ticket.id);
    if (!saved?.command) throw Error('Missing frozen order');
    await expect(shelf.remove(ticket.id)).rejects.toThrow();
    await expect(shelf.remove(ticket.id, sampleId())).rejects.toThrow();
    await expect(shelf.save({ ...saved, command: undefined })).rejects.toThrow();
    desk.dispose();
    const recovered = makeDesk(restaurant, shelf);
    await recovered.detail(ticket.id);
    expect(recovered.snapshot().pending?.key).toBe(saved.command.key);
    expect(changes.length).toBe(1);
    await Promise.all([recovered.retry(), recovered.retry()]);
    expect(changes.length).toBe(2);
    expect(changes[1]).toBe(changes[0]);
    expect(recovered.snapshot().page).toBe('success');
    expect((await restaurant.detail(ticket.id)).portionCount).toBe(2);
    expect(await shelf.list()).toEqual([]);
  } finally {
    sql.close();
  }
});
test('another ticket stays saved when the first is discarded', async () => {
  const { desk, shelf, product, ticket, restaurant } = await fixture();
  desk.add(product);
  await desk.park();
  const other = (await restaurant.tickets({})).tickets[0];
  await desk.detail(other.id, true);
  const next = desk.snapshot().menu?.products[0];
  if (!next) throw Error('Missing product');
  desk.add(next);
  await desk.park();
  expect(await shelf.list()).toHaveLength(2);
  await desk.detail(ticket.id);
  desk.home();
  await desk.discard();
  expect((await shelf.list()).map((d) => d.id)).toEqual([other.id]);
});
test('corrupt data cannot become an order or a cached ticket, and old reads cannot repopulate after disposal', async () => {
  const sql = new Database(':memory:');
  try {
    const { desk, shelf, restaurant, ticket, product } = await fixture(local(sql));
    desk.add(product);
    await desk.park();
    sql.run("UPDATE order_local_v1 SET value='{}' WHERE kind='draft'");
    await expect(shelf.draft(ticket.id)).rejects.toThrow();
    sql.run("UPDATE order_local_v1 SET value='{}' WHERE kind='page'");
    let disconnected = false;
    const upstream = restaurant.detail.bind(restaurant);
    restaurant.detail = id => disconnected ? Promise.reject(new ClientError('offline')) : upstream(id);
    const pages = new OrderReads(restaurant, shelf);
    disconnected = true;
    await expect(pages.detail(ticket.id)).rejects.toMatchObject({ code: 'storage' });
    disconnected = false;
    const previous = await restaurant.detail(ticket.id);
    const held = Promise.withResolvers<typeof previous>();
    restaurant.detail = () => held.promise;
    const read = pages.detail(ticket.id);
    await pages.invalidate();
    held.resolve(previous);
    await read;
    expect(sql.query("SELECT count(*) n FROM order_local_v1 WHERE kind='page'").get()).toEqual({ n: 0 });
  } finally {
    sql.close();
  }
});
test('page retention is bounded independently of draft storage', async () => {
  const sql = new Database(':memory:');
  try {
    let now = Date.now();
    const { shelf, desk, product } = await fixture(local(sql), () => ++now);
    desk.add(product);
    await desk.park();
    for (let i = 0; i < 86; i++) await shelf.cache(`page-${i}`, { i });
    expect(sql.query("SELECT count(*) n FROM order_local_v1 WHERE kind='page'").get()).toEqual({ n: 80 });
    expect(await shelf.read('page-0', (v) => v)).toBeUndefined();
    expect((await shelf.read('page-85', (v) => v))?.value).toEqual({ i: 85 });
    expect(await shelf.list()).toHaveLength(1);
  } finally {
    sql.close();
  }
});
test('SQLite prunes expired snapshots across scopes and preserves unsent orders', async () => {
  using sql = new Database(':memory:');
  const initial = Date.now();
  let now = initial;
  const storage = local(sql, () => now);
  const row = { name: 'snapshot', value: '{}', saved: now, lock: '' };
  const order = { ...row, name: 'pending-order', lock: 'original-command' };
  await storage.write('other-account', 'page', row, '');
  await storage.write('other-account', 'draft', order, '');
  await storage.write('active-account', 'page', { ...row, saved: initial + 1 }, '');

  now = initial + maxAge;
  const reopened = local(sql, () => now);
  expect(await reopened.get('other-account', 'draft')).toEqual([order]);
  expect(sql.query("SELECT scope FROM order_local_v1 WHERE kind='page'").all()).toEqual([
    { scope: 'active-account' },
  ]);

  now++;
  expect(await reopened.get('other-account', 'page')).toEqual([]);
  expect(sql.query("SELECT scope FROM order_local_v1 WHERE kind='page'").all()).toEqual([]);
  expect(await reopened.get('other-account', 'draft')).toEqual([order]);
});
