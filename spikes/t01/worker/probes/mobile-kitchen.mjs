import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApi } from '../../../../apps/api/dist/local/mobile.mjs';

export async function verifyKitchen({ db, client, origin, staff, kitchen, bar, owner, me, chef, multi, call }) {
  const main = client.kitchen(kitchen, chef.roles[0]),
    manager = client.kitchen(owner, me.roles[0]);
  const drinks = client.kitchen(bar, multi.roles[1]);
  const order = client.orders(staff, me.roles[1]);
  const sql = (query, ...values) => (values.length ? db.prepare(query).bind(...values) : db.prepare(query));
  const post = (data, key = randomUUID()) => main.commit(data, key);
  const change = (rows, action = 'START', stationId = 'kitchen') => ({
    kind: 'move',
    stationId,
    ticketId: rows[0].ticketId,
    action,
    units: rows.map((u) => ({ id: u.id, expectedVersion: u.version })),
  });
  const stock = (expectedCatalogVersion, available = false, stationId = 'kitchen') => ({
    kind: 'stock',
    productId: 'rice',
    body: { stationId, expectedCatalogVersion, available, reason: available ? 'ມີເຂົ້າແລ້ວ' : 'ເຂົ້າໝົດ' },
  });
  assert.deepEqual(
    (await main.stations()).map((s) => s.id),
    ['kitchen'],
  );
  assert.deepEqual((await drinks.stations()).map((s) => s.id).sort(), ['bar', 'cafe']);
  assert.equal((await manager.stations()).length, 3);
  const request = (token, role, path) =>
    call(path, { 'X-Location-Id': 'restaurant', 'X-Kanghan-Role': role, Authorization: `Bearer ${token}` });
  assert.equal((await request(staff, 'STAFF', '/production/stations')).status, 403);
  await assert.rejects(() => main.tasks('bar', {}), { code: 'denied' });
  await assert.rejects(() => main.products('bar', {}), { code: 'denied' });
  const before = await main.products('kitchen', { search: 'ເຂົ້າ' });
  assert.deepEqual(
    before.products.map((p) => p.id),
    ['rice'],
  );
  assert.deepEqual(
    (await drinks.products('bar', {})).products.map((p) => p.id),
    ['drink'],
  );
  await assert.rejects(() => drinks.commit(stock(before.catalogVersion, false, 'bar'), randomUUID()), {
    code: 'NOT_FOUND',
  });
  const page = await main.tasks('kitchen', { limit: 1 });
  assert.ok(page.nextCursor);
  const more = await main.tasks('kitchen', { limit: 1, after: page.nextCursor });
  const rows = [...page.units, ...more.units];
  assert.equal(new Set(rows.map((u) => u.id)).size, 2);
  assert.equal(page.counts.pending, 2);
  assert.equal((await main.tasks('kitchen', { search: `#${rows[0].ticketNo}` })).units.length, 2);
  assert.equal(
    (await main.tasks('kitchen', { search: `#${String(rows[0].ticketNo).padStart(4, '0')}` })).units.length,
    2,
  );
  assert.ok(!/price|private guest|guestName|actorId|reason/i.test(JSON.stringify(page)));
  // An owner also granted a production role can only use the assigned station when working as production.
  await sql(
    "INSERT INTO user_roles(location_id,user_id,role) VALUES('restaurant',?,'PRODUCTION')",
    me.userId,
  ).run();
  const limited = client.kitchen(owner, { ...me.roles[0], role: 'PRODUCTION' });
  assert.deepEqual(await limited.stations(), []);
  await assert.rejects(() => limited.tasks('kitchen', {}), { code: 'denied' });
  await assert.rejects(() => limited.commit(change([rows[0]]), randomUUID()), { code: 'denied' });
  await assert.rejects(() => limited.commit(stock(before.catalogVersion), randomUUID()), { code: 'NOT_FOUND' });
  console.log(
    'PASS: owner role narrowed, assigned stations only, primary-only availability, paged queue, no financial or guest fields',
  );
  const day = (await order.tickets({})).businessDay.id;
  const next = (
    await order.commit(
      { kind: 'create', body: { clientTicketId: randomUUID(), position: 'ສາລາ 19', businessDayId: day } },
      randomUUID(),
    )
  ).ticket;
  const send = (catalogVersion) =>
    order.commit(
      {
        kind: 'send',
        ticket: next,
        body: {
          catalogVersion,
          expectedVersion: 1,
          items: [
            { productId: 'rice', quantity: 1, note: 'ບໍ່ເຜັດ' },
            { productId: 'rice', quantity: 1, note: 'ເຜັດ' },
          ],
        },
      },
      randomUUID(),
    );
  await send(before.catalogVersion);
  const other = (await main.tasks('kitchen', { search: 'ສາລາ 19' })).units;
  assert.equal(other.length, 2);
  await assert.rejects(() => post(change([rows[0], other[0]])), { code: 'STATE_CONFLICT' });
  await assert.rejects(() => post(change(rows, 'START', 'bar')), { code: 'STATE_CONFLICT' });
  assert.equal((await main.tasks('kitchen', {})).counts.pending, 4);
  const start = change(rows);
  const retryKey = randomUUID();
  const flaky = createApi(origin, async (url, init) => {
    const result = await fetch(url, init);
    if (result.ok) {
      await result.text();
      throw new Error('test dropped response');
    }
    return result;
  }).kitchen(kitchen, chef.roles[0]);
  await assert.rejects(() => flaky.commit(start, retryKey), { code: 'offline' });
  await post(start, retryKey);
  await assert.rejects(() => post({ ...start, action: 'READY' }, retryKey), { code: 'IDEMPOTENCY_MISMATCH' });
  const preparing = (await main.tasks('kitchen', { status: 'PREPARING' })).units;
  assert.equal(preparing.length, 2);
  assert.ok(preparing.every((u) => u.version === 2 && u.startedAt));
  const ready = change(preparing, 'READY');
  const race = await Promise.allSettled([post(ready), manager.commit(ready, randomUUID())]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(race.find((r) => r.status === 'rejected').reason.code, 'STATE_CONFLICT');
  const done = (await main.tasks('kitchen', { status: 'READY', window: '24h' })).units;
  assert.ok(done.length === 2 && done.every((u) => u.startedAt && u.finishedAt && u.version === 3));
  const notices = await sql(
    "SELECT COUNT(*) AS n FROM notifications n JOIN outbox_events e ON e.id=n.event_id WHERE e.event_type='production.ready'",
  ).first();
  assert.equal(notices.n, 4);
  const active = other[0];
  await post(change([active]));
  const started = (await main.tasks('kitchen', { status: 'PREPARING' })).units[0];
  await post(change([started], 'READY'));
  await order.commit(
    {
      kind: 'void',
      item: other[1].itemId,
      body: { units: [{ id: other[1].id, expectedVersion: 1 }], reason: 'ປ່ຽນໃຈ' },
    },
    randomUUID(),
  );
  const cancelled = await main.tasks('kitchen', { status: 'CANCELLED', window: '7d' });
  assert.equal(cancelled.units.length, 1);
  assert.ok(!JSON.stringify(cancelled).includes('ປ່ຽນໃຈ'));
  assert.equal((await order.detail(next)).readyCount, 1);
  assert.equal((await order.detail(next)).itemSubtotalLak, 25000);
  assert.equal((await drinks.tasks('bar', {})).units.length, 1);
  console.log(
    'PASS: wrong ticket and station rejected atomically, lost Start receipt, concurrent Ready, 4 inbox recipients, individual Ready and cancelled history',
  );
  const off = stock(before.catalogVersion),
    key = randomUUID();
  await sql(
    'CREATE TRIGGER qa_stock BEFORE INSERT ON product_availability BEGIN SELECT RAISE(IGNORE); END',
  ).run();
  await assert.rejects(() => post(off, key), { code: 'offline' });
  await sql('DROP TRIGGER qa_stock').run();
  assert.deepEqual(await main.products('kitchen', {}), before);
  assert.equal(await sql('SELECT 1 FROM command_receipts WHERE command_id=?', key).first(), null);
  await assert.rejects(() => flaky.commit(off, key), { code: 'offline' });
  await post(off, key);
  const sold = await order.menu({ ids: ['rice'] });
  assert.equal(sold.catalogVersion, before.catalogVersion + 1);
  assert.equal(sold.products[0].orderable, false);
  const counts = async () =>
    sql(`SELECT (SELECT COUNT(*) FROM product_availability) AS history,
    (SELECT COUNT(*) FROM audit_logs WHERE action='product.availability') AS audit,
    (SELECT COUNT(*) FROM outbox_events WHERE event_type='product.updated') AS outbox`).first();
  assert.deepEqual(await counts(), { history: 1, audit: 1, outbox: 1 });
  assert.equal((await sql('SELECT reason FROM audit_logs WHERE command_id=?', key).first()).reason, 'ເຂົ້າໝົດ');
  await assert.rejects(() => post(stock(before.catalogVersion, true)), { code: 'AVAILABILITY_CONFLICT' });
  const fresh = (
    await order.commit(
      { kind: 'create', body: { clientTicketId: randomUUID(), position: 'B-19', businessDayId: day } },
      randomUUID(),
    )
  ).ticket;
  const add = (catalogVersion) =>
    order.commit(
      {
        kind: 'send',
        ticket: fresh,
        body: { catalogVersion, expectedVersion: 1, items: [{ productId: 'rice', quantity: 1, note: '' }] },
      },
      randomUUID(),
    );
  await assert.rejects(() => add(before.catalogVersion), { code: 'PRODUCT_UNAVAILABLE' });
  await assert.rejects(() => add(sold.catalogVersion), { code: 'PRODUCT_UNAVAILABLE' });
  assert.equal((await order.detail(fresh)).portionCount, 0);
  const on = stock(sold.catalogVersion, true);
  const back = await Promise.allSettled([post(on), manager.commit(on, randomUUID())]);
  assert.equal(back.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(back.find((x) => x.status === 'rejected').reason.code, 'AVAILABILITY_CONFLICT');
  const restored = await order.menu({ ids: ['rice'] });
  assert.ok(restored.products[0].orderable);
  assert.equal(restored.catalogVersion, before.catalogVersion + 2);
  assert.deepEqual(await counts(), { history: 2, audit: 2, outbox: 2 });
  await assert.rejects(() => add(before.catalogVersion), { code: 'PRICE_CHANGED' });
  await add(restored.catalogVersion);
  assert.equal((await main.tasks('kitchen', { search: 'B-19' })).units.length, 1);
  await sql("DELETE FROM station_assignments WHERE user_id=? AND station_id='kitchen'", chef.userId).run();
  await assert.rejects(() => post(off, key), { code: 'NOT_FOUND' });
  await assert.rejects(() => main.tasks('kitchen', {}), { code: 'denied' });
  console.log(
    'PASS: silent stock write fault rolled back, identical PATCH retry, stale and sold-out orders blocked without fallback, restore race, assignment revoked',
  );
  console.log(
    'EVIDENCE kitchen ' +
      JSON.stringify({
        ready: done.length + 1,
        cancelled: cancelled.units.length,
        barPending: 1,
        bulkReadyRecipients: notices.n,
        originalCatalog: before.catalogVersion,
        finalCatalog: restored.catalogVersion,
        ...(await counts()),
      }),
  );
}
