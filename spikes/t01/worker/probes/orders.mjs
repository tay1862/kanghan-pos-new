import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { orderSubmitted } from '../../../../packages/contracts/src/orders.ts';
import { ticketCreated, ticketDetail, ticketList } from '../../../../packages/contracts/src/tickets.ts';
import { localApi } from './local-api.mjs';
import { settleTicket } from './settled-ticket.mjs';

const spec = JSON.parse(await readFile(new URL('../../../../apps/api/dist/local/tickets.openapi.json', import.meta.url), 'utf8'));
const example = spec.paths['/tickets/{id}/orders'].post.requestBody.content['application/json'].example;
const { db, migrations, applyMigration, send, check, login, post, dispose } = await localApi();
const sql = (query, ...values) => values.length ? db.prepare(query).bind(...values) : db.prepare(query);
const get = (path, cookie) => send('/api/v1' + path, { cookie });
const expect = async (response, status = 200, code) => check(await response, status, code);
const ticketPath = id => '/tickets/' + id;
const submit = (id, cookie, body, key) => post(ticketPath(id) + '/orders', cookie, body, key);
const rice = { productId: 'rice', quantity: 1 };

async function accepted(request) {
  const result = await expect(request, 201);
  assert.deepEqual(orderSubmitted.parse(result), result);
  return result;
}

async function snapshot() {
  const tables = ['tickets', 'order_batches', 'order_items', 'order_item_catalog', 'production_units',
    'bills', 'bill_allocations', 'command_receipts', 'audit_logs', 'outbox_events', 'sqlite_sequence'];
  return Object.fromEntries(await Promise.all(tables.map(async table =>
    [table, (await sql(`SELECT * FROM ${table} ORDER BY rowid`).all()).results],
  )));
}

async function setup() {
  const start = migrations.indexOf('0010_order_integrity.sql');
  assert.ok(start > 0);
  for (const name of migrations.slice(0, start)) await applyMigration(name);
  // The current Worker reads the new additive column while this fixture exercises an older trigger upgrade.
  await applyMigration('0024_modifiers.sql');
  const accounts = await (await send('/test-fixtures', { method: 'POST' })).json();
  const [, first, kitchen, second] = accounts;
  await db.batch([
    sql("INSERT INTO memberships(location_id,user_id) VALUES('restaurant',?)", second.id),
    sql("INSERT INTO user_roles(location_id,user_id,role) VALUES('restaurant',?,'STAFF')", second.id),
    sql(`INSERT INTO stations(location_id,id,code,name,active) VALUES
      ('restaurant','kitchen','K','ຄົວ',1),('restaurant','bar','B','Bar',1),
      ('restaurant','cafe','C','Café',1),('restaurant','inactive','X','Paused',0)`),
    sql(`INSERT INTO station_assignments(location_id,station_id,user_id)
      SELECT location_id,id,? FROM stations WHERE location_id='restaurant' AND active=1`, kitchen.id),
    sql(`INSERT INTO categories(location_id,id,name,default_station_id)
      VALUES('restaurant','food','Food','kitchen'),('restaurant','drinks','Drinks','bar')`),
    sql(`INSERT INTO products(location_id,id,category_id,name,price_lak,primary_station_id,available) VALUES
      ('restaurant','fish','food','ປາ',95000,NULL,1),('restaurant','beer','drinks','ເບຍ',25000,NULL,1),
      ('restaurant','coffee','drinks','ກາເຟ',35000,'cafe',1),('restaurant','rice','food','ເຂົ້າ',25000,NULL,1),
      ('restaurant','sold','food','Sold out',15000,NULL,0),('restaurant','paused','drinks','Paused',15000,'inactive',1),
      ('restaurant','limit','food','Boundary',9007199254740991,NULL,1)`),
  ]);
  const [owner, staffA, cook, staffB] = await Promise.all(accounts.map(login));
  assert.notEqual(first.id, second.id);
  const day = await expect(post('/business-days/open', owner, { openingFloatLak: 0 }), 201);
  const create = async position => ticketCreated.parse(await expect(post('/tickets', staffA,
    { clientTicketId: randomUUID(), position, businessDayId: day.id }), 201));
  const { catalogVersion } = await expect(get('/products', staffA));
  const prior = await create('Prior');
  const key = randomUUID();
  const input = { catalogVersion, items: [rice] };
  const result = await accepted(submit(prior.id, staffA, input, key));
  const hash = createHash('sha256').update(JSON.stringify(['order.submit', prior.id,
    { catalogVersion, items: [{ ...rice, note: '' }] }])).digest('hex');
  assert.equal(await sql('SELECT request_hash FROM command_receipts WHERE command_id=?', key).first('request_hash'), hash);
  const before = await snapshot();
  for (const name of migrations.slice(start).filter(name => name !== '0024_modifiers.sql')) await applyMigration(name);
  assert.deepEqual(await accepted(submit(prior.id, staffA, input, key)), result);
  assert.deepEqual(await snapshot(), before);
  console.log('PASS: populated 0009 upgrade preserves prior order, original hash, exact receipt, production and allocations');
  return { owner, staffA, staffB, cook, first, second, create, catalogVersion };
}

try {
  const { owner, staffA, staffB, cook, first, second, create, catalogVersion } = await setup();
  const ticket = await create('ລິມສະ 12');
  const { id } = ticket;
  const orderA = { ...example, catalogVersion, expectedVersion: ticket.version };
  const orderB = { catalogVersion, expectedVersion: ticket.version, items: [
    { productId: 'rice', quantity: 2, note: '  ເພີ່ມໄຂ່  ' }, { productId: 'rice', quantity: 1, note: 'ແຍກກ່ອງ' },
  ] };
  const keyA = randomUUID();
  const keyB = randomUUID();
  const [a, b] = await Promise.all([
    accepted(submit(id, staffA, orderA, keyA)), accepted(submit(id, staffB, orderB, keyB)),
  ]);
  assert.notEqual(a.batchId, b.batchId);
  assert.deepEqual([a.ticketVersion, b.ticketVersion].sort(), [2, 3]);
  assert.deepEqual([a.totalLak, b.totalLak], [180000, 75000]);
  const detail = ticketDetail.parse(await expect(get(ticketPath(id), staffB)));
  assert.equal(detail.version, 3);
  assert.equal(detail.itemSubtotalLak, 255000);
  assert.equal(detail.portionCount, 7);
  const page = ticketList.parse(await expect(get('/tickets?search=%230002', staffA)));
  const { portions, mergedInto, ...card } = detail;
  assert.deepEqual(page.tickets, [card]);
  assert.equal(mergedInto, null);
  assert.equal(portions.length, 7);
  const stored = await snapshot();
  const batches = stored.order_batches.filter(row => row.ticket_id === id);
  assert.equal(batches.length, 2);
  for (const [result, actor, key] of [[a, first.id, keyA], [b, second.id, keyB]]) {
    const batch = batches.find(row => row.id === result.batchId);
    assert.equal(batch.original_ticket_id, id);
    assert.equal(batch.actor_id, actor);
    assert.equal(batch.command_id, key);
    const rows = table => stored[table].filter(row => row.command_id === key && row.actor_id === actor);
    assert.equal(rows('command_receipts').length, 1);
    assert.deepEqual(JSON.parse(rows('command_receipts')[0].result_json), result);
    assert.equal(rows('audit_logs').length, 1);
    assert.equal(rows('audit_logs')[0].entity_id, batch.id);
    const events = stored.outbox_events.filter(row => row.correlation_id === key && row.command_actor_id === actor);
    assert.equal(events.length, 1);
    assert.equal(events[0].event_type, 'order.submitted');
    assert.deepEqual(JSON.parse(events[0].payload_json), { ticketId: id, batchId: result.batchId, catalogVersion,
      stationIds: [...new Set(result.items.map(item => item.stationId))] });
  }
  const lines = stored.order_items.filter(item => [a.batchId, b.batchId].includes(item.batch_id));
  assert.equal(lines.length, 5);
  const bills = stored.bills.filter(row => row.ticket_id === id);
  assert.equal(bills.length, 1);
  assert.equal(bills[0].status, 'OPEN');
  const charges = stored.bill_allocations.filter(row => row.bill_id === bills[0].id);
  assert.equal(charges.length, 7);
  assert.equal(charges.reduce((sum, row) => sum + row.base_lak, 0), 255000);
  for (const item of [...a.items, ...b.items]) {
    const line = lines.find(row => row.id === item.id);
    assert.equal(line.qty, item.quantity);
    assert.equal(line.station_snapshot, item.stationId);
    assert.equal(stored.order_item_catalog.filter(row => row.item_id === line.id).length, 1);
    const units = stored.production_units.filter(row => row.item_id === item.id).sort((x, y) => x.ordinal - y.ordinal);
    assert.deepEqual(units.map(row => row.id), item.unitIds);
    for (const [index, unit] of units.entries()) {
      assert.equal(unit.ordinal, index + 1);
      assert.equal(unit.status, 'PENDING');
      assert.equal(unit.station_id, item.stationId);
      const unitCharges = charges.filter(row => row.unit_id === unit.id && row.active === 1);
      assert.equal(unitCharges.length, 1);
      assert.equal(unitCharges[0].base_lak, line.unit_price_lak);
    }
  }
  console.log('PASS U02: two Staff sessions at version 1 committed versions 2 and 3, two batches, five lines, seven units and allocations, one bill for 255000 LAK');

  assert.deepEqual(a.items.map(item => item.stationId), ['kitchen', 'bar', 'cafe']);
  const expectedNotes = { kitchen: ['ບໍ່ເຜັດ', 'ເພີ່ມໄຂ່', 'ເພີ່ມໄຂ່', 'ແຍກກ່ອງ'], bar: ['', ''], cafe: ['ຫວານໜ້ອຍ'] };
  for (const [station, notes] of Object.entries(expectedNotes)) {
    const queue = await expect(get('/stations/' + station + '/tasks', cook));
    const units = queue.units.filter(unit => unit.ticketId === id);
    assert.deepEqual(units.map(row => row.note).sort(), notes.sort());
    assert.ok(units.every(unit => !('priceLak' in unit) && !('unitPriceLak' in unit)));
  }
  console.log('PASS U03: fish, beer and coffee at Kitchen, Bar and Café, separate Lao notes and correct portion counts');

  const draft = items => ({ catalogVersion, items });
  for (const [productId, code] of [['sold', 'PRODUCT_UNAVAILABLE'], ['missing', 'PRODUCT_UNAVAILABLE'], ['paused', 'ROUTE_UNAVAILABLE']]) {
    const response = await submit(id, staffA, draft([rice, { productId, quantity: 2 }, rice]));
    assert.equal(response.status, 422);
    assert.deepEqual((await response.json()).error, { code, details: { itemIndex: 1 } });
  }
  for (const items of [
    [], Array(13).fill(rice), [{ ...rice, quantity: 0 }], [{ ...rice, quantity: 1.5 }],
    [{ ...rice, quantity: 30 }, rice], [{ ...rice, priceLak: 0 }], [{ ...rice, stationId: 'bar' }],
  ]) {
    await expect(submit(id, staffA, draft(items)), 400, 'INVALID_INPUT');
  }
  await expect(submit(id, staffA, { ...orderA, expectedVersion: 99 }), 409, 'TICKET_CONFLICT');
  await expect(submit(id, cook, orderA), 403, 'FORBIDDEN');
  await expect(post(ticketPath(id) + '/orders', staffB, orderB, randomUUID(), { loc: 'other' }), 404, 'NOT_FOUND');
  assert.deepEqual(await snapshot(), stored);
  console.log('PASS: invalid middle line, no route, invalid counts, client price or station, future version, role and location denials leave no writes');

  const fishId = a.items[0].id;
  await assert.rejects(sql('UPDATE order_items SET unit_price_lak=1 WHERE id=?', fishId).run(), /immutable_order_item/);
  await assert.rejects(sql('INSERT OR REPLACE INTO order_items SELECT * FROM order_items WHERE id=?', fishId).run(), /immutable_order_item/);
  await assert.rejects(sql(`INSERT INTO order_items(location_id,id,batch_id,product_id,name_snapshot,qty,unit_price_lak,
      note,station_snapshot,station_name_snapshot) SELECT location_id,?,batch_id,product_id,name_snapshot,1.5,unit_price_lak,
      note,station_snapshot,station_name_snapshot FROM order_items WHERE id=?`, randomUUID(), fishId).run(), /invalid_order_integer/);
  await assert.rejects(sql("UPDATE order_item_catalog SET category_name='changed' WHERE item_id=?", fishId).run(), /immutable_order_catalog/);
  await assert.rejects(sql('DELETE FROM order_item_catalog WHERE item_id=?', fishId).run(), /immutable_order_catalog/);
  await assert.rejects(sql('INSERT OR REPLACE INTO order_item_catalog SELECT * FROM order_item_catalog WHERE item_id=?',
    fishId).run(), /immutable_order_catalog/);
  await assert.rejects(sql(`INSERT INTO production_units(location_id,id,item_id,station_id,ordinal)
    VALUES('restaurant',?,?,'kitchen',2)`, randomUUID(), fishId).run(), /invalid_unit_origin/);
  await assert.rejects(sql(`INSERT OR REPLACE INTO production_units(location_id,id,item_id,station_id,ordinal)
    VALUES('restaurant',?,?,'kitchen',1)`, randomUUID(), fishId).run(), /immutable_unit_identity/);
  await assert.rejects(sql('UPDATE production_units SET ordinal=2 WHERE id=?', a.items[0].unitIds[0]).run(), /immutable_unit_identity/);
  await assert.rejects(sql('UPDATE bill_allocations SET base_lak=0.5 WHERE unit_id=?', a.items[0].unitIds[0]).run(), /invalid_allocation_amount/);
  assert.deepEqual(await snapshot(), stored);
  console.log('PASS: SQL rejects snapshot edits and replacement, extra and renumbered portions, fractional quantities and allocations');

  const retryKey = randomUUID();
  const lookup = '/commands/' + retryKey;
  for (const trigger of [
    'BEFORE UPDATE ON tickets BEGIN SELECT RAISE(IGNORE); END',
    'BEFORE INSERT ON bill_allocations WHEN NEW.base_lak=35000 BEGIN SELECT RAISE(IGNORE); END',
    "BEFORE INSERT ON audit_logs WHEN NEW.action='order.submit' BEGIN SELECT RAISE(IGNORE); END",
    "BEFORE INSERT ON outbox_events WHEN NEW.event_type='order.submitted' BEGIN SELECT RAISE(IGNORE); END",
    "BEFORE INSERT ON outbox_events WHEN NEW.event_type='order.submitted' BEGIN SELECT RAISE(ABORT,'qa_outbox'); END",
  ]) {
    await sql('CREATE TRIGGER qa_order_fault ' + trigger).run();
    try {
      await expect(submit(id, staffA, orderA, retryKey), 503, 'DEPENDENCY_UNAVAILABLE');
      await expect(get(lookup, staffA), 404, 'NOT_FOUND');
      assert.deepEqual(await snapshot(), stored);
    } finally {
      await sql('DROP TRIGGER qa_order_fault').run();
    }
  }
  console.log('PASS: silently skipped ticket update, coffee allocation, audit, outbox or forced outbox error each rolls back all 11 tables');

  const lost = await submit(id, staffA, orderA, retryKey);
  assert.equal(lost.status, 201);
  await lost.body.cancel();
  const receipt = await expect(get(lookup, staffA));
  assert.equal(receipt.state, 'COMMITTED');
  const saved = orderSubmitted.parse(receipt.result);
  assert.equal(saved.ticketVersion, 4);
  assert.equal(saved.totalLak, 180000);
  await expect(get(lookup, staffB), 404, 'NOT_FOUND');

  const update = { expectedVersion: 1, priceLak: 99000, name: 'ປາເຜົາ' };
  const editPrice = cookie => post('/products/fish', cookie, update, randomUUID(), { method: 'PATCH' });
  await expect(editPrice(staffA), 403, 'FORBIDDEN');
  await expect(editPrice(owner));
  await expect(editPrice(owner), 409, 'CATALOG_CONFLICT');
  const current = (await expect(get('/products', staffA))).catalogVersion;
  assert.ok(current > catalogVersion);
  const afterPrice = await snapshot();
  const normalized = structuredClone(orderA);
  normalized.items[1].note = '   ';
  const retries = await Promise.all([orderA, normalized].map(body => accepted(submit(id, staffA, body, retryKey))));
  assert.deepEqual(retries, [saved, saved]);
  await expect(submit(id, staffA, orderB, retryKey), 409, 'IDEMPOTENCY_MISMATCH');
  await expect(submit(id, staffA, orderA), 409, 'PRICE_CHANGED');
  assert.deepEqual(await snapshot(), afterPrice);
  const fishSnapshot = item => sql('SELECT name_snapshot, unit_price_lak FROM order_items WHERE id=?', item.id).first();
  assert.deepEqual(await fishSnapshot(saved.items[0]), { name_snapshot: 'ປາ', unit_price_lak: 95000 });
  const confirmed = { ...orderA, catalogVersion: current, expectedVersion: 4 };
  const fresh = await accepted(submit(id, staffA, confirmed));
  assert.deepEqual(await fishSnapshot(fresh.items[0]), { name_snapshot: 'ປາເຜົາ', unit_price_lak: 99000 });
  assert.equal(fresh.totalLak, 184000);
  assert.equal((await expect(get(ticketPath(id), staffA))).itemSubtotalLak, 619000);
  console.log('PASS U04: discarded response recovered by actor, retries preserve exact receipt after catalog change, mismatch and stale catalog return 409, new price only on confirmed order');

  const crowded = await create('Group 30');
  const bigOrder = { catalogVersion: current, expectedVersion: crowded.version, items: [{ ...rice, quantity: 30 }] };
  const once = randomUUID();
  const pair = await Promise.all([1, 2].map(() => accepted(submit(crowded.id, staffA, bigOrder, once))));
  assert.deepEqual(pair[0], pair[1]);
  assert.equal(new Set(pair[0].items[0].unitIds).size, 30);
  const bigDetail = await expect(get(ticketPath(crowded.id), staffA));
  assert.equal(bigDetail.version, 2);
  assert.equal(bigDetail.portionCount, 30);
  assert.equal(bigDetail.itemSubtotalLak, 750000);
  assert.equal(await sql('SELECT COUNT(*) FROM order_batches WHERE ticket_id=?', crowded.id).first('COUNT(*)'), 1);
  const committed = await snapshot();
  for (const table of ['command_receipts', 'audit_logs']) {
    assert.equal(committed[table].filter(row => row.command_id === once).length, 1);
  }
  assert.equal(committed.outbox_events.filter(row => row.correlation_id === once).length, 1);
  const bill = committed.bills.find(row => row.ticket_id === crowded.id);
  assert.equal(committed.bill_allocations.filter(row => row.bill_id === bill.id && row.active === 1).length, 30);
  console.log('PASS: two concurrent requests with one new key create exactly 30 portions, 30 allocations and one batch, receipt, audit and event');

  const boundary = await create('Limit');
  const large = quantity => ({ catalogVersion: current, items: [{ productId: 'limit', quantity }] });
  const empty = await snapshot();
  await expect(submit(boundary.id, staffA, large(2)), 422, 'INVALID_TOTAL');
  assert.deepEqual(await snapshot(), empty);
  assert.equal((await accepted(submit(boundary.id, staffA, large(1)))).totalLak, Number.MAX_SAFE_INTEGER);
  const full = await snapshot();
  await expect(submit(boundary.id, staffB, bigOrder), 422, 'INVALID_TOTAL');
  assert.deepEqual(await snapshot(), full);
  console.log('PASS: both batch and accumulated ticket totals respect the safe integer LAK boundary with no partial writes');

  const contested = await create('Concurrent checkout request');
  const requestPath = ticketPath(contested.id) + '/request-bill';
  const requests = await Promise.all([staffA, staffB].map(cookie => post(requestPath, cookie, { expectedVersion: 1 })));
  assert.deepEqual(requests.map(response => response.status).sort(), [200, 409]);
  await expect(post(requestPath, staffB, { expectedVersion: 2 }), 409, 'TICKET_CONFLICT');
  await accepted(submit(contested.id, staffA, { catalogVersion: current, expectedVersion: 1, items: [rice] }));
  const reopened = await expect(get(ticketPath(contested.id), staffA));
  assert.equal(reopened.status, 'OPEN');
  assert.equal(reopened.version, 3);
  assert.equal((await snapshot()).outbox_events.filter(row => row.entity_id === contested.id && row.event_type === 'ticket.bill_requested').length, 1);
  console.log('PASS: simultaneous bill requests create one event, an independent append returns the ticket to OPEN');

  const fallback = await create('Route priority');
  const addFallback = (station, priority) => sql(`INSERT INTO routing_rules(location_id,product_id,station_id,priority)
    VALUES('restaurant','coffee',?,?)`, station, priority);
  await db.batch([addFallback('bar', 2), addFallback('kitchen', 1),
    sql("UPDATE stations SET active=0 WHERE id='cafe' AND location_id='restaurant'")]);
  const latest = await expect(get('/products', staffA));
  assert.equal(latest.products.find(p => p.id === 'coffee').destinationStationId, 'kitchen');
  await expect(submit(fallback.id, staffA, { catalogVersion: current, items: [orderA.items[2]] }), 409, 'PRICE_CHANGED');
  const rerouted = await accepted(submit(fallback.id, staffA, { catalogVersion: latest.catalogVersion, items: [orderA.items[2]] }));
  assert.equal(rerouted.items[0].stationId, 'kitchen');
  await sql("UPDATE products SET available=0 WHERE id='coffee' AND location_id='restaurant'").run();
  const soldOut = await expect(get('/products', staffA));
  const afterClosing = await snapshot();
  await expect(submit(fallback.id, staffA, { catalogVersion: soldOut.catalogVersion, items: [rice, orderA.items[2]] }),
    422, 'PRODUCT_UNAVAILABLE');
  assert.deepEqual(await snapshot(), afterClosing);
  const history = await expect(get(ticketPath(id), staffA));
  assert.ok(history.portions.filter(p => p.productId === 'coffee').every(p =>
    p.destinationStationId === 'cafe' && p.destinationStationName === 'Café' && p.stationId === 'cafe'));
  console.log('PASS: first configured active fallback only, sold-out blocks all routes and original station history survives changes');

  for (const status of ['CHECKOUT', 'CLOSED', 'CANCELLED', 'MERGED']) {
    const target = status === 'CLOSED' ? fallback.id : crowded.id;
    if (status === 'CLOSED') {
      await settleTicket({ send, post, check }, owner, target);
    } else {
      await sql('UPDATE tickets SET status=? WHERE id=?', status, target).run();
    }
    const inactive = await snapshot();
    await expect(submit(target, staffA, bigOrder), 409, status === 'MERGED' ? 'TICKET_MERGED' : 'TICKET_CONFLICT');
    assert.deepEqual(await snapshot(), inactive);
  }
  await sql("UPDATE business_days SET status='CLOSED' WHERE location_id='restaurant'").run();
  const closed = await snapshot();
  await expect(submit(id, staffA, confirmed), 409, 'DAY_CLOSED');
  assert.deepEqual(await accepted(submit(id, staffA, orderA, retryKey)), saved);
  assert.deepEqual(await snapshot(), closed);
  assert.deepEqual((await sql('PRAGMA foreign_key_check').all()).results, []);
  assert.equal(await sql('SELECT COUNT(*) FROM command_guard').first('COUNT(*)'), 0);
  console.log('PASS: new orders blocked at checkout, closed, cancelled, merged or closed day, old receipt unchanged, foreign keys and guards clean');
} finally {
  await dispose();
}
