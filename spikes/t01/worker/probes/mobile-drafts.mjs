import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { archive, createApi, Desk, sqliteStorage } from '../../../../apps/api/dist/local/local-client.mjs';

export async function verifyDrafts({ dir, db, client, origin, staff }) {
  const identity = await client.me(staff);
  const role = identity.roles.find((r) => r.role === 'STAFF' && r.locationId === 'restaurant');
  const orders = client.orders(staff, role);
  const day = (await orders.tickets({})).businessDay.id;
  const { ticket } = await orders.commit(
    {
      kind: 'create',
      body: {
        clientTicketId: randomUUID(),
        businessDayId: day,
        position: 'ສາລາ 22',
        guestName: 'private-guest',
        note: 'private-comment',
      },
    },
    randomUUID(),
  );
  const path = join(dir, 'order-drafts.db');
  let online = true,
    drop = true;
  const writes = [];
  const transport = async (url, options) => {
    if (!online) throw Error('Disconnected');
    if (!url.endsWith('/orders')) return fetch(url, options);
    writes.push([options.headers['Idempotency-Key'], options.body]);
    const result = await fetch(url, options);
    if (result.ok && drop) {
      drop = false;
      await result.text();
      throw Error('Lost reply');
    }
    return result;
  };
  function open() {
    const file = new DatabaseSync(path);
    const storage = sqliteStorage(async () => ({
      async execAsync(sql) {
        file.exec(sql);
      },
      async getAllAsync(sql, ...args) {
        return file.prepare(sql).all(...args);
      },
      async runAsync(sql, ...args) {
        return file.prepare(sql).run(...args);
      },
    }));
    const local = archive(storage);
    const api = createApi(origin, transport, 12000, undefined, local);
    const shelf = api.localOrders(identity.userId, role);
    const desk = new Desk(
      api.orders(staff, role),
      randomUUID,
      () => {},
      () => assert.fail('Unexpected role error'),
      false,
      shelf,
    );
    return { file, shelf, desk, local };
  }
  let current = open();
  try {
    await current.desk.tickets();
    await current.desk.detail(ticket, true);
    const pages = current.file.prepare("SELECT * FROM order_local_v1 WHERE kind='page'").all();
    assert.equal(pages.length, 3);
    assert.ok(!JSON.stringify(pages).includes('private-'));
    assert.ok(!JSON.stringify(pages).includes(staff));
    current.file.close();
    current = open();
    online = false;
    await current.desk.tickets();
    assert.ok(current.desk.snapshot().cachedAt);
    await current.desk.detail(ticket, true);
    assert.equal(current.desk.snapshot().page, 'menu');
    const rice = current.desk.snapshot().menu.products.find((p) => p.id === 'rice');
    assert.equal(rice.priceLak, 25000);
    current.desk.add(rice);
    current.desk.edit(0, 2, 'ບໍ່ເຜັດ');
    current.desk.add(rice, true);
    current.desk.edit(1, 1, 'ເຜັດຫຼາຍ');
    current.desk.preview('send');
    await current.desk.confirm();
    assert.equal(current.desk.snapshot().confirm, undefined);
    await current.desk.park();
    assert.equal((await current.shelf.list()).length, 1);
    assert.equal(writes.length, 0);
    console.log(
      'PASS: file-backed SQLite reopens three scoped and redacted pages, allows an unsent draft offline and blocks cached writes',
    );
    for (const args of [
      [origin, 'different', role],
      [origin, identity.userId, { ...role, locationId: 'other' }],
      [origin, identity.userId, { ...role, role: 'OWNER' }],
      ['https://elsewhere.invalid', identity.userId, role],
    ]) {
      assert.equal((await current.local.scope(...args).list()).length, 0);
    }
    current.file.close();
    current = open();
    await current.desk.detail(ticket);
    assert.deepEqual(
      current.desk.snapshot().cart.lines.map((line) => [line.quantity, line.note]),
      [
        [2, 'ບໍ່ເຜັດ'],
        [1, 'ເຜັດຫຼາຍ'],
      ],
    );
    await current.desk.review();
    assert.equal(current.desk.snapshot().problem, 'offline');
    assert.equal(writes.length, 0);
    console.log(
      'PASS: draft reopens with 3 portions, 2 Lao notes and no cross-account, role, branch or origin reads',
    );
    await db.prepare("UPDATE products SET price_lak=26000 WHERE id='rice' AND location_id='restaurant'").run();
    online = true;
    await current.desk.review();
    const state = current.desk.snapshot();
    assert.equal(state.problem, 'REVIEW');
    assert.equal(state.cart.lines[0].previousPrice, 25000);
    assert.equal(state.cart.lines[0].product.priceLak, 26000);
    assert.equal(writes.length, 0);
    current.desk.preview('send');
    await current.desk.confirm();
    assert.equal(writes.length, 1);
    const key = current.desk.snapshot().pending.key;
    assert.equal((await current.shelf.draft(ticket)).command.key, key);
    assert.equal((await orders.detail(ticket)).itemSubtotalLak, 78000);
    console.log(
      'PASS: online ticket and price recheck from 25000 to 26000 LAK, no automatic send and lost HTTPS receipt frozen on disk',
    );
    current.file.close();
    current = open();
    await current.desk.tickets();
    await current.desk.detail(ticket);
    assert.equal(current.desk.snapshot().pending.key, key);
    assert.equal(writes.length, 1);
    await Promise.all([current.desk.retry(), current.desk.retry()]);
    assert.equal(current.desk.snapshot().page, 'success');
    assert.equal(current.desk.snapshot().success.receipt.amount, 78000);
    assert.equal(writes.length, 2);
    assert.equal(writes[0][0], key);
    assert.deepEqual(writes[0], writes[1]);
    const after = await orders.detail(ticket);
    assert.equal(after.portions.length, 3);
    assert.equal(after.itemSubtotalLak, 78000);
    assert.equal(new Set(after.portions.map((u) => u.batchId)).size, 1);
    assert.equal((await current.shelf.list()).length, 0);
    assert.equal(current.file.prepare('SELECT count(*) AS n FROM order_local_v1').get().n, 0);
    console.log(
      'PASS: a further SQLite reopen and exact-key manual retry returned one original batch and cleared the matching draft',
    );
    console.log(
      `EVIDENCE drafts ${JSON.stringify({ pages: pages.length, reopens: 3, offlineWrites: 0, lines: 2, portions: 3, oldTotal: 75000, newTotal: after.itemSubtotalLak, attempts: writes.length, batches: 1, remaining: 0 })}`,
    );
  } finally {
    current.file.close();
  }
}
