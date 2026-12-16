import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApi } from '../../../../apps/api/dist/local/mobile.mjs';

export async function verifyOrdering({ db, client, origin, staff, kitchen, owner, me, chef, call }) {
  const staffScope = me.roles.find((r) => r.role === 'STAFF');
  const user = client.orders(staff, staffScope);
  const other = client.orders(owner, me.roles[0]);
  const post = (action, key = randomUUID()) => user.commit(action, key);
  const day = (await user.tickets({})).businessDay.id;
  const restaurant = { 'X-Location-Id': 'restaurant', 'X-Kanghan-Role': 'STAFF' };
  assert.equal((await call('/products', { ...restaurant, Authorization: `Bearer ${kitchen}` })).status, 403);
  assert.equal(
    (
      await call('/tickets', {
        ...restaurant,
        Authorization: `Bearer ${kitchen}`,
        'X-Kanghan-Role': 'PRODUCTION',
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call(
        '/business-days/open',
        { ...restaurant, Authorization: `Bearer ${owner}`, 'Idempotency-Key': randomUUID() },
        { openingFloatLak: 0 },
      )
    ).status,
    403,
  );
  await assert.rejects(() => client.orders(staff, { ...staffScope, locationId: 'other' }).menu({}), {
    code: 'denied',
  });
  console.log(
    'PASS: production, ungranted location and staff view of a multi-role owner denied privileged operations',
  );
  const create = (position, confirmDuplicate = false) =>
    post({
      kind: 'create',
      body: {
        position,
        clientTicketId: randomUUID(),
        businessDayId: day,
        guestCount: 3,
        guestName: 'sample',
        note: 'ລູກຄ້າ',
        confirmDuplicate,
      },
    });
  const first = (await create('ສາລາ 7')).ticket;
  await assert.rejects(() => create('ສາລາ 7'), { code: 'DUPLICATE_POSITION' });
  const second = (await create('ສາລາ 7', true)).ticket;
  const list = await user.tickets({ search: 'ສາລາ' });
  assert.equal(list.tickets.length, 2);
  assert.equal(list.tickets[0].samePositionCount, 2);
  assert.equal((await user.tickets({ search: `#${list.tickets[0].ticketNo}` })).tickets[0].id, first);
  await post({ kind: 'move', ticket: second, body: { position: 'ລິມນ້ຳ 4', expectedVersion: 1 } });
  assert.equal((await user.detail(second)).moveHistory.length, 1);
  await db.batch(
    Array.from({ length: 14 }, (_, i) =>
      db
        .prepare(
          "INSERT INTO products(location_id,id,category_id,name,price_lak,primary_station_id) VALUES('restaurant',?,'food',?,8000,'kitchen')",
        )
        .bind(`qa-${String(i).padStart(2, '0')}`, `ອາຫານ ${i}`),
    ),
  );
  const menu = await user.menu({});
  assert.equal(menu.products.length, 12);
  const rest = await user.menu({ after: menu.nextCursor });
  assert.equal(rest.products.length, 5);
  assert.equal(new Set([...menu.products, ...rest.products].map((p) => p.id)).size, 17);
  const query = await user.menu({ search: 'ເຂົ້າ', category: 'food' });
  assert.deepEqual(
    query.products.map((p) => p.id),
    ['rice'],
  );
  assert.equal(query.products[0].destinationStationName, 'ຄົວ');
  const recheck = await user.menu({ ids: ['rice', 'drink'] });
  assert.deepEqual(
    recheck.products.map((p) => p.id),
    ['drink', 'rice'],
  );
  assert.equal((await user.menu({ category: 'missing' })).products.length, 0);
  assert.equal((await user.menu({ search: '%' })).products.length, 0);
  console.log(
    'PASS: free positions, duplicate confirmation, name and ticket number search, move history, 17 items over two pages, search and cart recheck',
  );
  const order = {
    kind: 'send',
    ticket: first,
    body: {
      catalogVersion: menu.catalogVersion,
      expectedVersion: 1,
      items: [
        { productId: 'rice', quantity: 2, note: 'ບໍ່ເຜັດ' },
        { productId: 'rice', quantity: 1, note: 'ເຜັດຫຼາຍ' },
        { productId: 'drink', quantity: 1, note: 'ຫວານໜ້ອຍ' },
      ],
    },
  };
  const key = randomUUID();
  let lost = false;
  const interrupted = createApi(origin, async (url, init) => {
    const res = await fetch(url, init);
    if (res.status === 201) {
      lost = true;
      await res.text();
      throw new Error('test transport disconnected after commit');
    }
    return res;
  });
  await assert.rejects(() => interrupted.orders(staff, staffScope).commit(order, key), { code: 'offline' });
  assert.ok(lost);
  const receipt = await post(order, key);
  assert.equal(receipt.amount, 90000);
  assert.deepEqual(await post(order, key), receipt);
  const detail = await user.detail(first);
  assert.equal(detail.portionCount, 4);
  assert.equal(detail.itemSubtotalLak, 90000);
  assert.equal(detail.portions.filter((u) => u.note === 'ບໍ່ເຜັດ').length, 2);
  assert.equal(detail.portions.filter((u) => u.note === 'ເຜັດຫຼາຍ').length, 1);
  assert.equal(new Set(detail.portions.map((p) => p.batchId)).size, 1);
  assert.equal(
    (await client.snapshot(kitchen, chef.roles[0])).units.filter((u) => u.ticketId === first).length,
    3,
  );
  await assert.rejects(() => post({ ...order, ticket: second }, key), { code: 'IDEMPOTENCY_MISMATCH' });
  console.log(
    'PASS: lost HTTPS response replayed twice, one order batch, separate notes and 3 kitchen portions plus 1 drink, changed retry rejected',
  );
  const cancel = detail.portions.find((u) => u.productId === 'rice');
  const voided = await post({
    kind: 'void',
    item: cancel.itemId,
    body: { units: [{ id: cancel.unitId, expectedVersion: cancel.version }], reason: 'ປ່ຽນໃຈ' },
  });
  assert.equal(voided.amount, 25000);
  await db.prepare("UPDATE products SET price_lak=26000 WHERE id='rice' AND location_id='restaurant'").run();
  await assert.rejects(() => post({ ...order, ticket: second }), { code: 'PRICE_CHANGED' });
  assert.equal((await user.detail(second)).portionCount, 0);
  const latest = await user.menu({ ids: ['rice'] });
  assert.equal(latest.products[0].priceLak, 26000);
  await other.commit(
    {
      kind: 'send',
      ticket: second,
      body: {
        catalogVersion: latest.catalogVersion,
        expectedVersion: 2,
        items: [{ productId: 'rice', quantity: 1, note: '' }],
      },
    },
    randomUUID(),
  );
  const source = await user.detail(first);
  const target = await user.detail(second);
  assert.equal(source.itemSubtotalLak, 65000);
  await post({
    kind: 'merge',
    body: { sourceId: first, targetId: second, sourceVersion: source.version, targetVersion: target.version },
  });
  assert.equal((await user.detail(first)).mergedInto, second);
  const merged = await user.detail(second);
  assert.equal(merged.itemSubtotalLak, 91000);
  assert.equal(merged.portionCount, 4);
  await post({ kind: 'bill', ticket: second, body: { expectedVersion: merged.version } });
  assert.equal((await user.detail(second)).status, 'BILL_REQUESTED');
  assert.equal((await user.tickets({ status: 'BILL_REQUESTED' })).tickets[0].id, second);
  await assert.rejects(() => post(order), { code: 'TICKET_MERGED' });
  console.log(
    'PASS: pending void, changed price rejected, earlier prices retained, versioned merge and request bill',
  );
  console.log(
    `EVIDENCE orders ${JSON.stringify({
      catalogItems: 17,
      pages: 2,
      batchesAfterRetry: 1,
      submitted: receipt.amount,
      voided: voided.amount,
      oldTicket: source.itemSubtotalLak,
      added: target.itemSubtotalLak,
      merged: merged.itemSubtotalLak,
      live: merged.portionCount,
    })}`,
  );
}
